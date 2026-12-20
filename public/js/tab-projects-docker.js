/**
 * public/js/tab-projects-docker.js — Projects registry view, Project modal, and Docker/Windows visual folder browser.
 */
import {
  actions, VALID_VIEWS, PROJECT_NAME_RE, MAX_AUDIT_ITEMS, MAX_AUDIT_PAGES_PER_SYNC,
  POLL_INTERVAL_MS, MODE_LABELS, POLICY_LABELS, TOOL_LABELS, MUTATION_TOOLS, EXEC_TOOLS,
  state, $, loadSavedView, saveActiveView, el, setFieldValue, getFieldValue, setChip,
  showToast, copyText, apiJson, formatDisplayPath, slugifyFolderName, formatVietnameseUptime,
  formatTime, getWorkspacePath, getNormalizedWorkspaces, getToolLabel, getAuditCategory,
  extractShortTarget, extractMediaPath, getHumanSummary, getRunningCounts
} from './api-client.js';

// ---- Projects View ----
export async function switchActiveWorkspace(name) {
  if (!name) return;
  try {
    const data = await apiJson('/api/settings', {
      method: 'POST',
      body: { activeWorkspace: name }
    });
    state.status = { ...(state.status || {}), ...data };
    actions.resetAuditForWorkspace(data.root || '');
    state.lastPlanSignature = '';
    showToast(`Đã chọn "${name}" làm dự án chính.`);
    await actions.refreshStatus(true);
  } catch (err) {
    showToast(err.message || 'Không đổi được dự án chính.', true);
  }
}

export async function persistWorkspacesMap(workspaces, activeWorkspaces, activeWorkspace) {
  const data = await apiJson('/api/settings', {
    method: 'POST',
    body: {
      workspaces,
      activeWorkspaces,
      activeWorkspace,
      replaceWorkspaces: true
    }
  });
  const prevRoot = state.seenRoot;
  state.status = { ...(state.status || {}), ...data };
  if (data.root && data.root !== prevRoot) {
    actions.resetAuditForWorkspace(data.root);
    state.lastPlanSignature = '';
  }
  return data;
}

export async function deleteProject(name) {
  const confirmed = window.confirm(
    `Bạn muốn xóa dự án "${name}" khỏi danh sách?\nThư mục thật trên máy vẫn được giữ nguyên.`
  );
  if (!confirmed) return;
  const { list, systemSet, activeName, activeList } = getNormalizedWorkspaces();
  const nextWorkspaces = {};
  for (const item of list) {
    if (item.name === name) continue;
    nextWorkspaces[item.name] = item.path;
  }
  const nextActiveList = activeList.filter((n) => n !== name && Object.hasOwn(nextWorkspaces, n));
  let nextActive = activeName === name ? '' : activeName;
  if (!nextActive || !Object.hasOwn(nextWorkspaces, nextActive)) {
    const userFallback = Object.keys(nextWorkspaces).find((n) => !systemSet.has(n));
    nextActive = nextActiveList[0] || userFallback || Object.keys(nextWorkspaces)[0] || '';
  }
  if (nextActive && !nextActiveList.includes(nextActive)) {
    nextActiveList.push(nextActive);
  }
  try {
    await persistWorkspacesMap(nextWorkspaces, nextActiveList, nextActive);
    showToast(`Đã xóa dự án "${name}".`);
    await actions.refreshStatus(true);
  } catch (err) {
    showToast(err.message || 'Không xóa được dự án.', true);
  }
}

