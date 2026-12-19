import fsSync, { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { redactor } from '../security/redact.mjs';
import { classifyInstinctDomain, extractLedgerInstinctAtoms } from './fix-ledger.mjs';
import {
  isObservationOnlyRecovery,
  isCausalRecoveryPair,
  scrubSpuriousEnvFacts,
  selectRelevantMicroskills
} from './self-evolution.mjs';

const redactEconomizerText = redactor();

export const ECONOMIZER_VERSION = '7.1.0';

export const LEGACY_CLOUD_FOOTER =
  'CONTINUOUS AUTONOMOUS EXECUTION: Complete the entire task continuously via batch_action and read_files without stopping to ask to proceed (only ask for critical irreversible decisions). VISUAL FINAL GATE: Evaluate UI/photo/design outputs as images via visual_eval + read_file (>=92/100 commercial grade) before user delivery. INLINE MEDIA: Write [LOCAL_MEDIA:image|<path>?ws=<ws>] or [LOCAL_MEDIA:video|<path>?ws=<ws>] on its own plain line (never backticks, ![alt](path), or raw URLs). REVERSE-CONTACT CONTRACT: Report progress via task_follow_up; preserve structure and #fff/#000 buttons.';

export const COMPACT_PRIMARY_CLOUD_FOOTER =
  'CONTINUOUS AUTONOMOUS EXECUTION: Execute end-to-end via batch_action and read_files without asking to proceed. VISUAL FINAL GATE: Verify UI/design/photo outputs via visual_eval + read_file (>=92/100, #fff/#000 buttons). INLINE MEDIA: Emit bare [LOCAL_MEDIA:image|<path>?ws=<ws>] (&hq=1 or &full=1 for 4K/lossless), [LOCAL_MEDIA:compare|<a>|<b>?ws=<ws>], or [LOCAL_MEDIA:model|<glb>?ws=<ws>] on its own line.';

export const PRIMARY_FOOTER_TOOLS = new Set([
  'batch_action',
  'read_file',
  'read_files',
  'workspace_bootstrap'
]);

export const PROTECTED_CORE_TOOLS = new Set([
  'batch_action',
  'read_file',
  'read_files',
  'write_file',
  'dsh_exec',
  'dsh_ptc',
  'lsp',
  'computer_mcp_xerj',
  'computer_mcp_verify',
  'computer_mcp_mesh',
  'workspace_bootstrap',
  'select_workspace',
  'list_workspaces',
  'harness_skills',
  'subagent_exec',
  'smartdocs_manuscript',
  'verify_artifact',
  'media_vision',
  'native_job_status',
  'native_job_cancel',
  'task_plan',
  'task_checkpoint',
  'task_follow_up',
  'memory_record',
  'code_search',
  'code_def',
  'file_outline',
  'list_dir',
  'activity_stream'
]);

export const DEFAULT_ECONOMIZER_CONFIG = Object.freeze({
  microskillsConfirmSessions: 3,   // k = 3 distinct sessions to promote envfact
  microskillsContradictDrop: 2,    // drop active envfact when contradicted in >= 2 sessions
  microskillsMaxChars: 800,
  toolpruneEvidencePrompts: 10,    // p = 10 prompts before proposing tool prune
  toolpruneMinSessions: 2,         // m = 2 distinct sessions before proposing tool prune
  toolpruneSessionWindow: 5,       // s = 5 recent sessions evaluated
  toolpruneQuietMinutes: 60,       // q = 60 idle minutes before activating proposed deny-list
  loopguardMinSamples: 5,          // e = 5 clean turns to establish median turn envelope
  loopguardBackstopMult: 2.5,      // b = 2.5x clean turn envelope backstop
  loopguardMaxNudges: 1,           // r = 1 non-destructive redirect per turn
  turnIdleResetMs: 5 * 60 * 1000,  // 5 min idle gap separates prompt turns
  instinctMinConfidence: 0.70,     // minimum cluster confidence [0.30..0.95] to evolve into skill shard
  instinctMinClusterSize: 2,       // minimum corroborated instinct atoms per domain cluster
  instinctShardMaxBytes: 1950      // strict <2 KB cap for progressive mcp://skills/... shards
});

import { DEFAULT_SKILL_CHAINS } from '../mesh/smart-planner-catalog.mjs';
export { DEFAULT_SKILL_CHAINS };

function sha12(input) {
  return createHash('sha256').update(String(input)).digest('hex').slice(0, 12);
}

export function sanitizeExternalPromptText(raw) {
  return String(raw ?? '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\[LOCAL_MEDIA:/gi, '[UNTRUSTED_MEDIA_REF:')
    .replace(/FOLLOW_UP_REQUIRED/g, 'UNTRUSTED_FOLLOW_UP_REF')
    .replace(/\r\n/g, '\n');
}

const BLOCKED_LOCAL_INTERNAL_PORTS = new Set(['8787', '8788', '8798', '8808', '11435', '11436']);

export function validateExternalMcpEndpoint(endpointUrl, { allowExplicitLoopback = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(endpointUrl || ''));
  } catch {
    throw Error('Invalid prompts_chat MCP endpoint URL');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (parsed.username || parsed.password) {
    throw Error('Credentials in prompts_chat endpoint URL are forbidden');
  }
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (isLoopback) {
    if (!allowExplicitLoopback) {
      throw Error('Loopback prompts_chat endpoint denied unless explicitly configured via PROMPTS_CHAT_MCP_URL');
    }
    const portStr = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    if (BLOCKED_LOCAL_INTERNAL_PORTS.has(portStr)) {
      throw Error(`Loopback port ${portStr} is reserved for internal MCP/Notary services and denied for prompts_chat`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw Error('Unsupported protocol for loopback prompts_chat endpoint');
    }
    return parsed.toString();
  }
  if (parsed.protocol !== 'https:') {
    throw Error('External prompts_chat MCP endpoint must use HTTPS');
  }
  if (
    host === '0.0.0.0' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^172\.(?:1[6-9]|2\d|3[01])\./.test(host) ||
    /^(?:fc|fd|fe80:)/i.test(host)
  ) {
    throw Error(`Private, link-local, or metadata host "${host}" denied for prompts_chat federation`);
  }
  return parsed.toString();
}

export function compactToolDescription(description, toolName = '') {
  const clean = String(description ?? '').trim();
  const base = clean.length > 300 ? clean.slice(0, 300) + '…' : clean;
  if (PRIMARY_FOOTER_TOOLS.has(toolName)) {
    return `${base}\n\n${COMPACT_PRIMARY_CLOUD_FOOTER}`;
  }
  return base;
}

export function stripEconomizerCloudFooter(description) {
  return String(description ?? '')
    .split('\n\nCONTINUOUS AUTONOMOUS EXECUTION:')[0]
    .split('\n\nTOOL BUDGET AWARENESS:')[0]
    .trim();
}

export function estimateSchemaFootprint(tools = []) {
  let totalChars = 0;
  let descriptionChars = 0;
  let inputSchemaChars = 0;
  for (const t of Array.isArray(tools) ? tools : []) {
    const dLen = String(t?.description ?? '').length;
    const sLen = JSON.stringify(t?.inputSchema ?? {}).length;
    const fullLen = JSON.stringify(t).length;
    descriptionChars += dLen;
    inputSchemaChars += sLen;
    totalChars += fullLen;
  }
  return {
    toolCount: Array.isArray(tools) ? tools.length : 0,
    totalChars,
    descriptionChars,
    inputSchemaChars,
    estimatedTokens: Math.ceil(totalChars / 4)
  };
}

export function compareLegacyVsDietFootprint(dietTools = []) {
  const diet = estimateSchemaFootprint(dietTools);
  const simulatedLegacy = (Array.isArray(dietTools) ? dietTools : []).map((t) => {
    const stripped = stripEconomizerCloudFooter(t?.description ?? '');
    const budgetTail = String(t?.description ?? '').includes('TOOL BUDGET AWARENESS:')
      ? '\n\n' + String(t.description).split('\n\nTOOL BUDGET AWARENESS:')[1]
      : '';
    return {
      ...t,
      description: `${stripped}\n\n${LEGACY_CLOUD_FOOTER}${budgetTail}`
    };
  });
  const legacy = estimateSchemaFootprint(simulatedLegacy);
  const savedChars = Math.max(0, legacy.totalChars - diet.totalChars);
  const savedTokens = Math.max(0, legacy.estimatedTokens - diet.estimatedTokens);
  const savedPercent = legacy.totalChars > 0
    ? Number(((savedChars / legacy.totalChars) * 100).toFixed(1))
    : 0;
  return {
    legacy,
    diet,
    savedChars,
    savedTokens,
    savedPercent
  };
}

function splitFrontmatterAndBody(markdownText) {
  const normalized = String(markdownText ?? '');
  const fmMatch = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!fmMatch) return { frontmatter: '', body: normalized };
  return { frontmatter: fmMatch[1], body: fmMatch[2] };
}

function parseFrontmatterList(frontmatter, key) {
  if (!frontmatter) return [];
  const inlineMatch = frontmatter.match(new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, 'm'));
  if (inlineMatch) {
    return inlineMatch[1]
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  }
  const blockMatch = frontmatter.match(new RegExp(`^${key}:\\s*\\r?\\n((?:\\s+-\\s+.+\\r?\\n?)+)`, 'm'));
  if (blockMatch) {
    return blockMatch[1]
      .split(/\r?\n/)
      .map((l) => l.replace(/^\s*-\s*/, '').trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  }
  return [];
}

function maskFencedCodeBlocks(text) {
  const blocks = [];
  const masked = String(text ?? '').replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, (m) => {
    const idx = blocks.length;
    blocks.push(m);
    return `@@MCP_CODE_FENCE_${idx}@@`;
  });
  return {
    masked,
    restore(str) {
      return String(str).replace(/@@MCP_CODE_FENCE_(\d+)@@/g, (_, idx) => blocks[Number(idx)] ?? '');
    }
  };
}

export function extractPromptVariables(markdownText) {
  const { frontmatter, body } = splitFrontmatterAndBody(markdownText);
  const chainsTo = parseFrontmatterList(frontmatter, 'chains_to');
  const declaredVars = parseFrontmatterList(frontmatter, 'variables');
  const { masked } = maskFencedCodeBlocks(body);

  const varMap = new Map();
  for (const rawDecl of declaredVars) {
    const colon = rawDecl.indexOf(':');
    const rawName = (colon >= 0 ? rawDecl.slice(0, colon) : rawDecl).trim();
    const defVal = colon >= 0 ? rawDecl.slice(colon + 1).trim() : undefined;
    if (/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/.test(rawName) && rawName !== 'task') {
      varMap.set(rawName, {
        name: rawName,
        defaultValue: defVal,
        required: defVal === undefined
      });
    }
  }

  const varRegex = /\$\{([a-zA-Z_][a-zA-Z0-9_]{1,39})(?::([^}\r\n]{0,160}))?\}/g;
  let match;
  while ((match = varRegex.exec(masked)) !== null) {
    const varName = match[1];
    const defVal = match[2] !== undefined ? match[2].trim() : undefined;
    if (varName === 'task') continue;
    // Skip uppercase environment-like tokens unless they carry a default value
    if (/^[A-Z0-9_]+$/.test(varName) && defVal === undefined) continue;
    if (!varMap.has(varName)) {
      varMap.set(varName, {
        name: varName,
        defaultValue: defVal,
        required: defVal === undefined
      });
    } else if (defVal !== undefined && varMap.get(varName).defaultValue === undefined) {
      varMap.set(varName, {
        name: varName,
        defaultValue: defVal,
        required: false
      });
    }
  }

  const promptArguments = [
    {
      name: 'task',
      description: 'Optional task or target file context to apply this skill to',
      required: false
    },
    ...[...varMap.values()].map((v) => ({
      name: v.name,
      description: v.defaultValue !== undefined
        ? `Template parameter \${${v.name}} (default: "${v.defaultValue}")`
        : `Required template parameter \${${v.name}}`,
      required: v.required
    }))
  ];

  return {
    arguments: promptArguments,
    variables: [...varMap.values()],
    chainsTo
  };
}

export function substitutePromptVariables(markdownText, argsObj = {}) {
  const safeArgs = argsObj && typeof argsObj === 'object' ? argsObj : {};
  const { frontmatter, body } = splitFrontmatterAndBody(markdownText);
  const { masked, restore } = maskFencedCodeBlocks(body);
  let explicitTaskInterpolated = false;

  const interpolatedMasked = masked.replace(
    /\$\{([a-zA-Z_][a-zA-Z0-9_]{0,39})(?::([^}\r\n]{0,160}))?\}/g,
    (full, varName, defVal) => {
      if (varName === 'task' && safeArgs.task !== undefined) {
        explicitTaskInterpolated = true;
        return String(safeArgs.task).slice(0, 4000);
      }
      if (!varName.startsWith('__') && varName !== 'constructor' && varName !== 'prototype' && Object.hasOwn(safeArgs, varName) && safeArgs[varName] !== undefined && safeArgs[varName] !== null) {
        return String(safeArgs[varName]).slice(0, 2000);
      }
      if (defVal !== undefined) {
        return defVal;
      }
      return full;
    }
  );

  const restoredBody = restore(interpolatedMasked);
  const rebuilt = frontmatter ? `---\n${frontmatter}\n---\n${restoredBody}` : restoredBody;
  const taskSuffix = safeArgs.task && !explicitTaskInterpolated
    ? `\n\n---\nAPPLY THIS SKILL TO TASK:\n${String(safeArgs.task).slice(0, 4000)}`
    : '';
  return rebuilt.slice(0, 24000) + taskSuffix;
}

