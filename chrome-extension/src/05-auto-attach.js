  function computeMaxBridgeNudgeSeq(data) {
    let maxId = Math.max(Number(data?.latestSeq) || 0, Number(data?.seq) || 0, Number(data?.nudgeId) || 0);
    if (Array.isArray(data?.outbox)) {
      for (const item of data.outbox) {
        const itemSeq = Math.max(Number(item?.nudgeId) || 0, Number(item?.seq) || 0);
        if (itemSeq > maxId) maxId = itemSeq;
      }
    }
    return maxId;
  }

  function preseedSettledResponsesAtBoot() {
    if (isFixture || generating()) return;
    try {
      for (const resp of collectResponseContainers(document)) {
        if (completed(resp)) {
          processedResponses.add(resp);
          const rt = responseText(resp);
          if (rt && !isBlankFinishedThinkingResponse(resp)) processedTexts.add(rt);
        }
      }
    } catch {}
  }

  function syncConversationContextOnUrlChange() {
    const nextConvId = getConversationId(location.href);
    if (nextConvId === currentConversationId) return false;
    const wasRootPromotion = currentConversationId === 'root' && Boolean(nextConvId) && nextConvId !== 'root';
    currentConversationId = nextConvId;
    conversationEnteredWallMs = Date.now();
    if (wasRootPromotion) {
      if (lastBridgeState) {
        lastNudgeId = Math.max(lastNudgeId ?? 0, computeMaxBridgeNudgeSeq(lastBridgeState));
      }
    } else {
      pending = null;
      candidate = null;
      wasRunningJobs = false;
      consecutiveRefusals = 0;
      consecutiveBlankThinking = 0;
      lastAutoContinuedResponse = null;
      lastObservedRespText = '';
      lastDomProgressAt = Date.now();
      conversationOwnedJobIds.clear();
      lastDetectedConnectors = Array.isArray(config.defaultConnectors) && config.defaultConnectors.length
        ? [...config.defaultConnectors]
        : [];
      lastNudgeId = lastBridgeState
        ? computeMaxBridgeNudgeSeq(lastBridgeState)
        : (config.honorInitialNudge ? 0 : null);
      preseedSettledResponsesAtBoot();
    }
    return !wasRootPromotion;
  }

  function isAllowedRootToConvPromotion(prevHref, currHref) {
    try {
      const prev = new URL(prevHref, location.origin);
      const curr = new URL(currHref, location.origin);
      return prev.origin === curr.origin && /^\/(?:u\/\d+\/)?app\/?$/.test(prev.pathname) && /^\/(?:u\/\d+\/)?app\/[^/]+$/.test(curr.pathname);
    } catch {
      return false;
    }
  }

  function guard() {
    if (!active()) return false;
    if (location.href !== startUrl) {
      if (isAllowedRootToConvPromotion(startUrl, location.href)) {
        startUrl = location.href;
        currentConversationId = getConversationId(location.href);
      } else {
        syncConversationContextOnUrlChange();
        stop('Navigation detected; restart manually');
        return false;
      }
    }
    if (hasChallenge()) {
      stop('Verification challenge detected');
      return false;
    }
    if (performance.now() - startedAt >= MAX_RUNTIME_MS || proceededCount >= MAX_ACTIONS || approvedCount >= MAX_ACTIONS * 10) {
      stop('Session limit reached');
      return false;
    }
    return true;
  }

  // Idle focusin auto-typing intentionally removed in v7.3.7: never write into composer while user is idle.

  let lastUserEditAt = 0;

  function composerHasRawContent(el) {
    if (!el) return false;
    if (getEditorMentionCards(el).length > 0) return true;
    const raw = (el.textContent || el.innerText || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    return raw.length > 0;
  }

  function composerBusyWithUser(el) {
    if (isMentionMenuOpen()) return true;
    const target = el || findPromptEditor();
    if (target && composerHasRawContent(target)) return true;
    if (!isFixture && lastUserEditAt > 0 && (Date.now() - lastUserEditAt) < 15000) return true;
    return false;
  }

  // === Auto-Attach @Local MCP on Every New Prompt ===
  const AUTO_TAG_STORAGE_KEY = 'glbAutoTagEnabled';
  const SEND_BUTTON_SELECTOR = 'button[aria-label*="Send" i], button[aria-label*="Submit" i], button[aria-label*="Gửi" i], button[mattooltip*="Send" i], button[mattooltip*="Gửi" i], button.send-button, [data-test-id="send-button"], button[type="submit"]';
  let lastMentionDebug = null;

  function showGlbToast(text, tone = 'info') {
    try {
      const id = 'glb-inline-toast';
      let el = document.getElementById(id);
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        document.body.appendChild(el);
      }
      const colors = tone === 'ok'
        ? 'background:#065f46;color:#ecfdf5;border:1px solid #34d399;'
        : tone === 'warn'
          ? 'background:#78350f;color:#fef3c7;border:1px solid #f59e0b;'
          : 'background:#111827;color:#f9fafb;border:1px solid #4b5563;';
      el.style.cssText = `position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:9px 14px;border-radius:10px;font:600 13px/1.4 system-ui,-apple-system,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:90vw;text-align:center;pointer-events:none;transition:opacity .2s ease;opacity:1;${colors}`;
      el.textContent = text;
      clearTimeout(el._hideTimer);
      el._hideTimer = setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => { try { el.remove(); } catch {} }, 250);
      }, tone === 'ok' ? 2400 : 4500);
    } catch {}
  }
  let autoTagEnabled = true;
  let autoTagInFlight = false;
  let autoTagSubmitInFlight = false;
  let bypassAutoTagSubmitUntil = 0;
  let autoTagDismissedInDraft = false;
  let autoTagSawCardInDraft = false;
  let autoTagLastAttemptAt = 0;
  let autoTagLastUrl = location.href;
  let autoTagTimer = null;

  function loadAutoTagSetting() {
    try {
      const localRaw = localStorage.getItem(AUTO_TAG_STORAGE_KEY);
      if (localRaw === 'false') autoTagEnabled = false;
      else if (localRaw === 'true') autoTagEnabled = true;
    } catch {}
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
      try {
        chrome.storage.local.get({ [AUTO_TAG_STORAGE_KEY]: true }, res => {
          if (chrome.runtime?.lastError) return;
          autoTagEnabled = res?.[AUTO_TAG_STORAGE_KEY] !== false;
          try { localStorage.setItem(AUTO_TAG_STORAGE_KEY, String(autoTagEnabled)); } catch {}
          if (autoTagEnabled) scheduleAutoTagCheck(300, 'storage_init');
        });
      } catch {}
    } else if (autoTagEnabled) {
      scheduleAutoTagCheck(300, 'storage_init');
    }
  }

  function setAutoTagEnabled(nextVal) {
    autoTagEnabled = Boolean(nextVal);
    try { localStorage.setItem(AUTO_TAG_STORAGE_KEY, String(autoTagEnabled)); } catch {}
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.set) {
      try { chrome.storage.local.set({ [AUTO_TAG_STORAGE_KEY]: autoTagEnabled }); } catch {}
    }
    if (autoTagEnabled) {
      autoTagDismissedInDraft = false;
      autoTagLastAttemptAt = 0;
      scheduleAutoTagCheck(120, 'toggle_on');
    }
  }

  function moveCaretToEnd(el) {
    if (!el) return;
    try {
      el.focus();
      if (el.matches?.('textarea, input')) {
        const len = (el.value || '').length;
        el.setSelectionRange?.(len, len);
        return;
      }
      const sel = window.getSelection?.();
      if (!sel) return;
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    } catch {}
  }

  function scheduleAutoTagCheck(delayMs = 350, reason = 'scheduled') {
    if (!autoTagEnabled) return;
    clearTimeout(autoTagTimer);
    autoTagTimer = setTimeout(() => {
      autoTagTimer = null;
      void maybeAutoTagComposer(reason);
    }, delayMs);
  }

  async function maybeAutoTagComposer(reason = 'loop') {
    if (!autoTagEnabled || autoTagInFlight || autoTagSubmitInFlight || mentionLockPromise || inserting || pending) return false;
    if (!isFixture && document.visibilityState === 'hidden') return false;
    if (location.href !== autoTagLastUrl) {
      autoTagLastUrl = location.href;
      autoTagDismissedInDraft = false;
      autoTagSawCardInDraft = false;
      autoTagLastAttemptAt = 0;
    }
    const ed = findPromptEditor();
    if (!ed || !visible(ed) || !enabled(ed)) return false;
    const existingCards = getEditorMentionCards(ed);
    if (existingCards.length > 0) {
      autoTagSawCardInDraft = true;
      return false;
    }
    if (autoTagDismissedInDraft) return false;
    if (generating() && reason !== 'toggle_on' && reason !== 'focus') return false;
    if (editorText(ed, false)) return false;
    if (reason === 'loop' || reason === 'interval') {
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && activeEl !== ed && !ed.contains(activeEl) && activeEl.matches?.('input, textarea, [contenteditable="true"]')) {
        return false;
      }
      const selText = String(window.getSelection?.()?.toString() || '').trim();
      if (selText.length > 0) return false;
    }
    const nowTs = Date.now();
    if (reason !== 'toggle_on' && reason !== 'focus' && (nowTs - autoTagLastAttemptAt) < 2500) return false;

    autoTagInFlight = true;
    autoTagLastAttemptAt = nowTs;
    try {
      const conns = detectActiveConnectors();
      const targets = Array.isArray(conns) && conns.length ? conns : ['Local MCP'];
      const updated = await ensureMcpMentions(ed, targets, { ignoreStopEpoch: true });
      const finalEd = updated || findPromptEditor();
      if (finalEd && getEditorMentionCards(finalEd).length > 0) {
        autoTagSawCardInDraft = true;
        moveCaretToEnd(finalEd);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      autoTagInFlight = false;
    }
  }

  function findActiveSendButton(editor) {
    const composerRoot = editor?.closest?.(COMPOSER_SELECTOR) || editor?.parentElement || document;
    let sendBtns = [...(composerRoot.querySelectorAll?.(SEND_BUTTON_SELECTOR) || [])].filter(enabled);
    if (!sendBtns.length) {
      sendBtns = [...document.querySelectorAll(SEND_BUTTON_SELECTOR)].filter(enabled);
    }
    return sendBtns[sendBtns.length - 1] || null;
  }

  function shouldInterceptSubmitForAutoTag(ed) {
    if (!autoTagEnabled || autoTagDismissedInDraft || autoTagSubmitInFlight) return false;
    if (Date.now() < bypassAutoTagSubmitUntil) return false;
    if (!ed || !visible(ed) || !enabled(ed)) return false;
    if (isMentionMenuOpen()) return false;
    if (getEditorMentionCards(ed).length > 0) return false;
    if (!editorText(ed, false)) return false;
    return true;
  }

  async function triggerSendAfterAutoTag(editor) {
    bypassAutoTagSubmitUntil = Date.now() + 1800;
    await delay(140, true);
    const ed = findPromptEditor() || editor;
    const sendBtn = findActiveSendButton(ed);
    if (sendBtn) {
      triggerClick(sendBtn);
    } else if (ed) {
      try {
        const enterOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
        ed.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
        ed.dispatchEvent(new KeyboardEvent('keyup', enterOpts));
      } catch {}
    }
    autoTagDismissedInDraft = false;
    autoTagSawCardInDraft = false;
    autoTagLastAttemptAt = 0;
    scheduleAutoTagCheck(1200, 'after_submit');
    if (!active()) {
      lastUserEditAt = 0;
      setTimeout(() => { if (!active() && window._geminiAutoPilotController === controller) resume('Auto-resumed after auto-tag send'); }, 250);
    }
  }

  async function interceptAndAttachBeforeSubmit(ed) {
    if (autoTagSubmitInFlight) return;
    autoTagSubmitInFlight = true;
    try {
      const conns = detectActiveConnectors();
      const targets = Array.isArray(conns) && conns.length ? conns : ['Local MCP'];
      const updated = await ensureMcpMentions(ed, targets, { ignoreStopEpoch: true });
      await triggerSendAfterAutoTag(updated || findPromptEditor() || ed);
    } catch {
      await triggerSendAfterAutoTag(findPromptEditor() || ed);
    } finally {
      autoTagSubmitInFlight = false;
    }
  }

  function onUserInput(event) {
    if (event.isTrusted && event.composedPath().some(el => el.matches?.(EDITOR_SELECTOR + ', rich-textarea, [contenteditable], textarea, input'))) {
      if (!inserting && !autoTagSubmitInFlight) {
        lastUserEditAt = Date.now();
        const ed = findPromptEditor();
        if (ed) {
          const cards = getEditorMentionCards(ed);
          if (cards.length > 0) {
            autoTagSawCardInDraft = true;
          } else if (autoTagSawCardInDraft) {
            // User intentionally deleted the auto-attached card for this message
            autoTagDismissedInDraft = true;
          }
        }
        stop('User editing; restart manually');
      }
    }
  }

  function onUserSubmitKey(event) {
    if (!event.isTrusted) return;
    const inEditor = event.composedPath().some(el => el.matches?.(EDITOR_SELECTOR + ', rich-textarea, [contenteditable], textarea, input'));
    if (inEditor && !['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Escape'].includes(event.key)) {
      if (!(event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && !document.querySelector('at-mentions-menu, at-mentions-menu-v2'))) {
        lastUserEditAt = Date.now();
        if (active()) {
          stop('User typing; restart manually');
          return;
        }
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    if (document.querySelector('at-mentions-menu, at-mentions-menu-v2')) return;
    if (inEditor) {
      const ed = findPromptEditor();
      if (shouldInterceptSubmitForAutoTag(ed)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        void interceptAndAttachBeforeSubmit(ed);
        return;
      }
      autoTagDismissedInDraft = false;
      autoTagSawCardInDraft = false;
      autoTagLastAttemptAt = 0;
      scheduleAutoTagCheck(900, 'after_submit');
      if (!active()) {
        lastUserEditAt = 0;
        setTimeout(() => { if (!active() && window._geminiAutoPilotController === controller) resume('Auto-resumed after user prompt'); }, 250);
      }
    }
  }

  function onUserSubmitClick(event) {
    if (!event.isTrusted) return;
    if (event.composedPath().some(el => el.matches?.(SEND_BUTTON_SELECTOR))) {
      const ed = findPromptEditor();
      if (shouldInterceptSubmitForAutoTag(ed)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        event.stopPropagation();
        void interceptAndAttachBeforeSubmit(ed);
        return;
      }
      autoTagDismissedInDraft = false;
      autoTagSawCardInDraft = false;
      autoTagLastAttemptAt = 0;
      scheduleAutoTagCheck(900, 'after_submit');
      if (!active()) {
        lastUserEditAt = 0;
        setTimeout(() => { if (!active() && window._geminiAutoPilotController === controller) resume('Auto-resumed after user send'); }, 250);
      }
    }
  }

  function onEditorFocusIn(event) {
    if (!autoTagEnabled) return;
    const inEditor = event.composedPath?.().some(el => el.matches?.(EDITOR_SELECTOR + ', rich-textarea, [contenteditable="true"], textarea'));
    if (inEditor) {
      scheduleAutoTagCheck(180, 'focus');
    }
  }

  function resume(reason = 'Resumed') {
    if (window._geminiAutoPilotController !== controller) return false;
    window._geminiAutoPilot = true;
    startedAt = performance.now();
    startUrl = location.href;
    pending = null;
    candidate = null;
    clearInterval(window._geminiAutoPilotInterval);
    window._geminiAutoPilotInterval = setInterval(loop, isFixture ? 1000 : 450);
    const forceBtn = document.getElementById('gemini-autopilot-force');
    if (forceBtn) forceBtn.textContent = '▶ Chạy tiếp';
    updateBadge();
    void loop();
    return true;
  }

  let stopEpoch = 0;
  function stop(reason, removeBadge = false) {
    stopEpoch++;
    window._geminiAutoPilot = false;
    clearInterval(window._geminiAutoPilotInterval);
    for (const [timer, resolve] of timers) { clearTimeout(timer); resolve?.(false); }
    timers.clear();
    pending = null;
    candidate = null;
    if (removeBadge) {
      document.removeEventListener('input', onUserInput, true);
      document.removeEventListener('keydown', onUserSubmitKey, true);
      document.removeEventListener('click', onUserSubmitClick, true);
      document.removeEventListener('focusin', onEditorFocusIn, true);
      clearTimeout(autoTagTimer);
      if (window._geminiAutoTagInterval) { clearInterval(window._geminiAutoTagInterval); window._geminiAutoTagInterval = null; }
      if (window._geminiMcpIconObserver) { window._geminiMcpIconObserver.disconnect(); window._geminiMcpIconObserver = null; }
      document.getElementById('gemini-autopilot-badge')?.remove();
    } else {
      const forceBtn = document.getElementById('gemini-autopilot-force');
      if (forceBtn) forceBtn.textContent = '▶ ON';
      updateBadge(reason);
    }
  }

  function shortConn() {
    const c = detectActiveConnector();
    if (/2\b/.test(c)) return 'N2';
    if (/Note/i.test(c)) return 'N10';
    if (/S22/i.test(c)) return 'S22';
    return 'N1';
  }

  document.getElementById('gemini-autopilot-badge')?.remove();
  const badge = document.createElement('div');
  badge.id = 'gemini-autopilot-badge';
  const savedBadgePos = (() => {
    try { return JSON.parse(localStorage.getItem('_geminiAutoPilotBadgePos_v2') || 'null'); } catch { return null; }
  })();
  const initTop = Number.isFinite(savedBadgePos?.top)
    ? Math.max(8, Math.min(Math.max(8, window.innerHeight - 62), savedBadgePos.top))
    : Math.max(8, Math.round(window.innerHeight * 0.45));
  const initRight = Number.isFinite(savedBadgePos?.right)
    ? Math.max(6, Math.min(Math.max(6, window.innerWidth - 62), savedBadgePos.right))
    : 8;
  badge.style.cssText = `position:fixed;top:${initTop}px;right:${initRight}px;z-index:999999;min-width:96px;box-sizing:border-box;background:#FFFFFF;color:#111827;border:1px solid #CBD5E1;border-radius:12px;padding:7px 8px;font-family:Inter,system-ui,-apple-system,sans-serif;font-size:11.5px;font-weight:600;box-shadow:0 6px 18px rgba(15,23,42,0.12);display:flex;flex-direction:column;align-items:stretch;gap:6px;cursor:grab;user-select:none;touch-action:none;`;
  badge.title = 'Cầu nối Gemini đang bật tự động — Kéo để di chuyển, bấm phần trên để tạm dừng/bật lại';
  const topBadgeRow = document.createElement('div');
  topBadgeRow.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:5px;pointer-events:none;width:100%;';
  const pcIcon = document.createElement('img');
  pcIcon.id = 'gemini-autopilot-icon';
  pcIcon.src = /2\b/.test(detectActiveConnector()) ? MCP_N2_PNG_URI : MCP_N1_PNG_URI;
  pcIcon.style.cssText = 'width:15px;height:15px;object-fit:contain;border-radius:4px;flex-shrink:0;pointer-events:none;';
  const status = document.createElement('span');
  status.id = 'gemini-autopilot-status';
  status.textContent = 'Tự động';
  status.style.cssText = 'white-space:nowrap;font-size:11.5px;font-weight:700;line-height:1.1;color:#047857;';
  topBadgeRow.append(pcIcon, status);
  const forceBtn = document.createElement('button');
  forceBtn.id = 'gemini-autopilot-force';
  forceBtn.type = 'button';
  forceBtn.textContent = '▶ Chạy tiếp';
  forceBtn.style.cssText = 'background:#111827;color:#FFFFFF;border:1px solid #111827;border-radius:7px;padding:4px 8px;width:100%;font-size:11px;font-weight:600;cursor:pointer;line-height:1.2;white-space:nowrap;text-align:center;';
  let suppressNextBadgeClick = false;
  forceBtn.onclick = event => {
    event.stopPropagation();
    if (suppressNextBadgeClick) { suppressNextBadgeClick = false; return; }
    if (!active()) resume('Resumed via force button');
    expandCollapsedToolDrawers(true);
    refreshReusedAllowButtons();
    if (findAllowTarget()) {
      void checkAllowButtons();
      return;
    }
    void forceProceed('Manual force button');
  };
  let dragState = null;
  badge.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = badge.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startTop: rect.top,
      startRight: Math.max(6, window.innerWidth - rect.right),
      moved: false
    };
    try { badge.setPointerCapture(event.pointerId); } catch {}
  });
  badge.addEventListener('pointermove', event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const dx = event.clientX - dragState.startX;
    const dy = event.clientY - dragState.startY;
    if (!dragState.moved && Math.hypot(dx, dy) > 4) {
      dragState.moved = true;
      badge.style.cursor = 'grabbing';
    }
    if (!dragState.moved) return;
    const rect = badge.getBoundingClientRect();
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const maxRight = Math.max(6, window.innerWidth - rect.width - 6);
    const nextTop = Math.max(8, Math.min(maxTop, Math.round(dragState.startTop + dy)));
    let nextRight = Math.max(6, Math.min(maxRight, Math.round(dragState.startRight - dx)));
    if (nextRight <= 14) nextRight = 8;
    badge.style.top = `${nextTop}px`;
    badge.style.right = `${nextRight}px`;
  });
  const endBadgeDrag = event => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasMoved = dragState.moved;
    dragState = null;
    badge.style.cursor = 'grab';
    try { badge.releasePointerCapture(event.pointerId); } catch {}
    if (wasMoved) {
      suppressNextBadgeClick = true;
      setTimeout(() => { suppressNextBadgeClick = false; }, 160);
      try {
        localStorage.setItem('_geminiAutoPilotBadgePos_v2', JSON.stringify({
          top: parseInt(badge.style.top, 10) || 0,
          right: parseInt(badge.style.right, 10) || 8
        }));
      } catch {}
    }
  };
  badge.addEventListener('pointerup', endBadgeDrag);
  badge.addEventListener('pointercancel', endBadgeDrag);
  badge.append(topBadgeRow, forceBtn);
  badge.onclick = () => {
    if (suppressNextBadgeClick) { suppressNextBadgeClick = false; return; }
    if (!active()) { resume('Đã bật lại từ nút nổi'); return; }
    if (confirm('Tạm dừng chế độ tự động trên tab Gemini này?')) stop('Đã tạm dừng', false);
  };
  document.body.appendChild(badge);

  function updateBadge(reason) {
    const st = document.getElementById('gemini-autopilot-status');
    const fb = document.getElementById('gemini-autopilot-force');
    const bg = document.getElementById('gemini-autopilot-badge');
    const isAct = active();
    if (fb) {
      fb.textContent = isAct ? '▶ Chạy tiếp' : '▶ Bật lại';
      fb.style.background = isAct ? '#111827' : '#047857';
      fb.style.borderColor = isAct ? '#111827' : '#047857';
    }
    if (bg) {
      bg.style.background = isAct ? '#FFFFFF' : '#FFFBEB';
      bg.style.color = isAct ? '#111827' : '#B45309';
      bg.style.borderColor = isAct ? '#CBD5E1' : '#FDE68A';
      const ns = lastBridgeState?.nextSchedule;
      const schedHint = ns && Number.isFinite(ns.inSec)
        ? ` · Hẹn chạy "${ns.title || ns.id}" sau ${ns.inSec < 60 ? ns.inSec + 's' : (ns.inSec < 3600 ? Math.ceil(ns.inSec / 60) + ' phút' : (ns.inSec / 3600).toFixed(1) + ' giờ')}`
        : '';
      const fullText = reason || `${isAct ? 'Đang bật tự động' : 'Đang tạm dừng'} (đã duyệt ${approvedCount}, chạy tiếp ${proceededCount})${schedHint}`;
      bg.title = `Cầu nối Gemini: ${fullText} — Kéo để di chuyển, bấm để tạm dừng/bật lại`;
    }
    if (st) {
      const ns = isAct ? lastBridgeState?.nextSchedule : null;
      if (!isAct) {
        st.textContent = 'Tạm dừng';
        st.style.color = '#B45309';
      } else if (reason && /⏳|Job/i.test(reason)) {
        st.textContent = 'Đang chạy';
        st.style.color = '#2563EB';
      } else if (ns && Number.isFinite(ns.inSec)) {
        st.textContent = ns.inSec < 60 ? `Hẹn ${ns.inSec}s` : (ns.inSec < 3600 ? `Hẹn ${Math.ceil(ns.inSec / 60)}p` : `Hẹn ${Math.round(ns.inSec / 3600)}g`);
        st.style.color = '#2563EB';
      } else {
        st.textContent = 'Tự động';
        st.style.color = '#047857';
      }
    }
  }

  function findAllowTarget() {
    expandCollapsedToolDrawers(false);
    refreshReusedAllowButtons();
    const buttons = queryAllDeep('button, [role="button"]');
    const nowTs = Date.now();
    let fallbackTarget = null;
    for (const btn of buttons) {
      if (clickedButtons.has(btn) || btn.hasAttribute('data-autopilot-clicked')) continue;
      const fastLabel = (btn.textContent || btn.getAttribute('aria-label') || '');
      if (fastLabel.length > 96) continue;
      const text = fastLabel.replace(/\s+/g, ' ').trim();
      const { isAlwaysAllow, matched } = isAllowButtonText(text);
      if (!matched) continue;
      if (isAlwaysAllow && !preferAlwaysAllow) continue;
      if (isMenuOrToolbarTrigger(btn) || !enabled(btn)) continue;
      const card = getConfirmationCard(btn);
      if (!card || !visible(card)) continue;
      const approvedUntil = Number(card.getAttribute('data-autopilot-approved-until') || 0);
      if (approvedUntil > nowTs) continue;
      if (isAlwaysAllow && preferAlwaysAllow) return { btn, card, isAlwaysAllow: true };
      if (!fallbackTarget) fallbackTarget = { btn, card, isAlwaysAllow: false };
    }
    return fallbackTarget;
  }

  function queryAllDeep(selector, root = document) {
    const results = [];
    const seen = new Set();
    for (const scope of collectAllRoots(root)) {
      for (const match of scope.querySelectorAll?.(selector) || []) {
        if (!seen.has(match)) {
          seen.add(match);
          results.push(match);
        }
      }
    }
    return results;
  }

  function isAllowButtonText(text) {
    const clean = (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!clean || /cancel|deny|reject|block|decline|stop|delete|remove|hủy|từ chối|chặn/i.test(clean)) {
      return { isAlwaysAllow: false, isOnceAllow: false, matched: false };
    }
    const isAlwaysAllow = /^(always allow(?:\b.*)?|allow always|allow for this (?:chat|session)|luôn cho phép(?:\b.*)?)$/i.test(clean);
    const isOnceAllow = /^(allow|allow once|yes,?\s*allow|confirm|approve|allow access|run tool|run action|cho phép|cho phép một lần|xác nhận|chấp nhận)$/i.test(clean);
    return { isAlwaysAllow, isOnceAllow, matched: isAlwaysAllow || isOnceAllow };
  }

  function getConfirmationCard(btn) {
    return btn.closest('[role="dialog"], dialog, .confirmation-card, .tool-card, [data-test-id*="confirm"], [data-test-id*="approval"]') || btn.parentElement;
  }

  function cardSignature(card) {
    return (card?.innerText || card?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  let lastAutoExpandAt = 0;
  let lastAutoScrollAt = 0;
  const bootWallMs = Date.now();
  let lastDomProgressAt = Date.now();
  let lastObservedRespText = '';
  let lastStallSyncAt = 0;

  function refreshReusedAllowButtons() {
    const nowTs = Date.now();
    for (const btn of queryAllDeep('button[data-autopilot-clicked="true"], [role="button"][data-autopilot-clicked="true"]')) {
      if (!enabled(btn)) {
        btn.setAttribute('data-autopilot-was-disabled', 'true');
        continue;
      }
      const card = getConfirmationCard(btn);
      const approvedUntil = Number(card?.getAttribute('data-autopilot-approved-until') || 0);
      if (approvedUntil > nowTs) continue;
      const prevSig = btn.getAttribute('data-autopilot-clicked-sig') || '';
      const currSig = cardSignature(card);
      const wasDisabled = btn.getAttribute('data-autopilot-was-disabled') === 'true';
      if (wasDisabled || (prevSig && currSig && prevSig !== currSig)) {
        clickedButtons.delete(btn);
        btn.removeAttribute('data-autopilot-clicked');
        btn.removeAttribute('data-autopilot-clicked-sig');
        btn.removeAttribute('data-autopilot-was-disabled');
      }
    }
  }

  function isMenuOrToolbarTrigger(el) {
    if (!el || typeof el.matches !== 'function') return true;
    if (el.hasAttribute('aria-haspopup')) return true;
    if (el.classList?.contains('mat-mdc-menu-trigger') || el.classList?.contains('mat-menu-trigger')) return true;
    if (el.closest('header, nav, [role="banner"], [role="navigation"], [role="toolbar"], [role="menu"], [role="listbox"], rich-textarea, .input-area, .chat-input, model-switcher')) {
      return true;
    }
    return false;
  }

  function expandCollapsedToolDrawers(force = false) {
    const nowTs = Date.now();
    if (!force && lastAutoExpandAt > 0 && nowTs - lastAutoExpandAt < 500) return false;
    lastAutoExpandAt = nowTs;
    const lastResp = latestResponse();
    if (!lastResp) return false;
    let expandedAny = false;

    // Strictly inspect only unclicked Allow/Always-allow buttons inside the latest model-response
    const respButtons = queryAllDeep('button, [role="button"]', lastResp);
    for (const btn of respButtons) {
      if (clickedButtons.has(btn) || btn.hasAttribute('data-autopilot-clicked')) continue;
      const label = btn.textContent || btn.getAttribute('aria-label') || '';
      if (label.length > 96 || !isAllowButtonText(label).matched) continue;
      if (isMenuOrToolbarTrigger(btn)) continue;
      if (!visible(btn)) {
        let cur = btn.parentElement || (btn.getRootNode?.() instanceof ShadowRoot ? btn.getRootNode().host : null);
        let depth = 0;
        while (cur && cur !== lastResp && lastResp.contains(cur) && depth < 6) {
          depth++;
          if (cur.tagName === 'DETAILS' && !cur.open) {
            cur.open = true;
            expandedAny = true;
          }
          const directHeaders = [...(cur.children || [])].filter(
            ch =>
              !ch.contains(btn) &&
              (ch.tagName === 'MAT-EXPANSION-PANEL-HEADER' || ch.getAttribute?.('aria-expanded') === 'false') &&
              !isMenuOrToolbarTrigger(ch)
          );
          for (const collapsedHeader of directHeaders) {
            if (
              collapsedHeader.getAttribute?.('aria-expanded') === 'false' &&
              visible(collapsedHeader) &&
              !collapsedHeader.hasAttribute('data-autopilot-expanded-once')
            ) {
              collapsedHeader.setAttribute('data-autopilot-expanded-once', 'true');
              triggerClick(collapsedHeader);
              expandedAny = true;
            }
          }
          const rootNode = cur.getRootNode?.();
          cur = cur.parentElement || (rootNode instanceof ShadowRoot ? rootNode.host : null);
        }
      } else if (!isFixture) {
        const rect = btn.getBoundingClientRect();
        if (rect.top < 0 || rect.bottom > (window.innerHeight || 800)) {
          try { btn.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch {}
        }
      }
    }
    return expandedAny;
  }

  async function checkAllowButtons() {
    if (!autoApprove || pending) return false;
    const initial = findAllowTarget();
    if (!initial) return false;
    const waitMs = nextApprovalDelayMs();
    const reservation = { type: 'allow', card: initial.card, waitMs };
    pending = reservation;
    try {
      if (!await delay(waitMs)) return false;
      if (!guard() || pending !== reservation) return false;
      const target = findAllowTarget() || (enabled(initial.btn) ? initial : null);
      if (!target) return false;
      const sig = cardSignature(target.card);
      clickedButtons.add(target.btn);
      target.btn.setAttribute('data-autopilot-clicked', 'true');
      target.btn.setAttribute('data-autopilot-clicked-sig', sig);
      if (target.card && !target.card.matches?.(RESPONSE_SELECTOR + ', main, body')) {
        target.card.setAttribute('data-autopilot-approved', 'true');
        target.card.setAttribute('data-autopilot-approved-until', String(Date.now() + 1800));
        for (const sib of target.card.querySelectorAll?.('button, [role="button"]') || []) {
          const sibLabel = sib.innerText || sib.textContent || sib.getAttribute('aria-label') || '';
          if (isAllowButtonText(sibLabel).matched) {
            clickedButtons.add(sib);
            sib.setAttribute('data-autopilot-clicked', 'true');
            sib.setAttribute('data-autopilot-clicked-sig', sig);
          }
        }
      }
      try { target.btn.scrollIntoView?.({ block: 'nearest', behavior: 'instant' }); } catch {}
      triggerClick(target.btn);
      lastApprovalAt = performance.now();
      lastDomProgressAt = Date.now();
      approvedCount++;
      updateBadge();
      return true;
    } finally {
      if (pending === reservation) pending = null;
    }
  }

  function escapeRegExpStr(s) {
    return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function getComposerChipBarCards(editor) {
    if (!editor) return [];
    const composer = editor.closest?.('rich-textarea, input-container, .input-area, .input-area-container, .text-input-field, .chat-input-container, form, [class*="composer" i], [class*="input-box" i]') || editor.parentElement?.parentElement;
    if (!composer || composer === document.body) return [];
    const candidates = [...composer.querySelectorAll(CHIP_SELECTOR + ', button, [role="button"], span[class*="chip" i], div[class*="chip" i]')];
    const out = [];
    for (const node of candidates) {
      if (editor.contains(node) || node.contains(editor)) continue;
      if (node.closest?.(AUXILIARY_SELECTOR + ', model-switcher, [class*="model" i]')) continue;
      const clean = (node.textContent || '').replace(/[\u200B-\u200D\uFEFF×✕]/g, '').replace(/\bremove\b/gi, '').replace(/\s+/g, ' ').trim();
      if (CONNECTOR_PATTERN.test(clean)) {
        out.push(node);
      }
    }
    return out.filter(node => !out.some(other => other !== node && other.contains(node)));
  }

  function getEditorMentionCards(el) {
    if (!el || el.matches?.('textarea, input')) return [];
    const inside = [...el.querySelectorAll('*')].filter(node =>
      isEditorMentionCard(node) || node.getAttribute?.('data-mcp-verified-card') === 'true'
    );
    const topInside = inside.filter(node => !inside.some(other => other !== node && other.contains(node)));
    const barCards = getComposerChipBarCards(el);
    return [...barCards, ...topInside];
  }

  function hasMention(el, targetConnector = 'Local MCP') {
    if (!el) return false;
    const targetNorm = normalizeConnectorLabel(canonicalConnectorLabel(targetConnector));
    if (!targetNorm) return false;
    if (el.matches?.('textarea, input')) {
      CONNECTOR_GLOBAL_PATTERN.lastIndex = 0;
      let m;
      while ((m = CONNECTOR_GLOBAL_PATTERN.exec(el.value)) !== null) {
        if (normalizeConnectorLabel(canonicalConnectorLabel(m[1])) === targetNorm) return true;
      }
      return false;
    }
    return getEditorMentionCards(el).some(node => {
      const clean = (node.textContent || '').replace(/[\u200B-\u200D\uFEFF×✕]/g, '').replace(/\bremove\b/gi, '');
      return normalizeConnectorLabel(canonicalConnectorLabel(clean)) === targetNorm;
    });
  }

  function cleanupEditorMentions(editor) {
    if (!editor || editor.matches?.('textarea, input')) return;
    const wasInserting = inserting;
    inserting = true;
    try {
      // 1. Remove fake non-card <strong>/<b>/@Local MCP tags (not verified from menu click & not real Quill chips)
      for (const node of [...editor.querySelectorAll('strong, b')]) {
        if (node.getAttribute('data-mcp-verified-card') === 'true') continue;
        if (isEditorMentionCard(node) || node.closest?.('[contenteditable="false"], ' + CHIP_SELECTOR)) continue;
        const clean = (node.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        if (CONNECTOR_PATTERN.test(clean)) {
          const next = node.nextSibling;
          if (next && next.nodeType === Node.TEXT_NODE && /^[ \u00A0\u200B]+$/.test(next.textContent || '')) {
            next.remove();
          }
          node.remove();
        }
      }
      // 2. Deduplicate real mention cards: strictly at most ONE selected card per connector!
      const seenCards = new Set();
      for (const card of getEditorMentionCards(editor)) {
        const clean = (card.textContent || '').replace(/[\u200B-\u200D\uFEFF×✕]/g, '').replace(/\bremove\b/gi, '');
        const norm = normalizeConnectorLabel(canonicalConnectorLabel(clean));
        if (!norm) continue;
        if (seenCards.has(norm)) {
          if (editor.contains(card)) {
            const next = card.nextSibling;
            if (next && next.nodeType === Node.TEXT_NODE && /^\s+$/.test(next.textContent || '')) {
              next.textContent = '';
            }
            card.remove();
          }
        } else {
          seenCards.add(norm);
        }
      }
      // 3. Scrub ALL plain-text '@Local MCP', '@ Local MCP', '@Local MCP 2', '@S22 MCP', '@Note MCP', or trailing '@Local...' in raw TEXT_NODEs
      const plainMentionRe = /(?<=^|[\s\u00A0])@\s*(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?)\b[ \t\u00A0]*/gi;
      const partialTrailingRe = /(?<=^|[\s\u00A0])@\s*(?:Local(?:\s*MCP)?|Note(?:\s*MCP)?|S22(?:\s*MCP)?)?[ \t\u00A0]*$/i;
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      let tn;
      while ((tn = walker.nextNode()) !== null) {
        const parent = tn.parentElement;
        if (parent && (parent.getAttribute('data-mcp-verified-card') === 'true' || isEditorMentionCard(parent) || parent.closest?.('[data-mcp-verified-card="true"], [contenteditable="false"], ' + CHIP_SELECTOR + ', ' + AUXILIARY_SELECTOR))) {
          continue;
        }
        textNodes.push(tn);
      }
      const hasCardsNow = getEditorMentionCards(editor).length > 0;
      for (const node of textNodes) {
        const orig = node.textContent || '';
        let cleaned = orig
          .replace(plainMentionRe, '')
          .replace(partialTrailingRe, '')
          .replace(/[ \t\u00A0]{2,}/g, ' ');
        if (!hasCardsNow && /^[ \t\u00A0\u200B]*$/.test(cleaned)) {
          cleaned = '';
        }
        if (cleaned !== orig) {
          node.textContent = cleaned;
        }
      }
      if (!hasCardsNow && !editorText(editor, false)) {
        const block = editor.querySelector('p') || editor;
        for (const ch of [...block.childNodes]) {
          if (ch.nodeType === Node.TEXT_NODE && !(ch.textContent || '').trim()) ch.remove();
        }
        if (block !== editor && !block.childNodes.length) {
          block.appendChild(document.createElement('br'));
        }
      }
    } finally {
      inserting = wasInserting;
    }
  }

  function isMentionMenuOpen() {
    const sel = 'at-mentions-menu, at-mentions-menu-v2, .ql-mention-list-container, .cdk-overlay-container [role="listbox"], .cdk-overlay-container [role="menu"], [role="listbox"], [role="menu"], [aria-label*="mention" i], [popover]:popover-open';
    for (const root of collectAllRoots(document)) {
      for (const el of root.querySelectorAll?.(sel) || []) {
        if (!visible(el)) continue;
        if (el.closest?.('nav, aside, [role="navigation"], bard-mode-switcher, #gemini-autopilot-badge')) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width >= 40 && rect.height >= 24) return true;
      }
    }
    return false;
  }

  function closeMentionMenuIfOpen(editor) {
    if (!isMentionMenuOpen()) return;
    try {
      const escOpts = { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true };
      (document.activeElement || editor || document.body)?.dispatchEvent(new KeyboardEvent('keydown', escOpts));
      (document.activeElement || editor || document.body)?.dispatchEvent(new KeyboardEvent('keyup', escOpts));
    } catch {}
  }

  function findMentionOption(editor, targetConnector = 'Local MCP') {
    const targetNorm = normalizeConnectorLabel(canonicalConnectorLabel(targetConnector));
    if (!targetNorm) return null;
    const boundedTitleRe = new RegExp('^' + escapeRegExpStr(targetNorm) + '(?!\\s*\\d)(?:\\b|\\s|$)', 'i');
    const itemSel =
      'at-mentions-menu [role="option"], at-mentions-menu [role="menuitem"], at-mentions-menu mat-option, at-mentions-menu button, at-mentions-menu li, ' +
      'at-mentions-menu-v2 [role="option"], at-mentions-menu-v2 [role="menuitem"], at-mentions-menu-v2 mat-option, at-mentions-menu-v2 button, at-mentions-menu-v2 li, ' +
      '.ql-mention-list-container [role="option"], .ql-mention-list-container li, ' +
      '.cdk-overlay-container [role="option"], .cdk-overlay-container [role="menuitem"], .cdk-overlay-container mat-option, .cdk-overlay-container button, .cdk-overlay-container li, ' +
      '[role="listbox"] [role="option"], [role="listbox"] button, [role="listbox"] li, ' +
      '[role="menu"] [role="menuitem"], [role="menu"] button, [role="menu"] li, ' +
      '[popover]:popover-open [role="option"], [popover]:popover-open [role="menuitem"], [popover]:popover-open button, [popover]:popover-open li';

    let fallbackMatch = null;
    const roots = collectAllRoots(document);
    for (const root of roots) {
      const containers = root.querySelectorAll?.(itemSel) || [];
      for (const item of containers) {
        if (!visible(item) || editor?.contains(item)) continue;
        if (item.closest?.('nav, aside, [role="navigation"], #gemini-autopilot-badge')) continue;
        const rect = item.getBoundingClientRect();
        if (rect.height < 8 || rect.height > 160) continue;

        const leaves = [item, ...item.querySelectorAll('span, div, strong, b, p')];
        for (const leaf of leaves) {
          if (leaf !== item && leaf.children && leaf.children.length > 0) continue;
          const leafNorm = normalizeConnectorLabel(leaf.textContent);
          if (leafNorm === targetNorm) {
            return item;
          }
        }

        const ariaNorm = normalizeConnectorLabel(item.getAttribute('aria-label') || '');
        const rowNorm = normalizeConnectorLabel(item.textContent || '');
        if (ariaNorm === targetNorm || rowNorm === targetNorm) {
          return item;
        }
        if (!fallbackMatch && (boundedTitleRe.test(ariaNorm) || boundedTitleRe.test(rowNorm))) {
          fallbackMatch = item;
        }
      }
    }

    if (!fallbackMatch) {
      for (const root of roots) {
        for (const el of root.querySelectorAll?.('at-mentions-menu *, at-mentions-menu-v2 *, .cdk-overlay-container div, .cdk-overlay-container span, [role="listbox"] *, [role="menu"] *, [popover]:popover-open *') || []) {
          if (!visible(el) || editor?.contains(el)) continue;
          if (el.closest?.('nav, aside, [role="navigation"], #gemini-autopilot-badge')) continue;
          if ([...(el.children || [])].some(c => normalizeConnectorLabel(c.textContent) === targetNorm)) continue;
          if (normalizeConnectorLabel(el.textContent) === targetNorm) {
            const rect = el.getBoundingClientRect();
            if (rect.height >= 8 && rect.height <= 140) {
              return el.closest('[role="option"], [role="menuitem"], mat-option, button, li') || el.parentElement || el;
            }
          }
        }
      }
    }
    return fallbackMatch;
  }

  function placeCaretAfterExistingCards(editor) {
    const sel = editor.getRootNode().getSelection?.() || window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    const rawInline = [...editor.querySelectorAll('*')].filter(n =>
      isEditorMentionCard(n) || n.getAttribute?.('data-mcp-verified-card') === 'true'
    );
    const inlineCards = rawInline.filter(n => !rawInline.some(other => other !== n && other.contains(n)));
    if (inlineCards.length > 0) {
      const lastCard = inlineCards[inlineCards.length - 1];
      if (!lastCard.nextSibling || lastCard.nextSibling.nodeType !== Node.TEXT_NODE) {
        lastCard.after(document.createTextNode('\u00A0'));
      } else if (/^[ \t\u00A0]*$/.test(lastCard.nextSibling.textContent || '')) {
        lastCard.nextSibling.textContent = '\u00A0';
      } else {
        lastCard.nextSibling.textContent = '\u00A0 ' + (lastCard.nextSibling.textContent || '').replace(/^[ \t\u00A0]+/, '');
      }
      range.setStart(lastCard.nextSibling, 1);
      range.collapse(true);
    } else {
      const block = editor.querySelector('p') || editor;
      const existingBody = editorText(editor, false);
      if (!existingBody) {
        for (const ch of [...block.childNodes]) {
          if (ch.nodeType === Node.TEXT_NODE) ch.remove();
        }
        range.selectNodeContents(block);
        range.collapse(true);
      } else if (block.firstChild) {
        if (block.firstChild.nodeType === Node.TEXT_NODE) {
          block.firstChild.textContent = ' ' + (block.firstChild.textContent || '').replace(/^[ \t\u00A0]+/, '');
          range.setStart(block.firstChild, 0);
        } else {
          const lead = document.createTextNode(' ');
          block.insertBefore(lead, block.firstChild);
          range.setStart(lead, 0);
        }
        range.collapse(true);
      } else {
        range.selectNodeContents(block);
        range.collapse(true);
      }
    }
    try {
      sel.removeAllRanges();
      sel.addRange(range);
      document.dispatchEvent(new Event('selectionchange'));
    } catch {}
  }

  function insertEditorChars(editor, textStr) {
    if (editor.matches?.('textarea, input')) {
      const proto = editor.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      const start = Number.isInteger(editor.selectionStart) ? editor.selectionStart : 0;
      const end = Number.isInteger(editor.selectionEnd) ? editor.selectionEnd : start;
      const prev = editor.value || '';
      const next = prev.slice(0, start) + textStr + prev.slice(end);
      if (setter) setter.call(editor, next);
      else editor.value = next;
      const pos = start + textStr.length;
      try { editor.setSelectionRange?.(pos, pos); } catch {}
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: textStr }));
      return;
    }
    const beforeLen = (editor.textContent || '').length;
    let ok = false;
    try {
      ok = Boolean(document.execCommand('insertText', false, textStr));
    } catch { ok = false; }
    const afterLen = (editor.textContent || '').length;
    if (!ok || afterLen === beforeLen) {
      try {
        editor.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: textStr }));
      } catch {}
      const sel = editor.getRootNode().getSelection?.() || window.getSelection();
      if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
        const r = sel.getRangeAt(0);
        const tn = document.createTextNode(textStr);
        r.insertNode(tn);
        r.setStartAfter(tn);
        r.collapse(true);
        sel.removeAllRanges();
        sel.addRange(r);
      } else {
        const block = editor.querySelector('p:last-of-type') || editor;
        block.append(document.createTextNode(textStr));
      }
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: textStr }));
      try { document.dispatchEvent(new Event('selectionchange')); } catch {}
    }
  }

  function markNewlySelectedCard(editor, preElements, connectorLabel) {
    if (!editor) return;
    const targetNorm = normalizeConnectorLabel(connectorLabel);
    for (const el of editor.querySelectorAll('*')) {
      if (preElements.has(el)) continue;
      if (el.children && el.children.length > 0 && ![...el.children].every(c => c.tagName === 'IMG' || c.tagName === 'SVG')) continue;
      const clean = (el.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
      if (normalizeConnectorLabel(canonicalConnectorLabel(clean)) === targetNorm) {
        const cardHost = el.closest?.('[contenteditable="false"], ' + CHIP_SELECTOR) || el;
        cardHost.setAttribute('data-mcp-verified-card', 'true');
      }
    }
  }

  let mentionLockPromise = null;

  async function ensureSingleMcpMention(editor, targetConnector = 'Local MCP', opts = {}) {
    const connectorLabel = canonicalConnectorLabel(targetConnector) || 'Local MCP';
    const isTextarea = Boolean(editor && editor.matches?.('textarea, input'));
    const isEditableHost = Boolean(editor && (isTextarea || editor.isContentEditable || editor.hasAttribute?.('contenteditable')));
    if (!isEditableHost || config.useMcpMention === false) {
      lastMentionDebug = { reason: 'not_editable', tag: editor?.tagName || 'none', cls: String(editor?.className || '').slice(0, 60), hasFocus: document.hasFocus(), menuOpened: false, optionFound: false };
      return editor;
    }

    cleanupEditorMentions(editor);
    if (hasMention(editor, connectorLabel)) {
      lastMentionDebug = { reason: 'already_attached', tag: editor.tagName, cls: String(editor.className || '').slice(0, 60), hasFocus: document.hasFocus(), menuOpened: false, optionFound: true };
      return editor;
    }

    const ignoreStopEpoch = Boolean(opts?.ignoreStopEpoch);
    const entryStopEpoch = stopEpoch;
    const isAborted = () => isExtensionContextDead() || (!ignoreStopEpoch && stopEpoch !== entryStopEpoch);
    const origTextareaValue = isTextarea ? (editor.value || '') : null;
    let selectedCard = false;
    let sawMenuOpen = false;
    let sawOption = false;
    try {
      const preElements = new Set(isTextarea ? [] : editor.querySelectorAll('*'));

      // Step 1: Focus & insert '@' alone to open Gemini's @-mentions popup cleanly
      inserting = true;
      try {
        try { editor.focus({ preventScroll: true }); } catch { try { editor.focus(); } catch {} }
        if (isTextarea) {
          const val = editor.value || '';
          if (val.trim()) {
            const proto = editor.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            const padded = ' ' + val.replace(/^[ \t\u00A0]+/, '');
            if (setter) setter.call(editor, padded);
            else editor.value = padded;
          }
          try { editor.setSelectionRange?.(0, 0); } catch {}
        } else {
          placeCaretAfterExistingCards(editor);
        }
        try {
          editor.dispatchEvent(new KeyboardEvent('keydown', { key: '@', code: 'Digit2', keyCode: 50, which: 50, shiftKey: true, bubbles: true, cancelable: true, composed: true }));
        } catch {}
        insertEditorChars(editor, '@');
        try {
          editor.dispatchEvent(new KeyboardEvent('keyup', { key: '@', code: 'Digit2', keyCode: 50, which: 50, shiftKey: true, bubbles: true, composed: true }));
        } catch {}
      } finally {
        inserting = false;
      }

      // Step 2: Poll up to 1200ms for '@' popup & check if target card option is visible (breaks early once menu opens)
      let option = null;
      let menuOpenTicks = 0;
      for (let i = 0; i < 20; i++) {
        await delay(60, true);
        if (isAborted()) return editor;
        invalidateCachedDocRoots();
        patchMcpConnectorIcons();
        editor = findPromptEditor() || editor;
        option = findMentionOption(editor, connectorLabel);
        if (option) { sawOption = true; sawMenuOpen = true; break; }
        if (isMentionMenuOpen()) {
          sawMenuOpen = true;
          menuOpenTicks++;
          if (menuOpenTicks >= 4) break;
        }
      }

      // Step 3: ONLY type filter characters if the '@' autocomplete menu is ACTUALLY OPEN! Never dump plain 'Local MCP' text when menu didn't open!
      if (!option && !isAborted() && isMentionMenuOpen()) {
        sawMenuOpen = true;
        const firstWord = connectorLabel.split(/\s+/)[0];
        inserting = true;
        try { insertEditorChars(editor, firstWord); } finally { inserting = false; }
        for (let i = 0; i < 8; i++) {
          await delay(60, true);
          if (isAborted()) return editor;
          invalidateCachedDocRoots();
          patchMcpConnectorIcons();
          editor = findPromptEditor() || editor;
          option = findMentionOption(editor, connectorLabel);
          if (option) { sawOption = true; break; }
        }
        // Only type remaining suffix (e.g. ' MCP 2') if still not visible after first word
        if (!option && !isAborted() && isMentionMenuOpen() && connectorLabel.length > firstWord.length) {
          const rest = connectorLabel.slice(firstWord.length);
          inserting = true;
          try { insertEditorChars(editor, rest); } finally { inserting = false; }
          for (let i = 0; i < 8; i++) {
            await delay(60, true);
            if (isAborted()) return editor;
            invalidateCachedDocRoots();
            patchMcpConnectorIcons();
            editor = findPromptEditor() || editor;
            option = findMentionOption(editor, connectorLabel);
            if (option) { sawOption = true; break; }
          }
        }
      }

      // Step 4: Click the real popup card option & verify the selected card was inserted
      if (option) {
        inserting = true;
        try { triggerClick(option); } finally { inserting = false; }
        for (let i = 0; i < 7; i++) {
          await delay(50, true);
          editor = findPromptEditor() || editor;
          markNewlySelectedCard(editor, preElements, connectorLabel);
          if (hasMention(editor, connectorLabel)) {
            selectedCard = true;
            break;
          }
        }
        if (!selectedCard && visible(option)) {
          inserting = true;
          try {
            const enterEv = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
            option.dispatchEvent(new KeyboardEvent('keydown', enterEv));
            editor.dispatchEvent(new KeyboardEvent('keydown', enterEv));
            option.click?.();
          } finally {
            inserting = false;
          }
          await delay(120, true);
          editor = findPromptEditor() || editor;
          markNewlySelectedCard(editor, preElements, connectorLabel);
          selectedCard = hasMention(editor, connectorLabel);
        }
      }

      // Offline fixture-only fallback (NEVER on live gemini.google.com!)
      if (!selectedCard && isFixture) {
        inserting = true;
        try {
          cleanupEditorMentions(editor);
          const block = editor.querySelector('p:last-of-type') || editor;
          const chip = document.createElement('span');
          chip.className = 'ql-mention';
          chip.setAttribute('data-mention', connectorLabel);
          chip.setAttribute('contenteditable', 'false');
          chip.textContent = '@' + connectorLabel;
          block.append(chip, document.createTextNode(' '));
          editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: '@' + connectorLabel + ' ' }));
          selectedCard = true;
        } finally {
          inserting = false;
        }
      }
    } finally {
      editor = findPromptEditor() || editor;
      if (!selectedCard && editor && isTextarea && origTextareaValue !== null) {
        const wasIns = inserting;
        inserting = true;
        try {
          const proto = editor.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(editor, origTextareaValue);
          else editor.value = origTextareaValue;
          editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'deleteContentBackward', data: null }));
        } finally {
          inserting = wasIns;
        }
      } else if (!selectedCard && editor && !editor.matches?.('textarea, input')) {
        const wasIns = inserting;
        inserting = true;
        try {
          const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
          let tn;
          while ((tn = walker.nextNode()) !== null) {
            const p = tn.parentElement;
            if (p && (isEditorMentionCard(p) || p.closest?.('[data-mcp-verified-card="true"], [contenteditable="false"], ' + CHIP_SELECTOR))) continue;
            const orig = tn.textContent || '';
            const next = orig
              .replace(/(?<=^|[\s\u00A0])@(?:Local(?:\s*MCP(?:\s*\d+)?)?|Note(?:\s*MCP)?|S22(?:\s*MCP)?)?(?=$|[\s\u00A0])/gi, '')
              .replace(/(?<=^|[\s\u00A0])(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP)(?=$|[\s\u00A0])/gi, '');
            if (next !== orig) tn.textContent = next;
          }
        } finally {
          inserting = wasIns;
        }
      }
      lastMentionDebug = {
        reason: selectedCard ? 'attached' : (sawOption ? 'click_not_verified' : (sawMenuOpen ? 'option_not_found' : 'menu_did_not_open')),
        tag: editor?.tagName || 'none',
        cls: String(editor?.className || '').slice(0, 60),
        hasFocus: document.hasFocus(),
        menuOpened: sawMenuOpen,
        optionFound: sawOption
      };
      closeMentionMenuIfOpen(editor);
      cleanupEditorMentions(editor);
    }

    return findPromptEditor() || editor;
  }

