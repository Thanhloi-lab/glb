/**
 * dsh-power.mjs — DeepSeek Harness v0.2.2 + Hybrid V8 Worker Code Mode Subsystem for Computer MCP
 * 1. Programmatic Tool Calling (PTC / Code Mode) over warm V8 worker_threads isolates (ptc-isolate-pool.mjs)
 *    with capability-leased mcp.* namespaces, Copy-on-Write transactional staging, and secret redaction.
 * 2. Durable DSH Session-Query (JSONL + @deepseek-ai/dsh-session-query) bridge into Computer MCP memory.mjs & Jev Notary.
 * 3. Tier-2 DSH ACP subagent adapter for subagent_exec({ agent: "dsh" }) and mesh-scheduler.mjs.
 */

import path from 'node:path';
import vm from 'node:vm';
import * as nodeModule from 'node:module';
import fsSync, { existsSync, promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import {
  resolveDshSourceHome,
  resolveDshModuleUrl,
  isDshV022Runtime,
  getDshInstalledVersion
} from './dependencies.mjs';
import { createXerjProvider } from '../ide/xerj-provider.mjs';
import { findWorkspaceFiles } from '../ide/search-subprocess.mjs';
import { redactor } from '../security/redact.mjs';
import { validateContentSyntax, runGitOps } from '../ide/ide-tools.mjs';
import { collectMeshTelemetry } from '../mesh/mesh-scheduler.mjs';
import { isProtectedJevWriteTarget, assertNoJevTamperInExec } from '../../jev-gate.mjs';
import { assertAllowedHostExecutable, resolveExecutable } from '../bridge/bridge-schemas.mjs';
import { ALL_PTC_CAPABILITIES, PTC_SDK_DTS, renderToolsCatalogDts } from '../mesh/ptc-sdk-dts.mjs';
import { runInPtcIsolate, closePtcIsolatePool } from '../mesh/ptc-isolate-pool.mjs';

export { closePtcIsolatePool, PTC_SDK_DTS, ALL_PTC_CAPABILITIES };

const BLOCKED_META_TOOLS = new Set([
  'dsh_ptc',
  'subagent_exec',
  'batch_action',
  'run_command',
  'dsh_task_start',
  'dsh_task_cancel',
  'native_job_cancel'
]);

const defaultRedactFn = redactor();
const dshHomeMemo = new Map();
function resolveCachedDshRuntime(home) {
  const key = String(home ?? '__default__');
  const hit = dshHomeMemo.get(key);
  if (hit && (Date.now() - hit.at) < 300000) return hit;
  let effectiveHome = resolveDshSourceHome(home) ?? home;
  if (!effectiveHome || !isDshV022Runtime(effectiveHome)) {
    const v022Fallback = ['./.dsh-runtime', './.dsh-runtime'].find((p) => existsSync(p) && isDshV022Runtime(p));
    if (v022Fallback) effectiveHome = v022Fallback;
  }
  const entry = {
    effectiveHome: effectiveHome || null,
    version: (effectiveHome && isDshV022Runtime(effectiveHome) && getDshInstalledVersion(effectiveHome)) || '0.2.2-rc.5',
    at: Date.now()
  };
  dshHomeMemo.set(key, entry);
  return entry;
}

function normalizeRelPath(raw) {
  return String(raw ?? '').trim().replaceAll('\\', '/').replace(/^\.\/+/, '');
}

function assertSafePtcRelPath(rawRel, isWrite = false) {
  const rel = normalizeRelPath(rawRel);
  if (!rel && !isWrite) return '.';
  if (!rel) throw new Error('Relative workspace path is required');
  const lower = rel.toLowerCase();
  const segments = lower.split('/').filter(Boolean);
  if (segments.includes('.bridge')) {
    throw new Error(`Protected internal path denied in dsh_ptc: ${rel}`);
  }
  const base = segments[segments.length - 1] || '';
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example')) {
    throw new Error(`Protected secret file denied in dsh_ptc: ${rel}`);
  }
  if (lower === '.agents/dibridge.json' || lower.startsWith('.agents/vault/') || lower === '.agents/vault') {
    throw new Error(`Protected credential store denied in dsh_ptc: ${rel}`);
  }
  if (/\.(?:pem|key|pfx|p12)$/i.test(base) || /^id_(?:rsa|ed25519)/i.test(base)) {
    throw new Error(`Protected private key file denied in dsh_ptc: ${rel}`);
  }
  if (isWrite && isProtectedJevWriteTarget(rel)) {
    throw new Error(`Protected Jev Notary artifact denied in dsh_ptc: ${rel}`);
  }
  return rel;
}

