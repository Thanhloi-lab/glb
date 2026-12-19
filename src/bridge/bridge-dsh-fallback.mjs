/**
 * bridge-dsh-fallback.mjs — Native Node fallback for DSH file/search tools
 * (grep, glob, read, write, edit), structured failure-error extraction for
 * remote-audit.jsonl, and sliding-window media-read burst warnings.
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { findWorkspaceFiles } from '../ide/search-subprocess.mjs';

const FALLBACK_SCHEMAS = {
  grep: {
    name: 'grep',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        path: { type: 'string' },
        include: { type: 'string' }
      },
      required: ['pattern']
    }
  },
  glob: {
    name: 'glob',
    inputSchema: {
      type: 'object',
      properties: {
        pattern: { type: 'string' },
        path: { type: 'string' }
      },
      required: ['pattern']
    }
  },
  read: {
    name: 'read',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string' },
        path: { type: 'string' },
        offset: { type: 'number' },
        limit: { type: 'number' }
      }
    }
  },
  write: {
    name: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string' },
        path: { type: 'string' },
        content: { type: 'string' }
      },
      required: ['content']
    }
  },
  edit: {
    name: 'edit',
    inputSchema: {
      type: 'object',
      properties: {
        file_path: { type: 'string' },
        path: { type: 'string' },
        old_string: { type: 'string' },
        new_string: { type: 'string' },
        replace_all: { type: 'boolean' }
      },
      required: ['old_string', 'new_string']
    }
  }
};

const GREP_SKIP_DIRS = new Set([
  '.git', '.bridge', '.agents', '.worktrees', 'node_modules',
  'dist', 'build', 'ComputerMCP-Portable', '__pycache__', '.venv', 'venv'
]);

const mediaBurstWindow = new Map();
const MEDIA_BURST_WINDOW_MS = 30000;
const MEDIA_BURST_WARN_THRESHOLD = 4;

export function canFallbackDshTool(name) {
  return Object.prototype.hasOwnProperty.call(FALLBACK_SCHEMAS, name);
}

export function getDshFallbackToolDef(name) {
  return canFallbackDshTool(name) ? FALLBACK_SCHEMAS[name] : null;
}

export function trackMediaReadBurst(sessionKey, relPath, { nowMs = Date.now() } = {}) {
  const key = String(sessionKey || 'default');
  const cutoff = nowMs - MEDIA_BURST_WINDOW_MS;
  let list = (mediaBurstWindow.get(key) || []).filter((e) => e.ts >= cutoff);
  list.push({ ts: nowMs, path: String(relPath || '') });
  if (list.length > 64) list = list.slice(-64);
  mediaBurstWindow.set(key, list);
  if (mediaBurstWindow.size > 128) {
    const oldestKey = mediaBurstWindow.keys().next().value;
    if (oldestKey !== undefined) mediaBurstWindow.delete(oldestKey);
  }
  if (list.length > MEDIA_BURST_WARN_THRESHOLD) {
    return `MEDIA_BURST_WARNING: ${list.length} binary image/video read_file calls in 30s. Heavy media bursts can saturate Gemini context and trigger blank "Finished thinking" turns. Prefer 1-2 standard contact sheets per turn and emit bare [LOCAL_MEDIA:...] lines for previews.`;
  }
  return null;
}

export function extractFailureErrorSummary(parsedObj, fullText = '') {
  if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
    if (typeof parsedObj.error === 'string' && parsedObj.error.trim()) return parsedObj.error.trim();
    if (typeof parsedObj.rollback_reason === 'string' && parsedObj.rollback_reason.trim()) return parsedObj.rollback_reason.trim();
    if (typeof parsedObj.dsh_exec?.stderr === 'string' && parsedObj.dsh_exec.stderr.trim()) {
      return `dsh_exec exit ${parsedObj.dsh_exec.exitCode ?? 1}: ${parsedObj.dsh_exec.stderr.trim().slice(0, 600)}`;
    }
    if (typeof parsedObj.dsh_exec?.stdout === 'string' && parsedObj.dsh_exec.exitCode) {
      return `dsh_exec exit ${parsedObj.dsh_exec.exitCode}: ${parsedObj.dsh_exec.stdout.trim().slice(-600)}`;
    }
    if (Array.isArray(parsedObj.diagnostics) && parsedObj.diagnostics.length > 0) {
      const d = parsedObj.diagnostics[0];
      return typeof d === 'string' ? d : JSON.stringify(d).slice(0, 600);
    }
    if (parsedObj.dsh_ptc?.error) return `dsh_ptc: ${String(parsedObj.dsh_ptc.error).slice(0, 600)}`;
    if (typeof parsedObj.message === 'string' && parsedObj.message.trim()) return parsedObj.message.trim();
  }
  const clean = String(fullText || '').trim();
  return clean ? clean.slice(0, 600) : 'Tool returned isError=true';
}

function globToRegex(glob) {
  const esc = String(glob || '')
    .replace(/[.+^$|()[\]\\]/g, '\\$&')
    .replace(/\{([^}]+)\}/g, (_, grp) => `(?:${grp.split(',').join('|')})`)
    .replace(/\*\*/g, '::GLOBSTAR::')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/::GLOBSTAR::/g, '.*');
  return new RegExp(`^${esc}$`, 'i');
}

