/**
 * public/js/tab-logs-tasks.js — Activity view: background jobs, follow-ups, TASK_PLAN.md, SSE stream, and audit feed.
 */
import {
  actions, VALID_VIEWS, PROJECT_NAME_RE, MAX_AUDIT_ITEMS, MAX_AUDIT_PAGES_PER_SYNC,
  POLL_INTERVAL_MS, MODE_LABELS, POLICY_LABELS, TOOL_LABELS, MUTATION_TOOLS, EXEC_TOOLS,
  state, $, loadSavedView, saveActiveView, el, setFieldValue, getFieldValue, setChip,
  showToast, copyText, apiJson, formatDisplayPath, slugifyFolderName, formatVietnameseUptime,
  formatTime, getWorkspacePath, getNormalizedWorkspaces, getToolLabel, getAuditCategory,
  extractShortTarget, extractMediaPath, getHumanSummary, getRunningCounts
} from './api-client.js';

// ---- Activity View: Jobs, Follow-ups, Plan, SSE, Audit ----
export function renderJobs(telemetry) {
  const card = $('jobs-card');
  const list = $('jobs-list');
  if (!card || !list) return;

  const { calls, nativeRunning, dshRunning, total } = getRunningCounts(telemetry);
  if (total === 0) {
    card.hidden = true;
    state.lastJobsSig = '';
    list.replaceChildren();
    return;
  }

  const sig = JSON.stringify([
    calls.map((c) => [c.id, c.tool, c.workspace]),
    nativeRunning.map((j) => [j.jobId, j.workspace, j.status]),
    dshRunning.map((t) => [t.taskId, t.status])
  ]);
  card.hidden = false;
  if (sig === state.lastJobsSig) return;
  state.lastJobsSig = sig;

  const rows = [];
  for (const call of calls) {
    rows.push(el('div', { className: 'job-row' }, [
      el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0;' }, [
        el('strong', { textContent: getToolLabel(call.tool) }),
        el('span', {
          style: 'color:var(--text-muted);font-size:12px;',
          textContent: `${call.workspace || 'dự án'} · bắt đầu ${formatTime(call.time)}`
        })
      ]),
      el('span', { className: 'chip chip-busy', textContent: 'Đang chạy' })
    ]));
  }

  for (const job of nativeRunning) {
    const shortId = String(job.jobId || '').slice(0, 8);
    const cancelBtn = el('button', {
      type: 'button',
      className: 'btn btn-danger btn-sm',
      textContent: 'Dừng',
      onClick: async () => {
        cancelBtn.disabled = true;
        cancelBtn.textContent = 'Đang dừng…';
        try {
          await apiJson('/api/jobs/cancel', {
            method: 'POST',
            body: { jobId: job.jobId }
          });
          showToast('Đã gửi yêu cầu dừng lệnh.');
          state.lastJobsSig = '';
          await actions.refreshStatus(false);
        } catch (err) {
          showToast(err.message || 'Không dừng được lệnh đang chạy.', true);
          cancelBtn.disabled = false;
          cancelBtn.textContent = 'Dừng';
        }
      }
    });
    rows.push(el('div', { className: 'job-row' }, [
      el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0;' }, [
        el('strong', { textContent: `Lệnh chạy nền #${shortId}` }),
        el('span', {
          style: 'color:var(--text-muted);font-size:12px;',
          textContent: `${job.workspace || 'dự án'}${job.autoBackgrounded ? ' · tự chuyển chạy nền' : ''}`
        })
      ]),
      cancelBtn
    ]));
  }

  for (const task of dshRunning) {
    const shortId = String(task.taskId || '').slice(0, 8);
    rows.push(el('div', { className: 'job-row' }, [
      el('div', { style: 'display:flex;flex-direction:column;gap:2px;min-width:0;' }, [
        el('strong', { textContent: `Tác vụ tự động #${shortId}` }),
        el('span', { style: 'color:var(--text-muted);font-size:12px;', textContent: 'Đang xử lý ở nền' })
      ]),
      el('span', { className: 'chip chip-busy', textContent: 'Đang chạy' })
    ]));
  }

  list.replaceChildren(...rows);
}

