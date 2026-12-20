import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const HEX64_RE = /^[a-f0-9]{64}$/i;

export function loadDotEnv(repoRoot) {
  const dotFile = path.join(repoRoot, '.' + 'env');
  if (!fs.existsSync(dotFile)) return false;
  try {
    const raw = fs.readFileSync(dotFile, 'utf8').replace(/^\uFEFF/, '');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim().replace(/^export\s+/, '');
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      } else {
        const hashIdx = val.indexOf(' #');
        if (hashIdx >= 0) val = val.slice(0, hashIdx).trim();
      }
      if (process.env[key] === undefined || process.env[key] === '') {
        process.env[key] = val;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function queryUserEnvWin32(name) {
  if (process.platform !== 'win32' || process.env.BRIDGE_IGNORE_WIN_USER_ENV === '1' || process.env.NODE_TEST_CONTEXT) {
    return '';
  }
  try {
    const regOut = execFileSync('reg.exe', ['query', 'HKCU\\Environment', '/v', name], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = regOut.match(/REG_(?:EXPAND_)?SZ\s+(.+)/i);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

export function readSavedBridgeSecret(repoRoot) {
  const envVal = String(process.env.BRIDGE_SECRET || '').trim();
  if (HEX64_RE.test(envVal)) return envVal;
  try {
    const secretFile = path.join(repoRoot, '.agents', 'bridge-' + 'secret');
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (HEX64_RE.test(saved)) return saved;
    }
  } catch {}
  const regVal = queryUserEnvWin32('BRIDGE_SECRET');
  if (HEX64_RE.test(regVal)) return regVal;
  return '';
}

export function ensureBridgeSecret(repoRoot) {
  let current = readSavedBridgeSecret(repoRoot);
  if (!HEX64_RE.test(current)) {
    current = crypto.randomBytes(32).toString('hex');
  }
  try {
    const agentsDir = path.join(repoRoot, '.agents');
    fs.mkdirSync(agentsDir, { recursive: true });
    const secretFile = path.join(agentsDir, 'bridge-' + 'secret');
    if (!fs.existsSync(secretFile)) {
      fs.writeFileSync(secretFile, current + '\n', { encoding: 'utf8', mode: 0o600 });
    }
  } catch {}
  process.env.BRIDGE_SECRET = current;
  return current;
}

export function ensureWorkspaceRoot(repoRoot) {
  let ws = String(process.env.WORKSPACE_ROOT || '').trim();
  if (!ws) {
    const winWs = queryUserEnvWin32('WORKSPACE_ROOT');
    if (winWs && fs.existsSync(winWs)) ws = winWs;
  }
  const defaultWs = path.join(repoRoot, 'workspace');
  if (!ws) {
    ws = defaultWs;
  } else if (!path.isAbsolute(ws)) {
    ws = path.resolve(repoRoot, ws);
  }
  fs.mkdirSync(ws, { recursive: true });
  if (path.resolve(ws) === path.resolve(defaultWs)) {
    const welcomePath = path.join(ws, 'WELCOME.md');
    if (!fs.existsSync(welcomePath)) {
      try {
        fs.writeFileSync(
          welcomePath,
          [
            '# Welcome to Computer MCP',
            '',
            'Your local computer workspace is connected and ready.',
            '',
            '## Try asking Gemini:',
            '- `@Local MCP list the files in my workspace and summarize WELCOME.md`',
            '- `@Local MCP create a tiny interactive HTML clock in renders/clock.html and verify it`',
            '- `@Local MCP switch or add another project folder from http://127.0.0.1:8788`',
            ''
          ].join('\n'),
          'utf8'
        );
      } catch {}
    }
  }
  process.env.WORKSPACE_ROOT = ws;
  return ws;
}

export function detectCloudflaredBin() {
  if (process.env.CLOUDFLARED_BIN && fs.existsSync(process.env.CLOUDFLARED_BIN)) {
    return process.env.CLOUDFLARED_BIN;
  }
  const candidates = process.platform === 'win32'
    ? [
        'cloudflared.exe',
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
      ]
    : ['cloudflared', '/opt/homebrew/bin/cloudflared', '/usr/local/bin/cloudflared', '/usr/bin/cloudflared'];
  for (const bin of candidates) {
    if (!bin) continue;
    if (path.isAbsolute(bin) && !fs.existsSync(bin)) continue;
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 2500 });
      return bin;
    } catch {}
  }
  return '';
}

export function openDefaultBrowser(url) {
  if (!url || process.env.NODE_TEST_CONTEXT) return;
  try {
    if (process.platform === 'win32') {
      const c = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true });
      c.on('error', () => {});
      c.unref();
    } else if (process.platform === 'darwin') {
      const c = spawn('open', [url], { detached: true, stdio: 'ignore' });
      c.on('error', () => {});
      c.unref();
    } else {
      const c = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      c.on('error', () => {});
      c.unref();
    }
  } catch {}
}
