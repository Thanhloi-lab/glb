/**
 * public/js/tab-home-approvals.js — Navigation, MCP link copy, Home status chrome, and Approval banner.
 */
import {
  actions, VALID_VIEWS, PROJECT_NAME_RE, MAX_AUDIT_ITEMS, MAX_AUDIT_PAGES_PER_SYNC,
  POLL_INTERVAL_MS, MODE_LABELS, POLICY_LABELS, TOOL_LABELS, MUTATION_TOOLS, EXEC_TOOLS,
  state, $, loadSavedView, saveActiveView, el, setFieldValue, getFieldValue, setChip,
  showToast, copyText, apiJson, formatDisplayPath, slugifyFolderName, formatVietnameseUptime,
  formatTime, getWorkspacePath, getNormalizedWorkspaces, getToolLabel, getAuditCategory,
  extractShortTarget, extractMediaPath, getHumanSummary, getRunningCounts
} from './api-client.js';

// ---- Navigation ----
export function switchView(viewName) {
  const target = VALID_VIEWS.includes(viewName) ? viewName : 'home';
  state.activeView = target;
  saveActiveView(target);

  document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
    const active = btn.getAttribute('data-nav') === target;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  document.querySelectorAll('.view[data-view]').forEach((sec) => {
    const active = sec.getAttribute('data-view') === target;
    sec.classList.toggle('is-active', active);
  });

  if (target === 'activity') {
    void actions.syncAudit();
    actions.renderPlan(state.plan);
    actions.renderFollowUps(state.lastFollowUps);
  } else if (target === 'projects') {
    actions.renderProjects();
  } else if (target === 'home') {
    renderHomeRecent();
  }
}

export function wireNavigation() {
  document.querySelectorAll('.nav-item[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.getAttribute('data-nav') || 'home');
    });
  });
  document.querySelectorAll('[data-nav-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchView(btn.getAttribute('data-nav-jump') || 'home');
    });
  });
  switchView(state.activeView);
}