export function renderFollowUps(items) {
  const list = $('followups-list');
  if (!list) return;
  const all = Array.isArray(items) ? items : [];
  state.lastFollowUps = all;

  const visible = all.filter((item) => item && !state.dismissedFollowUps.has(item.id) && item.status !== 'dismissed');
  const sig = JSON.stringify(visible.map((i) => [i.id, i.status, i.summary, i.nextStep, i.dueAt]));
  if (sig === state.lastFollowUpsSig) return;
  state.lastFollowUpsSig = sig;

  if (!visible.length) {
    list.replaceChildren(
      el('div', { className: 'empty-state', textContent: 'Không có nhắc việc nào đang mở.' })
    );
    return;
  }

  const cards = visible.map((item) => {
    const ws = item.workspace || state.status?.activeWorkspace || 'dự án';
    const isOverdue = item.status === 'overdue';
    const statusText = isOverdue ? 'Quá hạn' : (item.status === 'active' ? 'Cần cập nhật' : 'Đã báo cáo');
    const nextStepText = item.nextStep || 'Tiếp tục các bước đang làm trong danh sách việc';

    const copyBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      textContent: 'Sao chép câu nhắc',
      onClick: async () => {
        const prompt = `@Local MCP Call task_follow_up({ followUpId: "${item.id}", status: "progress", summary: "Tiếp tục làm dự án (${ws})", nextStep: ${JSON.stringify(nextStepText)} }) and proceed.`;
        const ok = await copyText(prompt);
        showToast(ok ? 'Đã sao chép câu nhắc!' : 'Không sao chép được câu nhắc.', !ok);
      }
    });

    const dismissBtn = el('button', {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      textContent: 'Ẩn',
      onClick: async () => {
        dismissBtn.disabled = true;
        try {
          await apiJson('/api/follow-ups/dismiss', {
            method: 'POST',
            body: { id: item.id }
          });
          state.dismissedFollowUps.add(item.id);
          state.lastFollowUpsSig = '';
          renderFollowUps(state.lastFollowUps);
          showToast('Đã ẩn nhắc việc.');
        } catch (err) {
          showToast(err.message || 'Không ẩn được nhắc việc.', true);
          dismissBtn.disabled = false;
        }
      }
    });

    return el('article', {
      className: 'followup-card',
      style: isOverdue ? 'border-color:var(--danger-border);background:var(--danger-soft);' : ''
    }, [
      el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
          el('strong', { textContent: ws }),
          el('span', { className: isOverdue ? 'chip chip-err' : 'chip chip-warn', textContent: statusText })
        ]),
        el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;' }, [copyBtn, dismissBtn])
      ]),
      item.summary ? el('div', { style: 'font-size:14px;color:var(--text);', textContent: String(item.summary) }) : null,
      el('div', {
        style: 'font-size:13px;color:var(--text-muted);',
        textContent: (item.status === 'active' || isOverdue)
          ? `Hạn báo cáo ${formatTime(item.dueAt)}. Bước tiếp: ${nextStepText}`
          : (item.verification || nextStepText)
      })
    ]);
  });

  list.replaceChildren(...cards);
}

export function renderPlan(plan) {
  const progressText = $('plan-progress-text');
  const progressBar = $('plan-progress-bar');
  const itemsHost = $('plan-items');
  const rawHost = $('plan-raw');

  const content = typeof plan?.content === 'string' ? plan.content : '';
  const isMissing = !plan || plan.status === 'missing';
  if (rawHost) {
    rawHost.textContent = isMissing
      ? 'Dự án này chưa có file TASK_PLAN.md.'
      : (content || 'File TASK_PLAN.md hiện đang trống.');
  }

  const lines = content.split(/\r?\n/);
  const parsed = [];
  let completed = 0;
  lines.forEach((line, idx) => {
    const m = line.match(/^\s*-\s*\[([ xX/])\]\s*(.+)$/);
    if (!m) return;
    const done = m[1].toLowerCase() === 'x';
    const inProg = m[1] === '/';
    if (done) completed++;
    parsed.push({ lineIndex: idx, done, inProg, text: m[2].trim() });
  });

  const total = parsed.length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  if (progressText) progressText.textContent = `${completed}/${total} việc xong`;
  if (progressBar) progressBar.style.width = `${pct}%`;

  if (!itemsHost) return;
  const sig = JSON.stringify(parsed);
  if (sig === state.lastPlanSignature) return;
  state.lastPlanSignature = sig;

  if (!parsed.length) {
    itemsHost.replaceChildren(
      el('div', { className: 'empty-state', textContent: 'Chưa có việc nào trong TASK_PLAN.md.' })
    );
    return;
  }

  const rows = parsed.map((item) => {
    const cb = el('input', {
      type: 'checkbox',
      checked: item.done,
      onChange: async () => {
        cb.disabled = true;
        try {
          const nextState = cb.checked ? 'completed' : 'pending';
          const updated = await apiJson('/api/plan', {
            method: 'POST',
            body: { toggleLine: item.lineIndex, nextState }
          });
          state.plan = updated;
          state.lastPlanSignature = '';
          renderPlan(updated);
        } catch (err) {
          cb.checked = !cb.checked;
          showToast(err.message || 'Không cập nhật được trạng thái việc.', true);
        } finally {
          cb.disabled = false;
        }
      }
    });
    const labelText = item.inProg ? `[Đang làm] ${item.text}` : item.text;
    return el('label', { className: 'plan-item' + (item.done ? ' is-done' : (item.inProg ? ' is-doing' : '')) }, [
      cb,
      el('span', { textContent: labelText })
    ]);
  });
  itemsHost.replaceChildren(...rows);
}

