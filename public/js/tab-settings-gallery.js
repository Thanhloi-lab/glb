/**
 * public/js/tab-settings-gallery.js — Settings view, hot reload, kill stalled, 3D/Media gallery launcher, and restart.
 */
import {
  actions, VALID_VIEWS, PROJECT_NAME_RE, MAX_AUDIT_ITEMS, MAX_AUDIT_PAGES_PER_SYNC,
  POLL_INTERVAL_MS, MODE_LABELS, POLICY_LABELS, TOOL_LABELS, MUTATION_TOOLS, EXEC_TOOLS,
  state, $, loadSavedView, saveActiveView, el, setFieldValue, getFieldValue, setChip,
  showToast, copyText, apiJson, formatDisplayPath, slugifyFolderName, formatVietnameseUptime,
  formatTime, getWorkspacePath, getNormalizedWorkspaces, getToolLabel, getAuditCategory,
  extractShortTarget, extractMediaPath, getHumanSummary, getRunningCounts
} from './api-client.js';

// ---- Settings View ----
export function renderSettings() {
  const s = state.status || {};
  const mode = String(state.memory?.pdca?.executionMode || 'task_mode');
  document.querySelectorAll('.choice-card[data-exec-mode]').forEach((card) => {
    const selected = card.getAttribute('data-exec-mode') === mode;
    card.classList.toggle('is-selected', selected);
    card.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });

  const policy = String(s.approvalPolicy || 'manual');
  document.querySelectorAll('.choice-card[data-policy]').forEach((card) => {
    const selected = card.getAttribute('data-policy') === policy;
    card.classList.toggle('is-selected', selected);
    card.setAttribute('aria-pressed', selected ? 'true' : 'false');
  });

  const nameInput = $('settings-server-name');
  if (nameInput && document.activeElement !== nameInput && s.name !== undefined) {
    setFieldValue(nameInput, s.name);
  }

  const url = String(s.url || '');
  const baseUrl = url ? url.replace(/\/mcp\/[a-f0-9]+$/i, '/mcp') : '';
  setFieldValue($('settings-base-url'), baseUrl);

  if (s.secret) state.secret = String(s.secret);
  const secretInput = $('settings-secret');
  if (secretInput) {
    setFieldValue(secretInput, state.secret);
    if ('type' in secretInput) secretInput.type = state.secretVisible ? 'text' : 'password';
  }
  const toggleSecretBtn = $('settings-toggle-secret');
  if (toggleSecretBtn) setButtonLabelPreserveIcon(toggleSecretBtn, state.secretVisible ? 'Ẩn' : 'Hiện');
}

export function setButtonLabelPreserveIcon(btn, nextText) {
  if (!btn) return;
  const hasIcon = Boolean(btn.querySelector('svg'));
  if (hasIcon) {
    const span = btn.querySelector('span');
    if (span) {
      span.textContent = nextText;
      return;
    }
    const textNode = [...btn.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (textNode) {
      textNode.textContent = ` ${nextText}`;
      return;
    }
  }
  btn.textContent = nextText;
}

export function getButtonLabelPreserveIcon(btn) {
  if (!btn) return '';
  const hasIcon = Boolean(btn.querySelector('svg'));
  if (hasIcon) {
    const span = btn.querySelector('span');
    if (span) return span.textContent || '';
    const textNode = [...btn.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    if (textNode) return textNode.textContent.trim();
  }
  return btn.textContent || '';
}

export async function handleHotReload(btn) {
  const prevText = getButtonLabelPreserveIcon(btn);
  if (btn) {
    btn.disabled = true;
    setButtonLabelPreserveIcon(btn, 'Đang làm mới…');
  }
  try {
    await apiJson('/api/reload', { method: 'POST', timeoutMs: 15000 });
    showToast('Đã làm mới kết nối.');
    await actions.refreshStatus(true);
  } catch (err) {
    showToast(err.message || 'Làm mới kết nối chưa thành công.', true);
  } finally {
    if (btn) {
      btn.disabled = false;
      setButtonLabelPreserveIcon(btn, prevText || 'Làm mới kết nối');
    }
  }
}

export async function handleKillStalled(btn) {
  if (btn) btn.disabled = true;
  try {
    const data = await apiJson('/api/kill-stalled', { method: 'POST', body: {} });
    const killed = Number(data?.totalKilled || 0);
    showToast(killed > 0 ? `Đã dừng ${killed} tác vụ bị treo.` : 'Không có tác vụ nào đang treo.');
    await actions.refreshStatus(false);
  } catch (err) {
    showToast(err.message || 'Không dừng được tác vụ bị treo.', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function handleOpenGallery(btn) {
  if (btn) btn.disabled = true;
  try {
    const data = await apiJson('/api/mobile-gallery-url');
    if (data?.url) {
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } else {
      showToast('Chưa lấy được đường dẫn thư viện ảnh.', true);
    }
  } catch (err) {
    showToast(err.message || 'Không mở được thư viện ảnh.', true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export async function handleRestartServer(btn) {
  const confirmed = window.confirm(
    'Khởi động lại sẽ tạm ngắt kết nối vài giây. Bạn muốn tiếp tục không?'
  );
  if (!confirmed) return;
  if (btn) btn.disabled = true;
  state.offlineStrikes = 2;
  actions.renderStatusChrome();
  showToast('Đang khởi động lại, vui lòng chờ vài giây…');
  try {
    await apiJson('/api/restart', {
      method: 'POST',
      headers: { 'X-MCP-Dashboard': '1' },
      body: {}
    });
  } catch (err) {
    showToast(err.message || 'Máy chủ chưa thể khởi động lại ngay lúc này.', true);
    state.offlineStrikes = 0;
    actions.renderStatusChrome();
    if (btn) btn.disabled = false;
    return;
  }

  let backOnline = false;
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
    try {
      await apiJson('/api/status', { timeoutMs: 2000 });
      backOnline = true;
      break;
    } catch {}
  }

  if (backOnline) {
    state.offlineStrikes = 0;
    showToast('Đã khởi động lại xong.');
    actions.connectActivityStream();
    await actions.refreshStatus(true);
  } else {
    showToast('Quá thời gian chờ khởi động lại. Hãy kiểm tra lại cửa sổ chạy server.', true);
  }
  if (btn) btn.disabled = false;
}


Object.assign(actions, { renderSettings, setButtonLabelPreserveIcon, getButtonLabelPreserveIcon, handleHotReload, handleKillStalled, handleOpenGallery, handleRestartServer });
