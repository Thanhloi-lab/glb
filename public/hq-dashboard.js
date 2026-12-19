/**
 * hq-dashboard.js — Computer MCP Headquarter (HQ) Interactive Live Topology Map,
 * Chronological Project Code-Name Sidebar Sync, 1-Click Virtual Screen Window Controller,
 * Cross-Account Log Exporter / Agent Evaluator, and Integrated Mobile Studio Gallery.
 * Pure DOM APIs (zero untrusted innerHTML); preserves #ffffff / #000000 button contrast.
 */
(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const state = {
    activeView: 'hq_main', // 'hq_main' | 'windows' | 'gallery' | 'logs' | 'classic' | 'all'
    connFilter: 'all', // 'all' | 'live' | 'past' | 'issue'
    selectedProjectCode: 'all',
    projectSearch: '',
    archiveExpanded: false,
    galleryKindFilter: 'all',
    mapZoom: 1,
    mapPanX: 0,
    mapPanY: 0,
    activeConnectorDetail: null,
    overview: null,
    logsPayload: null,
    galleryPayload: null,
    loadingLogs: false,
    loadingGallery: false
  };

  const ACCOUNT_COLORS = ['#38bdf8', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#fb923c'];
  function colorForAccount(acct) {
    const s = String(acct || 'default');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return ACCOUNT_COLORS[Math.abs(h) % ACCOUNT_COLORS.length];
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'style') node.style.cssText = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
      else node.setAttribute(k, String(v));
    }
    for (const c of children) {
      if (c === null || c === undefined) continue;
      node.append(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }

  function svgEl(tag, attrs = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
    for (const c of children) {
      if (c) node.appendChild(c);
    }
    return node;
  }

  function announceStatus(msg) {
    const banner = document.getElementById('hq-live-toast');
    if (banner) banner.textContent = msg;
    const legacyMsg = document.getElementById('message');
    if (legacyMsg) legacyMsg.textContent = msg;
  }

  function makeSvgIcon(pathMarkup) {
    const svg = svgEl('svg', {
      viewBox: '0 0 24 24',
      width: '16',
      height: '16',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    });
    for (const spec of pathMarkup) {
      svg.appendChild(svgEl(spec.tag, spec.attrs));
    }
    return svg;
  }

  const VIEW_ICONS = {
    hq_main: [
      { tag: 'circle', attrs: { cx: '12', cy: '5', r: '2.5' } },
      { tag: 'circle', attrs: { cx: '5', cy: '19', r: '2.5' } },
      { tag: 'circle', attrs: { cx: '19', cy: '19', r: '2.5' } },
      { tag: 'path', attrs: { d: 'M12 7.5V12m0 0L6.8 17.2M12 12l5.2 5.2' } }
    ],
    windows: [
      { tag: 'rect', attrs: { x: '2', y: '3', width: '20', height: '14', rx: '2' } },
      { tag: 'line', attrs: { x1: '8', y1: '21', x2: '16', y2: '21' } },
      { tag: 'line', attrs: { x1: '12', y1: '17', x2: '12', y2: '21' } }
    ],
    gallery: [
      { tag: 'rect', attrs: { x: '3', y: '3', width: '18', height: '18', rx: '2' } },
      { tag: 'circle', attrs: { cx: '8.5', cy: '8.5', r: '1.5' } },
      { tag: 'polyline', attrs: { points: '21 15 16 10 5 21' } }
    ],
    logs: [
      { tag: 'path', attrs: { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' } },
      { tag: 'polyline', attrs: { points: '14 2 14 8 20 8' } },
      { tag: 'line', attrs: { x1: '8', y1: '13', x2: '16', y2: '13' } },
      { tag: 'line', attrs: { x1: '8', y1: '17', x2: '13', y2: '17' } }
    ],
    classic: [
      { tag: 'line', attrs: { x1: '4', y1: '21', x2: '4', y2: '14' } },
      { tag: 'line', attrs: { x1: '4', y1: '10', x2: '4', y2: '3' } },
      { tag: 'line', attrs: { x1: '12', y1: '21', x2: '12', y2: '12' } },
      { tag: 'line', attrs: { x1: '12', y1: '8', x2: '12', y2: '3' } },
      { tag: 'line', attrs: { x1: '20', y1: '21', x2: '20', y2: '16' } },
      { tag: 'line', attrs: { x1: '20', y1: '12', x2: '20', y2: '3' } },
      { tag: 'line', attrs: { x1: '1', y1: '14', x2: '7', y2: '14' } },
      { tag: 'line', attrs: { x1: '9', y1: '8', x2: '15', y2: '8' } },
      { tag: 'line', attrs: { x1: '17', y1: '16', x2: '23', y2: '16' } }
    ],
    all: [
      { tag: 'rect', attrs: { x: '3', y: '3', width: '7', height: '7', rx: '1' } },
      { tag: 'rect', attrs: { x: '14', y: '3', width: '7', height: '7', rx: '1' } },
      { tag: 'rect', attrs: { x: '14', y: '14', width: '7', height: '7', rx: '1' } },
      { tag: 'rect', attrs: { x: '3', y: '14', width: '7', height: '7', rx: '1' } }
    ]
  };

  function buildShellDom(root) {
    // Populate icon-first view switcher inside the unified top header bar
    const topViewsHost = document.getElementById('hq-top-views');
    if (topViewsHost) {
      topViewsHost.replaceChildren(
        makeViewTab('hq_main', 'Live HQ Topology Map & Projects'),
        makeViewTab('windows', 'Windows & 1-Click Virtual Screen'),
        makeViewTab('gallery', 'Studio & Mobile Gallery'),
        makeViewTab('logs', 'Cross-Account Project Logs & Eval'),
        makeViewTab('classic', 'Server & Workspace Controls'),
        makeViewTab('all', 'Show All Panels')
      );
    }
    const syncBtn = document.getElementById('hq-sync-btn');
    if (syncBtn && !syncBtn.dataset.hqWired) {
      syncBtn.dataset.hqWired = '1';
      syncBtn.addEventListener('click', () => refreshHqAll(true));
    }

    // Left Interactive SVG Topology Map
    const mapToolbar = el('div', { className: 'hq-map-toolbar' }, [
      el('div', { className: 'hq-map-legend' }, [
        el('span', { className: 'hq-legend-item', title: 'Live active connection with animated traffic dots' }, [
          el('span', { style: 'display:inline-block;width:16px;height:3px;background:#10b981;border-radius:2px;' }),
          'Live'
        ]),
        el('span', { className: 'hq-legend-item', title: 'Past historical connection (long dashed)' }, [
          el('span', { style: 'display:inline-block;width:16px;height:0;border-top:2px dashed #94a3b8;' }),
          'Past'
        ]),
        el('span', { className: 'hq-legend-item', title: 'Connection issue or Allow wait' }, [
          el('span', { style: 'display:inline-block;width:16px;height:3px;background:#f43f5e;border-radius:2px;' }),
          'Issue'
        ]),
        el('span', { id: 'hq-driver-chip', className: 'hq-legend-item', style: 'color:#93c5fd;', title: 'Autonomous virtual screen & Cua/UIA driver status' }, ['Virtual Screen Ready'])
      ]),
      el('div', { className: 'hq-map-filters', role: 'group', 'aria-label': 'Filter map connections and zoom' }, [
        makeConnFilterBtn('all', 'All', 'Show all live, past, and issue links'),
        makeConnFilterBtn('live', 'Live', 'Show only active and connected links'),
        makeConnFilterBtn('past', 'Past', 'Show only past historical dashed links'),
        makeConnFilterBtn('issue', 'Issues', 'Show only links with issues or Allow waits'),
        el('div', { className: 'hq-zoom-controls', role: 'group', 'aria-label': 'Zoom topology chart' }, [
          el('button', {
            type: 'button',
            id: 'hq-zoom-out-btn',
            className: 'hq-zoom-btn',
            title: 'Zoom out chart (−)',
            'aria-label': 'Zoom out chart',
            onClick: () => adjustMapZoom(-0.2)
          }, ['−']),
          el('span', {
            id: 'hq-zoom-readout',
            className: 'hq-zoom-readout',
            title: 'Click to reset zoom to 100% fit',
            onClick: () => resetMapZoom()
          }, ['100%']),
          el('button', {
            type: 'button',
            id: 'hq-zoom-in-btn',
            className: 'hq-zoom-btn',
            title: 'Zoom in chart (+)',
            'aria-label': 'Zoom in chart',
            onClick: () => adjustMapZoom(0.2)
          }, ['+'])
        ]),
        el('button', {
          type: 'button',
          className: 'hq-filter-chip',
          title: 'Reset project focus and zoom',
          onClick: () => {
            resetMapZoom();
            selectProject('all', { scrollSidebar: false });
          }
        }, ['Reset'])
      ])
    ]);

    const svgTooltip = el('div', { id: 'hq-svg-tooltip', className: 'hq-svg-tooltip', role: 'tooltip' });
    const svgScroll = el('div', { id: 'hq-svg-scroll', className: 'hq-svg-scroll' });
    const mapPanel = el('div', { className: 'hq-map-panel', style: 'position:relative;' }, [mapToolbar, svgScroll, svgTooltip]);

    // Right Fixed-Height Scrollable Project Code-Name & Path Panel
    const searchInput = el('input', {
      id: 'hq-project-search',
      type: 'search',
      placeholder: 'Find code name (P01) or workspace path…',
      'aria-label': 'Search project code names or directory paths',
      onInput: (e) => {
        state.projectSearch = e.target.value || '';
        renderProjectSidebar();
      }
    });

    const sidebarPanel = el('aside', { className: 'hq-sidebar-panel', 'aria-label': 'Chronological project code names and directory paths' }, [
      el('div', { className: 'hq-sidebar-header' }, [
        el('div', { className: 'hq-sidebar-title-row' }, [
          el('strong', { style: 'font-size:0.82rem;color:#0f172a;', textContent: 'Chronological Project Registry' }),
          el('span', { id: 'hq-proj-count-badge', className: 'hq-badge code', textContent: '0 projects' })
        ]),
        searchInput
      ]),
      el('div', { id: 'hq-project-sidebar-list', className: 'hq-project-list' })
    ]);

    const heroGrid = el('div', { id: 'hq-section-map', className: 'hq-hero-grid' }, [mapPanel, sidebarPanel]);

    // Windows & 1-Click Virtual Screen Panel
    const windowsPanel = el('section', { id: 'hq-section-windows', className: 'hq-subpanel', 'aria-labelledby': 'hq-win-heading' }, [
      el('div', { className: 'hq-subpanel-hdr' }, [
        el('div', {}, [
          el('h2', { id: 'hq-win-heading', textContent: 'Active Agent Windows, Browser Tabs & 1-Click Virtual Screen Teleport' }),
          el('p', { textContent: 'Move any window or tab requiring continuous Allow clicks to the hidden/second virtual screen and recall it back in one click.' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
          el('button', {
            type: 'button',
            onClick: () => runWindowAction({ action: 'uia_click_allow' }, 'Ran Cua-style background UIA Allow button sweep (0 cursor steal)')
          }, ['🤖 Background UIA Allow Sweep']),
          el('button', {
            type: 'button',
            className: 'secondary',
            onClick: () => runWindowAction({ action: 'start_hidden_desktop' }, 'Started Silent Win32 Virtual Desktop (WinSta0\\ComputerMCP_Sandbox)')
          }, ['🕶️ Launch Hidden Virtual Desktop']),
          el('button', {
            type: 'button',
            className: 'secondary',
            onClick: () => window.open('/swarm-sandbox', '_blank', 'noopener,noreferrer')
          }, ['Open Swarm Console ↗'])
        ])
      ]),
      el('div', { id: 'hq-windows-grid', className: 'hq-win-grid' })
    ]);

    // Unified Cross-Account Project Logs & Agent Evaluation Panel
    const logsPanel = el('section', { id: 'hq-section-logs', className: 'hq-subpanel', 'aria-labelledby': 'hq-logs-heading' }, [
      el('div', { className: 'hq-subpanel-hdr' }, [
        el('div', {}, [
          el('h2', { id: 'hq-logs-heading', textContent: 'Cross-Account Project Logs & Agent Evaluation Digest' }),
          el('p', { id: 'hq-logs-subtitle', textContent: 'Aggregated tool admissions, completions, and errors across all Google accounts and MCP nodes.' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' }, [
          el('input', {
            id: 'hq-logs-search',
            type: 'search',
            placeholder: 'Filter account, tool, or file…',
            'aria-label': 'Filter cross-account project logs',
            style: 'width:210px;padding:5px 9px;font-size:0.76rem;',
            onInput: () => loadProjectLogs()
          }),
          el('button', {
            type: 'button',
            onClick: () => downloadProjectLogs('jsonl')
          }, ['⬇ Export JSONL']),
          el('button', {
            type: 'button',
            className: 'secondary',
            onClick: () => downloadProjectLogs('md')
          }, ['⬇ Export Eval (.md)']),
          el('button', {
            type: 'button',
            className: 'secondary',
            onClick: () => copyAgentEvalPrompt()
          }, ['📋 Copy Agent Eval Access'])
        ])
      ]),
      el('div', { id: 'hq-eval-kpis', className: 'hq-eval-kpis' }),
      el('div', { className: 'hq-log-table-wrap' }, [
        el('table', { className: 'hq-log-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { textContent: 'Time' }),
              el('th', { textContent: 'Node' }),
              el('th', { textContent: 'Account / Agent' }),
              el('th', { textContent: 'Project' }),
              el('th', { textContent: 'Tool & Phase' }),
              el('th', { textContent: 'Outcome / Summary' })
            ])
          ]),
          el('tbody', { id: 'hq-logs-tbody' })
        ])
      ])
    ]);

    // Integrated Studio & Mobile Gallery Panel
    const galleryPanel = el('section', { id: 'hq-section-gallery', className: 'hq-subpanel', 'aria-labelledby': 'hq-gallery-heading' }, [
      el('div', { className: 'hq-subpanel-hdr' }, [
        el('div', {}, [
          el('h2', { id: 'hq-gallery-heading', textContent: 'Integrated Studio & Mobile Gallery' }),
          el('p', { textContent: 'Unified renders, cloud captures, videos, audio waveforms, and 3D models imported across workspaces and mobile studio.' })
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
          makeGalleryKindBtn('all', 'All Media'),
          makeGalleryKindBtn('image', 'Images'),
          makeGalleryKindBtn('video', 'Videos'),
          makeGalleryKindBtn('audio', 'Audio'),
          makeGalleryKindBtn('model3d', '3D GLB'),
          el('button', {
            type: 'button',
            id: 'hq-open-mobile-bundle-btn',
            className: 'secondary',
            onClick: () => openSignedMobileGallery()
          }, ['📱 Open Mobile Gallery ↗']),
          el('button', {
            type: 'button',
            onClick: () => window.open('/audio-studio', '_blank', 'noopener,noreferrer')
          }, ['🎛️ Audio Studio ↗'])
        ])
      ]),
      el('div', { id: 'hq-gallery-grid', className: 'hq-gallery-grid' })
    ]);

    // Lightbox Modal
    const lightbox = el('div', {
      id: 'hq-lightbox',
      className: 'hq-lightbox',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Studio media preview',
      onClick: (ev) => {
        if (ev.target.id === 'hq-lightbox') closeLightbox();
      }
    }, [
      el('div', { className: 'hq-lightbox-inner' }, [
        el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;' }, [
          el('strong', { id: 'hq-lb-title', style: 'font-size:0.88rem;' }),
          el('div', { style: 'display:flex;gap:6px;' }, [
            el('a', { id: 'hq-lb-download', className: 'button', href: '#', download: '', textContent: '⬇ Download Original' }),
            el('button', { type: 'button', className: 'secondary', onClick: closeLightbox }, ['Close'])
          ])
        ]),
        el('div', { id: 'hq-lb-stage', style: 'background:#0f172a;border-radius:10px;min-height:320px;max-height:72vh;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:8px;' })
      ])
    ]);

    // Connector Detail & Diagnostic Popup Modal
    const connModal = el('div', {
      id: 'hq-conn-modal',
      className: 'hq-conn-modal-backdrop',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'hq-conn-modal-title',
      onClick: (ev) => {
        if (ev.target.id === 'hq-conn-modal') closeConnectorModal();
      }
    }, [
      el('div', { className: 'hq-conn-modal' }, [
        el('div', { className: 'hq-conn-modal-hdr' }, [
          el('div', { style: 'display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;' }, [
            el('strong', { id: 'hq-conn-modal-title', style: 'font-size:0.9rem;color:#ffffff;' }),
            el('span', { id: 'hq-conn-modal-badge', className: 'hq-badge' })
          ]),
          el('button', {
            type: 'button',
            onClick: closeConnectorModal,
            'aria-label': 'Close connection inspector'
          }, ['✕ Close'])
        ]),
        el('div', { id: 'hq-conn-modal-body', className: 'hq-conn-modal-body' }),
        el('div', { id: 'hq-conn-modal-footer', className: 'hq-conn-modal-footer' })
      ])
    ]);

    root.replaceChildren(heroGrid, windowsPanel, logsPanel, galleryPanel, lightbox, connModal);
    wireMapZoomAndPan();
    applyActiveViewVisibility();
  }

  function makeViewTab(viewId, tooltipLabel) {
    return el('button', {
      type: 'button',
      role: 'tab',
      'data-hq-view': viewId,
      'data-tip': tooltipLabel,
      title: tooltipLabel,
      'aria-label': tooltipLabel,
      'aria-selected': state.activeView === viewId ? 'true' : 'false',
      className: 'hq-icon-btn' + (state.activeView === viewId ? ' is-active' : ''),
      onClick: () => {
        state.activeView = viewId;
        document.querySelectorAll('[data-hq-view]').forEach((b) => {
          const active = b.getAttribute('data-hq-view') === viewId;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        applyActiveViewVisibility();
      }
    }, [makeSvgIcon(VIEW_ICONS[viewId] || VIEW_ICONS.hq_main)]);
  }

  function makeConnFilterBtn(filterId, label, tip) {
    return el('button', {
      type: 'button',
      'data-conn-filter': filterId,
      title: tip || label,
      className: 'hq-filter-chip' + (state.connFilter === filterId ? ' is-selected' : ''),
      onClick: () => {
        state.connFilter = filterId;
        document.querySelectorAll('[data-conn-filter]').forEach((b) => {
          b.classList.toggle('is-selected', b.getAttribute('data-conn-filter') === filterId);
        });
        renderTopologySvg();
      }
    }, [label]);
  }

  function makeGalleryKindBtn(kind, label) {
    return el('button', {
      type: 'button',
      'data-gal-kind': kind,
      className: kind === state.galleryKindFilter ? 'secondary' : '',
      style: 'padding:5px 9px;font-size:0.74rem;',
      onClick: () => {
        state.galleryKindFilter = kind;
        document.querySelectorAll('[data-gal-kind]').forEach((b) => {
          b.classList.toggle('secondary', b.getAttribute('data-gal-kind') === kind);
        });
        renderGalleryGrid();
      }
    }, [label]);
  }

  function applyActiveViewVisibility() {
    const v = state.activeView;
    const mapSec = document.getElementById('hq-section-map');
    const winSec = document.getElementById('hq-section-windows');
    const logSec = document.getElementById('hq-section-logs');
    const galSec = document.getElementById('hq-section-gallery');
    const classicGrid = document.querySelector('.priority-grid');

    if (mapSec) mapSec.style.display = (v === 'hq_main' || v === 'all') ? '' : 'none';
    if (winSec) winSec.style.display = (v === 'windows' || v === 'all') ? '' : 'none';
    if (logSec) logSec.style.display = (v === 'logs' || v === 'all') ? '' : 'none';
    if (galSec) galSec.style.display = (v === 'gallery' || v === 'all') ? '' : 'none';
    if (classicGrid) classicGrid.classList.toggle('hq-classic-hidden', !(v === 'classic' || v === 'all'));
    document.body.classList.toggle('hq-one-window', v === 'hq_main');
    document.body.classList.toggle('hq-has-open-drawer', !!document.querySelector('.drawer-panel.open'));
  }

  const TOPO_SVG_W = 1160;
  const TOPO_SVG_H = 640;

  function applyMapViewBox() {
    const svg = document.querySelector('#hq-svg-scroll .hq-topology-svg');
    const readout = document.getElementById('hq-zoom-readout');
    const wrap = document.getElementById('hq-svg-scroll');
    const z = Math.max(0.6, Math.min(3.0, Number(state.mapZoom) || 1));
    state.mapZoom = z;
    const vbW = TOPO_SVG_W / z;
    const vbH = TOPO_SVG_H / z;
    const maxPanX = Math.max(0, (TOPO_SVG_W - vbW) / 2 + 120);
    const maxPanY = Math.max(0, (TOPO_SVG_H - vbH) / 2 + 80);
    state.mapPanX = Math.max(-maxPanX, Math.min(maxPanX, Number(state.mapPanX) || 0));
    state.mapPanY = Math.max(-maxPanY, Math.min(maxPanY, Number(state.mapPanY) || 0));
    const vx = (TOPO_SVG_W - vbW) / 2 + state.mapPanX;
    const vy = (TOPO_SVG_H - vbH) / 2 + state.mapPanY;
    if (svg) svg.setAttribute('viewBox', `${vx.toFixed(1)} ${vy.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`);
    if (readout) readout.textContent = `${Math.round(z * 100)}%`;
    if (wrap) wrap.classList.toggle('is-pannable', z > 1.01);
  }

  function adjustMapZoom(delta) {
    state.mapZoom = Math.max(0.6, Math.min(3.0, Number((state.mapZoom + delta).toFixed(2))));
    if (state.mapZoom <= 1.01) {
      state.mapPanX = 0;
      state.mapPanY = 0;
    }
    applyMapViewBox();
  }

  function resetMapZoom() {
    state.mapZoom = 1;
    state.mapPanX = 0;
    state.mapPanY = 0;
    applyMapViewBox();
  }

  function wireMapZoomAndPan() {
    const wrap = document.getElementById('hq-svg-scroll');
    if (!wrap || wrap.dataset.zoomWired) return;
    wrap.dataset.zoomWired = '1';

    wrap.addEventListener('wheel', (ev) => {
      const canNativePageScroll = document.documentElement.scrollHeight > window.innerHeight + 4;
      const shouldZoom = ev.ctrlKey || ev.metaKey || (!canNativePageScroll && !document.body.classList.contains('hq-has-open-drawer'));
      if (!shouldZoom) return;
      ev.preventDefault();
      const step = ev.deltaY < 0 ? 0.16 : -0.16;
      adjustMapZoom(step);
    }, { passive: false });

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origPanX = 0;
    let origPanY = 0;

    wrap.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || state.mapZoom <= 1.01) return;
      if (ev.target.closest('.hq-svg-node, .hq-conn-bundle')) return;
      dragging = true;
      startX = ev.clientX;
      startY = ev.clientY;
      origPanX = state.mapPanX;
      origPanY = state.mapPanY;
      wrap.classList.add('is-panning');
      try { wrap.setPointerCapture(ev.pointerId); } catch {}
    });

    wrap.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const rect = wrap.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const vbW = TOPO_SVG_W / state.mapZoom;
      const vbH = TOPO_SVG_H / state.mapZoom;
      const dx = ((ev.clientX - startX) / rect.width) * vbW;
      const dy = ((ev.clientY - startY) / rect.height) * vbH;
      state.mapPanX = origPanX - dx;
      state.mapPanY = origPanY - dy;
      applyMapViewBox();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      wrap.classList.remove('is-panning');
    };
    wrap.addEventListener('pointerup', endDrag);
    wrap.addEventListener('pointercancel', endDrag);
  }

  function renderNodeStrip() {
    const chip = document.getElementById('hq-driver-chip');
    if (!chip || !state.overview) return;
    const sb = state.overview.sandbox || {};
    const cua = state.overview.cuaDriver || {};
    const virtualWins = (state.overview.windows || []).filter((w) => w.placement !== 'main_screen' && w.placement !== 'minimized').length;
    chip.textContent = `Virtual: ${virtualWins} · ${sb.online ? 'HDESK ON' : 'UIA+CDP'}`;
    chip.title = `Win32 CreateDesktopW + Chrome MV3/CDP + Windows UIA Allow Clicker${cua.cuaCliInstalled ? ' + cua-driver CLI' : ''}`;
  }

  function showSvgTooltip(ev, title, sub, meta) {
    const tip = document.getElementById('hq-svg-tooltip');
    const panel = tip?.parentElement;
    if (!tip || !panel) return;
    tip.replaceChildren(
      el('strong', { textContent: title }),
      sub ? el('div', { className: 'tt-sub', textContent: sub }) : null,
      meta ? el('div', { className: 'tt-meta', textContent: meta }) : null
    );
    const pr = panel.getBoundingClientRect();
    const x = Math.min(Math.max(10, ev.clientX - pr.left + 14), Math.max(10, pr.width - 320));
    const y = Math.min(Math.max(42, ev.clientY - pr.top + 14), Math.max(42, pr.height - 96));
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.add('is-visible');
  }

  function hideSvgTooltip() {
    const tip = document.getElementById('hq-svg-tooltip');
    if (tip) tip.classList.remove('is-visible');
  }

  let activeDotChains = [];
  let dotWaveRafId = null;
  let dotWaveLastTs = 0;

  function applyDotWaveFrame(chain, headIdx) {
    const { dots, color, baseR, tailLen } = chain;
    const n = dots.length;
    if (!n) return;
    const head = ((Math.floor(headIdx) % n) + n) % n;
    for (let i = 0; i < n; i++) {
      const dot = dots[i];
      const lag = ((head - i) % n + n) % n;
      if (lag === 0) {
        // Lead dot: +20% enlarged with highlighted white outline
        dot.setAttribute('r', (baseR * 1.2).toFixed(2));
        dot.setAttribute('fill', color);
        dot.setAttribute('fill-opacity', '1');
        dot.setAttribute('stroke', '#ffffff');
        dot.setAttribute('stroke-opacity', '1');
        dot.setAttribute('stroke-width', '1.75');
      } else if (lag <= tailLen) {
        // 10 trailing dots: smooth size + color + outline gradient back to normal faint state
        const t = 1 - (lag / (tailLen + 1));
        dot.setAttribute('r', (baseR * (1 + 0.2 * t)).toFixed(2));
        dot.setAttribute('fill', color);
        dot.setAttribute('fill-opacity', (0.24 + 0.76 * t).toFixed(2));
        dot.setAttribute('stroke', lag <= 3 ? '#ffffff' : color);
        dot.setAttribute('stroke-opacity', (0.36 + 0.64 * t).toFixed(2));
        dot.setAttribute('stroke-width', (0.85 + 0.85 * t).toFixed(2));
      } else {
        // Normal faint baseline dot
        dot.setAttribute('r', baseR.toFixed(2));
        dot.setAttribute('fill', color);
        dot.setAttribute('fill-opacity', '0.24');
        dot.setAttribute('stroke', color);
        dot.setAttribute('stroke-opacity', '0.36');
        dot.setAttribute('stroke-width', '0.85');
      }
    }
  }

  function stepDotWaveLoop(ts) {
    if (!activeDotChains.length) {
      dotWaveRafId = null;
      return;
    }
    if (!document.hidden && (ts - dotWaveLastTs) >= 45) {
      const dt = dotWaveLastTs ? Math.min(0.15, (ts - dotWaveLastTs) / 1000) : 0.045;
      dotWaveLastTs = ts;
      for (const chain of activeDotChains) {
        chain.head += chain.speed * dt;
        applyDotWaveFrame(chain, chain.head);
      }
    }
    dotWaveRafId = window.requestAnimationFrame(stepDotWaveLoop);
  }

  function resetDotChainAnimator() {
    activeDotChains = [];
    if (dotWaveRafId !== null) {
      window.cancelAnimationFrame(dotWaveRafId);
      dotWaveRafId = null;
    }
    dotWaveLastTs = 0;
  }

  function ensureDotChainAnimatorRunning() {
    if (activeDotChains.length && dotWaveRafId === null) {
      dotWaveLastTs = 0;
      dotWaveRafId = window.requestAnimationFrame(stepDotWaveLoop);
    }
  }

  function renderTopologySvg() {
    const wrap = document.getElementById('hq-svg-scroll');
    if (!wrap || !state.overview) return;
    resetDotChainAnimator();

    const statusOrder = { issue: 0, active: 1, idle: 2, past: 3 };
    const agents = [...(state.overview.agents || [])].sort((a, b) => {
      const sa = statusOrder[a.status] ?? 4;
      const sb = statusOrder[b.status] ?? 4;
      if (sa !== sb) return sa - sb;
      return (b.lastSeenMs || 0) - (a.lastSeenMs || 0);
    });
    const nodes = state.overview.nodes || [];
    const allRealProjects = state.overview.projects || [];
    const activeRecentProjects = allRealProjects.filter((p) => !p.isArchived);
    const archivedProjects = allRealProjects.filter((p) => p.isArchived);
    const archivedCodeSet = new Set(archivedProjects.map((p) => p.codeName));

    // Build visible bottom-row projects: active/recent first + SYS-PC + either 1 big ARCHIVE node or revealed archived items
    const projects = [...activeRecentProjects, state.overview.unlinkedProject].filter(Boolean);
    if (archivedProjects.length > 0) {
      if (!state.archiveExpanded) {
        const archPast = archivedProjects.reduce((s, p) => s + (p.pastConnections || 0), 0);
        const archNodes = [...new Set(archivedProjects.flatMap((p) => p.nodes || []))];
        projects.push({
          codeName: 'ARCHIVE',
          name: `${archivedProjects.length} Archived (>14d)`,
          path: `Inactive >14 days (${archivedProjects.map((p) => p.codeName).slice(0, 6).join(', ')}${archivedProjects.length > 6 ? '…' : ''})`,
          isArchiveGroup: true,
          archivedCount: archivedProjects.length,
          activeConnections: 0,
          pastConnections: archPast,
          issueCount: 0,
          nodes: archNodes.length ? archNodes : ['NODE-PRIMARY']
        });
      } else {
        projects.push(...archivedProjects);
        projects.push({
          codeName: 'ARCHIVE_HIDE',
          name: 'Hide Archive',
          path: 'Collapse >14d archived projects back into a single Archive node',
          isArchiveToggle: true,
          archivedCount: archivedProjects.length,
          activeConnections: 0,
          pastConnections: 0,
          issueCount: 0,
          nodes: []
        });
      }
    }

    let conns = state.overview.connections || [];

    if (state.connFilter === 'live') conns = conns.filter((c) => c.status === 'active' || c.status === 'idle');
    else if (state.connFilter === 'past') conns = conns.filter((c) => c.status === 'past');
    else if (state.connFilter === 'issue') conns = conns.filter((c) => c.status === 'issue');

    // Screen-fitted high-clarity canvas (1160x640) matching the expanded viewport height
    const svgW = 1160;
    const svgH = 640;
    const padX = 22;
    const usableW = svgW - padX * 2;

    const agentRows = agents.length <= 5 ? 1 : (agents.length <= 12 ? 2 : 3);
    const agentCols = Math.max(1, Math.ceil(agents.length / agentRows));
    const agentGapX = agentCols >= 6 ? 8 : 14;
    const maxFitAgentW = Math.floor((usableW - Math.max(0, agentCols - 1) * agentGapX) / agentCols);
    const agentCardW = Math.min(204, maxFitAgentW);
    const agentCardH = agentRows === 1 ? 64 : (agentRows === 2 ? 54 : 44);
    const agentGapY = 8;
    const agentBandY = 10;
    const agentBandH = 24 + agentRows * agentCardH + Math.max(0, agentRows - 1) * agentGapY + 10;

    const nodeBandY = agentBandY + agentBandH + 34;
    const nodeBandH = 98;
    const nodeGapX = nodes.length >= 3 ? 64 : 84;
    const nodeCardW = Math.min(272, Math.floor((usableW - Math.max(0, nodes.length - 1) * nodeGapX) / Math.max(1, nodes.length)));
    const nodeCardH = 74;
    const nodeCenterY = nodeBandY + Math.floor(nodeBandH / 2);

    const projRows = projects.length <= 10 ? 1 : (projects.length <= 24 ? 2 : 3);
    const projCols = Math.max(1, Math.ceil(projects.length / projRows));
    const projGapX = projCols >= 11 ? 6 : 8;
    const maxFitProjW = Math.floor((usableW - Math.max(0, projCols - 1) * projGapX) / projCols);
    const projCardW = Math.min(112, maxFitProjW);
    const projBandY = nodeBandY + nodeBandH + 38;
    const projBandH = svgH - projBandY - 10;
    const projCardH = projRows === 1 ? 82 : (projRows === 2 ? Math.min(76, Math.floor((projBandH - 46) / 2)) : Math.min(54, Math.floor((projBandH - 48) / 3)));

    const svg = svgEl('svg', {
      class: 'hq-topology-svg',
      width: '100%',
      height: '100%',
      viewBox: `0 0 ${svgW} ${svgH}`,
      preserveAspectRatio: 'xMidYMid meet',
      role: 'img',
      'aria-label': 'Interactive live map from Cloud Accounts and Agents to Local MCP Servers and Project Code Names'
    });

    // Tier guide bands:
    // 1) Top block keeps label at top-left; 2) Middle server block omits header line; 3) Bottom project block shows label at bottom
    const bandGroup = svgEl('g');
    const tiers = [
      { y: agentBandY, h: agentBandH, label: 'CLOUD ACCOUNTS & AGENTS · MOST ACTIVE AT BOTTOM', labelPos: 'top' },
      { y: nodeBandY, h: nodeBandH, label: '', labelPos: 'none' },
      { y: projBandY, h: projBandH, label: 'LOCAL PROJECTS · MOST ACTIVE AT TOP · >14d ARCHIVE AT BOTTOM', labelPos: 'bottom' }
    ];
    for (const t of tiers) {
      bandGroup.appendChild(svgEl('rect', {
        x: 14, y: t.y, width: svgW - 28, height: t.h, rx: 12,
        fill: 'rgba(30, 41, 59, 0.24)'
      }));
      if (t.label && t.labelPos !== 'none') {
        const lbl = svgEl('text', {
          x: 24,
          y: t.labelPos === 'bottom' ? (t.y + t.h - 8) : (t.y + 15),
          fill: '#94a3b8', 'font-size': '10', 'font-weight': '700',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', 'letter-spacing': '0.06em'
        });
        lbl.textContent = t.label;
        bandGroup.appendChild(lbl);
      }
    }
    svg.appendChild(bandGroup);

    // Compute positions: assign MOST ACTIVE agents to the BOTTOM row of the cloud tier (closest to MCP servers!)
    const agentPos = new Map();
    agents.forEach((a, idx) => {
      const rankRow = Math.floor(idx / agentCols);
      const visualRow = (agentRows - 1) - rankRow; // bottom-most row gets idx 0..agentCols-1 (most active)
      const col = idx % agentCols;
      const itemsInRow = rankRow === agentRows - 1 ? (agents.length - rankRow * agentCols) : agentCols;
      const rowSpan = itemsInRow * agentCardW + Math.max(0, itemsInRow - 1) * agentGapX;
      const startX = (svgW - rowSpan) / 2 + agentCardW / 2;
      const y = agentBandY + 22 + agentCardH / 2 + visualRow * (agentCardH + agentGapY);
      agentPos.set(a.id, { x: startX + col * (agentCardW + agentGapX), y, data: a });
    });

    const nodePos = new Map();
    const totalNodeW = nodes.length * nodeCardW + Math.max(0, nodes.length - 1) * nodeGapX;
    const nodeStartX = (svgW - totalNodeW) / 2 + nodeCardW / 2;
    nodes.forEach((n, idx) => {
      nodePos.set(n.id, { x: nodeStartX + idx * (nodeCardW + nodeGapX), y: nodeCenterY, data: n });
    });

    const projPos = new Map();
    const projInnerTop = projBandY + 10;
    const projBottomLabelReserve = 24;
    const projInnerH = Math.max(projCardH, projBandH - 12 - projBottomLabelReserve);
    const projRowStep = projRows === 1 ? 0 : Math.floor((projInnerH - projCardH) / (projRows - 1));
    const hasCollapsedArchive = !state.archiveExpanded && archivedProjects.length > 0;
    const rawMainGrid = hasCollapsedArchive ? projects.filter((p) => !p.isArchiveGroup) : projects;
    const archiveGroupNode = hasCollapsedArchive ? projects.find((p) => p.isArchiveGroup) : null;

    // Reserve a dedicated strip right above the bottom label for the big ARCHIVE project card when collapsed
    const archiveBigH = archiveGroupNode ? 42 : 0;
    const archiveBigGap = archiveGroupNode ? 8 : 0;
    const mainProjAreaH = Math.max(projCardH, projInnerH - archiveBigH - archiveBigGap);
    const mainProjRows = rawMainGrid.length <= 10 ? 1 : (rawMainGrid.length <= 24 ? 2 : 3);
    const mainProjCols = Math.max(1, Math.ceil(rawMainGrid.length / mainProjRows));
    // Place "Unassigned" (SYS-PC) at the exact middle of the first row so any server connects cleanly
    const unlinkedItem = rawMainGrid.find((p) => p.isUnlinked);
    const mainGridProjects = unlinkedItem
      ? (() => {
          const others = rawMainGrid.filter((p) => !p.isUnlinked);
          const firstRowLen = Math.min(rawMainGrid.length, mainProjCols);
          const midIdx = Math.floor(firstRowLen / 2);
          others.splice(midIdx, 0, unlinkedItem);
          return others;
        })()
      : rawMainGrid;
    const mainProjGapX = mainProjCols >= 11 ? 6 : 8;
    const mainProjCardW = Math.min(112, Math.floor((usableW - Math.max(0, mainProjCols - 1) * mainProjGapX) / mainProjCols));
    const effProjCardW = archiveGroupNode ? mainProjCardW : projCardW;
    const effProjCardH = archiveGroupNode
      ? (mainProjRows === 1 ? Math.min(76, mainProjAreaH) : Math.min(62, Math.floor((mainProjAreaH - (mainProjRows - 1) * 8) / mainProjRows)))
      : projCardH;
    const mainRowStep = mainProjRows === 1 ? 0 : Math.floor((mainProjAreaH - effProjCardH) / (mainProjRows - 1));

    mainGridProjects.forEach((p, idx) => {
      const row = Math.floor(idx / mainProjCols);
      const col = idx % mainProjCols;
      const itemsInRow = row === mainProjRows - 1 ? (mainGridProjects.length - row * mainProjCols) : mainProjCols;
      const rowSpan = itemsInRow * effProjCardW + Math.max(0, itemsInRow - 1) * mainProjGapX;
      const startX = (svgW - rowSpan) / 2 + effProjCardW / 2;
      const y = mainProjRows === 1
        ? projInnerTop + mainProjAreaH / 2
        : projInnerTop + effProjCardH / 2 + row * mainRowStep;
      projPos.set(p.codeName, { x: startX + col * (effProjCardW + mainProjGapX), y, row, w: effProjCardW, h: effProjCardH, data: p });
    });

    if (archiveGroupNode) {
      const bigW = Math.min(340, usableW - 40);
      const bigY = projBandY + projBandH - projBottomLabelReserve - archiveBigH / 2 - 2;
      projPos.set('ARCHIVE', { x: svgW / 2, y: bigY, row: mainProjRows, w: bigW, h: archiveBigH, data: archiveGroupNode });
    }

    // Draw Connectors (Agent -> MCP Server -> Project Code Name)
    const connGroup = svgEl('g');
    const selectedCode = state.selectedProjectCode;
    const aHalfH = agentCardH / 2;
    const nHalfH = nodeCardH / 2;
    const pHalfH = projCardH / 2;

    function spotlightConnections(attr, value) {
      const bundles = connGroup.querySelectorAll('.hq-conn-bundle');
      bundles.forEach((b) => {
        if (!attr) {
          b.style.opacity = '';
          return;
        }
        const matched = b.getAttribute(attr) === value;
        b.style.opacity = matched ? '1' : '0.14';
      });
    }

    // Helper: logarithmic traffic-volume -> line boldness (1.4px .. 6.0px)
    function trafficStrokeWidth(transferBytes, isIssue, isActive, isPast) {
      const kb = Math.max(0, Number(transferBytes || 0)) / 1024;
      const scaled = 1.45 + Math.min(4.55, Math.log2(1 + kb) * 0.72);
      if (isPast) return Math.max(1.3, Math.min(3.0, scaled * 0.65));
      if (isIssue) return Math.max(2.6, scaled);
      if (isActive) return Math.max(2.4, scaled);
      return Math.max(1.6, scaled * 0.85);
    }

    // Helper: directional arrow triangle at (ax, ay) pointing angleRad
    function buildArrowHead(ax, ay, angleRad, color, size = 6.5) {
      const x1 = ax - size * Math.cos(angleRad - 0.52);
      const y1 = ay - size * Math.sin(angleRad - 0.52);
      const x2 = ax - size * Math.cos(angleRad + 0.52);
      const y2 = ay - size * Math.sin(angleRad + 0.52);
      return svgEl('polygon', {
        points: `${ax.toFixed(1)},${ay.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`,
        fill: color,
        stroke: '#0f172a',
        'stroke-width': 0.8
      });
    }

    // Helper: build inter-server curve path between two MCP server cards
    function buildServerHopPath(fromPt, toPt, arcLift = 0) {
      const nHalfW = nodeCardW / 2;
      const dir = toPt.x >= fromPt.x ? 1 : -1;
      const isNonAdjacent = Math.abs(toPt.x - fromPt.x) > (nodeCardW + nodeGapX + 40);
      if (isNonAdjacent) {
        // Arch cleanly above/below the middle card
        const sx = fromPt.x;
        const sy = fromPt.y - nHalfH;
        const ex = toPt.x;
        const ey = toPt.y - nHalfH;
        const ctrlY = Math.min(sy, ey) - (26 + arcLift);
        return {
          d: `M ${sx} ${sy} Q ${(sx + ex) / 2} ${ctrlY}, ${ex} ${ey}`,
          mx: (sx + ex) / 2,
          my: (sy + ey) / 2 - (13 + arcLift / 2),
          angle: dir > 0 ? 0 : Math.PI
        };
      }
      const sx = fromPt.x + dir * nHalfW;
      const sy = fromPt.y + arcLift;
      const ex = toPt.x - dir * nHalfW;
      const ey = toPt.y + arcLift;
      return {
        d: `M ${sx} ${sy} L ${ex} ${ey}`,
        mx: (sx + ex) / 2,
        my: (sy + ey) / 2,
        angle: dir > 0 ? 0 : Math.PI
      };
    }

    // Helper: build an entire connector line out of evenly-spaced round dots + register 1+10 gradient wave
    function appendDotChainConnector(parentG, segDs, { color, strokeWidth, dimmed = false, speed = 16, initPhase = 0.55 }) {
      const baseR = Math.max(1.85, Math.min(3.7, strokeWidth * 0.62));
      const step = Math.max(7.2, baseR * 2.55);
      const dots = [];
      for (const segD of segDs) {
        const probePath = svgEl('path', { d: segD });
        let totalLen = 0;
        try { totalLen = probePath.getTotalLength(); } catch {}
        if (!Number.isFinite(totalLen) || totalLen <= 1) continue;
        const count = Math.max(2, Math.floor(totalLen / step));
        for (let i = 0; i <= count; i++) {
          // Avoid overlapping duplicate dot at shared segment joint
          if (dots.length > 0 && i === 0) continue;
          const pt = probePath.getPointAtLength((i / count) * totalLen);
          const dot = svgEl('circle', {
            cx: pt.x.toFixed(1),
            cy: pt.y.toFixed(1),
            r: baseR.toFixed(2),
            fill: color,
            'fill-opacity': dimmed ? '0.12' : '0.24',
            stroke: color,
            'stroke-opacity': dimmed ? '0.16' : '0.36',
            'stroke-width': '0.85'
          });
          parentG.appendChild(dot);
          dots.push(dot);
        }
      }
      if (!dimmed && dots.length >= 2) {
        const chain = {
          dots,
          color,
          baseR,
          tailLen: 10,
          speed,
          head: Math.floor(dots.length * initPhase)
        };
        applyDotWaveFrame(chain, chain.head);
        activeDotChains.push(chain);
      }
    }

    // Draw Server-to-Server Mesh Links in the middle row
    const serverLinks = state.overview.serverLinks || [];
    serverLinks.forEach((sl, sIdx) => {
      const fPt = nodePos.get(sl.fromNodeId);
      const tPt = nodePos.get(sl.toNodeId);
      if (!fPt || !tPt) return;
      const isPast = sl.status === 'past';
      const isIssue = sl.status === 'issue';
      const isActive = sl.status === 'active';
      const slColor = isIssue ? '#f43f5e' : (isActive ? '#38bdf8' : (isPast ? '#64748b' : '#0ea5e9'));
      const slW = trafficStrokeWidth(sl.transferBytes, isIssue, isActive, isPast);
      const hop = buildServerHopPath(fPt, tPt, sIdx % 2 === 0 ? -4 : 6);
      const slG = svgEl('g', {
        class: 'hq-conn-bundle is-clickable',
        'data-conn-node': sl.fromNodeId,
        tabindex: '0',
        role: 'button',
        'aria-label': `Inspect mesh link ${fPt.data.hostname} to ${tPt.data.hostname}`,
        style: 'transition:opacity 0.14s ease;'
      });
      slG.appendChild(svgEl('path', {
        d: hop.d,
        fill: 'none',
        stroke: 'transparent',
        'stroke-width': 16
      }));
      if (isPast) {
        slG.appendChild(svgEl('path', {
          d: hop.d,
          fill: 'none',
          stroke: slColor,
          'stroke-width': slW,
          opacity: 0.48,
          'stroke-dasharray': '6 4'
        }));
      } else {
        appendDotChainConnector(slG, [hop.d], {
          color: slColor,
          strokeWidth: slW,
          dimmed: false,
          speed: isActive ? 18 : 9,
          initPhase: 0.62
        });
        slG.appendChild(buildArrowHead(hop.mx + Math.cos(hop.angle) * 4, hop.my, hop.angle, slColor, 6));
      }
      const slTip = svgEl('title');
      slTip.textContent = `${sl.fromNodeId} → ${sl.toNodeId} · ${sl.label} · ${sl.transferLabel || '0 B'} (Click for details)`;
      slG.appendChild(slTip);
      slG.addEventListener('mousemove', (ev) => {
        showSvgTooltip(ev, `Mesh: ${fPt.data.hostname} → ${tPt.data.hostname}`, `${sl.label} · ${sl.transferLabel || '0 B'}`, `${sl.callCount || 0} relayed call(s) — Click to inspect`);
      });
      slG.addEventListener('mouseleave', hideSvgTooltip);
      const openSl = () => openConnectorModal({
        kind: 'server_link',
        link: sl,
        fromNode: fPt.data,
        toNode: tPt.data
      });
      slG.addEventListener('click', openSl);
      slG.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openSl(); } });
      connGroup.appendChild(slG);
    });

    conns.forEach((c, idx) => {
      const aPt = agentPos.get(c.agentId);
      const nPt = nodePos.get(c.nodeId) || nodePos.get('node1');
      const rPt = c.relayNodeId ? nodePos.get(c.relayNodeId) : null;
      const exitNodePt = rPt || nPt;
      const targetProjCode = (!state.archiveExpanded && archivedCodeSet.has(c.projectCode)) ? 'ARCHIVE' : c.projectCode;
      const pPt = projPos.get(targetProjCode);
      if (!aPt || !nPt || !pPt) return;

      const bundle = svgEl('g', {
        class: 'hq-conn-bundle is-clickable',
        'data-conn-agent': c.agentId,
        'data-conn-node': c.nodeId,
        'data-conn-relay': c.relayNodeId || '',
        'data-conn-proj': targetProjCode,
        tabindex: '0',
        role: 'button',
        'aria-label': `Inspect connection ${aPt.data.account} to ${pPt.data.codeName}`,
        style: 'transition:opacity 0.14s ease;'
      });

      const dimmed = selectedCode !== 'all' && c.projectCode !== selectedCode && targetProjCode !== selectedCode;
      const isPast = c.status === 'past';
      const isIssue = c.status === 'issue';
      const isActive = c.status === 'active';

      const strokeColor = isIssue ? '#f43f5e' : (rPt ? '#38bdf8' : (isActive ? '#10b981' : (isPast ? '#94a3b8' : '#60a5fa')));
      const strokeWidth = trafficStrokeWidth(c.transferBytes, isIssue, isActive, isPast);
      const opacity = dimmed ? 0.16 : (isPast ? 0.58 : 0.94);

      const y1Start = aPt.y + aHalfH;
      const y1End = nPt.y - nHalfH;
      const midY1 = (y1Start + y1End) / 2;

      const curPHalfH = (pPt.h || projCardH) / 2;
      const y2Start = exitNodePt.y + nHalfH;
      const y2End = pPt.y - curPHalfH;
      const midY2 = (y2Start + y2End) / 2;

      const dUpper = `M ${aPt.x} ${y1Start} C ${aPt.x} ${midY1}, ${nPt.x} ${midY1}, ${nPt.x} ${y1End}`;
      const dLower = `M ${exitNodePt.x} ${y2Start} C ${exitNodePt.x} ${midY2}, ${pPt.x} ${midY2}, ${pPt.x} ${y2End}`;
      const segs = [dUpper];

      if (rPt) {
        // Multi-hop relayed path: Agent -> Server A -> Server B (with directional arrow) -> Project
        const hop = buildServerHopPath(nPt, rPt, 2);
        segs.push(hop.d, dLower);
        if (!dimmed) {
          bundle.appendChild(buildArrowHead(hop.mx + Math.cos(hop.angle) * 5, hop.my, hop.angle, strokeColor, 7));
        }
      } else {
        segs.push(dLower);
      }

      // Wide invisible hit-target so any connector is easy to click & hover
      for (const segD of segs) {
        bundle.appendChild(svgEl('path', {
          d: segD,
          fill: 'none',
          stroke: 'transparent',
          'stroke-width': 15
        }));
      }

      if (isPast) {
        // Past connections stay subtle grey long-dashed lines
        for (const segD of segs) {
          bundle.appendChild(svgEl('path', {
            d: segD,
            fill: 'none',
            stroke: strokeColor,
            'stroke-width': strokeWidth,
            'stroke-linecap': 'round',
            'stroke-dasharray': '10 6',
            opacity
          }));
        }
      } else {
        // Active / Live / Issue connectors: entire line built of faint round dots + 1 enlarged (+20%) highlighted lead dot + 10-dot gradient wave
        appendDotChainConnector(bundle, segs, {
          color: strokeColor,
          strokeWidth,
          dimmed,
          speed: isIssue ? 22 : (isActive ? 19 : 10),
          initPhase: (0.48 + (idx % 4) * 0.13) % 0.92
        });
      }

      // Conversation Name Pill on Active / Live / Issue Connections (or selected past connection)
      const convName = String(c.conversationTitle || '').trim();
      if (convName && !dimmed && (!isPast || selectedCode === c.projectCode)) {
        const t = 0.42 + (idx % 3) * 0.1;
        const u = 1 - t;
        // Cubic Bezier point along upper connector (Agent -> MCP Server)
        const bx = (u * u * u) * aPt.x + 3 * (u * u) * t * aPt.x + 3 * u * (t * t) * nPt.x + (t * t * t) * nPt.x;
        const by = (u * u * u) * y1Start + 3 * (u * u) * t * midY1 + 3 * u * (t * t) * midY1 + (t * t * t) * y1End;
        const shortConv = convName.length > 30 ? (convName.slice(0, 29) + '…') : convName;
        const pillW = Math.min(208, Math.max(76, shortConv.length * 5.6 + 18));
        const pillH = 18;
        const clampedX = Math.min(Math.max(padX + pillW / 2, bx), svgW - padX - pillW / 2);

        const pillG = svgEl('g', { style: 'cursor:pointer;' });
        pillG.appendChild(svgEl('rect', {
          x: clampedX - pillW / 2,
          y: by - pillH / 2,
          width: pillW,
          height: pillH,
          rx: 9,
          fill: 'rgba(15, 23, 42, 0.94)',
          stroke: strokeColor,
          'stroke-width': 1.25
        }));
        const pillTxt = svgEl('text', {
          x: clampedX,
          y: by + 3.2,
          'text-anchor': 'middle',
          fill: '#f8fafc',
          'font-size': '8.8',
          'font-weight': '700',
          'font-family': 'system-ui, -apple-system, Segoe UI, sans-serif'
        });
        pillTxt.textContent = shortConv;
        pillG.appendChild(pillTxt);
        const pillTip = svgEl('title');
        pillTip.textContent = `Conversation: ${convName} (${c.projectCode})`;
        pillG.appendChild(pillTip);
        pillG.addEventListener('mousemove', (ev) => {
          const hopStr = rPt ? ` · Relay ${nPt.data.hostname} → ${rPt.data.hostname}` : '';
          showSvgTooltip(ev, `💬 ${convName}`, `${c.status.toUpperCase()} · ${c.projectCode}${hopStr}`, `Traffic: ${c.transferLabel || '0 B'} (${c.callCount || 1} calls) · ${c.issueReason || ('Last tool: ' + (c.lastTool || 'connected'))}`);
        });
        pillG.addEventListener('mouseleave', hideSvgTooltip);
        bundle.appendChild(pillG);
      }

      // Midpoint Warning Indicator if connection has an issue
      if (isIssue && !dimmed) {
        const mx = (nPt.x + pPt.x) / 2;
        const my = (y2Start + y2End) / 2;
        const warnG = svgEl('g');
        warnG.appendChild(svgEl('circle', { cx: mx, cy: my, r: 8.5, fill: '#e11d48', stroke: '#ffffff', 'stroke-width': 1.5 }));
        const bang = svgEl('text', { x: mx, y: my + 3.5, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': '10.5', 'font-weight': '900' });
        bang.textContent = '!';
        warnG.appendChild(bang);
        const tip = svgEl('title');
        tip.textContent = c.issueReason || 'Connection experiencing issue';
        warnG.appendChild(tip);
        bundle.appendChild(warnG);
      }

      const openConnDetail = (ev) => {
        if (ev) ev.stopPropagation();
        const exactProj = allRealProjects.find((pr) => pr.codeName === c.projectCode) || pPt.data;
        openConnectorModal({
          kind: 'agent_conn',
          conn: c,
          agent: aPt.data,
          node: nPt.data,
          relayNode: rPt ? rPt.data : null,
          project: exactProj
        });
      };
      bundle.addEventListener('click', openConnDetail);
      bundle.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          openConnDetail(ev);
        }
      });
      bundle.addEventListener('mousemove', (ev) => {
        const hopStr = rPt ? ` · Relay ${nPt.data.hostname} → ${rPt.data.hostname}` : '';
        showSvgTooltip(
          ev,
          `${c.conversationTitle ? '💬 ' + c.conversationTitle : aPt.data.account + ' → ' + c.projectCode}`,
          `${c.status.toUpperCase()} · ${c.projectCode}${hopStr} · ${c.transferLabel || '0 B'}`,
          `${c.issueReason ? '⚠ ' + c.issueReason + ' · ' : ''}Click connector for full details & agent diagnostic`
        );
      });
      bundle.addEventListener('mouseleave', hideSvgTooltip);
      connGroup.appendChild(bundle);
    });
    svg.appendChild(connGroup);

    // Draw Top Row: Cloud Accounts & Agents
    const agentGroup = svgEl('g');
    const aHalfW = agentCardW / 2;
    const compactAgent = agentCardW < 130 || agentRows >= 3;
    const agentMaxChars = Math.max(8, Math.floor((agentCardW - 20) / (compactAgent ? 5.2 : 6.1)));
    for (const { x, y, data: a } of agentPos.values()) {
      const acctColor = colorForAccount(a.account);
      const isVirtual = a.placement && a.placement !== 'main_screen';
      const borderCol = a.hasIssue ? '#f43f5e' : (a.generating ? '#10b981' : acctColor);
      const g = svgEl('g', {
        class: 'hq-svg-node',
        'data-svg-agent-id': a.id,
        tabindex: '0',
        role: 'button',
        'aria-label': `Account ${a.account}, Agent ${a.label}`
      });

      g.appendChild(svgEl('rect', {
        x: x - aHalfW, y: y - aHalfH, width: agentCardW, height: agentCardH, rx: compactAgent ? 8 : 11,
        fill: '#1e293b', stroke: borderCol, 'stroke-width': a.generating || a.hasIssue ? 2.4 : 1.6
      }));
      // Account Header Pill
      const pillH = compactAgent ? 14 : 17;
      g.appendChild(svgEl('rect', {
        x: x - aHalfW + 5, y: y - aHalfH + 4, width: agentCardW - 10, height: pillH, rx: 5,
        fill: 'rgba(15, 23, 42, 0.9)'
      }));
      g.appendChild(svgEl('circle', { cx: x - aHalfW + 12, cy: y - aHalfH + 4 + pillH / 2, r: compactAgent ? 3.2 : 4, fill: acctColor }));
      const acctTxt = svgEl('text', {
        x: x - aHalfW + 19, y: y - aHalfH + (compactAgent ? 14 : 16.5), fill: '#e2e8f0',
        'font-size': compactAgent ? '8.6' : '10', 'font-weight': '700',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      acctTxt.textContent = String(a.account || 'Cloud Account').slice(0, Math.max(6, agentMaxChars - 5));
      g.appendChild(acctTxt);

      // Harness Origin Badge (Antigravity / Codex / Bionic / DSH)
      const hId = String(a.harness || 'dsh').toLowerCase();
      const hLabel = hId === 'antigravity' ? 'AGY' : (hId === 'codex' ? 'CODEX' : (hId === 'bionic' ? 'BIONIC' : 'DSH'));
      const hCol = a.harnessColor || (hId === 'antigravity' ? '#a855f7' : (hId === 'codex' ? '#0ea5e9' : (hId === 'bionic' ? '#f59e0b' : '#10b981')));
      const hbW = hLabel.length * 5.2 + 8;
      const hbX = x + aHalfW - 6 - hbW;
      const hbY = y - aHalfH + 5;
      g.appendChild(svgEl('rect', {
        x: hbX, y: hbY, width: hbW, height: pillH - 2, rx: 4,
        fill: hCol
      }));
      const hbTxt = svgEl('text', {
        x: hbX + hbW / 2, y: hbY + (compactAgent ? 8.8 : 10.6),
        'text-anchor': 'middle', fill: '#020617',
        'font-size': compactAgent ? '7.2' : '8.0', 'font-weight': '900',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      hbTxt.textContent = hLabel;
      g.appendChild(hbTxt);

      // Agent Label + Status
      const agTxt = svgEl('text', {
        x: x - aHalfW + 8, y: y + (compactAgent ? 5 : 7), fill: '#ffffff',
        'font-size': compactAgent ? '9.6' : '11.4', 'font-weight': '700'
      });
      agTxt.textContent = String(a.label || a.id).slice(0, agentMaxChars + 2);
      g.appendChild(agTxt);

      const stTxt = svgEl('text', {
        x: x - aHalfW + 8, y: y + aHalfH - (compactAgent ? 5 : 8),
        fill: a.hasIssue ? '#fda4af' : (isVirtual ? '#c4b5fd' : (a.generating ? '#6ee7b7' : '#94a3b8')),
        'font-size': compactAgent ? '8.4' : '9.5', 'font-weight': '700',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      const callSuffix = a.callCount > 1 ? ` · ${a.callCount} calls` : '';
      stTxt.textContent = a.hasIssue
        ? '⚠ ISSUE / ALLOW WAIT'
        : (isVirtual ? '🕶 VIRTUAL SCREEN' : (a.generating ? '⚡ LIVE TRAFFIC' : (a.status === 'past' ? `○ PAST${callSuffix}` : '● CONNECTED')));
      g.appendChild(stTxt);

      g.addEventListener('mouseenter', () => spotlightConnections('data-conn-agent', a.id));
      g.addEventListener('mousemove', (ev) => {
        showSvgTooltip(
          ev,
          `${a.account} — ${a.label}`,
          `${a.status.toUpperCase()}${a.lastTool ? ' · last tool: ' + a.lastTool : ''}${callSuffix}`,
          a.issueReason || (isVirtual ? `Running on ${a.placement}` : 'Click to open window controls')
        );
      });
      g.addEventListener('mouseleave', () => {
        spotlightConnections(null, null);
        hideSvgTooltip();
      });

      const titleEl = svgEl('title');
      titleEl.textContent = `${a.account} — ${a.label}${a.issueReason ? ' (' + a.issueReason + ')' : ''}. Click to manage windows/logs.`;
      g.appendChild(titleEl);

      g.addEventListener('click', () => {
        if (a.tabId || a.chromeTabId) {
          state.activeView = 'windows';
          applyActiveViewVisibility();
          announceStatus(`Focused window controls for ${a.account} (${a.label})`);
        }
      });
      agentGroup.appendChild(g);
    }
    svg.appendChild(agentGroup);

    // Draw Middle Row: Local MCP Servers (Bold white borders, reversed white card with dark blue-black text, centered top row with larger icon & working indicator)
    const nodeGroup = svgEl('g');
    const nHalfW = nodeCardW / 2;
    for (const { x, y, data: n } of nodePos.values()) {
      const g = svgEl('g', { class: 'hq-svg-node', tabindex: '0', role: 'button', 'aria-label': `MCP Server @${n.connector} ${n.hostname}` });
      const titleLabel = `@${n.connector} · ${n.hostname}`;
      const statusCol = n.online ? '#10b981' : '#e11d48';
      const statusHalo = n.online ? 'rgba(16, 185, 129, 0.24)' : 'rgba(225, 29, 72, 0.24)';

      // Reversed white card with bold white outer borderline + dark blue accent inner trim
      g.appendChild(svgEl('rect', {
        x: x - nHalfW, y: y - nHalfH, width: nodeCardW, height: nodeCardH, rx: 13,
        fill: '#ffffff',
        stroke: '#ffffff',
        'stroke-width': 3.4
      }));
      g.appendChild(svgEl('rect', {
        x: x - nHalfW + 2, y: y - nHalfH + 2, width: nodeCardW - 4, height: nodeCardH - 4, rx: 11,
        fill: '#ffffff',
        stroke: n.online ? '#1e3a8a' : '#be123c',
        'stroke-width': 1.4,
        opacity: 0.9
      }));

      // Centered Top Row inside the server box: [Larger Server Rack Icon] [Centered Bold Server Name] [Larger Working Indicator]
      const topRowY = y - nHalfH + 22;
      const approxTextW = Math.min(nodeCardW - 72, titleLabel.length * 7.2);
      const iconX = x - approxTextW / 2 - 24;
      const dotX = x + approxTextW / 2 + 16;

      // Larger crisp server rack SVG icon (18x18)
      const iconG = svgEl('g', { transform: `translate(${(iconX).toFixed(1)}, ${(topRowY - 11).toFixed(1)})` });
      iconG.appendChild(svgEl('rect', { x: 1, y: 1, width: 16, height: 7, rx: 1.8, fill: '#1e3a8a', stroke: '#0f172a', 'stroke-width': 1 }));
      iconG.appendChild(svgEl('rect', { x: 1, y: 10, width: 16, height: 7, rx: 1.8, fill: '#0f172a', stroke: '#1e3a8a', 'stroke-width': 1 }));
      iconG.appendChild(svgEl('circle', { cx: 4.5, cy: 4.5, r: 1.2, fill: '#38bdf8' }));
      iconG.appendChild(svgEl('line', { x1: 8, y1: 4.5, x2: 14, y2: 4.5, stroke: '#ffffff', 'stroke-width': 1.3, 'stroke-linecap': 'round' }));
      iconG.appendChild(svgEl('circle', { cx: 4.5, cy: 13.5, r: 1.2, fill: statusCol }));
      iconG.appendChild(svgEl('line', { x1: 8, y1: 13.5, x2: 14, y2: 13.5, stroke: '#e2e8f0', 'stroke-width': 1.3, 'stroke-linecap': 'round' }));
      g.appendChild(iconG);

      // Centered Server Name in top row (dark black-navy)
      const t1 = svgEl('text', {
        x, y: topRowY + 2,
        'text-anchor': 'middle',
        fill: '#020617',
        'font-size': '12.2',
        'font-weight': '900',
        'font-family': 'system-ui, -apple-system, Segoe UI, sans-serif'
      });
      t1.textContent = titleLabel;
      g.appendChild(t1);

      // Larger Server Working Indicator (halo + crisp core dot)
      g.appendChild(svgEl('circle', { cx: dotX, cy: topRowY - 2, r: 8.5, fill: statusHalo }));
      g.appendChild(svgEl('circle', { cx: dotX, cy: topRowY - 2, r: 5.5, fill: statusCol, stroke: '#ffffff', 'stroke-width': 1.5 }));

      // Row 2: Location (dark blue)
      const t2 = svgEl('text', {
        x, y: y + 8,
        'text-anchor': 'middle',
        fill: '#1e3a8a',
        'font-size': '10',
        'font-weight': '700',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      t2.textContent = n.location || 'Local Mesh Node';
      g.appendChild(t2);

      // Row 3: RTT & Active Workspace (dark slate-black or crimson if offline)
      const t3 = svgEl('text', {
        x, y: y + 23,
        'text-anchor': 'middle',
        fill: n.online ? '#0f172a' : '#be123c',
        'font-size': '9.6',
        'font-weight': '700',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      t3.textContent = n.online
        ? `ONLINE · RTT ${n.rttMs ?? 1}ms · Target: ${String(n.activeWorkspace || 'mcp').slice(0, 14)}`
        : 'OFFLINE / CONNECTION ISSUE';
      g.appendChild(t3);

      g.addEventListener('mouseenter', () => spotlightConnections('data-conn-node', n.id));
      g.addEventListener('mouseleave', () => spotlightConnections(null, null));
      nodeGroup.appendChild(g);
    }
    svg.appendChild(nodeGroup);

    // Draw Bottom Row: Activity-Ordered Project Code Names + "My Computer" (SYS-PC) + Big ARCHIVE Node (>14d)
    const projGroup = svgEl('g');

    for (const { x, y, w: cardW, h: cardH, data: p } of projPos.values()) {
      const curW = cardW || projCardW;
      const curH = cardH || projCardH;
      const pHalfW = curW / 2;
      const curPHalfH = curH / 2;
      const compactProj = curW < 92;
      const codeFontSize = compactProj ? '9.2' : '10.6';
      const subFontSize = compactProj ? '8.2' : '9.2';
      const statFontSize = compactProj ? '8' : '8.8';
      const maxCodeChars = Math.max(8, Math.floor((curW - 8) / (compactProj ? 5.6 : 6.4)));

      const isSel = state.selectedProjectCode === p.codeName;
      const hasErr = (p.issueCount || 0) > 0;
      const isLive = (p.activeConnections || 0) > 0;
      const stroke = isSel ? '#facc15' : (hasErr ? '#f43f5e' : (isLive ? '#34d399' : (p.isArchived ? '#475569' : '#64748b')));

      const g = svgEl('g', {
        class: 'hq-svg-node',
        'data-svg-proj-code': p.codeName,
        tabindex: '0',
        role: 'button',
        'aria-label': `${p.codeName}: ${p.name} (${p.path})`
      });

      if (p.isArchiveGroup) {
        // Big Archive Project Box at the bottom (groups >14d inactive projects until clicked)
        g.appendChild(svgEl('rect', {
          x: x - pHalfW, y: y - curPHalfH, width: curW, height: curH, rx: 11,
          fill: '#1e293b', stroke: '#f59e0b', 'stroke-width': 2.0, 'stroke-dasharray': '7 4'
        }));
        const titleTxt = svgEl('text', {
          x, y: y - 3, 'text-anchor': 'middle', fill: '#fde68a', 'font-size': '11.2', 'font-weight': '800',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        });
        titleTxt.textContent = `📦 ARCHIVE · ${p.archivedCount} PROJECTS (>14d INACTIVE)`;
        g.appendChild(titleTxt);
        const hintTxt = svgEl('text', {
          x, y: y + 12, 'text-anchor': 'middle', fill: '#cbd5e1', 'font-size': '9.2', 'font-weight': '600'
        });
        hintTxt.textContent = 'Click to reveal archived projects on map & sidebar';
        g.appendChild(hintTxt);
        g.addEventListener('mouseenter', () => spotlightConnections('data-conn-proj', 'ARCHIVE'));
        g.addEventListener('mousemove', (ev) => showSvgTooltip(ev, `📦 Archive (${p.archivedCount} projects)`, p.path, 'Click to expand & inspect archived projects'));
        g.addEventListener('mouseleave', () => { spotlightConnections(null, null); hideSvgTooltip(); });
        const toggleArch = () => {
          state.archiveExpanded = true;
          renderTopologySvg();
          renderProjectSidebar();
          announceStatus(`Revealed ${p.archivedCount} archived project(s) (>14d inactive)`);
        };
        g.addEventListener('click', toggleArch);
        g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggleArch(); } });
        projGroup.appendChild(g);
        continue;
      }

      if (p.isArchiveToggle) {
        g.appendChild(svgEl('rect', {
          x: x - pHalfW, y: y - curPHalfH, width: curW, height: curH, rx: 9,
          fill: '#0f172a', stroke: '#f59e0b', 'stroke-width': 1.8, 'stroke-dasharray': '5 3'
        }));
        const t1 = svgEl('text', {
          x, y: y - 4, 'text-anchor': 'middle', fill: '#fde68a', 'font-size': '9.8', 'font-weight': '800',
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        });
        t1.textContent = '📦 HIDE';
        g.appendChild(t1);
        const t2 = svgEl('text', { x, y: y + 10, 'text-anchor': 'middle', fill: '#cbd5e1', 'font-size': '8.5', 'font-weight': '600' });
        t2.textContent = `Collapse (${p.archivedCount})`;
        g.appendChild(t2);
        const hideArch = () => {
          state.archiveExpanded = false;
          renderTopologySvg();
          renderProjectSidebar();
          announceStatus('Collapsed >14d archived projects into Archive node');
        };
        g.addEventListener('click', hideArch);
        g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); hideArch(); } });
        projGroup.appendChild(g);
        continue;
      }

      if (p.shape === 'computer' || p.isUnlinked) {
        // Distinct "My Computer" Monitor + Base + Tower Shape for Unlinked Activity
        g.appendChild(svgEl('rect', {
          x: x - pHalfW, y: y - curPHalfH, width: curW, height: curH, rx: 10,
          fill: isSel ? '#0c4a6e' : '#172554', stroke: isSel ? '#facc15' : '#38bdf8', 'stroke-width': isSel ? 2.6 : 1.9
        }));
        const monY = y - curPHalfH + 6;
        g.appendChild(svgEl('rect', {
          x: x - 20, y: monY, width: 26, height: 16, rx: 2.5,
          fill: '#0f172a', stroke: '#7dd3fc', 'stroke-width': 1.4
        }));
        g.appendChild(svgEl('path', {
          d: `M ${x - 11} ${monY + 16} L ${x - 3} ${monY + 16} M ${x - 7} ${monY + 16} L ${x - 7} ${monY + 20} M ${x - 14} ${monY + 20} L ${x} ${monY + 20}`,
          stroke: '#7dd3fc', 'stroke-width': 1.4, 'stroke-linecap': 'round'
        }));
        g.appendChild(svgEl('rect', {
          x: x + 10, y: monY, width: 10, height: 20, rx: 2,
          fill: '#0f172a', stroke: '#7dd3fc', 'stroke-width': 1.3
        }));
        g.appendChild(svgEl('circle', { cx: x + 15, cy: monY + 5, r: 1.4, fill: '#34d399' }));
      } else {
        // Standard Chronological Project Code-Name Node (muted dashed if archived)
        const rectAttrs = {
          x: x - pHalfW, y: y - curPHalfH, width: curW, height: curH, rx: 9,
          fill: isSel ? '#1e3a8a' : (p.isArchived ? '#0f172a' : '#1e293b'),
          stroke,
          'stroke-width': isSel ? 2.6 : (isLive ? 2.0 : 1.35)
        };
        if (p.isArchived) rectAttrs['stroke-dasharray'] = '5 3';
        g.appendChild(svgEl('rect', rectAttrs));
      }

      const codeTxt = svgEl('text', {
        x, y: p.isUnlinked ? (y + curPHalfH - 17) : (y - Math.round(curPHalfH * 0.28)),
        'text-anchor': 'middle',
        fill: p.isArchived ? '#cbd5e1' : '#ffffff',
        'font-size': codeFontSize,
        'font-weight': '800',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      codeTxt.textContent = String(p.codeName || '').slice(0, maxCodeChars);
      g.appendChild(codeTxt);

      const subTxt = svgEl('text', {
        x, y: p.isUnlinked ? (y + curPHalfH - 5) : (y + Math.round(curPHalfH * 0.14)),
        'text-anchor': 'middle',
        fill: p.isUnlinked ? '#bae6fd' : (p.isArchived ? '#94a3b8' : '#e2e8f0'),
        'font-size': subFontSize,
        'font-weight': '600'
      });
      const shortName = String(p.name || '').slice(0, maxCodeChars + 1);
      subTxt.textContent = p.isUnlinked ? 'Unassigned' : shortName;
      g.appendChild(subTxt);

      if (!p.isUnlinked) {
        const statTxt = svgEl('text', {
          x, y: y + curPHalfH - 8,
          'text-anchor': 'middle',
          fill: hasErr ? '#fda4af' : (isLive ? '#6ee7b7' : (p.isArchived ? '#fbbf24' : '#94a3b8')),
          'font-size': statFontSize,
          'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
        });
        const nodeTag = (p.nodes || []).map((n) => n.slice(0, 1)).join('+');
        statTxt.textContent = hasErr
          ? `⚠ ${p.issueCount} err · ${nodeTag}`
          : (isLive ? `● ${p.activeConnections} live · ${nodeTag}` : (p.isArchived ? `📦 ${p.daysInactive}d idle` : `${p.daysInactive ? p.daysInactive + 'd ago' : 'recent'} · ${nodeTag}`));
        g.appendChild(statTxt);
      }

      g.addEventListener('mouseenter', () => spotlightConnections('data-conn-proj', p.codeName));
      g.addEventListener('mousemove', (ev) => {
        showSvgTooltip(
          ev,
          `${p.codeName} · ${p.name}`,
          p.path,
          `Nodes: ${p.nodes.join(', ')} · Live: ${p.activeConnections || 0} · Past: ${p.pastConnections || 0}${hasErr ? ` · Issues: ${p.issueCount}` : ''} — Click to locate`
        );
      });
      g.addEventListener('mouseleave', () => {
        spotlightConnections(null, null);
        hideSvgTooltip();
      });

      const tip = svgEl('title');
      tip.textContent = `${p.codeName} → ${p.name} (${p.path}) — Click to locate in right panel & inspect cross-account logs`;
      g.appendChild(tip);

      const onActivate = () => selectProject(p.codeName, { scrollSidebar: true });
      g.addEventListener('click', onActivate);
      g.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          onActivate();
        }
      });

      projGroup.appendChild(g);
    }
    svg.appendChild(projGroup);

    wrap.replaceChildren(svg);
    applyMapViewBox();
    ensureDotChainAnimatorRunning();
  }

  function buildConnectorMiniGraphSvg(detail) {
    const isServerLink = detail.kind === 'server_link';
    const w = 840;
    const h = 112;
    const svg = svgEl('svg', {
      viewBox: `0 0 ${w} ${h}`,
      width: '100%',
      height: '112',
      style: 'display:block;',
      role: 'img',
      'aria-label': 'Connection route mini-graph'
    });

    const stages = [];
    if (isServerLink) {
      const f = detail.fromNode || {};
      const t = detail.toNode || {};
      stages.push({ kind: 'server', title: `@${f.connector || 'Local MCP'} · ${f.hostname || 'Node'}`, sub: f.online ? `ONLINE · ${f.rttMs ?? 1}ms` : 'OFFLINE', ok: f.online !== false });
      stages.push({ kind: 'server', title: `@${t.connector || 'Local MCP 2'} · ${t.hostname || 'Peer'}`, sub: t.online ? `ONLINE · ${t.rttMs ?? 1}ms` : 'OFFLINE', ok: t.online !== false });
    } else {
      const a = detail.agent || {};
      const n = detail.node || {};
      const r = detail.relayNode || null;
      const p = detail.project || {};
      stages.push({ kind: 'agent', title: a.account || 'Cloud Agent', sub: (a.label || a.id || '').slice(0, 26), ok: !a.hasIssue });
      stages.push({ kind: 'server', title: `@${n.connector || 'Local MCP'} · ${n.hostname || 'NODE-PRIMARY'}`, sub: n.online ? `ONLINE · ${n.rttMs ?? 1}ms` : 'OFFLINE', ok: n.online !== false });
      if (r) {
        stages.push({ kind: 'server', title: `@${r.connector || 'Peer'} · ${r.hostname || 'Relay'}`, sub: r.online ? `RELAY · ${r.rttMs ?? 1}ms` : 'OFFLINE', ok: r.online !== false });
      }
      stages.push({ kind: 'project', title: `${p.codeName || detail.conn?.projectCode || 'SYS-PC'} · ${p.name || ''}`.slice(0, 26), sub: (p.path || '').slice(-28), ok: !(p.issueCount > 0) });
    }

    const status = isServerLink ? detail.link?.status : detail.conn?.status;
    const isIssue = status === 'issue';
    const isPast = status === 'past';
    const lineCol = isIssue ? '#f43f5e' : (isPast ? '#94a3b8' : '#10b981');

    const count = stages.length;
    const boxW = count >= 4 ? 176 : (count === 3 ? 216 : 260);
    const boxH = 66;
    const gap = Math.floor((w - 32 - count * boxW) / Math.max(1, count - 1));
    const startX = Math.floor((w - (count * boxW + (count - 1) * gap)) / 2);
    const boxY = Math.floor((h - boxH) / 2);

    // Connectors between stages (round dots or dashed if past)
    for (let i = 0; i < count - 1; i++) {
      const x1 = startX + i * (boxW + gap) + boxW;
      const x2 = startX + (i + 1) * (boxW + gap);
      const cy = boxY + boxH / 2;
      if (isPast) {
        svg.appendChild(svgEl('line', { x1, y1: cy, x2, y2: cy, stroke: lineCol, 'stroke-width': 2.5, 'stroke-dasharray': '7 4' }));
      } else {
        const dots = Math.max(4, Math.floor((x2 - x1 - 12) / 9));
        for (let d = 0; d < dots; d++) {
          const cx = x1 + 6 + (d / Math.max(1, dots - 1)) * (x2 - x1 - 18);
          const isLead = d === dots - 1;
          svg.appendChild(svgEl('circle', {
            cx: cx.toFixed(1),
            cy,
            r: isLead ? '4.2' : (2.4 + (d / dots) * 1.1).toFixed(2),
            fill: lineCol,
            'fill-opacity': isLead ? '1' : (0.35 + (d / dots) * 0.6).toFixed(2),
            stroke: isLead ? '#ffffff' : lineCol,
            'stroke-width': isLead ? '1.6' : '0.9'
          }));
        }
      }
      svg.appendChild(svgEl('polygon', {
        points: `${x2 - 2},${cy} ${x2 - 9},${cy - 4.5} ${x2 - 9},${cy + 4.5}`,
        fill: lineCol
      }));
    }

    // Stage boxes
    stages.forEach((st, i) => {
      const bx = startX + i * (boxW + gap);
      const isSrv = st.kind === 'server';
      svg.appendChild(svgEl('rect', {
        x: bx, y: boxY, width: boxW, height: boxH, rx: 10,
        fill: isSrv ? '#ffffff' : '#1e293b',
        stroke: !st.ok ? '#f43f5e' : (isSrv ? '#ffffff' : '#38bdf8'),
        'stroke-width': isSrv ? 2.8 : 1.8
      }));
      svg.appendChild(svgEl('circle', {
        cx: bx + 14, cy: boxY + 22, r: 4.5,
        fill: st.ok ? '#10b981' : '#f43f5e'
      }));
      const t1 = svgEl('text', {
        x: bx + 24, y: boxY + 26,
        fill: isSrv ? '#020617' : '#ffffff',
        'font-size': '11', 'font-weight': '800',
        'font-family': 'system-ui, -apple-system, Segoe UI, sans-serif'
      });
      t1.textContent = st.title.slice(0, 22);
      svg.appendChild(t1);
      const t2 = svgEl('text', {
        x: bx + 12, y: boxY + 48,
        fill: isSrv ? '#1e3a8a' : '#93c5fd',
        'font-size': '9.4', 'font-weight': '600',
        'font-family': 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      });
      t2.textContent = st.sub.slice(0, 26);
      svg.appendChild(t2);
    });

    return svg;
  }

  function buildExternalAgentDiagnosticText(detail, matchedLogs = []) {
    const isServerLink = detail.kind === 'server_link';
    const failedLogs = matchedLogs.filter((e) => e.ok === false || e.error);
    const lines = [
      '=== COMPUTER MCP CONNECTION DIAGNOSTIC REPORT ===',
      `Generated: ${new Date().toISOString()}`
    ];
    if (isServerLink) {
      const sl = detail.link || {};
      lines.push(
        `Type: Inter-Server Mesh Link`,
        `Route: @${detail.fromNode?.connector || sl.fromNodeId} (${detail.fromNode?.hostname || ''}) -> @${detail.toNode?.connector || sl.toNodeId} (${detail.toNode?.hostname || ''})`,
        `Status: ${String(sl.status || 'unknown').toUpperCase()}`,
        `Traffic: ${sl.transferLabel || '0 B'} (${sl.callCount || 0} calls)`,
        `Detail: ${sl.label || 'Mesh relay'}`,
        `From Node Online: ${detail.fromNode?.online !== false} (RTT ${detail.fromNode?.rttMs ?? '--'}ms)`,
        `To Node Online: ${detail.toNode?.online !== false} (RTT ${detail.toNode?.rttMs ?? '--'}ms)`
      );
    } else {
      const c = detail.conn || {};
      const a = detail.agent || {};
      const n = detail.node || {};
      const r = detail.relayNode || null;
      const p = detail.project || {};
      const route = r
        ? `${a.account || 'Cloud Agent'} -> @${n.connector} (${n.hostname}) -> @${r.connector} (${r.hostname}) -> ${p.codeName || c.projectCode}`
        : `${a.account || 'Cloud Agent'} -> @${n.connector} (${n.hostname}) -> ${p.codeName || c.projectCode}`;
      lines.push(
        `Route: ${route}`,
        `Status: ${String(c.status || 'unknown').toUpperCase()}`,
        `Cloud Account: ${a.account || 'Unknown'}`,
        `Harness / Origin: ${c.harnessLabel || a.harnessLabel || 'DSH'} (Computer MCP)`,
        `Agent / Tab: ${a.label || a.id || 'Unknown'}`,
        `Conversation: ${c.conversationTitle || a.conversationTitle || '(unnamed)'}`,
        `Window Placement: ${a.placement || 'main_screen'}${a.allowWait ? ' (WAITING FOR ALLOW CLICK)' : ''}`,
        `Project: ${p.codeName || c.projectCode} (${p.name || 'Unlinked'})`,
        `Directory Path: ${p.path || 'N/A'}`,
        `Running / Last Tool: ${c.lastTool || a.lastTool || 'none'}`,
        `Traffic: ${c.transferLabel || '0 B'} (${c.callCount || 0} calls)`,
        `Issue / Error Reason: ${c.issueReason || a.issueReason || 'None reported on connector'}`
      );
    }

    if (failedLogs.length) {
      lines.push('', '--- RECENT ERRORS / FAILED TOOL CALLS ---');
      for (const e of failedLogs.slice(0, 8)) {
        lines.push(`[${new Date(e.time).toISOString()}] [${e.node}] ${e.tool} (${e.phase}): ${e.error || e.summary || 'Failed'}`);
      }
    } else if (matchedLogs.length) {
      lines.push('', '--- RECENT ACTIVITY ON THIS ROUTE ---');
      for (const e of matchedLogs.slice(0, 6)) {
        lines.push(`[${new Date(e.time).toISOString()}] [${e.node}] ${e.tool} (${e.phase}): ${e.summary || 'OK'}`);
      }
    }

    const projCode = detail.project?.codeName || detail.conn?.projectCode || 'all';
    lines.push(
      '',
      '--- SUGGESTED NEXT ACTION FOR EXTERNAL AGENT ---',
      `Native MCP:    dsh_exec({ executable: "mcp-hq", args: ["issues", "--project", "${projCode}", "--prompt"] })`,
      `CLI (locate):  dsh_exec({ executable: "mcp-hq", args: ["locate", "${projCode}"] })`,
      `HTTP API:      http://127.0.0.1:8788/api/hq/logs?project=${encodeURIComponent(projCode)}&format=md and http://127.0.0.1:8788/api/hq/evaluate?project=${encodeURIComponent(projCode)}`
    );
    return lines.join('\n');
  }

  async function openConnectorModal(detail) {
    state.activeConnectorDetail = detail;
    const modal = document.getElementById('hq-conn-modal');
    if (!modal) return;
    renderConnectorModal(detail, [], true);
    modal.classList.add('is-open');

    // Fetch latest project-scoped logs to populate running tools & exact error details
    try {
      const projCode = detail.project?.codeName || detail.conn?.projectCode || 'all';
      const res = await fetch(`/api/hq/logs?project=${encodeURIComponent(projCode)}&limit=40`, { signal: AbortSignal.timeout(6000) });
      if (res.ok && state.activeConnectorDetail === detail) {
        const data = await res.json();
        const entries = (data.entries || []).slice().reverse();
        renderConnectorModal(detail, entries, false);
      }
    } catch {
      if (state.activeConnectorDetail === detail) renderConnectorModal(detail, [], false);
    }
  }

  function closeConnectorModal() {
    const modal = document.getElementById('hq-conn-modal');
    if (modal) modal.classList.remove('is-open');
    state.activeConnectorDetail = null;
  }

  function renderConnectorModal(detail, logs = [], loading = false) {
    const titleEl = document.getElementById('hq-conn-modal-title');
    const badgeEl = document.getElementById('hq-conn-modal-badge');
    const bodyEl = document.getElementById('hq-conn-modal-body');
    const footerEl = document.getElementById('hq-conn-modal-footer');
    if (!bodyEl || !footerEl) return;

    const isServerLink = detail.kind === 'server_link';
    const c = detail.conn || {};
    const sl = detail.link || {};
    const a = detail.agent || {};
    const n = detail.node || detail.fromNode || {};
    const r = detail.relayNode || (isServerLink ? detail.toNode : null);
    const p = detail.project || {};

    const status = String(isServerLink ? (sl.status || 'active') : (c.status || 'active')).toLowerCase();
    const isIssue = status === 'issue' || Boolean(c.issueReason || a.issueReason) || (n.online === false) || (r && r.online === false);
    const titleText = isServerLink
      ? `Inter-Server Mesh: @${n.connector || sl.fromNodeId} → @${r?.connector || sl.toNodeId}`
      : (c.conversationTitle ? `💬 ${c.conversationTitle}` : `${a.account || 'Cloud Agent'} → ${p.codeName || c.projectCode}`);

    if (titleEl) titleEl.textContent = titleText;
    if (badgeEl) {
      badgeEl.className = 'hq-badge ' + (isIssue ? 'err' : (status === 'active' ? 'ok' : (status === 'past' ? '' : 'warn')));
      badgeEl.textContent = `${status.toUpperCase()} · ${(isServerLink ? sl.transferLabel : c.transferLabel) || '0 B'}`;
    }

    const failedLogs = logs.filter((e) => (e.ok === false && e.phase === 'completion') || e.error);
    const runningLogs = logs.filter((e) => e.phase === 'admission').slice(0, 4);
    const hasSpecificIssues = isIssue || failedLogs.length > 0;
    const diagText = buildExternalAgentDiagnosticText(detail, logs);

    const cards = isServerLink
      ? [
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Source MCP Server' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Server: ' }), `@${n.connector} · ${n.hostname}`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Status: ' }), n.online ? `Online (${n.rttMs ?? 1}ms RTT)` : 'OFFLINE']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Location: ' }), n.location || 'Local Mesh Node'])
          ]),
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Mesh Traffic & Relay' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Channel: ' }), sl.label || 'Peer Mesh']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Volume: ' }), `${sl.transferLabel || '0 B'} (${sl.callCount || 0} calls)`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'State: ' }), status.toUpperCase()])
          ]),
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Target MCP Server' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Server: ' }), `@${r?.connector || ''} · ${r?.hostname || ''}`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Status: ' }), r?.online ? `Online (${r.rttMs ?? 1}ms RTT)` : 'OFFLINE']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Target Dir: ' }), r?.activeWorkspace || 'mcp'])
          ])
        ]
      : [
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Cloud Agent & Account' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Account: ' }), a.account || 'Unknown']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Agent / Tab: ' }), a.label || a.id || 'Unknown']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Conversation: ' }), c.conversationTitle || a.conversationTitle || '(unnamed)']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Screen: ' }), `${a.placement || 'main_screen'}${a.generating ? ' · ⚡ Streaming' : ''}`])
          ]),
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Connection & What Is Running' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Route: ' }), r ? `@${n.connector} → @${r.connector}` : `@${n.connector} (${n.hostname || 'local'})`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Traffic: ' }), `${c.transferLabel || '0 B'} · ${c.callCount || 1} call(s)`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Running / Last Tool: ' }), c.lastTool || a.lastTool || 'Idle / Connected']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Updated: ' }), c.updatedAtMs ? new Date(c.updatedAtMs).toLocaleTimeString() : 'Live'])
          ]),
          el('div', { className: 'hq-conn-card' }, [
            el('div', { className: 'hq-conn-card-title', textContent: 'Project / Directory' }),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Code: ' }), `${p.codeName || c.projectCode || 'SYS-PC'} (${p.name || 'System'})`]),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Path: ' }), p.path || 'Host OS / Unlinked']),
            el('div', { className: 'hq-conn-kv' }, [el('strong', { textContent: 'Nodes: ' }), (p.nodes || [n.hostname || 'NODE-PRIMARY']).join(' + ')])
          ])
        ];

    const issuesSection = el('div', { className: 'hq-conn-issues-box' + (hasSpecificIssues ? ' has-issue' : '') }, [
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' }, [
        el('strong', {
          style: `font-size:0.8rem;color:${hasSpecificIssues ? '#9f1239' : '#065f46'};`,
          textContent: hasSpecificIssues
            ? `⚠ Specific Issue & Diagnostic Details (${failedLogs.length} logged error${failedLogs.length === 1 ? '' : 's'})`
            : '✓ Connection Healthy — Copyable Context for External Agents'
        }),
        el('button', {
          type: 'button',
          className: 'secondary',
          style: 'padding:4px 10px;font-size:0.74rem;',
          onClick: async (ev) => {
            const btn = ev.currentTarget;
            try {
              await navigator.clipboard.writeText(diagText);
              btn.textContent = '✓ Copied Diagnostic!';
              announceStatus('Copied connection & issue diagnostic for external agent');
              setTimeout(() => { btn.textContent = '📋 Copy for External Agent'; }, 1600);
            } catch {
              announceStatus('Unable to access clipboard');
            }
          }
        }, ['📋 Copy for External Agent'])
      ]),
      el('pre', { className: 'hq-conn-diag-pre', textContent: diagText })
    ]);

    const logRows = loading
      ? [el('div', { className: 'hq-conn-log-row', textContent: 'Loading live running tools & recent logs…' })]
      : (logs.length
        ? logs.slice(0, 8).map((e) => {
            const isErr = (e.ok === false && e.phase === 'completion') || Boolean(e.error);
            return el('div', { className: 'hq-conn-log-row' + (isErr ? ' is-err' : '') }, [
              `${new Date(e.time).toLocaleTimeString()} · [${e.node}] ${e.tool} (${e.phase}) — ${e.error ? 'ERROR: ' + e.error : (e.summary || (runningLogs.includes(e) ? 'Running…' : 'OK'))}`
            ]);
          })
        : [el('div', { className: 'hq-conn-log-row', textContent: 'No recent tool logs recorded on this route yet.' })]);

    bodyEl.replaceChildren(
      el('div', { className: 'hq-conn-mini-graph' }, [buildConnectorMiniGraphSvg(detail)]),
      el('div', { className: 'hq-conn-grid' }, cards),
      issuesSection,
      el('div', { style: 'display:flex;flex-direction:column;gap:5px;' }, [
        el('strong', { style: 'font-size:0.76rem;color:#334155;', textContent: 'Recent Activity & Running Tools on This Route' }),
        el('div', { className: 'hq-conn-log-list' }, logRows)
      ])
    );

    const footerActions = [];
    if (!isServerLink && (p.codeName || c.projectCode)) {
      const targetCode = p.codeName || c.projectCode;
      footerActions.push(el('button', {
        type: 'button',
        onClick: () => {
          closeConnectorModal();
          selectProject(targetCode, { scrollSidebar: true });
        }
      }, [`🎯 Focus ${targetCode}`]));
      footerActions.push(el('button', {
        type: 'button',
        className: 'secondary',
        onClick: () => {
          closeConnectorModal();
          state.selectedProjectCode = targetCode;
          state.activeView = 'logs';
          applyActiveViewVisibility();
          void loadProjectLogs();
        }
      }, ['📜 Open Full Logs']));
    }

    footerEl.replaceChildren(
      el('span', { className: 'meta', textContent: 'Tip: Press Esc or click outside to close' }),
      el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, [
        ...footerActions,
        el('button', { type: 'button', onClick: closeConnectorModal }, ['Done'])
      ])
    );
  }

  function formatRecencyLabel(p) {
    if (p.issueCount > 0) return `${p.issueCount} issue`;
    if (p.activeConnections > 0) return `● ${p.activeConnections} live`;
    if (p.isUnlinked) return 'Host OS';
    const ms = Number(p.lastActivityMs || 0);
    if (!ms) return p.createdAtIso ? p.createdAtIso.slice(0, 10) : 'Idle';
    const diffMin = Math.max(0, Math.floor((Date.now() - ms) / 60000));
    if (diffMin < 60) return diffMin <= 1 ? 'just now' : `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    return p.isArchived ? `${diffDays}d archived` : `${diffDays}d ago`;
  }

  function buildProjectRowEl(p) {
    const isSel = state.selectedProjectCode === p.codeName;
    return el('div', {
      className: 'hq-proj-row' + (p.isUnlinked ? ' is-unlinked' : '') + (p.isArchived ? ' is-archived' : '') + (isSel ? ' is-selected' : ''),
      'data-proj-code': p.codeName
    }, [
      el('div', { className: 'hq-proj-top' }, [
        el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' }, [
          el('span', { className: 'hq-badge code', textContent: p.isUnlinked ? '🖥️ SYS-PC' : p.codeName }),
          el('strong', { style: 'font-size:0.8rem;color:#0f172a;', textContent: p.name })
        ]),
        el('span', {
          className: 'hq-badge ' + (p.issueCount > 0 ? 'err' : (p.activeConnections > 0 ? 'ok' : (p.isArchived ? 'warn' : ''))),
          textContent: formatRecencyLabel(p)
        })
      ]),
      el('div', { className: 'hq-proj-path', textContent: p.path }),
      el('div', { className: 'hq-proj-actions' }, [
        el('button', {
          type: 'button',
          className: isSel ? 'secondary' : '',
          onClick: () => selectProject(p.codeName, { scrollSidebar: false })
        }, [isSel ? '✓ Focused & Logs Loaded' : '📜 Focus & View Logs']),
        el('button', {
          type: 'button',
          onClick: () => {
            state.selectedProjectCode = p.codeName;
            state.activeView = 'gallery';
            applyActiveViewVisibility();
            void loadGallery();
          }
        }, ['🖼️ Media']),
        ...(!p.isUnlinked && p.workspaceKeys?.[0]
          ? [el('button', {
              type: 'button',
              onClick: () => switchTargetWorkspace(p.workspaceKeys[0], p.codeName)
            }, ['🎯 Set Target'])]
          : [])
      ])
    ]);
  }

  function renderProjectSidebar() {
    const listEl = document.getElementById('hq-project-sidebar-list');
    const badgeEl = document.getElementById('hq-proj-count-badge');
    if (!listEl || !state.overview) return;

    const allReal = state.overview.projects || [];
    const activeRecent = allReal.filter((p) => !p.isArchived);
    const archived = allReal.filter((p) => p.isArchived);
    if (badgeEl) {
      badgeEl.textContent = archived.length
        ? `${activeRecent.length} active · ${archived.length} arch`
        : `${allReal.length} dirs + PC`;
    }

    const q = state.projectSearch.trim().toLowerCase();
    const matchFn = (p) => !q || `${p.codeName} ${p.name} ${p.path} ${(p.workspaceKeys || []).join(' ')}`.toLowerCase().includes(q);

    const visibleMain = [...activeRecent, state.overview.unlinkedProject].filter(Boolean).filter(matchFn);
    const visibleArchived = archived.filter(matchFn);

    const nodesToRender = visibleMain.map(buildProjectRowEl);

    if (visibleArchived.length > 0) {
      const showArchiveBody = state.archiveExpanded || Boolean(q);
      const archWrap = el('div', { className: 'hq-archive-group' }, [
        el('button', {
          type: 'button',
          className: 'hq-archive-toggle',
          onClick: () => {
            state.archiveExpanded = !state.archiveExpanded;
            renderTopologySvg();
            renderProjectSidebar();
          }
        }, [
          el('span', { textContent: `📦 Archive · ${visibleArchived.length} project${visibleArchived.length === 1 ? '' : 's'} (>14d inactive)` }),
          el('span', { textContent: showArchiveBody ? '▾ Hide' : '▸ Reveal' })
        ]),
        ...(showArchiveBody
          ? [el('div', { className: 'hq-archive-body' }, visibleArchived.map(buildProjectRowEl))]
          : [])
      ]);
      nodesToRender.push(archWrap);
    }

    if (!nodesToRender.length) {
      nodesToRender.push(el('p', { className: 'meta', textContent: 'No projects match your filter.' }));
    }
    listEl.replaceChildren(...nodesToRender);
  }

  function selectProject(codeName, { scrollSidebar = true } = {}) {
    state.selectedProjectCode = codeName || 'all';
    if (scrollSidebar && state.projectSearch) {
      state.projectSearch = '';
      const inp = document.getElementById('hq-project-search');
      if (inp) inp.value = '';
    }
    renderTopologySvg();
    renderProjectSidebar();

    if (scrollSidebar && codeName && codeName !== 'all') {
      const targetRow = document.querySelector(`[data-proj-code="${CSS.escape(codeName)}"]`);
      if (targetRow) {
        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    void loadProjectLogs();
    if (state.activeView === 'gallery' || state.activeView === 'all') {
      void loadGallery();
    }
  }

  async function switchTargetWorkspace(wsKey, codeName) {
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activeWorkspace: wsKey })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to switch target');
      announceStatus(`Switched active target to ${codeName} (${wsKey})`);
      await refreshHqAll(true);
    } catch (err) {
      announceStatus(err.message || String(err));
    }
  }

  function renderWindowsPanel() {
    const grid = document.getElementById('hq-windows-grid');
    if (!grid || !state.overview) return;
    const rawWins = state.overview.windows || [];
    if (!rawWins.length) {
      grid.replaceChildren(el('p', { className: 'meta', textContent: 'No active browser tabs or agent windows detected yet.' }));
      return;
    }

    // Sort foreground ("OPEN NOW") first, then needsAllow, then virtual, then others
    const wins = rawWins.slice().sort((a, b) => {
      const score = (x) => (x.isForeground ? 100 : 0) + (x.needsAllow ? 40 : 0) + (x.account ? 15 : 0) + (x.isSelfDashboard ? -50 : 0);
      return score(b) - score(a);
    });

    const cards = wins.map((w) => {
      const isVirtual = w.placement === 'virtual_offscreen' || w.placement === 'second_screen' || w.placement === 'hidden_desktop';
      const placeBadgeText = w.placement === 'hidden_desktop'
        ? '🕶️ Win32 Hidden Desktop'
        : (w.placement === 'second_screen'
          ? '🖥️ Screen 2 (Autonomous)'
          : (w.placement === 'virtual_offscreen' ? '🕶️ Virtual Screen (Autonomous)' : (w.monitorLabel || '🖥️ Screen 1 (Primary)')));

      const hwndHex = w.hwnd ? `HWND 0x${Number(w.hwnd).toString(16).toUpperCase()}` : '';
      const pidTag = w.pid ? `PID ${w.pid}` : '';
      const rectTag = w.rect && w.rect.width > 0 ? `${w.rect.width}×${w.rect.height} @ (${w.rect.left},${w.rect.top})` : '';
      const stateTag = w.isMinimized ? 'Minimized' : (w.isMaximized ? 'Maximized' : 'Windowed');
      const hwMeta = [hwndHex, pidTag, rectTag, w.hwnd ? stateTag : ''].filter(Boolean).join(' · ');

      const topBadges = [
        el('span', { className: 'hq-badge code', textContent: w.projectCode || 'SYS-PC' })
      ];
      if (w.isForeground) {
        topBadges.push(el('span', { className: 'hq-badge ok', textContent: '● OPEN NOW' }));
      }
      if (w.isSelfDashboard) {
        topBadges.push(el('span', { className: 'hq-badge warn', textContent: '★ THIS DASHBOARD' }));
      }

      const actions = [];
      if (w.hwnd) {
        actions.push(el('button', {
          type: 'button',
          title: 'Blink taskbar & titlebar 4x without stealing focus so you can visually verify which window this is',
          onClick: () => runWindowAction({
            action: 'flash',
            hwnd: w.hwnd
          }, `Flashed "${w.title.slice(0, 36)}" 4x on taskbar/titlebar`)
        }, ['🔦 Flash']));
      }
      actions.push(el('button', {
        type: 'button',
        onClick: () => runWindowAction({
          action: 'locate',
          hwnd: w.hwnd,
          tabId: w.tabId,
          chromeTabId: w.chromeTabId
        }, `Located "${w.title.slice(0, 36)}" on Main Screen`)
      }, ['🎯 Locate']));

      if (!isVirtual) {
        const moveBtn = el('button', {
          type: 'button',
          className: 'secondary',
          title: w.isSelfDashboard ? 'Guarded: keep the HQ Dashboard on your main screen' : 'Move this window to Virtual Off-Screen / Screen 2 for autonomous execution',
          onClick: () => runWindowAction({
            action: 'move_to_virtual',
            hwnd: w.hwnd,
            tabId: w.tabId,
            chromeTabId: w.chromeTabId,
            url: w.url
          }, `Moved "${w.title.slice(0, 36)}" to Virtual Screen for autonomous execution`)
        }, [w.isSelfDashboard ? '🛡️ Guarded (HQ)' : '🕶️ Move to Virtual Screen']);
        if (w.isSelfDashboard) moveBtn.disabled = true;
        actions.push(moveBtn);
      } else {
        actions.push(el('button', {
          type: 'button',
          className: 'secondary',
          onClick: () => runWindowAction({
            action: 'bring_to_main',
            hwnd: w.hwnd,
            tabId: w.tabId,
            chromeTabId: w.chromeTabId
          }, `Recalled "${w.title.slice(0, 36)}" back to Main Screen`)
        }, ['🖥️ Bring Back to Main']));
      }

      return el('article', {
        className: 'hq-win-item' + (isVirtual ? ' is-virtual' : '') + (w.needsAllow ? ' needs-allow' : '')
      }, [
        el('div', { style: 'display:flex;flex-direction:column;gap:4px;' }, [
          el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;' }, [
            el('div', { style: 'display:flex;align-items:center;gap:5px;flex-wrap:wrap;' }, topBadges),
            el('span', { className: 'hq-badge ' + (w.needsAllow ? 'err' : (isVirtual ? 'warn' : 'ok')), textContent: placeBadgeText })
          ]),
          el('strong', { style: 'font-size:0.81rem;color:#0f172a;overflow-wrap:anywhere;', textContent: w.title }),
          el('span', {
            className: 'meta',
            textContent: `${w.account || w.exe || 'Agent'} · ${w.generating ? '⚡ Streaming' : 'Ready'}${w.needsAllow ? ' · ⚠ Continuous Allow Needed' : ''}`
          }),
          ...(hwMeta ? [el('span', {
            className: 'meta',
            style: 'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.7rem;color:#475569;',
            textContent: hwMeta
          })] : [])
        ]),
        el('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;' }, actions)
      ]);
    });

    grid.replaceChildren(...cards);
  }

  async function runWindowAction(payload, okMsg) {
    try {
      const res = await fetch('/api/hq/windows/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw new Error(data.error || 'Window control failed');
      const extra = data.clickedCount !== undefined ? ` (${data.clickedCount} Allow button(s) clicked)` : '';
      announceStatus(okMsg + extra);
      await refreshHqAll(true);
    } catch (err) {
      announceStatus(`Window action failed: ${err.message || String(err)} — refreshing window list`);
      void refreshHqAll(true);
    }
  }

  async function loadProjectLogs() {
    if (state.loadingLogs) return;
    state.loadingLogs = true;
    try {
      const q = document.getElementById('hq-logs-search')?.value || '';
      const url = `/api/hq/logs?project=${encodeURIComponent(state.selectedProjectCode)}&limit=180&q=${encodeURIComponent(q)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return;
      state.logsPayload = await res.json();
      renderProjectLogs();
    } catch {} finally {
      state.loadingLogs = false;
    }
  }

  function renderProjectLogs() {
    const sub = document.getElementById('hq-logs-subtitle');
    const kpiBox = document.getElementById('hq-eval-kpis');
    const tbody = document.getElementById('hq-logs-tbody');
    if (!kpiBox || !tbody || !state.logsPayload) return;

    const ev = state.logsPayload.evaluation || { metrics: {}, accounts: [] };
    const entries = (state.logsPayload.entries || []).slice().reverse();
    const projTitle = state.logsPayload.project
      ? `${state.logsPayload.project.codeName} (${state.logsPayload.project.name} — ${state.logsPayload.project.path})`
      : 'All Registered Projects + SYS-PC (Unassigned)';

    if (sub) sub.textContent = `Showing cross-account activity for: ${projTitle}`;

    const kpis = [
      { lbl: 'Target Scope', val: state.logsPayload.project?.codeName || 'ALL PROJECTS' },
      { lbl: 'Health Verdict', val: String(ev.healthVerdict || 'healthy').toUpperCase() },
      { lbl: 'Success Rate', val: `${ev.metrics?.successRatePct ?? 100}%` },
      { lbl: 'Total Events', val: String(ev.metrics?.totalEvents ?? entries.length) },
      { lbl: 'Accounts / Agents', val: `${ev.metrics?.distinctAccounts ?? 0} / ${ev.metrics?.distinctAgents ?? 0}` },
      { lbl: 'MCP Nodes', val: (ev.metrics?.activeNodes || ['NODE-PRIMARY']).join(' + ') }
    ];

    kpiBox.replaceChildren(...kpis.map((k) => el('div', { className: 'hq-eval-box' }, [
      el('div', { className: 'hq-eval-lbl', textContent: k.lbl }),
      el('div', { className: 'hq-eval-val', textContent: k.val })
    ])));

    if (!entries.length) {
      tbody.replaceChildren(el('tr', {}, [
        el('td', { colspan: '6', textContent: 'No recorded tool logs for this project filter yet.' })
      ]));
      return;
    }

    const trs = entries.slice(0, 120).map((e) => {
      const isErr = e.ok === false && e.phase === 'completion';
      return el('tr', { className: isErr ? 'is-err' : '' }, [
        el('td', { textContent: new Date(e.time).toLocaleTimeString() }),
        el('td', { textContent: e.node }),
        el('td', { textContent: `${e.account} · ${e.agentLabel}` }),
        el('td', { textContent: e.projectCode }),
        el('td', { textContent: `${e.tool} (${e.phase})` }),
        el('td', { textContent: e.error ? `ERROR: ${e.error}` : (e.summary ? e.summary.slice(0, 140) : (e.phase === 'admission' ? 'Running…' : 'OK')) })
      ]);
    });
    tbody.replaceChildren(...trs);
  }

  function downloadProjectLogs(format) {
    const code = encodeURIComponent(state.selectedProjectCode || 'all');
    const href = `/api/hq/logs?project=${code}&limit=1000&format=${encodeURIComponent(format)}&download=1`;
    window.open(href, '_blank', 'noopener');
  }

  async function copyAgentEvalPrompt() {
    const code = state.selectedProjectCode || 'all';
    const prompt = `@Local MCP Run \`node hq-cli.mjs issues --project ${code}\` and \`node hq-cli.mjs locate ${code}\` (or fetch http://127.0.0.1:8788/api/hq/evaluate?project=${encodeURIComponent(code)}), then summarize root causes, multi-account handoffs, and recommended fixes.`;
    try {
      await navigator.clipboard.writeText(prompt);
      announceStatus(`Copied Agent Evaluation prompt for ${code} to clipboard`);
    } catch {
      announceStatus('Unable to access clipboard');
    }
  }

  async function loadGallery() {
    if (state.loadingGallery) return;
    state.loadingGallery = true;
    try {
      const res = await fetch(`/api/hq/gallery?project=${encodeURIComponent(state.selectedProjectCode)}&limit=48`, {
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) return;
      state.galleryPayload = await res.json();
      renderGalleryGrid();
    } catch {} finally {
      state.loadingGallery = false;
    }
  }

  function renderGalleryGrid() {
    const grid = document.getElementById('hq-gallery-grid');
    if (!grid || !state.galleryPayload) return;
    let items = state.galleryPayload.items || [];
    if (state.galleryKindFilter !== 'all') {
      items = items.filter((i) => i.kind === state.galleryKindFilter);
    }

    if (!items.length) {
      grid.replaceChildren(el('p', { className: 'meta', textContent: 'No studio renders or media files found for the current filter.' }));
      return;
    }

    const cards = items.map((it) => {
      let thumbMedia;
      if (it.kind === 'image') {
        thumbMedia = el('img', { src: it.previewUrl, alt: `${it.projectCode} ${it.fileName}`, loading: 'lazy', decoding: 'async' });
      } else if (it.kind === 'video') {
        thumbMedia = el('video', { src: it.fullUrl, muted: 'true', preload: 'metadata' });
      } else {
        thumbMedia = el('span', {
          style: 'color:#f8fafc;font-weight:800;font-size:0.85rem;font-family:monospace;',
          textContent: it.kind === 'audio' ? '🎵 AUDIO WAVE' : '🧊 3D GLB MESH'
        });
      }

      return el('article', { className: 'hq-gallery-item' }, [
        el('div', { className: 'hq-gallery-thumb' }, [thumbMedia]),
        el('div', { className: 'hq-gallery-body' }, [
          el('div', { style: 'display:flex;justify-content:space-between;gap:5px;align-items:center;' }, [
            el('span', { className: 'hq-badge code', textContent: it.projectCode }),
            el('span', { className: 'meta', textContent: it.node })
          ]),
          el('strong', {
            style: 'font-size:0.76rem;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
            title: it.path,
            textContent: it.fileName
          }),
          el('div', { style: 'display:flex;gap:5px;flex-wrap:wrap;' }, [
            el('button', {
              type: 'button',
              style: 'padding:4px 8px;font-size:0.72rem;flex:1;',
              onClick: () => openLightbox(it)
            }, ['🔍 Inspect']),
            ...(it.mobileStudioUrl
              ? [el('button', {
                  type: 'button',
                  className: 'secondary',
                  style: 'padding:4px 8px;font-size:0.72rem;flex:1;',
                  onClick: () => window.open(it.mobileStudioUrl, '_blank', 'noopener,noreferrer')
                }, ['📱 Studio'])]
              : [])
          ])
        ])
      ]);
    });

    grid.replaceChildren(...cards);
  }

  function openSignedMobileGallery() {
    const url = state.galleryPayload?.mobileBundleUrl;
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      announceStatus('Generate or select an image/video workspace render first to open signed Mobile Studio bundle');
    }
  }

  function openLightbox(it) {
    const lb = document.getElementById('hq-lightbox');
    const title = document.getElementById('hq-lb-title');
    const dl = document.getElementById('hq-lb-download');
    const stage = document.getElementById('hq-lb-stage');
    if (!lb || !stage) return;

    if (title) title.textContent = `${it.projectCode} · ${it.fileName} (${it.workspace})`;
    if (dl) {
      dl.href = it.downloadUrl;
      dl.download = it.fileName;
    }

    if (it.kind === 'image') {
      stage.replaceChildren(el('img', {
        src: it.fullUrl,
        alt: it.fileName,
        style: 'max-width:100%;max-height:68vh;object-fit:contain;border-radius:6px;'
      }));
    } else if (it.kind === 'video') {
      stage.replaceChildren(el('video', {
        src: it.fullUrl,
        controls: 'true',
        autoplay: 'true',
        style: 'max-width:100%;max-height:68vh;border-radius:6px;'
      }));
    } else if (it.kind === 'audio') {
      stage.replaceChildren(el('audio', {
        src: it.fullUrl,
        controls: 'true',
        autoplay: 'true',
        style: 'width:100%;max-width:540px;'
      }));
    } else {
      stage.replaceChildren(el('p', {
        style: 'color:#f8fafc;',
        textContent: `3D Model (${it.fileName}) — Click "📱 Studio" on the card to inspect in Three.js 3D Turntable.`
      }));
    }
    lb.classList.add('is-open');
  }

  function closeLightbox() {
    const lb = document.getElementById('hq-lightbox');
    const stage = document.getElementById('hq-lb-stage');
    if (lb) lb.classList.remove('is-open');
    if (stage) stage.replaceChildren();
  }

  let hqRefreshing = false;
  async function refreshHqAll(force = false) {
    if (hqRefreshing || (document.hidden && !force)) return;
    hqRefreshing = true;
    try {
      const res = await fetch(`/api/hq/overview${force ? '?refresh=1' : ''}`, {
        signal: AbortSignal.timeout(9000)
      });
      if (!res.ok) return;
      state.overview = await res.json();
      renderNodeStrip();
      renderTopologySvg();
      renderProjectSidebar();
      renderWindowsPanel();
      await loadProjectLogs();
      if (!state.galleryPayload || state.activeView === 'gallery' || state.activeView === 'all' || force) {
        await loadGallery();
      }
    } catch {} finally {
      hqRefreshing = false;
    }
  }

  function initHq() {
    const root = document.getElementById('hq-command-center');
    if (!root) return;
    buildShellDom(root);
    void refreshHqAll(false).then(() => setTimeout(() => void refreshHqAll(true), 350));
    setInterval(() => {
      if (!document.hidden) void refreshHqAll(false);
    }, 5000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void refreshHqAll(false);
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeConnectorModal();
        closeLightbox();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHq);
  } else {
    initHq();
  }
})();
