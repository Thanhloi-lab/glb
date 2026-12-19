import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export async function runWinSysAdminCommand(cmd, rawCmd, flags, positional, { TOOL_CATALOG, psStr, toArray, assertSafeFilePath, assertSafeScrapeUrl, runPsJson, ensureOutDir }) {
  switch (cmd) {
    case 'ps': {
      const limit = Math.max(1, Math.min(200, Number(flags.limit ?? 30)));
      const sortBy = String(flags.sort || 'mem').toLowerCase() === 'cpu' ? 'CPU' : 'WorkingSet64';
      const filter = String(flags.filter || flags.name || positional[0] || '').toLowerCase();
      const res = runPsJson(`
$procs = Get-Process
$flt = ${psStr(filter)}
if ($flt.Length -gt 0) {
  $procs = $procs | Where-Object { $_.ProcessName.ToLower().Contains($flt) -or ($_.MainWindowTitle -and $_.MainWindowTitle.ToLower().Contains($flt)) }
}
$top = @($procs | Sort-Object -Property ${sortBy} -Descending | Select-Object -First ${limit} | ForEach-Object {
  [PSCustomObject]@{
    pid = $_.Id
    name = $_.ProcessName
    cpuSec = if ($_.CPU -ne $null) { [math]::Round($_.CPU, 2) } else { 0 }
    workingSetMB = [math]::Round($_.WorkingSet64 / 1MB, 2)
    title = $_.MainWindowTitle
  }
})
@{ ok = $true; count = $top.Count; sortBy = ${psStr(sortBy)}; processes = $top } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, processes: toArray(res?.processes) };
    }

    case 'kill': {
      const pid = flags.pid !== undefined ? Number(flags.pid) : null;
      const name = String(flags.name || positional[0] || '').trim();
      const exact = Boolean(flags.exact);
      if (pid !== null && Number.isFinite(pid)) {
        try {
          execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
            encoding: 'utf8',
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe']
          });
          return { ok: true, killedPid: pid };
        } catch (err) {
          const msg = String(err.stderr || err.stdout || err.message || '').trim();
          return { ok: false, killedPid: pid, error: msg || `Process ${pid} not found or could not be terminated` };
        }
      }
      if (!name) throw Error('kill requires --pid <number> or --name "<processName>"');
      const res = runPsJson(`
$target = ${psStr(name)}
$procs = if ($${exact ? 'true' : 'false'}) {
  Get-Process | Where-Object { $_.ProcessName -ieq $target -or ($_.ProcessName + '.exe') -ieq $target }
} else {
  Get-Process | Where-Object { $_.ProcessName -ilike "*$target*" }
}
$killed = @()
foreach ($p in $procs) {
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  $killed += @{ pid = $p.Id; name = $p.ProcessName }
}
@{ ok = $true; killedCount = $killed.Count; killed = $killed } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, killed: toArray(res?.killed) };
    }

    case 'clipboard-get': {
      return runPsJson(`
$txt = Get-Clipboard -Raw -ErrorAction SilentlyContinue
@{ ok = $true; text = if ($null -ne $txt) { [string]$txt } else { '' } } | ConvertTo-Json -Compress
`);
    }

    case 'clipboard-set': {
      const text = String(flags.text ?? flags.value ?? positional[0] ?? '');
      return runPsJson(`
$val = ${psStr(text)}
if ($val.Length -eq 0) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.Clipboard]::Clear()
} else {
  Set-Clipboard -Value $val
}
@{ ok = $true; length = $val.Length } | ConvertTo-Json -Compress
`);
    }

    case 'notify': {
      const title = String(flags.title || 'Computer MCP');
      const message = String(flags.message || flags.text || positional[0] || 'Notification from Computer MCP CLI');
      return runPsJson(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$t = ${psStr(title)}
$m = ${psStr(message)}
$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = [System.Drawing.SystemIcons]::Information
$notify.BalloonTipTitle = $t
$notify.BalloonTipText = $m
$notify.Visible = $true
$notify.ShowBalloonTip(3000)
Start-Sleep -Milliseconds 350
$notify.Dispose()
@{ ok = $true; title = $t; message = $m } | ConvertTo-Json -Compress
`);
    }

    case 'shell': {
      const command = String(flags.command ?? flags.cmd ?? positional.join(' ') ?? '').trim();
      if (!command) throw Error('shell requires --command "<powershell_command>"');
      const cwd = flags.cwd ? assertSafeFilePath(String(flags.cwd)) : process.cwd();
      const timeoutMs = Number(flags.timeout ?? 30000);
      const wrappedCmd = `$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
      try {
        const out = execFileSync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', wrappedCmd],
          { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }
        );
        return { ok: true, exitCode: 0, cwd, command, stdout: out.trim(), stderr: '' };
      } catch (err) {
        return {
          ok: false,
          exitCode: err.status ?? 1,
          cwd,
          command,
          stdout: String(err.stdout || '').trim(),
          stderr: String(err.stderr || '').trim(),
          error: String(err.stderr || err.message || 'Shell command failed').trim()
        };
      }
    }

    case 'lock-screen': {
      if (!flags.confirm && !flags['enable-tier3']) {
        return { ok: false, blockedByTier3Guard: true, message: 'Pass --confirm to execute LockScreen' };
      }
      execFileSync('rundll32.exe', ['user32.dll,LockWorkStation'], { windowsHide: true });
      return { ok: true, action: 'LockScreen' };
    }

    case 'reconnect-session': {
      if (!flags.confirm && !flags['enable-tier3']) {
        return { ok: false, blockedByTier3Guard: true, message: 'Pass --confirm to execute ReconnectSession' };
      }
      return runPsJson(`
$sessions = qwinsta 2>&1
@{ ok = $true; sessions = ($sessions -join "\`n") } | ConvertTo-Json -Compress
`);
    }

    // =========================================================================
    // 5. FILE SYSTEM (Protected by assertSafeFilePath)
    // =========================================================================
    case 'file-read': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      const rawContent = await fsp.readFile(target, 'utf8');
      const content = rawContent.replace(/^\uFEFF/, '');
      const lines = content.split(/\r?\n/);
      const rawStart = Number(flags['start-line']);
      const rawEnd = Number(flags['end-line']);
      const startLine = Math.max(1, Math.min(lines.length || 1, Number.isFinite(rawStart) && rawStart >= 1 ? Math.floor(rawStart) : 1));
      const endLine = Math.max(startLine, Math.min(lines.length, Number.isFinite(rawEnd) && rawEnd >= 1 ? Math.floor(rawEnd) : lines.length));
      return {
        ok: true,
        path: target,
        totalLines: lines.length,
        startLine,
        endLine,
        content: lines.slice(startLine - 1, endLine).join('\n')
      };
    }

    case 'file-write': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      const content = String(flags.content ?? positional[1] ?? '');
      await fsp.mkdir(path.dirname(target), { recursive: true });
      if (flags.append) await fsp.appendFile(target, content, 'utf8');
      else await fsp.writeFile(target, content, 'utf8');
      const st = await fsp.stat(target);
      return { ok: true, path: target, sizeBytes: st.size, appended: Boolean(flags.append) };
    }

    case 'file-list': {
      const target = assertSafeFilePath(flags.path || positional[0] || '.');
      const entries = await fsp.readdir(target, { withFileTypes: true });
      const items = await Promise.all(entries.slice(0, 200).map(async e => {
        const full = path.join(target, e.name);
        const st = await fsp.stat(full).catch(() => null);
        return {
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
          sizeBytes: st ? st.size : 0,
          mtime: st ? st.mtime.toISOString() : null
        };
      }));
      return { ok: true, path: target, count: items.length, entries: items };
    }

    case 'file-search': {
      const rootDir = assertSafeFilePath(flags.path || '.');
      const pattern = String(flags.pattern || flags.query || positional[0] || '').toLowerCase();
      const hasWildcard = pattern.includes('*') || pattern.includes('?');
      const wildcardRegex = hasWildcard
        ? new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i')
        : null;
      const contentNeedle = flags.content ? String(flags.content).toLowerCase() : null;
      const limit = Number(flags.limit ?? 50);
      const matches = [];
      async function walk(dir, depth = 0) {
        if (depth > 5 || matches.length >= limit) return;
        const list = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const ent of list) {
          if (matches.length >= limit) break;
          if (ent.isSymbolicLink()) continue;
          if (['node_modules', '.git', '.agents', '.bridge', 'dist', 'ComputerMCP-Portable'].includes(ent.name)) continue;
          if (/^\.env(?:\..+)?$/i.test(ent.name) || /\.(?:key|pem|pfx|p12|kdbx)$/i.test(ent.name)) continue;
          const full = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            await walk(full, depth + 1);
          } else {
            const nameMatch = !pattern || (wildcardRegex ? wildcardRegex.test(ent.name) : ent.name.toLowerCase().includes(pattern));
            if (nameMatch) {
              if (contentNeedle) {
                const txt = await fsp.readFile(full, 'utf8').catch(() => '');
                if (!txt.toLowerCase().includes(contentNeedle)) continue;
              }
              matches.push(path.relative(rootDir, full));
            }
          }
        }
      }
      await walk(rootDir, 0);
      return { ok: true, root: rootDir, pattern, count: matches.length, matches };
    }

    case 'file-download': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      const buf = await fsp.readFile(target);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      return {
        ok: true,
        path: target,
        sizeBytes: buf.length,
        sha256,
        base64: buf.toString('base64')
      };
    }

    case 'file-upload': {
      const target = assertSafeFilePath(flags.path || positional[0] || '');
      const b64 = String(flags.base64 || flags.content || positional[1] || '');
      const buf = Buffer.from(b64, 'base64');
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, buf);
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      return { ok: true, path: target, sizeBytes: buf.length, sha256 };
    }

    // =========================================================================
    // 6. REGISTRY & SERVICES
    // =========================================================================
    case 'reg-read': {
      const regPath = String(flags.path || flags.key || positional[0] || 'HKCU\\Environment');
      const valueName = flags.name ?? flags.value ?? positional[1] ?? null;
      const args = ['query', regPath];
      if (valueName) args.push('/v', String(valueName));
      let out;
      try {
        out = execFileSync('reg.exe', args, {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 10000
        });
      } catch (err) {
        const msg = String(err.stderr || err.stdout || err.message || '').trim();
        return { ok: false, exists: false, path: regPath, error: msg || `Registry key/value not found: ${regPath}` };
      }
      const values = {};
      for (const line of out.split(/\r?\n/)) {
        const m = line.match(/^\s{4}(.+?)\s{4}(REG_[A-Z0-9_]+)(?:\s{4}(.*))?$/);
        if (m) values[m[1]] = { type: m[2], data: (m[3] ?? '').trimEnd() };
      }
      return { ok: true, exists: true, path: regPath, values, raw: out.trim() };
    }

    case 'reg-write': {
      const regPath = String(flags.path || flags.key || positional[0] || '');
      const valueName = String(flags.name || '');
      const data = String(flags.value ?? flags.data ?? '');
      const regType = String(flags.type || 'REG_SZ');
      if (!regPath || !valueName) throw Error('reg-write requires --path "<RegistryKey>" and --name "<ValueName>"');
      execFileSync('reg.exe', ['add', regPath, '/v', valueName, '/t', regType, '/d', data, '/f'], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10000
      });
      return { ok: true, path: regPath, name: valueName, type: regType, value: data };
    }

    case 'reg-delete': {
      const regPath = String(flags.path || flags.key || positional[0] || '');
      const valueName = flags.name ?? null;
      if (!regPath) throw Error('reg-delete requires --path "<RegistryKey>"');
      const args = ['delete', regPath];
      if (valueName) args.push('/v', String(valueName));
      args.push('/f');
      try {
        execFileSync('reg.exe', args, {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 10000
        });
        return { ok: true, deletedPath: regPath, deletedValue: valueName };
      } catch (err) {
        const msg = String(err.stderr || err.stdout || err.message || '').trim();
        return { ok: false, deletedPath: regPath, deletedValue: valueName, error: msg };
      }
    }

    case 'service-list': {
      const filter = String(flags.filter || flags.name || positional[0] || '').toLowerCase();
      const statusFilter = String(flags.status || '').toLowerCase();
      const limit = Math.max(1, Math.min(250, Number(flags.limit ?? 50)));
      const res = runPsJson(`
$svcs = Get-Service
$flt = ${psStr(filter)}
$st = ${psStr(statusFilter)}
if ($flt.Length -gt 0) {
  $svcs = $svcs | Where-Object { $_.Name.ToLower().Contains($flt) -or $_.DisplayName.ToLower().Contains($flt) }
}
if ($st.Length -gt 0) {
  $svcs = $svcs | Where-Object { $_.Status.ToString().ToLower() -eq $st }
}
$items = @($svcs | Select-Object -First ${limit} | ForEach-Object {
  [PSCustomObject]@{
    name = $_.Name
    displayName = $_.DisplayName
    status = $_.Status.ToString()
    startType = $_.StartType.ToString()
  }
})
@{ ok = $true; count = $items.Count; services = $items } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, services: toArray(res?.services) };
    }

    case 'service-start': {
      const name = String(flags.name || positional[0] || '');
      if (!name) throw Error('service-start requires --name "<serviceName>"');
      return runPsJson(`
$svcName = ${psStr(name)}
try {
  Start-Service -Name $svcName -ErrorAction Stop
  $s = Get-Service -Name $svcName -ErrorAction Stop
  @{ ok = $true; name = $s.Name; status = $s.Status.ToString() } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; name = $svcName; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
`);
    }

    case 'service-stop': {
      const name = String(flags.name || positional[0] || '');
      if (!name) throw Error('service-stop requires --name "<serviceName>"');
      return runPsJson(`
$svcName = ${psStr(name)}
try {
  Stop-Service -Name $svcName -Force -ErrorAction Stop
  $s = Get-Service -Name $svcName -ErrorAction Stop
  @{ ok = $true; name = $s.Name; status = $s.Status.ToString() } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; name = $svcName; error = $_.Exception.Message } | ConvertTo-Json -Compress
}
`);
    }

    // =========================================================================
    // 7. SCHEDULED TASKS & EVENT LOG
    // =========================================================================
    case 'task-list': {
      const filter = String(flags.filter || flags.name || positional[0] || '').toLowerCase();
      const limit = Math.max(1, Math.min(200, Number(flags.limit ?? 40)));
      const res = runPsJson(`
$tasks = Get-ScheduledTask | Where-Object { $_.State -ne 'Disabled' }
$flt = ${psStr(filter)}
if ($flt.Length -gt 0) {
  $tasks = $tasks | Where-Object { $_.TaskName.ToLower().Contains($flt) -or $_.TaskPath.ToLower().Contains($flt) }
}
$items = @($tasks | Select-Object -First ${limit} | ForEach-Object {
  [PSCustomObject]@{
    name = $_.TaskName
    path = $_.TaskPath
    state = $_.State.ToString()
  }
})
@{ ok = $true; count = $items.Count; tasks = $items } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, tasks: toArray(res?.tasks) };
    }

    case 'task-create': {
      const name = String(flags.name || positional[0] || '');
      const command = String(flags.command || flags.tr || '');
      const schedule = String(flags.schedule || 'DAILY').toUpperCase();
      const startTime = String(flags.time || '09:00');
      if (!name || !command) throw Error('task-create requires --name "<taskName>" and --command "<cmd>"');
      const args = ['/Create', '/TN', name, '/TR', command, '/SC', schedule, '/F'];
      if (['DAILY', 'WEEKLY', 'ONCE'].includes(schedule)) args.push('/ST', startTime);
      const out = execFileSync('schtasks.exe', args, {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      return { ok: true, name, schedule, command, output: out.trim() };
    }

    case 'task-delete': {
      const name = String(flags.name || positional[0] || '');
      if (!name) throw Error('task-delete requires --name "<taskName>"');
      try {
        const out = execFileSync('schtasks.exe', ['/Delete', '/TN', name, '/F'], {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        return { ok: true, deletedTask: name, output: out.trim() };
      } catch (err) {
        const msg = String(err.stderr || err.stdout || err.message || '').trim();
        return { ok: false, deletedTask: name, error: msg || `Scheduled task not found: ${name}` };
      }
    }

    case 'event-log': {
      const logName = String(flags.log || flags.name || positional[0] || 'System');
      const limit = Math.max(1, Math.min(100, Number(flags.limit ?? 15)));
      const level = String(flags.level || '').toLowerCase();
      const res = runPsJson(`
$ln = ${psStr(logName)}
$lvl = ${psStr(level)}
$events = @(Get-WinEvent -LogName $ln -MaxEvents ${limit * 3} -ErrorAction SilentlyContinue)
if ($lvl.Length -gt 0) {
  $events = @($events | Where-Object { $_.LevelDisplayName -and $_.LevelDisplayName.ToLower().Contains($lvl) })
}
$items = @($events | Select-Object -First ${limit} | ForEach-Object {
  $msg = if ($_.Message) { $_.Message } else { '' }
  if ($msg.Length -gt 300) { $msg = $msg.Substring(0, 300) + '...' }
  [PSCustomObject]@{
    id = $_.Id
    time = $_.TimeCreated.ToString('o')
    level = $_.LevelDisplayName
    provider = $_.ProviderName
    message = $msg
  }
})
@{ ok = $true; logName = $ln; count = $items.Count; events = $items } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, events: toArray(res?.events) };
    }

    // =========================================================================
    // 8. NETWORK DIAGNOSTICS
    // =========================================================================
    case 'ping': {
      const host = String(flags.host || positional[0] || '127.0.0.1');
      const count = Math.max(1, Math.min(10, Number(flags.count ?? 2)));
      const waitMs = Math.max(200, Math.min(10000, Number(flags['timeout-ms'] ?? flags.timeout ?? 2500)));
      let out = '';
      let exitOk = true;
      try {
        out = execFileSync('ping.exe', ['-n', String(count), '-w', String(waitMs), host], {
          encoding: 'utf8',
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: Math.max(5000, count * (waitMs + 1500))
        });
      } catch (err) {
        exitOk = false;
        out = String(err.stdout || err.stderr || err.message || '');
      }
      const avgMatch = out.match(/Average\s*=\s*(\d+)\s*ms/i);
      const lossMatch = out.match(/\((\d+)%\s*loss\)/i);
      const lossPct = lossMatch ? Number(lossMatch[1]) : (exitOk ? 0 : 100);
      const reachable = lossPct < 100 && exitOk;
      return {
        ok: reachable,
        reachable,
        host,
        count,
        averageMs: avgMatch ? Number(avgMatch[1]) : null,
        packetLossPercent: lossPct,
        raw: out.trim()
      };
    }

    case 'port-check': {
      const host = String(flags.host || positional[0] || '127.0.0.1');
      const port = Number(flags.port ?? positional[1] ?? 80);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw Error(`Invalid TCP port: ${flags.port ?? positional[1]} (must be an integer between 1 and 65535)`);
      }
      const timeoutMs = Number(flags['timeout-ms'] ?? flags.timeout ?? 2500);
      const start = Date.now();
      const open = await new Promise(resolve => {
        const sock = new net.Socket();
        let settled = false;
        const done = val => {
          if (settled) return;
          settled = true;
          sock.destroy();
          resolve(val);
        };
        sock.setTimeout(timeoutMs);
        sock.once('connect', () => done(true));
        sock.once('timeout', () => done(false));
        sock.once('error', () => done(false));
        sock.connect(port, host);
      });
      return {
        ok: true,
        host,
        port,
        open,
        latencyMs: Date.now() - start
      };
    }

    case 'net-connections': {
      const stateFilter = String(flags.state || '').toLowerCase();
      const portFilter = flags.port !== undefined ? Number(flags.port) : null;
      const limit = Math.max(1, Math.min(200, Number(flags.limit ?? 40)));
      const res = runPsJson(`
$conns = Get-NetTCPConnection -ErrorAction SilentlyContinue
$st = ${psStr(stateFilter)}
if ($st.Length -gt 0) {
  $conns = $conns | Where-Object { $_.State.ToString().ToLower().Contains($st) }
}
if (${portFilter !== null ? '$true' : '$false'}) {
  $conns = $conns | Where-Object { $_.LocalPort -eq ${portFilter ?? 0} -or $_.RemotePort -eq ${portFilter ?? 0} }
}
$items = @($conns | Select-Object -First ${limit} | ForEach-Object {
  $pName = try { (Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName } catch { '' }
  [PSCustomObject]@{
    localAddress = $_.LocalAddress
    localPort = $_.LocalPort
    remoteAddress = $_.RemoteAddress
    remotePort = $_.RemotePort
    state = $_.State.ToString()
    pid = $_.OwningProcess
    processName = $pName
  }
})
@{ ok = $true; count = $items.Count; connections = $items } | ConvertTo-Json -Depth 4 -Compress
`);
      return { ...res, connections: toArray(res?.connections) };
    }

    case 'scrape': {
      const allowLocal = Boolean(flags['allow-local'] || flags.allowLocal);
      let currentUrl = assertSafeScrapeUrl(flags.url || positional[0] || '', allowLocal);
      const format = String(flags.format || 'text').toLowerCase();
      const maxChars = Math.max(200, Math.min(64000, Number(flags['max-chars'] ?? 8000)));
      const timeoutMs = Number(flags.timeout ?? 15000);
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
          const resolvedNext = new URL(loc, currentUrl).href;
          currentUrl = assertSafeScrapeUrl(resolvedNext, allowLocal);
          continue;
        }
        break;
      }
      const rawText = await res.text();
      if (format === 'json') {
        try { return { ok: res.ok, status: res.status, url: currentUrl, data: JSON.parse(rawText) }; } catch {}
      }
      if (format === 'links') {
        const links = [...rawText.matchAll(/href=["'](https?:\/\/[^"'#\s>]+)["']/gi)].map(m => m[1]);
        return { ok: res.ok, status: res.status, url: currentUrl, links: [...new Set(links)].slice(0, 100) };
      }
      const clean = format === 'html'
        ? rawText
        : rawText
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
      return {
        ok: res.ok,
        status: res.status,
        url: currentUrl,
        format,
        length: clean.length,
        content: clean.slice(0, maxChars),
        truncated: clean.length > maxChars
      };
    }

    default:
      throw Error(`Unknown wincli command: ${rawCmd}. Run 'node wincli.mjs help' to list all ${TOOL_CATALOG.length} tools.`);
  }
}