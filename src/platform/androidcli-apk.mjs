import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertSafeLocalPcPath, SSRF_BLOCKLIST } from './androidcli-mdns.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '../..');
const ARTIFACTS_DIR = path.join(__dirname, '.agents', 'phone');

function isPrivateOrReservedIp(rawIp) {
  const ip = String(rawIp || '').trim().toLowerCase().replace(/%.+$/, '');
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    return SSRF_BLOCKLIST.check(ip, 'ipv4');
  }
  if (net.isIPv6(ip)) {
    return SSRF_BLOCKLIST.check(ip, 'ipv6');
  }
  return true;
}

export function createPinnedLookup(pinnedIp, pinnedFamily = 4) {
  const fam = pinnedFamily === 6 ? 6 : 4;
  return (_hostname, opts, cb) => {
    const callback = typeof opts === 'function' ? opts : cb;
    if (opts && typeof opts === 'object' && opts.all) {
      callback(null, [{ address: pinnedIp, family: fam }]);
    } else {
      callback(null, pinnedIp, fam);
    }
  };
}

export function assertSafeApkDownloadUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`Invalid APK download URL: "${rawUrl}"`);
  }
  if (u.protocol !== 'https:') {
    throw new Error('APK download URL must use HTTPS');
  }
  if (u.username || u.password) {
    throw new Error('Refusing credentials in APK download URL');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error(`Refusing local/private APK URL hostname: ${host}`);
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error(`Refusing private, loopback, or reserved APK URL host: ${host}`);
  }
  return u;
}

const MANIFEST_NEEDLE = Buffer.from('AndroidManifest.xml');
const SPLIT_APK_NEEDLE = Buffer.from('.apk');

