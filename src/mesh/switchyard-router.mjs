/**
 * switchyard-router.mjs — Stage-Router, Verification-Gated Cross-Model Escalation & G-Counter Routing Telemetry
 * Inspired by NVIDIA NeMo Switchyard (stage_router, plan_execute, vgr, escalation handoff notes, and baseline eval),
 * adapted natively to Computer MCP's multi-agent pool (Antigravity Flash/Pro, OpenAI Codex, DSH, and Cloud Advisor).
 */

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const SUPPORTED_SUBAGENT_SPECS = Object.freeze([
  'auto',
  'agy-flash',
  'agy-pro',
  'agy-hydrogen',
  'agy-neon',
  'agy-carbon',
  'agy-argon',
  'agy-claude',
  'antigravity',
  'agy',
  'codex',
  'opencode',
  'claude',
  'claude-code',
  'dsh',
  'nvidia',
  'external',
  'custom'
]);

export function getSwitchyardTierCatalog() {
  return {
    'agy-flash': {
      tier: 'agy-flash',
      backend: 'antigravity',
      family: 'google',
      role: 'efficient',
      rank: 1,
      model: process.env.AGY_FLASH_MODEL || 'gemini-4-hydrogen-high'
    },
    'agy-pro': {
      tier: 'agy-pro',
      backend: 'antigravity',
      family: 'google',
      role: 'capable',
      rank: 2,
      model: process.env.AGY_PRO_MODEL || 'gemini-4-argon-high'
    },
    'agy-hydrogen': {
      tier: 'agy-hydrogen',
      backend: 'antigravity',
      family: 'google',
      role: 'efficient',
      rank: 1,
      model: process.env.AGY_HYDROGEN_MODEL || 'gemini-4-hydrogen-high'
    },
    'agy-neon': {
      tier: 'agy-neon',
      backend: 'antigravity',
      family: 'google',
      role: 'planner',
      rank: 2,
      model: process.env.AGY_NEON_MODEL || 'gemini-4-neon-high'
    },
    'agy-carbon': {
      tier: 'agy-carbon',
      backend: 'antigravity',
      family: 'google',
      role: 'verifier',
      rank: 3,
      model: process.env.AGY_CARBON_MODEL || 'gemini-4-carbon-high'
    },
    'agy-argon': {
      tier: 'agy-argon',
      backend: 'antigravity',
      family: 'google',
      role: 'capable',
      rank: 2,
      model: process.env.AGY_ARGON_MODEL || 'gemini-4-argon-high'
    },
    'agy-claude': {
      tier: 'agy-claude',
      backend: 'antigravity',
      family: 'anthropic',
      role: 'verifier_cross_family',
      rank: 3,
      model: process.env.AGY_CLAUDE_MODEL || 'claude-sonnet-5-5-high'
    },
    codex: {
      tier: 'codex',
      backend: 'codex',
      family: 'openai',
      role: 'capable_cross_family',
      rank: 3,
      model: process.env.CODEX_MODEL || null
    },
    opencode: {
      tier: 'opencode',
      backend: 'opencode',
      family: 'multi',
      role: 'pluggable_cli',
      rank: 2,
      model: process.env.OPENCODE_MODEL || null
    },
    claude: {
      tier: 'claude',
      backend: 'claude',
      family: 'anthropic',
      role: 'capable_cross_family',
      rank: 3,
      model: process.env.CLAUDE_MODEL || null
    },
    custom: {
      tier: 'custom',
      backend: 'custom',
      family: 'custom',
      role: 'pluggable_cli',
      rank: 2,
      model: process.env.CUSTOM_HARNESS_MODEL || null
    },
    dsh: {
      tier: 'dsh',
      backend: 'dsh',
      family: 'deepseek',
      role: 'specialist',
      rank: 2,
      model: null
    },
    nvidia: {
      tier: 'nvidia',
      backend: 'dsh',
      family: 'nvidia',
      role: 'external_llm',
      rank: 2,
      model: process.env.NVIDIA_DEFAULT_MODEL || null
    },
    external: {
      tier: 'external',
      backend: 'dsh',
      family: 'external',
      role: 'external_llm',
      rank: 2,
      model: process.env.EXTERNAL_LLM_MODEL || null
    }
  };
}

const sessionStageHolds = new Map(); // sessionKey -> { tier, remainingTurns, reason, updatedAt }
const MAX_STAGE_HOLDS = 256;
const DEFAULT_MODEL_GATE_TTL_MS = 15 * 60 * 1000;
const MAX_QUOTA_RESET_TTL_MS = 6 * 60 * 60 * 1000;
const METERED_GEMINI_AGY_MODELS = Object.freeze([
  'gemini-4-argon-high',
  'gemini-4-neon-high',
  'gemini-4-carbon-high'
]);
const ALL_GEMINI_AGY_MODELS = Object.freeze([
  ...METERED_GEMINI_AGY_MODELS,
  'gemini-4-neon-xhigh',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low'
]);
const PREMIUM_AGY_MODELS = Object.freeze([
  ...METERED_GEMINI_AGY_MODELS,
  'claude-sonnet-5-5-high'
]);
const AGY_LABEL_TO_MODEL = Object.freeze({
  'gemini 4 hydrogen (xhigh)': 'gemini-4-hydrogen-xhigh',
  'gemini 4 hydrogen (high)': 'gemini-4-hydrogen-high',
  'gemini 4 hydrogen (medium)': 'gemini-4-hydrogen-medium',
  'gemini 4 hydrogen (low)': 'gemini-4-hydrogen-low',
  'gemini 4 argon (high)': 'gemini-4-argon-high',
  'gemini 4 argon (medium)': 'gemini-4-argon-medium',
  'gemini 4 argon (low)': 'gemini-4-argon-low',
  'gemini 4 neon (xhigh)': 'gemini-4-neon-xhigh',
  'gemini 4 neon (high)': 'gemini-4-neon-high',
  'gemini 4 neon (medium)': 'gemini-4-neon-medium',
  'gemini 4 neon (low)': 'gemini-4-neon-low',
  'gemini 4 carbon (high)': 'gemini-4-carbon-high',
  'gemini 4 carbon (medium)': 'gemini-4-carbon-medium',
  'gemini 4 carbon (low)': 'gemini-4-carbon-low',
  'claude opus 5.5 (high)': 'claude-opus-5-5-high',
  'claude opus 5.5 (medium)': 'claude-opus-5-5-medium',
  'claude opus 5.5 (low)': 'claude-opus-5-5-low',
  'claude sonnet 5.5 (max)': 'claude-sonnet-5-5-max',
  'claude sonnet 5.5 (high)': 'claude-sonnet-5-5-high',
  'claude sonnet 5.5 (medium)': 'claude-sonnet-5-5-medium',
  'claude sonnet 5.5 (low)': 'claude-sonnet-5-5-low'
});

const AGY_CROSS_POOL_FALLBACK_ORDER = Object.freeze([
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-high',
  'claude-sonnet-5-5-high'
]);

