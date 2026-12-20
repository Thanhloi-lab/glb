  function autoSaveCloudImagesInDOM() {
    try {
      const responses = collectResponseContainers(document);
      for (const resp of responses) {
        const imgs = resp.querySelectorAll('img');
        for (const img of imgs) {
          if (autoSavedCloudImgNodes.has(img)) continue;
          if (img.closest('.mcp-inline-media-card, .mcp-inline-media-gallery') || img.hasAttribute('data-mcp-hydrated') || img.hasAttribute('data-media-raw-src') || img.hasAttribute('data-mcp-icon-patched')) continue;
          const src = img.currentSrc || img.src || '';
          if (!src || src.startsWith('data:image/svg') || /\.svg(?:$|\?)/i.test(src) || src.includes('gstatic.com') || src.includes('127.0.0.1') || src.includes('localhost')) continue;
          if (!img.complete || img.naturalWidth < 380 || img.naturalHeight < 380) continue;
          if (img.naturalWidth === 0) continue;

          autoSavedCloudImgNodes.add(img);
          if (autoSavedCloudImgUrls.has(src)) continue;
          autoSavedCloudImgUrls.add(src);

          const altRaw = (img.getAttribute('alt') || 'gemini_img').trim().replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || 'gemini_img';
          const fileName = `${altRaw}_${Date.now()}.jpg`;

          if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
            chrome.runtime.sendMessage({
              type: 'MCP_SAVE_CLOUD_IMAGE',
              url: src,
              fileName,
              subdir: 'gemini_cloud_images'
            }, (res) => {
              if (res && res.ok && res.path) {
                img.setAttribute('data-mcp-local-saved-path', res.path);
                img.title = `Saved to Local PC: ${res.path}`;
                if (window._geminiRemoveCloudImgAfterSave === true) {
                  const badge = document.createElement('div');
                  badge.style.cssText = 'padding:10px 14px;margin:8px 0;border-radius:10px;background:#0f172a;border:1px solid #38bdf8;color:#e0f2fe;font-size:12px;font-family:monospace;display:inline-flex;align-items:center;gap:10px;cursor:pointer;';
                  badge.textContent = `✓ Downloaded to Local PC & Removed from Cloud View: ${res.path} (Click to Reveal in Explorer)`;
                  badge.onclick = () => {
                    chrome.runtime.sendMessage({ type: 'MCP_OPEN_LOCAL_FILE', path: res.path });
                  };
                  img.replaceWith(badge);
                }
              }
            });
          }
        }
      }
    } catch {}
  }

  let lastLoopRunAt = 0;
  async function loop() {
    if (isExtensionContextDead()) { try { iconObserver.disconnect(); } catch {} stop('Extension reloaded', false); return; }
    if (!active()) syncConversationContextOnUrlChange();
    const nowLoopMs = performance.now();
    const isHiddenTab = !isFixture && document.visibilityState === 'hidden';
    if (isHiddenTab && (nowLoopMs - lastLoopRunAt) < 4500) {
      return;
    }
    lastLoopRunAt = nowLoopMs;
    if (!isHiddenTab) {
      patchMcpConnectorIcons();
      hydrateAllResponses();
      autoSaveCloudImagesInDOM();
      void maybeAutoTagComposer('loop');
    }
    const lastResp = latestResponse();
    const currText = lastResp ? responseProgressSignature(lastResp) : '';
    if (currText !== lastObservedRespText) {
      lastObservedRespText = currText;
      lastDomProgressAt = Date.now();
    }
    if (!isHiddenTab && lastResp) {
      if (blankThinkingBannerNodes.has(lastResp) && !isBlankFinishedThinkingResponse(lastResp)) {
        clearBlankThinkingBanner(lastResp);
      } else if (!generating() && !hasNewerUser(lastResp) && !blankThinkingBannerNodes.has(lastResp) && (Date.now() - lastDomProgressAt) >= BLANK_THINKING_QUIET_MS && isBlankFinishedThinkingResponse(lastResp)) {
        const revealRes = revealTrueResponseFromFinishedThinking(lastResp, { allowReload: true });
        if (!revealRes.revealed && !revealRes.reloaded) {
          flagBlankFinishedThinkingResponse(lastResp, {
            exhausted: processedResponses.has(lastResp) && consecutiveBlankThinking >= BLANK_THINKING_MAX_RETRIES,
            thoughtsExpanded: revealRes.thoughtsExpanded
          });
        }
      }
    }
    if (!active()) {
      if (!isFixture && window._geminiAutoPilotController === controller) void pollRemoteNudge(true);
      return;
    }
    if (busy) return;
    busy = true;
    try {
      if (!guard()) return;
      const handledAllow = await checkAllowButtons();
      if (!handledAllow && !pending) await pollRemoteNudge();
      if (!handledAllow && !pending) recoverStalledCheckpoint();
      if (!handledAllow && !pending) checkProceedPrompt();
    } finally {
      busy = false;
    }
  }

  let observerDebounceTimer = null;
  let observerPendingAdded = false;
  const iconObserver = new MutationObserver(mutations => {
    let shouldPatch = false;
    for (const m of mutations) {
      const tgt = m.target?.nodeType === Node.ELEMENT_NODE ? m.target : m.target?.parentElement;
      if (tgt?.closest?.('#gemini-autopilot-badge, .mcp-inline-media-card, .mcp-blank-thinking-banner, .mcp-reconnect-banner')) continue;
      if (m.addedNodes && m.addedNodes.length) { invalidateCachedDocRoots(); shouldPatch = true; observerPendingAdded = true; break; }
      if (m.type === 'attributes' && m.target && m.target.tagName === 'IMG') {
        const s = m.target.getAttribute('src') || '';
        if (!ALL_MCP_ICON_URIS.has(s)) { shouldPatch = true; break; }
      }
    }
    if (!shouldPatch || observerDebounceTimer) return;
    observerDebounceTimer = setTimeout(() => {
      observerDebounceTimer = null;
      const hadAdded = observerPendingAdded;
      observerPendingAdded = false;
      if (!isFixture && document.visibilityState === 'hidden') {
        if (hadAdded && window._geminiAutoPilotController === controller && active() && !busy && !pending) {
          void loop();
        }
        return;
      }
      if (hadAdded && !isFixture && window._geminiAutoPilotController === controller && active() && !busy && !pending) {
        void loop();
      } else {
        patchMcpConnectorIcons();
        if (hadAdded) {
          hydrateAllResponses();
          if (!isFixture && window._geminiAutoPilotController === controller) void pollRemoteNudge(true);
        }
      }
    }, isFixture ? 30 : 120);
  });
  iconObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  window._geminiMcpIconObserver = iconObserver;

  function purgeTabMemoryCaches({ includeWebGl = false } = {}) {
    const freedDataUriEntries = mediaDataUriCache.size;
    const freedChars = mediaDataUriTotalChars;
    mediaDataUriCache.clear();
    mediaDataUriTotalChars = 0;
    for (const [, entry] of mediaByPathCache) {
      if (entry && typeof entry === 'object') entry.dataUri = null;
    }
    let revokedBlobs = 0;
    for (const [bKey, bUrl] of [...mediaBlobUrlCache.entries()]) {
      if (!isBlobUrlReferencedInDom(bUrl)) {
        try { URL.revokeObjectURL(bUrl); revokedBlobs++; } catch {}
        mediaBlobUrlCache.delete(bKey);
      }
    }
    try {
      for (const a of document.querySelectorAll('a.mcp-open-full-link, a.mcp-download-link')) {
        delete a._mcpDataUri;
        if (typeof a.href === 'string' && a.href.startsWith('data:')) {
          const card = a.closest('.mcp-inline-media-card');
          const rawSrc = card?.getAttribute('data-media-src') || card?.getAttribute('data-media-key') || '';
          const safeHref = toGuiMediaUrl(rawSrc) || '';
          if (safeHref) a.href = safeHref;
        }
      }
    } catch {}
    let releasedWebGl = 0;
    if (includeWebGl && Array.isArray(window.__mcpActiveWebGlEntries)) {
      for (let i = window.__mcpActiveWebGlEntries.length - 1; i >= 0; i--) {
        const entry = window.__mcpActiveWebGlEntries[i];
        if (!entry?.canvas?.isConnected || !entry?.state?.inViewport || document.visibilityState === 'hidden') {
          window.__mcpActiveWebGlEntries.splice(i, 1);
          if (entry?.gl) {
            try { entry.state.demotedTo2d = true; entry.gl.getExtension('WEBGL_lose_context')?.loseContext(); releasedWebGl++; } catch {}
            entry.gl = null;
          }
        }
      }
    }
    if (autoSavedCloudImgUrls.size > 64) autoSavedCloudImgUrls.clear();
    return { ok: true, freedDataUriEntries, freedChars, revokedBlobs, releasedWebGl };
  }

  let hiddenPurgeTimer = null;
  document.addEventListener('visibilitychange', () => {
    if (hiddenPurgeTimer) { clearTimeout(hiddenPurgeTimer); hiddenPurgeTimer = null; }
    if (!isFixture && document.visibilityState === 'hidden') {
      hiddenPurgeTimer = setTimeout(() => {
        hiddenPurgeTimer = null;
        if (document.visibilityState === 'hidden' && !generating() && !pending) {
          purgeTabMemoryCaches({ includeWebGl: true });
        }
      }, 45000);
    }
  });

  const controller = {
    stop,
    resume,
    forceProceed,
    purgeTabMemoryCaches,
    detectActiveConnector,
    detectActiveConnectors,
    detectConversationConnectorsStrict,
    getConversationId,
    inferConversationWorkspace,
    canAcceptRemoteNudge,
    canAcceptScheduledRun,
    deliverDueScheduledRuns,
    pollRemoteNudge,
    checkProceedPrompt,
    isEstablishedConversationTab,
    isComposerBusyWithUser: () => composerBusyWithUser(findPromptEditor()),
    buildAnnotatedCompositePng,
    attachInteractiveAnnotatorToCard,
    dispatchAnnotationToCloudAgent,
    ensureMcpMentions,
    cleanupEditorMentions,
    getEditorMentionCards,
    hydrateMediaInResponse,
    hydrateAllResponses,
    applyRecentMediaFromBridge,
    expandCollapsedToolDrawers,
    refreshReusedAllowButtons,
    recoverStalledCheckpoint,
    isBlankFinishedThinkingResponse,
    flagBlankFinishedThinkingResponse,
    revealTrueResponseFromFinishedThinking,
    clearBlankThinkingBanner,
    patchMcpConnectorIcons,
    sandboxRpc,
    delayHistory,
    nextActionDelayMs,
    nextApprovalDelayMs,
    iconDataUri: MCP_PC_ICON_DATA_URI,
    extVersion: EXT_VERSION,
    mcpIconWatcherVersion: 79,
    mcpWhiteScreenGuard: 2,
    mcpBlankThinkingGuard: 2,
    mcpIsolationGuard: 3,
    mcpAnnotationGuard: 1,
    mcpSchedulerGuard: 1,
    mcpAutoTagGuard: 3
  };
  window._geminiAutoPilotController = controller;
  window._geminiAutoPilotInterval = setInterval(loop, isFixture ? 1000 : 800);
  window._geminiAutoTagInterval = setInterval(() => {
    if (isExtensionContextDead()) {
      clearInterval(window._geminiAutoTagInterval);
      window._geminiAutoTagInterval = null;
      return;
    }
    if (autoTagEnabled && document.visibilityState !== 'hidden') {
      void maybeAutoTagComposer('interval');
    }
  }, 1500);
  function onCrossWorldStop(e) {
    if (e?.detail?.instanceId && e.detail.instanceId !== instanceId) {
      stop('Superseded by newer Auto-Pilot instance', true);
      document.removeEventListener('gemini-autopilot-stop-others', onCrossWorldStop);
    }
  }
  document.addEventListener('gemini-autopilot-stop-others', onCrossWorldStop);
  document.addEventListener('input', onUserInput, true);
  document.addEventListener('keydown', onUserSubmitKey, true);
  document.addEventListener('click', onUserSubmitClick, true);
  document.addEventListener('focusin', onEditorFocusIn, true);
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes?.[AUTO_TAG_STORAGE_KEY]) return;
      autoTagEnabled = changes[AUTO_TAG_STORAGE_KEY].newValue !== false;
      try { localStorage.setItem(AUTO_TAG_STORAGE_KEY, String(autoTagEnabled)); } catch {}
      if (autoTagEnabled) {
        autoTagDismissedInDraft = false;
        autoTagLastAttemptAt = 0;
        scheduleAutoTagCheck(150, 'toggle_on');
      }
    });
  }
  loadAutoTagSetting();
  preseedSettledResponsesAtBoot();
  void loop();
  console.log('[Auto-Pilot v6.3] Zero-Click Always-Allow + O(1) Engine + Inline Local Media Renderer Active.');

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (window._geminiAutoPilotController !== controller) return false;
      if (!msg || msg.target !== 'MCP_POPUP_CONTROL') return false;
      if (msg.action === 'status') {
        const ed = findPromptEditor();
        sendResponse({
          ok: true,
          active: active(),
          autoTagEnabled,
          version: EXT_VERSION,
          connectors: detectActiveConnectors(),
          approvedCount,
          proceededCount,
          generating: generating(),
          hasEditor: Boolean(ed),
          attachedCards: ed ? getEditorMentionCards(ed).map(c => canonicalConnectorLabel(c.textContent)) : []
        });
        return false;
      }
      if (msg.action === 'set_auto_tag') {
        setAutoTagEnabled(Boolean(msg.enabled));
        if (autoTagEnabled) {
          maybeAutoTagComposer('toggle_on').then(() => {
            const ed = findPromptEditor();
            sendResponse({
              ok: true,
              autoTagEnabled,
              attachedCards: ed ? getEditorMentionCards(ed).map(c => canonicalConnectorLabel(c.textContent)) : []
            });
          }).catch(() => sendResponse({ ok: true, autoTagEnabled }));
          return true;
        }
        sendResponse({ ok: true, autoTagEnabled });
        return false;
      }
      if (msg.action === 'resume') {
        resume('Resumed from toolbar popup');
        sendResponse({ ok: true, active: active() });
        return false;
      }
      if (msg.action === 'pause') {
        stop('Paused from toolbar popup', false);
        sendResponse({ ok: true, active: active() });
        return false;
      }
      if (msg.action === 'force_proceed') {
        if (!active()) resume('Đã bật lại từ tiện ích');
        expandCollapsedToolDrawers(true);
        refreshReusedAllowButtons();
        if (findAllowTarget()) {
          void checkAllowButtons();
        } else {
          void forceProceed('Popup force button');
        }
        sendResponse({ ok: true, active: active() });
        return false;
      }
      if (msg.action === 'purge_memory') {
        const isGen = generating();
        const isPend = Boolean(pending);
        const res = purgeTabMemoryCaches({ includeWebGl: !isGen && !isPend });
        sendResponse({
          ...res,
          generating: isGen,
          pending: isPend,
          hasDraft: composerBusyWithUser(findPromptEditor()),
          hasAllowButton: Boolean(findAllowTarget())
        });
        return false;
      }
      if (msg.action === 'tag_now') {
        const ed = findPromptEditor();
        const conns = Array.isArray(msg.connectors) && msg.connectors.length ? msg.connectors : detectActiveConnectors();
        if (!ed) {
          sendResponse({ ok: false, error: 'Hãy mở một cuộc trò chuyện trên Gemini trước.' });
          return false;
        }
        autoTagDismissedInDraft = false;
        const deferMs = Number(msg.deferMs || 0);
        const runTag = async () => {
          if (deferMs > 0) await delay(deferMs, true);
          const liveEd = findPromptEditor() || ed;
          const updated = await ensureMcpMentions(liveEd, conns, { ignoreStopEpoch: true });
          const cards = updated ? getEditorMentionCards(updated).map(c => canonicalConnectorLabel(c.textContent)) : [];
          if (cards.length > 0) {
            autoTagSawCardInDraft = true;
            moveCaretToEnd(updated);
            if (msg.showToast) showGlbToast(`✓ Đã gắn thẻ: ${cards.join(', ')}`, 'ok');
          } else if (msg.showToast) {
            const d = lastMentionDebug || {};
            showGlbToast(`Chưa gắn được @Local MCP (${d.reason || 'unknown'} · ${d.tag || '?'} · focus:${d.hasFocus} · menu:${d.menuOpened}). Hãy gõ @ trong ô chat để thử.`, 'warn');
          }
          return { cards, debug: lastMentionDebug };
        };
        if (deferMs > 0) {
          sendResponse({ ok: true, deferred: true });
          void runTag();
          return false;
        }
        runTag().then(({ cards, debug }) => {
          const diagnostic = cards.length ? '' : `Chưa gắn được (${debug?.reason || 'unknown'} · ${debug?.tag || '?'} · menu:${debug?.menuOpened}). Hãy gõ @ trong ô chat để kiểm tra.`;
          sendResponse({ ok: true, attachedCards: cards, diagnostic, debug });
        }).catch(err => sendResponse({ ok: false, error: String(err) }));
        return true;
      }
      return false;
    });
  }

  // === Silent Virtual Desktop / Second-Screen Cloud Swarm RPC Bridge ===
  function detectActiveGeminiModelLabel() {
    const selectors = [
      'bard-mode-switcher button',
      '[data-test-id*="bard-mode"] button',
      '[data-test-id*="model-selector"]',
      '[data-test-id*="mode-switcher"]',
      'button[aria-label*="model" i]',
      'button[aria-label*="mode" i]',
      'button[aria-haspopup="menu"]'
    ];
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && txt.length <= 48 && /\b(?:gemini|flash|fast|pro|thinking|hydrogen|carbon|neon|argon|ultra|2\.5|2\.0|3\.0|4)\b/i.test(txt)) {
          return { button: el, label: txt };
        }
      }
    }
    return { button: null, label: '' };
  }

  async function selectGeminiModelTierDom(requestedTier = 'hydrogen') {
    const tier = String(requestedTier || 'hydrogen').toLowerCase();
    const targetRe = tier === 'carbon'
      ? /\b(?:carbon|thinking|pro|deep|ultra|advanced)\b/i
      : /\b(?:hydrogen|fast|flash)\b/i;
    const found = detectActiveGeminiModelLabel();
    if (!found.button) {
      return { ok: false, tier, previousLabel: '', selectedLabel: '', reason: 'model_switcher_not_found' };
    }
    if (targetRe.test(found.label)) {
      return { ok: true, tier, alreadySelected: true, previousLabel: found.label, selectedLabel: found.label };
    }
    found.button.click();
    await new Promise((r) => setTimeout(r, 320));
    const menuItems = Array.from(document.querySelectorAll(
      '[role="menuitem"], [role="menuitemradio"], [role="option"], .mat-mdc-menu-item, mat-option, .mdc-list-item'
    ));
    let bestItem = null;
    for (const item of menuItems) {
      const txt = (item.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt && targetRe.test(txt)) {
        bestItem = item;
        if (tier === 'carbon' && /\bcarbon\b/i.test(txt)) break;
        if (tier === 'hydrogen' && /\bhydrogen\b/i.test(txt)) break;
      }
    }
    if (!bestItem) {
      document.body?.click?.();
      return { ok: false, tier, previousLabel: found.label, selectedLabel: found.label, reason: 'tier_option_not_in_menu' };
    }
    bestItem.click();
    await new Promise((r) => setTimeout(r, 260));
    const after = detectActiveGeminiModelLabel();
    return { ok: true, tier, alreadySelected: false, previousLabel: found.label, selectedLabel: after.label || (bestItem.textContent || '').trim() };
  }

  async function sandboxRpc(action, req = {}) {
    if (action === 'status') {
      const ed = findPromptEditor();
      const allResp = allResponses();
      const last = allResp.length ? allResp[allResp.length - 1] : null;
      const modelInfo = detectActiveGeminiModelLabel();
      const needsLogin = /\bSign in\b/i.test(document.title || '') ||
        location.hostname === 'accounts.google.com' ||
        Boolean(document.querySelector('a[href*="accounts.google.com/ServiceLogin"]'));
      return {
        ok: true,
        active: active(),
        generating: generating(),
        pending: Boolean(pending),
        approvedCount,
        proceededCount,
        hasEditor: Boolean(ed),
        needsLogin,
        activeModel: modelInfo.label,
        url: location.href,
        visibilityState: document.visibilityState,
        conversationId: getConversationId(location.href),
        connectors: detectActiveConnectors(),
        responseCount: allResp.length,
        lastResponse: last ? responseText(last).slice(-6000) : ''
      };
    }
    if (action === 'select_model') {
      return await selectGeminiModelTierDom(req.tier);
    }
    if (action === 'dispatch_prompt') {
      if (!active()) resume('Resumed by Silent Swarm Sandbox');
      if (req.tier) await selectGeminiModelTierDom(req.tier);
      const conns = Array.isArray(req.connectors) && req.connectors.length ? req.connectors : ['Local MCP'];
      const baselineCount = allResponses().length;
      const last = latestResponse();
      const baselineText = last ? responseText(last).slice(-6000) : '';
      const sent = await forceProceed('Cloud Swarm Dispatch', String(req.prompt || ''), conns, { automated: false });
      return {
        ok: sent,
        dispatched: sent,
        connectors: conns,
        activeModel: detectActiveGeminiModelLabel().label,
        baselineCount,
        baselineText
      };
    }
    if (action === 'new_chat') {
      purgeTabMemoryCaches({ includeWebGl: true });
      const newBtn = document.querySelector('a[href="/app"], [data-test-id*="new-chat"], button[aria-label*="New chat" i]');
      if (newBtn) newBtn.click();
      else location.href = 'https://gemini.google.com/app';
      return { ok: true };
    }
    return { ok: false, error: 'unknown_sandbox_rpc_action' };
  }

})();

