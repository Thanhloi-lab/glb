/**
 * sdd-swarm.mjs — Unified SDD Brief/Review Packager, Fable 5.2 Flat-Window State Engine,
 * and Append-Only Antigravity /swarm Message Board for Computer MCP.
 * Zero external dependencies; pure Node.js fs/crypto/child_process.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const fileLocks = new Map();
async function withFileLock(absPath, fn) {
  const key = path.resolve(absPath);
  const prev = fileLocks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  fileLocks.set(key, prev.then(() => next, () => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (fileLocks.get(key) === next) fileLocks.delete(key);
  }
}

function normalizeRel(raw) {
  return String(raw || '').trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
}

function assertSafePlanRel(planPath) {
  const norm = normalizeRel(planPath);
  const segs = norm.split('/');
  const first = (segs[0] || '').toLowerCase();
  if (
    !norm ||
    norm.includes('\0') ||
    norm.includes(':') ||
    path.isAbsolute(norm) ||
    segs.some((s) => !s || s === '.' || s === '..') ||
    ['.git', '.agents', '.bridge', '.sessions'].includes(first) ||
    /(?:^|\/)\.env(?:\.|$)/i.test(norm)
  ) {
    throw new Error(`Unsafe planPath: ${planPath}`);
  }
  return norm;
}

function safeToken(raw, fallback = 'default') {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 56);
  return clean || fallback;
}

export function slugifyPlanName(planPath) {
  const norm = assertSafePlanRel(planPath);
  const base = path.basename(norm, path.extname(norm));
  const hash6 = createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 6);
  return `${safeToken(base, 'plan')}-${hash6}`;
}

async function resolveGitSha(root, rev = 'HEAD') {
  const cleanRev = String(rev || '').trim();
  if (!cleanRev || cleanRev.startsWith('-') || /[\0\s]/.test(cleanRev) || !/^[A-Za-z0-9._/~^@{}-]+$/.test(cleanRev)) {
    return null;
  }
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--verify', '--end-of-options', `${cleanRev}^{commit}`], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000
    });
    return String(stdout || '').trim();
  } catch {
    return null;
  }
}

export async function initSddWorkspace({ root, planPath }) {
  const normPlan = normalizeRel(planPath);
  const slug = slugifyPlanName(normPlan);
  const workspaceRel = `.agents/sdd/${slug}`;
  const workspaceAbs = path.join(root, '.agents', 'sdd', slug);
  await fsp.mkdir(workspaceAbs, { recursive: true });

  const gitignorePath = path.join(workspaceAbs, '.gitignore');
  if (!fs.existsSync(gitignorePath)) {
    await fsp.writeFile(gitignorePath, '*\n', 'utf8');
  }

  const ledgerAbs = path.join(workspaceAbs, 'progress.md');
  const expectedHeader = `# SDD ledger — plan: ${normPlan}`;
  if (fs.existsSync(ledgerAbs)) {
    const firstLine = (await fsp.readFile(ledgerAbs, 'utf8')).split(/\r?\n/)[0]?.trim() || '';
    if (firstLine && firstLine !== expectedHeader) {
      throw new Error(`SDD ledger collision: expected "${expectedHeader}", found "${firstLine}"`);
    }
  } else {
    await fsp.writeFile(ledgerAbs, `${expectedHeader}\n\n`, 'utf8');
  }

  return {
    ok: true,
    planPath: normPlan,
    slug,
    workspaceRel,
    workspaceAbs,
    ledgerPath: `${workspaceRel}/progress.md`
  };
}

function parsePlanStructure(markdownText) {
  const lines = String(markdownText || '').split(/\r?\n/);
  let inFence = false;
  let fenceMarker = '';
  const headings = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      const markerLen = fenceMatch[1].length;
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar.repeat(markerLen);
      } else if (line.trim().startsWith(fenceMarker) && new RegExp(`^\\s*${markerChar}{${fenceMarker.length},}\\s*$`).test(line)) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }
    if (inFence) continue;

    const hMatch = line.match(/^(#{2,3})\s+(.+?)\s*$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const title = hMatch[2].trim();
      const taskMatch = title.match(/^Task\s+([A-Za-z0-9._-]+)\s*[:.—–-]/i) || title.match(/^Task\s+([A-Za-z0-9._-]+)$/i);
      headings.push({
        lineIndex: i,
        level,
        title,
        taskId: taskMatch ? taskMatch[1] : null
      });
    }
  }

  if (inFence) {
    throw new Error('Plan contains an unclosed code fence; refusing to extract corrupt task brief');
  }
  return { lines, headings };
}

function sliceHeadingSection(lines, headings, idx, { stopAtTask = false } = {}) {
  const start = headings[idx].lineIndex;
  const curLevel = headings[idx].level;
  let end = lines.length;
  for (let j = idx + 1; j < headings.length; j++) {
    if (headings[j].level <= curLevel || (stopAtTask && headings[j].taskId !== null)) {
      end = headings[j].lineIndex;
      break;
    }
  }
  return lines.slice(start, end).join('\n').trim();
}

export async function extractTaskBrief({ root, planPath, taskId }) {
  const ws = await initSddWorkspace({ root, planPath });
  const planAbs = path.join(root, ...ws.planPath.split('/'));
  const realRoot = fs.realpathSync(root);
  const realPlan = fs.realpathSync(planAbs);
  const relReal = path.relative(realRoot, realPlan);
  if (!relReal || relReal.startsWith('..') || path.isAbsolute(relReal)) {
    throw new Error(`Unsafe planPath symlink escape: ${planPath}`);
  }
  const rawPlan = await fsp.readFile(realPlan, 'utf8');
  const { lines, headings } = parsePlanStructure(rawPlan);

  const wanted = String(taskId || '').trim();
  if (!wanted) throw new Error('taskId is required for extractTaskBrief');

  const taskIdx = headings.findIndex((h) => h.taskId !== null && h.taskId.toLowerCase() === wanted.toLowerCase());
  if (taskIdx < 0) {
    const found = headings.filter((h) => h.taskId).map((h) => h.taskId).join(', ') || '(none)';
    throw new Error(`Task "${wanted}" not found in ${ws.planPath}. Available English "Task <ID>" headings: ${found}`);
  }

  const constraintsIdx = headings.findIndex((h) => /^Global Constraints\b/i.test(h.title));
  const reviewFocusIdx = headings.findIndex((h) => /^Review Focus\b/i.test(h.title));
  const parts = [`# SDD Task Brief — Task ${headings[taskIdx].taskId} (${ws.planPath})`];
  if (constraintsIdx >= 0) parts.push(sliceHeadingSection(lines, headings, constraintsIdx, { stopAtTask: true }));
  if (reviewFocusIdx >= 0) parts.push(sliceHeadingSection(lines, headings, reviewFocusIdx, { stopAtTask: true }));
  parts.push(sliceHeadingSection(lines, headings, taskIdx));

  const briefText = parts.join('\n\n') + '\n';
  const safeId = safeToken(headings[taskIdx].taskId, 'task');
  const briefPath = `${ws.workspaceRel}/task-${safeId}-brief.md`;
  const reportPath = `${ws.workspaceRel}/task-${safeId}-report.md`;
  await fsp.writeFile(path.join(root, ...briefPath.split('/')), briefText, 'utf8');

  const baseSha = (await resolveGitSha(root, 'HEAD')) || 'UNCOMMITTED';
  return {
    ok: true,
    planPath: ws.planPath,
    taskId: headings[taskIdx].taskId,
    baseSha,
    briefPath,
    reportPath,
    briefText
  };
}

const ASSERTION_LINE_RE = /^[+-]\s*(?:await\s+)?(?:assert(?:\.[A-Za-z_$]|\s*\()|expect\s*\(|should\.|t\.(?:assert|truthy|falsy|is|deepEqual)\b)/;

function countDeletedTestAssertions(diffText) {
  let inTestFile = false;
  let removedBag = new Map();
  let addedBag = new Map();
  let deleted = 0;

  const flushFile = () => {
    for (const [normExpr, remCount] of removedBag.entries()) {
      const addCount = addedBag.get(normExpr) || 0;
      if (remCount > addCount) deleted += remCount - addCount;
    }
    removedBag = new Map();
    addedBag = new Map();
  };

  for (const line of String(diffText || '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      flushFile();
      const bMatch = line.match(/\sb\/(.+)$/);
      const rel = bMatch ? bMatch[1].trim() : '';
      inTestFile = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[a-z0-9]+$/i.test(rel);
      continue;
    }
    if (!inTestFile || line.startsWith('--- ') || line.startsWith('+++ ')) continue;
    if (ASSERTION_LINE_RE.test(line)) {
      const normExpr = line.slice(1).replace(/\s+/g, ' ').trim();
      const bag = line[0] === '-' ? removedBag : addedBag;
      bag.set(normExpr, (bag.get(normExpr) || 0) + 1);
    }
  }
  flushFile();
  return deleted;
}

export async function buildReviewPackage({ root, planPath, baseSha, headSha = 'HEAD', taskId = 'branch' }) {
  const ws = await initSddWorkspace({ root, planPath });
  const [resolvedBase, resolvedHead] = await Promise.all([
    resolveGitSha(root, baseSha),
    resolveGitSha(root, headSha)
  ]);
  if (!resolvedBase || !resolvedHead) {
    throw new Error(`Invalid git revision range for review package: ${baseSha}..${headSha}`);
  }
  if (resolvedBase === resolvedHead) {
    throw new Error(`Empty commit range ${resolvedBase.slice(0, 7)}..${resolvedHead.slice(0, 7)}: implementer made zero commits`);
  }
  try {
    await execFileAsync('git', ['merge-base', '--is-ancestor', resolvedBase, resolvedHead], {
      cwd: root,
      windowsHide: true,
      timeout: 8000
    });
  } catch {
    throw new Error(`Non-descendant commit range ${resolvedBase.slice(0, 7)}..${resolvedHead.slice(0, 7)}`);
  }

  const range = `${resolvedBase}..${resolvedHead}`;
  const [cntRes, logRes, statRes, diffRes] = await Promise.all([
    execFileAsync('git', ['rev-list', '--count', range], { cwd: root, encoding: 'utf8', windowsHide: true }),
    execFileAsync('git', ['log', '--oneline', range], { cwd: root, encoding: 'utf8', windowsHide: true }),
    execFileAsync('git', ['diff', '--stat', range], { cwd: root, encoding: 'utf8', windowsHide: true }),
    execFileAsync('git', ['diff', '-U10', range], { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
  ]);
  const commitCount = Number(String(cntRes.stdout || '').trim()) || 0;
  const logOut = String(logRes.stdout || '').trim();
  const statOut = String(statRes.stdout || '').trim();
  const diffOut = String(diffRes.stdout || '');
  const deletedAssertions = countDeletedTestAssertions(diffOut);

  const safeId = safeToken(taskId, 'branch');
  const packagePath = `${ws.workspaceRel}/task-${safeId}-review.diff`;
  const packageContent = [
    `# SDD Review Package — Task ${taskId} (${ws.planPath})`,
    `Range: ${resolvedBase.slice(0, 12)}..${resolvedHead.slice(0, 12)} (${commitCount} commit(s))`,
    `Deleted Test Assertions Detected: ${deletedAssertions}`,
    '',
    '## Commits',
    logOut,
    '',
    '## Diff Stat',
    statOut,
    '',
    '## Unified Diff (-U10)',
    diffOut
  ].join('\n');

  await fsp.writeFile(path.join(root, ...packagePath.split('/')), packageContent, 'utf8');
  return {
    ok: true,
    planPath: ws.planPath,
    taskId,
    baseSha: resolvedBase,
    headSha: resolvedHead,
    commitCount,
    deletedAssertions,
    packagePath
  };
}

export async function appendSddLedger({ root, planPath, ruling = null, completedTask = null, note = null }) {
  const ws = await initSddWorkspace({ root, planPath });
  const ledgerAbs = path.join(root, ...ws.ledgerPath.split('/'));
  const lines = [];
  if (typeof ruling === 'string' && ruling.trim()) {
    lines.push(`- Ruling: ${ruling.trim()}`);
  }
  if (completedTask && completedTask.taskId) {
    const b7 = String(completedTask.baseSha || '').slice(0, 7);
    const h7 = String(completedTask.headSha || '').slice(0, 7);
    const st = completedTask.status || 'clean';
    lines.push(`- Task ${completedTask.taskId}: complete (commits ${b7}..${h7}, review ${st})`);
  }
  if (typeof note === 'string' && note.trim()) {
    lines.push(`- Note: ${note.trim()}`);
  }
  if (lines.length > 0) {
    await fsp.appendFile(ledgerAbs, lines.join('\n') + '\n', 'utf8');
  }
  return loadSddLedger({ root, planPath });
}

export async function loadSddLedger({ root, planPath }) {
  const ws = await initSddWorkspace({ root, planPath });
  const ledgerAbs = path.join(root, ...ws.ledgerPath.split('/'));
  const raw = await fsp.readFile(ledgerAbs, 'utf8');
  const completedTasks = [];
  const rulings = [];
  for (const line of raw.split(/\r?\n/)) {
    const rMatch = line.match(/^-\s*Ruling:\s*(.+)$/);
    if (rMatch) rulings.push(rMatch[1].trim());
    const tMatch = line.match(/^-\s*Task\s+([A-Za-z0-9._-]+):\s*complete\b/i);
    if (tMatch) completedTasks.push(tMatch[1]);
  }
  return {
    ok: true,
    planPath: ws.planPath,
    ledgerPath: ws.ledgerPath,
    completedTasks,
    rulings,
    raw
  };
}

// ─── Fable 5.2 Flat-Window Compaction Engine (./state/step_<n>.json + run.log + recap.md) ───

function stateRunPaths(root, runId) {
  const slug = safeToken(runId, 'default');
  const dirRel = `.agents/state/${slug}`;
  const dirAbs = path.join(root, '.agents', 'state', slug);
  return {
    slug,
    dirRel,
    dirAbs,
    runLogAbs: path.join(dirAbs, 'run.log'),
    recapRel: `${dirRel}/recap.md`,
    recapAbs: path.join(dirAbs, 'recap.md')
  };
}

function readRunLogEntries(runLogAbs) {
  if (!fs.existsSync(runLogAbs)) return [];
  return fs.readFileSync(runLogAbs, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

export async function recordFlatWindowStep({
  root,
  runId = 'default',
  stepNumber = 1,
  compactEvery = 8,
  input = {},
  result = {},
  summary = ''
} = {}) {
  const n = Math.max(1, Math.trunc(Number(stepNumber) || 1));
  const interval = Math.max(2, Math.trunc(Number(compactEvery) || 8));
  const p = stateRunPaths(root, runId);
  await fsp.mkdir(p.dirAbs, { recursive: true });

  const id = `step_${String(n).padStart(2, '0')}`;
  const statePath = `${p.dirRel}/${id}.json`;
  const inputHash = createHash('sha256').update(JSON.stringify(input ?? {}), 'utf8').digest('hex').slice(0, 12);
  const cleanSummary = String(summary || 'Step completed').replace(/\s+/g, ' ').trim().slice(0, 110);
  const nowIso = new Date().toISOString();

  const stepDoc = {
    id,
    stepNumber: n,
    inputHash,
    summary: cleanSummary,
    input,
    result,
    recordedAt: nowIso
  };
  await fsp.writeFile(path.join(p.dirAbs, `${id}.json`), JSON.stringify(stepDoc, null, 2) + '\n', 'utf8');
  const resume = await withFileLock(p.runLogAbs, async () => {
    await fsp.appendFile(
      p.runLogAbs,
      JSON.stringify({ type: 'step', id, stepNumber: n, inputHash, summary: cleanSummary, ts: nowIso }) + '\n',
      'utf8'
    );
    return getFlatWindowResumeState({ root, runId, compactEvery: interval });
  });
  const windowLine = `[${id}] ${cleanSummary} -> ${statePath}`.slice(0, 180);
  return {
    ok: true,
    id,
    stepNumber: n,
    inputHash,
    statePath,
    windowLine,
    shouldCompact: resume.shouldCompact,
    stepsSinceCompact: resume.stepsSinceCompact
  };
}

export async function getFlatWindowResumeState({ root, runId = 'default', compactEvery = 8 } = {}) {
  const interval = Math.max(2, Math.trunc(Number(compactEvery) || 8));
  const p = stateRunPaths(root, runId);
  const entries = readRunLogEntries(p.runLogAbs);
  let lastCompletedStep = 0;
  let lastCompactedStep = 0;
  for (const e of entries) {
    if (e.type === 'step' && Number(e.stepNumber) > lastCompletedStep) {
      lastCompletedStep = Number(e.stepNumber);
    } else if (e.type === 'compact' && Number(e.upToStep) > lastCompactedStep) {
      lastCompactedStep = Number(e.upToStep);
    }
  }
  const stepsSinceCompact = Math.max(0, lastCompletedStep - lastCompactedStep);
  return {
    ok: true,
    runId: p.slug,
    lastCompletedStep,
    lastCompactedStep,
    nextStep: lastCompletedStep + 1,
    stepsSinceCompact,
    shouldCompact: stepsSinceCompact >= interval,
    recapPath: fs.existsSync(p.recapAbs) ? p.recapRel : null
  };
}

export async function buildFlatWindowRecap({
  root,
  runId = 'default',
  goal = '',
  summarizer = null
} = {}) {
  const p = stateRunPaths(root, runId);
  await fsp.mkdir(p.dirAbs, { recursive: true });
  const files = (await fsp.readdir(p.dirAbs))
    .filter((f) => /^step_\d+\.json$/.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const steps = [];
  for (const f of files) {
    try {
      steps.push(JSON.parse(await fsp.readFile(path.join(p.dirAbs, f), 'utf8')));
    } catch {}
  }

  const upToStep = steps.reduce((m, s) => Math.max(m, Number(s.stepNumber) || 0), 0);
  let recapText;
  if (typeof summarizer === 'function') {
    recapText = String(await summarizer(steps, { goal, runId: p.slug })).trim();
  } else {
    const bulletLines = steps.slice(-24).map((s) => `- **${s.id}** (\`${s.inputHash}\`): ${s.summary}`);
    recapText = [
      `# Flat-Window Recap — ${p.slug}`,
      ...(goal ? [`**Active Goal:** ${goal}`] : []),
      `**Completed Steps:** ${steps.length} (resume next at Step ${upToStep + 1})`,
      '',
      '## Recent Verified Step Summaries',
      ...bulletLines
    ].join('\n');
  }
  recapText = recapText.slice(0, 18000) + '\n';
  await withFileLock(p.runLogAbs, async () => {
    await fsp.writeFile(p.recapAbs, recapText, 'utf8');
    await fsp.appendFile(
      p.runLogAbs,
      JSON.stringify({ type: 'compact', upToStep, recapPath: p.recapRel, ts: new Date().toISOString() }) + '\n',
      'utf8'
    );
  });

  return {
    ok: true,
    runId: p.slug,
    upToStep,
    nextStep: upToStep + 1,
    recapPath: p.recapRel,
    recapText
  };
}

// ─── Antigravity /swarm Append-Only Numbered Message Board ───

function swarmBoardPaths(root, swarmId) {
  const slug = safeToken(swarmId, 'default');
  const dirAbs = path.join(root, '.agents', 'swarms', slug);
  return {
    slug,
    dirAbs,
    boardRel: `.agents/swarms/${slug}/board.jsonl`,
    boardAbs: path.join(dirAbs, 'board.jsonl')
  };
}

function readBoardPostsSync(boardAbs) {
  if (!fs.existsSync(boardAbs)) return [];
  return fs.readFileSync(boardAbs, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    })
    .filter(Boolean);
}

export async function postSwarmBoardMessage({
  root,
  swarmId = 'default',
  from = 'coordinator',
  to = [],
  kind = 'note',
  owns = [],
  mustNotTouch = [],
  doneMeans = '',
  body = ''
} = {}) {
  const p = swarmBoardPaths(root, swarmId);
  await fsp.mkdir(p.dirAbs, { recursive: true });
  return withFileLock(p.boardAbs, async () => {
    const existing = readBoardPostsSync(p.boardAbs);
    const seq = existing.reduce((m, item) => Math.max(m, Number(item.seq) || 0), 0) + 1;
    const mentions = (Array.isArray(to) ? to : [to])
      .map((m) => String(m || '').trim())
      .filter(Boolean)
      .map((m) => (m.startsWith('@') ? m : `@${m}`));

    const post = {
      seq,
      swarmId: p.slug,
      from: String(from || 'coordinator').replace(/^@+/, '').trim(),
      to: mentions,
      kind: ['brief', 'question', 'diff', 'done', 'reject', 'pass', 'monitor', 'note'].includes(kind) ? kind : 'note',
      ...(Array.isArray(owns) && owns.length ? { owns } : {}),
      ...(Array.isArray(mustNotTouch) && mustNotTouch.length ? { mustNotTouch } : {}),
      ...(doneMeans ? { doneMeans: String(doneMeans).slice(0, 240) } : {}),
      body: String(body || '').slice(0, 2000),
      ts: new Date().toISOString(),
      epochMs: Date.now()
    };

    await fsp.appendFile(p.boardAbs, JSON.stringify(post) + '\n', 'utf8');
    return { ok: true, boardPath: p.boardRel, post };
  });
}

export async function readSwarmBoard({
  root,
  swarmId = 'default',
  mention = null,
  sinceSeq = 0,
  quietThresholdMs = 180000
} = {}) {
  const p = swarmBoardPaths(root, swarmId);
  const allPosts = readBoardPostsSync(p.boardAbs);
  const normMention = mention ? (String(mention).startsWith('@') ? String(mention).toLowerCase() : `@${String(mention).toLowerCase()}`) : null;
  const filtered = allPosts.filter((post) => {
    if (Number(post.seq) <= Number(sinceSeq || 0)) return false;
    if (!normMention) return true;
    return (post.to || []).some((t) => String(t).toLowerCase() === normMention || String(t).toLowerCase() === '@all');
  });

  const signedOff = allPosts.some((post) => post.kind === 'pass' && /verifier/i.test(post.from));
  const lastPost = allPosts.at(-1) || null;
  const idleMs = lastPost ? Math.max(0, Date.now() - Number(lastPost.epochMs || Date.parse(lastPost.ts) || Date.now())) : 0;
  const quietStall = Boolean(!signedOff && lastPost && idleMs >= Math.max(0, Number(quietThresholdMs)));

  return {
    ok: true,
    swarmId: p.slug,
    boardPath: p.boardRel,
    totalPosts: allPosts.length,
    signedOff,
    posts: filtered,
    monitorAlert: quietStall
      ? {
          quietStall: true,
          idleMs,
          lastSeq: lastPost.seq,
          lastFrom: lastPost.from,
          suggestion: 'All swarm members are quiet before @verifier pass; ping pending lane owner or @verifier.'
        }
      : { quietStall: false, idleMs }
  };
}