// ---- Copy URL Helper ----
export async function getLatestMcpUrl() {
  const cached = state.status?.url;
  if (cached && /^https?:\/\//i.test(cached)) return cached;
  try {
    const data = await apiJson('/api/status', { timeoutMs: 6000 });
    if (data?.url) {
      state.status = { ...(state.status || {}), ...data };
      return data.url;
    }
  } catch {}
  return '';
}

export async function handleCopyMcpUrl() {
  const url = await getLatestMcpUrl();
  if (!url) {
    showToast('Chưa có link kết nối. Vui lòng đợi vài giây rồi thử lại.', true);
    return;
  }
  const ok = await copyText(url);
  if (ok) showToast('Đã sao chép link kết nối!');
  else showToast('Trình duyệt không cho tự sao chép. Hãy chọn và chép thủ công.', true);
}

// ---- Sidebar & Home ----
export function renderStatusChrome() {
  const s = state.status;
  const online = Boolean(s) && state.offlineStrikes < 2;
  const pill = $('status-pill');
  const pillText = $('status-text');
  if (pill) {
    pill.classList.toggle('is-online', online);
    pill.classList.toggle('is-offline', !online);
  }
  if (pillText) {
    pillText.textContent = online ? 'Đang chạy' : 'Mất kết nối';
  }

  if (!s) return;

  const { list, activeName } = getNormalizedWorkspaces();
  const userProjectCount = list.filter((p) => !p.isSystem).length;
  const navProjCount = $('nav-project-count');
  if (navProjCount) {
    navProjCount.textContent = String(userProjectCount || list.length);
  }

  const running = getRunningCounts(s.telemetry);
  const navRunCount = $('nav-running-count');
  if (navRunCount) {
    navRunCount.hidden = running.total === 0;
    navRunCount.textContent = String(running.total);
  }

  const sidebarActive = $('sidebar-active-project');
  if (sidebarActive) sidebarActive.textContent = activeName || 'Chưa chọn';

  // Home tunnel chip & MCP URL
  const mcpUrl = String(s.url || '');
  const tunnelChip = $('tunnel-status-chip');
  if (tunnelChip) {
    if (mcpUrl.startsWith('https://')) {
      setChip(tunnelChip, 'Sẵn sàng', 'chip-ok');
    } else if (mcpUrl.startsWith('http://')) {
      setChip(tunnelChip, 'Chỉ chạy nội bộ', 'chip-warn');
    } else {
      setChip(tunnelChip, 'Đang kết nối…', 'chip-warn');
    }
  }
  setFieldValue($('home-mcp-url'), mcpUrl || 'Đang kết nối…');

  // Home active project
  const rawRoot = String(s.root || '');
  const displayRoot = formatDisplayPath(rawRoot) || 'Chưa đặt thư mục';
  const homeActiveName = $('home-active-name');
  if (homeActiveName) homeActiveName.textContent = activeName || 'Chưa chọn';
  const homeActivePath = $('home-active-path');
  if (homeActivePath) {
    homeActivePath.textContent = displayRoot;
    if (rawRoot) homeActivePath.setAttribute('title', rawRoot);
    else homeActivePath.removeAttribute('title');
  }

  // Home project dropdown
  const select = $('home-project-select');
  if (select) {
    const selectable = list.filter((p) => Boolean(p.path));
    const sig = JSON.stringify(selectable.map((p) => [p.name, p.path, p.isSystem]));
    if (sig !== state.lastHomeSelectSig && document.activeElement !== select) {
      state.lastHomeSelectSig = sig;
      const opts = selectable.map((p) => el('option', {
        value: p.name,
        textContent: p.isSystem ? `${p.name} (Hệ thống)` : `${p.name} — ${formatDisplayPath(p.path)}`
      }));
      select.replaceChildren(...opts);
    }
    if (activeName && document.activeElement !== select) {
      select.value = activeName;
    }
  }

  // Home status summary
  const workChip = $('home-working-chip');
  if (workChip) {
    if (running.total > 0) setChip(workChip, 'Đang xử lý…', 'chip-busy');
    else setChip(workChip, 'Đang chờ lệnh', 'chip-ok');
  }

  const mode = String(state.memory?.pdca?.executionMode || 'task_mode');
  const homeMode = $('home-mode-label');
  if (homeMode) homeMode.textContent = MODE_LABELS[mode] || MODE_LABELS.task_mode;

  const policy = String(s.approvalPolicy || 'manual');
  const homePolicy = $('home-policy-label');
  if (homePolicy) homePolicy.textContent = POLICY_LABELS[policy] || POLICY_LABELS.manual;

  const homeUptime = $('home-uptime');
  if (homeUptime) {
    homeUptime.textContent = formatVietnameseUptime(s.telemetry?.uptimeMs ?? 0);
  }
  const homeSessions = $('home-sessions');
  if (homeSessions) {
    homeSessions.textContent = String(s.telemetry?.activeMcpSessions ?? 0);
  }

  // Settings inputs & cards
  actions.renderSettings();
}

export function renderHomeRecent() {
  const host = $('home-recent-list');
  if (!host) return;
  const latest = state.auditEntries.slice(0, 3);
  if (!latest.length) {
    host.replaceChildren(
      el('li', { style: 'justify-content:center;color:var(--text-muted);', textContent: 'Chưa có thao tác nào từ Gemini.' })
    );
    return;
  }
  const rows = latest.map((entry) => {
    const info = getHumanSummary(entry);
    const isErr = entry.phase === 'completion' && entry.ok === false;
    const chipCls = entry.phase === 'admission' ? 'chip-busy' : (isErr ? 'chip-err' : 'chip-ok');
    return el('li', { style: isErr ? 'border-color:var(--danger-border);background:var(--danger-soft);' : '' }, [
      el('div', { style: 'min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;' }, [
        el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' }, [
          el('strong', { textContent: info.label }),
          el('span', { className: `chip ${chipCls}`, textContent: info.statusText })
        ]),
        info.target
          ? el('span', { className: 'audit-sub', textContent: info.target })
          : (entry.summary ? el('span', { className: 'audit-sub', textContent: String(entry.summary).slice(0, 120) }) : null)
      ]),
      el('span', { style: 'font-size:12px;color:var(--text-muted);white-space:nowrap;', textContent: formatTime(entry.time) })
    ]);
  });
  host.replaceChildren(...rows);
}

