/**
 * tool-hygiene.mjs — Pragmatic MCP boundary hygiene for web/lightweight models.
 *
 * Implements three independent, low-overhead safeguards:
 *  1. Argument healing for string-encoded scalars/arrays/enums/objects before schema validation.
 *  2. Actionable schema validation error messages (backward-compatible prefix "Invalid arguments").
 *  3. Advisory repeat-tool loop reminder at thresholds 3, 5, 8 + enriched spill-locator metadata.
 */

import { createHash } from 'node:crypto';

function tryParseJson(raw) {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, value: undefined };
  }
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

const STRICT_NO_COERCE_FIELDS = new Set(['max_chars', 'max_total_chars']);

function healValueForProp(raw, prop, keyName = '') {
  if (!prop || typeof prop !== 'object') return { changed: false, value: raw };
  if (STRICT_NO_COERCE_FIELDS.has(keyName)) return { changed: false, value: raw };

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    const parsed = tryParseJson(trimmed);

    if (Array.isArray(prop.enum)) {
      if (prop.enum.includes(raw)) return { changed: false, value: raw };
      if (parsed.ok && prop.enum.includes(parsed.value)) {
        return { changed: true, value: parsed.value };
      }
    }

    if (prop.type === 'boolean' && parsed.ok && typeof parsed.value === 'boolean') {
      return { changed: true, value: parsed.value };
    }

    if (prop.type === 'integer' && parsed.ok && typeof parsed.value === 'number' && Number.isSafeInteger(parsed.value)) {
      const withinMin = prop.minimum === undefined || parsed.value >= prop.minimum;
      const withinMax = prop.maximum === undefined || parsed.value <= prop.maximum;
      if (withinMin && withinMax) return { changed: true, value: parsed.value };
    }

    if (prop.type === 'number' && parsed.ok && typeof parsed.value === 'number' && Number.isFinite(parsed.value)) {
      const withinMin = prop.minimum === undefined || parsed.value >= prop.minimum;
      const withinMax = prop.maximum === undefined || parsed.value <= prop.maximum;
      if (withinMin && withinMax) return { changed: true, value: parsed.value };
    }

    if (prop.type === 'array' && parsed.ok && Array.isArray(parsed.value)) {
      return { changed: true, value: parsed.value };
    }

    if (prop.type === 'object' && parsed.ok && isPlainObject(parsed.value)) {
      const nested = healObjectAgainstSchema(parsed.value, prop);
      return { changed: true, value: nested.args };
    }

    return { changed: false, value: raw };
  }

  if (prop.type === 'object' && isPlainObject(raw) && isPlainObject(prop.properties)) {
    const nested = healObjectAgainstSchema(raw, prop);
    if (nested.healedFields.length > 0) {
      return { changed: true, value: nested.args };
    }
  }

  return { changed: false, value: raw };
}

function healObjectAgainstSchema(args, schema, prefix = '') {
  if (!isPlainObject(args) || !isPlainObject(schema?.properties)) {
    return { args, healedFields: [] };
  }
  let next = null;
  const healedFields = [];
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (!Object.hasOwn(args, key)) continue;
    const raw = args[key];
    const res = healValueForProp(raw, prop, key);
    if (res.changed) {
      next ??= { ...args };
      next[key] = res.value;
      healedFields.push(prefix ? `${prefix}.${key}` : key);
    }
  }
  return { args: next ?? args, healedFields };
}

/**
 * Heals string-encoded MCP arguments against a JSON Schema object.
 * Leaves already well-formed objects untouched (preserves reference).
 */
export function healToolArguments(args, schema) {
  return healObjectAgainstSchema(args, schema);
}

/**
 * Formats an actionable schema error while keeping the "Invalid arguments" prefix
 * expected by existing callers and tests.
 */
export function formatSchemaValidationError(toolName, key, value, propSchema) {
  if (!propSchema) {
    return `Invalid arguments: unknown parameter "${key}" for ${toolName}`;
  }
  const actualType = Array.isArray(value) ? 'array' : (value === null ? 'null' : typeof value);
  const parts = [`Invalid arguments: parameter "${key}" for ${toolName}`];
  if (propSchema.enum) {
    parts.push(`must be one of [${propSchema.enum.slice(0, 16).join(', ')}]`);
  } else if (propSchema.type === 'integer') {
    const bounds = [];
    if (propSchema.minimum !== undefined) bounds.push(`>= ${propSchema.minimum}`);
    if (propSchema.maximum !== undefined) bounds.push(`<= ${propSchema.maximum}`);
    parts.push(`expected integer${bounds.length ? ` (${bounds.join(', ')})` : ''}`);
  } else if (propSchema.type === 'array') {
    const itemType = propSchema.items?.type || 'any';
    parts.push(`expected array<${itemType}>`);
  } else if (propSchema.type) {
    parts.push(`expected ${propSchema.type}`);
  }
  parts.push(`(got ${actualType})`);
  return parts.join(' ');
}

