// Jailed pinned workingDirectory service for headless Cordis 4.1 tool compositions.
import path from 'node:path';

export const name = 'bridge-working-directory';

export function apply(ctx) {
  const root = path.resolve(process.env.WORKSPACE_ROOT ?? process.cwd());
  const service = {
    defaultDirectory: root,
    get() {
      return root;
    },
    async ensure(_agent, signal) {
      signal?.throwIfAborted?.();
      return root;
    },
    async set() {
      throw new Error('Working directory is pinned to WORKSPACE_ROOT by Computer MCP');
    }
  };
  ctx.provide('workingDirectory', true);
  ctx.workingDirectory = service;
}
