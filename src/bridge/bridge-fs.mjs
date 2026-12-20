import path from 'node:path';
import { promises as fs } from 'node:fs';
import { isProtectedJevWriteTarget } from '../../jev-gate.mjs';

const rootRealpathCache = new Map();
const pinnedWorkspaceRoots = new Map();
const ROOT_REALPATH_TTL_MS = 5000;
let rootCacheGeneration = 0;

export function pinWorkspaceRootIdentity(rootPath, stat) {
  if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw Error('Workspace root must be a physical directory');
  pinnedWorkspaceRoots.set(rootPath, { dev: stat.dev, ino: stat.ino });
  clearRootRealpathCache();
}

export async function cachedRootRealpath(root) {
  const nowMs = Date.now();
  const cached = rootRealpathCache.get(root);
  if (cached && nowMs < cached.expiresAt) {
    const st = await fs.lstat(cached.resolved);
    if (st.isSymbolicLink() || !st.isDirectory()) throw Error('Workspace root must be a physical directory');
    const pinned = pinnedWorkspaceRoots.get(root) || pinnedWorkspaceRoots.get(cached.resolved);
    if (pinned && (pinned.dev !== st.dev || (pinned.ino !== 0 && st.ino !== 0 && pinned.ino !== st.ino))) {
      throw Error('Workspace root identity changed unexpectedly; re-select workspace');
    }
    return cached.resolved;
  }
  const gen = rootCacheGeneration;
  const resolved = await fs.realpath(root);
  const st = await fs.lstat(resolved);
  if (st.isSymbolicLink() || !st.isDirectory()) throw Error('Workspace root must be a physical directory');
  const pinned = pinnedWorkspaceRoots.get(root) || pinnedWorkspaceRoots.get(resolved);
  if (pinned && (pinned.dev !== st.dev || (pinned.ino !== 0 && st.ino !== 0 && pinned.ino !== st.ino))) {
    throw Error('Workspace root identity changed unexpectedly; re-select workspace');
  }
  if (!pinned) pinnedWorkspaceRoots.set(resolved, { dev: st.dev, ino: st.ino });
  if (gen === rootCacheGeneration) {
    rootRealpathCache.set(root, { resolved, expiresAt: nowMs + ROOT_REALPATH_TTL_MS });
  }
  return resolved;
}

export function clearRootRealpathCache() {
  rootCacheGeneration++;
  rootRealpathCache.clear();
}

// Reject aliases before normalization; never follow junctions supplied by clients.
export function isSensitiveInternalMediaPath(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean) return true;
  const segs = clean.split('/').filter(Boolean);
  const first = (segs[0] || '').toLowerCase();
  if (['.agents', '.bridge', '.sessions', '.git'].includes(first)) return true;
  if (/(?:^|\/)dibridge\.json$/i.test(clean)) return true;
  if (/(?:^|\/)dpapi-vault\.json$/i.test(clean)) return true;
  if (/(?:^|\/)\.env(?:\.|$)/i.test(clean)) return true;
  if (/\.(?:key|pem|pfx|p12|kdbx|dpapi|keystore|jks)$/i.test(clean)) return true;
  if (/(?:^|\/)(?:id_rsa|id_ed25519|notary_seed|credentials\.json)/i.test(clean)) return true;
  return false;
}

