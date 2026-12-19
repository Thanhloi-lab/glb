import dgram from 'node:dgram';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PROTECTED_ANDROID_PATHS = new Set([
  '/', '/system', '/vendor', '/product', '/data', '/proc', '/sys', '/dev',
  '/sdcard', '/storage', '/storage/emulated', '/storage/emulated/0',
  '/sdcard/DCIM', '/storage/emulated/0/DCIM'
]);

const PROTECTED_SYSTEM_PACKAGES = new Set([
  'android',
  'com.android.systemui',
  'com.android.settings',
  'com.android.phone',
  'com.android.providers.settings',
  'com.android.providers.media',
  'com.android.shell',
  'com.google.android.gms',
  'com.google.android.gsf'
]);

export function normalizeAndroidPath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') {
    throw new Error('Android path is required');
  }
  let cleaned = rawPath.trim().replace(/\\/g, '/');
  if (!cleaned.startsWith('/')) {
    cleaned = '/sdcard/' + cleaned;
  }
  cleaned = cleaned.replace(/\/+/g, '/');
  if (cleaned.length > 1 && cleaned.endsWith('/')) {
    cleaned = cleaned.slice(0, -1);
  }
  // Resolve '..' segments safely
  const parts = [];
  for (const seg of cleaned.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return '/' + parts.join('/');
}

export function assertSafeAndroidDeletePath(rawPath, allowCamera = false) {
  const norm = normalizeAndroidPath(rawPath);
  if (PROTECTED_ANDROID_PATHS.has(norm)) {
    throw new Error(`Refusing to delete protected Android root/system path: ${norm}`);
  }
  if (!norm.startsWith('/sdcard/') && !norm.startsWith('/storage/emulated/0/') && !norm.startsWith('/data/local/tmp/')) {
    throw new Error(`Deletion restricted to /sdcard/, /storage/emulated/0/, or /data/local/tmp/ (got ${norm})`);
  }
  if (!allowCamera && /^\/(?:sdcard|storage\/emulated\/0)\/DCIM\/Camera(?:\/|$)/i.test(norm)) {
    throw new Error(`Refusing to delete personal camera media in ${norm} without --confirm-camera`);
  }
  return norm;
}

export function assertSafePackageName(pkg, checkSystemProtected = false) {
  const clean = String(pkg || '').trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+$/.test(clean)) {
    throw new Error(`Invalid Android package name: "${clean}"`);
  }
  if (checkSystemProtected && PROTECTED_SYSTEM_PACKAGES.has(clean.toLowerCase())) {
    throw new Error(`Refusing to disable/clear protected core Android package: ${clean}`);
  }
  return clean;
}

