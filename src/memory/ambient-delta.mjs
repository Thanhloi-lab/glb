import path from 'node:path';
import vm from 'node:vm';
import fsSync, { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const IGNORED_AMBIENT_DIRS = new Set([
  '.git',
  'node_modules',
  '.agents',
  '__pycache__',
  '.venv',
  'venv',
  'dist',
  'build',
  '.next',
  '.turbo',
  '.pytest_cache',
  '.mypy_cache',
  'coverage',
  '.cache'
]);

const TRACKED_AMBIENT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.json',
  '.py', '.html', '.htm', '.css', '.scss', '.md', '.txt', '.csv', '.xml', '.svg',
  '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.sql', '.sh', '.ps1', '.bat', '.cmd',
  '.c', '.cpp', '.h', '.hpp', '.rs', '.go', '.java', '.kt', '.gd'
]);

const MAX_TRACKED_FILES = 2500;
const MAX_DIAG_FILES_PER_TURN = 6;
const FAST_PATH_MIN_FILES = 64;
const FULL_RESYNC_INTERVAL_MS = 60000;
const ambientStates = new Map();
const syntaxDiagCache = new Map();

function normalizeRootKey(root) {
  const resolved = path.resolve(root);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function toRelPosix(root, absOrRel) {
  const abs = path.isAbsolute(absOrRel) ? absOrRel : path.resolve(root, absOrRel);
  const rel = path.relative(path.resolve(root), abs).replace(/\\/g, '/');
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}

function shouldIgnoreRelPath(relPosix) {
  if (!relPosix) return true;
  const parts = relPosix.split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    if (IGNORED_AMBIENT_DIRS.has(parts[i])) return true;
  }
  const base = parts[parts.length - 1];
  if (!base || base === '.DS_Store' || base === 'Thumbs.db') return true;
  if (base.startsWith('.tmp_jev_') || base.endsWith('.swp') || base.endsWith('.swo') || base.endsWith('~') || base.endsWith('.tmp')) {
    return true;
  }
  const ext = path.extname(base).toLowerCase();
  if (!ext) return false;
  return !TRACKED_AMBIENT_EXTS.has(ext);
}

async function scanWorkspaceSnapshot(root) {
  const resolvedRoot = path.resolve(root);
  const files = new Map();
  const stack = [''];

  while (stack.length > 0 && files.size < MAX_TRACKED_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? path.join(resolvedRoot, ...relDir.split('/')) : resolvedRoot;
    let entries;
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const fileChecks = [];
    for (const ent of entries) {
      if (files.size + fileChecks.length >= MAX_TRACKED_FILES) break;
      const childRel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!IGNORED_AMBIENT_DIRS.has(ent.name) && !ent.name.startsWith('.git')) {
          stack.push(childRel);
        }
      } else if (ent.isFile()) {
        if (shouldIgnoreRelPath(childRel)) continue;
        fileChecks.push(
          fs.stat(path.join(absDir, ent.name))
            .then(st => [childRel, { mtimeMs: st.mtimeMs, size: st.size }])
            .catch(() => null)
        );
      }
    }
    if (fileChecks.length > 0) {
      const resolvedStats = await Promise.all(fileChecks);
      for (const pair of resolvedStats) {
        if (pair && files.size < MAX_TRACKED_FILES) {
          files.set(pair[0], pair[1]);
        }
      }
    }
  }
  return files;
}

async function checkSingleAmbientSyntax(root, relPath, meta) {
  const ext = path.extname(relPath).toLowerCase();
  if (!['.json', '.js', '.mjs', '.cjs'].includes(ext)) return [];
  const cacheKey = `${normalizeRootKey(root)}::${relPath}::${meta.mtimeMs}::${meta.size}`;
  if (syntaxDiagCache.has(cacheKey)) return syntaxDiagCache.get(cacheKey);

  const absPath = path.join(path.resolve(root), ...relPath.split('/'));
  let content = '';
  try {
    if (meta.size > 512 * 1024) return [];
    content = await fs.readFile(absPath, 'utf8');
  } catch {
    return [];
  }

  const diags = [];
  if (ext === '.json') {
    try {
      JSON.parse(content);
    } catch (err) {
      const msg = String(err?.message || err);
      const posMatch = msg.match(/position\s+(\d+)/i);
      const line = posMatch ? content.slice(0, Number(posMatch[1])).split(/\r?\n/).length : 1;
      diags.push({ path: relPath, line, severity: 'error', message: `JSON syntax error: ${msg}` });
    }
  } else if (ext === '.cjs' || (ext === '.js' && !/\b(?:import|export)\b/.test(content))) {
    try {
      new vm.Script(content, { filename: relPath });
    } catch (err) {
      const stackText = String(err?.stack || '');
      const lineMatch = stackText.match(/:(\d+)\r?\n/);
      diags.push({
        path: relPath,
        line: lineMatch ? Number(lineMatch[1]) : 1,
        severity: 'error',
        message: String(err?.message || 'JavaScript syntax error')
      });
    }
  } else {
    if (typeof vm.SourceTextModule === 'function') {
      try {
        new vm.SourceTextModule(content, { identifier: relPath });
      } catch (err) {
        diags.push({ path: relPath, line: 1, severity: 'error', message: String(err?.message || 'ESM syntax error') });
      }
    } else {
      try {
        await execFileAsync(process.execPath, ['--check', absPath], { timeout: 2500, windowsHide: true });
      } catch (err) {
        const stderr = String(err?.stderr || err?.message || '');
        const lineMatch = stderr.match(/:(\d+)\r?\n/);
        const synMatch = stderr.match(/(SyntaxError:[^\r\n]+)/);
        diags.push({
          path: relPath,
          line: lineMatch ? Number(lineMatch[1]) : 1,
          severity: 'error',
          message: synMatch ? synMatch[1].trim() : stderr.split(/\r?\n/).filter(Boolean).slice(0, 2).join(' | ')
        });
      }
    }
  }

  if (syntaxDiagCache.size >= 256) {
    syntaxDiagCache.delete(syntaxDiagCache.keys().next().value);
  }
  syntaxDiagCache.set(cacheKey, diags);
  return diags;
}

