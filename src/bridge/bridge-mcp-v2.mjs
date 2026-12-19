/**
 * bridge-mcp-v2.mjs — Model Context Protocol 2026-07-28 Stateless Core & Extensions Adapter
 * Dual-serves MCP 2026-07-28 (stateless header routing, SEP-2549 ttlMs/cacheScope,
 * SEP-2106 JSON Schema 2020-12 outputSchema/structuredContent, Tasks lifecycle, and Elicitation)
 * alongside legacy 2025-11-25 / 2024-11-05 sessions without breaking Cloud Gemini schemas.
 */

import { randomUUID, createHash, createHmac, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { isIpDenied } from '../security/egress-proxy.mjs';

export const MCP_SPEC_2026_07_28 = '2026-07-28';
export const MCP_APPS_SPEC_VERSION = '2026-01-26';
export const MCP_APPS_MIME = 'text/html;profile=mcp-app';
export const MCP_SPEC_2025_11_25 = '2025-11-25';
export const MCP_SPEC_2024_11_05 = '2024-11-05';
export const SUPPORTED_MCP_VERSIONS = Object.freeze([
  MCP_SPEC_2026_07_28,
  MCP_SPEC_2025_11_25,
  '2025-06-18',
  '2025-03-26',
  MCP_SPEC_2024_11_05
]);

export const TOOL_OUTPUT_SCHEMAS = Object.freeze({
  dsh_ptc: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      dshVersion: { type: 'string' },
      isolation: { type: 'string' },
      callsUsed: { type: 'integer' },
      maxCalls: { type: 'integer' },
      durationMs: { type: 'number' },
      sdkBytes: { type: 'integer' },
      capabilities: { type: 'array', items: { type: 'string' } },
      touchedFiles: { type: 'array', items: { type: 'string' } },
      logs: { type: 'array', items: { type: 'string' } },
      error: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          message: { type: 'string' },
          toolName: { type: 'string' }
        }
      }
    },
    required: ['ok']
  },
  read_files: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      returned_files: { type: 'integer' },
      has_more: { type: 'boolean' },
      files: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            start_line: { type: 'integer' },
            end_line: { type: 'integer' },
            total_lines: { type: 'integer' },
            content: { type: 'string' },
            truncated: { type: 'boolean' }
          }
        }
      }
    }
  },
  batch_action: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      plan_updated: { type: 'boolean' },
      files_written: { type: 'array', items: { type: 'string' } },
      edits_applied: { type: 'array', items: { type: 'string' } }
    }
  },
  task_scheduler: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      ok: { type: 'boolean' },
      action: { type: 'string' }
    }
  },
  native_job_status: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      jobId: { type: 'string' },
      workspace: { type: 'string' },
      status: { type: 'string', enum: ['running', 'completed', 'failed', 'cancelled'] }
    },
    required: ['status']
  },
  workspace_bootstrap: {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      activeWorkspace: { type: 'string' },
      root: { type: 'string' }
    }
  }
});

export function negotiateMcpProtocolVersion(req, parsedBody = null, sessionRecord = null) {
  const headerVer = typeof req?.headers?.['mcp-protocol-version'] === 'string'
    ? req.headers['mcp-protocol-version'].trim()
    : '';
  const initVer = parsedBody?.method === 'initialize' && typeof parsedBody?.params?.protocolVersion === 'string'
    ? parsedBody.params.protocolVersion.trim()
    : '';
  const requested = headerVer || initVer || sessionRecord?.protocolVersion || '';
  if (requested === MCP_SPEC_2026_07_28) {
    return { protocolVersion: MCP_SPEC_2026_07_28, stateless: true };
  }
  if (SUPPORTED_MCP_VERSIONS.includes(requested)) {
    return { protocolVersion: requested, stateless: false };
  }
  return { protocolVersion: MCP_SPEC_2025_11_25, stateless: false };
}

export function decorateListWithCacheMeta(listResponse, protocolVersion, { ttlMs = 60000, cacheScope = 'private' } = {}) {
  if (!listResponse || typeof listResponse !== 'object') return listResponse;
  if (protocolVersion !== MCP_SPEC_2026_07_28) return listResponse;
  return {
    ...listResponse,
    ttlMs,
    cacheScope
  };
}

