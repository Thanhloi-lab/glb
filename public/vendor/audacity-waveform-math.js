/**
 * audacity-waveform-math.js — Pure Deterministic Audio Timeline, Peak+RMS & Zero-Crossing Math
 * Modeled on Audacity 3.7.7 (ProjectSelectionManager, Viewport::ZoomAboutSelection, SnapManager).
 */
(function (root) {
  'use strict';

  function formatTimecodeMs(sec, forceHours) {
    const s = Math.max(0, Number(sec) || 0);
    const totalMs = Math.round(s * 1000);
    const hrs = Math.floor(totalMs / 3600000);
    const mins = Math.floor((totalMs % 3600000) / 60000);
    const wholeSec = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    const mm = String(mins).padStart(2, '0');
    const ss = String(wholeSec).padStart(2, '0');
    const mmm = String(ms).padStart(3, '0');
    return (forceHours || hrs > 0) ? (String(hrs).padStart(2, '0') + ':' + mm + ':' + ss + '.' + mmm) : (mm + ':' + ss + '.' + mmm);
  }

  function parseTimecodeMs(input) {
    if (typeof input === 'number') return Number.isFinite(input) ? Math.max(0, Number(input.toFixed(3))) : null;
    const str = String(input ?? '').trim();
    if (!str) return null;
    if (/^\d+(?:\.\d+)?s?$/i.test(str)) {
      const v = Number(str.replace(/s$/i, ''));
      return Number.isFinite(v) ? Math.max(0, Number(v.toFixed(3))) : null;
    }
    const parts = str.split(':');
    if (parts.length === 2 || parts.length === 3) {
      const nums = parts.map(Number);
      if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
      const sec = parts.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
      return Math.max(0, Number(sec.toFixed(3)));
    }
    return null;
  }

  function computePeakRmsEnvelope(pcm, requestedBins) {
    const len = pcm ? pcm.length : 0;
    const bins = Math.max(1, Math.min(len || 1, Math.floor(Number(requestedBins) || 2048)));
    const min = new Float32Array(bins);
    const max = new Float32Array(bins);
    const rms = new Float32Array(bins);
    if (!len) return { bins, min, max, rms };
    for (let b = 0; b < bins; b++) {
      const s0 = Math.floor((b / bins) * len);
      const s1 = Math.max(s0 + 1, Math.min(len, Math.floor(((b + 1) / bins) * len)));
      let mn = 1, mx = -1, sumSq = 0;
      for (let i = s0; i < s1; i++) {
        const v = pcm[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
        sumSq += v * v;
      }
      min[b] = mn;
      max[b] = mx;
      rms[b] = Math.sqrt(sumSq / Math.max(1, s1 - s0));
    }
    return { bins, min, max, rms };
  }

  function findNearestZeroCrossing(pcm, sampleRate, targetSec, maxWindowSec) {
    const sr = Number(sampleRate) || 0;
    if (!pcm || !pcm.length || sr <= 0) return Math.max(0, Number((Number(targetSec) || 0).toFixed(3)));
    const winSamples = Math.max(2, Math.round((Number(maxWindowSec) || 0.015) * sr));
    const center = Math.max(0, Math.min(pcm.length - 1, Math.round((Number(targetSec) || 0) * sr)));
    const lo = Math.max(0, center - winSamples);
    const hi = Math.min(pcm.length - 2, center + winSamples);
    let bestIdx = center, bestScore = Math.abs(pcm[center]) + 10;
    for (let i = lo; i <= hi; i++) {
      const a = pcm[i], b = pcm[i + 1];
      if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) {
        const idx = Math.abs(a) <= Math.abs(b) ? i : i + 1;
        const score = (Math.abs(idx - center) / winSamples) * 0.25 + Math.abs(pcm[idx]) * 0.1 + (a <= 0 && b >= 0 ? -0.05 : 0);
        if (score < bestScore) { bestScore = score; bestIdx = idx; }
      }
    }
    return Math.max(0, Number((bestIdx / sr).toFixed(4)));
  }

  function chooseRulerStep(spanSec, widthPx) {
    const targetMajorCount = Math.max(3, Math.floor((Number(widthPx) || 760) / 96));
    const steps = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
    let major = steps[steps.length - 1];
    for (let i = 0; i < steps.length; i++) {
      if (spanSec / steps[i] <= targetMajorCount) { major = steps[i]; break; }
    }
    return { majorStep: major, minorStep: Math.max(0.0005, major >= 10 ? major / 5 : major / 4) };
  }

  function getMaxZoom(durationSec) {
    const d = Math.max(0.05, Number(durationSec) || 1);
    return Math.max(256, Math.min(25000, Math.ceil(d / 0.015)));
  }

  function clampViewport(viewStartSec, zoom, durationSec) {
    const dur = Math.max(0.02, Number(durationSec) || 1);
    const z = Math.max(1, Math.min(getMaxZoom(dur), Number(zoom) || 1));
    const span = dur / z;
    const clampedStart = Math.max(0, Math.min(Math.max(0, dur - span), Number(viewStartSec) || 0));
    return { zoom: z, viewStartSec: clampedStart, spanSec: span };
  }

  function computeZoomToRange(startSec, endSec, durationSec, padRatio) {
    const dur = Math.max(0.02, Number(durationSec) || 1);
    const a = Math.max(0, Math.min(dur, Number(startSec) || 0));
    const b = Math.max(0, Math.min(dur, Number(endSec) || 0));
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const rawSpan = Math.max(0.015, hi - lo);
    const pad = rawSpan * (typeof padRatio === 'number' ? padRatio : 0.06);
    const targetSpan = Math.min(dur, rawSpan + pad * 2);
    return clampViewport(lo - pad, dur / targetSpan, dur);
  }

  function computeFocalZoom(viewStartSec, currentZoom, nextZoom, focalSec, durationSec) {
    const dur = Math.max(0.02, Number(durationSec) || 1);
    const cur = clampViewport(viewStartSec, currentZoom, dur);
    const focal = Math.max(0, Math.min(dur, Number(focalSec) || 0));
    const rel = cur.spanSec > 0 ? Math.max(0, Math.min(1, (focal - cur.viewStartSec) / cur.spanSec)) : 0.5;
    const z = Math.max(1, Math.min(getMaxZoom(dur), Number(nextZoom) || 1));
    return clampViewport(focal - rel * (dur / z), z, dur);
  }

  root.MCPAudacityMath = {
    formatTimecodeMs, parseTimecodeMs, computePeakRmsEnvelope, findNearestZeroCrossing,
    chooseRulerStep, getMaxZoom, clampViewport, computeZoomToRange, computeFocalZoom
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