async function checkStagedOrDiskSyntax(relPath, absPath, content) {
  const ext = path.extname(relPath).toLowerCase();
  if (['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'].includes(ext)) {
    if (ext === '.cjs') {
      try {
        new vm.Script(content, { filename: relPath });
        return { ok: true, language: 'javascript', diagnostics: [] };
      } catch (err) {
        return { ok: false, language: 'javascript', diagnostics: [{ message: `${err.name}: ${err.message}` }] };
      }
    }
    if (typeof nodeModule.stripTypeScriptTypes === 'function') {
      try {
        nodeModule.stripTypeScriptTypes(content, { mode: 'transform' });
        return { ok: true, language: ext.includes('ts') ? 'typescript' : 'javascript', diagnostics: [] };
      } catch (err) {
        return {
          ok: false,
          language: ext.includes('ts') ? 'typescript' : 'javascript',
          diagnostics: [{ message: String(err?.message || err).split(/\r?\n/)[0] }]
        };
      }
    }
  }
  if (['.json', '.jsonc', '.html', '.htm', '.xml', '.svg', '.css', '.toml', '.yaml', '.yml'].includes(ext)) {
    const diags = await validateContentSyntax({ path: relPath, filename: absPath, content, skipApproval: true });
    return {
      ok: diags.length === 0,
      language: ext.slice(1),
      diagnostics: diags.map((d) => ({ message: d.message, ...(d.line ? { line: d.line } : {}) }))
    };
  }
  return { ok: true, language: ext.slice(1) || 'text', diagnostics: [] };
}

function scrubDeep(val, redactFn) {
  if (typeof redactFn !== 'function') return val;
  if (typeof val === 'string') return redactFn(val);
  if (Array.isArray(val)) return val.map((item) => scrubDeep(item, redactFn));
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = scrubDeep(v, redactFn);
    return out;
  }
  return val;
}

