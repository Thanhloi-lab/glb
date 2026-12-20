  async function ensureMcpMentions(editor, targetConnectors = ['Local MCP'], opts = {}) {
    if (mentionLockPromise) {
      try { await mentionLockPromise; } catch {}
      editor = findPromptEditor() || editor;
    }
    const rawList = Array.isArray(targetConnectors) ? targetConnectors : detectActiveConnectors(targetConnectors);
    const list = dedupeConnectorList(rawList);
    const run = (async () => {
      cleanupEditorMentions(editor);
      for (const conn of list) {
        editor = findPromptEditor() || editor;
        if (!editor) return null;
        if (hasMention(editor, conn)) continue;
        editor = await ensureSingleMcpMention(editor, conn, opts);
        if (!editor) return null;
      }
      cleanupEditorMentions(editor);
      return findPromptEditor() || editor;
    })();
    mentionLockPromise = run;
    try {
      return await run;
    } finally {
      if (mentionLockPromise === run) mentionLockPromise = null;
    }
  }

  function insertProceed(editor, replyText = 'Proceed') {
    if (!enabled(editor) || editorText(editor)) return false;
    inserting = true;
    try {
      editor.focus();
      if (editor.matches?.('textarea, input')) {
        const proto = editor.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(editor, replyText);
        else editor.value = replyText;
        editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: replyText }));
        const current = findPromptEditor() || editor;
        return editorText(current) === replyText;
      }
      const mentions = getEditorMentionCards(editor);
      const lastMention = mentions[mentions.length - 1];
      const text = lastMention ? ' ' + replyText : replyText;
      const beforeEv = new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: text });
      if (!editor.dispatchEvent(beforeEv)) return false;
      const normPromptCmp = s => String(s || '').replace(/[\s\u00A0]+/g, ' ').trim();
      const targetNorm = normPromptCmp(replyText);
      if (lastMention) {
        let insertedAfterMention = false;
        try {
          const sel = editor.getRootNode().getSelection?.() || window.getSelection();
          const range = document.createRange();
          range.setStartAfter(lastMention);
          range.collapse(true);
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
          insertedAfterMention = Boolean(document.execCommand('insertText', false, text));
        } catch { insertedAfterMention = false; }
        if (!insertedAfterMention && !normPromptCmp(editorText(editor))) {
          lastMention.after(document.createTextNode(text));
        }
      } else {
        const block = editor.querySelector('p:last-of-type') || editor;
        let inserted = false;
        try {
          const sel = editor.getRootNode().getSelection?.() || window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(block);
          range.collapse(false);
          if (sel) { sel.removeAllRanges(); sel.addRange(range); }
          inserted = Boolean(document.execCommand('insertText', false, text));
        } catch { inserted = false; }
        if (!inserted && !normPromptCmp(editorText(editor))) {
          block.append(document.createTextNode(text));
        }
      }
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: text }));
      const current = findPromptEditor() || editor;
      return normPromptCmp(editorText(current)) === targetNorm;
    } finally {
      inserting = false;
    }
  }

  function reservationStillMatchesTab(reservation) {
    if (!reservation || !reservation.conversationId) return true;
    const liveConv = getConversationId(location.href);
    if (liveConv === reservation.conversationId) return true;
    if (reservation.conversationId === 'root' && liveConv && liveConv !== 'root' && isAllowedRootToConvPromotion(reservation.startHref || startUrl, location.href)) {
      reservation.conversationId = liveConv;
      return true;
    }
    return false;
  }

  async function sendProceedReply(reservation) {
    try {
      const sendStartedWall = Date.now();
      const targetReply = reservation.replyText || 'Proceed';
      const waitMs = Number.isFinite(reservation.waitMs) ? reservation.waitMs : nextActionDelayMs();
      if (!await delay(waitMs)) return false;
      if (reservation.automated && !isEstablishedConversationTab()) return false;
      if (!reservationStillMatchesTab(reservation) || !guard() || pending !== reservation || generating()) return false;
      if (reservation.node && !reservation.forced && hasNewerUser(reservation.node)) return false;
      let editor = findPromptEditor();
      if (!editor) {
        updateBadge('Waiting for chat prompt editor');
        return false;
      }
      if (reservation.automated ? composerBusyWithUser(editor) : Boolean(editorText(editor))) return false;
      if (lastUserEditAt >= sendStartedWall || isMentionMenuOpen()) return false;
      const targetConnectors = reservation.connectorNames || detectActiveConnectors(reservation.connectorName);
      editor = await ensureMcpMentions(editor, targetConnectors);
      if (!reservationStillMatchesTab(reservation) || !guard() || pending !== reservation || generating()) return false;
      if (reservation.node && !reservation.forced && hasNewerUser(reservation.node)) return false;
      editor = findPromptEditor() || editor;
      if (!editor) {
        updateBadge('Waiting for chat prompt editor');
        return false;
      }
      if (lastUserEditAt >= sendStartedWall || isMentionMenuOpen() || editorText(editor)) return false;
      if (!insertProceed(editor, targetReply)) return false;
      if (!await delay(300)) return false;
      if (!reservationStillMatchesTab(reservation) || !guard() || pending !== reservation || generating()) return false;
      if (lastUserEditAt >= sendStartedWall || isMentionMenuOpen()) return false;
      if (reservation.node && !reservation.forced && hasNewerUser(reservation.node)) return false;
      editor = findPromptEditor() || editor;
      const composerRoot = editor?.closest?.(COMPOSER_SELECTOR) || editor?.parentElement || document;
      let sendBtns = [...(composerRoot.querySelectorAll?.('button[aria-label*="Send" i], button[aria-label*="Submit" i], button.send-button, [data-test-id="send-button"]') || [])].filter(enabled);
      if (!sendBtns.length) {
        sendBtns = [...document.querySelectorAll('button[aria-label*="Send" i], button[aria-label*="Submit" i], button.send-button, [data-test-id="send-button"]')].filter(enabled);
      }
      const sendBtn = sendBtns[sendBtns.length - 1];
      if (!sendBtn) {
        updateBadge('Send button missing');
        return false;
      }
      const prevUserTurns = document.querySelectorAll(USER_SELECTOR).length;
      triggerClick(sendBtn);
      await delay(350);
      editor = findPromptEditor() || editor;
      let nowUserTurns = document.querySelectorAll(USER_SELECTOR).length;
      let confirmed = nowUserTurns > prevUserTurns || !editorText(editor) || generating();
      if (!confirmed && !isFixture) {
        try {
          const enterOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
          editor?.dispatchEvent(new KeyboardEvent('keydown', enterOpts));
          editor?.dispatchEvent(new KeyboardEvent('keyup', enterOpts));
        } catch {}
        if (enabled(sendBtn)) triggerClick(sendBtn);
        for (let retry = 0; retry < 4 && !confirmed; retry++) {
          if (!await delay(400)) break;
          editor = findPromptEditor() || editor;
          nowUserTurns = document.querySelectorAll(USER_SELECTOR).length;
          confirmed = nowUserTurns > prevUserTurns || !editorText(editor) || generating();
        }
      }
      if (!confirmed) {
        if (isFixture) stop('Submission unconfirmed');
        return false;
      }
      if (reservation.node) processedResponses.add(reservation.node);
      if (reservation.text) processedTexts.add(reservation.text);
      if (reservation.blankThinking) consecutiveBlankThinking++;
      lastProceedAt = performance.now();
      proceededCount++;
      updateBadge();
      return true;
    } finally {
      if (pending === reservation) pending = null;
    }
  }

  const BLANK_THINKING_RELOAD_STORAGE_KEY = '_mcp_blank_thinking_reload_v1';
  const BLANK_THINKING_RELOAD_COOLDOWN_MS = 180000;
  const RESPONSE_BODY_REVEAL_SELECTOR = 'message-content, structured-content-container, .markdown-main-panel, .markdown, .model-response-text, .response-container-content, [class*="response-content"]';

  function clearBlankThinkingBanner(responseEl) {
    if (!responseEl) return false;
    let removed = false;
    try {
      const banners = responseEl.querySelectorAll?.('.mcp-blank-thinking-banner') || [];
      for (const b of banners) {
        b.remove?.();
        removed = true;
      }
      blankThinkingBannerNodes.delete(responseEl);
    } catch {}
    return removed;
  }

  function hasMeaningfulBodyInNode(node) {
    if (!node) return false;
    const excludeSel = THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], [class*="tool-call"], response-footer, .response-footer, message-actions, .message-actions, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token, .mcp-blank-thinking-banner, button';
    const text = extractTextWithoutElements(node, excludeSel)
      .split(/\r?\n/)
      .map(s => s.replace(/[\u200B-\u200D\uFEFF]/g, '').trim())
      .filter(s => s && !BLANK_THINKING_CHROME_RE.test(s))
      .join(' ')
      .replace(/^[\s.,:;!?•\-–—]+$/, '')
      .trim();
    if (text.length > 0) return true;
    const mediaOrCode = node.querySelectorAll?.('pre, table, video, audio, .mcp-inline-media-card, img') || [];
    for (const m of mediaOrCode) {
      if (m.closest?.(THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], .mcp-blank-thinking-banner')) continue;
      if (m.tagName === 'IMG') {
        if (m.hasAttribute?.('data-mcp-icon-patched')) continue;
        const src = m.currentSrc || m.getAttribute?.('src') || '';
        if (!src || src.startsWith('data:image/svg') || src.includes('gstatic.com')) continue;
      }
      return true;
    }
    return false;
  }

  function isElementVisuallyHidden(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.hasAttribute?.('hidden') || el.getAttribute?.('aria-hidden') === 'true') return true;
    const st = el.style || {};
    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0' || st.height === '0px' || st.maxHeight === '0px') return true;
    try {
      const cs = getComputedStyle(el);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0' || cs.height === '0px' || cs.maxHeight === '0px')) return true;
    } catch {}
    return false;
  }

  function unhideElementChain(el, stopAt) {
    let changed = false;
    let cur = el;
    let depth = 0;
    while (cur && depth < 6) {
      depth++;
      if (cur.nodeType === Node.ELEMENT_NODE) {
        if (cur.hasAttribute?.('hidden')) { cur.removeAttribute('hidden'); changed = true; }
        if (cur.getAttribute?.('aria-hidden') === 'true') { cur.removeAttribute('aria-hidden'); changed = true; }
        if (cur.tagName === 'DETAILS' && !cur.open) { cur.open = true; changed = true; }
        if (cur.style) {
          if (cur.style.display === 'none') { cur.style.display = ''; changed = true; }
          if (cur.style.visibility === 'hidden') { cur.style.visibility = ''; changed = true; }
          if (cur.style.opacity === '0') { cur.style.opacity = ''; changed = true; }
          if (cur.style.height === '0px' || cur.style.maxHeight === '0px') {
            cur.style.height = '';
            cur.style.maxHeight = '';
            changed = true;
          }
        }
        try {
          const cs = getComputedStyle(cur);
          if (cs?.display === 'none') { cur.style.display = 'block'; changed = true; }
          if (cs?.visibility === 'hidden') { cur.style.visibility = 'visible'; changed = true; }
          if (cs?.opacity === '0') { cur.style.opacity = '1'; changed = true; }
        } catch {}
      }
      if (cur === stopAt) break;
      cur = cur.parentElement;
    }
    return changed;
  }

  function getBlankThinkingTurnKey() {
    const conv = currentConversationId || getConversationId(location.href) || 'unknown';
    const turnCount = collectResponseContainers(document).length;
    return `${conv}:${turnCount}`;
  }

  function expandCollapsedThoughtsInResponse(responseEl) {
    if (!responseEl) return false;
    let expanded = false;
    try {
      const thoughtContainers = responseEl.querySelectorAll?.(THOUGHT_CONTAINER_SELECTOR) || [];
      for (const tc of thoughtContainers) {
        for (const det of tc.querySelectorAll?.('details') || []) {
          if (!det.open) { det.open = true; expanded = true; }
        }
      }
      const candidates = responseEl.querySelectorAll?.('button, [role="button"], mat-expansion-panel-header') || [];
      for (const btn of candidates) {
        if (btn.closest?.('.mcp-blank-thinking-banner')) continue;
        if (btn.hasAttribute?.('data-mcp-thought-revealed')) continue;
        const label = (btn.textContent || btn.getAttribute?.('aria-label') || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        const inThought = Boolean(btn.closest?.(THOUGHT_CONTAINER_SELECTOR));
        const isCollapsedToggle = btn.getAttribute?.('aria-expanded') === 'false' || BLANK_THINKING_LABEL_RE.test(label);
        if (!isCollapsedToggle) continue;
        if (!inThought && !/^(?:finished thinking|show thinking|thinking process)$/i.test(label)) continue;
        if (btn.getAttribute?.('aria-expanded') === 'true' || /^hide thinking$/i.test(label)) continue;
        btn.setAttribute?.('data-mcp-thought-revealed', '1');
        if (typeof triggerClick === 'function') triggerClick(btn);
        else btn.click?.();
        expanded = true;
      }
    } catch {}
    return expanded;
  }

  function revealTrueResponseFromFinishedThinking(responseEl, { allowReload = true } = {}) {
    if (!responseEl) return { revealed: false, reloaded: false, thoughtsExpanded: false, method: 'none' };

    // Stage 1: Unhide any collapsed/hidden response body nodes in DOM (zero reload, zero prompt)
    let unhidAny = false;
    try {
      const parentScope = (responseEl.parentElement && responseEl.parentElement !== document.body && responseEl.parentElement !== document.querySelector?.('main'))
        ? responseEl.parentElement
        : responseEl;
      const bodyNodes = parentScope.querySelectorAll?.(RESPONSE_BODY_REVEAL_SELECTOR) || [];
      for (const node of bodyNodes) {
        if (node.closest?.(THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], .mcp-blank-thinking-banner')) continue;
        if (!hasMeaningfulBodyInNode(node)) continue;
        if (isElementVisuallyHidden(node)) {
          if (unhideElementChain(node, parentScope)) unhidAny = true;
        }
      }
      if (unhidAny) {
        hydrateMediaInResponse(responseEl);
        if (!isBlankFinishedThinkingResponse(responseEl)) {
          clearBlankThinkingBanner(responseEl);
          consecutiveBlankThinking = 0;
          return { revealed: true, reloaded: false, thoughtsExpanded: false, method: 'dom-unhide' };
        }
      }
    } catch {}

    // Stage 2: One-shot server-sync reload per (conversationId, turnCount) to fetch persisted response
    const customReloadFn = typeof config.reloadFn === 'function' ? config.reloadFn : null;
    const canAutoReload = allowReload && config.autoRevealReload !== false && (!isFixture || Boolean(customReloadFn));
    if (canAutoReload) {
      const promptEd = findPromptEditor();
      const userBusy = !isFixture && promptEd && composerBusyWithUser(promptEd);
      const convId = currentConversationId || getConversationId(location.href);
      if (!userBusy && convId && convId !== 'root') {
        const turnKey = getBlankThinkingTurnKey();
        let prev = null;
        try {
          const rawSaved = sessionStorage.getItem(BLANK_THINKING_RELOAD_STORAGE_KEY);
          if (rawSaved) prev = JSON.parse(rawSaved);
        } catch {}
        const nowTs = Date.now();
        const alreadyReloadedThisTurn = Boolean(prev && prev.key === turnKey && (nowTs - Number(prev.ts || 0)) < BLANK_THINKING_RELOAD_COOLDOWN_MS);
        if (!alreadyReloadedThisTurn) {
          try {
            sessionStorage.setItem(BLANK_THINKING_RELOAD_STORAGE_KEY, JSON.stringify({ key: turnKey, ts: nowTs }));
          } catch {}
          updateBadge('🔄 Revealing true response…');
          try {
            if (customReloadFn) customReloadFn();
            else location.reload();
          } catch {}
          return { revealed: false, reloaded: true, thoughtsExpanded: false, method: 'tab-reload' };
        }
      }
    }

    // Stage 3: Expand collapsed "Finished thinking" / "Show thinking" drawer so user sees hidden output
    const thoughtsExpanded = expandCollapsedThoughtsInResponse(responseEl);
    return {
      revealed: false,
      reloaded: false,
      thoughtsExpanded,
      method: thoughtsExpanded ? 'thoughts-expanded' : 'none'
    };
  }

  function isBlankFinishedThinkingResponse(responseEl) {
    if (!responseEl || generating() || !completed(responseEl)) return false;
    if (responseIndicatesDisconnectedMcp(responseEl)) return false;
    const raw = responseText(responseEl);
    const hasThoughtNode = Boolean(responseEl.querySelector?.(THOUGHT_CONTAINER_SELECTOR));
    if (!hasThoughtNode && !BLANK_THINKING_LABEL_RE.test(raw)) return false;

    const excludeSel = THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], [class*="tool-call"], response-footer, .response-footer, message-actions, .message-actions, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token, .mcp-blank-thinking-banner, button';
    const bodyText = extractTextWithoutElements(responseEl, excludeSel)
      .split(/\r?\n/)
      .map(s => s.replace(/[\u200B-\u200D\uFEFF]/g, '').trim())
      .filter(s => s && !BLANK_THINKING_CHROME_RE.test(s))
      .join(' ')
      .replace(/^[\s.,:;!?•\-–—]+$/, '')
      .trim();
    if (bodyText.length > 0) {
      // Check if all body text is trapped inside visually hidden elements; if hidden, treat as stuck so reveal can unhide it
      const visibleBodies = [...(responseEl.querySelectorAll?.(RESPONSE_BODY_REVEAL_SELECTOR) || [])].filter(
        n => !n.closest?.(THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], .mcp-blank-thinking-banner') && hasMeaningfulBodyInNode(n)
      );
      if (visibleBodies.length > 0 && visibleBodies.every(isElementVisuallyHidden)) {
        return true;
      }
      return false;
    }

    const mediaOrCode = responseEl.querySelectorAll?.('pre, table, video, audio, .mcp-inline-media-card, img') || [];
    for (const node of mediaOrCode) {
      if (node.closest?.(THOUGHT_CONTAINER_SELECTOR + ', .tool-call-card, [data-test-id*="tool"], .mcp-blank-thinking-banner')) continue;
      if (node.tagName === 'IMG') {
        if (node.hasAttribute?.('data-mcp-icon-patched')) continue;
        const src = node.currentSrc || node.getAttribute?.('src') || '';
        if (!src || src.startsWith('data:image/svg') || src.includes('gstatic.com')) continue;
      }
      return false;
    }
    return true;
  }

  function flagBlankFinishedThinkingResponse(responseEl, { exhausted = false, thoughtsExpanded = false } = {}) {
    if (!responseEl) return false;
    try {
      const msg = exhausted
        ? 'Repeated blank "Finished thinking" turns — thread context is likely saturated. Start a new chat or retry concisely.'
        : (thoughtsExpanded
          ? 'Blank "Finished thinking" turn detected — expanded hidden thoughts. Reload tab to re-sync or retry concisely.'
          : 'Blank "Finished thinking" turn detected (stream dropped or context overloaded).');
      const existing = responseEl.querySelector?.('.mcp-blank-thinking-banner');
      if (existing) {
        const txtNode = existing.querySelector?.('.mcp-blank-thinking-msg');
        if (txtNode) txtNode.textContent = msg;
        existing.setAttribute('data-exhausted', exhausted ? '1' : '0');
        blankThinkingBannerNodes.add(responseEl);
        return true;
      }
      if (typeof document.createElement !== 'function') {
        blankThinkingBannerNodes.add(responseEl);
        return true;
      }
      const banner = document.createElement('div');
      banner.className = 'mcp-blank-thinking-banner';
      banner.setAttribute('data-mcp-blank-thinking-flagged', '1');
      banner.setAttribute('data-exhausted', exhausted ? '1' : '0');
      banner.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;padding:8px 12px;border:1px solid #000000;border-radius:8px;background:#ffffff;color:#000000;font-size:12px;line-height:1.4;font-family:system-ui,-apple-system,sans-serif;';

      const msgSpan = document.createElement('span');
      msgSpan.className = 'mcp-blank-thinking-msg';
      msgSpan.style.cssText = 'flex:1 1 240px;font-weight:600;color:#000000;';
      msgSpan.textContent = msg;
      banner.appendChild(msgSpan);

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'mcp-blank-thinking-retry';
      retryBtn.textContent = 'Retry Concise';
      retryBtn.style.cssText = 'padding:4px 10px;border-radius:6px;border:1px solid #000000;background:#000000;color:#ffffff;font-size:11px;font-weight:700;cursor:pointer;';
      retryBtn.addEventListener('click', () => {
        void forceProceed('Blank thinking banner retry', config.blankThinkingRecoveryPrompt || BLANK_THINKING_RECOVERY_TEXT);
      });
      banner.appendChild(retryBtn);

      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'mcp-blank-thinking-reload';
      reloadBtn.textContent = 'Reveal / Reload';
      reloadBtn.style.cssText = 'padding:4px 10px;border-radius:6px;border:1px solid #000000;background:#ffffff;color:#000000;font-size:11px;font-weight:700;cursor:pointer;';
      reloadBtn.addEventListener('click', () => {
        try { sessionStorage.removeItem?.(BLANK_THINKING_RELOAD_STORAGE_KEY); } catch {}
        try {
          if (typeof config.reloadFn === 'function') config.reloadFn();
          else location.reload();
        } catch {}
      });
      banner.appendChild(reloadBtn);

      responseEl.appendChild(banner);
      blankThinkingBannerNodes.add(responseEl);
      return true;
    } catch {
      return false;
    }
  }

  function checkProceedPrompt() {
    patchMcpConnectorIcons();
    if (generating() || pending) { candidate = null; return; }
    if (!isEstablishedConversationTab() || !chatUsesMcp()) { candidate = null; return; }
    const lastResponse = latestResponse();
    if (!lastResponse || !visible(lastResponse)) return;
    hydrateMediaInResponse(lastResponse);
    if (hasNewerUser(lastResponse) || processedResponses.has(lastResponse)) return;

    const rawText = responseText(lastResponse);
    const cleanText = extractResponseTextWithoutCode(lastResponse);
    const blankThinking = isBlankFinishedThinkingResponse(lastResponse);
    if (!blankThinking && cleanText.length > 0) consecutiveBlankThinking = 0;
    if (!rawText || (!blankThinking && processedTexts.has(rawText))) return;
    if (!candidate || candidate.node !== lastResponse || candidate.text !== rawText) {
      candidate = { node: lastResponse, text: rawText, cleanText, since: performance.now() };
      return;
    }
    const elapsed = performance.now() - candidate.since;
    if (elapsed < QUIET_MS || !completed(lastResponse)) return;

    const disconnectedTurn = responseIndicatesDisconnectedMcp(lastResponse);
    const hasConfirmedToolExec = isFixture || conversationHasMcpToolExecution();
    if (blankThinking) {
      if (elapsed < BLANK_THINKING_QUIET_MS) return;
      const revealRes = revealTrueResponseFromFinishedThinking(lastResponse, { allowReload: true });
      if (revealRes.revealed || revealRes.reloaded) return;
      const canAutoRecoverBlank = hasConfirmedToolExec && config.autoRecoverBlankThinking !== false && consecutiveBlankThinking < BLANK_THINKING_MAX_RETRIES;
      flagBlankFinishedThinkingResponse(lastResponse, { exhausted: !canAutoRecoverBlank, thoughtsExpanded: revealRes.thoughtsExpanded });
      if (!canAutoRecoverBlank) {
        processedResponses.add(lastResponse);
        updateBadge('Blank "Finished thinking" — start a new chat');
        return;
      }
      const promptEdBlank = findPromptEditor();
      if (!promptEdBlank) {
        updateBadge('Waiting for chat prompt editor');
        return;
      }
      if (!isFixture && composerBusyWithUser(promptEdBlank)) return;
      const attemptNum = consecutiveBlankThinking + 1;
      const waitMsBlank = nextActionDelayMs();
      const targetConnectorsBlank = detectActiveConnectors();
      const replyTextBlank = config.blankThinkingRecoveryPrompt || BLANK_THINKING_RECOVERY_TEXT;
      updateBadge(`Recovering blank turn (${attemptNum}/${BLANK_THINKING_MAX_RETRIES})…`);
      pending = { node: lastResponse, text: '', blankThinking: true, automated: !isFixture, replyText: replyTextBlank, connectorNames: targetConnectorsBlank, connectorName: targetConnectorsBlank.join(' + '), waitMs: waitMsBlank, conversationId: currentConversationId, startHref: location.href };
      void sendProceedReply(pending);
      return;
    }

    const tail = (cleanText || '').replace(/\(e\.g\.[^)]*\)/gi, '').slice(-260);
    if (disconnectedTurn && typeof document.createElement === 'function' && !lastResponse.querySelector?.('.mcp-reconnect-banner')) {
      try {
        const rcBanner = document.createElement('div');
        rcBanner.className = 'mcp-reconnect-banner';
        rcBanner.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0;padding:8px 12px;border:1px solid #000000;border-radius:8px;background:#ffffff;color:#000000;font-size:12px;line-height:1.4;font-family:system-ui,-apple-system,sans-serif;';
        const rcMsg = document.createElement('span');
        rcMsg.style.cssText = 'flex:1 1 220px;font-weight:600;color:#000000;';
        rcMsg.textContent = 'MCP connector dropped on this turn — click to re-attach @ card & resume.';
        const rcBtn = document.createElement('button');
        rcBtn.type = 'button';
        rcBtn.textContent = `Reconnect @${detectActiveConnector()} & Proceed`;
        rcBtn.style.cssText = 'padding:4px 10px;border-radius:6px;border:1px solid #000000;background:#000000;color:#ffffff;font-size:11px;font-weight:700;cursor:pointer;';
        rcBtn.addEventListener('click', () => {
          void forceProceed('Reconnect dropped MCP turn', REFUSAL_RECOVERY_TEXT);
        });
        rcBanner.append(rcMsg, rcBtn);
        lastResponse.appendChild(rcBanner);
      } catch {}
    }
    const matched = !disconnectedTurn && (MAGIC_WORD_PATTERN.test(tail) || PROCEED_PATTERNS.some(pat => pat.test(tail)));
    const refused = !matched && !disconnectedTurn && hasConfirmedToolExec && config.autoRecoverRefusal !== false && consecutiveRefusals < 2 && REFUSAL_PATTERN.test(tail);
    const liveOwnsActiveFollowUp = (() => {
      if (isFixture) return Boolean(lastBridgeState?.activeFollowUp);
      if (!lastBridgeState?.activeFollowUp || !nudgeConnectorMatchesConversation(lastBridgeState)) return false;
      const toolConv = String(lastBridgeState.lastToolConvId || '').trim();
      if (toolConv && currentConversationId && currentConversationId !== 'root') {
        return toolConv === currentConversationId;
      }
      const convWs = inferConversationWorkspace();
      const fuWs = String(lastBridgeState.activeFollowUp?.workspace || lastBridgeState.lastToolWorkspace || '').trim();
      if (convWs && fuWs && fuWs !== 'mcp' && fuWs !== 'custom') {
        return convWs.toLowerCase() === fuWs.toLowerCase();
      }
      return false;
    })();
    const bridgeHasActiveTask = Boolean(liveOwnsActiveFollowUp && !lastBridgeState?.hasRunningJobs && !lastBridgeState?.inFlight && lastAutoContinuedResponse !== lastResponse);
    const customStallConfigured = Number.isFinite(config.stallTimeoutMs) && config.stallTimeoutMs > 0;
    const liveStallWaitMs = isFixture ? 4000 : STALL_MS;
    const stalledAfterTool = !matched && !refused && !disconnectedTurn && hasConfirmedToolExec && !/[?]\s*$/.test(tail) && (
      (bridgeHasActiveTask && elapsed >= liveStallWaitMs) ||
      (customStallConfigured && elapsed >= STALL_MS && /\b(?:completed|tool|step|done|updated)\b/i.test(tail))
    );
    if (!matched && !refused && !stalledAfterTool) return;

    const promptEd = findPromptEditor();
    if (!promptEd) {
      updateBadge('Waiting for chat prompt editor');
      return;
    }
    if (!isFixture && composerBusyWithUser(promptEd)) return;

    if (refused) consecutiveRefusals++; else consecutiveRefusals = 0;
    if (bridgeHasActiveTask) lastAutoContinuedResponse = lastResponse;

    const waitMs = nextActionDelayMs();
    const targetConnectors = detectActiveConnectors();
    const replyText = refused ? (config.refusalRecoveryPrompt || REFUSAL_RECOVERY_TEXT) : 'Proceed';
    pending = { node: lastResponse, text: rawText, stalled: stalledAfterTool, refused, automated: !isFixture, replyText, connectorNames: targetConnectors, connectorName: targetConnectors.join(' + '), waitMs, conversationId: currentConversationId, startHref: location.href };
    void sendProceedReply(pending);
  }

  async function forceProceed(reason = 'Manual nudge', customPrompt = 'Proceed', customConnector = null, opts = {}) {
    const isAutomated = Boolean(opts && opts.automated);
    if (isAutomated) {
      if (composerBusyWithUser(findPromptEditor())) return false;
      if (!active() && !opts.allowResumePaused) return false;
    }
    if (!active()) {
      if (!isAutomated) lastUserEditAt = 0;
      resume('Resumed via forceProceed');
    }
    if (pending || generating()) return false;
    const last = latestResponse();
    const waitMs = nextActionDelayMs();
    const explicitList = Array.isArray(customConnector) ? dedupeConnectorList(customConnector) : [];
    const targetConnectors = explicitList.length ? explicitList : detectActiveConnectors(customConnector);
    const replyText = (typeof customPrompt === 'string' && customPrompt.trim()) ? customPrompt.trim() : 'Proceed';
    pending = { node: last, text: last ? responseText(last) : '', forced: true, automated: isAutomated, reason, replyText, connectorNames: targetConnectors, connectorName: targetConnectors.join(' + '), waitMs, conversationId: currentConversationId, startHref: location.href };
    return Boolean(await sendProceedReply(pending));
  }

  const REAL_MEDIA_REF_IN_TEXT_RE = /(?:\/media\/|\/api\/media\?path=|\[LOCAL_MEDIA:[^\]\r\n$<>{}]{1,260}\.(?:png|jpe?g|webp|gif|svg|bmp|ico|mp4|webm|mov|ogv|mp3|wav|ogg|m4a|flac|aac|opus|glb|obj)\b)/i;
  let cachedHasLocalMediaEpoch = -1;
  let cachedHasLocalMediaVal = false;
  function tabHasAnyLocalMediaReference() {
    if (!document.body) return false;
    if (cachedHasLocalMediaEpoch === domMutationEpoch) return cachedHasLocalMediaVal;
    let found = Boolean(document.querySelector('.mcp-inline-media-card, img[src*="/media/"], img[data-media-raw-src], video[src*="/media/"], video[data-media-raw-src], audio[src*="/media/"], audio[data-media-raw-src], a[href*="/media/"], a[data-mcp-media-key]'));
    if (!found) {
      const bodyTxt = document.body.textContent || '';
      found = REAL_MEDIA_REF_IN_TEXT_RE.test(bodyTxt);
    }
    cachedHasLocalMediaEpoch = domMutationEpoch;
    cachedHasLocalMediaVal = found;
    return found;
  }

