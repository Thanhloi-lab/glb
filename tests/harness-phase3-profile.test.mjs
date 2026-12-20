import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { createBridge } from '../bridge.mjs';
import {
  HARNESS_PROFILE_REL_PATH,
  MAX_HARNESS_PROFILE_CHARS,
  readProjectHarnessProfile,
  reflectHarnessFromLogs,
  classifyFailureScope
} from '../src/memory/harness-profile.mjs';

const decodeMcp = (res) => JSON.parse(res.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);

test('Phase 3: readProjectHarnessProfile returns null when absent and bounds large profiles to 1500 chars', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p3-profile-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  assert.equal(await readProjectHarnessProfile(root), null);

  await fs.mkdir(path.join(root, '.agents'), { recursive: true });
  const oversized = '# Profile\n' + 'rule line '.repeat(300);
  await fs.writeFile(path.join(root, HARNESS_PROFILE_REL_PATH), oversized, 'utf8');

  const profile = await readProjectHarnessProfile(root);
  assert.ok(profile);
  assert.equal(profile.truncated, true);
  assert.ok(profile.content.length <= MAX_HARNESS_PROFILE_CHARS);
  assert.match(profile.content, /\.\.\.\[profile truncated\]$/);
});

test('Phase 3: workspace_bootstrap injects harnessProfile only when .agents/HARNESS_PROFILE.md exists', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p3-boot-'));
  const secret = 'e'.repeat(64);
  const bridge = await createBridge({ root, secret, home: null, approvalPolicy: 'auto', approval: async () => true });
  t.after(async () => {
    await bridge.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  // Absent -> omitted (zero extra tokens)
  const bootEmpty = decodeMcp(await bridge.call('workspace_bootstrap', { compact: true }));
  assert.equal(bootEmpty.harnessProfile, undefined);

  // Present -> auto-injected in both compact and full bootstrap
  await fs.writeFile(
    path.join(root, HARNESS_PROFILE_REL_PATH),
    '# BoothGo Profile\n- Review table column is `reviewerName` (never `customerName`).\n',
    'utf8'
  );
  const bootCompact = decodeMcp(await bridge.call('workspace_bootstrap', { compact: true }));
  assert.ok(bootCompact.harnessProfile);
  assert.match(bootCompact.harnessProfile.content, /reviewerName/);

  const bootFull = decodeMcp(await bridge.call('workspace_bootstrap', { compact: false }));
  assert.ok(bootFull.harnessProfile);
  assert.equal(bootFull.harnessProfile.path, HARNESS_PROFILE_REL_PATH);
});

test('Phase 3: reflectHarnessFromLogs separates invariant vs domain pitfalls and scripts/reflect-harness.mjs writes bounded profile', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p3-reflect-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  assert.equal(classifyFailureScope('dsh_exec: Protected credential path denied'), 'invariant');
  assert.equal(classifyFailureScope('dsh_exec: error TS2353 customerName'), 'domain');

  const nowIso = new Date().toISOString();
  await fs.mkdir(path.join(root, '.agents'), { recursive: true });
  await fs.writeFile(
    path.join(root, '.agents', 'remote-audit.jsonl'),
    [
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', ok: false, time: nowIso, error: 'Protected credential path denied in dsh_exec arguments' }),
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', ok: false, time: nowIso, error: 'Protected credential path denied in dsh_exec arguments' }),
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', ok: false, time: nowIso, error: JSON.stringify({ exitCode: 2, stdout: "error TS2353: 'customerName' does not exist in type 'ReviewSelect'" }) }),
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', ok: true, time: nowIso, arguments: { executable: 'npm', args: ['run', 'typecheck'] } }),
      JSON.stringify({ phase: 'completion', tool: 'read_file', ok: true, time: nowIso })
    ].join('\n') + '\n',
    'utf8'
  );
  await fs.writeFile(
    path.join(root, '.agents', 'fix-ledger.jsonl'),
    JSON.stringify({ id: 'fix-review', errorSignature: 'error TS2353 customerName ReviewSelect', rootCause: 'Wrong column name', solution: 'Use reviewerName from schema.prisma', state: 'approved' }) + '\n',
    'utf8'
  );

  const report = await reflectHarnessFromLogs({ root, days: 7 });
  assert.equal(report.metrics.totalCalls, 5);
  assert.equal(report.metrics.failedCalls, 3);
  assert.equal(report.metrics.failureRate, 0.6);
  assert.equal(report.invariantFindings.length, 1);
  assert.equal(report.invariantFindings[0].count, 2);
  assert.equal(report.domainFindings.length, 1);
  assert.equal(report.domainFindings[0].matchedFix?.id, 'fix-review');
  assert.ok(report.topVerifyCommands.includes('npm run typecheck'));
  assert.ok(report.suggestedProfileMarkdown.length <= MAX_HARNESS_PROFILE_CHARS);

  // CLI smoke test (--write --json)
  const out = execFileSync(process.execPath, ['scripts/reflect-harness.mjs', '--root', root, '--write', '--json'], { encoding: 'utf8' });
  const parsed = JSON.parse(out);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.writtenPath);
  const written = await fs.readFile(path.join(root, HARNESS_PROFILE_REL_PATH), 'utf8');
  assert.match(written, /npm run typecheck/);
  assert.match(written, /Use reviewerName from schema\.prisma/);
});

test('Phase 3: reflectHarnessFromLogs unwraps truncated JSON errors, filters workspace, and bounds at whole lines', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p3-clean-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const nowIso = new Date().toISOString();
  await fs.mkdir(path.join(root, '.agents'), { recursive: true });
  const truncatedJsonErr = '{"exitCode":2,"signal":null,"stdout":"\\n> app@1.0.0 typecheck\\nerror TS2339: Property foo does not exist on type Bar\\n' + 'x'.repeat(200);
  await fs.writeFile(
    path.join(root, '.agents', 'remote-audit.jsonl'),
    [
      JSON.stringify({ phase: 'completion', workspace: 'alpha', tool: 'dsh_exec', ok: false, time: nowIso, error: truncatedJsonErr }),
      JSON.stringify({ phase: 'completion', workspace: 'alpha', tool: 'dsh_exec', ok: true, time: nowIso, arguments: { executable: 'npm', args: ['run', 'test'] } }),
      JSON.stringify({ phase: 'completion', workspace: 'beta', tool: 'dsh_exec', ok: true, time: nowIso, arguments: { executable: 'npm', args: ['run', 'build'] } })
    ].join('\n') + '\n',
    'utf8'
  );
  await fs.writeFile(
    path.join(root, '.agents', 'fix-ledger.jsonl'),
    JSON.stringify({ id: 'fix-ts', errorSignature: 'error TS2339 Property foo Bar', rootCause: 'Missing field\non Bar', solution: 'Use barName\ninstead of foo', state: 'approved' }) + '\n',
    'utf8'
  );

  const report = await reflectHarnessFromLogs({ root, days: 7, workspace: 'alpha' });
  assert.equal(report.workspace, 'alpha');
  assert.equal(report.metrics.totalCalls, 2);
  assert.deepEqual(report.topVerifyCommands, ['npm run test']);
  assert.equal(report.domainFindings.length, 1);
  assert.match(report.domainFindings[0].signature, /error TS2339/);
  assert.doesNotMatch(report.domainFindings[0].signature, /\{"exitCode"/);
  assert.equal(report.domainFindings[0].matchedFix?.solution, 'Use barName instead of foo');
  assert.ok(report.suggestedProfileMarkdown.length <= MAX_HARNESS_PROFILE_CHARS);
});
