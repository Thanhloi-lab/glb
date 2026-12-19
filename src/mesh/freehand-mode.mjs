/**
 * freehand-mode.mjs — Native Microsoft Freehand-Mode Primitives for Computer MCP
 * Ports the 4 high-leverage frontier coding mechanisms from microsoft/FreeHand (arXiv:2612.02442v1)
 * while preserving Computer MCP's host-enforced security boundaries (jailedPath, Secret->Egress guard, Jev Notary):
 *  1) Tier-adaptive Crutch-vs-Cage profile (descriptive ~180-word prompt on frontier tiers; full scaffold on mid/lower tiers)
 *  2) Minimal ?profile=freehand MCP tool surface & mid-run reminder diet
 *  3) One-line per-turn usage, context, cache-share & cost meter
 *  4) Schema-validated, jailed editable working-context.json with native image blocks & atomic rollback on invalid edits
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { redactor } from '../security/redact.mjs';
import { formatSafeCodeFence } from '../memory/memory-provenance.mjs';

const redactFreehand = redactor();

export const FREEHAND_PROFILE_TOOLS = new Set([
  'workspace_bootstrap',
  'batch_action',
  'dsh_exec',
  'dsh_ptc',
  'read_files',
  'read_file',
  'native_job_status'
]);

const LOWER_OR_MID_MODEL_RE = /(?:^|[^a-z0-9])(?:hydrogen|flash|sonnet|haiku|mini|nano|sol|laya)(?:$|[^a-z0-9])/i;
const FRONTIER_MODEL_RE = /(?:gemini-4-(?:carbon|neon|argon)|claude-opus|gpt-6-astra|gpt-5-pro|(?:^|[^a-z0-9])o[34](?:$|[^a-z0-9]))/i;
const FRONTIER_TIER_SET = new Set(['agy-carbon', 'agy-neon', 'agy-argon', 'agy-pro', 'codex']);
const LOWER_OR_MID_TIER_SET = new Set(['agy-hydrogen', 'agy-flash', 'dsh']);

export function isFrontierFreehandTier({ tier = '', model = '', backend = '' } = {}) {
  const normTier = String(tier || '').trim().toLowerCase();
  const normModel = String(model || '').trim().toLowerCase();
  const normBackend = String(backend || '').trim().toLowerCase();

  if (normModel && LOWER_OR_MID_MODEL_RE.test(normModel)) return false;
  if (normModel && FRONTIER_MODEL_RE.test(normModel)) return true;
  if (LOWER_OR_MID_TIER_SET.has(normTier) || normBackend === 'dsh') return false;
  if (normTier === 'agy-claude') {
    return Boolean(normModel && /opus/i.test(normModel));
  }
  if (FRONTIER_TIER_SET.has(normTier) || normBackend === 'codex') return true;
  return false;
}

export function buildFreehandRuntimePrompt({
  prompt = '',
  files = [],
  workingContextPath = '',
  escalationHandoff = null,
  explicitSkillContexts = []
} = {}) {
  const sections = [String(prompt || '').trim()];
  if (Array.isArray(files) && files.length > 0) {
    sections.push(`Target Workspace Files: ${files.join(', ')}`);
  }
  const runtimeLines = [
    'You are a coding agent running inside a minimal execution loop that sends context to you, executes the commands or tools you invoke, and returns their results. Nothing else is decided for you: how you inspect code, write task-specific scripts, set command timeouts, verify behavior, and manage working memory are yours to decide.',
    ...(workingContextPath
      ? [`Editable Working Context: ${workingContextPath}. You may edit this JSON file ({ "version": 1, "sessionId": "...", "items": [...] }) to prune stale logs, condense completed subtasks, or add jailed { "type": "image_path", "path": "renders/..." } blocks; invalid edits automatically revert to the last valid snapshot.`]
      : []),
    'Host Boundaries: Commands and file paths are jailed to the workspace root, and modified code files are cryptographically verified by the local Jev Notary daemon (Ed25519 + live SHA-256 on 127.0.0.1:11436). When finished, reply concisely stating what was changed and verified.'
  ];
  sections.push(runtimeLines.join('\n'));

  if (Array.isArray(explicitSkillContexts) && explicitSkillContexts.length > 0) {
    const rendered = explicitSkillContexts.map(
      (s) => `<HARNESS_SKILL name="${s.name}" source="${s.harness}">\n${s.instructions}\n</HARNESS_SKILL>`
    );
    sections.push(rendered.join('\n\n'));
  }
  if (typeof escalationHandoff === 'string' && escalationHandoff.trim()) {
    sections.push(`<ESCALATION_HANDOFF>\n${formatSafeCodeFence(escalationHandoff.trim(), 'text')}\n</ESCALATION_HANDOFF>`);
  }
  return sections.filter(Boolean).join('\n\n');
}

const TIER_PRICING_PER_1M = Object.freeze({
  'agy-carbon': { in: 2.5, cached: 0.5, out: 15.0 },
  'agy-neon': { in: 2.0, cached: 0.4, out: 15.0 },
  'agy-argon': { in: 1.5, cached: 0.3, out: 10.0 },
  codex: { in: 2.5, cached: 0.625, out: 10.0 },
  cloud: { in: 2.0, cached: 0.4, out: 12.0 }
});

export function estimateTurnCostUsd({
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  tier = 'cloud'
} = {}) {
  const rates = TIER_PRICING_PER_1M[tier] || TIER_PRICING_PER_1M.cloud;
  const inTok = Math.max(0, Number(inputTokens) || 0);
  const cachedTok = Math.min(inTok, Math.max(0, Number(cachedInputTokens) || 0));
  const uncachedTok = Math.max(0, inTok - cachedTok);
  const outTok = Math.max(0, Number(outputTokens) || 0);
  const usd = (uncachedTok * rates.in + cachedTok * rates.cached + outTok * rates.out) / 1_000_000;
  return Number(usd.toFixed(4));
}

export function formatFreehandTurnMeter({
  turn = 1,
  contextBytes = 0,
  outputBytes = 0,
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  tier = 'cloud',
  activeJobs = 0,
  elapsedMs = 0
} = {}) {
  const t = Math.max(1, Math.floor(Number(turn) || 1));
  const ctxKb = (Math.max(0, Number(contextBytes) || 0) / 1024).toFixed(1);
  const outB = Math.max(0, Math.floor(Number(outputBytes) || 0));
  const inTok = Math.max(0, Math.floor(Number(inputTokens) || 0));
  const cachedTok = Math.min(inTok, Math.max(0, Math.floor(Number(cachedInputTokens) || 0)));
  const cachedPct = inTok > 0 ? Math.round((cachedTok / inTok) * 100) : 0;
  const cost = estimateTurnCostUsd({ inputTokens: inTok, cachedInputTokens: cachedTok, outputTokens, tier }).toFixed(4);
  const jobs = Math.max(0, Math.floor(Number(activeJobs) || 0));
  const sec = (Math.max(0, Number(elapsedMs) || 0) / 1000).toFixed(1);
  return `[meter turn=${t} ctx_kb=${ctxKb} out_b=${outB} cached_pct=${cachedPct}% cost_usd=$${cost} jobs=${jobs} elapsed_s=${sec}]`;
}

export function applyFreehandResponseDiet(outcome, opts = {}) {
  if (!outcome || typeof outcome !== 'object') return outcome;
  delete outcome.evolution_nudge;
  delete outcome.pdca_guidance;
  if (outcome.peer_progress && typeof outcome.peer_progress === 'object') {
    delete outcome.peer_progress.recentMilestones;
  }
  const outBytes = Buffer.byteLength(JSON.stringify(outcome), 'utf8');
  outcome.meter = formatFreehandTurnMeter({ ...opts, outputBytes: outBytes });
  return outcome;
}

const MAX_WORKING_CONTEXT_BYTES = 512 * 1024;
const VALID_ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const VALID_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const BLOCKED_CONTEXT_ASSET_RE = /(?:^|[\\/])(?:\.env|\.bridge|\.git|jevnotary|notary_seed\.dpapi|attestations\.jsonl)(?:[\\/]|$)/i;

function assertSafeSessionId(sessionId) {
  const s = String(sessionId || '').trim();
  if (!s || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(s) || s.includes('..')) {
    throw new Error(`Invalid working-context sessionId (path traversal or illegal chars): ${s.slice(0, 40)}`);
  }
  return s;
}

function workingContextPaths(root, sessionId) {
  const safeId = assertSafeSessionId(sessionId);
  const resolvedRoot = path.resolve(root);
  const dir = path.join(resolvedRoot, '.agents', 'sessions', safeId);
  const relDir = `.agents/sessions/${safeId}`;
  return {
    safeId,
    resolvedRoot,
    dir,
    contextPath: path.join(dir, 'working-context.json'),
    validBackupPath: path.join(dir, 'working-context.valid.json'),
    relPath: `${relDir}/working-context.json`
  };
}

function validateAndSanitizeWorkingContextDoc(resolvedRoot, doc, expectedSessionId) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { valid: false, reason: 'Working context root must be a JSON object' };
  }
  if (doc.version !== 1) {
    return { valid: false, reason: 'Working context version must equal 1' };
  }
  if (!Array.isArray(doc.items) || doc.items.length > 500) {
    return { valid: false, reason: 'Working context items must be an array of <= 500 entries' };
  }
  const cleanItems = [];
  for (let i = 0; i < doc.items.length; i++) {
    const it = doc.items[i];
    if (!it || typeof it !== 'object' || Array.isArray(it)) {
      return { valid: false, reason: `Item[${i}] must be an object` };
    }
    const role = String(it.role || '').trim().toLowerCase();
    if (!VALID_ROLES.has(role)) {
      return { valid: false, reason: `Item[${i}] has invalid role "${it.role}"` };
    }
    if (typeof it.content === 'string') {
      cleanItems.push({
        role,
        content: String(redactFreehand(it.content))
      });
      continue;
    }
    if (!Array.isArray(it.content) || it.content.length === 0 || it.content.length > 32) {
      return { valid: false, reason: `Item[${i}].content must be a string or 1..32 content blocks` };
    }
    const blocks = [];
    for (let bIdx = 0; bIdx < it.content.length; bIdx++) {
      const blk = it.content[bIdx];
      if (!blk || typeof blk !== 'object') {
        return { valid: false, reason: `Item[${i}].content[${bIdx}] must be an object` };
      }
      if (blk.type === 'text' && typeof blk.text === 'string') {
        blocks.push({ type: 'text', text: String(redactFreehand(blk.text)) });
      } else if (blk.type === 'image' && typeof blk.data === 'string') {
        const mime = String(blk.mimeType || 'image/png').toLowerCase();
        if (!VALID_IMAGE_MIMES.has(mime)) {
          return { valid: false, reason: `Unsupported image mimeType "${mime}"` };
        }
        const cleanB64 = blk.data.trim();
        if (!cleanB64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(cleanB64)) {
          return { valid: false, reason: `Invalid base64 payload in image block at Item[${i}].content[${bIdx}]` };
        }
        blocks.push({ type: 'image', mimeType: mime, data: cleanB64 });
      } else if (blk.type === 'image_path' && typeof blk.path === 'string') {
        const rawRel = blk.path.trim();
        if (!rawRel || path.isAbsolute(rawRel) || BLOCKED_CONTEXT_ASSET_RE.test(rawRel)) {
          return { valid: false, reason: `Denied or outside-jail image_path "${rawRel}"` };
        }
        const absCandidate = path.resolve(resolvedRoot, rawRel);
        const relCheck = path.relative(resolvedRoot, absCandidate);
        if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck) || BLOCKED_CONTEXT_ASSET_RE.test(relCheck)) {
          return { valid: false, reason: `Path traversal outside workspace jail in image_path "${rawRel}"` };
        }
        if (fs.existsSync(absCandidate)) {
          const realRoot = fs.realpathSync(resolvedRoot);
          const realCand = fs.realpathSync(absCandidate);
          const realRel = path.relative(realRoot, realCand);
          if (!realRel || realRel.startsWith('..') || path.isAbsolute(realRel) || BLOCKED_CONTEXT_ASSET_RE.test(realRel)) {
            return { valid: false, reason: `Symlink/junction escape outside workspace jail in image_path "${rawRel}"` };
          }
        }
        blocks.push({ type: 'image_path', path: relCheck.replace(/\\/g, '/') });
      } else {
        return { valid: false, reason: `Unsupported content block type "${blk.type}" at Item[${i}].content[${bIdx}]` };
      }
    }
    cleanItems.push({ role, content: blocks });
  }
  return {
    valid: true,
    doc: {
      version: 1,
      sessionId: expectedSessionId,
      updatedAt: new Date().toISOString(),
      items: cleanItems
    }
  };
}

export async function initWorkingContext(root, sessionId, initialItems = []) {
  if (!root) throw new Error('root is required for initWorkingContext');
  const paths = workingContextPaths(root, sessionId);
  await fsp.mkdir(paths.dir, { recursive: true, mode: 0o700 });
  const check = validateAndSanitizeWorkingContextDoc(
    paths.resolvedRoot,
    { version: 1, sessionId: paths.safeId, items: initialItems },
    paths.safeId
  );
  if (!check.valid) throw new Error(check.reason);
  const serialized = JSON.stringify(check.doc, null, 2) + '\n';
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > MAX_WORKING_CONTEXT_BYTES) {
    throw new Error(`Initial working context exceeds ${MAX_WORKING_CONTEXT_BYTES} bytes`);
  }
  await fsp.writeFile(paths.contextPath, serialized, { encoding: 'utf8', mode: 0o600 });
  await fsp.writeFile(paths.validBackupPath, serialized, { encoding: 'utf8', mode: 0o600 });
  return {
    ok: true,
    sessionId: paths.safeId,
    contextPath: paths.contextPath,
    relPath: paths.relPath,
    bytes,
    itemCount: check.doc.items.length
  };
}

export async function loadAndValidateWorkingContext(root, sessionId) {
  if (!root) throw new Error('root is required for loadAndValidateWorkingContext');
  const paths = workingContextPaths(root, sessionId);

  const revertToBackup = async (reason) => {
    let restoredDoc = { version: 1, sessionId: paths.safeId, updatedAt: new Date().toISOString(), items: [] };
    if (fs.existsSync(paths.validBackupPath)) {
      try {
        const backupRaw = await fsp.readFile(paths.validBackupPath, 'utf8');
        restoredDoc = JSON.parse(backupRaw);
        await fsp.writeFile(paths.contextPath, backupRaw, { encoding: 'utf8', mode: 0o600 });
      } catch {}
    }
    return {
      ok: false,
      reverted: true,
      reason,
      contextPath: paths.contextPath,
      relPath: paths.relPath,
      doc: restoredDoc
    };
  };

  if (!fs.existsSync(paths.contextPath)) {
    return revertToBackup('Working context file missing on disk');
  }
  const st = await fsp.stat(paths.contextPath);
  if (st.size > MAX_WORKING_CONTEXT_BYTES) {
    return revertToBackup(`Working context size (${st.size} B) exceeds ${MAX_WORKING_CONTEXT_BYTES} B limit`);
  }
  let parsed;
  try {
    parsed = JSON.parse(await fsp.readFile(paths.contextPath, 'utf8'));
  } catch (err) {
    return revertToBackup(`Malformed JSON in working-context.json: ${String(err?.message || err).slice(0, 140)}`);
  }

  const check = validateAndSanitizeWorkingContextDoc(paths.resolvedRoot, parsed, paths.safeId);
  if (!check.valid) {
    return revertToBackup(check.reason);
  }
  const serialized = JSON.stringify(check.doc, null, 2) + '\n';
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > MAX_WORKING_CONTEXT_BYTES) {
    return revertToBackup(`Normalized working context (${bytes} B) exceeds ${MAX_WORKING_CONTEXT_BYTES} B limit`);
  }
  await fsp.writeFile(paths.contextPath, serialized, { encoding: 'utf8', mode: 0o600 });
  await fsp.writeFile(paths.validBackupPath, serialized, { encoding: 'utf8', mode: 0o600 });
  return {
    ok: true,
    reverted: false,
    contextPath: paths.contextPath,
    relPath: paths.relPath,
    bytes,
    itemCount: check.doc.items.length,
    doc: check.doc
  };
}

export async function dispatchWorkingContextAction(root, sessionKey, spec = {}) {
  const sid = spec.sessionId
    ? assertSafeSessionId(spec.sessionId)
    : (String(sessionKey || 'default')
        .replace(/[^A-Za-z0-9_.-]/g, '_')
        .replace(/^[^A-Za-z0-9]+/, 's')
        .replace(/\.{2,}/g, '_')
        .slice(0, 64) || 'default');
  const action = spec.action || 'validate';
  if (action === 'init') {
    return initWorkingContext(root, sid, []);
  }
  if (action === 'prune') {
    const cur = await loadAndValidateWorkingContext(root, sid);
    const keepLast = Math.max(1, Math.min(64, Number(spec.keepLast) || 8));
    const items = Array.isArray(cur.doc?.items) ? cur.doc.items.slice(-keepLast) : [];
    return initWorkingContext(root, sid, items);
  }
  return loadAndValidateWorkingContext(root, sid);
}
