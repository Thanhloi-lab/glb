import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { SOURCE_EXTENSIONS, IGNORED_DIRS, extractStructuredSymbols, analyzeCodeGraph, localCodeSearch, extractLocalFileOutline, readSymbol } from './ide-code-graph.mjs';
import { runGitOps } from './ide-git-snapshots.mjs';

const daemonSessions = new Map();
const MAX_DAEMON_SESSIONS = 8;
const DEFAULT_DAEMON_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const PY_KERNEL_WORKER_PATH = fileURLToPath(new URL('../../py-kernel-worker.py', import.meta.url));

function armDaemonIdleTimer(key, entry) {
  if (!entry) return;
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  entry.lastUsedAt = Date.now();
  const ttl = Math.min(3600000, Math.max(100, Number(entry.idleTimeoutMs) || DEFAULT_DAEMON_IDLE_TIMEOUT_MS));
  entry.idleTimeoutMs = ttl;
  const timer = setTimeout(() => {
    const cur = daemonSessions.get(key);
    if (cur === entry) {
      try { entry.child?.kill(); } catch {}
      daemonSessions.delete(key);
    }
  }, ttl);
  timer.unref?.();
  entry.idleTimer = timer;
}

export function closeAllDaemonSessions(targetRoot = null) {
  let closed = 0;
  for (const [key, entry] of [...daemonSessions.entries()]) {
    if (targetRoot && entry.root !== targetRoot) continue;
    if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null; }
    try { entry.child?.kill(); } catch {}
    daemonSessions.delete(key);
    closed++;
  }
  return closed;
}

const MAX_STREAM_RING = 131072;
const MAX_ERR_RING = 65536;

function compileExpectMatcher(expectPattern) {
  if (typeof expectPattern !== 'string' || !expectPattern.length) return null;
  try {
    const re = new RegExp(expectPattern, 'm');
    return (text) => {
      const m = re.exec(text);
      return m ? { matched: true, matchedText: m[0] } : { matched: false, matchedText: null };
    };
  } catch {
    return (text) => {
      const idx = text.indexOf(expectPattern);
      return idx >= 0 ? { matched: true, matchedText: expectPattern } : { matched: false, matchedText: null };
    };
  }
}

function sliceRingFromOffset(ring, baseOffset, totalChars, requestedOffset) {
  const safeOffset = Math.max(baseOffset, Math.min(totalChars, Number.isSafeInteger(requestedOffset) ? requestedOffset : baseOffset));
  const startIdx = safeOffset - baseOffset;
  return {
    text: startIdx >= 0 ? ring.slice(startIdx) : ring,
    cursor: safeOffset,
    nextCursor: totalChars,
    truncated: Number.isSafeInteger(requestedOffset) && requestedOffset < baseOffset
  };
}

async function waitForDaemonStream(entry, { waitMs = 250, expectPattern = null, startOutOffset = 0, startErrOffset = 0 } = {}) {
  const matcher = compileExpectMatcher(expectPattern);
  const startedAt = Date.now();
  const effectiveWaitMs = Math.min(42000, Math.max(20, Number(waitMs) || (matcher ? 5000 : 250)));

  const evaluate = () => {
    const outSlice = sliceRingFromOffset(entry.outRing, entry.outBaseOffset, entry.outTotalChars, startOutOffset);
    const errSlice = sliceRingFromOffset(entry.errRing, entry.errBaseOffset, entry.errTotalChars, startErrOffset);
    const alive = entry.child.exitCode === null && !entry.child.killed;
    if (matcher) {
      const combined = outSlice.text + (errSlice.text ? '\n' + errSlice.text : '');
      const check = matcher(combined);
      if (check.matched) {
        return { done: true, matched: true, matchedText: check.matchedText, outSlice, errSlice, alive };
      }
    }
    if (!alive) {
      return { done: true, matched: false, matchedText: null, outSlice, errSlice, alive };
    }
    return { done: false, matched: false, matchedText: null, outSlice, errSlice, alive };
  };

  const initial = evaluate();
  if (initial.done) {
    return { ...initial, elapsedMs: Date.now() - startedAt };
  }

  return await new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      entry.waiters.delete(onUpdate);
      resolve({ ...res, elapsedMs: Date.now() - startedAt });
    };
    const onUpdate = () => {
      const snap = evaluate();
      if (snap.done) finish(snap);
    };
    const timer = setTimeout(() => {
      finish(evaluate());
    }, effectiveWaitMs);
    timer.unref?.();
    entry.waiters.add(onUpdate);
  });
}

