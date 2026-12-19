#!/usr/bin/env node
/**
 * egress-proxy.mjs — Zero-Secret Egress Firewall & Phantom-Token Credential Injection Proxy
 * Inspired by paradigmxyz/iron-proxy & NVIDIA OpenShell/nono.
 *
 * Capabilities:
 *  - Default-deny domain allowlist (exact host or *.suffix).
 *  - Upstream DNS-rebinding & IMDS/loopback/RFC1918 CIDR blocking before dialing.
 *  - Boundary-level phantom-token injection: workloads hold opaque `mcp_phantom_<id>` tokens;
 *    real secrets (from dpapi-vault.mjs or explicit secret map) are swapped ONLY at egress
 *    when the destination matches the secret's allowedHosts.
 *  - Structured JSONL audit trail (.agents/egress-audit.jsonl) with zero plaintext secret leakage.
 */

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadVaultEntry } from './dpapi-vault.mjs';

export const DEFAULT_DENY_CIDRS = Object.freeze([
  '127.0.0.0/8',
  '10.0.0.0/8',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '169.254.0.0/16',
  '0.0.0.0/8',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
  'fd00:ec2::254/128',
  'fd20:ce::254/128'
]);

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

function expandIpv6(ip) {
  let addr = ip.toLowerCase();
  if (addr.startsWith('::ffff:') && addr.includes('.')) {
    return null;
  }
  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;
  let value = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    value = (value << 16n) | BigInt(parseInt(g, 16));
  }
  return value;
}

export function ipMatchesCidr(rawIp, cidr) {
  if (!rawIp || !cidr || !cidr.includes('/')) return false;
  const ip = String(rawIp).trim().replace(/^\[|\]$/g, '');
  const [netStr, prefixStr] = cidr.split('/');
  const prefix = Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0) return false;

  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) {
    return ipMatchesCidr(ip.slice(7), cidr);
  }
  if (net.isIPv4(ip) && net.isIPv4(netStr)) {
    if (prefix > 32) return false;
    const ipInt = ipv4ToInt(ip);
    const netInt = ipv4ToInt(netStr);
    if (ipInt === null || netInt === null) return false;
    const mask = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
    return ((ipInt & mask) >>> 0) === ((netInt & mask) >>> 0);
  }
  if (net.isIPv6(ip) && net.isIPv6(netStr)) {
    if (prefix > 128) return false;
    const ipVal = expandIpv6(ip);
    const netVal = expandIpv6(netStr);
    if (ipVal === null || netVal === null) return false;
    const shift = BigInt(128 - prefix);
    return (ipVal >> shift) === (netVal >> shift);
  }
  return false;
}

export function isHostAllowed(host, allowDomains = []) {
  const clean = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!clean) return false;
  for (const rawRule of allowDomains) {
    const rule = String(rawRule || '').trim().toLowerCase().replace(/\.+$/, '');
    if (!rule) continue;
    if (rule === '*') return true;
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1); // .example.com
      if (clean.endsWith(suffix) && clean.length > suffix.length) return true;
    } else if (clean === rule) {
      return true;
    }
  }
  return false;
}

export function isIpDenied(ip, denyCidrs = DEFAULT_DENY_CIDRS) {
  return denyCidrs.some((cidr) => ipMatchesCidr(ip, cidr));
}

export function parseConnectAuthority(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (s.startsWith('[')) {
    const closeIdx = s.indexOf(']');
    if (closeIdx === -1) return { host: '', port: 0 };
    const host = s.slice(1, closeIdx);
    const rest = s.slice(closeIdx + 1);
    const port = rest.startsWith(':') ? Number(rest.slice(1)) : 443;
    return { host, port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 443 };
  }
  const lastColon = s.lastIndexOf(':');
  if (lastColon === -1) return { host: s, port: 443 };
  const host = s.slice(0, lastColon);
  const port = Number(s.slice(lastColon + 1));
  return { host, port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 443 };
}

export async function resolveAndVerifyHost(host, { denyCidrs = DEFAULT_DENY_CIDRS, lookupFn = dns.lookup } = {}) {
  const clean = String(host || '').trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!clean) return { ok: false, reason: 'empty_host' };
  if (net.isIP(clean)) {
    if (isIpDenied(clean, denyCidrs)) return { ok: false, reason: 'denied_cidr', ip: clean };
    return { ok: true, ip: clean, family: net.isIPv6(clean) ? 6 : 4 };
  }
  let records;
  try {
    records = await lookupFn(clean, { all: true, verbatim: true });
  } catch (err) {
    return { ok: false, reason: 'dns_failed', error: String(err?.message || err) };
  }
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, reason: 'dns_empty' };
  }
  for (const rec of records) {
    if (isIpDenied(rec.address, denyCidrs)) {
      return { ok: false, reason: 'dns_rebinding_denied_cidr', ip: rec.address };
    }
  }
  return { ok: true, ip: records[0].address, family: records[0].family || (net.isIPv6(records[0].address) ? 6 : 4) };
}

