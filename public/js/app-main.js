/**
 * public/js/app-main.js — HQ Dashboard entry point, polling loop, and DOM event wiring.
 */
import {
  actions, VALID_VIEWS, PROJECT_NAME_RE, MAX_AUDIT_ITEMS, MAX_AUDIT_PAGES_PER_SYNC,
  POLL_INTERVAL_MS, MODE_LABELS, POLICY_LABELS, TOOL_LABELS, MUTATION_TOOLS, EXEC_TOOLS,
  state, $, loadSavedView, saveActiveView, el, setFieldValue, getFieldValue, setChip,
  showToast, copyText, apiJson, formatDisplayPath, slugifyFolderName, formatVietnameseUptime,
  formatTime, getWorkspacePath, getNormalizedWorkspaces, getToolLabel, getAuditCategory,
  extractShortTarget, extractMediaPath, getHumanSummary, getRunningCounts
} from './api-client.js';

import './tab-home-approvals.js';
import './tab-projects-docker.js';
import './tab-logs-tasks.js';
import './tab-settings-gallery.js';

// ---- Main Polling Loop ----
export async function refreshStatus(forceHeavy = false) {
  if (state.refreshing) return;
  state.refreshing = true;
  const doHeavy = forceHeavy || state.pollTick === 0 || (state.pollTick % 2 === 0 && !document.hidden);
  state.pollTick++;

  try {
    const statusPromise = apiJson('/api/status', { timeoutMs: 8000 });
    const memPromise = doHeavy ? apiJson('/api/memory', { timeoutMs: 10000 }).catch(() => null) : Promise.resolve(null);
    const planPromise = doHeavy ? apiJson('/api/plan', { timeoutMs: 10000 }).catch(() => null) : Promise.resolve(null);
    const wsPromise = doHeavy ? apiJson('/api/workspaces', { timeoutMs: 8000 }).catch(() => null) : Promise.resolve(null);

    const s = await statusPromise;
    state.offlineStrikes = 0;
    state.status = s;

    if (s.root && s.root !== state.seenRoot) {
      actions.resetAuditForWorkspace(s.root);
    }

    const [mem, plan, wsInfo] = await Promise.all([memPromise, planPromise, wsPromise]);
    if (mem) state.memory = mem;
    if (plan) state.plan = plan;
    if (wsInfo) state.workspacesInfo = wsInfo;

    actions.renderStatusChrome();
    actions.renderApprovals(s.telemetry?.pendingApprovals || []);
    actions.renderJobs(s.telemetry);
    actions.renderFollowUps(s.followUps || []);
    actions.renderProjects();
    actions.renderPlan(state.plan);
    await actions.syncAudit();
  } catch {
    state.offlineStrikes++;
    actions.renderStatusChrome();
  } finally {
    state.refreshing = false;
  }
}

