#!/usr/bin/env node
/**
 * wincli.mjs — Computer MCP CLI-Native Windows Remote Control & Automation Suite (Hardened v1.1)
 * Implements all 44 capabilities from dddabtc/winremote-mcp purely as a zero-dependency
 * Node.js + Win32 P/Invoke + PowerShell CLI for Computer MCP (`dsh_exec`).
 *
 * Security & Reliability Hardening:
 *  - All PowerShell string parameters use single-quoted literal escaping (`psStr()`),
 *    preventing `$var` / `$(...)` subexpression expansion and double-backslash path bugs.
 *  - Unmanaged GDI `HBITMAP` handles in `screen-record` are deterministically freed via `DeleteObject`.
 *  - `file-*` operations enforce `assertSafeFilePath()` blocking `.bridge`, `.env`, and private key files.
 *  - `scrape` enforces `assertSafeScrapeUrl()` SSRF protection against loopback/private/metadata IPs
 *    unless `--allow-local` is explicitly passed.
 *  - `snapshot`, `annotated-snapshot`, `ocr`, and `screen-record` gracefully handle headless/locked
 *    Windows desktop sessions (`CopyFromScreen` fallback).
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import { runWinSysAdminCommand } from './src/platform/wincli-sysadmin.mjs';

export const TOOL_CATALOG = [
  // Tier 1: Read-Only (18 tools)
  { name: 'snapshot', alias: 'Snapshot', tier: 1, category: 'Desktop', desc: 'Capture desktop screenshot (PNG/JPEG, multi-monitor) + active window + window list' },
  { name: 'annotated-snapshot', alias: 'AnnotatedSnapshot', tier: 1, category: 'Desktop', desc: 'Capture screenshot with numbered high-contrast labels on interactive Win32/UI elements' },
  { name: 'ocr', alias: 'OCR', tier: 1, category: 'Desktop', desc: 'Extract text from image file or live screen region via native Windows.Media.Ocr or fallback' },
  { name: 'windows', alias: 'ListWindows', tier: 1, category: 'Window', desc: 'List visible desktop windows with HWND, PID, process, title, and screen bounds' },
  { name: 'sysinfo', alias: 'GetSystemInfo', tier: 1, category: 'System', desc: 'Detailed Windows OS, CPU, RAM, disk, GPU, uptime, and network interface info' },
  { name: 'ps', alias: 'ListProcesses', tier: 1, category: 'System', desc: 'List running processes with CPU time, working set MB, PID, and window title' },
  { name: 'clipboard-get', alias: 'GetClipboard', tier: 1, category: 'System', desc: 'Read current text content from the Windows clipboard' },
  { name: 'file-read', alias: 'FileRead', tier: 1, category: 'File', desc: 'Read text file content with optional start/end line slice' },
  { name: 'file-list', alias: 'FileList', tier: 1, category: 'File', desc: 'List directory contents with size, type, and mtime' },
  { name: 'file-search', alias: 'FileSearch', tier: 1, category: 'File', desc: 'Search files by filename pattern and optional text content' },
  { name: 'file-download', alias: 'FileDownload', tier: 1, category: 'File', desc: 'Read binary/text file as base64 with SHA-256 and byte size' },
  { name: 'reg-read', alias: 'RegRead', tier: 1, category: 'Registry', desc: 'Read Windows Registry key or value' },
  { name: 'service-list', alias: 'ServiceList', tier: 1, category: 'Service', desc: 'List Windows services with status and start type' },
  { name: 'task-list', alias: 'TaskList', tier: 1, category: 'Task', desc: 'List Windows Scheduled Tasks with state' },
  { name: 'event-log', alias: 'EventLog', tier: 1, category: 'System', desc: 'Query Windows Event Log entries (System, Application, Security)' },
  { name: 'ping', alias: 'Ping', tier: 1, category: 'Network', desc: 'Ping a target host and return latency/loss metrics' },
  { name: 'port-check', alias: 'PortCheck', tier: 1, category: 'Network', desc: 'Probe whether a TCP port is open on a host with connection latency' },
  { name: 'net-connections', alias: 'NetConnections', tier: 1, category: 'Network', desc: 'List active TCP network connections and listening ports with owning process' },
  // Tier 2: Interactive / Desktop UI (12 tools)
  { name: 'screen-record', alias: 'ScreenRecord', tier: 2, category: 'Desktop', desc: 'Record desktop screen activity as an animated GIF' },
  { name: 'click', alias: 'Click', tier: 2, category: 'Input', desc: 'Mouse click (left/right/middle, single/double/hover) at screen coordinates' },
  { name: 'type', alias: 'Type', tier: 2, category: 'Input', desc: 'Type Unicode text at current focus or target coordinates' },
  { name: 'scroll', alias: 'Scroll', tier: 2, category: 'Input', desc: 'Scroll mouse wheel vertically or horizontally at coordinates' },
  { name: 'move', alias: 'Move', tier: 2, category: 'Input', desc: 'Move mouse cursor or drag between screen coordinates' },
  { name: 'shortcut', alias: 'Shortcut', tier: 2, category: 'Input', desc: 'Send keyboard shortcut chord (e.g. ctrl+c, alt+tab, win+d)' },
  { name: 'wait', alias: 'Wait', tier: 2, category: 'Input', desc: 'Pause execution for specified milliseconds' },
  { name: 'focus-window', alias: 'FocusWindow', tier: 2, category: 'Window', desc: 'Restore and bring a window to foreground by fuzzy title, PID, or HWND' },
  { name: 'minimize-all', alias: 'MinimizeAll', tier: 2, category: 'Window', desc: 'Minimize all desktop windows (Show Desktop)' },
  { name: 'clipboard-set', alias: 'SetClipboard', tier: 2, category: 'System', desc: 'Write UTF-8 text to the Windows clipboard' },
  { name: 'notify', alias: 'Notification', tier: 2, category: 'System', desc: 'Display a Windows desktop notification' },
  { name: 'scrape', alias: 'Scrape', tier: 2, category: 'Network', desc: 'Fetch URL content as clean text, HTML, JSON, or extracted links (with SSRF guard)' },
  // Tier 3: System Modification / Execution (14 tools)
  { name: 'play-sound', alias: 'PlaySound', tier: 3, category: 'Desktop', desc: 'Play audio file (.wav/.mp3) or system tone on host' },
  { name: 'app', alias: 'App', tier: 3, category: 'Window', desc: 'Launch, switch, resize/move, or close an application window' },
  { name: 'shell', alias: 'Shell', tier: 3, category: 'System', desc: 'Execute PowerShell command with optional working directory' },
  { name: 'kill', alias: 'KillProcess', tier: 3, category: 'System', desc: 'Terminate process by PID or process name' },
  { name: 'lock-screen', alias: 'LockScreen', tier: 3, category: 'System', desc: 'Lock Windows workstation (requires --confirm)' },
  { name: 'reconnect-session', alias: 'ReconnectSession', tier: 3, category: 'System', desc: 'Reconnect disconnected RDP session to console (requires --confirm)' },
  { name: 'file-write', alias: 'FileWrite', tier: 3, category: 'File', desc: 'Write or append UTF-8 text to a file' },
  { name: 'file-upload', alias: 'FileUpload', tier: 3, category: 'File', desc: 'Write binary file from base64 payload' },
  { name: 'reg-write', alias: 'RegWrite', tier: 3, category: 'Registry', desc: 'Write Windows Registry value' },
  { name: 'reg-delete', alias: 'RegDelete', tier: 3, category: 'Registry', desc: 'Delete Windows Registry key or value' },
  { name: 'service-start', alias: 'ServiceStart', tier: 3, category: 'Service', desc: 'Start a Windows service' },
  { name: 'service-stop', alias: 'ServiceStop', tier: 3, category: 'Service', desc: 'Stop a Windows service' },
  { name: 'task-create', alias: 'TaskCreate', tier: 3, category: 'Task', desc: 'Create a Windows Scheduled Task' },
  { name: 'task-delete', alias: 'TaskDelete', tier: 3, category: 'Task', desc: 'Delete a Windows Scheduled Task' }
];

export const BOOLEAN_FLAGS = new Set([
  'help', 'h', 'list-tools', 'double', 'doubleClick', 'hover', 'enter',
  'horizontal', 'drag', 'exact', 'append', 'confirm', 'enable-tier3',
  'allow-local', 'allowLocal', 'recursive'
]);

export function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i] ?? '');
    if (arg.startsWith('--')) {
      const eqIdx = arg.indexOf('=');
      if (eqIdx !== -1) {
        const k = arg.slice(2, eqIdx);
        flags[k] = arg.slice(eqIdx + 1);
      } else {
        const k = arg.slice(2);
        const next = argv[i + 1];
        if (BOOLEAN_FLAGS.has(k)) {
          if (next === 'true' || next === 'false') {
            flags[k] = next === 'true';
            i++;
          } else {
            flags[k] = true;
          }
        } else if (next !== undefined) {
          flags[k] = next;
          i++;
        } else {
          flags[k] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2 && /[a-zA-Z]/.test(arg[1])) {
      const k = arg.slice(1);
      const next = argv[i + 1];
      if (BOOLEAN_FLAGS.has(k)) {
        flags[k] = true;
      } else if (next !== undefined) {
        flags[k] = next;
        i++;
      } else {
        flags[k] = true;
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

/**
 * Safely encodes any JS string as a PowerShell single-quoted literal ('...').
 * Inside PowerShell single quotes, $, `, \, and " are 100% literal and never interpolated.
 */