export function createPhantomTokenRegistry({ vaultLoader = loadVaultEntry } = {}) {
  const entries = new Map();

  function register({ name, vaultKey = '', value = '', allowedHosts = [] } = {}) {
    if (!name || typeof name !== 'string') throw new Error('Phantom credential requires a name');
    if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) {
      throw new Error('Phantom credential requires non-empty allowedHosts');
    }
    const phantom = `mcp_phantom_${crypto.randomBytes(12).toString('hex')}`;
    entries.set(phantom, {
      name,
      vaultKey: String(vaultKey || ''),
      value: String(value || ''),
      allowedHosts: allowedHosts.map((h) => String(h).toLowerCase())
    });
    return phantom;
  }

  function resolveSecretValue(rec) {
    if (rec.value) return rec.value;
    if (rec.vaultKey && typeof vaultLoader === 'function') {
      return String(vaultLoader(rec.vaultKey) || '');
    }
    return '';
  }

  function swapInString(input, targetHost) {
    if (typeof input !== 'string' || !input.includes('mcp_phantom_')) {
      return { text: input, swapped: [], blocked: [] };
    }
    let out = input;
    const swapped = [];
    const blocked = [];
    for (const [phantom, rec] of entries.entries()) {
      if (!out.includes(phantom)) continue;
      if (!isHostAllowed(targetHost, rec.allowedHosts)) {
        blocked.push(rec.name);
        continue;
      }
      const realVal = resolveSecretValue(rec);
      if (realVal) {
        out = out.split(phantom).join(realVal);
        swapped.push(rec.name);
      }
    }
    return { text: out, swapped, blocked };
  }

  function listNames() {
    return [...entries.values()].map((r) => ({ name: r.name, allowedHosts: r.allowedHosts }));
  }

  return { register, swapInString, listNames };
}

