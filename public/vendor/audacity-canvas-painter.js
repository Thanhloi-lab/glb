/**
 * audacity-canvas-painter.js — HiDPI Canvas Painters for Overview Minimap, Top Selector Bar & Waveform
 * Separated rendering layer for Audacity 3.7.7 AdornedRulerPanel + Two-Tone Peak/RMS + Sample-Dot Stems.
 */
(function (root) {
  'use strict';

  function fitHiDpi(cv) {
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const w = Math.max(40, cv.clientWidth || Number(cv.getAttribute('width')) || 720);
    const h = Math.max(20, cv.clientHeight || Number(cv.getAttribute('height')) || 80);
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function drawOverviewMinimap(cv, state, d, sp, markers, playSec) {
    if (!cv) return;
    const { ctx, w, h } = fitHiDpi(cv), mid = h * 0.5;
    ctx.fillStyle = '#070f1e'; ctx.fillRect(0, 0, w, h);
    if (state.env && state.env.bins > 0) {
      ctx.fillStyle = '#334155';
      for (let x = 0; x < w; x++) {
        const b = Math.min(state.env.bins - 1, Math.floor((x / w) * state.env.bins));
        const y0 = mid - state.env.max[b] * (h * 0.44), y1 = mid - state.env.min[b] * (h * 0.44);
        ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    }
    if (state.selStart !== null && state.selEnd !== null && state.selEnd > state.selStart + 0.002) {
      const sx0 = (state.selStart / d) * w, sx1 = (state.selEnd / d) * w;
      ctx.fillStyle = 'rgba(250,204,21,0.3)'; ctx.fillRect(sx0, 0, Math.max(2, sx1 - sx0), h);
    }
    markers.forEach((m) => { ctx.fillStyle = '#f59e0b'; ctx.fillRect(((m.startSec || 0) / d) * w - 0.5, 0, 1.5, h); });
    const lx = (state.viewStartSec / d) * w, lw = Math.max(8, (sp / d) * w);
    ctx.fillStyle = 'rgba(56,189,248,0.16)'; ctx.fillRect(lx, 1, lw, h - 2);
    ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.5; ctx.strokeRect(lx + 0.5, 1, Math.max(4, lw - 1), h - 2);
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(lx, 3, 3, h - 6); ctx.fillRect(Math.min(w - 3, lx + lw - 3), 3, 3, h - 6);
    ctx.fillStyle = '#ffffff'; ctx.fillRect((playSec / d) * w - 0.5, 0, 1.5, h);
  }

  function drawTopSelectorBar(cv, M, state, d, sp, playSec) {
    if (!cv) return;
    const { ctx, w, h } = fitHiDpi(cv);
    const v0 = state.viewStartSec, scrubH = Math.round(h * 0.46), selY = scrubH;
    ctx.fillStyle = '#0f1b31'; ctx.fillRect(0, 0, w, scrubH);
    ctx.fillStyle = '#162544'; ctx.fillRect(0, selY, w, h - selY);
    ctx.fillStyle = 'rgba(148,163,184,0.28)'; ctx.fillRect(0, scrubH - 1, w, 1); ctx.fillRect(0, h - 1, w, 1);

    const { majorStep, minorStep } = M.chooseRulerStep(sp, w);
    ctx.fillStyle = 'rgba(148,163,184,0.32)';
    for (let t = Math.floor(v0 / minorStep) * minorStep; t <= v0 + sp + minorStep; t += minorStep) {
      if (t >= 0 && t <= d) ctx.fillRect(((t - v0) / sp) * w, scrubH - 4, 1, 4);
    }
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Consolas, monospace';
    for (let t = Math.floor(v0 / majorStep) * majorStep; t <= v0 + sp + majorStep; t += majorStep) {
      if (t < -1e-6 || t > d + 1e-6) continue;
      const x = ((t - v0) / sp) * w;
      ctx.fillStyle = '#94a3b8'; ctx.fillRect(x, scrubH - 7, 1, 7);
      ctx.fillStyle = '#f1f5f9';
      const lbl = majorStep < 1 ? M.formatTimecodeMs(Math.max(0, t)) : M.formatTimecodeMs(Math.max(0, t)).slice(0, 5);
      if (x + 56 < w) ctx.fillText(lbl, x + 4, 12);
    }

    if (state.selStart !== null && state.selEnd !== null && state.selEnd > state.selStart + 0.001) {
      const sx0 = ((state.selStart - v0) / sp) * w, sx1 = ((state.selEnd - v0) / sp) * w;
      const cl0 = Math.max(-8, sx0), cl1 = Math.min(w + 8, sx1), bw = Math.max(4, cl1 - cl0);
      ctx.fillStyle = 'rgba(56,189,248,0.34)'; ctx.fillRect(cl0, selY + 2, bw, h - selY - 4);
      ctx.strokeStyle = '#7dd3fc'; ctx.strokeRect(cl0 + 0.5, selY + 2.5, Math.max(2, bw - 1), h - selY - 5);
      [sx0, sx1].forEach((hx) => {
        if (hx >= -4 && hx <= w + 4) {
          ctx.fillStyle = '#ffffff'; ctx.fillRect(hx - 3, selY + 1, 6, h - selY - 2);
          ctx.fillStyle = '#0f172a'; ctx.fillRect(hx - 1, selY + 5, 2, h - selY - 10);
        }
      });
      const dt = state.selEnd - state.selStart;
      const tag = M.formatTimecodeMs(state.selStart) + ' → ' + M.formatTimecodeMs(state.selEnd) + ' (Δ ' + (dt < 1 ? Math.round(dt * 1000) + 'ms' : dt.toFixed(3) + 's') + ')';
      if (bw > 175) { ctx.fillStyle = '#ffffff'; ctx.font = '700 10.5px ui-monospace, Consolas, monospace'; ctx.fillText(tag, Math.max(6, cl0 + 9), h - 6); }
    } else {
      ctx.fillStyle = '#cbd5e1'; ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText('SELECTOR BAR — Drag here to select [Start..End] • Drag [ ] handles to trim • Double-click selection to enlarge', 8, h - 6);
    }

    if (playSec >= v0 && playSec <= v0 + sp) {
      const px = ((playSec - v0) / sp) * w;
      ctx.fillStyle = '#22c55e';
      ctx.beginPath(); ctx.moveTo(px - 5, 1); ctx.lineTo(px + 5, 1); ctx.lineTo(px, scrubH - 1); ctx.closePath(); ctx.fill();
    }
  }

  function drawEnlargeableWaveform(cv, state, d, sp, markers, playSec) {
    if (!cv) return;
    const { ctx, w, h } = fitHiDpi(cv);
    const v0 = state.viewStartSec, v1 = v0 + sp, mid = h * 0.5, amp = h * 0.45;
    ctx.fillStyle = '#081121'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(148,163,184,0.22)'; ctx.fillRect(0, mid, w, 1);

    if (state.selStart !== null && state.selEnd !== null && state.selEnd > state.selStart + 0.001) {
      const sx0 = ((state.selStart - v0) / sp) * w, sx1 = ((state.selEnd - v0) / sp) * w;
      ctx.fillStyle = 'rgba(56,189,248,0.18)'; ctx.fillRect(sx0, 0, Math.max(2, sx1 - sx0), h);
      ctx.fillStyle = '#7dd3fc'; ctx.fillRect(sx0 - 0.5, 0, 1.5, h); ctx.fillRect(sx1 - 0.5, 0, 1.5, h);
    }
    if (state.rawPcm && state.sampleRate > 0 && (sp * state.sampleRate) / w <= 600) {
      const spp = (sp * state.sampleRate) / w;
      if (spp <= 3.0) {
        ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.5; ctx.beginPath();
        const s0 = Math.max(0, Math.floor(v0 * state.sampleRate)), s1 = Math.min(state.rawPcm.length - 1, Math.ceil(v1 * state.sampleRate));
        for (let i = s0; i <= s1; i++) {
          const x = ((i / state.sampleRate - v0) / sp) * w, y = mid - state.rawPcm[i] * amp;
          if (i === s0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        if (spp <= 1.5) {
          ctx.fillStyle = '#f8fafc';
          for (let i = s0; i <= s1; i++) ctx.fillRect(((i / state.sampleRate - v0) / sp) * w - 2, mid - state.rawPcm[i] * amp - 2, 4, 4);
        }
      } else {
        for (let x = 0; x < w; x++) {
          const t0 = v0 + (x / w) * sp, t1 = v0 + ((x + 1) / w) * sp;
          if (t1 < 0 || t0 > d) continue;
          const s0 = Math.max(0, Math.floor(t0 * state.sampleRate)), s1 = Math.max(s0 + 1, Math.min(state.rawPcm.length, Math.ceil(t1 * state.sampleRate)));
          let mn = 1, mx = -1, sq = 0;
          for (let i = s0; i < s1; i++) { const v = state.rawPcm[i]; if (v < mn) mn = v; if (v > mx) mx = v; sq += v * v; }
          const r = Math.sqrt(sq / Math.max(1, s1 - s0));
          ctx.fillStyle = '#2563eb'; ctx.fillRect(x, mid - mx * amp, 1, Math.max(1.2, (mx - mn) * amp));
          ctx.fillStyle = '#7dd3fc'; ctx.fillRect(x, mid - r * amp, 1, Math.max(1, r * 2 * amp));
        }
      }
    } else if (state.env && state.env.bins > 0) {
      for (let x = 0; x < w; x++) {
        const t0 = v0 + (x / w) * sp;
        if (t0 < 0 || t0 > d) continue;
        const b = Math.min(state.env.bins - 1, Math.max(0, Math.floor((t0 / d) * state.env.bins)));
        ctx.fillStyle = '#2563eb'; ctx.fillRect(x, mid - state.env.max[b] * amp, 1, Math.max(1.2, (state.env.max[b] - state.env.min[b]) * amp));
        ctx.fillStyle = '#7dd3fc'; ctx.fillRect(x, mid - state.env.rms[b] * amp, 1, Math.max(1, state.env.rms[b] * 2 * amp));
      }
    }
    markers.forEach((m, i) => {
      const mx0 = ((m.startSec - v0) / sp) * w, hasR = m.endSec != null && m.endSec > m.startSec + 0.002, mx1 = hasR ? ((m.endSec - v0) / sp) * w : mx0;
      if (mx1 < -20 || mx0 > w + 20) return;
      if (hasR) { ctx.fillStyle = 'rgba(251,191,36,0.18)'; ctx.fillRect(mx0, 0, Math.max(2, mx1 - mx0), h); }
      ctx.fillStyle = '#fbbf24'; ctx.fillRect(mx0 - 1, 0, 2, h);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(Math.max(2, Math.min(w - 28, mx0 + 2)), 4 + (i % 3) * 16, 24, 14);
      ctx.fillStyle = '#000000'; ctx.font = '700 10px Consolas, monospace'; ctx.fillText('#' + (i + 1), Math.max(5, Math.min(w - 25, mx0 + 5)), 14 + (i % 3) * 16);
    });
    if (state.lensPreview) {
      const lx0 = ((state.lensPreview.a - v0) / sp) * w, lx1 = ((state.lensPreview.b - v0) / sp) * w;
      ctx.fillStyle = 'rgba(16,185,129,0.24)'; ctx.fillRect(Math.min(lx0, lx1), 0, Math.abs(lx1 - lx0), h);
      ctx.strokeStyle = '#34d399'; ctx.lineWidth = 1.5; ctx.strokeRect(Math.min(lx0, lx1), 1, Math.max(2, Math.abs(lx1 - lx0)), h - 2);
    }
    if (playSec >= v0 && playSec <= v1) { ctx.fillStyle = '#ffffff'; ctx.fillRect(((playSec - v0) / sp) * w - 1, 0, 2, h); }
  }

  root.MCPAudacityPainter = { fitHiDpi, drawOverviewMinimap, drawTopSelectorBar, drawEnlargeableWaveform };
})(typeof globalThis !== 'undefined' ? globalThis : window);
