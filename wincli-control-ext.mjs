import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PROTECTED_DELETE_DIRS = new Set([
  'c:\\', 'd:\\', 'e:\\',
  'c:\\windows', 'c:\\windows\\system32',
  'c:\\program files', 'c:\\program files (x86)',
  'c:\\programdata', 'c:\\users'
]);

function normalizeWinPath(p) {
  return path.resolve(String(p || '')).replace(/[\\/]+$/, '').toLowerCase();
}

export function assertNotSystemRoot(resolvedPath) {
  const norm = normalizeWinPath(resolvedPath);
  const homeNorm = normalizeWinPath(os.homedir());
  const installNorm = normalizeWinPath(__dirname);
  if (
    /^[a-z]:$/i.test(norm) ||
    PROTECTED_DELETE_DIRS.has(norm) ||
    norm === homeNorm ||
    norm === installNorm ||
    installNorm.startsWith(norm + '\\') ||
    homeNorm.startsWith(norm + '\\')
  ) {
    throw Error(`Refusing destructive operation on protected root or ancestor path: ${resolvedPath}`);
  }
}

export function assertNotSubdirectory(srcDir, dstDir) {
  const srcNorm = normalizeWinPath(srcDir);
  const dstNorm = normalizeWinPath(dstDir);
  if (dstNorm === srcNorm || dstNorm.startsWith(srcNorm + '\\')) {
    throw Error(`Destination "${dstDir}" cannot be identical to or inside source directory "${srcDir}"`);
  }
}

export function assertSafeTaildropTarget(rawTarget) {
  const clean = String(rawTarget || '').trim();
  if (!clean || clean.startsWith('-') || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,126}:?$/.test(clean)) {
    throw Error(`Invalid or unsafe Taildrop target peer identifier: "${rawTarget}"`);
  }
  return clean.endsWith(':') ? clean : `${clean}:`;
}

function findTailscaleExe() {
  const candidates = [
    process.env.TAILSCALE_BIN,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale', 'tailscale.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tailscale', 'tailscale.exe')
  ].filter(Boolean);
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch {}
  }
  return 'tailscale.exe';
}

async function computeStreamHash(filePath, algo = 'sha256') {
  const hash = crypto.createHash(algo);
  await pipeline(fs.createReadStream(filePath), hash);
  return hash.digest('hex');
}

async function areSameUnderlyingPath(p1, p2) {
  if (normalizeWinPath(p1) === normalizeWinPath(p2)) return true;
  try {
    const [r1, r2] = await Promise.all([fsp.realpath(p1), fsp.realpath(p2)]);
    return normalizeWinPath(r1) === normalizeWinPath(r2);
  } catch {
    return false;
  }
}