export async function executeDshPtc({
  root,
  home,
  program,
  inspectSdk = false,
  format = 'function-body',
  readOnly = false,
  transactional = true,
  capabilities = null,
  maxCalls = 64,
  timeoutMs = 60000,
  maxHeapMb = 128,
  maxOldGenerationSizeMb,
  jailedPath,
  xerjProvider = null,
  memoryEngine = null,
  redact = null,
  hostRpc = null,
  signal
}) {
  const runtimeMeta = resolveCachedDshRuntime(home);
  const cachedDshVersion = runtimeMeta?.version || '0.2.2-rc.5';
  const redactFn = typeof redact === 'function' ? redact : defaultRedactFn;

  if (inspectSdk === true) {
    return {
      ok: true,
      dshVersion: cachedDshVersion,
      isolation: 'worker-isolate',
      sdkBytes: Buffer.byteLength(PTC_SDK_DTS, 'utf8'),
      sdkDts: PTC_SDK_DTS,
      capabilities: [...ALL_PTC_CAPABILITIES],
      callsUsed: 0,
      touchedFiles: []
    };
  }

  if (typeof program !== 'string' || !program.trim() || program.length > 64000 || program.includes('\u0000')) {
    throw new Error('PTC program must be a non-empty TypeScript/JavaScript string (1..64000 chars)');
  }
  if (!['function-body', 'script'].includes(format)) {
    throw new Error('Invalid PTC format; expected "function-body" or "script"');
  }
  if (typeof jailedPath !== 'function') {
    throw new Error('executeDshPtc requires jailedPath boundary function');
  }

  const effectiveMaxCalls = Math.max(1, Math.min(256, Number.isSafeInteger(maxCalls) ? maxCalls : 64));
  const effectiveTimeoutMs = Math.max(500, Math.min(300000, Number.isSafeInteger(timeoutMs) ? timeoutMs : 60000));
  const rawHeap = Number.isSafeInteger(maxHeapMb) ? maxHeapMb : (Number.isSafeInteger(maxOldGenerationSizeMb) ? maxOldGenerationSizeMb : 128);
  const effectiveHeapMb = Math.max(32, Math.min(512, rawHeap));
  const useTransactional = transactional !== false;

  const grantedCapabilities = new Set(
    Array.isArray(capabilities)
      ? capabilities.filter((c) => ALL_PTC_CAPABILITIES.includes(c))
      : (readOnly
          ? ['fs.read', 'code', 'git', 'memory', 'schedule']
          : ['fs.read', 'fs.write', 'code', 'git', 'memory', 'schedule'])
  );
  if (readOnly) grantedCapabilities.delete('fs.write');

  const startedAt = Date.now();
  let xerj = xerjProvider;
  const getXerj = () => (xerj ??= createXerjProvider({ root }));
  let callsUsed = 0;
  const stagedOverlay = new Map();
  const directTouchedSet = new Set();

  const makeBindingError = (toolName, message) => {
    const err = new Error(message);
    err.name = 'McpBindingError';
    err.toolName = toolName;
    return err;
  };

  const chargeCall = (toolName) => {
    callsUsed += 1;
    if (callsUsed > effectiveMaxCalls) {
      throw makeBindingError(toolName, `PTC call budget exceeded (${effectiveMaxCalls} max calls) while invoking mcp.${toolName}`);
    }
  };

  const requireCap = (cap, toolName) => {
    if (!grantedCapabilities.has(cap)) {
      throw makeBindingError(toolName, `Capability "${cap}" is not granted for mcp.${toolName}`);
    }
  };

  const readWorkspaceSlice = async (args, toolLabel) => {
    chargeCall(toolLabel);
    requireCap('fs.read', toolLabel);
    const normalized = typeof args === 'string' ? { path: args } : (args ?? {});
    const rel = assertSafePtcRelPath(normalized.path ?? '', false);
    const abs = await jailedPath(root, rel, false);
    const stagedHit = stagedOverlay.get(rel);
    const raw = stagedHit ? stagedHit.content : await fs.readFile(abs, 'utf8');
    const allLines = raw.split(/\r?\n/);
    const totalLines = allLines.length;
    if (normalized.startLine !== undefined || normalized.endLine !== undefined) {
      const s = Math.max(1, Number(normalized.startLine ?? 1));
      const e = Math.min(totalLines, Number(normalized.endLine ?? totalLines));
      return {
        path: rel,
        text: allLines.slice(s - 1, e).join('\n'),
        startLine: s,
        endLine: e,
        totalLines,
        staged: Boolean(stagedHit)
      };
    }
    const capped = raw.length > 262144 ? raw.slice(0, 262144) : raw;
    return {
      path: rel,
      text: capped,
      startLine: 1,
      endLine: totalLines,
      totalLines,
      staged: Boolean(stagedHit)
    };
  };

  const writeWorkspaceFile = async (args, toolLabel) => {
    chargeCall(toolLabel);
    if (readOnly) throw makeBindingError(toolLabel, `${toolLabel} is disabled when readOnly=true`);
    requireCap('fs.write', toolLabel);
    const rel = assertSafePtcRelPath(args?.path ?? '', true);
    const content = String(args?.content ?? '');
    const bytes = Buffer.byteLength(content, 'utf8');
    if (bytes > 8 * 1024 * 1024) throw makeBindingError(toolLabel, 'writeText payload exceeds 8 MiB');
    const abs = await jailedPath(root, rel, true);
    const syn = await checkStagedOrDiskSyntax(rel, abs, content);
    if (!syn.ok) {
      throw makeBindingError(toolLabel, `Syntax validation failed for ${rel}: ${syn.diagnostics[0]?.message || 'invalid syntax'}`);
    }
    if (useTransactional) {
      stagedOverlay.set(rel, { abs, content, bytes });
      return { ok: true, path: rel, bytes, staged: true };
    }
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
    directTouchedSet.add(rel);
    return { ok: true, path: rel, bytes, staged: false };
  };

  const editWorkspaceFile = async (args, toolLabel) => {
    chargeCall(toolLabel);
    if (readOnly) throw makeBindingError(toolLabel, `${toolLabel} is disabled when readOnly=true`);
    requireCap('fs.write', toolLabel);
    const rel = assertSafePtcRelPath(args?.path ?? '', true);
    const oldStr = String(args?.oldString ?? '');
    const newStr = String(args?.newString ?? '');
    if (!oldStr) throw makeBindingError(toolLabel, 'oldString must be non-empty');
    const abs = await jailedPath(root, rel, true);
    const stagedHit = stagedOverlay.get(rel);
    const current = stagedHit ? stagedHit.content : await fs.readFile(abs, 'utf8');
    if (!current.includes(oldStr)) throw makeBindingError(toolLabel, `oldString not found in ${rel}`);
    const updated = args?.replaceAll ? current.split(oldStr).join(newStr) : current.replace(oldStr, newStr);
    const bytes = Buffer.byteLength(updated, 'utf8');
    const syn = await checkStagedOrDiskSyntax(rel, abs, updated);
    if (!syn.ok) {
      throw makeBindingError(toolLabel, `Syntax validation failed after edit on ${rel}: ${syn.diagnostics[0]?.message || 'invalid syntax'}`);
    }
    if (useTransactional) {
      stagedOverlay.set(rel, { abs, content: updated, bytes });
      return { ok: true, path: rel, bytes, staged: true };
    }
    await fs.writeFile(abs, updated, 'utf8');
    directTouchedSet.add(rel);
    return { ok: true, path: rel, bytes, staged: false };
  };

  const listWorkspaceDir = async (args, toolLabel) => {
    chargeCall(toolLabel);
    requireCap('fs.read', toolLabel);
    const normalized = typeof args === 'string' ? { path: args } : (args ?? {});
    const rawPath = String(normalized.path ?? '.').trim() || '.';
    const rel = rawPath === '.' ? '.' : assertSafePtcRelPath(rawPath, false);
    const abs = await jailedPath(root, rel, false);
    const entries = await fs.readdir(abs, { withFileTypes: true }).catch((err) => {
      if (stagedOverlay.size > 0 && err?.code === 'ENOENT') return [];
      throw err;
    });
    const byName = new Map();
    for (const e of entries) {
      const low = e.name.toLowerCase();
      if (low === '.bridge' || low === '.env' || (low.startsWith('.env.') && low !== '.env.example')) continue;
      byName.set(e.name, { name: e.name, type: e.isDirectory() ? 'directory' : e.isFile() ? 'file' : 'other' });
    }
    const dirPrefix = rel === '.' ? '' : `${rel}/`;
    for (const stagedRel of stagedOverlay.keys()) {
      if (!dirPrefix ? !stagedRel.includes('/') : stagedRel.startsWith(dirPrefix)) {
        const rest = dirPrefix ? stagedRel.slice(dirPrefix.length) : stagedRel;
        const head = rest.split('/')[0];
        if (head && !byName.has(head)) {
          byName.set(head, { name: head, type: rest.includes('/') ? 'directory' : 'file' });
        }
      }
    }
    return [...byName.values()];
  };

  const globWorkspace = async (args, toolLabel) => {
    chargeCall(toolLabel);
    requireCap('fs.read', toolLabel);
    const normalized = typeof args === 'string' ? { pattern: args } : (args ?? {});
    const pattern = String(normalized.pattern ?? '**/*');
    const maxFiles = Math.max(1, Math.min(500, Number(normalized.maxFiles ?? 100)));
    const found = await findWorkspaceFiles({ root, pattern, maxFiles, checkPath: jailedPath, signal });
    const rawPaths = Array.isArray(found?.paths) ? found.paths : [];
    const safePaths = rawPaths.filter((p) => {
      try { assertSafePtcRelPath(p, false); return true; } catch { return false; }
    });
    return { ...found, paths: safePaths, files: safePaths, count: safePaths.length };
  };

  const handlers = Object.assign(Object.create(null), {
    'readText': async (args) => (await readWorkspaceSlice(args, 'readText')).text,
    'listDir': async (args) => listWorkspaceDir(args, 'listDir'),
    'glob': async (args) => globWorkspace(args, 'glob'),
    'writeText': async (args) => writeWorkspaceFile(args, 'writeText'),
    'editText': async (args) => editWorkspaceFile(args, 'editText'),
    'xerjSearch': async (args) => {
      chargeCall('xerjSearch');
      requireCap('code', 'xerjSearch');
      const normalized = typeof args === 'string' ? { query: args } : (args ?? {});
      const query = String(normalized.query ?? '').trim();
      if (!query) throw new Error('query is required');
      return String((await getXerj().search(query, Math.max(1, Math.min(50, Number(normalized.limit ?? 10))))) ?? '');
    },
    'xerjDef': async (args) => {
      chargeCall('xerjDef');
      requireCap('code', 'xerjDef');
      const normalized = typeof args === 'string' ? { symbol: args } : (args ?? {});
      const symbol = String(normalized.symbol ?? '').trim();
      if (!symbol) throw new Error('symbol is required');
      return String((await getXerj().def(symbol)) ?? '');
    },
    'fileOutline': async (args) => {
      chargeCall('fileOutline');
      requireCap('code', 'fileOutline');
      const normalized = typeof args === 'string' ? { path: args } : (args ?? {});
      const rel = assertSafePtcRelPath(normalized.path ?? '', false);
      await jailedPath(root, rel, false);
      return String((await getXerj().outline(rel)) ?? '');
    },
    'memorySearch': async (args) => {
      chargeCall('memorySearch');
      requireCap('memory', 'memorySearch');
      if (!memoryEngine?.searchMemory) return { hits: [], totalMatched: 0 };
      const normalized = typeof args === 'string' ? { query: args } : (args ?? {});
      const res = await memoryEngine.searchMemory({
        query: String(normalized.query ?? ''),
        kind: String(normalized.kind ?? ''),
        limit: Math.max(1, Math.min(30, Number(normalized?.limit ?? 10)))
      });
      return JSON.parse(JSON.stringify(res));
    },

    'fs.read': async (args) => readWorkspaceSlice(args, 'fs.read'),
    'fs.write': async (args) => writeWorkspaceFile(args, 'fs.write'),
    'fs.edit': async (args) => editWorkspaceFile(args, 'fs.edit'),
    'fs.listDir': async (args) => listWorkspaceDir(args, 'fs.listDir'),
    'fs.glob': async (args) => globWorkspace(args, 'fs.glob'),

    'code.search': async (args) => handlers['xerjSearch'](args),
    'code.def': async (args) => handlers['xerjDef'](args),
    'code.outline': async (args) => handlers['fileOutline'](args),
    'code.checkSyntax': async (args) => {
      chargeCall('code.checkSyntax');
      requireCap('code', 'code.checkSyntax');
      const normalized = typeof args === 'string' ? { path: args } : (args ?? {});
      const rel = assertSafePtcRelPath(normalized.path ?? '', false);
      const abs = await jailedPath(root, rel, false);
      const stagedHit = stagedOverlay.get(rel);
      const content = stagedHit ? stagedHit.content : await fs.readFile(abs, 'utf8');
      const syn = await checkStagedOrDiskSyntax(rel, abs, content);
      return { ok: syn.ok, path: rel, language: syn.language, staged: Boolean(stagedHit), diagnostics: syn.diagnostics };
    },

    'git.status': async (args) => {
      chargeCall('git.status');
      requireCap('git', 'git.status');
      const opts = args ?? {};
      return await runGitOps({ root, action: 'status', path: opts.path, jailedPath, signal });
    },
    'git.diff': async (args) => {
      chargeCall('git.diff');
      requireCap('git', 'git.diff');
      const opts = args ?? {};
      return await runGitOps({ root, action: 'diff', path: opts.path, staged: Boolean(opts.staged), max_chars: Math.min(32000, Number(opts.maxChars ?? 16000)), jailedPath, signal });
    },
    'git.log': async (args) => {
      chargeCall('git.log');
      requireCap('git', 'git.log');
      const opts = args ?? {};
      return await runGitOps({ root, action: 'log', path: opts.path, limit: Math.min(50, Number(opts.limit ?? 10)), jailedPath, signal });
    },

    'exec.run': async (args) => {
      chargeCall('exec.run');
      if (readOnly) throw makeBindingError('exec.run', 'exec.run is disabled when readOnly=true');
      requireCap('exec', 'exec.run');
      if (typeof hostRpc?.execRun !== 'function') {
        throw makeBindingError('exec.run', 'exec.run requires an active Computer MCP bridge host');
      }
      return await hostRpc.execRun(args ?? {});
    },

    'mesh.telemetry': async () => {
      chargeCall('mesh.telemetry');
      if (typeof hostRpc?.meshTelemetry === 'function') return await hostRpc.meshTelemetry();
      return await collectMeshTelemetry({ includePeer: false, includePhones: false });
    },
    'mesh.peerRead': async (args) => {
      chargeCall('mesh.peerRead');
      requireCap('mesh.peer', 'mesh.peerRead');
      if (typeof hostRpc?.peerRead !== 'function') {
        throw makeBindingError('mesh.peerRead', 'mesh.peerRead requires an active diBridge peer link');
      }
      return await hostRpc.peerRead(args ?? {});
    },

    'memory.search': async (args) => handlers['memorySearch'](args),

    'schedule.list': async () => {
      chargeCall('schedule.list');
      requireCap('schedule', 'schedule.list');
      if (typeof hostRpc?.scheduleList === 'function') return await hostRpc.scheduleList();
      return { tasks: [] };
    },

    'schema.describe': async (arg) => {
      chargeCall('schema.describe');
      const filter = typeof arg === 'string' ? arg : String(arg?.toolName ?? '');
      if (typeof hostRpc?.describeToolsDts === 'function') {
        return await hostRpc.describeToolsDts(filter);
      }
      return PTC_SDK_DTS;
    }
  });

  const dispatchRpc = async (methodPath, parsedArgs) => {
    const cleanMethod = String(methodPath || '').trim();
    const rootSegment = cleanMethod.split('.')[0];
    if (BLOCKED_META_TOOLS.has(cleanMethod) || BLOCKED_META_TOOLS.has(rootSegment)) {
      throw makeBindingError(cleanMethod, `Recursive or privileged meta-tool "${cleanMethod}" is blocked inside dsh_ptc`);
    }
    const fn = handlers[cleanMethod];
    if (typeof fn !== 'function') {
      throw makeBindingError(cleanMethod, `Unknown mcp binding "mcp.${cleanMethod}". Inspect mcp://api/sdk.d.ts for supported methods.`);
    }
    const res = await fn(parsedArgs);
    return scrubDeep(res, redactFn);
  };

  const isolateOut = await runInPtcIsolate({
    program,
    format,
    timeoutMs: effectiveTimeoutMs,
    maxHeapMb: effectiveHeapMb,
    dispatchRpc,
    signal
  });

  const committedFiles = [...directTouchedSet];
  let commitError = null;

  if (isolateOut.ok && stagedOverlay.size > 0) {
    const backups = [];
    try {
      for (const [rel, entry] of stagedOverlay.entries()) {
        let existed = false;
        let prevContent = null;
        try {
          prevContent = await fs.readFile(entry.abs);
          existed = true;
        } catch {}
        backups.push({ rel, abs: entry.abs, existed, prevContent });
        await fs.mkdir(path.dirname(entry.abs), { recursive: true });
        const tmpFile = `${entry.abs}.ptc-tmp-${randomUUID().slice(0, 8)}`;
        await fs.writeFile(tmpFile, entry.content, 'utf8');
        try {
          await fs.rename(tmpFile, entry.abs);
        } catch {
          await fs.writeFile(entry.abs, entry.content, 'utf8');
          await fs.unlink(tmpFile).catch(() => {});
        }
        committedFiles.push(rel);
      }
    } catch (err) {
      commitError = err;
      committedFiles.length = 0;
      for (const b of backups.reverse()) {
        try {
          if (b.existed && b.prevContent !== null) await fs.writeFile(b.abs, b.prevContent);
          else await fs.unlink(b.abs);
        } catch {}
      }
    }
  } else {
    stagedOverlay.clear();
  }

  const finalOk = isolateOut.ok && !commitError;
  const rawError = commitError
    ? { name: commitError.name || 'CommitError', message: String(commitError.message || commitError) }
    : isolateOut.error;

  return {
    ok: finalOk,
    dshVersion: cachedDshVersion,
    isolation: isolateOut.isolation || 'worker-isolate',
    format,
    readOnly: Boolean(readOnly),
    transactional: useTransactional,
    capabilities: [...grantedCapabilities],
    callsUsed,
    maxCalls: effectiveMaxCalls,
    touchedFiles: finalOk ? committedFiles : [],
    durationMs: Date.now() - startedAt,
    value: finalOk ? scrubDeep(isolateOut.value ?? null, redactFn) : null,
    logs: (isolateOut.logs || []).map((l) => redactFn(String(l))),
    ...(rawError ? {
      error: {
        name: String(rawError.name || 'Error'),
        message: redactFn(String(rawError.message || 'PTC execution failed')),
        ...(rawError.toolName ? { toolName: String(rawError.toolName) } : {})
      }
    } : {})
  };
}

