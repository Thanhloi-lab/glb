  function injectStyleOnce() {
    try {
      let styleEl = document.getElementById('gemini-autopilot-mcp-icon-style');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = 'gemini-autopilot-mcp-icon-style';
        const nonce = getPageCspNonce();
        if (nonce) { styleEl.nonce = nonce; styleEl.setAttribute('nonce', nonce); }
        (document.head || document.documentElement).appendChild(styleEl);
      }
      if (styleEl.textContent !== MCP_ICON_STYLE_TEXT) styleEl.textContent = MCP_ICON_STYLE_TEXT;
    } catch {}
  }
  injectStyleOnce();

  function patchAlwaysVisibleAndFocused() {
    try {
      delete document.visibilityState;
      delete document.hidden;
      delete document.hasFocus;
    } catch {}
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try { chrome.runtime.sendMessage({ type: 'MCP_ENSURE_ALWAYS_VISIBLE' }, () => void chrome.runtime.lastError); } catch {}
    }
  }
  patchAlwaysVisibleAndFocused();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestAnimationFrame(() => {
        try {
          if (document.documentElement?.style.transform === 'translateZ(0)') document.documentElement.style.transform = '';
          if (document.body?.style.transform === 'translateZ(0)') document.body.style.transform = '';
          patchMcpConnectorIcons(false);
          hydrateAllResponses();
        } catch {}
      });
    }
  }, { passive: true });

  function triggerClick(el) {
    if (!el) return;
    const opts = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, buttons: 1 };
    try { el.dispatchEvent(new PointerEvent('pointerdown', opts)); } catch {}
    try { el.dispatchEvent(new MouseEvent('mousedown', opts)); } catch {}
    try { el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0 })); } catch {}
    try { el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 })); } catch {}
    try { el.click(); } catch {}
  }

  const bgTimerCallbacks = new Map();
  let bgTimerSeq = 0;
  let bgPort = null;

  function connectBackgroundKeepalive() {
    if (isFixture || typeof chrome === 'undefined' || !chrome?.runtime?.connect) return;
    try {
      bgPort = chrome.runtime.connect({ name: 'mcp-autopilot-keepalive' });
      bgPort.onMessage.addListener((msg) => {
        if (msg?.type === 'MCP_AUTOPILOT_TICK') {
          if (msg.scheduleWake) {
            lastNudgeCheckAt = 0;
            if (!busy && !pending) void pollRemoteNudge(false);
          }
          if (active() && !busy && !pending) void loop();
        } else if (msg?.type === 'MCP_BG_DELAY_DONE' && msg.id) {
          const cb = bgTimerCallbacks.get(msg.id);
          if (cb) { bgTimerCallbacks.delete(msg.id); cb(); }
        }
      });
      bgPort.onDisconnect.addListener(() => {
        void chrome.runtime.lastError;
        bgPort = null;
        if (active()) setTimeout(connectBackgroundKeepalive, 1500);
      });
    } catch {}
  }
  connectBackgroundKeepalive();

  const MCP_TOOL_CARD_RE = /Local\s*MCP|Note\s*MCP|S22\s*MCP|remote-workspace-bridge|\b(?:workspace_bootstrap|batch_action|dsh_exec|read_file|read_files|write_file|activity_stream|memory_record|subagent_exec|native_job_status|native_job_cancel|select_workspace|task_follow_up|task_checkpoint|task_scheduler|harness_skills|verify_artifact|note_batch_action|note_device_status|note_storage_manager|note_system_doctor|note_file_transfer|note_ui_automate|note_product_test|s22_batch_action|s22_device_status|s22_storage_manager|s22_system_doctor|s22_file_transfer|s22_ui_automate|s22_product_test)\b/i;

  let cachedDocRoots = null;
  let cachedDocRootsAt = 0;
  let domMutationEpoch = 1;
  function invalidateCachedDocRoots() {
    cachedDocRoots = null;
    cachedDocRootsAt = 0;
    domMutationEpoch++;
  }
  function collectAllRoots(startRoot = document) {
    const isDoc = startRoot === document;
    const nowMs = performance.now();
    if (isDoc && cachedDocRoots && (nowMs - cachedDocRootsAt) < 2500) {
      return cachedDocRoots.filter(r => r === document || r.host?.isConnected);
    }
    const roots = [startRoot];
    const walk = (node) => {
      if (!node || !node.querySelectorAll) return;
      for (const el of node.querySelectorAll('*')) {
        if (el.shadowRoot) {
          roots.push(el.shadowRoot);
          walk(el.shadowRoot);
        }
      }
    };
    try { walk(startRoot); } catch {}
    if (isDoc) {
      cachedDocRoots = roots;
      cachedDocRootsAt = nowMs;
    }
    return roots;
  }

  function cleanStaleChatBoxIcons() {
    for (const el of document.querySelectorAll('[data-mcp-badge], [data-mcp-mention-badge], [data-mcp-icon-node], [data-mcp-icon-patched]')) {
      if (el.tagName === 'DIV' || el.tagName === 'BUTTON' || el.closest('rich-textarea, .input-area, .input-area-container, .ql-editor')) {
        el.removeAttribute('data-mcp-badge');
        el.removeAttribute('data-mcp-mention-badge');
        el.removeAttribute('data-mcp-icon-node');
        el.removeAttribute('data-mcp-icon-patched');
      }
    }
  }

  function collectResponseContainers(startRoot = document) {
    const raw = [];
    const seen = new Set();
    const roots = collectAllRoots(startRoot);
    for (const r of roots) {
      if (!r?.querySelectorAll) continue;
      for (const el of r.querySelectorAll(RESPONSE_SELECTOR)) {
        if (seen.has(el)) continue;
        if (el.closest?.(USER_SELECTOR + ', ' + COMPOSER_SELECTOR + ', model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card')) continue;
        seen.add(el);
        raw.push(el);
      }
    }
    const topLevel = raw.filter(el => !raw.some(other => other !== el && other.contains?.(el)));
    if (topLevel.length === 0) {
      for (const r of roots) {
        const scopeBody = r === document ? document.body : r;
        if (!scopeBody) continue;
        try {
          const walker = document.createTreeWalker(scopeBody, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              const v = node.nodeValue || '';
              if (!v.includes('LOCAL_MEDIA:') && !v.includes('/media/') && !v.includes('/api/media')) return NodeFilter.FILTER_SKIP;
              const p = node.parentElement;
              if (!p) return NodeFilter.FILTER_REJECT;
              if (p.closest(USER_SELECTOR + ', ' + COMPOSER_SELECTOR + ', pre, code, script, style, model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token')) {
                return NodeFilter.FILTER_REJECT;
              }
              if (topLevel.some(c => c.contains?.(p))) return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_ACCEPT;
            }
          });
          let tn;
          while ((tn = walker.nextNode()) !== null) {
            const p = tn.parentElement;
            const fallbackHost = p?.closest('message-content, structured-content-container, .markdown-main-panel, .markdown, article, section, [role="listitem"], main > div') || p?.parentElement || p;
            if (fallbackHost && !seen.has(fallbackHost) && !topLevel.some(c => c.contains?.(fallbackHost))) {
              seen.add(fallbackHost);
              for (let i = topLevel.length - 1; i >= 0; i--) {
                if (fallbackHost.contains?.(topLevel[i])) topLevel.splice(i, 1);
              }
              topLevel.push(fallbackHost);
            }
          }
        } catch {}
      }
    }
    return topLevel;
  }

  const MCP_DISCONNECTED_TURN_RE = /(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?)\s+(?:isn['’]t|is\s+not|aren['’]t|are\s+not)\s+connected\b|reply\s+with\s+@?(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP)\s+tagged\s+in\s+your\s+message/i;
  const MCP_TOOL_EXEC_RE = /\b(?:workspace_bootstrap|batch_action|dsh_exec|dsh_ptc|read_file|read_files|write_file|activity_stream|memory_record|subagent_exec|native_job_status|native_job_cancel|select_workspace|list_workspaces|task_follow_up|task_checkpoint|task_plan|harness_skills|verify_artifact|computer_mcp_\w+|note_batch_action|note_device_status|note_storage_manager|note_system_doctor|note_file_transfer|note_ui_automate|note_product_test|s22_batch_action|s22_device_status|s22_storage_manager|s22_system_doctor|s22_file_transfer|s22_ui_automate|s22_product_test)\b/i;

  function responseIndicatesDisconnectedMcp(respEl) {
    if (!respEl) return false;
    const clean = (typeof extractResponseTextWithoutCode === 'function' ? extractResponseTextWithoutCode(respEl) : '') || respEl.textContent || '';
    return MCP_DISCONNECTED_TURN_RE.test(clean);
  }

  function isToolbarOrOverlayChrome(el) {
    if (!el || !el.closest) return false;
    return Boolean(el.closest('.cdk-overlay-container, ' + COMPOSER_SELECTOR + ', ' + USER_SELECTOR + ', bard-sidenav, bard-sidenav-container > side-navigation-v2, nav, header, [role="navigation"], [role="banner"]'));
  }

  function isEstablishedConversationTab() {
    if (isFixture) return true;
    if (!currentConversationId || currentConversationId === 'root') return false;
    if (document.querySelectorAll(USER_SELECTOR).length === 0) return false;
    if (collectResponseContainers(document).length === 0) return false;
    return true;
  }

  function conversationHasMcpToolExecution() {
    if (isFixture) return true;
    if (!isEstablishedConversationTab()) return false;
    for (const root of collectAllRoots(document)) {
      for (const card of root.querySelectorAll?.('.tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(card)) continue;
        const t = card.textContent || '';
        if (MCP_TOOL_CARD_RE.test(t) && !MCP_DISCONNECTED_TURN_RE.test(t)) return true;
      }
    }
    for (const resp of collectResponseContainers(document)) {
      for (const drawer of resp.querySelectorAll?.('extension-processing, mat-expansion-panel, .tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(drawer)) continue;
        const t = drawer.textContent || '';
        if (MCP_TOOL_CARD_RE.test(t) && !MCP_DISCONNECTED_TURN_RE.test(t)) return true;
      }
      const txt = resp.textContent || '';
      if (MCP_TOOL_EXEC_RE.test(txt) || txt.includes('LOCAL_MEDIA:') || txt.includes('/api/media?path=')) return true;
    }
    return false;
  }

  function conversationMentionsJobId(jobId) {
    const full = String(jobId || '').trim();
    if (!full) return false;
    if (!isFixture && (!currentConversationId || currentConversationId === 'root')) return false;
    if (conversationOwnedJobIds.has(full)) return true;
    const short8 = full.slice(0, 8);
    const validShort = /^[a-f0-9]{8}$/i.test(short8) ? short8.toLowerCase() : '';
    const shortRe = validShort ? new RegExp(`\\b${validShort}\\b`, 'i') : null;
    const fullLow = full.toLowerCase();
    for (const root of collectAllRoots(document)) {
      for (const drawer of root.querySelectorAll?.('.tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(drawer)) continue;
        const txt = (drawer.textContent || '').toLowerCase();
        if (txt && (txt.includes(fullLow) || (shortRe && shortRe.test(txt)))) {
          conversationOwnedJobIds.add(full);
          return true;
        }
      }
    }
    for (const resp of collectResponseContainers(document)) {
      for (const drawer of resp.querySelectorAll?.('extension-processing, mat-expansion-panel, .tool-call-card') || []) {
        if (isToolbarOrOverlayChrome(drawer)) continue;
        const txt = (drawer.textContent || '').toLowerCase();
        if (txt && (txt.includes(fullLow) || (shortRe && shortRe.test(txt)))) {
          conversationOwnedJobIds.add(full);
          return true;
        }
      }
      const txt = (resp?.textContent || '').toLowerCase();
      if (txt && (txt.includes(fullLow) || (shortRe && shortRe.test(txt)))) {
        conversationOwnedJobIds.add(full);
        return true;
      }
    }
    return false;
  }

  function revealCollapsedToolDrawersForJobCheck(data) {
    if (isFixture || generating() || !data?.jobReceipt?.jobId) return false;
    if (!isEstablishedConversationTab() || !nudgeConnectorMatchesConversation(data) || !conversationHasMcpToolExecution()) return false;
    const responses = collectResponseContainers(document);
    const recentResps = responses.slice(-2);
    let clickedAny = false;
    for (const resp of recentResps) {
      for (const hdr of queryAllDeep('mat-expansion-panel-header[aria-expanded="false"], [data-test-id*="tool"][aria-expanded="false"], .tool-call-card [aria-expanded="false"], extension-processing [aria-expanded="false"]', resp)) {
        if (hdr.hasAttribute('data-mcp-jobprobe-expanded') || isMenuOrToolbarTrigger(hdr) || !visible(hdr)) continue;
        hdr.setAttribute('data-mcp-jobprobe-expanded', 'true');
        triggerClick(hdr);
        clickedAny = true;
      }
    }
    return clickedAny;
  }

  function chatUsesMcp() {
    if (isFixture) return true;
    if (!currentConversationId || currentConversationId === 'root') return false;
    const turns = document.querySelectorAll(USER_SELECTOR);
    if (!turns.length) return false;
    for (const turn of turns) {
      if (extractMentionsFromTurn(turn).length > 0) return true;
      if (/@(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?)\b/i.test(turn.textContent || '')) return true;
    }
    return conversationHasMcpToolExecution();
  }

  let lastIconPatchAt = 0;
  function patchMcpConnectorIcons(force = false) {
    if (!isFixture && !force && document.visibilityState === 'hidden') return;
    const nowPatchMs = performance.now();
    if (!isFixture && !force && (nowPatchMs - lastIconPatchAt) < 1200 && !document.querySelector('at-mentions-menu, at-mentions-menu-v2, [role="listbox"], .ql-mention-list-container')) {
      return;
    }
    lastIconPatchAt = nowPatchMs;
    injectStyleOnce();
    cleanStaleChatBoxIcons();
    const allRoots = collectAllRoots(document);
    for (const root of allRoots) {
      for (const img of root.querySelectorAll('img')) {
        if (img.closest && (img.closest('.mcp-inline-media-card, .mcp-inline-media-gallery, rich-textarea, .input-area, .ql-editor') || img.hasAttribute('data-media-raw-src'))) continue;
        const rawSrc = img.getAttribute('src') || '';
        if (rawSrc.includes('/media/')) continue;
        const row = img.closest && img.closest('[role="option"], [role="menuitem"], mat-option, li, .tool-call-card, extension-processing, mat-expansion-panel-header');
        const rowText = ((img.getAttribute('alt') || '') + ' ' + (row?.textContent || '').slice(0, 180)).replace(/\s+/g, ' ').trim();
        const isTsNetIcon = rawSrc.includes('.ts.net') || (rawSrc.includes('favicons') && /ts\.net/i.test(rawSrc));
        const isMcpRow = Boolean(row && /(?:Local\s*MCP|Note\s*MCP|S22\s*MCP|remote-workspace-bridge|note_batch_action|s22_batch_action|s22_product_test|note_device_status|s22_device_status)/i.test(rowText));
        if (isTsNetIcon || isMcpRow) {
          let nodeType = '1';
          let targetPng = MCP_N1_PNG_URI;
          if (/s22[-_\s]*mcp|s22_|:10000/i.test(rawSrc + ' ' + rowText)) {
            nodeType = 's22';
            targetPng = MCP_S22_PNG_URI;
          } else if (/note[-_\s]*mcp|note_|:8443/i.test(rawSrc + ' ' + rowText)) {
            nodeType = 'n10';
            targetPng = MCP_N10_PNG_URI;
          } else if (/node=2|n1-computer|(?:Local\s*MCP|remote-workspace-bridge)\s*2\b/i.test(rawSrc + ' ' + rowText)) {
            nodeType = '2';
            targetPng = MCP_N2_PNG_URI;
          }
          img.setAttribute('data-mcp-icon-patched', 'true');
          img.setAttribute('data-mcp-icon-node', nodeType);
          if (img.src !== targetPng) {
            img.src = targetPng;
          }
          if (img.hasAttribute('srcset')) img.removeAttribute('srcset');
        }
      }
      for (const node of root.querySelectorAll('user-query strong, user-query b, mat-option span')) {
        if (node.children && node.children.length > 0) continue;
        const clean = (node.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
        if (CONNECTOR_PATTERN.test(clean)) {
          let badgeType = 'node1';
          if (/s22/i.test(clean)) badgeType = 's22';
          else if (/note/i.test(clean)) badgeType = 'n10';
          else if (/2\b/.test(clean)) badgeType = 'node2';
          node.setAttribute('data-mcp-mention-badge', 'true');
          node.setAttribute('data-mcp-badge', badgeType);
        }
      }
    }
  }
  patchMcpConnectorIcons();

  const MEDIA_URL_REGEX = /(?:https?:\/\/[^\s"'<>)\]\x60]+)?\/media\/[^\s"'<>)\]\x60]+?\.(?:png|jpe?g|webp|gif|svg|bmp|ico|mp4|webm|mov|ogv|mp3|wav|ogg|pdf|docx?|xlsx?|pptx?|ai|eps|ps|zip|7z|tar|gz|csv|txt|md|json|glb|gltf|stl|obj|html?|vectorcraft)(?:\?[^\s"'<>)\]\x60]*)?/gi;
  const LOCAL_COMPARE_TOKEN_REGEX = /\[LOCAL_MEDIA:\s*(?:compare|ab|diff)\s*\|\s*["'\x60]?([^|\]"'\x60]+?)["'\x60]?\s*\|\s*["'\x60]?([^|\]"'\x60]+?)["'\x60]?(?:\|([^\]\s"'<>\x60]*))?\]/gi;
  const LOCAL_MODEL_TOKEN_REGEX = /\[LOCAL_MEDIA:\s*(?:(?:model|3d|glb|obj)\s*\|\s*)?["'\x60]?([^|\]"'\x60]+?\.(?:glb|obj)(?:\?[^|\]"'\x60]*)?)["'\x60]?(?:\|([^\]\s"'<>\x60]*))?\]/gi;
  const LOCAL_THREEJS_TOKEN_REGEX = /\[LOCAL_MEDIA:\s*(?:threejs|three|webgl)\s*\|\s*["'\x60]?([^|\]"'\x60]+?)["'\x60]?(?:\|([^\]\s"'<>\x60]*))?\]/gi;
  const LOCAL_MEDIA_TOKEN_REGEX = /\[LOCAL_MEDIA:\s*(?:(?:image|img|photo|figure|hq|hd|full|raw|video|audio|binary|png|jpe?g|webp|gif|svg|bmp|mp4|webm)\s*\|\s*)?["'\x60]?([^|\]"'\x60]+?)["'\x60]?(?:\|([^\]\s"'<>\x60]*))?\]/gi;
  const mediaByPathCache = new Map();

  function normalizeWorkspaceRelPath(rawRel) {
    let clean = String(rawRel || '').trim().replace(/^["'\x60]+|["'\x60]+$/g, '').replaceAll('\\', '/');
    clean = clean.replace(/^(?:sandbox|file):\/+/i, '').replace(/^\.\//, '');
    let inferredWs = '';
    if (/^[A-Za-z]:\//.test(clean) || clean.startsWith('/workspace/')) {
      clean = clean.replace(/^\/workspace\//, '');
      for (const [wsKey, folderBase] of Object.entries(bridgeWorkspaceRoots || {})) {
        if (!folderBase) continue;
        const normBase = String(folderBase).replaceAll('\\', '/').replace(/\/+$/, '');
        const idx = clean.toLowerCase().lastIndexOf('/' + normBase.toLowerCase() + '/');
        if (idx >= 0) {
          clean = clean.slice(idx + normBase.length + 2);
          if (!inferredWs || wsKey !== 'custom') inferredWs = wsKey;
          break;
        }
      }
    }
    return { relPath: clean.replace(/^\/+/, ''), inferredWs };
  }
  const mediaBlobUrlCache = new Map();
  const mediaMetaCache = new Map();
  let bridgeActiveWorkspace = '';
  let bridgeWorkspaceRoots = {};

  function extractWsFromUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl) return '';
    try {
      const qIdx = rawUrl.indexOf('?');
      if (qIdx >= 0) {
        const sp = new URLSearchParams(rawUrl.slice(qIdx + 1));
        return (sp.get('ws') || '').replace(/[\])}>"'\x60\s]+$/g, '').trim();
      }
      const u = new URL(normalizeMediaUrl(rawUrl), location.origin);
      return (u.searchParams.get('ws') || '').replace(/[\])}>"'\x60\s]+$/g, '').trim();
    } catch {
      return '';
    }
  }

  function stripKeyWs(mKey) {
    if (typeof mKey !== 'string' || !mKey) return '';
    const qIdx = mKey.indexOf('?');
    return qIdx >= 0 ? mKey.slice(0, qIdx) : mKey;
  }

  function inferTurnWorkspace(responseEl, opts = {}) {
    const fallbackRecent = opts.fallbackRecent !== false;
    const checkScope = (el) => {
      if (!el) return '';
      for (const a of el.querySelectorAll?.('a[href*="ws="], img[src*="ws="], img[data-media-raw-src*="ws="], video[src*="ws="], video[data-media-raw-src*="ws="], .mcp-inline-media-card[data-media-key*="?ws="]') || []) {
        const raw = a.getAttribute('data-media-key') || a.getAttribute('data-media-raw-src') || a.getAttribute('href') || a.getAttribute('src') || '';
        const ws = extractWsFromUrl(raw);
        if (ws) return ws;
      }
      const txt = (el.textContent || '').slice(0, 24000);
      const wsUrlMatch = txt.match(/[?&]ws=([A-Za-z0-9_.-]{1,64})/);
      if (wsUrlMatch) return decodeURIComponent(wsUrlMatch[1]);
      const wsJsonMatch = txt.match(/["']?workspace["']?\s*:\s*["']([A-Za-z0-9_.-]{1,64})["']/);
      if (wsJsonMatch) return wsJsonMatch[1];
      const wsEntries = Object.entries(bridgeWorkspaceRoots || {});
      if (wsEntries.length) {
        for (const [wsKey, folderBase] of wsEntries) {
          if (wsKey === 'mcp' || wsKey === 'custom') continue;
          const escKey = wsKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          if (new RegExp(`\\b${escKey}\\b`, 'i').test(txt)) return wsKey;
          if (folderBase && folderBase.length >= 3) {
            const escBase = String(folderBase).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            if (new RegExp(`(?:\\\\|/)${escBase}(?:\\\\|/|\\b)`, 'i').test(txt)) return wsKey;
            if (String(folderBase).length >= 4 && !/^(?:main|root|work|code|proj|temp|test|apps|data)$/i.test(String(folderBase))) {
              if (new RegExp(`\\b${escBase}\\b`, 'i').test(txt)) return wsKey;
            }
          }
        }
      }
      return '';
    };
    const direct = checkScope(responseEl);
    if (direct) return direct;
    if (responseEl?.previousElementSibling) {
      const prev = checkScope(responseEl.previousElementSibling);
      if (prev) return prev;
    }
    if (!fallbackRecent) return '';
    const turns = [...document.querySelectorAll(`${USER_SELECTOR}, ${RESPONSE_SELECTOR}`)];
    for (let i = turns.length - 1; i >= Math.max(0, turns.length - 6); i--) {
      const w = checkScope(turns[i]);
      if (w) return w;
    }
    return '';
  }
  let cachedConvWsSig = '';
  let cachedConvWsVal = '';
  function inferConversationWorkspace() {
    const turns = document.querySelectorAll(`${USER_SELECTOR}, ${RESPONSE_SELECTOR}`);
    const lastTurn = turns.length ? turns[turns.length - 1] : null;
    const wsRootCount = Object.keys(bridgeWorkspaceRoots || {}).length;
    const sig = `${currentConversationId}:${turns.length}:${lastTurn?.textContent?.length || 0}:${wsRootCount}`;
    if (sig === cachedConvWsSig) return cachedConvWsVal;
    let resolved = '';
    for (let i = turns.length - 1; i >= 0; i--) {
      const w = inferTurnWorkspace(turns[i], { fallbackRecent: false });
      if (w) { resolved = w; break; }
    }
    cachedConvWsSig = sig;
    cachedConvWsVal = resolved;
    return resolved;
  }
  function formatMediaBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  const responseExtraMediaMap = new WeakMap();
  const autoAttachedMediaIds = new Set();
  const collapsedMediaState = new Map();

  function readSavedMediaCollapsed(prefKey) {
    if (!prefKey) return false;
    if (collapsedMediaState.has(prefKey)) return Boolean(collapsedMediaState.get(prefKey));
    try {
      const v = sessionStorage.getItem('mcp_media_collapsed::' + prefKey);
      if (v === '1') {
        collapsedMediaState.set(prefKey, true);
        return true;
      }
      if (v === '0') {
        collapsedMediaState.set(prefKey, false);
        return false;
      }
    } catch {}
    return false;
  }

  function writeSavedMediaCollapsed(prefKey, collapsed) {
    if (!prefKey) return;
    const flag = Boolean(collapsed);
    collapsedMediaState.set(prefKey, flag);
    try {
      sessionStorage.setItem('mcp_media_collapsed::' + prefKey, flag ? '1' : '0');
    } catch {}
  }

  function refreshTurnMediaControlSummary(responseEl) {
    if (!responseEl) return;
    const bar = responseEl.querySelector('.mcp-media-turn-controls');
    if (!bar) return;
    const cards = [...responseEl.querySelectorAll('.mcp-inline-media-card')];
    const total = cards.length;
    const openCount = cards.filter((c) => !c.classList.contains('is-collapsed')).length;
    const labelEl = bar.querySelector('.mcp-media-turn-label');
    if (labelEl) {
      labelEl.textContent = `🖼️ Display Media (${openCount}/${total} open)`;
    }
  }

  function setMediaCardCollapsed(card, collapsed, persist = true) {
    if (!card) return;
    const next = Boolean(collapsed);
    card.classList.toggle('is-collapsed', next);
    card.setAttribute('data-mcp-collapsed', next ? '1' : '0');
    const btn = card.querySelector('.mcp-collapse-toggle-btn');
    if (btn) {
      btn.setAttribute('aria-expanded', next ? 'false' : 'true');
      btn.textContent = next ? '▸ Reveal' : '▾ Collapse';
      btn.title = next ? 'Reveal media preview' : 'Collapse media preview';
    }
    if (next) {
      for (const mediaNode of card.querySelectorAll('video, audio')) {
        try { mediaNode.pause?.(); } catch {}
      }
    }
    if (typeof card._mcpOnCollapseChange === 'function') {
      try { card._mcpOnCollapseChange(next); } catch {}
    }
    if (persist) {
      const prefKey = card.getAttribute('data-mcp-collapse-key') || card.getAttribute('data-studio-key') || card.getAttribute('data-media-key') || '';
      writeSavedMediaCollapsed(prefKey, next);
    }
    const resp = card.closest(RESPONSE_SELECTOR) || card.parentElement?.closest?.(RESPONSE_SELECTOR) || card.parentElement;
    if (resp) refreshTurnMediaControlSummary(resp);
  }

  function attachCollapsibleHeaderToCard(card, { prefKey = '', studioHeader = null, titleText = 'Media Preview' } = {}) {
    if (!card || card.querySelector('.mcp-collapse-toggle-btn')) return;
    if (prefKey) card.setAttribute('data-mcp-collapse-key', prefKey);
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'mcp-collapse-toggle-btn';
    toggleBtn.setAttribute('aria-expanded', 'true');
    toggleBtn.textContent = '▾ Collapse';
    toggleBtn.title = 'Collapse media preview';
    toggleBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      setMediaCardCollapsed(card, !card.classList.contains('is-collapsed'), true);
    });

    if (studioHeader) {
      const metaNode = studioHeader.querySelector('.mcp-studio-meta');
      const rightWrap = document.createElement('span');
      rightWrap.className = 'mcp-studio-header-right';
      if (metaNode) {
        metaNode.replaceWith(rightWrap);
        rightWrap.append(metaNode, toggleBtn);
      } else {
        rightWrap.appendChild(toggleBtn);
        studioHeader.appendChild(rightWrap);
      }
      card._mcpHeaderControlsHost = rightWrap;
      studioHeader.addEventListener('click', (ev) => {
        if (ev.target && ev.target.closest('button, a, input, select')) return;
        setMediaCardCollapsed(card, !card.classList.contains('is-collapsed'), true);
      });
    } else {
      const hdr = document.createElement('div');
      hdr.className = 'mcp-media-card-header';
      const ttl = document.createElement('span');
      ttl.className = 'mcp-media-card-title';
      ttl.textContent = titleText;
      const rightWrap = document.createElement('span');
      rightWrap.className = 'mcp-studio-header-right';
      rightWrap.appendChild(toggleBtn);
      card._mcpHeaderControlsHost = rightWrap;
      hdr.append(ttl, rightWrap);
      hdr.addEventListener('click', (ev) => {
        if (ev.target && ev.target.closest('button, a, input, select')) return;
        setMediaCardCollapsed(card, !card.classList.contains('is-collapsed'), true);
      });
      card.insertBefore(hdr, card.firstChild);
    }

    if (readSavedMediaCollapsed(prefKey)) {
      setMediaCardCollapsed(card, true, false);
    }
  }

  function deriveGuiOrigin() {
    try {
      const u = new URL(NUDGE_URL, location.origin);
      if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(u.origin)) {
        return u.origin;
      }
    } catch {}
    return 'http://127.0.0.1:8788';
  }

