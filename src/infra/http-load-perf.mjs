/**
 * http-load-perf.mjs — Concurrent Virtual-User HTTP Load Runner & Socket-Phase Timing
 * Adapted from h3ma209/Blitz (src/core/perf_runner.rs & src/core/request.rs: TimingBreakdown).
 * Restricted by default to loopback and Tailnet (*.ts.net) origins to prevent SSRF.
 */

import http from 'node:http';
import https from 'node:https';

export function isAllowedPerfTarget(urlStr, { allowExternal = false } = {}) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (allowExternal) return true;
    const h = u.hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]' || h.endsWith('.ts.net');
  } catch {
    return false;
  }
}

export function compactResponseForDisk(view, { maxBodyBytes = 16384 } = {}) {
  if (!view || typeof view !== 'object') return view;
  const rawBody = typeof view.body === 'string' ? view.body : '';
  const byteLen = Buffer.byteLength(rawBody, 'utf8');
  if (byteLen <= maxBodyBytes) {
    return { ...view, truncated: false, originalBytes: byteLen };
  }
  const sliced = Buffer.from(rawBody, 'utf8').subarray(0, maxBodyBytes).toString('utf8');
  return { ...view, body: sliced, truncated: true, originalBytes: byteLen };
}

function percentile(sortedVals, pct) {
  if (!sortedVals.length) return 0;
  const idx = Math.min(sortedVals.length - 1, Math.max(0, Math.ceil((pct / 100) * sortedVals.length) - 1));
  return Number(sortedVals[idx].toFixed(2));
}

export function measureHttpRequestPhases(
  urlStr,
  { method = 'GET', headers = {}, body = null, timeoutMs = 5000, agent = undefined, signal = null, allowExternal = false } = {}
) {
  if (!isAllowedPerfTarget(urlStr, { allowExternal })) {
    return Promise.reject(new Error(`Target blocked by loopback/Tailnet perf policy: ${urlStr}`));
  }
  const parsed = new URL(urlStr);
  const mod = parsed.protocol === 'https:' ? https : http;
  const bodyBuf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')) : null;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Aborted'));
    const tStart = performance.now();
    let tSocket = tStart;
    let tDns = null;
    let tTcp = null;
    let tTls = null;
    let tFirstByte = null;
    let settled = false;

    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      reject(err);
    };

    const req = mod.request(
      parsed,
      {
        method,
        agent,
        timeout: timeoutMs,
        headers: bodyBuf ? { 'Content-Length': bodyBuf.length, ...headers } : headers
      },
      (res) => {
        tFirstByte = performance.now();
        let bytes = 0;
        res.on('data', (c) => { bytes += c.length; });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          const tEnd = performance.now();
          const dnsBase = tDns ?? tSocket;
          const tcpBase = tTcp ?? dnsBase;
          const tlsBase = parsed.protocol === 'https:' ? (tTls ?? tcpBase) : tcpBase;
          resolve({
            status: res.statusCode || 0,
            bytes,
            timing: {
              dnsMs: Number(Math.max(0, dnsBase - tSocket).toFixed(2)),
              tcpMs: Number(Math.max(0, tcpBase - dnsBase).toFixed(2)),
              tlsMs: Number(Math.max(0, tlsBase - tcpBase).toFixed(2)),
              ttfbMs: Number(Math.max(0, tFirstByte - tlsBase).toFixed(2)),
              transferMs: Number(Math.max(0, tEnd - tFirstByte).toFixed(2)),
              totalMs: Number(Math.max(0, tEnd - tStart).toFixed(2))
            }
          });
        });
      }
    );

    const onAbort = () => req.destroy(new Error('Aborted'));
    signal?.addEventListener('abort', onAbort, { once: true });

    req.on('socket', (sock) => {
      tSocket = performance.now();
      sock.once('lookup', () => { tDns = performance.now(); });
      sock.once('connect', () => { tTcp = performance.now(); });
      sock.once('secureConnect', () => { tTls = performance.now(); });
    });
    req.on('timeout', () => req.destroy(new Error('Request timed out')));
    req.on('error', finishErr);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

export async function runHttpLoadPerf({
  url,
  method = 'GET',
  headers = {},
  body = null,
  vus = 4,
  durationSecs = 2,
  maxRequests = 0,
  timeoutMs = 5000,
  signal = null,
  allowExternal = false
} = {}) {
  if (!isAllowedPerfTarget(url, { allowExternal })) {
    throw new Error(`Target blocked by loopback/Tailnet perf policy: ${url}`);
  }
  const concurrency = Math.min(64, Math.max(1, Math.floor(Number(vus) || 1)));
  const maxDurationMs = Math.min(60000, Math.max(100, Number(durationSecs) * 1000));
  const parsed = new URL(url);
  const AgentCtor = parsed.protocol === 'https:' ? https.Agent : http.Agent;
  const agent = new AgentCtor({ keepAlive: true, maxSockets: concurrency });

  const latencies = [];
  const statusBuckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 };
  const phaseSums = { dnsMs: 0, tcpMs: 0, tlsMs: 0, ttfbMs: 0, transferMs: 0 };
  let totalRequests = 0;
  let errors = 0;
  const startedAt = performance.now();
  const deadline = startedAt + maxDurationMs;

  async function worker() {
    while (!signal?.aborted && performance.now() < deadline) {
      if (maxRequests > 0 && totalRequests >= maxRequests) break;
      totalRequests++;
      try {
        const res = await measureHttpRequestPhases(url, { method, headers, body, timeoutMs, agent, signal, allowExternal });
        latencies.push(res.timing.totalMs);
        phaseSums.dnsMs += res.timing.dnsMs;
        phaseSums.tcpMs += res.timing.tcpMs;
        phaseSums.tlsMs += res.timing.tlsMs;
        phaseSums.ttfbMs += res.timing.ttfbMs;
        phaseSums.transferMs += res.timing.transferMs;
        const bucket = `${Math.floor(res.status / 100)}xx`;
        if (bucket in statusBuckets) statusBuckets[bucket]++;
        if (res.status >= 500 || res.status === 0) errors++;
      } catch (err) {
        if (signal?.aborted && String(err?.message).includes('Aborted')) break;
        errors++;
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  } finally {
    agent.destroy();
  }

  const elapsedMs = Math.max(1, performance.now() - startedAt);
  latencies.sort((a, b) => a - b);
  const completed = latencies.length || 1;
  const sumLat = latencies.reduce((acc, v) => acc + v, 0);

  return {
    url,
    method,
    vus: concurrency,
    cancelled: Boolean(signal?.aborted),
    durationMs: Number(elapsedMs.toFixed(2)),
    totalRequests,
    completedRequests: latencies.length,
    errors,
    errorRate: totalRequests ? Number(((errors / totalRequests) * 100).toFixed(2)) : 0,
    rps: Number(((latencies.length / elapsedMs) * 1000).toFixed(2)),
    avgLatencyMs: latencies.length ? Number((sumLat / latencies.length).toFixed(2)) : 0,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    p99LatencyMs: percentile(latencies, 99),
    statusBuckets,
    avgPhases: {
      dnsMs: Number((phaseSums.dnsMs / completed).toFixed(2)),
      tcpMs: Number((phaseSums.tcpMs / completed).toFixed(2)),
      tlsMs: Number((phaseSums.tlsMs / completed).toFixed(2)),
      ttfbMs: Number((phaseSums.ttfbMs / completed).toFixed(2)),
      transferMs: Number((phaseSums.transferMs / completed).toFixed(2))
    }
  };
}
