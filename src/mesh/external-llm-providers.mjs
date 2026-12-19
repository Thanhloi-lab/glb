/**
 * external-llm-providers.mjs — External LLM Provider Registry & Credential Discovery for DSH Harness
 * Connects external OpenAI-compatible / Anthropic / Google LLM providers (including NVIDIA NIM)
 * as DSH harness subagents for Cloud Gemini via @deepseek-ai/dsh-llm-pi-ai.
 */

import path from 'node:path';
import { existsSync, promises as fs } from 'node:fs';
import { parseEnv } from 'node:util';
import { loadVaultEntry } from '../security/dpapi-vault.mjs';

export const SUPPORTED_EXTERNAL_APIS = Object.freeze([
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai'
]);

const BUILTIN_PROVIDERS = Object.freeze({
  nvidia: {
    id: 'nvidia',
    displayName: 'NVIDIA NIM',
    api: 'openai-completions',
    baseURL: 'https://integrate.api.nvidia.com/v1',
    apiKeyEnv: 'NVIDIA_API_KEY',
    baseUrlEnv: 'NVIDIA_BASE_URL',
    modelEnv: 'NVIDIA_DEFAULT_MODEL',
    envDirs: [process.env.NVIDIA_ENV_DIR, './.providers/nvidia'].filter(Boolean),
    defaultModels: [
      'z-ai/glm-5.3-flash',
      'moonshotai/kimi-k3.1-pro',
      'nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nvidia/nemotron-3.5-lightning-30b-a3b',
      'mistralai/mistral-large-4-1t-a52b',
      'minimaxai/minimax-m3.1-flash',
      'stepfun-ai/step-5-preview'
    ],
    modelAliases: {
      'glm-5.3-flash': 'z-ai/glm-5.3-flash',
      'glm-5-3-flash': 'z-ai/glm-5.3-flash',
      'z-ai/glm-5-3-flash': 'z-ai/glm-5.3-flash',
      'glm-5.3': 'z-ai/glm-5.3-flash',
      'glm-5-3': 'z-ai/glm-5.3-flash',
      'z-ai/glm-5-3': 'z-ai/glm-5.3-flash',
      'kimi-k3': 'moonshotai/kimi-k3.1-pro',
      'kimi-k3.1-pro': 'moonshotai/kimi-k3.1-pro',
      'moonshotai/kimi-k3': 'moonshotai/kimi-k3.1-pro',
      'nemotron-ultra': 'nvidia/nemotron-3-ultra-550b-a55b',
      'nemotron-super-vl': 'nvidia/nemotron-3.5-super-vl-120b-a12b',
      'nemotron-lightning': 'nvidia/nemotron-3.5-lightning-30b-a3b',
      'mistral-large-4': 'mistralai/mistral-large-4-1t-a52b',
      'minimax-m3.1-flash': 'minimaxai/minimax-m3.1-flash'
    },
    defaultContextWindow: 131072,
    defaultMaxTokens: 8192
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI',
    api: 'openai-completions',
    baseURL: 'https://api.openai.com/v1',
    apiKeyEnv: 'OPENAI_API_KEY',
    baseUrlEnv: 'OPENAI_BASE_URL',
    modelEnv: 'OPENAI_MODEL',
    defaultModels: ['gpt-4.1', 'gpt-4.1-mini', 'o4-mini'],
    defaultContextWindow: 128000,
    defaultMaxTokens: 8192
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter',
    api: 'openai-completions',
    baseURL: 'https://openrouter.ai/api/v1',
    apiKeyEnv: 'OPENROUTER_API_KEY',
    baseUrlEnv: 'OPENROUTER_BASE_URL',
    modelEnv: 'OPENROUTER_MODEL',
    defaultModels: ['deepseek/deepseek-chat', 'anthropic/claude-sonnet-4'],
    defaultContextWindow: 128000,
    defaultMaxTokens: 8192
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic',
    api: 'anthropic-messages',
    baseURL: 'https://api.anthropic.com',
    apiKeyEnv: 'ANTHROPIC_API_KEY',
    baseUrlEnv: 'ANTHROPIC_BASE_URL',
    modelEnv: 'ANTHROPIC_MODEL',
    defaultModels: ['claude-sonnet-4-20250514'],
    defaultContextWindow: 200000,
    defaultMaxTokens: 8192
  },
  google: {
    id: 'google',
    displayName: 'Google Gemini API',
    api: 'google-generative-ai',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    apiKeyEnv: 'GEMINI_API_KEY',
    baseUrlEnv: 'GEMINI_BASE_URL',
    modelEnv: 'GEMINI_MODEL',
    defaultModels: ['gemini-3.8-flash', 'gemini-3.1-pro-preview', 'gemini-3.5-flash-lite'],
    defaultContextWindow: 1000000,
    defaultMaxTokens: 8192
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    api: 'openai-completions',
    baseURL: 'https://api.groq.com/openai/v1',
    apiKeyEnv: 'GROQ_API_KEY',
    baseUrlEnv: 'GROQ_BASE_URL',
    modelEnv: 'GROQ_MODEL',
    defaultModels: ['llama-3.3-70b-versatile'],
    defaultContextWindow: 131072,
    defaultMaxTokens: 8192
  },
  together: {
    id: 'together',
    displayName: 'Together AI',
    api: 'openai-completions',
    baseURL: 'https://api.together.xyz/v1',
    apiKeyEnv: 'TOGETHER_API_KEY',
    baseUrlEnv: 'TOGETHER_BASE_URL',
    modelEnv: 'TOGETHER_MODEL',
    defaultModels: ['deepseek-ai/DeepSeek-V3'],
    defaultContextWindow: 131072,
    defaultMaxTokens: 8192
  },
  external: {
    id: 'external',
    displayName: 'External OpenAI-Compatible LLM',
    api: 'openai-completions',
    baseURL: '',
    apiKeyEnv: 'EXTERNAL_LLM_API_KEY',
    baseUrlEnv: 'EXTERNAL_LLM_BASE_URL',
    modelEnv: 'EXTERNAL_LLM_MODEL',
    defaultModels: [],
    defaultContextWindow: 131072,
    defaultMaxTokens: 8192
  }
});

