  function deriveAnnotateUrl() {
    try {
      const u = new URL(NUDGE_URL, location.origin);
      u.search = '';
      if (u.pathname.endsWith('/nudge')) {
        u.pathname = u.pathname.slice(0, -6) + '/annotate';
        return u.toString();
      }
    } catch {}
    return 'http://127.0.0.1:8788/api/autopilot/annotate';
  }

  async function submitAnnotationPayload(payload) {
    const annotateUrl = deriveAnnotateUrl();
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try {
        const extRes = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'MCP_SUBMIT_ANNOTATION', url: annotateUrl, payload }, (resp) => resolve(resp || null));
        });
        if (extRes && extRes.ok) return extRes;
      } catch {}
    }
    const res = await fetch(annotateUrl, {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) throw Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  function formatAnnotTimestamp(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const rem = (s - m * 60).toFixed(2).padStart(5, '0');
    return `${String(m).padStart(2, '0')}:${rem}`;
  }

  async function loadImgFromDataUri(dataUri) {
    return new Promise((resolve) => {
      if (!dataUri || typeof dataUri !== 'string') return resolve(null);
      const im = new Image();
      im.onload = () => resolve(im);
      im.onerror = () => resolve(null);
      im.src = dataUri;
    });
  }

  function wrapCanvasTextLines(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return ['(selected area)'];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const cand = cur + ' ' + words[i];
      if (ctx.measureText(cand).width <= maxWidth) {
        cur = cand;
      } else {
        lines.push(cur);
        cur = words[i];
      }
    }
    lines.push(cur);
    return lines.slice(0, 4);
  }

  async function buildAnnotatedCompositePng({ baseSnapshotDataUri = '', annotations = [], overallComment = '', titleLabel = 'Media Feedback' } = {}) {
    const groups = [];
    const groupMap = new Map();
    for (let i = 0; i < annotations.length; i++) {
      const a = annotations[i];
      a.index = i + 1;
      const gKey = a.viewKey || 'default';
      if (!groupMap.has(gKey)) {
        const g = { key: gKey, snapUri: a.snapshotDataUri || baseSnapshotDataUri, viewLabel: a.viewLabel || '', items: [] };
        groupMap.set(gKey, g);
        groups.push(g);
      }
      groupMap.get(gKey).items.push(a);
    }
    if (!groups.length) {
      groups.push({ key: 'default', snapUri: baseSnapshotDataUri, viewLabel: '', items: [] });
    }

    const loadedViews = [];
    const targetW = 1280;
    for (const g of groups) {
      const im = await loadImgFromDataUri(g.snapUri || baseSnapshotDataUri);
      const natW = im?.naturalWidth || im?.width || 1280;
      const natH = im?.naturalHeight || im?.height || 720;
      const drawW = Math.max(640, Math.min(targetW, natW));
      const drawH = Math.max(240, Math.round(natH * (drawW / Math.max(1, natW))));
      loadedViews.push({ ...g, im, drawW, drawH });
    }

    const canvasW = Math.max(...loadedViews.map((v) => v.drawW), 880);
    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    mCtx.font = '600 14px system-ui, -apple-system, sans-serif';

    const commentBlocks = annotations.map((a) => {
      const metaParts = [];
      if (a.timestampSec !== null && a.timestampSec !== undefined && a.timestampSec !== '') {
        metaParts.push(`t=${formatAnnotTimestamp(a.timestampSec)}`);
      }
      if (a.pixelRect?.w > 0) {
        metaParts.push(`px=[${a.pixelRect.x},${a.pixelRect.y},${a.pixelRect.w}x${a.pixelRect.h}]`);
      } else if (a.normRect) {
        metaParts.push(`area=[${Math.round(a.normRect.x * 100)}%,${Math.round(a.normRect.y * 100)}%,${Math.round(a.normRect.w * 100)}%x${Math.round(a.normRect.h * 100)}%]`);
      }
      if (a.threeD?.mesh) metaParts.push(`mesh=${a.threeD.mesh}`);
      if (Array.isArray(a.threeD?.xyz)) metaParts.push(`xyz=(${a.threeD.xyz.join(',')})`);
      const prefix = `#${a.index}${metaParts.length ? ' [' + metaParts.join(' · ') + ']' : ''}: `;
      const lines = wrapCanvasTextLines(mCtx, prefix + (a.comment || '(selected area)'), canvasW - 64);
      return { index: a.index, lines, rowH: 16 + lines.length * 20 };
    });

    const overallClean = String(overallComment || '').trim();
    const overallLines = overallClean ? wrapCanvasTextLines(mCtx, 'Overall Note: ' + overallClean, canvasW - 64) : [];
    const overallH = overallLines.length ? (18 + overallLines.length * 20) : 0;
    const viewsTotalH = loadedViews.reduce((acc, v) => acc + v.drawH + (loadedViews.length > 1 || v.viewLabel ? 30 : 0) + 12, 0);
    const commentsTotalH = commentBlocks.reduce((acc, b) => acc + b.rowH + 8, 0) + overallH + 64;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = canvasW;
    outCanvas.height = viewsTotalH + commentsTotalH;
    const ctx = outCanvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

    let yCursor = 8;
    for (const v of loadedViews) {
      if (loadedViews.length > 1 || v.viewLabel) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(12, yCursor, canvasW - 24, 26);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.strokeRect(12, yCursor, canvasW - 24, 26);
        ctx.fillStyle = '#000000';
        ctx.font = 'bold 13px Consolas, monospace';
        ctx.fillText(v.viewLabel || titleLabel, 22, yCursor + 18);
        yCursor += 30;
      }
      const xOff = Math.round((canvasW - v.drawW) * 0.5);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(xOff, yCursor, v.drawW, v.drawH);
      if (v.im) {
        try { ctx.drawImage(v.im, xOff, yCursor, v.drawW, v.drawH); } catch {}
      }
      for (const a of v.items) {
        const pts = (Array.isArray(a.normPoints) && a.normPoints.length >= 3)
          ? a.normPoints
          : [
              { x: Number(a.normRect?.x) || 0, y: Number(a.normRect?.y) || 0 },
              { x: (Number(a.normRect?.x) || 0) + Math.max(0.02, Number(a.normRect?.w) || 0.06), y: Number(a.normRect?.y) || 0 },
              { x: (Number(a.normRect?.x) || 0) + Math.max(0.02, Number(a.normRect?.w) || 0.06), y: (Number(a.normRect?.y) || 0) + Math.max(0.02, Number(a.normRect?.h) || 0.06) },
              { x: Number(a.normRect?.x) || 0, y: (Number(a.normRect?.y) || 0) + Math.max(0.02, Number(a.normRect?.h) || 0.06) }
            ];
        ctx.beginPath();
        pts.forEach((p, pi) => {
          const px = xOff + p.x * v.drawW;
          const py = yCursor + p.y * v.drawH;
          if (pi === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
        ctx.fill();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.stroke();

        pts.forEach((p) => {
          const px = xOff + p.x * v.drawW;
          const py = yCursor + p.y * v.drawH;
          ctx.beginPath();
          ctx.arc(px, py, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 1;
          ctx.stroke();
        });

        const bx = xOff + pts[0].x * v.drawW;
        const by = yCursor + pts[0].y * v.drawH;
        const tagTxt = '#' + a.index;
        ctx.font = '700 12px Consolas, monospace';
        const tw = Math.max(28, Math.ceil(ctx.measureText(tagTxt).width) + 12);
        const ty = by >= yCursor + 20 ? by - 20 : by + 2;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bx, ty, tw, 18);
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx, ty, tw, 18);
        ctx.fillStyle = '#000000';
        ctx.fillText(tagTxt, bx + 5, ty + 13);
      }
      yCursor += v.drawH + 12;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(12, yCursor, canvasW - 24, 32);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.strokeRect(12, yCursor, canvasW - 24, 32);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 13.5px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Annotated Feedback • ${titleLabel} (${annotations.length} region${annotations.length === 1 ? '' : 's'})`, 22, yCursor + 21);
    yCursor += 40;

    for (const blk of commentBlocks) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, yCursor, canvasW - 32, blk.rowH);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.strokeRect(16, yCursor, canvasW - 32, blk.rowH);
      ctx.fillStyle = '#000000';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      blk.lines.forEach((ln, li) => {
        ctx.fillText(ln, 28, yCursor + 22 + li * 20);
      });
      yCursor += blk.rowH + 8;
    }

    if (overallLines.length) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, yCursor, canvasW - 32, overallH);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.strokeRect(16, yCursor, canvasW - 32, overallH);
      ctx.fillStyle = '#000000';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      overallLines.forEach((ln, li) => {
        ctx.fillText(ln, 28, yCursor + 22 + li * 20);
      });
    }

    const dataUri = outCanvas.toDataURL('image/png');
    return {
      dataUri,
      base64: dataUri.replace(/^data:image\/png;base64,/, ''),
      width: outCanvas.width,
      height: outCanvas.height
    };
  }

  function tryAttachPngToGeminiComposer(editor, base64Png, fileName) {
    if (!editor || !base64Png || typeof DataTransfer === 'undefined' || typeof File === 'undefined') return false;
    try {
      const bin = atob(base64Png);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const file = new File([u8], fileName || 'annotated_feedback.png', { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const prevInserting = inserting;
      inserting = true;
      try {
        editor.focus();
        if (typeof ClipboardEvent === 'function') {
          const pasteEv = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
          editor.dispatchEvent(pasteEv);
        }
      } finally {
        inserting = prevInserting;
      }
      return true;
    } catch {
      return false;
    }
  }

  async function dispatchAnnotationToCloudAgent({
    mediaKind = 'image',
    sourcePath = '',
    workspace = '',
    peerNode = false,
    fileName = 'media.png',
    annotations = [],
    overallComment = '',
    baseSnapshotDataUri = '',
    sendImmediately = true
  } = {}) {
    const composite = await buildAnnotatedCompositePng({
      baseSnapshotDataUri,
      annotations,
      overallComment,
      titleLabel: fileName || sourcePath || 'Media'
    });
    const saved = await submitAnnotationPayload({
      fileBaseName: fileName || sourcePath || 'media',
      sourcePath,
      mediaKind,
      workspace,
      peerNode,
      imageBase64: composite.base64,
      annotations,
      overallComment,
      nudgeCloud: false,
      conversationId: currentConversationId || ''
    });

    let editor = findPromptEditor();
    let submitted = false;
    if (editor) {
      const targetConns = peerNode
        ? ['Local MCP 2']
        : detectActiveConnectors();
      editor = await ensureMcpMentions(editor, targetConns) || editor;
      const attachName = (saved.annotatedImagePath || 'annotated_feedback.png').split('/').pop();
      tryAttachPngToGeminiComposer(editor, composite.base64, attachName);
      await delay(180, true);
      editor = findPromptEditor() || editor;
      const existingTxt = editorText(editor);
      const finalPrompt = existingTxt
        ? `${existingTxt}\n\n${saved.feedbackPrompt}`
        : saved.feedbackPrompt;
      insertProceed(editor, finalPrompt);

      if (sendImmediately && !generating()) {
        await delay(280, true);
        editor = findPromptEditor() || editor;
        const composerRoot = editor?.closest?.(COMPOSER_SELECTOR) || editor?.parentElement || document;
        let sendBtns = [...(composerRoot.querySelectorAll?.('button[aria-label*="Send" i], button[aria-label*="Submit" i], button.send-button, [data-test-id="send-button"]') || [])].filter(enabled);
        if (!sendBtns.length) {
          sendBtns = [...document.querySelectorAll('button[aria-label*="Send" i], button[aria-label*="Submit" i], button.send-button, [data-test-id="send-button"]')].filter(enabled);
        }
        const sendBtn = sendBtns[sendBtns.length - 1];
        if (sendBtn) {
          triggerClick(sendBtn);
          submitted = true;
        }
      }
    }
    return { ...saved, compositeDataUri: composite.dataUri, submitted };
  }

  function attachInteractiveAnnotatorToCard(card, opts = {}) {
    if (!card || card.getAttribute('data-mcp-annotator-bound') === '1') return;
    card.setAttribute('data-mcp-annotator-bound', '1');
    const {
      mediaKind = 'image',
      stageEl = null,
      fileName = 'media',
      sourcePath = '',
      workspace = '',
      peerNode = false,
      captureSnapshot = null,
      enrichRegion = null,
      onSelectRegion = null
    } = opts;

    const hostControls = card._mcpHeaderControlsHost || card.querySelector('.mcp-studio-header-right');
    if (!hostControls || !stageEl) return;

    let selecting = false;
    let overlayEl = null;
    let panelEl = null;
    let overallInputEl = null;
    let statusMsgEl = null;
    let lastStatusText = '';
    let draftPoints = [];
    let cursorNorm = null;
    let dragRectPreview = null;
    const annotations = [];

    const annotBtn = document.createElement('button');
    annotBtn.type = 'button';
    annotBtn.className = 'mcp-annot-toggle-btn';
    annotBtn.setAttribute('aria-pressed', 'false');
    annotBtn.textContent = '✎ Select & Comment';
    annotBtn.title = 'Click points to connect dots around an area (or drag), add comments, and send to Cloud Agent';

    const commitPolygonPoints = async (pts, boundsRect, shapeKind = 'polygon') => {
      if (!Array.isArray(pts) || pts.length < 3) return;
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      const minX = Math.max(0, Math.min(...xs));
      const maxX = Math.min(1, Math.max(...xs));
      const minY = Math.max(0, Math.min(...ys));
      const maxY = Math.min(1, Math.max(...ys));
      const normRect = {
        x: Number(minX.toFixed(4)),
        y: Number(minY.toFixed(4)),
        w: Number(Math.max(0.01, maxX - minX).toFixed(4)),
        h: Number(Math.max(0.01, maxY - minY).toFixed(4))
      };
      const normPoints = pts.map((p) => ({
        x: Number(Math.max(0, Math.min(1, p.x)).toFixed(4)),
        y: Number(Math.max(0, Math.min(1, p.y)).toFixed(4))
      }));
      const r = boundsRect || overlayEl?.getBoundingClientRect() || { width: 800, height: 600 };
      const snap = typeof captureSnapshot === 'function'
        ? await captureSnapshot()
        : { dataUri: '', nativeWidth: Math.round(r.width), nativeHeight: Math.round(r.height), timestampSec: null, viewKey: 'default', viewLabel: '' };
      const extra = typeof enrichRegion === 'function' ? (await enrichRegion(normRect, snap)) || {} : {};
      const natW = Number(snap?.nativeWidth) || Math.round(r.width) || 800;
      const natH = Number(snap?.nativeHeight) || Math.round(r.height) || 600;
      const pixelPoints = normPoints.map((p) => ({
        x: Math.round(p.x * natW),
        y: Math.round(p.y * natH)
      }));
      annotations.push({
        index: annotations.length + 1,
        comment: '',
        shape: shapeKind,
        normPoints,
        pixelPoints,
        normRect,
        pixelRect: {
          x: Math.round(normRect.x * natW),
          y: Math.round(normRect.y * natH),
          w: Math.max(1, Math.round(normRect.w * natW)),
          h: Math.max(1, Math.round(normRect.h * natH))
        },
        timestampSec: snap?.timestampSec ?? null,
        snapshotDataUri: snap?.dataUri || '',
        viewKey: extra.viewKey || snap?.viewKey || 'default',
        viewLabel: extra.viewLabel || snap?.viewLabel || '',
        threeD: extra.threeD || null
      });
      draftPoints = [];
      cursorNorm = null;
      dragRectPreview = null;
      syncBoxesVisibility();
      renderPanel(true);
    };

    const syncBoxesVisibility = () => {
      if (!overlayEl) return;
      overlayEl.replaceChildren();
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'mcp-annot-svg');
      svg.setAttribute('viewBox', '0 0 1000 1000');
      svg.setAttribute('preserveAspectRatio', 'none');

      const vid = mediaKind === 'video' ? stageEl.querySelector('video') : null;
      const curT = vid ? Number(vid.currentTime || 0) : null;
      annotations.forEach((a, idx) => {
        a.index = idx + 1;
        if (vid && a.timestampSec !== null && Math.abs(curT - a.timestampSec) > 0.35 && !selecting) {
          return;
        }
        const pts = (Array.isArray(a.normPoints) && a.normPoints.length >= 3)
          ? a.normPoints
          : [
              { x: a.normRect.x, y: a.normRect.y },
              { x: a.normRect.x + a.normRect.w, y: a.normRect.y },
              { x: a.normRect.x + a.normRect.w, y: a.normRect.y + a.normRect.h },
              { x: a.normRect.x, y: a.normRect.y + a.normRect.h }
            ];
        const poly = document.createElementNS(svgNS, 'polygon');
        poly.setAttribute('points', pts.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' '));
        poly.setAttribute('fill', 'rgba(255, 255, 255, 0.05)');
        poly.setAttribute('stroke', '#000000');
        poly.setAttribute('stroke-width', '1');
        poly.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(poly);

        pts.forEach((p) => {
          const dot = document.createElement('span');
          dot.className = 'mcp-annot-dot';
          dot.style.left = `${(p.x * 100).toFixed(2)}%`;
          dot.style.top = `${(p.y * 100).toFixed(2)}%`;
          overlayEl.appendChild(dot);
        });

        const tag = document.createElement('span');
        tag.className = 'mcp-annot-box-tag';
        tag.style.left = `${(pts[0].x * 100).toFixed(2)}%`;
        tag.style.top = `${Math.max(3, pts[0].y * 100).toFixed(2)}%`;
        tag.textContent = `#${a.index}`;
        overlayEl.appendChild(tag);
      });

      if (dragRectPreview) {
        const { nx0, ny0, nx1, ny1 } = dragRectPreview;
        const poly = document.createElementNS(svgNS, 'polygon');
        poly.setAttribute('points', `${(nx0 * 1000).toFixed(1)},${(ny0 * 1000).toFixed(1)} ${(nx1 * 1000).toFixed(1)},${(ny0 * 1000).toFixed(1)} ${(nx1 * 1000).toFixed(1)},${(ny1 * 1000).toFixed(1)} ${(nx0 * 1000).toFixed(1)},${(ny1 * 1000).toFixed(1)}`);
        poly.setAttribute('fill', 'rgba(255, 255, 255, 0.04)');
        poly.setAttribute('stroke', '#000000');
        poly.setAttribute('stroke-width', '1');
        poly.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(poly);
      } else if (draftPoints.length > 0) {
        const chain = cursorNorm ? [...draftPoints, cursorNorm] : draftPoints;
        const pl = document.createElementNS(svgNS, 'polyline');
        pl.setAttribute('points', chain.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' '));
        pl.setAttribute('fill', 'none');
        pl.setAttribute('stroke', '#000000');
        pl.setAttribute('stroke-width', '1');
        pl.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(pl);

        draftPoints.forEach((p, pi) => {
          const dot = document.createElement('span');
          dot.className = pi === 0 ? 'mcp-annot-dot is-start' : 'mcp-annot-dot';
          dot.style.left = `${(p.x * 100).toFixed(2)}%`;
          dot.style.top = `${(p.y * 100).toFixed(2)}%`;
          overlayEl.appendChild(dot);
        });
      }

      overlayEl.insertBefore(svg, overlayEl.firstChild);
    };

    const renderPanel = (focusLast = false) => {
      if (!panelEl) return;
      const shouldOpen = selecting || annotations.length > 0 || draftPoints.length > 0;
      panelEl.classList.toggle('is-open', shouldOpen);
      panelEl.replaceChildren();
      if (!shouldOpen) return;

      const topRow = document.createElement('div');
      topRow.className = 'mcp-annot-row';
      const hint = document.createElement('span');
      hint.style.cssText = 'font-size:12.5px;font-weight:600;color:#000000;flex:1;';
      hint.textContent = draftPoints.length > 0
        ? `Connecting dots (${draftPoints.length} placed) — click next dot, or click 1st dot / Finish Area to close.`
        : (selecting
          ? (mediaKind === '3d' || mediaKind === 'threejs'
            ? 'Click dots on viewport to outline 3D area (click 1st dot to close, or drag; toggle Orbit to rotate).'
            : (mediaKind === 'video'
              ? 'Video paused — click dots on frame to outline area (click 1st dot to close, or drag).'
              : 'Click dots on the image to outline an area (click 1st dot or double-click to close, or drag).'))
          : `Selected Areas (${annotations.length}) — Ready to send to Cloud Agent`);
      topRow.appendChild(hint);

      if (draftPoints.length >= 3) {
        const finishPolyBtn = document.createElement('button');
        finishPolyBtn.type = 'button';
        finishPolyBtn.className = 'mcp-annot-sec-btn';
        finishPolyBtn.textContent = '✓ Finish Area';
        finishPolyBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void commitPolygonPoints(draftPoints.slice(), overlayEl?.getBoundingClientRect(), 'polygon');
        });
        topRow.appendChild(finishPolyBtn);
      }
      if (draftPoints.length > 0) {
        const undoDotBtn = document.createElement('button');
        undoDotBtn.type = 'button';
        undoDotBtn.className = 'mcp-annot-sec-btn';
        undoDotBtn.textContent = 'Undo Dot';
        undoDotBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          draftPoints.pop();
          if (!draftPoints.length) cursorNorm = null;
          syncBoxesVisibility();
          renderPanel(false);
        });
        topRow.appendChild(undoDotBtn);
      }

      if (mediaKind === 'video') {
        const addTsBtn = document.createElement('button');
        addTsBtn.type = 'button';
        addTsBtn.className = 'mcp-annot-cta-btn';
        addTsBtn.textContent = '+ Comment @ Current Time';
        addTsBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const vid = stageEl.querySelector('video');
          if (vid) { try { vid.pause(); } catch {} }
          const r = overlayEl?.getBoundingClientRect() || stageEl.getBoundingClientRect() || { width: 800, height: 450 };
          void commitPolygonPoints([
            { x: 0.02, y: 0.02 },
            { x: 0.98, y: 0.02 },
            { x: 0.98, y: 0.98 },
            { x: 0.02, y: 0.98 }
          ], r, 'timestamp');
        });
        topRow.appendChild(addTsBtn);
      }

      if (mediaKind === '3d' || mediaKind === 'threejs' || mediaKind === 'video') {
        const modeSwitchBtn = document.createElement('button');
        modeSwitchBtn.type = 'button';
        modeSwitchBtn.className = 'mcp-annot-sec-btn';
        modeSwitchBtn.textContent = selecting
          ? (mediaKind === 'video' ? '▶ Play / Scrub Video' : '🔄 Orbit / Interact 3D')
          : '✎ Draw More Regions';
        modeSwitchBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          setSelecting(!selecting);
        });
        topRow.appendChild(modeSwitchBtn);
      }
      panelEl.appendChild(topRow);

      let lastInput = null;
      annotations.forEach((a, idx) => {
        a.index = idx + 1;
        const row = document.createElement('div');
        row.className = 'mcp-annot-row';
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'mcp-annot-chip';
        chip.style.cursor = 'pointer';
        const subMeta = [];
        if (a.timestampSec !== null && a.timestampSec !== undefined) subMeta.push(`⏱ ${formatAnnotTimestamp(a.timestampSec)}`);
        if (a.threeD?.mesh) subMeta.push(`🧊 ${a.threeD.mesh}`);
        chip.textContent = `#${a.index}${subMeta.length ? ' · ' + subMeta.join(' ') : ''}`;
        chip.title = 'Click to focus this region';
        chip.addEventListener('click', () => {
          if (typeof onSelectRegion === 'function') onSelectRegion(a);
          syncBoxesVisibility();
        });

        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'mcp-annot-input';
        inp.placeholder = `Comment for region #${a.index} (what should the agent change here?)…`;
        inp.value = a.comment || '';
        inp.addEventListener('input', () => { a.comment = inp.value; });
        lastInput = inp;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'mcp-annot-sec-btn';
        delBtn.textContent = '✕';
        delBtn.title = `Remove region #${a.index}`;
        delBtn.addEventListener('click', () => {
          annotations.splice(idx, 1);
          syncBoxesVisibility();
          renderPanel(false);
        });
        row.append(chip, inp, delBtn);
        panelEl.appendChild(row);
      });

      if (annotations.length > 0) {
        const noteRow = document.createElement('div');
        noteRow.className = 'mcp-annot-row';
        if (!overallInputEl) {
          overallInputEl = document.createElement('input');
          overallInputEl.type = 'text';
          overallInputEl.className = 'mcp-annot-input';
          overallInputEl.placeholder = 'Optional overall task instruction for Cloud Agent…';
        }
        noteRow.appendChild(overallInputEl);
        panelEl.appendChild(noteRow);

        const ctaRow = document.createElement('div');
        ctaRow.className = 'mcp-annot-row';

        const sendNowBtn = document.createElement('button');
        sendNowBtn.type = 'button';
        sendNowBtn.className = 'mcp-annot-cta-btn';
        sendNowBtn.textContent = '🚀 Send to Cloud Agent';

        const queueBtn = document.createElement('button');
        queueBtn.type = 'button';
        queueBtn.className = 'mcp-annot-sec-btn';
        queueBtn.textContent = '↳ Queue in Prompt';

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'mcp-annot-sec-btn';
        clearBtn.textContent = 'Clear';
        clearBtn.addEventListener('click', () => {
          annotations.length = 0;
          draftPoints = [];
          cursorNorm = null;
          dragRectPreview = null;
          lastStatusText = '';
          if (overallInputEl) overallInputEl.value = '';
          syncBoxesVisibility();
          renderPanel(false);
        });

        statusMsgEl = document.createElement('span');
        statusMsgEl.className = 'mcp-annot-status';
        statusMsgEl.style.cssText = 'font-size:12px;font-weight:700;color:#000000;';
        statusMsgEl.textContent = lastStatusText;

        const handleDispatch = async (sendImmediately) => {
          sendNowBtn.disabled = true;
          queueBtn.disabled = true;
          lastStatusText = 'Compositing annotated file & sending…';
          statusMsgEl.textContent = lastStatusText;
          try {
            const baseSnap = annotations[0]?.snapshotDataUri || (typeof captureSnapshot === 'function' ? (await captureSnapshot())?.dataUri : '');
            const resolvedWs = workspace || inferTurnWorkspace(card.closest(RESPONSE_SELECTOR)) || inferConversationWorkspace() || bridgeActiveWorkspace || 'mcp';
            const res = await dispatchAnnotationToCloudAgent({
              mediaKind,
              sourcePath: sourcePath || fileName,
              workspace: resolvedWs,
              peerNode,
              fileName,
              annotations: annotations.map((x) => ({ ...x })),
              overallComment: overallInputEl?.value || '',
              baseSnapshotDataUri: baseSnap,
              sendImmediately
            });
            lastStatusText = res.submitted
              ? `✓ Sent ${res.annotatedImagePath} to Cloud Agent!`
              : `✓ Saved ${res.annotatedImagePath} & queued in prompt box!`;
            setSelecting(false);
            if (statusMsgEl) statusMsgEl.textContent = lastStatusText;
          } catch (err) {
            lastStatusText = `Error: ${err?.message || err}`;
            if (statusMsgEl) statusMsgEl.textContent = lastStatusText;
          } finally {
            sendNowBtn.disabled = false;
            queueBtn.disabled = false;
          }
        };

        sendNowBtn.addEventListener('click', () => void handleDispatch(true));
        queueBtn.addEventListener('click', () => void handleDispatch(false));

        ctaRow.append(sendNowBtn, queueBtn, clearBtn, statusMsgEl);
        panelEl.appendChild(ctaRow);
      }

      if (focusLast && lastInput) {
        setTimeout(() => { try { lastInput.focus(); } catch {} }, 20);
      }
    };

    const ensureOverlayAndPanelMounted = () => {
      if (!overlayEl) {
        if (getComputedStyle(stageEl).position === 'static') {
          stageEl.style.position = 'relative';
        }
        overlayEl = document.createElement('div');
        overlayEl.className = 'mcp-annot-overlay';
        if (mediaKind === 'video') {
          overlayEl.style.bottom = '46px';
        }
        let pressState = null;

        overlayEl.addEventListener('pointerdown', (ev) => {
          if (!selecting || ev.button !== 0) return;
          ev.preventDefault();
          ev.stopPropagation();
          const rect = overlayEl.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          try { overlayEl.setPointerCapture(ev.pointerId); } catch {}
          pressState = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, moved: false, rect };
        });

        overlayEl.addEventListener('pointermove', (ev) => {
          if (!selecting) return;
          const rect = pressState?.rect || overlayEl.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const cx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
          const cy = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
          if (pressState && ev.pointerId === pressState.id && draftPoints.length === 0) {
            if (Math.hypot(ev.clientX - pressState.x0, ev.clientY - pressState.y0) >= 6) {
              pressState.moved = true;
              const x1 = Math.max(rect.left, Math.min(rect.right, ev.clientX));
              const y1 = Math.max(rect.top, Math.min(rect.bottom, ev.clientY));
              dragRectPreview = {
                nx0: Math.max(0, Math.min(1, (Math.min(pressState.x0, x1) - rect.left) / rect.width)),
                ny0: Math.max(0, Math.min(1, (Math.min(pressState.y0, y1) - rect.top) / rect.height)),
                nx1: Math.max(0, Math.min(1, (Math.max(pressState.x0, x1) - rect.left) / rect.width)),
                ny1: Math.max(0, Math.min(1, (Math.max(pressState.y0, y1) - rect.top) / rect.height))
              };
              syncBoxesVisibility();
              return;
            }
          }
          if (draftPoints.length > 0) {
            cursorNorm = { x: cx, y: cy };
            syncBoxesVisibility();
          }
        });

        const handlePointerUp = async (ev) => {
          if (!pressState || ev.pointerId !== pressState.id) return;
          const r = pressState.rect;
          const wasDrag = pressState.moved && draftPoints.length === 0;
          const px0 = pressState.x0;
          const py0 = pressState.y0;
          pressState = null;
          dragRectPreview = null;

          const x1 = Math.max(r.left, Math.min(r.right, ev.clientX));
          const y1 = Math.max(r.top, Math.min(r.bottom, ev.clientY));

          if (wasDrag) {
            const nx0 = Math.max(0, Math.min(1, (Math.min(px0, x1) - r.left) / r.width));
            const ny0 = Math.max(0, Math.min(1, (Math.min(py0, y1) - r.top) / r.height));
            const nx1 = Math.max(0, Math.min(1, (Math.max(px0, x1) - r.left) / r.width));
            const ny1 = Math.max(0, Math.min(1, (Math.max(py0, y1) - r.top) / r.height));
            await commitPolygonPoints([
              { x: nx0, y: ny0 },
              { x: nx1, y: ny0 },
              { x: nx1, y: ny1 },
              { x: nx0, y: ny1 }
            ], r, 'rect');
            return;
          }

          const pt = {
            x: Math.max(0, Math.min(1, (x1 - r.left) / r.width)),
            y: Math.max(0, Math.min(1, (y1 - r.top) / r.height))
          };
          if (draftPoints.length >= 3) {
            const distStartPx = Math.hypot((pt.x - draftPoints[0].x) * r.width, (pt.y - draftPoints[0].y) * r.height);
            if (distStartPx <= 14 || ev.detail >= 2) {
              await commitPolygonPoints(draftPoints.slice(), r, 'polygon');
              return;
            }
          }
          const prevPt = draftPoints[draftPoints.length - 1];
          if (!prevPt || Math.hypot((pt.x - prevPt.x) * r.width, (pt.y - prevPt.y) * r.height) > 2) {
            draftPoints.push(pt);
            cursorNorm = pt;
          }
          syncBoxesVisibility();
          renderPanel(false);
        };

        overlayEl.addEventListener('pointerup', (ev) => { void handlePointerUp(ev); });
        overlayEl.addEventListener('pointercancel', () => {
          pressState = null;
          dragRectPreview = null;
          syncBoxesVisibility();
        });
        document.addEventListener('keydown', (ev) => {
          if (!selecting || !draftPoints.length) return;
          if (ev.key === 'Enter' && draftPoints.length >= 3) {
            ev.preventDefault();
            void commitPolygonPoints(draftPoints.slice(), overlayEl?.getBoundingClientRect(), 'polygon');
          } else if (ev.key === 'Escape') {
            draftPoints = [];
            cursorNorm = null;
            syncBoxesVisibility();
            renderPanel(false);
          }
        });
        stageEl.appendChild(overlayEl);

        if (mediaKind === 'video') {
          const vid = stageEl.querySelector('video');
          if (vid) vid.addEventListener('timeupdate', () => syncBoxesVisibility());
        }
      }
      if (!panelEl) {
        panelEl = document.createElement('div');
        panelEl.className = 'mcp-annot-panel';
        card.appendChild(panelEl);
      }
    };

    const setSelecting = (next) => {
      selecting = Boolean(next);
      if (!selecting) {
        draftPoints = [];
        cursorNorm = null;
        dragRectPreview = null;
      }
      if (selecting && card.classList.contains('is-collapsed')) {
        setMediaCardCollapsed(card, false, true);
      }
      ensureOverlayAndPanelMounted();
      annotBtn.setAttribute('aria-pressed', selecting ? 'true' : 'false');
      annotBtn.textContent = selecting ? '✓ Selecting Area' : (annotations.length ? `✎ Edit (${annotations.length})` : '✎ Select & Comment');
      overlayEl.classList.toggle('is-selecting', selecting);
      if (selecting && mediaKind === 'video') {
        const vid = stageEl.querySelector('video');
        if (vid) { try { vid.pause(); } catch {} }
      }
      syncBoxesVisibility();
      renderPanel(false);
    };

    annotBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setSelecting(!selecting);
    });

    hostControls.insertBefore(annotBtn, hostControls.firstChild);
    card._mcpAnnotator = {
      annotations,
      setSelecting,
      getAnnotations: () => annotations.slice()
    };
  }

  function syncTurnMediaControls(responseEl) {
    if (!responseEl) return;
    const cards = [...responseEl.querySelectorAll('.mcp-inline-media-card')];
    let bar = responseEl.querySelector('.mcp-media-turn-controls');
    if (cards.length < 2) {
      if (bar) bar.remove();
      return;
    }
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'mcp-inline-media-gallery mcp-media-turn-controls';
      const lbl = document.createElement('span');
      lbl.className = 'mcp-media-turn-label';
      const actions = document.createElement('div');
      actions.className = 'mcp-media-turn-actions';

      const mkGroupBtn = (txt, collapseTarget) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mcp-collapse-toggle-btn';
        b.setAttribute('aria-expanded', collapseTarget ? 'true' : 'false');
        b.textContent = txt;
        b.addEventListener('click', () => {
          for (const c of responseEl.querySelectorAll('.mcp-inline-media-card')) {
            setMediaCardCollapsed(c, collapseTarget, true);
          }
          refreshTurnMediaControlSummary(responseEl);
        });
        return b;
      };
      actions.append(
        mkGroupBtn('▾ Collapse All', true),
        mkGroupBtn('▸ Reveal All', false)
      );
      bar.append(lbl, actions);
      const firstAnchor = cards[0].closest('.mcp-inline-media-gallery:not(.mcp-media-turn-controls)') || cards[0];
      if (firstAnchor && firstAnchor.parentNode) {
        firstAnchor.parentNode.insertBefore(bar, firstAnchor);
      } else {
        responseEl.appendChild(bar);
      }
    }
    refreshTurnMediaControlSummary(responseEl);
  }

  function toLoopbackMediaUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl, location.origin);
      if (parsed.pathname.startsWith('/media/') && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
        return 'http://127.0.0.1:8787' + parsed.pathname + parsed.search;
      }
    } catch {}
    return null;
  }

  function toGuiMediaUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl, location.origin);
      const idx = parsed.pathname.indexOf('/media/');
      if (idx >= 0) {
        let rel = decodeURIComponent(parsed.pathname.slice(idx + 7));
        const parts = rel.split('/');
        if (parts.length > 1 && /^[a-f0-9]{32,64}$/i.test(parts[0])) rel = parts.slice(1).join('/');
        const qp = new URLSearchParams();
        qp.set('path', rel);
        for (const k of ['ws', 'hq', 'hd', 'full', 'raw', 'preview', 'quality', 'maxDim', 'node']) {
          const v = parsed.searchParams.get(k);
          if (v !== null && v !== '') qp.set(k, v);
        }
        return 'http://127.0.0.1:8788/api/media?' + qp.toString();
      }
    } catch {}
    return null;
  }

  function urlHasExplicitQuality(rawUrl) {
    return typeof rawUrl === 'string' && /[?&](?:full=1|raw=1|hq=1|hd=1|preview=0|quality=(?:hq|hd|high|uhd|4k|full|raw|original|lossless)|maxDim=\d+)/i.test(rawUrl);
  }

  function inferMediaQualityRank(rawUrl, meta = null) {
    const mq = String(meta?.mediaQuality || '').toLowerCase();
    if (mq === 'full' || meta?.fullImageHydrated) return 3;
    if (mq === 'hq' || mq === 'hd') return 2;
    if (meta && meta.previewCompressed === false) return 3;
    if (!meta && typeof rawUrl === 'string') {
      if (/[?&](?:full=1|raw=1|preview=0|quality=(?:full|raw|original|lossless))(?:[&#]|$)/i.test(rawUrl)) return 3;
      if (/[?&](?:hq=1|hd=1|quality=(?:hq|hd|high|uhd|4k))(?:[&#]|$)/i.test(rawUrl)) return 2;
    }
    return 1;
  }

  function buildHighResMediaUrl(rawUrl, tier = 'full') {
    const norm = normalizeMediaUrl(rawUrl);
    if (!norm) return '';
    try {
      const u = new URL(norm, location.origin);
      u.searchParams.delete('preview');
      if (tier === 'hq') {
        u.searchParams.delete('full');
        u.searchParams.set('hq', '1');
      } else {
        u.searchParams.delete('hq');
        u.searchParams.set('full', '1');
      }
      return u.toString();
    } catch {
      const clean = norm.replace(/([?&])preview=1(&?)/g, (m, p1, p2) => (p2 ? p1 : ''));
      const param = tier === 'hq' ? 'hq=1' : 'full=1';
      return clean + (clean.includes('?') ? '&' : '?') + param;
    }
  }

  function appendQualityParamsFromRaw(baseUrl, rawQuerySource = '', forcedKind = '') {
    if (!baseUrl) return baseUrl;
    const extras = new URLSearchParams();
    const fk = String(forcedKind || '').toLowerCase();
    if (fk === 'full' || fk === 'raw') extras.set('full', '1');
    else if (fk === 'hq' || fk === 'hd') extras.set('hq', '1');
    const qIdx = String(rawQuerySource || '').indexOf('?');
    if (qIdx >= 0) {
      const sp = new URLSearchParams(String(rawQuerySource).slice(qIdx + 1));
      for (const k of ['hq', 'hd', 'full', 'raw', 'preview', 'quality', 'maxDim']) {
        const v = sp.get(k);
        if (v !== null && v !== '') extras.set(k, v);
      }
    }
    const suffix = extras.toString();
    if (!suffix) return baseUrl;
    try {
      const u = new URL(normalizeMediaUrl(baseUrl), location.origin);
      for (const [k, v] of extras.entries()) {
        if (k === 'full' || k === 'raw' || k === 'hq' || k === 'hd') u.searchParams.delete('preview');
        u.searchParams.set(k, v);
      }
      return baseUrl.startsWith('/') ? (u.pathname + u.search) : u.toString();
    } catch {
      return baseUrl + (baseUrl.includes('?') ? '&' : '?') + suffix;
    }
  }

  function normalizeMediaUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim().replace(/[),.;\]>\x60'"]+$/, '');
    if (!trimmed) return '';
    if (trimmed.startsWith('/media/')) return 'http://127.0.0.1:8787' + trimmed;
    if (trimmed.startsWith('/api/media')) return 'http://127.0.0.1:8788' + trimmed;
    return trimmed;
  }

  function canonicalMediaKey(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return '';
    const norm = normalizeMediaUrl(rawUrl);
    try {
      const u = new URL(norm, location.origin);
      const ws = (u.searchParams.get('ws') || '').trim();
      const wsSuffix = ws ? ('?ws=' + encodeURIComponent(ws)) : '';
      const idx = u.pathname.indexOf('/media/');
      if (idx >= 0) {
        let rel = decodeURIComponent(u.pathname.slice(idx + 7)).replaceAll('\\', '/').replace(/^\/+/, '');
        const parts = rel.split('/');
        if (parts.length > 1 && /^[a-f0-9]{32,64}$/i.test(parts[0])) rel = parts.slice(1).join('/');
        return '/media/' + rel + wsSuffix;
      }
      if (u.pathname === '/api/media') {
        const p = (u.searchParams.get('path') || '').replaceAll('\\', '/').replace(/^\/+/, '');
        if (p) return '/media/' + p + wsSuffix;
      }
    } catch {}
    return norm;
  }

  function getCachedDataUri(urlOrKey) {
    if (!urlOrKey) return null;
    const direct = mediaDataUriCache.get(urlOrKey);
    if (direct) return direct;
    if (urlHasExplicitQuality(urlOrKey)) return null;
    const mKey = canonicalMediaKey(urlOrKey);
    return mKey ? (mediaDataUriCache.get(mKey) || null) : null;
  }

  const MAX_DATA_URI_CACHE_ENTRIES = 8;
  const MAX_DATA_URI_TOTAL_CHARS = 12 * 1024 * 1024;
  const MAX_MEDIA_PATH_CACHE_ENTRIES = 32;
  const MAX_MEDIA_BLOB_CACHE_ENTRIES = 6;
  let mediaDataUriTotalChars = 0;

  function setMediaPathCacheBounded(key, val) {
    if (!key) return;
    if (mediaByPathCache.has(key)) mediaByPathCache.delete(key);
    mediaByPathCache.set(key, val);
    while (mediaByPathCache.size > MAX_MEDIA_PATH_CACHE_ENTRIES) {
      const oldest = mediaByPathCache.keys().next().value;
      if (!oldest) break;
      mediaByPathCache.delete(oldest);
    }
  }

  function setCachedDataUri(urlOrKey, dataUri) {
    if (!urlOrKey || typeof dataUri !== 'string' || !dataUri.startsWith('data:')) return;
    const putOne = (k, v) => {
      if (!k) return;
      if (mediaDataUriCache.has(k)) {
        mediaDataUriTotalChars -= (mediaDataUriCache.get(k)?.length || 0);
        mediaDataUriCache.delete(k);
      }
      mediaDataUriCache.set(k, v);
      mediaDataUriTotalChars += v.length;
    };
    const mKey = canonicalMediaKey(urlOrKey);
    if (mKey && !urlHasExplicitQuality(urlOrKey)) {
      putOne(mKey, dataUri);
    } else {
      putOne(urlOrKey, dataUri);
      if (mKey && mKey !== urlOrKey) putOne(mKey, dataUri);
    }
    while (mediaDataUriCache.size > 1 && (mediaDataUriCache.size > MAX_DATA_URI_CACHE_ENTRIES || mediaDataUriTotalChars > MAX_DATA_URI_TOTAL_CHARS)) {
      const oldestKey = mediaDataUriCache.keys().next().value;
      if (!oldestKey) break;
      mediaDataUriTotalChars -= (mediaDataUriCache.get(oldestKey)?.length || 0);
      mediaDataUriCache.delete(oldestKey);
    }
  }

  function isStreamMediaUrl(u) {
    if (typeof u !== 'string' || !u) return false;
    if (/\.(?:mp4|webm|mov|ogv|mp3|wav|ogg)(?:[?&#]|$)/i.test(u)) return true;
    try {
      return /\.(?:mp4|webm|mov|ogv|mp3|wav|ogg)(?:[?&#]|$)/i.test(decodeURIComponent(u));
    } catch {
      return false;
    }
  }

  function isBlobUrlReferencedInDom(blobUrl) {
    if (!blobUrl) return false;
    for (const el of document.querySelectorAll('video, audio, img, a')) {
      if (el.src === blobUrl || el.href === blobUrl || el.getAttribute('data-mcp-bound-src') === blobUrl) return true;
    }
    return false;
  }

  function dataUriToBlobUrl(dataUri, cacheKey = '') {
    if (typeof dataUri !== 'string' || !dataUri.startsWith('data:')) return null;
    try {
      const commaIdx = dataUri.indexOf(',');
      if (commaIdx < 0) return null;
      const header = dataUri.slice(5, commaIdx);
      const mime = header.split(';')[0] || 'application/octet-stream';
      const baseKey = canonicalMediaKey(cacheKey) || cacheKey || dataUri.slice(0, 96);
      const blobCacheKey = `${baseKey}::${mime}::${dataUri.length}::${dataUri.slice(-24)}`;
      if (mediaBlobUrlCache.has(blobCacheKey)) {
        const hit = mediaBlobUrlCache.get(blobCacheKey);
        mediaBlobUrlCache.delete(blobCacheKey);
        mediaBlobUrlCache.set(blobCacheKey, hit);
        return hit;
      }
      const isBase64 = header.includes(';base64');
      const rawPayload = dataUri.slice(commaIdx + 1);
      let bytes;
      if (isBase64) {
        const binStr = atob(rawPayload);
        bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      } else {
        bytes = new TextEncoder().encode(decodeURIComponent(rawPayload));
      }
      const blob = new Blob([bytes], { type: mime });
      const blobUrl = URL.createObjectURL(blob);
      mediaBlobUrlCache.set(blobCacheKey, blobUrl);
      if (mediaBlobUrlCache.size > MAX_MEDIA_BLOB_CACHE_ENTRIES) {
        for (const [oldKey, oldUrl] of [...mediaBlobUrlCache.entries()]) {
          if (mediaBlobUrlCache.size <= MAX_MEDIA_BLOB_CACHE_ENTRIES) break;
          if (!isBlobUrlReferencedInDom(oldUrl)) {
            try { URL.revokeObjectURL(oldUrl); } catch {}
            mediaBlobUrlCache.delete(oldKey);
          }
        }
      }
      return blobUrl;
    } catch {
      return null;
    }
  }

  function applyHydratedDataUriToDom(mediaEl, cleanUrl, dataUri, meta = null) {
    if (!dataUri || !dataUri.startsWith('data:')) return;
    const mKey = canonicalMediaKey(cleanUrl);
    const prevMeta = mKey ? mediaMetaCache.get(mKey) : null;
    const isImageDataUri = dataUri.startsWith('data:image/');
    const isStreamDataUri = dataUri.startsWith('data:video/') || dataUri.startsWith('data:audio/');
    const incomingPreview = Boolean(meta ? meta.previewCompressed : (prevMeta?.previewCompressed && !prevMeta?.fullStreamHydrated && !prevMeta?.fullImageHydrated));
    const incomingImgRank = isImageDataUri ? inferMediaQualityRank(cleanUrl, meta) : 1;
    if (prevMeta?.fullStreamHydrated && incomingPreview) {
      return;
    }
    if (isImageDataUri && (prevMeta?.imageQualityRank || 0) >= 2 && incomingImgRank < (prevMeta?.imageQualityRank || 0)) {
      return;
    }
    setCachedDataUri(cleanUrl, dataUri);
    if (mKey) {
      const nextMeta = { ...(prevMeta || {}), ...(meta || {}) };
      if (isStreamDataUri && !incomingPreview) {
        nextMeta.fullStreamHydrated = true;
        nextMeta.previewCompressed = false;
      }
      if (isImageDataUri) {
        nextMeta.imageQualityRank = Math.max(prevMeta?.imageQualityRank || 0, incomingImgRank);
        if (nextMeta.imageQualityRank >= 3) {
          nextMeta.fullImageHydrated = true;
          nextMeta.previewCompressed = false;
        }
      }
      mediaMetaCache.set(mKey, nextMeta);
    }
    const resolvedMeta = mKey ? mediaMetaCache.get(mKey) : meta;
    const preCardCandidates = new Set([
      ...document.querySelectorAll('.mcp-inline-media-card[data-media-src="' + CSS.escape(cleanUrl) + '"]'),
      ...(mKey ? document.querySelectorAll('.mcp-inline-media-card[data-media-key="' + CSS.escape(mKey) + '"]') : []),
      ...(mKey && stripKeyWs(mKey) !== mKey ? document.querySelectorAll('.mcp-inline-media-card[data-media-key="' + CSS.escape(stripKeyWs(mKey)) + '"]') : [])
    ]);
    const preLinkSelector = mKey
      ? 'a[data-mcp-media-key="' + CSS.escape(mKey) + '"], a[data-mcp-media-link="' + CSS.escape(cleanUrl) + '"]'
      : 'a[data-mcp-media-link="' + CSS.escape(cleanUrl) + '"]';
    const preChatLinks = document.querySelectorAll(preLinkSelector);
    if (!mediaEl && preCardCandidates.size === 0 && preChatLinks.length === 0) {
      return;
    }
    const useBlob = isStreamDataUri
      ? (!isFixture && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function')
      : (!isFixture && location.protocol === 'https:');
    const needsStreamOrLinkBlob = isStreamDataUri
      || (mediaEl && (mediaEl.tagName === 'VIDEO' || mediaEl.tagName === 'AUDIO'))
      || preChatLinks.length > 0
      || [...preCardCandidates].some(c => Boolean(c.querySelector('video, audio')));
    const blobUrl = (useBlob && needsStreamOrLinkBlob) ? dataUriToBlobUrl(dataUri, mKey || cleanUrl) : null;
    const safeGuiHref = toGuiMediaUrl(cleanUrl) || cleanUrl;
    const navHref = blobUrl || (isFixture ? dataUri : safeGuiHref);
    const syncMediaElement = (el) => {
      if (!el) return;
      if (el.tagName === 'VIDEO' && isImageDataUri) {
        if (el.getAttribute('data-mcp-video-quality') === 'full' && !el.error) return;
        const fallbackImg = document.createElement('img');
        fallbackImg.alt = el.getAttribute('data-media-raw-src') || 'Video Storyboard Preview';
        fallbackImg.setAttribute('data-media-raw-src', el.getAttribute('data-media-raw-src') || cleanUrl);
        fallbackImg.src = dataUri;
        fallbackImg.setAttribute('data-mcp-hydrated', 'data-uri');
        el.replaceWith(fallbackImg);
        return;
      }
      const isStreamTag = el.tagName === 'VIDEO' || el.tagName === 'AUDIO';
      if (isStreamTag && el.getAttribute('data-mcp-video-quality') === 'full' && incomingPreview && !el.error) {
        return;
      }
      const targetSrc = isStreamTag
        ? (blobUrl || (isFixture ? dataUri : (dataUriToBlobUrl(dataUri, mKey || cleanUrl) || '')))
        : dataUri;
      if (!targetSrc) return;
      const prevBoundSrc = el.getAttribute('data-mcp-bound-src') || '';
      const currentAttrSrc = el.getAttribute('src') || '';
      if (isStreamTag && (prevBoundSrc === targetSrc || currentAttrSrc === targetSrc) && !el.error) {
        el.setAttribute('data-mcp-bound-src', targetSrc);
        el.style.visibility = '';
        el.style.display = '';
        el.setAttribute('data-mcp-hydrated', 'data-uri');
        return;
      }
      if (isStreamTag && prevBoundSrc && prevBoundSrc !== targetSrc && !el.paused && !el.ended && !el.error) {
        el._mcpPendingFullSrc = targetSrc;
        if (!el.hasAttribute('data-mcp-upgrade-listener')) {
          el.setAttribute('data-mcp-upgrade-listener', '1');
          el.addEventListener('ended', () => {
            if (el._mcpPendingFullSrc && el.getAttribute('data-mcp-bound-src') !== el._mcpPendingFullSrc) {
              const nextSrc = el._mcpPendingFullSrc;
              el._mcpPendingFullSrc = null;
              el.setAttribute('data-mcp-bound-src', nextSrc);
              el.setAttribute('data-mcp-video-quality', 'full');
              el.src = nextSrc;
              try { el.load(); } catch {}
            }
          }, { once: true });
        }
        return;
      }
      el.setAttribute('data-mcp-bound-src', targetSrc);
      if (isStreamTag) {
        el.setAttribute('data-mcp-video-quality', incomingPreview ? 'preview' : 'full');
      }
      if (!isStreamTag && currentAttrSrc === targetSrc) {
        el.style.visibility = '';
        el.style.display = '';
        el.setAttribute('data-mcp-hydrated', 'data-uri');
        return;
      }
      el.src = targetSrc;
      el.style.visibility = '';
      el.style.display = '';
      el.setAttribute('data-mcp-hydrated', 'data-uri');
      if (isStreamTag) {
        try { el.load(); } catch {}
      }
    };
    if (mediaEl) syncMediaElement(mediaEl);
    const targetWs = extractWsFromUrl(cleanUrl);
    const baseKeyNoWs = mKey ? stripKeyWs(mKey) : '';
    const cardCandidates = new Set([
      ...document.querySelectorAll('.mcp-inline-media-card[data-media-src="' + CSS.escape(cleanUrl) + '"]'),
      ...(mKey ? document.querySelectorAll('.mcp-inline-media-card[data-media-key="' + CSS.escape(mKey) + '"]') : []),
      ...(baseKeyNoWs && baseKeyNoWs !== mKey ? document.querySelectorAll('.mcp-inline-media-card[data-media-key="' + CSS.escape(baseKeyNoWs) + '"]') : [])
    ]);
    for (const card of cardCandidates) {
      if (card.classList.contains('mcp-studio-card')) continue;
      const cardKey = card.getAttribute('data-media-key') || '';
      const cardWs = extractWsFromUrl(cardKey) || extractWsFromUrl(card.getAttribute('data-media-src') || '');
      if (targetWs && cardWs && cardWs !== targetWs) continue;
      if (!cardWs && targetWs) {
        const ownerResp = card.closest(RESPONSE_SELECTOR);
        const ownerWs = ownerResp ? inferTurnWorkspace(ownerResp) : '';
        if (ownerWs && ownerWs !== targetWs) continue;
        if (mKey) card.setAttribute('data-media-key', mKey);
      }
      const innerMedia = card.querySelector('img, video, audio');
      if (innerMedia && innerMedia !== mediaEl) syncMediaElement(innerMedia);
      const qRank = resolvedMeta?.imageQualityRank || 1;
      card.setAttribute('data-mcp-quality', qRank >= 3 ? 'full' : (qRank === 2 ? 'hq' : 'preview'));
      if (resolvedMeta?.previewCompressed && !resolvedMeta?.fullStreamHydrated && !resolvedMeta?.fullImageHydrated) {
        card.setAttribute('data-mcp-preview-compressed', 'true');
        const capLabel = card.querySelector('.mcp-inline-media-caption > span');
        let badge = capLabel ? capLabel.querySelector('.mcp-preview-badge') : null;
        if (capLabel && !badge) {
          badge = document.createElement('span');
          badge.className = 'mcp-preview-badge';
          capLabel.appendChild(badge);
        }
        if (badge) {
          badge.classList.toggle('is-hd', qRank >= 2);
          badge.textContent = qRank >= 2
            ? '✨ 4K HQ Preview'
            : (resolvedMeta.originalSize > 0
              ? '⚡ 2K Preview (Orig: ' + formatMediaBytes(resolvedMeta.originalSize) + ')'
              : '⚡ 2K Preview');
        }
      } else if (resolvedMeta?.fullStreamHydrated || resolvedMeta?.fullImageHydrated || qRank >= 3) {
        card.removeAttribute('data-mcp-preview-compressed');
        const capLabel = card.querySelector('.mcp-inline-media-caption > span');
        let badge = capLabel ? capLabel.querySelector('.mcp-preview-badge') : null;
        if (badge) {
          badge.className = 'mcp-preview-badge is-hd';
          badge.textContent = '✨ Lossless Original';
        }
      }
      if (typeof card._mcpSyncQualityUi === 'function') {
        try { card._mcpSyncQualityUi(resolvedMeta); } catch {}
      }
      for (const a of card.querySelectorAll('a.mcp-open-full-link, a.mcp-download-link')) {
        const isDl = a.classList.contains('mcp-download-link');
        a.href = (!blobUrl && !isFixture && isDl && safeGuiHref.startsWith('http') && !safeGuiHref.includes('download='))
          ? (safeGuiHref + (safeGuiHref.includes('?') ? '&' : '?') + 'download=1')
          : navHref;
        delete a._mcpDataUri;
        if (!a.hasAttribute('data-mcp-fresh-blob-bound')) {
          a.setAttribute('data-mcp-fresh-blob-bound', '1');
          a.addEventListener('click', () => {
            const liveDataUri = getCachedDataUri(cleanUrl) || (mKey ? mediaDataUriCache.get(mKey) : null);
            if (!liveDataUri || !liveDataUri.startsWith('data:')) return;
            try {
              const cIdx = liveDataUri.indexOf(',');
              if (cIdx < 0) return;
              const hdr = liveDataUri.slice(5, cIdx);
              const mime = hdr.split(';')[0] || 'application/octet-stream';
              const bStr = atob(liveDataUri.slice(cIdx + 1));
              const u8 = new Uint8Array(bStr.length);
              for (let i = 0; i < bStr.length; i++) u8[i] = bStr.charCodeAt(i);
              const freshBlobUrl = URL.createObjectURL(new Blob([u8], { type: mime }));
              a.href = freshBlobUrl;
              setTimeout(() => { try { URL.revokeObjectURL(freshBlobUrl); } catch {} }, 120000);
            } catch {}
          });
        }
      }
    }
    const linkSelector = mKey
      ? 'a[data-mcp-media-key="' + CSS.escape(mKey) + '"], a[data-mcp-media-link="' + CSS.escape(cleanUrl) + '"]'
      : 'a[data-mcp-media-link="' + CSS.escape(cleanUrl) + '"]';
    for (const chatLink of document.querySelectorAll(linkSelector)) {
      chatLink.href = navHref;
      chatLink.target = '_blank';
      chatLink.rel = 'noopener noreferrer';
    }
  }

  const FAILED_MEDIA_TTL_MS = 5 * 60 * 1000;
  const failedMediaUrls = new Map();
  function isMediaFetchSuppressed(key) {
    if (!key) return false;
    const until = failedMediaUrls.get(key) || 0;
    if (until > Date.now()) return true;
    if (until > 0) failedMediaUrls.delete(key);
    return false;
  }
  function markMediaFetchNotFound(key) {
    if (!key) return;
    if (failedMediaUrls.size >= 512) failedMediaUrls.delete(failedMediaUrls.keys().next().value);
    failedMediaUrls.set(key, Date.now() + FAILED_MEDIA_TTL_MS);
  }

  function upgradeImgToDataUri(img, cleanUrl, preloadedDataUri = null) {
    if (!img || !cleanUrl) return;
    const isStreamEl = img.tagName === 'VIDEO' || img.tagName === 'AUDIO' || isStreamMediaUrl(cleanUrl);
    const wantsExplicitQuality = !isStreamEl && urlHasExplicitQuality(cleanUrl);
    const desiredImgRank = wantsExplicitQuality ? inferMediaQualityRank(cleanUrl, null) : 1;
    const mKey = canonicalMediaKey(cleanUrl);
    const failKey = mKey || cleanUrl;
    if (!preloadedDataUri && isMediaFetchSuppressed(failKey)) return;
    const knownMeta = mKey ? mediaMetaCache.get(mKey) : null;
    const cached = preloadedDataUri || getCachedDataUri(cleanUrl) || (!wantsExplicitQuality && mKey ? mediaDataUriCache.get(mKey) : null);
    if (cached && cached.startsWith('data:')) {
      applyHydratedDataUriToDom(img, cleanUrl, cached, knownMeta);
      const isAlreadyFullStream = !isStreamEl
        || Boolean(knownMeta?.fullStreamHydrated)
        || (!knownMeta?.previewCompressed && (cached.startsWith('data:video/mp4') || cached.startsWith('data:audio/')));
      const satisfiesImageQuality = isStreamEl || !wantsExplicitQuality || (knownMeta?.imageQualityRank || 0) >= desiredImgRank || Boolean(mediaDataUriCache.get(cleanUrl));
      if ((isAlreadyFullStream && satisfiesImageQuality) || (isFixture && !window.__MCP_ALLOW_FIXTURE_FETCH)) {
        return;
      }
    }
    if (isFixture && !window.__MCP_ALLOW_FIXTURE_FETCH) return;
    const fetchAttr = isStreamEl ? 'data-mcp-fetching-full' : (wantsExplicitQuality ? 'data-mcp-fetching-hq' : 'data-mcp-fetching');
    if (img.getAttribute(fetchAttr) === cleanUrl) return;
    img.setAttribute(fetchAttr, cleanUrl);
    const maxInlineBytes = isStreamEl ? (96 * 1024 * 1024) : (32 * 1024 * 1024);
    const clearFetchAttr = () => {
      img.removeAttribute(fetchAttr);
    };
    const runDirectCorsFetch = () => {
      const rawCandidates = [];
      const guiUrl = toGuiMediaUrl(cleanUrl);
      if (guiUrl) {
        rawCandidates.push(guiUrl);
      }
      const loopback = toLoopbackMediaUrl(cleanUrl);
      if (loopback) rawCandidates.push(loopback);
      rawCandidates.push(cleanUrl);
      if (guiUrl && !guiUrl.includes('node=peer')) {
        rawCandidates.push(guiUrl + '&node=peer');
      }
      const candidates = [];
      const wantsExplicitPreview = /[?&]preview=1(?:[&#]|$)/i.test(cleanUrl);
      for (const c of rawCandidates) {
        if (isStreamEl) {
          if (/^http:\/\/(?:127\.0\.0\.1|localhost):/i.test(c) && !c.includes('full=')) {
            candidates.push(c + (c.includes('?') ? '&' : '?') + 'full=1');
          }
          if (!candidates.includes(c)) candidates.push(c);
        } else if (wantsExplicitQuality || wantsExplicitPreview) {
          if (!candidates.includes(c)) candidates.push(c);
        } else {
          if (/^http:\/\/(?:127\.0\.0\.1|localhost):/i.test(c)) {
            candidates.push(c + (c.includes('?') ? '&' : '?') + 'full=1');
            candidates.push(c + (c.includes('?') ? '&' : '?') + 'hq=1');
          }
          if (!candidates.includes(c)) candidates.push(c);
        }
      }
      (async () => {
        try {
          for (const candidateUrl of candidates) {
            try {
              const res = await fetch(candidateUrl, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
              if (!res.ok) continue;
              const previewCompressed = res.headers.get('x-mcp-preview-compressed') === '1';
              const mediaQuality = (res.headers.get('x-mcp-media-quality') || (previewCompressed ? 'preview' : 'full')).trim();
              const originalSize = Number(res.headers.get('x-mcp-original-size') || 0);
              const width = Number(res.headers.get('x-mcp-image-width') || 0);
              const height = Number(res.headers.get('x-mcp-image-height') || 0);
              const originalWidth = Number(res.headers.get('x-mcp-original-width') || 0);
              const originalHeight = Number(res.headers.get('x-mcp-original-height') || 0);
              const blob = await res.blob();
              if (!blob || blob.size > maxInlineBytes) continue;
              const dataUri = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
              });
              if (dataUri && dataUri.startsWith('data:')) {
                applyHydratedDataUriToDom(img, cleanUrl, dataUri, { previewCompressed, mediaQuality, originalSize, width, height, originalWidth, originalHeight });
                return;
              }
            } catch {}
          }
        } finally {
          clearFetchAttr();
        }
      })();
    };
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try {
        const fetchTarget = (isStreamEl && !cleanUrl.includes('full='))
          ? (cleanUrl + (cleanUrl.includes('?') ? '&' : '?') + 'full=1')
          : cleanUrl;
        chrome.runtime.sendMessage({ type: 'MCP_FETCH_MEDIA_DATA_URI', url: fetchTarget }, resp => {
          if (!chrome.runtime?.lastError && resp?.ok && typeof resp.dataUri === 'string' && resp.dataUri.startsWith('data:')) {
            clearFetchAttr();
            applyHydratedDataUriToDom(img, cleanUrl, resp.dataUri, {
              previewCompressed: Boolean(resp.previewCompressed),
              mediaQuality: resp.mediaQuality || (resp.previewCompressed ? 'preview' : 'full'),
              originalSize: Number(resp.originalSize || 0),
              width: Number(resp.width || 0),
              height: Number(resp.height || 0),
              originalWidth: Number(resp.originalWidth || 0),
              originalHeight: Number(resp.originalHeight || 0)
            });
            return;
          }
          if (!chrome.runtime?.lastError && (resp?.notFound || /\b(?:403|404|410)\b/.test(String(resp?.error || '')))) {
            markMediaFetchNotFound(failKey);
            clearFetchAttr();
            return;
          }
          if (!chrome.runtime?.lastError && resp && resp.ok === false && /^HTTP\s+\d{3}\b/i.test(String(resp.error || ''))) {
            clearFetchAttr();
            return;
          }
          runDirectCorsFetch();
        });
        return;
      } catch {}
    }
    runDirectCorsFetch();
  }

  function attachTwoFingerZoomPanController({
    stageEl,
    getTargets,
    getAnnotating = () => false,
    allowSingleFingerPan = true,
    useLayoutZoom: optsUseLayoutZoom = true,
    onCancelSingleDrag = null,
    onZoomChange = null,
    onRequestHd = null
  }) {
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let hdRequested = false;
    let singleDragging = false;
    let sx = 0, sy = 0;
    let touchActive = false;
    let tMx = 0, tMy = 0, tDist = 0, lastTap = 0;
    const ptrs = new Map();
    let pMx = 0, pMy = 0, pDist = 0;

    let baseLockedW = 0;
    let baseLockedH = 0;
    const useLayoutZoom = optsUseLayoutZoom !== false;

    const resolveTargets = () => {
      const list = typeof getTargets === 'function' ? getTargets() : (Array.isArray(getTargets) ? getTargets : []);
      return list.filter(Boolean);
    };

    const getBaseBox = () => {
      const vr = stageEl.getBoundingClientRect();
      const vw = vr.width || stageEl.offsetWidth || 480;
      const vh = vr.height || stageEl.offsetHeight || 360;
      const primary = resolveTargets()[0];
      if (useLayoutZoom && baseLockedW > 0 && baseLockedH > 0 && zoom > 1.001) {
        return { vw, vh, bw: baseLockedW, bh: baseLockedH };
      }
      const bw = (primary && primary.offsetWidth) || vw;
      const bh = (primary && primary.offsetHeight) || vh;
      return { vw, vh, bw, bh };
    };

    const clampPan = () => {
      if (zoom <= 1.001) {
        zoom = 1;
        panX = 0;
        panY = 0;
        return;
      }
      const { vw, vh, bw, bh } = getBaseBox();
      const maxX = Math.max((bw * (zoom - 1)) * 0.5, (bw * zoom - vw) * 0.5) + Math.min(vw, bw) * 0.12;
      const maxY = Math.max((bh * (zoom - 1)) * 0.5, (bh * zoom - vh) * 0.5) + Math.min(vh, bh) * 0.12;
      panX = Math.max(-maxX, Math.min(maxX, panX));
      panY = Math.max(-maxY, Math.min(maxY, panY));
    };

    const apply = () => {
      const primary = resolveTargets()[0];
      if (useLayoutZoom && zoom > 1.001 && baseLockedW <= 0 && primary) {
        const unzoomedW = primary.offsetWidth || stageEl.offsetWidth || 640;
        const unzoomedH = primary.offsetHeight || stageEl.offsetHeight || 420;
        if (unzoomedW > 16 && unzoomedH > 16) {
          baseLockedW = unzoomedW;
          baseLockedH = unzoomedH;
          stageEl.style.height = Math.round(stageEl.offsetHeight || unzoomedH) + 'px';
        }
      }
      clampPan();
      const zoomed = zoom > 1.001;
      if (useLayoutZoom && !zoomed) {
        baseLockedW = 0;
        baseLockedH = 0;
        stageEl.style.height = '';
      }
      stageEl.classList.toggle('is-zoomed', zoomed);
      stageEl.setAttribute('data-mcp-zoom', zoom.toFixed(3));
      stageEl.setAttribute('data-mcp-pan-x', panX.toFixed(1));
      stageEl.setAttribute('data-mcp-pan-y', panY.toFixed(1));
      if (useLayoutZoom && primary && primary.tagName === 'IMG' && resolveTargets().length === 1) {
        if (zoomed && baseLockedW > 0 && baseLockedH > 0) {
          primary.style.setProperty('max-width', 'none', 'important');
          primary.style.setProperty('max-height', 'none', 'important');
          primary.style.setProperty('width', `${(baseLockedW * zoom).toFixed(1)}px`, 'important');
          primary.style.setProperty('height', `${(baseLockedH * zoom).toFixed(1)}px`, 'important');
          primary.style.transform = `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px)`;
        } else {
          primary.style.removeProperty('max-width');
          primary.style.removeProperty('max-height');
          primary.style.removeProperty('width');
          primary.style.removeProperty('height');
          primary.style.transform = '';
        }
      } else {
        const tx = zoomed ? `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${zoom.toFixed(4)})` : '';
        for (const el of resolveTargets()) {
          el.style.transform = tx;
        }
      }
      if (zoom > 1.05 && !hdRequested && typeof onRequestHd === 'function') {
        hdRequested = true;
        try { onRequestHd(); } catch {}
      }
      if (typeof onZoomChange === 'function') {
        try { onZoomChange(zoom, panX, panY); } catch {}
      }
    };

    const setZoom = (nextZoom, focalClientX, focalClientY) => {
      const prev = zoom;
      const clamped = Math.max(1, Math.min(12, Number(nextZoom) || 1));
      if (clamped <= 1.001) {
        zoom = 1;
        panX = 0;
        panY = 0;
        apply();
        return;
      }
      if (typeof focalClientX === 'number' && typeof focalClientY === 'number') {
        const r = stageEl.getBoundingClientRect();
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        const ratio = clamped / Math.max(1, prev);
        panX = panX * ratio + (focalClientX - cx) * (1 - ratio);
        panY = panY * ratio + (focalClientY - cy) * (1 - ratio);
      } else if (prev > 1.001) {
        const ratio = clamped / prev;
        panX *= ratio;
        panY *= ratio;
      }
      zoom = clamped;
      apply();
    };

    const stepTwoFinger = (mx, my, dist, prevMx, prevMy, prevDist) => {
      const r = stageEl.getBoundingClientRect();
      const cx = r.left + r.width * 0.5;
      const cy = r.top + r.height * 0.5;
      const dmx = mx - prevMx;
      const dmy = my - prevMy;
      const rawScale = (prevDist > 8 && dist > 8) ? (dist / prevDist) : 1;
      const nextZ = Math.max(1, Math.min(8, zoom * rawScale));
      const ratio = nextZ / Math.max(1, zoom);
      panX = (panX + dmx) * ratio + (mx - cx) * (1 - ratio);
      panY = (panY + dmy) * ratio + (my - cy) * (1 - ratio);
      zoom = nextZ;
      apply();
    };

    stageEl.addEventListener('touchstart', (ev) => {
      if (getAnnotating()) return;
      if (ev.touches.length >= 2) {
        touchActive = true;
        singleDragging = false;
        if (onCancelSingleDrag) onCancelSingleDrag();
        ev.preventDefault();
        const t0 = ev.touches[0], t1 = ev.touches[1];
        tMx = (t0.clientX + t1.clientX) * 0.5;
        tMy = (t0.clientY + t1.clientY) * 0.5;
        tDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      } else if (ev.touches.length === 1 && allowSingleFingerPan) {
        touchActive = true;
        const t0 = ev.touches[0];
        const now = Date.now();
        if (now - lastTap < 280) {
          ev.preventDefault();
          setZoom(zoom > 1.2 ? 1 : 2.5, t0.clientX, t0.clientY);
          lastTap = 0;
          return;
        }
        lastTap = now;
        if (zoom > 1.001) {
          singleDragging = true;
          sx = t0.clientX - panX;
          sy = t0.clientY - panY;
        }
      }
    }, { passive: false });

    stageEl.addEventListener('touchmove', (ev) => {
      if (getAnnotating()) return;
      if (ev.touches.length >= 2) {
        ev.preventDefault();
        const t0 = ev.touches[0], t1 = ev.touches[1];
        const mx = (t0.clientX + t1.clientX) * 0.5;
        const my = (t0.clientY + t1.clientY) * 0.5;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        stepTwoFinger(mx, my, dist, tMx, tMy, tDist);
        tMx = mx; tMy = my; tDist = dist;
      } else if (ev.touches.length === 1 && allowSingleFingerPan && singleDragging && zoom > 1.001) {
        ev.preventDefault();
        panX = ev.touches[0].clientX - sx;
        panY = ev.touches[0].clientY - sy;
        apply();
      }
    }, { passive: false });

    const onTouchEnd = (ev) => {
      if (ev.touches.length >= 2) {
        const t0 = ev.touches[0], t1 = ev.touches[1];
        tMx = (t0.clientX + t1.clientX) * 0.5;
        tMy = (t0.clientY + t1.clientY) * 0.5;
        tDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      } else if (ev.touches.length === 1) {
        tDist = 0;
        if (allowSingleFingerPan && zoom > 1.001) {
          singleDragging = true;
          sx = ev.touches[0].clientX - panX;
          sy = ev.touches[0].clientY - panY;
        }
      } else {
        singleDragging = false;
        tDist = 0;
        setTimeout(() => { touchActive = false; }, 60);
      }
    };
    stageEl.addEventListener('touchend', onTouchEnd);
    stageEl.addEventListener('touchcancel', onTouchEnd);

    stageEl.addEventListener('pointerdown', (ev) => {
      if (getAnnotating() || (touchActive && ev.pointerType === 'touch')) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (ptrs.size >= 2) {
        singleDragging = false;
        stageEl.classList.remove('is-dragging');
        stageEl.classList.add('is-panning');
        if (onCancelSingleDrag) onCancelSingleDrag();
        const arr = [...ptrs.values()];
        pMx = (arr[0].x + arr[1].x) * 0.5;
        pMy = (arr[0].y + arr[1].y) * 0.5;
        pDist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
      } else if (allowSingleFingerPan && zoom > 1.001) {
        singleDragging = true;
        stageEl.classList.add('is-dragging');
        try { stageEl.setPointerCapture?.(ev.pointerId); } catch {}
        sx = ev.clientX - panX;
        sy = ev.clientY - panY;
      }
    });

    stageEl.addEventListener('pointermove', (ev) => {
      if (getAnnotating() || (touchActive && ev.pointerType === 'touch')) return;
      if (ptrs.has(ev.pointerId)) ptrs.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (ptrs.size >= 2) {
        const arr = [...ptrs.values()];
        const mx = (arr[0].x + arr[1].x) * 0.5;
        const my = (arr[0].y + arr[1].y) * 0.5;
        const dist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
        stepTwoFinger(mx, my, dist, pMx, pMy, pDist);
        pMx = mx; pMy = my; pDist = dist;
      } else if (allowSingleFingerPan && singleDragging && zoom > 1.001) {
        panX = ev.clientX - sx;
        panY = ev.clientY - sy;
        apply();
      }
    });

    const onPtrEnd = (ev) => {
      ptrs.delete(ev.pointerId);
      if (ptrs.size >= 2) {
        const arr = [...ptrs.values()];
        pMx = (arr[0].x + arr[1].x) * 0.5;
        pMy = (arr[0].y + arr[1].y) * 0.5;
        pDist = Math.hypot(arr[1].x - arr[0].x, arr[1].y - arr[0].y);
      } else if (ptrs.size === 1) {
        pDist = 0;
        stageEl.classList.remove('is-panning');
        const rem = [...ptrs.values()][0];
        if (allowSingleFingerPan && zoom > 1.001) {
          singleDragging = true;
          sx = rem.x - panX;
          sy = rem.y - panY;
        }
      } else {
        singleDragging = false;
        pDist = 0;
        stageEl.classList.remove('is-dragging', 'is-panning');
      }
    };
    stageEl.addEventListener('pointerup', onPtrEnd);
    stageEl.addEventListener('pointercancel', onPtrEnd);

    stageEl.addEventListener('wheel', (ev) => {
      if (getAnnotating()) return;
      const mult = ev.deltaMode === 1 ? 16 : (ev.deltaMode === 2 ? 100 : 1);
      const dx = ev.deltaX * mult;
      const dy = ev.deltaY * mult;
      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        ev.stopPropagation();
        setZoom(zoom * Math.exp(-dy * 0.0045), ev.clientX, ev.clientY);
      } else if (zoom > 1.001) {
        ev.preventDefault();
        ev.stopPropagation();
        panX -= dx;
        panY -= dy;
        apply();
      }
    }, { passive: false });

    apply();
    const ctrl = {
      getState: () => ({ zoom, panX, panY, activePointers: ptrs.size }),
      setZoom,
      panBy: (dx, dy) => { panX += dx; panY += dy; apply(); },
      reset: () => { zoom = 1; panX = 0; panY = 0; apply(); }
    };
    stageEl._mcpZoomPan = ctrl;
    return ctrl;
  }

  const INLINE_RENDERABLE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|bmp|ico|mp4|webm|mov|ogv|mp3|wav|ogg|m4a|flac|aac|opus)(?:[?&#]|$)/i;
  const BLOCK_TAG_RE = /^(?:P|DIV|LI|UL|OL|BR|TR|TD|TH|H[1-6]|SECTION|ARTICLE|PRE|BLOCKQUOTE|HR|HEADER|FOOTER|MAIN|TABLE)$/i;

  function extractTextWithoutElements(rootEl, excludeSelector) {
    if (!rootEl) return '';
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push(node.nodeValue || '');
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (excludeSelector && node.matches?.(excludeSelector)) return;
      const isBlock = BLOCK_TAG_RE.test(node.tagName || '');
      if (isBlock) parts.push('\n');
      const shadowChildren = node.shadowRoot?.childNodes;
      if (shadowChildren && shadowChildren.length) {
        for (let i = 0; i < shadowChildren.length; i++) walk(shadowChildren[i]);
      }
      const children = node.childNodes;
      if (children && children.length) {
        for (let i = 0; i < children.length; i++) walk(children[i]);
      } else if (!shadowChildren?.length && typeof node.textContent === 'string') {
        parts.push(node.textContent);
      }
      if (isBlock) parts.push('\n');
    };
    walk(rootEl);
    return parts.join('');
  }

  function sanitizeLiveHttpMediaInDom(scope = document) {
    if (isFixture || location.protocol !== 'https:' || !scope?.querySelectorAll) return;
    for (const card of scope.querySelectorAll('.mcp-inline-media-card')) {
      if (card.classList.contains('mcp-studio-card')) continue;
      const mSrc = card.getAttribute('data-media-src') || '';
      if (/(\$\{|%24%7B|[<>\x60])/i.test(mSrc) || !INLINE_RENDERABLE_EXT_RE.test(mSrc)) {
        card.remove();
      }
    }
    for (const mediaEl of scope.querySelectorAll('img[src^="http://"], video[src^="http://"], audio[src^="http://"]')) {
      const raw = mediaEl.getAttribute('src') || '';
      mediaEl.removeAttribute('src');
      if (raw && !/(\$\{|%24%7B|[<>\x60])/i.test(raw) && raw.includes('/media/') && INLINE_RENDERABLE_EXT_RE.test(raw)) {
        mediaEl.setAttribute('data-media-raw-src', raw);
        upgradeImgToDataUri(mediaEl, raw);
      }
    }
  }
  sanitizeLiveHttpMediaInDom(document);

  function unwrapRedirectUrl(rawHref) {
    if (typeof rawHref !== 'string' || !rawHref) return '';
    try {
      if (rawHref.includes('google.com/url?')) {
        const u = new URL(rawHref, location.origin);
        return u.searchParams.get('q') || u.searchParams.get('url') || rawHref;
      }
    } catch {}
    return rawHref;
  }

  function extractMediaCandidatesFromResponse(responseEl, extraItems = []) {
    const map = new Map();
    const addCandidate = (rawUrl, customName = null, dataUri = null) => {
      if (typeof rawUrl !== 'string' || (!rawUrl.includes('/media/') && !rawUrl.includes('/api/media'))) return;
      if (/(\$\{|%24%7B|[<>\x60'"\\])/i.test(rawUrl)) return;
      if (/\/media\/(?:path|file|filename|example|placeholder|your_file|image_path|media_path)\./i.test(rawUrl)) return;
      const cleanUrl = normalizeMediaUrl(rawUrl);
      if (!cleanUrl || !INLINE_RENDERABLE_EXT_RE.test(cleanUrl)) return;
      const mKey = canonicalMediaKey(cleanUrl) || cleanUrl;
      if (dataUri && dataUri.startsWith('data:')) setCachedDataUri(cleanUrl, dataUri);
      const resolvedDataUri = dataUri || getCachedDataUri(cleanUrl) || null;
      if (!map.has(mKey)) {
        map.set(mKey, { key: mKey, url: cleanUrl, fileName: customName, dataUri: resolvedDataUri });
      } else {
        const existing = map.get(mKey);
        if (resolvedDataUri && !existing.dataUri) existing.dataUri = resolvedDataUri;
        if (cleanUrl.includes('sig=') && !existing.url.includes('sig=')) existing.url = cleanUrl;
        if (urlHasExplicitQuality(cleanUrl) && !urlHasExplicitQuality(existing.url)) {
          existing.url = cleanUrl;
        }
      }
    };

    if (responseEl) {
      if (Array.isArray(extraItems) && extraItems.length) {
        let boundMap = responseExtraMediaMap.get(responseEl);
        if (!boundMap) {
          boundMap = new Map();
          responseExtraMediaMap.set(responseEl, boundMap);
        }
        for (const item of extraItems) {
          if (item && typeof (item.localUrl || item.url) === 'string') {
            const cUrl = normalizeMediaUrl(isFixture ? (item.url || item.localUrl) : (item.localUrl || item.url));
            const mKey = canonicalMediaKey(cUrl) || cUrl;
            if (mKey) boundMap.set(mKey, item);
          }
        }
      }
      sanitizeLiveHttpMediaInDom(responseEl);
      const turnWs = inferTurnWorkspace(responseEl);
      const lookupScopedCache = (relPath, explicitWs = '') => {
        const cleanRel = (relPath || '').replaceAll('\\', '/').replace(/^\/+/, '');
        if (!cleanRel) return null;
        const targetWs = explicitWs || turnWs || '';
        if (targetWs) {
          const exact = mediaByPathCache.get(`${targetWs}:${cleanRel}`);
          if (exact) return exact;
          const fallback = mediaByPathCache.get(cleanRel);
          if (fallback && (!fallback.workspace || fallback.workspace === targetWs)) return fallback;
          return null;
        }
        const unqualified = mediaByPathCache.get(cleanRel);
        if (unqualified) {
          if (bridgeActiveWorkspace && unqualified.workspace && unqualified.workspace !== bridgeActiveWorkspace) return null;
          return unqualified;
        }
        return null;
      };
      for (const codeEl of [...responseEl.querySelectorAll('pre, code')]) {
        if (!codeEl.isConnected) continue;
        if (codeEl.closest('model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card, .tool-call-card, extension-processing, mat-expansion-panel, rich-textarea, .ql-editor')) continue;
        if (codeEl.tagName === 'CODE' && codeEl.parentElement?.tagName === 'PRE') continue;
        const rawCodeTxt = codeEl.textContent || '';
        if (!rawCodeTxt.includes('[LOCAL_MEDIA:')) continue;
        if (/[\$\{\}<>]|\.\.\./.test(rawCodeTxt) || !/\.(?:png|jpe?g|webp|gif|svg|bmp|ico|mp4|webm|mov|ogv|mp3|wav|ogg|m4a|flac|aac|opus|glb|obj)(?:[?&#|\]\s"'\x60]|$)/i.test(rawCodeTxt)) continue;
        const stripped = rawCodeTxt
          .replace(new RegExp(LOCAL_COMPARE_TOKEN_REGEX.source, 'gi'), '')
          .replace(new RegExp(LOCAL_MODEL_TOKEN_REGEX.source, 'gi'), '')
          .replace(new RegExp(LOCAL_THREEJS_TOKEN_REGEX.source, 'gi'), '')
          .replace(new RegExp(LOCAL_MEDIA_TOKEN_REGEX.source, 'gi'), '')
          .replace(/[\s\x60"']+/g, '');
        if (!stripped) {
          const holder = document.createElement(codeEl.tagName === 'PRE' ? 'div' : 'span');
          holder.textContent = rawCodeTxt;
          codeEl.replaceWith(holder);
        }
      }
      for (const mdImg of [...responseEl.querySelectorAll('img:not([data-mcp-hydrated])')]) {
        if (!mdImg.isConnected || mdImg.hasAttribute('data-mcp-icon-patched')) continue;
        if (mdImg.closest('.mcp-inline-media-gallery, .mcp-inline-media-card, model-thoughts, [data-test-id*="thought"], .thought-container')) continue;
        const rawImgSrc = (mdImg.getAttribute('data-media-raw-src') || mdImg.getAttribute('src') || '').trim();
        const rawImgAlt = (mdImg.getAttribute('alt') || '').trim();
        if (/^(?:data:|blob:|https?:\/\/(?:[^/]*\.)?(?:google\.com|googleusercontent\.com|gstatic\.com|ggpht\.com|ytimg\.com)\/)/i.test(rawImgSrc)) continue;
        if (rawImgSrc.includes('[LOCAL_MEDIA:') || rawImgAlt.includes('[LOCAL_MEDIA:')) {
          mdImg.replaceWith(document.createTextNode(rawImgSrc.includes('[LOCAL_MEDIA:') ? rawImgSrc : rawImgAlt));
          continue;
        }
        if (rawImgSrc && !rawImgSrc.includes('/media/') && !rawImgSrc.includes('/api/media') && !/^https?:\/\//i.test(rawImgSrc)) {
          const qIdx = rawImgSrc.indexOf('?');
          const rawOnly = qIdx >= 0 ? rawImgSrc.slice(0, qIdx) : rawImgSrc;
          const { relPath: normRel, inferredWs } = normalizeWorkspaceRelPath(rawOnly);
          if (normRel && INLINE_RENDERABLE_EXT_RE.test(normRel)) {
            const effWs = extractWsFromUrl(rawImgSrc) || inferredWs || turnWs || bridgeActiveWorkspace || '';
            const hit = lookupScopedCache(normRel, effWs);
            if (hit || chatUsesMcp() || turnWs || /^(?:sandbox:|file:|D:|C:)/i.test(rawImgSrc)) {
              const synthTag = '[LOCAL_MEDIA:image|' + normRel + (effWs ? '?ws=' + encodeURIComponent(effWs) : '') + ']';
              mdImg.replaceWith(document.createTextNode(synthTag));
            }
          }
        }
      }
      const text = extractTextWithoutElements(responseEl, 'pre, code, model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card');
      if (text.includes('LOCAL_MEDIA:') || text.includes('/media/') || text.includes('/api/media')) {
        LOCAL_MEDIA_TOKEN_REGEX.lastIndex = 0;
        let tm;
        while ((tm = LOCAL_MEDIA_TOKEN_REGEX.exec(text)) !== null) {
          const kindPrefixMatch = /^\[LOCAL_MEDIA:\s*(hq|hd|full|raw)\s*\|/i.exec(tm[0]);
          const forcedTokenKind = kindPrefixMatch ? kindPrefixMatch[1].toLowerCase() : '';
          const rawTokenPath = (tm[1] || '').trim();
          const qSplitIdx = rawTokenPath.indexOf('?');
          const { relPath, inferredWs } = normalizeWorkspaceRelPath(qSplitIdx >= 0 ? rawTokenPath.slice(0, qSplitIdx) : rawTokenPath);
          const tokenQueryWs = qSplitIdx >= 0 ? extractWsFromUrl(rawTokenPath) : '';
          if (!relPath || /[\$\{\}<>\x60]/.test(relPath) || !INLINE_RENDERABLE_EXT_RE.test(relPath)) continue;
          const tokenUrl = (tm[2] || '').trim();
          const effectiveWs = tokenQueryWs || inferredWs || extractWsFromUrl(tokenUrl) || turnWs || bridgeActiveWorkspace || '';
          const name = relPath.split(/[\\/]/).pop() || null;
          const byPath = lookupScopedCache(relPath, effectiveWs);
          const fallbackLocalUrl = 'http://127.0.0.1:8787/media/' + relPath.split('/').map(encodeURIComponent).join('/') + (effectiveWs ? '?ws=' + encodeURIComponent(effectiveWs) : '');
          const baseResolvedUrl = (tokenUrl && tokenUrl.includes('/media/'))
            ? tokenUrl
            : (byPath?.url || fallbackLocalUrl);
          const resolvedUrl = appendQualityParamsFromRaw(baseResolvedUrl, rawTokenPath, forcedTokenKind);
          const wantsHqToken = urlHasExplicitQuality(resolvedUrl);
          const candidateDataUri = (wantsHqToken && byPath?.previewCompressed && byPath?.mediaQuality !== 'full')
            ? (getCachedDataUri(resolvedUrl) || byPath?.dataUri || null)
            : (byPath?.dataUri || null);
          addCandidate(resolvedUrl, name, candidateDataUri);
        }
        const urlMatches = text.match(MEDIA_URL_REGEX) || [];
        for (const u of urlMatches) {
          const cleanU = normalizeMediaUrl(u);
          const uKey = canonicalMediaKey(cleanU);
          const uPath = stripKeyWs(uKey).replace(/^\/media\//, '');
          const uWs = extractWsFromUrl(cleanU) || turnWs || '';
          const byExact = lookupScopedCache(uPath, uWs);
          const urlName = decodeURIComponent((u.split('?')[0].split('/').pop() || '').trim());
          const dUri = getCachedDataUri(cleanU) || byExact?.dataUri || null;
          addCandidate((!cleanU.includes('sig=') && byExact?.url) ? byExact.url : u, urlName || null, dUri);
        }
      }
      for (const link of responseEl.querySelectorAll('a[href]')) {
        if (link.closest('.mcp-inline-media-gallery, model-thoughts, [data-test-id*="thought"], .thought-container')) continue;
        const rawHref = unwrapRedirectUrl(link.getAttribute('href') || link.href || '');
        const linkLabel = (link.textContent || '').trim();
        if (rawHref.includes('/studio-view')) {
          if (!link.hasAttribute('data-mcp-studio-pill')) {
            link.setAttribute('data-mcp-studio-pill', '1');
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
            link.style.cssText = 'display:inline-flex;align-items:center;gap:6px;background:#ffffff;color:#000000;border:2px solid #000000;border-radius:999px;padding:5px 14px;font-weight:800;font-size:12.5px;text-decoration:none;margin:4px 0;line-height:1.3;';
          }
          continue;
        }
        if (rawHref.includes('/media/') || rawHref.includes('/api/media')) {
          const cleanHref = normalizeMediaUrl(rawHref);
          const hrefKey = canonicalMediaKey(cleanHref);
          const hrefPath = stripKeyWs(hrefKey).replace(/^\/media\//, '');
          const hrefWs = extractWsFromUrl(cleanHref) || turnWs || '';
          const byExact = lookupScopedCache(hrefPath, hrefWs);
          const filePart = decodeURIComponent((rawHref.split('?')[0].split('/').pop() || '').trim());
          const targetUrl = (!cleanHref.includes('sig=') && byExact?.url) ? byExact.url : rawHref;
          const normUrl = normalizeMediaUrl(targetUrl);
          const mKey = canonicalMediaKey(normUrl);
          link.setAttribute('data-mcp-media-link', normUrl);
          if (mKey) link.setAttribute('data-mcp-media-key', mKey);
          const dUri = getCachedDataUri(normUrl) || byExact?.dataUri || null;
          addCandidate(targetUrl, linkLabel || filePart || null, dUri);
          if (dUri) applyHydratedDataUriToDom(null, normUrl, dUri);
        } else if (mediaByPathCache.size > 0 && /^(?:sandbox:|file:)/i.test(rawHref)) {
          const strippedHref = rawHref.replace(/^sandbox:\/+|^file:\/+/i, '');
          const matchedEntry = lookupScopedCache(strippedHref, turnWs) || (linkLabel.includes('/') ? lookupScopedCache(linkLabel, turnWs) : null);
          if (matchedEntry?.url) {
            const normUrl = normalizeMediaUrl(matchedEntry.url);
            const mKey = canonicalMediaKey(normUrl);
            link.setAttribute('data-mcp-media-link', normUrl);
            if (mKey) link.setAttribute('data-mcp-media-key', mKey);
            addCandidate(matchedEntry.url, matchedEntry.fileName || linkLabel || null, matchedEntry.dataUri || null);
            const dUri = matchedEntry.dataUri || getCachedDataUri(normUrl);
            if (dUri) applyHydratedDataUriToDom(null, normUrl, dUri);
          }
        }
      }
      for (const nativeImg of responseEl.querySelectorAll('img[src*="/media/"], img[data-media-raw-src*="/media/"], video[src*="/media/"], video[data-media-raw-src*="/media/"]')) {
        if (nativeImg.closest('.mcp-inline-media-gallery, model-thoughts, [data-test-id*="thought"], .thought-container')) continue;
        const rawSrc = nativeImg.getAttribute('data-media-raw-src') || nativeImg.getAttribute('src') || nativeImg.src;
        if (!rawSrc || /(\$\{|%24%7B|[<>\x60])/i.test(rawSrc)) continue;
        const cleanRaw = rawSrc.replace(/[),.;\]>\x60'"]+$/, '');
        if (!isFixture && location.protocol === 'https:' && (nativeImg.getAttribute('src') || '').startsWith('http://')) {
          nativeImg.removeAttribute('src');
        }
        addCandidate(cleanRaw, nativeImg.getAttribute('alt') || null);
        upgradeImgToDataUri(nativeImg, normalizeMediaUrl(cleanRaw));
      }
    }

    const mergedExtra = [
      ...(Array.isArray(extraItems) ? extraItems : []),
      ...(responseEl && responseExtraMediaMap.has(responseEl) ? [...responseExtraMediaMap.get(responseEl).values()] : [])
    ];
    for (const item of mergedExtra) {
      const targetUrl = isFixture ? (item?.url || item?.localUrl) : (item?.localUrl || item?.url);
      if (item && typeof targetUrl === 'string') {
        addCandidate(targetUrl, item.fileName || item.path?.split(/[\\/]/).pop() || null, item.dataUri || null);
      }
    }
    return [...map.values()];
  }

