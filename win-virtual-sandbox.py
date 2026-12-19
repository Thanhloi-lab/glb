#!/usr/bin/env python3
"""
win-virtual-sandbox.py — Hardened Zero-Screen-Intrusion Win32 Virtual Desktop & Second-Screen Chrome Sandbox Spawner
Supports 3 placement modes for Cloud Gemini Multi-Agent Orchestration (Carbon + Parallel Hydrogen):
  1. hidden_desktop : Spawns isolated Chrome inside WinSta0\\ComputerMCP_Sandbox (CreateDesktopW) —
                      0 visible windows, 0 taskbar icons, 0 focus stealing, full 60Hz visibilityState='visible'.
  2. second_screen  : Places and 2x2-tiles agent windows on secondary monitor (\\\\.\\DISPLAY2) with SWP_NOACTIVATE,
                      falling back automatically to hidden_desktop when only 1 display is connected.
  3. setup_login    : Opens the sandbox profile visibly on WinSta0\\Default for 1-time Google/Gemini sign-in.
"""

import argparse
import ctypes
import ctypes.wintypes as wt
import json
import os
import re
import subprocess
import time
import urllib.request

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32

GENERIC_ALL = 0x10000000
STARTF_USESHOWWINDOW = 0x00000001
STARTF_USEPOSITION = 0x00000004
STARTF_USESIZE = 0x00000002
SW_SHOWNOACTIVATE = 4
SW_SHOWNORMAL = 1
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010

SAFE_DESKTOP_RE = re.compile(r"^[A-Za-z0-9_-]{1,48}$")


class RECT(ctypes.Structure):
    _fields_ = [("left", ctypes.c_long), ("top", ctypes.c_long), ("right", ctypes.c_long), ("bottom", ctypes.c_long)]


class MONITORINFOEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("rcMonitor", RECT),
        ("rcWork", RECT),
        ("dwFlags", wt.DWORD),
        ("szDevice", ctypes.c_wchar * 32),
    ]


class STARTUPINFOW(ctypes.Structure):
    _fields_ = [
        ("cb", wt.DWORD),
        ("lpReserved", wt.LPWSTR),
        ("lpDesktop", wt.LPWSTR),
        ("lpTitle", wt.LPWSTR),
        ("dwX", wt.DWORD),
        ("dwY", wt.DWORD),
        ("dwXSize", wt.DWORD),
        ("dwYSize", wt.DWORD),
        ("dwXCountChars", wt.DWORD),
        ("dwYCountChars", wt.DWORD),
        ("dwFillAttribute", wt.DWORD),
        ("dwFlags", wt.DWORD),
        ("wShowWindow", wt.WORD),
        ("cbReserved2", wt.WORD),
        ("lpReserved2", ctypes.POINTER(wt.BYTE)),
        ("hStdInput", wt.HANDLE),
        ("hStdOutput", wt.HANDLE),
        ("hStdError", wt.HANDLE),
    ]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("hProcess", wt.HANDLE),
        ("hThread", wt.HANDLE),
        ("dwProcessId", wt.DWORD),
        ("dwThreadId", wt.DWORD),
    ]


def validate_cdp_port(port: int) -> int:
    p = int(port)
    if p < 1024 or p > 65535:
        raise ValueError(f"Invalid CDP port {p} (must be 1024..65535)")
    return p


def validate_desktop_name(name: str) -> str:
    clean = (name or "").strip()
    if not SAFE_DESKTOP_RE.match(clean):
        raise ValueError(f"Unsafe Win32 desktop name: {name!r}")
    return clean


def validate_start_url(raw_url: str) -> str:
    u = (raw_url or "").strip()
    if not u or any(ch in u for ch in ('"', "\r", "\n", "\x00")):
        raise ValueError("start_url contains forbidden quote or control characters")
    low = u.lower()
    if not (
        low.startswith("https://")
        or low.startswith("http://127.0.0.1:")
        or low.startswith("http://localhost:")
        or low == "about:blank"
        or low.startswith("data:text/html,")
    ):
        raise ValueError(f"Blocked unsafe start_url scheme: {u}")
    return u


def quote_win32_arg(val: str) -> str:
    if any(ch in val for ch in ('"', "\r", "\n", "\x00")):
        raise ValueError(f"Forbidden quote/control character in Win32 argument: {val!r}")
    return f'"{val}"'


