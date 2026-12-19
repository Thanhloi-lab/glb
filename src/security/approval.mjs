import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

export async function approveSafely(approval, message, timeout = 120000, signal) {
  let timer;
  let abort;
  if (signal?.aborted) return false;
  try {
    return (
      (await Promise.race([
        Promise.resolve().then(() => approval(message)),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), timeout);
          abort = () => resolve(false);
          signal?.addEventListener('abort', abort, { once: true });
        })
      ])) === true
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
}

export function nativeApproval(message, timeout = 120000, signal) {
  if (signal?.aborted) return Promise.resolve(false);
  if (process.env.NODE_TEST_CONTEXT) return Promise.resolve(false);

  const safeMsg = String(message || 'Approve local action?')
    .replace(/[\r\n]+/g, '\n')
    .slice(0, 1100);

  return new Promise((resolve) => {
    let child;
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(Boolean(value));
    };
    const abort = () => {
      try { child?.kill(); } catch {}
      finish(false);
    };
    const timer = setTimeout(abort, timeout);
    signal?.addEventListener('abort', abort, { once: true });

    try {
      if (process.platform === 'win32') {
        const b64Msg = Buffer.from(safeMsg, 'utf8').toString('base64');
        const psScript = [
          'Add-Type -AssemblyName System.Windows.Forms',
          `$msg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Msg}'))`,
          "$res = [System.Windows.Forms.MessageBox]::Show($msg, 'Gemini Local Bridge (GLB) — Owner Approval', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Warning, [System.Windows.Forms.MessageBoxDefaultButton]::Button2)",
          'if ($res -eq [System.Windows.Forms.DialogResult]::Yes) { exit 0 } else { exit 1 }'
        ].join('; ');
        const psBin = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        child = spawn(psBin, ['-NoProfile', '-STA', '-NonInteractive', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')], {
          windowsHide: true,
          stdio: 'ignore'
        });
      } else if (process.platform === 'darwin') {
        const escaped = safeMsg.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const osa = `button returned of (display dialog "${escaped}" with title "Gemini Local Bridge — Owner Approval" buttons {"Deny", "Approve"} default button "Deny" with icon caution) is "Approve"`;
        child = spawn('osascript', ['-e', osa], { stdio: 'ignore' });
      } else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
        child = spawn('zenity', ['--question', '--title=Gemini Local Bridge — Owner Approval', '--default-cancel', `--text=${safeMsg}`], { stdio: 'ignore' });
      } else {
        finish(false);
        return;
      }
    } catch {
      finish(false);
      return;
    }

    child.once('error', () => finish(false));
    child.once('exit', (code) => finish(code === 0));
  });
}

export function persistUserSecret(secret) {
  try {
    const dir = join(REPO_ROOT, '.agents');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(join(dir, 'bridge-' + 'secret'), String(secret).trim() + '\n', { encoding: 'utf8', mode: 0o600 });
  } catch {}
  if (process.platform !== 'win32' || process.env.BRIDGE_IGNORE_WIN_USER_ENV === '1') return Promise.resolve();
  const script = `[Environment]::SetEnvironmentVariable('BRIDGE_SECRET',[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(String(secret)).toString('base64')}')),'User')`;
  return new Promise((resolve, reject) => {
    const child = spawn(
      join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, stdio: 'ignore' }
    );
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(Error(`Secret persistence failed (${code})`))));
  });
}
