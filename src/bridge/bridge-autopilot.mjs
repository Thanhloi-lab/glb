import fsSync from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function createBridgeAutopilotSubsystem({
  now,
  getServerName,
  publish,
  pruneAutopilotTabs,
  autopilotTabs,
  nativeJobs,
  liveNativeJobs,
  getFollowUps,
  nativeProcesses,
  tasks,
  getActiveWorkspace,
  recentMedia,
  getPeerWorkspaceRoots,
  getWorkspaces,
  installation,
  scheduler,
  getBrowserCleanseState,
  streamId,
  getTelemetrySnap,
  registryRoot = ''
}) {
  const queueFile = registryRoot ? path.join(registryRoot, '.agents', 'autopilot-queue.json') : '';
  let autopilotNudge = { ok: true, seq: 0, nudgeId: 0, requestedAt: 0, reason: '', prompt: 'Proceed' };
  const autopilotOutbox = [];

  function loadDurableQueue() {
    if (!queueFile) return;
    try {
      if (!fsSync.existsSync(queueFile)) return;
      const parsed = JSON.parse(fsSync.readFileSync(queueFile, 'utf8'));
      const savedSeq = Number(parsed?.latestSeq || 0);
      if (Number.isSafeInteger(savedSeq) && savedSeq > autopilotNudge.seq) {
        autopilotNudge.seq = savedSeq;
      }
      if (Array.isArray(parsed?.items)) {
        for (const it of parsed.items.slice(-32)) {
          if (!it || typeof it !== 'object' || !Number.isSafeInteger(Number(it.nudgeId))) continue;
          autopilotOutbox.push(it);
        }
        const latestActive = [...autopilotOutbox].reverse().find((it) => it.deliveryStatus !== 'completed' && it.deliveryStatus !== 'expired');
        if (latestActive) autopilotNudge = latestActive;
      }
    } catch {}
  }

  function persistDurableQueue() {
    if (!queueFile) return;
    try {
      const dir = path.dirname(queueFile);
      fsSync.mkdirSync(dir, { recursive: true });
      const tmp = `${queueFile}.${process.pid}.${Date.now()}.tmp`;
      const payload = JSON.stringify({
        version: 1,
        updatedAt: now(),
        latestSeq: autopilotNudge.seq,
        items: autopilotOutbox.slice(-32)
      }, null, 2) + '\n';
      fsSync.writeFileSync(tmp, payload, 'utf8');
      try {
        fsSync.renameSync(tmp, queueFile);
      } catch {
        fsSync.writeFileSync(queueFile, payload, 'utf8');
        try { fsSync.rmSync(tmp, { force: true }); } catch {}
      }
    } catch {}
  }

  loadDurableQueue();

  function nudgeAutopilot({ reason = 'Dashboard force proceed', prompt = 'Proceed', jobReceipt = null, workspace = '', conversationId = '', originConvVerified = false, targetConnector = '', deliveryId = '' } = {}) {
    const serverName = getServerName();
    if (typeof reason !== 'string' || reason.length > 500) throw Error('Invalid nudge reason');
    if (prompt !== undefined && (typeof prompt !== 'string' || prompt.length > 8000)) throw Error('Invalid nudge prompt');
    const cleanDeliveryId = typeof deliveryId === 'string' && deliveryId.trim() ? deliveryId.trim().slice(0, 128) : '';
    if (cleanDeliveryId) {
      const existing = autopilotOutbox.find((n) => n.deliveryId === cleanDeliveryId && n.deliveryStatus !== 'expired');
      if (existing) {
        return { ...existing, deduplicated: true };
      }
    }
    const cleanPrompt = (typeof prompt === 'string' && prompt.trim()) ? prompt.trim() : 'Proceed';
    const nextSeq = Math.max(autopilotNudge.seq, ...autopilotOutbox.map((n) => Number(n.seq || 0))) + 1;
    const targetWs = (typeof workspace === 'string' && workspace.trim()) ? workspace.trim() : (typeof jobReceipt?.workspace === 'string' ? jobReceipt.workspace.trim() : '');
    const targetConv = (typeof conversationId === 'string' && conversationId.trim()) ? conversationId.trim() : (typeof jobReceipt?.originConvId === 'string' ? jobReceipt.originConvId.trim() : '');
    const isConvVerified = Boolean(targetConv && (originConvVerified || jobReceipt?.originConvVerified));
    const targetConn = (typeof targetConnector === 'string' && targetConnector.trim()) ? targetConnector.trim() : serverName;
    const item = {
      ok: true,
      seq: nextSeq,
      nudgeId: nextSeq,
      deliveryId: cleanDeliveryId || `dlv-${randomUUID().slice(0, 12)}`,
      deliveryStatus: 'queued',
      requestedAt: now(),
      reason: reason.trim() || 'Dashboard force proceed',
      prompt: cleanPrompt,
      serverName,
      targetConnector: targetConn,
      ...(targetWs ? { targetWorkspace: targetWs } : {}),
      ...(targetConv ? { targetConversationId: targetConv } : {}),
      ...(isConvVerified ? { originConvVerified: true } : {}),
      claimedBy: null,
      claimedAt: 0,
      completedAt: 0,
      resultSummary: '',
      ...(jobReceipt ? { jobReceipt } : {})
    };
    autopilotNudge = item;
    autopilotOutbox.push(item);
    while (autopilotOutbox.length > 32) autopilotOutbox.shift();
    persistDurableQueue();
    publish('autopilot_nudged', {
      summary: `Auto-Pilot remote nudge #${autopilotNudge.seq}: ${autopilotNudge.reason}`,
      seq: autopilotNudge.seq,
      nudgeId: autopilotNudge.nudgeId,
      deliveryId: item.deliveryId,
      prompt: cleanPrompt.slice(0, 240),
      serverName,
      targetWorkspace: targetWs || null,
      targetConversationId: targetConv || null
    });
    return { ...autopilotNudge };
  }

  function ackAutopilotNudge({ nudgeId, deliveryId = '', conversationId = '', tabId = '' } = {}) {
    const id = Number(nudgeId) || 0;
    const dlv = typeof deliveryId === 'string' ? deliveryId.trim() : '';
    if (id <= 0 && !dlv) return { ok: false, claimed: false, reason: 'invalid_nudge_id' };
    const item = (dlv ? autopilotOutbox.find((n) => n.deliveryId === dlv) : null)
      || autopilotOutbox.find((n) => n.nudgeId === id)
      || (autopilotNudge.nudgeId === id ? autopilotNudge : null);
    if (!item) return { ok: false, claimed: false, reason: 'not_found' };
    if (item.deliveryStatus === 'completed' || item.deliveryStatus === 'expired') {
      return { ok: true, claimed: false, reason: `already_${item.deliveryStatus}`, nudgeId: item.nudgeId, deliveryId: item.deliveryId };
    }
    const convClean = typeof conversationId === 'string' ? conversationId.trim().slice(0, 128) : '';
    const tabClean = typeof tabId === 'string' ? tabId.trim().slice(0, 128) : '';
    const claimer = (convClean && convClean !== 'root') ? convClean : (tabClean || 'anon');
    if (item.targetConversationId && (!convClean || convClean === 'root' || item.targetConversationId !== convClean)) {
      return { ok: true, claimed: false, reason: 'wrong_conversation', targetConversationId: item.targetConversationId };
    }
    if (item.claimedBy && item.claimedBy !== claimer) {
      return { ok: true, claimed: false, reason: 'already_claimed', claimedBy: item.claimedBy };
    }
    item.claimedBy = claimer;
    item.claimedAt = now();
    item.deliveryStatus = 'claimed';
    persistDurableQueue();
    return { ok: true, claimed: true, nudgeId: item.nudgeId, deliveryId: item.deliveryId, deliveryStatus: item.deliveryStatus, claimedBy: claimer };
  }

  function completeAutopilotNudge({ nudgeId, deliveryId = '', resultSummary = '', ok = true } = {}) {
    const id = Number(nudgeId) || 0;
    const dlv = typeof deliveryId === 'string' ? deliveryId.trim() : '';
    if (id <= 0 && !dlv) return { ok: false, reason: 'invalid_nudge_id' };
    const item = (dlv ? autopilotOutbox.find((n) => n.deliveryId === dlv) : null)
      || autopilotOutbox.find((n) => n.nudgeId === id)
      || (autopilotNudge.nudgeId === id ? autopilotNudge : null);
    if (!item) return { ok: false, reason: 'not_found' };
    item.deliveryStatus = 'completed';
    item.completedAt = now();
    item.completedOk = Boolean(ok);
    item.resultSummary = String(resultSummary || '').trim().slice(0, 1000);
    if (autopilotNudge === item || autopilotNudge.nudgeId === item.nudgeId) {
      const nextActive = [...autopilotOutbox].reverse().find((it) => it.deliveryStatus !== 'completed' && it.deliveryStatus !== 'expired');
      autopilotNudge = nextActive || {
        ok: true,
        seq: Math.max(Number(autopilotNudge.seq || 0), Number(item.seq || 0)),
        nudgeId: 0,
        requestedAt: 0,
        reason: '',
        prompt: 'Proceed'
      };
    }
    persistDurableQueue();
    publish('autopilot_delivery_completed', {
      nudgeId: item.nudgeId,
      deliveryId: item.deliveryId,
      workspace: item.targetWorkspace || null,
      ok: item.completedOk,
      summary: item.resultSummary.slice(0, 240)
    });
    return { ok: true, nudgeId: item.nudgeId, deliveryId: item.deliveryId, deliveryStatus: item.deliveryStatus, completedAt: item.completedAt };
  }

  function getAutopilotQueueStatus({ workspace = '', status = '', limit = 20 } = {}) {
    const wsNorm = String(workspace || '').trim().toLowerCase();
    const statusNorm = String(status || '').trim().toLowerCase();
    const safeLimit = Math.min(32, Math.max(1, Number(limit) || 20));
    const filtered = autopilotOutbox.filter((n) => {
      if (wsNorm && String(n.targetWorkspace || '').toLowerCase() !== wsNorm) return false;
      if (statusNorm && String(n.deliveryStatus || 'queued').toLowerCase() !== statusNorm) return false;
      return true;
    });
    const counts = { queued: 0, claimed: 0, completed: 0, expired: 0 };
    for (const n of autopilotOutbox) {
      const s = n.deliveryStatus || (n.claimedBy ? 'claimed' : 'queued');
      if (counts[s] !== undefined) counts[s]++;
    }
    return {
      ok: true,
      latestSeq: autopilotNudge.seq,
      counts,
      items: filtered.slice(-safeLimit)
    };
  }

  function getAutopilotNudge({ sinceMediaId = 0, workspace = '', localOnly = false, omitDataUri = false, convId = '', tabId = '', generating = false, connectors = '', tabWs = '', tabUrl = '', ownedJobs = '', account = '', title = '', allowWait = false, allowClicks = 0, chromeTabId = null, chromeWinId = null, placement = '' } = {}) {
    const serverName = getServerName();
    const activeWorkspace = getActiveWorkspace();
    const workspaces = getWorkspaces();
    const cleanConv = String(convId || '').trim().slice(0, 128);
    const cleanTabId = String(tabId || '').trim().slice(0, 128);
    const cleanTabWs = String(tabWs || workspace || '').trim().slice(0, 64);
    const cleanConnsStr = String(connectors || '').trim().slice(0, 128);
    const cleanConnList = cleanConnsStr ? cleanConnsStr.split(/[+,;|]/).map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
    const cleanOwnedJobs = (typeof ownedJobs === 'string' && ownedJobs) ? ownedJobs.split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{8,64}$/i.test(s)).slice(0, 24) : [];
    if (!localOnly && (cleanConv || cleanTabId)) {
      pruneAutopilotTabs();
      const key = String(cleanTabId || cleanConv).slice(0, 128);
      const prevTab = autopilotTabs.get(key);
      const cleanTabUrl = (typeof tabUrl === 'string' && /^https:\/\/gemini\.google\.com\//i.test(tabUrl.trim())) ? tabUrl.trim().slice(0, 260) : (prevTab?.tabUrl || '');
      const cleanAccount = String(account || '').trim().slice(0, 96) || (prevTab?.account || '');
      const cleanTitle = String(title || '').trim().slice(0, 120) || (prevTab?.title || '');
      const cleanPlacement = String(placement || '').trim().slice(0, 32) || (prevTab?.placement || 'main_screen');
      autopilotTabs.set(key, {
        convId: cleanConv,
        tabId: cleanTabId,
        workspace: cleanTabWs,
        generating: Boolean(generating),
        connectors: cleanConnsStr,
        tabUrl: cleanTabUrl,
        account: cleanAccount,
        title: cleanTitle,
        allowWait: Boolean(allowWait),
        allowClicks: Math.max(Number(prevTab?.allowClicks || 0), Number(allowClicks || 0)),
        chromeTabId: Number.isFinite(Number(chromeTabId)) && Number(chromeTabId) > 0 ? Number(chromeTabId) : (prevTab?.chromeTabId || null),
        chromeWinId: Number.isFinite(Number(chromeWinId)) && Number(chromeWinId) > 0 ? Number(chromeWinId) : (prevTab?.chromeWinId || null),
        placement: cleanPlacement,
        seenAt: now()
      });
      if (cleanConv && cleanConv !== 'root' && cleanOwnedJobs.length) {
        for (const rawJid of cleanOwnedJobs) {
          const jLow = rawJid.toLowerCase();
          for (const jb of nativeJobs.values()) {
            if (jb.jobId.toLowerCase() === jLow || (jLow.length === 8 && jb.jobId.toLowerCase().startsWith(jLow + '-'))) {
              jb.originConvId = cleanConv;
              jb.originConvVerified = true;
            }
          }
          for (const outItem of autopilotOutbox) {
            const oj = String(outItem?.jobReceipt?.jobId || '').toLowerCase();
            if (oj && (oj === jLow || (jLow.length === 8 && oj.startsWith(jLow + '-')))) {
              outItem.targetConversationId = cleanConv;
              outItem.originConvVerified = true;
              outItem.jobReceipt.originConvId = cleanConv;
              outItem.jobReceipt.originConvVerified = true;
            }
          }
        }
      }
    }
    let effectiveNudge = autopilotNudge;
    if (!localOnly && cleanConv && cleanConv !== 'root' && autopilotOutbox.length > 0) {
      const claimer = cleanConv;
      for (let idx = autopilotOutbox.length - 1; idx >= 0; idx--) {
        const cand = autopilotOutbox[idx];
        if (cand.deliveryStatus === 'completed' || cand.deliveryStatus === 'expired') continue;
        if (cand.claimedBy && cand.claimedBy !== claimer) continue;
        if (cleanConnList.length && cand.targetConnector && !cleanConnList.includes(String(cand.targetConnector).toLowerCase())) continue;
        const candJobId = String(cand.jobReceipt?.jobId || '').toLowerCase();
        const ownsCandJob = candJobId && cleanOwnedJobs.some((j) => {
          const jl = j.toLowerCase();
          return jl === candJobId || (jl.length === 8 && candJobId.startsWith(jl + '-'));
        });
        if (!ownsCandJob) {
          if (cand.targetConversationId && cand.targetConversationId !== cleanConv) continue;
          const cWs = String(cand.targetWorkspace || cand.jobReceipt?.workspace || '').trim().toLowerCase();
          if (cleanTabWs && cWs && cWs !== 'mcp' && cWs !== 'custom' && cleanTabWs.toLowerCase() !== cWs) continue;
        }
        effectiveNudge = cand;
        break;
      }
    }
    const liveJobs = liveNativeJobs();
    const activeFu = getFollowUps().filter((f) => ['active', 'overdue'].includes(f.status)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] || null;
    const hasRunningJobs = liveJobs.length > 0 || nativeProcesses.size > 0 || [...tasks.values()].some((t) => t.status === 'running');
    const runningJobWorkspaces = [...new Set(liveJobs.map((j) => j.workspace || activeWorkspace).filter(Boolean))];
    const runningJobConvIds = [...new Set(liveJobs.map((j) => j.originConvId).filter(Boolean))];
    const runningJobIds = liveJobs.map((j) => j.jobId).slice(0, 16);
    const basePool = localOnly ? recentMedia.filter((m) => !m.peerNode) : recentMedia;
    const sourceMedia = workspace ? basePool.filter((m) => m.workspace === workspace) : basePool;
    const filteredRecentMedia = sourceMedia.slice(-6).map((m) => {
      if (omitDataUri || (sinceMediaId > 0 && Number(m.id) <= sinceMediaId)) {
        const copy = { ...m };
        delete copy.dataUri;
        return copy;
      }
      return m;
    });
    const workspaceRoots = { ...(localOnly ? {} : getPeerWorkspaceRoots()), ...Object.fromEntries(Object.entries(workspaces || {}).map(([k, v]) => [k, path.basename(String(v || ''))])) };
    let extensionVersion = '7.0.0';
    try {
      const mf = JSON.parse(fsSync.readFileSync(path.join(installation, 'chrome-extension', 'manifest.json'), 'utf8'));
      if (mf?.version) extensionVersion = String(mf.version);
    } catch {}
    const schedView = localOnly ? { dueSchedules: [], nextSchedule: null } : scheduler.getDueRunsForTab({ convId, tabId, tabWs: tabWs || workspace, serverNow: now() });
    const tel = getTelemetrySnap();
    return {
      ...effectiveNudge,
      latestSeq: autopilotNudge.seq,
      extensionVersion,
      streamId,
      serverName,
      activeWorkspace,
      workspaceRoots,
      outbox: autopilotOutbox.slice(-8),
      dueSchedules: schedView.dueSchedules,
      nextSchedule: schedView.nextSchedule,
      browserCleanse: getBrowserCleanseState(),
      recentMedia: filteredRecentMedia,
      activeFollowUp: activeFu ? { id: activeFu.id, status: activeFu.status, summary: activeFu.summary, nextStep: activeFu.nextStep, workspace: activeFu.workspace } : null,
      hasRunningJobs,
      runningJobWorkspaces,
      runningJobConvIds,
      runningJobIds,
      inFlight: tel.inFlight,
      lastToolAdmittedAt: tel.lastToolAdmittedAt,
      lastToolCompletedAt: tel.lastToolCompletedAt,
      lastCompletedTool: tel.lastCompletedTool,
      lastToolWorkspace: tel.lastToolWorkspace,
      lastToolConvId: tel.lastToolConvId,
      serverNow: now()
    };
  }

  return { nudgeAutopilot, ackAutopilotNudge, completeAutopilotNudge, getAutopilotQueueStatus, getAutopilotNudge };
}
