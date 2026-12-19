/**
 * mesh-scheduler.mjs — Stage 4: Live CPU/RAM/VRAM + Dual-Phone Mesh Scheduler
 * Dynamically profiles NODE-PRIMARY, NODE-PEER-2, Galaxy S22 Ultra, and Galaxy Note 10 Lite
 * to route GPU/VRAM, multi-core CPU, and Android QA workloads across the 4-node mesh.
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { callPeerMcp, loadDiBridgeConfig, streamToPhones } from '../../dibridge.mjs';

const peerStageHashes = new Map();
const gpuAdmissionState = new Map(); // nodeKey -> { activeCount, reservedVramMb, waiters: [] }

function normalizeSafeMeshRel(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || /[:\x00\uE000-\uF8FF]/.test(clean) || path.isAbsolute(clean) || path.win32.isAbsolute(clean)) {
    throw new Error(`Unsafe mesh relative path: ${relPath}`);
  }
  const parts = clean.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) {
    throw new Error(`Unsafe mesh relative path: ${relPath}`);
  }
  if (['.bridge', '.agents', '.sessions'].includes(parts[0].toLowerCase()) || /\.(key|pem|pfx|p12|kdbx)$/i.test(clean) || /(?:^|\/)\.env(?:\.|$)/i.test(clean)) {
    throw new Error(`Protected file denied in mesh staging: ${relPath}`);
  }
  return clean;
}

function assertSafeMeshLocalPath(localRoot, rel, { mustExist = false } = {}) {
  const parts = rel.split('/');
  let cursor = path.resolve(localRoot);
  for (let i = 0; i < parts.length; i++) {
    cursor = path.join(cursor, parts[i]);
    const isLeaf = i === parts.length - 1;
    let st = null;
    try {
      st = fs.lstatSync(cursor);
    } catch (err) {
      if (err?.code === 'ENOENT' && (!isLeaf || !mustExist)) continue;
      throw new Error(`Mesh stageFile not found locally: ${rel}`);
    }
    if (st.isSymbolicLink()) {
      throw new Error(`Symbolic link or junction denied in mesh staging: ${rel}`);
    }
    if (isLeaf && mustExist) {
      if (!st.isFile()) throw new Error(`Mesh stageFile is not a regular file: ${rel}`);
      if (st.nlink > 1) throw new Error(`Hardlinked file denied in mesh staging: ${rel}`);
    }
  }
  return cursor;
}

function isGpuWorkloadRequest(req = {}) {
  const prefer = String(req.prefer || 'auto').toLowerCase();
  const workload = String(req.workload || '').toLowerCase();
  const minVramMb = Number(req.minVramMb || 0);
  return prefer === 'gpu' || minVramMb >= 2500 || /\b(gpu|cuda|vram|qwen|comfy|diffusion|blender|pytorch|onnx|render|llm|whisper)\b/.test(workload);
}

export async function withGpuAdmissionQueue(nodeKey, req, nodeTelemetry, fn) {
  if (!isGpuWorkloadRequest(req)) return fn();
  let state = gpuAdmissionState.get(nodeKey);
  if (!state) {
    state = { activeCount: 0, reservedVramMb: 0, waiters: [] };
    gpuAdmissionState.set(nodeKey, state);
  }
  const availableVramMb = Math.max(
    Number(nodeTelemetry?.maxFreeVramMb || 0),
    Number(nodeTelemetry?.maxTotalVramMb || 0),
    4096
  );
  const requestedVramMb = Math.max(1024, Number(req.minVramMb || Math.round(availableVramMb * 0.6)));
  const canAdmit = () => state.activeCount === 0 || (state.activeCount < 2 && state.reservedVramMb + requestedVramMb <= availableVramMb);

  if (canAdmit()) {
    state.activeCount++;
    state.reservedVramMb += requestedVramMb;
  } else {
    await new Promise((resolve) => {
      state.waiters.push({
        canAdmit,
        admit: () => {
          state.activeCount++;
          state.reservedVramMb += requestedVramMb;
          resolve();
        }
      });
    });
  }
  try {
    return await fn();
  } finally {
    state.activeCount = Math.max(0, state.activeCount - 1);
    state.reservedVramMb = Math.max(0, state.reservedVramMb - requestedVramMb);
    for (let i = 0; i < state.waiters.length; i++) {
      if (state.waiters[i].canAdmit()) {
        const next = state.waiters.splice(i, 1)[0];
        next.admit();
        i--;
      }
    }
  }
}

function execFileAsync(bin, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    execFile(bin, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function getLocalJson(urlStr, timeoutMs = 2500) {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlStr);
      const req = http.get({ hostname: u.hostname, port: u.port, path: u.pathname, timeout: timeoutMs }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
          catch { resolve({ ok: false }); }
        });
      });
      req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
      req.on('error', () => resolve({ ok: false }));
    } catch {
      resolve({ ok: false });
    }
  });
}

function resolveNvidiaSmi() {
  const candidates = ['C:\\Windows\\System32\\nvidia-smi.exe', 'nvidia-smi'];
  for (const c of candidates) {
    if (c === 'nvidia-smi' || fs.existsSync(c)) return c;
  }
  return 'nvidia-smi';
}

export async function sampleLocalPcTelemetry() {
  const cpus = os.cpus() || [];
  const totalRamMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeRamMb = Math.round(os.freemem() / (1024 * 1024));
  const smi = await execFileAsync(resolveNvidiaSmi(), [
    '--query-gpu=name,memory.total,memory.free,utilization.gpu,temperature.gpu',
    '--format=csv,noheader,nounits'
  ], 4500);
  const gpus = [];
  if (smi.ok && smi.stdout.trim()) {
    for (const line of smi.stdout.trim().split(/\r?\n/)) {
      const parts = line.split(',').map((s) => s.trim());
      if (parts.length >= 3) {
        gpus.push({
          name: parts[0],
          vramTotalMb: Number(parts[1]) || 0,
          vramFreeMb: Number(parts[2]) || 0,
          utilPct: Number(parts[3]) || 0,
          tempC: Number(parts[4]) || 0
        });
      }
    }
  }
  const maxFreeVramMb = gpus.reduce((m, g) => Math.max(m, g.vramFreeMb), 0);
  const maxTotalVramMb = gpus.reduce((m, g) => Math.max(m, g.vramTotalMb), 0);
  const totalVramMb = gpus.reduce((s, g) => s + g.vramTotalMb, 0);
  return {
    online: true,
    hostname: os.hostname(),
    cpuModel: cpus[0]?.model?.trim() || 'unknown',
    cpuCores: cpus.length,
    totalRamMb,
    freeRamMb,
    gpus,
    totalVramMb,
    maxTotalVramMb,
    maxFreeVramMb
  };
}

let telemetryCache = { at: 0, data: null };

export async function collectMeshTelemetry({ includePeer = true, includePhones = true, forceRefresh = false } = {}) {
  if (!forceRefresh && telemetryCache.data && Date.now() - telemetryCache.at < 8000 && includePeer && includePhones) {
    return telemetryCache.data;
  }

  let cfg = null;
  try { cfg = loadDiBridgeConfig(); } catch {}

  const peerPromise = includePeer && cfg?.peerNode
    ? (async () => {
        const pyProbe = [
          'import json, os, platform, shutil, subprocess, ctypes',
          'class MEMSTAT(ctypes.Structure):',
          '  _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong), ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong), ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]',
          'm = MEMSTAT(); m.dwLength = ctypes.sizeof(MEMSTAT); ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))',
          'smi = shutil.which("nvidia-smi") or (r"C:\\Windows\\System32\\nvidia-smi.exe" if os.path.exists(r"C:\\Windows\\System32\\nvidia-smi.exe") else None)',
          'gpus = []',
          'if smi:',
          '  r = subprocess.run([smi, "--query-gpu=name,memory.total,memory.free,utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits"], capture_output=True, text=True)',
          '  for ln in r.stdout.strip().splitlines():',
          '    ps = [x.strip() for x in ln.split(",")]',
          '    if len(ps) >= 3: gpus.append({"name": ps[0], "vramTotalMb": int(float(ps[1] or 0)), "vramFreeMb": int(float(ps[2] or 0)), "utilPct": int(float(ps[3] or 0)) if len(ps)>3 and ps[3].isdigit() else 0, "tempC": int(float(ps[4] or 0)) if len(ps)>4 and ps[4].isdigit() else 0})',
          'print("PEER_TELE:" + json.dumps({"online": True, "hostname": platform.node(), "cpuCores": os.cpu_count() or 1, "totalRamMb": int(m.ullTotalPhys // (1024*1024)), "freeRamMb": int(m.ullAvailPhys // (1024*1024)), "gpus": gpus, "totalVramMb": sum(g["vramTotalMb"] for g in gpus), "maxTotalVramMb": max([g["vramTotalMb"] for g in gpus] or [0]), "maxFreeVramMb": max([g["vramFreeMb"] for g in gpus] or [0])}))'
        ].join('\n');
        const res = await callPeerMcp('dsh_exec', {
          workspace: 'mcp',
          executable: 'python',
          args: ['-B', '-c', pyProbe],
          syncWaitMs: 10000,
          timeoutMs: 12000
        }, 14000).catch((e) => ({ ok: false, error: e.message }));
        const rawTxt = res?.raw?.result?.content?.[0]?.text || '';
        if (res.ok && rawTxt.includes('PEER_TELE:')) {
          try {
            const outer = JSON.parse(rawTxt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]);
            const idx = (outer.stdout || '').indexOf('PEER_TELE:');
            if (idx >= 0) return JSON.parse(outer.stdout.slice(idx + 10).trim());
          } catch {}
        }
        return { online: false, hostname: cfg.peerNode.hostname, error: res.error || `HTTP ${res.status}` };
      })()
    : Promise.resolve(null);

  const phonesPromise = includePhones
    ? Promise.all([
        getLocalJson('http://127.0.0.1:8808/api/status', 3000),
        getLocalJson('http://127.0.0.1:8798/api/status', 3000)
      ]).then(([s22Res, noteRes]) => {
        const mapPhone = (r, fallbackModel) => {
          if (!r.ok || !r.data) return { presentOnHost: false, online: false, model: fallbackModel };
          const d = r.data;
          const tempC = Number(d.battery?.temperatureC ?? (d.battery?.temperature ? d.battery.temperature / 10 : 0));
          return {
            presentOnHost: true,
            online: Boolean(d.deviceOnline),
            model: d.model || fallbackModel,
            serial: d.serial || null,
            sdk: Number(d.sysinfo?.sdk || 0),
            androidRelease: d.sysinfo?.androidRelease || '',
            ramAvailableMb: Number(d.sysinfo?.ramAvailableMb || 0),
            batteryLevel: Number(d.battery?.level || 0),
            temperatureC: tempC,
            thermalSafe: tempC < 42.5
          };
        };
        return {
          s22: mapPhone(s22Res, 'SM-S908N'),
          note: mapPhone(noteRes, 'SM-N770F')
        };
      })
    : Promise.resolve({});

  const [selfNode, peerNode, phones] = await Promise.all([
    sampleLocalPcTelemetry(),
    peerPromise,
    phonesPromise
  ]);

  const result = {
    sampledAt: new Date().toISOString(),
    selfNode: { ...selfNode, hasLocalPhones: Boolean(phones?.s22?.online || phones?.note?.online) },
    peerNode,
    phones
  };
  if (includePeer && includePhones) {
    telemetryCache = { at: Date.now(), data: result };
  }
  return result;
}

export function selectBestNode(req = {}, telemetry = {}) {
  const prefer = String(req.prefer || 'auto').toLowerCase();
  const workload = String(req.workload || '').toLowerCase();
  const minVramMb = Number(req.minVramMb || 0);
  const minRamMb = Number(req.minRamMb || 0);
  const self = telemetry.selfNode || { online: true, cpuCores: 4, freeRamMb: 4096, maxTotalVramMb: 0, maxFreeVramMb: 0, hasLocalPhones: false };
  const peer = telemetry.peerNode || { online: false, cpuCores: 0, freeRamMb: 0, maxTotalVramMb: 0, maxFreeVramMb: 0 };

  if (prefer === 'local') return { targetNode: 'self', hostname: self.hostname, reason: 'explicit_local_preference' };
  if (prefer === 'peer') return peer.online ? { targetNode: 'peer', hostname: peer.hostname, reason: 'explicit_peer_preference' } : { targetNode: 'self', hostname: self.hostname, reason: 'peer_offline_fallback_to_self' };
  if (prefer === 'both_pcs') return { targetNode: peer.online ? 'both_pcs' : 'self', reason: 'parallel_dual_pc_fanout' };

  const isPhoneTask = prefer === 'adb' || prefer === 'both_phones' || /\b(adb|apk|android|logcat|uiautomator|s22|note10)\b/.test(workload);
  if (isPhoneTask) {
    const s22 = telemetry.phones?.s22;
    const note = telemetry.phones?.note;
    let recommendedPhone = 's22';
    if (s22?.online && note?.online) {
      const s22Score = (s22.thermalSafe ? 50 : 0) + s22.batteryLevel * 0.4 + (s22.ramAvailableMb / 200) - s22.temperatureC;
      const noteScore = (note.thermalSafe ? 50 : 0) + note.batteryLevel * 0.4 + (note.ramAvailableMb / 200) - note.temperatureC;
      recommendedPhone = prefer === 'both_phones' ? 'both' : (s22Score >= noteScore ? 's22' : 'note');
    } else if (note?.online && !s22?.online) {
      recommendedPhone = 'note';
    }
    const targetNode = self.hasLocalPhones || !peer.online ? 'self' : 'peer';
    return {
      targetNode,
      hostname: targetNode === 'self' ? self.hostname : peer.hostname,
      recommendedPhone,
      reason: `android_adb_affinity (phone=${recommendedPhone})`
    };
  }

  const isGpuTask = prefer === 'gpu' || minVramMb >= 2500 || /\b(gpu|cuda|vram|qwen|comfy|diffusion|blender|pytorch|onnx|render|llm|whisper)\b/.test(workload);
  if (isGpuTask && peer.online) {
    const selfTotal = self.maxTotalVramMb ?? self.totalVramMb ?? 0;
    const peerTotal = peer.maxTotalVramMb ?? peer.totalVramMb ?? 0;
    const selfFreeMeets = self.maxFreeVramMb >= Math.max(1, minVramMb);
    const peerFreeMeets = peer.maxFreeVramMb >= Math.max(1, minVramMb);
    if (peerFreeMeets && (!selfFreeMeets || peer.maxFreeVramMb > self.maxFreeVramMb * 1.25)) {
      return {
        targetNode: 'peer',
        hostname: peer.hostname,
        reason: `gpu_free_vram_advantage (${peer.hostname} free=${peer.maxFreeVramMb}MB/${peerTotal}MB vs ${self.hostname} ${self.maxFreeVramMb}MB/${selfTotal}MB)`
      };
    }
    // Even under transient GPU load, never send a job exceeding self hardware VRAM cap to self when peer hardware supports it
    const selfScore = self.maxFreeVramMb * 1.5 + selfTotal * 0.6;
    const peerScore = peer.maxFreeVramMb * 1.5 + peerTotal * 0.6;
    if ((minVramMb > selfTotal && peerTotal >= minVramMb) || peerScore > selfScore * 1.5) {
      const peerBusy = (peer.gpus || []).some((g) => (g.utilPct || 0) >= 80);
      return {
        targetNode: 'peer',
        hostname: peer.hostname,
        busyWarning: peerBusy,
        reason: `gpu_hardware_capacity_advantage (${peer.hostname} total=${peerTotal}MB free=${peer.maxFreeVramMb}MB vs ${self.hostname} total=${selfTotal}MB)`
      };
    }
  }

  const isHeavyCpuOrRam = prefer === 'cpu' || prefer === 'ram' || minRamMb > self.freeRamMb || /\b(compile|gradle|cargo|rust|pytest|benchmark|parallel|zip|video|encode)\b/.test(workload);
  if (isHeavyCpuOrRam && peer.online) {
    const selfScore = self.cpuCores * 12 + self.freeRamMb / 256;
    const peerScore = peer.cpuCores * 12 + peer.freeRamMb / 256;
    if (peerScore > selfScore * 1.4) {
      return {
        targetNode: 'peer',
        hostname: peer.hostname,
        reason: `cpu_ram_capacity_advantage (${peer.hostname} ${peer.cpuCores}c/${peer.freeRamMb}MB free vs ${self.hostname} ${self.cpuCores}c/${self.freeRamMb}MB free)`
      };
    }
  }

  return { targetNode: 'self', hostname: self.hostname, reason: 'low_latency_local_default' };
}

export async function dispatchMeshTask(req = {}, { localExec = null, localRoot = process.cwd(), telemetryOverride = null, peerCall = callPeerMcp } = {}) {
  const tele = telemetryOverride || await collectMeshTelemetry({ includePeer: true, includePhones: true });
  const action = String(req.action || 'exec').toLowerCase();

  if (action === 'apk_qa_matrix') {
    if (!req.apkPath) return { ok: false, error: 'apkPath is required for apk_qa_matrix' };
    const targets = req.prefer === 'both_phones' || !req.prefer || req.prefer === 'auto'
      ? ['s22', 'note'].filter((k) => tele.phones?.[k]?.online || !tele.selfNode.hasLocalPhones)
      : [selectBestNode({ ...req, prefer: 'adb' }, tele).recommendedPhone];
    const installOut = await streamToPhones({
      filePath: req.apkPath,
      targets: targets.length ? targets : ['s22', 'note'],
      action: 'stream-install',
      packageName: req.packageName || '',
      launch: Boolean(req.launch ?? Boolean(req.packageName))
    });
    return { ok: installOut.ok, action: 'apk_qa_matrix', targets, installOut };
  }

  if (action === 'dsh_ptc') {
    if (typeof req.program !== 'string' || !req.program.trim()) {
      return { ok: false, error: 'program is required for mesh dsh_ptc' };
    }
    const decision = selectBestNode(req, tele);
    const peerWorkspace = req.workspace === 'custom' ? 'mcp' : (req.workspace || 'mcp');
    const ptcArgs = {
      program: req.program,
      format: req.format || 'function-body',
      readOnly: req.readOnly ?? true,
      maxCalls: req.maxCalls ?? 64,
      timeoutMs: req.timeoutMs ?? 60000
    };
    const runLocalPtc = async () => {
      const { executeDshPtc } = await import('../infra/dsh-power.mjs');
      const { jailedPath } = await import('../../bridge.mjs');
      return executeDshPtc({ ...ptcArgs, root: localRoot, jailedPath });
    };
    const runPeerPtc = async () => {
      const res = await peerCall('dsh_ptc', { ...ptcArgs, workspace: peerWorkspace }, 90000);
      const txt = res?.raw?.result?.content?.[0]?.text || '';
      try { return JSON.parse(txt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]); }
      catch { return { ok: false, error: txt.slice(0, 500) || `HTTP ${res?.status}` }; }
    };
    if (decision.targetNode === 'both_pcs') {
      const [selfOut, peerOut] = await Promise.all([runLocalPtc(), runPeerPtc()]);
      return { ok: Boolean(selfOut?.ok && peerOut?.ok), action: 'dsh_ptc', decision, results: { self: selfOut, peer: peerOut } };
    }
    if (decision.targetNode === 'peer') {
      const peerOut = await runPeerPtc();
      return { ok: Boolean(peerOut?.ok), action: 'dsh_ptc', decision, output: peerOut };
    }
    const selfOut = await runLocalPtc();
    return { ok: Boolean(selfOut?.ok), action: 'dsh_ptc', decision, output: selfOut };
  }

  const decision = selectBestNode(req, tele);
  const peerWorkspace = req.workspace === 'custom' ? 'mcp' : (req.workspace || 'mcp');
  const execPayload = {
    workspace: req.workspace || 'mcp',
    executable: req.executable || 'node',
    args: Array.isArray(req.args) ? req.args : [],
    ...(req.cwd ? { cwd: req.cwd } : {}),
    syncWaitMs: 60000,
    timeoutMs: 120000
  };

  const stageFilesToPeer = async () => {
    const rawStage = Array.isArray(req.stageFiles) ? req.stageFiles : [];
    if (!rawStage.length || !localRoot) return { stagedCount: 0, skippedUnchanged: 0 };
    const toUpload = [];
    const stagedMeta = [];
    let skippedUnchanged = 0;
    const peerHostKey = String(tele?.peerNode?.hostname || 'peer');
    for (const rawRel of rawStage) {
      const rel = normalizeSafeMeshRel(rawRel);
      const absFile = assertSafeMeshLocalPath(localRoot, rel, { mustExist: true });
      const buf = fs.readFileSync(absFile);
      if (buf.length > 32 * 1024 * 1024) throw new Error(`Mesh stageFile exceeds 32 MiB limit: ${rel}`);
      const sha256 = createHash('sha256').update(buf).digest('hex');
      const cacheKey = `${peerHostKey}:${peerWorkspace}:${rel}`;
      const prev = peerStageHashes.get(cacheKey);
      if (prev && prev.sha256 === sha256 && prev.size === buf.length) {
        skippedUnchanged++;
        continue;
      }
      toUpload.push({ path: rel, content: buf.toString('base64'), encoding: 'base64' });
      stagedMeta.push({ cacheKey, sha256, size: buf.length });
    }
    if (toUpload.length > 0) {
      const stageRes = await peerCall('batch_action', {
        workspace: peerWorkspace,
        files: toUpload,
        syncToPeers: false
      }, 60000);
      if (!stageRes?.ok || stageRes?.raw?.result?.isError) {
        throw new Error(`Failed staging ${toUpload.length} file(s) to peer node`);
      }
      for (const m of stagedMeta) {
        if (peerStageHashes.size >= 1024) {
          const oldest = peerStageHashes.keys().next().value;
          peerStageHashes.delete(oldest);
        }
        peerStageHashes.set(m.cacheKey, { sha256: m.sha256, size: m.size });
      }
    }
    return { stagedCount: toUpload.length, skippedUnchanged };
  };

  const pullOutputsFromPeer = async () => {
    const rawPull = Array.isArray(req.pullOutputs) ? req.pullOutputs : [];
    if (!rawPull.length || !localRoot) return [];
    const pulled = [];
    for (const rawRel of rawPull) {
      const rel = normalizeSafeMeshRel(rawRel);
      const dst = assertSafeMeshLocalPath(localRoot, rel, { mustExist: false });
      const readRes = await peerCall('read_file', { workspace: peerWorkspace, path: rel }, 45000);
      if (!readRes?.ok || readRes?.raw?.result?.isError) continue;
      const blocks = readRes?.raw?.result?.content || [];
      const textBlock = blocks.find((b) => b.type === 'text' && typeof b.text === 'string');
      if (!textBlock) continue;
      const bodyTxt = textBlock.text.split('\n\n---\nFOLLOW_UP_REQUIRED')[0];
      let outBuf = null;
      try {
        const parsed = JSON.parse(bodyTxt);
        if (parsed && parsed.encoding === 'base64' && typeof (parsed.b64Data || parsed.data) === 'string') {
          outBuf = Buffer.from(parsed.b64Data || parsed.data, 'base64');
        }
      } catch {}
      if (!outBuf) outBuf = Buffer.from(bodyTxt, 'utf8');
      if (outBuf.length > 32 * 1024 * 1024) continue;
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const tmp = `${dst}.mesh-${Date.now()}.tmp`;
      fs.writeFileSync(tmp, outBuf);
      fs.renameSync(tmp, dst);
      pulled.push(rel);
    }
    return pulled;
  };

  const runSelf = () => withGpuAdmissionQueue('self', req, tele.selfNode, async () => {
    if (localExec) return localExec(execPayload);
    const r = await execFileAsync(execPayload.executable, execPayload.args, execPayload.timeoutMs);
    return { exitCode: r.ok ? 0 : 1, stdout: r.stdout, stderr: r.stderr, timedOut: false };
  });

  const runPeer = () => withGpuAdmissionQueue(`peer:${tele.peerNode?.hostname || 'peer'}`, req, tele.peerNode, async () => {
    const staging = await stageFilesToPeer();
    const res = await peerCall('dsh_exec', { ...execPayload, workspace: peerWorkspace }, 125000);
    const txt = res?.raw?.result?.content?.[0]?.text || '';
    let parsedOut;
    try { parsedOut = JSON.parse(txt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]); }
    catch { parsedOut = { ok: res.ok, status: res.status, raw: txt.slice(0, 2000) }; }
    const pulledOutputs = parsedOut?.exitCode === 0 ? await pullOutputsFromPeer() : [];
    return { ...parsedOut, staging, ...(pulledOutputs.length ? { pulledOutputs } : {}) };
  });

  if (decision.targetNode === 'both_pcs') {
    const [selfOut, peerOut] = await Promise.all([runSelf(), runPeer()]);
    return { ok: selfOut?.exitCode === 0 && peerOut?.exitCode === 0, decision, results: { self: selfOut, peer: peerOut } };
  }

  if (decision.targetNode === 'peer') {
    const peerOut = await runPeer();
    return { ok: peerOut?.exitCode === 0, decision, staging: peerOut?.staging, pulledOutputs: peerOut?.pulledOutputs, output: peerOut };
  }

  const selfOut = await runSelf();
  return { ok: selfOut?.exitCode === 0, decision, output: selfOut };
}

/**
 * Deterministic weighted LPT (longest-processing-time-first) shard planner.
 * files: string[] | { file, size }[]; nodes: { name, weight?, kind? }[].
 */
