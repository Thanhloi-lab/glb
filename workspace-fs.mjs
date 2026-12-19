import path from 'node:path';
import { jailedPath } from './bridge.mjs';
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';

const fsMod = await import(
  resolveDshModuleUrl('@deepseek-ai/dsh-fs-local', 'packages/fs/fs-local/src/index.ts')
);
const LocalFileSystem = fsMod.LocalFileSystem ?? fsMod.default;

// A stricter provider than DSH's default: reads and mutations both stay in the workspace.
export default class WorkspaceFileSystem extends LocalFileSystem {
  async checked(input, opts, write = false) {
    const root = process.env.WORKSPACE_ROOT;
    const absolute = path.resolve(opts?.cwd ?? root, input);
    const relative = path.relative(root, absolute) || '.';
    return jailedPath(root, relative, write);
  }
  async resolve(input, opts) { return super.resolve(await this.checked(input, opts), { ...opts, cwd: process.env.WORKSPACE_ROOT }); }
  async lstat(input, opts, signal) { return super.lstat(await this.checked(input, opts), undefined, signal); }
  async guard(target, write = false) { await this.checked(this.processPath(target), undefined, write); return target; }
  async stat(t, ...args) { return super.stat(await this.guard(t), ...args); }
  async readText(t, ...args) { return super.readText(await this.guard(t), ...args); }
  async streamText(t, ...args) { return super.streamText(await this.guard(t), ...args); }
  async readBytes(t, ...args) { return super.readBytes(await this.guard(t), ...args); }
  async listDir(t, ...args) {
    const entries = await super.listDir(await this.guard(t), ...args);
    return Array.isArray(entries) ? entries.filter(e => {
      const name = typeof e === 'string' ? e : e?.name ?? e?.path ?? '';
      return !/^(?:.*[\\/])?\.bridge(?:[\\/]|$)/i.test(name);
    }) : entries;
  }
  async writeText(t, ...args) { return super.writeText(await this.guard(t, true), ...args); }
  async editText(t, ...args) { return super.editText(await this.guard(t, true), ...args); }
  async deleteFile(t, ...args) {
    if (typeof super.deleteFile === 'function') return super.deleteFile(await this.guard(t, true), ...args);
  }
}
