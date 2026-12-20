  function hydrateStudioCardsInResponse(responseEl) {
    if (!responseEl || !(responseEl.textContent || '').includes('[LOCAL_MEDIA:')) return false;
    let mountedAny = false;
    const turnWs = inferTurnWorkspace(responseEl);
    const resolveStudioItem = (rawPart, explicitUrl = '') => {
      const trimmed = String(rawPart || '').trim();
      const qIdx = trimmed.indexOf('?');
      const { relPath, inferredWs } = normalizeWorkspaceRelPath(qIdx >= 0 ? trimmed.slice(0, qIdx) : trimmed);
      const effWs = (qIdx >= 0 ? extractWsFromUrl(trimmed) : '') || inferredWs || extractWsFromUrl(explicitUrl) || turnWs || bridgeActiveWorkspace || '';
      const exactHit = effWs ? (mediaByPathCache.get(`${effWs}:${relPath}`) || null) : null;
      const fallbackHit = mediaByPathCache.get(relPath);
      const hit = exactHit || (fallbackHit && (!effWs || !fallbackHit.workspace || fallbackHit.workspace === effWs) ? fallbackHit : null);
      const fallbackUrl = isFixture && /^http:\/\/(?:127\.0\.0\.1|localhost):/i.test(location.origin)
        ? `${location.origin}/api/media?path=${encodeURIComponent(relPath)}${effWs ? '&ws=' + encodeURIComponent(effWs) : ''}`
        : `${deriveGuiOrigin()}/api/media?path=${encodeURIComponent(relPath)}${effWs ? '&ws=' + encodeURIComponent(effWs) : ''}`;
      const baseCleanUrl = normalizeMediaUrl((explicitUrl && explicitUrl.includes('/media/')) ? explicitUrl : (hit?.url || fallbackUrl));
      const cleanUrl = appendQualityParamsFromRaw(baseCleanUrl, trimmed, '');
      return {
        relPath,
        ws: effWs,
        fileName: relPath.split(/[\\/]/).pop() || 'asset',
        url: cleanUrl,
        fullUrl: buildHighResMediaUrl(cleanUrl, 'full'),
        dataUri: (urlHasExplicitQuality(cleanUrl) && hit?.previewCompressed) ? (getCachedDataUri(cleanUrl) || null) : (hit?.dataUri || getCachedDataUri(cleanUrl) || null)
      };
    };

    const replaceTokenWithStudioCard = (regex, builderFn) => {
      const walker = document.createTreeWalker(responseEl, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const val = node.nodeValue || '';
          if (!val.includes('[LOCAL_MEDIA:')) return NodeFilter.FILTER_SKIP;
          const p = node.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          if (p.closest('pre, code, script, style, model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token, rich-textarea, .ql-editor')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      const textNodes = [];
      let n;
      while ((n = walker.nextNode()) !== null) textNodes.push(n);
      for (const textNode of textNodes) {
        if (!textNode.isConnected) continue;
        const val = textNode.nodeValue || '';
        regex.lastIndex = 0;
        const tm = regex.exec(val);
        if (!tm) continue;
        const built = builderFn(tm);
        if (!built) continue;
        const beforeText = val.slice(0, tm.index);
        const matchedToken = val.slice(tm.index, tm.index + tm[0].length);
        const afterText = val.slice(tm.index + tm[0].length);
        const frag = document.createDocumentFragment();
        if (beforeText) frag.appendChild(document.createTextNode(beforeText));
        const hiddenToken = document.createElement('span');
        hiddenToken.className = 'mcp-local-media-token';
        hiddenToken.style.cssText = 'display:none !important;';
        hiddenToken.textContent = matchedToken;
        frag.appendChild(hiddenToken);
        frag.appendChild(built);
        if (afterText) frag.appendChild(document.createTextNode(afterText));
        textNode.replaceWith(frag);
        mountedAny = true;
      }
    };

    replaceTokenWithStudioCard(LOCAL_COMPARE_TOKEN_REGEX, (tm) => {
      const rawA = (tm[1] || '').trim();
      const rawB = (tm[2] || '').trim();
      const tail = (tm[3] || '').trim();
      const sharedWs = extractWsFromUrl(rawB) || extractWsFromUrl(rawA) || extractWsFromUrl(tail) || turnWs || '';
      const itemA = resolveStudioItem(rawA.includes('ws=') || !sharedWs ? rawA : `${rawA}?ws=${encodeURIComponent(sharedWs)}`);
      const itemB = resolveStudioItem(rawB.includes('ws=') || !sharedWs ? rawB : `${rawB}?ws=${encodeURIComponent(sharedWs)}`, tail);
      if (!itemA.relPath || !itemB.relPath || /[\$\{\}<>\x60]/.test(itemA.relPath + itemB.relPath)) return null;
      const studioKey = `compare:${itemA.ws}:${itemA.relPath}|${itemB.ws}:${itemB.relPath}`;
      if (responseEl.querySelector(`.mcp-studio-compare-card[data-studio-key="${CSS.escape(studioKey)}"]`)) return null;

      const card = document.createElement('div');
      card.className = 'mcp-inline-media-card mcp-studio-card mcp-studio-compare-card';
      card.setAttribute('data-studio-key', studioKey);
      card.setAttribute('data-media-src', itemB.url);

      const header = document.createElement('div');
      header.className = 'mcp-studio-header';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = `🔬 A/B Compare: ${itemA.fileName} vs ${itemB.fileName}`;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'mcp-studio-meta';
      metaSpan.textContent = 'Split 50% · Drag / ←→ / Dbl-Click';
      header.append(titleSpan, metaSpan);

      const stage = document.createElement('div');
      stage.className = 'mcp-compare-stage';
      stage.tabIndex = 0;
      stage.setAttribute('role', 'slider');
      stage.setAttribute('aria-label', 'Before and after image comparison slider');
      stage.setAttribute('aria-valuemin', '0');
      stage.setAttribute('aria-valuemax', '100');
      stage.setAttribute('aria-valuenow', '50');
      stage.setAttribute('data-mode', 'split');
      stage.style.setProperty('--mcp-split', '50%');
      stage.style.setProperty('--mcp-clip-right', '50%');

      const imgAfter = document.createElement('img');
      imgAfter.className = 'mcp-compare-after';
      imgAfter.alt = `After: ${itemB.fileName}`;
      imgAfter.decoding = 'async';
      imgAfter.draggable = false;

      const beforeClip = document.createElement('div');
      beforeClip.className = 'mcp-compare-before-clip';
      const imgBefore = document.createElement('img');
      imgBefore.className = 'mcp-compare-before';
      imgBefore.alt = `Before: ${itemA.fileName}`;
      imgBefore.decoding = 'async';
      imgBefore.draggable = false;
      beforeClip.appendChild(imgBefore);

      // Single GPU-composited handle wrapping divider + knob (zero layout reflow on drag)
      const handle = document.createElement('div');
      handle.className = 'mcp-compare-handle';
      const divider = document.createElement('div');
      divider.className = 'mcp-compare-divider';
      const knob = document.createElement('div');
      knob.className = 'mcp-compare-knob';
      knob.textContent = '⇔';
      handle.append(divider, knob);

      const pillBefore = document.createElement('span');
      pillBefore.className = 'mcp-compare-pill is-before';
      pillBefore.textContent = `BEFORE · ${itemA.fileName}`;
      const pillAfter = document.createElement('span');
      pillAfter.className = 'mcp-compare-pill is-after';
      pillAfter.textContent = `AFTER · ${itemB.fileName}`;

      // Zero upfront <canvas> allocation: diffCanvas & loupeCanvas are allocated lazily only on demand!
      let diffCanvas = null;
      let loupeCanvas = null;
      let loupeCtx = null;

      stage.append(imgAfter, beforeClip, handle, pillBefore, pillAfter);

      let splitPct = 50;
      let lastShownIntPct = 50;
      let preHoldPct = null;
      let dragging = false;
      let hoverScrub = false;
      let loupeActive = false;
      let diffComputed = false;

      // Cached stage geometry updated via ResizeObserver & pointerdown (0 getBoundingClientRect() inside pointermove!)
      let rectLeft = 0, rectTop = 0, rectW = 0, rectH = 0;
      const syncStageRect = () => {
        const r = stage.getBoundingClientRect();
        rectLeft = r.left;
        rectTop = r.top;
        rectW = r.width;
        rectH = r.height;
        if (rectW > 0) {
          stage.setAttribute('data-px-ready', '1');
          stage.style.setProperty('--mcp-split-px', `${((splitPct * 0.01) * rectW).toFixed(1)}px`);
        }
      };
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(() => {
          const r = stage.getBoundingClientRect();
          rectLeft = r.left; rectTop = r.top; rectW = r.width; rectH = r.height;
          if (rectW > 0) {
            stage.setAttribute('data-px-ready', '1');
            stage.style.setProperty('--mcp-split-px', `${((splitPct * 0.01) * rectW).toFixed(1)}px`);
          }
        });
        ro.observe(stage);
      }

      const applySplitPct = (nextPct) => {
        splitPct = Math.max(0, Math.min(100, nextPct));
        const pctStr = `${splitPct.toFixed(2)}%`;
        const rightClip = `${(100 - splitPct).toFixed(2)}%`;
        stage.style.setProperty('--mcp-split', pctStr);
        stage.style.setProperty('--mcp-clip-right', rightClip);
        if (rectW > 0) {
          stage.setAttribute('data-px-ready', '1');
          stage.style.setProperty('--mcp-split-px', `${((splitPct * 0.01) * rectW).toFixed(1)}px`);
        }
        const rounded = Math.round(splitPct);
        if (rounded !== lastShownIntPct && stage.getAttribute('data-mode') === 'split') {
          lastShownIntPct = rounded;
          metaSpan.textContent = `Split ${rounded}%`;
          stage.setAttribute('aria-valuenow', String(rounded));
        }
      };

      const ensureLoupeCanvas = () => {
        if (!loupeCanvas) {
          loupeCanvas = document.createElement('canvas');
          loupeCanvas.className = 'mcp-compare-loupe';
          loupeCanvas.width = 160;
          loupeCanvas.height = 160;
          loupeCtx = loupeCanvas.getContext('2d', { alpha: false });
          stage.appendChild(loupeCanvas);
        }
        return loupeCtx;
      };

      const renderLoupeAt = (clientX, clientY) => {
        if (!loupeActive || !imgBefore.naturalWidth || !imgAfter.naturalWidth) {
          if (loupeCanvas) loupeCanvas.style.display = 'none';
          return;
        }
        if (!rectW || !rectH) syncStageRect();
        if (!rectW || !rectH) return;
        const lctx = ensureLoupeCanvas();
        if (!lctx) return;

        // Account for object-fit: contain letterboxing so 4x pixel sampling is 100% coordinate-accurate
        const natRatio = imgAfter.naturalWidth / Math.max(1, imgAfter.naturalHeight);
        const boxRatio = rectW / Math.max(1, rectH);
        let drawW = rectW, drawH = rectH, offX = 0, offY = 0;
        if (natRatio > boxRatio) {
          drawH = rectW / natRatio;
          offY = (rectH - drawH) * 0.5;
        } else {
          drawW = rectH * natRatio;
          offX = (rectW - drawW) * 0.5;
        }
        const relX = clientX - rectLeft;
        const relY = clientY - rectTop;
        const u = Math.max(0, Math.min(1, (relX - offX) / Math.max(1, drawW)));
        const v = Math.max(0, Math.min(1, (relY - offY) / Math.max(1, drawH)));

        const lx = (relX + 176 > rectW) ? Math.max(6, relX - 172) : Math.max(6, relX + 14);
        const ly = Math.max(6, Math.min(rectH - 166, relY - 80));
        loupeCanvas.style.transform = `translate3d(${lx.toFixed(0)}px, ${ly.toFixed(0)}px, 0)`;
        loupeCanvas.style.display = 'block';

        lctx.imageSmoothingEnabled = false;
        lctx.fillStyle = '#000000';
        lctx.fillRect(0, 0, 160, 160);
        const srcW = 20, srcH = 40;
        lctx.drawImage(imgBefore, Math.max(0, u * imgBefore.naturalWidth - 10), Math.max(0, v * imgBefore.naturalHeight - 20), srcW, srcH, 0, 0, 80, 160);
        lctx.drawImage(imgAfter, Math.max(0, u * imgAfter.naturalWidth - 10), Math.max(0, v * imgAfter.naturalHeight - 20), srcW, srcH, 80, 0, 80, 160);
        lctx.fillStyle = '#ffffff';
        lctx.fillRect(79, 0, 2, 160);
      };

      // Ultra-fast 512px integer Uint32Array diff heatmap (<4ms main-thread execution + immediate scratch release)
      const computeDiffHeatmap = () => {
        if (!imgBefore.naturalWidth || !imgAfter.naturalWidth) return;
        if (!diffCanvas) {
          diffCanvas = document.createElement('canvas');
          diffCanvas.className = 'mcp-compare-diff-canvas';
          stage.insertBefore(diffCanvas, handle);
        }
        const maxEdge = 384;
        const baseW = Math.max(imgBefore.naturalWidth, imgAfter.naturalWidth);
        const baseH = Math.max(imgBefore.naturalHeight, imgAfter.naturalHeight);
        const scale = Math.min(1, maxEdge / Math.max(1, Math.max(baseW, baseH)));
        const w = Math.max(1, Math.round(baseW * scale));
        const h = Math.max(1, Math.round(baseH * scale));
        diffCanvas.width = w;
        diffCanvas.height = h;
        const off = document.createElement('canvas'); off.width = w; off.height = h;
        const cs = off.getContext('2d', { willReadFrequently: true });
        const cd = diffCanvas.getContext('2d');
        if (!cs || !cd) return;
        cs.drawImage(imgBefore, 0, 0, w, h);
        const da = cs.getImageData(0, 0, w, h).data;
        cs.clearRect(0, 0, w, h);
        cs.drawImage(imgAfter, 0, 0, w, h);
        const db = cs.getImageData(0, 0, w, h).data;
        off.width = 0; off.height = 0;

        const outImg = cd.createImageData(w, h);
        const out32 = new Uint32Array(outImg.data.buffer);
        let changed = 0, maeSum3 = 0;
        const pxCount = w * h;
        for (let p = 0, i = 0; p < pxCount; p++, i += 4) {
          const dr = da[i] > db[i] ? da[i] - db[i] : db[i] - da[i];
          const dg = da[i + 1] > db[i + 1] ? da[i + 1] - db[i + 1] : db[i + 1] - da[i + 1];
          const dbv = da[i + 2] > db[i + 2] ? da[i + 2] - db[i + 2] : db[i + 2] - da[i + 2];
          const sum3 = dr + dg + dbv;
          maeSum3 += sum3;
          if (sum3 > 12) changed++;
          const d = (sum3 * 85) >> 8;
          const amp = d > 63 ? 255 : (d << 2);
          const lum = ((db[i] + db[i + 1] + db[i + 2]) * 20) >> 8;
          const rOut = lum + amp > 255 ? 255 : lum + amp;
          const gAdd = amp > 90 ? (((amp - 90) * 333) >> 8) : 0;
          const gOut = lum + gAdd > 255 ? 255 : lum + gAdd;
          const bOut = lum + (amp > 12 ? 40 : 0) > 255 ? 255 : lum + (amp > 12 ? 40 : 0);
          out32[p] = (255 << 24) | (bOut << 16) | (gOut << 8) | rOut;
        }
        cd.putImageData(outImg, 0, 0);
        diffComputed = true;
        const pct = ((changed / Math.max(1, pxCount)) * 100).toFixed(1);
        const mae = (maeSum3 / (3 * Math.max(1, pxCount))).toFixed(2);
        metaSpan.textContent = `Δ ${pct}% px · MAE ${mae}`;
        card.setAttribute('data-diff-changed-pct', pct);
      };

      // Coalesced single-rAF pointer loop (zero main-thread jank even on 1000Hz polling mice!)
      let rafPending = false;
      let latestX = 0, latestY = 0;
      let wantSplitUpdate = false, wantLoupeUpdate = false;
      const flushPointerFrame = () => {
        rafPending = false;
        if (wantSplitUpdate && stage.getAttribute('data-mode') === 'split' && rectW > 0) {
          applySplitPct(((latestX - rectLeft) / rectW) * 100);
        }
        if (wantLoupeUpdate && loupeActive) {
          renderLoupeAt(latestX, latestY);
        }
        wantSplitUpdate = false;
        wantLoupeUpdate = false;
      };
      const schedulePointerFrame = () => {
        if (!rafPending) {
          rafPending = true;
          requestAnimationFrame(flushPointerFrame);
        }
      };

      let compareHdLoaded = false;
      const upgradeCompareToHd = () => {
        if (compareHdLoaded) return;
        compareHdLoaded = true;
        const freshA = resolveStudioItem(rawA.includes('ws=') || !sharedWs ? rawA : `${rawA}?ws=${encodeURIComponent(sharedWs)}`);
        const freshB = resolveStudioItem(rawB.includes('ws=') || !sharedWs ? rawB : `${rawB}?ws=${encodeURIComponent(sharedWs)}`, tail);
        const fullUrlA = freshA.fullUrl || buildHighResMediaUrl(freshA.url, 'full');
        const fullUrlB = freshB.fullUrl || buildHighResMediaUrl(freshB.url, 'full');
        if (fullUrlA) {
          fetchStudioDataUri(fullUrlA, (dUri) => {
            assignLightweightImgSrc(imgBefore, dUri, `cmpA_hd:${studioKey}`);
            diffComputed = false;
          }, false, () => {});
        }
        if (fullUrlB) {
          fetchStudioDataUri(fullUrlB, (dUri) => {
            assignLightweightImgSrc(imgAfter, dUri, `cmpB_hd:${studioKey}`);
            diffComputed = false;
            if (btnCmpHd) {
              btnCmpHd.classList.add('is-active');
              btnCmpHd.setAttribute('aria-pressed', 'true');
              btnCmpHd.textContent = '✨ HD Ready';
            }
          }, false, () => {});
        }
      };

      let btnCmpZ1, btnCmpZ2, btnCmpZ4, btnCmpHd;
      const cmpZoomCtrl = attachTwoFingerZoomPanController({
        stageEl: stage,
        getTargets: () => [imgAfter, imgBefore, diffCanvas],
        getAnnotating: () => Boolean(stage.querySelector('.mcp-annot-overlay.is-selecting')),
        allowSingleFingerPan: false,
        useLayoutZoom: false,
        onCancelSingleDrag: () => {
          if (dragging) {
            dragging = false;
            stage.classList.remove('is-dragging');
          }
        },
        onRequestHd: upgradeCompareToHd,
        onZoomChange: (z) => {
          for (const [b, zv] of [[btnCmpZ1, 1], [btnCmpZ2, 2], [btnCmpZ4, 4]]) {
            if (!b) continue;
            const on = Math.abs(z - zv) < 0.08;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          }
        }
      });

      stage.addEventListener('pointerenter', syncStageRect, { passive: true });
      stage.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 && ev.pointerType === 'mouse') return;
        if (cmpZoomCtrl.getState().activePointers >= 2) return;
        syncStageRect();
        stage.focus({ preventScroll: true });
        if (stage.getAttribute('data-mode') === 'split' && rectW > 0) {
          dragging = true;
          stage.classList.add('is-dragging');
          try { stage.setPointerCapture(ev.pointerId); } catch {}
          applySplitPct(((ev.clientX - rectLeft) / rectW) * 100);
        }
      });
      stage.addEventListener('pointermove', (ev) => {
        if (cmpZoomCtrl.getState().activePointers >= 2) return;
        const shouldScrub = dragging || (hoverScrub && stage.getAttribute('data-mode') === 'split');
        if (!shouldScrub && !loupeActive) return;
        latestX = ev.clientX;
        latestY = ev.clientY;
        if (shouldScrub) wantSplitUpdate = true;
        if (loupeActive) wantLoupeUpdate = true;
        schedulePointerFrame();
      }, { passive: true });
      const endDrag = () => {
        if (dragging) {
          dragging = false;
          stage.classList.remove('is-dragging');
        }
      };
      stage.addEventListener('pointerup', endDrag, { passive: true });
      stage.addEventListener('pointercancel', endDrag, { passive: true });
      stage.addEventListener('pointerleave', () => {
        endDrag();
        if (loupeCanvas) loupeCanvas.style.display = 'none';
      }, { passive: true });
      stage.addEventListener('dblclick', () => {
        if (stage.getAttribute('data-mode') === 'split') {
          syncStageRect();
          applySplitPct(50);
        }
      });
      stage.addEventListener('keydown', (ev) => {
        if (stage.getAttribute('data-mode') !== 'split') return;
        const step = ev.shiftKey ? 5 : 1;
        if (ev.key === 'ArrowLeft') { ev.preventDefault(); syncStageRect(); applySplitPct(splitPct - step); }
        else if (ev.key === 'ArrowRight') { ev.preventDefault(); syncStageRect(); applySplitPct(splitPct + step); }
        else if (ev.key === 'Home') { ev.preventDefault(); syncStageRect(); applySplitPct(0); }
        else if (ev.key === 'End') { ev.preventDefault(); syncStageRect(); applySplitPct(100); }
        else if (ev.key === ' ' && preHoldPct === null) { ev.preventDefault(); syncStageRect(); preHoldPct = splitPct; applySplitPct(splitPct >= 50 ? 0 : 100); }
      });
      stage.addEventListener('keyup', (ev) => {
        if (ev.key === ' ' && preHoldPct !== null) {
          ev.preventDefault();
          const restore = preHoldPct;
          preHoldPct = null;
          applySplitPct(restore);
        }
      });

      const toolbar = document.createElement('div');
      toolbar.className = 'mcp-studio-toolbar';
      const mkBtn = (label, active, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mcp-studio-btn' + (active ? ' is-active' : '');
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
        b.textContent = label;
        b.addEventListener('click', onClick);
        return b;
      };
      let btnSplit, btnSide, btnDiff, btnLoupe, btnHover;
      const setMode = (mode) => {
        stage.setAttribute('data-mode', mode);
        for (const [b, m] of [[btnSplit, 'split'], [btnSide, 'side'], [btnDiff, 'diff']]) {
          const on = m === mode;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        if (mode === 'diff') {
          if (!diffComputed) computeDiffHeatmap();
        } else if (mode === 'side') {
          metaSpan.textContent = 'Side-by-Side';
        } else {
          syncStageRect();
          metaSpan.textContent = `Split ${Math.round(splitPct)}%`;
        }
      };
      btnSplit = mkBtn('⇔ Split Wipe', true, () => setMode('split'));
      btnSide = mkBtn('◫ Side-by-Side', false, () => setMode('side'));
      btnDiff = mkBtn('Δ Pixel Diff', false, () => setMode('diff'));
      btnLoupe = mkBtn('🔍 4x Loupe', false, () => {
        loupeActive = !loupeActive;
        btnLoupe.classList.toggle('is-active', loupeActive);
        btnLoupe.setAttribute('aria-pressed', loupeActive ? 'true' : 'false');
        if (!loupeActive && loupeCanvas) loupeCanvas.style.display = 'none';
      });
      btnHover = mkBtn('⚡ Hover Scrub', false, () => {
        hoverScrub = !hoverScrub;
        btnHover.classList.toggle('is-active', hoverScrub);
        btnHover.setAttribute('aria-pressed', hoverScrub ? 'true' : 'false');
      });
      btnCmpZ1 = mkBtn('1x', true, () => cmpZoomCtrl.setZoom(1));
      btnCmpZ2 = mkBtn('2x', false, () => cmpZoomCtrl.setZoom(2));
      btnCmpZ4 = mkBtn('4x', false, () => cmpZoomCtrl.setZoom(4));
      btnCmpHd = mkBtn('✨ HD', false, () => upgradeCompareToHd());
      toolbar.append(btnSplit, btnSide, btnDiff, btnLoupe, btnHover, btnCmpZ1, btnCmpZ2, btnCmpZ4, btnCmpHd);

      const assignLightweightImgSrc = (imgEl, dUri, cacheHint) => {
        const useBlob = !isFixture && location.protocol === 'https:';
        const fastSrc = useBlob ? (dataUriToBlobUrl(dUri, cacheHint) || dUri) : dUri;
        imgEl.src = fastSrc;
        imgEl.setAttribute('data-mcp-hydrated', 'data-uri');
        try { imgEl.decode?.().catch(() => {}); } catch {}
      };

      const checkReady = () => {
        if (imgBefore.getAttribute('data-mcp-hydrated') && imgAfter.getAttribute('data-mcp-hydrated')) {
          syncStageRect();
          card.setAttribute('data-mcp-hydrated', 'compare-ready');
        }
      };
      let loadingA = false, loadingB = false;
      card._mcpTryHydrate = () => {
        const freshA = resolveStudioItem(rawA.includes('ws=') || !sharedWs ? rawA : `${rawA}?ws=${encodeURIComponent(sharedWs)}`);
        const freshB = resolveStudioItem(rawB.includes('ws=') || !sharedWs ? rawB : `${rawB}?ws=${encodeURIComponent(sharedWs)}`, tail);
        if (!imgBefore.getAttribute('data-mcp-hydrated') && (!loadingA || freshA.dataUri)) {
          loadingA = true;
          fetchStudioDataUri(freshA.dataUri || freshA.url, (dUri) => {
            loadingA = false;
            assignLightweightImgSrc(imgBefore, dUri, `cmpA:${studioKey}`);
            diffComputed = false;
            checkReady();
          }, false, () => { loadingA = false; });
        }
        if (!imgAfter.getAttribute('data-mcp-hydrated') && (!loadingB || freshB.dataUri)) {
          loadingB = true;
          fetchStudioDataUri(freshB.dataUri || freshB.url, (dUri) => {
            loadingB = false;
            assignLightweightImgSrc(imgAfter, dUri, `cmpB:${studioKey}`);
            diffComputed = false;
            checkReady();
          }, false, () => { loadingB = false; });
        }
      };
      card._mcpOnCollapseChange = (isCollapsed) => {
        if (!isCollapsed) {
          requestAnimationFrame(() => syncStageRect());
        }
      };
      card._mcpTryHydrate();

      card.append(header, stage, toolbar);
      attachCollapsibleHeaderToCard(card, { prefKey: studioKey, studioHeader: header });
      attachInteractiveAnnotatorToCard(card, {
        mediaKind: 'compare',
        stageEl: stage,
        fileName: `${itemA.fileName}_vs_${itemB.fileName}.png`,
        sourcePath: itemB.relPath || itemA.relPath,
        workspace: itemB.ws || itemA.ws || '',
        peerNode: Boolean(itemB.url?.includes('node=peer') || itemA.url?.includes('node=peer')),
        captureSnapshot: async () => {
          const nw = imgAfter.naturalWidth || imgBefore.naturalWidth || 1024;
          const nh = imgAfter.naturalHeight || imgBefore.naturalHeight || 768;
          const cw = Math.min(1600, nw);
          const ch = Math.max(1, Math.round(nh * (cw / Math.max(1, nw))));
          const cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          const ctx = cv.getContext('2d');
          if (imgAfter.naturalWidth > 0) ctx.drawImage(imgAfter, 0, 0, cw, ch);
          if (imgBefore.naturalWidth > 0) {
            const splitX = Math.round(cw * (splitPct * 0.01));
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, splitX, ch);
            ctx.clip();
            ctx.drawImage(imgBefore, 0, 0, cw, ch);
            ctx.restore();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(splitX, 0);
            ctx.lineTo(splitX, ch);
            ctx.stroke();
          }
          return {
            dataUri: cv.toDataURL('image/png'),
            nativeWidth: nw,
            nativeHeight: nh,
            timestampSec: null,
            viewKey: `split:${Math.round(splitPct)}`,
            viewLabel: `A/B Split ${Math.round(splitPct)}% (${itemA.fileName} | ${itemB.fileName})`
          };
        }
      });
      return card;
    });

    replaceTokenWithStudioCard(LOCAL_MODEL_TOKEN_REGEX, (tm) => {
      const rawM = (tm[1] || '').trim();
      const tail = (tm[2] || '').trim();
      const itemM = resolveStudioItem(rawM, tail);
      if (!itemM.relPath || /[\$\{\}<>\x60]/.test(itemM.relPath)) return null;
      const studioKey = `model:${itemM.ws}:${itemM.relPath}`;
      if (responseEl.querySelector(`.mcp-studio-model-card[data-studio-key="${CSS.escape(studioKey)}"]`)) return null;

      const card = document.createElement('div');
      card.className = 'mcp-inline-media-card mcp-studio-card mcp-studio-model-card';
      card.setAttribute('data-studio-key', studioKey);
      card.setAttribute('data-media-src', itemM.url);

      const header = document.createElement('div');
      header.className = 'mcp-studio-header';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = `🧊 Three.js Modeling Studio: ${itemM.fileName}`;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'mcp-studio-meta';
      metaSpan.textContent = 'Orbit · Shift/Right-Drag Pan · Scroll Zoom';
      header.append(titleSpan, metaSpan);

      const stage = document.createElement('div');
      stage.className = 'mcp-model-stage';
      const canvas = document.createElement('canvas');
      canvas.className = 'mcp-model-canvas';
      canvas.width = 720;
      canvas.height = 420;
      const hudEl = document.createElement('div');
      hudEl.className = 'mcp-model-hud';
      hudEl.textContent = `Loading ${itemM.fileName}…`;
      stage.append(canvas, hudEl);

      const subToolbar = document.createElement('div');
      subToolbar.className = 'mcp-studio-subtoolbar';
      const pinBanner = document.createElement('div');
      pinBanner.className = 'mcp-3d-pin-banner';

      const state = { yaw: 0.52, pitch: 0.22, dist: 2.65, autoSpin: true, shaderMode: 'shaded', dragging: false, lastX: 0, lastY: 0, redraw: () => {} };
      const bindTurntableCanvasEvents = (targetCanvas) => {
        targetCanvas.addEventListener('pointerdown', (ev) => {
          state.dragging = true;
          state.lastX = ev.clientX;
          state.lastY = ev.clientY;
          try { targetCanvas.setPointerCapture(ev.pointerId); } catch {}
        });
        targetCanvas.addEventListener('pointermove', (ev) => {
          if (!state.dragging) return;
          const dx = ev.clientX - state.lastX;
          const dy = ev.clientY - state.lastY;
          state.lastX = ev.clientX;
          state.lastY = ev.clientY;
          state.yaw += dx * 0.011;
          state.pitch = Math.max(-1.45, Math.min(1.45, state.pitch + dy * 0.011));
          state.redraw();
        });
        targetCanvas.addEventListener('pointerup', () => { state.dragging = false; });
        targetCanvas.addEventListener('pointercancel', () => { state.dragging = false; });
        targetCanvas.addEventListener('wheel', (ev) => {
          ev.preventDefault();
          state.dist = Math.max(1.05, Math.min(7.5, state.dist * (ev.deltaY > 0 ? 1.09 : 0.92)));
          state.redraw();
        }, { passive: false });
      };
      bindTurntableCanvasEvents(canvas);

      const toolbar = document.createElement('div');
      toolbar.className = 'mcp-studio-toolbar';
      const mkBtn = (label, active, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mcp-studio-btn' + (active ? ' is-active' : '');
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
        b.textContent = label;
        b.addEventListener('click', onClick);
        return b;
      };
      let bShaded, bClay, bWire, bSpin, bReset;
      const setShader = (m) => {
        state.shaderMode = m;
        for (const [b, k] of [[bShaded, 'shaded'], [bClay, 'clay'], [bWire, 'wire']]) {
          const on = k === m;
          b.classList.toggle('is-active', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        state.redraw();
      };
      bShaded = mkBtn('☀ Shaded', true, () => setShader('shaded'));
      bClay = mkBtn('🗿 Clay', false, () => setShader('clay'));
      bWire = mkBtn('🕸 Wireframe', false, () => setShader('wire'));
      bSpin = mkBtn('↻ Auto-Spin', true, () => {
        state.autoSpin = !state.autoSpin;
        bSpin.classList.toggle('is-active', state.autoSpin);
        bSpin.setAttribute('aria-pressed', state.autoSpin ? 'true' : 'false');
      });
      bReset = mkBtn('⌖ Reset', false, () => {
        state.yaw = 0.52; state.pitch = 0.22; state.dist = 2.65;
        state.redraw();
      });
      toolbar.append(bShaded, bClay, bWire, bSpin, bReset);

      let loadingGlb = false;
      let studioHandle = null;
      card._mcpTryHydrate = () => {
        const freshM = resolveStudioItem(rawM, tail);
        if (!card.getAttribute('data-mcp-hydrated') && (!loadingGlb || freshM.dataUri)) {
          loadingGlb = true;
          if (hudEl) hudEl.textContent = `⏳ Loading ${freshM.fileName || '3D model'}…`;
          fetchStudioDataUri(freshM.dataUri || freshM.url, (dUri) => {
            loadingGlb = false;
            if (hudEl) hudEl.textContent = `⏳ Mounting Three.js Studio (${freshM.fileName || '3D model'})…`;
            void ensureVendorBundleLoaded('three').then(() => {
              if (window.MCPThreeStudio && typeof window.MCPThreeStudio.mountThreeModelingStudio === 'function') {
                window.MCPThreeStudio.mountThreeModelingStudio({
                  card,
                  stageEl: stage,
                  canvas,
                  hudEl,
                  toolbarEl: toolbar,
                  subToolbarEl: subToolbar,
                  pinBannerEl: pinBanner,
                  source: dUri,
                  fileName: freshM.fileName
                }).then((handle) => {
                  studioHandle = handle;
                  card._mcpThreeStudio = handle;
                  if (card.classList.contains('is-collapsed')) {
                    handle.setCollapsed(true);
                  }
                }).catch(() => {
                  let fallbackCanvas = canvas;
                  if (!canvas.getContext('2d')) {
                    fallbackCanvas = document.createElement('canvas');
                    fallbackCanvas.className = canvas.className;
                    fallbackCanvas.width = canvas.width;
                    fallbackCanvas.height = canvas.height;
                    canvas.replaceWith(fallbackCanvas);
                    bindTurntableCanvasEvents(fallbackCanvas);
                  }
                  mountGlbTurntableViewer(card, fallbackCanvas, hudEl, dUri, freshM.fileName, state);
                });
              } else {
                mountGlbTurntableViewer(card, canvas, hudEl, dUri, freshM.fileName, state);
              }
            });
          }, true, () => {
            loadingGlb = false;
            if (hudEl) {
              hudEl.textContent = `⚠ Could not load ${freshM.fileName || '3D model'} — click to retry`;
              hudEl.style.cursor = 'pointer';
              hudEl.onclick = () => { hudEl.onclick = null; card._mcpTryHydrate(); };
            }
          });
        }
      };
      let prevAutoSpinBeforeCollapse = null;
      card._mcpOnCollapseChange = (isCollapsed) => {
        if (studioHandle && typeof studioHandle.setCollapsed === 'function') {
          studioHandle.setCollapsed(isCollapsed);
          return;
        }
        if (isCollapsed) {
          prevAutoSpinBeforeCollapse = state.autoSpin;
          state.autoSpin = false;
        } else {
          if (prevAutoSpinBeforeCollapse !== null) {
            state.autoSpin = prevAutoSpinBeforeCollapse;
            prevAutoSpinBeforeCollapse = null;
          }
          requestAnimationFrame(() => state.redraw());
        }
      };
      card._mcpTryHydrate();

      card.append(header, stage, toolbar, subToolbar, pinBanner);
      attachCollapsibleHeaderToCard(card, { prefKey: studioKey, studioHeader: header });
      attachInteractiveAnnotatorToCard(card, {
        mediaKind: '3d',
        stageEl: stage,
        fileName: itemM.fileName,
        sourcePath: itemM.relPath,
        workspace: itemM.ws || '',
        peerNode: Boolean(itemM.url?.includes('node=peer')),
        captureSnapshot: async () => {
          if (card._mcpThreeStudio && typeof card._mcpThreeStudio.captureViewportSnapshot === 'function') {
            const snap = card._mcpThreeStudio.captureViewportSnapshot();
            const c = snap.camera || {};
            return {
              dataUri: snap.dataUri,
              nativeWidth: snap.width || canvas.width || 720,
              nativeHeight: snap.height || canvas.height || 420,
              timestampSec: null,
              viewKey: `3d:${c.yaw}:${c.pitch}:${c.dist}:${c.shaderMode}`,
              viewLabel: `3D View • ${itemM.fileName} (${c.shaderMode || 'pbr'})`
            };
          }
          let dUri = '';
          try { state.redraw(); dUri = canvas.toDataURL('image/png'); } catch {}
          return {
            dataUri: dUri,
            nativeWidth: canvas.width || 720,
            nativeHeight: canvas.height || 420,
            timestampSec: null,
            viewKey: `3d:${state.yaw.toFixed(2)}:${state.pitch.toFixed(2)}`,
            viewLabel: `3D View • ${itemM.fileName}`
          };
        },
        enrichRegion: async (normRect) => {
          if (card._mcpThreeStudio && typeof card._mcpThreeStudio.raycastRegionRect === 'function') {
            const threeD = card._mcpThreeStudio.raycastRegionRect(normRect);
            return {
              threeD,
              viewLabel: threeD?.mesh
                ? `3D • mesh="${threeD.mesh}"${threeD.xyz ? ` xyz=(${threeD.xyz.join(',')})` : ''}`
                : `3D View • ${itemM.fileName}`
            };
          }
          return {};
        }
      });
      return card;
    });

    replaceTokenWithStudioCard(LOCAL_THREEJS_TOKEN_REGEX, (tm) => {
      const rawT = (tm[1] || '').trim();
      const tail = (tm[2] || '').trim();
      const itemT = resolveStudioItem(rawT, tail);
      if (!itemT.relPath || /[\$\{\}<>\x60]/.test(itemT.relPath)) return null;
      if (/\.(?:glb|obj)$/i.test(itemT.relPath)) {
        return null;
      }
      const studioKey = `threejs:${itemT.ws}:${itemT.relPath}`;
      if (responseEl.querySelector(`.mcp-studio-threejs-card[data-studio-key="${CSS.escape(studioKey)}"]`)) return null;

      const card = document.createElement('div');
      card.className = 'mcp-inline-media-card mcp-studio-card mcp-studio-threejs-card';
      card.setAttribute('data-studio-key', studioKey);
      card.setAttribute('data-media-src', itemT.url);

      const header = document.createElement('div');
      header.className = 'mcp-studio-header';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = `🌐 Three.js Interactive Scene: ${itemT.fileName}`;
      const metaSpan = document.createElement('span');
      metaSpan.className = 'mcp-studio-meta';
      metaSpan.textContent = 'WebGL Live Canvas · Select & Comment';
      header.append(titleSpan, metaSpan);

      const stage = document.createElement('div');
      stage.className = 'mcp-threejs-stage';
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.title = `Three.js Scene: ${itemT.fileName}`;
      stage.appendChild(iframe);

      let loadingHtml = false;
      const injectCaptureBridgeIntoHtml = (rawHtml) => {
        const bridgeScript = `<script>(function(){try{const orig=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,a){if(t==='webgl'||t==='webgl2'||t==='experimental-webgl'){a=Object.assign({},a||{},{preserveDrawingBuffer:true});}return orig.call(this,t,a);};window.addEventListener('message',function(ev){if(!ev.data||ev.data.type!=='MCP_CAPTURE_THREEJS_FRAME')return;const cvs=[...document.querySelectorAll('canvas')];const out=document.createElement('canvas');const main=cvs[0];out.width=(main&&main.width)||800;out.height=(main&&main.height)||450;const ctx=out.getContext('2d');ctx.fillStyle='#070b12';ctx.fillRect(0,0,out.width,out.height);for(const c of cvs){try{ctx.drawImage(c,0,0,out.width,out.height);}catch{}}let ray=null;if(typeof window.__MCP_THREE_RAYCAST__==='function'){try{ray=window.__MCP_THREE_RAYCAST__(ev.data.normRect);}catch{}}parent.postMessage({type:'MCP_THREEJS_FRAME_RESULT',reqId:ev.data.reqId,dataUri:out.toDataURL('image/png'),width:out.width,height:out.height,threeD:ray},'*');});}catch{}})();<` + `/script>`;
        if (/<head[^>]*>/i.test(rawHtml)) {
          return rawHtml.replace(/<head[^>]*>/i, (m) => m + bridgeScript);
        }
        return bridgeScript + rawHtml;
      };

      card._mcpTryHydrate = async () => {
        if (card.getAttribute('data-mcp-hydrated') || loadingHtml) return;
        loadingHtml = true;
        try {
          let htmlText = '';
          if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            const extResp = await new Promise((resolve) => {
              chrome.runtime.sendMessage({ type: 'MCP_FETCH_TEXT_ASSET', url: itemT.url }, (r) => resolve(r || null));
            });
            if (extResp?.ok && typeof extResp.text === 'string') htmlText = extResp.text;
          }
          if (!htmlText) {
            const r = await fetch(itemT.url, { credentials: 'omit', cache: 'no-store' });
            if (r.ok) htmlText = await r.text();
          }
          if (htmlText) {
            iframe.srcdoc = injectCaptureBridgeIntoHtml(htmlText);
            card.setAttribute('data-mcp-hydrated', 'threejs-ready');
          }
        } catch {} finally {
          loadingHtml = false;
        }
      };
      void card._mcpTryHydrate();

      const requestIframeSnapshot = (normRect = null) => new Promise((resolve) => {
        const reqId = 'cap_' + Date.now() + '_' + Math.random().toString(36).slice(2);
        let done = false;
        const onMsg = (ev) => {
          if (ev.data?.type !== 'MCP_THREEJS_FRAME_RESULT' || ev.data.reqId !== reqId) return;
          done = true;
          window.removeEventListener('message', onMsg);
          resolve(ev.data);
        };
        window.addEventListener('message', onMsg);
        try { iframe.contentWindow?.postMessage({ type: 'MCP_CAPTURE_THREEJS_FRAME', reqId, normRect }, '*'); } catch {}
        setTimeout(() => {
          if (!done) {
            window.removeEventListener('message', onMsg);
            resolve({ dataUri: '', width: 860, height: 440, threeD: null });
          }
        }, 600);
      });

      card.append(header, stage);
      attachCollapsibleHeaderToCard(card, { prefKey: studioKey, studioHeader: header });
      attachInteractiveAnnotatorToCard(card, {
        mediaKind: 'threejs',
        stageEl: stage,
        fileName: itemT.fileName,
        sourcePath: itemT.relPath,
        workspace: itemT.ws || '',
        peerNode: Boolean(itemT.url?.includes('node=peer')),
        captureSnapshot: async () => {
          const snap = await requestIframeSnapshot(null);
          return {
            dataUri: snap.dataUri || '',
            nativeWidth: snap.width || 860,
            nativeHeight: snap.height || 440,
            timestampSec: null,
            viewKey: `threejs:${Date.now()}`,
            viewLabel: `Three.js Scene • ${itemT.fileName}`
          };
        },
        enrichRegion: async (normRect) => {
          const snap = await requestIframeSnapshot(normRect);
          return snap.threeD ? { threeD: snap.threeD } : {};
        }
      });
      return card;
    });

    for (const pendingStudio of responseEl.querySelectorAll('.mcp-studio-card:not([data-mcp-hydrated])')) {
      if (typeof pendingStudio._mcpTryHydrate === 'function') {
        pendingStudio._mcpTryHydrate();
        mountedAny = true;
      }
    }

    return mountedAny;
  }

  function hydrateMediaInResponse(responseEl, extraItems = []) {
    if (!responseEl) return;
    sanitizeLiveHttpMediaInDom(responseEl);
    const candidates = extractMediaCandidatesFromResponse(responseEl, extraItems);
    const studioMounted = hydrateStudioCardsInResponse(responseEl);
    if (!candidates.length) {
      if (studioMounted) {
        hydratedMediaNodes.add(responseEl);
        syncTurnMediaControls(responseEl);
      }
      return;
    }
    hydratedMediaNodes.add(responseEl);

    let container = responseEl.querySelector('.mcp-inline-media-gallery:not(.mcp-media-turn-controls)');
    const ensureGalleryContainer = () => {
      if (!container) {
        container = document.createElement('div');
        container.className = 'mcp-inline-media-gallery';
        responseEl.appendChild(container);
      }
      return container;
    };
    const safeDirectSrc = (u, dUri) => {
      if (dUri && dUri.startsWith('data:')) {
        if (!isFixture && location.protocol === 'https:' && /\.(mp4|webm|mov|ogv|mp3|wav|ogg)(?:[?&#]|$)/i.test(u)) {
          return dataUriToBlobUrl(dUri, u) || dUri;
        }
        return dUri;
      }
      if (!isFixture && location.protocol === 'https:' && typeof u === 'string' && u.startsWith('http://')) return '';
      return u;
    };
    for (const entry of candidates.slice(0, 50)) {
      const cleanUrl = entry.url;
      const mKey = entry.key || canonicalMediaKey(cleanUrl) || cleanUrl;
      const baseKeyNoWs = stripKeyWs(mKey);
      let existingCard = responseEl.querySelector('.mcp-inline-media-card[data-media-key="' + CSS.escape(mKey) + '"]') || responseEl.querySelector('.mcp-inline-media-card[data-media-src="' + CSS.escape(cleanUrl) + '"]');
      if (!existingCard && baseKeyNoWs && baseKeyNoWs !== mKey) {
        const unqual = responseEl.querySelector('.mcp-inline-media-card[data-media-key="' + CSS.escape(baseKeyNoWs) + '"]');
        if (unqual) {
          unqual.setAttribute('data-media-key', mKey);
          unqual.setAttribute('data-media-src', cleanUrl);
          existingCard = unqual;
        }
      }
      if (existingCard) {
        const existingMedia = existingCard.querySelector('img, video, audio');
        if (existingMedia && (existingMedia.tagName === 'VIDEO' || existingMedia.tagName === 'AUDIO')) {
          if (existingMedia.getAttribute('data-mcp-video-quality') === 'full' && existingMedia.getAttribute('data-mcp-bound-src') && !existingMedia.error) {
            continue;
          }
          if (!existingMedia.getAttribute('data-mcp-hydrated') || existingMedia.getAttribute('data-mcp-video-quality') === 'preview') {
            upgradeImgToDataUri(existingMedia, cleanUrl, entry.dataUri);
          }
          continue;
        }
        const dUri = entry.dataUri || getCachedDataUri(cleanUrl);
        if (existingMedia && dUri) {
          applyHydratedDataUriToDom(existingMedia, cleanUrl, dUri);
        } else if (existingMedia && !existingMedia.getAttribute('data-mcp-hydrated')) {
          upgradeImgToDataUri(existingMedia, cleanUrl, entry.dataUri);
        }
        continue;
      }
      const card = document.createElement('div');
      card.className = 'mcp-inline-media-card';
      card.setAttribute('data-media-src', cleanUrl);
      card.setAttribute('data-media-key', mKey);

      const urlObj = (() => { try { return new URL(cleanUrl, location.origin); } catch { return null; } })();
      const defaultName = urlObj ? decodeURIComponent(urlObj.pathname.split('/').pop() || 'media') : 'media';
      const fileName = entry.fileName || defaultName;
      const isVideo = /\.(mp4|webm|mov|ogv)(?:\?|$)/i.test(cleanUrl);
      const isAudio = /\.(mp3|wav|ogg|m4a|flac|aac|opus)(?:\?|$)/i.test(cleanUrl);
      const hydratedDataUri = entry.dataUri || getCachedDataUri(cleanUrl) || null;
      const initialSrc = safeDirectSrc(cleanUrl, hydratedDataUri);

      let visualStageHost = null;
      if (isVideo) {
        visualStageHost = document.createElement('div');
        visualStageHost.className = 'mcp-annot-stage-host';
        const video = document.createElement('video');
        video.crossOrigin = 'anonymous';
        video.controls = true;
        video.playsInline = true;
        video.preload = 'metadata';
        video.setAttribute('data-media-raw-src', cleanUrl);
        if (!hydratedDataUri && initialSrc) {
          video.src = initialSrc;
          video.setAttribute('data-mcp-bound-src', initialSrc);
        }
        visualStageHost.appendChild(video);
        card.appendChild(visualStageHost);
        upgradeImgToDataUri(video, cleanUrl, hydratedDataUri);
      } else if (isAudio) {
        visualStageHost = document.createElement('div');
        visualStageHost.className = 'mcp-annot-stage-host mcp-audio-stage-host';
        visualStageHost.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:10px;background:#070d19;border-radius:8px;';
        const waveCv = document.createElement('canvas');
        waveCv.className = 'mcp-inline-audio-wave';
        waveCv.width = 760;
        waveCv.height = 88;
        waveCv.style.cssText = 'width:100%;height:88px;display:block;border-radius:6px;background:#091224;border:1px solid rgba(148,163,184,0.28);cursor:crosshair;';
        const audio = document.createElement('audio');
        audio.controls = true;
        audio.style.width = '100%';
        audio.setAttribute('data-media-raw-src', cleanUrl);
        if (!hydratedDataUri && initialSrc) {
          audio.src = initialSrc;
          audio.setAttribute('data-mcp-bound-src', initialSrc);
        }
        visualStageHost.append(waveCv, audio);
        card.appendChild(visualStageHost);
        upgradeImgToDataUri(audio, cleanUrl, hydratedDataUri);
      } else {
        visualStageHost = document.createElement('div');
        visualStageHost.className = 'mcp-annot-stage-host';
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.decoding = 'async';
        img.draggable = false;
        img.alt = fileName;
        img.setAttribute('data-media-raw-src', cleanUrl);

        const zoomBar = document.createElement('div');
        zoomBar.className = 'mcp-image-zoom-bar';
        const zoomBtnsWrap = document.createElement('div');
        zoomBtnsWrap.className = 'mcp-image-zoom-btns';
        const zoomReadout = document.createElement('span');
        zoomReadout.className = 'mcp-image-zoom-readout';
        zoomReadout.textContent = '1.0× · 2-Finger Pan & Zoom';

        const mkImgZoomBtn = (txt, pressed, onClick) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'mcp-image-zoom-btn' + (pressed ? ' is-active' : '');
          b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
          b.textContent = txt;
          b.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onClick(ev);
          });
          return b;
        };

        let btnZ1, btnZ2, btnZ4, btnZ8, btnZ1to1, btnResetPan, btnHdImg;
        let currentZoomVal = 1;
        const syncReadout = () => {
          const curMeta = mediaMetaCache.get(mKey);
          const qRank = curMeta?.imageQualityRank || (urlHasExplicitQuality(cleanUrl) ? inferMediaQualityRank(cleanUrl, curMeta) : 1);
          const dimText = (img.naturalWidth && img.naturalHeight)
            ? `${img.naturalWidth}×${img.naturalHeight}px`
            : (curMeta?.width && curMeta?.height ? `${curMeta.width}×${curMeta.height}px` : '');
          const qualLabel = qRank >= 3 ? 'Lossless HD' : (qRank === 2 ? '8K HQ' : '4K');
          zoomReadout.textContent = `${currentZoomVal.toFixed(1)}×${dimText ? ' · ' + dimText : ''} · ${qualLabel}`;
          if (btnHdImg) {
            const isFullReady = qRank >= 3 || (!curMeta?.previewCompressed && Boolean(img.naturalWidth));
            btnHdImg.classList.toggle('is-active', isFullReady);
            btnHdImg.setAttribute('aria-pressed', isFullReady ? 'true' : 'false');
            btnHdImg.textContent = isFullReady ? '✨ HD Ready' : '✨ HD';
          }
        };
        card._mcpSyncQualityUi = syncReadout;

        const triggerFullImageUpgrade = () => {
          const curMeta = mediaMetaCache.get(mKey);
          if ((curMeta?.imageQualityRank || 0) >= 3) {
            syncReadout();
            return;
          }
          const tier = (curMeta?.originalSize || 0) > 30 * 1024 * 1024 ? 'hq' : 'full';
          const hdUrl = buildHighResMediaUrl(cleanUrl, tier);
          if (!hdUrl) return;
          if (btnHdImg) btnHdImg.textContent = '⏳ Loading HD…';
          upgradeImgToDataUri(img, hdUrl, null);
        };

        const imgZoomCtrl = attachTwoFingerZoomPanController({
          stageEl: visualStageHost,
          getTargets: () => [img],
          getAnnotating: () => Boolean(visualStageHost.querySelector('.mcp-annot-overlay.is-selecting')),
          allowSingleFingerPan: true,
          useLayoutZoom: true,
          onRequestHd: triggerFullImageUpgrade,
          onZoomChange: (z) => {
            currentZoomVal = z;
            for (const [b, zv] of [[btnZ1, 1], [btnZ2, 2], [btnZ4, 4], [btnZ8, 8]]) {
              if (!b) continue;
              const on = Math.abs(z - zv) < 0.08;
              b.classList.toggle('is-active', on);
              b.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
            if (btnResetPan) btnResetPan.style.display = z > 1.02 ? 'inline-flex' : 'none';
            syncReadout();
          }
        });

        btnZ1 = mkImgZoomBtn('1x', true, () => imgZoomCtrl.setZoom(1));
        btnZ2 = mkImgZoomBtn('2x', false, () => imgZoomCtrl.setZoom(2));
        btnZ4 = mkImgZoomBtn('4x', false, () => imgZoomCtrl.setZoom(4));
        btnZ8 = mkImgZoomBtn('8x', false, () => imgZoomCtrl.setZoom(8));
        btnZ1to1 = mkImgZoomBtn('1:1', false, () => {
          const baseW = img.offsetWidth / Math.max(1, imgZoomCtrl.getState().zoom);
          const dpr = window.devicePixelRatio || 1;
          const z1to1 = img.naturalWidth > 0 ? Math.max(1, Math.min(12, (img.naturalWidth / dpr) / Math.max(1, baseW))) : 2;
          imgZoomCtrl.setZoom(z1to1);
        });
        btnResetPan = mkImgZoomBtn('⌖ Center', false, () => imgZoomCtrl.reset());
        btnResetPan.style.display = 'none';
        btnHdImg = mkImgZoomBtn('✨ HD', false, () => triggerFullImageUpgrade());
        zoomBtnsWrap.append(btnZ1, btnZ2, btnZ4, btnZ8, btnZ1to1, btnResetPan, btnHdImg);
        zoomBar.append(zoomBtnsWrap, zoomReadout);

        img.addEventListener('dblclick', (ev) => {
          if (visualStageHost.querySelector('.mcp-annot-overlay.is-selecting')) return;
          imgZoomCtrl.setZoom(imgZoomCtrl.getState().zoom > 1.2 ? 1 : 2.5, ev.clientX, ev.clientY);
        });
        img.addEventListener('load', () => {
          img.style.visibility = '';
          if (img.naturalWidth && img.naturalHeight) {
            img.title = `${fileName} (${img.naturalWidth}×${img.naturalHeight}px)`;
          }
          syncReadout();
        });
        img.addEventListener('error', () => {
          if (!img.getAttribute('data-mcp-hydrated')) {
            img.removeAttribute('src');
            img.style.visibility = 'hidden';
          }
        });
        if (initialSrc) img.src = initialSrc;
        else img.style.visibility = 'hidden';
        visualStageHost.appendChild(img);
        card.append(visualStageHost, zoomBar);
        upgradeImgToDataUri(img, cleanUrl, hydratedDataUri);
      }

      const safeFallbackNav = toGuiMediaUrl(cleanUrl) || cleanUrl;
      const blobHref = (!isFixture && location.protocol === 'https:' && hydratedDataUri && isStreamMediaUrl(cleanUrl))
        ? (dataUriToBlobUrl(hydratedDataUri, mKey) || safeFallbackNav)
        : (isFixture ? (hydratedDataUri || safeFallbackNav) : safeFallbackNav);

      const meta = mediaMetaCache.get(mKey);
      if (meta?.previewCompressed) card.setAttribute('data-mcp-preview-compressed', 'true');
      const caption = document.createElement('div');
      caption.className = 'mcp-inline-media-caption';
      const label = document.createElement('span');
      label.textContent = '📁 Local MCP Media: ' + fileName;
      if (meta?.previewCompressed) {
        const pBadge = document.createElement('span');
        pBadge.className = 'mcp-preview-badge';
        pBadge.textContent = meta.originalSize > 0
          ? '⚡ Compressed Preview (Orig: ' + formatMediaBytes(meta.originalSize) + ')'
          : '⚡ Compressed Preview';
        label.appendChild(pBadge);
      }
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'mcp-inline-media-actions';
      const bindLazyClickBlob = (anchorEl) => {
        anchorEl.setAttribute('data-mcp-fresh-blob-bound', '1');
        anchorEl.addEventListener('click', () => {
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
            anchorEl.href = freshBlobUrl;
            setTimeout(() => { try { URL.revokeObjectURL(freshBlobUrl); } catch {} }, 120000);
          } catch {}
        });
      };
      const openLink = document.createElement('a');
      openLink.className = 'mcp-open-full-link';
      openLink.href = blobHref;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.textContent = 'Open Full Size ↗';
      bindLazyClickBlob(openLink);
      const downloadLink = document.createElement('a');
      downloadLink.className = 'mcp-download-link';
      downloadLink.href = (!isFixture && blobHref === safeFallbackNav && safeFallbackNav.startsWith('http') && !safeFallbackNav.includes('download='))
        ? (safeFallbackNav + (safeFallbackNav.includes('?') ? '&' : '?') + 'download=1')
        : blobHref;
      downloadLink.download = fileName;
      downloadLink.textContent = '⬇ Download';
      bindLazyClickBlob(downloadLink);
      actionsWrap.append(openLink, downloadLink);
      caption.append(label, actionsWrap);
      card.appendChild(caption);
      const mediaIcon = isVideo ? '🎬' : (isAudio ? '🔊' : '🖼️');
      attachCollapsibleHeaderToCard(card, { prefKey: mKey, titleText: `${mediaIcon} ${fileName}` });
      if (visualStageHost && !isAudio) {
        const itemWs = extractWsFromUrl(cleanUrl) || extractWsFromUrl(mKey) || '';
        const relSource = stripKeyWs(mKey) || fileName;
        attachInteractiveAnnotatorToCard(card, {
          mediaKind: isVideo ? 'video' : 'image',
          stageEl: visualStageHost,
          fileName,
          sourcePath: relSource,
          workspace: itemWs,
          peerNode: Boolean(cleanUrl.includes('node=peer')),
          captureSnapshot: async () => {
            const safeExportCanvas = (c, labelTxt) => {
              try { return c.toDataURL('image/png'); }
              catch {
                const fb = document.createElement('canvas');
                fb.width = 960; fb.height = 540;
                const fx = fb.getContext('2d');
                fx.fillStyle = '#070d19'; fx.fillRect(0, 0, fb.width, fb.height);
                fx.strokeStyle = '#38bdf8'; fx.lineWidth = 2; fx.strokeRect(16, 16, fb.width - 32, fb.height - 32);
                fx.fillStyle = '#f8fafc'; fx.font = '700 20px system-ui,sans-serif';
                fx.fillText(String(labelTxt || 'Media Frame').slice(0, 72), 36, 276);
                return fb.toDataURL('image/png');
              }
            };
            if (isVideo) {
              const vidEl = visualStageHost.querySelector('video');
              const vw = vidEl?.videoWidth || 1280;
              const vh = vidEl?.videoHeight || 720;
              const cw = Math.min(1600, vw);
              const ch = Math.max(1, Math.round(vh * (cw / Math.max(1, vw))));
              const cv = document.createElement('canvas');
              cv.width = cw;
              cv.height = ch;
              const ctx = cv.getContext('2d');
              ctx.fillStyle = '#020617';
              ctx.fillRect(0, 0, cw, ch);
              if (vidEl && vidEl.readyState >= 2) {
                try { ctx.drawImage(vidEl, 0, 0, cw, ch); } catch {}
              }
              const tSec = Number((vidEl?.currentTime || 0).toFixed(2));
              return {
                dataUri: safeExportCanvas(cv, `${fileName} @ ${formatAnnotTimestamp(tSec)}`),
                nativeWidth: vw,
                nativeHeight: vh,
                timestampSec: tSec,
                viewKey: `t:${tSec.toFixed(2)}`,
                viewLabel: `Video Frame @ ${formatAnnotTimestamp(tSec)} (${fileName})`
              };
            }
            const imgEl = visualStageHost.querySelector('img');
            const iw = imgEl?.naturalWidth || imgEl?.width || 1024;
            const ih = imgEl?.naturalHeight || imgEl?.height || 768;
            const cw = Math.min(1600, iw);
            const ch = Math.max(1, Math.round(ih * (cw / Math.max(1, iw))));
            const cv = document.createElement('canvas');
            cv.width = cw;
            cv.height = ch;
            const ctx = cv.getContext('2d');
            ctx.fillStyle = '#020617';
            ctx.fillRect(0, 0, cw, ch);
            if (imgEl && imgEl.naturalWidth > 0) {
              try { ctx.drawImage(imgEl, 0, 0, cw, ch); } catch {}
            }
            return {
              dataUri: safeExportCanvas(cv, fileName),
              nativeWidth: iw,
              nativeHeight: ih,
              timestampSec: null,
              viewKey: 'default',
              viewLabel: fileName
            };
          },
          onSelectRegion: (ann) => {
            if (isVideo && ann.timestampSec !== null && ann.timestampSec !== undefined) {
              const vidEl = visualStageHost.querySelector('video');
              if (vidEl) {
                try { vidEl.pause(); vidEl.currentTime = Number(ann.timestampSec) || 0; } catch {}
              }
            }
          }
        });
      }
      if (!mountCardInlineAtToken(responseEl, mKey, cleanUrl, card)) {
        ensureGalleryContainer().appendChild(card);
      }
    }
    syncTurnMediaControls(responseEl);
  }

  const settledHistoricalTurns = new WeakMap();
  let lastHydrateMediaCatalogSize = 0;
  function hydrateAllResponses(extraItemsForLatest = []) {
    const nodes = collectResponseContainers(document);
    const catalogChanged = mediaByPathCache.size !== lastHydrateMediaCatalogSize;
    lastHydrateMediaCatalogSize = mediaByPathCache.size;
    for (let i = 0; i < nodes.length; i++) {
      const resp = nodes[i];
      const isLast = i === nodes.length - 1;
      const hasExtra = Boolean(isLast && extraItemsForLatest && extraItemsForLatest.length);
      const isStreaming = resp.getAttribute('data-is-streaming') === 'true';
      if (!catalogChanged && !hasExtra && !isStreaming) {
        const tc = resp.textContent || '';
        const sig = `${resp.childElementCount}:${tc.length}:${tc.slice(-96)}`;
        if (settledHistoricalTurns.get(resp) === sig && !resp.querySelector('img[data-media-raw-src]:not([data-mcp-hydrated]), video[data-media-raw-src]:not([data-mcp-hydrated]), audio[data-media-raw-src]:not([data-mcp-hydrated]), .mcp-studio-card:not([data-mcp-hydrated])')) {
          continue;
        }
        hydrateMediaInResponse(resp, []);
        const postTc = resp.textContent || '';
        settledHistoricalTurns.set(resp, `${resp.childElementCount}:${postTc.length}:${postTc.slice(-96)}`);
        continue;
      }
      hydrateMediaInResponse(resp, hasExtra ? extraItemsForLatest : []);
      if (!isStreaming) {
        const postTc = resp.textContent || '';
        settledHistoricalTurns.set(resp, `${resp.childElementCount}:${postTc.length}:${postTc.slice(-96)}`);
      }
    }
  }

  function randomNonRepeatingDelay(minMs, maxMs, recordHistory = true) {
    const span = Math.max(0, maxMs - minMs);
    if (span === 0) return minMs;
    const buf = new Uint32Array(1);
    let picked = minMs;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (window.crypto?.getRandomValues) window.crypto.getRandomValues(buf);
      else buf[0] = Math.floor(Math.random() * 0x100000000);
      picked = minMs + (buf[0] % (span + 1));
      if (picked !== lastRandomDelayMs) break;
    }
    if (picked === lastRandomDelayMs) {
      picked = minMs + ((picked - minMs + 1) % (span + 1));
    }
    lastRandomDelayMs = picked;
    if (recordHistory) delayHistory.push(picked);
    return picked;
  }

  function nextActionDelayMs() {
    return randomNonRepeatingDelay(MIN_ACTION_DELAY_MS, MAX_ACTION_DELAY_MS, true);
  }

  function nextApprovalDelayMs() {
    return randomNonRepeatingDelay(MIN_APPROVAL_DELAY_MS, MAX_APPROVAL_DELAY_MS, isFixture);
  }

  function active() {
    return window._geminiAutoPilot && window._geminiAutoPilotController === controller;
  }

  function delay(ms, ignoreActive = false) {
    return new Promise(resolve => {
      if (!ignoreActive && !active()) return resolve(false);
      let settled = false;
      const timerId = ++bgTimerSeq;
      const done = (val = (ignoreActive ? true : active())) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (!ignoreActive) timers.delete(timer);
        bgTimerCallbacks.delete(timerId);
        resolve(ignoreActive ? true : val);
      };
      const timer = setTimeout(() => done(ignoreActive ? true : active()), ms);
      if (!ignoreActive) timers.set(timer, done);
      if (!isFixture && ms > 0) {
        bgTimerCallbacks.set(timerId, () => done(ignoreActive ? true : active()));
        try { bgPort?.postMessage({ type: 'MCP_BG_DELAY', id: timerId, ms }); } catch {}
      }
    });
  }

  function hostChainClear(el) {
    let cur = el;
    while (cur) {
      if (cur.nodeType === Node.ELEMENT_NODE) {
        if (cur.matches?.('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]')) return false;
        const st = getComputedStyle(cur);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
      }
      const root = cur.getRootNode?.();
      cur = cur.parentElement || (root instanceof ShadowRoot ? root.host : null);
    }
    return true;
  }

  function visible(el) {
    if (!el?.isConnected || !el.getClientRects().length) return false;
    return hostChainClear(el);
  }

  function enabled(el) {
    return visible(el) && !el.readOnly && !el.matches?.(':disabled');
  }

  function latestResponse() {
    const nodes = collectResponseContainers(document);
    return nodes.length ? nodes[nodes.length - 1] : null;
  }

  function hasNewerUser(response) {
    if (!response) return false;
    const users = document.querySelectorAll(USER_SELECTOR);
    if (!users.length) return false;
    const lastUser = users[users.length - 1];
    return Boolean(response.compareDocumentPosition(lastUser) & Node.DOCUMENT_POSITION_FOLLOWING);
  }

  function responseProgressSignature(el) {
    if (!el) return '';
    const hasBanner = Boolean(el.querySelector?.('.mcp-blank-thinking-banner'));
    const tc = hasBanner ? extractTextWithoutElements(el, '.mcp-blank-thinking-banner') : (el.textContent || '');
    const childCount = Math.max(0, (el.childElementCount || 0) - (hasBanner ? 1 : 0));
    return tc.length + ':' + childCount + ':' + tc.slice(-160);
  }

  function responseText(el) {
    if (!el) return '';
    if (el.querySelector?.('.mcp-blank-thinking-banner')) {
      return extractTextWithoutElements(el, '.mcp-blank-thinking-banner').trim();
    }
    return (el.innerText || el.textContent || '').trim();
  }

  function extractResponseTextWithoutCode(responseEl) {
    if (!responseEl) return '';
    return extractTextWithoutElements(responseEl, 'pre, model-thoughts, [data-test-id*="thought"], .thought-container, response-footer, .response-footer, message-actions, .message-actions, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token').trim();
  }

  function userQueryText(el) {
    const lines = el.querySelectorAll('.query-text-line');
    const raw = lines.length ? [...lines].map(responseText).join('\n').trim() : responseText(el);
    return raw.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/^You said[^\n]*\n?/i, '').trim() ||
      raw.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/^You said\s*/i, '').trim();
  }

  function normalizeConnectorLabel(val) {
    return (val || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/^@+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function canonicalConnectorLabel(val) {
    const norm = normalizeConnectorLabel(val);
    if (!norm) return '';
    if (/^local\s*mcp\s*2$/.test(norm) || /^remote-workspace-bridge\s*2$/.test(norm)) return 'Local MCP 2';
    if (/^local\s*mcp$/.test(norm) || /^remote-workspace-bridge$/.test(norm)) return 'Local MCP';
    if (/^s22\s*mcp$/.test(norm)) return 'S22 MCP';
    if (/^note\s*mcp$/.test(norm)) return 'Note MCP';
    const m = norm.match(/^local\s*mcp\s*(\d+)$/);
    if (m) return 'Local MCP ' + m[1];
    return (val || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/^@+/, '').replace(/\s+/g, ' ').trim();
  }

  function dedupeConnectorList(list) {
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(list) ? list : [])) {
      const canon = canonicalConnectorLabel(raw);
      const norm = normalizeConnectorLabel(canon);
      if (!norm || !CONNECTOR_PATTERN.test(canon) || seen.has(norm)) continue;
      seen.add(norm);
      out.push(canon);
    }
    return out;
  }

  function isEditorMentionCard(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.closest?.(AUXILIARY_SELECTOR)) return false;
    const clean = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    if (!CONNECTOR_PATTERN.test(clean)) return false;
    if (el.hasAttribute('data-autopilot-fake-mention')) return false;
    if (el.matches?.(CHIP_SELECTOR)) return true;
    if (el.getAttribute('contenteditable') === 'false') return true;
    if (el.closest?.('[contenteditable="false"], ' + CHIP_SELECTOR)) return true;
    const cls = typeof el.className === 'string' ? el.className : '';
    if (/(?:mention|chip|blot|extension|connector|pill)/i.test(cls)) return true;
    for (const attr of (el.getAttributeNames ? el.getAttributeNames() : [])) {
      if (/^data-(?:mention|quill|blot|extension|tool|id|value|label)/i.test(attr)) return true;
    }
    return false;
  }

  function isMention(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.closest?.(EDITOR_SELECTOR + ', rich-textarea, .input-area')) {
      return isEditorMentionCard(el);
    }
    const clean = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    return el.matches?.(CHIP_SELECTOR) || (el.matches?.('strong, b, span, a, [contenteditable="false"]') && CONNECTOR_PATTERN.test(clean));
  }

  function extractMentionsFromTurn(turnEl) {
    if (!turnEl) return [];
    const found = [];
    const seen = new Set();
    const add = rawLabel => {
      const clean = (rawLabel || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/^@+/, '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const norm = clean.toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        found.push(clean);
      }
    };
    for (const node of turnEl.querySelectorAll('strong, b, span, a, [contenteditable="false"], ' + CHIP_SELECTOR)) {
      const clean = (node.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
      const m = clean.match(CONNECTOR_PATTERN);
      if (m) add(m[1]);
    }
    const raw = userQueryText(turnEl);
    const prefixMatch = raw.match(CONNECTOR_MULTI_PREFIX_PATTERN);
    if (prefixMatch) {
      CONNECTOR_GLOBAL_PATTERN.lastIndex = 0;
      let m;
      while ((m = CONNECTOR_GLOBAL_PATTERN.exec(prefixMatch[0])) !== null) {
        add(m[1]);
      }
    }
    return found;
  }

  function isEditableCandidate(el) {
    if (!enabled(el)) return false;
    if (el.closest?.(RESPONSE_SELECTOR + ', ' + USER_SELECTOR + ', [role="dialog"], dialog, ' + AUXILIARY_SELECTOR + ', ' + CHIP_SELECTOR)) return false;
    let cur = el;
    while (cur) {
      if (cur.nodeType === Node.ELEMENT_NODE && cur.matches?.(RESPONSE_SELECTOR + ', [role="dialog"], dialog, ' + AUXILIARY_SELECTOR)) return false;
      const root = cur.getRootNode?.();
      cur = cur.parentElement || (root instanceof ShadowRoot ? root.host : null);
    }
    if (el.matches?.('textarea, input')) {
      const label = (el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').toLowerCase();
      if (label.includes('fallback') && el.getBoundingClientRect().width <= 4) return false;
      return true;
    }
    const ce = el.getAttribute('contenteditable');
    if (ce === 'false' || (ce === null && !el.isContentEditable)) return false;
    return true;
  }

  function collectComposerEditors() {
    const results = [];
    const seen = new Set();
    const visitRoot = root => {
      if (!root) return;
      for (const el of root.querySelectorAll?.(EDITOR_SELECTOR) || []) {
        if (!seen.has(el) && isEditableCandidate(el)) {
          seen.add(el);
          results.push(el);
        }
      }
      for (const node of root.querySelectorAll?.('*') || []) {
        if (node.shadowRoot) visitRoot(node.shadowRoot);
      }
    };
    for (const comp of document.querySelectorAll(COMPOSER_SELECTOR)) {
      visitRoot(comp);
      if (comp.shadowRoot) visitRoot(comp.shadowRoot);
    }
    if (!results.length) {
      for (const el of document.querySelectorAll(EDITOR_SELECTOR)) {
        if (!seen.has(el) && isEditableCandidate(el)) {
          seen.add(el);
          results.push(el);
        }
      }
    }
    return results;
  }

  function findPromptEditor() {
    const editors = collectComposerEditors();
    return editors.find(el => el.matches?.('.ql-editor')) ||
      editors.find(el => el.isContentEditable || el.hasAttribute?.('contenteditable')) ||
      editors[0] || null;
  }

  function detectConversationConnectorsStrict() {
    const editor = findPromptEditor();
    if (editor) {
      const cardsInEditor = dedupeConnectorList(getEditorMentionCards(editor).map(n => canonicalConnectorLabel(n.textContent)));
      if (cardsInEditor.length) return cardsInEditor;
    }
    const userTurns = document.querySelectorAll(USER_SELECTOR);
    for (let i = userTurns.length - 1; i >= 0; i--) {
      const found = dedupeConnectorList(extractMentionsFromTurn(userTurns[i]));
      if (found.length) return found;
      const rawTxt = userTurns[i].textContent || '';
      const atHits = [];
      const atRe = /@((?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?))\b/gi;
      let am;
      while ((am = atRe.exec(rawTxt)) !== null) atHits.push(am[1]);
      const dedupAt = dedupeConnectorList(atHits);
      if (dedupAt.length) return dedupAt;
    }
    const fromDrawers = [];
    for (const root of collectAllRoots(document)) {
      for (const node of root.querySelectorAll?.('.tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(node)) continue;
        const txt = node.textContent || '';
        CONNECTOR_GLOBAL_PATTERN.lastIndex = 0;
        let m;
        while ((m = CONNECTOR_GLOBAL_PATTERN.exec(txt)) !== null) {
          fromDrawers.push(m[1]);
        }
      }
    }
    for (const resp of collectResponseContainers(document)) {
      for (const node of resp.querySelectorAll?.('extension-processing, mat-expansion-panel-header, .tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(node)) continue;
        const txt = node.textContent || '';
        CONNECTOR_GLOBAL_PATTERN.lastIndex = 0;
        let m;
        while ((m = CONNECTOR_GLOBAL_PATTERN.exec(txt)) !== null) {
          fromDrawers.push(m[1]);
        }
      }
    }
    return dedupeConnectorList(fromDrawers);
  }

  function detectActiveConnectors(overrideConnectors) {
    if (Array.isArray(overrideConnectors) && overrideConnectors.length) {
      const cleaned = dedupeConnectorList(overrideConnectors);
      if (cleaned.length) {
        lastDetectedConnectors = cleaned;
        return lastDetectedConnectors;
      }
    }
    if (typeof overrideConnectors === 'string' && overrideConnectors.trim()) {
      const found = [];
      CONNECTOR_GLOBAL_PATTERN.lastIndex = 0;
      let m;
      while ((m = CONNECTOR_GLOBAL_PATTERN.exec(overrideConnectors)) !== null) {
        found.push(m[1]);
      }
      const deduped = dedupeConnectorList(found.length ? found : [overrideConnectors]);
      if (deduped.length) {
        lastDetectedConnectors = deduped;
        return lastDetectedConnectors;
      }
    }
    const strictFound = detectConversationConnectorsStrict();
    if (strictFound.length) {
      lastDetectedConnectors = strictFound;
      return strictFound;
    }
    if (typeof lastBridgeState?.serverName === 'string' && CONNECTOR_PATTERN.test(lastBridgeState.serverName.trim())) {
      lastDetectedConnectors = dedupeConnectorList([lastBridgeState.serverName.trim()]);
      return lastDetectedConnectors;
    }
    const fallback = dedupeConnectorList(lastDetectedConnectors);
    return fallback.length ? fallback : ['Local MCP'];
  }

  function detectActiveConnector(overrideConnectors) {
    return detectActiveConnectors(overrideConnectors).join(' + ');
  }

  function editorText(el, stripPlainConnectorPrefixes = true) {
    if (!el) return '';
    if (el.matches?.('textarea, input')) {
      const v = (el.value || '').trim();
      return stripPlainConnectorPrefixes ? v.replace(CONNECTOR_MULTI_PREFIX_PATTERN, '').trim() : v;
    }
    function text(node) {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.tagName === 'BR') return '\n';
      if (node !== el && (isEditorMentionCard(node) || node.matches?.(AUXILIARY_SELECTOR + ', ' + CHIP_SELECTOR))) return '';
      const inner = [...node.childNodes].map(text).join('');
      return (node !== el && /^(?:P|DIV|LI|BLOCKQUOTE|PRE|H[1-6])$/.test(node.tagName)) ? inner + '\n' : inner;
    }
    const raw = text(el).replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    return stripPlainConnectorPrefixes ? raw.replace(CONNECTOR_MULTI_PREFIX_PATTERN, '').trim() : raw;
  }

  function generating() {
    return [...document.querySelectorAll('button[aria-label="Stop response" i], button[aria-label="Stop generating" i], button[aria-label="Stop" i], .stop-generating-button')].some(visible) ||
      Boolean(latestResponse()?.getAttribute('data-is-streaming') === 'true');
  }

  function completed(response) {
    if (!response) return false;
    if (response.getAttribute('data-is-streaming') === 'false') return true;
    const footerSel = 'response-footer, .response-footer, message-actions, .message-actions, button[aria-label*="Good response" i], button[aria-label*="Copy" i], button[data-test-id="like-button"]';
    const scope = (response.parentElement && response.parentElement !== document.body && response.parentElement !== document.querySelector('main')) ? response.parentElement : response;
    if ([...scope.querySelectorAll(footerSel)].some(visible)) return true;
    if ([...document.querySelectorAll('main > .response-footer, main > response-footer')].some(visible)) return true;
    const cleanText = extractResponseTextWithoutCode(response);
    return MAGIC_WORD_PATTERN.test(cleanText) || REFUSAL_PATTERN.test(cleanText);
  }

  function hasChallenge() {
    for (const alertEl of document.querySelectorAll('[role="alert"], .captcha-container, iframe[src*="recaptcha" i]')) {
      if (!visible(alertEl)) continue;
      if (alertEl.tagName === 'IFRAME' || /unusual activity|verify you are human|captcha|rate limit/i.test(alertEl.textContent || '')) {
        return true;
      }
    }
    return false;
  }

