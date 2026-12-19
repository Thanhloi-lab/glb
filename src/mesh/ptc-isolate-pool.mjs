/**
 * ptc-isolate-pool.mjs — Warm V8 Worker Isolate Pool for Computer MCP Code Mode
 * Enforces:
 * 1. Dedicated V8 heap cap via worker_threads resourceLimits (default 128 MB, OOM-safe).
 * 2. Pure intra-VM realm Proxy & Promise boundary (zero host Object/Function leakage).
 * 3. Safe IPC JSON deserialization via stripDangerousProtoKeys (blocks prototype pollution).
 * 4. Hard CPU-spin preemption via worker.terminate() on timeout or AbortSignal.
 * 5. .unref() idle pooling so node --test and CLI callers exit immediately with 0 open handles.
 */

import { Worker, MessageChannel } from 'node:worker_threads';
import * as nodeModule from 'node:module';
import { stripDangerousProtoKeys } from '../bridge/bridge-fs.mjs';

const MAX_IDLE_WORKERS = 2;
const DEFAULT_HEAP_MB = 128;
const FORBIDDEN_MEMBER_KEYS = new Set(['then', 'constructor', 'prototype', '__' + 'proto__']);

function safeParseIpcJson(rawJson) {
  if (!rawJson || typeof rawJson !== 'string') return null;
  const parsed = JSON.parse(rawJson, (key, value) => {
    if (FORBIDDEN_MEMBER_KEYS.has(key) && key !== 'then') return undefined;
    return value;
  });
  return stripDangerousProtoKeys(parsed);
}

