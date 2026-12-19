/**
 * task-pack.mjs — One-call, task-oriented context packager for Cloud agents.
 * Replaces 4-8 exploratory round-trips (list_dir -> search -> read) with one budgeted bundle:
 * pending plan items, project commands, matching past fixes, and ranked code search hits.
 */
import fs from 'node:fs';
import path from 'node:path';

const estimateTokens = (value) => Math.ceil(String(typeof value === 'string' ? value : JSON.stringify(value ?? '')).length / 4);

function trimToTokens(text, tokens) {
  const maxChars = Math.max(0, tokens * 4);
  const s = String(text ?? '');
  return s.length <= maxChars ? { text: s, truncated: false } : { text: s.slice(0, maxChars), truncated: true };
}

function parsePlan(planText) {
  const pending = [];
  const done = [];
  for (const line of String(planText || '').split(/\r?\n/)) {
    const m = line.match(/^\s*-\s*\[([ xX/])\]\s*(.+)$/);
    if (!m) continue;
    (m[1].toLowerCase() === 'x' ? done : pending).push(m[2]);
  }
  return { pending, doneCount: done.length };
}

function readCommands(root) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const s = pkg?.scripts || {};
    const out = {};
    for (const k of ['test', 'build', 'lint', 'start', 'dev']) if (typeof s[k] === 'string') out[k] = s[k];
    return out;
  } catch {
    return {};
  }
}

export async function buildTaskPack({
  root,
  query,
  maxTokens = 12_000,
  searchFn = null,
  ledgerFn = null,
  memoryFn = null,
  planText = '',
  searchLimit = 8
} = {}) {
  const budget = Math.max(200, Math.min(32_000, Number(maxTokens) || 12_000));
  const truncated = [];
  const sections = {};
  let used = estimateTokens(query) + 40; // envelope overhead

  const take = (name, value) => {
    const cost = estimateTokens(value);
    if (used + cost <= budget) {
      used += cost;
      sections[name] = value;
      return true;
    }
    return false;
  };

  // 1. Plan (highest value, smallest cost)
  const plan = parsePlan(planText);
  plan.pending = plan.pending.slice(0, 20);
  take('plan', plan) || (sections.plan = { pending: plan.pending.slice(0, 3), doneCount: plan.doneCount }, truncated.push('plan'), used += estimateTokens(sections.plan));

  // 2. Commands
  const commands = readCommands(root || process.cwd());
  take('commands', commands) || (sections.commands = {}, truncated.push('commands'));

  // 3. Prior fixes from the ledger
  let ledger = [];
  try {
    const raw = ledgerFn ? await ledgerFn(query, { root, limit: 3 }) : [];
    ledger = (Array.isArray(raw) ? raw : []).slice(0, 3).map((r) => ({
      errorSignature: r.errorSignature ?? r.error_signature ?? r.signature ?? '',
      rootCause: r.rootCause ?? r.root_cause ?? '',
      solution: r.solution ?? ''
    }));
  } catch { ledger = []; }
  take('ledger', ledger) || (sections.ledger = ledger.slice(0, 1), truncated.push('ledger'), used += estimateTokens(sections.ledger));

  // 4. Recent project memory matches
  let memory = [];
  try {
    const rawMem = memoryFn ? await memoryFn(query) : [];
    const list = Array.isArray(rawMem) ? rawMem : (rawMem?.hits || []);
    memory = list.slice(0, 3).map((m) => ({
      id: m.id ?? '',
      type: m.type ?? m.kind ?? 'memory',
      title: String(m.title ?? '').slice(0, 120),
      summary: String(m.summary ?? '').slice(0, 200)
    }));
  } catch { memory = []; }
  take('memory', memory) || (sections.memory = memory.slice(0, 1), truncated.push('memory'), used += estimateTokens(sections.memory));

  // 5. Code search hits fill the remaining budget
  let searchText = '';
  let searchUnavailable = false;
  try {
    const raw = searchFn ? await searchFn(query, searchLimit) : '';
    searchText = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '');
  } catch { searchUnavailable = true; }
  if (searchUnavailable) {
    sections.search = { unavailable: true, hits: '' };
  } else {
    const remaining = Math.max(0, budget - used - 20);
    const t = trimToTokens(searchText, remaining);
    sections.search = { unavailable: false, hits: t.text };
    if (t.truncated) truncated.push('search');
    used += estimateTokens(t.text) + 20;
  }

  return {
    query,
    tokenBudget: budget,
    estimatedTokens: Math.min(used, budget),
    sections,
    truncated
  };
}
