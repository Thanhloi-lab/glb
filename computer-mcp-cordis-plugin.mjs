// @computer-mcp/dsh-plugin — Cordis plugin exposing XERJ AST/BM25 search, >=92/100 visual verification,
// and dual-PC mesh telemetry directly inside DeepSeek Harness tool and ACP subagent runtimes.
import { resolveDshModuleUrl } from './src/infra/dependencies.mjs';
import { jailedPath } from './bridge.mjs';
import { createXerjProvider } from './src/ide/xerj-provider.mjs';
import { inspectArtifact } from './src/eval/perf.mjs';
import { evaluateVisualOutput } from './src/eval/visual-eval.mjs';
import { sampleLocalPcTelemetry, selectBestNode } from './src/mesh/mesh-scheduler.mjs';

const { defineTool } = await import(
  resolveDshModuleUrl('@deepseek-ai/dsh-tools', 'packages/core/tools/src/index.ts')
);

export const name = 'computer-mcp-plugin';
export const inject = ['tools'];

const xerjCache = new Map();
function getXerj(root) {
  if (!xerjCache.has(root)) xerjCache.set(root, createXerjProvider({ root }));
  return xerjCache.get(root);
}

export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'computer_mcp_xerj',
    description: 'Fast XERJ BM25/AST code search, symbol definition lookup, and structural file outline inside the jailed workspace.',
    parameters: {
      action: { type: 'string', required: true, description: 'Operation: "search", "def", or "outline"' },
      query: { type: 'string', description: 'Search query when action is "search"' },
      symbol: { type: 'string', description: 'Symbol name when action is "def"' },
      path: { type: 'string', description: 'Relative file path when action is "outline"' },
      limit: { type: 'integer', description: 'Maximum search hits (default 10)' }
    },
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
    },
    async execute(args, exec) {
      exec.signal?.throwIfAborted?.();
      const root = process.env.WORKSPACE_ROOT ?? process.cwd();
      const xerj = getXerj(root);
      if (args.action === 'search') {
        if (!args.query) throw new Error('query is required for action="search"');
        return xerj.search(args.query, args.limit ?? 10);
      }
      if (args.action === 'def') {
        if (!args.symbol) throw new Error('symbol is required for action="def"');
        return xerj.def(args.symbol);
      }
      if (args.action === 'outline') {
        if (!args.path) throw new Error('path is required for action="outline"');
        await jailedPath(root, args.path);
        return xerj.outline(args.path);
      }
      throw new Error(`Unsupported computer_mcp_xerj action: ${args.action}`);
    }
  }));

  ctx.tools.register(defineTool({
    name: 'computer_mcp_verify',
    description: 'Run Computer MCP structural inspection and commercial visual gate (>=92/100) on a workspace HTML/SVG/PNG/JPG/WEBP/GLB artifact.',
    parameters: {
      path: { type: 'string', required: true, description: 'Relative workspace artifact path' },
      visualCategory: { type: 'string', description: 'Optional category: auto, interface, photo, design, or android' }
    },
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    async execute(args, exec) {
      exec.signal?.throwIfAborted?.();
      const root = process.env.WORKSPACE_ROOT ?? process.cwd();
      await jailedPath(root, args.path);
      const structure = await inspectArtifact({ root, path: args.path });
      let visual = null;
      if (structure.ok && /\.(?:html?|png|jpe?g|webp|svg)$/i.test(args.path)) {
        try {
          visual = await evaluateVisualOutput({
            root,
            target: args.path,
            category: args.visualCategory || 'auto',
            jailedPath,
            skipBrowserRender: true
          });
        } catch (err) {
          visual = { commercialReady: false, error: String(err?.message || err) };
        }
      }
      return { ok: structure.ok && (!visual || visual.commercialReady !== false), structure, visual };
    }
  }));

  ctx.tools.register(defineTool({
    name: 'computer_mcp_mesh',
    description: 'Inspect live local node CPU/RAM/GPU telemetry and optimal node routing across the Computer MCP dual-PC mesh.',
    parameters: {
      action: { type: 'string', description: 'Operation: "telemetry" (default) or "route"' },
      prefer: { type: 'string', description: 'Node preference: auto, gpu, cpu, ram, local, peer, both_pcs' },
      workload: { type: 'string', description: 'Workload description for routing' },
      minVramMb: { type: 'integer', description: 'Minimum required GPU VRAM in MB' },
      minRamMb: { type: 'integer', description: 'Minimum required system RAM in MB' }
    },
    isConcurrencySafe: () => true,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    async execute(args, exec) {
      exec.signal?.throwIfAborted?.();
      const selfNode = await sampleLocalPcTelemetry();
      if (args.action === 'route') {
        return {
          selfNode,
          decision: selectBestNode(args, { selfNode, peerNode: { online: false } })
        };
      }
      return { selfNode };
    }
  }));
}