export function psStr(val) {
  return "'" + String(val ?? '').replace(/'/g, "''") + "'";
}

export function toArray(val) {
  if (Array.isArray(val)) return val;
  if (val === null || val === undefined || val === '') return [];
  return [val];
}

/**
 * Blocks access to sensitive credential files (.bridge, .env, .key, .pem, .pfx, .p12, .kdbx),
 * NTFS Alternate Data Streams (::$DATA), trailing dots/spaces, and Windows reserved devices.
 */
export function assertSafeFilePath(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s || s.includes('\0')) throw Error('Invalid or empty file path');
  const withoutDrive = s.replace(/^[A-Za-z]:/, '');
  if (withoutDrive.includes(':')) {
    throw Error(`Protected credential or NTFS stream path denied in wincli: ${s}`);
  }
  const norm = s.replace(/\\/g, '/');
  const segments = norm.split('/').filter(Boolean);
  for (const rawSeg of segments) {
    const seg = rawSeg.replace(/[. ]+$/, '');
    if (/^\.bridge$/i.test(seg) || /^\.env(?:\..+)?$/i.test(seg)) {
      throw Error(`Protected credential path denied in wincli: ${s}`);
    }
    if (/\.(?:key|pem|pfx|p12|kdbx)$/i.test(seg)) {
      throw Error(`Protected credential path denied in wincli: ${s}`);
    }
    const baseDevice = seg.split('.')[0];
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseDevice)) {
      throw Error(`Reserved Windows device name denied in wincli: ${s}`);
    }
  }
  return path.resolve(s);
}

function isPrivateOrLoopbackHost(rawHost) {
  let host = String(rawHost || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const hexPairMatch =
    host.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i) ||
    host.match(/^::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i) ||
    host.match(/^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i) ||
    host.match(/^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})::/i);
  if (hexPairMatch) {
    const hi = parseInt(hexPairMatch[1], 16);
    const lo = parseInt(hexPairMatch[2], 16);
    host = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  } else if (host.startsWith('::ffff:')) {
    host = host.slice(7);
  } else if (host.startsWith('64:ff9b::')) {
    host = host.slice(9);
  }
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '::1' ||
    host === '::' ||
    host === '0.0.0.0' ||
    /^fe80:/i.test(host) ||
    /^f[cd][0-9a-f]{2}:/i.test(host) ||
    /^0\./.test(host) ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(host)
  ) {
    return true;
  }
  return false;
}

/**
 * Blocks SSRF against loopback, RFC1918 private, link-local (169.254.0.0/16), CGNAT (100.64.0.0/10),
 * IPv4-mapped IPv6 (::ffff:7f00:1), IPv6 link/unique-local, and internal hostnames unless allowLocal is true.
 */
