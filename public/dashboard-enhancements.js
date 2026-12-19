/**
 * dashboard-enhancements.js — Prefix Workspace Filter (Ctrl+K) & One-Click Multi-IDE Configurator
 * Adapted from h3ma209/Blitz (src/core/collection.rs: ParsedTreeQuery & src/ui/command_palette.rs).
 * Pure DOM element APIs only; preserves #000000 / #ffffff button contrast invariant.
 */
(function () {
  function parsePrefixQuery(raw) {
    const tokens = String(raw || '').trim().split(/\s+/).filter(Boolean);
    const q = { ws: '', status: '', path: '', free: [] };
    for (const tok of tokens) {
      const idx = tok.indexOf(':');
      if (idx > 0) {
        const prefix = tok.slice(0, idx).toLowerCase();
        const val = tok.slice(idx + 1).toLowerCase();
        if (prefix === 'ws' || prefix === 'w') q.ws = val;
        else if (prefix === 'status' || prefix === 'is') q.status = val;
        else if (prefix === 'path' || prefix === 'p') q.path = val;
        else q.free.push(tok.toLowerCase());
      } else {
        q.free.push(tok.toLowerCase());
      }
    }
    return q;
  }

  function applyWorkspaceCardFilter(grid, queryStr, countBadge) {
    if (!grid) return;
    const parsed = parsePrefixQuery(queryStr);
    const cards = Array.from(grid.querySelectorAll('.ws-mini-card'));
    let shown = 0;
    for (const card of cards) {
      const title = (card.querySelector('.ws-mini-title')?.textContent || '').toLowerCase();
      const pill = (card.querySelector('.pill-tag')?.textContent || '').toLowerCase();
      const fullText = (card.textContent || '').toLowerCase();
      const isLocked = card.classList.contains('locked-ws');
      const isActive = card.classList.contains('active-ws');

      let match = true;
      if (parsed.ws && !title.includes(parsed.ws)) match = false;
      if (parsed.path && !fullText.includes(parsed.path)) match = false;
      if (parsed.status) {
        if (parsed.status === 'locked' && !isLocked) match = false;
        else if (parsed.status === 'active' && !isActive) match = false;
        else if (parsed.status === 'ready' && (isLocked || !pill.includes('ready'))) match = false;
        else if (!['locked', 'active', 'ready'].includes(parsed.status) && !pill.includes(parsed.status)) match = false;
      }
      for (const term of parsed.free) {
        if (!fullText.includes(term)) { match = false; break; }
      }
      card.style.display = match ? '' : 'none';
      if (match) shown++;
    }
    if (countBadge) {
      countBadge.textContent = queryStr.trim() ? `${shown}/${cards.length} shown` : `${cards.length} workspaces`;
    }
  }

  function mountEnhancements() {
    const grid = document.getElementById('workspace-switcher-cards');
    if (!grid || document.getElementById('blitz-ws-filter-bar')) return;

    const bar = document.createElement('div');
    bar.id = 'blitz-ws-filter-bar';
    bar.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:6px 0 4px;';

    const input = document.createElement('input');
    input.id = 'ws-prefix-filter';
    input.type = 'search';
    input.placeholder = 'Filter workspaces (Ctrl+K) — try ws:3d status:ready or path:ai…';
    input.setAttribute('aria-label', 'Filter workspaces by name, status, or path');
    input.style.cssText = 'flex:1;min-width:190px;padding:5px 9px;font-size:.76rem;border:1px solid #cbd5e1;border-radius:6px;background:#ffffff;color:#0f172a;';

    const badge = document.createElement('span');
    badge.id = 'ws-filter-count';
    badge.style.cssText = 'font-size:.72rem;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#475569;white-space:nowrap;padding:0 4px;';

    const audioStudioBtn = document.createElement('button');
    audioStudioBtn.type = 'button';
    audioStudioBtn.id = 'open-audio-studio-btn';
    audioStudioBtn.className = 'secondary';
    audioStudioBtn.style.cssText = 'padding:5px 10px;font-size:.76rem;font-weight:700;white-space:nowrap;background:#000000;color:#ffffff;border:1px solid #000000;border-radius:6px;cursor:pointer;';
    audioStudioBtn.title = 'Open Millisecond Waveform Audio Review Studio (.md + Gemini Cloud Agent Bridge)';
    audioStudioBtn.textContent = '🎛️ Audio Studio';
    audioStudioBtn.addEventListener('click', () => {
      window.open('/audio-studio', '_blank', 'noopener,noreferrer');
    });

    const swarmBtn = document.createElement('button');
    swarmBtn.type = 'button';
    swarmBtn.id = 'open-swarm-sandbox-btn';
    swarmBtn.className = 'secondary';
    swarmBtn.style.cssText = 'padding:5px 10px;font-size:.76rem;font-weight:700;white-space:nowrap;background:#000000;color:#ffffff;border:1px solid #000000;border-radius:6px;cursor:pointer;';
    swarmBtn.title = 'Open Silent Win32 Virtual Desktop & Second-Screen Cloud Gemini Swarm Sandbox (Carbon + Parallel Hydrogen)';
    swarmBtn.textContent = '🕶️ Silent Swarm';
    swarmBtn.addEventListener('click', () => {
      window.open('/swarm-sandbox', '_blank', 'noopener,noreferrer');
    });

    const setupBtn = document.createElement('button');
    setupBtn.type = 'button';
    setupBtn.id = 'setup-ides-btn';
    setupBtn.className = 'secondary';
    setupBtn.style.cssText = 'padding:5px 10px;font-size:.76rem;font-weight:600;white-space:nowrap;';
    setupBtn.title = 'Auto-detect and configure installed IDEs (Antigravity, VS Code, Cursor, Claude, Windsurf, Zed)';
    setupBtn.textContent = '🔌 Auto-Setup IDEs';

    bar.replaceChildren(input, badge, swarmBtn, audioStudioBtn, setupBtn);
    grid.parentNode.insertBefore(bar, grid);

    const runFilter = () => applyWorkspaceCardFilter(grid, input.value, badge);
    input.addEventListener('input', runFilter);

    const observer = new MutationObserver(runFilter);
    observer.observe(grid, { childList: true });
    runFilter();

    document.addEventListener('keydown', (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
        ev.preventDefault();
        input.focus();
        input.select();
      }
    });

    setupBtn.addEventListener('click', async () => {
      setupBtn.disabled = true;
      const origText = setupBtn.textContent;
      setupBtn.textContent = 'Configuring…';
      const msgEl = document.getElementById('message');
      try {
        const res = await fetch('/api/setup-ides', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'IDE setup failed');
        const names = (data.results || []).map((r) => r.label).join(', ');
        if (msgEl) msgEl.textContent = `Configured ${data.updatedCount || 0} IDE(s): ${names || 'none detected'}`;
      } catch (err) {
        if (msgEl) msgEl.textContent = err.message || String(err);
      } finally {
        setupBtn.disabled = false;
        setupBtn.textContent = origText;
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountEnhancements);
  } else {
    mountEnhancements();
  }
})();
