const bridgeEl = document.getElementById('bridge-state');
const tabEl = document.getElementById('tab-state');
const cardsEl = document.getElementById('cards-state');
const msgEl = document.getElementById('msg');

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
    if (res) return res;
  } catch {}
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
  await new Promise(r => setTimeout(r, 150));
  return await chrome.tabs.sendMessage(tab.id, { target: 'MCP_POPUP_CONTROL', ...payload });
}

async function refreshStatus() {
  try {
    const r = await fetch('http://127.0.0.1:8788/api/autopilot/nudge?sinceMediaId=9007199254740991&omitDataUri=1', { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      bridgeEl.textContent = 'ONLINE (' + (d.activeWorkspace || 'mcp') + ')';
      bridgeEl.className = 'val pill-ok';
    } else {
      bridgeEl.textContent = 'HTTP ' + r.status;
      bridgeEl.className = 'val pill-warn';
    }
  } catch {
    bridgeEl.textContent = 'Offline (:8788)';
    bridgeEl.className = 'val pill-warn';
  }

  try {
    const tab = await findGeminiTab();
    if (!tab) {
      tabEl.textContent = 'No Gemini tab open';
      cardsEl.textContent = '—';
      return;
    }
    const st = await ensureInjectedAndSend(tab, { action: 'status' });
    if (st?.ok) {
      tabEl.textContent = st.active ? 'ACTIVE (' + st.approvedCount + ' ok / ' + st.proceededCount + ' go)' : 'PAUSED';
      tabEl.className = 'val ' + (st.active ? 'pill-ok' : 'pill-warn');
      cardsEl.textContent = st.attachedCards?.length ? st.attachedCards.join(', ') : 'None in box';
    }
  } catch {
    tabEl.textContent = 'Ready to inject';
  }
}

document.getElementById('btn-activate').addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) {
    await chrome.tabs.create({ url: 'https://gemini.google.com/app' });
    window.close();
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  const res = await ensureInjectedAndSend(tab, { action: 'resume' });
  msgEl.textContent = res?.ok ? 'Auto-Pilot active on Gemini tab.' : 'Injected into Gemini tab.';
  await refreshStatus();
});

document.getElementById('btn-tag').addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) {
    msgEl.textContent = 'Open a Gemini chat tab first.';
    return;
  }
  msgEl.textContent = 'Selecting @Local MCP card…';
  const res = await ensureInjectedAndSend(tab, { action: 'tag_now' });
  if (res?.ok) {
    msgEl.textContent = res.attachedCards?.length
      ? 'Attached card: ' + res.attachedCards.join(' + ')
      : 'Checked composer (open @ menu if disconnected).';
  } else {
    msgEl.textContent = res?.error || 'Could not access prompt box.';
  }
  await refreshStatus();
});

document.getElementById('btn-cleanse')?.addEventListener('click', async () => {
  msgEl.textContent = 'Cleansing inactive tabs & caches…';
  try {
    const res = await chrome.runtime.sendMessage({ type: 'MCP_CLEANSE_MEMORY', aggressive: true, reason: 'popup_button' });
    if (res?.ok) {
      msgEl.textContent = `Freed ${res.discardedCount || 0} bg tabs, ${res.closedDuplicates || 0} dupes, ${res.purgedGeminiTabs || 0} caches.`;
    } else {
      msgEl.textContent = res?.error || 'Cleanse completed.';
    }
  } catch (err) {
    msgEl.textContent = String(err?.message || err);
  }
  await refreshStatus();
});

document.getElementById('btn-pause').addEventListener('click', async () => {
  const tab = await findGeminiTab();
  if (!tab) return;
  await ensureInjectedAndSend(tab, { action: 'pause' });
  msgEl.textContent = 'Auto-Pilot paused.';
  await refreshStatus();
});

void refreshStatus();
