const bridgePill = document.getElementById('bridge-pill');
const bridgePillText = document.getElementById('bridge-pill-text');
const offlineAlert = document.getElementById('offline-alert');
const projectNameEl = document.getElementById('project-name');
const projectPathEl = document.getElementById('project-path');
const tabEl = document.getElementById('tab-state');
const cardsEl = document.getElementById('cards-state');
const msgEl = document.getElementById('msg');

const btnPrimary = document.getElementById('btn-primary-action');
const btnPrimaryLabel = document.getElementById('btn-primary-label');
const btnToggle = document.getElementById('btn-toggle-autopilot');
const btnToggleLabel = document.getElementById('btn-toggle-label');
const toggleAutoTagEl = document.getElementById('toggle-auto-tag');
const btnCopyUrl = document.getElementById('btn-copy-url');
const btnForceProceed = document.getElementById('btn-force-proceed');
const btnOpenDashboard = document.getElementById('btn-open-dashboard');
const btnCleanse = document.getElementById('btn-cleanse');

const AUTO_TAG_STORAGE_KEY = 'glbAutoTagEnabled';
const EXPECTED_CONTENT_VERSION = '7.7.6';

const uiState = {
  bridgeOnline: false,
  mcpUrl: '',
  geminiTab: null,
  autoPilotActive: false,
  autoTagEnabled: true
};

function formatDisplayPath(rawPath) {
  const value = String(rawPath || '').trim();
  if (!value) return '';
  const match = value.match(/^\/mnt\/([a-z])(?:\/(.*))?$/i);
  if (match) {
    const drive = match[1].toUpperCase();
    const rest = (match[2] || '').replace(/\//g, '\\');
    return rest ? `${drive}:\\${rest}` : `${drive}:\\`;
  }
  return value;
}

function setFeedback(text, tone = '') {
  if (!msgEl) return;
  msgEl.textContent = text;
  msgEl.className = 'feedback' + (tone ? ` is-${tone}` : '');
}

async function findGeminiTab() {
  if (!chrome?.tabs?.query) return null;
  const activeTabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTabs[0]?.url?.startsWith('https://gemini.google.com/')) return activeTabs[0];
  const allGem = await chrome.tabs.query({ url: 'https://gemini.google.com/*' });
  return allGem[0] || null;
}

async function ensureInjectedAndSend(tab, payload) {
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { target: 'MCP_POPUP_CONTROL', ...payload });
    const needsUpgrade = payload?.action === 'status' && res?.ok && (res.version !== EXPECTED_CONTENT_VERSION || typeof res.autoTagEnabled !== 'boolean');
    if (res && !needsUpgrade) return res;
  } catch {}
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  await new Promise(r => setTimeout(r, 220));
  return await chrome.tabs.sendMessage(tab.id, { target: 'MCP_POPUP_CONTROL', ...payload });
}

function updateActionButtons() {
  if (!uiState.geminiTab) {
    btnPrimaryLabel.textContent = 'Mở Gemini Web';
    btnToggle.hidden = true;
    btnForceProceed.disabled = true;
    return;
  }

  btnPrimaryLabel.textContent = 'Gắn thẻ @Local MCP vào ô chat';
  btnToggle.hidden = false;
  btnForceProceed.disabled = false;

  if (uiState.autoPilotActive) {
    btnToggle.className = 'btn-soft-warn';
    btnToggleLabel.textContent = 'Tạm dừng chế độ tự động';
  } else {
    btnToggle.className = 'btn-soft-ok';
    btnToggleLabel.textContent = 'Bật lại chế độ tự động';
  }
}

async function loadAutoTagPreference() {
  if (chrome?.storage?.local?.get) {
    const res = await new Promise(resolve => {
      try {
        chrome.storage.local.get({ [AUTO_TAG_STORAGE_KEY]: true }, d => resolve(d || { [AUTO_TAG_STORAGE_KEY]: true }));
      } catch {
        resolve({ [AUTO_TAG_STORAGE_KEY]: true });
      }
    });
    uiState.autoTagEnabled = res?.[AUTO_TAG_STORAGE_KEY] !== false;
  }
  if (toggleAutoTagEl) toggleAutoTagEl.checked = uiState.autoTagEnabled;
}

