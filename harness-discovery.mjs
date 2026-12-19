// Directory listing uses DSH's jailed filesystem provider, not Node filesystem reads.
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';

const { defineTool } = await import(
  resolveDshModuleUrl('@deepseek-ai/dsh-tools', 'packages/core/tools/src/index.ts')
);

export const inject = ['tools', 'fs'];

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'read_file',
    description: 'Download a jailed workspace file as UTF-8 or base64 (maximum 16 MiB).',
    parameters: { path: { type: 'string', required: true } },
    isConcurrencySafe: () => true,
    output: { schema: { type: 'json' }, render: (_, v) => [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }] },
    async execute(args, exec) {
      const target = await ctx.fs.resolve(args.path);
      const info = await ctx.fs.stat(target, exec.signal);
      if (info?.type !== 'file' || info.size > 16 * 1024 * 1024) throw Error('Regular file <=16 MiB required');
      const data = Buffer.from(await ctx.fs.readBytes(target, exec.signal, 16 * 1024 * 1024));
      try {
        if (!data.includes(0) && !/\.(zip|webm|pdf|wasm|exe|bin|gz|mp4|mp3|woff2?|ttf|ico|png|jpe?g|webp)$/i.test(args.path)) {
          return new TextDecoder('utf-8', { fatal: true }).decode(data);
        }
      } catch {}
      return { encoding: 'base64', data: data.toString('base64') };
    }
  }));

  ctx.tools.register(defineTool({
    name: 'list_dir',
    description: 'List a workspace directory using the jailed DSH filesystem.',
    parameters: { path: { type: 'string' } },
    isConcurrencySafe: () => true,
    output: { schema: { type: 'json' }, render: (_, v) => [{ type: 'text', text: JSON.stringify(v) }] },
    async execute(args, exec) {
      const target = await ctx.fs.resolve(args.path ?? '.');
      return (await ctx.fs.listDir(target, exec.signal)).map(e => ({ name: e.name, type: e.type }));
    }
  }));
}
