  async function fetchNudgePayload(signal) {
    const params = [];
    if (lastHydratedMediaId && lastHydratedMediaId > 0) {
      params.push(`sinceMediaId=${lastHydratedMediaId}`);
      if (!isFixture && !config.hydrateInitialMedia) params.push('omitDataUri=1');
    } else if (!isFixture && !config.hydrateInitialMedia && !tabHasAnyLocalMediaReference()) {
      params.push('sinceMediaId=9007199254740991', 'omitDataUri=1');
    } else if (!isFixture && !config.hydrateInitialMedia) {
      params.push('omitDataUri=1');
    }
    if (!isFixture) {
      if (currentConversationId) params.push(`conv=${encodeURIComponent(currentConversationId)}`);
      params.push(`tab=${encodeURIComponent(instanceId)}`);
      params.push(`gen=${generating() ? '1' : '0'}`);
      const strictConns = detectConversationConnectorsStrict();
      if (strictConns.length) params.push(`conn=${encodeURIComponent(strictConns.join('+'))}`);
      if (location.origin === 'https://gemini.google.com') {
        params.push(`url=${encodeURIComponent(location.origin + location.pathname)}`);
      }
      const tWs = inferConversationWorkspace();
      if (tWs) params.push(`tabWs=${encodeURIComponent(tWs)}`);
      try {
        const acctEl = document.querySelector('a[aria-label*="Google Account:" i], button[aria-label*="Google Account:" i], img[alt*="Google Account:" i]');
        const acctRaw = acctEl ? (acctEl.getAttribute('aria-label') || acctEl.getAttribute('alt') || '') : '';
        const emailMatch = acctRaw.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
        const uMatch = location.pathname.match(/^\/u\/(\d+)\b/);
        const acctTag = emailMatch ? emailMatch[1] : (uMatch ? `Google /u/${uMatch[1]}` : '');
        if (acctTag) params.push(`acct=${encodeURIComponent(acctTag)}`);
        const cleanDocTitle = (document.title || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        if (cleanDocTitle) params.push(`title=${encodeURIComponent(cleanDocTitle)}`);
        const hasPendingAllow = Boolean(document.querySelector('button[aria-label*="Allow" i], button[data-test-id*="confirm" i]'));
        if (hasPendingAllow) params.push('allowWait=1');
      } catch {}
      if (Array.isArray(lastBridgeState?.runningJobIds)) {
        for (const rJid of lastBridgeState.runningJobIds) conversationMentionsJobId(rJid);
      }
      if (Array.isArray(lastBridgeState?.outbox)) {
        for (const ob of lastBridgeState.outbox) {
          if (ob?.jobReceipt?.jobId) conversationMentionsJobId(ob.jobReceipt.jobId);
        }
      }
      if (conversationOwnedJobIds.size > 0) {
        params.push(`jobs=${encodeURIComponent([...conversationOwnedJobIds].slice(-12).join(','))}`);
      }
    } else {
      if (currentConversationId) params.push(`conv=${encodeURIComponent(currentConversationId)}`);
      params.push(`tab=${encodeURIComponent(instanceId)}`);
      if (location.origin === 'https://gemini.google.com') {
        params.push(`url=${encodeURIComponent(location.origin + location.pathname)}`);
      }
    }
    const queryUrl = params.length
      ? `${NUDGE_URL}${NUDGE_URL.includes('?') ? '&' : '?'}${params.join('&')}`
      : NUDGE_URL;
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try {
        const extResult = await new Promise(resolve => {
          chrome.runtime.sendMessage({ type: 'MCP_POLL_NUDGE', url: queryUrl }, resp => resolve(resp || null));
        });
        if (extResult?.ok && extResult.data) return extResult.data;
      } catch {}
    }
    const res = await fetch(queryUrl, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal });
    if (!res.ok) return null;
    return await res.json();
  }

  function deriveAckUrl() {
    try {
      const u = new URL(NUDGE_URL, location.origin);
      u.search = '';
      if (u.pathname.endsWith('/nudge')) {
        u.pathname = u.pathname.slice(0, -6) + '/ack';
        return u.toString();
      }
    } catch {}
    return 'http://127.0.0.1:8788/api/autopilot/ack';
  }

  function deriveScheduleAckUrl() {
    try {
      const u = new URL(NUDGE_URL, location.origin);
      u.search = '';
      if (u.pathname.endsWith('/nudge')) {
        u.pathname = u.pathname.slice(0, -6) + '/schedule-ack';
        return u.toString();
      }
    } catch {}
    return 'http://127.0.0.1:8788/api/autopilot/schedule-ack';
  }

  const deliveredScheduleRunIds = new Set();

  async function ackRemoteSchedule(payload) {
    const ackUrl = deriveScheduleAckUrl();
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try {
        const extAck = await new Promise(resolve => {
          chrome.runtime.sendMessage({ type: 'MCP_ACK_SCHEDULE', url: ackUrl, payload }, resp => resolve(resp || null));
        });
        if (extAck && extAck.ok) return extAck;
      } catch {}
    }
    try {
      const res = await fetch(ackUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {})
      });
      if (res.ok) return await res.json();
    } catch {}
    return { ok: false, leased: false };
  }

  function canAcceptScheduledRun(run) {
    if (!run || typeof run !== 'object' || !run.runId) return false;
    if (deliveredScheduleRunIds.has(run.runId)) return false;
    if (!isEstablishedConversationTab()) return false;
    const targetConv = String(run.targetConversationId || '').trim();
    if (targetConv) {
      return currentConversationId === targetConv;
    }
    if (!isFixture) {
      if (!chatUsesMcp()) return false;
      const targetWs = String(run.workspace || '').trim().toLowerCase();
      const convWs = String(inferConversationWorkspace() || '').trim().toLowerCase();
      if (convWs && targetWs && targetWs !== 'mcp' && targetWs !== 'custom' && convWs !== targetWs) {
        return false;
      }
      if (targetWs && targetWs !== 'mcp' && targetWs !== 'custom' && (!convWs || convWs !== targetWs)) {
        return false;
      }
    }
    return true;
  }

  async function deliverDueScheduledRuns(data) {
    const list = Array.isArray(data?.dueSchedules) ? data.dueSchedules : [];
    if (!list.length || pending || generating() || !isEstablishedConversationTab()) return false;
    const ed = findPromptEditor();
    if (composerBusyWithUser(ed)) {
      return false;
    }
    for (const run of list) {
      if (!canAcceptScheduledRun(run)) continue;
      if (!active() && run.wakePausedAutopilot === false) continue;
      const lease = await ackRemoteSchedule({
        action: 'lease',
        runId: run.runId,
        conversationId: currentConversationId || '',
        tabId: instanceId,
        leaseMs: 60000
      });
      if (!lease || !lease.leased) continue;
      let sent = false;
      try {
        const connectors = Array.isArray(run.connectors) && run.connectors.length
          ? run.connectors
          : (data?.serverName ? [data.serverName] : null);
        sent = await forceProceed(
          `Scheduled task: ${run.title || run.scheduleId} (#${run.seq}/${run.maxRuns})`,
          run.prompt || 'Proceed',
          connectors,
          { automated: true, allowResumePaused: run.wakePausedAutopilot !== false }
        );
      } finally {
        if (sent) {
          deliveredScheduleRunIds.add(run.runId);
          if (deliveredScheduleRunIds.size > 128) {
            deliveredScheduleRunIds.delete(deliveredScheduleRunIds.values().next().value);
          }
          await ackRemoteSchedule({
            action: 'complete',
            runId: run.runId,
            conversationId: currentConversationId || '',
            tabId: instanceId
          });
        } else {
          await ackRemoteSchedule({
            action: 'release',
            runId: run.runId,
            conversationId: currentConversationId || '',
            tabId: instanceId,
            error: 'deferred_until_editor_ready'
          });
        }
      }
      if (sent) return true;
    }
    return false;
  }

  async function claimRemoteNudge(nudgeId, deliveryId = '') {
    const ackUrl = deriveAckUrl();
    const payload = {
      nudgeId: Number(nudgeId) || 0,
      ...(deliveryId ? { deliveryId: String(deliveryId) } : {}),
      conversationId: currentConversationId || '',
      tabId: instanceId
    };
    if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      try {
        const extAck = await new Promise(resolve => {
          chrome.runtime.sendMessage({ type: 'MCP_ACK_NUDGE', url: ackUrl, payload }, resp => resolve(resp || null));
        });
        if (extAck && typeof extAck.claimed === 'boolean' && extAck.ok) return extAck.claimed;
      } catch {}
    }
    try {
      const res = await fetch(ackUrl, {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const json = await res.json();
        if (json && typeof json.claimed === 'boolean') return json.claimed;
      }
    } catch {}
    return true;
  }

  function nudgeConnectorMatchesConversation(data) {
    if (isFixture) return true;
    const targetConn = canonicalConnectorLabel(data?.targetConnector || data?.serverName || '');
    if (!targetConn) return true;
    const strictConns = detectConversationConnectorsStrict();
    if (!strictConns.length) return false;
    return strictConns.some(c => c.toLowerCase() === targetConn.toLowerCase());
  }

  function canAcceptRemoteNudge(data) {
    if (!data || typeof data !== 'object') return false;
    if (isFixture && config.enableRemoteNudge === true) return true;
    if (!isEstablishedConversationTab()) return false;
    const myClaimer = currentConversationId;
    if (data.claimedBy && data.claimedBy !== myClaimer) return false;
    if (!nudgeConnectorMatchesConversation(data)) return false;

    const reasonStr = String(data.reason || '');
    const isJobOrErrorNudge = Boolean(data.jobReceipt) || /^(?:native|background)\s+job\b|\b(?:failed|error|watchdog|crash|exception|timeout)\b/i.test(reasonStr);
    const lastResp = latestResponse();
    if (isJobOrErrorNudge && lastResp && responseIndicatesDisconnectedMcp(lastResp)) return false;

    const targetConv = String(data.targetConversationId || data.jobReceipt?.originConvId || '').trim();
    const convVerified = Boolean(data.originConvVerified || data.jobReceipt?.originConvVerified);
    if (targetConv && targetConv !== currentConversationId) {
      return false;
    }

    const jobId = String(data.jobReceipt?.jobId || '').trim();
    if (jobId) {
      if (conversationMentionsJobId(jobId)) return true;
      if (convVerified && targetConv && currentConversationId && currentConversationId !== 'root' && targetConv === currentConversationId) {
        return true;
      }
      return false;
    }

    const targetWs = String(data.targetWorkspace || data.jobReceipt?.workspace || '').trim();
    const convWs = inferConversationWorkspace();
    if (convWs && targetWs && convWs.toLowerCase() !== targetWs.toLowerCase()) {
      return false;
    }

    if (isJobOrErrorNudge) {
      if (convVerified && targetConv && currentConversationId && currentConversationId !== 'root' && targetConv === currentConversationId) {
        return true;
      }
      if (!conversationHasMcpToolExecution()) return false;
      if (targetWs && targetWs.toLowerCase() !== 'mcp' && targetWs.toLowerCase() !== 'custom') {
        return Boolean(convWs && convWs.toLowerCase() === targetWs.toLowerCase());
      }
      return Boolean(targetConv && currentConversationId && currentConversationId !== 'root' && targetConv === currentConversationId);
    }

    if (targetWs && targetWs.toLowerCase() !== 'mcp' && targetWs.toLowerCase() !== 'custom' && !convVerified) {
      if (!convWs || convWs.toLowerCase() !== targetWs.toLowerCase()) return false;
    }
    return true;
  }

  function tabOwnsRunningBridgeWork(data) {
    if (!data || (!data.hasRunningJobs && !(Number(data.inFlight) > 0))) return false;
    if (isFixture) return Boolean(data.hasRunningJobs || Number(data.inFlight) > 0);
    if (!isEstablishedConversationTab()) return false;
    if (!nudgeConnectorMatchesConversation(data)) return false;
    const lastResp = latestResponse();
    if (lastResp && responseIndicatesDisconnectedMcp(lastResp)) return false;
    const jobIds = Array.isArray(data.runningJobIds) ? data.runningJobIds : [];
    if (jobIds.some(jid => conversationMentionsJobId(jid))) return true;
    if (jobIds.length > 0 && Number(data.inFlight || 0) === 0) return false;
    if (!conversationHasMcpToolExecution()) return false;
    const convWs = inferConversationWorkspace();
    const jobWorkspaces = Array.isArray(data.runningJobWorkspaces) ? data.runningJobWorkspaces : [];
    if (convWs && jobWorkspaces.length > 0 && !jobWorkspaces.some(w => String(w).toLowerCase() === convWs.toLowerCase())) {
      return false;
    }
    const jobConvs = Array.isArray(data.runningJobConvIds) ? data.runningJobConvIds : [];
    if (currentConversationId && currentConversationId !== 'root' && jobConvs.includes(currentConversationId)) return true;
    if (jobConvs.length > 0 && currentConversationId && currentConversationId !== 'root' && !jobConvs.includes(currentConversationId)) {
      return false;
    }
    if (convWs && jobWorkspaces.length > 0) {
      return jobWorkspaces.some(w => String(w).toLowerCase() === convWs.toLowerCase());
    }
    return false;
  }

  function applyRecentMediaFromBridge(recentMedia, opts = {}) {
    const fromPoll = Boolean(opts && opts.fromPoll);
    if (opts?.bridgeData) {
      if (typeof opts.bridgeData.activeWorkspace === 'string') bridgeActiveWorkspace = opts.bridgeData.activeWorkspace;
      if (opts.bridgeData.workspaceRoots && typeof opts.bridgeData.workspaceRoots === 'object') {
        bridgeWorkspaceRoots = opts.bridgeData.workspaceRoots;
      }
    }
    if (!Array.isArray(recentMedia)) return;
    if (!recentMedia.length) {
      if (lastHydratedMediaId === null) lastHydratedMediaId = 0;
      return;
    }
    if (fromPoll && !isFixture && lastHydratedMediaId !== null && recentMedia.every(m => (Number(m?.id) || 0) <= lastHydratedMediaId && !m?.dataUri)) {
      return;
    }
    const lastResp = latestResponse();
    const lastRespWs = lastResp ? inferTurnWorkspace(lastResp) : '';
    const domTxtSnap = fromPoll ? (document.body?.textContent || '') : '';
    const hasMediaDomNodes = fromPoll ? Boolean(document.querySelector('.mcp-inline-media-card, img:not([data-mcp-icon-patched]), video, audio, a[href*="/media/"], a[href^="sandbox:"], a[href^="file:"]')) : true;
    const domMayNeedItem = (cleanPath, baseName) => {
      if (!fromPoll || isFixture) return true;
      if (baseName && domTxtSnap.includes(baseName)) return true;
      if (cleanPath && domTxtSnap.includes(cleanPath)) return true;
      if (!hasMediaDomNodes) return false;
      for (const el of document.querySelectorAll('img:not([data-mcp-icon-patched]), video, audio, a[href], .mcp-inline-media-card')) {
        const ref = (el.getAttribute('data-media-key') || el.getAttribute('data-media-raw-src') || el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('alt') || '');
        if ((baseName && ref.includes(baseName)) || (cleanPath && ref.includes(baseName ? baseName : cleanPath))) return true;
      }
      return false;
    };
    const freshForAutoAttach = [];
    for (const item of recentMedia) {
      if (!item) continue;
      const rawTarget = isFixture ? (item.url || item.localUrl || '') : (item.localUrl || item.url || '');
      const clean = normalizeMediaUrl(rawTarget);
      const cleanPublic = item.url ? item.url.trim().replace(/[),.;\]>\x60'"]+$/, '') : '';
      const cleanPath = typeof item.path === 'string' ? item.path.replaceAll('\\', '/').replace(/^\/+/, '') : '';
      const baseName = item.fileName || (cleanPath ? cleanPath.split('/').pop() : '');
      const itemWs = (typeof item.workspace === 'string' && item.workspace.trim()) || extractWsFromUrl(clean) || extractWsFromUrl(cleanPublic) || '';
      const mKey = canonicalMediaKey(clean || cleanPublic);
      const prevMeta = mKey ? mediaMetaCache.get(mKey) : null;
      const incomingItemRank = inferMediaQualityRank(clean || cleanPublic, item);
      const itemMeta = {
        previewCompressed: Boolean(item.previewCompressed),
        mediaQuality: item.mediaQuality || (item.previewCompressed ? 'preview' : 'full'),
        imageQualityRank: incomingItemRank,
        originalSize: Number(item.originalSize || item.size || 0),
        previewSize: Number(item.previewSize || 0),
        width: Number(item.width || 0),
        height: Number(item.height || 0),
        originalWidth: Number(item.originalWidth || 0),
        originalHeight: Number(item.originalHeight || 0),
        workspace: itemWs
      };
      const keepHigherQuality = Boolean((prevMeta?.fullStreamHydrated || prevMeta?.fullImageHydrated || (prevMeta?.imageQualityRank || 0) > incomingItemRank) && item.previewCompressed);
      if (mKey && !keepHigherQuality) {
        mediaMetaCache.set(mKey, { ...(prevMeta || {}), ...itemMeta });
      }
      const shouldKeepDataUri = domMayNeedItem(cleanPath, baseName);
      const existingFullUri = keepHigherQuality ? (getCachedDataUri(clean) || (mKey ? mediaDataUriCache.get(mKey) : null) || (cleanPublic ? getCachedDataUri(cleanPublic) : null)) : null;
      const cachedDataUri = existingFullUri
        || (shouldKeepDataUri && typeof item.dataUri === 'string' && item.dataUri.startsWith('data:')
          ? item.dataUri
          : (getCachedDataUri(clean) || (cleanPublic ? getCachedDataUri(cleanPublic) : null) || null));
      if (cachedDataUri && !keepHigherQuality && shouldKeepDataUri) {
        if (clean) setCachedDataUri(clean, cachedDataUri);
        if (cleanPublic) setCachedDataUri(cleanPublic, cachedDataUri);
        applyHydratedDataUriToDom(null, clean || cleanPublic, cachedDataUri, itemMeta);
      }
      if (clean && cleanPath) {
        const cacheEntry = {
          url: clean,
          dataUri: shouldKeepDataUri ? cachedDataUri : null,
          fileName: baseName,
          workspace: itemWs,
          previewCompressed: keepHigherQuality ? false : Boolean(item.previewCompressed),
          mediaQuality: keepHigherQuality ? (prevMeta?.mediaQuality || 'full') : itemMeta.mediaQuality
        };
        if (itemWs) setMediaPathCacheBounded(`${itemWs}:${cleanPath}`, cacheEntry);
        const prevUnqual = mediaByPathCache.get(cleanPath);
        if (!prevUnqual || !prevUnqual.workspace || prevUnqual.workspace === itemWs || itemWs === bridgeActiveWorkspace) {
          setMediaPathCacheBounded(cleanPath, cacheEntry);
        }
      }
      const itemTs = Number(item.timestamp) || 0;
      const itemId = Number(item.id) || 0;
      if (!fromPoll && chatUsesMcp()) {
        const wsCompatible = !lastRespWs || !itemWs || lastRespWs === itemWs;
        if (wsCompatible && (isFixture || (!autoAttachedMediaIds.has(itemId) && (!itemTs || itemTs >= bootWallMs - 30000)))) {
          freshForAutoAttach.push(item);
        }
      }
    }
    const maxId = Math.max(0, ...recentMedia.map(m => Number(m?.id) || 0));
    lastHydratedMediaId = Math.max(lastHydratedMediaId ?? 0, maxId);
    if (lastResp && freshForAutoAttach.length) {
      for (const m of freshForAutoAttach) {
        if (m?.id) autoAttachedMediaIds.add(Number(m.id));
      }
      hydrateMediaInResponse(lastResp, freshForAutoAttach);
    }
    if (!isFixture && chatUsesMcp()) {
      hydrateAllResponses([]);
    }
  }

  const handledNudgeIds = new Set();
  const jobDrawerExpandGraceMap = new Map();
  let handledNudgeConvId = currentConversationId;

  async function pollRemoteNudge(mediaOnly = false) {
    if (isExtensionContextDead()) { try { iconObserver.disconnect(); } catch {} stop('Extension reloaded', false); return; }
    syncConversationContextOnUrlChange();
    if (handledNudgeConvId !== currentConversationId) {
      handledNudgeConvId = currentConversationId;
      handledNudgeIds.clear();
    }
    if (config.enableRemoteNudge === false || (isFixture && config.enableRemoteNudge !== true) || nudgeInFlight) return;
    if (isFixture && (!active() || pending || !chatUsesMcp())) return;
    const minPollGapMs = (!isFixture && document.visibilityState === 'hidden' && (!active() || !chatUsesMcp())) ? 15000 : 2500;
    if (performance.now() - lastNudgeCheckAt < minPollGapMs) return;
    lastNudgeCheckAt = performance.now();
    nudgeInFlight = true;
    const abortCtrl = new AbortController();
    const fetchTimer = setTimeout(() => abortCtrl.abort(), 2500);
    try {
      const data = await fetchNudgePayload(abortCtrl.signal);
      if (!data) return;
      if (data?.streamId && lastStreamId && data.streamId !== lastStreamId) {
        lastNudgeId = 0;
        handledNudgeIds.clear();
        lastHydratedMediaId = 0;
        autoAttachedMediaIds.clear();
      }
      if (data?.streamId) lastStreamId = data.streamId;
      applyRecentMediaFromBridge(data?.recentMedia, { fromPoll: true, bridgeData: data });
      lastBridgeState = data;
      const maxServerSeq = computeMaxBridgeNudgeSeq(data);
      if (lastNudgeId === null) {
        lastNudgeId = maxServerSeq;
        if (active() && !pending && !generating()) updateBadge();
        return;
      }
      if (active() && !pending && !generating()) updateBadge();
      if (mediaOnly || pending || !isEstablishedConversationTab()) return;
      const allowScheduleWake = isFixture ? config.enableRemoteNudge === true : config.enableRemoteNudge !== false;
      if (allowScheduleWake && Array.isArray(data?.dueSchedules) && data.dueSchedules.length > 0) {
        const deliveredSched = await deliverDueScheduledRuns(data);
        if (deliveredSched) return;
      }
      if (!active() || !chatUsesMcp()) return;
      const nowRunningForTab = tabOwnsRunningBridgeWork(data);
      wasRunningJobs = nowRunningForTab;
      if (nowRunningForTab) {
        lastDomProgressAt = Date.now();
        if (data?.hasRunningJobs) updateBadge('⏳ PC Job Running…');
        return;
      }
      const id = Number(data?.nudgeId ?? data?.seq) || 0;
      if (data?.deliveryStatus === 'completed' || data?.deliveryStatus === 'expired') return;
      if (generating() || id <= lastNudgeId || handledNudgeIds.has(id)) return;
      if (data?.requestedAt && (Date.now() - Number(data.requestedAt)) > 15 * 60 * 1000) {
        handledNudgeIds.add(id);
        return;
      }
      if (!isFixture && data?.requestedAt && Number(data.requestedAt) < (conversationEnteredWallMs - 2000) && !conversationMentionsJobId(data?.jobReceipt?.jobId)) {
        handledNudgeIds.add(id);
        return;
      }
      const isLegacyShortBgPrompt = !data?.jobReceipt && typeof data?.prompt === 'string' && /Background job .* finished with status/i.test(data.prompt);
      const allowRemoteWakeup = isFixture ? config.enableRemoteNudge === true : config.enableRemoteNudge !== false;
      if (!isLegacyShortBgPrompt && allowRemoteWakeup) {
        if (!canAcceptRemoteNudge(data)) {
          if (revealCollapsedToolDrawersForJobCheck(data)) {
            jobDrawerExpandGraceMap.set(id, Date.now() + 3500);
            return;
          }
          const graceUntil = jobDrawerExpandGraceMap.get(id) || 0;
          if (graceUntil > Date.now()) {
            return;
          }
          jobDrawerExpandGraceMap.delete(id);
          handledNudgeIds.add(id);
          if (handledNudgeIds.size > 64) handledNudgeIds.delete(handledNudgeIds.values().next().value);
          return;
        }
        jobDrawerExpandGraceMap.delete(id);
        if (composerBusyWithUser(findPromptEditor())) {
          return;
        }
        const wonClaim = await claimRemoteNudge(id, data?.deliveryId || '');
        if (!wonClaim) {
          handledNudgeIds.add(id);
          return;
        }
        const preferredConn = data?.targetConnector || data?.serverName || null;
        const sent = await forceProceed(
          data?.reason || 'Dashboard remote nudge',
          data?.prompt || 'Proceed',
          isFixture ? null : preferredConn,
          { automated: !isFixture }
        );
        if (sent) {
          handledNudgeIds.add(id);
          if (handledNudgeIds.size > 64) handledNudgeIds.delete(handledNudgeIds.values().next().value);
        }
      } else {
        handledNudgeIds.add(id);
      }
    } catch {} finally {
      clearTimeout(fetchTimer);
      nudgeInFlight = false;
    }
  }

  function recoverStalledCheckpoint() {
    if (pending || !active() || !generating() || !lastBridgeState?.activeFollowUp) return false;
    if (!isFixture) {
      if (!nudgeConnectorMatchesConversation(lastBridgeState)) return false;
      if (!conversationHasMcpToolExecution()) return false;
      const lastR = latestResponse();
      if (lastR && responseIndicatesDisconnectedMcp(lastR)) return false;
      const toolConv = String(lastBridgeState.lastToolConvId || '').trim();
      if (toolConv && currentConversationId && currentConversationId !== 'root' && toolConv !== currentConversationId) {
        return false;
      }
      const convWs = inferConversationWorkspace();
      const fuWs = String(lastBridgeState.activeFollowUp?.workspace || lastBridgeState.lastToolWorkspace || '').trim();
      if (convWs && fuWs && convWs.toLowerCase() !== fuWs.toLowerCase()) {
        return false;
      }
      if (!toolConv && fuWs && fuWs !== 'mcp' && fuWs !== 'custom' && (!convWs || convWs.toLowerCase() !== fuWs.toLowerCase())) {
        return false;
      }
    }
    if (tabOwnsRunningBridgeWork(lastBridgeState)) return false;
    const lastCompleted = Number(lastBridgeState.lastToolCompletedAt) || 0;
    const serverNow = Number(lastBridgeState.serverNow) || Date.now();
    if (!lastCompleted || lastCompleted < bootWallMs) return false;
    const sinceToolDoneMs = Math.max(0, serverNow - lastCompleted);
    if (sinceToolDoneMs < 8000 || sinceToolDoneMs > 300000) return false;

    const lastResp = latestResponse();
    const currText = lastResp ? responseProgressSignature(lastResp) : '';
    if (currText !== lastObservedRespText) {
      lastObservedRespText = currText;
      lastDomProgressAt = Date.now();
      return false;
    }
    const nowPerf = Date.now();
    const domQuietMs = nowPerf - lastDomProgressAt;
    if (domQuietMs < 8000) return false;
    if (lastResp && completed(lastResp) && !generating()) return false;
    if (findAllowTarget()) return false;

    // Stage 1 (8s+ quiet after tool completion while turn is incomplete): force-expand collapsed tool drawers
    if (nowPerf - lastStallSyncAt >= 5000) {
      lastStallSyncAt = nowPerf;
      expandCollapsedToolDrawers(true);
      updateBadge('🔍 Waking hidden checkpoint…');
    }

    // Stage 2 (45s+ quiet after tool completion while turn is incomplete): auto-reload when opted in
    if (sinceToolDoneMs >= 45000 && domQuietMs >= 45000 && !isFixture) {
      if (config.allowAutoReload === true) {
        try {
          const lastReload = Number(sessionStorage.getItem('_gemini_autopilot_reload_ts') || 0);
          if (Date.now() - lastReload > 60000) {
            sessionStorage.setItem('_gemini_autopilot_reload_ts', String(Date.now()));
            updateBadge('🔄 Auto-refreshing stalled UI checkpoint…');
            location.reload();
            return true;
          }
        } catch {}
      }
    }
    return false;
  }


  // === AUTO-SAVE CLOUD GENERATED IMAGES TO LOCAL PC ===
  const autoSavedCloudImgNodes = new WeakSet();
  const autoSavedCloudImgUrls = new Set();

