/**
 * watchdog.mjs — Stage 6: Background Event Watchdogs & S22 / Note 10 Lite Push Alerts
 * Monitors HTTP dev servers (with detached auto-restart), GPU thermal thresholds,
 * and long build/render artifacts, pushing instant notification cards to both Android phones.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { callPeerMcp, streamToPhones } from '../../dibridge.mjs';
import { sampleLocalPcTelemetry } from './mesh-scheduler.mjs';
import { assertNoJevTamperInExec, isProtectedJevWriteTarget } from '../../jev-gate.mjs';

const BLOCKED_WATCHDOG_SHELLS = new Set([
  'cmd', 'cmd.exe', 'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe',
  'wscript', 'wscript.exe', 'cscript', 'cscript.exe', 'mshta', 'mshta.exe',
  'rundll32', 'rundll32.exe', 'regsvr32', 'regsvr32.exe', 'reg', 'reg.exe',
  'taskkill', 'taskkill.exe', 'bash', 'sh', 'wsl', 'wsl.exe'
]);

export function validateWatchdogTargetUrl(urlStr) {
  let u;
  try {
    u = new URL(String(urlStr || ''));
  } catch {
    throw new Error('Invalid watchdog targetUrl');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Watchdog targetUrl must use http: or https:');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    throw new Error(`Watchdog targetUrl must target loopback (127.0.0.1/localhost), got "${host}"`);
  }
  if (u.port === '11435' || u.port === '11436') {
    throw new Error('Watchdog targetUrl may not probe reserved Jev Notary ports');
  }
  return u.toString();
}

export function resolveJailedWatchPath(root, watchPath) {
  const raw = String(watchPath || '').trim();
  if (!raw || path.isAbsolute(raw) || path.win32.isAbsolute(raw) || raw.includes('\0') || raw.includes(':')) {
    throw new Error('Watchdog watchPath must be a safe workspace-relative path');
  }
  const parts = raw.split(/[\\/]/).filter(Boolean);
  if (!parts.length || parts.some((p) => p === '..' || p === '.' || /[. ]$/.test(p))) {
    throw new Error('Watchdog watchPath traversal denied');
  }
  const first = parts[0].toLowerCase();
  if (['.agents', '.bridge', '.sessions', '.git'].includes(first) || /(?:^|[\\/])(?:\.env(?:\.|$)|dibridge\.json$)|\.(?:key|pem|pfx|p12|kdbx|dpapi)$/i.test(raw)) {
    throw new Error('Watchdog watchPath targets a protected internal or credential file');
  }
  const rootReal = fs.realpathSync(root);
  const candidate = path.resolve(rootReal, ...parts);
  if (!candidate.startsWith(rootReal + path.sep)) {
    throw new Error('Watchdog watchPath escapes workspace root');
  }
  if (fs.existsSync(candidate)) {
    const st = fs.lstatSync(candidate);
    if (st.isSymbolicLink()) throw new Error('Watchdog watchPath symlink denied');
    const candReal = fs.realpathSync(candidate);
    if (!candReal.startsWith(rootReal + path.sep)) throw new Error('Watchdog watchPath symlink escape denied');
  }
  return candidate;
}

export function validateWatchdogRestartSpec(root, restartExecutable, restartArgs = []) {
  const exe = String(restartExecutable || '').trim();
  if (!exe) return '';
  assertNoJevTamperInExec(exe, restartArgs);
  const baseName = path.basename(exe).toLowerCase();
  if (BLOCKED_WATCHDOG_SHELLS.has(baseName)) {
    throw new Error(`Watchdog restartExecutable forbids shell/system binary "${baseName}"`);
  }
  if (baseName === 'node' || baseName === 'node.exe' || baseName === 'python' || baseName === 'python.exe') {
    return exe;
  }
  const rootReal = fs.realpathSync(root);
  const resolved = path.isAbsolute(exe) ? path.resolve(exe) : path.resolve(rootReal, exe);
  if (!resolved.startsWith(rootReal + path.sep)) {
    throw new Error('Watchdog restartExecutable must be node, python, or a binary inside the workspace root');
  }
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) {
    throw new Error('Watchdog restartExecutable symlink denied');
  }
  return resolved;
}

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const activeTimers = new Map(); // key `${normalizeWatchdogRoot(root)}::${id}` -> { timer, cancelled, clear() }

function normalizeWatchdogRoot(root = defaultRoot) {
  const resolved = path.resolve(String(root || defaultRoot));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function timerKey(root, id) {
  return `${normalizeWatchdogRoot(root)}::${id}`;
}

function toPositiveInt(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.max(1, Math.floor(n)) : fallback;
}

function clearTimerEntry(key) {
  const existing = activeTimers.get(key);
  if (existing) {
    existing.clear();
    activeTimers.delete(key);
  }
}

function watchdogPaths(root = defaultRoot) {
  const dir = path.join(root, '.agents');
  fs.mkdirSync(dir, { recursive: true });
  return {
    configPath: path.join(dir, 'watchdogs.json'),
    eventsPath: path.join(dir, 'watchdog-events.jsonl')
  };
}

function loadWatchdogMap(root = defaultRoot) {
  const { configPath } = watchdogPaths(root);
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch {
    return {};
  }
}

function saveWatchdogMap(root, map) {
  const { configPath } = watchdogPaths(root);
  fs.writeFileSync(configPath, JSON.stringify(map, null, 2), 'utf8');
}

function appendWatchdogEvent(root, evt) {
  const { eventsPath } = watchdogPaths(root);
  const record = { timestamp: new Date().toISOString(), ...evt };
  try {
    fs.appendFileSync(eventsPath, JSON.stringify(record) + '\n', 'utf8');
  } catch {}
  return record;
}

export function getWatchdogEvents({ root = defaultRoot, limit = 25 } = {}) {
  const { eventsPath } = watchdogPaths(root);
  if (!fs.existsSync(eventsPath)) return [];
  const lines = fs.readFileSync(eventsPath, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(-Math.max(1, Math.min(100, limit))).map((l) => {
    try { return JSON.parse(l); } catch { return { raw: l }; }
  }).reverse();
}

function postPhoneExec(port, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/api/exec',
      method: 'POST',
      timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json', 'Content-Length': buf.length }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
        catch { resolve({ ok: false }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, error: e.message }));
    req.write(buf);
    req.end();
  });
}

const recentPhoneAlerts = new Map();
const PHONE_ALERT_DEDUPE_MS = 15_000;

export async function pushPhoneAlert({
  title = 'Computer MCP',
  message = 'Task notification',
  targets = ['s22', 'note'],
  vibrate = true,
  allowPeerRelay = true,
  dedupeWindowMs = PHONE_ALERT_DEDUPE_MS,
  _phoneExec = postPhoneExec,
  _peerCall = callPeerMcp
} = {}) {
  const cleanTargets = (Array.isArray(targets) ? targets : [targets]).map((t) => String(t).toLowerCase()).filter((t) => t === 's22' || t === 'note');
  if (!cleanTargets.length) return { ok: true, skipped: true, results: {} };

  const nowMs = Date.now();
  if (dedupeWindowMs > 0) {
    for (const [k, ts] of recentPhoneAlerts) {
      if (nowMs - ts >= dedupeWindowMs) recentPhoneAlerts.delete(k);
    }
    const dedupeKey = `${title}|${message}|${cleanTargets.join(',')}`;
    const prevTs = recentPhoneAlerts.get(dedupeKey);
    if (prevTs && nowMs - prevTs < dedupeWindowMs) {
      return { ok: true, deduplicated: true, relayedViaPeer: false, targets: cleanTargets };
    }
    recentPhoneAlerts.set(dedupeKey, nowMs);
    while (recentPhoneAlerts.size > 64) {
      recentPhoneAlerts.delete(recentPhoneAlerts.keys().next().value);
    }
  }

  const ports = { s22: 8808, note: 8798 };
  const [s22Check, noteCheck] = await Promise.all([
    cleanTargets.includes('s22') ? _phoneExec(8808, { cmd: 'help', args: {} }, 1800) : Promise.resolve({ ok: false }),
    cleanTargets.includes('note') ? _phoneExec(8798, { cmd: 'help', args: {} }, 1800) : Promise.resolve({ ok: false })
  ]);

  if (!s22Check.ok && !noteCheck.ok) {
    if (allowPeerRelay === false) {
      return { ok: false, relayedViaPeer: false, skippedPeerRelay: true, targets: cleanTargets };
    }
    // Single-hop relay via peer node (allowPeerRelay: false prevents cross-PC ping-pong loops)
    const peerRes = await _peerCall('batch_action', {
      workspace: 'mcp',
      watchdog: {
        action: 'push_alert',
        title,
        message,
        notifyPhones: cleanTargets,
        allowPeerRelay: false
      }
    }, 8000).catch((e) => ({ ok: false, error: e.message }));
    return { ok: Boolean(peerRes.ok), relayedViaPeer: true, targets: cleanTargets };
  }

  const liveTargets = cleanTargets.filter((dev) => (dev === 's22' ? s22Check.ok : noteCheck.ok));
  const results = {};
  await Promise.all((liveTargets.length ? liveTargets : cleanTargets).map(async (dev) => {
    const r = await _phoneExec(ports[dev], {
      cmd: 'push-alert',
      args: { title, message, vibrate }
    }, 8000);
    results[dev] = r.data || r;
  }));
  return {
    ok: Object.values(results).some((r) => r && r.ok !== false),
    relayedViaPeer: false,
    targets: cleanTargets,
    results
  };
}

function probeHttpOk(urlStr, timeoutMs = 6000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      const safeUrl = validateWatchdogTargetUrl(urlStr);
      const u = new URL(safeUrl);
      const req = http.get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, timeout: timeoutMs }, (res) => {
        res.resume();
        done({ ok: res.statusCode > 0 && res.statusCode < 500, status: res.statusCode, timedOut: false });
      });
      req.on('timeout', () => { req.destroy(); done({ ok: false, status: 0, timedOut: true }); });
      req.on('error', () => done({ ok: false, status: 0, timedOut: false }));
    } catch {
      done({ ok: false, status: 0, timedOut: false });
    }
  });
}

async function killStaleWatchdogChild(pid) {
  const cleanPid = Number(pid || 0);
  if (!Number.isInteger(cleanPid) || cleanPid <= 0 || cleanPid === process.pid) return;
  try {
    process.kill(cleanPid, 0);
  } catch {
    return; // Already exited
  }
  if (process.platform === 'win32') {
    await new Promise((resolve) => {
      try {
        const tk = spawn('taskkill.exe', ['/PID', String(cleanPid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        const t = setTimeout(resolve, 2000);
        t.unref?.();
        tk.once('close', () => { clearTimeout(t); resolve(); });
        tk.once('error', () => { clearTimeout(t); resolve(); });
      } catch {
        resolve();
      }
    });
  } else {
    try { process.kill(cleanPid, 'SIGTERM'); } catch {}
  }
}

async function evaluateSingleWatchdog(root, spec, { nowMs = Date.now(), force = false } = {}) {
  const notifyPhones = Array.isArray(spec.notifyPhones) ? spec.notifyPhones : ['s22', 'note'];

  if (spec.suspended) {
    return {
      id: spec.id,
      kind: spec.kind,
      healthy: false,
      suspended: true,
      triggered: false,
      consecutiveFailures: spec.consecutiveFailures || 0,
      consecutiveRestarts: spec.consecutiveRestarts || 0
    };
  }

  if (spec.kind === 'http_port' && spec.targetUrl) {
    if (!force && spec.nextAttemptAt && nowMs < spec.nextAttemptAt) {
      return {
        id: spec.id,
        kind: spec.kind,
        healthy: false,
        backoffActive: true,
        nextAttemptAt: spec.nextAttemptAt,
        currentBackoffMs: spec.currentBackoffMs || 0,
        triggered: false
      };
    }

    let probe = await probeHttpOk(spec.targetUrl, 6000);
    if (!probe.ok && probe.timedOut && (spec.consecutiveFailures || 0) === 0) {
      probe = await probeHttpOk(spec.targetUrl, 4500);
    }
    if (probe.ok) {
      spec.consecutiveFailures = 0;
      spec.consecutiveRestarts = 0;
      spec.currentBackoffMs = 0;
      spec.nextAttemptAt = 0;
      spec.suspended = false;
      spec.suspendedAt = null;
      spec.suspendedReason = '';
      spec.lastHealthyAt = new Date(nowMs).toISOString();
      return { id: spec.id, kind: spec.kind, healthy: true, triggered: false, status: probe.status };
    }

    spec.consecutiveFailures = (spec.consecutiveFailures || 0) + 1;
    const intervalFallback = toPositiveInt(spec.intervalMs, 15000);
    const backoffBaseMs = Math.max(2000, toPositiveInt(spec.backoffBaseMs, intervalFallback));
    const maxBackoffMs = Math.max(backoffBaseMs, Math.max(10000, toPositiveInt(spec.maxBackoffMs, 300000)));
    const delay = Math.min(maxBackoffMs, backoffBaseMs * (2 ** Math.min(10, spec.consecutiveFailures - 1)));
    spec.currentBackoffMs = delay;
    spec.nextAttemptAt = nowMs + delay;

    const maxConsecutiveRestarts = Math.max(1, toPositiveInt(spec.maxConsecutiveRestarts, 5));
    const curRestarts = spec.consecutiveRestarts || 0;
    if (spec.restartExecutable && curRestarts >= maxConsecutiveRestarts) {
      spec.suspended = true;
      spec.suspendedAt = new Date(nowMs).toISOString();
      spec.suspendedReason = `Exceeded maxConsecutiveRestarts=${maxConsecutiveRestarts} for ${spec.targetUrl}`;
      const msg = `${spec.targetUrl} unreachable (fail #${spec.consecutiveFailures}); circuit breaker suspended after ${curRestarts} consecutive restarts`;
      appendWatchdogEvent(root, {
        id: spec.id,
        kind: spec.kind,
        event: 'circuit_breaker_suspended',
        message: msg,
        consecutiveFailures: spec.consecutiveFailures,
        consecutiveRestarts: curRestarts,
        maxConsecutiveRestarts
      });
      if (notifyPhones.length) {
        await pushPhoneAlert({ title: `Watchdog Suspended: ${spec.id}`, message: msg, targets: notifyPhones }).catch(() => {});
      }
      return {
        id: spec.id,
        kind: spec.kind,
        healthy: false,
        suspended: true,
        triggered: true,
        restartedPid: null,
        consecutiveFailures: spec.consecutiveFailures,
        consecutiveRestarts: curRestarts,
        message: msg
      };
    }

    let restartedPid = null;
    let spawnError = '';
    if (spec.restartExecutable) {
      try {
        const safeRestartExe = validateWatchdogRestartSpec(root, spec.restartExecutable, spec.restartArgs || []);
        if (spec.lastRestartedPid) {
          await killStaleWatchdogChild(spec.lastRestartedPid);
        }
        const child = spawn(safeRestartExe, spec.restartArgs || [], {
          cwd: root,
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });
        child.on('error', () => {});
        child.unref();
        restartedPid = child.pid || null;
        spec.lastRestartedPid = restartedPid;
        spec.consecutiveRestarts = curRestarts + 1;
      } catch (err) {
        spawnError = err?.message || String(err);
        spec.consecutiveRestarts = curRestarts + 1;
      }
    }
    const restartNote = restartedPid
      ? `; auto-restarted PID ${restartedPid} (${spec.consecutiveRestarts}/${maxConsecutiveRestarts})`
      : (spec.restartExecutable ? `; restart attempt failed (${spec.consecutiveRestarts}/${maxConsecutiveRestarts})${spawnError ? `: ${spawnError}` : ''}` : '');
    const msg = `${spec.targetUrl} unreachable (fail #${spec.consecutiveFailures})${restartNote}; next check in ${Math.round(delay / 1000)}s`;
    appendWatchdogEvent(root, {
      id: spec.id,
      kind: spec.kind,
      event: 'http_down',
      message: msg,
      restartedPid,
      backoffMs: delay,
      consecutiveFailures: spec.consecutiveFailures,
      consecutiveRestarts: spec.consecutiveRestarts || 0,
      nextAttemptAt: spec.nextAttemptAt
    });
    if (notifyPhones.length) {
      await pushPhoneAlert({ title: `Watchdog: ${spec.id}`, message: msg, targets: notifyPhones }).catch(() => {});
    }
    return {
      id: spec.id,
      kind: spec.kind,
      healthy: false,
      triggered: true,
      restartedPid,
      currentBackoffMs: delay,
      nextAttemptAt: spec.nextAttemptAt,
      consecutiveFailures: spec.consecutiveFailures,
      consecutiveRestarts: spec.consecutiveRestarts || 0,
      message: msg
    };
  }

  if (spec.kind === 'gpu_thermal') {
    const maxTempC = toPositiveInt(spec.maxTempC, 84);
    const tele = await sampleLocalPcTelemetry();
    const hotGpu = (tele.gpus || []).find((g) => (g.tempC || 0) >= maxTempC);
    if (!hotGpu) {
      return { id: spec.id, kind: spec.kind, healthy: true, triggered: false, gpus: tele.gpus };
    }
    const msg = `${tele.hostname} GPU ${hotGpu.name} reached ${hotGpu.tempC}C (>= ${maxTempC}C threshold)`;
    appendWatchdogEvent(root, { id: spec.id, kind: spec.kind, event: 'gpu_overheat', message: msg, gpu: hotGpu });
    if (notifyPhones.length) {
      await pushPhoneAlert({ title: 'GPU Thermal Alert', message: msg, targets: notifyPhones }).catch(() => {});
    }
    return { id: spec.id, kind: spec.kind, healthy: false, triggered: true, message: msg };
  }

  if (spec.kind === 'build_artifact' && spec.watchPath) {
    const absTarget = resolveJailedWatchPath(root, spec.watchPath);
    const minBytes = toPositiveInt(spec.minSizeBytes, 1);
    if (!fs.existsSync(absTarget)) {
      return { id: spec.id, kind: spec.kind, ready: false, triggered: false };
    }
    const st = fs.statSync(absTarget);
    if (!st.isFile() || st.size < minBytes) {
      return { id: spec.id, kind: spec.kind, ready: false, triggered: false, currentBytes: st.size };
    }
    if (spec.completedAt) {
      return { id: spec.id, kind: spec.kind, ready: true, triggered: false, alreadyCompletedAt: spec.completedAt };
    }
    spec.completedAt = new Date().toISOString();
    let streamOut = null;
    if (spec.autoStreamToPhones && notifyPhones.length) {
      streamOut = await streamToPhones({ filePath: absTarget, targets: notifyPhones }).catch((e) => ({ ok: false, error: e.message }));
    }
    const msg = `Artifact ready: ${path.basename(absTarget)} (${Math.round(st.size / 1024)} KB)${streamOut?.ok ? ' [streamed to phone]' : ''}`;
    appendWatchdogEvent(root, { id: spec.id, kind: spec.kind, event: 'artifact_ready', path: absTarget, sizeBytes: st.size, message: msg });
    if (notifyPhones.length) {
      await pushPhoneAlert({ title: `Build Ready: ${spec.id}`, message: msg, targets: notifyPhones }).catch(() => {});
    }
    return { id: spec.id, kind: spec.kind, ready: true, triggered: true, sizeBytes: st.size, streamOut, message: msg };
  }

  return { id: spec.id, kind: spec.kind, triggered: false };
}

function computeNextDelayMs(cur) {
  const now = Date.now();
  const nextAttemptAt = Number(cur.nextAttemptAt);
  if (Number.isFinite(nextAttemptAt) && nextAttemptAt > now) {
    return Math.max(1000, nextAttemptAt - now);
  }
  return Math.max(2000, toPositiveInt(cur.intervalMs, 15000));
}

function scheduleInMemoryTimer(root, spec) {
  const key = timerKey(root, spec.id);
  clearTimerEntry(key);
  if (!spec || spec.suspended || spec.completedAt) return;

  const entry = {
    timer: null,
    cancelled: false,
    clear() {
      this.cancelled = true;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
    }
  };
  activeTimers.set(key, entry);

  const arm = (delayMs) => {
    if (entry.cancelled || activeTimers.get(key) !== entry) return;
    entry.timer = setTimeout(async () => {
      if (entry.cancelled || activeTimers.get(key) !== entry) return;
      const map = loadWatchdogMap(root);
      const cur = map[spec.id];
      if (!cur || cur.suspended || cur.completedAt) {
        clearTimerEntry(key);
        return;
      }
      await evaluateSingleWatchdog(root, cur).catch(() => null);
      if (entry.cancelled || activeTimers.get(key) !== entry) return;
      const latestMap = loadWatchdogMap(root);
      if (!latestMap[spec.id]) {
        clearTimerEntry(key);
        return;
      }
      latestMap[spec.id] = cur;
      saveWatchdogMap(root, latestMap);
      if (cur.suspended || cur.completedAt) {
        clearTimerEntry(key);
        return;
      }
      arm(computeNextDelayMs(cur));
    }, delayMs);
    entry.timer.unref?.();
  };

  arm(computeNextDelayMs(spec));
}

export function registerWatchdog({
  root = defaultRoot,
  id,
  kind = 'build_artifact',
  targetUrl = '',
  watchPath = '',
  minSizeBytes = 1,
  maxTempC = 84,
  intervalMs = 15000,
  backoffBaseMs = 0,
  maxBackoffMs = 300000,
  maxConsecutiveRestarts = 5,
  restartExecutable = '',
  restartArgs = [],
  notifyPhones = ['s22', 'note'],
  autoStreamToPhones = false
} = {}) {
  if (targetUrl) validateWatchdogTargetUrl(targetUrl);
  if (watchPath) resolveJailedWatchPath(root, watchPath);
  if (restartExecutable) validateWatchdogRestartSpec(root, restartExecutable, restartArgs);
  if (isProtectedJevWriteTarget(watchPath || '', root)) {
    throw new Error('Watchdog cannot target protected Jev Notary files');
  }
  const cleanId = String(id || `${kind}-${randomUUID().slice(0, 6)}`).replace(/[^a-zA-Z0-9_.-]/g, '_');
  const map = loadWatchdogMap(root);
  const cleanIntervalMs = Math.max(2000, toPositiveInt(intervalMs, 15000));
  const cleanBackoffBaseMs = Math.max(2000, toPositiveInt(backoffBaseMs, cleanIntervalMs));
  const cleanMaxBackoffMs = Math.max(cleanBackoffBaseMs, Math.max(10000, toPositiveInt(maxBackoffMs, 300000)));
  const spec = {
    id: cleanId,
    kind,
    targetUrl,
    watchPath,
    minSizeBytes: toPositiveInt(minSizeBytes, 1),
    maxTempC: toPositiveInt(maxTempC, 84),
    intervalMs: cleanIntervalMs,
    backoffBaseMs: cleanBackoffBaseMs,
    maxBackoffMs: cleanMaxBackoffMs,
    maxConsecutiveRestarts: Math.max(1, toPositiveInt(maxConsecutiveRestarts, 5)),
    restartExecutable,
    restartArgs: Array.isArray(restartArgs) ? restartArgs : [],
    notifyPhones: Array.isArray(notifyPhones) ? notifyPhones : ['s22', 'note'],
    autoStreamToPhones: Boolean(autoStreamToPhones),
    createdAt: new Date().toISOString(),
    consecutiveFailures: 0,
    consecutiveRestarts: 0,
    currentBackoffMs: 0,
    nextAttemptAt: 0,
    suspended: false,
    suspendedAt: null,
    suspendedReason: '',
    completedAt: null
  };
  map[cleanId] = spec;
  saveWatchdogMap(root, map);
  scheduleInMemoryTimer(root, spec);
  appendWatchdogEvent(root, { id: cleanId, kind, event: 'registered' });
  return { ok: true, watchdog: spec };
}

export function listWatchdogs({ root = defaultRoot } = {}) {
  return Object.values(loadWatchdogMap(root));
}

export function removeWatchdog({ root = defaultRoot, id } = {}) {
  clearTimerEntry(timerKey(root, id));
  const map = loadWatchdogMap(root);
  const existed = Boolean(map[id]);
  delete map[id];
  saveWatchdogMap(root, map);
  return { ok: true, id, removed: existed };
}

export function resumeWatchdog({ root = defaultRoot, id } = {}) {
  if (!id) return { ok: false, error: 'Watchdog id is required' };
  const map = loadWatchdogMap(root);
  const spec = map[id];
  if (!spec) return { ok: false, id, error: 'Watchdog not found' };
  spec.consecutiveFailures = 0;
  spec.consecutiveRestarts = 0;
  spec.currentBackoffMs = 0;
  spec.nextAttemptAt = 0;
  spec.suspended = false;
  spec.suspendedAt = null;
  spec.suspendedReason = '';
  saveWatchdogMap(root, map);
  appendWatchdogEvent(root, { id: spec.id, kind: spec.kind, event: 'resumed' });
  if (!spec.completedAt) {
    scheduleInMemoryTimer(root, spec);
  }
  return { ok: true, watchdog: spec };
}

export async function rehydrateWatchdogs({ roots = [], root } = {}) {
  const candidates = [...(Array.isArray(roots) ? roots : []), root];
  const seen = new Set();
  const rehydratedIds = [];
  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string' || !raw.trim()) continue;
    const resolved = path.resolve(raw);
    const normKey = normalizeWatchdogRoot(resolved);
    if (seen.has(normKey)) continue;
    seen.add(normKey);
    const configPath = path.join(resolved, '.agents', 'watchdogs.json');
    if (!fs.existsSync(configPath)) continue;
    let map = {};
    try {
      map = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
    } catch {
      continue;
    }
    for (const spec of Object.values(map)) {
      if (!spec || !spec.id || spec.completedAt || spec.suspended) continue;
      scheduleInMemoryTimer(resolved, spec);
      rehydratedIds.push(spec.id);
    }
  }
  return { ok: true, count: rehydratedIds.length, rehydratedIds };
}

export function stopAllWatchdogs() {
  for (const entry of activeTimers.values()) {
    entry.clear();
  }
  activeTimers.clear();
}

export function getActiveWatchdogCount() {
  return activeTimers.size;
}

export async function runWatchdogTick({ root = defaultRoot, id = '', nowMs = Date.now(), force = false } = {}) {
  const initialMap = loadWatchdogMap(root);
  const targetIds = id ? (initialMap[id] ? [id] : []) : Object.keys(initialMap);
  const checked = [];
  for (const targetId of targetIds) {
    const preMap = loadWatchdogMap(root);
    const spec = preMap[targetId];
    if (!spec) continue;
    checked.push(await evaluateSingleWatchdog(root, spec, { nowMs, force }));
    const latestMap = loadWatchdogMap(root);
    if (latestMap[targetId]) {
      latestMap[targetId] = spec;
      saveWatchdogMap(root, latestMap);
    }
  }
  return { ok: true, checked };
}
