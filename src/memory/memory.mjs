import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { collectDshObservationsForMemory } from '../infra/dsh-power.mjs';

const validTaskStatuses = new Set(['pending', 'in_progress', 'completed', 'blocked', 'cancelled']);
const validPdcaPhases = new Set(['plan', 'do', 'check', 'act', 'completed']);
const validExecutionModes = new Set(['task_mode', 'one_shot', 'interactive']);
const validActDecisions = new Set(['', 'standardize_and_complete', 'iterate_next_cycle', 'rollback_and_replan']);

function localDateParts(nowMs = Date.now()) {
  const shifted = new Date(nowMs + 7 * 3600 * 1000);
  const iso = shifted.toISOString();
  return {
    dateCode: iso.slice(0, 10),
    timeCode: iso.slice(11, 19) + '+07:00'
  };
}

function isValidConstitutionState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.projectName !== undefined && typeof value.projectName !== 'string') return false;
  if (value.techStack !== undefined && (!Array.isArray(value.techStack) || value.techStack.some(item => typeof item !== 'string'))) return false;
  if (value.invariants !== undefined && (!Array.isArray(value.invariants) || value.invariants.some(item => typeof item !== 'string'))) return false;
  if (value.commands !== undefined) {
    if (!value.commands || typeof value.commands !== 'object' || Array.isArray(value.commands)) return false;
    if (Object.values(value.commands).some(cmd => typeof cmd !== 'string')) return false;
  }
  return true;
}

function isValidTasksState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) return false;
  if (value.activeGoal !== undefined && typeof value.activeGoal !== 'string') return false;
  if (!Array.isArray(value.tasks)) return false;
  for (const task of value.tasks) {
    if (!task || typeof task !== 'object' || Array.isArray(task)) return false;
    if (typeof task.id !== 'string' || !task.id.trim() || typeof task.title !== 'string' || !task.title.trim()) return false;
    if (task.status !== undefined && !validTaskStatuses.has(task.status)) return false;
    for (const key of ['ownerAgent', 'verification', 'notes']) {
      if (task[key] !== undefined && typeof task[key] !== 'string') return false;
    }
    if (task.touchedFiles !== undefined && (!Array.isArray(task.touchedFiles) || task.touchedFiles.some(f => typeof f !== 'string'))) return false;
  }
  return true;
}

function createDefaultPdcaState() {
  return {
    revision: 0,
    executionMode: 'task_mode',
    goal: '',
    qualityStandard: {
      minScore: 90,
      requireSyntaxPass: true,
      requireStructuralPass: true,
      requireVerificationPass: true,
      criteria: [],
      invariants: []
    },
    wbs: [],
    risks: [],
    cycle: {
      number: 1,
      phase: 'plan',
      hypothesis: '',
      planSummary: '',
      doSummary: '',
      touchedFiles: [],
      checkResults: {
        syntaxPassed: true,
        structuralPassed: true,
        verificationPassed: false,
        exitCode: null,
        gapsFound: [],
        score: 0,
        grade: 'Pending',
        passedAllGates: false
      },
      actDecision: '',
      improvements: '',
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    },
    history: []
  };
}

function isValidPdcaState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) return false;
  if (value.executionMode !== undefined && !validExecutionModes.has(value.executionMode)) return false;
  if (value.goal !== undefined && typeof value.goal !== 'string') return false;
  if (value.wbs !== undefined && !Array.isArray(value.wbs)) return false;
  if (value.risks !== undefined && !Array.isArray(value.risks)) return false;
  if (value.history !== undefined && !Array.isArray(value.history)) return false;
  if (!value.cycle || typeof value.cycle !== 'object' || Array.isArray(value.cycle)) return false;
  if (!Number.isSafeInteger(value.cycle.number) || value.cycle.number < 1) return false;
  if (!validPdcaPhases.has(value.cycle.phase)) return false;
  return true;
}

function isValidCheckpointState(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (value.revision !== undefined && (!Number.isSafeInteger(value.revision) || value.revision < 0)) return false;
  return true;
}