export function shQuote(val) {
  return `'${String(val ?? '').replace(/'/g, `'\\''`)}'`;
}

export function assertSafeLocalPcPath(rawPath, { forWrite = false } = {}) {
  if (!rawPath || typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new Error('Valid local PC path is required');
  }
  const resolved = path.resolve(rawPath.trim());
  const norm = resolved.replace(/\\/g, '/');
  if (/(?:^|\/)\.(?:env(?:\.[^/]*)?|bridge|ssh|gnupg)(?:\/|$)/i.test(norm) || /\.(?:key|pem|pfx|p12|kdbx)$/i.test(norm)) {
    throw new Error(`Refusing access to protected credential/state path: ${resolved}`);
  }
  if (forWrite && (
    /^[a-zA-Z]:\/(?:Windows|Program Files|Program Files \(x86\))(?:\/|$)/i.test(norm) ||
    /\/Start Menu\/Programs\/Startup(?:\/|$)/i.test(norm)
  )) {
    throw new Error(`Refusing write into protected system directory: ${resolved}`);
  }
  if (fs.existsSync(resolved)) {
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error(`Refusing symbolic link path: ${resolved}`);
    }
  }
  return resolved;
}

const ADB_GLOBAL_CMDS = new Set(['devices', 'connect', 'disconnect', 'pair', 'mdns', 'start-server', 'kill-server']);


// ============================================================================
// ZERO-USB WIRELESS DISCOVERY (NIC-BOUND DNS-SD mDNS) & CLOUD APK STAGING
// ============================================================================

function decodeDnsName(buf, startOffset) {
  const labels = [];
  let offset = startOffset;
  let jumped = false;
  let nextOffset = startOffset;
  let hops = 0;
  let terminated = false;
  while (offset < buf.length && hops < 24) {
    hops++;
    const len = buf[offset];
    if (len === 0) {
      if (!jumped) nextOffset = offset + 1;
      terminated = true;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= buf.length) return null;
      const ptr = ((len & 0x3f) << 8) | buf[offset + 1];
      if (!jumped) nextOffset = offset + 2;
      jumped = true;
      offset = ptr;
      continue;
    }
    const labelLen = len & 0x3f;
    if (offset + 1 + labelLen > buf.length) return null;
    labels.push(buf.subarray(offset + 1, offset + 1 + labelLen).toString('utf8'));
    offset += 1 + labelLen;
    if (!jumped) nextOffset = offset;
  }
  if (!terminated) return null;
  return { name: labels.join('.'), nextOffset };
}

function encodeDnsQueryName(name) {
  const parts = String(name || '').split('.').filter(Boolean);
  const chunks = [];
  for (const part of parts) {
    const b = Buffer.from(part, 'utf8');
    chunks.push(Buffer.from([b.length]), b);
  }
  chunks.push(Buffer.from([0]));
  return Buffer.concat(chunks);
}

function buildMdnsPtrQuery(serviceNames) {
  const hdr = Buffer.alloc(12);
  hdr.writeUInt16BE(0, 0);
  hdr.writeUInt16BE(0, 2);
  hdr.writeUInt16BE(serviceNames.length * 2, 4); // QU + QM for each service
  const questions = [];
  for (const svc of serviceNames) {
    const qname = encodeDnsQueryName(svc);
    const qUnicast = Buffer.alloc(4);
    qUnicast.writeUInt16BE(12, 0); // PTR
    qUnicast.writeUInt16BE(0x8001, 2); // IN + QU (unicast response requested)
    const qMulticast = Buffer.alloc(4);
    qMulticast.writeUInt16BE(12, 0); // PTR
    qMulticast.writeUInt16BE(0x0001, 2); // IN + QM
    questions.push(qname, qUnicast, qname, qMulticast);
  }
  return Buffer.concat([hdr, ...questions]);
}

export function parseMdnsPacket(buf, senderIp = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return { services: [], hostIps: {}, endpoints: [] };
  }
  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  const nsCount = buf.readUInt16BE(8);
  const arCount = buf.readUInt16BE(10);
  let offset = 12;

  for (let i = 0; i < qdCount; i++) {
    const q = decodeDnsName(buf, offset);
    if (!q || q.nextOffset + 4 > buf.length) return { services: [], hostIps: {}, endpoints: [] };
    offset = q.nextOffset + 4;
  }

  const totalRr = anCount + nsCount + arCount;
  const srvs = [];
  const aRecords = new Map();

  for (let i = 0; i < totalRr && offset < buf.length; i++) {
    const rrName = decodeDnsName(buf, offset);
    if (!rrName || rrName.nextOffset + 10 > buf.length) break;
    offset = rrName.nextOffset;
    const rrType = buf.readUInt16BE(offset);
    const rdLength = buf.readUInt16BE(offset + 8);
    offset += 10;
    if (offset + rdLength > buf.length) break;
    const rdataStart = offset;
    offset += rdLength;

    if (rrType === 33 && rdLength >= 7) {
      const port = buf.readUInt16BE(rdataStart + 4);
      const targetDecoded = decodeDnsName(buf, rdataStart + 6);
      const instance = rrName.name;
      if (port > 0 && targetDecoded?.name && /_adb(?:-tls-(?:connect|pairing))?\._tcp/i.test(instance)) {
        srvs.push({
          instance,
          service: /_adb-tls-pairing/i.test(instance)
            ? '_adb-tls-pairing._tcp'
            : (/_adb-tls-connect/i.test(instance) ? '_adb-tls-connect._tcp' : '_adb._tcp'),
          target: targetDecoded.name,
          port
        });
      }
    } else if (rrType === 1 && rdLength === 4) {
      const ip = `${buf[rdataStart]}.${buf[rdataStart + 1]}.${buf[rdataStart + 2]}.${buf[rdataStart + 3]}`;
      aRecords.set(rrName.name.toLowerCase(), ip);
    }
  }

  const endpoints = new Set();
  const services = [];
  for (const srv of srvs) {
    const ip = aRecords.get(srv.target.toLowerCase()) || (senderIp && net.isIPv4(senderIp) ? senderIp : '');
    if (ip && srv.service !== '_adb-tls-pairing._tcp') {
      endpoints.add(`${ip}:${srv.port}`);
    }
    services.push({ ...srv, ip: ip || null });
  }
  return {
    services,
    hostIps: Object.fromEntries(aRecords),
    endpoints: [...endpoints]
  };
}

export function getPhysicalLanIpv4s() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const [name, list] of Object.entries(nets)) {
    if (/loopback|tailscale|proton|vpn|tun|tap|wsl|vethernet|docker|hyper-v|vmware|virtualbox/i.test(name)) continue;
    for (const info of list || []) {
      if (info && info.family === 'IPv4' && !info.internal && info.address) {
        if (/^(192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.|10\.(?!2\.0\.))/.test(info.address)) {
          ips.push(info.address);
        }
      }
    }
  }
  return [...new Set(ips)];
}

export async function discoverNativeMdnsAdbTargets({ timeoutMs = 1600 } = {}) {
  const lanIps = getPhysicalLanIpv4s();
  const endpoints = new Set();
  const services = [];
  if (lanIps.length === 0) {
    return { ok: true, interfaces: [], endpoints: [], services: [] };
  }
  const queryPkt = buildMdnsPtrQuery(['_adb-tls-connect._tcp.local', '_adb._tcp.local']);
  const allSockets = [];
  const txSockets = [];

  const handleMsg = (msg, rinfo) => {
    try {
      const parsed = parseMdnsPacket(msg, rinfo?.address || '');
      for (const ep of parsed.endpoints) endpoints.add(ep);
      for (const svc of parsed.services) services.push(svc);
    } catch {}
  };

  await Promise.all(lanIps.map((ifaceIp) => new Promise((resolve) => {
    const txSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    allSockets.push(txSock);
    txSockets.push(txSock);
    txSock.on('error', () => resolve());
    txSock.on('message', handleMsg);
    txSock.bind(0, ifaceIp, () => {
      try { txSock.setMulticastInterface(ifaceIp); } catch {}
      try { txSock.setMulticastTTL(255); } catch {}
      try { txSock.send(queryPkt, 5353, '224.0.0.251'); } catch {}
      resolve();
    });

    const mcastSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    allSockets.push(mcastSock);
    mcastSock.on('error', () => {});
    mcastSock.on('message', handleMsg);
    try {
      mcastSock.bind(5353, () => {
        try { mcastSock.addMembership('224.0.0.251', ifaceIp); } catch {}
      });
    } catch {}
  })));

  const retryTimer = setTimeout(() => {
    for (const s of txSockets) {
      try { s.send(queryPkt, 5353, '224.0.0.251'); } catch {}
    }
  }, Math.min(450, Math.max(150, Math.floor(timeoutMs / 3))));
  retryTimer.unref?.();

  await new Promise((resolve) => setTimeout(resolve, Math.max(250, timeoutMs)));
  clearTimeout(retryTimer);
  for (const s of allSockets) {
    try { s.close(); } catch {}
  }
  return {
    ok: true,
    interfaces: lanIps,
    endpoints: [...endpoints],
    services
  };
}

export const SSRF_BLOCKLIST = (() => {
  const bl = new net.BlockList();
  for (const [sub, pfx] of [
    ['0.0.0.0', 8],
    ['10.0.0.0', 8],
    ['100.64.0.0', 10],
    ['127.0.0.0', 8],
    ['169.254.0.0', 16],
    ['172.16.0.0', 12],
    ['192.0.0.0', 24],
    ['192.0.2.0', 24],
    ['192.168.0.0', 16],
    ['198.18.0.0', 15],
    ['198.51.100.0', 24],
    ['203.0.113.0', 24],
    ['224.0.0.0', 4],
    ['240.0.0.0', 4]
  ]) {
    bl.addSubnet(sub, pfx, 'ipv4');
  }
  for (const [sub, pfx] of [
    ['::', 128],
    ['::1', 128],
    ['::ffff:0:0', 96],
    ['64:ff9b::', 96],
    ['64:ff9b:1::', 48],
    ['100::', 64],
    ['2001:db8::', 32],
    ['fc00::', 7],
    ['fe80::', 10],
    ['fec0::', 10],
    ['ff00::', 8]
  ]) {
    bl.addSubnet(sub, pfx, 'ipv6');
  }
  return bl;
})();