const DEFAULT_EXEMPT_REPEAT_TOOLS = new Set([
  'activity_stream',
  'native_job_status',
  'list_workspaces',
  'workspace_bootstrap'
]);

function stableCanonicalString(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(stableCanonicalString).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => `${JSON.stringify(k)}:${stableCanonicalString(val[k])}`).join(',') + '}';
}

/**
 * Advisory loop-hygiene guard: tracks consecutive identical tool calls per session
 * and emits non-blocking reminders at thresholds [3, 5, 8] (and every +3 thereafter).
 */
export function createRepeatToolTracker({
  thresholds = [3, 5, 8],
  maxSessions = 128,
  exemptTools = DEFAULT_EXEMPT_REPEAT_TOOLS
} = {}) {
  const thresholdSet = new Set(thresholds);
  const maxThreshold = thresholds.length ? Math.max(...thresholds) : 8;
  const sessions = new Map();

  function observe({ sessionKey = 'default', toolName, args, ok = true }) {
    if (!toolName || exemptTools.has(toolName)) return null;
    const key = String(sessionKey || 'default');
    const sigHash = createHash('sha256')
      .update(`${toolName}|${stableCanonicalString(args ?? {})}`)
      .digest('hex')
      .slice(0, 16);

    const prev = sessions.get(key);
    let count = 1;
    if (prev && prev.sigHash === sigHash) {
      count = prev.count + 1;
      prev.count = count;
      prev.lastOk = ok;
    } else {
      sessions.delete(key);
      sessions.set(key, { sigHash, toolName, count: 1, lastOk: ok });
      while (sessions.size > maxSessions) {
        const oldest = sessions.keys().next().value;
        if (oldest === undefined) break;
        sessions.delete(oldest);
      }
    }

    const shouldWarn = thresholdSet.has(count) || (count > maxThreshold && (count - maxThreshold) % 3 === 0);
    if (!shouldWarn) return null;

    return {
      count,
      tool: toolName,
      advisory: `[LOOP_HYGIENE x${count}] You have called ${toolName} with identical arguments ${count} times in a row${ok ? '' : ' (latest failed)'}. Inspect the prior output, verify schema/file state, or change strategy instead of repeating the same call.`
    };
  }

  function reset(sessionKey) {
    if (sessionKey === undefined) sessions.clear();
    else sessions.delete(String(sessionKey || 'default'));
  }

  return { observe, reset };
}

/**
 * Safely attaches an advisory field to an MCP tool result without corrupting JSON payloads.
 */
export function attachAdvisoryNotice(result, fieldName, message) {
  if (!result || !Array.isArray(result.content) || !message) return result;
  const idx = result.content.findIndex((b) => b?.type === 'text' && typeof b.text === 'string');
  if (idx < 0) return result;
  const raw = result.content[idx].text;
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isPlainObject(parsed)) {
        const nextContent = result.content.slice();
        nextContent[idx] = { ...result.content[idx], text: JSON.stringify({ ...parsed, [fieldName]: message }) };
        return { ...result, content: nextContent };
      }
    } catch {}
  }
  const nextContent = result.content.slice();
  nextContent[idx] = { ...result.content[idx], text: `${raw}\n\n${message}` };
  return { ...result, content: nextContent };
}

/**
 * Enriches an offloaded spill payload with deterministic locator metadata (lines, bytes, spillId, nextSlice).
 */
export function enrichSpillPayload(offloaded, fullText, cacheRel, entryId = '') {
  const textStr = typeof fullText === 'string' ? fullText : '';
  const totalBytes = Buffer.byteLength(textStr, 'utf8');
  const totalLines = textStr.length === 0 ? 0 : textStr.split(/\r?\n/).length;
  const spillId = entryId ? `spill-${String(entryId).slice(0, 8)}` : `spill-${createHash('sha256').update(cacheRel).digest('hex').slice(0, 8)}`;
  const endLine = Math.min(120, Math.max(1, totalLines));
  return {
    ...offloaded,
    spillId,
    spillPath: cacheRel,
    totalBytes,
    totalLines,
    nextSlice: {
      tool: 'read_files',
      paths: [cacheRel],
      start_line: 1,
      end_line: endLine
    }
  };
}