export function attachOutputSchemasForV2(toolsList, protocolVersion, sessionProfile = 'cloud') {
  if (!Array.isArray(toolsList)) return toolsList;
  if (protocolVersion !== MCP_SPEC_2026_07_28 || sessionProfile === 'cloud' || sessionProfile === 'cloud_fast') return toolsList;
  return toolsList.map((toolDef) => {
    const outSchema = TOOL_OUTPUT_SCHEMAS[toolDef.name];
    return outSchema ? { ...toolDef, outputSchema: outSchema } : toolDef;
  });
}

export function attachStructuredOutput(toolName, toolResult, protocolVersion) {
  if (protocolVersion !== MCP_SPEC_2026_07_28 || !toolResult || toolResult.isError) return toolResult;
  if (!TOOL_OUTPUT_SCHEMAS[toolName] || toolResult.structuredContent !== undefined) return toolResult;
  const firstText = toolResult.content?.find((c) => c?.type === 'text' && typeof c.text === 'string')?.text;
  if (!firstText) return toolResult;
  const trimmed = firstText.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return toolResult;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ...toolResult, structuredContent: parsed };
    }
  } catch {}
  return toolResult;
}

export async function handleMcpTasksRpc(body, { listJobs, getJob, cancelJob } = {}) {
  const method = body?.method;
  const id = body?.id ?? null;
  if (!method || !['tasks/list', 'tasks/get', 'tasks/cancel'].includes(method)) return null;

  try {
    if (method === 'tasks/list') {
      const jobs = (await listJobs?.()) ?? [];
      const tasks = jobs.map((j) => ({
        taskId: j.jobId,
        status: j.status === 'running' ? 'working' : j.status,
        workspace: j.workspace,
        createdAt: j.createdAt ? new Date(j.createdAt).toISOString() : undefined,
        finishedAt: j.finishedAt ? new Date(j.finishedAt).toISOString() : undefined
      }));
      return { jsonrpc: '2.0', id, result: { tasks, ttlMs: 5000, cacheScope: 'private' } };
    }
    const taskId = String(body?.params?.taskId ?? body?.params?.jobId ?? '').trim();
    if (!taskId) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'taskId is required' } };
    }
    if (method === 'tasks/get') {
      const job = await getJob?.(taskId);
      if (!job) {
        return { jsonrpc: '2.0', id, error: { code: -32004, message: `Unknown task: ${taskId}` } };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          taskId: job.jobId,
          status: job.status === 'running' ? 'working' : job.status,
          workspace: job.workspace,
          output: job.output ?? null,
          createdAt: job.createdAt ? new Date(job.createdAt).toISOString() : undefined,
          finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : undefined
        }
      };
    }
    if (method === 'tasks/cancel') {
      const cancelled = await cancelJob?.(taskId);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          taskId,
          status: cancelled?.status ?? 'cancelled'
        }
      };
    }
  } catch (err) {
    return { jsonrpc: '2.0', id, error: { code: -32603, message: String(err?.message || err) } };
  }
  return null;
}