export function createEgressProxy({
  allowDomains = [],
  denyCidrs = DEFAULT_DENY_CIDRS,
  auditLogPath = '',
  bindHost = '127.0.0.1',
  port = 0,
  lookupFn = dns.lookup,
  vaultLoader = loadVaultEntry
} = {}) {
  const phantoms = createPhantomTokenRegistry({ vaultLoader });
  const auditEvents = [];

  function writeAudit(event) {
    const record = { time: new Date().toISOString(), ...event };
    auditEvents.push(record);
    if (auditEvents.length > 500) auditEvents.shift();
    if (auditLogPath) {
      try {
        fs.mkdirSync(path.dirname(auditLogPath), { recursive: true });
        fs.appendFileSync(auditLogPath, JSON.stringify(record) + '\n', 'utf8');
      } catch {}
    }
  }

  const server = http.createServer(async (req, res) => {
    let targetUrl;
    try {
      targetUrl = new URL(req.url);
    } catch {
      writeAudit({ kind: 'http', allowed: false, reason: 'invalid_url', url: String(req.url || '').slice(0, 200) });
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Invalid proxy URL' }));
      return;
    }
    if (!['http:', 'https:'].includes(targetUrl.protocol)) {
      writeAudit({ kind: 'http', allowed: false, reason: 'unsupported_scheme', protocol: targetUrl.protocol });
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Only http and https schemes are supported' }));
      return;
    }

    const host = targetUrl.hostname;
    if (!isHostAllowed(host, allowDomains)) {
      writeAudit({ kind: 'http', method: req.method, host, allowed: false, reason: 'domain_not_allowlisted' });
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Egress domain blocked by default-deny policy', host }));
      return;
    }

    const dnsCheck = await resolveAndVerifyHost(host, { denyCidrs, lookupFn });
    if (!dnsCheck.ok) {
      writeAudit({ kind: 'http', method: req.method, host, allowed: false, reason: dnsCheck.reason, ip: dnsCheck.ip });
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Upstream IP blocked by CIDR policy', reason: dnsCheck.reason }));
      return;
    }

    const swappedNames = new Set();
    const blockedSecrets = new Set();
    const outHeaders = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === 'proxy-connection' || k.toLowerCase() === 'proxy-authorization') continue;
      if (typeof v === 'string') {
        const s = phantoms.swapInString(v, host);
        s.swapped.forEach((n) => swappedNames.add(n));
        s.blocked.forEach((n) => blockedSecrets.add(n));
        outHeaders[k] = s.text;
      } else if (Array.isArray(v)) {
        outHeaders[k] = v.map((item) => {
          const s = phantoms.swapInString(String(item), host);
          s.swapped.forEach((n) => swappedNames.add(n));
          s.blocked.forEach((n) => blockedSecrets.add(n));
          return s.text;
        });
      }
    }

    if (blockedSecrets.size > 0) {
      writeAudit({ kind: 'http', method: req.method, host, allowed: false, reason: 'phantom_secret_host_mismatch', secrets: [...blockedSecrets] });
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Phantom credential not permitted for target host', host }));
      return;
    }

    const swappedPath = phantoms.swapInString(targetUrl.pathname + targetUrl.search, host);
    swappedPath.swapped.forEach((n) => swappedNames.add(n));
    if (swappedPath.blocked.length > 0) {
      writeAudit({ kind: 'http', method: req.method, host, allowed: false, reason: 'phantom_secret_host_mismatch', secrets: swappedPath.blocked });
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Phantom credential not permitted for target host', host }));
      return;
    }

    writeAudit({
      kind: 'http',
      method: req.method,
      host,
      ip: dnsCheck.ip,
      allowed: true,
      swappedSecrets: [...swappedNames]
    });

    const isHttps = targetUrl.protocol === 'https:';
    const transport = isHttps ? https : http;
    const upstreamReq = transport.request(
      {
        host: dnsCheck.ip,
        port: targetUrl.port ? Number(targetUrl.port) : (isHttps ? 443 : 80),
        method: req.method,
        path: swappedPath.text,
        headers: { ...outHeaders, host: targetUrl.host },
        servername: isHttps ? host : undefined
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    upstreamReq.on('error', (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Upstream connection failed', message: String(err.message) }));
      }
    });
    req.pipe(upstreamReq);
  });

  server.on('connect', async (req, clientSocket, head) => {
    const { host, port: targetPort } = parseConnectAuthority(req.url);

    if (!isHostAllowed(host, allowDomains)) {
      writeAudit({ kind: 'connect', host, port: targetPort, allowed: false, reason: 'domain_not_allowlisted' });
      clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      clientSocket.destroy();
      return;
    }
    const dnsCheck = await resolveAndVerifyHost(host, { denyCidrs, lookupFn });
    if (!dnsCheck.ok) {
      writeAudit({ kind: 'connect', host, port: targetPort, allowed: false, reason: dnsCheck.reason, ip: dnsCheck.ip });
      clientSocket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      clientSocket.destroy();
      return;
    }
    writeAudit({ kind: 'connect', host, port: targetPort, ip: dnsCheck.ip, allowed: true });
    const upstream = net.connect(targetPort, dnsCheck.ip, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      clientSocket.destroy();
    });
    clientSocket.on('error', () => upstream.destroy());
  });

  async function start() {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, bindHost, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const addr = server.address();
    return { host: bindHost, port: addr.port, url: `http://${bindHost}:${addr.port}` };
  }

  async function close() {
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    start,
    close,
    registerPhantom: phantoms.register,
    listPhantoms: phantoms.listNames,
    getAuditEvents: () => [...auditEvents]
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const sub = (args[0] || 'status').toLowerCase();
  if (sub === 'test-policy') {
    const host = args[1] || '169.254.169.254';
    const allow = (args[2] || 'api.github.com,*.npmjs.org').split(',').filter(Boolean);
    const allowed = isHostAllowed(host, allow);
    const dnsCheck = await resolveAndVerifyHost(host);
    console.log(JSON.stringify({ ok: true, host, allowDomains: allow, domainAllowed: allowed, dnsCheck }, null, 2));
  } else if (sub === 'serve') {
    const allow = (process.env.BRIDGE_EGRESS_ALLOW_DOMAINS || 'api.github.com,registry.npmjs.org,pypi.org,files.pythonhosted.org').split(',').filter(Boolean);
    const port = Number(process.env.BRIDGE_EGRESS_PORT || 0);
    const auditLogPath = path.join(process.cwd(), '.agents', 'egress-audit.jsonl');
    const proxy = createEgressProxy({ allowDomains: allow, port, auditLogPath });
    const info = await proxy.start();
    console.log(JSON.stringify({ ok: true, ...info, allowDomains: allow, auditLogPath }));
  } else {
    console.log(JSON.stringify({ ok: true, module: 'egress-proxy', defaultDenyCidrs: DEFAULT_DENY_CIDRS.length, usage: 'egress-proxy [status|test-policy <host> [allowCsv]|serve]' }, null, 2));
  }
}
