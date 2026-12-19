/**
 * http-diagnose.mjs — Deterministic Zero-LLM Transport & HTTP Failure Classifier
 * Adapted from h3ma209/Blitz (src/core/diagnose.rs: diagnose_response, DiagnosisFixAction).
 */

export const KNOWN_LOCAL_PORTS = Object.freeze({
  8288: 'Qwen Image Studio',
  8490: 'VideoCraft Engineering Studio',
  8588: 'SmartComic Studio',
  8688: 'AnatomyForge 3D Studio',
  8787: 'Computer MCP Bridge',
  8788: 'Computer MCP Dashboard',
  8798: 'Note Phone MCP',
  8808: 'S22 Phone MCP',
  11434: 'Ollama Local LLM',
  11436: 'Jev Notary Gate'
});

export function extractJsonErrorSummary(bodyText) {
  const raw = String(bodyText || '').trim();
  if (!raw || (raw[0] !== '{' && raw[0] !== '[')) return { summary: '', missingKeys: [] };
  try {
    const parsed = JSON.parse(raw);
    const missingKeys = [];
    if (Array.isArray(parsed?.detail)) {
      const msgs = [];
      for (const item of parsed.detail) {
        if (Array.isArray(item?.loc) && item.loc.length > 0) {
          const field = String(item.loc[item.loc.length - 1]);
          if (/missing|required/i.test(String(item.msg || item.type || ''))) missingKeys.push(field);
        }
        if (item?.msg) msgs.push(String(item.msg));
      }
      return { summary: msgs.slice(0, 3).join('; '), missingKeys };
    }
    const msg =
      (typeof parsed?.error === 'string' && parsed.error) ||
      (typeof parsed?.error?.message === 'string' && parsed.error.message) ||
      (typeof parsed?.message === 'string' && parsed.message) ||
      (typeof parsed?.detail === 'string' && parsed.detail) ||
      '';
    const m = msg.match(/(?:missing|required)\s+(?:field|property|parameter|key)s?\s*[:'"`]\s*([A-Za-z0-9_.-]+)/i);
    if (m) missingKeys.push(m[1]);
    return { summary: msg.slice(0, 200), missingKeys };
  } catch {
    return { summary: '', missingKeys: [] };
  }
}

function getHeaderCI(headers, target) {
  if (!headers || typeof headers !== 'object') return '';
  const low = target.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === low) return Array.isArray(v) ? v.join(', ') : String(v ?? '');
  }
  return '';
}

export function diagnoseHttpFailure({
  url = '',
  method = 'GET',
  requestHeaders = {},
  status = 0,
  responseHeaders = {},
  bodyText = '',
  errorCode = '',
  errorMessage = '',
  funnelState = ''
} = {}) {
  let parsedUrl = null;
  try { parsedUrl = url ? new URL(url) : null; } catch {}
  const host = parsedUrl?.hostname?.toLowerCase() || '';
  const port = Number(parsedUrl?.port || (parsedUrl?.protocol === 'https:' ? 443 : 80));
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  const errCombined = `${errorCode} ${errorMessage}`;

  if (isLoopback && parsedUrl?.protocol === 'https:' && /EPROTO|WRONG_VERSION_NUMBER|TLS|SSL/i.test(errCombined)) {
    const httpUrl = `http://${parsedUrl.host}${parsedUrl.pathname}${parsedUrl.search}`;
    return {
      matched: true,
      ruleId: 'localhost_tls_mismatch',
      severity: 'error',
      summary: `HTTPS handshake failed against plain-HTTP loopback port :${port}`,
      fixAction: { kind: 'SwitchLocalhostHttp', targetUrl: httpUrl }
    };
  }

  if (/ECONNREFUSED/i.test(errCombined)) {
    const svc = isLoopback && KNOWN_LOCAL_PORTS[port] ? KNOWN_LOCAL_PORTS[port] : `endpoint :${port}`;
    return {
      matched: true,
      ruleId: 'connection_refused',
      severity: 'error',
      summary: `${svc} is not listening on ${host || '127.0.0.1'}:${port}`,
      fixAction: { kind: 'StartStudioService', service: svc, port }
    };
  }

  if (host.endsWith('.ts.net') && (/Funnel OFF/i.test(funnelState) || status === 502 || status === 504 || /ENOTFOUND|ETIMEDOUT/i.test(errCombined))) {
    return {
      matched: true,
      ruleId: 'tailscale_funnel_or_peer_offline',
      severity: 'warn',
      summary: /Funnel OFF/i.test(funnelState)
        ? `Public Funnel is disabled on ${host} (Tailnet-only mode)`
        : `Tailscale peer ${host} returned ${status || errorCode || 'timeout'}`,
      fixAction: { kind: 'EnableTailscaleFunnel', host }
    };
  }

  if (status === 401 || status === 403) {
    const hasAuth = Boolean(getHeaderCI(requestHeaders, 'authorization') || /\/mcp\/[a-f0-9]{16,}/i.test(url));
    return {
      matched: true,
      ruleId: 'auth_rejected',
      severity: 'error',
      summary: hasAuth ? `Credentials rejected (${status}) on ${parsedUrl?.pathname || url}` : `Missing authentication (${status})`,
      fixAction: { kind: 'EnableBearerAuth' }
    };
  }

  if (status === 405) {
    const allow = getHeaderCI(responseHeaders, 'allow');
    const suggested = allow.split(',').map((s) => s.trim()).filter(Boolean)[0] || 'POST';
    return {
      matched: true,
      ruleId: 'method_not_allowed',
      severity: 'error',
      summary: `HTTP ${method} is not allowed${allow ? ` (Allow: ${allow})` : ''}`,
      fixAction: { kind: 'SwitchMethod', method: suggested }
    };
  }

  if (status === 415) {
    return {
      matched: true,
      ruleId: 'unsupported_media_type',
      severity: 'error',
      summary: 'Endpoint requires Content-Type: application/json',
      fixAction: { kind: 'SetHeader', header: 'Content-Type', value: 'application/json' }
    };
  }

  if (status === 429) {
    const retrySec = Number(getHeaderCI(responseHeaders, 'retry-after')) || 5;
    return {
      matched: true,
      ruleId: 'rate_limited',
      severity: 'warn',
      summary: `Rate limited (429); retry after ${retrySec}s`,
      fixAction: { kind: 'RespectRetryAfter', retryAfterSec: retrySec }
    };
  }

  if (status === 400 || status === 422) {
    const parsedErr = extractJsonErrorSummary(bodyText);
    return {
      matched: true,
      ruleId: 'validation_error',
      severity: 'error',
      summary: parsedErr.summary || `Request payload validation failed (${status})`,
      fixAction: { kind: 'AddBodyJsonKeys', keys: parsedErr.missingKeys }
    };
  }

  return { matched: false, ruleId: 'none', severity: 'info', summary: '', fixAction: null };
}
