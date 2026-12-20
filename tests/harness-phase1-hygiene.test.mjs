import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  createBridge,
  healToolArguments,
  formatSchemaValidationError,
  createRepeatToolTracker,
  enrichSpillPayload
} from '../bridge.mjs';

const decodeMcp = (res) => JSON.parse(res.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p1-hygiene-'));
  const secret = 'a'.repeat(64);
  const bridge = await createBridge({
    root,
    secret,
    home: null,
    approvalPolicy: 'auto',
    approval: async () => true
  });
  t.after(async () => {
    await bridge.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, bridge };
}

test('Phase 1: healToolArguments coerces string-encoded scalars, arrays, enums and objects safely', () => {
  const schema = {
    properties: {
      timeoutMs: { type: 'integer', minimum: 100, maximum: 600000 },
      background: { type: 'boolean' },
      ratio: { type: 'number' },
      args: { type: 'array', items: { type: 'string' } },
      action: { type: 'string', enum: ['brief', 'search', 'decision'] },
      nested: {
        type: 'object',
        properties: {
          start_line: { type: 'integer', minimum: 1 },
          compact: { type: 'boolean' }
        }
      }
    }
  };

  // Well-formed object returns identical reference
  const clean = { timeoutMs: 5000, background: false, action: 'brief' };
  const cleanRes = healToolArguments(clean, schema);
  assert.equal(cleanRes.args, clean);
  assert.deepEqual(cleanRes.healedFields, []);

  // String-encoded fields are healed
  const dirty = {
    timeoutMs: '15000',
    background: 'true',
    ratio: '0.75',
    args: '["--version"]',
    action: '"search"',
    nested: '{"start_line": "12", "compact": "true"}'
  };
  const healed = healToolArguments(dirty, schema);
  assert.equal(healed.args.timeoutMs, 15000);
  assert.equal(healed.args.background, true);
  assert.equal(healed.args.ratio, 0.75);
  assert.deepEqual(healed.args.args, ['--version']);
  assert.equal(healed.args.action, 'search');
  assert.deepEqual(healed.args.nested, { start_line: 12, compact: true });
  assert.ok(healed.healedFields.length >= 5);

  // Unhealable garbage stays untouched so validation rejects honestly
  const invalid = { timeoutMs: 'not-a-number', action: '"unknown_enum"' };
  const resInvalid = healToolArguments(invalid, schema);
  assert.equal(resInvalid.args.timeoutMs, 'not-a-number');
  assert.equal(resInvalid.args.action, '"unknown_enum"');
});

test('Phase 1: formatSchemaValidationError keeps Invalid arguments prefix with actionable field hints', () => {
  const errEnum = formatSchemaValidationError('memory_record', 'action', 'bogus', { type: 'string', enum: ['brief', 'search'] });
  assert.match(errEnum, /^Invalid arguments:/);
  assert.match(errEnum, /"action"/);
  assert.match(errEnum, /brief, search/);

  const errUnknown = formatSchemaValidationError('read_file', 'fooBar', 1, undefined);
  assert.match(errUnknown, /^Invalid arguments: unknown parameter "fooBar"/);
});

test('Phase 1: createRepeatToolTracker emits advisory at 3/5/8 repeats and resets on change', () => {
  const tracker = createRepeatToolTracker();
  const call = { sessionKey: 's1', toolName: 'dsh_exec', args: { executable: 'node', args: ['-v'] }, ok: true };

  assert.equal(tracker.observe(call), null);
  assert.equal(tracker.observe(call), null);
  const w3 = tracker.observe(call);
  assert.ok(w3);
  assert.equal(w3.count, 3);
  assert.match(w3.advisory, /LOOP_HYGIENE x3/);

  assert.equal(tracker.observe(call), null);
  const w5 = tracker.observe(call);
  assert.ok(w5);
  assert.equal(w5.count, 5);

  // Different call resets streak
  assert.equal(tracker.observe({ sessionKey: 's1', toolName: 'read_file', args: { path: 'a.txt' }, ok: true }), null);
  assert.equal(tracker.observe(call), null);
  assert.equal(tracker.observe(call), null);
  assert.equal(tracker.observe(call)?.count, 3);

  // Exempt tools never trigger
  for (let i = 0; i < 6; i++) {
    assert.equal(tracker.observe({ sessionKey: 's1', toolName: 'native_job_status', args: { jobId: '1' } }), null);
  }
});

test('Phase 1 end-to-end: bridge heals stringified dsh_exec args, emits loop reminder at 3x, and enriches spill locator', async (t) => {
  const { root, bridge } = await makeFixture(t);
  await fs.writeFile(path.join(root, 'sample.txt'), 'hello phase 1\n', 'utf8');

  // 1. Stringified args healed cleanly on live MCP call
  const healedOut = decodeMcp(await bridge.call('dsh_exec', {
    executable: 'node',
    args: '["-e", "console.log(40 + 2)"]',
    timeoutMs: '15000',
    background: 'false'
  }));
  assert.equal(healedOut.exitCode, 0);
  assert.match(healedOut.stdout, /42/);

  // 2. Invalid enum returns actionable error with "Invalid arguments" prefix
  await assert.rejects(
    () => bridge.call('memory_record', { action: 'not_a_real_action' }),
    /Invalid arguments: parameter "action" for memory_record must be one of/
  );

  // 3. Three consecutive identical calls trigger non-blocking _loopHygiene advisory
  const sessCtx = { sessionKey: 'loop-sess-1' };
  const r1 = decodeMcp(await bridge.call('dsh_exec', { executable: 'node', args: ['-e', 'console.log("repeat-me")'] }, undefined, sessCtx));
  const r2 = decodeMcp(await bridge.call('dsh_exec', { executable: 'node', args: ['-e', 'console.log("repeat-me")'] }, undefined, sessCtx));
  const r3 = decodeMcp(await bridge.call('dsh_exec', { executable: 'node', args: ['-e', 'console.log("repeat-me")'] }, undefined, sessCtx));
  assert.equal(r1._loopHygiene, undefined);
  assert.equal(r2._loopHygiene, undefined);
  assert.match(r3._loopHygiene || '', /LOOP_HYGIENE x3/);

  // 4. Spill locator enrichment on oversized payload
  const prevCap = process.env.BRIDGE_MAX_INLINE_CHARS;
  process.env.BRIDGE_MAX_INLINE_CHARS = '4096';
  try {
    const bigLines = Array.from({ length: 220 }, (_, i) => `LINE_${i + 1}: ${'x'.repeat(40)}`).join('\n');
    await fs.writeFile(path.join(root, 'big.log'), bigLines, 'utf8');
    const spilled = decodeMcp(await bridge.call('read_file', { path: 'big.log' }, undefined, { sessionKey: 'spill-sess' }));
    assert.equal(spilled.offloadedToLocalCache, true);
    assert.match(spilled.spillId, /^spill-/);
    assert.equal(spilled.spillPath, spilled.cachePath);
    assert.ok(spilled.totalLines >= 200);
    assert.ok(spilled.totalBytes > 4096);
    assert.deepEqual(spilled.nextSlice, {
      tool: 'read_files',
      paths: [spilled.cachePath],
      start_line: 1,
      end_line: 120
    });
  } finally {
    if (prevCap === undefined) delete process.env.BRIDGE_MAX_INLINE_CHARS;
    else process.env.BRIDGE_MAX_INLINE_CHARS = prevCap;
  }

  // Unit check for enrichSpillPayload directly
  const unitSpill = enrichSpillPayload({ cachePath: '.agents/cache/payloads/x.json' }, 'a\nb\nc', '.agents/cache/payloads/x.json', '12345678-aaaa');
  assert.equal(unitSpill.spillId, 'spill-12345678');
  assert.equal(unitSpill.totalLines, 3);
  assert.equal(unitSpill.nextSlice.end_line, 3);
});

test('read_file single-path respects explicit max_chars on huge single-line JSON/log files', async (t) => {
  const { root, bridge } = await makeFixture(t);
  const giantLine = JSON.stringify({ payload: 'Z'.repeat(25000) });
  await fs.writeFile(path.join(root, 'single-line.log'), giantLine, 'utf8');

  const sliced = await bridge.call('read_file', { path: 'single-line.log', start_line: 1, end_line: 20, max_chars: 600 });
  const slicedTxt = sliced.content[0].text;
  assert.ok(slicedTxt.length < 900, `expected bounded output < 900 chars, got ${slicedTxt.length}`);
  assert.match(slicedTxt, /Truncated at 600\//);

  const wholeCapped = await bridge.call('read_file', { path: 'single-line.log', max_chars: 500 });
  const wholeTxt = wholeCapped.content[0].text;
  assert.ok(wholeTxt.length < 750, `expected bounded output < 750 chars, got ${wholeTxt.length}`);
  assert.match(wholeTxt, /Truncated at 500\//);
});
