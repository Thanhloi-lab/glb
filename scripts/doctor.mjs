#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDotEnv, detectCloudflaredBin, ensureWorkspaceRoot, ensureBridgeSecret } from '../src/infra/bootstrap-env.mjs';
import { resolveDshSourceHome, installedPath } from '../src/infra/dependencies.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
loadDotEnv(REPO_ROOT);

const rows = [];
const add = (status, label, detail) => rows.push({ status, label, detail });

const nodeMajor = Number(process.versions.node.split('.')[0] || 0);
add(nodeMajor >= 20 ? 'OK' : 'FAIL', 'Node.js Runtime', `v${process.versions.node} (requires >= 20.0.0)`);

let sdkInstalled = false;
try {
  sdkInstalled = Boolean(installedPath('@modelcontextprotocol/sdk', '/package.json'));
} catch {}
add(sdkInstalled ? 'OK' : 'FAIL', 'MCP SDK Dependency', sdkInstalled ? '@modelcontextprotocol/sdk installed' : 'Run `npm install` first');

const ws = ensureWorkspaceRoot(REPO_ROOT);
const sec = ensureBridgeSecret(REPO_ROOT);
add('OK', 'Default Workspace', ws);
add(sec.length === 64 ? 'OK' : 'FAIL', 'Persistent Bridge Secret', `.agents/bridge-secret ready (${sec.slice(0, 6)}...${sec.slice(-4)})`);

let dockerStatus = 'Not running (Host-Lite mode will be used automatically)';
let dockerTag = 'OPTIONAL';
try {
  const osType = execFileSync('docker', ['info', '--format', '{{.OSType}}'], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim();
  if (osType === 'linux') {
    dockerTag = 'OK';
    dockerStatus = 'Linux container engine online (hardened DockerShell active)';
  } else if (osType) {
    dockerStatus = `Docker engine mode '${osType}' (switch to Linux containers for DockerShell)`;
  }
} catch {}
add(dockerTag, 'Docker Container Sandbox', dockerStatus);

const tunnels = [];
try {
  const tsBin = process.env.TAILSCALE_BIN || (process.platform === 'win32' ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe') : 'tailscale');
  const ts = JSON.parse(execFileSync(tsBin, ['status', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 4000 }));
  const dns = String(ts?.Self?.DNSName || '').replace(/\.$/, '');
  if (dns) tunnels.push(`Tailscale (${dns})`);
} catch {}
if (detectCloudflaredBin()) tunnels.push('Cloudflare Quick Tunnel (cloudflared)');
try {
  execFileSync(process.env.NGROK_BIN || 'ngrok', ['version'], { stdio: 'ignore', windowsHide: true, timeout: 2500 });
  tunnels.push('ngrok');
} catch {}
add(
  tunnels.length > 0 ? 'OK' : 'INFO',
  'Cloud HTTPS Tunnel',
  tunnels.length > 0
    ? tunnels.join(', ')
    : 'Local mode ready (`http://127.0.0.1:8787`). Install Tailscale or `cloudflared` to connect Cloud Gemini Web.'
);

const installedHarnesses = [];
for (const [label, bin] of [
  ['opencode', process.env.OPENCODE_BIN || 'opencode'],
  ['codex', process.env.CODEX_BIN || 'codex'],
  ['claude', process.env.CLAUDE_BIN || 'claude'],
  ['antigravity', process.env.AGY_BIN || 'agy']
]) {
  try {
    execFileSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 2500 });
    installedHarnesses.push(label);
  } catch {}
}
if (resolveDshSourceHome()) installedHarnesses.push('dsh');
if (process.env.CUSTOM_HARNESS_BIN) installedHarnesses.push(`custom:${process.env.CUSTOM_HARNESS_BIN}`);

add(
  'OK',
  'Coding Harnesses',
  installedHarnesses.length > 0
    ? `Built-in MCP tools + [${installedHarnesses.join(', ')}]`
    : 'Built-in MCP tools ready (optional: install opencode, codex, claude, or agy for subagent_exec)'
);

const extManifest = path.join(REPO_ROOT, 'chrome-extension', 'manifest.json');
add(fs.existsSync(extManifest) ? 'OK' : 'WARN', 'Auto-Pilot Extension', fs.existsSync(extManifest) ? 'Ready in chrome-extension/ (load unpacked in chrome://extensions)' : 'Missing chrome-extension/manifest.json');

console.log('\n=== Gemini Local Bridge (GLB) — First-Run Doctor ===');
for (const r of rows) {
  console.log(`  [${r.status.padEnd(8)}] ${r.label.padEnd(26)} ${r.detail}`);
}
const failed = rows.some((r) => r.status === 'FAIL');
console.log(failed ? '\nResult: Fix [FAIL] items above, then run `npm start`.\n' : '\nResult: Ready to launch! Run `npm run quickstart` (or double-click Start-Gemini-Local-Bridge).\n');
process.exit(failed ? 1 : 0);