export function renderProjects() {
  const grid = $('projects-grid');
  const empty = $('projects-empty');
  if (!grid) return;

  const { list } = getNormalizedWorkspaces();
  const q = state.projectSearch.trim().toLowerCase();
  const filtered = list.filter((item) => {
    if (!state.showSystemProjects && item.isSystem) return false;
    if (!q) return true;
    const friendly = formatDisplayPath(item.path).toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      item.path.toLowerCase().includes(q) ||
      friendly.includes(q)
    );
  });

  const sig = JSON.stringify({
    q,
    sys: state.showSystemProjects,
    items: filtered.map((p) => [p.name, p.path, p.isActive, p.isSystem, p.summary?.progress?.completed || 0, p.summary?.progress?.total || 0])
  });
  if (sig === state.lastProjectsSig) return;
  state.lastProjectsSig = sig;

  if (!filtered.length) {
    grid.replaceChildren();
    if (empty) {
      empty.hidden = false;
      empty.textContent = q
        ? 'Không tìm thấy dự án nào khớp từ khóa.'
        : 'Chưa có dự án nào. Bấm "Thêm dự án" để bắt đầu.';
    }
    return;
  }

  if (empty) empty.hidden = true;

  const cards = filtered.map((proj) => {
    const displayPath = formatDisplayPath(proj.path) || 'Chưa đặt đường dẫn';
    const showRaw = Boolean(proj.path) && displayPath !== proj.path;
    const progress = proj.summary?.progress;

    let badgeText = 'Sẵn sàng';
    let badgeCls = 'chip';
    if (proj.isActive) {
      badgeText = 'Đang chọn';
      badgeCls = 'chip chip-ok';
    } else if (proj.isSystem) {
      badgeText = 'Hệ thống';
      badgeCls = 'chip';
    }

    const actions = [];
    if (!proj.isActive) {
      const selectBtn = el('button', {
        type: 'button',
        className: 'btn btn-primary btn-sm',
        textContent: 'Chọn làm dự án chính',
        onClick: async () => {
          selectBtn.disabled = true;
          await switchActiveWorkspace(proj.name);
          selectBtn.disabled = false;
        }
      });
      actions.push(selectBtn);
    }

    if (!proj.isSystem) {
      actions.push(el('button', {
        type: 'button',
        className: 'btn btn-secondary btn-sm',
        textContent: 'Sửa',
        onClick: () => openProjectModal('edit', proj)
      }));
      actions.push(el('button', {
        type: 'button',
        className: 'btn btn-danger btn-sm',
        textContent: 'Xóa',
        onClick: () => { void deleteProject(proj.name); }
      }));
    }

    return el('article', {
      className: 'project-card' + (proj.isActive ? ' is-active' : '') + (proj.isSystem ? ' is-system' : '')
    }, [
      el('div', {}, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;' }, [
          el('strong', { style: 'font-size:15.5px;overflow-wrap:anywhere;', textContent: proj.name }),
          progress && progress.total > 0
            ? el('span', { className: 'chip', textContent: `${progress.completed}/${progress.total} việc xong` })
            : null
        ]),
        el('span', { className: badgeCls, textContent: badgeText })
      ]),
      el('div', { style: 'display:flex;flex-direction:column;gap:4px;min-width:0;' }, [
        el('div', { className: 'path-box', textContent: displayPath, title: proj.path || '' }),
        showRaw ? el('small', { textContent: proj.path }) : null
      ]),
      actions.length ? el('div', { style: 'display:flex;flex-wrap:wrap;gap:8px;margin-top:auto;' }, actions) : null
    ]);
  });

  grid.replaceChildren(...cards);
}


// ---- Project Modal & Visual Folder Picker ----
export function setModalError(msg) {
  const node = $('pm-error');
  if (!node) return;
  node.textContent = msg || '';
  node.hidden = !msg;
}

export function formatDriveLabel(name, rawPath) {
  const pathStr = String(rawPath || '');
  const m = pathStr.match(/^\/mnt\/([a-zA-Z])\/?$/i) || pathStr.match(/^([a-zA-Z]):\\?$/);
  if (m) return `Ổ ${m[1].toUpperCase()}`;
  if (pathStr === '/workspace' || name === 'workspace') return 'Thư mục mặc định';
  return name || formatDisplayPath(pathStr) || pathStr;
}

