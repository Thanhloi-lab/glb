#!/usr/bin/env node
/**
 * cloud-swarm-sandbox.mjs — Hardened Silent Virtual Desktop & Second-Screen Cloud Gemini Multi-Agent Swarm
 * Runs 1 Carbon Architect window + 1..3 parallel Hydrogen Executor windows silently inside:
 *   - WinSta0\ComputerMCP_Sandbox (Win32 CreateDesktopW — 0 visible windows, 0 taskbar icons, 0 focus stealing)
 *   - OR specialized second screen (\\.\DISPLAY2 non-activating 2x2 grid)
 *   - OR temporary setup_login mode for 1-time Google sign-in
 * Hardened against cross-world event forgery (evaluates strictly in Extension Isolated World via CDP),
 * URL/flag injection, concurrent start/stop races, Turn-2 stale response races, and event-loop blocking.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { detectPythonExecutable, resolveExecutable, assertAllowedHostExecutable } from '../bridge/bridge-schemas.mjs';
import { resolveBridgeAliasArgv } from '../../ecosystem-cli.mjs';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '../..');

const DEFAULT_CDP_PORT = Number(process.env.MCP_SWARM_CDP_PORT || 9333);
const DEFAULT_DESKTOP_NAME = process.env.MCP_SWARM_DESKTOP || 'ComputerMCP_Sandbox';
const SANDBOX_STATE_DIR = path.join(__dirname, '.agents', 'swarm-sandbox');
const PROFILE_DIR = path.join(__dirname, '.agents', 'chrome-swarm-profile');
const EXTENSION_DIR = path.join(__dirname, 'chrome-extension');
const PY_HELPER = path.join(__dirname, 'win-virtual-sandbox.py');
const STATE_JSON = path.join(SANDBOX_STATE_DIR, 'sandbox-state.json');
const RUNS_DIR = path.join(SANDBOX_STATE_DIR, 'runs');
const MAX_ACTIVE_RUNS = 32;
const DISPLAY_CACHE_TTL_MS = 15000;

fs.mkdirSync(RUNS_DIR, { recursive: true });

export const DEFAULT_SLOTS = Object.freeze([
  { slotId: 'architect', label: 'Architect (Carbon)', role: 'planner_verifier', tier: 'carbon' },
  { slotId: 'worker-1', label: 'Executor 1 (Hydrogen)', role: 'executor', tier: 'hydrogen' },
  { slotId: 'worker-2', label: 'Executor 2 (Hydrogen)', role: 'executor', tier: 'hydrogen' },
  { slotId: 'worker-3', label: 'Executor 3 (Hydrogen)', role: 'executor', tier: 'hydrogen' }
]);

const slotTargets = new Map();
const activeRuns = new Map();
const portLocks = new Map();
let cachedDisplays = { at: 0, monitors: [] };

export class SandboxOfflineError extends Error {
  constructor(msg = 'Sandbox browser is currently offline. Start Silent Virtual Desktop first.') {
    super(msg);
    this.code = 'SANDBOX_OFFLINE';
  }
}

export function assertAllowedSandboxUrl(rawUrl, { allowDataHtml = true } = {}) {
  const u = String(rawUrl || '').trim();
  if (!u || /["\r\n\0]/.test(u)) {
    throw new Error('Blocked sandbox URL containing forbidden quote or control characters');
  }
  const low = u.toLowerCase();
  if (low === 'about:blank') return u;
  if (allowDataHtml && low.startsWith('data:text/html,')) return u;
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error(`Malformed sandbox URL: ${u}`);
  }
  if (parsed.protocol === 'https:') return u;
  if (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')) return u;
  throw new Error(`Blocked unsafe sandbox URL scheme "${parsed.protocol}" (only https:, loopback http:, about:blank allowed)`);
}

function withSandboxLock(cdpPort, fn) {
  const key = Number(cdpPort) || DEFAULT_CDP_PORT;
  const prev = portLocks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  portLocks.set(key, prev.then(() => gate, () => gate));
  return prev.then(fn).finally(() => {
    release();
    if (portLocks.get(key) === gate) portLocks.delete(key);
  });
}

function recordActiveRun(runId, record) {
  activeRuns.set(runId, record);
  while (activeRuns.size > MAX_ACTIVE_RUNS) {
    const oldest = activeRuns.keys().next().value;
    if (oldest === undefined) break;
    activeRuns.delete(oldest);
  }
}

function loadPersistedState() {
  try {
    if (fs.existsSync(STATE_JSON)) {
      return JSON.parse(fs.readFileSync(STATE_JSON, 'utf8'));
    }
  } catch {}
  return { mode: 'hidden_desktop', cdpPort: DEFAULT_CDP_PORT, pid: null, desktop: `WinSta0\\${DEFAULT_DESKTOP_NAME}`, slots: {} };
}

function savePersistedState(patch = {}) {
  const cur = loadPersistedState();
  const slotsObj = {};
  for (const [k, v] of slotTargets.entries()) slotsObj[k] = v;
  const next = { ...cur, ...patch, slots: Object.keys(slotsObj).length ? slotsObj : (patch.slots ?? cur.slots ?? {}), updatedAt: new Date().toISOString() };
  fs.mkdirSync(SANDBOX_STATE_DIR, { recursive: true });
  fs.writeFileSync(STATE_JSON, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

{
  const init = loadPersistedState();
  for (const [k, v] of Object.entries(init.slots || {})) {
    if (v?.targetId) slotTargets.set(k, v);
  }
}

async function runPyHelperAsync(args, timeoutMs = 18000) {
  const pyBin = detectPythonExecutable();
  const { stdout } = await execFileAsync(pyBin, ['-P', PY_HELPER, ...args], {
    cwd: __dirname,
    encoding: 'utf8',
    windowsHide: true,
    timeout: timeoutMs
  });
  return JSON.parse(String(stdout || '').trim());
}

async function getMonitorsCached(force = false) {
  if (!force && cachedDisplays.monitors.length > 0 && (Date.now() - cachedDisplays.at) < DISPLAY_CACHE_TTL_MS) {
    return cachedDisplays.monitors;
  }
  const res = await runPyHelperAsync(['displays'], 6000).catch(() => ({ monitors: cachedDisplays.monitors }));
  cachedDisplays = { at: Date.now(), monitors: res.monitors || [] };
  return cachedDisplays.monitors;
}

export async function cdpFetchJson(pathname, cdpPort = DEFAULT_CDP_PORT, timeoutMs = 2000) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${cdpPort}${pathname}`, {
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch {
    throw new SandboxOfflineError();
  }
  if (!res.ok) throw new Error(`CDP HTTP ${res.status} on ${pathname}`);
  return res.json();
}

export async function isSandboxBrowserOnline(cdpPort = DEFAULT_CDP_PORT) {
  try {
    const ver = await cdpFetchJson('/json/version', cdpPort, 1500);
    return { online: true, browser: ver.Browser, wsBrowserUrl: ver.webSocketDebuggerUrl };
  } catch {
    return { online: false, browser: null, wsBrowserUrl: null };
  }
}

export async function cdpCall(wsUrl, method, params = {}, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const id = 1;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error(`CDP timeout calling ${method}`)), timeoutMs);

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id, method, params }));
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        if (msg.id !== id) return;
        if (msg.error) finish(new Error(`CDP ${method} error: ${msg.error.message || JSON.stringify(msg.error)}`));
        else finish(null, msg.result);
      } catch (err) {
        finish(err);
      }
    });
    ws.addEventListener('error', (ev) => {
      finish(new Error(`CDP WebSocket error on ${method}: ${ev?.message || 'connection failed'}`));
    });
    ws.addEventListener('close', () => {
      finish(new Error(`CDP WebSocket closed before response on ${method}`));
    });
  });
}

async function cdpEvaluateInExtensionIsolatedWorld(wsUrl, action, payload = {}, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    let isolatedContextId = null;
    let defaultContextId = null;
    let evalSent = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(contextWaitTimer);
      try { ws.close(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };
    const timer = setTimeout(() => finish(new Error(`CDP isolated-world RPC timeout (${action})`)), timeoutMs);
    let contextWaitTimer = null;

    const sendEval = () => {
      if (evalSent || settled) return;
      evalSent = true;
      if (isolatedContextId !== null) {
        const expr = `(async () => {
          const ctrl = window._geminiAutoPilotController;
          if (!ctrl || typeof ctrl.sandboxRpc !== 'function') {
            return { ok: false, error: 'autopilot_controller_not_ready' };
          }
          return await ctrl.sandboxRpc(${JSON.stringify(action)}, ${JSON.stringify(payload)});
        })()`;
        ws.send(JSON.stringify({
          id: 2,
          method: 'Runtime.evaluate',
          params: { contextId: isolatedContextId, expression: expr, awaitPromise: true, returnByValue: true }
        }));
      } else {
        const fallbackExpr = `({
          ok: true,
          fallbackDom: true,
          visibilityState: document.visibilityState,
          title: document.title,
          url: location.href,
          needsLogin: location.hostname === 'accounts.google.com' || /\\bSign in\\b/i.test(document.title || '')
        })`;
        const params = { expression: fallbackExpr, returnByValue: true };
        if (defaultContextId !== null) params.contextId = defaultContextId;
        ws.send(JSON.stringify({ id: 2, method: 'Runtime.evaluate', params }));
      }
    };

    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.enable', params: {} }));
      contextWaitTimer = setTimeout(sendEval, 260);
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
        if (msg.method === 'Runtime.executionContextCreated') {
          const ctx = msg.params?.context;
          if (ctx?.auxData?.isDefault && defaultContextId === null) {
            defaultContextId = ctx.id;
          }
          if (ctx?.auxData?.isDefault === false && String(ctx.origin || '').startsWith('chrome-extension://')) {
            isolatedContextId = ctx.id;
            clearTimeout(contextWaitTimer);
            sendEval();
          }
          return;
        }
        if (msg.id === 2) {
          if (msg.error) finish(new Error(msg.error.message || JSON.stringify(msg.error)));
          else finish(null, msg.result?.value || { ok: false, error: 'empty_isolated_eval' });
        }
      } catch (err) {
        finish(err);
      }
    });
    ws.addEventListener('error', (ev) => finish(new Error(`CDP error: ${ev?.message || 'ws_error'}`)));
    ws.addEventListener('close', () => finish(new Error('CDP closed before isolated-world RPC completed')));
  });
}

async function startSandboxBrowserUnlocked({
  mode = 'hidden_desktop',
  cdpPort = DEFAULT_CDP_PORT,
  startUrl = 'https://gemini.google.com/app',
  forceRestart = false
} = {}) {
  const validUrl = assertAllowedSandboxUrl(startUrl);
  const saved = loadPersistedState();
  const live = await isSandboxBrowserOnline(cdpPort);
  if (live.online && !forceRestart && saved.mode === mode) {
    return { ok: true, alreadyRunning: true, mode: saved.mode, desktop: saved.desktop, cdpPort, browser: live.browser };
  }
  if (live.online) {
    await runPyHelperAsync(['stop', '--cdp-port', String(cdpPort)]);
    slotTargets.clear();
    await new Promise((r) => setTimeout(r, 650));
  }
  const launched = await runPyHelperAsync([
    'launch',
    '--mode', mode,
    '--desktop-name', DEFAULT_DESKTOP_NAME,
    '--cdp-port', String(cdpPort),
    '--profile-dir', PROFILE_DIR,
    '--extension-dir', EXTENSION_DIR,
    '--start-url', validUrl
  ], 22000);

  let ready = null;
  for (let i = 0; i < 25; i++) {
    const check = await isSandboxBrowserOnline(cdpPort);
    if (check.online) {
      ready = check;
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!ready?.online) {
    throw new Error(`Sandbox Chrome spawned (pid ${launched.pid}) but CDP :${cdpPort} did not come online`);
  }

  cachedDisplays = { at: Date.now(), monitors: launched.monitors || [] };
  savePersistedState({
    mode: launched.effectiveMode,
    requestedMode: launched.requestedMode,
    fallbackReason: launched.fallbackReason,
    desktop: launched.desktop,
    pid: launched.pid,
    cdpPort,
    slots: {}
  });

  return { ok: true, alreadyRunning: false, ...launched, browser: ready.browser };
}

export async function startSandboxBrowser(opts = {}) {
  const cdpPort = opts.cdpPort ?? DEFAULT_CDP_PORT;
  return withSandboxLock(cdpPort, () => startSandboxBrowserUnlocked(opts));
}

export async function stopSandboxBrowser(cdpPort = DEFAULT_CDP_PORT) {
  return withSandboxLock(cdpPort, async () => {
    const res = await runPyHelperAsync(['stop', '--cdp-port', String(cdpPort)]);
    slotTargets.clear();
    savePersistedState({ pid: null, slots: {} });
    return { ok: true, ...res };
  });
}

export async function listPageTargets(cdpPort = DEFAULT_CDP_PORT) {
  const list = await cdpFetchJson('/json/list', cdpPort, 2500);
  return list.filter((t) => t.type === 'page' && !String(t.url || '').startsWith('chrome-extension://') && !String(t.url || '').startsWith('devtools://'));
}

export async function ensureAgentWindowPool({
  mode = null,
  workerCount = 2,
  cdpPort = DEFAULT_CDP_PORT,
  targetUrl = 'https://gemini.google.com/app'
} = {}) {
  const validUrl = assertAllowedSandboxUrl(targetUrl);
  return withSandboxLock(cdpPort, async () => {
    const saved = loadPersistedState();
    const desiredMode = mode || saved.mode || 'hidden_desktop';
    await startSandboxBrowserUnlocked({ mode: desiredMode, cdpPort, startUrl: validUrl });
    const ver = await cdpFetchJson('/json/version', cdpPort, 2500);
    const browserWs = ver.webSocketDebuggerUrl;

    const clampedWorkers = Math.max(1, Math.min(3, Number(workerCount) || 2));
    const desiredSlots = DEFAULT_SLOTS.slice(0, 1 + clampedWorkers);
    const pages = await listPageTargets(cdpPort);
    const claimedIds = new Set();

    for (const spec of desiredSlots) {
      const existing = slotTargets.get(spec.slotId);
      const match = existing && pages.find((p) => p.id === existing.targetId);
      if (match && !claimedIds.has(match.id)) {
        claimedIds.add(match.id);
        slotTargets.set(spec.slotId, { ...spec, targetId: match.id, updatedAt: Date.now() });
      } else {
        slotTargets.delete(spec.slotId);
      }
    }

    for (const spec of desiredSlots) {
      if (slotTargets.has(spec.slotId)) continue;
      const freePage = pages.find((p) => !claimedIds.has(p.id));
      if (freePage) {
        claimedIds.add(freePage.id);
        if (freePage.url === 'about:blank' && freePage.webSocketDebuggerUrl) {
          await cdpCall(freePage.webSocketDebuggerUrl, 'Page.navigate', { url: validUrl }).catch(() => {});
        }
        slotTargets.set(spec.slotId, { ...spec, targetId: freePage.id, updatedAt: Date.now() });
      } else {
        const created = await cdpCall(browserWs, 'Target.createTarget', {
          url: validUrl,
          newWindow: true,
          background: false,
          width: 1280,
          height: 860
        });
        claimedIds.add(created.targetId);
        slotTargets.set(spec.slotId, { ...spec, targetId: created.targetId, updatedAt: Date.now() });
      }
    }

    const latestState = savePersistedState();
    if (latestState.mode === 'second_screen') {
      await runPyHelperAsync(['tile-second-screen', '--cdp-port', String(cdpPort)]).catch(() => {});
    }
    return getSandboxFullStatus(cdpPort);
  });
}

export async function resolveSlotTarget(slotId, cdpPort = DEFAULT_CDP_PORT) {
  const pages = await listPageTargets(cdpPort);
  const bound = slotTargets.get(slotId);
  if (bound) {
    const found = pages.find((p) => p.id === bound.targetId);
    if (found) return { slot: bound, page: found };
  }
  const ownedByOtherSlots = new Set();
  for (const [otherSlot, rec] of slotTargets.entries()) {
    if (otherSlot !== slotId && rec?.targetId) ownedByOtherSlots.add(rec.targetId);
  }
  const spec = DEFAULT_SLOTS.find((s) => s.slotId === slotId);
  if (!spec) throw new Error(`Unknown sandbox slotId "${slotId}"`);
  const unboundPage = pages.find((p) => !ownedByOtherSlots.has(p.id));
  if (unboundPage) {
    const next = { ...spec, targetId: unboundPage.id, updatedAt: Date.now() };
    slotTargets.set(slotId, next);
    savePersistedState();
    return { slot: next, page: unboundPage };
  }
  throw new Error(`Slot "${slotId}" has no active unbound window (call ensure-pool first)`);
}

export async function evalSlotSandboxRpc(slotId, action, payload = {}, cdpPort = DEFAULT_CDP_PORT) {
  const { slot, page } = await resolveSlotTarget(slotId, cdpPort);
  const value = await cdpEvaluateInExtensionIsolatedWorld(page.webSocketDebuggerUrl, action, payload, 10000);
  return {
    slotId: slot.slotId,
    tier: slot.tier,
    targetId: page.id,
    ...value
  };
}

export async function captureSlotScreenshot(slotId, { quality = 65, cdpPort = DEFAULT_CDP_PORT } = {}) {
  const { slot, page } = await resolveSlotTarget(slotId, cdpPort);
  const shot = await cdpCall(page.webSocketDebuggerUrl, 'Page.captureScreenshot', {
    format: 'jpeg',
    quality: Math.max(25, Math.min(92, Number(quality) || 65)),
    fromSurface: true
  }, 8000);
  const metrics = await cdpCall(page.webSocketDebuggerUrl, 'Runtime.evaluate', {
    expression: `({ width: window.innerWidth, height: window.innerHeight, visibilityState: document.visibilityState, title: document.title, url: location.href })`,
    returnByValue: true
  }, 4000).catch(() => null);
  return {
    ok: true,
    slotId: slot.slotId,
    label: slot.label,
    tier: slot.tier,
    mimeType: 'image/jpeg',
    base64: shot.data,
    viewport: metrics?.result?.value || { width: 1280, height: 860, visibilityState: 'visible' }
  };
}

export async function sendSlotRemoteInput(slotId, input = {}, cdpPort = DEFAULT_CDP_PORT) {
  const { page } = await resolveSlotTarget(slotId, cdpPort);
  const ws = page.webSocketDebuggerUrl;
  if (input.type === 'click') {
    const x = Math.max(0, Math.min(8192, Math.round(Number(input.x) || 0)));
    const y = Math.max(0, Math.min(8192, Math.round(Number(input.y) || 0)));
    await cdpCall(ws, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await cdpCall(ws, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    return { ok: true, action: 'click', x, y };
  }
  if (input.type === 'text') {
    const txt = String(input.text || '').slice(0, 32000);
    await cdpCall(ws, 'Input.insertText', { text: txt });
    return { ok: true, action: 'text', length: txt.length };
  }
  if (input.type === 'key') {
    const key = String(input.key || 'Enter');
    const code = key === 'Enter' ? 13 : (key === 'Escape' ? 27 : (key === 'Backspace' ? 8 : 0));
    await cdpCall(ws, 'Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await cdpCall(ws, 'Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    return { ok: true, action: 'key', key };
  }
  if (input.type === 'navigate' && input.url) {
    const safeUrl = assertAllowedSandboxUrl(input.url, { allowDataHtml: false });
    await cdpCall(ws, 'Page.navigate', { url: safeUrl });
    return { ok: true, action: 'navigate', url: safeUrl };
  }
  throw new Error(`Unsupported remote input type: ${input.type}`);
}

export async function getSandboxFullStatus(cdpPort = DEFAULT_CDP_PORT) {
  const persisted = loadPersistedState();
  const [monitors, live] = await Promise.all([
    getMonitorsCached(false),
    isSandboxBrowserOnline(cdpPort)
  ]);
  let slots = [];
  if (live.online) {
    const pages = await listPageTargets(cdpPort).catch(() => []);
    slots = await Promise.all(DEFAULT_SLOTS.map(async (spec) => {
      const bound = slotTargets.get(spec.slotId);
      const page = bound ? pages.find((p) => p.id === bound.targetId) : null;
      if (!page) return { ...spec, online: false };
      const rpc = await evalSlotSandboxRpc(spec.slotId, 'status', {}, cdpPort).catch(() => ({ ok: false }));
      return {
        ...spec,
        online: true,
        targetId: page.id,
        pageTitle: page.title,
        pageUrl: page.url,
        ...rpc
      };
    }));
  }
  return {
    ok: true,
    online: live.online,
    browser: live.browser,
    mode: persisted.mode || 'hidden_desktop',
    desktop: persisted.desktop || `WinSta0\\${DEFAULT_DESKTOP_NAME}`,
    fallbackReason: persisted.fallbackReason || null,
    cdpPort,
    profileDir: PROFILE_DIR,
    monitors,
    hasSecondMonitor: monitors.some((m) => !m.primary),
    slots,
    runs: [...activeRuns.values()].slice(-8)
  };
}

export function validateAndResolveOracle(oracle, workspaceRoot) {
  if (!oracle || !oracle.executable) return null;
  const rawExec = String(oracle.executable).trim();
  const resolvedExec = resolveExecutable(rawExec);
  assertAllowedHostExecutable(rawExec, resolvedExec, workspaceRoot || __dirname, {});
  const rawArgs = Array.isArray(oracle.args) ? oracle.args.map(String) : [];
  const finalArgs = resolveBridgeAliasArgv(rawExec, resolvedExec, rawArgs, workspaceRoot || __dirname, __dirname);
  return {
    executable: resolvedExec,
    args: finalArgs,
    timeoutMs: Math.max(1000, Math.min(300000, Number(oracle.timeoutMs) || 60000))
  };
}

function runLocalOracleCheck(oracle, cwd) {
  let validated;
  try {
    validated = validateAndResolveOracle(oracle, cwd);
  } catch (err) {
    return Promise.resolve({ passed: false, exitCode: 126, stdout: '', stderr: err.message });
  }
  if (!validated) return Promise.resolve({ passed: true, skipped: true });
  return new Promise((resolve) => {
    const child = spawn(validated.executable, validated.args, {
      cwd: cwd || __dirname,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      resolve({ passed: false, timedOut: true, stdout, stderr });
    }, validated.timeoutMs);
    child.stdout.on('data', (c) => { stdout += String(c); if (stdout.length > 16000) stdout = stdout.slice(-16000); });
    child.stderr.on('data', (c) => { stderr += String(c); if (stderr.length > 16000) stderr = stderr.slice(-16000); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ passed: code === 0, exitCode: code, stdout, stderr });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ passed: false, exitCode: 1, stdout, stderr: err.message });
    });
  });
}

export function hasNewTurnSettled(statusSnapshot, baseline = { baselineCount: 0, baselineText: '' }, sawGenerating = false) {
  if (!statusSnapshot?.ok || statusSnapshot.generating || statusSnapshot.pending) return false;
  if (sawGenerating) return true;
  const countIncreased = typeof statusSnapshot.responseCount === 'number' &&
    statusSnapshot.responseCount > (baseline.baselineCount ?? 0);
  const textChanged = Boolean(statusSnapshot.lastResponse) &&
    statusSnapshot.lastResponse !== (baseline.baselineText ?? '');
  return countIncreased || textChanged;
}

async function waitForSlotTurnCompletion(slotId, baseline = {}, cdpPort = DEFAULT_CDP_PORT, maxWaitMs = 300000) {
  const deadline = Date.now() + maxWaitMs;
  let sawGenerating = false;
  let quietChecks = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const st = await evalSlotSandboxRpc(slotId, 'status', {}, cdpPort).catch(() => null);
    if (!st?.ok) continue;
    if (st.generating || st.pending) {
      sawGenerating = true;
      quietChecks = 0;
      continue;
    }
    if (hasNewTurnSettled(st, baseline, sawGenerating)) {
      quietChecks++;
      if (quietChecks >= 2) return st;
    }
  }
  throw new Error(`Timed out waiting for slot "${slotId}" response completion`);
}

export async function dispatchParallelSwarm({
  goal = '',
  lanes = [],
  connectors = ['Local MCP'],
  mode = null,
  notifyArchitect = true,
  cdpPort = DEFAULT_CDP_PORT,
  workspaceRoot = __dirname
} = {}) {
  const runId = `swarm-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`;
  const callerSuppliedLanes = Array.isArray(lanes) && lanes.length > 0;
  const workerCount = Math.max(1, Math.min(3, callerSuppliedLanes ? lanes.length : 2));
  await ensureAgentWindowPool({ mode, workerCount, cdpPort });

  const runRecord = {
    runId,
    goal,
    status: 'running',
    startedAt: new Date().toISOString(),
    lanes: [],
    architectReviewDispatched: false
  };
  recordActiveRun(runId, runRecord);

  let effectiveLanes = callerSuppliedLanes ? lanes : null;
  if (!effectiveLanes) {
    if (!goal.trim()) throw new Error('Provide either goal or explicit lanes[]');
    const planPrompt = [
      `You are the Carbon Swarm Architect. Decompose this goal into ${workerCount} disjoint parallel execution lanes for Hydrogen workers.`,
      `Goal: ${goal}`,
      `Reply with a fenced \`\`\`json block containing {"lanes":[{"id":"lane-1","title":"...","owns":["..."],"prompt":"..."}]}.`
    ].join('\n');
    const dispArch = await evalSlotSandboxRpc('architect', 'dispatch_prompt', { tier: 'carbon', prompt: planPrompt, connectors }, cdpPort);
    const archDone = await waitForSlotTurnCompletion('architect', dispArch, cdpPort, 240000);
    const jsonMatch = (archDone.lastResponse || '').match(/```json\s*([\s\S]*?)```/i);
    if (jsonMatch) {
      try {
        const parsed = JSON.parse(jsonMatch[1]);
        if (Array.isArray(parsed?.lanes) && parsed.lanes.length > 0) {
          effectiveLanes = parsed.lanes.slice(0, 3).map((l) => ({
            id: String(l.id || ''),
            title: String(l.title || ''),
            owns: Array.isArray(l.owns) ? l.owns.map(String) : [],
            prompt: String(l.prompt || goal)
          }));
        }
      } catch {}
    }
    if (!effectiveLanes) {
      effectiveLanes = [{ id: 'lane-1', title: 'Primary Execution Lane', prompt: goal }];
    }
  }

  const workerPromises = effectiveLanes.slice(0, 3).map(async (lane, idx) => {
    const slotId = `worker-${idx + 1}`;
    const laneConns = Array.isArray(lane.connectors) && lane.connectors.length ? lane.connectors : connectors;
    const trustedOracle = callerSuppliedLanes ? lane.oracle : null;
    const laneState = {
      id: lane.id || `lane-${idx + 1}`,
      title: lane.title || `Lane ${idx + 1}`,
      slotId,
      tier: 'hydrogen',
      status: 'dispatched',
      rounds: 0,
      oraclePassed: null,
      excerpt: ''
    };
    runRecord.lanes.push(laneState);

    let lastDispatch = await evalSlotSandboxRpc(slotId, 'dispatch_prompt', {
      tier: 'hydrogen',
      prompt: lane.prompt,
      connectors: laneConns
    }, cdpPort);

    for (let round = 1; round <= 3; round++) {
      laneState.rounds = round;
      const done = await waitForSlotTurnCompletion(slotId, lastDispatch, cdpPort, 300000);
      laneState.excerpt = (done.lastResponse || '').slice(-1500);
      const oracleRes = await runLocalOracleCheck(trustedOracle, workspaceRoot);
      if (oracleRes.passed) {
        laneState.oraclePassed = true;
        laneState.status = 'completed';
        return laneState;
      }
      laneState.oraclePassed = false;
      if (round < 3) {
        const repairPrompt = `Local Pre-Carbon Oracle failed (Round ${round}/2). Fix the root cause before Carbon verification:\n${(oracleRes.stderr || oracleRes.stdout || '').slice(-1800)}`;
        lastDispatch = await evalSlotSandboxRpc(slotId, 'dispatch_prompt', { tier: 'hydrogen', prompt: repairPrompt, connectors: laneConns }, cdpPort);
      } else {
        laneState.status = 'escalated_to_carbon';
      }
    }
    return laneState;
  });

  await Promise.all(workerPromises);

  if (notifyArchitect) {
    const summaryLines = runRecord.lanes.map((l) => `- [${l.slotId} / ${l.id}] status=${l.status} rounds=${l.rounds}\n  Summary: ${l.excerpt.slice(0, 400).replace(/\r?\n/g, ' ')}`);
    const judgePrompt = [
      `All ${runRecord.lanes.length} parallel Hydrogen worker lane(s) reached the Swarm Barrier for goal: "${goal || 'Parallel Swarm Run'}".`,
      ...summaryLines,
      `Perform adversarial Carbon verification across the touched files, verify invariants, and finalize.`
    ].join('\n');
    await evalSlotSandboxRpc('architect', 'dispatch_prompt', { tier: 'carbon', prompt: judgePrompt, connectors }, cdpPort).catch(() => {});
    runRecord.architectReviewDispatched = true;
  }

  runRecord.status = 'completed';
  runRecord.finishedAt = new Date().toISOString();
  await fsp.writeFile(path.join(RUNS_DIR, `${runId}.json`), JSON.stringify(runRecord, null, 2) + '\n', 'utf8');
  return runRecord;
}

export async function handleSwarmSandboxHttp({ req, url, route, send, cleanProtoObj, bridge }) {
  const readJsonBody = async () => {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > 262144) throw new Error('Payload too large');
    }
    return cleanProtoObj(raw.trim() ? JSON.parse(raw) : {});
  };

  try {
    if (req.method === 'GET' && route === '/api/swarm-sandbox/status') {
      return send(200, await getSandboxFullStatus());
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/ensure-pool') {
      const body = await readJsonBody();
      return send(200, await ensureAgentWindowPool({
        mode: body.mode || null,
        workerCount: body.workerCount ?? 2,
        targetUrl: body.targetUrl || 'https://gemini.google.com/app'
      }));
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/switch-mode') {
      const body = await readJsonBody();
      const targetMode = body.mode || 'hidden_desktop';
      await startSandboxBrowser({
        mode: targetMode,
        startUrl: body.startUrl || 'https://gemini.google.com/app',
        forceRestart: true
      });
      return send(200, await ensureAgentWindowPool({ mode: targetMode, workerCount: body.workerCount ?? 2 }));
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/stop') {
      return send(200, await stopSandboxBrowser());
    }
    if (req.method === 'GET' && route === '/api/swarm-sandbox/screenshot') {
      const slotId = url.searchParams.get('slot') || 'architect';
      const quality = Number(url.searchParams.get('quality') || 65);
      return send(200, await captureSlotScreenshot(slotId, { quality }));
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/input') {
      const body = await readJsonBody();
      return send(200, await sendSlotRemoteInput(body.slotId || 'architect', body));
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/rpc') {
      const body = await readJsonBody();
      return send(200, await evalSlotSandboxRpc(body.slotId || 'architect', body.action || 'status', body));
    }
    if (req.method === 'POST' && route === '/api/swarm-sandbox/dispatch') {
      const body = await readJsonBody();
      if (body.background !== false) {
        const bgId = `bg-${Date.now().toString(36)}`;
        void dispatchParallelSwarm({ ...body, workspaceRoot: bridge?.root || __dirname }).catch((err) => {
          console.error('[SwarmSandbox] dispatch error:', err.message);
        });
        return send(200, { ok: true, accepted: true, dispatchId: bgId });
      }
      return send(200, await dispatchParallelSwarm({ ...body, workspaceRoot: bridge?.root || __dirname }));
    }
    return send(404, { error: `Unknown swarm-sandbox route: ${route}` });
  } catch (err) {
    if (err instanceof SandboxOfflineError || err?.code === 'SANDBOX_OFFLINE') {
      return send(409, { ok: false, offline: true, error: err.message });
    }
    return send(400, { ok: false, error: err?.message || String(err) });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const [sub = 'status', ...rest] = process.argv.slice(2);
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) {
      const k = rest[i].slice(2);
      const nxt = rest[i + 1];
      if (nxt !== undefined && !nxt.startsWith('--')) { flags[k] = nxt; i++; }
      else flags[k] = true;
    }
  }
  (async () => {
    if (sub === 'status') {
      console.log(JSON.stringify(await getSandboxFullStatus(), null, 2));
    } else if (sub === 'start' || sub === 'ensure-pool') {
      console.log(JSON.stringify(await ensureAgentWindowPool({
        mode: flags.mode || 'hidden_desktop',
        workerCount: Number(flags.workers || 2),
        targetUrl: flags.url || 'https://gemini.google.com/app'
      }), null, 2));
    } else if (sub === 'switch-mode') {
      const m = flags.mode || 'hidden_desktop';
      await startSandboxBrowser({ mode: m, forceRestart: true, startUrl: flags.url || 'https://gemini.google.com/app' });
      console.log(JSON.stringify(await ensureAgentWindowPool({ mode: m, workerCount: Number(flags.workers || 2) }), null, 2));
    } else if (sub === 'stop') {
      console.log(JSON.stringify(await stopSandboxBrowser(), null, 2));
    } else if (sub === 'screenshot') {
      const shot = await captureSlotScreenshot(flags.slot || 'architect', { quality: Number(flags.quality || 70) });
      if (flags.out) {
        fs.mkdirSync(path.dirname(flags.out), { recursive: true });
        fs.writeFileSync(flags.out, Buffer.from(shot.base64, 'base64'));
        console.log(JSON.stringify({ ok: true, slotId: shot.slotId, out: flags.out, viewport: shot.viewport }, null, 2));
      } else {
        console.log(JSON.stringify({ ...shot, base64: `<${shot.base64.length} chars>` }, null, 2));
      }
    } else if (sub === 'rpc') {
      console.log(JSON.stringify(await evalSlotSandboxRpc(flags.slot || 'architect', flags.action || 'status', {
        tier: flags.tier,
        prompt: flags.prompt,
        connectors: flags.connectors ? String(flags.connectors).split(',') : undefined
      }), null, 2));
    } else {
      throw new Error(`Unknown swarm-sandbox subcommand: ${sub}`);
    }
  })().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err.message }));
    process.exitCode = 1;
  });
}
