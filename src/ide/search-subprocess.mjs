// Only the DSH discovery suite is composed against this subprocess seam.
// It translates the fixed ripgrep argv to Linux Docker; no host child is spawned.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promises as fs } from 'node:fs';
import { resolveDshModuleUrl } from '../infra/dependencies.mjs';

let RealService = null;
if (process.env.BRIDGE_DSH_SOURCE) {
  try {
    const cordisUrl = resolveDshModuleUrl('@deepseek-ai/cordis', 'vendor/cordis/src/index.ts', process.env.BRIDGE_DSH_SOURCE);
    const mod = await import(cordisUrl);
    RealService = mod.Service;
  } catch {
    try {
      const localCordis = fileURLToPath(new URL('../../vendor/cordis/src/index.ts', import.meta.url));
      const mod = await import(pathToFileURL(localCordis).href);
      RealService = mod.Service;
    } catch {}
  }
}
const Service = RealService
  ? class extends RealService {
      constructor(ctx, name) {
        if (ctx && typeof ctx.provide === 'function') {
          super(ctx, name);
        } else {
          return Object.setPrototypeOf({ ctx, name }, new.target.prototype);
        }
      }
    }
  : class { constructor(ctx, name) { this.ctx = ctx; this.name = name; } };

export const inject = ['shell'];

export const SEARCH_IGNORES = [
  'node_modules',
  '.git',
  '.agents',
  '.artifacts',
  '.bridge',
  '.sessions',
  '.venv',
  'venv',
  'env',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.cache',
  '.gradle',
  'build',
  'dist',
  '.idea',
  '.vscode',
  '.cxx',
  'ComputerMCP-Portable',
  'gemini_cloud_images',
  'qwen_studio_outputs',
  'vc_screenshots',
  'Transfers',
  'scratch',
  'assetcache',
  '_battle_frames',
  'renders',
  'releases',
  'projects',
  'logs',
  'qwen_studio_models',
  'studio_outputs',
  'benchmarks'
];

const BULK_CACHE_DIR_RE = /^_(?:battle_frames|v\d+_.*_raw|frames_)/i;

// Native batch discovery shares Docker search exclusions without spawning a shell.
export async function findWorkspaceFiles({ root, pattern, maxFiles = 32, checkPath, signal }) {
  if (typeof pattern !== 'string' || !pattern || pattern.length > 2048) throw Error('Invalid glob pattern');
  pattern = pattern.replaceAll('\\', '/');
  // Preserve lexical traversal/drive checks while replacing wildcard characters.
  await checkPath(root, pattern.replace(/[*?{}\[\]]/g, '_'));
  pattern = pattern.replace(/^\.\//, '');
  const parts = pattern.split('/'), wildcard = parts.findIndex(part => /[*?{}\[\]]/.test(part));
  const prefix = parts.slice(0, wildcard < 0 ? -1 : wildcard).join('/') || '.';
  const explicitPrefixParts = new Set(prefix === '.' ? [] : prefix.toLowerCase().split('/').filter(Boolean));
  const hardBlocked = new Set(['.bridge', '.sessions', '.git', '.agents', 'node_modules']);
  const ignored = new Set([...SEARCH_IGNORES, '.bridge', '.sessions'].map(name => name.toLowerCase()).filter(name => hardBlocked.has(name) || !explicitPrefixParts.has(name)));
  if (parts.some(part => ignored.has(part.toLowerCase()))) return { paths: [], hasMore: false, scanLimited: false };
  const paths = [];
  let scanned = 0, scanLimited = false, hasMore = false;
  async function walk(relative) {
    signal?.throwIfAborted();
    if (hasMore || scanLimited) return;
    const directory = await checkPath(root, relative);
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); } catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return; throw error; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (++scanned > 10000) { scanLimited = true; break; }
      if (scanned % 250 === 0) await new Promise((r) => setImmediate(r));
      const lowerName = entry.name.toLowerCase();
      if (entry.isSymbolicLink() || ignored.has(lowerName)) continue;
      if (entry.isDirectory() && !explicitPrefixParts.has(lowerName) && BULK_CACHE_DIR_RE.test(entry.name)) continue;
      const filename = relative === '.' ? entry.name : relative + '/' + entry.name;
      if (entry.isDirectory() && (pattern.includes('**') || filename.split('/').length < parts.length)) await walk(filename);
      else if (entry.isFile() && path.posix.matchesGlob(filename, pattern)) {
        try { await checkPath(root, filename); } catch (error) { if (/Links denied|Path denied|Protected bridge state/.test(error.message)) continue; throw error; }
        if (paths.length === maxFiles) { hasMore = true; break; }
        paths.push(filename);
      }
      if (hasMore || scanLimited) break;
    }
  }
  await walk(prefix);
  return { paths, hasMore: hasMore || scanLimited, scanLimited };
}

export default class SearchSubprocess extends Service {
  static inject = ['shell'];
  constructor(ctx) { super(ctx, 'subprocess'); }
  spawn(spec) {
    const root = process.env.WORKSPACE_ROOT;
    const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
    const rawArgv = spec.argv.slice(1).map(s => s.startsWith(root) ? '/workspace' + s.slice(root.length).replaceAll('\\', '/') : s);
    const ignoreArgs = [];
    for (const name of SEARCH_IGNORES) {
      ignoreArgs.push('--glob', `!**/${name}/**`, '--glob', `!**/${name}`);
    }
    const dashDashIndex = rawArgv.indexOf('--');
    let argv;
    if (dashDashIndex !== -1) {
      argv = [...rawArgv.slice(0, dashDashIndex), ...ignoreArgs, ...rawArgv.slice(dashDashIndex)];
    } else {
      const firstPositional = rawArgv.findIndex(a => !a.startsWith('-'));
      if (firstPositional !== -1) {
        argv = [...rawArgv.slice(0, firstPositional), ...ignoreArgs, ...rawArgv.slice(firstPositional)];
      } else {
        argv = [...rawArgv, ...ignoreArgs];
      }
    }
    let result;
    const timeoutMs = Math.max(60000, Number(spec.timeoutMs ?? 60000));
    const done = this.ctx.shell.run(this.ctx.shell.resolve({ command: ['rg', ...argv].map(quote).join(' '), workdir: '/workspace', signal: spec.signal, timeoutMs })).then(r => { result = r; return { exitCode: r.exitCode, signal: r.signal }; });
    return {
      done,
      collected: Object.fromEntries(['stdout', 'stderr'].map(stream => [stream, {
        readFrom() {
          const truncated = Boolean(result?.[stream]?.truncated);
          const rawText = result?.[stream]?.text ?? '';
          const text = rawText.replaceAll('/workspace', root.replaceAll('\\', '/'));
          if (stream === 'stderr') {
            return {
              text: text + (truncated ? '\n[Results truncated at the search output limit; narrow pattern or path to see more.]' : ''),
              lossy: truncated
            };
          }
          return {
            text,
            lossy: truncated
          };
        }
      }]))
    };
  }
}