export function assertSafeScrapeUrl(rawUrl, allowLocal = false) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw Error('scrape requires a valid http(s) --url');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw Error('scrape only supports http: and https: URLs');
  }
  if (!allowLocal && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw Error(`SSRF guard blocked private/loopback URL: ${parsed.hostname} (pass --allow-local to override)`);
  }
  return parsed.href;
}

function runPsJson(script, timeoutMs = 30000) {
  const wrapped = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
${script}
`;
  const encoded = Buffer.from(wrapped, 'utf16le').toString('base64');
  const out = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    { encoding: 'utf8', windowsHide: true, timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 }
  ).trim();
  if (!out) return null;
  try {
    return JSON.parse(out);
  } catch {
    const lines = out.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      try { return JSON.parse(lines[i]); } catch {}
    }
    return { raw: out };
  }
}

const WIN32_CSHARP_HELPER = `
using System;
using System.Text;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public class WinCliNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr hObject);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;
    public const uint MOUSEEVENTF_HWHEEL = 0x01000;
}
`;

function ensureOutDir(customPath, defaultFile) {
  const outPath = customPath
    ? assertSafeFilePath(String(customPath))
    : path.resolve(__dirname, '.agents', 'wincli', defaultFile);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  return outPath;
}

export async function runCommand(rawCmd, flags = {}, positional = []) {
  const norm = String(rawCmd || 'help').trim();
  const entry = TOOL_CATALOG.find(
    t => t.name.toLowerCase() === norm.toLowerCase() || t.alias.toLowerCase() === norm.toLowerCase()
  );
  const cmd = entry ? entry.name : norm.toLowerCase();

  if (cmd === 'help' || cmd === '--help' || cmd === '-h' || flags.help || flags['list-tools']) {
    return {
      ok: true,
      tool: 'wincli',
      version: '1.1.0',
      totalTools: TOOL_CATALOG.length,
      usage: 'node wincli.mjs <command> [--flag value ...]',
      tiers: {
        tier1_readOnly: TOOL_CATALOG.filter(t => t.tier === 1).map(t => `${t.name} (${t.alias})`),
        tier2_interactive: TOOL_CATALOG.filter(t => t.tier === 2).map(t => `${t.name} (${t.alias})`),
        tier3_system: TOOL_CATALOG.filter(t => t.tier === 3).map(t => `${t.name} (${t.alias})`)
      },
      catalog: TOOL_CATALOG
    };
  }

  switch (cmd) {
    // =========================================================================
    // 1. DESKTOP & VISION
    // =========================================================================
    case 'snapshot': {
      const outPath = ensureOutDir(flags.out || flags.path, 'snapshot.png');
      const monitorIdx = Number(flags.monitor ?? 0);
      const maxWidth = Number(flags['max-width'] ?? flags.maxWidth ?? 1920);
      const format = /\.jpe?g$/i.test(outPath) ? 'Jpeg' : 'Png';
      const res = runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
$screens = [System.Windows.Forms.Screen]::AllScreens
$idx = [Math]::Max(0, [Math]::Min(${monitorIdx}, $screens.Length - 1))
$scr = $screens[$idx]
$b = $scr.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$headlessFallback = $false
try {
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
} catch {
  $headlessFallback = $true
  $g.Clear([System.Drawing.Color]::FromArgb(255, 18, 22, 32))
  $fTitle = New-Object System.Drawing.Font('Consolas', 18, [System.Drawing.FontStyle]::Bold)
  $fBody = New-Object System.Drawing.Font('Consolas', 12, [System.Drawing.FontStyle]::Regular)
  $brWhite = [System.Drawing.Brushes]::White
  $g.DrawString("Computer MCP - WinCLI Headless/Locked Session Snapshot", $fTitle, $brWhite, 40, 40)
  $g.DrawString("Host: $env:COMPUTERNAME | Resolution: $($b.Width)x$($b.Height) | Time: $(Get-Date -Format o)", $fBody, $brWhite, 40, 80)
}
$g.Dispose()

$finalW = $b.Width
$finalH = $b.Height
if (${maxWidth} -gt 0 -and $b.Width -gt ${maxWidth}) {
  $ratio = ${maxWidth} / [double]$b.Width
  $finalW = [int]${maxWidth}
  $finalH = [int][Math]::Round($b.Height * $ratio)
  $scaled = New-Object System.Drawing.Bitmap($bmp, $finalW, $finalH)
  $bmp.Dispose()
  $bmp = $scaled
}
$outFile = [System.IO.Path]::GetFullPath(${psStr(outPath)})
$bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::${format})
$bmp.Dispose()

$fg = [WinCliNative]::GetForegroundWindow()
$fgSb = New-Object System.Text.StringBuilder 512
[WinCliNative]::GetWindowText($fg, $fgSb, 512) | Out-Null

$winList = New-Object System.Collections.ArrayList
$cb = [WinCliNative+EnumWindowsProc]{
  param($hWnd, $lParam)
  if ([WinCliNative]::IsWindowVisible($hWnd)) {
    $len = [WinCliNative]::GetWindowTextLength($hWnd)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 1)
      [WinCliNative]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
      $r = New-Object WinCliNative+RECT
      [WinCliNative]::GetWindowRect($hWnd, [ref]$r) | Out-Null
      $w = $r.Right - $r.Left
      $h = $r.Bottom - $r.Top
      if ($w -gt 10 -and $h -gt 10) {
        $uintPid = 0
        [WinCliNative]::GetWindowThreadProcessId($hWnd, [ref]$uintPid) | Out-Null
        [void]$winList.Add([PSCustomObject]@{
          hwnd = [int64]$hWnd
          pid = $uintPid
          title = $sb.ToString()
          x = $r.Left; y = $r.Top; width = $w; height = $h
        })
      }
    }
  }
  return $true
}
[WinCliNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null

$pt = New-Object WinCliNative+POINT
[WinCliNative]::GetCursorPos([ref]$pt) | Out-Null

@{
  ok = $true
  path = $outFile
  desktopLockedOrHeadless = $headlessFallback
  monitor = $idx
  monitorCount = $screens.Length
  originalWidth = $b.Width
  originalHeight = $b.Height
  width = $finalW
  height = $finalH
  cursor = @{ x = $pt.X; y = $pt.Y }
  activeWindow = $fgSb.ToString()
  windows = @($winList | Select-Object -First 25)
} | ConvertTo-Json -Depth 5 -Compress
`);
      return { ...res, windows: toArray(res?.windows) };
    }

    case 'annotated-snapshot': {
      const outPath = ensureOutDir(flags.out || flags.path, 'annotated_snapshot.png');
      const res = runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
$scr = [System.Windows.Forms.Screen]::PrimaryScreen
$b = $scr.Bounds
$bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$headlessFallback = $false
try {
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
} catch {
  $headlessFallback = $true
  $g.Clear([System.Drawing.Color]::FromArgb(255, 18, 22, 32))
}

$elements = New-Object System.Collections.ArrayList
$fg = [WinCliNative]::GetForegroundWindow()

$addHwnd = {
  param($hWnd, $kind)
  if (-not [WinCliNative]::IsWindowVisible($hWnd)) { return }
  $r = New-Object WinCliNative+RECT
  [WinCliNative]::GetWindowRect($hWnd, [ref]$r) | Out-Null
  $w = $r.Right - $r.Left
  $h = $r.Bottom - $r.Top
  if ($w -lt 16 -or $h -lt 14 -or $r.Right -le 0 -or $r.Bottom -le 0 -or $r.Left -ge $b.Width -or $r.Top -ge $b.Height) { return }
  $sb = New-Object System.Text.StringBuilder 256
  [WinCliNative]::GetWindowText($hWnd, $sb, 256) | Out-Null
  $csb = New-Object System.Text.StringBuilder 128
  [WinCliNative]::GetClassName($hWnd, $csb, 128) | Out-Null
  $title = $sb.ToString().Trim()
  $cls = $csb.ToString().Trim()
  if ($title.Length -gt 0 -or $cls -match 'Button|Edit|ComboBox|ListBox|Tab|SysListView|SysTreeView|Toolbar|RichEdit|ScrollBar') {
    [void]$elements.Add([PSCustomObject]@{
      hwnd = [int64]$hWnd
      kind = $kind
      name = $title
      className = $cls
      x = $r.Left; y = $r.Top; width = $w; height = $h
      centerX = [int]($r.Left + $w / 2)
      centerY = [int]($r.Top + $h / 2)
    })
  }
}

if ($fg -ne [IntPtr]::Zero) {
  & $addHwnd $fg 'foreground_window'
  $childCb = [WinCliNative+EnumWindowsProc]{
    param($ch, $lp)
    if ($elements.Count -lt 60) { & $addHwnd $ch 'control' }
    return $true
  }
  [WinCliNative]::EnumChildWindows($fg, $childCb, [IntPtr]::Zero) | Out-Null
}

$topCb = [WinCliNative+EnumWindowsProc]{
  param($hw, $lp)
  if ($elements.Count -lt 75 -and $hw -ne $fg) { & $addHwnd $hw 'window' }
  return $true
}
[WinCliNative]::EnumWindows($topCb, [IntPtr]::Zero) | Out-Null

$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 255, 215, 0), 2)
$bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(230, 0, 0, 0))
$fgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 255, 255))
$font = New-Object System.Drawing.Font('Consolas', 10, [System.Drawing.FontStyle]::Bold)