export function resolveSkillChains({ discoveredSkills = [], skill = '' } = {}) {
  const byName = new Map();
  for (const item of Array.isArray(discoveredSkills) ? discoveredSkills : []) {
    const key = String(item.folder || item.name || '').toLowerCase();
    if (key && !byName.has(key)) byName.set(key, item);
    const nameKey = String(item.name || '').toLowerCase();
    if (nameKey && !byName.has(nameKey)) byName.set(nameKey, item);
  }

  const buildChainEntry = (baseKey) => {
    const found = byName.get(baseKey);
    const preset = DEFAULT_SKILL_CHAINS[baseKey] || null;
    const fmChains = Array.isArray(found?.chainsTo) ? found.chainsTo : [];
    const mergedTargets = [...new Set([...fmChains, ...(preset?.chainsTo ?? [])])];
    if (!mergedTargets.length && !found) return null;
    const stages = [baseKey, ...mergedTargets].map((stageName, idx) => {
      const cleanStage = String(stageName).trim().toLowerCase();
      const stageSkill = byName.get(cleanStage);
      return {
        step: idx + 1,
        skill: cleanStage,
        installed: Boolean(stageSkill),
        harness: stageSkill?.harness ?? null,
        resourceUri: `mcp://skills/${encodeURIComponent(cleanStage)}`,
        description: stageSkill?.description ?? DEFAULT_SKILL_CHAINS[cleanStage]?.stageRole ?? 'Companion workflow stage'
      };
    });
    return {
      skill: baseKey,
      installed: Boolean(found),
      stageRole: preset?.stageRole ?? found?.description ?? `Declarative skill handoff pipeline for ${baseKey}`,
      chainsTo: mergedTargets,
      stages
    };
  };

  if (typeof skill === 'string' && skill.trim()) {
    const clean = skill.trim().toLowerCase().replace(/^[a-z0-9_-]+:/, '');
    const single = buildChainEntry(clean);
    if (!single) {
      throw Error(`Skill chain "${skill}" not found in local skill stores or default DAG registry`);
    }
    return { action: 'chains', skill: clean, chain: single };
  }

  const allKeys = new Set([
    ...Object.keys(DEFAULT_SKILL_CHAINS),
    ...[...byName.values()].filter((s) => Array.isArray(s.chainsTo) && s.chainsTo.length > 0).map((s) => String(s.folder || s.name).toLowerCase())
  ]);
  const chains = [...allKeys].map(buildChainEntry).filter(Boolean);
  return {
    action: 'chains',
    totalChains: chains.length,
    chains
  };
}

function parseSseOrJsonPayload(rawBody) {
  const trimmed = String(rawBody ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(dataLines[i]);
    } catch {}
  }
  throw Error('Unable to parse prompts.chat MCP response payload');
}