export async function ensureAmbientWatcher(root) {
  const key = normalizeRootKey(root);
  let state = ambientStates.get(key);
  if (state) {
    return {
      watching: Boolean(state.watcher),
      trackedFiles: state.snapshot.size,
      initializedAt: state.initializedAt,
      watcherEventsObserved: state.watcherEventsObserved
    };
  }

  const resolvedRoot = path.resolve(root);
  const snapshot = await scanWorkspaceSnapshot(resolvedRoot);
  let watcher = null;
  const dirtyHints = new Set();
  const stateObj = {
    root: resolvedRoot,
    snapshot,
    watcher: null,
    watcherHealthy: false,
    dirtyHints,
    watcherEventsObserved: 0,
    initializedAt: new Date().toISOString(),
    lastCheckedAt: Date.now(),
    lastFullScanAt: Date.now()
  };

  try {
    watcher = fsSync.watch(resolvedRoot, { recursive: true, persistent: false }, (_eventType, filename) => {
      if (!filename) {
        stateObj.lastFullScanAt = 0;
        return;
      }
      const rel = String(filename).replace(/\\/g, '/');
      if (shouldIgnoreRelPath(rel)) return;
      stateObj.watcherEventsObserved++;
      if (dirtyHints.size < 512) dirtyHints.add(rel);
    });
    watcher.on('error', () => { stateObj.watcherHealthy = false; });
    watcher.unref?.();
    stateObj.watcher = watcher;
    stateObj.watcherHealthy = true;
  } catch {
    stateObj.watcher = null;
    stateObj.watcherHealthy = false;
  }

  ambientStates.set(key, stateObj);
  return {
    watching: Boolean(stateObj.watcher),
    trackedFiles: stateObj.snapshot.size,
    initializedAt: stateObj.initializedAt,
    watcherEventsObserved: 0
  };
}

export async function recordSelfAmbientTouch(root, relPaths = [], { fullRescan = false } = {}) {
  const key = normalizeRootKey(root);
  let state = ambientStates.get(key);
  if (!state) {
    await ensureAmbientWatcher(root);
    return;
  }
  if (fullRescan) {
    state.snapshot = await scanWorkspaceSnapshot(state.root);
    state.dirtyHints.clear();
    state.lastFullScanAt = Date.now();
    return;
  }
  for (const rawP of relPaths) {
    const rel = toRelPosix(state.root, rawP);
    if (!rel || shouldIgnoreRelPath(rel)) continue;
    state.dirtyHints.delete(rel);
    const abs = path.join(state.root, ...rel.split('/'));
    try {
      const st = await fs.stat(abs);
      if (st.isFile()) {
        state.snapshot.set(rel, { mtimeMs: st.mtimeMs, size: st.size });
      }
    } catch {
      state.snapshot.delete(rel);
    }
  }
}

async function finalizeAmbientDelta({ root, watching, trackedFiles, fastPath = false, modified, created, deleted, syntaxCandidates, maxFiles, runSyntaxCheck }) {
  const hasChanges = modified.length > 0 || created.length > 0 || deleted.length > 0;
  let diagnostics = [];
  if (hasChanges && runSyntaxCheck && syntaxCandidates.length > 0) {
    const slice = syntaxCandidates.slice(0, MAX_DIAG_FILES_PER_TURN);
    const diagArrays = await Promise.all(slice.map(([rel, meta]) => checkSingleAmbientSyntax(root, rel, meta)));
    diagnostics = diagArrays.flat();
  }
  return {
    hasChanges,
    ...(fastPath ? { fastPath: true } : {}),
    watching,
    trackedFiles,
    totalChangedCount: modified.length + created.length + deleted.length,
    modified: modified.slice(0, maxFiles),
    created: created.slice(0, maxFiles),
    deleted: deleted.slice(0, maxFiles),
    diagnostics,
    ...(hasChanges
      ? {
          summary: `External workspace delta: ${modified.length} modified, ${created.length} created, ${deleted.length} deleted${diagnostics.length ? ` (${diagnostics.length} syntax error(s))` : ''}`
        }
      : {})
  };
}