export function buildBreadcrumbs(rawPath) {
  const crumbs = [{ label: 'Chọn ổ đĩa', path: '' }];
  const p = String(rawPath || '').trim();
  if (!p) return crumbs;

  const mnt = p.match(/^\/mnt\/([a-zA-Z])(?:\/(.*))?$/);
  if (mnt) {
    const drive = mnt[1].toLowerCase();
    crumbs.push({ label: `Ổ ${drive.toUpperCase()}`, path: `/mnt/${drive}` });
    const segs = (mnt[2] || '').split('/').filter(Boolean);
    let acc = `/mnt/${drive}`;
    for (const seg of segs) {
      acc += `/${seg}`;
      crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
  }

  const win = p.match(/^([a-zA-Z]):(?:[\\/](.*))?$/);
  if (win) {
    const drive = win[1].toUpperCase();
    crumbs.push({ label: `Ổ ${drive}`, path: `${drive}:\\` });
    const segs = (win[2] || '').split(/[\\/]/).filter(Boolean);
    let acc = `${drive}:\\`;
    for (const seg of segs) {
      acc = acc.endsWith('\\') ? `${acc}${seg}` : `${acc}\\${seg}`;
      crumbs.push({ label: seg, path: acc });
    }
    return crumbs;
  }

  const segs = p.split('/').filter(Boolean);
  let acc = '';
  for (const seg of segs) {
    acc += `/${seg}`;
    crumbs.push({ label: acc === '/workspace' ? 'Thư mục mặc định' : seg, path: acc });
  }
  return crumbs;
}

export function normalizeFsDirResponse(data) {
  const currentPath = String(data?.currentPath ?? data?.path ?? data?.current ?? data?.cwd ?? '');
  const currentDisplay = String(data?.currentWindowsPath || '') || formatDisplayPath(currentPath);

  let rawItems = [];
  let defaultIsDrive = false;
  if (!currentPath && Array.isArray(data?.roots) && data.roots.length) {
    rawItems = data.roots;
    defaultIsDrive = true;
  } else if (Array.isArray(data?.dirs)) {
    rawItems = data.dirs;
  } else if (Array.isArray(data?.entries)) {
    rawItems = data.entries;
  } else if (Array.isArray(data?.folders)) {
    rawItems = data.folders;
  } else if (Array.isArray(data?.items)) {
    rawItems = data.items;
  } else if (Array.isArray(data?.drives)) {
    rawItems = data.drives;
    defaultIsDrive = true;
  }

  const dirs = rawItems
    .map((item) => {
      if (typeof item === 'string') {
        const leaf = item.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item;
        return {
          name: leaf,
          path: item,
          displayPath: formatDisplayPath(item),
          label: formatDriveLabel(leaf, item),
          isDrive: defaultIsDrive
        };
      }
      if (item && typeof item === 'object' && item.path) {
        const rawName = String(item.name || item.label || item.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item.path);
        const itemPath = String(item.path);
        return {
          name: rawName,
          path: itemPath,
          displayPath: String(item.windowsPath || '') || formatDisplayPath(itemPath),
          label: formatDriveLabel(String(item.label || rawName), itemPath),
          isDrive: defaultIsDrive || Boolean(item.isDrive || item.kind === 'drive' || item.type === 'drive')
        };
      }
      return null;
    })
    .filter(Boolean);

  const crumbs = Array.isArray(data?.breadcrumbs) && data.breadcrumbs.length
    ? data.breadcrumbs.map((b) => ({
        label: formatDriveLabel(String(b.label || b.name || ''), String(b.path || '')),
        path: String(b.path || '')
      }))
    : buildBreadcrumbs(currentPath);

  return { dirs, currentPath, currentDisplay, crumbs };
}

export function renderFolderBreadcrumbs(crumbs) {
  const host = $('fb-breadcrumbs');
  if (!host) return;
  const nodes = [];
  crumbs.forEach((crumb, idx) => {
    if (idx > 0) {
      nodes.push(el('span', { className: 'fb-sep', textContent: '/' }));
    }
    const isLast = idx === crumbs.length - 1;
    nodes.push(el('button', {
      type: 'button',
      className: 'fb-crumb' + (isLast ? ' is-current' : ''),
      textContent: crumb.label,
      disabled: isLast,
      onClick: () => { void loadFolderBrowser(crumb.path); }
    }));
  });
  host.replaceChildren(...nodes);
}

export function renderFolderList() {
  const list = $('fb-list');
  if (!list) return;
  if (state.modal.loading) {
    list.replaceChildren(el('div', { className: 'empty-state', textContent: 'Đang đọc danh sách thư mục…' }));
    return;
  }
  const q = state.modal.filter.trim().toLowerCase();
  const visible = state.modal.dirs.filter((item) => {
    if (!q) return true;
    return (
      item.label.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.path.toLowerCase().includes(q)
    );
  });

  if (!visible.length) {
    list.replaceChildren(
      el('div', {
        className: 'empty-state',
        textContent: q
          ? 'Không có thư mục nào khớp từ khóa.'
          : (state.modal.currentPath ? 'Thư mục này không có thư mục con.' : 'Không tìm thấy ổ đĩa nào.')
      })
    );
    return;
  }

  const makeFolderIcon = (isDrive) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.flexShrink = '0';
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute(
      'd',
      isDrive
        ? 'M22 12H2M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z'
        : 'M3 7a2 2 0 0 1 2-2h4.2l1.8 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z'
    );
    svg.append(path);
    return svg;
  };

  const rows = visible.map((item) => el('button', {
    type: 'button',
    className: 'folder-item',
    title: item.displayPath || item.path,
    onClick: () => { void loadFolderBrowser(item.path); }
  }, [
    makeFolderIcon(item.isDrive),
    el('span', { textContent: item.label })
  ]));
  list.replaceChildren(...rows);
}

