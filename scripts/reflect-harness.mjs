#!/usr/bin/env node
/**
 * reflect-harness.mjs — Evidence-backed reflection CLI.
 * Scans .agents/remote-audit.jsonl and .agents/fix-ledger.jsonl to summarize
 * failure rate, invariant vs domain recurring pitfalls, and optionally write
 * a compact .agents/HARNESS_PROFILE.md (<= 1500 chars) for the target workspace.
 *
 * Usage:
 *   node scripts/reflect-harness.mjs [--root <dir>] [--workspace <name>] [--days 7] [--json] [--write]
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { reflectHarnessFromLogs, HARNESS_PROFILE_REL_PATH } from '../src/memory/harness-profile.mjs';

function parseArgs(argv) {
  const opts = { root: process.cwd(), workspace: '', days: 7, json: false, write: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--root' && argv[i + 1]) opts.root = path.resolve(argv[++i]);
    else if (a === '--workspace' && argv[i + 1]) opts.workspace = String(argv[++i]);
    else if (a === '--days' && argv[i + 1]) opts.days = Number(argv[++i]) || 7;
    else if (a === '--json') opts.json = true;
    else if (a === '--write') opts.write = true;
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
const report = await reflectHarnessFromLogs({ root: opts.root, days: opts.days, workspace: opts.workspace });

if (opts.write) {
  const outPath = path.join(opts.root, HARNESS_PROFILE_REL_PATH);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, report.suggestedProfileMarkdown, 'utf8');
  report.writtenPath = outPath;
}

if (opts.json) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  const pct = (report.metrics.failureRate * 100).toFixed(1);
  process.stdout.write(
    `Harness Reflection (${report.root}, last ${report.windowDays}d)\n` +
    `Calls: ${report.metrics.totalCalls} | Failed: ${report.metrics.failedCalls} (${pct}%)\n` +
    `Invariant clusters: ${report.invariantFindings.length} | Domain clusters: ${report.domainFindings.length}\n` +
    (report.writtenPath ? `Written: ${report.writtenPath}\n` : '') +
    `\n--- Suggested ${HARNESS_PROFILE_REL_PATH} (${report.suggestedProfileMarkdown.length} chars) ---\n` +
    report.suggestedProfileMarkdown
  );
}
