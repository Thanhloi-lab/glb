/**
 * event-loop-monitor.mjs — Event-loop lag percentiles + stall detector.
 * Distinguishes "main thread blocked" from "network down" so stability regressions surface immediately.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

export function createEventLoopMonitor({
  stallThresholdMs = 500,
  tickMs = 250,
  windowMs = 30_000,
  recentWindowMs = 60_000,
  onStall = null,
  now = Date.now
} = {}) {
  const hist = monitorEventLoopDelay({ resolution: 10 });
  let timer = null;
  let last = 0;
  let windowStart = 0;
  let stalls = 0;
  let lastStallMs = 0;
  let lastStallAt = null;
  let observedMaxMs = 0;
  const stallTimes = [];

  const ms = (ns) => (Number.isFinite(ns) && ns > 0 && ns < 1e15 ? Math.round(ns / 1e4) / 100 : 0);
  const pruneRecent = (t = now()) => {
    while (stallTimes.length > 0 && (t - stallTimes[0] > recentWindowMs || stallTimes.length > 512)) {
      stallTimes.shift();
    }
  };

  return {
    start() {
      if (timer) return;
      hist.enable();
      last = windowStart = now();
      timer = setInterval(() => {
        const t = now();
        const drift = t - last - tickMs;
        last = t;
        if (drift > observedMaxMs) observedMaxMs = drift;
        if (drift >= stallThresholdMs) {
          stalls++;
          stallTimes.push(t);
          lastStallMs = drift;
          lastStallAt = new Date(t).toISOString();
          try { onStall?.({ driftMs: drift, at: t }); } catch { /* never let telemetry crash the server */ }
        }
        pruneRecent(t);
        if (t - windowStart >= windowMs) {
          hist.reset();
          observedMaxMs = 0;
          windowStart = t;
        }
      }, tickMs);
      timer.unref?.();
    },
    stop() {
      clearInterval(timer);
      timer = null;
      try { hist.disable(); } catch { /* already disabled */ }
    },
    reset() {
      const clearedStalls = stalls;
      stalls = 0;
      stallTimes.length = 0;
      lastStallMs = 0;
      lastStallAt = null;
      observedMaxMs = 0;
      windowStart = now();
      try { hist.reset(); } catch { /* ignore if not enabled */ }
      return { clearedStalls };
    },
    snapshot() {
      pruneRecent(now());
      return {
        p50Ms: ms(hist.percentile(50)),
        p99Ms: ms(hist.percentile(99)),
        maxMs: Math.max(ms(hist.max), Math.round(Math.max(0, observedMaxMs))),
        stalls,
        recentStalls: stallTimes.length,
        lastStallMs: Math.round(lastStallMs),
        lastStallAt
      };
    }
  };
}