const unavailableAgyModels = new Map(); // lowercase model slug -> expiresAtMs
let cachedCapableAgyFallbackModel = 'gemini-4-hydrogen-xhigh';

export function parseCodexQuotaExhaustedSignal(outputText = '') {
  const text = String(outputText || '');
  const matched = /(?:you['’]ve hit your usage limit|hit your usage limit|upgrade to plus to continue using codex|usage limit.*try again at)/i.test(text);
  return { matched, ttlMs: matched ? MAX_QUOTA_RESET_TTL_MS : 0 };
}

export function parseAgyUnavailableModelSignal(outputText = '', attemptedModel = null) {
  const text = String(outputText || '');
  const isInvalidModel = /(?:invalid model selection|is not recognized as a known model)/i.test(text);
  const isQuotaExhausted = /(?:individual\s+quota\s+reached|upgrade\s+your\s+subscription\s+to\s+increase\s+your\s+limits|resets\s+in\s+\d+h|\b(?:RESOURCE_EXHAUSTED|quota\s+exhausted|exhausted your capacity|zero\s+allowance|insufficient\s+quota|model\s+allowance)\b)/i.test(text);
  if (!isInvalidModel && !isQuotaExhausted) {
    return {
      matched: false,
      reason: null,
      availableModels: [],
      blockedModels: [],
      hydrogenXHighAvailable: false,
      hydrogenHighAvailable: false,
      claudeAvailable: false,
      preferredFallbackModel: null,
      suggestedTtlMs: DEFAULT_MODEL_GATE_TTL_MS
    };
  }
  let suggestedTtlMs = DEFAULT_MODEL_GATE_TTL_MS;
  const resetMatch = text.match(/resets\s+in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
  if (resetMatch && (resetMatch[1] || resetMatch[2] || resetMatch[3])) {
    const h = Number(resetMatch[1] || 0);
    const m = Number(resetMatch[2] || 0);
    const s = Number(resetMatch[3] || 0);
    const parsedMs = ((h * 3600) + (m * 60) + s) * 1000;
    if (parsedMs > 5000) suggestedTtlMs = Math.min(MAX_QUOTA_RESET_TTL_MS, parsedMs);
  }
  const availableModels = [];
  const availMatch = text.match(/Available models:\s*([\s\S]*)/i);
  if (availMatch && availMatch[1]) {
    for (const rawLine of availMatch[1].split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^(?:error|warning|[IWE]\d{4}\b)/i.test(line)) break;
      const mapped = AGY_LABEL_TO_MODEL[line.toLowerCase()]
        || (/^(?:gemini|claude)-[a-z0-9.\-]+$/i.test(line) ? line.toLowerCase() : null);
      if (mapped && !availableModels.includes(mapped)) {
        availableModels.push(mapped);
      }
    }
  }
  const normAttempt = attemptedModel ? String(attemptedModel).trim().toLowerCase() : null;
  const blockedSet = new Set();
  if (isQuotaExhausted) {
    if (!normAttempt || normAttempt.startsWith('gemini-')) {
      const poolToGate = (normAttempt && normAttempt.startsWith('gemini-4-hydrogen'))
        ? ALL_GEMINI_AGY_MODELS
        : METERED_GEMINI_AGY_MODELS;
      for (const gm of poolToGate) blockedSet.add(gm);
    }
    if (normAttempt) blockedSet.add(normAttempt);
  } else if (availableModels.length > 0) {
    for (const prem of PREMIUM_AGY_MODELS) {
      if (!availableModels.includes(prem)) blockedSet.add(prem);
    }
    if (normAttempt && !availableModels.includes(normAttempt)) blockedSet.add(normAttempt);
  } else if (normAttempt) {
    blockedSet.add(normAttempt);
  }
  const hydrogenXHighAvailable = !blockedSet.has('gemini-4-hydrogen-xhigh') && (
    availableModels.length > 0 ? availableModels.includes('gemini-4-hydrogen-xhigh') : normAttempt !== 'gemini-4-hydrogen-xhigh'
  );
  const hydrogenHighAvailable = !blockedSet.has('gemini-4-hydrogen-high') && (
    availableModels.length > 0 ? availableModels.includes('gemini-4-hydrogen-high') : normAttempt !== 'gemini-4-hydrogen-high'
  );
  const claudeAvailable = !blockedSet.has('claude-sonnet-5-5-high') && (
    availableModels.length > 0 ? availableModels.includes('claude-sonnet-5-5-high') : normAttempt !== 'claude-sonnet-5-5-high'
  );
  const preferredFallbackModel = AGY_CROSS_POOL_FALLBACK_ORDER.find((m) => (
    !blockedSet.has(m) &&
    m !== normAttempt &&
    (availableModels.length === 0 || availableModels.includes(m))
  )) || null;
  return {
    matched: true,
    reason: isQuotaExhausted ? 'quota_exhausted' : 'catalog_model_gated',
    availableModels,
    blockedModels: [...blockedSet],
    hydrogenXHighAvailable,
    hydrogenHighAvailable,
    claudeAvailable,
    preferredFallbackModel,
    suggestedTtlMs
  };
}

export function recordUnavailableAgyModels(models = [], { ttlMs = DEFAULT_MODEL_GATE_TTL_MS, hydrogenXHighAvailable = true, preferredFallbackModel = null } = {}) {
  const expiresAt = Date.now() + Math.max(5000, Number(ttlMs) || DEFAULT_MODEL_GATE_TTL_MS);
  for (const m of (Array.isArray(models) ? models : [models])) {
    const slug = String(m || '').trim().toLowerCase();
    if (slug) unavailableAgyModels.set(slug, expiresAt);
  }
  if (preferredFallbackModel && typeof preferredFallbackModel === 'string') {
    cachedCapableAgyFallbackModel = preferredFallbackModel.trim().toLowerCase();
  } else {
    cachedCapableAgyFallbackModel = hydrogenXHighAvailable === false
      ? 'gemini-4-hydrogen-high'
      : 'gemini-4-hydrogen-xhigh';
  }
  return [...getUnavailableAgyModels()];
}

export function getUnavailableAgyModels(nowMs = Date.now()) {
  const active = new Set();
  for (const [slug, exp] of unavailableAgyModels.entries()) {
    if (exp > nowMs) active.add(slug);
    else unavailableAgyModels.delete(slug);
  }
  return active;
}

export function getHydrogenCapableFallbackModel() {
  const active = getUnavailableAgyModels();
  if (cachedCapableAgyFallbackModel && !active.has(cachedCapableAgyFallbackModel)) {
    return cachedCapableAgyFallbackModel;
  }
  for (const cand of AGY_CROSS_POOL_FALLBACK_ORDER) {
    if (!active.has(cand)) return cand;
  }
  return 'gemini-4-hydrogen-xhigh';
}

export function resetUnavailableAgyModels() {
  unavailableAgyModels.clear();
  cachedCapableAgyFallbackModel = 'gemini-4-hydrogen-xhigh';
}

export function resetAllStageHolds() {
  sessionStageHolds.clear();
  resetUnavailableAgyModels();
}

export function getStageHold(sessionKey = 'default') {
  const key = String(sessionKey || 'default').trim() || 'default';
  const rec = sessionStageHolds.get(key);
  if (!rec || rec.remainingTurns <= 0) {
    if (rec) sessionStageHolds.delete(key);
    return null;
  }
  return { ...rec };
}

export function setStageHold(sessionKey = 'default', { tier = 'agy-pro', remainingTurns = 2, reason = 'signal_capable' } = {}) {
  const key = String(sessionKey || 'default').trim() || 'default';
  const turns = Math.max(0, Math.min(10, Math.trunc(Number(remainingTurns) || 0)));
  if (turns <= 0) {
    sessionStageHolds.delete(key);
    return null;
  }
  if (!sessionStageHolds.has(key) && sessionStageHolds.size >= MAX_STAGE_HOLDS) {
    const oldest = sessionStageHolds.keys().next().value;
    if (oldest !== undefined) sessionStageHolds.delete(oldest);
  }
  const entry = { tier, remainingTurns: turns, reason: String(reason || '').slice(0, 120), updatedAt: Date.now() };
  sessionStageHolds.set(key, entry);
  return { ...entry };
}

export function clearStageHold(sessionKey = 'default') {
  const key = String(sessionKey || 'default').trim() || 'default';
  return sessionStageHolds.delete(key);
}

export function classifyTaskDomain({ prompt = '', files = [] } = {}) {
  const normFiles = Array.isArray(files) ? files.map((f) => String(f || '').toLowerCase()) : [];
  const text = `${normFiles.join(' ')} ${String(prompt || '').toLowerCase()}`;
  if (normFiles.some((f) => /\.(?:html?|css|scss|jsx|tsx|vue|svelte|svg|glb)$/i.test(f)) || /\b(?:ui|ux|css|layout|canvas|webgl|three\.js|responsive|button\s+contrast|dom)\b/.test(text)) {
    return 'ui';
  }
  if (normFiles.some((f) => /\.(?:rs|go|c|cpp|h|hpp|java|kt)$/i.test(f)) || /\b(?:deadlock|mutex|race\s+condition|crdt|lock-free|concurrency|cryptograph|ed25519|apk|androidmanifest)\b/.test(text)) {
    return 'systems';
  }
  if (normFiles.some((f) => /\.py$/i.test(f)) || /\b(?:pytest|blender|numpy|scipy|opencv|cv2|matplotlib|pytorch)\b/.test(text)) {
    return 'python';
  }
  if (normFiles.some((f) => /\.(?:mjs|cjs|js|ts)$/i.test(f)) || /\b(?:node\s+--test|esm|streamable-http|mcp)\b/.test(text)) {
    return 'node';
  }
  return 'general';
}

export function scoreStageRouterSignals({
  prompt = '',
  files = [],
  recentSignals = {},
  domain = 'general',
  domainStats = null
} = {}) {
  let raw = 0;
  const reasons = [];
  const fileCount = Array.isArray(files) ? files.length : 0;
  const failures = Number(recentSignals?.recentFailures || 0);
  const hasDiags = Boolean(recentSignals?.hasDiagnostics);
  const repeated = Boolean(recentSignals?.repeatedFailure);
  const timedOut = Boolean(recentSignals?.timedOut);
  const cleanProd = Boolean(recentSignals?.cleanProduction) && failures === 0 && !hasDiags && !repeated && !timedOut;

  if (cleanProd) {
    raw -= 0.58;
    reasons.push('clean_production_window');
  }
  if (fileCount > 0 && fileCount <= 2 && String(prompt || '').length < 900 && failures === 0 && !hasDiags && !repeated && !timedOut && !recentSignals?.escalatedFromPeer) {
    raw -= 0.22;
    reasons.push('bounded_file_scope');
  }
  const flashDomain = domainStats?.[domain]?.['agy-flash'];
  if (flashDomain && flashDomain.attempts >= 3 && flashDomain.passRate >= 0.8 && failures === 0 && !repeated) {
    raw -= 0.15;
    reasons.push('empirical_efficient_mastery');
  }

  if (failures >= 1 || hasDiags) {
    raw += 0.62;
    reasons.push('recent_verification_failure');
  }
  if (repeated || timedOut || failures >= 2) {
    raw += 0.42;
    reasons.push('stall_or_repeated_failure');
  }
  if (recentSignals?.compactionMarker || recentSignals?.escalatedFromPeer) {
    raw += 0.56;
    reasons.push('handoff_or_compaction_escalation');
  }
  if (fileCount >= 6 || (domain === 'systems' && /\b(?:deadlock|mutex|race|crdt|lock-free|cryptograph|security\s+audit|byzantine)\b/i.test(prompt))) {
    raw += 0.55;
    reasons.push('high_structural_or_systems_complexity');
  }

  const score = Math.max(-1, Math.min(1, Number(raw.toFixed(4))));
  return { score, reasons };
}

function resolveUnavailableSet(unavailableModels) {
  if (unavailableModels === false) return new Set();
  const merged = getUnavailableAgyModels();
  if (unavailableModels && (Array.isArray(unavailableModels) || unavailableModels instanceof Set)) {
    for (const item of unavailableModels) {
      const slug = String(item || '').trim().toLowerCase();
      if (slug) merged.add(slug);
    }
  }
  return merged;
}

function resolveZeroAllowanceTier(selectedSpec, explicitModel, { unavailableSet, backendAvailability = {}, catalog, preferCodex = false } = {}) {
  const targetModel = explicitModel || selectedSpec?.model || null;
  if (!selectedSpec || selectedSpec.backend !== 'antigravity' || !targetModel || !unavailableSet?.size) {
    return { spec: selectedSpec, model: targetModel, zeroAllowanceFallback: null };
  }
  const normTarget = String(targetModel).trim().toLowerCase();
  if (!unavailableSet.has(normTarget)) {
    return { spec: selectedSpec, model: targetModel, zeroAllowanceFallback: null };
  }
  const prefHyd = getHydrogenCapableFallbackModel();
  const hydCandidate = !unavailableSet.has(prefHyd)
    ? prefHyd
    : AGY_CROSS_POOL_FALLBACK_ORDER.find((m) => !unavailableSet.has(m)) || null;
  const codexReady = backendAvailability.codex !== false && Boolean(catalog?.codex);
  const agyReady = backendAvailability.antigravity !== false && Boolean(hydCandidate);

  if (codexReady && (preferCodex || !agyReady)) {
    return {
      spec: catalog.codex,
      model: catalog.codex.model,
      zeroAllowanceFallback: {
        fromTier: selectedSpec.tier,
        fromModel: targetModel,
        toTier: catalog.codex.tier,
        toBackend: catalog.codex.backend,
        toModel: catalog.codex.model
      }
    };
  }
  if (agyReady) {
    const fallbackTierKey = /^claude-/i.test(hydCandidate)
      ? 'agy-claude'
      : (/^gemini-4-carbon/i.test(hydCandidate)
          ? 'agy-carbon'
          : (/^gemini-4-neon/i.test(hydCandidate) ? 'agy-neon' : 'agy-hydrogen'));
    const hydSpec = { ...(catalog[fallbackTierKey] || catalog['agy-hydrogen'] || selectedSpec), tier: fallbackTierKey, backend: 'antigravity', model: hydCandidate };
    return {
      spec: hydSpec,
      model: hydCandidate,
      zeroAllowanceFallback: {
        fromTier: selectedSpec.tier,
        fromModel: targetModel,
        toTier: hydSpec.tier,
        toBackend: hydSpec.backend,
        toModel: hydCandidate
      }
    };
  }
  return { spec: selectedSpec, model: targetModel, zeroAllowanceFallback: null };
}

function pickAvailableTier(desiredTier, catalog, backendAvailability = {}) {
  const isBackendReady = (b) => backendAvailability[b] !== false;
  const desired = catalog[desiredTier] || catalog['agy-flash'];
  if (isBackendReady(desired.backend)) {
    return { selected: desired, failoverFrom: null };
  }
  const fallbackOrder = desired.backend === 'antigravity'
    ? ['codex', 'dsh']
    : ['agy-pro', 'agy-flash', 'dsh'];
  for (const candKey of fallbackOrder) {
    const cand = catalog[candKey];
    if (cand && isBackendReady(cand.backend)) {
      return { selected: cand, failoverFrom: desired.tier };
    }
  }
  return { selected: desired, failoverFrom: null };
}

export function resolveSubagentTarget({
  requestedAgent = 'auto',
  explicitModel = null,
  prompt = '',
  files = [],
  sessionKey = 'default',
  picker = 'efficient_first',
  confidenceThreshold = 0.5,
  capableHoldTurns = 2,
  recentSignals = {},
  backendAvailability = { antigravity: true, codex: true, dsh: false },
  unavailableModels = undefined,
  statsSummary = null
} = {}) {
  const catalog = getSwitchyardTierCatalog();
  const domain = classifyTaskDomain({ prompt, files });
  const threshold = Math.max(0.05, Math.min(0.95, Number.isFinite(Number(confidenceThreshold)) ? Number(confidenceThreshold) : 0.5));
  const envDefaultHarness = String(process.env.DEFAULT_HARNESS || '').trim().toLowerCase();
  const rawReq = String(requestedAgent || 'auto').trim().toLowerCase();
  const normReq = (rawReq === 'auto' && envDefaultHarness && envDefaultHarness !== 'auto' && envDefaultHarness !== 'native')
    ? envDefaultHarness
    : rawReq;
  const unavailableSet = resolveUnavailableSet(unavailableModels);

  if (normReq !== 'auto') {
    const directKey = (normReq === 'antigravity' || normReq === 'agy') ? 'agy-flash' : (normReq === 'claude-code' ? 'claude' : normReq);
    const baseSpec = catalog[directKey];
    if (!baseSpec) throw new Error(`Unsupported subagent: ${requestedAgent}`);
    const preferCodex = baseSpec.tier === 'agy-claude' || Boolean(explicitModel && /^claude-/i.test(explicitModel));
    const gated = resolveZeroAllowanceTier(baseSpec, explicitModel, {
      unavailableSet,
      backendAvailability,
      catalog,
      preferCodex
    });
    const effSpec = gated.spec;
    const model = gated.model;
    return {
      requestedAgent,
      tier: !gated.zeroAllowanceFallback && explicitModel && effSpec.backend === 'antigravity' && /pro|argon/i.test(explicitModel) ? 'agy-pro' : effSpec.tier,
      backend: effSpec.backend,
      model,
      domain,
      score: 0,
      confidence: 1,
      decisionSource: 'explicit_target',
      reasons: gated.zeroAllowanceFallback ? ['caller_specified_agent', 'zero_allowance_model_fallback'] : ['caller_specified_agent'],
      holdActive: false,
      releasedHoldEarly: false,
      failoverFrom: gated.zeroAllowanceFallback ? baseSpec.tier : null,
      ...(gated.zeroAllowanceFallback ? { zeroAllowanceFallback: gated.zeroAllowanceFallback } : {})
    };
  }

  let releasedHoldEarly = false;
  if (recentSignals?.lastCleanPass === true && getStageHold(sessionKey)) {
    clearStageHold(sessionKey);
    releasedHoldEarly = true;
  }

  const existingHold = getStageHold(sessionKey);
  if (existingHold) {
    setStageHold(sessionKey, {
      tier: existingHold.tier,
      remainingTurns: existingHold.remainingTurns - 1,
      reason: existingHold.reason
    });
    const { selected, failoverFrom } = pickAvailableTier(existingHold.tier, catalog, backendAvailability);
    const gated = resolveZeroAllowanceTier(selected, explicitModel, {
      unavailableSet,
      backendAvailability,
      catalog,
      preferCodex: Boolean(domain === 'systems' || recentSignals?.repeatedFailure || recentSignals?.timedOut)
    });
    return {
      requestedAgent: 'auto',
      tier: gated.spec.tier,
      backend: gated.spec.backend,
      model: gated.model,
      domain,
      score: 1,
      confidence: 1,
      decisionSource: 'capable_hold',
      reasons: gated.zeroAllowanceFallback
        ? [existingHold.reason || 'active_capable_hold', 'zero_allowance_model_fallback']
        : [existingHold.reason || 'active_capable_hold'],
      holdActive: true,
      releasedHoldEarly,
      failoverFrom: failoverFrom || (gated.zeroAllowanceFallback ? selected.tier : null),
      ...(gated.zeroAllowanceFallback ? { zeroAllowanceFallback: gated.zeroAllowanceFallback } : {})
    };
  }

  const { score, reasons } = scoreStageRouterSignals({
    prompt,
    files,
    recentSignals,
    domain,
    domainStats: statsSummary?.byDomain || null
  });

  let desiredTier = picker === 'capable_first' ? 'agy-pro' : 'agy-flash';
  let decisionSource = 'fall_open_default';

  if (score >= threshold) {
    decisionSource = 'signal_capable';
    const codexStats = statsSummary?.byDomain?.[domain]?.codex;
    const proStats = statsSummary?.byDomain?.[domain]?.['agy-pro'];
    const codexEmpiricallyStronger = Boolean(
      codexStats && codexStats.attempts >= 2 &&
      (!proStats || codexStats.passRate >= (proStats.passRate || 0) + 0.15)
    );
    const preferCrossFamily = Boolean(
      recentSignals?.repeatedFailure ||
      recentSignals?.timedOut ||
      domain === 'systems' ||
      codexEmpiricallyStronger
    );
    desiredTier = preferCrossFamily && backendAvailability.codex !== false ? 'codex' : 'agy-pro';
    if (capableHoldTurns > 0) {
      setStageHold(sessionKey, {
        tier: desiredTier,
        remainingTurns: capableHoldTurns,
        reason: reasons[0] || 'signal_capable'
      });
    }
  } else if (score <= -threshold) {
    decisionSource = 'signal_efficient';
    desiredTier = 'agy-flash';
  }

  const { selected, failoverFrom } = pickAvailableTier(desiredTier, catalog, backendAvailability);
  const gated = resolveZeroAllowanceTier(selected, explicitModel, {
    unavailableSet,
    backendAvailability,
    catalog,
    preferCodex: Boolean(domain === 'systems' || recentSignals?.repeatedFailure || recentSignals?.timedOut)
  });
  const baseReasons = reasons.length ? reasons : ['default_picker_tier'];
  return {
    requestedAgent: 'auto',
    tier: gated.spec.tier,
    backend: gated.spec.backend,
    model: gated.model,
    domain,
    score,
    confidence: Number(Math.max(threshold, Math.abs(score)).toFixed(4)),
    decisionSource,
    reasons: gated.zeroAllowanceFallback ? [...baseReasons, 'zero_allowance_model_fallback'] : baseReasons,
    holdActive: score >= threshold && capableHoldTurns > 0,
    releasedHoldEarly,
    failoverFrom: failoverFrom || (gated.zeroAllowanceFallback ? selected.tier : null),
    ...(gated.zeroAllowanceFallback ? { zeroAllowanceFallback: gated.zeroAllowanceFallback } : {})
  };
}

export function nextEscalationTier(currentTier, {
  domain = 'general',
  backendAvailability = { antigravity: true, codex: true },
  unavailableModels = undefined,
  triedTiers = []
} = {}) {
  const catalog = getSwitchyardTierCatalog();
  const tried = new Set(Array.isArray(triedTiers) ? triedTiers : []);
  tried.add(currentTier);
  const unavailableSet = resolveUnavailableSet(unavailableModels);
  const isModelBlocked = (spec) => Boolean(
    spec?.backend === 'antigravity' && spec.model && unavailableSet.has(String(spec.model).toLowerCase())
  );

  let ladder;
  if (currentTier === 'agy-flash') {
    ladder = domain === 'systems' ? ['codex', 'agy-pro'] : ['agy-pro', 'codex'];
  } else if (currentTier === 'agy-hydrogen') {
    ladder = domain === 'systems' ? ['codex', 'agy-carbon', 'agy-neon'] : ['agy-neon', 'codex', 'agy-carbon'];
  } else if (currentTier === 'agy-neon') {
    ladder = ['codex', 'agy-carbon', 'agy-pro'];
  } else if (currentTier === 'agy-pro') {
    ladder = ['codex', 'agy-pro'];
  } else {
    ladder = ['agy-pro', 'codex'];
  }

  for (const candKey of ladder) {
    const spec = catalog[candKey];
    if (spec && !tried.has(candKey) && backendAvailability[spec.backend] !== false && !isModelBlocked(spec)) {
      return { tier: spec.tier, backend: spec.backend, model: spec.model, escalated: true };
    }
  }
  if (unavailableSet.size > 0 && backendAvailability.antigravity !== false) {
    const hydModel = getHydrogenCapableFallbackModel();
    if (!unavailableSet.has(hydModel)) {
      const fbTier = /^claude-/i.test(hydModel) ? 'agy-claude' : 'agy-hydrogen';
      if (!tried.has(`${fbTier}:${hydModel}`)) {
        return { tier: fbTier, backend: 'antigravity', model: hydModel, escalated: true };
      }
    }
  }
  for (const candKey of ladder) {
    const spec = catalog[candKey];
    if (spec && backendAvailability[spec.backend] !== false && !isModelBlocked(spec)) {
      return { tier: spec.tier, backend: spec.backend, model: spec.model, escalated: candKey !== currentTier };
    }
  }
  const cur = catalog[currentTier] || catalog['agy-pro'];
  return { tier: cur.tier, backend: cur.backend, model: cur.model, escalated: false };
}

export function selectAdversarialVerifierTier(workerTier = 'agy-flash', {
  domain = 'general',
  backendAvailability = { antigravity: true, codex: true },
  unavailableModels = undefined
} = {}) {
  const catalog = getSwitchyardTierCatalog();
  const normWorker = (workerTier === 'antigravity' || workerTier === 'agy') ? 'agy-flash' : String(workerTier || 'agy-flash').toLowerCase();
  const workerSpec = catalog[normWorker] || catalog['agy-flash'];
  const workerFamily = workerSpec.family || workerSpec.backend;
  const unavailableSet = resolveUnavailableSet(unavailableModels);
  const candidates = workerSpec.backend === 'codex'
    ? ['agy-carbon', 'agy-claude', 'agy-neon', 'agy-pro', 'agy-flash']
    : workerFamily === 'anthropic'
      ? ['codex', 'agy-carbon', 'agy-neon', 'agy-pro']
      : (domain === 'systems'
          ? ['codex', 'agy-claude', 'agy-carbon', 'agy-pro', 'agy-neon']
          : ['codex', 'agy-claude', 'agy-carbon', 'agy-neon', 'agy-pro']);

  for (const key of candidates) {
    const cand = catalog[key];
    if (!cand || backendAvailability[cand.backend] === false) continue;
    if (cand.backend === 'antigravity' && cand.model && unavailableSet.has(String(cand.model).toLowerCase())) continue;
    if (cand.tier !== workerSpec.tier && (!cand.model || cand.model !== workerSpec.model)) {
      const candFamily = cand.family || cand.backend;
      return {
        tier: cand.tier,
        backend: cand.backend,
        model: cand.model,
        crossModel: true,
        crossFamily: candFamily !== workerFamily,
        workerTier: workerSpec.tier
      };
    }
  }
  if (unavailableSet.size > 0 && backendAvailability.antigravity !== false) {
    const hydModel = getHydrogenCapableFallbackModel();
    if (!unavailableSet.has(hydModel)) {
      return {
        tier: 'agy-hydrogen',
        backend: 'antigravity',
        model: hydModel,
        crossModel: workerSpec.model !== hydModel,
        crossFamily: false,
        workerTier: workerSpec.tier
      };
    }
  }
  const fallback = catalog[workerSpec.tier === 'agy-pro' ? 'agy-carbon' : 'agy-pro'];
  return {
    tier: fallback.tier,
    backend: fallback.backend,
    model: fallback.model,
    crossModel: fallback.tier !== workerSpec.tier,
    crossFamily: false,
    workerTier: workerSpec.tier
  };
}

export function selectFixLoopTier(workerTier = 'agy-flash', round = 1, opts = {}) {
  const catalog = getSwitchyardTierCatalog();
  const r = Math.max(1, Math.trunc(Number(round) || 1));
  const normWorker = (workerTier === 'antigravity' || workerTier === 'agy') ? 'agy-flash' : String(workerTier || 'agy-flash').toLowerCase();
  const base = catalog[normWorker] || catalog['agy-flash'];
  if (r > 5) {
    return {
      round: r,
      breakerTripped: true,
      escalated: false,
      tier: null,
      backend: null,
      model: null,
      reason: 'fix_loop_cap_exceeded_5_rounds'
    };
  }
  if (r <= 3) {
    return {
      round: r,
      breakerTripped: false,
      escalated: false,
      tier: base.tier,
      backend: base.backend,
      model: base.model
    };
  }
  const esc = nextEscalationTier(base.tier, opts);
  return {
    round: r,
    breakerTripped: false,
    ...esc,
    escalated: true
  };
}

export function buildEscalationHandoffNote({
  fromTier,
  toTier,
  cycle = 2,
  failedFeedback = '',
  touchedFiles = [],
  suggestedFixes = []
} = {}) {
  const cleanFeedback = String(failedFeedback || '').trim().slice(0, 1400);
  const filesList = Array.isArray(touchedFiles) && touchedFiles.length ? touchedFiles.join(', ') : '(workspace root)';
  const fixLines = (Array.isArray(suggestedFixes) ? suggestedFixes : [])
    .slice(0, 2)
    .map((f) => `- [Fix Ledger] ${f.errorSignature}: ${f.solution}`);

  const lines = [
    '<SWITCHYARD_ESCALATION_HANDOFF>',
    `Cycle #${cycle} Escalation: ${fromTier} -> ${toTier}`,
    `Touched Shadow Files: ${filesList}`,
    cleanFeedback ? `Previous Verification Failure:\n${cleanFeedback}` : 'Previous tier did not satisfy verification gates.',
    ...(fixLines.length ? ['Matching Past Fixes:', ...fixLines] : []),
    'Escalation Directive: Diagnose the root cause of the verification failure above rather than repeating the previous implementation verbatim.',
    '</SWITCHYARD_ESCALATION_HANDOFF>'
  ];

  return {
    promptBlock: lines.join('\n'),
    handoffRecord: {
      fromTier,
      toTier,
      cycle,
      touchedFiles: Array.isArray(touchedFiles) ? touchedFiles.slice(0, 16) : [],
      stderrExcerpt: cleanFeedback.slice(0, 320),
      suggestedFixCount: fixLines.length,
      createdAt: new Date().toISOString()
    }
  };
}

function statsFilePath(root) {
  return path.join(path.resolve(root), '.agents', 'routing-stats.json');
}

function emptyNodeBucket() {
  return {
    revision: 0,
    updatedAt: null,
    totals: {
      requests: 0,
      passes: 0,
      firstTryEfficientAttempts: 0,
      firstTryEfficientPasses: 0,
      escalations: 0,
      crossModelRescues: 0,
      totalDurationMs: 0
    },
    byTier: {},
    byDomain: {}
  };
}

function emptyStatsDoc() {
  return {
    version: 1,
    updatedAt: null,
    nodes: {},
    recentDecisions: []
  };
}

export async function loadRoutingStats(root) {
  try {
    const raw = await fsp.readFile(statsFilePath(root), 'utf8');
    const parsed = JSON.parse(raw);
    return { ...emptyStatsDoc(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return emptyStatsDoc();
  }
}

export async function saveRoutingStats(root, doc) {
  const file = statsFilePath(root);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const next = {
    ...emptyStatsDoc(),
    ...doc,
    version: 1,
    updatedAt: new Date().toISOString(),
    recentDecisions: (doc.recentDecisions || []).slice(-30)
  };
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, file);
  return next;
}

export function mergeRoutingStats(localRaw, peerRaw) {
  const local = { ...emptyStatsDoc(), ...(localRaw && typeof localRaw === 'object' ? localRaw : {}) };
  const peer = { ...emptyStatsDoc(), ...(peerRaw && typeof peerRaw === 'object' ? peerRaw : {}) };
  const mergedNodes = { ...(local.nodes || {}) };
  for (const [nodeName, peerBucket] of Object.entries(peer.nodes || {})) {
    if (!peerBucket || typeof peerBucket !== 'object') continue;
    const localBucket = mergedNodes[nodeName];
    if (!localBucket || Number(peerBucket.revision || 0) > Number(localBucket.revision || 0) ||
        (Number(peerBucket.revision || 0) === Number(localBucket.revision || 0) && String(peerBucket.updatedAt || '') > String(localBucket.updatedAt || ''))) {
      mergedNodes[nodeName] = peerBucket;
    }
  }
  const decMap = new Map();
  for (const d of [...(local.recentDecisions || []), ...(peer.recentDecisions || [])]) {
    if (d && d.id) decMap.set(d.id, d);
  }
  const recentDecisions = [...decMap.values()]
    .sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
    .slice(-30);
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    nodes: mergedNodes,
    recentDecisions
  };
}

export function evaluateRoutingBaseline(totals, byTier) {
  const totalTasks = totals.requests || 0;
  const efficientAttempts = byTier['agy-flash']?.attempts || 0;
  const efficientShare = totalTasks > 0 ? Number((efficientAttempts / totalTasks).toFixed(3)) : 0;
  const firstTryEffRate = totals.firstTryEfficientAttempts > 0
    ? Number((totals.firstTryEfficientPasses / totals.firstTryEfficientAttempts).toFixed(3))
    : null;
  const overallSuccessRate = totalTasks > 0 ? Number((totals.passes / totalTasks).toFixed(3)) : null;
  const capableCallsSaved = totals.firstTryEfficientPasses || 0;
  return {
    totalRoutedTasks: totalTasks,
    overallSuccessRate,
    efficientOffloadShare: efficientShare,
    firstTryEfficientPassRate: firstTryEffRate,
    capableCallsSavedVsSingleCapableBaseline: capableCallsSaved,
    crossModelEscalationRescues: totals.crossModelRescues || 0,
    verdict: totalTasks === 0
      ? 'awaiting_traffic'
      : (overallSuccessRate >= 0.85 && capableCallsSaved > 0 ? 'outperforming_single_model_baseline' : 'collecting_calibration_samples')
  };
}

export function summarizeRoutingStats(docRaw) {
  const doc = { ...emptyStatsDoc(), ...(docRaw && typeof docRaw === 'object' ? docRaw : {}) };
  const totals = {
    requests: 0,
    passes: 0,
    firstTryEfficientAttempts: 0,
    firstTryEfficientPasses: 0,
    escalations: 0,
    crossModelRescues: 0,
    totalDurationMs: 0
  };
  const byTier = {};
  const byDomain = {};

  const addBucketStats = (dst, src) => {
    dst.attempts = (dst.attempts || 0) + (src.attempts || 0);
    dst.passes = (dst.passes || 0) + (src.passes || 0);
    dst.totalDurationMs = (dst.totalDurationMs || 0) + (src.totalDurationMs || 0);
    dst.passRate = dst.attempts > 0 ? Number((dst.passes / dst.attempts).toFixed(3)) : 0;
    dst.avgDurationMs = dst.attempts > 0 ? Math.round(dst.totalDurationMs / dst.attempts) : 0;
  };

  for (const nodeBucket of Object.values(doc.nodes || {})) {
    if (!nodeBucket || typeof nodeBucket !== 'object') continue;
    const nt = nodeBucket.totals || {};
    for (const k of Object.keys(totals)) totals[k] += Number(nt[k] || 0);
    for (const [tier, tStats] of Object.entries(nodeBucket.byTier || {})) {
      byTier[tier] = byTier[tier] || { attempts: 0, passes: 0, totalDurationMs: 0, passRate: 0, avgDurationMs: 0 };
      addBucketStats(byTier[tier], tStats);
    }
    for (const [dom, domTiers] of Object.entries(nodeBucket.byDomain || {})) {
      byDomain[dom] = byDomain[dom] || {};
      for (const [tier, dtStats] of Object.entries(domTiers || {})) {
        byDomain[dom][tier] = byDomain[dom][tier] || { attempts: 0, passes: 0, totalDurationMs: 0, passRate: 0, avgDurationMs: 0 };
        addBucketStats(byDomain[dom][tier], dtStats);
      }
    }
  }

  return {
    updatedAt: doc.updatedAt,
    activeNodes: Object.keys(doc.nodes || {}),
    totals,
    byTier,
    byDomain,
    baselineComparison: evaluateRoutingBaseline(totals, byTier),
    unavailableAgyModels: [...getUnavailableAgyModels()],
    recentDecisions: (doc.recentDecisions || []).slice(-10)
  };
}

export async function recordRoutingOutcome({
  root,
  node = null,
  tier = 'agy-flash',
  backend = 'antigravity',
  model = null,
  domain = 'general',
  decisionSource = 'explicit_target',
  score = 0,
  passed = true,
  escalated = false,
  startedOnEfficient = false,
  cyclesUsed = 1,
  durationMs = 0
} = {}) {
  const nodeKey = String(node || process.env.COMPUTERNAME || os.hostname() || 'local').slice(0, 32);
  const doc = await loadRoutingStats(root);
  doc.nodes = doc.nodes || {};
  const bucket = doc.nodes[nodeKey] || emptyNodeBucket();
  bucket.revision = (bucket.revision || 0) + 1;
  bucket.updatedAt = new Date().toISOString();

  const dur = Math.max(0, Math.round(Number(durationMs) || 0));
  bucket.totals.requests = (bucket.totals.requests || 0) + 1;
  if (passed) bucket.totals.passes = (bucket.totals.passes || 0) + 1;
  bucket.totals.totalDurationMs = (bucket.totals.totalDurationMs || 0) + dur;

  if (startedOnEfficient || (tier === 'agy-flash' && !escalated)) {
    bucket.totals.firstTryEfficientAttempts = (bucket.totals.firstTryEfficientAttempts || 0) + 1;
    if (passed && !escalated && cyclesUsed === 1) {
      bucket.totals.firstTryEfficientPasses = (bucket.totals.firstTryEfficientPasses || 0) + 1;
    }
  }
  if (escalated) {
    bucket.totals.escalations = (bucket.totals.escalations || 0) + 1;
    if (passed && cyclesUsed > 1) {
      bucket.totals.crossModelRescues = (bucket.totals.crossModelRescues || 0) + 1;
    }
  }

  bucket.byTier[tier] = bucket.byTier[tier] || { attempts: 0, passes: 0, totalDurationMs: 0 };
  bucket.byTier[tier].attempts += 1;
  if (passed) bucket.byTier[tier].passes += 1;
  bucket.byTier[tier].totalDurationMs += dur;

  bucket.byDomain[domain] = bucket.byDomain[domain] || {};
  bucket.byDomain[domain][tier] = bucket.byDomain[domain][tier] || { attempts: 0, passes: 0, totalDurationMs: 0 };
  bucket.byDomain[domain][tier].attempts += 1;
  if (passed) bucket.byDomain[domain][tier].passes += 1;
  bucket.byDomain[domain][tier].totalDurationMs += dur;

  doc.nodes[nodeKey] = bucket;
  doc.recentDecisions = [
    ...(doc.recentDecisions || []),
    {
      id: `rt-${randomUUID().slice(0, 10)}`,
      node: nodeKey,
      ts: bucket.updatedAt,
      tier,
      backend,
      ...(model ? { model } : {}),
      domain,
      decisionSource,
      score,
      passed: Boolean(passed),
      escalated: Boolean(escalated),
      cyclesUsed: Number(cyclesUsed) || 1,
      durationMs: dur
    }
  ].slice(-30);

  const saved = await saveRoutingStats(root, doc);
  return summarizeRoutingStats(saved);
}

export function createBridgeVgrCoordinator({
  getServerName,
  getHome,
  getRunner,
  getSubagentLauncher,
  getExecHeadless,
  subagentExecToken,
  jailedPath,
  suggestFixesForFailure,
  getBackendCircuitAvailability,
  dispatchSharedProgress,
  runSubagent
}) {
  const sessionExecSignals = new Map();
  const getSessionSignals = (sessKey = 'default') => {
    let s = sessionExecSignals.get(sessKey);
    if (!s) {
      if (sessionExecSignals.size >= 256) sessionExecSignals.delete(sessionExecSignals.keys().next().value);
      s = { recentOutcomes: [], recentErrors: [], compactionMarker: false, escalatedFromPeer: false, lastCleanPass: false, hasDiagnostics: false, timedOut: false };
      sessionExecSignals.set(sessKey, s);
    }
    const recentFailures = s.recentOutcomes.filter((ok) => !ok).length;
    const cleanProduction = s.recentOutcomes.length >= 2 && recentFailures === 0;
    const repeatedFailure = s.recentErrors.length >= 2 && s.recentErrors.at(-1) === s.recentErrors.at(-2);
    return {
      recentFailures,
      cleanProduction,
      repeatedFailure,
      hasDiagnostics: Boolean(s.hasDiagnostics),
      timedOut: Boolean(s.timedOut),
      compactionMarker: Boolean(s.compactionMarker),
      escalatedFromPeer: Boolean(s.escalatedFromPeer),
      lastCleanPass: Boolean(s.lastCleanPass)
    };
  };
  const recordSessionSignal = (sessKey = 'default', { ok = true, errSig = '', hasDiagnostics = false, timedOut = false, cleanTestPass = false } = {}) => {
    const s = sessionExecSignals.get(sessKey) || { recentOutcomes: [], recentErrors: [], compactionMarker: false, escalatedFromPeer: false, lastCleanPass: false, hasDiagnostics: false, timedOut: false };
    s.recentOutcomes = [...s.recentOutcomes, Boolean(ok)].slice(-3);
    if (!ok && errSig) {
      s.recentErrors = [...s.recentErrors, String(errSig).slice(0, 120)].slice(-3);
    } else if (ok) {
      s.recentErrors = [];
    }
    s.hasDiagnostics = Boolean(!ok && hasDiagnostics);
    s.timedOut = Boolean(!ok && timedOut);
    s.lastCleanPass = Boolean(ok && cleanTestPass);
    if (ok && cleanTestPass) { s.compactionMarker = false; s.escalatedFromPeer = false; }
    sessionExecSignals.set(sessKey, s);
  };
  const createSwitchyardVgrContext = async ({
    callRoot,
    workspaceName,
    callId,
    sessionKey: sessKey = 'default',
    requestedAgent = 'auto',
    explicitModel = null,
    routingCfg = null,
    escalateOnFailure = undefined,
    spec = '',
    initialFiles = [],
    skills = [],
    extraArgs = undefined,
    cwd = undefined,
    timeoutMs = 180000,
    syncWaitMs = 120000,
    memoryBrief: taskBrief = null,
    signal: abortSignal
  }) => {
    const statsSummary = summarizeRoutingStats(await loadRoutingStats(callRoot));
    const initialDecision = resolveSubagentTarget({
      requestedAgent,
      explicitModel,
      prompt: spec,
      files: initialFiles,
      sessionKey: sessKey,
      picker: routingCfg?.picker || 'efficient_first',
      confidenceThreshold: routingCfg?.confidenceThreshold ?? 0.5,
      capableHoldTurns: routingCfg?.capableHoldTurns ?? 2,
      recentSignals: getSessionSignals(sessKey),
      backendAvailability: getBackendCircuitAvailability(false),
      statsSummary
    });
    const allowEscalation = escalateOnFailure !== undefined
      ? Boolean(escalateOnFailure)
      : (String(requestedAgent || 'auto').toLowerCase() === 'auto');
    let activeTier = initialDecision.tier;
    let activeBackend = initialDecision.backend;
    let activeModel = explicitModel || initialDecision.model;
    const triedTiers = [activeTier];
    const handoffs = [];
    const startedAtMs = Date.now();
    const serverName = getServerName();
    const subagentLauncher = getSubagentLauncher();
    const workerRunner = async ({ cycle, shadowDir, spec: taskSpec, feedback, touchedFiles }) => {
      let handoffPromptBlock = null;
      let handoffRecord = null;
      let escalatedFrom = null;
      const targetFiles = touchedFiles.length ? touchedFiles : initialFiles;
      if (cycle > 1 && feedback) {
        const suggestedFixes = await suggestFixesForFailure({ stderr: feedback, root: callRoot, limit: 2 }).catch(() => []);
        if (allowEscalation) {
          const nextSpec = nextEscalationTier(activeTier, {
            domain: initialDecision.domain,
            backendAvailability: getBackendCircuitAvailability(false),
            triedTiers
          });
          if (nextSpec.escalated && nextSpec.tier !== activeTier) {
            escalatedFrom = activeTier;
            activeTier = nextSpec.tier;
            activeBackend = nextSpec.backend;
            activeModel = nextSpec.model;
            triedTiers.push(activeTier);
          }
        }
        const built = buildEscalationHandoffNote({
          fromTier: escalatedFrom || activeTier,
          toTier: activeTier,
          cycle,
          failedFeedback: feedback,
          touchedFiles: targetFiles,
          suggestedFixes
        });
        handoffPromptBlock = built.promptBlock;
        handoffRecord = built.handoffRecord;
        handoffs.push(handoffRecord);
        if (escalatedFrom) {
          await dispatchSharedProgress({
            root: callRoot,
            jailedPath,
            action: 'handoff',
            payload: {
              actor: `switchyard-${escalatedFrom}`,
              to: activeTier,
              node: serverName,
              summary: `Cycle #${cycle} VGR escalation ${escalatedFrom} -> ${activeTier}`,
              nextStep: `Resolve verification failure in ${targetFiles.slice(0, 4).join(', ') || 'shadow worktree'}`
            }
          }).catch(() => {});
        }
      }
      const subOut = await runSubagent({
        root: shadowDir,
        agent: activeTier,
        model: activeModel,
        escalationHandoff: handoffPromptBlock,
        recordStats: false,
        prompt: taskSpec,
        files: targetFiles,
        skills,
        extraArgs,
        cwd,
        workspace: workspaceName,
        timeoutMs,
        syncWaitMs,
        background: false,
        memoryBrief: taskBrief,
        jailedPath: async (r, p) => path.resolve(r, p || '.'),
        dshHome: getHome(),
        dshRunner: getRunner(),
        approve: async () => true,
        launchHeadless: subagentLauncher
          ? (execArgs, ctx, sig) => subagentLauncher({ ...execArgs, cwd: shadowDir }, { ...ctx, root: shadowDir }, sig)
          : (execArgs, ctx, sig) => getExecHeadless()({ ...execArgs, cwd: shadowDir }, { ...ctx, root: shadowDir }, sig, async () => {}, { skipApproval: true, capabilityToken: subagentExecToken }),
        context: { root: shadowDir, workspace: workspaceName, callId, sessionId: sessKey, tool: 'coding_task' },
        signal: abortSignal
      });
      activeBackend = subOut.backend || activeBackend;
      if (subOut.zeroAllowanceFallback) {
        activeTier = subOut.agent || activeTier;
        activeModel = subOut.model ?? null;
        if (!triedTiers.includes(activeTier)) triedTiers.push(activeTier);
      }
      return {
        exitCode: subOut.exitCode,
        touchedFiles: targetFiles,
        tier: activeTier,
        backend: activeBackend,
        model: activeModel,
        ...(escalatedFrom ? { escalatedFrom, handoff: handoffRecord } : {})
      };
    };
    const finalizeVgrOutcome = async (ctOut) => {
      const didEscalate = handoffs.some((h) => h.fromTier !== h.toTier);
      const updatedStats = await recordRoutingOutcome({
        root: callRoot,
        node: serverName,
        tier: activeTier,
        backend: activeBackend,
        model: activeModel,
        domain: initialDecision.domain,
        decisionSource: initialDecision.decisionSource,
        score: initialDecision.score,
        passed: Boolean(ctOut.ok),
        escalated: didEscalate,
        startedOnEfficient: initialDecision.tier === 'agy-flash',
        cyclesUsed: ctOut.cyclesUsed || 1,
        durationMs: Date.now() - startedAtMs
      }).catch(() => null);
      recordSessionSignal(sessKey, {
        ok: Boolean(ctOut.ok),
        errSig: ctOut.ok ? '' : String(ctOut.testReceipt?.stderrTail || ctOut.reason || ''),
        hasDiagnostics: Boolean(ctOut.diagnostics?.length),
        cleanTestPass: Boolean(ctOut.ok)
      });
      return {
        initialDecision,
        finalTier: activeTier,
        finalBackend: activeBackend,
        finalModel: activeModel,
        escalated: didEscalate,
        handoffs,
        ...(updatedStats ? { baselineComparison: updatedStats.baselineComparison } : {})
      };
    };
    return { initialDecision, workerRunner, finalizeVgrOutcome };
  };
  return { sessionExecSignals, getSessionSignals, recordSessionSignal, createSwitchyardVgrContext };
}
