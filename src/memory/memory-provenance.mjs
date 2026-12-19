/**
 * memory-provenance.mjs — Evidence-Linked Memory Provenance, Self-Evolving Tool Recipes & Agent-Beacon Native Upgrades
 * Combines:
 *  - Evidence-linked claims & tool recipes (codegraph-rust + Agent-S S4)
 *  - Asymptote-Labs/agent-beacon native ports:
 *    1) Lazy cursor-backed Antigravity & Codex session harvester (read-only, byte-budgeted, task_success gated)
 *    2) Fence-escaped <=48 KiB cross-harness handoff briefs (0700/0600 private files + [mcp-handoff] lineage)
 *    3) Session-window Secret-Read -> Egress correlation guard & non-destructive Git commit-to-session notes
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { redactor } from '../security/redact.mjs';

const redactBeacon = redactor();

function sha256File(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

function currentGitHead(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true
    }).trim();
  } catch {
    return '';
  }
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  const items = [];
  for (const line of lines) {
    try { items.push(JSON.parse(line)); } catch {}
  }
  return items;
}

export function recordEvidenceClaim(root, { statement, files = [], tags = [], commitSha = '' } = {}) {
  if (!statement || typeof statement !== 'string') throw new Error('statement is required');
  const evidence = [];
  const head = commitSha || currentGitHead(root);
  if (head) evidence.push({ kind: 'commit', uri: `commit:${head}` });
  for (const rel of files) {
    const abs = path.resolve(root, rel);
    const hash = sha256File(abs);
    evidence.push({ kind: 'file', path: rel.replace(/\\/g, '/'), sha256: hash });
  }
  const claim = {
    id: `clm-${crypto.randomBytes(6).toString('hex')}`,
    statement: statement.trim(),
    tags: Array.isArray(tags) ? tags.map(String) : [],
    evidence,
    createdAt: new Date().toISOString(),
    verifiedAt: new Date().toISOString()
  };
  const outFile = path.join(root, '.agents', 'memory', 'evidence-claims.jsonl');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.appendFileSync(outFile, JSON.stringify(claim) + '\n', 'utf8');
  return claim;
}

export function verifyClaimsStaleness(root, { limit = 50 } = {}) {
  const outFile = path.join(root, '.agents', 'memory', 'evidence-claims.jsonl');
  const claims = readJsonl(outFile).slice(-Math.max(1, limit));
  const liveHead = currentGitHead(root);

  const results = claims.map((claim) => {
    const fileEvs = (claim.evidence || []).filter((e) => e.kind === 'file');
    const commitEv = (claim.evidence || []).find((e) => e.kind === 'commit');
    const changedFiles = [];
    const missingFiles = [];

    for (const fe of fileEvs) {
      const abs = path.resolve(root, fe.path);
      const liveHash = sha256File(abs);
      if (!liveHash) {
        missingFiles.push(fe.path);
      } else if (fe.sha256 && liveHash !== fe.sha256) {
        changedFiles.push(fe.path);
      }
    }

    let status = 'fresh';
    if (missingFiles.length > 0 || changedFiles.length > 0) {
      status = 'stale';
    } else if (fileEvs.length === 0 && commitEv && liveHead && commitEv.uri !== `commit:${liveHead}`) {
      status = 'needs_verification';
    }

    return {
      id: claim.id,
      statement: claim.statement,
      tags: claim.tags || [],
      status,
      changedFiles,
      missingFiles,
      createdAt: claim.createdAt
    };
  });

  const summary = {
    total: results.length,
    fresh: results.filter((r) => r.status === 'fresh').length,
    stale: results.filter((r) => r.status === 'stale').length,
    needs_verification: results.filter((r) => r.status === 'needs_verification').length
  };
  return { ok: true, summary, claims: results };
}

export function recordToolRecipe(root, { name, trigger, tool, argsTemplate = [], notes = '', success = true } = {}) {
  if (!name || !tool) throw new Error('Recipe requires name and tool');
  const recipesFile = path.join(root, '.agents', 'memory', 'recipes.jsonl');
  fs.mkdirSync(path.dirname(recipesFile), { recursive: true });
  const existing = readJsonl(recipesFile);
  const idx = existing.findIndex((r) => r.name === name);
  const nowIso = new Date().toISOString();

  if (idx !== -1) {
    const prev = existing[idx];
    prev.uses = (prev.uses || 1) + 1;
    prev.successes = (prev.successes || 0) + (success ? 1 : 0);
    prev.successRate = Math.round((prev.successes / prev.uses) * 1000) / 1000;
    if (trigger) prev.trigger = trigger;
    if (argsTemplate.length) prev.argsTemplate = argsTemplate;
    if (notes) prev.notes = notes;
    prev.updatedAt = nowIso;
    fs.writeFileSync(recipesFile, existing.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
    return prev;
  }

  const recipe = {
    id: `rcp-${crypto.randomBytes(5).toString('hex')}`,
    name: String(name).trim(),
    trigger: String(trigger || name).trim(),
    tool: String(tool).trim(),
    argsTemplate: Array.isArray(argsTemplate) ? argsTemplate.map(String) : [],
    notes: String(notes || '').trim(),
    uses: 1,
    successes: success ? 1 : 0,
    successRate: success ? 1 : 0,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  fs.appendFileSync(recipesFile, JSON.stringify(recipe) + '\n', 'utf8');
  return recipe;
}

export function matchToolRecipes(root, query = '', { limit = 5 } = {}) {
  const recipesFile = path.join(root, '.agents', 'memory', 'recipes.jsonl');
  const recipes = readJsonl(recipesFile);
  const tokens = String(query || '').toLowerCase().split(/[^a-z0-9_-]+/).filter((t) => t.length >= 2);
  if (!tokens.length) {
    return recipes.sort((a, b) => (b.uses || 0) - (a.uses || 0)).slice(0, limit);
  }
  const scored = recipes.map((r) => {
    const hay = `${r.name} ${r.trigger} ${r.tool} ${r.notes}`.toLowerCase();
    const hits = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
    const score = hits * (0.5 + 0.5 * (r.successRate ?? 1)) + Math.min(2, (r.uses || 1) * 0.1);
    return { recipe: r, score, hits };
  }).filter((x) => x.hits > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.recipe);
}

// ============================================================================
// Upgrade 2: Lazy Cursor-Backed Cross-Harness Session Harvester (Antigravity & Codex)
// ============================================================================

function listHarnessSessionFiles(homeDir, harness) {
  const found = [];
  if (harness === 'antigravity') {
    for (const sub of ['antigravity', 'antigravity-cli']) {
      const brainDir = path.join(homeDir, '.gemini', sub, 'brain');
      if (!fs.existsSync(brainDir)) continue;
      let convEntries = [];
      try { convEntries = fs.readdirSync(brainDir, { withFileTypes: true }); } catch { continue; }
      for (const d of convEntries) {
        if (!d.isDirectory()) continue;
        const logDir = path.join(brainDir, d.name, '.system_generated', 'logs');
        const fullLog = path.join(logDir, 'transcript_full.jsonl');
        const fallbackLog = path.join(logDir, 'transcript.jsonl');
        const chosen = fs.existsSync(fullLog) ? fullLog : (fs.existsSync(fallbackLog) ? fallbackLog : null);
        if (chosen) {
          try {
            const st = fs.statSync(chosen);
            if (st.isFile()) found.push({ filePath: chosen, sessionId: d.name, mtimeMs: st.mtimeMs, size: st.size });
          } catch {}
        }
      }
    }
  } else if (harness === 'codex') {
    const codexRoot = path.join(homeDir, '.codex', 'sessions');
    if (!fs.existsSync(codexRoot)) return found;
    const walk = (dir, depth = 0) => {
      if (depth > 4) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name === 'auth.json') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else if (e.isFile() && e.name.endsWith('.jsonl')) {
          try {
            const st = fs.statSync(p);
            found.push({ filePath: p, sessionId: path.basename(e.name, '.jsonl'), mtimeMs: st.mtimeMs, size: st.size });
          } catch {}
        }
      }
    };
    walk(codexRoot, 0);
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 64);
}

function extractFirstErrorLine(raw = '') {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^at\s+/.test(l));
  return (
    lines.find((l) => /(?:ModuleNotFound|Syntax|Type|Reference|Assertion|Import|Range)?Error\b|error\[E\d+\]|Exception:|ENOENT|WinError|FAILED/i.test(l)) ||
    lines[0] ||
    ''
  );
}

function parseNormalizedTraceEvent(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const type = String(obj.type || obj.kind || obj.event || '').toLowerCase();
  const tool = String(obj.tool || obj.tool_name || obj.name || '').toLowerCase();
  const exitRaw = obj.exitCode ?? obj.exit_code ?? obj.result?.exitCode ?? obj.result?.exit_code;
  const hasExit = typeof exitRaw === 'number' && Number.isFinite(exitRaw);
  const cmd = String(obj.command || obj.cmd || obj.arguments?.command || obj.input?.command || '').trim();
  const outText = [obj.stderr, obj.error, obj.output, obj.stdout, obj.result?.stderr, obj.result?.output]
    .filter((x) => typeof x === 'string' && x.trim())
    .join('\n');
  const fileTarget = String(
    obj.file || obj.path || obj.file_path || obj.target_file ||
    obj.arguments?.path || obj.arguments?.file_path || obj.arguments?.TargetFile || ''
  ).trim();

  const isFileEdit = (
    type === 'file_change' ||
    /edit|write|patch|replace|create_file/.test(tool) ||
    (fileTarget && /modified|created|updated|edit|write/i.test(`${type} ${obj.action || ''}`))
  );
  if (isFileEdit && fileTarget) {
    return { kind: 'edit', file: fileTarget };
  }
  const isUnexecutedCall = /(?:^|_)(?:call|use|request|start)$/i.test(type) && !hasExit && !obj.isError && !outText;
  if (isUnexecutedCall) return null;
  if (hasExit || cmd || /command|run_command|exec|bash|shell/.test(`${type} ${tool}`)) {
    const failed = hasExit
      ? exitRaw !== 0
      : (Boolean(obj.isError) || /(?:ModuleNotFound|Syntax|Type|Reference|Assertion)Error:|error\[E\d+\]:|Exception:|FAILED\b/.test(outText));
    if (!hasExit && !obj.isError && !outText) return null;
    return {
      kind: 'exec',
      failed,
      exitCode: hasExit ? exitRaw : (failed ? 1 : 0),
      command: cmd,
      errorLine: failed ? extractFirstErrorLine(outText) : ''
    };
  }
  return null;
}

export async function mineExternalHarnesses({
  root,
  homeDir = os.homedir(),
  harnesses = ['antigravity', 'codex'],
  maxBytes = 4 * 1024 * 1024,
  recordFixFn = null
} = {}) {
  if (!root) throw new Error('root is required for mineExternalHarnesses');
  const cursorFile = path.join(root, '.agents', 'harness-sync-cursors.json');
  await fsp.mkdir(path.dirname(cursorFile), { recursive: true });
  let cursors = {};
  try { cursors = JSON.parse(await fsp.readFile(cursorFile, 'utf8')); } catch { cursors = {}; }

  const perHarnessBudget = Math.max(65536, Math.floor(maxBytes / Math.max(1, harnesses.length)));
  let totalBytesRead = 0;
  let filesScanned = 0;
  const harvested = [];

  for (const harness of harnesses) {
    let harnessBytes = 0;
    const sessionFiles = listHarnessSessionFiles(homeDir, harness);
    for (const sf of sessionFiles) {
      if (totalBytesRead >= maxBytes || harnessBytes >= perHarnessBudget) break;
      const prevCur = cursors[sf.filePath];
      const startOffset = (prevCur && typeof prevCur.offset === 'number' && prevCur.offset <= sf.size)
        ? prevCur.offset
        : 0;
      const unreadBytes = sf.size - startOffset;
      if (unreadBytes <= 0) continue;

      const toRead = Math.min(unreadBytes, perHarnessBudget - harnessBytes, maxBytes - totalBytesRead);
      if (toRead <= 0) break;

      let sliceText = '';
      let fh;
      try {
        fh = await fsp.open(sf.filePath, 'r');
        const buf = Buffer.alloc(toRead);
        const { bytesRead } = await fh.read(buf, 0, toRead, startOffset);
        const rawSlice = buf.subarray(0, bytesRead);
        const lastNlByte = rawSlice.lastIndexOf(0x0a);
        const consumedBytes = lastNlByte >= 0
          ? lastNlByte + 1
          : (startOffset + bytesRead === sf.size ? bytesRead : 0);
        if (consumedBytes <= 0 && startOffset + bytesRead < sf.size) {
          let scanPos = startOffset + bytesRead;
          const scanBuf = Buffer.alloc(65536);
          while (scanPos < sf.size) {
            const r = await fh.read(scanBuf, 0, scanBuf.length, scanPos);
            if (r.bytesRead <= 0) break;
            const nl = scanBuf.subarray(0, r.bytesRead).indexOf(0x0a);
            if (nl >= 0) { scanPos += nl + 1; break; }
            scanPos += r.bytesRead;
          }
          cursors[sf.filePath] = { offset: scanPos, updatedAt: new Date().toISOString(), harness };
          filesScanned++;
          continue;
        }
        if (consumedBytes <= 0) continue;
        sliceText = rawSlice.subarray(0, consumedBytes).toString('utf8');
        cursors[sf.filePath] = { offset: startOffset + consumedBytes, updatedAt: new Date().toISOString(), harness };
        totalBytesRead += consumedBytes;
        harnessBytes += consumedBytes;
        filesScanned++;
      } catch {
        continue;
      } finally {
        await fh?.close().catch(() => {});
      }

      const normEvents = [];
      for (const line of sliceText.split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        try {
          const ev = parseNormalizedTraceEvent(JSON.parse(t));
          if (ev) normEvents.push(ev);
        } catch {}
      }
      if (!normEvents.length) continue;

      const execEvents = normEvents.filter((e) => e.kind === 'exec');
      if (!execEvents.length || execEvents.at(-1).failed) continue;

      let openFail = null;
      let pendingEdits = [];
      for (const ev of normEvents) {
        if (ev.kind === 'exec' && ev.failed) {
          if (ev.errorLine && ev.errorLine.length >= 6) {
            openFail = ev;
            pendingEdits = [];
          }
        } else if (ev.kind === 'edit' && openFail) {
          if (!pendingEdits.includes(ev.file)) pendingEdits.push(ev.file);
        } else if (ev.kind === 'exec' && !ev.failed && openFail) {
          if (pendingEdits.length > 0) {
            const sig = `${openFail.command ? openFail.command.split(/\s+/)[0] + ': ' : ''}${openFail.errorLine}`.slice(0, 240);
            const solParts = [];
            if (pendingEdits.length) solParts.push(`Updated ${pendingEdits.slice(0, 4).join(', ')}`);
            if (ev.command) solParts.push(`verified with \`${ev.command.slice(0, 120)}\` (exit 0)`);
            const solution = solParts.join(' and ');
            if (solution && typeof recordFixFn === 'function') {
              const rec = await recordFixFn({
                root,
                errorSignature: sig,
                rootCause: `Harvested from ${harness} session ${sf.sessionId}: ${openFail.errorLine.slice(0, 220)}`,
                solution,
                applicability: openFail.command ? `when running ${openFail.command.slice(0, 100)}` : `during ${harness} coding workflow`,
                tags: ['cross-harness', harness, 'poll-harvested'],
                workspace: 'mcp',
                state: 'approved',
                taskSuccess: true,
                provenance: { harness, sessionId: sf.sessionId, collectionMethod: 'poll' }
              });
              if (rec?.ok) harvested.push({ id: rec.id, harness, sessionId: sf.sessionId, errorSignature: sig });
            }
            openFail = null;
            pendingEdits = [];
          }
        }
      }
    }
  }

  await fsp.writeFile(cursorFile, JSON.stringify(cursors, null, 2) + '\n', 'utf8');
  return {
    ok: true,
    harnesses,
    filesScanned,
    bytesRead: totalBytesRead,
    harvestedCount: harvested.length,
    harvested
  };
}

// ============================================================================
// Upgrade 3: Fence-Escaped <=48 KiB Cross-Harness Handoff Briefs
// ============================================================================

export function formatSafeCodeFence(content = '', info = '') {
  const clean = String(content ?? '').replace(/\r\n/g, '\n');
  let maxTicks = 0;
  for (const m of clean.matchAll(/`+/g)) {
    if (m[0].length > maxTicks) maxTicks = m[0].length;
  }
  const fence = '`'.repeat(Math.max(3, maxTicks + 1));
  const safeInfo = String(info || '').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 24);
  return `${fence}${safeInfo}\n${clean}\n${fence}`;
}

export function parseHandoffMarker(text = '') {
  const m = String(text || '').match(/\[(?:mcp|beacon)-handoff\s+from=([a-zA-Z0-9_.-]+)\s+session=([a-zA-Z0-9_.:-]+)\]/);
  if (!m) return null;
  return { sourceHarness: m[1], sourceSessionId: m[2] };
}

function singleLineSafe(val = '', maxLen = 280) {
  return String(redactBeacon(String(val || '')))
    .replace(/[\r\n`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function buildSafeHandoffBrief({
  sourceHarness = 'computer_mcp',
  sessionId = 'local',
  workspace = 'mcp',
  branch = '',
  firstRequest = '',
  latestRequest = '',
  lastMessage = '',
  filesChanged = [],
  commands = [],
  steps = [],
  maxBytes = 49152
} = {}) {
  const safeHarness = String(sourceHarness || 'computer_mcp').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 40) || 'computer_mcp';
  const safeSession = String(sessionId || 'local').replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 80) || 'local';
  const marker = `[mcp-handoff from=${safeHarness} session=${safeSession}]`;
  const cleanFiles = (Array.isArray(filesChanged) ? filesChanged : []).slice(0, 40).map((f) => singleLineSafe(f, 180)).filter(Boolean);
  const cleanCmds = (Array.isArray(commands) ? commands : []).slice(-12).map((c) => {
    if (typeof c === 'string') return `- \`${singleLineSafe(c, 180)}\``;
    const code = typeof c?.exitCode === 'number' ? ` (exit ${c.exitCode})` : '';
    return `- \`${singleLineSafe(c?.command || '', 180)}\`${code}`;
  });
  const boundedSteps = (Array.isArray(steps) ? steps : []).slice(-30).map((s, idx) => {
    const rawTxt = typeof s === 'string' ? s : (s?.summary || JSON.stringify(s));
    const clipped = String(redactBeacon(String(rawTxt || ''))).slice(0, 1200);
    const label = typeof s === 'object' && s?.step ? `Step ${s.step}` : `Step ${idx + 1}`;
    return `### ${singleLineSafe(label, 40)}\n${formatSafeCodeFence(clipped, 'text')}`;
  });

  const assemble = (keptSteps, droppedCount) => {
    const parts = [
      `# Cross-Harness Session Handoff Brief`,
      `- Source Harness: ${safeHarness}`,
      `- Session ID: ${safeSession}`,
      `- Workspace: ${singleLineSafe(workspace, 80)}`,
      ...(branch ? [`- Branch: ${singleLineSafe(branch, 80)}`] : []),
      `- Generated At: ${new Date().toISOString()}`,
      ...(firstRequest ? [`\n## Initial Request\n${formatSafeCodeFence(String(redactBeacon(firstRequest)).slice(0, 2000), 'text')}`] : []),
      ...(latestRequest ? [`\n## Latest Request\n${formatSafeCodeFence(String(redactBeacon(latestRequest)).slice(0, 2000), 'text')}`] : []),
      ...(cleanFiles.length ? [`\n## Files Changed\n${cleanFiles.map((f) => `- ${f}`).join('\n')}`] : []),
      ...(cleanCmds.length ? [`\n## Recent Commands\n${cleanCmds.join('\n')}`] : []),
      ...(lastMessage ? [`\n## Last Agent Output\n${formatSafeCodeFence(String(redactBeacon(lastMessage)).slice(0, 4000), 'text')}`] : []),
      ...(droppedCount > 0 ? [`\n> Note: ${droppedCount} older activity step(s) omitted to stay within the ${maxBytes}-byte brief budget.`] : []),
      ...(keptSteps.length ? [`\n## Recent Activity Steps\n${keptSteps.join('\n\n')}`] : []),
      `\n${marker}\n`
    ];
    return parts.join('\n');
  };

  let kept = [...boundedSteps];
  let dropped = Math.max(0, (Array.isArray(steps) ? steps.length : 0) - kept.length);
  let markdown = assemble(kept, dropped);
  while (Buffer.byteLength(markdown, 'utf8') > maxBytes && kept.length > 0) {
    kept.shift();
    dropped++;
    markdown = assemble(kept, dropped);
  }
  if (Buffer.byteLength(markdown, 'utf8') > maxBytes) {
    const suffix = `\n...[truncated]\n${marker}\n`;
    const budget = Math.max(128, maxBytes - Buffer.byteLength(suffix, 'utf8') - 16);
    let cut = Buffer.from(markdown, 'utf8').subarray(0, budget).toString('utf8').replace(/\uFFFD+$/g, '');
    let openFence = '';
    for (const ln of cut.split('\n')) {
      const fm = ln.match(/^(`{3,})/);
      if (!fm) continue;
      if (!openFence) openFence = fm[1];
      else if (fm[1].length >= openFence.length && ln.trim() === fm[1]) openFence = '';
    }
    if (openFence) cut += `\n${openFence}`;
    markdown = cut + suffix;
  }
  return { markdown, bytes: Buffer.byteLength(markdown, 'utf8'), marker, droppedSteps: dropped };
}

export async function writePrivateHandoffBrief(root, opts = {}) {
  if (!root) throw new Error('root is required for writePrivateHandoffBrief');
  const handoffDir = path.join(root, '.agents', 'handoffs');
  await fsp.mkdir(handoffDir, { recursive: true, mode: 0o700 });
  const built = buildSafeHandoffBrief(opts);
  const fileName = `handoff-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}.md`;
  const briefPath = path.join(handoffDir, fileName);
  await fsp.writeFile(briefPath, built.markdown, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  return {
    ok: true,
    briefPath,
    relPath: `.agents/handoffs/${fileName}`,
    bytes: built.bytes,
    marker: built.marker,
    droppedSteps: built.droppedSteps
  };
}

// ============================================================================
// Upgrade 4: Secret-Read -> Egress Session Correlation & Git Commit Notes
// ============================================================================

const CREDENTIAL_PATH_RE = /(?:^|[\\/])(?:\.env(?:\.(?!example$|sample$|template$)[a-zA-Z0-9_.-]+)?|\.ssh[\\/](?:id_[a-z0-9_]+|authorized_keys)|\.aws[\\/](?:credentials|config)|\.(?:npmrc|pypirc|netrc)|(?:dpapi-vault|vector-secrets|client_secret|service[-_]account)[^\\/]*\.(?:json|pem|key))$/i;
const CREDENTIAL_CMD_RE = /\b(?:gh\s+auth\s+token|security\s+find-(?:generic|internet)-password|vault\s+kv\s+get|aws\s+configure\s+get\s+aws_secret_access_key)\b/i;
const EGRESS_BIN_RE = /^(?:curl|wget|scp|sftp|ssh|nc|ncat|netcat|socat|telnet|ftp|tftp|invoke-webrequest|invoke-restmethod|iwr|irm)(?:\.exe)?$/i;
const HTTP_ONLY_BIN_RE = /^(?:curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm)(?:\.exe)?$/i;
const RAW_SOCKET_BIN_RE = /^(?:scp|sftp|ssh|nc|ncat|netcat|socat|telnet|ftp|tftp)(?:\.exe)?$/i;
const INLINE_EGRESS_RE = /(?:\b(?:fetch\s*\(|https?\.request\s*\(|(?:net|tls|socket)\.connect\s*\(|createConnection\s*\(|new\s+WebSocket\s*\(|axios\.(?:post|put|get|request)\s*\(|urllib\.request|requests\.(?:post|put|get|request)\s*\(|httpx\.(?:post|put|get|Client|AsyncClient))|['"](?:node:)?(?:net|tls)['"][\s\S]{0,160}?\.connect\s*\(|\/dev\/tcp\/)/i;
const RAW_INLINE_SOCKET_RE = /(?:\b(?:(?:net|tls|socket)\.connect\s*\(|createConnection\s*\()|['"](?:node:)?(?:net|tls)['"][\s\S]{0,160}?\.connect\s*\(|\/dev\/tcp\/)/i;
const ANY_URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s'"<>)]+/gi;

function isLoopbackHost(rawHost = '') {
  const s = String(rawHost || '').trim().toLowerCase();
  if (!s || s.includes('@')) return false;
  const h = s.replace(/^\[|\]$/g, '').split(':')[0];
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

function extractUrlHost(rawUrl = '') {
  try {
    const u = new URL(rawUrl);
    return u.hostname || '';
  } catch {
    return 'invalid_non_loopback';
  }
}

export function isCredentialStoreAccess({ paths = [], executable = '', args = [], command = '' } = {}) {
  const matched = [];
  for (const p of (Array.isArray(paths) ? paths : [])) {
    const s = String(p || '').trim();
    if (s && CREDENTIAL_PATH_RE.test(s)) matched.push(s);
  }
  const cmdLine = [executable, ...(Array.isArray(args) ? args : []), command].filter(Boolean).join(' ');
  if (CREDENTIAL_CMD_RE.test(cmdLine)) matched.push('credential_cli_token');
  for (const tok of cmdLine.split(/[\s"'=@]+/)) {
    if (tok && CREDENTIAL_PATH_RE.test(tok) && !matched.includes(tok)) matched.push(tok);
  }
  return { matched: matched.length > 0, sources: matched };
}

export function isOutboundEgressExec({ executable = '', args = [], command = '' } = {}) {
  const baseBin = path.basename(String(executable || '').trim());
  const argList = Array.isArray(args) ? args.map(String) : [];
  const cleanArgs = argList.map((a) => a.replace(/#.*$/, '').trim()).filter(Boolean);
  const fullLine = [baseBin, ...cleanArgs, String(command || '').replace(/#.*$/gm, '')].filter(Boolean).join(' ');

  const isRsyncRemote = /\brsync(?:\.exe)?$/i.test(baseBin) && cleanArgs.some((a) => /^[^\\/]+:/.test(a));
  const directSender = EGRESS_BIN_RE.test(baseBin) || isRsyncRemote;
  const inlineSender = INLINE_EGRESS_RE.test(fullLine);
  if (!directSender && !inlineSender) return { isEgress: false, target: '' };

  if (RAW_SOCKET_BIN_RE.test(baseBin) || isRsyncRemote || RAW_INLINE_SOCKET_RE.test(fullLine)) {
    const strippedModLine = fullLine.replace(/\bnode:(?:net|tls)\b/gi, '');
    const nonLoopIpOrHost = strippedModLine.match(/\b(?!(?:127\.0\.0\.1|localhost)\b)(?:(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?!connect\b|then\b|exe\b|mjs\b|js\b)[a-z]{2,24})+)\b/i);
    if (nonLoopIpOrHost || !/\b(?:127\.0\.0\.1|localhost|::1)\b/i.test(strippedModLine)) {
      return { isEgress: true, target: nonLoopIpOrHost?.[0] || baseBin || 'external_socket' };
    }
    return { isEgress: false, target: '' };
  }

  const hosts = [];
  for (const m of fullLine.matchAll(ANY_URL_RE)) {
    hosts.push(extractUrlHost(m[0]));
  }
  const canExemptByUrl = (HTTP_ONLY_BIN_RE.test(baseBin) || inlineSender) && hosts.length > 0 && hosts.every(isLoopbackHost);
  if (canExemptByUrl) {
    return { isEgress: false, target: '' };
  }
  const externalHost = hosts.find((h) => !isLoopbackHost(h));
  return { isEgress: true, target: externalHost || hosts[0] || baseBin || 'external_network' };
}

export function createSecretEgressGuard({ ttlMs = 30 * 60 * 1000, maxSessions = 256 } = {}) {
  const tainted = new Map();

  const prune = (nowMs) => {
    for (const [k, v] of tainted) {
      if (nowMs - v.at > ttlMs) tainted.delete(k);
    }
    while (tainted.size > maxSessions) {
      const oldest = tainted.keys().next().value;
      if (oldest === undefined) break;
      tainted.delete(oldest);
    }
  };

  const recordAccess = (sessionId = 'default', payload = {}, nowMs = Date.now()) => {
    prune(nowMs);
    const check = isCredentialStoreAccess(payload);
    if (!check.matched) return { recorded: false, sources: [] };
    const sid = String(sessionId || 'default');
    const prev = tainted.get(sid);
    const sources = new Set([...(prev ? prev.sources : []), ...check.sources]);
    tainted.set(sid, { sources, at: nowMs });
    return { recorded: true, sources: [...sources] };
  };

  const checkExec = (sessionId = 'default', payload = {}, nowMs = Date.now()) => {
    prune(nowMs);
    const sid = String(sessionId || 'default');
    const inlineCred = isCredentialStoreAccess(payload);
    if (inlineCred.matched) recordAccess(sid, payload, nowMs);

    const rec = tainted.get(sid);
    if (!rec || !rec.sources.size) return { correlated: false };

    const eg = isOutboundEgressExec(payload);
    if (!eg.isEgress) return { correlated: false };

    const secretSource = [...rec.sources].slice(0, 4).join(', ');
    return {
      correlated: true,
      ruleId: 'secret-read-then-egress',
      severity: 'high',
      secretSource,
      egressTarget: eg.target,
      message: `Session "${sid}" accessed credential source (${secretSource}) and attempted outbound network egress to "${eg.target}".`
    };
  };

  return { recordAccess, checkExec, _tainted: tainted };
}

function isValidGitRevision(rev) {
  return typeof rev === 'string' && /^[A-Za-z0-9][A-Za-z0-9._~^/@{}-]{0,127}$/.test(rev) && !rev.includes('..');
}

function isValidGitNotesRef(ref) {
  return typeof ref === 'string' && /^refs\/notes\/[A-Za-z0-9][A-Za-z0-9_./-]{0,80}$/.test(ref) && !ref.includes('..');
}

export function readCommitSessionNotes(root, { commitSha = 'HEAD', notesRef = 'refs/notes/computer-mcp' } = {}) {
  if (!isValidGitRevision(commitSha) || !isValidGitNotesRef(notesRef)) {
    return { ok: false, error: 'Invalid commitSha or notesRef', commitSha, lines: [] };
  }
  const lines = [];
  for (const ref of [notesRef, 'refs/notes/beacon']) {
    try {
      const out = execFileSync('git', ['notes', `--ref=${ref}`, 'show', '--end-of-options', commitSha], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
        windowsHide: true
      });
      for (const ln of out.split(/\r?\n/)) {
        const clean = ln.trim();
        if (clean && !lines.includes(clean)) lines.push(clean);
      }
    } catch {}
  }
  return { ok: true, commitSha, lines };
}

export function linkCommitSessionNote(root, {
  commitSha = 'HEAD',
  harness = 'computer_mcp',
  sessionId = 'local',
  attestationId = '',
  notesRef = 'refs/notes/computer-mcp'
} = {}) {
  if (!isValidGitRevision(commitSha)) {
    return { ok: false, error: `Invalid git commit revision: ${String(commitSha).slice(0, 64)}` };
  }
  if (!isValidGitNotesRef(notesRef)) {
    return { ok: false, error: `Invalid git notesRef (must reside under refs/notes/): ${String(notesRef).slice(0, 80)}` };
  }
  try {
    const resolvedSha = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${commitSha}^{commit}`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true
    }).trim();
    if (!/^[0-9a-f]{40,64}$/i.test(resolvedSha)) return { ok: false, error: 'Unable to resolve git commit SHA' };

    const safeHarness = String(harness || 'computer_mcp').replace(/[^a-zA-Z0-9_.-]/g, '_');
    const safeSession = String(sessionId || 'local').replace(/[^a-zA-Z0-9_.:-]/g, '_');
    const safeAtt = attestationId ? String(attestationId).replace(/[^a-zA-Z0-9_.:-]/g, '_') : '';
    const noteLine = `mcp:${safeHarness}/${safeSession}${safeAtt ? ` jev:${safeAtt}` : ''}`;

    let existingLines = [];
    try {
      const cur = execFileSync('git', ['notes', `--ref=${notesRef}`, 'show', resolvedSha], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
        windowsHide: true
      });
      existingLines = cur.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    } catch {}

    if (!existingLines.includes(noteLine)) existingLines.push(noteLine);
    const merged = existingLines.join('\n');
    execFileSync('git', ['notes', `--ref=${notesRef}`, 'add', '-f', '-m', merged, resolvedSha], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
      windowsHide: true
    });
    return { ok: true, commitSha: resolvedSha, notesRef, noteLine, lines: existingLines };
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 240) };
  }
}