export async function manageDaemonSession({
  root,
  session = 'default',
  action = 'exec',
  executable = process.execPath,
  args = [],
  command = '',
  input,
  expect: expectPattern,
  raw = false,
  cursor,
  cwd = '.',
  waitMs,
  idleTimeoutMs,
  jailedPath
} = {}) {
  if (typeof session !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(session)) {
    throw Error('Invalid daemon session name');
  }
  const key = `${root}::${session}`;
  if (action === 'list') {
    return {
      sessions: [...daemonSessions.values()].filter(s => s.root === root).map(s => ({
        session: s.session,
        mode: s.mode || 'repl',
        pid: s.child?.pid ?? null,
        alive: Boolean(s.child && s.child.exitCode === null && !s.child.killed),
        startedAt: s.startedAt,
        lastUsedAt: s.lastUsedAt ? new Date(s.lastUsedAt).toISOString() : null,
        idleTimeoutMs: s.idleTimeoutMs || DEFAULT_DAEMON_IDLE_TIMEOUT_MS,
        commandCount: s.commandCount,
        stdoutTail: s.stdout.slice(-1000),
        stderrTail: s.stderr.slice(-500)
      }))
    };
  }
  if (action === 'status') {
    const existing = daemonSessions.get(key);
    return {
      session,
      exists: Boolean(existing),
      mode: existing?.mode ?? null,
      pid: existing?.child?.pid ?? null,
      alive: Boolean(existing?.child && existing.child.exitCode === null && !existing.child.killed),
      startedAt: existing?.startedAt ?? null,
      lastUsedAt: existing?.lastUsedAt ? new Date(existing.lastUsedAt).toISOString() : null,
      idleTimeoutMs: existing?.idleTimeoutMs ?? null,
      commandCount: existing?.commandCount ?? 0,
      stdoutTail: existing ? existing.stdout.slice(-1000) : '',
      stderrTail: existing ? existing.stderr.slice(-500) : ''
    };
  }
  if (action === 'stop' || action === 'kill') {
    const existing = daemonSessions.get(key);
    if (!existing) return { session, stopped: false, status: 'not_found' };
    if (existing.idleTimer) { clearTimeout(existing.idleTimer); existing.idleTimer = null; }
    try { existing.child.kill(); } catch {}
    daemonSessions.delete(key);
    return { session, stopped: true, status: 'terminated' };
  }
  if (action === 'pty_read') {
    const existing = daemonSessions.get(key);
    if (!existing) throw Error(`Daemon/PTY session "${session}" not found`);
    const fromCursor = Number.isSafeInteger(cursor) && cursor >= 0 ? cursor : existing.readCursor;
    const startErr = existing.errTotalChars;
    const aliveNow = existing.child.exitCode === null && !existing.child.killed;
    let matched = false;
    let matchedText = null;
    let elapsedMs = 0;
    if (aliveNow && (expectPattern || (Number(waitMs) > 0 && fromCursor >= existing.outTotalChars))) {
      const waited = await waitForDaemonStream(existing, {
        waitMs: waitMs ?? (expectPattern ? 5000 : 120),
        expectPattern,
        startOutOffset: fromCursor,
        startErrOffset: startErr
      });
      matched = waited.matched;
      matchedText = waited.matchedText;
      elapsedMs = waited.elapsedMs;
    } else if (expectPattern) {
      const curSlice = sliceRingFromOffset(existing.outRing, existing.outBaseOffset, existing.outTotalChars, fromCursor);
      const check = compileExpectMatcher(expectPattern)?.(curSlice.text);
      if (check?.matched) {
        matched = true;
        matchedText = check.matchedText;
      }
    }
    const outSlice = sliceRingFromOffset(existing.outRing, existing.outBaseOffset, existing.outTotalChars, fromCursor);
    const errSlice = sliceRingFromOffset(existing.errRing, existing.errBaseOffset, existing.errTotalChars, existing.errReadCursor);
    existing.readCursor = outSlice.nextCursor;
    existing.errReadCursor = errSlice.nextCursor;
    const stillAlive = existing.child.exitCode === null && !existing.child.killed;
    if (stillAlive) armDaemonIdleTimer(key, existing);
    return {
      ok: true,
      session,
      mode: existing.mode,
      pid: existing.child.pid,
      alive: stillAlive,
      exitCode: existing.child.exitCode,
      eof: !stillAlive,
      matched,
      matchedText,
      elapsedMs,
      truncated: outSlice.truncated,
      cursor: outSlice.cursor,
      nextCursor: outSlice.nextCursor,
      output: outSlice.text,
      errorOutput: errSlice.text,
      stdoutTail: existing.stdout.slice(-1200)
    };
  }
  if (action === 'pty_send') {
    const existing = daemonSessions.get(key);
    if (!existing || existing.child.exitCode !== null || existing.child.killed) {
      throw Error(`Active PTY/daemon session "${session}" is not running`);
    }
    if (idleTimeoutMs !== undefined) {
      existing.idleTimeoutMs = Math.min(3600000, Math.max(100, Number(idleTimeoutMs) || DEFAULT_DAEMON_IDLE_TIMEOUT_MS));
    }
    const startOut = existing.outTotalChars;
    const startErr = existing.errTotalChars;
    const payload = input !== undefined ? String(input) : String(command ?? '');
    if (payload.length > 0) {
      existing.commandCount++;
      const toWrite = raw ? payload : (payload.endsWith('\n') ? payload : payload + '\n');
      existing.child.stdin.write(toWrite);
    }
    const waited = await waitForDaemonStream(existing, {
      waitMs: waitMs ?? (expectPattern ? 5000 : 200),
      expectPattern,
      startOutOffset: startOut,
      startErrOffset: startErr
    });
    existing.readCursor = waited.outSlice.nextCursor;
    existing.errReadCursor = waited.errSlice.nextCursor;
    if (waited.alive) armDaemonIdleTimer(key, existing);
    return {
      ok: true,
      session,
      mode: existing.mode,
      pid: existing.child.pid,
      alive: waited.alive,
      exitCode: existing.child.exitCode,
      matched: waited.matched,
      matchedText: waited.matchedText,
      elapsedMs: waited.elapsedMs,
      cursor: waited.outSlice.cursor,
      nextCursor: waited.outSlice.nextCursor,
      commandCount: existing.commandCount,
      output: waited.outSlice.text,
      errorOutput: waited.errSlice.text,
      stdoutTail: existing.stdout.slice(-1200)
    };
  }
  if (action === 'pty_interrupt') {
    const existing = daemonSessions.get(key);
    if (!existing || existing.child.exitCode !== null || existing.child.killed) {
      return { ok: false, session, interrupted: false, alive: false, status: 'not_running' };
    }
    const startOut = existing.outTotalChars;
    const startErr = existing.errTotalChars;
    try { existing.child.stdin.write(String.fromCharCode(3)); } catch {}
    if (process.platform !== 'win32') {
      try { existing.child.kill('SIGINT'); } catch {}
    }
    const waited = await waitForDaemonStream(existing, {
      waitMs: waitMs ?? 150,
      expectPattern,
      startOutOffset: startOut,
      startErrOffset: startErr
    });
    existing.readCursor = waited.outSlice.nextCursor;
    existing.errReadCursor = waited.errSlice.nextCursor;
    if (waited.alive) armDaemonIdleTimer(key, existing);
    return {
      ok: true,
      session,
      mode: existing.mode,
      pid: existing.child.pid,
      interrupted: true,
      alive: waited.alive,
      exitCode: existing.child.exitCode,
      elapsedMs: waited.elapsedMs,
      cursor: waited.outSlice.cursor,
      nextCursor: waited.outSlice.nextCursor,
      output: waited.outSlice.text,
      errorOutput: waited.errSlice.text
    };
  }
  const desiredMode = action === 'kernel_exec' ? 'kernel' : (action === 'pty_start' ? 'pty' : 'repl');
  let entry = daemonSessions.get(key);
  if (entry && (action === 'pty_start' || entry.child.exitCode !== null || entry.child.killed || entry.mode !== desiredMode)) {
    if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null; }
    try { entry.child?.kill(); } catch {}
    daemonSessions.delete(key);
    entry = null;
  }
  if (!entry) {
    while (daemonSessions.size >= MAX_DAEMON_SESSIONS) {
      const oldestKey = daemonSessions.keys().next().value;
      const oldest = daemonSessions.get(oldestKey);
      if (oldest?.idleTimer) { clearTimeout(oldest.idleTimer); oldest.idleTimer = null; }
      try { oldest?.child?.kill(); } catch {}
      daemonSessions.delete(oldestKey);
    }
    const safeCwd = jailedPath ? await jailedPath(root, cwd) : path.resolve(root, cwd);
    const spawnExec = executable;
    let spawnArgs = Array.isArray(args) ? [...args] : [];
    if (desiredMode === 'kernel') {
      if (/blender(?:\.exe)?$/i.test(spawnExec)) {
        spawnArgs = [...spawnArgs, '--background', '--factory-startup', '--python', PY_KERNEL_WORKER_PATH];
      } else {
        spawnArgs = [...spawnArgs, '-u', PY_KERNEL_WORKER_PATH];
      }
    } else if (desiredMode === 'repl' && !spawnArgs.length && command) {
      if (/node(?:\.exe)?$/i.test(spawnExec)) spawnArgs = ['-i'];
      else if (/python(?:\.exe)?$/i.test(spawnExec)) spawnArgs = ['-i', '-q'];
    }
    const cleanEnv = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !/KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|NODE_OPTIONS|NODE_PATH|^BRIDGE_/i.test(k))
    );
    cleanEnv.PYTHONIOENCODING = 'utf-8';
    cleanEnv.PYTHONUTF8 = '1';
    cleanEnv.PYTHONUNBUFFERED = '1';
    if (desiredMode === 'pty') cleanEnv.FORCE_COLOR = '0';
    const child = spawn(spawnExec, spawnArgs, {
      cwd: safeCwd,
      env: cleanEnv,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    entry = {
      root,
      session,
      mode: desiredMode,
      child,
      startedAt: new Date().toISOString(),
      lastUsedAt: Date.now(),
      idleTimeoutMs: Math.min(3600000, Math.max(100, Number(idleTimeoutMs) || DEFAULT_DAEMON_IDLE_TIMEOUT_MS)),
      idleTimer: null,
      commandCount: 0,
      stdout: '',
      stderr: '',
      deltaOut: '',
      deltaErr: '',
      outRing: '',
      outBaseOffset: 0,
      outTotalChars: 0,
      readCursor: 0,
      errRing: '',
      errBaseOffset: 0,
      errTotalChars: 0,
      errReadCursor: 0,
      waiters: new Set(),
      lineBuf: '',
      pendingKernelResolvers: new Map()
    };
    const notifyWaiters = () => {
      for (const fn of [...entry.waiters]) {
        try { fn(); } catch {}
      }
    };
    child.stdout.on('data', chunk => {
      const s = chunk.toString('utf8');
      entry.stdout = (entry.stdout + s).slice(-32000);
      entry.deltaOut = (entry.deltaOut + s).slice(-32000);
      entry.outTotalChars += s.length;
      const nextRing = entry.outRing + s;
      if (nextRing.length > MAX_STREAM_RING) {
        const drop = nextRing.length - MAX_STREAM_RING;
        entry.outRing = nextRing.slice(drop);
        entry.outBaseOffset += drop;
      } else {
        entry.outRing = nextRing;
      }
      if (entry.mode === 'kernel') {
        entry.lineBuf = (entry.lineBuf + s).slice(-65536);
        if (entry.lineBuf.includes('\n')) {
          const lines = entry.lineBuf.split(/\r?\n/);
          entry.lineBuf = lines.pop() || '';
          for (const ln of lines) {
            const m = ln.match(/<<<MCP_KERNEL_DONE:(\{.*\})>>>/);
            if (m && entry.pendingKernelResolvers.size) {
              try {
                const payload = JSON.parse(m[1]);
                const resolver = entry.pendingKernelResolvers.get(payload.id);
                if (resolver) {
                  entry.pendingKernelResolvers.delete(payload.id);
                  resolver(payload);
                }
              } catch {}
            }
          }
        }
      }
      notifyWaiters();
    });
    child.stderr.on('data', chunk => {
      const s = chunk.toString('utf8');
      entry.stderr = (entry.stderr + s).slice(-16000);
      entry.deltaErr = (entry.deltaErr + s).slice(-16000);
      entry.errTotalChars += s.length;
      const nextErr = entry.errRing + s;
      if (nextErr.length > MAX_ERR_RING) {
        const drop = nextErr.length - MAX_ERR_RING;
        entry.errRing = nextErr.slice(drop);
        entry.errBaseOffset += drop;
      } else {
        entry.errRing = nextErr;
      }
      notifyWaiters();
    });
    child.on('error', err => {
      const s = '\n[spawn error] ' + (err?.message || String(err));
      entry.stderr = (entry.stderr + s).slice(-16000);
      entry.deltaErr = (entry.deltaErr + s).slice(-16000);
      entry.errTotalChars += s.length;
      entry.errRing = (entry.errRing + s).slice(-MAX_ERR_RING);
      entry.errBaseOffset = Math.max(0, entry.errTotalChars - entry.errRing.length);
      notifyWaiters();
    });
    child.on('close', () => {
      if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null; }
      for (const [id, resolver] of entry.pendingKernelResolvers.entries()) {
        entry.pendingKernelResolvers.delete(id);
        resolver({ id, ok: false, exited: true, stdout: entry.deltaOut, stderr: entry.deltaErr || 'Kernel exited', result: null });
      }
      notifyWaiters();
    });
    child.stdin.on('error', () => {});
    daemonSessions.set(key, entry);
    if (desiredMode === 'repl') await new Promise(r => setTimeout(r, 80));
  }
  if (idleTimeoutMs !== undefined) {
    entry.idleTimeoutMs = Math.min(3600000, Math.max(100, Number(idleTimeoutMs) || DEFAULT_DAEMON_IDLE_TIMEOUT_MS));
  }
  if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null; }
  entry.lastUsedAt = Date.now();
  entry.deltaOut = '';
  entry.deltaErr = '';
  if (desiredMode === 'pty') {
    const initialPayload = input !== undefined ? String(input) : String(command ?? '');
    if (initialPayload.length > 0) {
      entry.commandCount++;
      const toWrite = raw ? initialPayload : (initialPayload.endsWith('\n') ? initialPayload : initialPayload + '\n');
      entry.child.stdin.write(toWrite);
    }
    const waited = await waitForDaemonStream(entry, {
      waitMs: waitMs ?? (expectPattern ? 5000 : 150),
      expectPattern,
      startOutOffset: 0,
      startErrOffset: 0
    });
    entry.readCursor = waited.outSlice.nextCursor;
    entry.errReadCursor = waited.errSlice.nextCursor;
    if (waited.alive) armDaemonIdleTimer(key, entry);
    return {
      ok: true,
      session,
      mode: 'pty',
      pid: entry.child.pid,
      alive: waited.alive,
      exitCode: entry.child.exitCode,
      matched: waited.matched,
      matchedText: waited.matchedText,
      elapsedMs: waited.elapsedMs,
      cursor: waited.outSlice.cursor,
      nextCursor: waited.outSlice.nextCursor,
      idleTimeoutMs: entry.idleTimeoutMs,
      commandCount: entry.commandCount,
      output: waited.outSlice.text,
      errorOutput: waited.errSlice.text,
      stdoutTail: entry.stdout.slice(-1200)
    };
  }
  if (desiredMode === 'kernel') {
    const kernelWaitMs = Math.min(42000, Math.max(50, Number(waitMs) || 15000));
    if (typeof command !== 'string' || !command.trim()) {
      armDaemonIdleTimer(key, entry);
      return {
        ok: true,
        session,
        mode: 'kernel',
        pid: entry.child.pid,
        alive: entry.child.exitCode === null && !entry.child.killed,
        idleTimeoutMs: entry.idleTimeoutMs,
        commandCount: entry.commandCount,
        output: '',
        errorOutput: '',
        result: null
      };
    }
    const reqId = `k_${Date.now()}_${++entry.commandCount}`;
    const startedAtMs = Date.now();
    const kernelReply = await new Promise(resolve => {
      const timer = setTimeout(() => {
        entry.pendingKernelResolvers.delete(reqId);
        resolve({ id: reqId, ok: false, timedOut: true, stdout: entry.deltaOut, stderr: entry.deltaErr || `Kernel execution timed out after ${kernelWaitMs}ms`, result: null });
      }, kernelWaitMs);
      timer.unref?.();
      entry.pendingKernelResolvers.set(reqId, payload => {
        clearTimeout(timer);
        resolve(payload);
      });
      entry.child.stdin.write(JSON.stringify({ id: reqId, code: command }) + '\n');
    });
    armDaemonIdleTimer(key, entry);
    return {
      ok: Boolean(kernelReply.ok),
      session,
      mode: 'kernel',
      pid: entry.child.pid,
      alive: entry.child.exitCode === null && !entry.child.killed,
      idleTimeoutMs: entry.idleTimeoutMs,
      commandCount: entry.commandCount,
      elapsedMs: Date.now() - startedAtMs,
      timedOut: Boolean(kernelReply.timedOut),
      output: kernelReply.stdout ?? '',
      errorOutput: kernelReply.stderr ?? '',
      result: kernelReply.result ?? null,
      stdoutTail: (kernelReply.stdout || entry.stdout).slice(-1200)
    };
  }
  const replStartOut = entry.outTotalChars;
  const replStartErr = entry.errTotalChars;
  if (typeof command === 'string' && command.length > 0) {
    entry.commandCount++;
    entry.child.stdin.write(command.endsWith('\n') ? command : command + '\n');
  }
  if (expectPattern) {
    const waited = await waitForDaemonStream(entry, {
      waitMs: waitMs ?? 5000,
      expectPattern,
      startOutOffset: replStartOut,
      startErrOffset: replStartErr
    });
    entry.readCursor = waited.outSlice.nextCursor;
    entry.errReadCursor = waited.errSlice.nextCursor;
    armDaemonIdleTimer(key, entry);
    return {
      ok: true,
      session,
      mode: 'repl',
      pid: entry.child.pid,
      alive: waited.alive,
      matched: waited.matched,
      matchedText: waited.matchedText,
      elapsedMs: waited.elapsedMs,
      idleTimeoutMs: entry.idleTimeoutMs,
      commandCount: entry.commandCount,
      output: waited.outSlice.text,
      errorOutput: waited.errSlice.text,
      stdoutTail: entry.stdout.slice(-1200)
    };
  }
  await new Promise(r => setTimeout(r, Math.min(30000, Math.max(30, Number(waitMs) || 250))));
  armDaemonIdleTimer(key, entry);
  return {
    ok: true,
    session,
    mode: 'repl',
    pid: entry.child.pid,
    alive: entry.child.exitCode === null && !entry.child.killed,
    idleTimeoutMs: entry.idleTimeoutMs,
    commandCount: entry.commandCount,
    output: entry.deltaOut,
    errorOutput: entry.deltaErr,
    stdoutTail: entry.stdout.slice(-1200)
  };
}