export function verifyApkFile(apkPath, expectedSha256 = '') {
  const resolved = assertSafeLocalPcPath(apkPath, { forWrite: false });
  if (!fs.existsSync(resolved)) {
    throw new Error(`APK file not found: ${resolved}`);
  }
  const st = fs.statSync(resolved);
  if (!st.isFile() || st.size < 52) {
    throw new Error(`Invalid or truncated APK file (too small: ${st.size} bytes): ${resolved}`);
  }
  if (st.size > 768 * 1024 * 1024) {
    throw new Error(`APK exceeds maximum 768 MiB safety limit (${st.size} bytes)`);
  }
  const fd = fs.openSync(resolved, 'r');
  try {
    const magicBuf = Buffer.alloc(4);
    fs.readSync(fd, magicBuf, 0, 4, 0);
    if (magicBuf.readUInt32LE(0) !== 0x04034b50) {
      throw new Error(`Invalid APK archive: missing ZIP magic header in ${path.basename(resolved)}`);
    }

    // Verify ZIP End of Central Directory (0x06054b50) in last 65,558 bytes so truncated downloads never pass
    const eocdWinLen = Math.min(st.size, 65558);
    const eocdBuf = Buffer.alloc(eocdWinLen);
    fs.readSync(fd, eocdBuf, 0, eocdWinLen, st.size - eocdWinLen);
    let hasEocd = false;
    for (let i = eocdWinLen - 22; i >= 0; i--) {
      if (eocdBuf[i] === 0x50 && eocdBuf[i + 1] === 0x4b && eocdBuf[i + 2] === 0x05 && eocdBuf[i + 3] === 0x06) {
        hasEocd = true;
        break;
      }
    }
    if (!hasEocd) {
      throw new Error(`Invalid or truncated APK archive: missing ZIP End of Central Directory (EOCD) in ${path.basename(resolved)}`);
    }

    const hash = crypto.createHash('sha256');
    const chunkBuf = Buffer.alloc(65536);
    let carry = Buffer.alloc(0);
    let hasManifestOrSplit = false;
    let pos = 0;
    while (pos < st.size) {
      const n = fs.readSync(fd, chunkBuf, 0, chunkBuf.length, pos);
      if (n <= 0) break;
      const slice = chunkBuf.subarray(0, n);
      hash.update(slice);
      if (!hasManifestOrSplit) {
        const searchWindow = carry.length > 0 ? Buffer.concat([carry, slice]) : slice;
        if (searchWindow.includes(MANIFEST_NEEDLE) || searchWindow.includes(SPLIT_APK_NEEDLE)) {
          hasManifestOrSplit = true;
        } else {
          carry = Buffer.from(slice.subarray(Math.max(0, slice.length - 24)));
        }
      }
      pos += n;
    }
    if (!hasManifestOrSplit) {
      throw new Error(`Invalid APK archive: AndroidManifest.xml not found in ${path.basename(resolved)}`);
    }
    const sha256 = hash.digest('hex');
    const cleanExpected = String(expectedSha256 || '').trim().toLowerCase();
    if (cleanExpected && cleanExpected !== sha256) {
      throw new Error(`APK SHA-256 mismatch: expected ${cleanExpected}, got ${sha256}`);
    }
    return { ok: true, apkPath: resolved, sizeBytes: st.size, sha256 };
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

async function resolveSafePublicHostRecords(cleanHost) {
  let records = [];
  try {
    records = await dns.promises.lookup(cleanHost, { all: true });
  } catch {
    const fallbackResolver = new dns.promises.Resolver();
    fallbackResolver.setServers(['1.1.1.1', '8.8.8.8']);
    const v4List = await fallbackResolver.resolve4(cleanHost).catch(() => []);
    records = v4List.map((address) => ({ address, family: 4 }));
  }
  if (!records || records.length === 0) {
    throw new Error(`DNS lookup returned no addresses for ${cleanHost}`);
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      throw new Error(`Refusing DNS-resolved private/loopback address ${rec.address} for ${cleanHost}`);
    }
  }
  return records;
}

async function downloadHttpsApkSafe(rawUrl, destFilePath, { maxBytes = 512 * 1024 * 1024, timeoutMs = 180000 } = {}) {
  let currentUrl = String(rawUrl || '').trim();
  for (let hop = 0; hop <= 5; hop++) {
    const parsedUrl = assertSafeApkDownloadUrl(currentUrl);
    const cleanHost = parsedUrl.hostname.replace(/^\[|\]$/g, '');
    let pinnedIp = cleanHost;
    let pinnedFamily = net.isIP(cleanHost) || 4;
    if (!net.isIP(cleanHost)) {
      const records = await resolveSafePublicHostRecords(cleanHost);
      const v4 = records.find((r) => r.family === 4) || records[0];
      pinnedIp = v4.address;
      pinnedFamily = v4.family;
    }

    const redirectUrl = await new Promise((resolve, reject) => {
      const partPath = `${destFilePath}.part-${process.pid}-${Date.now()}`;
      let out = null;
      let done = false;
      const failAndClean = (err) => {
        if (done) return;
        done = true;
        if (out) {
          try { out.destroy(); } catch {}
        }
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
        reject(err);
      };

      const req = https.get(
        parsedUrl,
        {
          timeout: timeoutMs,
          ...(net.isIP(cleanHost) ? {} : { servername: cleanHost }),
          headers: { 'User-Agent': 'ComputerMCP-WirelessInstaller/3.0', Accept: '*/*' },
          lookup: createPinnedLookup(pinnedIp, pinnedFamily)
        },
        (res) => {
          const code = res.statusCode || 0;
          if (code >= 300 && code < 400 && res?.headers?.location) {
            res.resume();
            try {
              done = true;
              resolve(new URL(res?.headers?.location, parsedUrl).toString());
            } catch (err) {
              failAndClean(err);
            }
            return;
          }
          if (code < 200 || code >= 300) {
            res.resume();
            failAndClean(new Error(`HTTPS APK download failed with HTTP ${code}`));
            return;
          }
          out = fs.createWriteStream(partPath);
          let bytes = 0;
          res.on('data', (chunk) => {
            bytes += chunk.length;
            if (bytes > maxBytes) {
              req.destroy(new Error(`APK download exceeded ${maxBytes} bytes limit`));
            }
          });
          res.on('aborted', () => failAndClean(new Error('HTTPS APK response aborted prematurely')));
          res.on('close', () => {
            if (!done && !res.complete) {
              failAndClean(new Error('HTTPS APK connection closed before full response was received'));
            }
          });
          res.on('error', failAndClean);
          out.on('error', failAndClean);
          res.pipe(out);
          out.on('finish', () => {
            if (done) return;
            if (!res.complete) {
              failAndClean(new Error('HTTPS APK stream terminated prematurely before response completed'));
              return;
            }
            out.close((closeErr) => {
              if (closeErr) {
                failAndClean(closeErr);
                return;
              }
              try {
                done = true;
                fs.renameSync(partPath, destFilePath);
                resolve(null);
              } catch (err) {
                try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
                reject(err);
              }
            });
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error(`APK download timed out after ${timeoutMs}ms`)));
      req.on('error', failAndClean);
    });

    if (!redirectUrl) return destFilePath;
    currentUrl = redirectUrl;
  }
  throw new Error('APK download exceeded maximum 5 HTTPS redirects');
}

function pruneDirectoryFiles(dirPath, { maxFiles = 16, maxAgeMs = 2 * 3600 * 1000 } = {}) {
  try {
    if (!fs.existsSync(dirPath)) return;
    const now = Date.now();
    const entries = fs.readdirSync(dirPath)
      .map((name) => {
        const full = path.join(dirPath, name);
        try {
          const st = fs.lstatSync(full);
          return st.isFile() && !st.isSymbolicLink() ? { full, mtimeMs: st.mtimeMs } : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    entries.forEach((item, idx) => {
      if (idx >= maxFiles || now - item.mtimeMs > maxAgeMs) {
        try { fs.unlinkSync(item.full); } catch {}
      }
    });
  } catch {}
}

function sanitizeApkFileName(rawName, fallback = 'wireless-app.apk') {
  const base = path.basename(String(rawName || fallback).trim()).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') return fallback;
  return /\.(?:apk|apks)$/i.test(base) ? base : `${base}.apk`;
}

export async function stageWirelessApkSource(args = {}, downloadsDir = path.join(ARTIFACTS_DIR, 'downloads')) {
  fs.mkdirSync(downloadsDir, { recursive: true });
  pruneDirectoryFiles(downloadsDir);
  const expectedSha = String(args.sha256 || '').trim();

  // 1) Split APKs list
  const rawSplits = args.splitApkPaths || args.splits;
  if (Array.isArray(rawSplits) && rawSplits.length > 0) {
    const splitPaths = rawSplits.map((p) => verifyApkFile(String(p)).apkPath);
    const firstVerified = verifyApkFile(splitPaths[0], expectedSha);
    return { ...firstVerified, sourceType: 'split_local', splitApkPaths: splitPaths };
  }
  if (typeof rawSplits === 'string' && rawSplits.trim()) {
    const splitPaths = rawSplits.split(',').map((s) => s.trim()).filter(Boolean).map((p) => verifyApkFile(p).apkPath);
    const firstVerified = verifyApkFile(splitPaths[0], expectedSha);
    return { ...firstVerified, sourceType: 'split_local', splitApkPaths: splitPaths };
  }

  // 2) Inline Base64 APK upload from Cloud Agent
  if (args.apkBase64 && String(args.apkBase64).trim()) {
    const cleanB64 = String(args.apkBase64).replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (cleanB64.length > 130 * 1024 * 1024) {
      throw new Error('apkBase64 payload exceeds 96 MiB inline limit; pass apkUrl instead');
    }
    const buf = Buffer.from(cleanB64, 'base64');
    const safeName = sanitizeApkFileName(args.fileName || 'cloud-upload.apk');
    const dest = path.join(downloadsDir, `${Date.now()}-${safeName}`);
    fs.writeFileSync(dest, buf);
    try {
      const verified = verifyApkFile(dest, expectedSha);
      return { ...verified, sourceType: 'base64', fileName: safeName };
    } catch (err) {
      try { fs.unlinkSync(dest); } catch {}
      throw err;
    }
  }

  // 3) HTTPS APK URL (either via apkUrl/url or passed inside apkPath/apk)
  const rawPathCandidate = String(args.apkPath || args.apk || args.local || args.path || (Array.isArray(args._) ? args._[0] || '' : '')).trim();
  const rawUrlCandidate = String(args.apkUrl || args.url || (/^https?:\/\//i.test(rawPathCandidate) ? rawPathCandidate : '')).trim();
  if (rawUrlCandidate) {
    const parsed = assertSafeApkDownloadUrl(rawUrlCandidate);
    const urlBase = decodeURIComponent(path.basename(parsed.pathname || '') || 'remote-app.apk');
    const safeName = sanitizeApkFileName(args.fileName || urlBase, 'remote-app.apk');
    const dest = path.join(downloadsDir, `${Date.now()}-${safeName}`);
    await downloadHttpsApkSafe(rawUrlCandidate, dest);
    try {
      const verified = verifyApkFile(dest, expectedSha);
      return { ...verified, sourceType: 'https_url', sourceUrl: rawUrlCandidate, fileName: safeName };
    } catch (err) {
      try { fs.unlinkSync(dest); } catch {}
      throw err;
    }
  }

  // 4) Local PC APK file path
  if (!rawPathCandidate) {
    throw new Error('One of apkUrl, apkPath, apkBase64, splitApkPaths, or playStorePackage is required');
  }
  const localResolved = assertSafeLocalPcPath(rawPathCandidate, { forWrite: false });
  if (!fs.existsSync(localResolved)) {
    throw new Error(`APK file not found: ${localResolved}`);
  }
  const verified = verifyApkFile(localResolved, expectedSha);
  return { ...verified, sourceType: 'local_file', fileName: path.basename(localResolved) };
}

const SETTINGS_INTENTS = {
  settings: 'android.settings.SETTINGS',
  storage: 'android.settings.INTERNAL_STORAGE_SETTINGS',
  battery: 'android.intent.action.POWER_USAGE_SUMMARY',
  wifi: 'android.settings.WIFI_SETTINGS',
  bluetooth: 'android.settings.BLUETOOTH_SETTINGS',
  display: 'android.settings.DISPLAY_SETTINGS',
  sound: 'android.settings.SOUND_SETTINGS',
  apps: 'android.settings.APPLICATION_SETTINGS',
  developer: 'android.settings.APPLICATION_DEVELOPMENT_SETTINGS',
  accessibility: 'android.settings.ACCESSIBILITY_SETTINGS',
  security: 'android.settings.SECURITY_SETTINGS',
  date: 'android.settings.DATE_SETTINGS',
  locale: 'android.settings.LOCALE_SETTINGS',
  about: 'android.settings.DEVICE_INFO_SETTINGS',
  notifications: 'android.settings.NOTIFICATION_SETTINGS'
};

const KEYCODE_MAP = {
  HOME: 3, BACK: 4, CALL: 5, ENDCALL: 6,
  DPAD_UP: 19, DPAD_DOWN: 20, DPAD_LEFT: 21, DPAD_RIGHT: 22, DPAD_CENTER: 23,
  VOLUME_UP: 24, VOLUME_DOWN: 25, POWER: 26, CAMERA: 27, CLEAR: 28,
  TAB: 61, SPACE: 62, ENTER: 66, BACKSPACE: 67, DEL: 67,
  MENU: 82, NOTIFICATION: 83, SEARCH: 84, MEDIA_PLAY_PAUSE: 85,
  ESCAPE: 111, SYSRQ: 120, SCREENSHOT: 120, MOVE_HOME: 122, MOVE_END: 123,
  APP_SWITCH: 187, RECENTS: 187, SLEEP: 223, WAKEUP: 224, PASTE: 279
};

export function parseLsOutput(rawText) {
  const entries = [];
  for (const line of String(rawText || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('total ')) continue;
    // Match standard toybox ls -la output: drwxrwx--- 2 root everybody 4096 2026-11-05 10:00 Download
    const m = trimmed.match(/^([dlcbps-][rwxstST-]{9})\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2})\s+(.+)$/);
    if (m) {
      const [, perms, sizeStr, dateStr, nameRaw] = m;
      const isSymlink = perms.startsWith('l');
      const name = isSymlink ? nameRaw.split(' -> ')[0] : nameRaw;
      if (name === '.' || name === '..') continue;
      entries.push({
        name,
        permissions: perms,
        size: Number(sizeStr) || 0,
        date: dateStr,
        isDir: perms.startsWith('d'),
        isSymlink
      });
    }
  }
  return entries;
}

export function parseUiAutomatorXml(rawXml) {
  const nodes = [];
  const nodeRegex = /<node\s+([^>]+)>/g;
  let match;
  let index = 1;
  while ((match = nodeRegex.exec(String(rawXml || ''))) !== null) {
    const attrStr = match[1];
    const attrs = {};
    const attrRegex = /([\w-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRegex.exec(attrStr)) !== null) {
      attrs[am[1]] = am[2];
    }
    const text = attrs['text'] || '';
    const contentDesc = attrs['content-desc'] || '';
    const resourceId = attrs['resource-id'] || '';
    const clickable = attrs['clickable'] === 'true';
    const scrollable = attrs['scrollable'] === 'true';
    const enabled = attrs['enabled'] !== 'false';
    const boundsStr = attrs['bounds'] || '';
    if (text || contentDesc || resourceId || clickable) {
      const bm = [...boundsStr.matchAll(/\[(\d+),(\d+)\]/g)];
      const bounds = bm.length === 2
        ? [Number(bm[0][1]), Number(bm[0][2]), Number(bm[1][1]), Number(bm[1][2])]
        : [];
      const center = bounds.length === 4
        ? [Math.round((bounds[0] + bounds[2]) / 2), Math.round((bounds[1] + bounds[3]) / 2)]
        : [];
      nodes.push({
        index: index++,
        text,
        contentDesc,
        resourceId,
        className: attrs['class'] || '',
        package: attrs['package'] || '',
        clickable,
        scrollable,
        enabled,
        bounds,
        center
      });
    }
  }
  return nodes;
}

export function parseDumpsysBattery(raw) {
  const info = {};
  for (const line of String(raw || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([\w\s-]+):\s*(.+)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase().replace(/\s+/g, '_');
    const val = m[2].trim();
    if (val === 'true' || val === 'false') info[key] = val === 'true';
    else if (/^-?\d+$/.test(val)) info[key] = Number(val);
    else info[key] = val;
  }
  if (typeof info.temperature === 'number') {
    info.temperatureC = +(info.temperature / 10).toFixed(1);
  }
  if (typeof info.voltage === 'number' && info.voltage > 100) {
    info.voltageV = +(info.voltage / 1000).toFixed(3);
  }
  return info;
}

export function parseGfxInfo(raw) {
  const text = String(raw || '');
  const getNum = (re) => {
    const m = text.match(re);
    return m ? Number(m[1]) : null;
  };
  const totalFrames = getNum(/Total frames rendered:\s*(\d+)/i);
  const jankyFrames = getNum(/Janky frames:\s*(\d+)/i);
  const jankyPercent = (() => {
    const m = text.match(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/i);
    return m ? Number(m[1]) : (totalFrames ? +((jankyFrames / totalFrames) * 100).toFixed(2) : null);
  })();
  return {
    totalFrames,
    jankyFrames,
    jankyPercent,
    p50Ms: getNum(/50th percentile:\s*([\d.]+)ms/i),
    p90Ms: getNum(/90th percentile:\s*([\d.]+)ms/i),
    p95Ms: getNum(/95th percentile:\s*([\d.]+)ms/i),
    p99Ms: getNum(/99th percentile:\s*([\d.]+)ms/i)
  };
}
