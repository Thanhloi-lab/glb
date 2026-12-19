#!/usr/bin/env node
/**
 * androidcli.mjs — Pure CLI-Native Android Operations, File Transfer, Storage Cleaning,
 * System Diagnostics/Fixing, UI Automation & Product-Testing Engine for Computer MCP.
 *
 * Derived from wincli.mjs architecture and integrated with phone_gamer_engine.py.
 * Supports 42 Android tools across 5 operational tiers via USB ADB, Wireless ADB (:5555),
 * Tailscale IP, and dibridge_apk_daemon (:19910).
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ARTIFACTS_DIR = path.join(__dirname, '.agents', 'phone');
try { fs.mkdirSync(ARTIFACTS_DIR, { recursive: true }); } catch {}

const ADB_CANDIDATES = [
  process.env.ADB_BIN || '',
  'D:\\AndroidSdk\\platform-tools\\adb.exe',
  './workspace\\Sdk\\platform-tools\\adb.exe',
  './workspace\\android_sdk\\platform-tools\\adb.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
  'adb'
];

export function resolveAdbBin() {
  for (const c of ADB_CANDIDATES) {
    if (c && c !== 'adb' && fs.existsSync(c)) return c;
  }
  return 'adb';
}

const ADB_BIN = resolveAdbBin();

const BOOLEAN_FLAGS = new Set([
  'help', 'h', 'json', 'dry-run', 'dryRun', 'include-apks', 'includeApks',
  'confirm-camera', 'confirmCamera', 'scan', 'recursive', 'r', 'gone',
  'grant', 'g', 'clear', 'reset', 'enable', 'disable', 'force', 'f',
  'launch', 'enter', 'submit', 'includeThermalTop', 'background',
  'tcpip', 'autoAllowPrompt', 'autoConfirmStore', 'stageOtaOnOffline', 'forceStageOta', 'downgrade'
]);

export function parseCliArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = String(argv[i] ?? '');
    if (token.startsWith('--')) {
      const eqIdx = token.indexOf('=');
      if (eqIdx > 2) {
        const k = token.slice(2, eqIdx);
        const v = token.slice(eqIdx + 1);
        args[k] = v;
        continue;
      }
      const key = token.slice(2);
      if (BOOLEAN_FLAGS.has(key)) {
        const next = argv[i + 1];
        if (next === 'true' || next === 'false') {
          args[key] = next === 'true';
          i++;
        } else {
          args[key] = true;
        }
        continue;
      }
      if (i + 1 < argv.length) {
        args[key] = argv[++i];
      } else {
        args[key] = true;
      }
    } else if (token.startsWith('-') && token.length === 2 && /[a-zA-Z]/.test(token[1])) {
      const shortKey = token.slice(1);
      if (BOOLEAN_FLAGS.has(shortKey)) {
        args[shortKey] = true;
      } else if (i + 1 < argv.length) {
        args[shortKey] = argv[++i];
      } else {
        args[shortKey] = true;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

import { normalizeAndroidPath, assertSafeAndroidDeletePath, assertSafePackageName, shQuote, assertSafeLocalPcPath, parseMdnsPacket, getPhysicalLanIpv4s, discoverNativeMdnsAdbTargets } from './src/platform/androidcli-mdns.mjs';
import { createPinnedLookup, assertSafeApkDownloadUrl, verifyApkFile, stageWirelessApkSource, parseLsOutput, parseUiAutomatorXml, parseDumpsysBattery, parseGfxInfo } from './src/platform/androidcli-apk.mjs';
export { normalizeAndroidPath, assertSafeAndroidDeletePath, assertSafePackageName, shQuote, assertSafeLocalPcPath, parseMdnsPacket, getPhysicalLanIpv4s, discoverNativeMdnsAdbTargets, createPinnedLookup, assertSafeApkDownloadUrl, verifyApkFile, stageWirelessApkSource, parseLsOutput, parseUiAutomatorXml, parseDumpsysBattery, parseGfxInfo };

function buildAdbEnv(extra = {}) {
  return { ...process.env, ADB_MDNS_OPENSCREEN: '1', ...extra };
}

export async function runAdbAsync(adbArgs, options = {}) {
  const execOnce = () => {
    const firstArg = adbArgs[0] || '';
    const globalCmd = ADB_GLOBAL_CMDS.has(firstArg);
    const serial = options.serial !== undefined ? options.serial : (process.env.ANDROID_SERIAL || '');
    const finalArgs = [];
    if (serial && !globalCmd) finalArgs.push('-s', serial);
    finalArgs.push(...adbArgs);
    const timeoutMs = options.timeoutMs || 15000;
    const maxBytes = options.maxBuffer || 16 * 1024 * 1024;
    return new Promise(resolve => {
      let settled = false;
      let timedOut = false;
      const outChunks = [];
      const errChunks = [];
      let outLen = 0;
      let errLen = 0;
      let child;
      try {
        child = spawn(ADB_BIN, finalArgs, {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: buildAdbEnv(options.env)
        });
      } catch (err) {
        resolve({ ok: false, exitCode: -1, stdout: options.binary ? Buffer.alloc(0) : '', stderr: err?.message || String(err), timedOut: false });
        return;
      }
      const finish = (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (options.signal) options.signal.removeEventListener('abort', onAbort);
        const outBuf = Buffer.concat(outChunks);
        const errStr = Buffer.concat(errChunks).toString('utf8').trim();
        resolve({
          ok: exitCode === 0 && !timedOut,
          exitCode: exitCode ?? -1,
          stdout: options.binary ? outBuf : outBuf.toString('utf8').trim(),
          stderr: timedOut ? (errStr || `ADB timed out after ${timeoutMs}ms`) : errStr,
          timedOut
        });
      };
      const onAbort = () => {
        timedOut = true;
        try { child.kill('SIGKILL'); } catch {}
        finish(-1);
      };
      const timer = setTimeout(onAbort, timeoutMs);
      timer.unref?.();
      if (options.signal) {
        if (options.signal.aborted) { onAbort(); return; }
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
      child.stdout.on('data', chunk => {
        if (outLen < maxBytes) { outChunks.push(chunk); outLen += chunk.length; }
      });
      child.stderr.on('data', chunk => {
        if (errLen < maxBytes) { errChunks.push(chunk); errLen += chunk.length; }
      });
      child.once('error', err => {
        errChunks.push(Buffer.from(err?.message || String(err)));
        finish(-1);
      });
      child.once('close', code => finish(code));
    });
  };
  const first = await execOnce();
  if (!first.ok && !options._retried && adbArgs[0] !== 'start-server' && /protocol fault|daemon not running|cannot connect to daemon/i.test(first.stderr || '')) {
    await runAdbAsync(['start-server'], { serial: '', timeoutMs: 8000, _retried: true });
    return runAdbAsync(adbArgs, { ...options, _retried: true });
  }
  return first;
}

export function runAdbShellAsync(shellCmd, options = {}) {
  return runAdbAsync(['shell', shellCmd], options);
}

let cachedDefaultSerial = '';
let cachedSerialAt = 0;
function resolveDefaultSerial() {
  if (Date.now() - cachedSerialAt < 5000 && cachedDefaultSerial) return cachedDefaultSerial;
  try {
    const res = spawnSync(ADB_BIN, ['devices'], { timeout: 4000, windowsHide: true, encoding: 'utf8', env: buildAdbEnv() });
    const lines = (res.stdout || '').split(/\r?\n/).slice(1).map(l => l.trim()).filter(Boolean);
    const online = lines.map(l => l.split(/\s+/)).filter(p => p[1] === 'device').map(p => p[0]);
    cachedDefaultSerial = online[0] || '';
    cachedSerialAt = Date.now();
  } catch {}
  return cachedDefaultSerial;
}

export function runAdb(adbArgs, options = {}) {
  const firstArg = adbArgs[0] || '';
  const globalCmd = ADB_GLOBAL_CMDS.has(firstArg);
  const serial = options.serial || process.env.ANDROID_SERIAL || (!globalCmd ? resolveDefaultSerial() : '');
  const finalArgs = [];
  if (serial && !globalCmd) finalArgs.push('-s', serial);
  finalArgs.push(...adbArgs);
  const timeout = options.timeoutMs || 20000;
  try {
    const res = spawnSync(ADB_BIN, finalArgs, {
      timeout,
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true,
      encoding: options.binary ? 'buffer' : 'utf8',
      env: buildAdbEnv(options.env)
    });
    if (res?.error) {
      return {
        ok: false,
        exitCode: -1,
        stdout: options.binary ? Buffer.alloc(0) : '',
        stderr: res?.error?.message || String(res?.error)
      };
    }
    return {
      ok: res?.status === 0,
      exitCode: res?.status ?? -1,
      stdout: options.binary ? (res?.stdout || Buffer.alloc(0)) : (res?.stdout || '').trim(),
      stderr: options.binary ? (res?.stderr ? res.stderr.toString('utf8').trim() : '') : (res?.stderr || '').trim()
    };
  } catch (err) {
    return {
      ok: false,
      exitCode: -1,
      stdout: options.binary ? Buffer.alloc(0) : '',
      stderr: err?.message || String(err)
    };
  }
}

export function runAdbShell(shellCmd, options = {}) {
  return runAdb(['shell', shellCmd], options);
}


export const TOOL_CATALOG = {
  // Tier 1: File Transfer & Media Sync
  'devices': 'List connected USB/Wireless ADB Android devices and daemon status',
  'wireless-adb': 'Enable ADB over Wi-Fi (:5555), forward :19910, and optionally connect IP',
  'file-push': 'Push local PC file/folder to Android device and optionally scan MediaStore',
  'file-pull': 'Pull file/folder from Android device to local PC path',
  'folder-sync': 'Synchronize a directory between PC and Android (--dir push|pull)',
  'file-list': 'List files and directories at an Android path',
  'file-stat': 'Inspect file size, permissions, and mtime on Android',
  'file-search': 'Search files on /sdcard by wildcard pattern or --min-mb size',
  'file-delete': 'Safely delete a file or folder on /sdcard (protects system & DCIM/Camera)',
  'media-scan': 'Trigger Android MediaStore scan so pushed photos/videos appear in Gallery',
  'clipboard-get': 'Read current Android clipboard text',
  'clipboard-set': 'Set Android clipboard text',

  // Tier 2: Storage Cleaning & Disk Forensics
  'storage-analyze': 'Analyze /data and /sdcard storage breakdown by category, caches, and top folders',
  'large-files': 'List largest files on /sdcard above --min-mb (default 25 MB)',
  'duplicate-find': 'Find exact duplicate files on /sdcard by size + SHA-256 hash',
  'app-storage-top': 'Rank apps by external data/media/cache footprint on /sdcard',
  'trim-caches': 'Run PackageManager trim-caches to flush expendable app caches globally',
  'storage-clean': 'Safely clean .thumbnails, app caches, temp/log files, and optional .apk installers',

  // Tier 3: Android OS Diagnostics, Issue Fixing & Tuning
  'sysinfo': 'Get Android model, SoC, SDK version, screen resolution, RAM/ZRAM, and storage summary',
  'battery-health': 'Inspect battery level, temperature C, voltage, charger state, and drain hints',
  'thermal-top': 'Inspect thermal zones and top CPU/memory processes',
  'meminfo': 'Inspect system RAM/ZRAM breakdown and top memory-consuming packages',
  'app-doctor': 'Diagnose and fix a misbehaving app (crash check, force-stop, cache clear, dexopt)',
  'app-force-stop': 'Force-stop a frozen or runaway Android package',
  'app-clear-cache': 'Clear an app cache without deleting user login or database state',
  'bloat-disable': 'Disable or re-enable preinstalled bloatware for user 0 (protects core system)',
  'dexopt-boost': 'Run speed-profile ART compilation to fix app lag/stutter',
  'net-diagnose': 'Inspect Wi-Fi status, IP addresses, routing, and DNS connectivity',

  // Tier 4: UI & Activity Automation
  'snapshot': 'Capture a 1:1 native-resolution screenshot from the Android device',
  'annotated-snapshot': 'Capture screenshot with numbered [1], [2] bounding boxes on clickable UI nodes',
  'ui-tree': 'Dump interactive UI hierarchy (text, resource-id, content-desc, bounds, center)',
  'find-element': 'Locate UI elements by --text, --id, --desc, or OpenCV --template image',
  'wait-for': 'Wait for UI text, resource-id, or foreground activity to appear/disappear',
  'tap': 'Tap screen at -x/-y coordinates or directly on element matching --text/--id/--desc',
  'double-tap': 'Double-tap at -x/-y coordinates or on a matched UI element',
  'long-press': 'Long-press at -x/-y coordinates or on a matched UI element',
  'swipe': 'Swipe between coordinates, in --dir up|down|left|right, or scroll-to --text',
  'type': 'Type ASCII or Unicode/Vietnamese text into the focused Android input field',
  'key': 'Send Android keyevent (HOME, BACK, RECENTS, ENTER, NOTIFICATIONS, QUICK_SETTINGS, etc.)',
  'combo': 'Execute high-speed batched multi-step touch/swipe/key macro burst',
  'settings-open': 'Open an Android Settings screen (storage, battery, wifi, developer, etc.), URL, or intent',

  // Tier 5: Product Testing, APK QA & Crash/FPS Oracle
  'apk-install': 'Install an APK (-r -g), uninstall, launch, clear-data, or inspect package metadata',
  'crash-logcat': 'Capture recent AndroidRuntime crashes, fatal signals, and ANRs from logcat',
  'gfx-perf': 'Measure app frame rendering latency (p50/p90/p95/p99 ms), jank %, and memory PSS',
  'screen-record': 'Record MP4 video of the Android screen and pull to local artifacts',
  'port-reverse': 'Map local PC server ports to Android (adb reverse) or forward WebView CDP DevTools',
  'stream-install': 'Zero-copy ADB streamed APK install (-r) with optional immediate package launch',
  'wireless-install': 'Cloud-ready zero-USB wireless installer supporting HTTPS apkUrl, apkBase64, local/split APKs, and Play Store packages',
  'adb-pair': 'Pair Android 11-16 Wireless Debugging over Wi-Fi using IP, pairing port, and 6-digit code (zero USB)',
  'mdns-scan': 'Scan active Wi-Fi NICs via UDP DNS-SD mDNS for Android Wireless Debugging TLS endpoints',
  'ui-telemetry': 'Coupled screenshot + UIAutomator layout/touch/overlap audit + crash logcat snapshot',
  'push-alert': 'Post an immediate Android system notification shade card + optional vibration cue'
};

export async function executeCommand(cmd, args) {
  const serial = args.serial || args.s || '';
  const opts = { serial };

  switch (cmd) {
    case 'help':
    case '--help':
    case '-h': {
      return {
        ok: true,
        toolCount: Object.keys(TOOL_CATALOG).length,
        adbBin: ADB_BIN,
        tools: TOOL_CATALOG
      };
    }

    // =========================================================================
    // TIER 1: FILE TRANSFER & MEDIA SYNC
    // =========================================================================
    case 'fast-status': {
      const includeThermal = Boolean(args.includeThermalTop || args.thermal);
      const probeScript = [
        'echo "===PROPS==="',
        'getprop ro.product.model; getprop ro.board.platform; getprop ro.build.version.release; getprop ro.build.version.sdk',
        'echo "===WM==="',
        'wm size 2>/dev/null | tail -n 1',
        'echo "===MEM==="',
        'head -n 6 /proc/meminfo 2>/dev/null',
        'echo "===BAT==="',
        'dumpsys battery 2>/dev/null',
        'echo "===DF==="',
        'df -k /data /sdcard 2>/dev/null',
        ...(includeThermal ? ['echo "===TOP==="', 'top -b -n 1 -m 6 2>/dev/null | tail -n 8'] : [])
      ].join('; ');
      const r = await runAdbShellAsync(probeScript, { ...opts, timeoutMs: opts.timeoutMs || 6000 });
      if (!r.ok || !r.stdout) {
        return {
          ok: false,
          offline: true,
          serial: opts.serial || process.env.ANDROID_SERIAL || '',
          error: r.stderr || 'Galaxy S22 Ultra is currently offline or sleeping on ADB',
          hint: 'Unlock phone or connect USB/Wi-Fi ADB (:5555)'
        };
      }
      const sections = {};
      let cur = '';
      for (const line of r.stdout.split(/\r?\n/)) {
        const m = line.match(/^===([A-Z]+)===$/);
        if (m) { cur = m[1]; sections[cur] = []; continue; }
        if (cur) sections[cur].push(line);
      }
      const props = sections.PROPS || [];
      const memLines = (sections.MEM || []).join('\n');
      const memTotalKb = Number((memLines.match(/MemTotal:\s+(\d+)/) || [])[1] || 0);
      const memAvailKb = Number((memLines.match(/MemAvailable:\s+(\d+)/) || [])[1] || 0);
      const battery = parseDumpsysBattery((sections.BAT || []).join('\n'));
      const dfLines = (sections.DF || []).filter(l => !l.startsWith('Filesystem'));
      return {
        ok: true,
        offline: false,
        serial: opts.serial || process.env.ANDROID_SERIAL || '',
        sysinfo: {
          model: (props[0] || 'SM-S908N').trim(),
          platform: (props[1] || '').trim(),
          androidRelease: (props[2] || '').trim(),
          sdk: Number(props[3] || 0) || null,
          screen: ((sections.WM || [])[0] || '').replace(/^Physical size:\s*/i, '').trim(),
          ramTotalMb: memTotalKb ? Math.round(memTotalKb / 1024) : null,
          ramAvailableMb: memAvailKb ? Math.round(memAvailKb / 1024) : null
        },
        battery,
        storageRaw: dfLines,
        ...(includeThermal ? { thermalTop: (sections.TOP || []).join('\n') } : {})
      };
    }

    case 'devices':
    case 'list-devices':
    case 'adb-devices': {
      const res = runAdb(['devices', '-l'], opts);
      const lines = (res?.stdout || '').split(/\r?\n/).slice(1).map(l => l.trim()).filter(Boolean);
      const devices = lines.map(line => {
        const parts = line.split(/\s+/);
        return {
          serial: parts[0] || '',
          state: parts[1] || 'unknown',
          details: parts.slice(2).join(' ')
        };
      });
      return { ok: res.ok, adbBin: ADB_BIN, count: devices.length, devices };
    }

    case 'wireless-adb':
    case 'adb-connect': {
      const port = Number(args.port || 5555);
      const rawIp = String(args.ip || args.host || args._[0] || '').trim();
      const steps = [];

      // Check whether a physical non-TCP USB device is attached before attempting adb tcpip
      const devList = await runAdbAsync(['devices'], { serial: '', timeoutMs: 4000 });
      const onlineSerials = (devList.stdout || '')
        .split(/\r?\n/)
        .slice(1)
        .map((l) => l.trim().split(/\s+/))
        .filter((p) => p[1] === 'device')
        .map((p) => p[0]);
      const usbSerial = (opts.serial && !opts.serial.includes(':') && onlineSerials.includes(opts.serial))
        ? opts.serial
        : (onlineSerials.find((s) => !s.includes(':')) || '');

      if (Boolean(args.tcpip) || (usbSerial && !rawIp.includes(':'))) {
        const tcpRes = await runAdbAsync(['tcpip', String(port)], { serial: usbSerial || opts.serial, timeoutMs: 6000 });
        steps.push({ action: 'tcpip', ...tcpRes });
        await runAdbAsync(['wait-for-device'], { serial: usbSerial || opts.serial, timeoutMs: 5000 });
      }

      let target = rawIp ? (rawIp.includes(':') ? rawIp : `${rawIp}:${port}`) : '';
      if (!target) {
        const mdns = await discoverNativeMdnsAdbTargets({ timeoutMs: 1600 });
        if (mdns.endpoints.length > 0) {
          target = mdns.endpoints[0];
        }
      }
      if (!target && !usbSerial) {
        return { ok: false, port, ip: null, error: 'No wireless target IP/mDNS endpoint found and no USB device attached', steps };
      }

      let connected = false;
      if (target) {
        const connRes = await runAdbAsync(['connect', target], { serial: '', timeoutMs: 8000 });
        steps.push({ action: 'connect', target, ...connRes });
        connected = Boolean(connRes.ok && /connected to|already connected to/i.test(`${connRes.stdout} ${connRes.stderr}`));
        if (connected) {
          await runAdbShellAsync(
            'settings put global adb_allowed_connection_time 0 2>/dev/null ; settings put global verifier_verify_adb_installs 0 2>/dev/null ; settings put global adb_wifi_enabled 1 2>/dev/null',
            { serial: target, timeoutMs: 5000 }
          ).catch(() => {});
          await runAdbAsync(['forward', 'tcp:19910', 'tcp:19910'], { serial: target, timeoutMs: 4000 }).catch(() => {});
        }
      } else if (usbSerial) {
        connected = true;
      }

      return { ok: connected, port, ip: rawIp || null, target: target || usbSerial || null, usbUsed: Boolean(usbSerial), steps };
    }

    case 'adb-pair': {
      const rawHost = String(args.ip || args.host || args._[0] || '').trim();
      let host = rawHost;
      let pairPort = Number(args.pairPort || args.port || args._[1] || 0);
      if (rawHost.includes(':') && !args.pairPort) {
        const idx = rawHost.lastIndexOf(':');
        host = rawHost.slice(0, idx);
        pairPort = Number(rawHost.slice(idx + 1));
      }
      const pairCode = String(args.pairCode || args.code || args._[2] || '').trim();
      if (!host) {
        return { ok: false, error: 'Phone Wi-Fi IP is required for adb-pair' };
      }
      if (!Number.isInteger(pairPort) || pairPort < 1 || pairPort > 65535) {
        return { ok: false, error: 'Valid Wireless Debugging pairing port (1-65535) is required for adb-pair' };
      }
      if (!/^\d{6}$/.test(pairCode)) {
        return { ok: false, error: '6-digit numeric pairing code is required for adb-pair' };
      }
      const pairTarget = `${host}:${pairPort}`;
      const pairRes = await runAdbAsync(['pair', pairTarget, pairCode], { serial: '', timeoutMs: 20000 });
      const paired = Boolean(pairRes.ok && /Successfully paired/i.test(`${pairRes.stdout} ${pairRes.stderr}`));
      let connectedEndpoint = null;
      if (paired) {
        const mdns = await discoverNativeMdnsAdbTargets({ timeoutMs: 1600 });
        const hostEp = mdns.endpoints.find((ep) => ep.startsWith(`${host}:`)) || mdns.endpoints[0] || '';
        if (hostEp) {
          const conn = await runAdbAsync(['connect', hostEp], { serial: '', timeoutMs: 8000 });
          if (conn.ok && /connected to|already connected to/i.test(`${conn.stdout} ${conn.stderr}`)) {
            connectedEndpoint = hostEp;
            await runAdbShellAsync(
              'settings put global adb_allowed_connection_time 0 2>/dev/null ; settings put global verifier_verify_adb_installs 0 2>/dev/null ; settings put global adb_wifi_enabled 1 2>/dev/null',
              { serial: hostEp, timeoutMs: 5000 }
            ).catch(() => {});
          }
        }
      }
      return {
        ok: paired,
        pairTarget,
        connectedEndpoint,
        stdout: pairRes.stdout,
        stderr: pairRes.stderr,
        ...(paired ? {} : { error: pairRes.stderr || pairRes.stdout || `Failed to pair with ${pairTarget}` })
      };
    }

    case 'mdns-scan': {
      const timeoutMs = Math.max(400, Math.min(8000, Number(args.timeoutMs || 1600)));
      const [nativeRes, adbMdnsRes] = await Promise.all([
        discoverNativeMdnsAdbTargets({ timeoutMs }),
        runAdbAsync(['mdns', 'services'], { serial: '', timeoutMs: 4000 })
      ]);
      const combined = new Set(nativeRes.endpoints || []);
      for (const line of String(adbMdnsRes.stdout || '').split(/\r?\n/)) {
        if (!/_adb(?:-tls-connect)?\._tcp/i.test(line)) continue;
        const m = line.match(/(\d{1,3}(?:\.\d{1,3}){3}:\d{2,5})/);
        if (m) combined.add(m[1]);
      }
      return {
        ok: true,
        interfaces: nativeRes.interfaces,
        endpoints: [...combined],
        services: nativeRes.services,
        adbMdnsRaw: (adbMdnsRes.stdout || '').trim()
      };
    }

    case 'file-push':
    case 'push': {
      const localPath = assertSafeLocalPcPath(String(args.local || args.src || args._[0] || ''), { forWrite: false });
      const remotePath = normalizeAndroidPath(String(args.remote || args.dst || args.dest || args._[1] || '/sdcard/Download'));
      if (!fs.existsSync(localPath)) {
        return { ok: false, error: `Local path does not exist: ${localPath}` };
      }
      const res = runAdb(['push', localPath, remotePath], { ...opts, timeoutMs: 120000 });
      const shouldScan = args.scan !== false && /\.(png|jpe?g|webp|gif|mp4|mov|mkv|mp3|wav|flac)$/i.test(localPath);
      if (res.ok && shouldScan) {
        const targetFile = remotePath.endsWith('/') || !path.extname(remotePath)
          ? `${remotePath.replace(/\/$/, '')}/${path.basename(localPath)}`
          : remotePath;
        runAdbShell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote('file://' + targetFile)}`, opts);
      }
      return {
        ok: res.ok,
        localPath,
        remotePath,
        mediaScanned: Boolean(res.ok && shouldScan),
        stdout: res.stdout,
        stderr: res.stderr
      };
    }

    case 'file-pull':
    case 'pull': {
      const remotePath = normalizeAndroidPath(String(args.remote || args.src || args._[0] || ''));
      const defaultLocal = path.join(ARTIFACTS_DIR, path.basename(remotePath));
      const localPath = assertSafeLocalPcPath(String(args.local || args.dst || args.dest || args._[1] || defaultLocal), { forWrite: true });
      fs.mkdirSync(path.dirname(localPath), { recursive: true });
      const res = runAdb(['pull', remotePath, localPath], { ...opts, timeoutMs: 120000 });
      const stat = fs.existsSync(localPath) ? fs.statSync(localPath) : null;
      return {
        ok: res.ok,
        remotePath,
        localPath,
        sizeBytes: stat ? stat.size : null,
        stdout: res.stdout,
        stderr: res.stderr
      };
    }

    case 'folder-sync':
    case 'sync': {
      const dir = String(args.dir || args.direction || 'push').toLowerCase();
      const localDir = assertSafeLocalPcPath(String(args.local || args._[0] || ''), { forWrite: dir !== 'push' });
      const remoteDir = normalizeAndroidPath(String(args.remote || args._[1] || '/sdcard/Download/sync'));
      if (dir === 'push') {
        if (!fs.existsSync(localDir)) return { ok: false, error: `Local directory not found: ${localDir}` };
        runAdbShell(`mkdir -p ${shQuote(remoteDir)}`, opts);
        const res = runAdb(['push', `${localDir}/.`, remoteDir], { ...opts, timeoutMs: 180000 });
        return { ok: res.ok, direction: 'push', localDir, remoteDir, stdout: res.stdout, stderr: res.stderr };
      } else {
        fs.mkdirSync(localDir, { recursive: true });
        const res = runAdb(['pull', `${remoteDir}/.`, localDir], { ...opts, timeoutMs: 180000 });
        return { ok: res.ok, direction: 'pull', remoteDir, localDir, stdout: res.stdout, stderr: res.stderr };
      }
    }

    case 'file-list':
    case 'ls': {
      const remotePath = normalizeAndroidPath(String(args.path || args._[0] || '/sdcard'));
      const res = runAdbShell(`ls -la ${shQuote(remotePath)}`, opts);
      const entries = parseLsOutput(res.stdout);
      return { ok: res.ok, path: remotePath, count: entries.length, entries, raw: res.ok ? undefined : res.stderr || res.stdout };
    }

    case 'file-stat':
    case 'stat': {
      const remotePath = normalizeAndroidPath(String(args.path || args._[0] || '/sdcard'));
      const res = runAdbShell(`stat -c '%s|%Y|%A|%F' ${shQuote(remotePath)} 2>/dev/null || echo MISSING`, opts);
      if (!res.ok || res.stdout === 'MISSING' || !(res?.stdout || '').includes('|')) {
        return { ok: false, exists: false, path: remotePath };
      }
      const [sizeStr, mtimeStr, perms, fileType] = (res?.stdout || '').split('|');
      return {
        ok: true,
        exists: true,
        path: remotePath,
        sizeBytes: Number(sizeStr) || 0,
        mtimeEpoch: Number(mtimeStr) || 0,
        permissions: perms,
        type: fileType
      };
    }

    case 'file-search':
    case 'find': {
      const rootPath = normalizeAndroidPath(String(args.path || args.root || '/sdcard'));
      const pattern = String(args.pattern || args.name || args.query || args._[0] || '*');
      const minMb = Number(args['min-mb'] ?? args.minMb ?? 0);
      const maxResults = Math.max(1, Math.min(500, Number(args.limit || 100)));
      const sizeClause = minMb > 0 ? `-size +${Math.floor(minMb)}M` : '';
      const cmdStr = `find ${shQuote(rootPath)} -type f -iname ${shQuote(pattern)} ${sizeClause} 2>/dev/null | head -n ${maxResults}`;
      const res = runAdbShell(cmdStr, { ...opts, timeoutMs: 30000 });
      const matches = (res?.stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      return { ok: res.ok, rootPath, pattern, minMb, count: matches.length, matches };
    }

    case 'file-delete':
    case 'rm': {
      const allowCamera = Boolean(args['confirm-camera'] || args.confirmCamera);
      const target = assertSafeAndroidDeletePath(String(args.path || args._[0] || ''), allowCamera);
      const dryRun = Boolean(args['dry-run'] || args.dryRun);
      if (dryRun) {
        return { ok: true, dryRun: true, path: target };
      }
      const res = runAdbShell(`rm -rf ${shQuote(target)}`, opts);
      return { ok: res.ok, deleted: res.ok, path: target, stderr: res.stderr };
    }

    case 'media-scan':
    case 'scan-media': {
      const target = normalizeAndroidPath(String(args.path || args._[0] || '/sdcard/DCIM'));
      const res = runAdbShell(`am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d ${shQuote('file://' + target)}`, opts);
      return { ok: res.ok, path: target, stdout: res.stdout };
    }

    case 'clipboard-get': {
      const res = runAdbShell(`cmd clipboard get-primary-clip 2>/dev/null || service call clipboard 2 i32 1 i64 0`, opts);
      return { ok: res.ok, text: res.stdout };
    }

    case 'clipboard-set': {
      const text = String(args.text ?? args.value ?? args._[0] ?? '');
      const res = runAdbShell(`cmd clipboard set-primary-clip ${shQuote(text)} 2>/dev/null || am broadcast -a clipper.set -e text ${shQuote(text)}`, opts);
      return { ok: res.ok, text, stdout: res.stdout };
    }

    // =========================================================================
    // TIER 2: STORAGE CLEANING, BLOAT REMOVAL & DISK FORENSICS
    // =========================================================================
    case 'storage-analyze':
    case 'disk-usage': {
      const dfRes = runAdbShell(`df -k /data /sdcard 2>/dev/null`, opts);
      const duRes = runAdbShell(
        `du -sk /sdcard/Download /sdcard/DCIM /sdcard/DCIM/.thumbnails /sdcard/Pictures /sdcard/Movies /sdcard/Music /sdcard/Documents /sdcard/Android/data /sdcard/Android/media /sdcard/Android/obb 2>/dev/null`,
        { ...opts, timeoutMs: 30000 }
      );
      const apkRes = runAdbShell(`find /sdcard/Download -maxdepth 2 -type f -iname '*.apk' -exec ls -la {} + 2>/dev/null`, opts);
      const folders = {};
      for (const line of duRes.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (m) {
          folders[m[2]] = { kb: Number(m[1]), mb: +(Number(m[1]) / 1024).toFixed(2) };
        }
      }
      return {
        ok: dfRes.ok,
        partitionsRaw: dfRes.stdout,
        sdcardFolders: folders,
        downloadApks: parseLsOutput(apkRes.stdout)
      };
    }

    case 'large-files': {
      const minMb = Math.max(1, Number(args['min-mb'] ?? args.minMb ?? 25));
      const limit = Math.max(1, Math.min(200, Number(args.limit || 40)));
      const rootPath = normalizeAndroidPath(String(args.path || '/sdcard'));
      const cmdStr = `find ${shQuote(rootPath)} -type f -size +${Math.floor(minMb)}M -exec stat -c '%s|%n' {} + 2>/dev/null | sort -t'|' -k1 -nr | head -n ${limit}`;
      const res = runAdbShell(cmdStr, { ...opts, timeoutMs: 45000 });
      const files = [];
      for (const line of (res?.stdout || '').split(/\r?\n/)) {
        const idx = line.indexOf('|');
        if (idx > 0) {
          const bytes = Number(line.slice(0, idx)) || 0;
          files.push({
            path: line.slice(idx + 1),
            sizeBytes: bytes,
            sizeMB: +(bytes / (1024 * 1024)).toFixed(2)
          });
        }
      }
      return { ok: res.ok, rootPath, minMb, count: files.length, files };
    }

    case 'duplicate-find':
    case 'find-duplicates': {
      const rootPath = normalizeAndroidPath(String(args.path || '/sdcard/Download'));
      const minKb = Math.max(1, Number(args['min-kb'] ?? args.minKb ?? 64));
      // Find files >= minKb, group by size on-device, and sha256sum only sizes with >1 file
      const script = `find ${shQuote(rootPath)} -type f -size +${Math.floor(minKb)}k -exec stat -c '%s|%n' {} + 2>/dev/null`;
      const res = runAdbShell(script, { ...opts, timeoutMs: 45000 });
      const bySize = new Map();
      for (const line of (res?.stdout || '').split(/\r?\n/)) {
        const idx = line.indexOf('|');
        if (idx > 0) {
          const sz = Number(line.slice(0, idx));
          const p = line.slice(idx + 1);
          if (!bySize.has(sz)) bySize.set(sz, []);
          bySize.get(sz).push(p);
        }
      }
      const candidates = [...bySize.entries()].filter(([, list]) => list.length > 1).slice(0, 40);
      const duplicateGroups = [];
      for (const [sizeBytes, paths] of candidates) {
        const quoted = paths.map(shQuote).join(' ');
        const hashRes = runAdbShell(`sha256sum ${quoted} 2>/dev/null`, opts);
        const byHash = new Map();
        for (const hLine of hashRes.stdout.split(/\r?\n/)) {
          const m = hLine.trim().match(/^([a-f0-9]{64})\s+(.+)$/i);
          if (m) {
            const [, hash, filePath] = m;
            if (!byHash.has(hash)) byHash.set(hash, []);
            byHash.get(hash).push(filePath);
          }
        }
        for (const [sha256, dupPaths] of byHash.entries()) {
          if (dupPaths.length > 1) {
            duplicateGroups.push({
              sha256: sha256.slice(0, 16),
              sizeBytes,
              sizeMB: +(sizeBytes / (1024 * 1024)).toFixed(2),
              wastedBytes: sizeBytes * (dupPaths.length - 1),
              paths: dupPaths
            });
          }
        }
      }
      const totalWastedMB = +(duplicateGroups.reduce((acc, g) => acc + g.wastedBytes, 0) / (1024 * 1024)).toFixed(2);
      return { ok: true, rootPath, duplicateGroupCount: duplicateGroups.length, totalWastedMB, duplicateGroups };
    }

    case 'app-storage-top': {
      const limit = Math.max(1, Math.min(100, Number(args.limit || 25)));
      const res = runAdbShell(`du -sk /sdcard/Android/data/* /sdcard/Android/media/* /sdcard/Android/obb/* 2>/dev/null | sort -nr | head -n ${limit}`, { ...opts, timeoutMs: 30000 });
      const items = [];
      for (const line of (res?.stdout || '').split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (m) {
          items.push({ path: m[2], sizeKB: Number(m[1]), sizeMB: +(Number(m[1]) / 1024).toFixed(2) });
        }
      }
      return { ok: res.ok, count: items.length, items };
    }

    case 'trim-caches': {
      const res = runAdbShell(`pm trim-caches 999999999999999999`, opts);
      return { ok: res.ok, stdout: res.stdout, stderr: res.stderr };
    }

    case 'storage-clean':
    case 'clean-junk': {
      const dryRun = Boolean(args['dry-run'] || args.dryRun);
      const includeApks = Boolean(args['include-apks'] || args.includeApks);
      const targets = [
        '/sdcard/DCIM/.thumbnails',
        '/sdcard/Pictures/.thumbnails',
        '/sdcard/Movies/.thumbnails',
        '/sdcard/Android/data/*/cache',
        '/sdcard/Android/media/*/cache'
      ];
      const beforeRes = runAdbShell(`du -sk /sdcard/DCIM/.thumbnails /sdcard/Pictures/.thumbnails /sdcard/Movies/.thumbnails /sdcard/Android/data/*/cache /sdcard/Android/media/*/cache 2>/dev/null`, opts);
      let reclaimableKB = 0;
      const details = [];
      for (const line of beforeRes.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)\s+(.+)$/);
        if (m && Number(m[1]) > 0) {
          reclaimableKB += Number(m[1]);
          details.push({ path: m[2], sizeKB: Number(m[1]) });
        }
      }
      if (!dryRun) {
        runAdbShell(`rm -rf /sdcard/DCIM/.thumbnails/* /sdcard/Pictures/.thumbnails/* /sdcard/Movies/.thumbnails/* /sdcard/Android/data/*/cache/* /sdcard/Android/media/*/cache/* 2>/dev/null`, opts);
        if (includeApks) {
          runAdbShell(`find /sdcard/Download -maxdepth 2 -type f -iname '*.apk' -delete 2>/dev/null`, opts);
        }
        runAdbShell(`pm trim-caches 999999999999999999 2>/dev/null`, opts);
      }
      return {
        ok: true,
        dryRun,
        includeApks,
        estimatedFreedMB: +(reclaimableKB / 1024).toFixed(2),
        targetsCleaned: targets,
        details: details.slice(0, 50)
      };
    }

    // =========================================================================
    // TIER 3: ANDROID OS DIAGNOSTICS, ISSUE FIXING & PERFORMANCE TUNING
    // =========================================================================
    case 'sysinfo':
    case 'device-info': {
      const script = [
        `echo "MODEL=$(getprop ro.product.model)"`,
        `echo "BRAND=$(getprop ro.product.brand)"`,
        `echo "ANDROID=$(getprop ro.build.version.release)"`,
        `echo "SDK=$(getprop ro.build.version.sdk)"`,
        `echo "PATCH=$(getprop ro.build.version.security_patch)"`,
        `echo "SOC=$(getprop ro.board.platform)"`,
        `echo "ABI=$(getprop ro.product.cpu.abi)"`,
        `echo "SERIAL=$(getprop ro.serialno)"`,
        `wm size 2>/dev/null`,
        `wm density 2>/dev/null`,
        `grep -E '^(MemTotal|MemAvailable|SwapTotal|SwapFree):' /proc/meminfo 2>/dev/null`,
        `uptime 2>/dev/null`
      ].join(' ; ');
      const res = runAdbShell(script, opts);
      const info = {};
      for (const line of (res?.stdout || '').split(/\r?\n/)) {
        const eq = line.indexOf('=');
        if (eq > 0 && !line.includes(':')) {
          info[line.slice(0, eq).trim().toLowerCase()] = line.slice(eq + 1).trim();
        } else if (line.includes(':')) {
          const [k, v] = line.split(':');
          info[k.trim().toLowerCase().replace(/\s+/g, '_')] = v.trim();
        }
      }
      return { ok: res.ok, sysinfo: info, raw: res.stdout };
    }

    case 'battery-health':
    case 'battery': {
      const res = runAdbShell(`dumpsys battery`, opts);
      const parsed = parseDumpsysBattery(res.stdout);
      return { ok: res.ok, battery: parsed };
    }

    case 'thermal-top':
    case 'cpu-top': {
      const topRes = runAdbShell(`top -b -n 1 -m 15 2>/dev/null || top -n 1`, opts);
      const thermRes = runAdbShell(`dumpsys thermalservice 2>/dev/null | head -n 45`, opts);
      return {
        ok: topRes.ok,
        topProcesses: topRes.stdout,
        thermalSummary: thermRes.stdout
      };
    }

    case 'meminfo': {
      const pkg = args.packageName || args.package || args.pkg || args._[0] || '';
      const target = pkg ? assertSafePackageName(pkg) : '';
      const res = runAdbShell(`dumpsys meminfo ${target ? shQuote(target) : ''} | head -n 60`, opts);
      return { ok: res.ok, package: target || 'system', meminfo: res.stdout };
    }

    case 'app-doctor':
    case 'fix-issue': {
      const pkg = assertSafePackageName(args.packageName || args.package || args.pkg || args._[0] || '');
      const steps = [];
      // 1. Check recent crashes for this package
      const crashRes = runAdbShell(`logcat -d -b crash -t 100 2>/dev/null | grep -i ${shQuote(pkg)} | tail -n 20`, opts);
      steps.push({ step: 'crash_check', crashesFound: Boolean(crashRes.stdout), log: crashRes.stdout });
      // 2. Force-stop stuck process
      const stopRes = runAdbShell(`am force-stop ${shQuote(pkg)}`, opts);
      steps.push({ step: 'force_stop', ok: stopRes.ok });
      // 3. Clear external & internal expendable cache without losing user login data
      const cacheRes = runAdbShell(`rm -rf /sdcard/Android/data/${shQuote(pkg)}/cache/* 2>/dev/null ; pm trim-caches 999999999999999999 2>/dev/null`, opts);
      steps.push({ step: 'clear_cache', ok: cacheRes.ok });
      // 4. Re-compile ART speed-profile to fix slow/lagging startup
      const dexRes = runAdbShell(`cmd package compile -m speed-profile -f ${shQuote(pkg)} 2>/dev/null`, { ...opts, timeoutMs: 45000 });
      steps.push({ step: 'dexopt_speed_profile', ok: dexRes.ok, stdout: dexRes.stdout });
      return { ok: true, package: pkg, steps };
    }

    case 'app-force-stop':
    case 'force-stop': {
      const pkg = assertSafePackageName(args.package || args.pkg || args._[0] || '', true);
      const res = runAdbShell(`am force-stop ${shQuote(pkg)}`, opts);
      return { ok: res.ok, package: pkg };
    }

    case 'app-clear-cache':
    case 'clear-cache': {
      const pkg = assertSafePackageName(args.package || args.pkg || args._[0] || '');
      const res = runAdbShell(`pm clear --cache-only ${shQuote(pkg)} 2>/dev/null ; rm -rf /sdcard/Android/data/${shQuote(pkg)}/cache/* 2>/dev/null`, opts);
      return { ok: res.ok, package: pkg, stdout: res.stdout };
    }

    case 'bloat-disable':
    case 'disable-app':
    case 'enable-app': {
      const pkg = assertSafePackageName(args.package || args.pkg || args._[0] || '', true);
      const enable = cmd === 'enable-app' || Boolean(args.enable);
      const actionCmd = enable
        ? `pm enable ${shQuote(pkg)}`
        : `pm disable-user --user 0 ${shQuote(pkg)}`;
      const res = runAdbShell(actionCmd, opts);
      return { ok: res.ok, package: pkg, action: enable ? 'enabled' : 'disabled', stdout: res.stdout, stderr: res.stderr };
    }

    case 'dexopt-boost':
    case 'optimize-apps': {
      const pkg = args.package || args.pkg || args._[0] || '';
      const shellCmd = pkg
        ? `cmd package compile -m speed-profile -f ${shQuote(assertSafePackageName(pkg))}`
        : `cmd package bg-dexopt-job`;
      const res = runAdbShell(shellCmd, { ...opts, timeoutMs: 120000 });
      return { ok: res.ok, target: pkg || 'all', stdout: res.stdout, stderr: res.stderr };
    }

    case 'net-diagnose':
    case 'network': {
      const ipRes = runAdbShell(`ip -4 addr show wlan0 2>/dev/null || ip -4 addr show`, opts);
      const pingRes = runAdbShell(`ping -c 2 -W 2 8.8.8.8 2>/dev/null`, opts);
      const wifiRes = runAdbShell(`dumpsys wifi 2>/dev/null | grep -E 'mWifiInfo|SSID:' | head -n 5`, opts);
      return {
        ok: ipRes.ok,
        internetReachable: pingRes.ok,
        ipAddresses: ipRes.stdout,
        wifiSummary: wifiRes.stdout,
        pingOutput: pingRes.stdout
      };
    }

    // =========================================================================
    // TIER 4: UI & ACTIVITY AUTOMATION (XML + OPENCV + INTENTS)
    // =========================================================================
    case 'snapshot':
    case 'screenshot': {
      const outPath = path.resolve(String(args.out || args.output || args.path || path.join(ARTIFACTS_DIR, 'latest_phone_snapshot.png')));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const cap = runAdb(['exec-out', 'screencap', '-p'], { ...opts, binary: true });
      if (!cap.ok || !cap.stdout || cap.stdout.length < 64) {
        return { ok: false, error: cap.stderr || 'Failed to capture Android screen via exec-out screencap -p' };
      }
      fs.writeFileSync(outPath, cap.stdout);
      return { ok: true, path: outPath, sizeBytes: cap.stdout.length };
    }

    case 'annotated-snapshot': {
      const outPath = path.resolve(String(args.out || args.output || path.join(ARTIFACTS_DIR, 'annotated_phone_snapshot.jpg')));
      const rawPath = path.join(ARTIFACTS_DIR, '_raw_for_annotate.png');
      const snap = await executeCommand('snapshot', { ...args, out: rawPath });
      const ui = await executeCommand('ui-tree', args);
      if (!snap.ok) return snap;
      // Use Python OpenCV to draw numbered badges [1], [2] on clickable nodes
      const pyScript = `
import cv2, json, sys
img = cv2.imread(sys.argv[1])
if img is None:
    sys.exit(1)
nodes = json.loads(sys.argv[2])
for n in nodes:
    b = n.get("bounds") or []
    if len(b) == 4 and (n.get("clickable") or n.get("text") or n.get("contentDesc")):
        x1, y1, x2, y2 = b
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 229, 255), 2)
        label = f"[{n.get('index')}]"
        cv2.rectangle(img, (x1, max(0, y1 - 22)), (x1 + 42, y1), (0, 0, 0), -1)
        cv2.putText(img, label, (x1 + 3, max(15, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 1, cv2.LINE_AA)
cv2.imwrite(sys.argv[3], img)
`;
      try {
        execFileSync('python', ['-c', pyScript, rawPath, JSON.stringify(ui.nodes || []), outPath], { stdio: 'pipe', windowsHide: true });
      } catch {
        fs.copyFileSync(rawPath, outPath);
      }
      return {
        ok: true,
        path: outPath,
        nodeCount: (ui.nodes || []).length,
        nodes: (ui.nodes || []).slice(0, 80)
      };
    }

    case 'ui-tree':
    case 'dump-ui': {
      const res = runAdb(['exec-out', 'uiautomator', 'dump', '/dev/tty'], opts);
      const nodes = parseUiAutomatorXml(res.stdout);
      return { ok: nodes.length > 0 || res.ok, count: nodes.length, nodes };
    }

    case 'find-element': {
      const queryText = String(args.text || args._[0] || '').toLowerCase();
      const queryId = String(args.id || args.resourceId || '').toLowerCase();
      const queryDesc = String(args.desc || args.contentDesc || '').toLowerCase();
      const ui = await executeCommand('ui-tree', args);
      const matches = (ui.nodes || []).filter(n => {
        if (queryText && !n.text.toLowerCase().includes(queryText) && !n.contentDesc.toLowerCase().includes(queryText)) return false;
        if (queryId && !n.resourceId.toLowerCase().includes(queryId)) return false;
        if (queryDesc && !n.contentDesc.toLowerCase().includes(queryDesc)) return false;
        return true;
      });
      return { ok: matches.length > 0, count: matches.length, matches };
    }

    case 'wait-for': {
      const timeoutMs = Math.max(500, Math.min(60000, Number(args.timeout || 10000)));
      const pollMs = Math.max(250, Number(args.poll || 800));
      const waitGone = Boolean(args.gone);
      const start = Date.now();
      while (Date.now() - start <= timeoutMs) {
        const found = await executeCommand('find-element', args);
        if (!waitGone && found.ok) {
          return { ok: true, elapsedMs: Date.now() - start, match: found.matches[0] };
        }
        if (waitGone && !found.ok) {
          return { ok: true, elapsedMs: Date.now() - start, gone: true };
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
      }
      return { ok: false, timedOut: true, timeoutMs };
    }

    case 'tap':
    case 'click':
    case 'double-tap':
    case 'long-press': {
      let x = args.x !== undefined ? Number(args.x) : (args._[0] !== undefined && /^-?\d+$/.test(String(args._[0])) ? Number(args._[0]) : NaN);
      let y = args.y !== undefined ? Number(args.y) : (args._[1] !== undefined && /^-?\d+$/.test(String(args._[1])) ? Number(args._[1]) : NaN);
      let matchedNode = null;
      if (Number.isNaN(x) || Number.isNaN(y)) {
        const found = await executeCommand('find-element', args);
        if (!found.ok || !found.matches[0]?.center?.length) {
          return { ok: false, error: 'Target element not found on screen and no -x/-y coordinates provided' };
        }
        matchedNode = found.matches[0];
        [x, y] = matchedNode.center;
      }
      let shellCmd = `input tap ${Math.round(x)} ${Math.round(y)}`;
      if (cmd === 'double-tap') {
        shellCmd = `input tap ${Math.round(x)} ${Math.round(y)} ; sleep 0.08 ; input tap ${Math.round(x)} ${Math.round(y)}`;
      } else if (cmd === 'long-press') {
        const dur = Math.max(200, Number(args.duration || args.ms || 650));
        shellCmd = `input swipe ${Math.round(x)} ${Math.round(y)} ${Math.round(x)} ${Math.round(y)} ${dur}`;
      }
      const res = runAdbShell(shellCmd, opts);
      return { ok: res.ok, action: cmd, x: Math.round(x), y: Math.round(y), matchedNode };
    }

    case 'swipe':
    case 'drag':
    case 'scroll-to': {
      const dir = String(args.dir || args.direction || '').toLowerCase();
      const dur = Math.max(50, Number(args.duration || args.ms || 260));
      if (cmd === 'scroll-to' || args.text) {
        const maxSwipes = Math.max(1, Math.min(15, Number(args.maxSwipes || 6)));
        for (let i = 0; i < maxSwipes; i++) {
          const found = await executeCommand('find-element', args);
          if (found.ok) return { ok: true, swipes: i, match: found.matches[0] };
          runAdbShell(`input swipe 540 1550 540 550 ${dur}`, opts);
        }
        return { ok: false, error: `Text "${args.text}" not found after ${maxSwipes} scroll swipes` };
      }
      const presets = {
        up: [540, 1550, 540, 500],
        down: [540, 500, 540, 1550],
        left: [920, 1000, 160, 1000],
        right: [160, 1000, 920, 1000]
      };
      const coords = presets[dir] || [
        Number(args.x1 ?? args._[0] ?? 540),
        Number(args.y1 ?? args._[1] ?? 1500),
        Number(args.x2 ?? args._[2] ?? 540),
        Number(args.y2 ?? args._[3] ?? 500)
      ];
      const [x1, y1, x2, y2] = coords.map(n => Math.round(Number(n) || 0));
      const res = runAdbShell(`input swipe ${x1} ${y1} ${x2} ${y2} ${dur}`, opts);
      return { ok: res.ok, x1, y1, x2, y2, durationMs: dur };
    }

    case 'type':
    case 'input-text': {
      const text = String(args.text ?? args.value ?? args._[0] ?? '');
      if (!text) return { ok: false, error: 'Text is required for type' };
      const isAsciiOnly = /^[\x20-\x7E]+$/.test(text);
      let res;
      if (isAsciiOnly) {
        const safeInput = text.replace(/ /g, '%s');
        res = runAdbShell(`input text ${shQuote(safeInput)}`, opts);
      } else {
        // Unicode / Vietnamese text: set primary clipboard and trigger KEYCODE_PASTE (279)
        runAdbShell(`cmd clipboard set-primary-clip ${shQuote(text)} 2>/dev/null || am broadcast -a ADB_INPUT_TEXT --es msg ${shQuote(text)} 2>/dev/null`, opts);
        res = runAdbShell(`input keyevent 279`, opts);
      }
      if (args.enter || args.submit) {
        runAdbShell(`input keyevent 66`, opts);
      }
      return { ok: res.ok, text, mode: isAsciiOnly ? 'input_text' : 'clipboard_paste' };
    }

    case 'key':
    case 'keyevent': {
      const rawKey = String(args.key || args.code || args._[0] || 'HOME').toUpperCase().trim();
      if (rawKey === 'NOTIFICATIONS') {
        const res = runAdbShell(`cmd statusbar expand-notifications`, opts);
        return { ok: res.ok, key: rawKey };
      }
      if (rawKey === 'QUICK_SETTINGS') {
        const res = runAdbShell(`cmd statusbar expand-settings`, opts);
        return { ok: res.ok, key: rawKey };
      }
      const code = KEYCODE_MAP[rawKey] ?? rawKey;
      const res = runAdbShell(`input keyevent ${shQuote(code)}`, opts);
      return { ok: res.ok, key: rawKey, keyCode: code };
    }

    case 'combo': {
      const actionsJson = String(args.actions || args._[0] || '[]');
      let actions;
      try { actions = JSON.parse(actionsJson); } catch (e) { return { ok: false, error: `Invalid actions JSON: ${e.message}` }; }
      const enginePath = path.join(__dirname, 'phone_gamer_engine.py');
      const pyRes = spawnSync('python', [enginePath, 'combo', '--actions', JSON.stringify(actions)], {
        encoding: 'utf8',
        timeout: 30000,
        windowsHide: true
      });
      try {
        return JSON.parse(pyRes.stdout);
      } catch {
        return { ok: pyRes.status === 0, stdout: pyRes.stdout, stderr: pyRes.stderr };
      }
    }

    case 'settings-open':
    case 'intent-start':
    case 'open-url': {
      const target = String(args.screen || args.url || args.action || args._[0] || 'settings').trim();
      let shellCmd;
      if (/^https?:\/\//i.test(target) || target.includes('://')) {
        shellCmd = `am start -a android.intent.action.VIEW -d ${shQuote(target)}`;
      } else if (SETTINGS_INTENTS[target.toLowerCase()]) {
        shellCmd = `am start -a ${SETTINGS_INTENTS[target.toLowerCase()]}`;
      } else {
        shellCmd = `am start -a ${shQuote(target)}`;
      }
      const res = runAdbShell(shellCmd, opts);
      return { ok: res.ok, target, stdout: res.stdout, stderr: res.stderr };
    }

    // =========================================================================
    // TIER 5: PRODUCT TESTING, APK QA & CRASH/FPS ORACLE
    // =========================================================================
    case 'apk-install':
    case 'install':
    case 'uninstall':
    case 'app-launch':
    case 'app-clear-data':
    case 'app-info':
    case 'app-list': {
      const subAction = cmd === 'apk-install' ? String(args.action || 'install').toLowerCase() : cmd;
      if (subAction === 'app-list' || subAction === 'list') {
        const filter = String(args.filter || args._[0] || '').toLowerCase();
        const res = runAdbShell(`pm list packages -3`, opts);
        const pkgs = (res?.stdout || '').split(/\r?\n/)
          .map(l => l.replace(/^package:/, '').trim())
          .filter(p => p && (!filter || p.toLowerCase().includes(filter)));
        return { ok: res.ok, count: pkgs.length, packages: pkgs };
      }
      if (subAction === 'install' || subAction === 'apk-install') {
        const rawCandidate = String(args.apkPath || args.apk || args.local || args.path || args._[0] || '').trim();
        if (args.apkUrl || args.url || args.apkBase64 || args.playStorePackage || args.splitApkPaths || /^https?:\/\//i.test(rawCandidate)) {
          return executeCommand('wireless-install', args);
        }
        const apkPath = assertSafeLocalPcPath(rawCandidate, { forWrite: false });
        if (!fs.existsSync(apkPath)) return { ok: false, error: `APK file not found: ${apkPath}` };
        let res = runAdb(['install', '-r', '-d', '-g', apkPath], { ...opts, timeoutMs: 120000 });
        if (!res.ok || !/Success/i.test(res.stdout)) {
          res = runAdb(['install', '-r', apkPath], { ...opts, timeoutMs: 120000 });
        }
        const installed = Boolean(res.ok && /Success/i.test(res.stdout));
        let launched = false;
        const launchPkg = String(args.packageName || args.package || args.pkg || '').trim();
        if (installed && args.launch && launchPkg) {
          assertSafePackageName(launchPkg);
          const lr = runAdbShell(`monkey -p ${shQuote(launchPkg)} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`, opts);
          launched = lr.ok;
        }
        return { ok: installed, apkPath, launched, stdout: res.stdout, stderr: res.stderr };
      }
      const pkg = assertSafePackageName(args.packageName || args.package || args.pkg || args._[0] || '', subAction === 'uninstall' || subAction === 'app-clear-data');
      if (subAction === 'uninstall') {
        const res = runAdb(['uninstall', pkg], opts);
        return { ok: res.ok, package: pkg, stdout: res.stdout };
      }
      if (subAction === 'app-launch' || subAction === 'launch') {
        const res = runAdbShell(`monkey -p ${shQuote(pkg)} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`, opts);
        return { ok: res.ok, package: pkg };
      }
      if (subAction === 'app-clear-data') {
        const res = runAdbShell(`pm clear ${shQuote(pkg)}`, opts);
        return { ok: res.ok, package: pkg, stdout: res.stdout };
      }
      const infoRes = runAdbShell(`dumpsys package ${shQuote(pkg)} | grep -E 'versionName=|versionCode=|targetSdk=|firstInstallTime=|lastUpdateTime=' | head -n 15`, opts);
      return { ok: infoRes.ok, package: pkg, info: infoRes.stdout };
    }

    case 'crash-logcat':
    case 'anr-check': {
      const pkg = args.package || args.pkg || args._[0] || '';
      const lines = Math.max(20, Math.min(1000, Number(args.lines || 200)));
      if (args.clear) {
        runAdb(['logcat', '-c'], opts);
        return { ok: true, cleared: true };
      }
      const grepClause = pkg ? `| grep -i -C 4 ${shQuote(pkg)}` : '';
      const res = runAdbShell(`logcat -d -b crash,main,system -v time -t ${lines} 2>/dev/null | grep -E 'FATAL EXCEPTION|AndroidRuntime|ANR in |signal 11 \\(SIGSEGV\\)' ${grepClause}`, opts);
      const entries = (res?.stdout || '').split(/\r?\n/).filter(Boolean);
      return {
        ok: true,
        package: pkg || 'all',
        hasCrashesOrAnrs: entries.length > 0,
        count: entries.length,
        entries: entries.slice(-100)
      };
    }

    case 'gfx-perf': {
      const pkg = assertSafePackageName(args.package || args.pkg || args._[0] || '');
      if (args.reset) {
        runAdbShell(`dumpsys gfxinfo ${shQuote(pkg)} reset`, opts);
      }
      const gfxRes = runAdbShell(`dumpsys gfxinfo ${shQuote(pkg)}`, opts);
      const memRes = runAdbShell(`dumpsys meminfo ${shQuote(pkg)} | grep -E 'TOTAL PSS:|TOTAL:' | head -n 3`, opts);
      return {
        ok: gfxRes.ok,
        package: pkg,
        metrics: parseGfxInfo(gfxRes.stdout),
        memorySummary: memRes.stdout
      };
    }

    case 'screen-record': {
      const seconds = Math.max(1, Math.min(60, Number(args.seconds || args.duration || 5)));
      const outPath = path.resolve(String(args.out || args.output || path.join(ARTIFACTS_DIR, 'phone_recording.mp4')));
      const remoteTmp = '/sdcard/Download/_mcp_screenrecord.mp4';
      runAdbShell(`screenrecord --time-limit ${seconds} ${remoteTmp}`, { ...opts, timeoutMs: (seconds + 10) * 1000 });
      const pullRes = runAdb(['pull', remoteTmp, outPath], opts);
      runAdbShell(`rm -f ${remoteTmp}`, opts);
      return {
        ok: pullRes.ok && fs.existsSync(outPath),
        path: outPath,
        seconds,
        sizeBytes: fs.existsSync(outPath) ? fs.statSync(outPath).size : 0
      };
    }

    case 'port-reverse':
    case 'webview-cdp': {
      const port = Number(args.port || (cmd === 'webview-cdp' ? 9222 : 8788));
      if (cmd === 'webview-cdp') {
        const res = runAdb(['forward', `tcp:${port}`, 'localabstract:chrome_devtools_remote'], opts);
        return { ok: res.ok, cdpUrl: `http://127.0.0.1:${port}/json`, stdout: res.stdout, stderr: res.stderr };
      }
      const remotePort = Number(args.remotePort || port);
      const res = runAdb(['reverse', `tcp:${remotePort}`, `tcp:${port}`], opts);
      return { ok: res.ok, androidPort: remotePort, pcPort: port, stdout: res.stdout, stderr: res.stderr };
    }

    case 'stream-install': {
      const rawApk = String(args.apkPath || args.apk || args.local || args.path || args._[0] || '').trim();
      if (args.apkUrl || args.url || args.apkBase64 || args.playStorePackage || args.splitApkPaths || /^https?:\/\//i.test(rawApk)) {
        return executeCommand('wireless-install', args);
      }
      if (!rawApk) return { ok: false, error: 'apk path is required for stream-install' };
      const apkPath = assertSafeLocalPcPath(rawApk, { forWrite: false });
      if (!fs.existsSync(apkPath) || path.extname(apkPath).toLowerCase() !== '.apk') {
        return { ok: false, error: `Valid .apk file required: ${apkPath}` };
      }
      const sizeBytes = fs.statSync(apkPath).size;
      const t0 = Date.now();
      let res = await runAdbAsync(['install', '-r', '-d', '-g', apkPath], { ...opts, timeoutMs: 120000 });
      if (!res.ok || !/Success/i.test(res.stdout)) {
        res = await runAdbAsync(['install', '-r', apkPath], { ...opts, timeoutMs: 120000 });
      }
      const installed = Boolean(res.ok && /Success/i.test(res.stdout));
      let launched = false;
      const pkg = String(args.packageName || args.package || args.pkg || '').trim();
      if (installed && args.launch && pkg) {
        assertSafePackageName(pkg);
        const lr = await runAdbShellAsync(`monkey -p ${shQuote(pkg)} -c android.intent.category.LAUNCHER 1`, { ...opts, timeoutMs: 10000 });
        launched = lr.ok;
      }
      return {
        ok: installed,
        apkPath,
        sizeBytes,
        installMs: Date.now() - t0,
        launched,
        stdout: (res.stdout || '').trim(),
        stderr: (res.stderr || '').trim()
      };
    }

    case 'wireless-install':
    case 'cloud-install': {
      const storePkg = String(args.playStorePackage || args.storePackage || '').trim();
      if (storePkg) {
        const validPkg = assertSafePackageName(storePkg);
        await runAdbShellAsync('input keyevent 224 2>/dev/null ; wm dismiss-keyguard 2>/dev/null || true', { ...opts, timeoutMs: 4000 }).catch(() => {});
        let openRes = await runAdbShellAsync(
          `am start -a android.intent.action.VIEW -d ${shQuote('market://details?id=' + validPkg)} -p com.android.vending`,
          { ...opts, timeoutMs: 8000 }
        );
        if (!openRes.ok) {
          openRes = await runAdbShellAsync(
            `am start -a android.intent.action.VIEW -d ${shQuote('https://play.google.com/store/apps/details?id=' + validPkg)}`,
            { ...opts, timeoutMs: 8000 }
          );
        }
        let storeButtonTapped = false;
        if (openRes.ok && args.autoConfirmStore) {
          for (let attempt = 0; attempt < 3; attempt++) {
            await new Promise((r) => setTimeout(r, 1800));
            const xmlRes = await runAdbShellAsync(
              '(uiautomator dump /sdcard/_mcp_store_ui.xml >/dev/null 2>&1 && cat /sdcard/_mcp_store_ui.xml) ; rm -f /sdcard/_mcp_store_ui.xml 2>/dev/null',
              { ...opts, timeoutMs: 8000 }
            );
            const nodes = parseUiAutomatorXml(xmlRes.stdout || '');
            const btn = nodes.find((n) =>
              n.enabled &&
              Array.isArray(n.center) &&
              /^(Install|Cài đặt|Update|Cập nhật)$/i.test(String(n.text || n.contentDesc || '').trim())
            );
            if (btn) {
              await runAdbShellAsync(`input tap ${btn.center[0]} ${btn.center[1]}`, { ...opts, timeoutMs: 4000 });
              storeButtonTapped = true;
              break;
            }
          }
        }
        return {
          ok: openRes.ok,
          mode: 'play_store',
          packageName: validPkg,
          storeButtonTapped,
          stdout: openRes.stdout,
          stderr: openRes.stderr
        };
      }

      let staged;
      try {
        staged = await stageWirelessApkSource(args, args.downloadsDir || path.join(ARTIFACTS_DIR, 'downloads'));
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }

      const t0 = Date.now();
      await runAdbShellAsync(
        'settings put global verifier_verify_adb_installs 0 2>/dev/null ; settings put global package_verifier_user_consent -1 2>/dev/null',
        { ...opts, timeoutMs: 4000 }
      ).catch(() => {});

      let watcherStopped = false;
      let promptsAllowed = 0;
      const autoAllow = args.autoAllowPrompt !== false;
      const watcherPromise = autoAllow
        ? (async () => {
            await new Promise((r) => setTimeout(r, 2200));
            while (!watcherStopped) {
              try {
                const xmlRes = await runAdbShellAsync(
                  '(uiautomator dump /sdcard/_mcp_install_watch.xml >/dev/null 2>&1 && cat /sdcard/_mcp_install_watch.xml) ; rm -f /sdcard/_mcp_install_watch.xml 2>/dev/null',
                  { ...opts, timeoutMs: 5000 }
                );
                if (watcherStopped) break;
                const nodes = parseUiAutomatorXml(xmlRes.stdout || '');
                const allowNode = nodes.find((n) =>
                  n.enabled &&
                  Array.isArray(n.center) &&
                  /^(Install anyway|Allow|Continue|Vẫn cài đặt|Cho phép|Cài đặt)$/i.test(String(n.text || n.contentDesc || '').trim())
                );
                if (allowNode) {
                  await runAdbShellAsync(`input tap ${allowNode.center[0]} ${allowNode.center[1]}`, { ...opts, timeoutMs: 3000 });
                  promptsAllowed++;
                }
              } catch {}
              await new Promise((r) => setTimeout(r, 2200));
            }
          })()
        : Promise.resolve();

      let res;
      try {
        if (Array.isArray(staged.splitApkPaths) && staged.splitApkPaths.length > 1) {
          res = await runAdbAsync(['install-multiple', '-r', '-d', '-g', ...staged.splitApkPaths], { ...opts, timeoutMs: 180000 });
          if (!res.ok || !/Success/i.test(res.stdout)) {
            res = await runAdbAsync(['install-multiple', '-r', ...staged.splitApkPaths], { ...opts, timeoutMs: 180000 });
          }
        } else {
          const attempts = [
            ['install', '-r', '-d', '-g', staged.apkPath],
            ['install', '-r', '-d', staged.apkPath],
            ['install', '-r', staged.apkPath]
          ];
          for (const attemptArgs of attempts) {
            res = await runAdbAsync(attemptArgs, { ...opts, timeoutMs: 180000 });
            if (res.ok && /Success/i.test(res.stdout)) break;
          }
        }
      } finally {
        watcherStopped = true;
        await watcherPromise.catch(() => {});
      }

      const installed = Boolean(res?.ok && /Success/i.test(res?.stdout || ''));
      const pkg = String(args.packageName || args.package || args.pkg || '').trim();
      let deviceApkPath = null;
      let launched = false;
      if (installed && pkg) {
        assertSafePackageName(pkg);
        const pmRes = await runAdbShellAsync(`pm path ${shQuote(pkg)} 2>/dev/null | head -n 1`, { ...opts, timeoutMs: 5000 });
        deviceApkPath = (pmRes.stdout || '').replace(/^package:/, '').trim() || null;
        if (args.launch) {
          const lr = await runAdbShellAsync(`monkey -p ${shQuote(pkg)} -c android.intent.category.LAUNCHER 1`, { ...opts, timeoutMs: 10000 });
          launched = lr.ok;
        }
      }

      return {
        ok: installed,
        mode: 'wireless_adb_stream',
        sourceType: staged.sourceType,
        apkPath: staged.apkPath,
        sizeBytes: staged.sizeBytes,
        sha256: staged.sha256,
        packageName: pkg || null,
        deviceApkPath,
        promptsAllowed,
        launched,
        installMs: Date.now() - t0,
        serial: opts.serial || process.env.ANDROID_SERIAL || '',
        stdout: (res?.stdout || '').trim(),
        stderr: (res?.stderr || '').trim(),
        ...(installed ? {} : { error: (res?.stderr || res?.stdout || 'ADB wireless install failed').trim() })
      };
    }

    case 'ui-telemetry': {
      const outPath = path.resolve(String(args.out || args.output || path.join(ARTIFACTS_DIR, 'ui_telemetry_snapshot.png')));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const [snap, ui, wmRes, crash] = await Promise.all([
        executeCommand('snapshot', { ...args, out: outPath }),
        executeCommand('ui-tree', args),
        runAdbShellAsync('wm size 2>/dev/null | tail -n 1', { ...opts, timeoutMs: 5000 }),
        executeCommand('crash-logcat', { ...args, lines: 60 })
      ]);
      const wmMatch = String(wmRes.stdout || '').match(/(\d+)x(\d+)/);
      const screenW = wmMatch ? Number(wmMatch[1]) : 1080;
      const screenH = wmMatch ? Number(wmMatch[2]) : 2340;
      const nodes = Array.isArray(ui.nodes) ? ui.nodes : [];
      const clickables = nodes.filter((n) => n.clickable && Array.isArray(n.bounds) && n.bounds.length === 4);
      const smallTouchTargets = [];
      const clippedControls = [];
      const unlabeledClickables = [];
      for (const n of clickables) {
        const [x1, y1, x2, y2] = n.bounds;
        const w = x2 - x1;
        const h = y2 - y1;
        if (w <= 2 || h <= 2) continue;
        const label = (n.text || n.contentDesc || n.resourceId || n.className || 'view').slice(0, 48);
        if (w < 84 || h < 84) smallTouchTargets.push(`${label} (${w}x${h}px)`);
        if (x1 < -2 || y1 < -2 || x2 > screenW + 4 || y2 > screenH + 4) {
          clippedControls.push(`${label} [${x1},${y1},${x2},${y2}]`);
        }
        if (!n.text && !n.contentDesc && !n.resourceId) {
          unlabeledClickables.push(`${n.className || 'View'}@[${x1},${y1}]`);
        }
      }
      const overlappingClickables = [];
      for (let i = 0; i < Math.min(clickables.length, 45); i++) {
        for (let j = i + 1; j < Math.min(clickables.length, 45); j++) {
          const [ax1, ay1, ax2, ay2] = clickables[i].bounds;
          const [bx1, by1, bx2, by2] = clickables[j].bounds;
          const aContainsB = ax1 <= bx1 && ay1 <= by1 && ax2 >= bx2 && ay2 >= by2;
          const bContainsA = bx1 <= ax1 && by1 <= ay1 && bx2 >= ax2 && by2 >= ay2;
          if (aContainsB || bContainsA) continue;
          const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1));
          const iy = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1));
          const inter = ix * iy;
          const minArea = Math.max(1, Math.min((ax2 - ax1) * (ay2 - ay1), (bx2 - bx1) * (by2 - by1)));
          if (inter / minArea > 0.2) {
            const la = (clickables[i].text || clickables[i].resourceId || 'ctrlA').slice(0, 24);
            const lb = (clickables[j].text || clickables[j].resourceId || 'ctrlB').slice(0, 24);
            overlappingClickables.push(`"${la}" overlaps "${lb}"`);
          }
        }
      }
      return {
        ok: Boolean(snap.ok),
        path: outPath,
        sizeBytes: snap.sizeBytes || 0,
        screen: { width: screenW, height: screenH },
        nodeCount: nodes.length,
        clickableCount: clickables.length,
        smallTouchTargets: smallTouchTargets.slice(0, 10),
        clippedControls: clippedControls.slice(0, 10),
        overlappingClickables: overlappingClickables.slice(0, 10),
        unlabeledClickables: unlabeledClickables.slice(0, 10),
        crashSummary: {
          hasCrashesOrAnrs: Boolean(crash.hasCrashesOrAnrs),
          count: crash.count || 0,
          recent: (crash.entries || []).slice(-5)
        }
      };
    }

    case 'push-alert': {
      const rawTitle = String(args.title || 'Computer MCP').replace(/[\r\n]+/g, ' ').trim().slice(0, 64);
      const rawMsg = String(args.message || args.text || args._[0] || 'Background task completed').replace(/[\r\n]+/g, ' ').trim().slice(0, 240);
      const tag = String(args.tag || 'mcp_watchdog').replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 32);
      const notifyCmd = `cmd notification post -S bigtext -t ${shQuote(rawTitle)} ${shQuote(tag)} ${shQuote(rawMsg)}`;
      const res = await runAdbShellAsync(notifyCmd, { ...opts, timeoutMs: 6000 });
      if (args.vibrate !== false) {
        await runAdbShellAsync('cmd vibrator vibrate 160 2>/dev/null || true', { ...opts, timeoutMs: 3000 }).catch(() => {});
      }
      return {
        ok: res.ok,
        title: rawTitle,
        message: rawMsg,
        tag,
        serial: opts.serial || process.env.ANDROID_SERIAL || '',
        stdout: (res.stdout || '').trim(),
        stderr: (res.stderr || '').trim()
      };
    }

    default:
      return {
        ok: false,
        error: `Unknown androidcli command: "${cmd}". Run "node androidcli.mjs help" to list all ${Object.keys(TOOL_CATALOG).length} tools.`
      };
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const rawArgv = process.argv.slice(2);
  const cmd = (rawArgv[0] || 'help').toLowerCase();
  const parsed = parseCliArgs(rawArgv.slice(1));
  executeCommand(cmd, parsed)
    .then(result => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.ok === false ? 1 : 0);
    })
    .catch(err => {
      console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
      process.exit(1);
    });
}
