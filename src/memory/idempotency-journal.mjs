/**
 * idempotency-journal.mjs — Reconnect-safe request journal for Cloud -> Local tool calls.
 *
 * A Cloud agent that loses its HTTPS response (tab refresh, proxy timeout, Wi-Fi change)
 * retries with the same idempotencyKey. We attach to the still-running execution or replay
 * the cached outcome instead of re-running side effects. Failures are never cached.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export function stableHash(value) {
  const norm = (v) => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]));
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(norm(value) ?? null)).digest('hex');
}

export function createIdempotencyJournal({
  ttlMs = 5 * 60_000,
  maxEntries = 200,
  persistPath = null,
  maxPersistBytes = 256 * 1024,
  maxPersistEntries = 50,
  now = Date.now
} = {}) {
  const entries = new Map(); // key -> { state, promise?, result?, at, expiresAt }
  let persistTimer = null;

  const prune = () => {
    const t = now();
    for (const [key, e] of entries) {
      if (e.state === 'done' && e.expiresAt <= t) entries.delete(key);
    }
    while (entries.size > maxEntries) {
      const oldestDone = [...entries].find(([, e]) => e.state === 'done');
      if (!oldestDone) break;
      entries.delete(oldestDone[0]);
    }
  };

  const flush = () => {
    if (!persistPath) return;
    clearTimeout(persistTimer);
    persistTimer = null;
    try {
      const done = [...entries]
        .filter(([, e]) => e.state === 'done' && e.expiresAt > now())
        .slice(-maxPersistEntries)
        .map(([key, e]) => ({ key, at: e.at, expiresAt: e.expiresAt, result: e.result }))
        .filter((rec) => {
          try { return Buffer.byteLength(JSON.stringify(rec.result)) <= maxPersistBytes; } catch { return false; }
        });
      fs.mkdirSync(path.dirname(persistPath), { recursive: true });
      const tmp = `${persistPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries: done }) + '\n', 'utf8');
      fs.renameSync(tmp, persistPath);
    } catch { /* journal persistence is best-effort */ }
  };

  const persistSoon = () => {
    if (!persistPath || persistTimer) return;
    persistTimer = setTimeout(flush, 250);
    persistTimer.unref?.();
  };

  if (persistPath) {
    try {
      const saved = JSON.parse(fs.readFileSync(persistPath, 'utf8'));
      const t = now();
      for (const rec of saved?.entries ?? []) {
        if (rec?.key && rec.expiresAt > t) {
          entries.set(rec.key, { state: 'done', result: rec.result, at: rec.at, expiresAt: rec.expiresAt });
        }
      }
    } catch { /* no journal yet */ }
  }

  return {
    async run(key, fn, { cacheDone = true } = {}) {
      prune();
      const existing = entries.get(key);
      if (existing) {
        if (existing.state === 'inflight') return { value: await existing.promise, replay: 'attached' };
        return { value: existing.result, replay: 'cached' };
      }
      const promise = Promise.resolve().then(fn);
      const entry = { state: 'inflight', promise, at: now(), expiresAt: 0 };
      entries.set(key, entry);
      try {
        const value = await promise;
        const isErrResult = Boolean(value && typeof value === 'object' && value.isError === true);
        if (cacheDone && !isErrResult) {
          entry.state = 'done';
          entry.result = value;
          entry.at = now();
          entry.expiresAt = entry.at + ttlMs;
          persistSoon();
        } else {
          entries.delete(key);
        }
        return { value, replay: null };
      } catch (err) {
        entries.delete(key);
        throw err;
      }
    },
    get(lookupKey) {
      prune();
      if (typeof lookupKey !== 'string' || !lookupKey) return null;
      const direct = entries.get(lookupKey);
      if (direct && direct.state === 'done') {
        return { key: lookupKey, at: direct.at, expiresAt: direct.expiresAt, result: direct.result };
      }
      let matched = null;
      for (const [key, e] of entries.entries()) {
        if (e.state !== 'done') continue;
        if (key === lookupKey || (key.startsWith('k|') && key.split('|').slice(3).join('|') === lookupKey)) {
          matched = { key, at: e.at, expiresAt: e.expiresAt, result: e.result };
        }
      }
      return matched;
    },
    invalidateWhere(predicate) {
      if (typeof predicate !== 'function') return 0;
      let removed = 0;
      for (const [key, e] of entries.entries()) {
        if (e.state !== 'done') continue;
        try {
          if (predicate(key, e)) {
            entries.delete(key);
            removed++;
          }
        } catch {}
      }
      if (removed > 0) persistSoon();
      return removed;
    },
    stats() {
      prune();
      let inflight = 0;
      let cached = 0;
      for (const e of entries.values()) e.state === 'inflight' ? inflight++ : cached++;
      return { inflight, cached };
    },
    recent(limit = 10) {
      prune();
      const maxItems = Math.max(1, Math.min(50, Number(limit) || 10));
      return [...entries.entries()]
        .filter(([, e]) => e.state === 'done')
        .slice(-maxItems)
        .reverse()
        .map(([key, e]) => ({
          key: key.startsWith('k|') ? key.split('|').slice(3).join('|') : key,
          tool: key.startsWith('k|') || key.startsWith('a|') ? key.split('|')[1] : 'unknown',
          at: e.at,
          expiresAt: e.expiresAt,
          ok: !e.result?.isError,
          summary: String(e.result?.content?.[0]?.text ?? '').slice(0, 240)
        }));
    },
    flush
  };
}