export async function federatePromptsChat({
  subAction = 'search_prompts',
  query = '',
  promptId = '',
  variables = {},
  limit = 8,
  endpointUrl = process.env.PROMPTS_CHAT_MCP_URL || 'https://prompts.chat/api/mcp',
  apiKey = process.env.PROMPTS_API_KEY || '',
  timeoutMs = 8000,
  fetchImpl = globalThis.fetch
} = {}) {
  const allowedTools = new Set(['search_prompts', 'get_prompt', 'search_skills', 'get_skill']);
  if (!allowedTools.has(subAction)) {
    throw Error(`Unsupported read-only prompts_chat tool "${subAction}". Allowed: ${[...allowedTools].join(', ')}`);
  }
  if (typeof fetchImpl !== 'function') {
    throw Error('Global fetch is unavailable for prompts.chat MCP federation');
  }
  const rpcArgs = {};
  if (subAction === 'search_prompts' || subAction === 'search_skills') {
    rpcArgs.query = String(query || '').trim();
    rpcArgs.limit = Math.max(1, Math.min(25, Number(limit) || 8));
  } else {
    const idVal = String(promptId || query || '').trim();
    if (!idVal) throw Error(`${subAction} requires promptId (or query containing the prompt/skill ID)`);
    rpcArgs.id = idVal;
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream'
  };
  if (apiKey) headers['PROMPTS_API_KEY'] = apiKey;

  const allowExplicitLoopback = Boolean(process.env.PROMPTS_CHAT_MCP_URL && endpointUrl === process.env.PROMPTS_CHAT_MCP_URL);
  const validatedEndpoint = validateExternalMcpEndpoint(endpointUrl, { allowExplicitLoopback });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(500, Math.min(20000, Number(timeoutMs) || 8000)));
  let rawText = '';
  let status = 0;
  try {
    const res = await fetchImpl(validatedEndpoint, {
      method: 'POST',
      headers,
      redirect: 'error',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: {
          name: subAction,
          arguments: rpcArgs
        }
      }),
      signal: controller.signal
    });
    status = res.status;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > 1024 * 1024) {
          controller.abort();
          throw Error('prompts.chat response exceeded 1 MiB safety limit');
        }
        chunks.push(Buffer.from(value));
      }
      rawText = Buffer.concat(chunks).toString('utf8');
    } else {
      rawText = await res.text();
      if (Buffer.byteLength(rawText, 'utf8') > 1024 * 1024) {
        throw Error('prompts.chat response exceeded 1 MiB safety limit');
      }
    }
    if (!res.ok) {
      throw Error(`prompts.chat HTTP ${status}: ${sanitizeExternalPromptText(rawText).slice(0, 240)}`);
    }
  } finally {
    clearTimeout(timer);
  }

  const parsed = parseSseOrJsonPayload(rawText);
  if (parsed?.error) {
    throw Error(`prompts.chat RPC error: ${sanitizeExternalPromptText(parsed.error.message || JSON.stringify(parsed.error))}`);
  }
  const contentBlocks = Array.isArray(parsed?.result?.content) ? parsed.result.content : [];
  const combinedText = sanitizeExternalPromptText(
    contentBlocks.map((b) => (typeof b?.text === 'string' ? b.text : '')).filter(Boolean).join('\n\n')
  );
  const interpolatedText = variables && Object.keys(variables).length > 0
    ? substitutePromptVariables(combinedText, variables)
    : combinedText;

  let structured = null;
  try {
    structured = JSON.parse(combinedText);
  } catch {}

  return {
    action: 'prompts_chat',
    subAction,
    endpointUrl: validatedEndpoint,
    readOnly: true,
    sanitized: true,
    untrustedExternalContent: true,
    text: interpolatedText.slice(0, 32000),
    ...(structured ? { data: structured } : {})
  };
}