async function refreshStatus() {
  await loadAutoTagPreference();
  // 1. Check local GLB Bridge & active workspace/URL
  try {
    const statusRes = await fetch('http://127.0.0.1:8788/api/status', { cache: 'no-store' });
    if (statusRes.ok) {
      const s = await statusRes.json();
      uiState.bridgeOnline = true;
      uiState.mcpUrl = String(s.url || '').trim();
      bridgePill.className = 'pill is-ok';
      bridgePillText.textContent = 'Đang chạy';
      offlineAlert.hidden = true;
      projectNameEl.textContent = s.activeWorkspace || 'Mặc định';
      projectPathEl.textContent = formatDisplayPath(s.root || '');
      projectPathEl.title = s.root || '';
    } else {
      throw new Error(`HTTP ${statusRes.status}`);
    }
  } catch {
    uiState.bridgeOnline = false;
    uiState.mcpUrl = '';
    bridgePill.className = 'pill is-err';
    bridgePillText.textContent = 'Chưa bật GLB';
    offlineAlert.hidden = false;
    projectNameEl.textContent = 'Chưa kết nối';
    projectPathEl.textContent = '';
  }

  // 2. Check open Gemini tab & Auto-Pilot state
  try {
    const tab = await findGeminiTab();
    uiState.geminiTab = tab;
    if (!tab) {
      uiState.autoPilotActive = false;
      tabEl.textContent = 'Chưa mở tab Gemini';
      tabEl.className = 'status-value is-muted';
      cardsEl.textContent = '—';
      cardsEl.className = 'status-value is-muted';
      updateActionButtons();
      return;
    }

    const st = await ensureInjectedAndSend(tab, { action: 'status' });
    if (st?.ok) {
      uiState.autoPilotActive = Boolean(st.active);
      if (typeof st.autoTagEnabled === 'boolean') {
        uiState.autoTagEnabled = st.autoTagEnabled;
        if (toggleAutoTagEl) toggleAutoTagEl.checked = st.autoTagEnabled;
      }
      if (st.active) {
        const parts = [];
        if (st.approvedCount > 0) parts.push(`duyệt ${st.approvedCount}`);
        if (st.proceededCount > 0) parts.push(`chạy tiếp ${st.proceededCount}`);
        tabEl.textContent = parts.length ? `Đang bật (${parts.join(' · ')})` : 'Đang bật tự động';
        tabEl.className = 'status-value is-ok';
      } else {
        tabEl.textContent = 'Đang tạm dừng';
        tabEl.className = 'status-value is-warn';
      }

      if (Array.isArray(st.attachedCards) && st.attachedCards.length) {
        cardsEl.textContent = st.attachedCards.join(', ');
        cardsEl.className = 'status-value is-ok';
      } else {
        cardsEl.textContent = 'Chưa gắn trong ô chat';
        cardsEl.className = 'status-value is-muted';
      }
    } else {
      uiState.autoPilotActive = false;
      tabEl.textContent = 'Đã mở (chưa kích hoạt)';
      tabEl.className = 'status-value is-warn';
      cardsEl.textContent = '—';
      cardsEl.className = 'status-value is-muted';
    }
  } catch {
    uiState.autoPilotActive = false;
    tabEl.textContent = 'Sẵn sàng kết nối';
    tabEl.className = 'status-value is-muted';
    cardsEl.textContent = '—';
    cardsEl.className = 'status-value is-muted';
  }

  updateActionButtons();
}

// Toggle Auto-Attach @Local MCP on every prompt
toggleAutoTagEl?.addEventListener('change', async () => {
  const enabled = Boolean(toggleAutoTagEl.checked);
  uiState.autoTagEnabled = enabled;
  if (chrome?.storage?.local?.set) {
    try { await chrome.storage.local.set({ [AUTO_TAG_STORAGE_KEY]: enabled }); } catch {}
  }
  const tab = await findGeminiTab();
  if (tab) {
    try {
      await ensureInjectedAndSend(tab, { action: 'set_auto_tag', enabled });
    } catch {}
  }
  setFeedback(
    enabled
      ? 'Đã bật: mỗi câu hỏi mới sẽ tự gắn sẵn @Local MCP ở đầu ô chat.'
      : 'Đã tắt tự gắn @Local MCP. Bạn có thể tự gõ @ hoặc bấm nút khi cần.',
    enabled ? 'ok' : 'warn'
  );
  await refreshStatus();
});

// Primary button: Open Gemini OR Insert @Local MCP card
btnPrimary.addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) {
    if (chrome?.tabs?.create) {
      await chrome.tabs.create({ url: 'https://gemini.google.com/app' });
      window.close();
    }
    return;
  }

  btnPrimary.disabled = true;
  setFeedback('Đang chuyển sang tab Gemini để gắn thẻ @Local MCP…');
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId) {
      await chrome.windows?.update?.(tab.windowId, { focused: true }).catch(() => {});
    }
    const res = await ensureInjectedAndSend(tab, { action: 'tag_now', deferMs: 220, showToast: true });
    if (res?.ok && res.deferred) {
      window.close();
      return;
    }
    if (res?.ok) {
      if (res.attachedCards?.length) {
        setFeedback(`Đã gắn thẻ: ${res.attachedCards.join(', ')}`, 'ok');
      } else {
        setFeedback(res.diagnostic || 'Đã kiểm tra ô chat. Nếu chưa thấy thẻ, hãy gõ @ để kiểm tra kết nối MCP.', 'warn');
      }
    } else {
      setFeedback(res?.error || 'Hãy mở một cuộc trò chuyện trên Gemini trước.', 'warn');
    }
  } catch {
    setFeedback('Không thể thao tác trên tab Gemini. Hãy tải lại tab rồi thử lại.', 'err');
  } finally {
    btnPrimary.disabled = false;
    await refreshStatus();
  }
});