function textResult(str) {
  return { content: [{ type: 'text', text: String(str) }] };
}

export async function runDshFallbackTool({ name, args = {}, callRoot, jailedPath, approve, closing, signal }) {
  if (!await approve(`DSH action ${JSON.stringify({ tool: name, args })}`) || closing) {
    throw Error('Owner denied or bridge shutting down');
  }

  if (name === 'glob') {
    const searchRoot = args.path ? await jailedPath(callRoot, args.path) : callRoot;
    const discovery = await findWorkspaceFiles({
      root: searchRoot,
      pattern: args.pattern ?? '**/*',
      maxFiles: 100,
      checkPath: jailedPath,
      signal
    });
    const safePaths = discovery.paths.filter((p) => !/^\.bridge(?:[\\/]|$)/i.test(p.trim()));
    return textResult(safePaths.join('\n') || '(no matches)');
  }

  if (name === 'grep') {
    if (typeof args.pattern !== 'string' || !args.pattern) throw Error('pattern is required');
    let re;
    try {
      re = new RegExp(args.pattern);
    } catch (err) {
      throw Error(`Invalid grep regex: ${err.message}`);
    }
    const targetAbs = args.path ? await jailedPath(callRoot, args.path) : await fs.realpath(callRoot);
    const includeRe = args.include ? globToRegex(args.include) : null;
    const matches = [];
    const MAX_MATCHES = 250;

    const scanFile = async (absFile, relDisplay) => {
      if (matches.length >= MAX_MATCHES || signal?.aborted) return;
      if (includeRe && !includeRe.test(path.basename(absFile)) && !includeRe.test(relDisplay)) return;
      let st;
      try { st = await fs.stat(absFile); } catch { return; }
      if (!st.isFile() || st.size > 4 * 1024 * 1024) return;
      let buf;
      try { buf = await fs.readFile(absFile); } catch { return; }
      if (buf.includes(0)) return;
      const lines = buf.toString('utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length && matches.length < MAX_MATCHES; i++) {
        if (re.test(lines[i])) {
          matches.push(`${relDisplay}:${i + 1}:${lines[i].slice(0, 300)}`);
        }
      }
    };

    const stTarget = await fs.stat(targetAbs);
    const realRoot = await fs.realpath(callRoot);
    if (stTarget.isFile()) {
      await scanFile(targetAbs, path.relative(realRoot, targetAbs).replace(/\\/g, '/'));
    } else {
      const walk = async (dirAbs, depth = 0) => {
        if (depth > 8 || matches.length >= MAX_MATCHES || signal?.aborted) return;
        let entries;
        try { entries = await fs.readdir(dirAbs, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (matches.length >= MAX_MATCHES || signal?.aborted) return;
          if (ent.isSymbolicLink()) continue;
          const full = path.join(dirAbs, ent.name);
          if (ent.isDirectory()) {
            if (GREP_SKIP_DIRS.has(ent.name)) continue;
            await walk(full, depth + 1);
          } else if (ent.isFile()) {
            const rel = path.relative(realRoot, full).replace(/\\/g, '/');
            await scanFile(full, rel);
          }
        }
      };
      await walk(targetAbs, 0);
    }
    return textResult(matches.length ? matches.join('\n') : '(no matches)');
  }

  if (name === 'read') {
    const filePath = args.file_path || args.path;
    if (typeof filePath !== 'string' || !filePath) throw Error('file_path is required');
    const abs = await jailedPath(callRoot, filePath);
    const raw = await fs.readFile(abs, 'utf8');
    const lines = raw.split(/\r?\n/);
    const offset = Math.max(1, Number(args.offset) || 1);
    const limit = Math.max(1, Math.min(2000, Number(args.limit) || 2000));
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    return textResult(slice.map((l, idx) => `${offset + idx}\t${l}`).join('\n'));
  }

  if (name === 'write') {
    const filePath = args.file_path || args.path;
    if (typeof filePath !== 'string' || !filePath) throw Error('file_path is required');
    if (typeof args.content !== 'string') throw Error('content is required');
    const abs = await jailedPath(callRoot, filePath);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, args.content, 'utf8');
    return textResult(`Wrote ${Buffer.byteLength(args.content, 'utf8')} bytes to ${filePath}`);
  }

  if (name === 'edit') {
    const filePath = args.file_path || args.path;
    if (typeof filePath !== 'string' || !filePath) throw Error('file_path is required');
    if (typeof args.old_string !== 'string' || typeof args.new_string !== 'string') {
      throw Error('old_string and new_string are required');
    }
    const abs = await jailedPath(callRoot, filePath);
    const raw = await fs.readFile(abs, 'utf8');
    const parts = raw.split(args.old_string);
    const count = parts.length - 1;
    if (count === 0) throw Error(`old_string not found in ${filePath}`);
    if (!args.replace_all && count > 1) throw Error(`old_string matched ${count} times in ${filePath}; pass replace_all: true or provide more context`);
    const next = args.replace_all ? parts.join(args.new_string) : raw.replace(args.old_string, args.new_string);
    await fs.writeFile(abs, next, 'utf8');
    return textResult(`Edited ${filePath} (${args.replace_all ? count : 1} replacement(s))`);
  }

  throw Error(`Unsupported DSH fallback tool: ${name}`);
}