export async function loadFolderBrowser(targetPath = '') {
  state.modal.loading = true;
  state.modal.currentPath = targetPath;
  renderFolderList();
  const useBtn = $('fb-use-current');
  if (useBtn) {
    useBtn.hidden = !targetPath;
    useBtn.disabled = !targetPath;
  }
  const preview = $('fb-selected-preview');
  if (preview) {
    preview.textContent = targetPath ? formatDisplayPath(targetPath) : 'Chưa chọn thư mục';
    if (targetPath) preview.setAttribute('title', targetPath);
    else preview.removeAttribute('title');
  }

  try {
    const url = targetPath
      ? `/api/fs-dirs?path=${encodeURIComponent(targetPath)}`
      : '/api/fs-dirs';
    const data = await apiJson(url, { timeoutMs: 8000 });
    const normalized = normalizeFsDirResponse(data);
    state.modal.dirs = normalized.dirs;
    state.modal.currentPath = normalized.currentPath || '';
    state.modal.filter = '';
    setFieldValue($('fb-filter'), '');
    state.modal.loading = false;
    renderFolderBreadcrumbs(normalized.crumbs);
    renderFolderList();
    if (useBtn) {
      useBtn.hidden = !state.modal.currentPath;
      useBtn.disabled = !state.modal.currentPath;
    }
    if (preview) {
      const cur = state.modal.currentPath;
      const display = normalized.currentDisplay || formatDisplayPath(cur);
      preview.textContent = cur ? display : 'Chưa chọn thư mục';
      if (cur) preview.setAttribute('title', cur);
      else preview.removeAttribute('title');
    }
  } catch (err) {
    state.modal.loading = false;
    state.modal.dirs = [];
    state.modal.currentPath = '';
    if (useBtn) {
      useBtn.hidden = true;
      useBtn.disabled = true;
    }
    renderFolderBreadcrumbs(buildBreadcrumbs(targetPath));
    const list = $('fb-list');
    if (list) {
      list.replaceChildren(
        el('div', {
          className: 'empty-state',
          textContent: err?.message || 'Chưa mở được trình duyệt thư mục. Bạn vẫn có thể gõ đường dẫn trực tiếp vào ô bên dưới.'
        })
      );
    }
  }
}

export function openProjectModal(mode = 'add', project = null) {
  const modal = $('project-modal');
  if (!modal) return;
  state.modal.mode = mode;
  state.modal.originalName = project?.name || '';
  state.modal.filter = '';
  setFieldValue($('fb-filter'), '');
  setModalError('');

  const title = $('project-modal-title');
  const submitBtn = $('pm-submit');
  const pathInput = $('pm-path');
  const nameInput = $('pm-name');
  const setActiveCb = $('pm-set-active');

  if (mode === 'edit' && project) {
    if (title) title.textContent = `Sửa dự án "${project.name}"`;
    if (submitBtn) submitBtn.textContent = 'Lưu thay đổi';
    setFieldValue(pathInput, project.path || '');
    setFieldValue(nameInput, project.name || '');
    if (setActiveCb) setActiveCb.checked = Boolean(project.isActive);
    state.modal.nameAutoGenerated = false;
  } else {
    if (title) title.textContent = 'Thêm dự án mới';
    if (submitBtn) submitBtn.textContent = 'Thêm dự án';
    setFieldValue(pathInput, '');
    setFieldValue(nameInput, '');
    if (setActiveCb) setActiveCb.checked = true;
    state.modal.nameAutoGenerated = true;
  }

  modal.hidden = false;
  void loadFolderBrowser(mode === 'edit' && project?.path ? project.path : '');
  window.setTimeout(() => {
    if (mode === 'edit' && nameInput) nameInput.focus();
    else if ($('fb-filter')) $('fb-filter').focus();
  }, 30);
}

