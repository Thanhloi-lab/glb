import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createBridge } from '../bridge.mjs';
import { startGui } from '../gui-server.mjs';
import { querySessionHistory } from '../src/memory/session-history-query.mjs';

const decodeMcp = (res) => JSON.parse(res.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);

test('Phase 2: durable autopilot delivery queue deduplicates deliveryId, survives restart, and tracks queued->claimed->completed', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p2-autopilot-'));
  const secret = 'b'.repeat(64);
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  // Instance 1: enqueue, deduplicate, and claim
  const b1 = await createBridge({ root, secret, home: null, approvalPolicy: 'auto', approval: async () => true });
  await b1.listen(0);
  const gui1 = await startGui({ bridge: b1, getUrl: () => b1.url, port: 0 });
  try {
    const res1 = await fetch(`${gui1.url}/api/autopilot/nudge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: 'sample',
        reason: 'Neon dispatched Task 1',
        prompt: 'Execute Task 1 in TASK_PLAN.md',
        deliveryId: 'neon-task-001'
      })
    });
    assert.equal(res1.status, 200);
    const n1 = await res1.json();
    assert.equal(n1.deliveryId, 'neon-task-001');
    assert.equal(n1.deliveryStatus, 'queued');
    assert.equal(n1.seq, 1);

    // Duplicate deliveryId returns existing entry without incrementing seq
    const resDup = await fetch(`${gui1.url}/api/autopilot/nudge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspace: 'sample',
        reason: 'Duplicate send',
        prompt: 'Execute Task 1 in TASK_PLAN.md',
        deliveryId: 'neon-task-001'
      })
    });
    const nDup = await resDup.json();
    assert.equal(nDup.deduplicated, true);
    assert.equal(nDup.nudgeId, n1.nudgeId);

    // Claim by tab conversation via HTTP /api/autopilot/ack using deliveryId
    const ackRes = await fetch(`${gui1.url}/api/autopilot/ack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deliveryId: 'neon-task-001', conversationId: 'conv-helium-1' })
    });
    assert.equal(ackRes.status, 200);
    const ack = await ackRes.json();
    assert.equal(ack.claimed, true);
    assert.equal(ack.deliveryStatus, 'claimed');
    assert.equal(ack.deliveryId, 'neon-task-001');
  } finally {
    await gui1.close();
    await b1.close();
  }

  // Instance 2 (simulates bridge restart): restores durable queue & seq, completes delivery
  const b2 = await createBridge({ root, secret, home: null, approvalPolicy: 'auto', approval: async () => true });
  await b2.listen(0);
  const gui2 = await startGui({ bridge: b2, getUrl: () => b2.url, port: 0 });
  try {
    const qRes = await fetch(`${gui2.url}/api/autopilot/queue?workspace=sample`);
    assert.equal(qRes.status, 200);
    const qBefore = await qRes.json();
    assert.equal(qBefore.latestSeq, 1);
    assert.equal(qBefore.counts.claimed, 1);
    assert.equal(qBefore.items[0].deliveryId, 'neon-task-001');

    // Complete delivery via HTTP API
    const compRes = await fetch(`${gui2.url}/api/autopilot/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deliveryId: 'neon-task-001',
        ok: true,
        resultSummary: 'Task 1 implemented and typecheck green'
      })
    });
    assert.equal(compRes.status, 200);
    const comp = await compRes.json();
    assert.equal(comp.deliveryStatus, 'completed');

    // Once completed, getAutopilotNudge clears the active nudgeId while preserving latestSeq
    const idleNudge = b2.getAutopilotNudge({ convId: 'conv-helium-1' });
    assert.equal(idleNudge.nudgeId, 0);
    assert.equal(idleNudge.latestSeq, 1);

    // Re-acking a completed delivery returns already_completed
    const reAck = b2.ackAutopilotNudge({ deliveryId: 'neon-task-001', conversationId: 'conv-helium-1' });
    assert.equal(reAck.claimed, false);
    assert.equal(reAck.reason, 'already_completed');

    // Next nudge continues monotonically at seq 2
    const nextNudge = b2.nudgeAutopilot({ workspace: 'sample', prompt: 'Execute Task 2' });
    assert.equal(nextNudge.seq, 2);
  } finally {
    await gui2.close();
    await b2.close();
  }
});

test('Phase 2: memory_record history_query searches audit failures, fix-ledger lessons, and shared-progress concisely', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-p2-history-'));
  const secret = 'd'.repeat(64);
  const bridge = await createBridge({ root, secret, home: null, approvalPolicy: 'auto', approval: async () => true });
  t.after(async () => {
    await bridge.close();
    await fs.rm(root, { recursive: true, force: true });
  });

  // Seed realistic audit, fix-ledger, and shared-progress records
  const agentsDir = path.join(root, '.agents');
  await fs.mkdir(agentsDir, { recursive: true });
  await fs.writeFile(
    path.join(agentsDir, 'remote-audit.jsonl'),
    [
      JSON.stringify({ phase: 'admission', tool: 'dsh_exec', workspace: 'sample', ok: false, time: '2026-12-20T07:18:30Z' }),
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', workspace: 'sample', ok: false, time: '2026-12-20T07:18:32Z', arguments: { executable: 'npm', args: ['run', 'typecheck'] }, error: JSON.stringify({ exitCode: 2, stdout: "error TS2353: 'customerName' does not exist in type 'ReviewSelect'" }) }),
      JSON.stringify({ phase: 'completion', tool: 'dsh_exec', workspace: 'sample', ok: true, time: '2026-12-20T07:19:03Z', arguments: { executable: 'npm', args: ['run', 'typecheck'] } })
    ].join('\n') + '\n',
    'utf8'
  );
  await fs.writeFile(
    path.join(agentsDir, 'fix-ledger.jsonl'),
    JSON.stringify({ id: 'fix-1', errorSignature: 'TS2353 customerName ReviewSelect', rootCause: 'Prisma Review uses reviewerName', solution: 'Replace customerName with reviewerName', state: 'approved', tags: ['prisma', 'ts'] }) + '\n',
    'utf8'
  );
  await fs.writeFile(
    path.join(agentsDir, 'shared-progress.json'),
    JSON.stringify({ version: 1, activeClaims: [{ actor: 'neon', files: ['TASK_PLAN.md'], summary: 'Planning phase' }], milestones: [{ actor: 'helium', summary: 'Fixed ReviewSelect column', at: '2026-12-20T07:19:03Z' }], recentLearnings: [] }),
    'utf8'
  );

  // Direct query helper test
  const direct = await querySessionHistory({ root, workspace: 'sample', onlyErrors: true, query: 'customerName', limit: 10 });
  assert.equal(direct.ok, true);
  assert.equal(direct.summary.matchedAuditEntries, 1);
  assert.match(direct.entries[0].error, /TS2353/);
  assert.equal(direct.fixLessons.length, 1);
  assert.equal(direct.sharedProgress.milestones?.length ?? direct.sharedProgress.recentMilestones.length, 1);

  // End-to-end via MCP memory_record({ action: "history_query" })
  const mcpRes = decodeMcp(await bridge.call('memory_record', {
    action: 'history_query',
    onlyErrors: true,
    query: 'TS2353',
    tool: 'dsh_exec',
    limit: 5
  }));
  assert.equal(mcpRes.ok, true);
  assert.equal(mcpRes.entries.length, 1);
  assert.equal(mcpRes.entries[0].tool, 'dsh_exec');
  assert.equal(mcpRes.fixLessons[0].id, 'fix-1');
});