export async function runBridgeDshPtcCall({
  root,
  workspaceName = 'mcp',
  home,
  args = {},
  jailedPath,
  xerjProvider,
  memoryEngine,
  redact,
  approve,
  isClosing,
  execHeadless,
  callId,
  scheduler,
  getTools,
  peerConfigPath,
  installation,
  peerCallOverride = null,
  skipApproval = false,
  signal
}) {
  if (args.inspectSdk === true) {
    return await executeDshPtc({ root, home, inspectSdk: true, jailedPath, redact });
  }
  const program = typeof args.program === 'string' ? args.program : '';
  if (!program.trim()) {
    throw Error('dsh_ptc requires a non-empty TypeScript/JavaScript program (or inspectSdk:true)');
  }
  const isReadOnly = Boolean(args.readOnly);
  if (!skipApproval) {
    const approvalLabel = isReadOnly
      ? `read_symbol dsh_ptc (read-only)\n${program.slice(0, 800)}`
      : `Run DSH PTC program\n${program.slice(0, 1200)}`;
    if (!await approve(approvalLabel) || isClosing?.()) {
      throw Error('Owner denied or bridge shutting down');
    }
  }

  const hostRpc = {
    async execRun(execOpts = {}) {
      const rawExec = String(execOpts?.executable ?? '').trim();
      if (!rawExec) throw new Error('executable is required for mcp.exec.run');
      const execArgs = Array.isArray(execOpts?.args) ? execOpts.args.slice(0, 64).map(String) : [];
      const resolvedExec = resolveExecutable(rawExec);
      assertAllowedHostExecutable(rawExec, resolvedExec, root, { [workspaceName]: root });
      assertNoJevTamperInExec(rawExec, execArgs);
      const boundedTimeout = Math.max(250, Math.min(30000, Number(execOpts?.timeoutMs ?? 15000)));
      const out = await execHeadless(
        { executable: rawExec, args: execArgs, workspace: workspaceName, timeoutMs: boundedTimeout },
        { root, workspace: workspaceName, callId, tool: 'dsh_ptc.exec' },
        signal,
        approve,
        { skipApproval }
      );
      return {
        exitCode: Number(out?.exitCode ?? -1),
        timedOut: Boolean(out?.timedOut),
        stdout: String(out?.stdout ?? '').slice(0, 65536),
        stderr: String(out?.stderr ?? '').slice(0, 32768)
      };
    },
    async meshTelemetry() {
      return await collectMeshTelemetry({ includePeer: false, includePhones: false });
    },
    async peerRead(peerOpts = {}) {
      const rel = assertSafePtcRelPath(peerOpts?.path ?? '', false);
      const reqArgs = {
        path: rel,
        ...(peerOpts?.workspace ? { workspace: String(peerOpts.workspace) } : {}),
        ...(peerOpts?.startLine !== undefined ? { start_line: Number(peerOpts.startLine) } : {}),
        ...(peerOpts?.endLine !== undefined ? { end_line: Number(peerOpts.endLine) } : {})
      };
      if (typeof peerCallOverride === 'function') {
        return String(await peerCallOverride('read_file', reqArgs));
      }
      const peerCfgCandidate = peerConfigPath || (installation ? path.join(installation, '.agents', 'dibridge.json') : '');
      if (!peerCfgCandidate || !fsSync.existsSync(peerCfgCandidate)) {
        throw new Error('diBridge peer config (.agents/dibridge.json) is not configured');
      }
      const { callPeerMcp } = await import('../../dibridge.mjs');
      const peerRes = await callPeerMcp('read_file', reqArgs, 15000, {
        extraHeaders: { 'X-Bridge-Peer-Forward': '1' },
        peerConfigPath: peerCfgCandidate
      });
      if (!peerRes?.ok || peerRes?.raw?.result?.isError) {
        throw new Error(peerRes?.error || 'Peer read_file failed');
      }
      const txt = peerRes?.raw?.result?.content?.find((c) => c?.type === 'text')?.text ?? '';
      return String(txt).slice(0, 131072);
    },
    async scheduleList() {
      if (!scheduler?.list) return { tasks: [] };
      return scheduler.list({ workspace: workspaceName });
    },
    async describeToolsDts(filterName = '') {
      const list = typeof getTools === 'function' ? await getTools({ profile: 'ide', includePruned: true }) : [];
      return renderToolsCatalogDts(list, filterName);
    }
  };

  return await executeDshPtc({
    root,
    home,
    program,
    format: args.format || 'function-body',
    readOnly: isReadOnly,
    transactional: args.transactional !== false,
    capabilities: Array.isArray(args.capabilities) ? args.capabilities : null,
    maxCalls: args.maxCalls ?? 64,
    timeoutMs: args.timeoutMs ?? 60000,
    maxHeapMb: args.maxHeapMb ?? 128,
    jailedPath,
    xerjProvider,
    memoryEngine,
    redact,
    hostRpc,
    signal
  });
}

