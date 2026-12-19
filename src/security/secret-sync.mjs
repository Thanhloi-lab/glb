/**
 * secret-sync.mjs — Reversible Secret Scrubbing & Local Re-Hydration for Peer/Snapshot Sync
 * Adapted from h3ma209/Blitz (src/core/cloud_sync/tree.rs: merge_secret_values).
 * Keeps host-bound DPAPI & MCP path credentials off wire snapshots while restoring local values on pull.
 */

export const VAULT_PLACEHOLDER_PREFIX = '$vault:';

const SECRET_KEY_RX = /^(?:dpapi|api[_-]?key|x[_-]?api[_-]?key|x[_-]?bridge[_-]?secret|(?:auth|access|refresh|mcp|bot|session|client)[_-]?(?:key|secret|cred)|bearer|password|passwd)$/i;
const MCP_URL_TAIL_RX = /^(https?:\/\/[^/\s]+\/mcp\/)([a-f0-9]{16,128})(\/?.*)$/i;
const MCP_PLACEHOLDER_TAIL_RX = /^(https?:\/\/[^/\s]+\/mcp\/)(\$vault:[A-Za-z0-9_.:-]+|\[REDACTED\])(\/?.*)$/i;

function isSafeKey(k) {
  return k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
}

function normalizePlaceholderId(pathParts) {
  return pathParts
    .map((p) => String(p).replace(/[^A-Za-z0-9_]/g, '_').toUpperCase())
    .filter(Boolean)
    .join('.');
}

export function isSecretFieldName(fieldName) {
  return typeof fieldName === 'string' && SECRET_KEY_RX.test(fieldName.trim());
}

export function isPlaceholderOrRedacted(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return trimmed === '' || trimmed === '[REDACTED]' || trimmed.startsWith(VAULT_PLACEHOLDER_PREFIX);
}

export function scrubSecretsForSync(input, pathParts = []) {
  if (Array.isArray(input)) {
    return input.map((item, idx) => scrubSecretsForSync(item, [...pathParts, String(idx)]));
  }
  if (!input || typeof input !== 'object') return input;

  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (!isSafeKey(k)) continue;
    const nextPath = [...pathParts, k];
    if (typeof v === 'string') {
      if (isSecretFieldName(k) && v.trim() !== '' && !isPlaceholderOrRedacted(v)) {
        out[k] = `${VAULT_PLACEHOLDER_PREFIX}${normalizePlaceholderId(nextPath)}`;
        continue;
      }
      const urlMatch = v.match(MCP_URL_TAIL_RX);
      if (urlMatch) {
        out[k] = `${urlMatch[1]}${VAULT_PLACEHOLDER_PREFIX}${normalizePlaceholderId([...nextPath, 'MCP_KEY'])}${urlMatch[3]}`;
        continue;
      }
      out[k] = v;
    } else if (v && typeof v === 'object') {
      out[k] = scrubSecretsForSync(v, nextPath);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function mergeSecretValues(incoming, localCurrent) {
  if (Array.isArray(incoming)) {
    const localArr = Array.isArray(localCurrent) ? localCurrent : [];
    return incoming.map((item, idx) => mergeSecretValues(item, localArr[idx]));
  }
  if (!incoming || typeof incoming !== 'object') return incoming;

  const localObj = localCurrent && typeof localCurrent === 'object' ? localCurrent : {};
  const out = {};

  for (const [k, incVal] of Object.entries(incoming)) {
    if (!isSafeKey(k)) continue;
    const locVal = localObj[k];

    if (typeof incVal === 'string') {
      if ((isSecretFieldName(k) || incVal.startsWith(VAULT_PLACEHOLDER_PREFIX) || incVal === '[REDACTED]') && isPlaceholderOrRedacted(incVal)) {
        out[k] = typeof locVal === 'string' && !isPlaceholderOrRedacted(locVal) ? locVal : incVal;
        continue;
      }
      const maskedUrl = incVal.match(MCP_PLACEHOLDER_TAIL_RX);
      const localUrl = typeof locVal === 'string' ? locVal.match(MCP_URL_TAIL_RX) : null;
      if (maskedUrl && localUrl) {
        out[k] = `${maskedUrl[1]}${localUrl[2]}${maskedUrl[3]}`;
        continue;
      }
      out[k] = incVal;
    } else if (incVal && typeof incVal === 'object') {
      out[k] = mergeSecretValues(incVal, locVal);
    } else {
      out[k] = incVal;
    }
  }

  for (const [k, locVal] of Object.entries(localObj)) {
    if (!isSafeKey(k) || Object.prototype.hasOwnProperty.call(out, k)) continue;
    if (isSecretFieldName(k) && typeof locVal === 'string' && !isPlaceholderOrRedacted(locVal)) {
      out[k] = locVal;
    }
  }
  return out;
}
