import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp } from 'node:fs/promises';
import { createBridge, cloudSchema } from '../bridge.mjs';

function emptyObjectNodes(node, where, found = []) {
  if (!node || typeof node !== 'object') return found;
  if (Array.isArray(node)) { node.forEach((n, i) => emptyObjectNodes(n, `${where}[${i}]`, found)); return found; }
  if (node.type === 'object' && (!node.properties || Object.keys(node.properties).length === 0)) found.push(where);
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') emptyObjectNodes(v, `${where}.${k}`, found);
  return found;
}

test('gemini compatibility: no advertised tool schema contains an object node without properties', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'schema-compat-'));
  const bridge = await createBridge({ root, secret: 'b'.repeat(64) });
  try {
    const tools = await bridge.getTools();
    const bad = tools.flatMap(t => emptyObjectNodes(t.inputSchema, t.name));
    assert.deepEqual(bad, []);
  } finally {
    await bridge.close?.();
  }
});

test('gemini compatibility: cloudSchema fills empty and bare object nodes', () => {
  const out = cloudSchema({ type: 'object', properties: { list: { type: 'array', items: { type: 'object' } } } });
  assert.deepEqual(emptyObjectNodes(out, 'root'), []);
  assert.ok(Object.keys(cloudSchema({ type: 'object', properties: {} }).properties).length > 0);
});

test('gemini compatibility: advertised schemas contain no additionalProperties anywhere', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'schema-compat-'));
  const bridge = await createBridge({ root, secret: 'c'.repeat(64) });
  try {
    const json = JSON.stringify((await bridge.getTools()).map(t => t.inputSchema));
    assert.equal(json.includes('additionalProperties'), false);
  } finally {
    await bridge.close?.();
  }
});

test('gemini compatibility: advertised schemas contain no empty string enums', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'schema-compat-'));
  const bridge = await createBridge({ root, secret: 'd'.repeat(64) });
  try {
    const tools = await bridge.getTools();
    const emptyEnums = [];
    function scanEnums(node, path) {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach((item, i) => scanEnums(item, `${path}[${i}]`)); return; }
      if (Array.isArray(node.enum)) {
        if (node.enum.some(val => val === '' || (typeof val === 'string' && val.trim().length === 0))) {
          emptyEnums.push(`${path}: enum has empty string`);
        }
      }
      if (node.properties) for (const [k, v] of Object.entries(node.properties)) scanEnums(v, `${path}.${k}`);
      if (node.items) scanEnums(node.items, `${path}.items`);
    }
    for (const t of tools) scanEnums(t.inputSchema, t.name);
    assert.deepEqual(emptyEnums, []);
  } finally {
    await bridge.close?.();
  }
});

test('gemini compliance: instructions and descriptions contain no Terms of Service prohibited flags', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'schema-compat-'));
  const bridge = await createBridge({ root, secret: 'e'.repeat(64) });
  try {
    await bridge.listen(0);
    const initRes = await fetch(`${bridge.url}/mcp/${bridge.secret}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'Gemini', version: '1.0' } }
      })
    });
    const initJson = await initRes.json();
    const instructions = initJson?.result?.instructions || '';
    assert.ok(instructions.length > 0 && instructions.length < 6000, `Instructions length ${instructions.length} should be < 6000`);
    const sInfo = initJson?.result?.serverInfo || {};
    if (sInfo.iconUrl !== undefined) assert.match(sInfo.iconUrl, /^https:\/\//i, 'serverInfo.iconUrl must be https:// when present');
    if (sInfo.logoUrl !== undefined) assert.match(sInfo.logoUrl, /^https:\/\//i, 'serverInfo.logoUrl must be https:// when present');
    assert.equal(instructions.includes('BotGuard'), false);
    assert.equal(instructions.includes('spoof trust'), false);
    assert.equal(instructions.includes('replay BotGuard'), false);
    assert.equal(instructions.includes('--dangerously-skip-permissions'), false);
    assert.equal(instructions.includes('claude-sonnet'), false);
    assert.equal(instructions.includes('gpt-6'), false);

    const tools = await bridge.getTools();
    const subagentTool = tools.find(t => t.name === 'subagent_exec');
    assert.ok(subagentTool);
    assert.equal(subagentTool.description.includes('--dangerously-skip-permissions'), false);
    assert.equal(subagentTool.description.includes('claude-sonnet'), false);
    assert.equal(subagentTool.description.includes('gpt-6'), false);

    // Verify Level 3 core vs full tool profiles both pass schema compatibility and core stays <= 6000 tokens
    const coreTools = await bridge.getTools({ profile: 'core' });
    const fullTools = await bridge.getTools({ profile: 'full' });
    assert.ok(coreTools.length < fullTools.length, 'core profile should expose fewer tools than full profile');
    assert.ok(coreTools.some(t => t.name === 'subagent_exec'), 'core profile must preserve subagent_exec');
    assert.ok(coreTools.some(t => t.name === 'media_vision'), 'core profile must preserve media_vision');
    assert.ok(coreTools.some(t => t.name === 'dsh_exec'), 'core profile must preserve dsh_exec');
    const coreBytes = coreTools.reduce((s, t) => s + JSON.stringify({ name: t.name, description: t.description, inputSchema: t.inputSchema }).length, 0);
    assert.ok(coreBytes <= 24000, `core profile schema (${coreBytes} B) must stay <= 24000 B (~6000 tokens)`);
  } finally {
    await bridge.close?.();
  }
});