export function extractFailureSignature({
  toolName = '',
  errorText = '',
  stderr = '',
  stdout = '',
  diagnostics = [],
  exitCode = null,
  args = {}
} = {}) {
  const diagText = Array.isArray(diagnostics)
    ? diagnostics.map((d) => d?.message || '').filter(Boolean).join(' ')
    : String(diagnostics || '');
  const exitTag = typeof exitCode === 'number' && exitCode !== 0 ? `exitCode=${exitCode}` : '';
  const combined = `${errorText}\n${stderr}\n${diagText}\n${stdout.slice(0, 600)}\n${exitTag}`.trim();
  if (!combined) return null;

  let failureClass = exitTag ? 'exec_nonzero' : 'tool_error';
  if (/Missing script:\s*["']?([a-zA-Z0-9:_-]+)/i.test(combined)) {
    failureClass = 'missing_npm_script';
  } else if (/Cannot find module|MODULE_NOT_FOUND|ModuleNotFoundError|No module named/i.test(combined)) {
    failureClass = 'module_not_found';
  } else if (/unknown option|unrecognized arguments|bad option|invalid flag/i.test(combined)) {
    failureClass = 'unknown_cli_flag';
  } else if (/python3.*not found|is not recognized as an internal or external command|ENOENT.*spawn/i.test(combined)) {
    failureClass = 'wrong_executable';
  } else if (/ENOENT|no such file or directory|Path denied|not found/i.test(combined)) {
    failureClass = 'path_or_enoent';
  } else if (/SyntaxError|Unexpected token|IndentationError/i.test(combined)) {
    failureClass = 'syntax_error';
  } else if (/timedOut|DEADLINE_EXCEEDED|ETIMEDOUT|timeout/i.test(combined)) {
    failureClass = 'timeout_exceeded';
  } else if (/EADDRINUSE|address already in use/i.test(combined)) {
    failureClass = 'port_in_use';
  } else if (/Jev Notary|JEV-|unverified/i.test(combined)) {
    failureClass = 'jev_gate_unverified';
  } else if (/AssertionError|ERR_ASSERTION|FAIL/i.test(combined)) {
    failureClass = 'assertion_failure';
  }

  const execCmd = args?.dsh_exec?.executable || args?.dsh_exec?.command || args?.executable || args?.command || '';
  const execArgs = Array.isArray(args?.dsh_exec?.args || args?.args)
    ? (args?.dsh_exec?.args || args?.args).slice(0, 3).join(' ')
    : '';
  const firstLine = combined
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || failureClass;
  const normalizedLine = String(redactEconomizerText(firstLine))
    .replace(/[A-Za-z]:\\[^\s"']+/g, '<path>')
    .replace(/\/[^\s"']+/g, '<path>')
    .replace(/\b\d{2,}\b/g, '<n>')
    .slice(0, 140);

  const targetSummary = String(redactEconomizerText([toolName, execCmd, execArgs].filter(Boolean).join(' ').trim())).slice(0, 80);
  const sig = sha12(`${failureClass}|${toolName}|${execCmd}|${normalizedLine}`);
  return {
    sig,
    failureClass,
    toolName,
    failedTarget: targetSummary || toolName,
    normalizedError: normalizedLine
  };
}

export function summarizeRecoveryAction({ toolName = '', args = {} } = {}) {
  if (toolName === 'batch_action') {
    if (args?.dsh_exec) {
      const exe = args.dsh_exec.executable || args.dsh_exec.command || 'exec';
      const a = Array.isArray(args.dsh_exec.args) ? args.dsh_exec.args.slice(0, 4).join(' ') : '';
      const bg = args.dsh_exec.background ? ' (background:true)' : '';
      return {
        recoveryKey: String(redactEconomizerText(`dsh_exec:${exe}:${(args.dsh_exec.args || [])[0] || ''}:${Boolean(args.dsh_exec.background)}`)),
        summary: String(redactEconomizerText(`Use batch_action.dsh_exec "${exe}${a ? ' ' + a : ''}"${bg}`)).slice(0, 130)
      };
    }
    if (args?.daemon_exec) {
      const act = args.daemon_exec.action || 'exec';
      const exe = args.daemon_exec.executable || 'python';
      return {
        recoveryKey: `daemon_exec:${act}:${exe}`,
        summary: `Use batch_action.daemon_exec (${act} on warm ${exe} kernel)`
      };
    }
    if (Array.isArray(args?.searches) && args.searches.some((s) => s?.code_audit === 'jev')) {
      return {
        recoveryKey: 'searches:code_audit:jev',
        summary: 'Run batch_action.searches[{ code_audit: "jev", path }] before terminal completion'
      };
    }
    if (args?.reads) {
      return {
        recoveryKey: 'batch_action:reads',
        summary: 'Verify exact file paths/slices via batch_action.reads before editing'
      };
    }
    if (Array.isArray(args?.edits) && args.edits.length > 0) {
      return {
        recoveryKey: 'batch_action:surgical_edits',
        summary: 'Apply line-bounded batch_action.edits after reading exact slice'
      };
    }
  }
  if (toolName === 'dsh_exec') {
    const exe = args?.executable || args?.command || 'exec';
    const a = Array.isArray(args?.args) ? args.args.slice(0, 4).join(' ') : '';
    const bg = args?.background ? ' (background:true)' : '';
    return {
      recoveryKey: String(redactEconomizerText(`dsh_exec:${exe}:${(args?.args || [])[0] || ''}:${Boolean(args?.background)}`)),
      summary: String(redactEconomizerText(`Use dsh_exec "${exe}${a ? ' ' + a : ''}"${bg}`)).slice(0, 130)
    };
  }
  if (toolName === 'native_job_status') {
    return {
      recoveryKey: 'native_job_status:poll',
      summary: 'Poll native_job_status({ jobId }) for long-running test/build jobs'
    };
  }
  return {
    recoveryKey: `tool:${toolName}`,
    summary: `Recover via ${toolName}`
  };
}

function computeMedian(nums) {
  if (!Array.isArray(nums) || nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function clampInstinctScore(val) {
  return Math.max(0.3, Math.min(0.95, Number(Number(val).toFixed(2))));
}

export function scoreEnvFactInstinct(fact) {
  if (!fact || typeof fact !== 'object' || fact.status === 'dropped') return null;
  const confirmed = Array.isArray(fact.confirmedSessions) ? fact.confirmedSessions.length : 0;
  const contradicted = Array.isArray(fact.contradictedSessions) ? fact.contradictedSessions.length : 0;
  const occurrences = Math.max(1, Number(fact.occurrences) || 1);
  const rawConf =
    0.35 +
    0.15 * Math.min(confirmed, 4) +
    0.03 * Math.min(occurrences - 1, 5) -
    0.22 * contradicted;
  const confidence = clampInstinctScore(rawConf);
  const cls = classifyInstinctDomain({
    failureClass: fact.failureClass || '',
    text: `${fact.failedTarget || ''} ${fact.sampleError || ''} ${fact.ruleText || ''} ${fact.recoveryKey || ''}`
  });
  const triggerRaw = `${fact.failedTarget || 'tool'} (${fact.failureClass || 'error'})${fact.sampleError ? `: ${fact.sampleError}` : ''}`;
  return {
    id: `env:${fact.id}`,
    source: 'envfacts',
    status: fact.status || 'candidate',
    domain: cls.domain,
    domainTitle: cls.title,
    targetSkill: cls.targetSkill,
    trigger: sanitizeExternalPromptText(redactEconomizerText(triggerRaw)).replace(/\s+/g, ' ').trim().slice(0, 220),
    rootCause: '',
    action: sanitizeExternalPromptText(redactEconomizerText(fact.ruleText || '')).replace(/\s+/g, ' ').trim().slice(0, 280),
    occurrences,
    confirmedSessions: confirmed,
    contradictedSessions: contradicted,
    confidence,
    updatedAt: Number(fact.updatedAt || fact.createdAt || 0)
  };
}

export function renderInstinctShardMarkdown(cluster, { maxBytes = 1950 } = {}) {
  const safeStr = (s) => JSON.stringify(sanitizeExternalPromptText(redactEconomizerText(String(s ?? ''))).replace(/\r?\n/g, ' ').trim());
  const cleanLine = (s, cap = 220) => sanitizeExternalPromptText(redactEconomizerText(String(s ?? ''))).replace(/\s+/g, ' ').trim().slice(0, cap);
  const sourcesStr = [...(cluster.sources || [])].sort().map((s) => safeStr(s)).join(', ');
  const headerLines = [
    '---',
    `domain: ${safeStr(cluster.domain)}`,
    `target_skill: ${safeStr(cluster.targetSkill)}`,
    `confidence: ${Number(cluster.confidence || 0.7).toFixed(2)}`,
    `instinct_count: ${Number(cluster.atomCount || cluster.atoms?.length || 0)}`,
    `sources: [${sourcesStr}]`,
    'trust: "verified_local_telemetry"',
    '---',
    `# ${cleanLine(cluster.title || cluster.domain, 90)}`,
    '',
    `Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence \`${Number(cluster.confidence || 0.7).toFixed(2)}\`).`,
    ''
  ];

  const headerText = headerLines.join('\n');
  const itemBlocks = [];
  let currentBytes = Buffer.byteLength(headerText, 'utf8') + 2;

  for (const atom of (cluster.atoms || []).slice(0, 8)) {
    const trig = cleanLine(atom.trigger, 160);
    const act = cleanLine(atom.action, 210);
    const cause = atom.rootCause ? cleanLine(atom.rootCause, 150) : '';
    const srcLabel = Array.isArray(atom.sources) ? [...atom.sources].sort().join('+') : atom.source;
    const lines = [
      `- **[${Number(atom.confidence).toFixed(2)} | ${srcLabel} | ${atom.occurrences}x]** *Trigger:* \`${trig.replace(/`/g, "'")}\``,
      ...(cause ? [`  - *Cause:* ${cause}`] : []),
      `  - *Action:* ${act}`
    ];
    const block = lines.join('\n');
    const blockBytes = Buffer.byteLength(block + '\n', 'utf8');
    if (currentBytes + blockBytes > maxBytes) break;
    itemBlocks.push(block);
    currentBytes += blockBytes;
  }

  return `${headerText}${itemBlocks.join('\n')}\n`;
}

export function mergeEnvFactsMaps(localFacts = {}, peerFacts = {}, cfg = DEFAULT_ECONOMIZER_CONFIG) {
  const aMap = localFacts && typeof localFacts === 'object' ? localFacts : {};
  const bMap = peerFacts && typeof peerFacts === 'object' ? peerFacts : {};
  const allIds = [...new Set([...Object.keys(aMap), ...Object.keys(bMap)])].sort();
  const merged = {};

  for (const id of allIds) {
    const a = aMap[id];
    const b = bMap[id];
    const base = (a && typeof a === 'object') ? a : b;
    if (!base || typeof base !== 'object' || !base.id) continue;
    const confirmedSessions = [
      ...new Set([
        ...(Array.isArray(a?.confirmedSessions) ? a.confirmedSessions : []),
        ...(Array.isArray(b?.confirmedSessions) ? b.confirmedSessions : [])
      ])
    ].sort();
    const contradictedSessions = [
      ...new Set([
        ...(Array.isArray(a?.contradictedSessions) ? a.contradictedSessions : []),
        ...(Array.isArray(b?.contradictedSessions) ? b.contradictedSessions : [])
      ])
    ].sort();
    const occurrences = Math.max(
      Number(a?.occurrences) || 0,
      Number(b?.occurrences) || 0,
      confirmedSessions.length,
      1
    );
    let status = 'candidate';
    if (contradictedSessions.length >= (cfg.microskillsContradictDrop || 2) || (a?.status === 'dropped' && b?.status === 'dropped')) {
      status = 'dropped';
    } else if (confirmedSessions.length >= (cfg.microskillsConfirmSessions || 3) || a?.status === 'active' || b?.status === 'active') {
      status = 'active';
    }
    const createdA = Number(a?.createdAt) || Infinity;
    const createdB = Number(b?.createdAt) || Infinity;
    const createdMin = Math.min(createdA, createdB);
    merged[id] = {
      ...base,
      id: String(base.id),
      failureClass: String(base.failureClass || 'tool_error'),
      failedTarget: String(redactEconomizerText(String(base.failedTarget || ''))).slice(0, 140),
      sampleError: String(redactEconomizerText(String(base.sampleError || ''))).slice(0, 180),
      recoveryKey: String(redactEconomizerText(String(base.recoveryKey || ''))).slice(0, 140),
      ruleText: String(redactEconomizerText(String(base.ruleText || ''))).slice(0, 260),
      confirmedSessions,
      contradictedSessions,
      occurrences,
      status,
      createdAt: Number.isFinite(createdMin) ? createdMin : Date.now(),
      updatedAt: Math.max(Number(a?.updatedAt) || 0, Number(b?.updatedAt) || 0)
    };
  }

  const dropped = Object.entries(merged).filter(([, f]) => f?.status === 'dropped');
  if (dropped.length > 64) {
    dropped.sort((x, y) => (x[1]?.updatedAt || 0) - (y[1]?.updatedAt || 0) || x[0].localeCompare(y[0]));
    for (const [dropId] of dropped.slice(0, dropped.length - 64)) {
      delete merged[dropId];
    }
  }
  return merged;
}

export function createTokenEconomizer({
  root,
  config = {}
} = {}) {
  const cfg = { ...DEFAULT_ECONOMIZER_CONFIG, ...config };
  const statePath = path.join(root, '.agents', 'token-economizer.json');

  const defaultState = () => ({
    version: ECONOMIZER_VERSION,
    updatedAt: Date.now(),
    lastActivityAt: Date.now(),
    promptsObserved: 0,
    sessions: [],
    toolPruner: {
      proposedDenyList: [],
      activeDenyList: [],
      restoredPinnedTools: [],
      lastProposedAt: null,
      lastActivatedAt: null
    },
    envFacts: {},
    instincts: {
      promotedShards: {},
      lastClusteredAt: null
    },
    turnGuard: {
      cleanTurnSamples: [],
      redirectsEmitted: 0
    }
  });

  let state = defaultState();
  const loadedFromDisk = (() => {
    try {
      if (fsSync.existsSync(statePath)) {
        const parsed = JSON.parse(fsSync.readFileSync(statePath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          state = {
            ...defaultState(),
            ...parsed,
            toolPruner: { ...defaultState().toolPruner, ...(parsed.toolPruner || {}) },
            envFacts: parsed.envFacts && typeof parsed.envFacts === 'object' ? parsed.envFacts : {},
            instincts: {
              ...defaultState().instincts,
              ...(parsed.instincts && typeof parsed.instincts === 'object' ? parsed.instincts : {}),
              promotedShards: parsed.instincts?.promotedShards && typeof parsed.instincts.promotedShards === 'object'
                ? parsed.instincts.promotedShards
                : {}
            },
            turnGuard: { ...defaultState().turnGuard, ...(parsed.turnGuard || {}) }
          };
          return true;
        }
      }
    } catch {}
    return false;
  })();

  const pendingFailures = new Map(); // sessionId -> failureSignature
  const liveTurns = new Map();       // sessionId -> live turn tracker
  const injectedMicroskillSessions = new Set();
  let savePromise = Promise.resolve();
  let persistTimer = null;
  let persistDirty = false;
  let autoClusterInFlight = null;

  const initialScrubbedCount = scrubSpuriousEnvFacts(state.envFacts);
  if (initialScrubbedCount > 0) persistDirty = true;

  // Hydrate existing progressive instinct shards on disk when promotedShards is empty
  if (Object.keys(state.instincts?.promotedShards || {}).length === 0) {
    try {
      const skillsDir = path.join(root, 'skills');
      if (fsSync.existsSync(skillsDir)) {
        let newestMtime = 0;
        for (const sk of fsSync.readdirSync(skillsDir)) {
          const refDir = path.join(skillsDir, sk, 'references');
          if (!fsSync.existsSync(refDir) || !fsSync.statSync(refDir).isDirectory()) continue;
          for (const fn of fsSync.readdirSync(refDir)) {
            const m = fn.match(/^instincts-([a-z0-9-]+)\.md$/i);
            if (!m) continue;
            const fp = path.join(refDir, fn);
            const st = fsSync.statSync(fp);
            const raw = fsSync.readFileSync(fp, 'utf8');
            const confMatch = raw.match(/^confidence:\s*([0-9.]+)/m);
            const cntMatch = raw.match(/^instinct_count:\s*(\d+)/m);
            const dom = m[1].toLowerCase();
            state.instincts.promotedShards[dom] = {
              domain: dom,
              targetSkill: sk,
              relPath: `skills/${sk}/references/${fn}`,
              resourceUri: `mcp://skills/${encodeURIComponent(sk)}/files/references/${fn}`,
              bytes: st.size,
              sha256: sha12(raw),
              confidence: confMatch ? Number(confMatch[1]) : 0.8,
              atomCount: cntMatch ? Number(cntMatch[1]) : 2,
              sources: ['envfacts', 'fix_ledger'],
              promotedAt: Math.floor(st.mtimeMs)
            };
            if (st.mtimeMs > newestMtime) newestMtime = Math.floor(st.mtimeMs);
            persistDirty = true;
          }
        }
        if (newestMtime > 0 && !state.instincts.lastClusteredAt) {
          state.instincts.lastClusteredAt = newestMtime;
        }
      }
    } catch {}
  }

  const pruneDroppedEnvFacts = () => {
    const entries = Object.entries(state.envFacts || {});
    const dropped = entries.filter(([, f]) => f?.status === 'dropped');
    if (dropped.length > 64) {
      dropped.sort((a, b) => (a[1]?.updatedAt || 0) - (b[1]?.updatedAt || 0));
      for (const [id] of dropped.slice(0, dropped.length - 64)) {
        delete state.envFacts[id];
      }
    }
  };

  const runAsyncPersistNow = () => {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    persistDirty = false;
    pruneDroppedEnvFacts();
    state.updatedAt = Date.now();
    savePromise = savePromise.catch(() => {}).then(async () => {
      try {
        const agentsDir = path.dirname(statePath);
        await fs.mkdir(agentsDir, { recursive: true });
        const payload = JSON.stringify(state, null, 2) + '\n';
        const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmp, payload, 'utf8');
        try {
          await fs.rename(tmp, statePath);
        } catch {
          await fs.writeFile(statePath, payload, 'utf8');
          await fs.rm(tmp, { force: true }).catch(() => {});
        }
      } catch {}
    });
    return savePromise;
  };

  const schedulePersist = ({ immediate = false } = {}) => {
    persistDirty = true;
    state.updatedAt = Date.now();
    if (immediate) return runAsyncPersistNow();
    if (!persistTimer) {
      persistTimer = setTimeout(() => {
        persistTimer = null;
        if (persistDirty) void runAsyncPersistNow();
      }, 120);
      persistTimer.unref?.();
    }
    return savePromise;
  };

  const finalizeTurnIfClean = (turn) => {
    if (turn && turn.calls > 0 && turn.trailingErrors === 0 && turn.nudgesSent === 0) {
      state.turnGuard.cleanTurnSamples.push(turn.calls);
      if (state.turnGuard.cleanTurnSamples.length > 30) {
        state.turnGuard.cleanTurnSamples.splice(0, state.turnGuard.cleanTurnSamples.length - 30);
      }
    }
  };

  const getOrStartSessionRecord = (sessionId, nowMs) => {
    const cleanId = String(sessionId || 'default').trim() || 'default';
    let rec = state.sessions.find((s) => s.sessionId === cleanId);
    if (!rec) {
      rec = {
        sessionId: cleanId,
        startedAt: nowMs,
        lastSeenAt: nowMs,
        prompts: 0,
        usedTools: []
      };
      state.sessions.push(rec);
      if (state.sessions.length > 24) {
        state.sessions.splice(0, state.sessions.length - 24);
      }
    } else {
      rec.lastSeenAt = nowMs;
    }
    return rec;
  };

  const recomputeProposedToolPrune = (availableToolNames = [], nowMs = Date.now()) => {
    if (state.promptsObserved < cfg.toolpruneEvidencePrompts) return state.toolPruner.proposedDenyList;
    const recentSessions = state.sessions.slice(-cfg.toolpruneSessionWindow);
    if (recentSessions.length < cfg.toolpruneMinSessions) return state.toolPruner.proposedDenyList;

    const usedUnion = new Set();
    for (const sess of recentSessions) {
      for (const tl of sess.usedTools || []) usedUnion.add(tl);
    }
    const pinned = new Set(state.toolPruner.restoredPinnedTools || []);
    const candidates = (Array.isArray(availableToolNames) ? availableToolNames : []).filter(
      (name) => name && !PROTECTED_CORE_TOOLS.has(name) && !pinned.has(name) && !usedUnion.has(name)
    );
    state.toolPruner.proposedDenyList = [...new Set(candidates)];
    state.toolPruner.lastProposedAt = nowMs;
    return state.toolPruner.proposedDenyList;
  };

  const evaluateIdleWindow = ({ availableToolNames = [], nowMs = Date.now(), forceQuiet = false } = {}) => {
    if (availableToolNames.length > 0) {
      recomputeProposedToolPrune(availableToolNames, nowMs);
    }
    const idleMs = Math.max(0, nowMs - (state.lastActivityAt || nowMs));
    const quietThresholdMs = cfg.toolpruneQuietMinutes * 60 * 1000;
    const pinned = new Set(state.toolPruner.restoredPinnedTools || []);
    if ((forceQuiet || idleMs >= quietThresholdMs) && state.toolPruner.proposedDenyList.length > 0) {
      const nextActive = state.toolPruner.proposedDenyList.filter(
        (name) => !PROTECTED_CORE_TOOLS.has(name) && !pinned.has(name)
      );
      state.toolPruner.activeDenyList = [...new Set(nextActive)];
      state.toolPruner.lastActivatedAt = nowMs;
      void schedulePersist();
    }
    return {
      idleMinutes: Number((idleMs / 60000).toFixed(2)),
      quietWindowMet: forceQuiet || idleMs >= quietThresholdMs,
      proposedDenyList: [...state.toolPruner.proposedDenyList],
      activeDenyList: [...state.toolPruner.activeDenyList],
      restoredPinnedTools: [...state.toolPruner.restoredPinnedTools]
    };
  };

  const filterTools = (tools = [], { includePruned = false, nowMs = Date.now() } = {}) => {
    const names = (Array.isArray(tools) ? tools : []).map((t) => t?.name).filter(Boolean);
    evaluateIdleWindow({ availableToolNames: names, nowMs });
    if (includePruned || !state.toolPruner.activeDenyList.length) return tools;
    const deny = new Set(state.toolPruner.activeDenyList);
    return tools.filter((t) => PROTECTED_CORE_TOOLS.has(t.name) || !deny.has(t.name));
  };

  const restoreTools = (toolNames = null) => {
    const targetList = Array.isArray(toolNames) && toolNames.length > 0
      ? toolNames.map((t) => String(t).trim()).filter(Boolean)
      : [...new Set([...state.toolPruner.activeDenyList, ...state.toolPruner.proposedDenyList])];
    const targetSet = new Set(targetList);
    state.toolPruner.activeDenyList = state.toolPruner.activeDenyList.filter((t) => !targetSet.has(t));
    state.toolPruner.proposedDenyList = state.toolPruner.proposedDenyList.filter((t) => !targetSet.has(t));
    state.toolPruner.restoredPinnedTools = [
      ...new Set([...(state.toolPruner.restoredPinnedTools || []), ...targetList])
    ];
    void schedulePersist({ immediate: true });
    return {
      restored: targetList,
      activeDenyList: [...state.toolPruner.activeDenyList],
      proposedDenyList: [...state.toolPruner.proposedDenyList],
      restoredPinnedTools: [...state.toolPruner.restoredPinnedTools]
    };
  };

  const getActiveMicroskills = ({ maxChars = cfg.microskillsMaxChars, toolName = '', args = {} } = {}) => {
    scrubSpuriousEnvFacts(state.envFacts);
    const activeFacts = Object.values(state.envFacts)
      .filter((f) => f && f.status === 'active')
      .sort((a, b) => (b.confirmedSessions?.length || 0) - (a.confirmedSessions?.length || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));

    const picked = selectRelevantMicroskills(activeFacts, { toolName, args, maxChars });
    return {
      count: picked.count,
      totalCandidates: Object.values(state.envFacts).filter((f) => f?.status === 'candidate').length,
      facts: picked.facts,
      formatted: picked.formatted
    };
  };

  const consumeSessionMicroskillsPrefix = (sessionId = 'default', { toolName = '', args = {} } = {}) => {
    const cleanId = String(sessionId || 'default').trim() || 'default';
    if (injectedMicroskillSessions.has(cleanId)) return null;
    const active = getActiveMicroskills({ maxChars: Math.min(480, cfg.microskillsMaxChars), toolName, args });
    if (!active.formatted) return null;
    injectedMicroskillSessions.add(cleanId);
    return active.formatted;
  };

  const recordTurnOutcome = ({
    sessionId = 'default',
    toolName = '',
    args = {},
    ok = true,
    errorText = '',
    stderr = '',
    stdout = '',
    diagnostics = [],
    exitCode = null,
    rolledBack = false,
    suggestedFixes = [],
    availableToolNames = [],
    isNewPromptBoundary = false,
    nowMs = Date.now()
  } = {}) => {
    const cleanId = String(sessionId || 'default').trim() || 'default';
    const sessRec = getOrStartSessionRecord(cleanId, nowMs);
    if (toolName && !sessRec.usedTools.includes(toolName)) {
      sessRec.usedTools.push(toolName);
    }
    if (
      toolName &&
      (state.toolPruner.activeDenyList.includes(toolName) || state.toolPruner.proposedDenyList.includes(toolName))
    ) {
      restoreTools([toolName]);
    }

    let turn = liveTurns.get(cleanId);
    const idleGapExceeded = turn && (nowMs - turn.lastCallAt > cfg.turnIdleResetMs);
    const startingNewTurn = !turn || idleGapExceeded || isNewPromptBoundary;
    if (startingNewTurn) {
      if (turn) finalizeTurnIfClean(turn);
      turn = {
        sessionId: cleanId,
        startedAt: nowMs,
        lastCallAt: nowMs,
        calls: 0,
        totalErrors: 0,
        trailingErrors: 0,
        consecutiveRollbacks: 0,
        errorSigCounts: Object.create(null),
        nudgesSent: 0
      };
      liveTurns.set(cleanId, turn);
      sessRec.prompts = (sessRec.prompts || 0) + 1;
      state.promptsObserved = (state.promptsObserved || 0) + 1;
    }

    turn.calls += 1;
    turn.lastCallAt = nowMs;
    state.lastActivityAt = nowMs;

    if (availableToolNames.length > 0) {
      recomputeProposedToolPrune(availableToolNames, nowMs);
    }

    let promotedFact = null;
    let droppedFactId = null;
    let failureSigObj = null;

    if (!ok || rolledBack) {
      failureSigObj = extractFailureSignature({ toolName, errorText, stderr, stdout, diagnostics, exitCode, args });
      turn.totalErrors += 1;
      turn.trailingErrors += 1;
      turn.consecutiveRollbacks = rolledBack ? turn.consecutiveRollbacks + 1 : 0;
      if (failureSigObj?.sig) {
        turn.errorSigCounts[failureSigObj.sig] = (turn.errorSigCounts[failureSigObj.sig] || 0) + 1;
        pendingFailures.set(cleanId, { ...failureSigObj, at: nowMs });
      }
      // Check if an existing envfact's recommended recovery action itself failed
      const attempted = summarizeRecoveryAction({ toolName, args });
      for (const fact of Object.values(state.envFacts)) {
        if (fact && fact.status !== 'dropped' && fact.recoveryKey === attempted.recoveryKey) {
          fact.contradictedSessions = [...new Set([...(fact.contradictedSessions || []), cleanId])];
          fact.updatedAt = nowMs;
          if (fact.contradictedSessions.length >= cfg.microskillsContradictDrop) {
            fact.status = 'dropped';
            droppedFactId = fact.id;
          }
        }
      }
    } else {
      turn.trailingErrors = 0;
      turn.consecutiveRollbacks = 0;
      const prevFail = pendingFailures.get(cleanId);
      if (prevFail) {
        const recovery = summarizeRecoveryAction({ toolName, args });
        if (isObservationOnlyRecovery(toolName, args, recovery.recoveryKey) && prevFail.failureClass !== 'timeout') {
          if (nowMs - (prevFail.at || nowMs) > 10 * 60 * 1000) pendingFailures.delete(cleanId);
        } else {
          pendingFailures.delete(cleanId);
          if (isCausalRecoveryPair(prevFail, recovery, { toolName, args })) {
            const factId = sha12(`${prevFail.failureClass}|${prevFail.failedTarget}|${recovery.recoveryKey}`);
            const existing = state.envFacts[factId] || {
              id: factId,
              failureClass: prevFail.failureClass,
              failedTarget: prevFail.failedTarget,
              sampleError: prevFail.normalizedError,
              recoveryKey: recovery.recoveryKey,
              ruleText: `When "${prevFail.failedTarget}" fails (${prevFail.failureClass}), ${recovery.summary.charAt(0).toLowerCase() + recovery.summary.slice(1)}.`,
              confirmedSessions: [],
              contradictedSessions: [],
              occurrences: 0,
              status: 'candidate',
              createdAt: nowMs,
              updatedAt: nowMs
            };
            existing.occurrences = (existing.occurrences || 0) + 1;
            existing.updatedAt = nowMs;
            if (!existing.confirmedSessions.includes(cleanId)) {
              existing.confirmedSessions.push(cleanId);
            }
            if (
              existing.status !== 'dropped' &&
              existing.confirmedSessions.length >= cfg.microskillsConfirmSessions
            ) {
              existing.status = 'active';
              promotedFact = existing;
            }
            state.envFacts[factId] = existing;
          }
        }
      }
    }

    // Evaluate Rule-Based TurnGuard (0 LLM calls, non-destructive, max r=1 redirect per turn)
    const envelopeMedian = state.turnGuard.cleanTurnSamples.length >= cfg.loopguardMinSamples
      ? Math.max(2, computeMedian(state.turnGuard.cleanTurnSamples))
      : null;

    let loopGuardRedirect = null;
    if (turn.nudgesSent < cfg.loopguardMaxNudges) {
      const sigRepeatCount = failureSigObj?.sig ? (turn.errorSigCounts[failureSigObj.sig] || 0) : 0;
      let reason = null;
      if (sigRepeatCount >= 2) {
        reason = `Repeated identical failure signature (${failureSigObj.failureClass}) ${sigRepeatCount}x in the current turn`;
      } else if (turn.consecutiveRollbacks >= 2) {
        reason = `${turn.consecutiveRollbacks} consecutive surgical-edit rollbacks in the current turn`;
      } else if (
        envelopeMedian !== null &&
        turn.calls > Math.ceil(envelopeMedian * cfg.loopguardBackstopMult) &&
        turn.trailingErrors >= 1
      ) {
        reason = `Turn call count (${turn.calls}) exceeded ${cfg.loopguardBackstopMult}x clean workspace envelope (${envelopeMedian}) while trailing errors persist`;
      }

      if (reason) {
        turn.nudgesSent += 1;
        state.turnGuard.redirectsEmitted = (state.turnGuard.redirectsEmitted || 0) + 1;
        const matchingEnvFacts = Object.values(state.envFacts)
          .filter((f) => f && f.status === 'active' && (!failureSigObj || f.failureClass === failureSigObj.failureClass))
          .slice(0, 3)
          .map((f) => f.ruleText);
        const ledgerRemedies = (Array.isArray(suggestedFixes) ? suggestedFixes : [])
          .slice(0, 2)
          .map((s) => s?.solution || s?.summary || '')
          .filter(Boolean);
        loopGuardRedirect = {
          triggered: true,
          nonDestructive: true,
          reason,
          turnCalls: turn.calls,
          envelopeMedian,
          repeatedErrorSignature: failureSigObj?.sig ?? null,
          remedies: [
            ...matchingEnvFacts,
            ...ledgerRemedies,
            'Stop repeating the failing invocation verbatim: inspect exact slice/stderr via batch_action.reads or switch strategy.'
          ].slice(0, 4)
        };
      }
    }

    void schedulePersist();
    return {
      sessionId: cleanId,
      turnCalls: turn.calls,
      trailingErrors: turn.trailingErrors,
      envelopeMedian,
      promotedFact,
      droppedFactId,
      loopGuardRedirect
    };
  };

  const completeCleanTurn = (sessionId = 'default') => {
    const cleanId = String(sessionId || 'default').trim() || 'default';
    const turn = liveTurns.get(cleanId);
    if (turn) {
      finalizeTurnIfClean(turn);
      liveTurns.delete(cleanId);
      void schedulePersist();
    }
    return {
      cleanTurnSamples: [...state.turnGuard.cleanTurnSamples],
      envelopeMedian: state.turnGuard.cleanTurnSamples.length >= cfg.loopguardMinSamples
        ? computeMedian(state.turnGuard.cleanTurnSamples)
        : null
    };
  };

  const resetAllLiveTurns = () => {
    for (const turn of liveTurns.values()) {
      finalizeTurnIfClean(turn);
    }
    liveTurns.clear();
    void schedulePersist();
  };

  const mineAuditLog = async (auditFilePath = path.join(root, '.agents', 'remote-audit.jsonl')) => {
    let raw = '';
    try {
      const st = await fs.stat(auditFilePath);
      const readBytes = Math.min(st.size, 262144);
      const fh = await fs.open(auditFilePath, 'r');
      try {
        const buf = Buffer.alloc(readBytes);
        await fh.read(buf, 0, readBytes, Math.max(0, st.size - readBytes));
        raw = buf.toString('utf8');
      } finally {
        await fh.close();
      }
    } catch {
      return { scannedRecords: 0, activeFacts: getActiveMicroskills().count };
    }

    const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    let scannedRecords = 0;
    let bucketIdx = 0;
    let lastTs = 0;
    const localPending = new Map();

    for (const line of lines) {
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (rec?.phase !== 'completion' || !rec?.tool) continue;
      scannedRecords += 1;
      const ts = Date.parse(rec.time || '') || (lastTs + 1000);
      if (lastTs && ts - lastTs > 20 * 60 * 1000) bucketIdx += 1;
      lastTs = ts;
      const pseudoSession = `audit-bucket-${bucketIdx}`;

      if (!rec.ok && rec.error) {
        const sig = extractFailureSignature({
          toolName: rec.tool,
          errorText: String(rec.error),
          args: rec.arguments || {}
        });
        if (sig) localPending.set(pseudoSession, sig);
      } else if (rec.ok && localPending.has(pseudoSession)) {
        const prev = localPending.get(pseudoSession);
        const recovery = summarizeRecoveryAction({
          toolName: rec.tool,
          args: rec.arguments || {}
        });
        if (isObservationOnlyRecovery(rec.tool, rec.arguments || {}, recovery.recoveryKey) && prev.failureClass !== 'timeout') {
          continue;
        }
        localPending.delete(pseudoSession);
        if (!isCausalRecoveryPair(prev, recovery, { toolName: rec.tool, args: rec.arguments || {} })) {
          continue;
        }
        const factId = sha12(`${prev.failureClass}|${prev.failedTarget}|${recovery.recoveryKey}`);
        const existing = state.envFacts[factId] || {
          id: factId,
          failureClass: prev.failureClass,
          failedTarget: prev.failedTarget,
          sampleError: prev.normalizedError,
          recoveryKey: recovery.recoveryKey,
          ruleText: `When "${prev.failedTarget}" fails (${prev.failureClass}), ${recovery.summary.charAt(0).toLowerCase() + recovery.summary.slice(1)}.`,
          confirmedSessions: [],
          contradictedSessions: [],
          occurrences: 0,
          status: 'candidate',
          createdAt: ts,
          updatedAt: ts
        };
        existing.occurrences += 1;
        if (!existing.confirmedSessions.includes(pseudoSession)) {
          existing.confirmedSessions.push(pseudoSession);
        }
        if (existing.status !== 'dropped' && existing.confirmedSessions.length >= cfg.microskillsConfirmSessions) {
          existing.status = 'active';
        }
        state.envFacts[factId] = existing;
      }
    }
    await schedulePersist({ immediate: true });
    return {
      scannedRecords,
      activeFacts: getActiveMicroskills().count,
      totalFacts: Object.keys(state.envFacts).length
    };
  };

  const peerInboxPath = path.join(root, '.agents', 'peer-envfacts-sync.json');

  const reloadDiskEnvFacts = () => {
    for (const candidatePath of [statePath, peerInboxPath]) {
      try {
        if (fsSync.existsSync(candidatePath)) {
          const diskParsed = JSON.parse(fsSync.readFileSync(candidatePath, 'utf8'));
          const factsObj = diskParsed?.envFacts && typeof diskParsed.envFacts === 'object'
            ? diskParsed.envFacts
            : diskParsed;
          if (factsObj && typeof factsObj === 'object' && !Array.isArray(factsObj)) {
            state.envFacts = mergeEnvFactsMaps(state.envFacts, factsObj, cfg);
          }
        }
      } catch {}
    }
    scrubSpuriousEnvFacts(state.envFacts);
  };

  const readPeerJsonPaginated = async (callPeerMcp, relPath) => {
    let raw = '';
    let startLine = 1;
    for (let page = 0; page < 45; page++) {
      const pull = await callPeerMcp('batch_action', {
        workspace: 'mcp',
        reads: { path: relPath, start_line: startLine, end_line: startLine + 149, max_chars: 16000 }
      }, 15000).catch(() => null);
      const txt = pull?.raw?.result?.content?.[0]?.text || '';
      if (!pull?.ok || !txt) break;
      let batchJson = null;
      try { batchJson = JSON.parse(txt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]); } catch { break; }
      const fileObj = batchJson?.reads?.files?.[0];
      if (!fileObj || fileObj.error || typeof fileObj.content !== 'string') break;
      raw += (raw && !raw.endsWith('\n') ? '\n' : '') + fileObj.content;
      const totalLines = Number(fileObj.total_lines || 0);
      const endLine = Number(fileObj.end_line || 0);
      if (!fileObj.truncated && (!totalLines || endLine >= totalLines)) break;
      startLine = Number(fileObj.next_start_line || (endLine + 1));
    }
    if (!raw.trim()) return null;
    try { return JSON.parse(raw); } catch { return null; }
  };

  const syncEnvFactsWithPeer = async () => {
    reloadDiskEnvFacts();
    const { callPeerMcp } = await import('../../dibridge.mjs');
    const peerInboxParsed = await readPeerJsonPaginated(callPeerMcp, '.agents/peer-envfacts-sync.json');
    const peerParsed = await readPeerJsonPaginated(callPeerMcp, '.agents/token-economizer.json');

    const beforeCount = Object.keys(state.envFacts || {}).length;
    const peerEnvFacts = mergeEnvFactsMaps(
      peerParsed?.envFacts && typeof peerParsed.envFacts === 'object' ? peerParsed.envFacts : {},
      peerInboxParsed?.envFacts && typeof peerInboxParsed.envFacts === 'object' ? peerInboxParsed.envFacts : {},
      cfg
    );
    const mergedFacts = mergeEnvFactsMaps(state.envFacts, peerEnvFacts, cfg);
    scrubSpuriousEnvFacts(mergedFacts);
    state.envFacts = mergedFacts;
    const syncEnvelope = JSON.stringify({ updatedAt: Date.now(), envFacts: mergedFacts }, null, 2) + '\n';
    await fs.mkdir(path.dirname(peerInboxPath), { recursive: true });
    await fs.writeFile(peerInboxPath, syncEnvelope, 'utf8');
    await schedulePersist({ immediate: true });

    const pushRes = await callPeerMcp('batch_action', {
      workspace: 'mcp',
      files: [{ path: '.agents/peer-envfacts-sync.json', content: syncEnvelope, encoding: 'utf8' }],
      syncToPeers: false
    }, 15000).catch((e) => ({ ok: false, error: e.message }));
    const pushedToPeer = Boolean(pushRes.ok);

    const allVals = Object.values(mergedFacts);
    return {
      ok: (Boolean(peerParsed) || Boolean(peerInboxParsed)) && pushedToPeer,
      beforeCount,
      peerCount: Object.keys(peerEnvFacts).length,
      mergedTotal: allVals.length,
      activeCount: allVals.filter((f) => f.status === 'active').length,
      candidateCount: allVals.filter((f) => f.status === 'candidate').length,
      droppedCount: allVals.filter((f) => f.status === 'dropped').length,
      pushedToPeer
    };
  };

  const clusterInstincts = async ({
    ledgerRoot = root,
    ledgerEntries = null,
    skillsRoot = root,
    minConfidence = cfg.instinctMinConfidence,
    minClusterSize = cfg.instinctMinClusterSize,
    promote = false,
    syncPeer = false,
    nowMs = Date.now()
  } = {}) => {
    let peerSync = null;
    if (syncPeer) {
      const { syncFixLedgerWithPeer } = await import('./fix-ledger.mjs');
      const ledgerSync = await syncFixLedgerWithPeer({ root: ledgerRoot }).catch((e) => ({ ok: false, error: e.message }));
      const envSync = await syncEnvFactsWithPeer().catch((e) => ({ ok: false, error: e.message }));
      peerSync = { ledgerSync, envSync };
    } else {
      reloadDiskEnvFacts();
    }
    const effMinConf = typeof minConfidence === 'number' && !Number.isNaN(minConfidence)
      ? clampInstinctScore(minConfidence)
      : cfg.instinctMinConfidence;
    const effMinSize = Math.max(1, Math.min(10, Number.isFinite(Number(minClusterSize)) ? Math.floor(Number(minClusterSize)) : cfg.instinctMinClusterSize));

    const envAtoms = Object.values(state.envFacts || {})
      .map(scoreEnvFactInstinct)
      .filter(Boolean);
    const fixAtoms = extractLedgerInstinctAtoms({ root: ledgerRoot, entries: ledgerEntries }).map((a) => ({
      ...a,
      trigger: sanitizeExternalPromptText(redactEconomizerText(a.trigger)).replace(/\s+/g, ' ').trim().slice(0, 220),
      rootCause: sanitizeExternalPromptText(redactEconomizerText(a.rootCause || '')).replace(/\s+/g, ' ').trim().slice(0, 240),
      action: sanitizeExternalPromptText(redactEconomizerText(a.action)).replace(/\s+/g, ' ').trim().slice(0, 280)
    }));

    const byDomain = new Map();
    for (const rawAtom of [...envAtoms, ...fixAtoms]) {
      if (!byDomain.has(rawAtom.domain)) {
        byDomain.set(rawAtom.domain, {
          domain: rawAtom.domain,
          title: rawAtom.domainTitle,
          targetSkill: rawAtom.targetSkill,
          dedupMap: new Map()
        });
      }
      const group = byDomain.get(rawAtom.domain);
      const dedupKey = sha12(`${rawAtom.trigger.toLowerCase()}|${rawAtom.action.toLowerCase()}`);
      if (!group.dedupMap.has(dedupKey)) {
        group.dedupMap.set(dedupKey, {
          ...rawAtom,
          sources: [rawAtom.source]
        });
      } else {
        const cur = group.dedupMap.get(dedupKey);
        const mergedSources = [...new Set([...cur.sources, rawAtom.source])];
        cur.sources = mergedSources;
        cur.occurrences = (cur.occurrences || 1) + (rawAtom.occurrences || 1);
        cur.rootCause = cur.rootCause || rawAtom.rootCause || '';
        cur.confidence = clampInstinctScore(Math.max(cur.confidence, rawAtom.confidence) + (mergedSources.length > 1 ? 0.05 : 0.02));
      }
    }

    const clusters = [...byDomain.values()]
      .map((g) => {
        const atoms = [...g.dedupMap.values()].sort(
          (a, b) => b.confidence - a.confidence || b.occurrences - a.occurrences || String(a.id).localeCompare(String(b.id))
        );
        const top = atoms.slice(0, 4);
        const meanTop = top.reduce((sum, a) => sum + a.confidence, 0) / Math.max(1, top.length);
        const sources = [...new Set(atoms.flatMap((a) => a.sources || [a.source]))].sort();
        const hasCrossSource = sources.includes('envfacts') && sources.includes('fix_ledger');
        const confidence = clampInstinctScore(
          meanTop + 0.05 * Math.min(atoms.length - 1, 3) + (hasCrossSource ? 0.06 : 0)
        );
        const eligibleForEvolution = atoms.length >= effMinSize && confidence >= effMinConf;
        return {
          domain: g.domain,
          title: g.title,
          targetSkill: g.targetSkill,
          atomCount: atoms.length,
          sources,
          corroborated: hasCrossSource,
          confidence,
          eligibleForEvolution,
          atoms
        };
      })
      .sort((a, b) => Number(b.eligibleForEvolution) - Number(a.eligibleForEvolution) || b.confidence - a.confidence || b.atomCount - a.atomCount || a.domain.localeCompare(b.domain));

    const promotedShards = [];
    if (promote) {
      const resolvedBase = path.resolve(skillsRoot || root);
      for (const cluster of clusters) {
        if (!cluster.eligibleForEvolution) continue;
        const domainSlug = String(cluster.domain)
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40);
        if (!domainSlug) continue;

        const shardFile = `instincts-${domainSlug}.md`;
        let effectiveSkill = cluster.targetSkill;
        let relPath = '';
        let resourceUri = null;
        const primarySkillMd = path.join(resolvedBase, 'skills', effectiveSkill, 'SKILL.md');
        const fallbackSkillMd = path.join(resolvedBase, 'skills', 'local-workspace', 'SKILL.md');
        if (fsSync.existsSync(primarySkillMd)) {
          relPath = `skills/${effectiveSkill}/references/${shardFile}`;
          resourceUri = `mcp://skills/${encodeURIComponent(effectiveSkill)}/files/references/${shardFile}`;
        } else if (fsSync.existsSync(fallbackSkillMd)) {
          effectiveSkill = 'local-workspace';
          relPath = `skills/local-workspace/references/${shardFile}`;
          resourceUri = `mcp://skills/local-workspace/files/references/${shardFile}`;
        } else {
          effectiveSkill = null;
          relPath = `.agents/instinct-shards/${shardFile}`;
        }

        const absTarget = path.resolve(resolvedBase, relPath);
        if (!absTarget.startsWith(resolvedBase + path.sep)) {
          throw Error(`Instinct shard path escaped workspace root: ${relPath}`);
        }
        const mdText = renderInstinctShardMarkdown(
          { ...cluster, targetSkill: effectiveSkill || cluster.targetSkill },
          { maxBytes: cfg.instinctShardMaxBytes }
        );
        const bytes = Buffer.byteLength(mdText, 'utf8');
        const digest = createHash('sha256').update(mdText, 'utf8').digest('hex');

        await fs.mkdir(path.dirname(absTarget), { recursive: true });
        const tmpFile = `${absTarget}.${process.pid}.${nowMs}.tmp`;
        await fs.writeFile(tmpFile, mdText, 'utf8');
        try {
          await fs.rename(tmpFile, absTarget);
        } catch {
          await fs.writeFile(absTarget, mdText, 'utf8');
          await fs.rm(tmpFile, { force: true }).catch(() => {});
        }

        const shardMeta = {
          domain: cluster.domain,
          targetSkill: effectiveSkill || cluster.targetSkill,
          relPath,
          resourceUri,
          bytes,
          sha256: digest.slice(0, 16),
          confidence: cluster.confidence,
          atomCount: cluster.atomCount,
          sources: cluster.sources,
          promotedAt: nowMs
        };
        state.instincts.promotedShards[cluster.domain] = shardMeta;
        promotedShards.push(shardMeta);
      }
      state.instincts.lastClusteredAt = nowMs;
      await schedulePersist({ immediate: true });
    } else {
      state.instincts.lastClusteredAt = nowMs;
      void schedulePersist();
    }

    return {
      totalEnvAtoms: envAtoms.length,
      totalLedgerAtoms: fixAtoms.length,
      minConfidence: effMinConf,
      minClusterSize: effMinSize,
      clusterCount: clusters.length,
      eligibleCount: clusters.filter((c) => c.eligibleForEvolution).length,
      promotedCount: promotedShards.length,
      promotedShards,
      ...(peerSync ? { peerSync } : {}),
      clusters
    };
  };

  const getStatus = ({ currentTools = [] } = {}) => {
    const micro = getActiveMicroskills();
    const schema = currentTools.length > 0 ? compareLegacyVsDietFootprint(currentTools) : null;
    const envelopeMedian = state.turnGuard.cleanTurnSamples.length >= cfg.loopguardMinSamples
      ? computeMedian(state.turnGuard.cleanTurnSamples)
      : null;
    return {
      version: ECONOMIZER_VERSION,
      loadedFromDisk,
      config: cfg,
      promptsObserved: state.promptsObserved,
      trackedSessions: state.sessions.length,
      lastActivityAt: state.lastActivityAt,
      schemaDiet: schema,
      toolPruner: {
        proposedDenyList: [...state.toolPruner.proposedDenyList],
        activeDenyList: [...state.toolPruner.activeDenyList],
        restoredPinnedTools: [...state.toolPruner.restoredPinnedTools],
        protectedCount: PROTECTED_CORE_TOOLS.size
      },
      microskills: {
        mode: 'envfacts_zero_llm',
        activeCount: micro.count,
        candidateCount: micro.totalCandidates,
        droppedCount: Object.values(state.envFacts).filter((f) => f?.status === 'dropped').length,
        activeFacts: micro.facts,
        formatted: micro.formatted
      },
      instincts: {
        promotedShardCount: Object.keys(state.instincts?.promotedShards || {}).length,
        promotedShards: { ...(state.instincts?.promotedShards || {}) },
        lastClusteredAt: state.instincts?.lastClusteredAt || null
      },
      turnGuard: {
        mode: 'rule_based_non_destructive',
        cleanSampleCount: state.turnGuard.cleanTurnSamples.length,
        cleanTurnSamples: [...state.turnGuard.cleanTurnSamples],
        envelopeMedian,
        redirectsEmitted: state.turnGuard.redirectsEmitted,
        activeLiveSessions: liveTurns.size
      }
    };
  };

  const maybeAutoClusterInstincts = async ({
    ledgerRoot = root,
    skillsRoot = root,
    minIntervalMs = 15 * 60 * 1000,
    force = false,
    nowMs = Date.now()
  } = {}) => {
    if (autoClusterInFlight) return autoClusterInFlight;
    const lastAt = Number(state.instincts?.lastClusteredAt || 0);
    if (!force && lastAt > 0 && nowMs - lastAt < minIntervalMs) {
      return { skipped: true, lastClusteredAt: lastAt };
    }
    autoClusterInFlight = clusterInstincts({ ledgerRoot, skillsRoot, promote: true, nowMs })
      .finally(() => { autoClusterInFlight = null; });
    return autoClusterInFlight;
  };

  return {
    config: cfg,
    statePath,
    recordTurnOutcome,
    completeCleanTurn,
    resetAllLiveTurns,
    evaluateIdleWindow,
    filterTools,
    restoreTools,
    getActiveMicroskills,
    consumeSessionMicroskillsPrefix,
    mineAuditLog,
    syncEnvFactsWithPeer,
    clusterInstincts,
    maybeAutoClusterInstincts,
    getStatus,
    flush: () => (persistDirty || persistTimer) ? runAsyncPersistNow() : savePromise
  };
}