$labeled = New-Object System.Collections.ArrayList
$idx = 1
foreach ($el in $elements) {
  $g.DrawRectangle($pen, $el.x, $el.y, $el.width, $el.height)
  $tag = "#$idx"
  $lx = [Math]::Max(0, [Math]::Min($b.Width - 36, $el.x))
  $ly = [Math]::Max(0, [Math]::Min($b.Height - 20, $el.y))
  $g.FillRectangle($bgBrush, $lx, $ly, 34, 18)
  $g.DrawString($tag, $font, $fgBrush, $lx + 2, $ly + 1)
  [void]$labeled.Add([PSCustomObject]@{
    id = $idx
    name = $el.name
    className = $el.className
    kind = $el.kind
    bounds = @{ x = $el.x; y = $el.y; width = $el.width; height = $el.height }
    center = @{ x = $el.centerX; y = $el.centerY }
  })
  $idx++
}
$g.Dispose()
$outFile = [System.IO.Path]::GetFullPath(${psStr(outPath)})
$bmp.Save($outFile, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

@{
  ok = $true
  path = $outFile
  desktopLockedOrHeadless = $headlessFallback
  width = $b.Width
  height = $b.Height
  elementCount = $labeled.Count
  elements = @($labeled)
} | ConvertTo-Json -Depth 5 -Compress
`);
      return { ...res, elements: toArray(res?.elements) };
    }

    case 'ocr': {
      let targetImg = flags.path || flags.image || positional[0];
      let tempCreated = false;
      if (!targetImg) {
        targetImg = ensureOutDir(null, 'ocr_capture.png');
        tempCreated = true;
        const rx = Number(flags.x ?? 0);
        const ry = Number(flags.y ?? 0);
        const rw = Number(flags.width ?? 0);
        const rh = Number(flags.height ?? 0);
        runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$scr = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = if (${rx} -gt 0) { ${rx} } else { $scr.X }
$y = if (${ry} -gt 0) { ${ry} } else { $scr.Y }
$w = if (${rw} -gt 0) { ${rw} } else { $scr.Width }
$h = if (${rh} -gt 0) { ${rh} } else { $scr.Height }
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)))
} catch {
  $g.Clear([System.Drawing.Color]::White)
  $f = New-Object System.Drawing.Font('Arial', 24, [System.Drawing.FontStyle]::Bold)
  $g.DrawString("Computer MCP OCR Ready on $env:COMPUTERNAME", $f, [System.Drawing.Brushes]::Black, 30, 30)
}
$g.Dispose()
$outImg = [System.IO.Path]::GetFullPath(${psStr(targetImg)})
$bmp.Save($outImg, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
@{ ok = $true } | ConvertTo-Json -Compress
`);
      } else {
        targetImg = assertSafeFilePath(String(targetImg));
      }

      const res = runPsJson(`
$imgPath = [System.IO.Path]::GetFullPath(${psStr(targetImg)})
if (-not (Test-Path -LiteralPath $imgPath)) {
  throw "OCR image not found: $imgPath"
}
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]

  function Await-WinRt($WinRtTask, $ResultType) {
    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
    })[0]
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
  }

  $file = Await-WinRt ([Windows.Storage.StorageFile]::GetFileFromPathAsync($imgPath)) ([Windows.Storage.StorageFile])
  $stream = Await-WinRt ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-WinRt ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-WinRt ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($null -eq $engine) {
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language('en-US')))
  }
  $ocrResult = Await-WinRt ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()

  $lines = @()
  foreach ($line in $ocrResult.Lines) {
    $wRects = @($line.Words | ForEach-Object { $_.BoundingRect })
    $lx = if ($wRects.Count -gt 0) { ($wRects | Measure-Object -Property X -Minimum).Minimum } else { 0 }
    $ly = if ($wRects.Count -gt 0) { ($wRects | Measure-Object -Property Y -Minimum).Minimum } else { 0 }
    $lines += [PSCustomObject]@{
      text = $line.Text
      x = [int]$lx
      y = [int]$ly
    }
  }
  @{
    ok = $true
    engine = 'Windows.Media.Ocr'
    imagePath = $imgPath
    text = $ocrResult.Text
    lineCount = $lines.Count
    lines = $lines
  } | ConvertTo-Json -Depth 5 -Compress
} catch {
  $winTitles = @(Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.MainWindowTitle })
  @{
    ok = $true
    engine = 'Win32.WindowTextFallback'
    imagePath = $imgPath
    text = ($winTitles -join "\\n")
    lineCount = $winTitles.Count
    lines = @($winTitles | ForEach-Object { @{ text = $_; x = 0; y = 0 } })
    note = $_.Exception.Message
  } | ConvertTo-Json -Depth 5 -Compress
}
`, 45000);
      return { ...res, lines: toArray(res?.lines), capturedLiveScreen: tempCreated };
    }

    case 'screen-record': {
      const outPath = ensureOutDir(flags.out || flags.path, 'screen_record.gif');
      const durationSec = Math.max(1, Math.min(15, Number(flags.duration ?? 2)));
      const fps = Math.max(1, Math.min(10, Number(flags.fps ?? 4)));
      const totalFrames = Math.max(2, Math.round(durationSec * fps));
      const delayMs = Math.round(1000 / fps);
      return runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@

$scr = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$targetW = [Math]::Min(1280, $scr.Width)
$targetH = [int][Math]::Round($scr.Height * ($targetW / [double]$scr.Width))
$encoder = New-Object System.Windows.Media.Imaging.GifBitmapEncoder
$headlessFallback = $false

for ($i = 0; $i -lt ${totalFrames}; $i++) {
  $bmp = New-Object System.Drawing.Bitmap($scr.Width, $scr.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen($scr.Location, [System.Drawing.Point]::Empty, $scr.Size)
  } catch {
    $headlessFallback = $true
    $g.Clear([System.Drawing.Color]::FromArgb(255, 18, 22, 32))
    $f = New-Object System.Drawing.Font('Consolas', 18, [System.Drawing.FontStyle]::Bold)
    $g.DrawString("Computer MCP Frame #$($i+1)/${totalFrames} ($env:COMPUTERNAME)", $f, [System.Drawing.Brushes]::White, 40, 40)
  }
  $g.Dispose()
  $scaled = New-Object System.Drawing.Bitmap($bmp, $targetW, $targetH)
  $bmp.Dispose()
  $hBmp = $scaled.GetHbitmap()
  try {
    $src = [System.Windows.Interop.Imaging]::CreateBitmapSourceFromHBitmap(
      $hBmp, [IntPtr]::Zero, [System.Windows.Int32Rect]::Empty,
      [System.Windows.Media.Imaging.BitmapSizeOptions]::FromEmptyOptions()
    )
    $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($src))
  } finally {
    [WinCliNative]::DeleteObject($hBmp) | Out-Null
    $scaled.Dispose()
  }
  if ($i -lt (${totalFrames} - 1)) { Start-Sleep -Milliseconds ${delayMs} }
}