const WORKER_SCRIPT = [
  "'use strict';",
  "const { parentPort } = require('node:worker_threads');",
  "const vm = require('node:vm');",
  "const BOOTSTRAP_REALM_SRC = `(function(hostDispatch, hostLog) {",
  "  'use strict';",
  "  const BLOCKED = new Set(['then', 'constructor', 'prototype', '__' + 'proto__']);",
  "  const safeFormat = (val) => {",
  "    if (typeof val === 'string') return val;",
  "    if (typeof val === 'number' || typeof val === 'boolean' || val === null || val === undefined) return String(val);",
  "    try { return JSON.stringify(val); } catch { return '[Object]'; }",
  "  };",
  "  const pushLog = (...items) => {",
  "    try { hostLog(items.map(safeFormat).join(' ')); } catch {}",
  "  };",
  "  const sandboxConsole = Object.freeze({ log: pushLog, info: pushLog, warn: pushLog, error: pushLog, debug: pushLog });",
  "  const safeParse = (txt) => JSON.parse(txt, (k, v) => (k === 'constructor' || k === 'prototype' || k === ('__' + 'proto__')) ? undefined : v);",
  "  const callHost = (methodPath, rawArgs) => new Promise((resolve, reject) => {",
  "    let payload = 'null';",
  "    try {",
  "      payload = JSON.stringify(rawArgs === undefined ? null : rawArgs);",
  "    } catch {",
  "      reject(new TypeError('Arguments for mcp.' + methodPath + ' must be JSON-serializable'));",
  "      return;",
  "    }",
  "    hostDispatch(",
  "      methodPath,",
  "      payload,",
  "      (okJson) => {",
  "        try { resolve(okJson ? safeParse(okJson) : null); } catch { reject(new Error('Invalid RPC response payload')); }",
  "      },",
  "      (errJson) => {",
  "        let info = { name: 'Error', message: 'RPC binding error' };",
  "        try { info = safeParse(errJson) || info; } catch {}",
  "        const err = new Error(String(info.message || 'RPC binding error'));",
  "        err.name = String(info.name || 'Error');",
  "        if (info.toolName) err.toolName = String(info.toolName);",
  "        reject(err);",
  "      }",
  "    );",
  "  });",
  "  const makeNamespace = (prefix) => {",
  "    const invoker = (...callArgs) => callHost(prefix, callArgs.length <= 1 ? callArgs[0] : callArgs);",
  "    return new Proxy(invoker, {",
  "      get(_target, prop) {",
  "        if (typeof prop === 'symbol' || BLOCKED.has(prop)) return undefined;",
  "        return makeNamespace(prefix + '.' + String(prop));",
  "      },",
  "      set() { throw new TypeError('mcp bindings are read-only'); },",
  "      defineProperty() { throw new TypeError('mcp bindings are read-only'); },",
  "      deleteProperty() { throw new TypeError('mcp bindings are read-only'); },",
  "      getPrototypeOf() { return null; }",
  "    });",
  "  };",
  "  const mcp = new Proxy(Object.create(null), {",
  "    get(_target, prop) {",
  "      if (typeof prop === 'symbol' || BLOCKED.has(prop)) return undefined;",
  "      return makeNamespace(String(prop));",
  "    },",
  "    set() { throw new TypeError('mcp bindings are read-only'); },",
  "    defineProperty() { throw new TypeError('mcp bindings are read-only'); },",
  "    deleteProperty() { throw new TypeError('mcp bindings are read-only'); },",
  "    getPrototypeOf() { return null; }",
  "  });",
  "  return Object.freeze({ mcp, sandboxConsole });",
  "})`;",
  "const BOOTSTRAP_SCRIPT = new vm.Script(BOOTSTRAP_REALM_SRC, { filename: 'ptc-bootstrap.js' });",
  "parentPort.on('message', async (msg) => {",
  "  if (!msg || msg.type !== 'exec' || !msg.port) return;",
  "  const port = msg.port;",
  "  const pending = new Map();",
  "  let seq = 0;",
  "  port.on('message', (pkt) => {",
  "    if (!pkt || pkt.type !== 'rpc_res') return;",
  "    const entry = pending.get(pkt.id);",
  "    if (!entry) return;",
  "    pending.delete(pkt.id);",
  "    if (pkt.ok) entry.resolveJson(pkt.json);",
  "    else entry.rejectJson(pkt.json);",
  "  });",
  "  const hostDispatch = (methodPath, argsJson, resolveJson, rejectJson) => {",
  "    try {",
  "      const id = ++seq;",
  "      pending.set(id, { resolveJson, rejectJson });",
  "      port.postMessage({ type: 'rpc_req', id, method: String(methodPath), argsJson: String(argsJson) });",
  "    } catch (e) {",
  "      try { rejectJson(JSON.stringify({ name: 'Error', message: String(e && e.message ? e.message : e) })); } catch {}",
  "    }",
  "  };",
  "  const hostLog = (line) => {",
  "    try { port.postMessage({ type: 'log', line: String(line).slice(0, 8192) }); } catch {}",
  "  };",
  "  try {",
  "    const ctx = vm.createContext(Object.create(null), {",
  "      name: 'computer-mcp-ptc-realm',",
  "      codeGeneration: { strings: false, wasm: false }",
  "    });",
  "    const bootstrapFn = BOOTSTRAP_SCRIPT.runInContext(ctx);",
  "    const { mcp, sandboxConsole } = bootstrapFn(hostDispatch, hostLog);",
  "    const runnerFn = vm.runInContext(msg.compiledCode, ctx, {",
  "      filename: 'ptc-program.js',",
  "      timeout: Math.min(Math.max(200, Number(msg.timeoutMs) || 30000), 300000)",
  "    });",
  "    const rawVal = await runnerFn(mcp, sandboxConsole);",
  "    const valueJson = rawVal !== undefined ? JSON.stringify(rawVal) : 'null';",
  "    port.postMessage({ type: 'done', ok: true, valueJson });",
  "  } catch (err) {",
  "    port.postMessage({",
  "      type: 'done',",
  "      ok: false,",
  "      error: {",
  "        name: String((err && err.name) || 'Error'),",
  "        message: String((err && err.message) || err),",
  "        ...(err && err.toolName ? { toolName: String(err.toolName) } : {})",
  "      }",
  "    });",
  "  } finally {",
  "    pending.clear();",
  "    try { port.close(); } catch {}",
  "  }",
  "});"
].join('\n');

const idlePool = [];

function removeSlotFromPool(slot) {
  const idx = idlePool.indexOf(slot);
  if (idx >= 0) idlePool.splice(idx, 1);
}