export async function createMemoryEngine({ root, writeState, redact = value => value, safePath } = {}) {
  if (!root || typeof writeState !== 'function') throw Error('Memory engine requires root and writeState');
  const paths = {
    constitution: '.agents/memory/constitution.json',
    tasks: '.agents/memory/tasks.json',
    pdca: '.agents/memory/pdca.json',
    handbrake: '.agents/memory/HANDBRAKE.json',
    episodes: '.agents/memory/episodes.jsonl',
    decisions: '.agents/memory/decisions.jsonl',
    checkpoint: '.agents/remote-checkpoint.json'
  };
  const file = relative => safePath ? safePath(root, relative) : path.join(root, ...relative.split('/'));
  await fs.mkdir(await file('.agents/memory/notes'), { recursive: true });
  await fs.mkdir(await file('.agents/memory/pdca-sessions'), { recursive: true });
  await fs.mkdir(await file('.agents/logs/payloads'), { recursive: true });
  const resolvePdcaRelPath = (sessionKey = '') => {
    const raw = String(sessionKey || '').trim();
    if (!raw || raw === 'default') return paths.pdca;
    return `.agents/memory/pdca-sessions/pdca-${raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64)}.json`;
  };
  await fs.mkdir(await file('.agents/cache/media'), { recursive: true });
  await fs.mkdir(await file('.agents/cache/payloads'), { recursive: true });
  const defaultPdca = createDefaultPdcaState();
  for (const [relative, initial] of [
    [paths.constitution, '{}\n'],
    [paths.tasks, '{"revision":0,"activeGoal":"","tasks":[]}\n'],
    [paths.pdca, JSON.stringify(defaultPdca, null, 2) + '\n']
  ]) {
    try { await fs.writeFile(await file(relative), initial, { flag: 'wx' }); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  let mutationTail = Promise.resolve();
  const serialize = fn => {
    const run = mutationTail.then(fn, fn);
    mutationTail = run.catch(() => {});
    return run;
  };
  const backupAndRepair = async (relative, fallback, repairState = fallback) => {
    const target = await file(relative);
    const backup = `${relative}.corrupt-${Date.now()}-${randomUUID().slice(0, 8)}.bak`;
    try { await fs.copyFile(target, await file(backup)); } catch {}
    await writeState(relative, JSON.stringify(repairState, null, 2) + '\n', root);
    return structuredClone(fallback);
  };
  const readJson = async (relative, fallback, validate, repairState = fallback) => {
    let raw;
    try { raw = await fs.readFile(await file(relative), 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return structuredClone(fallback); throw error; }
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch { return backupAndRepair(relative, fallback, repairState); }
    if (validate && !validate(parsed)) return backupAndRepair(relative, fallback, repairState);
    return parsed;
  };
  await readJson(paths.constitution, {}, isValidConstitutionState);
  await readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState);
  await readJson(paths.pdca, defaultPdca, isValidPdcaState);
  const readTail = async (relative, count, maxBytes = 65536) => {
    let handle;
    try {
      handle = await fs.open(await file(relative), 'r');
      const { size } = await handle.stat();
      if (size <= 0 || count <= 0) return [];
      const chunkSize = 16384;
      let position = size, totalRead = 0, newlineCount = 0;
      const chunks = [];
      while (position > 0 && totalRead < maxBytes && newlineCount <= count) {
        const readSize = Math.min(chunkSize, position, maxBytes - totalRead);
        position -= readSize;
        const buf = Buffer.allocUnsafe(readSize);
        const { bytesRead } = await handle.read(buf, 0, readSize, position);
        const slice = buf.subarray(0, bytesRead);
        chunks.unshift(slice);
        totalRead += bytesRead;
        for (let i = 0; i < slice.length; i++) if (slice[i] === 10) newlineCount++;
      }
      let text = Buffer.concat(chunks).toString('utf8');
      if (position > 0) {
        const firstNewline = text.indexOf('\n');
        text = firstNewline >= 0 ? text.slice(firstNewline + 1) : '';
      }
      return text.split(/\r?\n/).filter(Boolean).slice(-count).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    } finally {
      await handle?.close();
    }
  };
  const append = async (relative, data) => {
    const targetFile = await file(relative);
    try {
      const st = await fs.lstat(targetFile);
      if (st.isFile() && !st.isSymbolicLink() && st.size >= 16 * 1024 * 1024) {
        const rotated = `${targetFile}.${Date.now()}.1`;
        await fs.rename(targetFile, rotated);
        const dir = path.dirname(targetFile), base = path.basename(targetFile);
        const old = (await fs.readdir(dir)).filter(n => n.startsWith(base + '.') && n.endsWith('.1')).sort();
        while (old.length > 2) {
          const rmTarget = old.shift();
          await fs.rm(path.join(dir, rmTarget), { force: true });
        }
      }
    } catch {}
    const record = redact({ id: randomUUID(), time: new Date().toISOString(), ...data });
    await fs.appendFile(targetFile, JSON.stringify(record) + '\n', 'utf8');
    return record;
  };
  const hashFile = async relative => {
    try {
      const target = await file(relative), stat = await fs.stat(target);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
      return { sha256: createHash('sha256').update(await fs.readFile(target)).digest('hex').slice(0, 16), mtimeMs: Math.floor(stat.mtimeMs), size: stat.size };
    } catch { return null; }
  };
  const detectDrift = async manifest => {
    const entries = Object.entries(manifest ?? {});
    if (!entries.length) return [];
    const drift = [];
    const nowMs = Date.now();
    const CONCURRENCY = 32;
    for (let i = 0; i < entries.length; i += CONCURRENCY) {
      const slice = entries.slice(i, i + CONCURRENCY);
      const batchOut = await Promise.all(slice.map(async ([relative, previous]) => {
        try {
          const target = await file(relative), stat = await fs.stat(target);
          if (!stat.isFile()) return `${relative} (deleted)`;
          const curMtime = Math.floor(stat.mtimeMs);
          const hasPrevMeta = previous && Number.isFinite(previous.mtimeMs) && Number.isFinite(previous.size);
          if (hasPrevMeta && curMtime === Math.floor(previous.mtimeMs) && stat.size === previous.size && (stat.size > 65536 || (nowMs - stat.mtimeMs) > 5000)) {
            return null;
          }
          if (stat.size > 8 * 1024 * 1024) {
            return (hasPrevMeta && stat.size !== previous.size) ? `${relative} (modified)` : null;
          }
          const sha = createHash('sha256').update(await fs.readFile(target)).digest('hex').slice(0, 16);
          return sha !== previous?.sha256 ? `${relative} (modified)` : null;
        } catch {
          return `${relative} (deleted)`;
        }
      }));
      for (const item of batchOut) if (item) drift.push(item);
    }
    return drift;
  };
  const renderPlan = async (state, pdcaState = null) => {
    const pdca = pdcaState ?? await readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState);
    const effectiveGoal = state.activeGoal || pdca.goal || '';
    const lines = [
      '# Task Plan',
      `Last Updated: ${new Date().toISOString()} (Revision ${state.revision})`,
      `**Execution Mode:** ${pdca.executionMode || 'task_mode'}`,
      ...(effectiveGoal ? [`**Active Goal:** ${effectiveGoal}`] : []),
      `**PDCA Cycle #${pdca.cycle?.number ?? 1}:** [${String(pdca.cycle?.phase ?? 'plan').toUpperCase()}]${pdca.cycle?.hypothesis ? ` — ${pdca.cycle.hypothesis}` : ''}`
    ];
    if (Array.isArray(pdca.qualityStandard?.criteria) && pdca.qualityStandard.criteria.length > 0) {
      lines.push(`**Quality Standard (Min Score ${pdca.qualityStandard.minScore ?? 90}/100):** ${pdca.qualityStandard.criteria.join(' | ')}`);
    }
    lines.push('');
    const itemsToRender = (state.tasks?.length ? state.tasks : pdca.wbs) ?? [];
    for (const task of itemsToRender) {
      const box = { completed: '[x]', in_progress: '[/]', blocked: '[!]' }[task.status] ?? '[ ]';
      const phaseTag = task.pdcaPhase ? ` [${String(task.pdcaPhase).toUpperCase()}]` : '';
      lines.push(`- ${box} **${task.id}**${phaseTag}: ${task.title}${task.ownerAgent ? ` *(agent: ${task.ownerAgent})*` : ''}${task.touchedFiles?.length ? ` — files: \`${task.touchedFiles.join('`, `')}\`` : ''}`);
      if (task.verification || task.verificationEvidence) lines.push(`  - *Verified:* ${task.verification || task.verificationEvidence}`);
      if (task.notes) lines.push(`  - *Note:* ${task.notes}`);
    }
    await fs.writeFile(await file('TASK_PLAN.md'), lines.join('\n') + '\n', 'utf8');
  };

  const coalescibleOps = new Set(['read_file', 'read_files', 'read', 'list_dir', 'glob', 'grep', 'code_search', 'code_def', 'file_outline', 'read_symbol', 'native_job_status', 'job_output', 'job_list', 'workspace_bootstrap', 'check_syntax']);

  const recordActivityLog = ({ node = 'Local MCP', workspace = path.basename(root), agentId = 'cloud-agent', tool = 'unknown', files = [], ok = true, summary = '', nextStep = '', error = '', rawOutput = '' } = {}) => serialize(async () => {
    const { dateCode, timeCode } = localDateParts();
    const logRel = `.agents/logs/${dateCode}.jsonl`;
    const logTarget = await file(logRel);
    await fs.mkdir(path.dirname(logTarget), { recursive: true });

    let payloadRef = null;
    if (typeof rawOutput === 'string' && rawOutput.length > 600) {
      const payloadDirRel = `.agents/logs/payloads/${dateCode}`;
      await fs.mkdir(await file(payloadDirRel), { recursive: true });
      const callHash = randomUUID().slice(0, 8);
      payloadRef = `${payloadDirRel}/${timeCode.slice(0, 8).replace(/:/g, '')}-${tool}-${callHash}.log`;
      try {
        await fs.writeFile(await file(payloadRef), String(redact(rawOutput)).slice(0, 64000) + '\n', 'utf8');
      } catch { payloadRef = null; }
    }

    const cleanFiles = [...new Set((files || []).map(String))].slice(0, 6);
    const shortSummary = String(redact(error || summary || tool)).replace(/\s+/g, ' ').trim().slice(0, 140);
    const shortNext = String(redact(nextStep || '')).replace(/\s+/g, ' ').trim().slice(0, 120);

    let entry = redact({
      d: dateCode,
      t: timeCode,
      node: String(node).slice(0, 24),
      ws: String(workspace).slice(0, 32),
      agent: String(agentId).slice(0, 24),
      op: String(tool).slice(0, 32),
      ok: Boolean(ok),
      count: 1,
      ...(cleanFiles.length ? { files: cleanFiles } : {}),
      msg: shortSummary,
      ...(shortNext ? { next: shortNext } : {}),
      ...(payloadRef ? { ref: payloadRef } : {})
    });

    try {
      const rawLog = await fs.readFile(logTarget, 'utf8');
      const lines = rawLog.trim().split(/\r?\n/).filter(Boolean);
      if (lines.length > 0 && coalescibleOps.has(tool) && ok) {
        const last = JSON.parse(lines[lines.length - 1]);
        if (last && last.op === tool && last.ws === entry.ws && last.agent === entry.agent && last.ok === true) {
          if (payloadRef && last.ref && last.ref !== payloadRef) {
            try { await fs.rm(await file(last.ref), { force: true }); } catch {}
          }
          const mergedFiles = [...new Set([...(last.files || []), ...cleanFiles])].slice(0, 8);
          entry = {
            ...last,
            t: timeCode,
            count: (Number(last.count) || 1) + 1,
            ...(mergedFiles.length ? { files: mergedFiles } : {}),
            ...(payloadRef ? { ref: payloadRef } : (last.ref ? { ref: last.ref } : {})),
            msg: `${shortSummary} (coalesced x${(Number(last.count) || 1) + 1})`
          };
          lines[lines.length - 1] = JSON.stringify(entry);
          await fs.writeFile(logTarget, lines.join('\n') + '\n', 'utf8');
        } else {
          await fs.appendFile(logTarget, JSON.stringify(entry) + '\n', 'utf8');
        }
      } else {
        await fs.appendFile(logTarget, JSON.stringify(entry) + '\n', 'utf8');
      }
    } catch (err) {
      if (err.code === 'ENOENT') {
        await fs.writeFile(logTarget, JSON.stringify(entry) + '\n', 'utf8');
      }
    }

    const prevHb = await readJson(paths.handbrake, {}, v => v && typeof v === 'object' && !Array.isArray(v));
    const handbrake = redact({
      date: dateCode,
      time: timeCode,
      node: String(node).slice(0, 24),
      workspace: String(workspace).slice(0, 32),
      lastAgent: String(agentId).slice(0, 24),
      status: ok ? 'ready_for_handoff' : 'attention_required',
      lastOp: entry.count > 1 ? `${tool} (x${entry.count})` : tool,
      touchedFiles: cleanFiles.length ? cleanFiles : (prevHb.touchedFiles || []).slice(0, 6),
      lastSummary: shortSummary || prevHb.lastSummary || '',
      blocker: ok ? null : shortSummary,
      nextStep: shortNext || prevHb.nextStep || 'Inspect HANDBRAKE.json and TASK_PLAN.md to continue',
      logFile: logRel,
      ...(payloadRef ? { lastPayloadRef: payloadRef } : (prevHb.lastPayloadRef ? { lastPayloadRef: prevHb.lastPayloadRef } : {}))
    });
    await writeState(paths.handbrake, JSON.stringify(handbrake, null, 2) + '\n', root);
    return { entry, handbrake, logFile: logRel };
  });

  const getHandbrake = async ({ date, tail = 5, workspace } = {}) => {
    const { dateCode } = localDateParts();
    const targetDate = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : dateCode;
    const logRel = `.agents/logs/${targetDate}.jsonl`;
    const [handbrake, rawTail] = await Promise.all([
      readJson(paths.handbrake, null, v => v === null || (typeof v === 'object' && !Array.isArray(v))),
      readTail(logRel, Math.min(50, Math.max(1, Number(tail) || 5)) * 2)
    ]);
    const filtered = workspace
      ? rawTail.filter(item => !item.ws || item.ws === workspace || item.ws === path.basename(root))
      : rawTail;
    const recentLogs = filtered.slice(-Math.min(50, Math.max(1, Number(tail) || 5)));
    return redact({
      handbrake: handbrake ?? {
        date: targetDate,
        workspace: workspace || path.basename(root),
        status: 'initialized',
        logFile: logRel,
        nextStep: 'Run workspace_bootstrap or inspect TASK_PLAN.md'
      },
      logFile: logRel,
      recentLogs
    });
  };

  const recordAutoEpisode = ({ agentId = 'cloud-agent', workspace = path.basename(root), action, tool, files = [], summary = '', verification = '', nextStep = '', updateCheckpoint = true }) => serialize(async () => {
    const fileManifest = {};
    for (const relative of [...new Set(files)].slice(0, 32)) { const hash = await hashFile(relative); if (hash) fileManifest[relative] = hash; }
    const episode = await append(paths.episodes, { workspace, agentId, action: action ?? tool, tool, files, summary, verification, nextStep, fileManifest });
    if (!updateCheckpoint) return episode;
    const current = await readJson(paths.checkpoint, { revision: 0, goal: '' }, isValidCheckpointState);
    const prunedPrevManifest = {};
    for (const [relKey, metaVal] of Object.entries(current.fileManifest ?? {})) {
      try {
        const st = await fs.stat(await file(relKey));
        if (st.isFile()) prunedPrevManifest[relKey] = metaVal;
      } catch {}
    }
    const next = redact({ version: 2, root, workspace, revision: (current.revision ?? 0) + 1, agentId, goal: current.goal || summary.slice(0, 200), summary: summary || current.summary || '', nextStep: nextStep || current.nextStep || '', verification: verification || current.verification || '', fileManifest: { ...prunedPrevManifest, ...fileManifest }, updatedAt: Date.now() });
    await writeState(paths.checkpoint, JSON.stringify(next, null, 2) + '\n', root);
    return episode;
  });
  const collectUnifiedObservations = async (targetWs) => {
    const [taskState, pdcaState, decisions, episodes] = await Promise.all([
      readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState),
      readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState),
      readTail(paths.decisions, 150, 262144),
      readTail(paths.episodes, 150, 262144)
    ]);
    const items = [];
    let seq = 0;
    decisions.forEach((d, dIdx) => {
      if (!d) return;
      const rawId = String(d.id || `idx-${dIdx + 1}`).replace(/^dec:/, '');
      items.push({
        seq: seq++,
        id: `dec:${rawId}`,
        kind: d.kind || 'decision',
        time: d.time || '',
        tsMs: Date.parse(d.time || '') || 0,
        title: d.title || 'Decision',
        summary: d.reason || '',
        files: Array.isArray(d.scope) ? d.scope : [],
        full: d
      });
    });
    episodes.forEach((ep, epIdx) => {
      if (!ep) return;
      if (targetWs && ep.workspace && ep.workspace !== targetWs && ep.workspace !== path.basename(root)) return;
      const rawId = String(ep.id || `idx-${epIdx + 1}`).replace(/^ep:/, '');
      items.push({
        seq: seq++,
        id: `ep:${rawId}`,
        kind: 'episode',
        time: ep.time || '',
        tsMs: Date.parse(ep.time || '') || 0,
        title: `${ep.tool || ep.action || 'episode'} (${ep.agentId || 'agent'})`,
        summary: ep.summary || '',
        files: Array.isArray(ep.files) ? ep.files : [],
        full: ep
      });
    });
    for (const t of taskState.tasks ?? []) {
      if (!t) continue;
      items.push({
        seq: seq++,
        id: `task:${t.id}`,
        kind: 'task',
        time: taskState.updatedAt || '',
        tsMs: Date.parse(taskState.updatedAt || '') || 0,
        title: `[${t.status || 'pending'}] ${t.title}`,
        summary: t.notes || t.verification || t.title || '',
        files: Array.isArray(t.touchedFiles) ? t.touchedFiles : [],
        full: t
      });
    }
    const allCycles = [...(pdcaState.history ?? []), ...(pdcaState.cycle ? [pdcaState.cycle] : [])];
    for (const c of allCycles) {
      if (!c) continue;
      const tsStr = c.completedAt || c.updatedAt || c.startedAt || '';
      items.push({
        seq: seq++,
        id: `pdca:cycle-${c.number}`,
        kind: 'pdca_cycle',
        time: tsStr,
        tsMs: Date.parse(tsStr) || 0,
        title: `PDCA Cycle #${c.number} [${c.phase || 'completed'}]`,
        summary: c.doSummary || c.planSummary || c.improvements || pdcaState.goal || '',
        files: Array.isArray(c.touchedFiles) ? c.touchedFiles : [],
        full: c
      });
    }
    const { dateCode } = localDateParts();
    const todayLogs = await readTail(`.agents/logs/${dateCode}.jsonl`, 60, 131072);
    todayLogs.forEach((l, idx) => {
      if (!l) return;
      const isoGuess = l.d && l.t ? `${l.d}T${l.t}` : '';
      items.push({
        seq: seq++,
        id: `log:${l.d || dateCode}:${idx + 1}`,
        kind: 'activity_log',
        time: isoGuess,
        tsMs: Date.parse(isoGuess) || 0,
        title: `${l.op || 'op'} (${l.ws || 'ws'})`,
        summary: l.msg || '',
        files: Array.isArray(l.files) ? l.files : [],
        payloadRef: l.ref || null,
        full: l
      });
    });
    try {
      const dshObs = await collectDshObservationsForMemory({ root, limit: 25 });
      for (const d of dshObs) {
        items.push({ ...d, seq: seq++ });
      }
    } catch {}
    return items;
  };

  const searchMemory = async ({ query = '', kind = '', limit = 15, workspace: targetWs } = {}) => {
    const all = await collectUnifiedObservations(targetWs);
    const cleanQuery = String(query || '').trim().toLowerCase();
    const terms = cleanQuery.split(/[^a-z0-9_./-]+/).filter(t => t.length >= 2);
    const kindFilter = String(kind || '').trim().toLowerCase();
    const scored = [];
    for (const item of all) {
      if (kindFilter && item.kind.toLowerCase() !== kindFilter) continue;
      let score = 0;
      if (!cleanQuery) {
        score = 1 + (item.tsMs / 1e13) + (item.seq * 1e-4);
      } else {
        const titleL = String(item.title || '').toLowerCase();
        const sumL = String(item.summary || '').toLowerCase();
        const filesL = (item.files || []).join(' ').toLowerCase();
        if (titleL.includes(cleanQuery)) score += 10;
        if (filesL.includes(cleanQuery)) score += 8;
        if (sumL.includes(cleanQuery)) score += 5;
        for (const term of terms) {
          if (titleL.includes(term)) score += 4;
          if (filesL.includes(term)) score += 3;
          if (sumL.includes(term)) score += 2;
          if (item.kind.toLowerCase().includes(term)) score += 1;
        }
      }
      if (score > 0) scored.push({ ...item, score: +score.toFixed(3) });
    }
    scored.sort((a, b) => (b.score - a.score) || (b.tsMs - a.tsMs) || (b.seq - a.seq));
    const maxItems = Math.max(1, Math.min(50, Number(limit) || 15));
    const hits = scored.slice(0, maxItems).map(h => ({
      id: h.id,
      kind: h.kind,
      time: h.time,
      title: String(h.title || '').slice(0, 96),
      ...(h.files?.length ? { files: h.files.slice(0, 4) } : {}),
      score: h.score,
      estFullTokens: Math.max(16, Math.ceil(JSON.stringify(h.full).length / 4))
    }));
    return redact({
      step: '1_search_index',
      query: query || '*',
      totalMatched: scored.length,
      returned: hits.length,
      nextStepHint: 'Use memory_record({ action: "timeline", anchorId }) for chronological context or memory_record({ action: "get_observations", ids: [...] }) for full details.',
      hits
    });
  };

  const timelineMemory = async ({ anchorId = '', query = '', window: winSize = 4, workspace: targetWs } = {}) => {
    const all = await collectUnifiedObservations(targetWs);
    all.sort((a, b) => (a.tsMs - b.tsMs) || (a.seq - b.seq));
    let anchorIdx = -1;
    if (anchorId) {
      anchorIdx = all.findIndex(x => x.id === anchorId);
    }
    if (anchorIdx < 0 && query) {
      const q = String(query).trim().toLowerCase();
      for (let i = all.length - 1; i >= 0; i--) {
        if (`${all[i].title} ${all[i].summary} ${(all[i].files || []).join(' ')}`.toLowerCase().includes(q)) {
          anchorIdx = i;
          break;
        }
      }
    }
    if (anchorIdx < 0) anchorIdx = Math.max(0, all.length - 1);
    const w = Math.max(1, Math.min(20, Number(winSize) || 4));
    const start = Math.max(0, anchorIdx - w);
    const end = Math.min(all.length, anchorIdx + w + 1);
    const events = all.slice(start, end).map((ev, idx) => ({
      id: ev.id,
      kind: ev.kind,
      time: ev.time,
      isAnchor: (start + idx) === anchorIdx,
      title: String(ev.title || '').slice(0, 96),
      summary: String(ev.summary || '').slice(0, 160),
      ...(ev.files?.length ? { files: ev.files.slice(0, 4) } : {})
    }));
    return redact({
      step: '2_timeline_context',
      anchorId: all[anchorIdx]?.id ?? null,
      window: w,
      totalEvents: all.length,
      events
    });
  };

  const getObservations = async ({ ids = [], workspace: targetWs } = {}) => {
    const reqIds = Array.isArray(ids) ? ids.map(x => String(x || '').trim()).filter(Boolean).slice(0, 32) : [];
    if (!reqIds.length) {
      return redact({ step: '3_full_observations', requested: 0, found: 0, observations: [] });
    }
    const wanted = new Set(reqIds);
    const all = await collectUnifiedObservations(targetWs);
    const observations = [];
    for (const item of all) {
      if (!wanted.has(item.id)) continue;
      let payloadExcerpt;
      if (item.payloadRef) {
        try {
          const rawPayload = await fs.readFile(await file(item.payloadRef), 'utf8');
          payloadExcerpt = rawPayload.slice(0, 3500);
        } catch {}
      }
      observations.push({
        id: item.id,
        kind: item.kind,
        time: item.time,
        title: item.title,
        files: item.files,
        detail: item.full,
        ...(payloadExcerpt ? { payloadExcerpt } : {})
      });
    }
    return redact({
      step: '3_full_observations',
      requested: reqIds.length,
      found: observations.length,
      observations
    });
  };

  return {
    serialize,
    recordActivityLog,
    getHandbrake,
    searchMemory,
    timelineMemory,
    getObservations,
    queryDshSessions: async ({ query = '', limit = 20, workspace: targetWs } = {}) =>
      searchMemory({ query, kind: 'dsh_session', limit, workspace: targetWs }),
    async buildBrief({ workspace: targetWs, compact = false } = {}) {
      const [constitution, taskState, pdcaState, checkpoint, handbrakeState, decisions, episodes] = await Promise.all([
        readJson(paths.constitution, {}, isValidConstitutionState),
        readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState),
        readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState),
        readJson(paths.checkpoint, { revision: 0, status: 'missing' }, isValidCheckpointState, { revision: 0, goal: '' }),
        readJson(paths.handbrake, null, v => v === null || (typeof v === 'object' && !Array.isArray(v))),
        readTail(paths.decisions, compact ? 4 : 8),
        readTail(paths.episodes, 12)
      ]);
      const drift = await detectDrift(checkpoint.fileManifest);
      const active = (taskState.tasks ?? []).filter(task => task.status !== 'completed').slice(0, 8);
      const wbsItems = Array.isArray(pdcaState.wbs) ? pdcaState.wbs : [];
      const wbsDone = wbsItems.filter(w => w.status === 'completed').length;
      const scopedEpisodes = (targetWs
        ? episodes.filter(ep => !ep.workspace || ep.workspace === targetWs || ep.workspace === path.basename(root))
        : episodes
      ).slice(-(compact ? 3 : 5));
      return redact({
        workspace: targetWs || path.basename(root),
        revision: Math.max(taskState.revision ?? 0, checkpoint.revision ?? 0, pdcaState.revision ?? 0),
        executionMode: pdcaState.executionMode || 'task_mode',
        activeGoal: pdcaState.goal || taskState.activeGoal || checkpoint.goal || '(none set)',
        handbrake: handbrakeState,
        constitution: {
          projectName: constitution.projectName,
          techStack: constitution.techStack ?? [],
          commands: constitution.commands ?? {},
          invariants: constitution.invariants ?? []
        },
        pdca: {
          revision: pdcaState.revision ?? 0,
          executionMode: pdcaState.executionMode || 'task_mode',
          goal: pdcaState.goal || taskState.activeGoal || '',
          qualityStandard: pdcaState.qualityStandard,
          cycle: pdcaState.cycle,
          wbsProgress: {
            completed: wbsDone,
            total: wbsItems.length,
            percent: wbsItems.length > 0 ? Math.round((wbsDone / wbsItems.length) * 100) : 0
          },
          wbs: wbsItems.slice(0, compact ? 8 : 16),
          risks: (pdcaState.risks ?? []).slice(0, 8),
          completedCycles: (pdcaState.history ?? []).length
        },
        lastCheckpoint: checkpoint.status === 'missing' ? null : {
          agent: checkpoint.agentId,
          updatedAt: checkpoint.updatedAt,
          summary: checkpoint.summary,
          nextStep: checkpoint.nextStep,
          verification: checkpoint.verification
        },
        driftedFiles: drift,
        tasks: compact ? active.map(({ id, status, title }) => ({ id, status, title })) : active,
        decisions: compact
          ? decisions.map((d, idx) => ({ id: `dec:${String(d.id || `idx-${idx + 1}`).replace(/^dec:/, '')}`, kind: d.kind, title: d.title }))
          : decisions.map(({ id, kind, title, reason }) => ({ id, kind, title, reason })),
        recentActivity: compact
          ? scopedEpisodes.map((ep, idx) => ({ id: `ep:${String(ep.id || `idx-${idx + 1}`).replace(/^ep:/, '')}`, time: ep.time, action: ep.action, summary: String(ep.summary || '').slice(0, 90) }))
          : scopedEpisodes.map(({ time, agentId, action, files, summary }) => ({ time, agentId, action, files, summary })),
        ...(compact ? { progressiveMemoryHint: 'Use memory_record({ action: "search" | "timeline" | "get_observations" }) to fetch full details on demand.' } : {})
      });
    },
    getPdca: ({ sessionKey = '' } = {}) => serialize(async () => {
      const rel = resolvePdcaRelPath(sessionKey);
      if (rel !== paths.pdca) {
        try {
          await fs.access(await file(rel));
          return readJson(rel, createDefaultPdcaState(), isValidPdcaState);
        } catch {}
      }
      return readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState);
    }),
    updatePdca: (patch = {}, { sessionKey = '' } = {}) => serialize(async () => {
      const targetRel = resolvePdcaRelPath(sessionKey || patch?.sessionKey || '');
      let hasSessionFile = false;
      if (targetRel !== paths.pdca) {
        try { await fs.access(await file(targetRel)); hasSessionFile = true; } catch {}
      }
      const rootCurrent = await readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState);
      const current = hasSessionFile
        ? await readJson(targetRel, createDefaultPdcaState(), isValidPdcaState)
        : rootCurrent;
      const taskState = await readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState);
      const nowIso = new Date().toISOString();
      const next = structuredClone(current);
      next.revision = Math.max(current.revision ?? 0, rootCurrent.revision ?? 0) + 1;
      if (patch.executionMode !== undefined) {
        if (!validExecutionModes.has(patch.executionMode)) throw Error(`Invalid executionMode: ${patch.executionMode}`);
        next.executionMode = patch.executionMode;
      }
      if (typeof patch.goal === 'string' && patch.goal.trim()) {
        const trimmedGoal = patch.goal.trim();
        if (current.goal && trimmedGoal !== current.goal) {
          next.cycle.hypothesis = '';
          next.cycle.planSummary = '';
          next.cycle.doSummary = '';
          next.cycle.touchedFiles = [];
          next.cycle.actDecision = '';
          next.cycle.improvements = '';
        }
        next.goal = trimmedGoal;
      }
      if (patch.qualityStandard && typeof patch.qualityStandard === 'object' && !Array.isArray(patch.qualityStandard)) {
        next.qualityStandard = {
          ...next.qualityStandard,
          ...patch.qualityStandard,
          minScore: Number.isSafeInteger(patch.qualityStandard.minScore) ? Math.max(0, Math.min(100, patch.qualityStandard.minScore)) : (next.qualityStandard?.minScore ?? 90),
          criteria: Array.isArray(patch.qualityStandard.criteria) ? patch.qualityStandard.criteria.map(String) : (next.qualityStandard?.criteria ?? []),
          invariants: Array.isArray(patch.qualityStandard.invariants) ? patch.qualityStandard.invariants.map(String) : (next.qualityStandard?.invariants ?? [])
        };
      } else if (Array.isArray(patch.qualityStandard)) {
        next.qualityStandard = {
          ...next.qualityStandard,
          criteria: patch.qualityStandard.map(String)
        };
      }
      if (Array.isArray(patch.wbs)) {
        next.wbs = patch.wbs.slice(0, 64).map((item, idx) => ({
          id: String(item.id || `WBS-${idx + 1}`),
          title: String(item.title || '').trim(),
          pdcaPhase: validPdcaPhases.has(item.pdcaPhase) ? item.pdcaPhase : 'do',
          status: validTaskStatuses.has(item.status) ? item.status : 'pending',
          deliverables: Array.isArray(item.deliverables) ? item.deliverables.map(String) : [],
          acceptanceCriteria: Array.isArray(item.acceptanceCriteria) ? item.acceptanceCriteria.map(String) : [],
          verificationEvidence: typeof item.verificationEvidence === 'string' ? item.verificationEvidence : (typeof item.verification === 'string' ? item.verification : '')
        })).filter(item => item.title);
      }
      if (Array.isArray(patch.risks)) {
        next.risks = patch.risks.slice(0, 32).map((r, idx) => ({
          id: String(r.id || `RISK-${idx + 1}`),
          risk: String(r.risk || '').trim(),
          mitigation: String(r.mitigation || '').trim(),
          status: typeof r.status === 'string' ? r.status : 'mitigated'
        })).filter(r => r.risk);
      }
      const c = next.cycle;
      if (patch.phase !== undefined) {
        if (!validPdcaPhases.has(patch.phase)) throw Error(`Invalid PDCA phase: ${patch.phase}`);
        c.phase = patch.phase;
      }
      if (typeof patch.hypothesis === 'string') c.hypothesis = patch.hypothesis.trim();
      if (typeof patch.planSummary === 'string') c.planSummary = patch.planSummary.trim();
      if (typeof patch.doSummary === 'string') c.doSummary = patch.doSummary.trim();
      if (Array.isArray(patch.touchedFiles)) {
        c.touchedFiles = [...new Set([...(c.touchedFiles ?? []), ...patch.touchedFiles.map(String)])].slice(0, 64);
      }
      if (patch.checkResults && typeof patch.checkResults === 'object') {
        c.checkResults = {
          ...c.checkResults,
          ...patch.checkResults,
          gapsFound: Array.isArray(patch.checkResults.gapsFound) ? patch.checkResults.gapsFound.map(String) : (c.checkResults?.gapsFound ?? [])
        };
      }
      if (typeof patch.checkSummary === 'string' && patch.checkSummary.trim()) {
        c.checkResults.summary = patch.checkSummary.trim();
      }
      if (Array.isArray(patch.gapsFound)) {
        c.checkResults.gapsFound = patch.gapsFound.map(String);
      }
      if (patch.actDecision !== undefined) {
        if (!validActDecisions.has(patch.actDecision)) throw Error(`Invalid PDCA actDecision: ${patch.actDecision}`);
        c.actDecision = patch.actDecision;
      }
      if (typeof patch.improvements === 'string') c.improvements = patch.improvements.trim();
      c.updatedAt = nowIso;

      if (patch.advanceCycle === true || c.actDecision === 'iterate_next_cycle' || c.actDecision === 'rollback_and_replan') {
        next.history = [...(next.history ?? []), {
          number: c.number,
          goal: next.goal,
          hypothesis: c.hypothesis,
          planSummary: c.planSummary,
          doSummary: c.doSummary,
          touchedFiles: c.touchedFiles,
          checkResults: c.checkResults,
          actDecision: c.actDecision || 'iterate_next_cycle',
          improvements: c.improvements,
          completedAt: nowIso
        }].slice(-32);
        next.cycle = {
          number: c.number + 1,
          phase: 'plan',
          hypothesis: c.improvements ? `Carry-over improvement: ${c.improvements}` : '',
          planSummary: '',
          doSummary: '',
          touchedFiles: [],
          checkResults: {
            syntaxPassed: true,
            structuralPassed: true,
            verificationPassed: false,
            exitCode: null,
            gapsFound: [],
            score: 0,
            grade: 'Pending',
            passedAllGates: false
          },
          actDecision: '',
          improvements: '',
          startedAt: nowIso,
          updatedAt: nowIso
        };
      } else if (c.actDecision === 'standardize_and_complete' || c.phase === 'completed') {
        c.phase = 'completed';
        const alreadyArchived = (next.history ?? []).some(h => h.number === c.number);
        if (!alreadyArchived) {
          next.history = [...(next.history ?? []), {
            number: c.number,
            goal: next.goal,
            hypothesis: c.hypothesis,
            planSummary: c.planSummary,
            doSummary: c.doSummary,
            touchedFiles: c.touchedFiles,
            checkResults: c.checkResults,
            actDecision: 'standardize_and_complete',
            improvements: c.improvements,
            completedAt: nowIso
          }].slice(-32);
        }
      }

      const cleanNext = redact(next);
      const canMirrorRoot = targetRel !== paths.pdca && (!rootCurrent.goal || rootCurrent.cycle?.phase === 'completed' || rootCurrent.goal === cleanNext.goal);
      if (canMirrorRoot) {
        await writeState(paths.pdca, JSON.stringify(cleanNext, null, 2) + String.fromCharCode(10), root);
      }
      await writeState(targetRel, JSON.stringify(cleanNext, null, 2) + '\n', root);
      if ((targetRel === paths.pdca || canMirrorRoot) && (patch.syncPlan === true || Array.isArray(patch.wbs) || (typeof patch.goal === 'string' && !taskState.tasks?.length))) {
        const nextTaskState = {
          ...taskState,
          activeGoal: cleanNext.goal || taskState.activeGoal
        };
        await renderPlan(nextTaskState, cleanNext);
      }
      return cleanNext;
    }),
    recordAutoEpisode,
    recordDecision: entry => serialize(() => append(paths.decisions, entry)),
    updateTasks: ({ activeGoal, tasks, expectedRevision, agentId = 'cloud-agent' }) => serialize(async () => {
      const current = await readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState);
      if (expectedRevision !== undefined && expectedRevision !== current.revision) throw Error(`Task revision conflict: expected ${expectedRevision}, found ${current.revision}`);
      const next = redact({ revision: current.revision + 1, activeGoal: activeGoal ?? current.activeGoal, updatedBy: agentId, updatedAt: new Date().toISOString(), tasks: tasks ?? current.tasks });
      await writeState(paths.tasks, JSON.stringify(next, null, 2) + '\n', root);
      await renderPlan(next);
      return next;
    }),
    updateConstitution: patch => serialize(async () => {
      const next = redact({ ...(await readJson(paths.constitution, {}, isValidConstitutionState)), ...patch, updatedAt: new Date().toISOString() });
      await writeState(paths.constitution, JSON.stringify(next, null, 2) + '\n', root);
      return next;
    }),
    rebaselineManifest: () => serialize(async () => {
      const current = await readJson(paths.checkpoint, { revision: 0, goal: '' }, isValidCheckpointState);
      const nextManifest = {};
      for (const relative of Object.keys(current.fileManifest ?? {})) {
        const refreshed = await hashFile(relative);
        if (refreshed) nextManifest[relative] = refreshed;
      }
      const next = redact({
        ...current,
        version: 2,
        root,
        revision: (current.revision ?? 0) + 1,
        fileManifest: nextManifest,
        updatedAt: Date.now()
      });
      await writeState(paths.checkpoint, JSON.stringify(next, null, 2) + '\n', root);
      return next;
    }),
    pruneProjectCaches: async ({ maxFilesPerDir = 40, maxAgeMs = 7 * 24 * 3600 * 1000 } = {}) => {
      const nowMs = Date.now();
      let removedFiles = 0, reclaimedBytes = 0;
      for (const rel of ['.agents/cache/media', '.agents/cache/payloads']) {
        try {
          const dir = await file(rel);
          const entries = await fs.readdir(dir, { withFileTypes: true });
          const items = [];
          for (const e of entries) {
            if (!e.isFile()) continue;
            const full = path.join(dir, e.name);
            try {
              const st = await fs.stat(full);
              items.push({ full, size: st.size, mtimeMs: st.mtimeMs });
            } catch {}
          }
          items.sort((a, b) => b.mtimeMs - a.mtimeMs);
          for (let i = 0; i < items.length; i++) {
            const it = items[i];
            if (i >= maxFilesPerDir || (nowMs - it.mtimeMs) > maxAgeMs) {
              try {
                await fs.unlink(it.full);
                removedFiles++;
                reclaimedBytes += it.size;
              } catch {}
            }
          }
        } catch {}
      }
      return { removedFiles, reclaimedBytes };
    },
    getCacheStatus: async () => {
      const scanDir = async rel => {
        let files = 0, bytes = 0;
        const walk = async dir => {
          let entries = [];
          try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) await walk(full);
            else if (entry.isFile()) {
              files++;
              try { bytes += (await fs.stat(full)).size; } catch {}
            }
          }
        };
        await walk(await file(rel));
        return { path: rel, files, bytes };
      };
      const [media, payloads, logs] = await Promise.all([
        scanDir('.agents/cache/media'),
        scanDir('.agents/cache/payloads'),
        scanDir('.agents/logs/payloads')
      ]);
      return {
        defaultCacheTarget: 'local_project',
        cacheRoot: '.agents/cache',
        media,
        payloads,
        logs,
        totalFiles: media.files + payloads.files + logs.files,
        totalBytes: media.bytes + payloads.bytes + logs.bytes
      };
    },
    buildNotebookDigest: async ({ maxPayloads = 12 } = {}) => {
      const { dateCode, timeCode } = localDateParts();
      const constitution = await readJson(paths.constitution, {}, isValidConstitutionState);
      const tasksState = await readJson(paths.tasks, { revision: 0, activeGoal: '', tasks: [] }, isValidTasksState);
      const pdca = await readJson(paths.pdca, createDefaultPdcaState(), isValidPdcaState);
      const checkpointState = await readJson(paths.checkpoint, { revision: 0, goal: '' }, isValidCheckpointState);
      const decisions = await readTail(paths.decisions, 15, 32768);
      const episodes = await readTail(paths.episodes, 20, 32768);
      let taskPlan = '';
      try { taskPlan = await fs.readFile(await file('TASK_PLAN.md'), 'utf8'); } catch {}

      const payloadDir = await file('.agents/cache/payloads');
      let cachedPayloads = [];
      try {
        const entries = await fs.readdir(payloadDir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isFile()) {
            try {
              const st = await fs.stat(path.join(payloadDir, e.name));
              cachedPayloads.push({ name: e.name, size: st.size, mtimeMs: st.mtimeMs });
            } catch {}
          }
        }
        cachedPayloads.sort((a, b) => b.mtimeMs - a.mtimeMs);
        cachedPayloads = cachedPayloads.slice(0, maxPayloads);
      } catch {}

      const sections = [
        `# Local MCP Project Cache & Memory Digest (${path.basename(root)})`,
        `Generated: ${dateCode} ${timeCode}`,
        '',
        '## Active Goal & Checkpoint',
        `- **Active Goal:** ${tasksState.activeGoal || pdca.goal || checkpointState.goal || '(none)'}`,
        `- **PDCA Cycle:** #${pdca.cycle?.number ?? 1} (${pdca.cycle?.phase ?? 'plan'})`,
        checkpointState.summary ? `- **Last Checkpoint Summary:** ${checkpointState.summary}` : '',
        checkpointState.nextStep ? `- **Next Step:** ${checkpointState.nextStep}` : '',
        '',
        '## Constitution',
        '```json',
        JSON.stringify(constitution, null, 2).slice(0, 4000),
        '```',
        '',
        decisions.length ? '## Recent Decisions & Pitfalls\n' + decisions.map(d => `- **[${d.kind || 'decision'}]** ${d.title || ''}: ${d.reason || ''}`).join('\n') : '',
        episodes.length ? '## Recent Episodes\n' + episodes.map(e => `- \`${e.tool || 'op'}\`: ${e.summary || ''}`).join('\n') : '',
        taskPlan ? '## Current TASK_PLAN.md\n' + taskPlan.slice(0, 4000) : '',
        cachedPayloads.length ? '## Offloaded Local Cache Payloads\n' + cachedPayloads.map(p => `- \`${p.name}\` (${p.size} bytes)`).join('\n') : ''
      ].filter(Boolean);

      const digestRel = '.agents/cache/notebook_cache_digest.md';
      const digestText = redact(sections.join('\n\n') + '\n');
      await fs.writeFile(await file(digestRel), digestText, 'utf8');
      return {
        digestPath: digestRel,
        bytes: Buffer.byteLength(digestText, 'utf8'),
        decisionsCount: decisions.length,
        episodesCount: episodes.length,
        payloadsCount: cachedPayloads.length
      };
    }
  };
}