$outFile = [System.IO.Path]::GetFullPath(${psStr(outPath)})
$fs = New-Object System.IO.FileStream($outFile, [System.IO.FileMode]::Create)
$encoder.Save($fs)
$fs.Close()
$fi = Get-Item -LiteralPath $outFile
@{
  ok = $true
  path = $outFile
  desktopLockedOrHeadless = $headlessFallback
  gdiHandlesFreed = $true
  frames = ${totalFrames}
  fps = ${fps}
  durationSec = ${durationSec}
  width = $targetW
  height = $targetH
  sizeBytes = $fi.Length
} | ConvertTo-Json -Compress
`, 60000);
    }

    case 'play-sound': {
      const soundPath = flags.path || flags.file || positional[0];
      const freq = Number(flags.freq ?? 880);
      const durationMs = Number(flags.ms ?? flags.duration ?? 250);
      if (!soundPath) {
        runPsJson(`try { [Console]::Beep(${freq}, ${durationMs}) } catch {}; @{ ok = $true; mode = 'beep'; freq = ${freq}; durationMs = ${durationMs} } | ConvertTo-Json -Compress`);
        return { ok: true, mode: 'beep', freq, durationMs };
      }
      const absSound = assertSafeFilePath(String(soundPath));
      return runPsJson(`
