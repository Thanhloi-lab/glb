/**
 * session-history-query.mjs — Lightweight, token-bounded read-only query over
 * workspace execution history (.agents/remote-audit.jsonl, shared-progress.json,
 * and fix-ledger.jsonl) so Planner (Antigravity) and Worker (Gemini Web) can
 * inspect recent failures, decisions, and touched files without loading raw logs.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';

async function readTailText(filePath, maxBytes = 512 * 1024) {
  let handle;
  try {
    const st = await fs.stat(filePath);
    if (!st.isFile() || st.size === 0) return '';
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    handle = await fs.open(filePath, 'r');
    const buf = Buffer.alloc(len);
    const { bytesRead } = await handle.read(buf, 0, len, start);
    let text = buf.subarray(0, bytesRead).toString('utf8');
    if (start > 0) {
      const nl = text.indexOf('\n');
      if (nl >= 0) text = text.slice(nl + 1);
    }
    return text;
  } catch (err) {
    if (err?.code === 'ENOENT') return '';
    throw err;
  } finally {
    await handle?.close();
  }
}

function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const compact = {};
  for (const key of ['path', 'paths', 'executable', 'action', 'workspace', 'query', 'cwd', 'goal']) {
    if (args[key] !== undefined) compact[key] = args[key];
  }
  if (Array.isArray(args.args) && args.args.length) {
    compact.args = args.args.slice(0, 4).map((a) => String(a).slice(0, 80));
  }
  const str = JSON.stringify(Object.keys(compact).length ? compact : args);
  return str.length > 220 ? str.slice(0, 217) + '...' : str;
}

function summarizeError(rawErr) {
  if (!rawErr) return '';
  const s = typeof rawErr === 'string' ? rawErr : JSON.stringify(rawErr);
  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      const body = String(parsed.stderr || parsed.stdout || parsed.error || s).replace(/\s+/g, ' ').trim();
      const prefix = parsed.exitCode !== undefined ? `exit=${parsed.exitCode}: ` : '';
      return (prefix + body).slice(0, 260);
    } catch {}
  }
  return s.replace(/\s+/g, ' ').trim().slice(0, 260);
}

export async function querySessionHistory({
  root,
  workspace = '',
  query = '',
  onlyErrors = false,
  tool = '',
  limit = 20
} = {}) {
  const safeLimit = Math.min(50, Math.max(1, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 20));
  const needle = String(query || '').trim().toLowerCase();
  const toolFilter = String(tool || '').trim().toLowerCase();
  const wsFilter = String(workspace || '').trim().toLowerCase();

  const agentsDir = path.join(root, '.agents');
  const [auditRaw, fixRaw, sharedRaw] = await Promise.all([
    readTailText(path.join(agentsDir, 'remote-audit.jsonl')),
    readTailText(path.join(agentsDir, 'fix-ledger.jsonl'), 256 * 1024),
    readTailText(path.join(agentsDir, 'shared-progress.json'), 128 * 1024)
  ]);

  let totalScanned = 0;
  let errorCount = 0;
  const auditMatches = [];
  const auditLines = auditRaw.split(/\r?\n/).filter(Boolean);
  for (let i = auditLines.length - 1; i >= 0; i--) {
    let rec;
    try { rec = JSON.parse(auditLines[i]); } catch { continue; }
    if (rec.phase === 'admission') continue;
    totalScanned++;
    const isErr = rec.ok === false;
    if (isErr) errorCount++;

    if (onlyErrors && !isErr) continue;
    if (toolFilter && String(rec.tool || '').toLowerCase() !== toolFilter) continue;
    if (wsFilter && rec.workspace && String(rec.workspace).toLowerCase() !== wsFilter) continue;

    const argsSummary = summarizeArgs(rec.arguments);
    const errorSummary = isErr ? summarizeError(rec.error) : '';
    const haystack = `${rec.tool || ''} ${rec.workspace || ''} ${argsSummary} ${errorSummary}`.toLowerCase();
    if (needle && !haystack.includes(needle)) continue;

    auditMatches.push({
      source: 'audit',
      time: rec.time || null,
      tool: rec.tool || 'unknown',
      workspace: rec.workspace || null,
      ok: Boolean(rec.ok),
      args: argsSummary,
      ...(errorSummary ? { error: errorSummary } : {})
    });
    if (auditMatches.length >= safeLimit) break;
  }

  const fixMatches = [];
  const fixLines = fixRaw.split(/\r?\n/).filter(Boolean);
  for (let i = fixLines.length - 1; i >= 0; i--) {
    let rec;
    try { rec = JSON.parse(fixLines[i]); } catch { continue; }
    const hay = `${rec.errorSignature || ''} ${rec.rootCause || ''} ${rec.solution || ''} ${(rec.tags || []).join(' ')}`.toLowerCase();
    if (needle && !hay.includes(needle)) continue;
    fixMatches.push({
      id: rec.id || null,
      errorSignature: String(rec.errorSignature || '').slice(0, 140),
      rootCause: String(rec.rootCause || '').slice(0, 180),
      solution: String(rec.solution || '').slice(0, 220),
      state: rec.state || 'candidate'
    });
    if (fixMatches.length >= Math.min(8, safeLimit)) break;
  }

  let sharedSummary = { activeClaims: [], recentMilestones: [], recentLearnings: [] };
  if (sharedRaw.trim()) {
    try {
      const sp = JSON.parse(sharedRaw);
      sharedSummary = {
        activeClaims: (sp.activeClaims || []).slice(-6).map((c) => ({ actor: c.actor, files: (c.files || []).slice(0, 8), summary: String(c.summary || '').slice(0, 120) })),
        recentMilestones: (sp.milestones || []).slice(-6).map((m) => ({ actor: m.actor, summary: String(m.summary || '').slice(0, 160), at: m.at || m.createdAt || null })),
        recentLearnings: (sp.recentLearnings || []).slice(-6).map((l) => ({ kind: l.kind, title: String(l.title || '').slice(0, 100), reason: String(l.reason || '').slice(0, 180) }))
      };
    } catch {}
  }

  return {
    ok: true,
    workspace: workspace || null,
    filters: { query: needle || null, onlyErrors: Boolean(onlyErrors), tool: toolFilter || null, limit: safeLimit },
    summary: {
      totalScanned,
      errorCount,
      matchedAuditEntries: auditMatches.length,
      matchedFixes: fixMatches.length
    },
    entries: auditMatches,
    fixLessons: fixMatches,
    sharedProgress: sharedSummary
  };
}
