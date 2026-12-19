import path from 'node:path';
import { existsSync, promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseEnv } from 'node:util';
import { sdk, dependencyRequire, resolveDshSourceHome, hasPrebuiltDshBoot, isDshV022Runtime } from './src/infra/dependencies.mjs';
import { cleanupSandbox } from './src/platform/docker-shell.mjs';
import { randomUUID } from 'node:crypto';
import { jailedPath } from './bridge.mjs';
import { loadVaultEntry, probeLocalOpenAiEndpoint } from './src/security/dpapi-vault.mjs';
import { isExternalDshProvider, resolveExternalDshProvider } from './src/mesh/external-llm-providers.mjs';

const bridgeHome = path.dirname(fileURLToPath(import.meta.url));
const ENV_FALLBACK_DIRS = ['./.dsh-runtime', './.dsh-runtime', './.dsh-runtime', './.dsh-runtime'];

// DSH persistence bypasses ctx.fs. Never reuse workspace-supplied state paths.
export async function prepareDshState(root, { persistSessions = false } = {}) {
  const parent = await jailedPath(root, '.agents');
  await fs.mkdir(parent, { recursive: true });
  try {
    const nowMs = Date.now();
    for (const entry of await fs.readdir(parent, { withFileTypes: true })) {
      if (entry.isDirectory() && /^(?:dsh-run-|gui-test-|launcher-|security-|expiry-|review-|no-agent-|hardlink-|redaction-|test-anno-|sandbox-test-)/.test(entry.name)) {
        const dirPath = path.join(parent, entry.name);
        const st = await fs.stat(dirPath).catch(() => null);
        if (st && nowMs - st.mtimeMs > 3600000) await fs.rm(dirPath, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch {}
  const runtime = await fs.mkdtemp(path.join(parent, 'dsh-run-'));
  const durableSessions = persistSessions ? path.join(parent, 'dsh-sessions') : path.join(runtime, 'sessions');
  const state = {
    runtime,
    home: path.join(runtime, 'home'),
    sessions: durableSessions,
    queryDb: path.join(durableSessions, 'session-query.db'),
    temp: path.join(runtime, 'temp')
  };
  for (const directory of [state.home, state.sessions, state.temp]) await fs.mkdir(directory, { recursive: true });
  return state;
}

export async function killTree(child) {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
  let exited;
  const closed = new Promise(resolve => { exited = resolve; child.once('exit', resolve); });
  if (process.platform === 'win32') await new Promise(resolve => {
    const killer = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.once('error', () => { child.kill('SIGKILL'); resolve(); });
    killer.once('exit', code => { if (code !== 0) child.kill('SIGKILL'); resolve(); });
  });
  else child.kill('SIGKILL');
  let timer;
  try { await Promise.race([closed, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Process termination timed out')), 5000); })]); }
  finally { clearTimeout(timer); child.off('exit', exited); }
}

export function resolveDeepSeekApiKey(effectiveHome, home) {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY;
  for (const envDir of [...new Set([effectiveHome, home, ...ENV_FALLBACK_DIRS].filter(Boolean))]) {
    try {
      const envFile = path.join(envDir, '.env');
      if (!existsSync(envFile)) continue;
      const parsed = parseEnv(requireFsSyncRead(envFile)).DEEPSEEK_API_KEY;
      if (parsed) return parsed;
    } catch {}
  }
  const dpapiKey = loadVaultEntry('DEEPSEEK_API_KEY');
  if (dpapiKey) return dpapiKey;
  return '';
}

function requireFsSyncRead(filePath) {
  return process.getBuiltinModule('node:fs').readFileSync(filePath, 'utf8');
}

export async function runDsh({ root, home, prompt, approve, task, register, config, model, provider, baseUrl, apiKeyEnv, api, extraContext = '', persistSessions = true }) {
  const effectiveHome = resolveDshSourceHome(home) ?? home;
  const require = dependencyRequire(effectiveHome);
  const useExternal = isExternalDshProvider(provider, baseUrl);
  let key = process.env.DEEPSEEK_API_KEY;
  if (!key && !useExternal) {
    for (const envDir of [...new Set([effectiveHome, home, ...ENV_FALLBACK_DIRS].filter(Boolean))]) {
      try {
        const parsed = parseEnv(await fs.readFile(path.join(envDir, '.env'), 'utf8')).DEEPSEEK_API_KEY;
        if (parsed) { key = parsed; break; }
      } catch (e) { if (e.code !== 'ENOENT') throw Error('Cannot load DSH credential configuration'); }
    }
  }
  if (!key && !useExternal) key = loadVaultEntry('DEEPSEEK_API_KEY');
  let externalProviderEnv = {};
  let localFallbackEnv = {};
  if (useExternal) {
    const ext = await resolveExternalDshProvider({
      provider,
      model,
      baseUrl,
      apiKeyEnv,
      api,
      root,
      bridgeHome,
      extraEnvDirs: [effectiveHome, home, ...ENV_FALLBACK_DIRS]
    });
    provider = ext.providerId;
    model = ext.model;
    externalProviderEnv = {
      ...ext.envVars,
      BRIDGE_DSH_PI_AI_PROVIDERS: JSON.stringify(ext.piAiProvidersConfig)
    };
  } else if (!key && (!provider || provider.startsWith('deepseek'))) {
    const extAuto = await resolveExternalDshProvider({
      provider: 'auto',
      model,
      root,
      bridgeHome,
      extraEnvDirs: [effectiveHome, home, ...ENV_FALLBACK_DIRS],
      optional: true
    });
    if (extAuto) {
      provider = extAuto.providerId;
      model = extAuto.model;
      externalProviderEnv = {
        ...extAuto.envVars,
        BRIDGE_DSH_PI_AI_PROVIDERS: JSON.stringify(extAuto.piAiProvidersConfig)
      };
    } else {
      const localUrl = process.env.DSH_LOCAL_LLM_BASE_URL || 'http://127.0.0.1:11434/v1';
      const localProbe = await probeLocalOpenAiEndpoint(localUrl, 900);
      if (localProbe.available) {
        const localModel = model || process.env.DSH_LOCAL_LLM_MODEL || localProbe.models[0];
        provider = 'local-openai';
        model = localModel;
        localFallbackEnv = {
          OPENAI_BASE_URL: localProbe.baseUrl,
          OPENAI_API_KEY: 'local-gpu-endpoint',
          BRIDGE_DSH_PI_AI_PROVIDERS: JSON.stringify({
            'local-openai': {
              displayName: 'Local OpenAI Endpoint',
              api: 'openai-completions',
              baseURL: localProbe.baseUrl,
              apiKeyEnv: 'OPENAI_API_KEY',
              models: (localProbe.models?.length ? localProbe.models : [localModel]).filter(Boolean).map(id => ({ id }))
            }
          })
        };
      } else {
        throw Error('DEEPSEEK_API_KEY missing (checked env, .env, DPAPI vault, external LLM providers, and local GPU endpoint); see SETUP.md');
      }
    }
  }

  const useV022 = isDshV022Runtime(effectiveHome);
  const resolvedConfig = config ?? (
    useV022 && existsSync(path.join(bridgeHome, 'dsh.v022.cordis.yml'))
      ? path.join(bridgeHome, 'dsh.v022.cordis.yml')
      : path.join(bridgeHome, 'dsh.cordis.yml')
  );

  const state = await prepareDshState(root, { persistSessions });
  const sandboxId = randomUUID();
  const tsconfigPath = effectiveHome ? path.join(effectiveHome, 'tsconfig.json') : '';
  const { ClientSideConnection, ndJsonStream, PROTOCOL_VERSION } = await sdk('@agentclientprotocol/sdk', '', effectiveHome);
  const childEnv = {
    ...process.env,
    BRIDGE_ACP_MODE: 'dsh',
    BRIDGE_SANDBOX_ID: sandboxId,
    ...(key ? { DEEPSEEK_API_KEY: key } : {}),
    ...localFallbackEnv,
    ...externalProviderEnv,
    BRIDGE_SECRET: undefined,
    NGROK_AUTHTOKEN: undefined,
    BRIDGE_DSH_CONFIG: resolvedConfig,
    BRIDGE_HOME: bridgeHome,
    BRIDGE_MCP_SKILLS_DIR: path.join(bridgeHome, 'skills'),
    BRIDGE_DSH_SOURCE: effectiveHome,
    ...(model ? { BRIDGE_DSH_MODEL: model } : {}),
    ...(provider ? { BRIDGE_DSH_PROVIDER: provider } : {}),
    WORKSPACE_ROOT: root,
    BRIDGE_SESSION_ROOT: state.sessions,
    BRIDGE_SESSION_QUERY_DB: state.queryDb,
    DSH_HOME: state.home,
    DSH_AGENTS_HOME: state.home,
    DSH_PERMISSION_MODE: 'workspace-write',
    DSH_SNAPSHOT: undefined,
    TSX_TSCONFIG_PATH: (tsconfigPath && existsSync(tsconfigPath)) ? tsconfigPath : undefined,
    TEMP: state.temp,
    TMP: state.temp
  };

  const usePrebuilt = hasPrebuiltDshBoot(effectiveHome) && process.env.BRIDGE_DSH_PREFER_TSX !== '1';
  const entryPath = path.join(bridgeHome, 'acp-entry.mjs');
  const spawnArgs = usePrebuilt
    ? [entryPath]
    : ['--import', pathToFileURL(require.resolve('tsx')).href, entryPath];

  const child = spawn(process.execPath, spawnArgs, {
    cwd: root,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    env: childEnv
  });
  let stderr = '';
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-12000); });
  child.on('message', async message => {
    if (message?.type !== 'bridge-approval' || typeof message.id !== 'string') return;
    const details = JSON.stringify({ tool: message.name, arguments: message.arguments });
    const allowed = !stopped && !details.includes('danger-full-access') && await approve('DSH action\n' + details);
    if (child.connected) child.send({ type: 'bridge-approval-result', id: message.id, allowed: !stopped && allowed }, () => {});
  });
  let spawnError;
  child.once('error', e => { spawnError = e; });
  const calls = new Map();
  const client = new ClientSideConnection(() => ({
    async sessionUpdate({ update }) {
      if (task.messages.length < 2000) task.messages.push(update);
      if (update.toolCallId) calls.set(update.toolCallId, { ...calls.get(update.toolCallId), ...update });
    },
    async requestPermission(params) {
      const call = calls.get(params.toolCall.toolCallId);
      const allow = params.options.find(o => o.kind === 'allow_once');
      // Unknown calls and any sandbox escalation fail closed, even if the owner clicks Yes.
      const details = JSON.stringify(call ?? {});
      if (!call || !allow || /danger-full-access/.test(details) || !await approve('DSH action\n' + details.slice(0, 6000))) return { outcome: { outcome: 'cancelled' } };
      return { outcome: { outcome: 'selected', optionId: allow.optionId } };
    }
  }), ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout)));

  let sessionId, stopped = false;
  const stop = async () => {
    stopped = true;
    if (sessionId) void client.cancel({ sessionId }).catch(() => {});
    await killTree(child);
    await cleanupSandbox(sandboxId);
  };
  register(stop);
  let timer;
  try {
    await Promise.race([
      client.initialize({ protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(Error(spawnError?.message ?? 'DSH startup timed out: ' + stderr)), 90000); })
    ]);
    clearTimeout(timer);
    if (stopped) return;
    ({ sessionId } = await client.newSession({ cwd: root, mcpServers: [] }));
    task.sessionId = sessionId;
    const promptBlocks = [{ type: 'text', text: prompt }];
    if (extraContext && extraContext.trim()) {
      promptBlocks.push({ type: 'text', text: extraContext });
    } else if (/web[_ -]?perf|vitals|lighthouse|lcp|cls/i.test(prompt) || !useV022) {
      const recipe = await fs.readFile(path.join(bridgeHome, 'skills', 'web-perf', 'SKILL.md'), 'utf8').catch(() => '');
      if (recipe) promptBlocks.push({ type: 'text', text: 'Available web-perf recipe:\n' + recipe });
    }
    const result = await client.prompt({ sessionId, prompt: promptBlocks });
    task.messages.push({ stopReason: result.stopReason, sessionId });
    if (result.stopReason === 'cancelled') task.status = 'cancelled';
    return { sessionId, stopReason: result.stopReason, messages: task.messages };
  } catch (e) {
    throw Error(e.message + '\n' + stderr);
  } finally {
    clearTimeout(timer);
    await killTree(child);
    await cleanupSandbox(sandboxId);
    await fs.rm(state.runtime, { recursive: true, force: true }).catch(() => {});
  }
}