def list_monitors():
    monitors = []
    MONITORENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_int, wt.HMONITOR, wt.HDC, ctypes.POINTER(RECT), wt.LPARAM)

    def _cb(hmon, hdc, lprect, lparam):
        info = MONITORINFOEXW()
        info.cbSize = ctypes.sizeof(MONITORINFOEXW)
        if user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
            r = info.rcWork
            monitors.append({
                "device": info.szDevice,
                "primary": bool(info.dwFlags & 1),
                "x": int(r.left),
                "y": int(r.top),
                "width": int(r.right - r.left),
                "height": int(r.bottom - r.top),
            })
        return 1

    user32.EnumDisplayMonitors(0, 0, MONITORENUMPROC(_cb), 0)
    monitors.sort(key=lambda m: (not m["primary"], m["x"]))
    return monitors


def find_chrome_exe():
    candidates = [
        os.environ.get("CHROME_BIN", ""),
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
        r"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    raise FileNotFoundError("Chrome/Edge executable not found on this Windows machine.")


def stop_sandbox_chrome(cdp_port: int):
    cdp_port = validate_cdp_port(cdp_port)
    ps = f"""
$killed = @()
$procs = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' or Name = 'msedge.exe'" -ErrorAction SilentlyContinue
foreach ($p in $procs) {{
  if ($p.CommandLine -and $p.CommandLine.Contains('--remote-debugging-port={cdp_port}')) {{
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    $killed += [int]$p.ProcessId
  }}
}}
@{{ ok = $true; killedPids = $killed }} | ConvertTo-Json -Compress
"""
    out = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", ps], text=True, creationflags=0x08000000)
    return json.loads(out.strip() or '{"ok":true,"killedPids":[]}')


def launch_sandbox(args):
    cdp_port = validate_cdp_port(args.cdp_port)
    desktop_name = validate_desktop_name(args.desktop_name)
    safe_url = validate_start_url(args.start_url)
    chrome_exe = find_chrome_exe()
    abs_prof = os.path.abspath(args.profile_dir)
    os.makedirs(abs_prof, exist_ok=True)

    monitors = list_monitors()
    secondary = [m for m in monitors if not m["primary"]]

    requested_mode = args.mode
    effective_mode = requested_mode
    fallback_reason = None

    if requested_mode == "second_screen" and not secondary:
        effective_mode = "hidden_desktop"
        fallback_reason = "No secondary monitor detected; fell back cleanly to silent Win32 virtual desktop."

    si = STARTUPINFOW()
    si.cb = ctypes.sizeof(STARTUPINFOW)

    pos_flags = []
    hdesk = None
    if effective_mode == "hidden_desktop":
        hdesk = user32.CreateDesktopW(desktop_name, None, None, 0, GENERIC_ALL, None)
        if not hdesk:
            raise RuntimeError(f"CreateDesktopW({desktop_name}) failed with WinError {ctypes.GetLastError()}")
        si.lpDesktop = f"WinSta0\\{desktop_name}"
        pos_flags = ["--window-position=40,40", "--window-size=1360,880"]
    elif effective_mode == "second_screen":
        mon = secondary[0]
        si.lpDesktop = "WinSta0\\Default"
        si.dwFlags = STARTF_USESHOWWINDOW | STARTF_USEPOSITION | STARTF_USESIZE
        si.wShowWindow = SW_SHOWNOACTIVATE
        si.dwX = mon["x"] + 16
        si.dwY = mon["y"] + 16
        si.dwXSize = min(1360, max(800, mon["width"] - 32))
        si.dwYSize = min(880, max(600, mon["height"] - 32))
        pos_flags = [f"--window-position={si.dwX},{si.dwY}", f"--window-size={si.dwXSize},{si.dwYSize}"]
    else:
        si.lpDesktop = "WinSta0\\Default"
        si.dwFlags = STARTF_USESHOWWINDOW
        si.wShowWindow = SW_SHOWNORMAL
        pos_flags = ["--window-position=100,60", "--window-size=1280,860"]

    cmd_parts = [
        quote_win32_arg(chrome_exe),
        f"--user-data-dir={quote_win32_arg(abs_prof)}",
        f"--remote-debugging-port={cdp_port}",
        "--remote-debugging-address=127.0.0.1",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-sync",
        "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,PageFreeze,DisableLoadExtensionCommandLineSwitch",
    ]
    if args.extension_dir and os.path.isdir(args.extension_dir):
        cmd_parts.append(f"--load-extension={quote_win32_arg(os.path.abspath(args.extension_dir))}")
    cmd_parts.extend(pos_flags)
    cmd_parts.append(quote_win32_arg(safe_url))

    cmd_str = " ".join(cmd_parts)
    pi = PROCESS_INFORMATION()
    ok = kernel32.CreateProcessW(
        None,
        ctypes.create_unicode_buffer(cmd_str),
        None,
        None,
        False,
        0,
        None,
        None,
        ctypes.byref(si),
        ctypes.byref(pi),
    )
    if not ok:
        err_code = ctypes.GetLastError()
        if hdesk:
            user32.CloseDesktop(hdesk)
        raise RuntimeError(f"CreateProcessW failed with WinError {err_code}")

    pid = int(pi.dwProcessId)
    if hdesk:
        deadline = time.time() + 6.0
        while time.time() < deadline:
            exit_code = wt.DWORD()
            if kernel32.GetExitCodeProcess(pi.hProcess, ctypes.byref(exit_code)) and exit_code.value != 259:
                break
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/version", timeout=0.4) as r:
                    if r.status == 200:
                        break
            except Exception:
                time.sleep(0.15)
        user32.CloseDesktop(hdesk)

    kernel32.CloseHandle(pi.hProcess)
    kernel32.CloseHandle(pi.hThread)

    return {
        "ok": True,
        "pid": pid,
        "chromeExe": chrome_exe,
        "requestedMode": requested_mode,
        "effectiveMode": effective_mode,
        "desktop": f"WinSta0\\{desktop_name}" if effective_mode == "hidden_desktop" else "WinSta0\\Default",
        "fallbackReason": fallback_reason,
        "cdpPort": cdp_port,
        "profileDir": abs_prof,
        "monitors": monitors,
    }


def tile_second_screen(cdp_port: int):
    cdp_port = validate_cdp_port(cdp_port)
    monitors = list_monitors()
    secondary = [m for m in monitors if not m["primary"]]
    if not secondary:
        return {"ok": False, "reason": "no_secondary_monitor", "monitors": monitors}
    mon = secondary[0]

    ps = f"""
$pids = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' or Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
  Where-Object {{ $_.CommandLine -and $_.CommandLine.Contains('--remote-debugging-port={cdp_port}') }} |
  ForEach-Object {{ [int]$_.ProcessId }})
@{{ pids = $pids }} | ConvertTo-Json -Compress
"""
    raw = subprocess.check_output(["powershell.exe", "-NoProfile", "-Command", ps], text=True, creationflags=0x08000000)
    pid_set = set(json.loads(raw.strip() or '{"pids":[]}').get("pids") or [])
    if not pid_set:
        return {"ok": False, "reason": "sandbox_pid_not_found"}

    hwnds = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_int, wt.HWND, wt.LPARAM)

    def _enum_cb(hwnd, lparam):
        if user32.IsWindowVisible(hwnd):
            wpid = wt.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
            if int(wpid.value) in pid_set:
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    hwnds.append(int(hwnd))
        return 1

    user32.EnumWindows(WNDENUMPROC(_enum_cb), 0)
    if not hwnds:
        return {"ok": True, "tiledCount": 0, "monitor": mon}

    cols = 2 if len(hwnds) > 1 else 1
    rows = 2 if len(hwnds) > 2 else 1
    cell_w = max(400, mon["width"] // cols)
    cell_h = max(360, mon["height"] // rows)

    for idx, h in enumerate(hwnds[:4]):
        c = idx % cols
        r = idx // cols
        x = mon["x"] + c * cell_w
        y = mon["y"] + r * cell_h
        user32.SetWindowPos(wt.HWND(h), 0, x, y, cell_w, cell_h, SWP_NOZORDER | SWP_NOACTIVATE)

    return {"ok": True, "tiledCount": min(4, len(hwnds)), "monitor": mon}


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("displays")

    p_launch = sub.add_parser("launch")
    p_launch.add_argument("--mode", choices=["hidden_desktop", "second_screen", "setup_login"], default="hidden_desktop")
    p_launch.add_argument("--desktop-name", default="ComputerMCP_Sandbox")
    p_launch.add_argument("--cdp-port", type=int, default=9333)
    p_launch.add_argument("--profile-dir", required=True)
    p_launch.add_argument("--extension-dir", default="")
    p_launch.add_argument("--start-url", default="https://gemini.google.com/app")

    p_stop = sub.add_parser("stop")
    p_stop.add_argument("--cdp-port", type=int, default=9333)

    p_tile = sub.add_parser("tile-second-screen")
    p_tile.add_argument("--cdp-port", type=int, default=9333)

    args = ap.parse_args()
    if args.cmd == "displays":
        print(json.dumps({"ok": True, "monitors": list_monitors()}))
    elif args.cmd == "launch":
        print(json.dumps(launch_sandbox(args)))
    elif args.cmd == "stop":
        print(json.dumps(stop_sandbox_chrome(args.cdp_port)))
    elif args.cmd == "tile-second-screen":
        print(json.dumps(tile_second_screen(args.cdp_port)))


if __name__ == "__main__":
    main()
