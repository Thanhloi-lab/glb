/**
 * audacity-edit-widget.js — Reusable Audacity Audio Preview, Top Selector & Edit Request Builder
 * Shared by Gemini Inline Audio Cards (content.js) and /studio-view Gallery (bridge-media.mjs).
 */
(function (root) {
  'use strict';

  const EDIT_OPS = [
    'Cut / Trim', 'Insert Pause / Silence', 'Pronunciation / Re-voice',
    'Speed / Tempo', 'Gain / LUFS', 'Denoise / EQ', 'Note'
  ];

  function el(tag, css, text) {
    const node = document.createElement(tag);
    if (css) node.style.cssText = css;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function mkBtn(label, primary, title, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (title) b.title = title;
    b.style.cssText = primary
      ? 'background:#ffffff !important;color:#000000 !important;border:1.5px solid #000000 !important;border-radius:6px;padding:4px 9px;font-size:12px;font-weight:800;cursor:pointer;font-variant-numeric:tabular-nums;'
      : 'background:#000000 !important;color:#ffffff !important;border:1.5px solid #ffffff !important;border-radius:6px;padding:4px 8px;font-size:12px;font-weight:700;cursor:pointer;font-variant-numeric:tabular-nums;';
    b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(b); });
    return b;
  }

  function mountAudacityAudioWorkbench(opts) {
    const M = opts.math || root.MCPAudacityMath;
    const S = opts.selector || root.MCPAudacitySelector;
    const stageHost = opts.stageHost;
    const drawerHost = opts.drawerHost;
    const audioNode = opts.audioEl;
    const fileName = opts.fileName || 'audio.wav';
    const studioHref = opts.studioHref || '';
    const onSubmit = opts.onSubmit;
    const markers = [];

    const minimapCv = el('canvas', 'width:100%;height:26px;display:block;border-radius:5px;border:1px solid rgba(148,163,184,0.3);cursor:pointer;touch-action:none;');
    minimapCv.className = 'mcp-audacity-minimap';
    minimapCv.title = 'Overview Minimap — Drag cyan [ ] brackets to enlarge/narrow visible area, or drag center to pan';

    const selectorCv = el('canvas', 'width:100%;height:40px;display:block;border-radius:6px 6px 0 0;border:1px solid rgba(148,163,184,0.38);border-bottom:0;touch-action:none;');
    selectorCv.className = 'mcp-audacity-selector-bar';
    selectorCv.title = 'Top lane: Scrub playhead • Bottom lane: Audacity Selector Bar (drag to select, drag [ ] handles to fine-trim, double-click to enlarge)';

    const waveCv = stageHost.querySelector('canvas.mcp-inline-audio-wave') || el('canvas');
    waveCv.className = 'mcp-inline-audio-wave';
    waveCv.style.cssText = 'width:100%;height:96px;display:block;border-radius:0 0 6px 6px;background:#081121;border:1px solid rgba(148,163,184,0.38);touch-action:none;';

    if (waveCv.parentNode === stageHost) {
      stageHost.insertBefore(minimapCv, waveCv);
      stageHost.insertBefore(selectorCv, waveCv);
    } else {
      stageHost.prepend(minimapCv, selectorCv, waveCv);
    }

    const selBar = el('div', 'display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;padding:6px 8px;background:#0f172a;border:1px solid rgba(148,163,184,0.32);border-radius:6px;font-size:12px;color:#f8fafc;font-variant-numeric:tabular-nums;');
    const numStyle = 'width:76px;padding:3px 5px;border-radius:5px;background:#070d19;color:#ffffff;border:1px solid #64748b;font-family:Consolas,monospace;font-size:12px;font-variant-numeric:tabular-nums;';
    const startInp = el('input', numStyle); startInp.type = 'number'; startInp.step = '0.001'; startInp.placeholder = '0.000'; startInp.setAttribute('aria-label', 'Selection Start Seconds');
    const endInp = el('input', numStyle); endInp.type = 'number'; endInp.step = '0.001'; endInp.placeholder = '0.000'; endInp.setAttribute('aria-label', 'Selection End Seconds');
    const lenBadge = el('span', 'font-family:Consolas,monospace;font-size:12px;color:#7dd3fc;font-weight:700;', 'Δ --');
    const zoomBadge = el('span', 'font-family:Consolas,monospace;font-size:12px;color:#cbd5e1;', '1× Full');

    const readouts = el('div', 'display:flex;align-items:center;gap:5px;flex-wrap:wrap;');
    readouts.append(el('span', 'font-weight:700;color:#cbd5e1;', 'Start:'), startInp, el('span', 'font-weight:700;color:#cbd5e1;', 'End:'), endInp, lenBadge, zoomBadge);

    let ctrl = null;
    const lensBtn = mkBtn('🔍 Enlarge Area', false, 'Drag a box on the waveform to enlarge that exact area (or Shift+Drag)', (b) => {
      ctrl.state.areaZoomMode = !ctrl.state.areaZoomMode;
      b.textContent = ctrl.state.areaZoomMode ? '🔍 Drag Area Now…' : '🔍 Enlarge Area';
      ctrl.redraw();
    });
    const zoomSelBtn = mkBtn('⤢ Fit Selection', false, 'Enlarge selected [Start..End] range to fill waveform (Ctrl+E)', () => ctrl.zoomToSelection());
    const fitFullBtn = mkBtn('1× Full', false, 'Fit entire audio stream', () => ctrl.setZoom(1, 0));
    const snapBtn = mkBtn('🧲 Zero-X: Off', false, 'Snap selection handles to nearest zero-crossing (Audacity Z)', (b) => {
      ctrl.state.snapZero = !ctrl.state.snapZero;
      b.textContent = ctrl.state.snapZero ? '🧲 Zero-X: ON' : '🧲 Zero-X: Off';
    });
    const playSelBtn = mkBtn('▶ Play Sel', false, 'Audition only the selected [Start..End] part', () => ctrl.playSelection());
    const addSelBtn = mkBtn('+ Edit Selected Part', true, 'Add selected [Start..End] region (or playhead point) to editing request list', () => {
      const hasSel = ctrl.state.selStart !== null && ctrl.state.selEnd !== null && ctrl.state.selEnd > ctrl.state.selStart + 0.002;
      const s0 = hasSel ? ctrl.state.selStart : Number(((audioNode && audioNode.currentTime) || 0).toFixed(3));
      markers.push({ startSec: s0, endSec: hasSel ? ctrl.state.selEnd : null, category: hasSel ? 'Cut / Trim' : 'Note', comment: '' });
      renderDrawer();
      ctrl.redraw();
    });

    const toolBtns = el('div', 'display:flex;align-items:center;gap:5px;flex-wrap:wrap;');
    toolBtns.append(lensBtn, zoomSelBtn, mkBtn('−', false, 'Zoom Out', () => ctrl.setZoom(ctrl.state.zoom / 2)), mkBtn('+', false, 'Zoom In', () => ctrl.setZoom(ctrl.state.zoom * 2)), fitFullBtn, snapBtn, playSelBtn, addSelBtn);
    selBar.append(readouts, toolBtns);
    stageHost.appendChild(selBar);

    const applyNumeric = () => {
      const a = Number(startInp.value), b = Number(endInp.value);
      if (Number.isFinite(a) && Number.isFinite(b) && b > a + 0.002) ctrl.setSelection(a, b);
    };
    startInp.addEventListener('change', applyNumeric);
    endInp.addEventListener('change', applyNumeric);

    ctrl = S.createAudacityStreamController({
      math: M, audioEl: audioNode, minimapCanvas: minimapCv, selectorCanvas: selectorCv, waveCanvas: waveCv,
      getMarkers: () => markers,
      onStateChange(st) {
        if (document.activeElement !== startInp) startInp.value = st.selStart !== null ? st.selStart.toFixed(3) : '';
        if (document.activeElement !== endInp) endInp.value = st.selEnd !== null ? st.selEnd.toFixed(3) : '';
        const dSec = st.selStart !== null && st.selEnd !== null ? Math.max(0, st.selEnd - st.selStart) : 0;
        lenBadge.textContent = dSec > 0 ? ('Δ ' + (dSec < 1 ? Math.round(dSec * 1000) + 'ms' : dSec.toFixed(3) + 's')) : 'Δ --';
        const spLbl = st.spanSec < 1 ? Math.round(st.spanSec * 1000) + 'ms' : st.spanSec.toFixed(2) + 's';
        zoomBadge.textContent = st.zoom <= 1.01 ? '1× Full' : ((st.zoom >= 100 ? Math.round(st.zoom) : st.zoom.toFixed(1)) + '× (' + spLbl + ')');
        lensBtn.textContent = st.areaZoomMode ? '🔍 Drag Area Now…' : '🔍 Enlarge Area';
      }
    });

    const listBox = el('div', 'display:flex;flex-direction:column;gap:6px;');
    const overallBox = el('textarea', 'width:100%;min-height:52px;padding:6px 8px;border-radius:6px;background:#070d19;color:#ffffff;border:1px solid rgba(148,163,184,0.45);font-size:12.5px;');
    overallBox.placeholder = 'Overall audio editing request (loudness target, global tempo, room tone, voice style)…';
    const statusEl = el('div', 'font-size:12px;font-weight:700;color:#34d399;');

    function renderDrawer() {
      listBox.replaceChildren();
      markers.sort((a, b) => a.startSec - b.startSec);
      markers.forEach((m, idx) => {
        const row = el('div', 'display:flex;align-items:center;gap:5px;flex-wrap:wrap;background:#070d19;padding:6px 8px;border-radius:6px;border:1px solid rgba(148,163,184,0.32);');
        const badge = el('span', 'background:#ffffff;color:#000000;font-weight:800;font-family:Consolas,monospace;font-size:11.5px;padding:2px 6px;border-radius:4px;', '#' + (idx + 1));
        const opSel = el('select', 'padding:3px 6px;border-radius:5px;background:#111b2e;color:#ffffff;border:1px solid #64748b;font-size:12px;');
        EDIT_OPS.forEach((op) => { const o = el('option', '', op); o.value = op; if (m.category === op) o.selected = true; opSel.appendChild(o); });
        opSel.onchange = () => { m.category = opSel.value; };
        const tTag = el('span', 'font-family:Consolas,monospace;font-size:12px;color:#7dd3fc;font-variant-numeric:tabular-nums;',
          m.endSec !== null ? (M.formatTimecodeMs(m.startSec) + ' → ' + M.formatTimecodeMs(m.endSec)) : M.formatTimecodeMs(m.startSec));
        const cInp = el('input', 'flex:1;min-width:160px;padding:4px 7px;border-radius:5px;background:#111b2e;color:#ffffff;border:1px solid #64748b;font-size:12.5px;');
        cInp.type = 'text'; cInp.placeholder = 'Exact edit instruction for this selected region…'; cInp.value = m.comment || '';
        cInp.oninput = () => { m.comment = cInp.value; };
        const focusBtn = mkBtn('⤢', false, 'Select & enlarge this region', () => {
          if (m.endSec !== null) { ctrl.setSelection(m.startSec, m.endSec); ctrl.zoomToSelection(); ctrl.playSelection(); }
          else if (audioNode) { audioNode.currentTime = m.startSec; ctrl.setZoom(Math.max(16, ctrl.state.zoom), m.startSec); }
        });
        const delBtn = mkBtn('✕', false, 'Remove item', () => { markers.splice(idx, 1); renderDrawer(); ctrl.redraw(); });
        row.append(badge, tTag, opSel, cInp, focusBtn, delBtn);
        listBox.appendChild(row);
      });
    }

    async function doSave(sendToGemini) {
      if (!markers.length && !overallBox.value.trim()) {
        if (ctrl.state.selStart !== null && ctrl.state.selEnd !== null && ctrl.state.selEnd > ctrl.state.selStart + 0.002) {
          markers.push({ startSec: ctrl.state.selStart, endSec: ctrl.state.selEnd, category: 'Cut / Trim', comment: 'Apply edit to selected region' });
          renderDrawer();
        } else { statusEl.textContent = 'Select a region on the top Selector Bar or enter an instruction first.'; return; }
      }
      statusEl.textContent = sendToGemini ? 'Saving .md & queuing edit request…' : 'Saving .md spec…';
      try {
        await onSubmit({
          sendToGemini, fileName, durationSec: Number(ctrl.state.durationSec || audioNode?.duration || 0) || null,
          overallComment: overallBox.value.trim(),
          imageBase64: waveCv.toDataURL('image/png').replace(/^data:image\/png;base64,/, ''),
          annotations: markers.map((m, i) => ({
            index: i + 1, shape: m.endSec !== null ? 'timerange' : 'timepoint',
            category: m.category || 'Audio Edit', timestampSec: m.startSec, endTimestampSec: m.endSec, comment: m.comment
          })),
          setStatus: (msg) => { statusEl.textContent = msg; }
        });
      } catch (err) { statusEl.textContent = 'Error: ' + (err?.message || err); }
    }

    const actions = el('div', 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;');
    actions.append(
      mkBtn('💾 Save .md', false, '', () => void doSave(false)),
      mkBtn('⚡ Queue to Audacity CLI (Default)', true, 'Save timestamped edits and dispatch to Gemini Audacity 3.7.7 CLI Sound Engineer', () => void doSave(true))
    );
    if (studioHref) actions.appendChild(mkBtn('🎛️ Full Audio Studio ↗', false, '', () => window.open(studioHref, '_blank', 'noopener')));
    drawerHost.replaceChildren(listBox, overallBox, actions, statusEl);

    let decodedOnce = false;
    async function tryDecode(src) {
      if (!src || decodedOnce || typeof AudioContext === 'undefined') return;
      try {
        const ab = await (await fetch(src)).arrayBuffer();
        const ac = new AudioContext();
        const dec = await ac.decodeAudioData(ab.slice(0));
        decodedOnce = true;
        ctrl.setDecodedAudio(new Float32Array(dec.getChannelData(0)), dec.sampleRate, dec.duration);
        try { await ac.close(); } catch {}
      } catch {}
    }
    if (audioNode) {
      ['loadedmetadata', 'canplay'].forEach((ev) => audioNode.addEventListener(ev, () => { if (audioNode.src) void tryDecode(audioNode.src); ctrl.redraw(); }));
      try { new MutationObserver(() => { if (audioNode.src && !decodedOnce) void tryDecode(audioNode.src); }).observe(audioNode, { attributes: true, attributeFilter: ['src'] }); } catch {}
      if (audioNode.src) void tryDecode(audioNode.src);
    }
    try { if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => ctrl.redraw()).observe(stageHost); } catch {}
    return { controller: ctrl, markers, renderDrawer };
  }

  root.MCPAudacityEditWidget = { EDIT_OPS, mountAudacityAudioWorkbench };
})(typeof globalThis !== 'undefined' ? globalThis : window);
