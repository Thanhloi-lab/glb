export function redactor(extra = []) {
  const values = [
    ...extra,
    ...Object.entries(process.env)
      .filter(([k]) => /(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i.test(k))
      .map(([, v]) => v)
  ]
    .filter((v) => typeof v === 'string' && v.length >= 8 && !/^(true|false|null|undefined|none|auto|manual|read_auto|localhost|127\.0\.0\.1)$/i.test(v))
    .sort((a, b) => b.length - a.length);

  const clean = (s) =>
    values
      .reduce((acc, v) => acc.split(v).join('[REDACTED]'), s)
      .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
      .replace(/(https?:\/\/[^\/\s:@]+:)[^\/\s@]+(@)/gi, '$1[REDACTED]$2')
      .replace(
        /(?<![A-Za-z0-9_])((?:api[_-]?key|x-bridge-secret|x-api-key|prompts[_-]?api[_-]?key|(?:auth|access|refresh|id|mcp|bot|session|client)[_-]?token|token|password|passwd|secret|client[_-]?secret)(?:['"]?\s*[=:]\s*['"]?|\s*=\s*['"]?))(?!(?:null|undefined|true|false|none|auto|manual|localhost)\b)(?!(?:process|req|res|args|cfg|config|url|self|os|sys|window|document|headers|params|query|body|options|opts|state|ctx|this)\.)[A-Za-z0-9._~+\/!@#$%^&*-]{8,}(?![(\[A-Za-z0-9_.])/gi,
        '$1[REDACTED]'
      )
      .replace(/(\bBearer\s+)[A-Za-z0-9._~+\/-]{20,}=*/gi, '$1[REDACTED]')
      .replace(/(\/mcp\/)[a-f0-9]{64}\b/gi, '$1[REDACTED]')
      .replace(
        /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|hf_[A-Za-z0-9]{24,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g,
        '[REDACTED]'
      );

  function walk(v) {
    if (typeof v === 'string') return clean(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      if (v instanceof Date || v instanceof RegExp || Buffer.isBuffer(v)) return v;
      return Object.fromEntries(
        Object.entries(v)
          .filter(([k]) => !k.startsWith('__') && k !== 'constructor' && k !== 'prototype')
          .map(([k, x]) => [k, walk(x)])
      );
    }
    return v;
  }
  return walk;
}