export async function consumeAmbientWorkspaceDelta({ root, maxFiles = 24, runSyntaxCheck = true, forceFullScan = false } = {}) {
  const key = normalizeRootKey(root);
  let state = ambientStates.get(key);
  if (!state) {
    const initInfo = await ensureAmbientWatcher(root);
    return {
      initialized: true,
      hasChanges: false,
      watching: initInfo.watching,
      trackedFiles: initInfo.trackedFiles,
      modified: [],
      created: [],
      deleted: [],
      diagnostics: []
    };
  }

  const nowMs = Date.now();
  const canUseWatcherFastPath = !forceFullScan
    && Boolean(state.watcher && state.watcherHealthy)
    && state.snapshot.size > FAST_PATH_MIN_FILES
    && (nowMs - state.lastFullScanAt) < FULL_RESYNC_INTERVAL_MS
    && state.dirtyHints.size <= 64;

  if (canUseWatcherFastPath) {
    await new Promise(resolve => setImmediate(resolve));
    if (state.dirtyHints.size === 0) {
      state.lastCheckedAt = Date.now();
      return {
        hasChanges: false,
        fastPath: true,
        watching: true,
        trackedFiles: state.snapshot.size,
        totalChangedCount: 0,
        modified: [],
        created: [],
        deleted: [],
        diagnostics: []
      };
    }

    const hints = [...state.dirtyHints];
    state.dirtyHints.clear();
    const modified = [];
    const created = [];
    const deleted = [];
    const syntaxCandidates = [];
    let needsFallbackFullScan = false;

    await Promise.all(hints.map(async (rel) => {
      if (shouldIgnoreRelPath(rel)) return;
      const abs = path.join(state.root, ...rel.split('/'));
      try {
        const st = await fs.stat(abs);
        if (st.isDirectory()) {
          needsFallbackFullScan = true;
          return;
        }
        if (!st.isFile()) return;
        const meta = { mtimeMs: st.mtimeMs, size: st.size };
        const prev = state.snapshot.get(rel);
        if (!prev) {
          state.snapshot.set(rel, meta);
          created.push(rel);
          syntaxCandidates.push([rel, meta]);
        } else if (prev.mtimeMs !== meta.mtimeMs || prev.size !== meta.size) {
          state.snapshot.set(rel, meta);
          modified.push(rel);
          syntaxCandidates.push([rel, meta]);
        }
      } catch {
        if (state.snapshot.has(rel)) {
          state.snapshot.delete(rel);
          deleted.push(rel);
        }
      }
    }));

    if (!needsFallbackFullScan) {
      state.lastCheckedAt = Date.now();
      return await finalizeAmbientDelta({
        root: state.root,
        watching: true,
        trackedFiles: state.snapshot.size,
        fastPath: true,
        modified,
        created,
        deleted,
        syntaxCandidates,
        maxFiles,
        runSyntaxCheck
      });
    }
  }

  const nextSnapshot = await scanWorkspaceSnapshot(state.root);
  const modified = [];
  const created = [];
  const deleted = [];
  const syntaxCandidates = [];

  for (const [rel, meta] of nextSnapshot.entries()) {
    const prev = state.snapshot.get(rel);
    if (!prev) {
      created.push(rel);
      syntaxCandidates.push([rel, meta]);
    } else if (prev.mtimeMs !== meta.mtimeMs || prev.size !== meta.size) {
      modified.push(rel);
      syntaxCandidates.push([rel, meta]);
    }
  }

  for (const rel of state.snapshot.keys()) {
    if (!nextSnapshot.has(rel)) {
      deleted.push(rel);
    }
  }

  state.snapshot = nextSnapshot;
  state.dirtyHints.clear();
  state.lastCheckedAt = Date.now();
  state.lastFullScanAt = Date.now();

  return await finalizeAmbientDelta({
    root: state.root,
    watching: Boolean(state.watcher),
    trackedFiles: nextSnapshot.size,
    modified,
    created,
    deleted,
    syntaxCandidates,
    maxFiles,
    runSyntaxCheck
  });
}

export async function getAmbientStatus({ root }) {
  const key = normalizeRootKey(root);
  const state = ambientStates.get(key);
  if (!state) return await ensureAmbientWatcher(root);
  return {
    hasChanges: false,
    watching: Boolean(state.watcher),
    trackedFiles: state.snapshot.size,
    initializedAt: state.initializedAt,
    watcherEventsObserved: state.watcherEventsObserved
  };
}

export function closeAllAmbientWatchers(targetRoot = null) {
  let closed = 0;
  const targetKey = targetRoot ? normalizeRootKey(targetRoot) : null;
  for (const [key, state] of [...ambientStates.entries()]) {
    if (targetKey && key !== targetKey) continue;
    try { state.watcher?.close(); } catch {}
    ambientStates.delete(key);
    closed++;
  }
  return closed;
}