export function stripDangerousProtoKeys(val, depth = 0) {
  if (!val || typeof val !== 'object' || depth > 12) return val;
  if (Array.isArray(val)) return val.map((item) => stripDangerousProtoKeys(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (k.startsWith('__') || k === 'constructor' || k === 'prototype') continue;
    out[k] = stripDangerousProtoKeys(v, depth + 1);
  }
  return out;
}

const SAFE_ENV_TEMPLATE_RE = /^\.env(?:\.[a-z0-9_-]+)*\.(?:example|sample|template|dist)$/i;
const INLINE_CODE_EXEC_RE = /^(?:node|python|python3|py)(?:\.exe)?$/i;
const INLINE_CODE_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-c']);

export function isSafeEnvTemplateName(name) {
  return typeof name === 'string' && SAFE_ENV_TEMPLATE_RE.test(name.trim());
}

export function assertNoProtectedCredentialExecArgs(executable, argv = []) {
  const execBase = path.basename(String(executable || '')).toLowerCase();
  const isInlineCapable = INLINE_CODE_EXEC_RE.test(execBase);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (typeof a !== 'string' || a.includes('\0')) throw Error('Invalid executable argument');
    if (/(?:^|[\s"'`=:\\/()[\]{},;])\.bridge(?:\.|\s|::[\w.$]+|[\s"'`\\/()[\]{},;]|$)/i.test(a)) {
      throw Error('Protected credential path denied in dsh_exec arguments');
    }
    if (/\.(?:pem|pfx|p12|kdbx)(?:\.|\s|::[\w.$]+|[\s"'`()[\]{},;]|$)/i.test(a)) {
      throw Error('Protected credential path denied in dsh_exec arguments');
    }
    const envRe = /(?:^|[\s"'`=:\\/()[\]{},;])(\.env(?:\.[\w.-]*)?)(?=\s|::[\w.$]+|[\s"'`\\/()[\]{},;]|$)/gi;
    for (const m of a.matchAll(envRe)) {
      if (!isSafeEnvTemplateName(m[1])) {
        throw Error('Protected credential path denied in dsh_exec arguments');
      }
    }
    const prevFlag = i > 0 && typeof argv[i - 1] === 'string' ? argv[i - 1].trim().toLowerCase() : '';
    const isInlineCodeArg = isInlineCapable && INLINE_CODE_FLAGS.has(prevFlag);
    if (isInlineCodeArg) {
      if (/(?:['"`\\/][^'"`\s;(){}]*)\.key(?:\.[\w.-]*|::[\w.$]+|['"`\s;,)}\]]|$)/i.test(a)) {
        throw Error('Protected credential path denied in dsh_exec arguments');
      }
    } else if (/\.key(?:\.|\s|::[\w.$]+|[\s"'`()[\]{},;]|$)/i.test(a)) {
      throw Error('Protected credential path denied in dsh_exec arguments');
    }
  }
}

export async function jailedPath(root, input = '.', write = false) {
  if (typeof input !== 'string' || !input || path.isAbsolute(input) || path.win32.isAbsolute(input) || /[:\x00\uE000-\uF8FF]/.test(input)) {
    throw Error('Path denied');
  }
  const parts = input.split(/[\\/]/);
  const hasProtectedEnvSegment = parts.some((seg) => /\.env(?:\.|$)/i.test(seg) && !isSafeEnvTemplateName(seg));
  if (/\.(key|pem|pfx|p12|kdbx)$/i.test(input) || hasProtectedEnvSegment || /(?:notary_seed\.dpapi|dpapi-vault\.json)$/i.test(input) || /(?:^|[\\/])dibridge\.json$/i.test(input)) {
    throw Error('Protected file');
  }
  if (process.platform === 'win32' && parts.some((p) => p.includes('~'))) throw Error('Short-name aliases denied');
  if (parts.some((p) => p === '..' || (/[. ]$/.test(p) && p !== '.') || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(p))) {
    throw Error('Path denied');
  }
  const normalized = parts.filter((p) => p && p !== '.');
  if (normalized[0]?.toLowerCase() === '.bridge' || (write && ['.agents', '.sessions', '.git'].includes(normalized[0]?.toLowerCase()))) {
    throw Error('Protected bridge state');
  }
  const base = await cachedRootRealpath(root);
  if (write && process.env.BRIDGE_ALLOW_JEV_ADMIN !== '1' && isProtectedJevWriteTarget(input, base)) {
    throw Error('Protected Jev Notary file');
  }
  const rootStat = await fs.lstat(base);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw Error('Workspace root must be a physical directory');
  let current = base;
  for (const part of parts.filter((p) => p && p !== '.')) {
    current = path.join(current, part);
    try {
      const st = await fs.lstat(current);
      if (st.isSymbolicLink() || (st.isFile() && st.nlink > 1)) throw Error('Links denied');
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  const relative = path.relative(base, current);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Path denied');
  return current;
}
