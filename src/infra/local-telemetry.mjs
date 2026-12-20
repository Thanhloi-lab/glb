/**
 * local-telemetry.mjs — Single-PC Local CPU/RAM/GPU Telemetry & GPU Admission Queue
 * Extracted from legacy mesh-scheduler.mjs to keep single-PC execution completely
 * decoupled from Multi-PC diBridge peer logic.
 */

import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';

const gpuAdmissionState = new Map(); // nodeKey -> { activeCount, reservedVramMb, waiters: [] }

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

export async function collectLocalTelemetry() {
  const selfNode = await sampleLocalPcTelemetry();
  return {
    capturedAt: new Date().toISOString(),
    selfNode,
    peerNode: null,
    phones: {}
  };
}