function sanitizeProviderId(raw) {
  const clean = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'external';
}

function validateHttpUrl(rawUrl, label = 'baseURL') {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error(`External LLM ${label} is required`);
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid external LLM ${label}: ${trimmed}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`External LLM ${label} must use http or https protocol`);
  }
  return trimmed;
}

async function readEnvFileMap(dirPath) {
  if (!dirPath) return {};
  const envFile = path.join(dirPath, '.env');
  if (!existsSync(envFile)) return {};
  try {
    const raw = (await fs.readFile(envFile, 'utf8')).replace(/^\uFEFF/, '');
    return parseEnv(raw);
  } catch {
    return {};
  }
}

async function loadCustomProviderConfigs({ root, bridgeHome } = {}) {
  const merged = {};
  const candidateFiles = [...new Set([
    bridgeHome ? path.join(bridgeHome, '.agents', 'external-llm-providers.json') : null,
    root ? path.join(root, '.agents', 'external-llm-providers.json') : null
  ].filter(Boolean))];
  for (const cfgFile of candidateFiles) {
    if (!existsSync(cfgFile)) continue;
    try {
      const raw = (await fs.readFile(cfgFile, 'utf8')).replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw);
      const map = parsed?.providers && typeof parsed.providers === 'object' ? parsed.providers : parsed;
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        for (const [k, v] of Object.entries(map)) {
          if (v && typeof v === 'object') merged[sanitizeProviderId(k)] = v;
        }
      }
    } catch {}
  }
  return merged;
}

export function isExternalDshProvider(provider, baseUrl) {
  if (typeof baseUrl === 'string' && baseUrl.trim()) return true;
  if (!provider || typeof provider !== 'string') return false;
  const norm = provider.trim().toLowerCase();
  if (!norm || norm === 'deepseek' || norm === 'deepseek-official') return false;
  return true;
}