export function setLiveActivityState(connected) {
  const chip = $('activity-live-status');
  if (!chip) return;
  if (connected) setChip(chip, 'Đang theo dõi trực tiếp', 'chip-ok');
  else setChip(chip, 'Đang kết nối lại…', 'chip-warn');
}

export function connectActivityStream() {
  window.clearTimeout(state.activityRetryTimer);
  if (state.activitySource) {
    try { state.activitySource.close(); } catch {}
    state.activitySource = null;
  }
  setLiveActivityState(false);

  const qs = (state.activityCursor || state.activityStreamId)
    ? `?cursor=${encodeURIComponent(String(state.activityCursor))}&streamId=${encodeURIComponent(state.activityStreamId)}`
    : '';
  let source;
  try {
    source = new EventSource(`/api/activity/stream${qs}`);
  } catch {
    state.activityRetryTimer = window.setTimeout(connectActivityStream, 2000);
    return;
  }
  state.activitySource = source;

  source.onopen = () => {
    if (source !== state.activitySource) return;
    setLiveActivityState(true);
  };

  source.addEventListener('activity', (ev) => {
    if (source !== state.activitySource) return;
    try {
      const batch = JSON.parse(ev.data);
      setLiveActivityState(true);
      if (batch.reset) state.activityCursor = 0;
      if (batch.streamId) state.activityStreamId = String(batch.streamId);
      if (typeof batch.cursor === 'number') state.activityCursor = batch.cursor;
      if (Array.isArray(batch.followUps)) renderFollowUps(batch.followUps);
      if (Array.isArray(batch.events) && batch.events.length) {
        void syncAudit();
      }
    } catch {
      setLiveActivityState(false);
      source.close();
      window.clearTimeout(state.activityRetryTimer);
      state.activityRetryTimer = window.setTimeout(connectActivityStream, 1500);
    }
  });

  source.onerror = () => {
    if (source !== state.activitySource) return;
    setLiveActivityState(false);
  };
}

export function resetAuditForWorkspace(nextRoot) {
  state.seenRoot = nextRoot || '';
  state.auditCursor = 0;
  state.auditEntries = [];
  state.auditSeenKeys.clear();
  renderAuditFeed();
  actions.renderHomeRecent();
}

export function buildAuditKey(entry) {
  return `${entry?.id || ''}|${entry?.phase || ''}|${entry?.time || ''}|${entry?.tool || ''}`;
}

export async function syncAudit() {
  if (state.auditSyncing) return;
  state.auditSyncing = true;
  let added = false;
  try {
    for (let page = 0; page < MAX_AUDIT_PAGES_PER_SYNC; page++) {
      const prevCursor = state.auditCursor;
      const data = await apiJson(`/api/audit?cursor=${encodeURIComponent(String(prevCursor))}`, { timeoutMs: 8000 });
      if (data?.reset) {
        state.auditEntries = [];
        state.auditSeenKeys.clear();
        added = true;
      }
      const batch = Array.isArray(data?.entries) ? data.entries : [];
      for (const entry of batch) {
        const key = buildAuditKey(entry);
        if (state.auditSeenKeys.has(key)) continue;
        state.auditSeenKeys.add(key);
        state.auditEntries.unshift(entry);
        added = true;
      }
      if (state.auditEntries.length > MAX_AUDIT_ITEMS) {
        const removed = state.auditEntries.splice(MAX_AUDIT_ITEMS);
        for (const old of removed) state.auditSeenKeys.delete(buildAuditKey(old));
      }
      if (typeof data?.cursor === 'number') {
        state.auditCursor = data.cursor;
      }
      if (!data?.hasMore || state.auditCursor === prevCursor) break;
    }
  } catch {
    // Quietly retry on next poll tick.
  } finally {
    state.auditSyncing = false;
  }
  if (added) {
    renderAuditFeed();
    actions.renderHomeRecent();
  }
}

