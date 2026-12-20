/**
 * harness-profile.mjs — Project-scoped Harness Profile (.agents/HARNESS_PROFILE.md)
 * and evidence-backed reflection over local execution logs.
 *
 * Keeps per-workspace worker guidance strictly bounded (<= 1500 chars) and separates
 * cross-project "invariant" patterns from repo-specific "domain" pitfalls.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';

export const HARNESS_PROFILE_REL_PATH = '.agents/HARNESS_PROFILE.md';
export const MAX_HARNESS_PROFILE_CHARS = 1500;

export async function readProjectHarnessProfile(root, jailedPathFn = null) {
  try {
    const absPath = jailedPathFn
      ? await jailedPathFn(root, HARNESS_PROFILE_REL_PATH, false)
      : path.join(root, '.agents', 'HARNESS_PROFILE.md');
    const raw = await fs.readFile(absPath, 'utf8');
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const truncated = trimmed.length > MAX_HARNESS_PROFILE_CHARS;
    const content = truncated ? trimmed.slice(0, MAX_HARNESS_PROFILE_CHARS - 24).trimEnd() + '\n...[profile truncated]' : trimmed;
    return {
      path: HARNESS_PROFILE_REL_PATH,
      charCount: trimmed.length,
      truncated,
      content
    };
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

function extractJsonFieldFallback(raw, field) {
  const m = raw.match(new RegExp(`"${field}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)`));
  if (!m || !m[1]) return '';
  return m[1]
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

function extractRawErrorText(rawErr) {
  if (!rawErr) return '';
  const s = typeof rawErr === 'string' ? rawErr : JSON.stringify(rawErr);
  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      const body = String(parsed.stderr || parsed.stdout || parsed.error || s);
      return body;
    } catch {
      const recovered = extractJsonFieldFallback(s, 'stderr')
        || extractJsonFieldFallback(s, 'stdout')
        || extractJsonFieldFallback(s, 'error');
      if (recovered) return recovered;
    }
  }
  return s;
}

function normalizeErrorSignature(tool, rawErr) {
  const txt = extractRawErrorText(rawErr);
  // Extract the sharpest single diagnostic line if present
  const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const diag = lines.find((l) => /(?:error TS\d+|AssertionError|ReferenceError|SyntaxError|TypeError|ERR_[A-Z_]+|Protected credential|Workspace is not configured|Path denied|Invalid arguments|timed out|EPERM|ENOENT)/i.test(l))
    || lines[0]
    || 'unknown_error';
  const cleaned = diag
    .replace(/[A-Za-z]:\\[^\s"'`)]+/g, '<PATH>')
    .replace(/file:\/\/\/[^\s"'`)]+/g, '<URL>')
    .replace(/[0-9a-f]{8}-[0-9a-f-]{12,}/gi, '<ID>')
    .replace(/\b\d{4,}\b/g, '<N>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return `${tool || 'tool'}: ${cleaned}`;
}

export function classifyFailureScope(signature) {
  const s = String(signature || '');
  if (/(?:Invalid arguments|Protected credential|Workspace is not configured|Path denied|require is not defined|ERR_INPUT_TYPE_NOT_ALLOWED|EPERM|timed out|dsh_exec_failed)/i.test(s)) {
    return 'invariant';
  }
  return 'domain';
}

async function readJsonlSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch {}
    }
    return out;
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
}

export async function reflectHarnessFromLogs({ root, days = 7, workspace = '', maxCandidates = 8, nowMs = Date.now() } = {}) {
  const windowMs = Math.max(1, Number(days) || 7) * 86400 * 1000;
  const cutoffMs = nowMs - windowMs;
  const wsFilter = String(workspace || '').trim().toLowerCase();
  const agentsDir = path.join(root, '.agents');

  const [auditEntries, fixEntries] = await Promise.all([
    readJsonlSafe(path.join(agentsDir, 'remote-audit.jsonl')),
    readJsonlSafe(path.join(agentsDir, 'fix-ledger.jsonl'))
  ]);

  let totalCalls = 0;
  let failedCalls = 0;
  const clusters = new Map();
  const verifyCommands = new Map();

  for (const rec of auditEntries) {
    if (rec.phase === 'admission') continue;
    if (wsFilter && String(rec.workspace || '').trim().toLowerCase() !== wsFilter) continue;
    const ts = rec.time ? Date.parse(rec.time) : NaN;
    if (Number.isFinite(ts) && ts < cutoffMs) continue;
    totalCalls++;

    // Collect successful verification commands (typecheck/build/test) as domain verify hints
    if (rec.ok === true && rec.tool === 'dsh_exec' && rec.arguments?.executable) {
      const cmdStr = `${rec.arguments.executable} ${(rec.arguments.args || []).slice(0, 4).join(' ')}`.trim();
      if (/\b(typecheck|test|build|verify)\b/i.test(cmdStr) && !/-e\b/.test(cmdStr)) {
        verifyCommands.set(cmdStr, (verifyCommands.get(cmdStr) || 0) + 1);
      }
    }

    if (rec.ok !== false) continue;
    failedCalls++;

    const sig = normalizeErrorSignature(rec.tool, rec.error);
    const existing = clusters.get(sig);
    if (existing) {
      existing.count++;
      existing.lastSeen = rec.time || existing.lastSeen;
    } else {
      clusters.set(sig, {
        signature: sig,
        tool: rec.tool || 'unknown',
        scope: classifyFailureScope(sig),
        count: 1,
        lastSeen: rec.time || null,
        matchedFix: null
      });
    }
  }

  const GENERIC_FIX_STOPWORDS = new Set([
    'error', 'failed', 'failure', 'with', 'from', 'that', 'this', 'line', 'file',
    'tool', 'code', 'exit', 'node', 'exec', 'dsh_exec', 'script', 'command', 'path',
    'cannot', 'found', 'invalid', 'missing', 'unknown', 'observed', 'during', 'task'
  ]);

  // Enrich clusters with matching lessons from fix-ledger.jsonl
  for (const cluster of clusters.values()) {
    const sigTokens = [...new Set(
      cluster.signature.toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length >= 4 && !GENERIC_FIX_STOPWORDS.has(t))
    )];
    let bestFix = null;
    let bestScore = 0;
    for (const fix of fixEntries) {
      const hay = `${fix.errorSignature || ''} ${fix.rootCause || ''}`.toLowerCase();
      let score = 0;
      for (const tok of sigTokens) {
        if (hay.includes(tok)) score++;
      }
      if (score >= 2 && score > bestScore) {
        bestScore = score;
        bestFix = fix;
      }
    }
    if (bestFix) {
      cluster.matchedFix = {
        id: bestFix.id || null,
        rootCause: String(bestFix.rootCause || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        solution: String(bestFix.solution || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      };
    }
  }

  const ranked = [...clusters.values()]
    .sort((a, b) => b.count - a.count || String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')))
    .slice(0, Math.max(1, maxCandidates));

  const invariantFindings = ranked.filter((c) => c.scope === 'invariant');
  const domainFindings = ranked.filter((c) => c.scope === 'domain');
  const topVerify = [...verifyCommands.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([cmd]) => cmd);

  const lines = [
    `# Project Harness Profile (${path.basename(path.resolve(root))})`,
    '',
    '## Guardrails',
    '- Always pass the registered `workspace` name; prefer native file/edit tools over inline `node -e`.',
    ...invariantFindings.slice(0, 3).map((f) => `- Avoid repeating (${f.count}x): ${f.signature}`),
    '',
    '## Schema & Contracts',
    '- Read schema/type definitions before editing queries, serializers, or API contracts.',
    '',
    '## Mandatory Verify Commands',
    ...(topVerify.length ? topVerify.map((c) => `- \`${c}\``) : ['- Run project typecheck and unit tests before reporting completion.']),
    '',
    '## Observed Pitfalls (Evidence-Backed)',
    ...(domainFindings.length
      ? domainFindings.slice(0, 4).map((f) => `- (${f.count}x) ${f.signature}${f.matchedFix?.solution ? ` -> ${f.matchedFix.solution}` : ''}`)
      : ['- No recurring domain pitfalls recorded in the current window.'])
  ];

  let suggestedProfileMarkdown = lines.join('\n').trim() + '\n';
  if (suggestedProfileMarkdown.length > MAX_HARNESS_PROFILE_CHARS) {
    const footer = '...[bounded]\n';
    const budget = MAX_HARNESS_PROFILE_CHARS - footer.length;
    const kept = [];
    let used = 0;
    for (const line of lines) {
      const addLen = line.length + 1;
      if (used + addLen > budget) break;
      kept.push(line);
      used += addLen;
    }
    while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop();
    suggestedProfileMarkdown = (kept.length ? kept.join('\n') + '\n' : '') + footer;
  }

  return {
    ok: true,
    root: path.resolve(root),
    workspace: wsFilter || null,
    windowDays: Math.max(1, Number(days) || 7),
    metrics: {
      totalCalls,
      failedCalls,
      failureRate: totalCalls > 0 ? Number((failedCalls / totalCalls).toFixed(4)) : 0
    },
    invariantFindings,
    domainFindings,
    topVerifyCommands: topVerify,
    suggestedProfileMarkdown
  };
}
