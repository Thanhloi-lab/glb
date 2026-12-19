import path from 'node:path';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { dependencyRequire, resolveDshSourceHome, hasPrebuiltDshBoot, isDshV022Runtime, installedPath } from './src/infra/dependencies.mjs';
import { prepareDshState, killTree } from './dsh.mjs';
import { cleanupSandbox } from './src/platform/docker-shell.mjs';

export async function startHarness({ root, home, approve }) {
  const callTimeoutMs = Number(process.env.BRIDGE_HARNESS_CALL_TIMEOUT_MS ?? 900000);
  if (!Number.isInteger(callTimeoutMs) || callTimeoutMs < 1000 || callTimeoutMs > 86400000) throw Error('Invalid BRIDGE_HARNESS_CALL_TIMEOUT_MS');
  const base = path.dirname(fileURLToPath(import.meta.url));
  const state = await prepareDshState(root);
  const sandboxId = randomUUID();
  const effectiveHome = resolveDshSourceHome(home) ?? home;
  const tsconfigPath = effectiveHome ? path.join(effectiveHome, 'tsconfig.json') : '';
  const useV022 = isDshV022Runtime(effectiveHome);
  const configFile = useV022 && existsSync(path.join(base, 'harness.v022.cordis.yml'))
    ? path.join(base, 'harness.v022.cordis.yml')
    : path.join(base, 'harness.cordis.yml');

  let tsLsCli = '';
  if (useV022 && effectiveHome) {
    try {
      tsLsCli = installedPath('typescript-language-server', '/lib/cli.mjs', effectiveHome);
    } catch {}
  }

  // The tool harness has no credentials and never loads DSH's .env.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|NODE_OPTIONS|NODE_PATH)/i.test(key)));
  Object.assign(env, {
    BRIDGE_SANDBOX_ID: sandboxId,
    BRIDGE_DSH_SOURCE: effectiveHome,
    BRIDGE_DSH_CONFIG: configFile,
    ...(tsLsCli ? { BRIDGE_TS_LS_CLI: tsLsCli } : {}),
    WORKSPACE_ROOT: root,
    DSH_HOME: state.home,
    DSH_AGENTS_HOME: state.home,
    TEMP: state.temp,
    TMP: state.temp
  });
  if (tsconfigPath && existsSync(tsconfigPath)) env.TSX_TSCONFIG_PATH = tsconfigPath;

  const usePrebuilt = hasPrebuiltDshBoot(effectiveHome) && process.env.BRIDGE_DSH_PREFER_TSX !== '1';
  const entryPath = path.join(base, 'harness-entry.mjs');
  const spawnArgs = usePrebuilt
    ? [entryPath]
    : ['--import', pathToFileURL(dependencyRequire(effectiveHome).resolve('tsx')).href, entryPath];

  const child = spawn(process.execPath, spawnArgs, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  const pending = new Map();
  let stderr = '', closed = false, pendingBytes = 0, usedContainer = false;
  const fail = error => {
    closed = true;
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
    pendingBytes = 0;
  };
  child.stderr.on('data', b => { stderr = (stderr + b).slice(-16000); });
  child.on('message', async m => {
    if (m?.type === 'bridge-approval') {
      let allowed = false;
      try { allowed = !closed && Boolean(await approve('DSH action\n' + JSON.stringify({ tool: m.name, arguments: m.arguments }))); } catch { allowed = false; }
      if (child.connected) child.send({ type: 'bridge-approval-result', id: m.id, allowed: !closed && allowed }, () => {});
    }
    if (m?.type === 'harness-result') {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (p) {
        pendingBytes -= p.bytes;
        clearTimeout(p.timer);
        m.error ? p.reject(Error(m.error)) : p.resolve(m.result);
      }
    }
  });
  child.on('exit', () => fail(Error('Harness exited; inspect jobs/checkpoint before retrying')));
  child.on('error', error => fail(error));
  child.on('disconnect', () => {
    const unexpected = !closed;
    fail(Error('Harness IPC disconnected'));
    if (unexpected) void killTree(child).then(() => usedContainer ? cleanupSandbox(sandboxId) : undefined).catch(() => {});
  });
  let timer;
  try {
    const tools = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Harness startup timeout: ' + stderr)), 90000);
      child.once('error', reject);
      child.once('exit', () => reject(Error('Harness startup failed: ' + stderr)));
      child.on('message', m => { if (m?.type === 'harness-ready') resolve(m.tools); });
    });
    clearTimeout(timer);
    return {
      tools,
      prebuilt: usePrebuilt,
      v022: useV022,
      get closed() { return closed; },
      call(name, args) {
        if (closed || !child.connected) throw Error('Harness closed');
        if (pending.size >= 64) throw Error('Harness queue full (64 calls); wait for active work');
        if (name === 'bash' || name === 'web_perf' || name === 'glob' || name === 'grep') usedContainer = true;
        const id = randomUUID();
        const message = { type: 'harness-call', id, name, args };
        const bytes = Buffer.byteLength(JSON.stringify(message));
        if (bytes > 8 * 1024 * 1024 || pendingBytes + bytes > 16 * 1024 * 1024) throw Error('Harness payload/queue byte budget exceeded (8 MiB per call, 16 MiB pending)');
        return new Promise((resolve, reject) => {
          const callTimer = setTimeout(() => {
            fail(Error('Harness call deadline exceeded; outcome may be partial. Inspect checkpoint before retrying'));
            void killTree(child).then(() => usedContainer ? cleanupSandbox(sandboxId) : undefined).catch(() => {});
          }, callTimeoutMs);
          callTimer.unref();
          pendingBytes += bytes;
          pending.set(id, { resolve, reject, timer: callTimer, bytes });
          child.send(message, error => { if (error) fail(error); });
        });
      },
      async close() {
        fail(Error('Harness closed'));
        if (child.connected) child.send({ type: 'harness-close' }, () => {});
        let shutdownTimer;
        try {
          if (child.exitCode === null && child.signalCode === null) {
            await Promise.race([
              new Promise(r => child.once('exit', r)),
              new Promise(r => { shutdownTimer = setTimeout(r, 1500); })
            ]);
          }
        } finally {
          clearTimeout(shutdownTimer);
          if (child.exitCode === null && child.signalCode === null) await killTree(child);
          if (usedContainer) await cleanupSandbox(sandboxId);
          await import('node:fs/promises').then(f => f.rm(state.runtime, { recursive: true, force: true })).catch(() => {});
        }
      }
    };
  } catch (e) {
    clearTimeout(timer);
    if (child.exitCode === null && child.signalCode === null) await killTree(child);
    if (usedContainer) await cleanupSandbox(sandboxId);
    await import('node:fs/promises').then(f => f.rm(state.runtime, { recursive: true, force: true })).catch(() => {});
    throw e;
  }
}