export async function runWinControlExtCommand(cmd, rawCmd, flags, positional, { TOOL_CATALOG, psStr, toArray, assertSafeFilePath, assertSafeScrapeUrl, runPsJson }) {
  switch (cmd) {
    case 'printer-list': {
      const res = runPsJson(`
$defaultName = ''
try {
  $defCim = Get-CimInstance Win32_Printer -Filter "Default = TRUE" -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($defCim) { $defaultName = [string]$defCim.Name }
} catch {}
$list = @()
try {
  $printers = @(Get-Printer -ErrorAction Stop)
  foreach ($p in $printers) {
    $list += [PSCustomObject]@{
      name = [string]$p.Name
      isDefault = ([string]$p.Name -ieq $defaultName)
      status = [string]$p.PrinterStatus
      driverName = [string]$p.DriverName
      portName = [string]$p.PortName
      shared = [bool]$p.Shared
      jobCount = [int]$p.JobCount
    }
  }
} catch {
  $cims = @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue)
  foreach ($c in $cims) {
    $list += [PSCustomObject]@{
      name = [string]$c.Name
      isDefault = [bool]$c.Default
      status = [string]$c.PrinterStatus
      driverName = [string]$c.DriverName
      portName = [string]$c.PortName
      shared = [bool]$c.Shared
      jobCount = 0
    }
  }
}
@{ ok = $true; defaultPrinter = $defaultName; count = $list.Count; printers = $list } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, printers: toArray(res?.printers) };
    }

    case 'printer-default': {
      const printerName = String(flags.name || flags.printer || positional[0] || '').trim();
      if (!printerName) throw Error('printer-default requires --name "<PrinterName>"');
      return runPsJson(`
$pName = ${psStr(printerName)}
try {
  $net = New-Object -ComObject WScript.Network
  $net.SetDefaultPrinter($pName)
  @{ ok = $true; defaultPrinter = $pName } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; printer = $pName; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
`);
    }

    case 'printer-queue': {
      const printerName = String(flags.printer || flags.name || positional[0] || '').trim();
      const jobId = flags['job-id'] !== undefined ? Number(flags['job-id']) : (flags.id !== undefined ? Number(flags.id) : null);
      const doClear = Boolean(flags.clear);
      const doCancel = Boolean(flags.cancel) || jobId !== null;
      const res = runPsJson(`
$pName = ${psStr(printerName)}
$printers = if ($pName.Length -gt 0) { @(Get-Printer -Name $pName -ErrorAction Stop) } else { @(Get-Printer -ErrorAction SilentlyContinue) }
$removed = 0
if (${doClear ? '$true' : '$false'}) {
  foreach ($p in $printers) {
    $jobs = @(Get-PrintJob -PrinterName $p.Name -ErrorAction SilentlyContinue)
    foreach ($j in $jobs) {
      Remove-PrintJob -PrinterName $p.Name -ID $j.Id -ErrorAction SilentlyContinue
      $removed++
    }
  }
} elseif (${doCancel && jobId !== null ? '$true' : '$false'}) {
  if ($pName.Length -eq 0) { throw "Specify --printer '<PrinterName>' when cancelling a job ID" }
  Remove-PrintJob -PrinterName $pName -ID ${jobId ?? 0} -ErrorAction Stop
  $removed = 1
}
$activeJobs = @()
foreach ($p in $printers) {
  $jobs = @(Get-PrintJob -PrinterName $p.Name -ErrorAction SilentlyContinue)
  foreach ($j in $jobs) {
    $activeJobs += [PSCustomObject]@{
      id = [int]$j.Id
      printerName = [string]$p.Name
      documentName = [string]$j.DocumentName
      userName = [string]$j.UserName
      jobStatus = [string]$j.JobStatus
      totalPages = [int]$j.TotalPages
      sizeBytes = [int64]$j.Size
    }
  }
}
@{ ok = $true; removedJobs = $removed; count = $activeJobs.Count; jobs = $activeJobs } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, jobs: toArray(res?.jobs) };
    }

    case 'print': {
      const targetFile = assertSafeFilePath(flags.path || flags.file || positional[0] || '');
      if (!fs.existsSync(targetFile)) throw Error(`File to print does not exist: ${targetFile}`);
      const fileStat = await fsp.stat(targetFile);
      if (!fileStat.isFile()) throw Error(`Cannot print a directory (must be a regular file): ${targetFile}`);
      const printerName = String(flags.printer || flags.name || '').trim();
      const copies = Math.max(1, Math.min(20, Number(flags.copies ?? 1)));
      const ext = path.extname(targetFile).toLowerCase();
      const isPlainText = ['.txt', '.log', '.md', '.csv', '.json', '.xml', '.ini', '.yaml', '.yml'].includes(ext);
      return runPsJson(`
$filePath = ${psStr(targetFile)}
$pName = ${psStr(printerName)}
$copies = ${copies}
try {
  if ($pName.Length -gt 0) {
    $exists = @(Get-CimInstance Win32_Printer -ErrorAction SilentlyContinue | Where-Object { $_.Name -ieq $pName })
    if ($exists.Count -eq 0) {
      throw "Printer not found: $pName"
    }
  }
  for ($i = 0; $i -lt $copies; $i++) {
    if ($${isPlainText ? 'true' : 'false'}) {
      if ($pName.Length -gt 0) {
        Get-Content -LiteralPath $filePath -Raw -Encoding UTF8 | Out-Printer -Name $pName -ErrorAction Stop
      } else {
        Get-Content -LiteralPath $filePath -Raw -Encoding UTF8 | Out-Printer -ErrorAction Stop
      }
    } else {
      if ($pName.Length -gt 0) {
        Start-Process -FilePath $filePath -Verb PrintTo -ArgumentList ('"' + $pName.Replace('"', '') + '"') -WindowStyle Hidden -ErrorAction Stop
      } else {
        Start-Process -FilePath $filePath -Verb Print -WindowStyle Hidden -ErrorAction Stop
      }
    }
  }
  @{ ok = $true; path = $filePath; printer = if ($pName.Length -gt 0) { $pName } else { '(default)' }; copies = $copies; mode = ${psStr(isPlainText ? 'Out-Printer' : 'ShellPrintVerb')} } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; path = $filePath; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
`);
    }

    case 'spooler-reset': {
      const purge = Boolean(flags.purge);
      return runPsJson(`
try {
  Stop-Service -Name 'Spooler' -Force -ErrorAction Stop
  $purged = 0
  if ($${purge ? 'true' : 'false'}) {
    $spoolDir = Join-Path $env:SystemRoot 'System32\\spool\\PRINTERS'
    if (Test-Path -LiteralPath $spoolDir) {
      $items = @(Get-ChildItem -LiteralPath $spoolDir -File -ErrorAction SilentlyContinue)
      foreach ($it in $items) {
        Remove-Item -LiteralPath $it.FullName -Force -ErrorAction SilentlyContinue
        $purged++
      }
    }
  }
  Start-Service -Name 'Spooler' -ErrorAction Stop
  $svc = Get-Service -Name 'Spooler'
  @{ ok = $true; status = $svc.Status.ToString(); purgedSpoolFiles = $purged } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = $_.Exception.Message; hint = 'Run as Administrator to restart Print Spooler' } | ConvertTo-Json -Compress
}
`);
    }

    case 'file-copy': {
      const src = assertSafeFilePath(flags.src || flags.from || positional[0] || '');
      const dst = assertSafeFilePath(flags.dst || flags.to || positional[1] || '');
      const overwrite = flags.overwrite !== false;
      const st = await fsp.stat(src);
      if (st.isDirectory()) {
        assertNotSubdirectory(src, dst);
        await fsp.mkdir(path.dirname(dst), { recursive: true });
        await fsp.cp(src, dst, { recursive: true, force: overwrite, errorOnExist: !overwrite });
        return { ok: true, type: 'directory', src, dst };
      }
      if (await areSameUnderlyingPath(src, dst)) {
        return { ok: true, type: 'file', src, dst, sizeBytes: st.size, noopSameFile: true };
      }
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.copyFile(src, dst, overwrite ? 0 : fs.constants.COPYFILE_EXCL);
      const dstStat = await fsp.stat(dst);
      return { ok: true, type: 'file', src, dst, sizeBytes: dstStat.size };
    }

    case 'file-move': {
      const src = assertSafeFilePath(flags.src || flags.from || positional[0] || '');
      const dst = assertSafeFilePath(flags.dst || flags.to || positional[1] || '');
      assertNotSystemRoot(src);
      const srcStat = await fsp.stat(src);
      if (srcStat.isDirectory()) {
        assertNotSubdirectory(src, dst);
      }
      const sameUnderlying = await areSameUnderlyingPath(src, dst);
      if (sameUnderlying) {
        if (path.resolve(src) !== path.resolve(dst)) {
          await fsp.rename(src, dst);
        }
        const stAfter = await fsp.stat(dst);
        return { ok: true, src, dst, sizeBytes: stAfter.size };
      }
      const overwrite = Boolean(flags.overwrite);
      if (!overwrite && fs.existsSync(dst)) throw Error(`Destination already exists (pass --overwrite to replace): ${dst}`);
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      try {
        if (overwrite && fs.existsSync(dst)) {
          assertNotSystemRoot(dst);
          await fsp.rm(dst, { recursive: true, force: true });
        }
        await fsp.rename(src, dst);
      } catch (err) {
        if (err?.code !== 'EXDEV') throw err;
        await fsp.cp(src, dst, { recursive: true, force: overwrite });
        await fsp.rm(src, { recursive: true, force: true });
      }
      const dstStat = await fsp.stat(dst);
      return { ok: true, src, dst, sizeBytes: dstStat.size };
    }

    case 'file-delete': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      assertNotSystemRoot(target);
      if (!fs.existsSync(target)) return { ok: true, deleted: false, path: target, reason: 'not_found' };
      const st = await fsp.stat(target);
      if (st.isDirectory() && !(flags.recursive && flags.confirm)) {
        throw Error('Deleting a directory requires both --recursive and --confirm');
      }
      await fsp.rm(target, { recursive: Boolean(flags.recursive), force: false });
      return { ok: true, deleted: true, path: target, wasDirectory: st.isDirectory() };
    }

    case 'file-hash': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      const algo = String(flags.algo || 'sha256').toLowerCase();
      if (!['sha256', 'sha512', 'sha1', 'md5'].includes(algo)) throw Error(`Unsupported hash algorithm: ${algo}`);
      const st = await fsp.stat(target);
      if (!st.isFile()) throw Error(`Not a regular file: ${target}`);
      const digest = await computeStreamHash(target, algo);
      return { ok: true, path: target, algorithm: algo, digest, sizeBytes: st.size, mtime: st.mtime.toISOString() };
    }

    case 'http-download': {
      const allowLocal = Boolean(flags['allow-local'] || flags.allowLocal);
      const rawUrl = String(flags.url || positional[0] || '').trim();
      const outFile = assertSafeFilePath(flags.out || flags.path || positional[1] || '');
      if (!rawUrl || !outFile) throw Error('http-download requires --url "<http_url>" and --out "<dest_path>"');
      let currentUrl = assertSafeScrapeUrl(rawUrl, allowLocal);
      const timeoutMs = Number(flags.timeout ?? 120000);
      const maxBytes = Math.max(1024 * 1024, Math.min(16 * 1024 * 1024 * 1024, Number(flags['max-mb'] ?? 4096) * 1024 * 1024));
      let res = null;
      for (let hop = 0; hop <= 5; hop++) {
        res = await fetch(currentUrl, {
          headers: { 'User-Agent': 'ComputerMCP-WinCLI/1.2' },
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs)
        });
        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const loc = res.headers.get('location');
          if (!loc) break;
          await res.body?.cancel?.().catch(() => {});
          currentUrl = assertSafeScrapeUrl(new URL(loc, currentUrl).href, allowLocal);
          continue;
        }
        break;
      }
      if (!res.ok || !res.body) throw Error(`HTTP download failed with status ${res?.status}`);
      await fsp.mkdir(path.dirname(outFile), { recursive: true });
      const tmpPart = `${outFile}.part-${process.pid}-${Date.now()}`;
      const hasher = crypto.createHash('sha256');
      let receivedBytes = 0;
      const meter = new Transform({
        transform(chunk, _enc, cb) {
          receivedBytes += chunk.length;
          if (receivedBytes > maxBytes) {
            cb(new Error(`HTTP download exceeded maximum allowed size (${Math.round(maxBytes / 1048576)} MB)`));
            return;
          }
          hasher.update(chunk);
          cb(null, chunk);
        }
      });
      try {
        await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmpPart));
        if (fs.existsSync(outFile)) await fsp.unlink(outFile);
        await fsp.rename(tmpPart, outFile);
      } catch (err) {
        await fsp.unlink(tmpPart).catch(() => {});
        throw err;
      }
      return { ok: true, url: currentUrl, path: outFile, sizeBytes: receivedBytes, sha256: hasher.digest('hex') };
    }

    case 'taildrop': {
      const action = String(flags.action || positional[0] || 'targets').toLowerCase();
      const tsBin = findTailscaleExe();
      if (action === 'targets' || action === 'peers' || action === 'status') {
        const raw = execFileSync(tsBin, ['status', '--json'], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
        const parsed = JSON.parse(raw);
        const peers = Object.values(parsed.Peer || {}).map(p => ({
          hostName: p.HostName,
          dnsName: String(p.DNSName || '').replace(/\.$/, ''),
          os: p.OS,
          online: Boolean(p.Online),
          tailscaleIPs: p.TailscaleIPs || []
        }));
        return {
          ok: true,
          self: { hostName: parsed.Self?.HostName, dnsName: String(parsed.Self?.DNSName || '').replace(/\.$/, '') },
          onlinePeers: peers.filter(p => p.online),
          totalPeers: peers.length
        };
      }
      if (action === 'send' || action === 'push') {
        const filePath = assertSafeFilePath(flags.path || flags.file || positional[1] || '');
        const rawTarget = String(flags.target || flags.peer || flags.to || positional[2] || '').trim();
        if (!filePath || !rawTarget) throw Error('taildrop send requires --path "<file>" and --target "<peer_hostname_or_ip>"');
        const peerSpec = assertSafeTaildropTarget(rawTarget);
        const st = await fsp.stat(filePath);
        const out = execFileSync(tsBin, ['file', 'cp', '--', filePath, peerSpec], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
        return { ok: true, action: 'send', path: filePath, target: peerSpec.slice(0, -1), sizeBytes: st.size, output: out.trim() };
      }
      if (action === 'receive' || action === 'get' || action === 'pull') {
        const destDir = assertSafeFilePath(flags.out || flags.dir || flags.path || positional[1] || path.join(os.homedir(), 'Downloads'));
        await fsp.mkdir(destDir, { recursive: true });
        const out = execFileSync(tsBin, ['file', 'get', '--', destDir], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
        return { ok: true, action: 'receive', destDir, output: out.trim() };
      }
      throw Error(`Unsupported taildrop --action "${action}" (expected: targets, send, receive)`);
    }

    case 'storage-report': {
      const res = runPsJson(`
$drives = @([System.IO.DriveInfo]::GetDrives() | Where-Object {
  $_.DriveType -eq [System.IO.DriveType]::Fixed -or $_.DriveType -eq [System.IO.DriveType]::Removable
} | ForEach-Object {
  try {
    if ($_.IsReady -and $_.TotalSize -gt 0) {
      $total = [double]$_.TotalSize
      $free = [double]$_.AvailableFreeSpace
      $used = $total - $free
      [PSCustomObject]@{
        drive = $_.Name.TrimEnd('\\', ':')
        driveType = $_.DriveType.ToString()
        usedGB = [math]::Round($used / 1GB, 2)
        freeGB = [math]::Round($free / 1GB, 2)
        totalGB = [math]::Round($total / 1GB, 2)
        freePercent = [math]::Round(($free / $total) * 100, 1)
      }
    }
  } catch {}
})
@{ ok = $true; drives = $drives } | ConvertTo-Json -Depth 4 -Compress
`);
      const tempDir = os.tmpdir();
      let tempBytes = 0;
      let tempFilesCount = 0;
      let tempScanCapped = false;
      const deadline = Date.now() + 500;
      const scanDir = (dir, depth) => {
        if (depth > 3 || tempFilesCount >= 2500 || Date.now() > deadline) {
          tempScanCapped = true;
          return;
        }
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (tempFilesCount >= 2500 || Date.now() > deadline) {
            tempScanCapped = true;
            break;
          }
          if (ent.isSymbolicLink()) continue;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            scanDir(full, depth + 1);
          } else if (ent.isFile()) {
            try {
              tempBytes += fs.statSync(full).size;
              tempFilesCount++;
            } catch {}
          }
        }
      };
      if (fs.existsSync(tempDir)) scanDir(tempDir, 0);

      const dlPath = path.join(os.homedir(), 'Downloads');
      let dlBytes = 0;
      if (fs.existsSync(dlPath)) {
        try {
          for (const ent of fs.readdirSync(dlPath, { withFileTypes: true })) {
            if (ent.isFile()) {
              try { dlBytes += fs.statSync(path.join(dlPath, ent.name)).size; } catch {}
            }
          }
        } catch {}
      }
      return {
        ok: true,
        drives: toArray(res?.drives),
        userTempPath: tempDir,
        userTempFilesSampled: tempFilesCount,
        userTempSampleCapped: tempScanCapped,
        userTempMB: Number((tempBytes / 1048576).toFixed(2)),
        downloadsTopLevelMB: Number((dlBytes / 1048576).toFixed(2))
      };
    }

    case 'temp-clean': {
      const dryRun = Boolean(flags['dry-run'] || flags.dryRun);
      const includeAll = Boolean(flags.all);
      const minAgeMinutes = includeAll ? 0 : Math.max(0, Number(flags['min-age-minutes'] ?? 30));
      const cleanRecycleBin = Boolean(flags['recycle-bin'] || flags.recycleBin);
      const maxFiles = Math.max(100, Math.min(50000, Number(flags['max-files'] ?? 10000)));
      const cutoffMs = Date.now() - minAgeMinutes * 60000;
      const deadline = Date.now() + 4000;
      const tempDir = os.tmpdir();

      let deletedFiles = 0;
      let skippedLocked = 0;
      let freedBytes = 0;
      let scanned = 0;

      const cleanWalk = (dir, depth) => {
        if (depth > 4 || scanned >= maxFiles || Date.now() > deadline) return;
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const ent of entries) {
          if (scanned >= maxFiles || Date.now() > deadline) break;
          if (ent.isSymbolicLink()) continue;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            if (ent.name.startsWith('mcp-ctrl-lite-test-') || ent.name.startsWith('mcp-swarm-') || ent.name.startsWith('mcp-10p-')) continue;
            cleanWalk(full, depth + 1);
          } else if (ent.isFile()) {
            scanned++;
            let st;
            try { st = fs.statSync(full); } catch { continue; }
            if (st.mtimeMs <= cutoffMs) {
              if (dryRun) {
                deletedFiles++;
                freedBytes += st.size;
              } else {
                try {
                  fs.unlinkSync(full);
                  deletedFiles++;
                  freedBytes += st.size;
                } catch {
                  skippedLocked++;
                }
              }
            }
          }
        }
      };
      if (fs.existsSync(tempDir)) cleanWalk(tempDir, 0);

      let recycleBinCleared = false;
      if (cleanRecycleBin && !dryRun) {
        const rbRes = runPsJson(`
try {
  Clear-RecycleBin -Force -ErrorAction Stop
  @{ cleared = $true } | ConvertTo-Json -Compress
} catch {
  @{ cleared = $false } | ConvertTo-Json -Compress
}
`);
        recycleBinCleared = Boolean(rbRes?.cleared);
      }

      return {
        ok: true,
        dryRun,
        minAgeMinutes,
        scannedFiles: scanned,
        deletedFiles,
        skippedLocked,
        freedMB: Number((freedBytes / 1048576).toFixed(2)),
        recycleBinCleared
      };
    }

    case 'startup-list': {
      const entries = [];
      const regKeys = [
        { scope: 'HKCU', key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
        { scope: 'HKLM', key: 'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
        { scope: 'HKLM-WOW64', key: 'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' }
      ];
      for (const rk of regKeys) {
        try {
          const out = execFileSync('reg.exe', ['query', rk.key], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 });
          for (const line of out.split(/\r?\n/)) {
            const m = line.match(/^\s{4}(.+?)\s{4}REG_[A-Z0-9_]+(?:\s{4}(.*))?$/);
            if (m) entries.push({ source: rk.scope, name: m[1], command: (m[2] || '').trim() });
          }
        } catch {}
      }
      const startupDirs = [
        { scope: 'UserStartupFolder', dir: path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup') },
        { scope: 'CommonStartupFolder', dir: path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup') }
      ];
      for (const sd of startupDirs) {
        if (fs.existsSync(sd.dir)) {
          try {
            for (const f of fs.readdirSync(sd.dir, { withFileTypes: true })) {
              if (f.isFile() && f.name.toLowerCase() !== 'desktop.ini') {
                entries.push({ source: sd.scope, name: f.name, command: path.join(sd.dir, f.name) });
              }
            }
          } catch {}
        }
      }
      return { ok: true, count: entries.length, entries };
    }

    case 'power-plan': {
      const setMode = String(flags.set || flags.mode || positional[0] || '').toLowerCase();
      const GUIDS = {
        balanced: '381b4222-f694-41f0-9685-ff5bb260df2e',
        high: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
        performance: '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c',
        saver: 'a1841308-3541-4fab-bc81-f71556f20b4a'
      };
      if (setMode && setMode !== 'list') {
        const guid = GUIDS[setMode] || (/^[0-9a-f-]{36}$/i.test(setMode) ? setMode : null);
        if (!guid) throw Error(`Unknown power-plan "${setMode}" (expected: list, balanced, high, saver, or scheme GUID)`);
        execFileSync('powercfg.exe', ['/setactive', guid], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      }
      const out = execFileSync('powercfg.exe', ['/list'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      const schemes = [];
      let activeScheme = null;
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+\(([^)]+)\)(\s+\*)?/i);
        if (m) {
          const active = Boolean(m[3]);
          const item = { guid: m[1], name: m[2], active };
          schemes.push(item);
          if (active) activeScheme = item;
        }
      }
      return { ok: true, activeScheme, schemes };
    }

    case 'dns-flush': {
      const out = execFileSync('ipconfig.exe', ['/flushdns'], { encoding: 'utf8', windowsHide: true, timeout: 8000 });
      return { ok: true, output: out.trim() };
    }

    default:
      throw Error(`Unknown wincli command: ${rawCmd}. Run 'node wincli.mjs help' to list all ${TOOL_CATALOG.length} tools.`);
  }
}
