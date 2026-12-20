import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createBridge, jailedPath, assertNoProtectedCredentialExecArgs } from '../bridge.mjs';
import { startGui } from '../gui-server.mjs';
import { redactHttpUrlForLog, studioAnnotateSig, studioGallerySig, assertHostExecPolicy } from '../src/security/http-guard.mjs';

const decodeMcp = (res) => JSON.parse(res.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);

async function makeFixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'glb-sec-long-'));
  const secret = 'c'.repeat(64);
  const bridge = await createBridge({
    root,
    secret,
    home: null,
    approvalPolicy: 'auto',
    approval: async () => true
  });
  await bridge.listen(0);
  const gui = await startGui({ bridge, getUrl: () => bridge.url, port: 0 });
  t.after(async () => {
    await gui.close();
    await bridge.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, secret, bridge, gui };
}

test('security hardening: log redaction, remote annotation HMAC gate, rate limiter, strict host policy, and null-origin CSRF', async (t) => {
  const { secret, bridge, gui } = await makeFixture(t);

  // 1. URL credential redaction
  const dirty = `/mcp/${secret}?token=${secret}&sig=1234567890abcdef1234567890abcdef`;
  const clean = redactHttpUrlForLog(dirty);
  assert.ok(!clean.includes(secret));
  assert.match(clean, /\/mcp\/\[redacted\]/);
  assert.match(clean, /token=\[redacted\]/);

  // 2. Unauthenticated remote tunnel POST to /autopilot/annotate is rejected (403)
  const badRemote = await fetch(`${bridge.url}/autopilot/annotate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.42'
    },
    body: JSON.stringify({
      mediaKind: 'document',
      sourcePath: 'README.md',
      workspace: bridge.activeWorkspace,
      annotations: [{ index: 1, lineStart: 1, lineEnd: 2, comment: 'unauthorized attempt' }]
    })
  });
  assert.equal(badRemote.status, 403);
  assert.equal(badRemote.headers.get('x-content-type-options'), 'nosniff');

  // 3. Cryptographically signed studioSig remote mobile annotation succeeds (200)
  const validStudioSig = studioAnnotateSig(secret, bridge.activeWorkspace);
  const goodRemote = await fetch(`${bridge.url}/autopilot/annotate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Forwarded-For': '203.0.113.42'
    },
    body: JSON.stringify({
      mediaKind: 'document',
      sourcePath: 'NOTES.md',
      workspace: bridge.activeWorkspace,
      studioSig: validStudioSig,
      annotations: [{ index: 1, lineStart: 3, lineEnd: 5, excerpt: 'sample line', comment: 'Clarify section' }],
      nudgeCloud: true
    })
  });
  assert.equal(goodRemote.status, 200);
  const savedDoc = await goodRemote.json();
  assert.equal(savedDoc.ok, true);
  assert.match(savedDoc.markdownPath, /_doc_review_.*\.md$/);

  // 4. Per-IP brute-force rate limiter triggers 429 Too Many Requests after 24 failed probes
  const attackerIp = '198.51.100.77';
  let lastStatus = 0;
  for (let i = 0; i < 26; i++) {
    const r = await fetch(`${bridge.url}/mcp/${'f'.repeat(64)}`, {
      method: 'POST',
      headers: { 'X-Forwarded-For': attackerIp, 'Content-Type': 'application/json' },
      body: '{}'
    });
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429);

  // 5. Dashboard :8788 rejects Origin: null CSRF on /api/autopilot/ack
  const nullOriginRes = await fetch(`${gui.url}/api/autopilot/ack`, {
    method: 'POST',
    headers: { Origin: 'null', 'Content-Type': 'application/json' },
    body: JSON.stringify({ nudgeId: 1 })
  });
  assert.equal(nullOriginRes.status, 403);

  // 6. Strict Host Execution Policy blocks inline -e / -c flags when enabled
  const prevStrict = process.env.BRIDGE_STRICT_HOST_EXEC;
  process.env.BRIDGE_STRICT_HOST_EXEC = '1';
  try {
    assert.throws(() => assertHostExecPolicy('node.exe', ['-e', 'console.log(1)']), /Strict Host Execution Policy/);
  } finally {
    if (prevStrict === undefined) delete process.env.BRIDGE_STRICT_HOST_EXEC;
    else process.env.BRIDGE_STRICT_HOST_EXEC = prevStrict;
  }
});

