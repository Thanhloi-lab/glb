import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { SUPPORTED_SUBAGENT_SPECS, resolveSubagentTarget } from '../src/mesh/switchyard-router.mjs';
import { runSubagent } from '../src/ide/ide-subagents.mjs';

test('Switchyard supports pluggable harnesses (dsh, opencode, codex, claude, antigravity, custom) and DEFAULT_HARNESS', () => {
  for (const h of ['dsh', 'opencode', 'codex', 'claude', 'claude-code', 'antigravity', 'custom']) {
    assert.ok(SUPPORTED_SUBAGENT_SPECS.includes(h), `Missing ${h} in SUPPORTED_SUBAGENT_SPECS`);
  }

  const prev = process.env.DEFAULT_HARNESS;
  try {
    process.env.DEFAULT_HARNESS = 'opencode';
    const autoDec = resolveSubagentTarget({
      requestedAgent: 'auto',
      prompt: 'Refactor module',
      backendAvailability: { antigravity: true, codex: true, opencode: true, claude: true, custom: true, dsh: false }
    });
    assert.equal(autoDec.backend, 'opencode');
    assert.equal(autoDec.tier, 'opencode');

    const claudeDec = resolveSubagentTarget({
      requestedAgent: 'claude-code',
      explicitModel: 'claude-sonnet-4-5',
      prompt: 'Audit tests',
      backendAvailability: { antigravity: true, codex: true, opencode: true, claude: true, custom: true, dsh: false }
    });
    assert.equal(claudeDec.backend, 'claude');
  } finally {
    if (prev === undefined) delete process.env.DEFAULT_HARNESS;
    else process.env.DEFAULT_HARNESS = prev;
  }
});

test('runSubagent builds exact CLI invocations for opencode, claude, codex, and custom harnesses', async (t) => {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'mcp-pluggable-harness-'));
  t.after(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  const captured = [];
  const mockLaunchHeadless = async (spec) => {
    captured.push(spec);
    return { exitCode: 0, timedOut: false, stdout: 'OK', stderr: '', cwd: tmpRoot, executable: spec.executable };
  };
  const mockJailedPath = async (r, rel) => path.resolve(r, rel || '.');

  await runSubagent({
    root: tmpRoot,
    agent: 'opencode',
    model: 'anthropic/claude-sonnet-4',
    prompt: 'Implement feature X',
    isolated: true,
    bypassCircuitBreaker: true,
    jailedPath: mockJailedPath,
    launchHeadless: mockLaunchHeadless
  });
  assert.equal(captured[0].args[0], 'run');
  assert.equal(captured[0].args[1], '-m');
  assert.equal(captured[0].args[2], 'anthropic/claude-sonnet-4');

  await runSubagent({
    root: tmpRoot,
    agent: 'claude',
    model: 'sonnet',
    prompt: 'Review PR',
    isolated: true,
    bypassCircuitBreaker: true,
    jailedPath: mockJailedPath,
    launchHeadless: mockLaunchHeadless
  });
  assert.ok(captured[1].args.includes('-p'));
  assert.ok(captured[1].args.includes('--dangerously-skip-permissions'));
  assert.ok(captured[1].args.includes('sonnet'));

  const prevBin = process.env.CUSTOM_HARNESS_BIN;
  const prevArgs = process.env.CUSTOM_HARNESS_ARGS;
  try {
    process.env.CUSTOM_HARNESS_BIN = 'aider';
    process.env.CUSTOM_HARNESS_ARGS = JSON.stringify(['--yes-always', '--model', '{model}', '--message', '{prompt}']);
    await runSubagent({
      root: tmpRoot,
      agent: 'custom',
      model: 'deepseek/deepseek-coder',
      prompt: 'Fix bug Y',
      isolated: true,
      bypassCircuitBreaker: true,
      jailedPath: mockJailedPath,
      launchHeadless: mockLaunchHeadless
    });
    assert.equal(captured[2].executable, 'aider');
    assert.equal(captured[2].args[0], '--yes-always');
    assert.equal(captured[2].args[2], 'deepseek/deepseek-coder');
  } finally {
    if (prevBin === undefined) delete process.env.CUSTOM_HARNESS_BIN;
    else process.env.CUSTOM_HARNESS_BIN = prevBin;
    if (prevArgs === undefined) delete process.env.CUSTOM_HARNESS_ARGS;
    else process.env.CUSTOM_HARNESS_ARGS = prevArgs;
  }
});