// ---- Approval Banner ----
export function playApprovalChime() {
  const toggle = $('approval-sound');
  if (toggle && !toggle.checked) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!state.audioCtx || state.audioCtx.state === 'closed') {
      state.audioCtx = new AudioCtx();
    }
    const ctx = state.audioCtx;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1240, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {}
}

export async function respondApproval(id, approved) {
  if (!id) return;
  try {
    await apiJson('/api/approvals/respond', {
      method: 'POST',
      body: { id, approved }
    });
    showToast(approved ? 'Đã đồng ý thao tác.' : 'Đã từ chối thao tác.');
    await actions.refreshStatus(false);
  } catch (err) {
    showToast(err.message || 'Không gửi được phản hồi duyệt lệnh.', true);
  }
}

export function renderApprovals(approvals) {
  const banner = $('approval-banner');
  const title = $('approval-title');
  const list = $('approval-list');
  if (!banner || !list) return;
  const items = Array.isArray(approvals) ? approvals : [];

  const activeIds = new Set(items.map((a) => a.id));
  for (const oldId of state.seenApprovalIds) {
    if (!activeIds.has(oldId)) state.seenApprovalIds.delete(oldId);
  }

  if (!items.length) {
    banner.hidden = true;
    state.activeApprovalFirstId = null;
    list.replaceChildren();
    return;
  }

  banner.hidden = false;
  state.activeApprovalFirstId = items[0].id;
  if (title) {
    title.textContent = items.length === 1
      ? 'Có 1 thao tác đang chờ bạn duyệt'
      : `Có ${items.length} thao tác đang chờ bạn duyệt`;
  }

  let hasNew = false;
  for (const item of items) {
    if (!state.seenApprovalIds.has(item.id)) {
      state.seenApprovalIds.add(item.id);
      hasNew = true;
    }
  }
  if (hasNew) playApprovalChime();

  const nodes = items.map((item) => {
    const secs = Math.max(0, Math.ceil((item.remainingMs ?? 60000) / 1000));
    const wsName = item.workspace || state.status?.activeWorkspace || 'dự án';
    const msg = String(item.message || 'Gemini muốn thực hiện một thao tác trên máy.');
    const approveBtn = el('button', {
      type: 'button',
      className: 'btn btn-primary',
      textContent: 'Đồng ý (Alt+A)',
      onClick: async () => {
        approveBtn.disabled = true;
        denyBtn.disabled = true;
        await respondApproval(item.id, true);
      }
    });
    const denyBtn = el('button', {
      type: 'button',
      className: 'btn btn-danger',
      textContent: 'Từ chối (Alt+D)',
      onClick: async () => {
        approveBtn.disabled = true;
        denyBtn.disabled = true;
        await respondApproval(item.id, false);
      }
    });
    return el('div', { className: 'approval-item' }, [
      el('div', { style: 'flex:1;min-width:220px;display:flex;flex-direction:column;gap:4px;' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
          el('span', { className: 'chip chip-warn', textContent: wsName }),
          el('span', { style: 'font-size:12.5px;color:var(--text-muted);', textContent: `Còn ${secs} giây` })
        ]),
        el('div', { style: 'font-size:14px;color:var(--text);overflow-wrap:anywhere;', textContent: msg })
      ]),
      el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [approveBtn, denyBtn])
    ]);
  });
  list.replaceChildren(...nodes);
}


Object.assign(actions, { switchView, wireNavigation, getLatestMcpUrl, handleCopyMcpUrl, renderStatusChrome, renderHomeRecent, playApprovalChime, respondApproval, renderApprovals });