export function planTestShards(files = [], nodes = []) {
  const list = files
    .map((f) => (typeof f === 'string' ? { file: f, size: 1 } : { file: String(f.file), size: Math.max(1, Number(f.size) || 1) }))
    .sort((a, b) => b.size - a.size || a.file.localeCompare(b.file));
  const pool = (nodes.length ? nodes : [{ name: 'local', weight: 1, kind: 'local' }]).map((n) => ({
    node: n.name,
    kind: n.kind || 'local',
    weight: Math.max(0.1, Number(n.weight) || 1),
    files: [],
    load: 0
  }));
  for (const item of list) {
    let best = pool[0];
    let bestCost = (best.load + item.size) / best.weight;
    for (let i = 1; i < pool.length; i++) {
      const cost = (pool[i].load + item.size) / pool[i].weight;
      if (cost < bestCost) { best = pool[i]; bestCost = cost; }
    }
    best.files.push(item.file);
    best.load += item.size;
  }
  return pool.map(({ node, kind, files: f, load }) => ({ node, kind, files: f, load }));
}

/**
 * Runs planned shards in parallel. Peer shards that are unreachable (or throw) transparently rerun locally,
 * so a sleeping peer never fails or stalls verification.
 */
export async function runShardedTests({ files = [], nodes = [], runLocal, runPeer } = {}) {
  const started = Date.now();
  const shards = planTestShards(files, nodes).filter((s) => s.files.length > 0);
  let fallbackUsed = false;
  const settled = await Promise.all(shards.map(async (shard) => {
    let result;
    let ranOn = shard.node;
    if (shard.kind === 'peer' && typeof runPeer === 'function') {
      try { result = await runPeer(shard.files, shard); } catch (err) { result = { unreachable: true, error: String(err?.message || err) }; }
      if (result?.unreachable) {
        fallbackUsed = true;
        ranOn = `${shard.node}->local-fallback`;
        result = await runLocal(shard.files, shard);
      }
    } else {
      result = await runLocal(shard.files, shard);
    }
    return { node: shard.node, ranOn, files: shard.files, ...result };
  }));
  const passed = settled.reduce((n, r) => n + (Number(r.passed) || 0), 0);
  const failed = settled.reduce((n, r) => n + (Number(r.failed) || 0), 0);
  const ok = settled.every((r) => r.exitCode === 0) && failed === 0;
  return { ok, fallbackUsed, passed, failed, durationMs: Date.now() - started, shards: settled };
}

