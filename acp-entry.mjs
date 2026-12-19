import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';
import { loadDotEnv, readSavedBridgeSecret } from './src/infra/bootstrap-env.mjs';
import { runStdioHttpRelay } from './stdio-http-relay.mjs';

const baseDir = path.dirname(fileURLToPath(import.meta.url));
loadDotEnv(baseDir);

if (process.argv.includes('--capabilities')) {
  const manifest = {
    protocol: 'agent-client-protocol',
    schemaVersion: 'v2',
    mcpSpec: '2026-07-28',
    mcpApps: '2026-01-26',
    capabilities: {
      stdioRelay: true,
      codeModePtc: true,
      progressiveDiscovery: true,
      etagCaching: true,
      pushEvents: true,
      dpopAuth: true,
      egressProxy: true,
      ecosystemTools: ['rtk', 'agent-desktop', 'agent-browser', 'chrome-devtools', 'ast-grep', 'context7-mcp', 'egress-proxy', 'ecosystem-cli']
    }
  };
  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n');
  process.exit(0);
}

function resolveLocalMcpEndpoint() {
  if (process.env.BRIDGE_MCP_URL) return process.env.BRIDGE_MCP_URL.trim();
  const port = process.env.BRIDGE_PORT || process.env.PORT || '8787';
  const envKey = (process.env.BRIDGE_SECRET || readSavedBridgeSecret(baseDir) || '').trim();
  if (envKey) return `http://127.0.0.1:${port}/mcp/${envKey}`;
  try {
    const cfgFile = path.join(baseDir, '.agents', 'dibridge.json');
    if (fs.existsSync(cfgFile)) {
      const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, ''));
      if (cfg?.localNode?.mcpUrl) return String(cfg.localNode.mcpUrl).trim();
    }
  } catch {}
  return `http://127.0.0.1:${port}/mcp`;
}

const useDshMode = process.env.BRIDGE_ACP_MODE === 'dsh' && Boolean((process.env.BRIDGE_DSH_SOURCE ?? '').trim());

if (useDshMode) {
  const home = process.env.BRIDGE_DSH_SOURCE.trim();
  try {
    const bootUrl = resolveDshModuleUrl('@deepseek-ai/dsh-app-boot', 'packages/boot/app-boot/src/index.ts', home);
    const bootMod = await import(bootUrl);
    if (typeof bootMod.installFailLoud === 'function') bootMod.installFailLoud('bridge-acp');
    const bareModuleBaseUrl = pathToFileURL(path.join(home, 'package.json')).href;
    const ctx = await bootMod.boot('bridge-acp', process.env.BRIDGE_DSH_CONFIG, undefined, undefined, bareModuleBaseUrl);
    process.stderr.write('bridge ACP (DSH): ready\n');
    process.stdin.on('end', () => void Promise.resolve(ctx?.fiber?.dispose?.()).then(() => process.exit(0), () => process.exit(1)));
  } catch (err) {
    process.stderr.write(`bridge ACP (DSH) failed, falling back to stdio HTTP relay: ${err?.message || err}\n`);
    runStdioHttpRelay({ endpointUrl: resolveLocalMcpEndpoint() });
  }
} else {
  const endpointUrl = resolveLocalMcpEndpoint();
  process.stderr.write(`Computer MCP stdio relay ready -> ${endpointUrl.replace(/(\/mcp\/)[a-f0-9]{16,}/i, '$1***')}\n`);
  runStdioHttpRelay({ endpointUrl });
}