export async function resolveExternalDshProvider({
  provider = 'auto',
  model = undefined,
  baseUrl = undefined,
  apiKeyEnv = undefined,
  api = undefined,
  root = null,
  bridgeHome = null,
  extraEnvDirs = [],
  optional = false
} = {}) {
  const customConfigs = await loadCustomProviderConfigs({ root, bridgeHome });
  const normReq = String(provider || 'auto').trim().toLowerCase();

  // Auto-discover first configured external provider (NVIDIA first, then custom, then OpenRouter/OpenAI)
  if (normReq === 'auto' || (normReq === 'external' && !baseUrl && !process.env.EXTERNAL_LLM_BASE_URL)) {
    const order = ['nvidia', ...Object.keys(customConfigs).filter(k => k !== 'nvidia'), 'openrouter', 'openai', 'anthropic', 'google', 'groq', 'together'];
    for (const cand of order) {
      try {
        const hit = await resolveExternalDshProvider({
          provider: cand,
          model,
          baseUrl,
          apiKeyEnv,
          api,
          root,
          bridgeHome,
          extraEnvDirs,
          optional: true
        });
        if (hit) return hit;
      } catch {}
    }
    if (optional) return null;
    throw new Error('No configured external LLM provider found (checked NVIDIA NIM in ./.providers/nvidia, .agents/external-llm-providers.json, environment variables, and DPAPI vault).');
  }

  const providerId = sanitizeProviderId(normReq);
  const builtin = BUILTIN_PROVIDERS[providerId] || BUILTIN_PROVIDERS.external;
  const custom = customConfigs[providerId] || {};

  const resolvedApi = String(api || custom.api || builtin.api || 'openai-completions').trim();
  if (!SUPPORTED_EXTERNAL_APIS.includes(resolvedApi)) {
    throw new Error(`Unsupported external LLM api protocol: ${resolvedApi}. Expected one of: ${SUPPORTED_EXTERNAL_APIS.join(', ')}`);
  }

  const keyEnvName = String(apiKeyEnv || custom.apiKeyEnv || builtin.apiKeyEnv || 'EXTERNAL_LLM_API_KEY').trim();
  const baseUrlEnvName = custom.baseUrlEnv || builtin.baseUrlEnv || null;
  const modelEnvName = custom.modelEnv || builtin.modelEnv || null;

  const envDirs = [...new Set([
    ...(Array.isArray(custom.envDirs) ? custom.envDirs : []),
    ...(custom.envDir ? [custom.envDir] : []),
    ...(Array.isArray(builtin.envDirs) ? builtin.envDirs : []),
    bridgeHome,
    ...extraEnvDirs
  ].filter(Boolean))];

  const mergedFileEnv = {};
  const discoveredModels = [];
  for (const dir of envDirs) {
    const fileEnv = await readEnvFileMap(dir);
    for (const [k, v] of Object.entries(fileEnv)) {
      if (!(k in mergedFileEnv) && v) mergedFileEnv[k] = v;
      if (providerId === 'nvidia' && /^MODEL_[A-Z0-9_]+$/i.test(k) && v && !discoveredModels.includes(v.trim())) {
        discoveredModels.push(v.trim());
      }
    }
  }

  const resolvedKey =
    (process.env[keyEnvName] && process.env[keyEnvName].trim()) ||
    (mergedFileEnv[keyEnvName] && mergedFileEnv[keyEnvName].trim()) ||
    loadVaultEntry(keyEnvName) ||
    '';

  if (!resolvedKey) {
    if (optional) return null;
    throw new Error(`External LLM provider "${providerId}" credential missing: ${keyEnvName} not found in process.env, .env (${envDirs.join(', ')}), or DPAPI vault.`);
  }

  const rawBaseUrl =
    (typeof baseUrl === 'string' && baseUrl.trim()) ||
    (baseUrlEnvName && process.env[baseUrlEnvName]?.trim()) ||
    (baseUrlEnvName && mergedFileEnv[baseUrlEnvName]?.trim()) ||
    custom.baseURL ||
    custom.baseUrl ||
    builtin.baseURL ||
    '';

  if (!rawBaseUrl) {
    if (optional) return null;
    throw new Error(`External LLM provider "${providerId}" requires baseUrl (or ${baseUrlEnvName || 'EXTERNAL_LLM_BASE_URL'}).`);
  }
  const resolvedBaseUrl = validateHttpUrl(rawBaseUrl, `${providerId}.baseURL`);

  const aliasMap = { ...(builtin.modelAliases || {}), ...(custom.modelAliases || {}) };
  const resolveAlias = (m) => {
    if (!m || typeof m !== 'string') return '';
    const t = m.trim();
    return aliasMap[t.toLowerCase()] || t;
  };

  const catalogModels = [];
  const pushModel = (m) => {
    const resolved = resolveAlias(m);
    if (resolved && !catalogModels.includes(resolved)) catalogModels.push(resolved);
  };

  if (model) pushModel(model);
  if (custom.defaultModel) pushModel(custom.defaultModel);
  if (modelEnvName && process.env[modelEnvName]) pushModel(process.env[modelEnvName]);
  if (modelEnvName && mergedFileEnv[modelEnvName]) pushModel(mergedFileEnv[modelEnvName]);
  for (const m of (Array.isArray(custom.models) ? custom.models : [])) {
    pushModel(typeof m === 'string' ? m : m?.id);
  }
  for (const m of (Array.isArray(builtin.defaultModels) ? builtin.defaultModels : [])) {
    pushModel(m);
  }
  for (const m of discoveredModels) pushModel(m);

  const selectedModel = resolveAlias(model) || catalogModels[0] || '';
  if (!selectedModel) {
    if (optional) return null;
    throw new Error(`External LLM provider "${providerId}" requires a model name.`);
  }
  pushModel(selectedModel);

  const displayName = String(custom.displayName || builtin.displayName || providerId).trim();
  const defaultContextWindow = Number.isInteger(custom.defaultContextWindow)
    ? custom.defaultContextWindow
    : (builtin.defaultContextWindow || 131072);
  const defaultMaxTokens = Number.isInteger(custom.defaultMaxTokens)
    ? custom.defaultMaxTokens
    : (builtin.defaultMaxTokens || 8192);

  const piAiProfile = {
    displayName,
    api: resolvedApi,
    baseURL: resolvedBaseUrl,
    apiKeyEnv: keyEnvName,
    defaultContextWindow,
    defaultMaxTokens,
    models: catalogModels.map(id => ({ id })),
    ...(custom.headers && typeof custom.headers === 'object' ? { headers: custom.headers } : {})
  };

  return {
    providerId,
    model: selectedModel,
    displayName,
    api: resolvedApi,
    baseURL: resolvedBaseUrl,
    apiKeyEnv: keyEnvName,
    models: catalogModels,
    piAiProvidersConfig: { [providerId]: piAiProfile },
    envVars: { [keyEnvName]: resolvedKey }
  };
}

export async function listExternalLlmProvidersSafe({ root = null, bridgeHome = null } = {}) {
  const customConfigs = await loadCustomProviderConfigs({ root, bridgeHome });
  const ids = [...new Set([...Object.keys(BUILTIN_PROVIDERS), ...Object.keys(customConfigs)])].filter(id => id !== 'external');
  const results = [];
  for (const id of ids) {
    const resolved = await resolveExternalDshProvider({
      provider: id,
      root,
      bridgeHome,
      optional: true
    }).catch(() => null);
    if (resolved) {
      results.push({
        provider: resolved.providerId,
        displayName: resolved.displayName,
        api: resolved.api,
        baseURL: resolved.baseURL,
        apiKeyEnv: resolved.apiKeyEnv,
        defaultModel: resolved.model,
        models: resolved.models,
        configured: true
      });
    }
  }
  return results;
}
