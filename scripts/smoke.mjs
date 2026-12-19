import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { sdk } from '../src/infra/dependencies.mjs';
import { createBridge } from '../bridge.mjs';

const root = process.env.SMOKE_ROOT ?? await fs.mkdtemp(path.join(os.tmpdir(), 'computer-mcp-smoke-'));
await fs.mkdir(root, { recursive: true });
const secret = 'b'.repeat(64);
const calls = [];

const bridge = await createBridge({
  root,
  secret,
  home: null,
  approvalPolicy: 'auto',
  approval: async () => true
});
await bridge.listen(0);

const { Client } = await sdk('@modelcontextprotocol/sdk', '/client/index.js');
const { StreamableHTTPClientTransport } = await sdk('@modelcontextprotocol/sdk', '/client/streamableHttp.js');
const client = new Client({ name: 'computer-mcp-first-run-smoke', version: '1.0.0' });
const transport = new StreamableHTTPClientTransport(new URL(`${bridge.url}/mcp/${secret}`));

async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  calls.push(name);
  assert.ok(!r.isError, `Tool ${name} failed: ${JSON.stringify(r)}`);
  return r.content.map((c) => c.text ?? '').join('\n');
}

try {
  await client.connect(transport);
  const listed = (await client.listTools()).tools;
  for (const name of ['read_file', 'read_files', 'write_file', 'list_dir', 'dsh_exec', 'batch_action', 'list_workspaces', 'workspace_bootstrap']) {
    assert.ok(listed.some((t) => t.name === name), `Expected core MCP tool: ${name}`);
  }
  for (const t of listed) {
    assert.ok((t.description || '').length < 1024, `Cloud Gemini description limit exceeded on ${t.name}`);
  }

  await call('write_file', { path: 'hello.txt', content: 'first-try smoke check' });
  assert.match(await call('read_file', { path: 'hello.txt' }), /first-try smoke check/);
  await call('batch_action', {
    edits: [{ path: 'hello.txt', old_string: 'smoke check', new_string: 'verified' }]
  });
  assert.match(await call('read_files', { paths: ['hello.txt'] }), /first-try verified/);
  assert.match(await call('list_dir', {}), /hello\.txt/);
  const execOut = await call('dsh_exec', { executable: 'node', args: ['-e', 'console.log("EXEC_OK", process.versions.node)'] });
  assert.match(execOut, /EXEC_OK/);

  const auditLines = (await fs.readFile(path.join(root, '.agents/remote-audit.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(JSON.parse);
  assert.ok(auditLines.filter((e) => e.phase === 'completion').every((e) => e.ok !== false));

  console.log(JSON.stringify({
    status: 'PASS',
    toolCount: listed.length,
    callsExecuted: calls.length,
    verifiedTools: calls
  }, null, 2));
} finally {
  await transport.close().catch(() => {});
  await client.close().catch(() => {});
  await new Promise((r) => setTimeout(r, 120));
  await bridge.close().catch(() => {});
  await new Promise((r) => setTimeout(r, 120));
  if (!process.env.SMOKE_ROOT) {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}
