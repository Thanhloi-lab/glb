import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';

const dshHome = process.env.BRIDGE_DSH_SOURCE;
const bootUrl = resolveDshModuleUrl('@deepseek-ai/dsh-app-boot', 'packages/boot/app-boot/src/index.ts', dshHome);
const { boot } = await import(bootUrl);
const bareModuleBaseUrl = dshHome ? pathToFileURL(path.join(dshHome, 'package.json')).href : undefined;
const ctx = await boot('bridge-harness', process.env.BRIDGE_DSH_CONFIG, undefined, undefined, bareModuleBaseUrl);
const controller = new AbortController();
let tail = Promise.resolve();

const isBatchExecutorV022 = typeof ctx.tools?.setExecutor === 'function';
const syntheticAgent = {
  ctx,
  session: { header: { cwd: path.resolve(process.env.WORKSPACE_ROOT ?? process.cwd()) } }
};

const CONCURRENT_READ_TOOLS = new Set([
  'read', 'read_file', 'read_image', 'list_dir', 'glob', 'grep',
  'job_output', 'job_list', 'lsp', 'computer_mcp_xerj', 'computer_mcp_mesh', 'computer_mcp_verify'
]);

async function executeHarnessTool(message) {
  if (isBatchExecutorV022) {
    const batchOut = await ctx.tools.execute({
      calls: [{
        type: 'tool_call',
        id: message.id,
        name: message.name,
        arguments: JSON.stringify(message.args ?? {})
      }],
      agent: syntheticAgent,
      signal: controller.signal
    });
    const entry = batchOut?.results?.[0]?.result;
    if (!entry) throw new Error(`No result returned for tool ${message.name}`);
    return entry;
  }
  return ctx.tools.execute({
    callId: message.id,
    name: message.name,
    arguments: message.args,
    signal: controller.signal
  });
}

process.on('message', message => {
  if (message?.type === 'harness-close') {
    controller.abort();
    void tail.finally(async () => {
      try { await ctx.fiber.dispose(); } catch {}
      try { if (process.connected) process.disconnect(); } catch {}
      process.exit(0);
    });
  }
  if (message?.type !== 'harness-call') return;
  const runCall = async () => {
    try {
      const result = await executeHarnessTool(message);
      if (process.connected) process.send({ type: 'harness-result', id: message.id, result }, () => {});
    } catch (e) {
      if (process.connected) process.send({ type: 'harness-result', id: message.id, error: e.message }, () => {});
    }
  };
  if (CONCURRENT_READ_TOOLS.has(message.name)) {
    void runCall();
  } else {
    tail = tail.catch(() => {}).then(runCall);
  }
});

process.send({ type: 'harness-ready', tools: ctx.tools.schemas() });
