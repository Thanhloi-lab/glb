/**
 * dpapi-vault.mjs — Windows DPAPI User-Scoped Credential Vault & Non-Blocking TTL Cache
 * Stores encrypted provider keys at .agents/dpapi-vault.json using CurrentUser DPAPI
 * with mtime+TTL in-memory caching and async worker warm-up to prevent event-loop stalls.
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const moduleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DEFAULT_VAULT_FILE = path.join(moduleDir, '.agents', 'dpapi-vault.json');
export const DEFAULT_VAULT_CACHE_TTL_MS = 300_000;

const vaultCache = new Map();

function resolvePowerShellBin() {
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const psPath = path.join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(psPath) ? psPath : 'powershell.exe';
}

const UNPROTECT_PS_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  '$enc = [Console]::In.ReadToEnd().Trim()',
  '$sec = ConvertTo-SecureString -String $enc',
  '$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)',
  'try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }'
].join('; ');

export function isValidVaultKeyName(name) {
  return typeof name === 'string' && /^[A-Z0-9_]{2,64}$/.test(name);
}

export function clearVaultCache(vaultFile = null) {
  if (!vaultFile) {
    vaultCache.clear();
    return;
  }
  const norm = path.resolve(vaultFile);
  for (const k of vaultCache.keys()) {
    if (k.startsWith(norm + '::')) vaultCache.delete(k);
  }
}

function makeCacheKey(vaultFile, keyName) {
  return `${path.resolve(vaultFile)}::${keyName}`;
}

function readCachedPlain(vaultFile, keyName, mtimeMs, cipher) {
  const hit = vaultCache.get(makeCacheKey(vaultFile, keyName));
  if (!hit) return null;
  if (hit.mtimeMs !== mtimeMs || hit.cipher !== cipher || Date.now() > hit.expiresAt) {
    vaultCache.delete(makeCacheKey(vaultFile, keyName));
    return null;
  }
  return hit.plain;
}

function writeCachedPlain(vaultFile, keyName, mtimeMs, cipher, plain, ttlMs = DEFAULT_VAULT_CACHE_TTL_MS) {
  vaultCache.set(makeCacheKey(vaultFile, keyName), {
    mtimeMs,
    cipher,
    plain,
    expiresAt: Date.now() + Math.max(1000, ttlMs)
  });
}

export function dpapiProtectString(plainText) {
  if (typeof plainText !== 'string' || !plainText) throw new Error('Non-empty value required');
  if (process.platform !== 'win32') throw new Error('DPAPI protection requires Windows');
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$raw = [Console]::In.ReadToEnd()',
    '$sec = ConvertTo-SecureString -String $raw -AsPlainText -Force',
    '[Console]::Out.Write((ConvertFrom-SecureString -SecureString $sec))'
  ].join('; ');
  return execFileSync(resolvePowerShellBin(), ['-NoProfile', '-NonInteractive', '-Command', script], {
    input: plainText,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  }).trim();
}

export function dpapiUnprotectString(cipherText) {
  if (typeof cipherText !== 'string' || !/^[0-9a-fA-F]+$/.test(cipherText.trim())) {
    throw new Error('Invalid DPAPI cipher payload');
  }
  if (process.platform !== 'win32') return '';
  return execFileSync(resolvePowerShellBin(), ['-NoProfile', '-NonInteractive', '-Command', UNPROTECT_PS_SCRIPT], {
    input: cipherText.trim(),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10000
  });
}

export function dpapiUnprotectStringAsync(cipherText) {
  if (typeof cipherText !== 'string' || !/^[0-9a-fA-F]+$/.test(cipherText.trim())) {
    return Promise.reject(new Error('Invalid DPAPI cipher payload'));
  }
  if (process.platform !== 'win32') return Promise.resolve('');
  return new Promise((resolve, reject) => {
    const child = execFile(
      resolvePowerShellBin(),
      ['-NoProfile', '-NonInteractive', '-Command', UNPROTECT_PS_SCRIPT],
      { encoding: 'utf8', windowsHide: true, timeout: 10000 },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout || '')))
    );
    child.stdin?.end(cipherText.trim());
  });
}

export function saveVaultEntry(keyName, plainValue, vaultFile = DEFAULT_VAULT_FILE, ttlMs = DEFAULT_VAULT_CACHE_TTL_MS) {
  if (!isValidVaultKeyName(keyName)) throw new Error('Invalid vault key identifier');
  const encrypted = dpapiProtectString(plainValue);
  fs.mkdirSync(path.dirname(vaultFile), { recursive: true });
  let existing = {};
  if (fs.existsSync(vaultFile)) {
    try { existing = JSON.parse(fs.readFileSync(vaultFile, 'utf8')); } catch {}
  }
  existing[keyName] = { dpapi: encrypted, updatedAt: new Date().toISOString() };
  fs.writeFileSync(vaultFile, JSON.stringify(existing, null, 2) + '\n', 'utf8');
  const stat = fs.statSync(vaultFile);
  writeCachedPlain(vaultFile, keyName, stat.mtimeMs, encrypted, plainValue, ttlMs);
  return { ok: true, keyName, updatedAt: existing[keyName].updatedAt };
}

export function loadVaultEntry(keyName, vaultFile = DEFAULT_VAULT_FILE, ttlMs = DEFAULT_VAULT_CACHE_TTL_MS) {
  if (!isValidVaultKeyName(keyName) || !fs.existsSync(vaultFile)) return '';
  try {
    const stat = fs.statSync(vaultFile);
    const store = JSON.parse(fs.readFileSync(vaultFile, 'utf8'));
    const cipher = store?.[keyName]?.dpapi;
    if (!cipher) return '';
    const cached = readCachedPlain(vaultFile, keyName, stat.mtimeMs, cipher);
    if (cached !== null) return cached;
    const plain = dpapiUnprotectString(cipher);
    writeCachedPlain(vaultFile, keyName, stat.mtimeMs, cipher, plain, ttlMs);
    return plain;
  } catch {
    return '';
  }
}

export async function loadVaultEntryAsync(keyName, vaultFile = DEFAULT_VAULT_FILE, ttlMs = DEFAULT_VAULT_CACHE_TTL_MS) {
  if (!isValidVaultKeyName(keyName) || !fs.existsSync(vaultFile)) return '';
  try {
    const stat = await fs.promises.stat(vaultFile);
    const store = JSON.parse(await fs.promises.readFile(vaultFile, 'utf8'));
    const cipher = store?.[keyName]?.dpapi;
    if (!cipher) return '';
    const cached = readCachedPlain(vaultFile, keyName, stat.mtimeMs, cipher);
    if (cached !== null) return cached;
    const plain = await dpapiUnprotectStringAsync(cipher);
    writeCachedPlain(vaultFile, keyName, stat.mtimeMs, cipher, plain, ttlMs);
    return plain;
  } catch {
    return '';
  }
}

export async function warmVaultCache(vaultFile = DEFAULT_VAULT_FILE, ttlMs = DEFAULT_VAULT_CACHE_TTL_MS) {
  if (!fs.existsSync(vaultFile)) return { warmed: 0 };
  try {
    const store = JSON.parse(await fs.promises.readFile(vaultFile, 'utf8'));
    const keys = Object.keys(store || {}).filter(isValidVaultKeyName);
    await Promise.all(keys.map((k) => loadVaultEntryAsync(k, vaultFile, ttlMs)));
    return { warmed: keys.length };
  } catch {
    return { warmed: 0 };
  }
}

export function probeLocalOpenAiEndpoint(baseUrl = 'http://127.0.0.1:11434/v1', timeoutMs = 1200) {
  return new Promise((resolve) => {
    try {
      const parsed = new URL(baseUrl.replace(/\/+$/, '') + '/models');
      if (parsed.protocol !== 'http:') return resolve({ available: false, baseUrl, models: [] });
      const req = http.get(parsed, { timeout: timeoutMs }, (res) => {
        const chunks = [];
        let bytes = 0;
        res.on('data', (c) => { bytes += c.length; if (bytes <= 65536) chunks.push(c); });
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve({ available: false, baseUrl, models: [] });
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const models = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
            resolve({ available: models.length > 0, baseUrl: baseUrl.replace(/\/+$/, ''), models });
          } catch { resolve({ available: false, baseUrl, models: [] }); }
        });
      });
      req.on('timeout', () => { req.destroy(); resolve({ available: false, baseUrl, models: [] }); });
      req.on('error', () => resolve({ available: false, baseUrl, models: [] }));
    } catch {
      resolve({ available: false, baseUrl, models: [] });
    }
  });
}