export function buildMediaPreview(entry) {
  const clean = extractMediaPath(entry);
  if (!clean) return null;
  const isImg = /\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(clean);
  const isVid = !isImg && /\.(mp4|webm)$/i.test(clean);
  if (!isImg && !isVid) return null;

  const wsParam = entry.workspace ? `&ws=${encodeURIComponent(String(entry.workspace))}` : '';
  const encodedPath = encodeURIComponent(clean);
  const previewUrl = `/api/media?path=${encodedPath}${wsParam}${isImg ? '&preview=1' : ''}`;
  const fullUrl = `/api/media?path=${encodedPath}${wsParam}`;

  const wrap = el('div', { className: 'audit-media' });
  const fileLabel = clean.split('/').pop() || clean;

  if (isImg) {
    const img = el('img', {
      src: previewUrl,
      alt: fileLabel,
      loading: 'lazy',
      decoding: 'async',
      className: 'audit-media-img'
    });
    img.addEventListener('error', () => wrap.remove());
    const openLink = el('a', {
      href: fullUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      className: 'btn btn-secondary btn-sm',
      textContent: 'Mở ảnh gốc'
    });
    wrap.append(img, el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-top:1px solid var(--border);background:var(--surface);flex-wrap:wrap;' }, [
      el('span', { style: 'font-size:12.5px;color:var(--text-muted);overflow-wrap:anywhere;', textContent: fileLabel }),
      openLink
    ]));
  } else {
    const video = el('video', {
      src: fullUrl,
      controls: true,
      preload: 'metadata',
      className: 'audit-media-video'
    });
    video.addEventListener('error', () => wrap.remove());
    const openLink = el('a', {
      href: fullUrl,
      target: '_blank',
      rel: 'noopener noreferrer',
      className: 'btn btn-secondary btn-sm',
      textContent: 'Mở video'
    });
    wrap.append(video, el('div', { style: 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-top:1px solid var(--border);background:var(--surface);flex-wrap:wrap;' }, [
      el('span', { style: 'font-size:12.5px;color:var(--text-muted);overflow-wrap:anywhere;', textContent: fileLabel }),
      openLink
    ]));
  }
  return wrap;
}

export function renderAuditFeed() {
  const feed = $('audit-feed');
  if (!feed) return;
  const filter = state.auditFilter;
  const q = state.auditSearch.trim().toLowerCase();

  const filtered = state.auditEntries.filter((entry) => {
    const cat = getAuditCategory(entry);
    if (filter !== 'all' && cat !== filter) return false;
    if (!q) return true;
    const haystack = [
      getToolLabel(entry.tool),
      entry.tool || '',
      entry.workspace || '',
      entry.summary || '',
      entry.error || '',
      entry.arguments ? JSON.stringify(entry.arguments) : ''
    ].join(' ').toLowerCase();
    return haystack.includes(q);
  });

  if (!filtered.length) {
    feed.replaceChildren(
      el('li', {
        className: 'empty-state',
        textContent: state.auditEntries.length
          ? 'Không có hoạt động nào khớp bộ lọc.'
          : 'Chưa có thao tác nào từ Gemini.'
      })
    );
    return;
  }

  const items = filtered.map((entry) => {
    const info = getHumanSummary(entry);
    const isErr = entry.phase === 'completion' && entry.ok === false;
    const chipCls = entry.phase === 'admission' ? 'chip-busy' : (isErr ? 'chip-err' : 'chip-ok');
    const detailsParts = [];
    if (entry.arguments && Object.keys(entry.arguments).length) {
      try {
        detailsParts.push(`Tham số:\n${JSON.stringify(entry.arguments, null, 2)}`);
      } catch {
        detailsParts.push(`Tham số: ${String(entry.arguments)}`);
      }
    }
    if (entry.summary) detailsParts.push(`Kết quả:\n${String(entry.summary)}`);
    if (entry.error) detailsParts.push(`Lỗi:\n${String(entry.error)}`);

    const detailNode = detailsParts.length
      ? el('details', { className: 'subtle-details' }, [
          el('summary', { textContent: 'Xem chi tiết' }),
          el('pre', { className: 'code-block', textContent: detailsParts.join('\n\n') })
        ])
      : null;

    const mediaNode = buildMediaPreview(entry);

    return el('li', { className: 'audit-item' + (isErr ? ' is-error' : '') }, [
      el('div', { className: 'audit-head' }, [
        el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' }, [
          el('strong', { textContent: info.label }),
          el('span', { className: `chip ${chipCls}`, textContent: info.statusText }),
          entry.workspace ? el('span', { className: 'chip', textContent: String(entry.workspace) }) : null
        ]),
        el('span', { style: 'font-size:12px;font-weight:500;color:var(--text-muted);', textContent: formatTime(entry.time) })
      ]),
      info.target ? el('div', { className: 'audit-sub', textContent: info.target }) : null,
      entry.error ? el('div', { style: 'font-size:13.5px;color:#b91c1c;overflow-wrap:anywhere;', textContent: String(entry.error) }) : null,
      !entry.error && entry.summary
        ? el('div', { style: 'font-size:13.5px;color:var(--text-secondary);overflow-wrap:anywhere;', textContent: String(entry.summary).slice(0, 220) })
        : null,
      mediaNode,
      detailNode
    ]);
  });

  feed.replaceChildren(...items);
}


Object.assign(actions, { renderJobs, renderFollowUps, renderPlan, setLiveActivityState, connectActivityStream, resetAuditForWorkspace, buildAuditKey, syncAudit, buildMediaPreview, renderAuditFeed });