export function buildElicitationApprovalParams(message, { mode = 'form', url = '' } = {}) {
  const cleanMessage = String(message || 'Approve requested workspace operation?').slice(0, 1000);
  if (mode === 'url') {
    if (!url || !/^https?:\/\//i.test(url)) throw new Error('Valid http/https URL required for URL elicitation');
    return {
      mode: 'url',
      elicitationId: randomUUID(),
      message: cleanMessage,
      url
    };
  }
  return {
    mode: 'form',
    message: cleanMessage,
    requestedSchema: {
      type: 'object',
      properties: {
        approved: {
          type: 'boolean',
          title: 'Approve operation',
          description: 'Confirm whether Computer MCP should execute this action',
          default: true
        }
      },
      required: ['approved']
    }
  };
}

export async function tryClientElicitationApproval(mcpServer, clientCapabilities, message, signal) {
  if (!mcpServer || typeof mcpServer.request !== 'function' || !clientCapabilities?.elicitation) {
    return null;
  }
  try {
    const params = buildElicitationApprovalParams(message, { mode: 'form' });
    const response = await mcpServer.request(
      { method: 'elicitation/create', params },
      { type: 'object' },
      signal ? { signal } : undefined
    );
    if (response?.action === 'accept' && response?.content?.approved === true) return true;
    if (response?.action === 'decline' || response?.action === 'cancel' || response?.content?.approved === false) return false;
    return null;
  } catch {
    return null;
  }
}

// --- MCP Apps (ext-apps 2026-01-26) Standardized Interactive Studio UIs ---
export function buildMcpAppsResources({ baseUrl = 'http://127.0.0.1:8788', workspace = 'mcp' } = {}) {
  const origin = String(baseUrl || 'http://127.0.0.1:8788').replace(/\/+$/, '');
  const ws = encodeURIComponent(String(workspace || 'mcp'));
  return [
    {
      uri: `ui://computer-mcp/audio-studio?ws=${ws}`,
      name: 'Computer MCP Audio Review Studio',
      description: 'Interactive waveform annotator, loudness meter, and Audacity CLI review studio.',
      mimeType: MCP_APPS_MIME,
      _meta: { ui: { specVersion: MCP_APPS_SPEC_VERSION, iframeSrc: `${origin}/audio-studio?ws=${ws}`, prefersBorder: true } }
    },
    {
      uri: `ui://computer-mcp/studio-view?ws=${ws}`,
      name: 'Computer MCP Studio Media & 3D Gallery',
      description: 'Interactive image/video compare slider and Three.js GLB turntable viewer.',
      mimeType: MCP_APPS_MIME,
      _meta: { ui: { specVersion: MCP_APPS_SPEC_VERSION, iframeSrc: `${origin}/studio-view?ws=${ws}`, prefersBorder: true } }
    }
  ];
}

export function attachMcpAppsMeta(toolResult, uiResourceUri, { title = 'Computer MCP Studio' } = {}) {
  if (!toolResult || typeof toolResult !== 'object' || !uiResourceUri) return toolResult;
  return {
    ...toolResult,
    _meta: {
      ...(toolResult._meta || {}),
      ui: {
        resourceUri: uiResourceUri,
        title,
        specVersion: MCP_APPS_SPEC_VERSION
      }
    }
  };
}

export function renderMcpAppBridgeHtml({ title, iframeSrc }) {
  const safeTitle = String(title || 'Computer MCP App').replace(/[<>&"]/g, '');
  const safeSrc = String(iframeSrc || '').replace(/[<>"']/g, '');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>html,body,iframe{margin:0;padding:0;width:100%;height:100%;border:0;background:#0b0e14;color:#fff;font-family:system-ui,sans-serif;}</style></head><body><iframe src="${safeSrc}" sandbox="allow-scripts allow-same-origin allow-forms"></iframe></body></html>`;
}

// --- ETag Tool-Call & Resource Versioning (SEP-2549 Extension) ---
export function computeWeakEtag(payload) {
  const raw = typeof payload === 'string' ? payload : JSON.stringify(payload ?? null);
  const digest = createHash('sha256').update(raw).digest('base64url').slice(0, 22);
  return `W/"${digest}"`;
}

export function checkIfNoneMatch(ifNoneMatchHeader, etag) {
  if (!ifNoneMatchHeader || !etag) return false;
  const norm = (s) => String(s).trim().replace(/^W\//i, '');
  const target = norm(etag);
  return String(ifNoneMatchHeader)
    .split(',')
    .some((part) => part.trim() === '*' || norm(part) === target);
}

export function decorateWithEtag(result, protocolVersion, ifNoneMatchHeader = '') {
  if (!result || typeof result !== 'object' || protocolVersion !== MCP_SPEC_2026_07_28) return result;
  const etag = computeWeakEtag(result);
  if (ifNoneMatchHeader && checkIfNoneMatch(ifNoneMatchHeader, etag)) {
    return { notModified: true, etag, cacheScope: 'private' };
  }
  return { ...result, etag };
}

// --- Server-Initiated Push Events / Webhook Subscriptions ---
export function createMcpEventSubscriptions({ maxSubscriptions = 64 } = {}) {
  const subs = new Map();

  function validateWebhookUrl(rawUrl) {
    let parsed;
    try { parsed = new URL(String(rawUrl || '')); } catch { throw new Error('Invalid webhook URL'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Webhook URL must be http or https');
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
    if (host === 'localhost' || host.endsWith('.localhost') || isIpDenied(host)) {
      throw new Error('Webhook URL cannot target loopback or private CIDR');
    }
    return parsed.href;
  }

  function subscribe({ topic = '*', webhookUrl = '', secret = '' } = {}) {
    if (subs.size >= maxSubscriptions) throw new Error('Max event subscriptions reached');
    const cleanTopic = String(topic || '*').trim().slice(0, 64);
    const cleanUrl = webhookUrl ? validateWebhookUrl(webhookUrl) : '';
    const id = `sub-${randomUUID().slice(0, 12)}`;
    const record = { id, topic: cleanTopic, webhookUrl: cleanUrl, secret: String(secret || ''), createdAt: new Date().toISOString() };
    subs.set(id, record);
    return { subscriptionId: id, topic: cleanTopic, webhookUrl: cleanUrl, createdAt: record.createdAt };
  }

  function unsubscribe(subscriptionId) {
    return subs.delete(String(subscriptionId || ''));
  }

  function list() {
    return [...subs.values()].map(({ id, topic, webhookUrl, createdAt }) => ({ subscriptionId: id, topic, webhookUrl, createdAt }));
  }

  function buildSignedPayload(topic, eventData, secret = '') {
    const body = JSON.stringify({ topic, timestamp: new Date().toISOString(), data: eventData });
    const sig = secret ? createHmac('sha256', secret).update(body).digest('hex') : '';
    return { body, signature: sig ? `sha256=${sig}` : '' };
  }

  return { subscribe, unsubscribe, list, buildSignedPayload };
}

export async function handleMcpEventsRpc(body, registry) {
  const method = body?.method;
  const id = body?.id ?? null;
  if (!registry || !method || !['events/subscribe', 'events/unsubscribe', 'events/list'].includes(method)) return null;
  try {
    if (method === 'events/list') {
      return { jsonrpc: '2.0', id, result: { subscriptions: registry.list() } };
    }
    if (method === 'events/subscribe') {
      const sub = registry.subscribe(body?.params || {});
      return { jsonrpc: '2.0', id, result: sub };
    }
    if (method === 'events/unsubscribe') {
      const removed = registry.unsubscribe(body?.params?.subscriptionId);
      return { jsonrpc: '2.0', id, result: { removed } };
    }
  } catch (err) {
    return { jsonrpc: '2.0', id, error: { code: -32602, message: String(err?.message || err) } };
  }
  return null;
}

// --- DPoP (RFC 9449 Demonstrating Proof-of-Possession) Sender-Constrained Identity ---
function base64UrlDecodeJson(seg) {
  return JSON.parse(Buffer.from(seg, 'base64url').toString('utf8'));
}

export function computeJwkThumbprint(jwk) {
  if (!jwk || typeof jwk !== 'object') throw new Error('Invalid JWK');
  let canonical;
  if (jwk.kty === 'OKP') {
    canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x });
  } else if (jwk.kty === 'EC') {
    canonical = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  } else {
    throw new Error(`Unsupported DPoP JWK kty: ${jwk.kty}`);
  }
  return createHash('sha256').update(canonical).digest('base64url');
}

export function verifyDpopProof(dpopJwt, { method = 'POST', url = '', expectedJkt = '', maxAgeSec = 120, nowSec = Math.floor(Date.now() / 1000), replayCache = null } = {}) {
  try {
    const parts = String(dpopJwt || '').split('.');
    if (parts.length !== 3) return { ok: false, reason: 'malformed_jwt' };
    const [hdrB64, payB64, sigB64] = parts;
    const header = base64UrlDecodeJson(hdrB64);
    const payload = base64UrlDecodeJson(payB64);
    if (header.typ !== 'dpop+jwt' || !header.jwk) return { ok: false, reason: 'invalid_header' };
    if (!['EdDSA', 'ES256'].includes(header.alg)) return { ok: false, reason: 'unsupported_alg' };
    if (String(payload.htm || '').toUpperCase() !== String(method).toUpperCase()) return { ok: false, reason: 'htm_mismatch' };
    if (url && String(payload.htu || '') !== String(url)) return { ok: false, reason: 'htu_mismatch' };
    if (!payload.jti || !Number.isFinite(payload.iat)) return { ok: false, reason: 'missing_claims' };
    if (Math.abs(nowSec - payload.iat) > maxAgeSec) return { ok: false, reason: 'iat_expired' };

    const jkt = computeJwkThumbprint(header.jwk);
    if (expectedJkt && jkt !== expectedJkt) return { ok: false, reason: 'jkt_mismatch' };

    const pubKey = createPublicKey({ key: header.jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${hdrB64}.${payB64}`, 'utf8');
    const sigBuf = Buffer.from(sigB64, 'base64url');
    const verified = header.alg === 'EdDSA'
      ? cryptoVerify(null, signingInput, pubKey, sigBuf)
      : cryptoVerify('sha256', signingInput, { key: pubKey, dsaEncoding: 'ieee-p1363' }, sigBuf);
    if (!verified) return { ok: false, reason: 'invalid_signature' };

    if (replayCache instanceof Set) {
      if (replayCache.has(payload.jti)) return { ok: false, reason: 'jti_replay' };
      replayCache.add(payload.jti);
      if (replayCache.size > 4096) {
        const first = replayCache.values().next().value;
        replayCache.delete(first);
      }
    }
    return { ok: true, jkt, jti: payload.jti, iat: payload.iat };
  } catch (err) {
    return { ok: false, reason: 'verify_exception', error: String(err?.message || err) };
  }
}

// --- Progressive Discovery (server/discover & tools/discover) ---
export function handleMcpDiscoverRpc(body, { serverName = 'Computer MCP', toolsList = [], skillsCount = 0, baseUrl = '' } = {}) {
  const method = body?.method;
  const id = body?.id ?? null;
  if (!method || !['server/discover', 'tools/discover'].includes(method)) return null;

  const query = String(body?.params?.query || '').trim().toLowerCase();
  const domainFilter = String(body?.params?.domain || '').trim().toLowerCase();
  const classify = (name) => {
    if (/^(read|write|edit|glob|grep|code_|file_outline|check_syntax|git_|snapshot)/.test(name)) return 'coding';
    if (/^(dsh_|run_command|batch_action|subagent|native_job|job_)/.test(name)) return 'execution';
    if (/^(memory_|task_|activity_|workspace_|list_workspaces|select_workspace|harness_skills)/.test(name)) return 'orchestration';
    if (/^(verify_artifact|web_perf|autoslide|smartdocs)/.test(name)) return 'studios-qa';
    return 'general';
  };

  const compactTools = (toolsList || [])
    .map((t) => ({ name: t.name, domain: classify(t.name), summary: String(t.description || '').split('.')[0].slice(0, 140) }))
    .filter((t) => (!domainFilter || t.domain === domainFilter) && (!query || t.name.toLowerCase().includes(query) || t.summary.toLowerCase().includes(query)));

  if (method === 'tools/discover') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: compactTools,
        totalAvailable: toolsList.length,
        ttlMs: 60000,
        cacheScope: 'private'
      }
    };
  }

  return {
    jsonrpc: '2.0',
    id,
    result: {
      serverName,
      protocolVersions: SUPPORTED_MCP_VERSIONS,
      capabilities: {
        statelessCore: true,
        mcpApps: MCP_APPS_SPEC_VERSION,
        etagCaching: true,
        pushEvents: true,
        dpopAuth: true,
        progressiveDiscovery: true,
        codeModePtc: true
      },
      domains: ['coding', 'execution', 'orchestration', 'studios-qa'],
      toolCount: toolsList.length,
      skillsCount,
      mcpApps: buildMcpAppsResources({ baseUrl }),
      ttlMs: 60000,
      cacheScope: 'private'
    }
  };
}

let defaultEventSubs = null;
export async function handleMcpV2ExtensionsRpc(body, { listJobs, getJob, cancelJob, serverName, toolsList, skillsCount = 49, baseUrl = '' } = {}) {
  const tasksOut = await handleMcpTasksRpc(body, { listJobs, getJob, cancelJob });
  if (tasksOut) return tasksOut;
  const discOut = handleMcpDiscoverRpc(body, { serverName, toolsList, skillsCount, baseUrl });
  if (discOut) return discOut;
  defaultEventSubs ??= createMcpEventSubscriptions();
  return handleMcpEventsRpc(body, defaultEventSubs);
}