// ---- Event Wiring ----
export function wireControls() {
  // Copy URL buttons
  $('sidebar-copy-url')?.addEventListener('click', () => { void actions.handleCopyMcpUrl(); });
  $('home-copy-url')?.addEventListener('click', () => { void actions.handleCopyMcpUrl(); });

  // Home guide toggle
  const guideToggle = $('home-open-guide-toggle');
  const guideBox = $('home-guide-box');
  if (guideToggle && guideBox) {
    guideToggle.setAttribute('aria-expanded', guideBox.hidden ? 'false' : 'true');
    guideToggle.addEventListener('click', () => {
      guideBox.hidden = !guideBox.hidden;
      guideToggle.setAttribute('aria-expanded', guideBox.hidden ? 'false' : 'true');
    });
  }

  // Home actions
  $('home-reload-btn')?.addEventListener('click', (ev) => { void actions.handleHotReload(ev.currentTarget); });
  $('home-add-project-btn')?.addEventListener('click', () => actions.openProjectModal('add'));
  $('home-switch-project')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const selected = $('home-project-select')?.value;
    if (!selected) return;
    btn.disabled = true;
    await actions.switchActiveWorkspace(selected);
    btn.disabled = false;
  });

  // Projects controls
  $('projects-add-btn')?.addEventListener('click', () => actions.openProjectModal('add'));
  $('projects-search')?.addEventListener('input', (ev) => {
    state.projectSearch = String(ev.target.value || '');
    state.lastProjectsSig = '';
    actions.renderProjects();
  });
  const sysToggle = $('projects-show-system');
  if (sysToggle) {
    state.showSystemProjects = Boolean(sysToggle.checked);
    sysToggle.addEventListener('change', () => {
      state.showSystemProjects = Boolean(sysToggle.checked);
      state.lastProjectsSig = '';
      actions.renderProjects();
    });
  }

  // Activity controls
  $('activity-reconnect-btn')?.addEventListener('click', () => {
    actions.connectActivityStream();
    showToast('Đang kết nối lại luồng trực tiếp…');
  });

  $('plan-add-form')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const input = $('plan-add-input');
    const btn = $('plan-add-btn');
    const taskText = getFieldValue(input).trim();
    if (!taskText) return;
    if (btn) btn.disabled = true;
    try {
      const updated = await apiJson('/api/plan', {
        method: 'POST',
        body: { addTask: taskText }
      });
      setFieldValue(input, '');
      state.plan = updated;
      state.lastPlanSignature = '';
      actions.renderPlan(updated);
      showToast('Đã thêm việc mới vào danh sách.');
    } catch (err) {
      showToast(err.message || 'Không thêm được việc mới.', true);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  document.querySelectorAll('.filter-pill[data-audit-filter]').forEach((pill) => {
    pill.addEventListener('click', () => {
      const nextFilter = pill.getAttribute('data-audit-filter') || 'all';
      state.auditFilter = nextFilter;
      document.querySelectorAll('.filter-pill[data-audit-filter]').forEach((p) => {
        const active = p.getAttribute('data-audit-filter') === nextFilter;
        p.classList.toggle('is-active', active);
        p.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      actions.renderAuditFeed();
    });
  });

  $('audit-search')?.addEventListener('input', (ev) => {
    state.auditSearch = String(ev.target.value || '');
    actions.renderAuditFeed();
  });

  // Settings controls
  document.querySelectorAll('.choice-card[data-exec-mode]').forEach((card) => {
    card.addEventListener('click', async () => {
      const executionMode = card.getAttribute('data-exec-mode');
      if (!executionMode) return;
      card.disabled = true;
      try {
        const data = await apiJson('/api/pdca', {
          method: 'POST',
          body: { executionMode }
        });
        if (data?.pdca) state.memory = { ...state.memory, pdca: data.pdca };
        else state.memory = { ...state.memory, pdca: { ...(state.memory?.pdca || {}), executionMode } };
        actions.renderStatusChrome();
        showToast(`Đã đổi chế độ sang "${MODE_LABELS[executionMode] || executionMode}".`);
      } catch (err) {
        showToast(err.message || 'Không đổi được chế độ làm việc.', true);
      } finally {
        card.disabled = false;
      }
    });
  });

  document.querySelectorAll('.choice-card[data-policy]').forEach((card) => {
    card.addEventListener('click', async () => {
      const approvalPolicy = card.getAttribute('data-policy');
      if (!approvalPolicy) return;
      card.disabled = true;
      try {
        const data = await apiJson('/api/settings', {
          method: 'POST',
          body: { approvalPolicy }
        });
        state.status = { ...(state.status || {}), ...data };
        actions.renderStatusChrome();
        showToast(`Đã đổi quyền duyệt: "${POLICY_LABELS[approvalPolicy] || approvalPolicy}".`);
      } catch (err) {
        showToast(err.message || 'Không đổi được quyền duyệt thao tác.', true);
      } finally {
        card.disabled = false;
      }
    });
  });

  $('settings-save-name')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const name = getFieldValue($('settings-server-name')).trim();
    if (!name || name.length > 80) {
      showToast('Tên máy chủ cần dài từ 1 đến 80 ký tự.', true);
      return;
    }
    btn.disabled = true;
    try {
      const data = await apiJson('/api/settings', {
        method: 'POST',
        body: { name }
      });
      state.status = { ...(state.status || {}), ...data };
      actions.renderSettings();
      showToast('Đã lưu tên máy chủ.');
    } catch (err) {
      showToast(err.message || 'Không lưu được tên máy chủ.', true);
    } finally {
      btn.disabled = false;
    }
  });

  $('settings-copy-base')?.addEventListener('click', async () => {
    const base = getFieldValue($('settings-base-url'));
    if (!base) {
      showToast('Chưa có địa chỉ gốc để sao chép.', true);
      return;
    }
    const ok = await copyText(base);
    showToast(ok ? 'Đã sao chép địa chỉ gốc!' : 'Không sao chép được địa chỉ gốc.', !ok);
  });

  $('settings-toggle-secret')?.addEventListener('click', () => {
    state.secretVisible = !state.secretVisible;
    actions.renderSettings();
  });

  $('settings-copy-secret')?.addEventListener('click', async () => {
    if (!state.secret) {
      showToast('Chưa có khóa bí mật để sao chép.', true);
      return;
    }
    const ok = await copyText(state.secret);
    showToast(ok ? 'Đã sao chép khóa bí mật!' : 'Không sao chép được khóa bí mật.', !ok);
  });

  $('settings-rotate-secret')?.addEventListener('click', async (ev) => {
    const confirmed = window.confirm(
      'Đổi khóa bí mật sẽ làm link kết nối cũ ngừng hoạt động. Sau khi đổi, bạn cần dán link mới vào Gemini Web.\nBạn vẫn muốn đổi?'
    );
    if (!confirmed) return;
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const gen = await apiJson('/api/generate-secret', { method: 'POST' });
      if (!gen?.secret) throw new Error('Không tạo được khóa mới.');
      const updated = await apiJson('/api/settings', {
        method: 'POST',
        body: { secret: gen.secret }
      });
      state.status = { ...(state.status || {}), ...updated };
      state.secret = String(updated?.secret || gen.secret);
      actions.renderStatusChrome();
      showToast('Đã đổi khóa bí mật. Hãy sao chép link kết nối mới.');
    } catch (err) {
      showToast(err.message || 'Không đổi được khóa bí mật.', true);
    } finally {
      btn.disabled = false;
    }
  });

  $('settings-hot-reload')?.addEventListener('click', (ev) => { void actions.handleHotReload(ev.currentTarget); });
  $('settings-kill-stalled')?.addEventListener('click', (ev) => { void actions.handleKillStalled(ev.currentTarget); });
  $('settings-open-gallery')?.addEventListener('click', (ev) => { void actions.handleOpenGallery(ev.currentTarget); });
  $('settings-restart-server')?.addEventListener('click', (ev) => { void actions.handleRestartServer(ev.currentTarget); });

  // Project Modal controls
  $('project-modal-close')?.addEventListener('click', actions.closeProjectModal);
  $('pm-cancel')?.addEventListener('click', actions.closeProjectModal);
  $('project-modal')?.addEventListener('click', (ev) => {
    if (ev.target === $('project-modal')) actions.closeProjectModal();
  });

  $('fb-filter')?.addEventListener('input', (ev) => {
    state.modal.filter = String(ev.target.value || '');
    actions.renderFolderList();
  });

  $('fb-use-current')?.addEventListener('click', () => {
    const current = state.modal.currentPath;
    if (!current) return;
    setFieldValue($('pm-path'), current);
    actions.setModalError('');
    const nameInput = $('pm-name');
    if (nameInput && (!getFieldValue(nameInput).trim() || state.modal.nameAutoGenerated)) {
      const slug = slugifyFolderName(current);
      if (slug) {
        setFieldValue(nameInput, slug);
        state.modal.nameAutoGenerated = true;
      }
    }
  });

  $('pm-name')?.addEventListener('input', () => {
    state.modal.nameAutoGenerated = getFieldValue($('pm-name')).trim() === '';
    actions.setModalError('');
  });

  $('pm-path')?.addEventListener('input', () => {
    actions.setModalError('');
  });

  $('pm-path')?.addEventListener('blur', () => {
    const pathVal = getFieldValue($('pm-path')).trim();
    const nameInput = $('pm-name');
    if (pathVal && nameInput && !getFieldValue(nameInput).trim()) {
      const slug = slugifyFolderName(pathVal);
      if (slug) {
        setFieldValue(nameInput, slug);
        state.modal.nameAutoGenerated = true;
      }
    }
  });

  $('project-modal-form')?.addEventListener('submit', (ev) => { void actions.submitProjectModal(ev); });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      const modal = $('project-modal');
      if (modal && !modal.hidden) {
        actions.closeProjectModal();
        return;
      }
    }
    if (!state.activeApprovalFirstId || !ev.altKey || ev.ctrlKey || ev.metaKey) return;
    const key = String(ev.key || '').toLowerCase();
    if (ev.code === 'KeyA' || key === 'a') {
      ev.preventDefault();
      void actions.respondApproval(state.activeApprovalFirstId, true);
    } else if (ev.code === 'KeyD' || key === 'd') {
      ev.preventDefault();
      void actions.respondApproval(state.activeApprovalFirstId, false);
    }
  });

  window.addEventListener('pagehide', () => {
    window.clearTimeout(state.activityRetryTimer);
    if (state.activitySource) {
      try { state.activitySource.close(); } catch {}
      state.activitySource = null;
    }
  });

  window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) {
      actions.connectActivityStream();
      void refreshStatus(true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      void refreshStatus(true);
    }
  });
}

export function init() {
  actions.wireNavigation();
  wireControls();
  actions.connectActivityStream();
  void refreshStatus(true);
  window.setInterval(() => {
    if (!document.hidden || state.pollTick % 3 === 0) {
      void refreshStatus(false);
    }
  }, POLL_INTERVAL_MS);
}

Object.assign(actions, { refreshStatus, wireControls });

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