export function closeProjectModal() {
  const modal = $('project-modal');
  if (modal) modal.hidden = true;
  setModalError('');
}

export async function submitProjectModal(ev) {
  ev.preventDefault();
  if (state.modal.submitting) return;
  const rawPath = getFieldValue($('pm-path')).trim().replace(/^["']+|["']+$/g, '').trim();
  const rawName = getFieldValue($('pm-name')).trim();
  const setActive = Boolean($('pm-set-active')?.checked);

  if (!rawPath) {
    setModalError('Bạn chưa chọn hoặc nhập đường dẫn thư mục dự án.');
    return;
  }
  if (!rawName) {
    setModalError('Bạn chưa đặt tên dự án.');
    return;
  }
  if (!PROJECT_NAME_RE.test(rawName)) {
    setModalError('Tên dự án chỉ dùng chữ không dấu, số, dấu gạch ngang (-) hoặc gạch dưới (_), tối đa 64 ký tự.');
    return;
  }

  const { list, activeName, activeList } = getNormalizedWorkspaces();
  const isEdit = state.modal.mode === 'edit';
  const origName = state.modal.originalName;
  const duplicate = list.find(
    (p) => p.name.toLowerCase() === rawName.toLowerCase() && (!isEdit || p.name !== origName)
  );
  if (duplicate) {
    setModalError(`Tên dự án "${rawName}" đã tồn tại. Hãy chọn tên khác.`);
    return;
  }

  const nextWorkspaces = {};
  let replaced = false;
  for (const item of list) {
    if (isEdit && item.name === origName) {
      nextWorkspaces[rawName] = rawPath;
      replaced = true;
    } else {
      nextWorkspaces[item.name] = item.path;
    }
  }
  if (!replaced) {
    nextWorkspaces[rawName] = rawPath;
  }

  let nextActiveList = activeList.filter((n) => n !== origName && Object.hasOwn(nextWorkspaces, n));
  if (isEdit && activeList.includes(origName) && !nextActiveList.includes(rawName)) {
    nextActiveList.push(rawName);
  }
  if (!isEdit && !nextActiveList.includes(rawName)) {
    nextActiveList.push(rawName);
  }

  let nextActive = activeName;
  if (setActive || (isEdit && activeName === origName)) {
    nextActive = rawName;
  } else if (!nextActive || !Object.hasOwn(nextWorkspaces, nextActive)) {
    nextActive = rawName;
  }
  if (nextActive && !nextActiveList.includes(nextActive)) {
    nextActiveList.push(nextActive);
  }

  const submitBtn = $('pm-submit');
  state.modal.submitting = true;
  if (submitBtn) submitBtn.disabled = true;
  setModalError('');

  try {
    await persistWorkspacesMap(nextWorkspaces, nextActiveList, nextActive);
    closeProjectModal();
    showToast(isEdit ? `Đã cập nhật dự án "${rawName}".` : `Đã thêm dự án "${rawName}".`);
    await actions.refreshStatus(true);
  } catch (err) {
    setModalError(err.message || 'Không lưu được thông tin dự án.');
  } finally {
    state.modal.submitting = false;
    if (submitBtn) submitBtn.disabled = false;
  }
}


Object.assign(actions, { switchActiveWorkspace, persistWorkspacesMap, deleteProject, renderProjects, setModalError, formatDriveLabel, buildBreadcrumbs, normalizeFsDirResponse, renderFolderBreadcrumbs, renderFolderList, loadFolderBrowser, openProjectModal, closeProjectModal, submitProjectModal });