/** Parses `node --test` summary counters from stdout. */
export function parseNodeTestSummary(stdout = '') {
  const num = (re) => Number(String(stdout).match(re)?.[1] ?? 0);
  return { passed: num(/^\s*[ℹ#i]?\s*pass\s+(\d+)/m), failed: num(/^\s*[ℹ#i]?\s*fail\s+(\d+)/m) };
}

/** Parses `pytest` summary counters from stdout. */
export function parsePytestSummary(stdout = '') {
  const txt = String(stdout || '');
  const passed = Number(txt.match(/(\d+)\s+passed\b/i)?.[1] ?? 0);
  const failed = Number(txt.match(/(\d+)\s+(?:failed|error|errors)\b/i)?.[1] ?? 0);
  return { passed, failed };
}

let prewarmInFlight = false;
/** Non-blocking background pre-warm of peer mesh telemetry so shard routing avoids cold start. */
export function prewarmMeshPeer() {
  if (prewarmInFlight || (telemetryCache.data && Date.now() - telemetryCache.at < 15000)) return false;
  prewarmInFlight = true;
  void collectMeshTelemetry({ includePeer: true, includePhones: false })
    .catch(() => {})
    .finally(() => { prewarmInFlight = false; });
  return true;
}

/**
 * Milestone 31 Upgrade #4: Dual-PC Parallel Test Matrix (`NODE-PRIMARY` + `NODE-PEER-2`)
 * Shards `*.test.mjs` and/or `pytest` `.py` test suites across local + peer nodes using SHA-256 delta staging,
 * with automatic local fallback when the peer node is asleep or unreachable.
 */
export async function parallelTestMatrix({
  root = process.cwd(),
  testFiles = [],
  nodes = null,
  prefer = 'auto',
  runLocalNode,
  runPeerNode
} = {}) {
  let candidateFiles = Array.isArray(testFiles) && testFiles.length
    ? [...testFiles]
    : [...fs.readdirSync(root).filter((f) => f.endsWith('.test.mjs') || /^test_.*\.py$|_test\.py$/i.test(f)), ...(fs.existsSync(path.join(root, 'tests')) ? fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => 'tests/' + f) : [])].sort();
  if (!candidateFiles.length) {
    return { ok: true, fallbackUsed: false, passed: 0, failed: 0, durationMs: 0, shards: [] };
  }
  const sized = candidateFiles.map((f) => {
    if (typeof f === 'object' && f?.file) return f;
    let sz = 1;
    try { sz = fs.statSync(path.join(root, String(f))).size || 1; } catch {}
    return { file: String(f), size: sz };
  });

  let activeNodes = nodes;
  if (!Array.isArray(activeNodes) || !activeNodes.length) {
    const tele = await collectMeshTelemetry({ includePeer: prefer !== 'local', includePhones: false });
    const cores = (n) => Math.max(1, Number(n?.cpuCores || n?.cpuCount || n?.cores) || 1);
    activeNodes = [{ name: tele.selfNode?.hostname || 'local', weight: cores(tele.selfNode), kind: 'local' }];
    if (prefer !== 'local' && tele.peerNode?.hostname && tele.peerNode?.online !== false) {
      activeNodes.push({ name: tele.peerNode.hostname, weight: cores(tele.peerNode), kind: 'peer' });
    }
  }

  return runShardedTests({
    files: sized,
    nodes: activeNodes,
    runLocal: runLocalNode,
    runPeer: runPeerNode
  });
}
