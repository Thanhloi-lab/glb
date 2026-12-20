#!/usr/bin/env node
/**
 * ecosystem-cli.mjs — Unified Zero-EINVAL Ecosystem CLI Dispatcher for Computer MCP
 * Wraps complementary 2026 agent tools cleanly on Windows/Linux/macOS without .cmd shell bugs:
 *   - rtk (Rust Token Killer v1.3+ CLI output compressor)
 *   - agent-desktop (Vercel Labs headless accessibility-tree desktop CLI)
 *   - agent-browser (Vercel Labs accessibility-tree browser CLI)
 *   - chrome-devtools / chrome-devtools-mcp (Google Chrome DevTools CLI & MCP)
 *   - sg / ast-grep (structural AST search & rewrite)
 *   - context7-mcp (Upstash real-time library documentation MCP)
 *   - serena / iron-proxy (optional host binaries when installed)
 *   - egress-proxy (native Computer MCP phantom-token egress firewall)
 *   - provenance & recipes (evidence-linked memory claims & self-evolving recipes)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectRtkBinary, compressCliOutput, getCompressionStats } from './src/infra/cli-compressor.mjs';
import { DEFAULT_DENY_CIDRS, isHostAllowed, resolveAndVerifyHost } from './src/security/egress-proxy.mjs';
import { recordEvidenceClaim, verifyClaimsStaleness, recordToolRecipe, matchToolRecipes } from './src/memory/memory-provenance.mjs';

const npmGlobalModules = path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'npm', 'node_modules');
const userLocalBin = path.join(os.homedir(), '.local', 'bin');

function firstExisting(candidates) {
  for (const c of candidates.filter(Boolean)) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {}
  }
  return null;
}

export function resolveEcosystemTools() {
  const rtkBin = detectRtkBinary();
  const sgBin = firstExisting([
    process.env.AST_GREP_BIN,
    path.join(userLocalBin, 'ast-grep.exe'),
    path.join(userLocalBin, 'sg.exe'),
    path.join(userLocalBin, 'ast-grep'),
    path.join(userLocalBin, 'sg')
  ]);
  const agentDesktopScript = firstExisting([
    process.env.AGENT_DESKTOP_BIN,
    path.join(npmGlobalModules, 'agent-desktop', 'bin', 'agent-desktop'),
    path.join(npmGlobalModules, 'agent-desktop', 'bin', 'agent-desktop.js')
  ]);
  const agentBrowserScript = firstExisting([
    process.env.AGENT_BROWSER_BIN,
    path.join(npmGlobalModules, 'agent-browser', 'bin', 'agent-browser.js')
  ]);
  const chromeDevtoolsCli = firstExisting([
    process.env.CHROME_DEVTOOLS_BIN,
    path.join(npmGlobalModules, 'chrome-devtools-mcp', 'out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools.js')
  ]);
  const chromeDevtoolsMcp = firstExisting([
    process.env.CHROME_DEVTOOLS_MCP_BIN,
    path.join(npmGlobalModules, 'chrome-devtools-mcp', 'out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools-mcp.js')
  ]);
  const context7Mcp = firstExisting([
    process.env.CONTEXT7_MCP_BIN,
    path.join(npmGlobalModules, '@upstash', 'context7-mcp', 'dist', 'index.js')
  ]);
  const serenaBin = firstExisting([
    process.env.SERENA_BIN,
    path.join(userLocalBin, 'serena.exe'),
    path.join(userLocalBin, 'serena')
  ]);
  const ironProxyBin = firstExisting([
    process.env.IRON_PROXY_BIN,
    path.join(userLocalBin, 'iron-proxy.exe'),
    path.join(os.homedir(), '.cargo', 'bin', 'iron-proxy.exe')
  ]);

  return {
    rtk: { available: Boolean(rtkBin), path: rtkBin, mode: rtkBin ? 'native-exe' : 'js-fallback' },
    'ast-grep': { available: Boolean(sgBin), path: sgBin, mode: 'native-exe' },
    'agent-desktop': { available: Boolean(agentDesktopScript), path: agentDesktopScript, mode: 'node-entry' },
    'agent-browser': { available: Boolean(agentBrowserScript), path: agentBrowserScript, mode: 'node-entry' },
    'chrome-devtools': { available: Boolean(chromeDevtoolsCli), path: chromeDevtoolsCli, mode: 'node-entry' },
    'chrome-devtools-mcp': { available: Boolean(chromeDevtoolsMcp), path: chromeDevtoolsMcp, mode: 'node-entry' },
    'context7-mcp': { available: Boolean(context7Mcp), path: context7Mcp, mode: 'node-entry' },
    serena: { available: Boolean(serenaBin), path: serenaBin, mode: serenaBin ? 'native-exe' : 'uvx-on-demand' },
    'iron-proxy': { available: Boolean(ironProxyBin), path: ironProxyBin, mode: ironProxyBin ? 'native-exe' : 'egress-proxy-native' },
    'egress-proxy': { available: true, path: path.join(path.dirname(fileURLToPath(import.meta.url)), 'egress-proxy.mjs'), mode: 'builtin-node' }
  };
}

export function resolveBridgeAliasArgv(rawExec, executable, argv, cwd, bridgeDir) {
  const out = [...argv];
  if (process.platform === 'win32' && (rawExec === 'npm' || rawExec === 'npx') && /node(?:\.exe)?$/i.test(executable)) {
    const cliJs = firstExisting([
      path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', `${rawExec}-cli.js`),
      path.join(npmGlobalModules, 'npm', 'bin', `${rawExec}-cli.js`)
    ]);
    if (cliJs) return [cliJs, ...out];
  }
  if (rawExec === 'wincli') return [path.join(bridgeDir, 'wincli.mjs'), ...out];
  if (rawExec === 'swarm-sandbox') return [path.join(bridgeDir, 'cloud-swarm-sandbox.mjs'), ...out];
  if (rawExec === 'mcp-hq' || rawExec === 'hq-cli') return [path.join(bridgeDir, 'hq-cli.mjs'), ...out];
  if (rawExec === 'ecosystem-cli') return [path.join(bridgeDir, 'ecosystem-cli.mjs'), ...out];
  if (rawExec === 'egress-proxy') return [path.join(bridgeDir, 'egress-proxy.mjs'), ...out];
  const ecoMap = { 'agent-desktop': 'desktop', 'agent-browser': 'browser', 'chrome-devtools': 'devtools', 'chrome-devtools-mcp': 'devtools-mcp', 'context7-mcp': 'context7' };
  if (Object.hasOwn(ecoMap, rawExec)) return [path.join(bridgeDir, 'ecosystem-cli.mjs'), ecoMap[rawExec], ...out];
  if (/node(?:\.exe)?$/i.test(executable)) {
    const cliIdx = out.findIndex((a) => /^(?:\.[\\/])?(?:wincli|archify|visual-eval|jev-gate|ecosystem-cli|egress-proxy|hq-cli)\.mjs$/i.test(a));
    if (cliIdx !== -1 && !fs.existsSync(path.join(cwd, out[cliIdx]))) {
      out[cliIdx] = path.join(bridgeDir, path.basename(out[cliIdx]));
    }
  }
  return out;
}

function runDirect(execPath, argv, { compress = false } = {}) {
  const res = spawnSync(execPath, argv, {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024
  });
  let stdout = res.stdout || '';
  const stderr = res.stderr || '';
  if (compress && stdout) {
    stdout = compressCliOutput(stdout).text;
  }
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exitCode = typeof res.status === 'number' ? res.status : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const [subRaw, ...rest] = process.argv.slice(2);
  const sub = (subRaw || 'doctor').toLowerCase();
  const tools = resolveEcosystemTools();

  if (sub === 'doctor' || sub === 'status') {
    let rtkVersion = null;
    if (tools.rtk.available) {
      try {
        rtkVersion = execFileSync(tools.rtk.path, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim();
      } catch {}
    }
    let sgVersion = null;
    if (tools['ast-grep'].available) {
      try {
        sgVersion = execFileSync(tools['ast-grep'].path, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim();
      } catch {}
    }
    console.log(JSON.stringify({
      ok: true,
      ecosystemVersion: '8.0.0',
      tools,
      versions: { rtk: rtkVersion, 'ast-grep': sgVersion },
      compression: getCompressionStats()
    }, null, 2));
  } else if (sub === 'desktop' || sub === 'agent-desktop') {
    if (!tools['agent-desktop'].available) {
      console.error('agent-desktop not installed. Run: npm install -g agent-desktop');
      process.exit(1);
    }
    runDirect(process.execPath, [tools['agent-desktop'].path, ...rest]);
  } else if (sub === 'browser' || sub === 'agent-browser') {
    if (!tools['agent-browser'].available) {
      console.error('agent-browser not installed. Run: npm install -g agent-browser');
      process.exit(1);
    }
    runDirect(process.execPath, [tools['agent-browser'].path, ...rest]);
  } else if (sub === 'devtools' || sub === 'chrome-devtools') {
    if (!tools['chrome-devtools'].available) {
      console.error('chrome-devtools-mcp not installed. Run: npm install -g chrome-devtools-mcp');
      process.exit(1);
    }
    runDirect(process.execPath, [tools['chrome-devtools'].path, ...rest]);
  } else if (sub === 'devtools-mcp' || sub === 'chrome-devtools-mcp') {
    if (!tools['chrome-devtools-mcp'].available) {
      console.error('chrome-devtools-mcp not installed. Run: npm install -g chrome-devtools-mcp');
      process.exit(1);
    }
    runDirect(process.execPath, [tools['chrome-devtools-mcp'].path, ...rest]);
  } else if (sub === 'context7' || sub === 'context7-mcp') {
    if (!tools['context7-mcp'].available) {
      console.error('@upstash/context7-mcp not installed. Run: npm install -g @upstash/context7-mcp');
      process.exit(1);
    }
    runDirect(process.execPath, [tools['context7-mcp'].path, ...rest]);
  } else if (sub === 'ast' || sub === 'sg' || sub === 'ast-grep') {
    if (!tools['ast-grep'].available) {
      console.error('ast-grep (sg) not installed.');
      process.exit(1);
    }
    runDirect(tools['ast-grep'].path, rest);
  } else if (sub === 'rtk') {
    if (tools.rtk.available) {
      runDirect(tools.rtk.path, rest);
    } else {
      console.error('rtk binary not found; falling back to cli-compressor stats');
      console.log(JSON.stringify(getCompressionStats(), null, 2));
    }
  } else if (sub === 'egress') {
    const action = (rest[0] || 'status').toLowerCase();
    if (action === 'test-policy') {
      const host = rest[1] || '169.254.169.254';
      const allow = (rest[2] || 'api.github.com,*.npmjs.org').split(',').filter(Boolean);
      const dnsCheck = await resolveAndVerifyHost(host);
      console.log(JSON.stringify({ ok: true, host, allowDomains: allow, domainAllowed: isHostAllowed(host, allow), dnsCheck }, null, 2));
    } else {
      console.log(JSON.stringify({ ok: true, defaultDenyCidrs: DEFAULT_DENY_CIDRS }, null, 2));
    }
  } else if (sub === 'provenance') {
    const action = (rest[0] || 'check').toLowerCase();
    if (action === 'record') {
      const statement = rest[1] || '';
      const files = rest.slice(2);
      const claim = recordEvidenceClaim(process.cwd(), { statement, files });
      console.log(JSON.stringify({ ok: true, claim }, null, 2));
    } else {
      console.log(JSON.stringify(verifyClaimsStaleness(process.cwd()), null, 2));
    }
  } else if (sub === 'recipes') {
    const action = (rest[0] || 'match').toLowerCase();
    if (action === 'record') {
      const [name, tool, trigger, ...argsTemplate] = rest.slice(1);
      const recipe = recordToolRecipe(process.cwd(), { name, tool, trigger, argsTemplate });
      console.log(JSON.stringify({ ok: true, recipe }, null, 2));
    } else {
      const query = rest.slice(1).join(' ');
      console.log(JSON.stringify({ ok: true, recipes: matchToolRecipes(process.cwd(), query) }, null, 2));
    }
  } else {
    console.log(JSON.stringify({
      ok: true,
      usage: 'ecosystem-cli <doctor|desktop|browser|devtools|ast|rtk|egress|provenance|recipes> [...args]'
    }, null, 2));
  }
}
