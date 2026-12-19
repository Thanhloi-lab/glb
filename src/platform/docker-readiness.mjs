import { access, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { docker } from './docker-shell.mjs';

const sandboxDir = fileURLToPath(new URL('../../sandbox-image', import.meta.url));
const imageLockPath = path.join(sandboxDir, 'image-lock.json');

export async function ensureSandboxImagePinned() {
  let locked = '';
  try {
    const raw = JSON.parse((await readFile(imageLockPath, 'utf8')).replace(/^\uFEFF/, ''));
    locked = String(raw?.image || '').trim();
  } catch {}
  if (/^sha256:[a-f0-9]{64}$/.test(locked)) {
    try {
      await docker(['image', 'inspect', locked, '--format', '{{.Id}}'], { timeoutMs: 5000 });
      return locked;
    } catch {}
  }
  const tag = 'computer-mcp-sandbox:local';
  await docker(['build', '--pull=missing', '-t', tag, sandboxDir], { timeoutMs: 180000 });
  const idRes = await docker(['image', 'inspect', tag, '--format', '{{.Id}}'], { timeoutMs: 5000 });
  const digest = idRes.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(digest)) {
    throw Error('Failed to resolve sha256 image digest after building sandbox-image');
  }
  await writeFile(
    imageLockPath,
    JSON.stringify({ builtAt: new Date().toISOString(), note: 'Auto-built Computer MCP Docker sandbox image', image: digest }, null, 2) + '\n',
    'utf8'
  );
  return digest;
}

export async function dockerReady({ waitMs = 90000, autoStart = true, autoBuildImage = true } = {}) {
  const deadline = Date.now() + Math.min(Math.max(waitMs, 0), 90000);
  const probe = async () => {
    try {
      return (await docker(['info', '--format', '{{.OSType}}'], { timeoutMs: Math.max(1, Math.min(3000, deadline - Date.now())) })).stdout.trim() === 'linux';
    } catch {
      return false;
    }
  };
  let engineUp = await probe();
  if (!engineUp && autoStart && process.platform === 'win32') {
    const desktop = path.join(process.env.ProgramFiles ?? '', 'Docker', 'Docker', 'Docker Desktop.exe');
    try {
      await access(desktop);
      const child = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [desktop], { windowsHide: true, stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    } catch {}
  }
  while (!engineUp && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, Math.min(1000, deadline - Date.now())));
    engineUp = await probe();
  }
  if (!engineUp) return false;
  if (autoBuildImage) {
    try {
      await ensureSandboxImagePinned();
    } catch (err) {
      console.error('[Computer MCP] Docker engine is online, but sandbox image build failed:', err?.message || err);
      return false;
    }
  }
  return true;
}