function spawnIsolateSlot(heapMb = DEFAULT_HEAP_MB) {
  const effectiveHeap = Math.max(32, Math.min(512, Number(heapMb) || DEFAULT_HEAP_MB));
  const worker = new Worker(WORKER_SCRIPT, {
    eval: true,
    resourceLimits: {
      maxOldGenerationSizeMb: effectiveHeap,
      maxYoungGenerationSizeMb: Math.min(32, Math.max(8, Math.floor(effectiveHeap / 4))),
      stackSizeMb: 4
    }
  });
  const slot = { worker, heapMb: effectiveHeap, dead: false };
  worker.on('exit', () => {
    slot.dead = true;
    removeSlotFromPool(slot);
  });
  worker.on('error', () => {
    slot.dead = true;
    removeSlotFromPool(slot);
  });
  worker.unref();
  return slot;
}

function acquireSlot(heapMb = DEFAULT_HEAP_MB) {
  const targetHeap = Math.max(32, Math.min(512, Number(heapMb) || DEFAULT_HEAP_MB));
  for (let i = idlePool.length - 1; i >= 0; i--) {
    const slot = idlePool[i];
    if (slot.dead) {
      idlePool.splice(i, 1);
      continue;
    }
    if (slot.heapMb === targetHeap) {
      idlePool.splice(i, 1);
      return slot;
    }
  }
  return spawnIsolateSlot(targetHeap);
}

function releaseSlot(slot) {
  if (!slot || slot.dead) return;
  if (idlePool.length >= MAX_IDLE_WORKERS) {
    slot.dead = true;
    void slot.worker.terminate().catch(() => {});
    return;
  }
  slot.worker.unref();
  idlePool.push(slot);
}

export function transpilePtcTypeScript(program, format = 'function-body') {
  const cleanSrc = format === 'script'
    ? program.replace(/^\s*export\s+(?=(?:interface|type|enum|const|let|function|async\s+function)\b)/gm, '')
    : program;
  const tsWrapped = format === 'script'
    ? `(async (_mcp: any, console: any) => {\nconst mcp = _mcp;\n${cleanSrc}\n})`
    : `(async (mcp: any, console: any) => {\n${cleanSrc}\n})`;

  if (typeof nodeModule.stripTypeScriptTypes === 'function') {
    try {
      return nodeModule.stripTypeScriptTypes(tsWrapped, { mode: 'transform' });
    } catch (transformErr) {
      try {
        return nodeModule.stripTypeScriptTypes(tsWrapped, { mode: 'strip' });
      } catch {
        const msg = String(transformErr?.message || transformErr).split(/\r?\n/)[0].slice(0, 320);
        throw new SyntaxError(`TypeScript compilation failed: ${msg}`);
      }
    }
  }
  return format === 'script'
    ? `(async (_mcp, console) => {\nconst mcp = _mcp;\n${cleanSrc}\n})`
    : `(async (mcp, console) => {\n${cleanSrc}\n})`;
}

