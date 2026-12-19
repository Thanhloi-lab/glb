// Gate every DSH tool before dispatch. Node IPC carries exact arguments to the local dialog.
import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { withNetworkApproval } from '../platform/docker-shell.mjs';
import { jailedPath } from '../../bridge.mjs';

export const name = 'bridge-owner-gate';

export function requestOwner(exec, details = exec.arguments, name = exec.name) {
  if (!process.send) return Promise.resolve(false);
  return new Promise(resolve => {
    const id = randomUUID();
    let finished = false;
    const finish = value => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      process.off('message', listener);
      exec.signal.removeEventListener('abort', abort);
      resolve(value === true);
    };
    const listener = message => { if (message?.type === 'bridge-approval-result' && message.id === id) finish(message.allowed); };
    const abort = () => finish(false);
    const timer = setTimeout(() => finish(false), 125000);
    process.on('message', listener);
    exec.signal.addEventListener('abort', abort, { once: true });
    if (exec.signal.aborted) return finish(false);
    process.send({ type: 'bridge-approval', id, name, arguments: details }, error => { if (error) finish(false); });
  });
}

const SEARCH_IGNORES = new Set([
  'node_modules', '.git', '.agents', '.artifacts', '.bridge', '.sessions', '.venv', 'venv', 'env',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.cache', '.gradle', 'build', 'dist', '.idea', '.vscode', '.cxx'
]);

const PERMITTED_DSH_TOOLS = new Set([
  'read', 'read_file', 'read_image', 'write', 'edit', 'list_dir', 'glob', 'grep', 'web_perf',
  'bash', 'job_output', 'job_list', 'job_kill',
  'lsp', 'skill', 'goal', 'ralph', 'workflow', 'todo_write', 'session_query', 'subagent',
  'computer_mcp_xerj', 'computer_mcp_verify', 'computer_mcp_mesh'
]);

const READ_SAFE_DSH_TOOLS = new Set([
  'read', 'read_file', 'read_image', 'list_dir', 'glob', 'grep', 'job_output', 'job_list',
  'lsp', 'skill', 'session_query', 'computer_mcp_xerj', 'computer_mcp_verify', 'computer_mcp_mesh'
]);

export function apply(ctx) {
  ctx.on('tools/pre-execute', async exec => {
    if (!PERMITTED_DSH_TOOLS.has(exec.name)) return { kind: 'deny', reason: 'Tool disabled by bridge owner policy' };
    if (['glob', 'grep'].includes(exec.name)) {
      const root = process.env.WORKSPACE_ROOT;
      const startTarget = await jailedPath(root, exec.arguments.path ?? '.');
      let count = 0;
      async function check(current) {
        if (++count > 100000) throw Error('Search tree too large');
        const stat = await fs.lstat(current);
        if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) throw Error('Links denied');
        if (stat.isDirectory()) {
          for (const entry of await fs.readdir(current, { withFileTypes: true })) {
            if (SEARCH_IGNORES.has(entry.name.toLowerCase())) continue;
            if (entry.isSymbolicLink()) throw Error('Links denied');
            await check(path.join(current, entry.name));
          }
        }
      }
      await check(startTarget);
    }
    if (exec.name === 'lsp' && exec.arguments?.file_path) {
      await jailedPath(process.env.WORKSPACE_ROOT, exec.arguments.file_path);
    }
    if (JSON.stringify(exec.arguments).includes('danger-full-access') || exec.arguments.sandbox_permissions !== undefined) {
      return { kind: 'deny', reason: 'Sandbox escalation disabled by bridge' };
    }
    const shell = ctx.get?.('shell');
    if (['bash', 'job_output', 'job_list', 'job_kill'].includes(exec.name) && (!shell?.dockerBacked || !shell.available)) {
      return { kind: 'deny', reason: 'Docker command provider unavailable; commands disabled' };
    }
    if (exec.arguments.network !== undefined && typeof exec.arguments.network !== 'boolean') {
      return { kind: 'deny', reason: 'network must be a boolean' };
    }

    const policy = (process.env.BRIDGE_APPROVAL_POLICY ?? 'manual').toLowerCase();
    const hasApprovalChannel = typeof process.send === 'function' || Boolean(ctx.get?.('shell'));
    const isRead = READ_SAFE_DSH_TOOLS.has(exec.name);
    const isWrite = ['write', 'edit', 'goal', 'todo_write', 'ralph', 'workflow', 'subagent'].includes(exec.name);
    const isCommand = ['bash', 'job_kill'].includes(exec.name);
    const isNetwork = exec.arguments.network === true;
    if (hasApprovalChannel && policy === 'auto' && (isRead || isWrite || (isCommand && !isNetwork) || exec.name === 'web_perf')) return { kind: 'allow' };
    if (hasApprovalChannel && policy === 'read_auto' && isRead) return { kind: 'allow' };
    const details = exec.name === 'bash' ? { ...exec.arguments, network: isNetwork, image: shell.image } : exec.arguments;
    const allowed = await requestOwner(exec, details);
    return allowed ? { kind: 'allow' } : { kind: 'deny', reason: 'Local owner denied action' };
  });

  ctx.on('tools/execute', async (exec, next) => {
    if (exec.name !== 'bash' || exec.arguments.network !== true) return next();
    const shell = ctx.get?.('shell');
    if (!shell?.dockerBacked || !shell.available) throw Error('Docker provider unavailable');
    if (!await requestOwner(exec, { warning: 'NETWORK ACCESS: allow this command to reach the network?', command: exec.arguments.command, workdir: exec.arguments.workdir, image: shell.image, network: true }, 'NETWORK ACCESS')) {
      throw Error('Separate owner network approval denied');
    }
    if (exec.signal.aborted) throw Error('Cancelled');
    return withNetworkApproval(next);
  });
}
