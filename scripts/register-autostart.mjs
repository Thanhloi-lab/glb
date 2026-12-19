#!/usr/bin/env node
/**
 * register-autostart.mjs — Transparent Windows Task Scheduler Setup for MCP Services
 * Registers standard Windows Scheduled Tasks for logon startup and network-change refresh.
 */

import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = fs.existsSync(path.join(__dirname, 'mcp-autostart-daemon.mjs'))
  ? __dirname
  : path.resolve(__dirname, '..');
const AGENTS_DIR = path.join(PROJECT_ROOT, '.agents');
const DAEMON_SCRIPT = path.join(PROJECT_ROOT, 'mcp-autostart-daemon.mjs');
const HIDDEN_VBS = path.join(AGENTS_DIR, 'run-autostart-hidden.vbs');
const WSH_EXE = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
const DAEMON_PORT = Number(process.env.MCP_AUTOSTART_PORT || 18799);

fs.mkdirSync(AGENTS_DIR, { recursive: true });

function ensureHiddenLauncherVbs(nodeExe) {
  const vbs = [
    'Option Explicit',
    'Dim shell, args, i, cmd',
    'Set shell = CreateObject("WScript.Shell")',
    `cmd = """${nodeExe.replace(/"/g, '""')}"" ""${DAEMON_SCRIPT.replace(/"/g, '""')}"""`,
    'For i = 0 To WScript.Arguments.Count - 1',
    '  cmd = cmd & " """ & Replace(WScript.Arguments(i), """", """""") & """"',
    'Next',
    'shell.CurrentDirectory = "' + PROJECT_ROOT.replace(/"/g, '""') + '"',
    'shell.Run cmd, 0, False'
  ].join('\r\n') + '\r\n';
  fs.writeFileSync(HIDDEN_VBS, vbs, 'utf8');
  return HIDDEN_VBS;
}

function checkIsElevated() {
  try {
    execFileSync('net.exe', ['session'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

function xmlEscape(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildStartupTaskXml({ userId, isElevated, nodeExe }) {
  const runLevel = isElevated ? 'HighestAvailable' : 'LeastPrivilege';
  const bootTrigger = isElevated ? `
    <BootTrigger>
      <Enabled>true</Enabled>
      <Delay>PT10S</Delay>
    </BootTrigger>` : '';

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Starts local MCP development server and health monitor at device startup and user sign-in.</Description>
  </RegistrationInfo>
  <Triggers>${bootTrigger}
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>${xmlEscape(userId)}</UserId>
      <Delay>PT5S</Delay>
    </LogonTrigger>
    <TimeTrigger>
      <Repetition>
        <Interval>PT5M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
      <StartBoundary>2026-01-01T00:00:00</StartBoundary>
      <Enabled>true</Enabled>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xmlEscape(userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>${runLevel}</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT2M</ExecutionTimeLimit>
    <Priority>6</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(WSH_EXE)}</Command>
      <Arguments>//B //NoLogo "${xmlEscape(HIDDEN_VBS)}" --once --event startup-or-heartbeat</Arguments>
      <WorkingDirectory>${xmlEscape(PROJECT_ROOT)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
}

function buildWifiTaskXml({ userId, isElevated, nodeExe }) {
  const runLevel = isElevated ? 'HighestAvailable' : 'LeastPrivilege';
  const queryList = '<QueryList><Query Id="0" Path="Microsoft-Windows-NetworkProfile/Operational"><Select Path="Microsoft-Windows-NetworkProfile/Operational">*[System[(EventID=10000)]]</Select></Query></QueryList>';

  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>Refreshes MCP tunnel and wireless ADB connection when Wi-Fi connects.</Description>
  </RegistrationInfo>
  <Triggers>
    <EventTrigger>
      <Enabled>true</Enabled>
      <Subscription>${xmlEscape(queryList)}</Subscription>
      <Delay>PT3S</Delay>
    </EventTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${xmlEscape(userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>${runLevel}</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>Queue</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT2M</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${xmlEscape(WSH_EXE)}</Command>
      <Arguments>//B //NoLogo "${xmlEscape(HIDDEN_VBS)}" --once --event wifi-connected</Arguments>
      <WorkingDirectory>${xmlEscape(PROJECT_ROOT)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>`;
}

function registerXmlTask(taskName, xmlString) {
  const xmlPath = path.join(AGENTS_DIR, `${taskName}.xml`);
  const bom = Buffer.from([0xff, 0xfe]);
  const body = Buffer.from(xmlString, 'utf16le');
  fs.writeFileSync(xmlPath, Buffer.concat([bom, body]));
  try {
    const out = execFileSync('schtasks.exe', ['/Create', '/TN', taskName, '/XML', xmlPath, '/F'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 12000
    });
    return { ok: true, taskName, output: out.trim() };
  } catch (err) {
    return { ok: false, taskName, error: String(err.stderr || err.stdout || err.message).trim() };
  }
}

function queryTaskStatus(taskName) {
  try {
    const out = execFileSync('schtasks.exe', ['/Query', '/TN', taskName, '/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 6000
    });
    return { exists: true, raw: out.trim() };
  } catch {
    return { exists: false };
  }
}

function registerHkcuRunEntry(vbsPath) {
  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  const valueName = 'ComputerMCP_AutoStart';
  const cmdValue = `"${WSH_EXE}" //B //NoLogo "${vbsPath}" --daemon`;
  try {
    execFileSync('reg.exe', ['add', regKey, '/v', valueName, '/t', 'REG_SZ', '/d', cmdValue, '/f'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 6000
    });
    const verifyOut = execFileSync('reg.exe', ['query', regKey, '/v', valueName], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    });
    return { ok: true, key: regKey, valueName, command: cmdValue, verified: verifyOut.includes(valueName) };
  } catch (err) {
    return { ok: false, key: regKey, valueName, error: String(err.stderr || err.stdout || err.message).trim() };
  }
}

function postDaemonReconcile(timeoutMs = 8000) {
  return new Promise((resolve) => {
    const body = Buffer.from(JSON.stringify({ event: 'register-autostart' }), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port: DAEMON_PORT,
      path: '/reconcile',
      method: 'POST',
      timeout: timeoutMs,
      headers: { 'Content-Type': 'application/json', 'Content-Length': body.length }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve({ ok: res.statusCode === 200, status: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          resolve({ ok: false });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    req.on('error', () => resolve({ ok: false }));
    req.write(body);
    req.end();
  });
}

function fetchDaemonStatus(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${DAEMON_PORT}/status`, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try {
          resolve({ ok: res.statusCode === 200, status: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          resolve({ ok: false });
        }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false }); });
    req.on('error', () => resolve({ ok: false }));
  });
}

async function main() {
  const isElevated = checkIsElevated();
  const whoami = execFileSync('whoami.exe', [], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim();
  const nodeExe = process.execPath;
  ensureHiddenLauncherVbs(nodeExe);

  const logonTask = registerXmlTask('ComputerMCP_AutoStart_Logon', buildStartupTaskXml({
    userId: whoami,
    isElevated,
    nodeExe
  }));

  const wifiTask = registerXmlTask('ComputerMCP_AutoStart_WiFi', buildWifiTaskXml({
    userId: whoami,
    isElevated,
    nodeExe
  }));

  const hkcuRun = registerHkcuRunEntry(HIDDEN_VBS);

  let live = await fetchDaemonStatus(2000);
  if (!live.ok) {
    const child = spawn(nodeExe, [DAEMON_SCRIPT, '--daemon'], {
      cwd: PROJECT_ROOT,
      detached: true,
      windowsHide: true,
      stdio: 'ignore'
    });
    child.unref();
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 600));
      live = await fetchDaemonStatus(2500);
      if (live.ok) break;
    }
  } else {
    const rec = await postDaemonReconcile(15000);
    if (rec.ok && rec.status) {
      live = rec;
    } else {
      const refreshed = await fetchDaemonStatus(3000);
      if (refreshed.ok) live = refreshed;
    }
  }

  if (live.ok && live.status) {
    try {
      fs.writeFileSync(path.join(AGENTS_DIR, 'autostart-status.json'), JSON.stringify(live.status, null, 2), 'utf8');
    } catch {}
  }

  const persistenceOk = Boolean((logonTask.ok && wifiTask.ok) || hkcuRun.ok);
  const report = {
    ok: Boolean(persistenceOk && live.ok),
    hostname: os.hostname(),
    user: whoami,
    isElevated,
    persistenceMode: (logonTask.ok && wifiTask.ok) ? 'scheduled_tasks_and_hkcu_run' : (hkcuRun.ok ? 'hkcu_run_and_daemon_watchdog' : 'none'),
    scheduledTasks: {
      startupTask: { ...logonTask, query: queryTaskStatus('ComputerMCP_AutoStart_Logon') },
      wifiEventTask: { ...wifiTask, query: queryTaskStatus('ComputerMCP_AutoStart_WiFi') }
    },
    hkcuRun,
    daemonLive: live.ok,
    daemonStatus: live.status || null
  };

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err.message }));
  process.exit(1);
});