// Upgrade #5 + Milestone 31 Upgrade #2: Single-Call Repo Context Packager (`buildContextPack`)
export async function buildContextPack({
  root,
  target,
  path: targetPath,
  tokenBudget = 12000,
  jailedPath,
  xerjProvider,
  ledgerFn = null,
  memoryEngine = null
} = {}) {
  if (typeof target !== 'string' || !target.trim()) {
    throw Error('context_pack requires a non-empty symbol or query string');
  }
  const cleanTarget = target.trim();
  const tokens = cleanTarget.split(/[^A-Za-z0-9_$./-]+/).filter(Boolean);
  const primaryName = tokens.find(t => /^[A-Za-z_$][A-Za-z0-9_$]{2,}$/.test(t) && !/^(?:fix|add|update|implement|refactor|bug|error|in|on|for|the|with|and)$/i.test(t)) || tokens[0] || cleanTarget;
  const effectiveTokenBudget = Math.min(32000, Math.max(200, Number(tokenBudget) || 12000));
  const charBudget = effectiveTokenBudget * 4;

  const readWorkspacePlanAndCommands = async () => {
    let planRaw = '';
    try {
      const pFile = jailedPath ? await jailedPath(root, 'TASK_PLAN.md') : path.join(root, 'TASK_PLAN.md');
      planRaw = await fs.readFile(pFile, 'utf8');
    } catch {}
    const pending = [];
    let doneCount = 0;
    for (const ln of planRaw.split(/\r?\n/)) {
      const m = ln.match(/^\s*-\s*\[([ xX/!])\]\s*(.+)$/);
      if (!m) continue;
      if (m[1].toLowerCase() === 'x') doneCount++;
      else pending.push(m[2].trim());
    }
    const commands = {};
    try {
      const pkgPath = jailedPath ? await jailedPath(root, 'package.json') : path.join(root, 'package.json');
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
      for (const k of ['test', 'lint', 'build', 'start', 'dev']) {
        if (typeof pkg?.scripts?.[k] === 'string') commands[k] = pkg.scripts[k];
      }
    } catch {}
    try {
      const constPath = path.join(root, '.agents', 'memory', 'constitution.json');
      const cObj = JSON.parse(await fs.readFile(constPath, 'utf8'));
      for (const [k, v] of Object.entries(cObj?.commands ?? {})) {
        if (typeof v === 'string' && !commands[k]) commands[k] = v;
      }
    } catch {}
    if (!commands.test) {
      const hasPytest = await Promise.all([
        fs.access(path.join(root, 'pyproject.toml')).then(() => true, () => false),
        fs.access(path.join(root, 'pytest.ini')).then(() => true, () => false)
      ]).then(([a, b]) => a || b);
      if (hasPytest) commands.test = 'python -m pytest';
      else if (await fs.access(path.join(root, 'go.mod')).then(() => true, () => false)) {
        commands.test = 'go test ./...';
      }
    }
    return {
      taskPlan: { pending: pending.slice(0, 16), doneCount, excerpt: planRaw.slice(0, Math.min(1600, Math.floor(charBudget * 0.12))) },
      commands
    };
  };

  const resolveLedger = async () => {
    try {
      if (typeof ledgerFn === 'function') return await ledgerFn(cleanTarget, { root, limit: 4 });
      const mod = await import('../memory/fix-ledger.mjs');
      if (typeof mod.searchFixLedger === 'function') return await mod.searchFixLedger(cleanTarget, { root, limit: 4 });
    } catch {}
    return [];
  };

  const resolveMemory = async () => {
    if (!memoryEngine) return [];
    try {
      const searchRes = typeof memoryEngine.searchMemory === 'function'
        ? await memoryEngine.searchMemory({ query: cleanTarget, limit: 3 })
        : (typeof memoryEngine.search === 'function' ? await memoryEngine.search({ query: cleanTarget, limit: 3 }) : null);
      const hits = Array.isArray(searchRes) ? searchRes : (searchRes?.hits || []);
      if (!hits.length) return [];
      const obsById = new Map();
      if (typeof memoryEngine.getObservations === 'function') {
        const obsRes = await memoryEngine.getObservations({ ids: hits.map(h => h.id).filter(Boolean) }).catch(() => null);
        for (const obs of obsRes?.observations || []) obsById.set(obs.id, obs);
      }
      return hits.slice(0, 3).map(h => {
        const obs = obsById.get(h.id);
        const detail = obs?.detail || {};
        const rawSummary = detail.reason || detail.summary || detail.solution || h.summary || h.title || '';
        return {
          id: String(h.id || ''),
          type: String(h.kind || h.type || 'memory'),
          title: String(h.title || '').slice(0, 120),
          summary: String(rawSummary).slice(0, 200)
        };
      });
    } catch {
      return [];
    }
  };

  const [symbolDef, blast, trimPack, kg, gitDiff, xerjHits, planCmd, rawFixes, memoryMatches] = await Promise.all([
    readSymbol({ root, symbol: primaryName, path: targetPath, context_lines: 2, jailedPath }).catch(() => ({ found: false })),
    analyzeCodeGraph({ root, mode: 'blast_radius', symbol: primaryName, jailedPath }).catch(() => null),
    analyzeCodeGraph({ root, mode: 'trim_pack', pattern: cleanTarget, limit: Math.min(4000, Math.max(400, Math.floor(effectiveTokenBudget * 0.35))), jailedPath }).catch(() => null),
    analyzeCodeGraph({ root, mode: 'knowledge_graph', pattern: primaryName, limit: 40, jailedPath }).catch(() => null),
    runGitOps({ root, action: 'diff', path: targetPath, max_chars: Math.min(2000, Math.floor(charBudget * 0.12)), jailedPath }).catch(() => null),
    xerjProvider ? xerjProvider.search(cleanTarget, 6).catch(() => null) : Promise.resolve(null),
    readWorkspacePlanAndCommands(),
    resolveLedger(),
    resolveMemory()
  ]);

  const rankedUnits = (trimPack?.units ?? []).slice(0, 6);
  const symbolSlices = [];
  if (symbolDef?.found) {
    symbolSlices.push({
      symbol: symbolDef.symbol,
      kind: symbolDef.kind,
      file: symbolDef.path,
      start_line: symbolDef.start_line,
      end_line: symbolDef.end_line,
      location: `${symbolDef.path}:${symbolDef.start_line}-${symbolDef.end_line}`,
      snippet: String(symbolDef.snippet ?? symbolDef.content ?? '').slice(0, Math.floor(charBudget * 0.25))
    });
  }
  for (const u of rankedUnits) {
    if (symbolSlices.length >= 6) break;
    const fPath = u.path || u.file || '';
    const sLine = u.start_line ?? u.startLine ?? 1;
    const eLine = u.end_line ?? u.endLine ?? sLine;
    if (fPath && !symbolSlices.some(s => s.file === fPath && s.start_line === sLine)) {
      symbolSlices.push({
        symbol: u.symbol || u.name || path.basename(fPath),
        kind: u.kind || u.tier || 'unit',
        file: fPath,
        start_line: sLine,
        end_line: eLine,
        location: `${fPath}:${sLine}-${eLine}`,
        snippet: String(u.content ?? u.snippet ?? '').slice(0, Math.floor(charBudget * 0.08))
      });
    }
  }

  const primaryFile = symbolDef?.path || targetPath || rankedUnits[0]?.path || '';
  const edges = Array.isArray(kg?.edges) ? kg.edges : [];
  const importers = [...new Set([
    ...(blast?.impactedFiles ?? blast?.blastRadius?.affectedFiles ?? []),
    ...edges.filter(e => e.relation === 'imports_module' && primaryFile && String(e.to || '').includes(path.basename(primaryFile, path.extname(primaryFile)))).map(e => e.from)
  ])].filter(Boolean).slice(0, 12);
  const importedInterfaces = [...new Set(
    edges.filter(e => e.relation === 'imports_module' && primaryFile && e.from === primaryFile).map(e => e.to)
  )].filter(Boolean).slice(0, 12);

  const matchingFixes = (Array.isArray(rawFixes) ? rawFixes : []).slice(0, 4).map(f => ({
    errorSignature: String(f.errorSignature ?? f.error_signature ?? '').slice(0, 180),
    rootCause: String(f.rootCause ?? f.root_cause ?? '').slice(0, 240),
    solution: String(f.solution ?? '').slice(0, 280)
  }));

  const pack = {
    target: cleanTarget,
    tokenBudget: effectiveTokenBudget,
    primarySymbol: symbolDef?.found ? {
      symbol: symbolDef.symbol,
      kind: symbolDef.kind,
      path: symbolDef.path,
      start_line: symbolDef.start_line,
      end_line: symbolDef.end_line,
      snippet: String(symbolDef.snippet ?? symbolDef.content ?? '').slice(0, Math.floor(charBudget * 0.35))
    } : null,
    symbolSlices,
    blastRadius: blast ? {
      definition: blast.definitions?.[0] ?? blast.definition ?? null,
      directCallerCount: blast.directCallerCount ?? (blast.directCallSites?.length || 0),
      impactedFiles: (blast.impactedFiles ?? blast.blastRadius?.affectedFiles ?? []).slice(0, 12),
      callers: (blast.callers ?? blast.directCallSites ?? []).slice(0, 12)
    } : null,
    dependencyNeighborhood: {
      importers,
      importedInterfaces,
      impactedFiles: (blast?.impactedFiles ?? blast?.blastRadius?.affectedFiles ?? []).slice(0, 12)
    },
    matchingFixes,
    memoryMatches: Array.isArray(memoryMatches) ? memoryMatches.slice(0, 3) : [],
    taskPlan: planCmd.taskPlan,
    commands: planCmd.commands,
    rankedUnits,
    gitDiffExcerpt: typeof gitDiff?.output === 'string' && gitDiff.output.trim() && !/Not a git repository/i.test(gitDiff.output)
      ? gitDiff.output.slice(0, Math.min(2000, Math.floor(charBudget * 0.12)))
      : '',
    xerjSummary: typeof xerjHits === 'string' ? xerjHits.slice(0, Math.min(1200, Math.floor(charBudget * 0.15))) : null,
    estimatedTokens: effectiveTokenBudget
  };

  // Enforce hard serialized tokenBudget ceiling progressively over optional fields
  const estPackTokens = obj => Math.ceil(Buffer.byteLength(JSON.stringify(obj), 'utf8') / 4);
  if (estPackTokens(pack) > effectiveTokenBudget) {
    pack.gitDiffExcerpt = '';
    pack.rankedUnits = [];
  }
  if (estPackTokens(pack) > effectiveTokenBudget) {
    pack.xerjSummary = typeof pack.xerjSummary === 'string' ? pack.xerjSummary.slice(0, 120) : null;
    if (pack.blastRadius) {
      pack.blastRadius = {
        ...pack.blastRadius,
        impactedFiles: (pack.blastRadius.impactedFiles || []).slice(0, 3),
        callers: (pack.blastRadius.callers || []).slice(0, 3)
      };
    }
    pack.matchingFixes = pack.matchingFixes.slice(0, 1);
  }
  if (estPackTokens(pack) > effectiveTokenBudget) {
    pack.taskPlan.excerpt = '';
    pack.taskPlan.pending = pack.taskPlan.pending.slice(0, 4);
    pack.xerjSummary = null;
    pack.blastRadius = null;
    pack.primarySymbol = null;
    pack.symbolSlices = pack.symbolSlices.slice(0, 2).map(s => ({ ...s, snippet: String(s.snippet || '').slice(0, 120) }));
    pack.memoryMatches = pack.memoryMatches.slice(0, 2).map(m => ({ ...m, title: m.title.slice(0, 80), summary: m.summary.slice(0, 100) }));
  }
  if (estPackTokens(pack) > effectiveTokenBudget) {
    pack.dependencyNeighborhood = {
      importers: (pack.dependencyNeighborhood?.importers || []).slice(0, 3),
      importedInterfaces: (pack.dependencyNeighborhood?.importedInterfaces || []).slice(0, 3),
      impactedFiles: []
    };
    pack.matchingFixes = [];
    pack.memoryMatches = pack.memoryMatches.slice(0, 1).map(m => ({ ...m, summary: m.summary.slice(0, 72) }));
    pack.symbolSlices = pack.symbolSlices.slice(0, 1).map(s => ({ ...s, snippet: '' }));
  }
  while (estPackTokens(pack) > effectiveTokenBudget && (pack.symbolSlices.length || pack.dependencyNeighborhood.importers.length || pack.taskPlan.pending.length)) {
    if (pack.symbolSlices.length) { pack.symbolSlices.pop(); continue; }
    if (pack.dependencyNeighborhood.importers.length) { pack.dependencyNeighborhood.importers.pop(); continue; }
    if (pack.taskPlan.pending.length) { pack.taskPlan.pending.pop(); continue; }
    break;
  }
  if (estPackTokens(pack) > effectiveTokenBudget && pack.memoryMatches.length > 1) {
    pack.memoryMatches = pack.memoryMatches.slice(0, 1);
  }
  pack.estimatedTokens = estPackTokens(pack);
  return pack;
}

// Upgrade #1: Autonomous Local Edit-Test-Fix Loop (`runAutoRepairLoop`)