// Single smart toggle for Pause / Resume Auto-Pilot
btnToggle.addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) {
    setFeedback('Hãy mở tab Gemini Web trước.', 'warn');
    return;
  }
  btnToggle.disabled = true;
  try {
    const nextAction = uiState.autoPilotActive ? 'pause' : 'resume';
    await ensureInjectedAndSend(tab, { action: nextAction });
    setFeedback(
      nextAction === 'pause' ? 'Đã tạm dừng chế độ tự động trên tab Gemini.' : 'Đã bật lại chế độ tự động trên tab Gemini.',
      nextAction === 'pause' ? 'warn' : 'ok'
    );
  } catch {
    setFeedback('Không thể đổi trạng thái trên tab Gemini.', 'err');
  } finally {
    btnToggle.disabled = false;
    await refreshStatus();
  }
});

// Copy Complete MCP URL directly from extension
btnCopyUrl.addEventListener('click', async () => {
  let url = uiState.mcpUrl;
  if (!url) {
    try {
      const r = await fetch('http://127.0.0.1:8788/api/status', { cache: 'no-store' });
      if (r.ok) {
        const d = await r.json();
        url = String(d.url || '').trim();
        uiState.mcpUrl = url;
      }
    } catch {}
  }
  if (!url) {
    setFeedback('Chưa lấy được link MCP. Hãy bật máy chủ GLB trước.', 'err');
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    setFeedback('Đã sao chép link MCP! Dán vào Gemini Web để kết nối.', 'ok');
  } catch {
    setFeedback('Không thể sao chép tự động. Hãy mở Bảng quản lý để copy.', 'warn');
  }
});

// Force Proceed / Allow click
btnForceProceed.addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) {
    setFeedback('Chưa mở tab Gemini Web.', 'warn');
    return;
  }
  btnForceProceed.disabled = true;
  setFeedback('Đang kiểm tra nút cho phép và thúc Gemini chạy tiếp…');
  try {
    await chrome.tabs.update(tab.id, { active: true });
    const res = await ensureInjectedAndSend(tab, { action: 'force_proceed' });
    setFeedback(res?.ok ? 'Đã gửi tín hiệu chạy tiếp cho tab Gemini.' : 'Không thể thúc chạy tiếp lúc này.', res?.ok ? 'ok' : 'warn');
  } catch {
    setFeedback('Không kết nối được với tab Gemini.', 'err');
  } finally {
    btnForceProceed.disabled = false;
    await refreshStatus();
  }
});

// Open or focus Local GLB Dashboard
btnOpenDashboard.addEventListener('click', async () => {
  const dashUrl = 'http://127.0.0.1:8788/';
  if (chrome?.tabs?.query) {
    const existing = await chrome.tabs.query({ url: ['http://127.0.0.1:8788/*', 'http://localhost:8788/*'] });
    if (existing[0]?.id) {
      await chrome.tabs.update(existing[0].id, { active: true });
      if (existing[0].windowId) {
        await chrome.windows?.update?.(existing[0].windowId, { focused: true }).catch(() => {});
      }
      window.close();
      return;
    }
    await chrome.tabs.create({ url: dashUrl });
    window.close();
  } else {
    window.open(dashUrl, '_blank', 'noopener');
  }
});

// Cleanse browser memory & background tabs
btnCleanse.addEventListener('click', async () => {
  btnCleanse.disabled = true;
  setFeedback('Đang dọn bộ nhớ đệm và tab nền không dùng…');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'MCP_CLEANSE_MEMORY', aggressive: true, reason: 'popup_button' });
    if (res?.ok) {
      const freed = res.discardedCount || 0;
      const dupes = res.closedDuplicates || 0;
      const purged = res.purgedGeminiTabs || 0;
      setFeedback(`Đã dọn xong: giải phóng ${freed} tab nền, đóng ${dupes} tab trùng, làm nhẹ ${purged} tab Gemini.`, 'ok');
    } else {
      setFeedback(res?.error || 'Đã dọn bộ nhớ hoàn tất.', 'ok');
    }
  } catch {
    setFeedback('Không thể dọn bộ nhớ lúc này.', 'err');
  } finally {
    btnCleanse.disabled = false;
    await refreshStatus();
  }
});

void refreshStatus();