export async function runInPtcIsolate({
  program,
  format = 'function-body',
  timeoutMs = 60000,
  maxHeapMb = DEFAULT_HEAP_MB,
  dispatchRpc,
  signal
}) {
  const effectiveTimeoutMs = Math.max(200, Math.min(300000, Number(timeoutMs) || 60000));
  const logs = [];
  let compiledCode;
  try {
    compiledCode = transpilePtcTypeScript(program, format);
  } catch (compileErr) {
    return {
      ok: false,
      isolation: 'worker-isolate',
      value: null,
      logs,
      error: {
        name: compileErr?.name || 'SyntaxError',
        message: String(compileErr?.message || compileErr)
      }
    };
  }

  const slot = acquireSlot(maxHeapMb);
  const { worker } = slot;
  worker.ref();
  const { port1, port2 } = new MessageChannel();

  return await new Promise((resolve) => {
    let settled = false;
    let hardTimer = null;

    const finish = (outcome, terminateWorker = false) => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      worker.removeListener('error', onWorkerError);
      worker.removeListener('exit', onWorkerExit);
      signal?.removeEventListener('abort', onAbort);
      try { port1.close(); } catch {}
      if (terminateWorker || slot.dead) {
        slot.dead = true;
        void worker.terminate().catch(() => {});
      } else {
        releaseSlot(slot);
      }
      resolve(outcome);
    };

    const onWorkerError = (err) => {
      const code = String(err?.code || '');
      const isOom = code === 'ERR_WORKER_OUT_OF_MEMORY' || /out of memory|heap limit/i.test(String(err?.message || ''));
      finish({
        ok: false,
        isolation: 'worker-isolate',
        value: null,
        logs,
        error: {
          name: isOom ? 'IsolateOutOfMemoryError' : (err?.name || 'WorkerError'),
          message: isOom
            ? `PTC isolate exceeded V8 heap limit (${slot.heapMb} MiB)`
            : String(err?.message || err)
        }
      }, true);
    };

    const onWorkerExit = (exitCode) => {
      finish({
        ok: false,
        isolation: 'worker-isolate',
        value: null,
        logs,
        error: {
          name: 'IsolateTerminatedError',
          message: `PTC isolate exited unexpectedly (code ${exitCode})`
        }
      }, true);
    };

    const onAbort = () => {
      finish({
        ok: false,
        isolation: 'worker-isolate',
        value: null,
        logs,
        error: {
          name: 'AbortError',
          message: 'PTC isolate execution aborted by caller'
        }
      }, true);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    worker.once('error', onWorkerError);
    worker.once('exit', onWorkerExit);
    signal?.addEventListener('abort', onAbort, { once: true });

    hardTimer = setTimeout(() => {
      finish({
        ok: false,
        isolation: 'worker-isolate',
        value: null,
        logs,
        error: {
          name: 'TimeoutError',
          message: `PTC execution timed out after ${effectiveTimeoutMs}ms (isolate terminated)`
        }
      }, true);
    }, effectiveTimeoutMs + 120);

    port1.on('message', async (pkt) => {
      if (!pkt || settled) return;
      if (pkt.type === 'log') {
        if (logs.length < 200) logs.push(String(pkt.line ?? ''));
        return;
      }
      if (pkt.type === 'rpc_req') {
        try {
          const parsedArgs = pkt.argsJson ? safeParseIpcJson(pkt.argsJson) : null;
          const resVal = await dispatchRpc(pkt.method, parsedArgs);
          if (!settled) {
            port1.postMessage({
              type: 'rpc_res',
              id: pkt.id,
              ok: true,
              json: JSON.stringify(resVal === undefined ? null : resVal)
            });
          }
        } catch (rpcErr) {
          if (!settled) {
            port1.postMessage({
              type: 'rpc_res',
              id: pkt.id,
              ok: false,
              json: JSON.stringify({
                name: String(rpcErr?.name || 'Error'),
                message: String(rpcErr?.message || rpcErr),
                ...(rpcErr?.toolName ? { toolName: String(rpcErr.toolName) } : {})
              })
            });
          }
        }
        return;
      }
      if (pkt.type === 'done') {
        if (pkt.ok) {
          let parsedValue = null;
          try {
            parsedValue = pkt.valueJson ? safeParseIpcJson(pkt.valueJson) : null;
          } catch {}
          finish({
            ok: true,
            isolation: 'worker-isolate',
            value: parsedValue,
            logs
          }, false);
        } else {
          const isTimeout = /Script execution timed out/i.test(String(pkt.error?.message || ''));
          finish({
            ok: false,
            isolation: 'worker-isolate',
            value: null,
            logs,
            error: {
              name: isTimeout ? 'TimeoutError' : String(pkt.error?.name || 'Error'),
              message: isTimeout
                ? `PTC execution timed out after ${effectiveTimeoutMs}ms`
                : String(pkt.error?.message || 'PTC execution failed'),
              ...(pkt.error?.toolName ? { toolName: String(pkt.error.toolName) } : {})
            }
          }, isTimeout);
        }
      }
    });

    try {
      worker.postMessage(
        { type: 'exec', port: port2, compiledCode, timeoutMs: effectiveTimeoutMs },
        [port2]
      );
    } catch (postErr) {
      finish({
        ok: false,
        isolation: 'worker-isolate',
        value: null,
        logs,
        error: {
          name: postErr?.name || 'Error',
          message: String(postErr?.message || postErr)
        }
      }, true);
    }
  });
}

export async function closePtcIsolatePool() {
  const slots = idlePool.splice(0, idlePool.length);
  await Promise.all(slots.map((s) => {
    s.dead = true;
    return s.worker.terminate().catch(() => {});
  }));
}
