// Controlled performance tool: no model-supplied code or shell command is executed.
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';
import { runPerf } from './src/eval/perf.mjs';

const { defineTool } = await import(
  resolveDshModuleUrl('@deepseek-ai/dsh-tools', 'packages/core/tools/src/index.ts')
);

export const name = 'bridge-web-perf';
export const inject = ['tools'];

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'web_perf',
    description: 'Measure a loopback web app or the sample page; saves trace, video, screenshot, and Web Vitals in the workspace.',
    parameters: {
      url: { type: 'string', description: 'Loopback HTTP URL or workspace HTML path; omit for the sample page unless port is specified.' },
      port: { type: 'integer', description: 'Optional loopback port (1..65535) to avoid passing literal loopback URLs.' },
      path: { type: 'string', description: 'Optional URL path when port is specified (defaults to "/").' }
    },
    output: { schema: { type: 'json' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
    async execute(args, exec) {
      if (exec.signal.aborted) throw Error('Cancelled');
      const hasTarget = Boolean(args.url || args.port);
      return runPerf({ root: process.env.WORKSPACE_ROOT, url: args.url, port: args.port, path: args.path, sample: !hasTarget, signal: exec.signal });
    }
  }));
}