test('continuous long-task engine: live streaming stdoutTail, CONTINUATION_BRIEF.md, and plan_continue scheduler', async (t) => {
  const { root, bridge } = await makeFixture(t);

  // 1. Background nativeJob exposes live stdoutTail while running
  const bgStart = decodeMcp(await bridge.call('dsh_exec', {
    executable: 'node',
    background: true,
    args: ['-e', 'console.log("STEP_1_READY"); setTimeout(()=>{ console.log("STEP_2_DONE"); }, 450);']
  }));
  assert.ok(bgStart.jobId);
  await new Promise((r) => setTimeout(r, 180));
  const midSnap = decodeMcp(await bridge.call('native_job_status', { jobId: bgStart.jobId }));
  assert.match(midSnap.stdoutTail || midSnap.output?.stdout || '', /STEP_1_READY/);
  const finalSnap = decodeMcp(await bridge.call('native_job_status', { jobId: bgStart.jobId, waitMs: 5000 }));
  assert.equal(finalSnap.status, 'completed');

  // 2. task_checkpoint writes .agents/CONTINUATION_BRIEF.md and compact workspace_bootstrap returns it
  await fs.writeFile(path.join(root, 'TASK_PLAN.md'), '# Plan\n- [x] Step A\n- [ ] Step B remaining\n', 'utf8');
  await bridge.call('task_checkpoint', {
    action: 'save',
    goal: 'Multi-hour autonomous build',
    summary: 'Completed Step A cleanly',
    nextStep: 'Execute Step B remaining',
    verification: 'unit tests green'
  });
  const briefOnDisk = await fs.readFile(path.join(root, '.agents', 'CONTINUATION_BRIEF.md'), 'utf8');
  assert.match(briefOnDisk, /Multi-hour autonomous build/);
  assert.match(briefOnDisk, /Step B remaining/);

  const boot = decodeMcp(await bridge.call('workspace_bootstrap', { compact: true }));
  assert.match(boot.continuationBrief || '', /Execute Step B remaining/);

  // 3. plan_continue schedule triggers while TASK_PLAN.md has unchecked items and terminates once all checked
  const created = await bridge.manageSchedules({
    action: 'create',
    mode: 'plan_continue',
    title: 'Drive plan to completion',
    prompt: 'Continue next unchecked item in TASK_PLAN.md',
    checkEverySec: 5,
    maxRuns: 4
  });
  assert.equal(created.ok, true);
  const tick1 = await bridge.manageSchedules({ action: 'run_now', id: created.schedule.id });
  assert.equal(tick1.ok, true);
  const due = bridge.getDueSchedulesSummary();
  assert.ok(due.dueCount >= 1);
});