export async function recordDshNotaryReceipt({
  root,
  sessionId = randomUUID(),
  agent = 'dsh',
  prompt = '',
  status = 'completed',
  touchedFiles = [],
  summary = '',
  verification = ''
}) {
  const dir = path.join(root, '.agents', 'dsh-sessions');
  await fs.mkdir(dir, { recursive: true });
  const fileHashes = {};
  for (const rel of touchedFiles.slice(0, 64)) {
    try {
      const clean = String(rel).replaceAll('\\', '/');
      if (clean.includes('..') || path.isAbsolute(clean)) continue;
      const buf = await fs.readFile(path.join(root, ...clean.split('/')));
      fileHashes[clean] = createHash('sha256').update(buf).digest('hex').slice(0, 24);
    } catch {}
  }
  const receipt = {
    id: `dsh-receipt-${randomUUID().slice(0, 12)}`,
    sessionId,
    agent,
    status,
    time: new Date().toISOString(),
    promptPreview: String(prompt || '').slice(0, 280),
    summary: String(summary || '').slice(0, 500),
    verification: String(verification || '').slice(0, 500),
    touchedFiles: Object.keys(fileHashes),
    fileHashes,
    receiptDigest: createHash('sha256')
      .update(JSON.stringify({ sessionId, agent, status, fileHashes, summary }))
      .digest('hex')
  };
  await fs.appendFile(path.join(dir, 'notary-receipts.jsonl'), JSON.stringify(receipt) + '\n', 'utf8');
  return receipt;
}