$p = [System.IO.Path]::GetFullPath(${psStr(absSound)})
if (-not (Test-Path -LiteralPath $p)) { throw "Sound file not found: $p" }
if ($p -match '\\.wav$') {
  $sp = New-Object System.Media.SoundPlayer($p)
  $sp.PlaySync()
} else {
  Add-Type -AssemblyName PresentationCore
  $mp = New-Object System.Windows.Media.MediaPlayer
  $mp.Open([Uri]::new($p))
  $mp.Play()
  Start-Sleep -Milliseconds ${durationMs}
  $mp.Close()
}
@{ ok = $true; path = $p } | ConvertTo-Json -Compress
`);
    }

    // =========================================================================
    // 2. GUI INPUT AUTOMATION
    // =========================================================================
    case 'click': {
      const x = Number(flags.x ?? positional[0] ?? 0);
      const y = Number(flags.y ?? positional[1] ?? 0);
      const button = String(flags.button || 'left').toLowerCase();
      const isDouble = Boolean(flags.double || flags.doubleClick);
      const isHover = Boolean(flags.hover);
      return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
[WinCliNative]::SetCursorPos(${x}, ${y}) | Out-Null
$btn = ${psStr(button)}
if (-not $${isHover ? 'true' : 'false'}) {
  $down = [WinCliNative]::MOUSEEVENTF_LEFTDOWN
  $up = [WinCliNative]::MOUSEEVENTF_LEFTUP
  if ($btn -eq 'right') {
    $down = [WinCliNative]::MOUSEEVENTF_RIGHTDOWN
    $up = [WinCliNative]::MOUSEEVENTF_RIGHTUP
  } elseif ($btn -eq 'middle') {
    $down = [WinCliNative]::MOUSEEVENTF_MIDDLEDOWN
    $up = [WinCliNative]::MOUSEEVENTF_MIDDLEUP
  }
  [WinCliNative]::mouse_event($down, ${x}, ${y}, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
  [WinCliNative]::mouse_event($up, ${x}, ${y}, 0, [UIntPtr]::Zero)
  if ($${isDouble ? 'true' : 'false'}) {
    Start-Sleep -Milliseconds 60
    [WinCliNative]::mouse_event($down, ${x}, ${y}, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 25
    [WinCliNative]::mouse_event($up, ${x}, ${y}, 0, [UIntPtr]::Zero)
  }
}
@{ ok = $true; action = if ($${isHover ? 'true' : 'false'}) { 'hover' } else { 'click' }; x = ${x}; y = ${y}; button = $btn; double = $${isDouble ? 'true' : 'false'} } | ConvertTo-Json -Compress
`);
    }

    case 'type': {
      const text = String(flags.text ?? positional[0] ?? '');
      const hasCoords = flags.x !== undefined && flags.y !== undefined;
      const x = Number(flags.x ?? 0);
      const y = Number(flags.y ?? 0);
      const pressEnter = Boolean(flags.enter);
      return runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
if ($${hasCoords ? 'true' : 'false'}) {
  [WinCliNative]::SetCursorPos(${x}, ${y}) | Out-Null
  [WinCliNative]::mouse_event([WinCliNative]::MOUSEEVENTF_LEFTDOWN, ${x}, ${y}, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 25
  [WinCliNative]::mouse_event([WinCliNative]::MOUSEEVENTF_LEFTUP, ${x}, ${y}, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 80
}
$txt = ${psStr(text)}
Set-Clipboard -Value $txt
try {
  [System.Windows.Forms.SendKeys]::SendWait('^v')
  if ($${pressEnter ? 'true' : 'false'}) {
    Start-Sleep -Milliseconds 40
    [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  }
} catch {}
@{ ok = $true; typedLength = $txt.Length; enter = $${pressEnter ? 'true' : 'false'}; clickedAt = if ($${hasCoords ? 'true' : 'false'}) { @{ x = ${x}; y = ${y} } } else { $null } } | ConvertTo-Json -Compress
`);
    }

    case 'scroll': {
      const amount = Number(flags.amount ?? flags.dy ?? positional[0] ?? -3);
      const horizontal = Boolean(flags.horizontal || flags.dx !== undefined);
      const hasCoords = flags.x !== undefined && flags.y !== undefined;
      const x = Number(flags.x ?? 0);
      const y = Number(flags.y ?? 0);
      const wheelDelta = Math.round(amount * 120);
      return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
if ($${hasCoords ? 'true' : 'false'}) {
  [WinCliNative]::SetCursorPos(${x}, ${y}) | Out-Null
}
$flag = if ($${horizontal ? 'true' : 'false'}) { [WinCliNative]::MOUSEEVENTF_HWHEEL } else { [WinCliNative]::MOUSEEVENTF_WHEEL }
[WinCliNative]::mouse_event($flag, 0, 0, ${wheelDelta}, [UIntPtr]::Zero)
@{ ok = $true; amount = ${amount}; wheelDelta = ${wheelDelta}; horizontal = $${horizontal ? 'true' : 'false'} } | ConvertTo-Json -Compress
`);
    }

    case 'move': {
      const x = Number(flags.x ?? positional[0] ?? 0);
      const y = Number(flags.y ?? positional[1] ?? 0);
      const isDrag = Boolean(flags.drag);
      const fromX = flags['from-x'] !== undefined ? Number(flags['from-x']) : null;
      const fromY = flags['from-y'] !== undefined ? Number(flags['from-y']) : null;
      return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::SetProcessDPIAware() | Out-Null
if (${fromX !== null && fromY !== null ? '$true' : '$false'}) {
  [WinCliNative]::SetCursorPos(${fromX ?? 0}, ${fromY ?? 0}) | Out-Null
  Start-Sleep -Milliseconds 30
}
if ($${isDrag ? 'true' : 'false'}) {
  [WinCliNative]::mouse_event([WinCliNative]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [WinCliNative]::SetCursorPos(${x}, ${y}) | Out-Null
  Start-Sleep -Milliseconds 40
  [WinCliNative]::mouse_event([WinCliNative]::MOUSEEVENTF_LEFTUP, 0, 0, 0, [UIntPtr]::Zero)
} else {
  [WinCliNative]::SetCursorPos(${x}, ${y}) | Out-Null
}
@{ ok = $true; x = ${x}; y = ${y}; drag = $${isDrag ? 'true' : 'false'} } | ConvertTo-Json -Compress
`);
    }

    case 'shortcut': {
      const rawKeys = String(flags.keys ?? flags.key ?? positional[0] ?? '').trim();
      if (!rawKeys) throw Error('shortcut requires --keys "<chord>" (e.g. ctrl+c, alt+tab, win+d)');
      const normalizedChord = rawKeys.replace(/\+\+/g, '+plus');
      const parts = normalizedChord.toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
      if (parts.includes('win') || parts.includes('meta') || parts.includes('lwin')) {
        const sub = parts.find(p => !['win', 'meta', 'lwin'].includes(p)) || '';
        if (sub === 'd') {
          runPsJson(`(New-Object -ComObject Shell.Application).MinimizeAll(); @{ ok = $true } | ConvertTo-Json -Compress`);
          return { ok: true, keys: rawKeys, mode: 'Shell.Application.MinimizeAll' };
        }
        const vkChar = sub.length === 1 ? sub.toUpperCase().charCodeAt(0) : 0;
        return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
[WinCliNative]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
if (${vkChar} -gt 0) {
  [WinCliNative]::keybd_event(${vkChar}, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 30
  [WinCliNative]::keybd_event(${vkChar}, 0, 2, [UIntPtr]::Zero)
}
[WinCliNative]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
@{ ok = $true; keys = ${psStr(rawKeys)} } | ConvertTo-Json -Compress
`);
      }
      let sendKeysStr = '';
      const keyMap = {
        enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}',
        backspace: '{BS}', bs: '{BS}', delete: '{DEL}', del: '{DEL}', insert: '{INS}', ins: '{INS}',
        up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}',
        home: '{HOME}', end: '{END}', pgup: '{PGUP}', pageup: '{PGUP}', pgdn: '{PGDN}', pagedown: '{PGDN}',
        space: ' ', capslock: '{CAPSLOCK}', numlock: '{NUMLOCK}', scrolllock: '{SCROLLLOCK}',
        prtsc: '{PRTSC}', printscreen: '{PRTSC}', break: '{BREAK}', pause: '{BREAK}',
        plus: '{+}', add: '{ADD}', subtract: '{SUBTRACT}', minus: '-', multiply: '{MULTIPLY}', divide: '{DIVIDE}',
        f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}',
        f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}'
      };
      for (const p of parts) {
        if (p === 'ctrl' || p === 'control') sendKeysStr += '^';
        else if (p === 'alt') sendKeysStr += '%';
        else if (p === 'shift') sendKeysStr += '+';
        else if (keyMap[p]) sendKeysStr += keyMap[p];
        else if (/^[+^%~(){}]$/.test(p)) sendKeysStr += `{${p}}`;
        else sendKeysStr += p;
      }
      if (!flags['dry-run']) {
        runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
try { [System.Windows.Forms.SendKeys]::SendWait(${psStr(sendKeysStr)}) } catch {}
@{ ok = $true } | ConvertTo-Json -Compress
`);
      }
      return { ok: true, keys: rawKeys, sendKeys: sendKeysStr };
    }

    case 'wait': {
      const ms = Number(flags.ms ?? (flags.seconds ? Number(flags.seconds) * 1000 : positional[0] ?? 500));
      await new Promise(r => setTimeout(r, Math.max(0, Math.min(60000, ms))));
      return { ok: true, waitedMs: ms };
    }

    // =========================================================================
    // 3. WINDOW & APP MANAGEMENT
    // =========================================================================
    case 'windows': {
      const filter = String(flags.filter || flags.title || positional[0] || '').toLowerCase();
      const res = runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
$fg = [WinCliNative]::GetForegroundWindow()
$list = New-Object System.Collections.ArrayList
$cb = [WinCliNative+EnumWindowsProc]{
  param($hWnd, $lParam)
  if ([WinCliNative]::IsWindowVisible($hWnd)) {
    $len = [WinCliNative]::GetWindowTextLength($hWnd)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 1)
      [WinCliNative]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
      $title = $sb.ToString()
      $r = New-Object WinCliNative+RECT
      [WinCliNative]::GetWindowRect($hWnd, [ref]$r) | Out-Null
      $uintPid = 0
      [WinCliNative]::GetWindowThreadProcessId($hWnd, [ref]$uintPid) | Out-Null
      $procName = try { (Get-Process -Id $uintPid -ErrorAction SilentlyContinue).ProcessName } catch { '' }
      [void]$list.Add([PSCustomObject]@{
        hwnd = [int64]$hWnd
        pid = $uintPid
        processName = $procName
        title = $title
        focused = ($hWnd -eq $fg)
        bounds = @{ x = $r.Left; y = $r.Top; width = ($r.Right - $r.Left); height = ($r.Bottom - $r.Top) }
      })
    }
  }
  return $true
}
[WinCliNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
$items = @($list)
$flt = ${psStr(filter)}
if ($flt.Length -gt 0) {
  $items = @($items | Where-Object { $_.title.ToLower().Contains($flt) -or $_.processName.ToLower().Contains($flt) })
}
@{ ok = $true; count = $items.Count; windows = $items } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, windows: toArray(res?.windows) };
    }

    case 'focus-window': {
      const titleQuery = String(flags.title ?? positional[0] ?? '').toLowerCase();
      const targetPid = flags.pid !== undefined ? Number(flags.pid) : null;
      const targetHwnd = flags.hwnd !== undefined ? Number(flags.hwnd) : null;
      return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
$q = ${psStr(titleQuery)}
$matched = $null
$cb = [WinCliNative+EnumWindowsProc]{
  param($hWnd, $lParam)
  if ([WinCliNative]::IsWindowVisible($hWnd)) {
    $len = [WinCliNative]::GetWindowTextLength($hWnd)
    if ($len -gt 0) {
      $sb = New-Object System.Text.StringBuilder ($len + 1)
      [WinCliNative]::GetWindowText($hWnd, $sb, $sb.Capacity) | Out-Null
      $title = $sb.ToString()
      $uintPid = 0
      [WinCliNative]::GetWindowThreadProcessId($hWnd, [ref]$uintPid) | Out-Null
      $isMatch = $false
      if (${targetHwnd !== null ? '$true' : '$false'} -and ([int64]$hWnd -eq ${targetHwnd ?? 0})) { $isMatch = $true }
      elseif (${targetPid !== null ? '$true' : '$false'} -and ($uintPid -eq ${targetPid ?? 0})) { $isMatch = $true }
      elseif ($q.Length -gt 0 -and $title.ToLower().Contains($q)) { $isMatch = $true }
      if ($isMatch -and $null -eq $script:matched) {
        $script:matched = [PSCustomObject]@{ hwnd = [int64]$hWnd; ptr = $hWnd; pid = $uintPid; title = $title }
      }
    }
  }
  return $true
}
[WinCliNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
if ($null -eq $matched) {
  @{ ok = $false; error = 'No matching visible window found' } | ConvertTo-Json -Compress
} else {
  [WinCliNative]::ShowWindow($matched.ptr, 9) | Out-Null
  [WinCliNative]::SetForegroundWindow($matched.ptr) | Out-Null
  @{ ok = $true; hwnd = $matched.hwnd; pid = $matched.pid; title = $matched.title } | ConvertTo-Json -Compress
}
`);
    }

    case 'minimize-all': {
      return runPsJson(`
(New-Object -ComObject Shell.Application).MinimizeAll()
@{ ok = $true; action = 'MinimizeAll' } | ConvertTo-Json -Compress
`);
    }

    case 'app': {
      const action = String(flags.action || 'launch').toLowerCase();
      const target = String(flags.target || flags.name || flags.title || positional[0] || '');
      if (!target) throw Error('app requires --target "<exe_or_window_title>"');
      if (action === 'launch' || action === 'start') {
        const appArgs = flags.args ? String(flags.args) : '';
        return runPsJson(`
$tgt = ${psStr(target)}
$argStr = ${psStr(appArgs)}
$p = if ($argStr.Length -gt 0) {
  Start-Process -FilePath $tgt -ArgumentList $argStr -PassThru
} else {
  Start-Process -FilePath $tgt -PassThru
}
@{ ok = $true; action = 'launch'; target = $tgt; pid = $p.Id } | ConvertTo-Json -Compress
`);
      }
      if (action === 'resize' || action === 'move') {
        const x = Number(flags.x ?? 100);
        const y = Number(flags.y ?? 100);
        const w = Number(flags.width ?? 1024);
        const h = Number(flags.height ?? 768);
        return runPsJson(`
Add-Type -TypeDefinition @'
${WIN32_CSHARP_HELPER}
'@
$q = ${psStr(target.toLowerCase())}
$found = $null
$cb = [WinCliNative+EnumWindowsProc]{
  param($hWnd, $lp)
  if ([WinCliNative]::IsWindowVisible($hWnd)) {
    $sb = New-Object System.Text.StringBuilder 512
    [WinCliNative]::GetWindowText($hWnd, $sb, 512) | Out-Null
    $t = $sb.ToString()
    if ($t.ToLower().Contains($q) -and $null -eq $script:found) { $script:found = @{ ptr = $hWnd; title = $t } }
  }
  return $true
}
[WinCliNative]::EnumWindows($cb, [IntPtr]::Zero) | Out-Null
if ($null -eq $found) {
  @{ ok = $false; error = "Window not found: $q" } | ConvertTo-Json -Compress
} else {
  [WinCliNative]::ShowWindow($found.ptr, 9) | Out-Null
  [WinCliNative]::MoveWindow($found.ptr, ${x}, ${y}, ${w}, ${h}, $true) | Out-Null
  @{ ok = $true; action = ${psStr(action)}; title = $found.title; bounds = @{ x = ${x}; y = ${y}; width = ${w}; height = ${h} } } | ConvertTo-Json -Compress
}
`);
      }
      if (action === 'switch' || action === 'focus') {
        return runCommand('focus-window', { title: target }, []);
      }
      if (action === 'close') {
        return runCommand('kill', { name: target }, []);
      }
      throw Error(`Unsupported app --action: ${action}`);
    }

    // =========================================================================
    // 4. SYSTEM & SESSION
    // =========================================================================
    case 'sysinfo': {
      const cpus = os.cpus();
      const netIfaces = os.networkInterfaces();
      const ipv4List = [];
      for (const [ifName, addrs] of Object.entries(netIfaces)) {
        for (const a of addrs || []) {
          if (a.family === 'IPv4' && !a.internal) ipv4List.push({ interface: ifName, address: a.address });
        }
      }
      const extra = runPsJson(`
$os = Get-CimInstance Win32_OperatingSystem
$gpu = @(Get-CimInstance Win32_VideoController | ForEach-Object { @{ name = $_.Name; driverVersion = $_.DriverVersion; vramMB = [math]::Round($_.AdapterRAM / 1MB) } })
$disks = @(Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Used -ne $null } | ForEach-Object {
  @{ drive = $_.Name; usedGB = [math]::Round($_.Used / 1GB, 2); freeGB = [math]::Round($_.Free / 1GB, 2); totalGB = [math]::Round(($_.Used + $_.Free) / 1GB, 2) }
})
@{
  osCaption = $os.Caption
  osVersion = $os.Version
  osBuild = $os.BuildNumber
  lastBoot = $os.LastBootUpTime.ToString('o')
  gpus = $gpu
  disks = $disks
} | ConvertTo-Json -Depth 4 -Compress
`);
      return {
        ok: true,
        hostname: os.hostname(),
        platform: process.platform,
        arch: process.arch,
        uptimeSec: Math.round(os.uptime()),
        cpuModel: cpus[0]?.model || 'unknown',
        cpuCores: cpus.length,
        totalMemGB: Number((os.totalmem() / 1073741824).toFixed(2)),
        freeMemGB: Number((os.freemem() / 1073741824).toFixed(2)),
        usedMemGB: Number(((os.totalmem() - os.freemem()) / 1073741824).toFixed(2)),
        networkIPv4: ipv4List,
        ...extra,
        gpus: toArray(extra?.gpus),
        disks: toArray(extra?.disks)
      };
    }

    default:
      return runWinSysAdminCommand(cmd, rawCmd, flags, positional, { TOOL_CATALOG, psStr, toArray, assertSafeFilePath, assertSafeScrapeUrl, runPsJson, ensureOutDir });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const { positional, flags } = parseCliArgs(process.argv.slice(2));
  const subcmd = positional[0] || (flags['list-tools'] ? 'help' : 'help');
  runCommand(subcmd, flags, positional.slice(1))
    .then(result => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch(err => {
      console.error(JSON.stringify({ ok: false, error: err.message || String(err) }, null, 2));
      process.exitCode = 1;
    });
}
