/**
 * audacity-selector-bar.js — Interactive Pointer, Handle & Viewport Zoom Controller
 * Connects Overview Minimap brackets, Top Selector Bar [ ] handles, Scrub lane & Area Enlarge Lens.
 */
(function (root) {
  'use strict';

  function createAudacityStreamController(opts) {
    const M = opts.math || root.MCPAudacityMath;
    const P = opts.painter || root.MCPAudacityPainter;
    const audioEl = opts.audioEl;
    const minimapCv = opts.minimapCanvas || null;
    const selectorCv = opts.selectorCanvas;
    const waveCv = opts.waveCanvas;
    const getMarkers = opts.getMarkers || (() => []);
    const onChange = opts.onStateChange || (() => {});

    const state = {
      durationSec: 0, sampleRate: 0, rawPcm: null, env: null,
      zoom: 1, viewStartSec: 0, selStart: null, selEnd: null,
      snapZero: false, areaZoomMode: false, loopSelection: false,
      hoverSec: null, lensPreview: null, stopAtSec: null
    };

    const dur = () => Math.max(0.05, state.durationSec || (audioEl && isFinite(audioEl.duration) ? audioEl.duration : 1));
    const span = () => M.clampViewport(state.viewStartSec, state.zoom, dur()).spanSec;
    const snapT = (sec) => (state.snapZero && state.rawPcm && state.sampleRate > 0)
      ? M.findNearestZeroCrossing(state.rawPcm, state.sampleRate, sec, 0.015)
      : Math.max(0, Math.min(dur(), Number(sec.toFixed(3))));
    const focalDefault = () => (state.selStart !== null && state.selEnd !== null && state.selEnd > state.selStart + 0.002)
      ? (state.selStart + state.selEnd) * 0.5
      : ((audioEl && audioEl.currentTime) || state.viewStartSec + span() * 0.5);

    function syncAndDraw() {
      const d = dur(), vp = M.clampViewport(state.viewStartSec, state.zoom, d);
      state.zoom = vp.zoom; state.viewStartSec = vp.viewStartSec;
      const playSec = (audioEl && audioEl.currentTime) || 0, mk = getMarkers();
      P.drawOverviewMinimap(minimapCv, state, d, vp.spanSec, mk, playSec);
      P.drawTopSelectorBar(selectorCv, M, state, d, vp.spanSec, playSec);
      P.drawEnlargeableWaveform(waveCv, state, d, vp.spanSec, mk, playSec);
      onChange({ ...state, spanSec: vp.spanSec, durationSec: d });
    }

    const xToSec = (cv, clientX) => {
      const r = cv.getBoundingClientRect();
      return Math.max(0, Math.min(dur(), state.viewStartSec + Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width))) * span()));
    };

    function hitSelectionZone(cv, clientX) {
      if (state.selStart === null || state.selEnd === null || state.selEnd <= state.selStart + 0.001) return 'new';
      const r = cv.getBoundingClientRect(), sp = span();
      const px = clientX - r.left, sx0 = ((state.selStart - state.viewStartSec) / sp) * r.width, sx1 = ((state.selEnd - state.viewStartSec) / sp) * r.width;
      if (Math.abs(px - sx0) <= 8) return 'left';
      if (Math.abs(px - sx1) <= 8) return 'right';
      return (px > sx0 + 8 && px < sx1 - 8) ? 'slide' : 'new';
    }

    let drag = null;
    if (selectorCv) {
      selectorCv.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        selectorCv.setPointerCapture?.(ev.pointerId);
        const r = selectorCv.getBoundingClientRect(), y = ev.clientY - r.top, t = xToSec(selectorCv, ev.clientX);
        if (y < r.height * 0.46) { drag = { kind: 'scrub', cv: selectorCv }; if (audioEl) audioEl.currentTime = t; syncAndDraw(); return; }
        drag = { kind: hitSelectionZone(selectorCv, ev.clientX), cv: selectorCv, anchorT: t, origStart: state.selStart, origEnd: state.selEnd, startX: ev.clientX };
      });
      selectorCv.addEventListener('dblclick', () => { controller.zoomToSelection(); });
    }

    if (waveCv) {
      waveCv.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        waveCv.setPointerCapture?.(ev.pointerId);
        const t = xToSec(waveCv, ev.clientX);
        if (state.areaZoomMode || ev.shiftKey) { drag = { kind: 'lens', cv: waveCv, anchorT: t, startX: ev.clientX }; return; }
        const z = hitSelectionZone(waveCv, ev.clientX);
        drag = { kind: z === 'slide' ? 'new' : z, cv: waveCv, anchorT: t, origStart: state.selStart, origEnd: state.selEnd, startX: ev.clientX, moved: false };
      });
      waveCv.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const next = M.computeFocalZoom(state.viewStartSec, state.zoom, state.zoom * (ev.deltaY < 0 ? 1.42 : 1 / 1.42), xToSec(waveCv, ev.clientX), dur());
        state.zoom = next.zoom; state.viewStartSec = next.viewStartSec; syncAndDraw();
      }, { passive: false });
    }

    if (minimapCv) {
      minimapCv.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        minimapCv.setPointerCapture?.(ev.pointerId);
        const r = minimapCv.getBoundingClientRect(), d = dur(), sp = span(), px = ev.clientX - r.left;
        const lx0 = (state.viewStartSec / d) * r.width, lx1 = ((state.viewStartSec + sp) / d) * r.width;
        const mode = Math.abs(px - lx0) <= 7 ? 'minimap-left' : (Math.abs(px - lx1) <= 7 ? 'minimap-right' : (px > lx0 && px < lx1 ? 'minimap-pan' : 'minimap-jump'));
        drag = { kind: mode, rWidth: Math.max(1, r.width), rLeft: r.left, startX: ev.clientX, origV0: state.viewStartSec, origV1: state.viewStartSec + sp };
        if (mode === 'minimap-jump') { state.viewStartSec = ((px / Math.max(1, r.width)) * d) - sp * 0.5; syncAndDraw(); }
      });
    }

    const onMove = (ev) => {
      if (waveCv && waveCv.isConnected === false && typeof document !== 'undefined' && document.body) { controller.dispose(); return; }
      const targetCv = (drag && drag.cv) || (ev.target === selectorCv ? selectorCv : (ev.target === waveCv ? waveCv : null));
      if (targetCv) state.hoverSec = xToSec(targetCv, ev.clientX);
      if (!drag && targetCv) {
        const z = hitSelectionZone(targetCv, ev.clientX);
        targetCv.style.cursor = state.areaZoomMode ? 'zoom-in' : (z === 'left' || z === 'right' ? 'ew-resize' : (z === 'slide' && targetCv === selectorCv ? 'grab' : 'crosshair'));
      }
      if (!drag) return;
      if (drag.kind.startsWith('minimap-')) {
        const d = dur(), t = Math.max(0, Math.min(d, ((ev.clientX - drag.rLeft) / drag.rWidth) * d));
        if (drag.kind === 'minimap-left') { const nr = M.computeZoomToRange(Math.min(t, drag.origV1 - 0.02), drag.origV1, d, 0); state.zoom = nr.zoom; state.viewStartSec = nr.viewStartSec; }
        else if (drag.kind === 'minimap-right') { const nr = M.computeZoomToRange(drag.origV0, Math.max(t, drag.origV0 + 0.02), d, 0); state.zoom = nr.zoom; state.viewStartSec = nr.viewStartSec; }
        else if (drag.kind === 'minimap-pan') { state.viewStartSec = drag.origV0 + ((ev.clientX - drag.startX) / drag.rWidth) * d; }
        else { state.viewStartSec = t - span() * 0.5; }
        syncAndDraw(); return;
      }
      const t = xToSec(drag.cv, ev.clientX);
      if (drag.kind === 'scrub') { if (audioEl) audioEl.currentTime = t; syncAndDraw(); return; }
      if (drag.kind === 'lens') { state.lensPreview = { a: drag.anchorT, b: t }; syncAndDraw(); return; }
      if (Math.abs(ev.clientX - drag.startX) > 3) drag.moved = true;
      if (drag.kind === 'left') state.selStart = Math.min(state.selEnd - 0.002, snapT(t));
      else if (drag.kind === 'right') state.selEnd = Math.max(state.selStart + 0.002, snapT(t));
      else if (drag.kind === 'slide') {
        const len = drag.origEnd - drag.origStart, next0 = Math.max(0, Math.min(dur() - len, drag.origStart + (t - drag.anchorT)));
        state.selStart = Number(next0.toFixed(3)); state.selEnd = Number((next0 + len).toFixed(3));
      } else if (drag.moved || drag.cv === selectorCv) {
        const a = snapT(Math.min(drag.anchorT, t)), b = snapT(Math.max(drag.anchorT, t));
        state.selStart = a; state.selEnd = Math.max(a + 0.002, b);
      }
      syncAndDraw();
    };

    const onUp = () => {
      if (!drag) return;
      if (drag.kind === 'lens' && state.lensPreview && Math.abs(state.lensPreview.b - state.lensPreview.a) > 0.005) {
        const nr = M.computeZoomToRange(state.lensPreview.a, state.lensPreview.b, dur(), 0.02);
        state.zoom = nr.zoom; state.viewStartSec = nr.viewStartSec; state.areaZoomMode = false;
      } else if (drag.cv === waveCv && !drag.moved && drag.kind === 'new' && audioEl) {
        state.stopAtSec = null; audioEl.currentTime = Number(drag.anchorT.toFixed(3));
      }
      state.lensPreview = null; drag = null; syncAndDraw();
    };

    if (typeof window !== 'undefined') { window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); }
    if (audioEl) {
      audioEl.addEventListener('timeupdate', () => {
        const cur = audioEl.currentTime || 0;
        if (state.stopAtSec !== null && cur >= state.stopAtSec) {
          if (state.loopSelection && state.selStart !== null) audioEl.currentTime = state.selStart;
          else { audioEl.pause(); state.stopAtSec = null; }
        } else if (state.loopSelection && state.selStart !== null && state.selEnd !== null && cur >= state.selEnd) {
          audioEl.currentTime = state.selStart;
        }
        syncAndDraw();
      });
    }

    const controller = {
      state,
      setDecodedAudio(pcm, sr, durationSec) {
        state.rawPcm = pcm; state.sampleRate = sr || 0; state.durationSec = durationSec || dur();
        state.env = M.computePeakRmsEnvelope(pcm, Math.min(4096, Math.max(900, Math.floor((pcm?.length || 0) / 64))));
        syncAndDraw();
      },
      setSelection(a, b) {
        if (a === null || b === null) { state.selStart = null; state.selEnd = null; }
        else { state.selStart = snapT(Math.min(a, b)); state.selEnd = Math.max(state.selStart + 0.002, snapT(Math.max(a, b))); }
        syncAndDraw();
      },
      zoomToSelection() {
        if (state.selStart === null || state.selEnd === null || state.selEnd <= state.selStart + 0.002) return false;
        const nr = M.computeZoomToRange(state.selStart, state.selEnd, dur(), 0.06);
        state.zoom = nr.zoom; state.viewStartSec = nr.viewStartSec; syncAndDraw(); return true;
      },
      setZoom(nextZ, anchorSec) {
        const next = M.computeFocalZoom(state.viewStartSec, state.zoom, nextZ, anchorSec != null ? anchorSec : focalDefault(), dur());
        state.zoom = next.zoom; state.viewStartSec = next.viewStartSec; syncAndDraw();
      },
      setViewStart(v0) { state.viewStartSec = v0; syncAndDraw(); },
      playSelection() {
        if (!audioEl || state.selStart === null || state.selEnd === null) return;
        audioEl.currentTime = state.selStart; state.stopAtSec = state.selEnd; audioEl.play().catch(() => {});
      },
      redraw: syncAndDraw,
      dispose() { if (typeof window !== 'undefined') { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); } }
    };
    syncAndDraw();
    return controller;
  }

  root.MCPAudacitySelector = { createAudacityStreamController };
})(typeof globalThis !== 'undefined' ? globalThis : window);