export async function collectDshObservationsForMemory({ root, home, limit = 25 } = {}) {
  const sessionsDir = path.join(root, '.agents', 'dsh-sessions');
  if (!existsSync(sessionsDir)) return [];
  const observations = [];
  const effectiveHome = resolveDshSourceHome(home) ?? home;
  let sqMod = null;
  if (effectiveHome && isDshV022Runtime(effectiveHome)) {
    try {
      sqMod = await import(resolveDshModuleUrl('@deepseek-ai/dsh-session-query', '', effectiveHome));
    } catch {}
  }

  try {
    const entries = await fs.readdir(sessionsDir, { withFileTypes: true });
    const receiptPath = path.join(sessionsDir, 'notary-receipts.jsonl');
    if (existsSync(receiptPath)) {
      const lines = (await fs.readFile(receiptPath, 'utf8')).split(/\r?\n/).filter(Boolean).slice(-limit);
      for (const line of lines) {
        try {
          const r = JSON.parse(line);
          observations.push({
            id: `dsh:${r.sessionId || r.id}`,
            kind: 'dsh_session',
            time: r.time || '',
            tsMs: Date.parse(r.time || '') || 0,
            title: `DSH ${r.agent || 'acp'} [${r.status}]: ${(r.promptPreview || r.summary || '').slice(0, 72)}`,
            summary: r.summary || r.promptPreview || '',
            files: Array.isArray(r.touchedFiles) ? r.touchedFiles : [],
            full: r
          });
        } catch {}
      }
    }

    const jsonlFiles = entries.filter((e) => e.isFile() && e.name.endsWith('.jsonl') && e.name !== 'notary-receipts.jsonl').slice(-limit);
    for (const ent of jsonlFiles) {
      const fullPath = path.join(sessionsDir, ent.name);
      const sessionId = ent.name.replace(/\.jsonl$/i, '');
      if (observations.some((o) => o.id === `dsh:${sessionId}`)) continue;
      try {
        let headerCwd = root;
        let createdAt = '';
        const extractedTexts = [];
        let eventCount = 0;
        if (typeof sqMod?.readColdSessionLog === 'function') {
          const cold = await sqMod.readColdSessionLog(fullPath);
          if (cold) {
            headerCwd = cold.header?.cwd || root;
            createdAt = cold.header?.createdAt || '';
            eventCount = Array.isArray(cold.events) ? cold.events.length : 0;
            for (const ev of (cold.events || []).slice(-12)) {
              const txt = typeof sqMod.extractSessionEventText === 'function' ? sqMod.extractSessionEventText(ev) : '';
              if (txt) extractedTexts.push(String(txt).slice(0, 200));
            }
          }
        } else {
          const rawLines = (await fs.readFile(fullPath, 'utf8')).split(/\r?\n/).filter(Boolean);
          eventCount = rawLines.length;
          for (const ln of rawLines.slice(0, 8)) {
            try {
              const parsed = JSON.parse(ln);
              if (parsed.createdAt && !createdAt) createdAt = parsed.createdAt;
              if (parsed.cwd && headerCwd === root) headerCwd = parsed.cwd;
            } catch {}
          }
        }
        const stat = await fs.stat(fullPath);
        const timeStr = createdAt || stat.mtime.toISOString();
        observations.push({
          id: `dsh:${sessionId}`,
          kind: 'dsh_session',
          time: timeStr,
          tsMs: Date.parse(timeStr) || stat.mtimeMs,
          title: `DSH Session ${sessionId.slice(0, 12)} (${eventCount} events)`,
          summary: extractedTexts.slice(-3).join(' | ').slice(0, 320) || `DSH session in ${headerCwd}`,
          files: [],
          full: { sessionId, cwd: headerCwd, eventCount, recentTexts: extractedTexts }
        });
      } catch {}
    }
  } catch {}

  return observations.sort((a, b) => (b.tsMs || 0) - (a.tsMs || 0)).slice(0, limit);
}