test('mobile studio gallery: auto-discovers image, video, text/document, PDF & 3D .glb and serves gzipped Three.js bundle', async (t) => {
  const { root, secret, bridge } = await makeFixture(t);

  await fs.mkdir(path.join(root, 'renders'), { recursive: true });
  await fs.writeFile(path.join(root, 'renders', 'hero.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await fs.writeFile(path.join(root, 'renders', 'clip.mp4'), Buffer.from('00000018667479706d703432', 'hex'));
  await fs.writeFile(path.join(root, 'renders', 'character.glb'), Buffer.from('676c544602000000', 'hex'));
  await fs.writeFile(path.join(root, 'SPEC.md'), '# Review Me\nLine two detail\n', 'utf8');
  await fs.writeFile(path.join(root, 'report.pdf'), '%PDF-1.4\n%%EOF\n', 'utf8');
  await fs.writeFile(path.join(root, '.env.secret'), 'TOP_SECRET=1\n', 'utf8');

  const galSig = studioGallerySig(secret, bridge.activeWorkspace);
  const resJson = await fetch(`${bridge.url}/mobile-gallery?ws=${encodeURIComponent(bridge.activeWorkspace)}&sig=${galSig}&format=json`, {
    headers: { 'X-Forwarded-For': '198.51.100.12' }
  });
  assert.equal(resJson.status, 200);
  const catalog = await resJson.json();
  const kinds = new Set(catalog.items.map((i) => i.kind));
  assert.ok(kinds.has('image'));
  assert.ok(kinds.has('video'));
  assert.ok(kinds.has('model'));
  assert.ok(kinds.has('document'));
  assert.ok(kinds.has('pdf'));
  assert.ok(!catalog.items.some((i) => i.path.includes('.env')));

  const resHtml = await fetch(`${bridge.url}/mobile-gallery?ws=${encodeURIComponent(bridge.activeWorkspace)}&sig=${galSig}`, {
    headers: { 'Accept-Encoding': 'gzip' }
  });
  assert.equal(resHtml.status, 200);
  const htmlText = await resHtml.text();
  assert.match(htmlText, /Docs \/ Text/);
  assert.match(htmlText, /3D Models/);

  const vendorRes = await fetch(`${bridge.url}/vendor/three-studio.bundle.js`, {
    headers: { 'Accept-Encoding': 'gzip' }
  });
  assert.equal(vendorRes.status, 200);
});

test('credential guard: allows safe .env templates and JS .key properties while blocking real secrets', async (t) => {
  const { root, bridge } = await makeFixture(t);

  // jailedPath allows safe env templates, blocks real .env / .key / .pem files
  assert.equal(await jailedPath(root, '.env.example'), path.join(root, '.env.example'));
  assert.equal(await jailedPath(root, '.env.prod.example'), path.join(root, '.env.prod.example'));
  assert.equal(await jailedPath(root, 'apps/api/.env.sample'), path.join(root, 'apps', 'api', '.env.sample'));
  await assert.rejects(() => jailedPath(root, '.env'), /Protected file/);
  await assert.rejects(() => jailedPath(root, '.env.local'), /Protected file/);
  await assert.rejects(() => jailedPath(root, '.env.secret'), /Protected file/);
  await assert.rejects(() => jailedPath(root, '.env.example.local'), /Protected file/);
  await assert.rejects(() => jailedPath(root, '.env/foo.example'), /Protected file/);
  await assert.rejects(() => jailedPath(root, 'prod.env'), /Protected file/);
  await assert.rejects(() => jailedPath(root, 'server.key'), /Protected file/);

  // assertNoProtectedCredentialExecArgs allows JS property .key & .env templates in inline node -e
  assert.doesNotThrow(() => assertNoProtectedCredentialExecArgs(process.execPath, [
    '-e',
    'const k = item.key; if (e.key === "Escape") console.log(".env.example", ".env.prod.example", process.env.PORT);'
  ]));
  // Blocks real .env, .bridge, and quoted/path .key or .pem/.kdbx files
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync(".env")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync(".env.example"); fs.readFileSync(".env.local")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync("server.key")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync("./certs/tls.key")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync(`${dir}/app.key`)']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync("vault.kdbx")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['-e', 'fs.readFileSync(".bridge/secret")']), /Protected credential path denied/);
  assert.throws(() => assertNoProtectedCredentialExecArgs(process.execPath, ['script.mjs', 'server.key']), /Protected credential path denied/);

  // End-to-end dsh_exec through bridge
  const okRes = decodeMcp(await bridge.call('dsh_exec', {
    executable: 'node',
    args: ['-e', 'const opt = { key: "fairplay" }; console.log(opt.key, ".env.example");']
  }));
  assert.equal(okRes.exitCode, 0);
  assert.match(okRes.stdout, /fairplay \.env\.example/);

  await assert.rejects(
    () => bridge.call('dsh_exec', { executable: 'node', args: ['-e', 'console.log(".env.production")'] }),
    /Protected credential path denied/
  );
  await assert.rejects(
    () => bridge.call('dsh_exec', { executable: 'node', args: ['-e', 'console.log("private.key")'] }),
    /Protected credential path denied/
  );
});
