#!/usr/bin/env python3
"""
win-hq-window-ctrl.py — Non-Intrusive Win32 Window & Virtual Screen Controller + Cua-Style UIA Background Allow Clicker
Provides:
  1. list-windows      : Enumerates physical displays, live agent/browser/IDE windows, parked virtual-screen windows,
                         and local cua-driver availability.
  2. move-to-virtual   : Teleports a live HWND to Screen 2 (DISPLAY2) or the Non-Activating Virtual Off-Viewport
                         Autonomous Stage (-3200, 60) with SWP_NOACTIVATE so continuous Allow-clicking runs autonomously
                         without stealing focus, cursor, or primary-screen space.
  3. bring-to-main     : Instantly recalls a virtual/parked HWND back to the Primary Screen work area and focuses it.
  4. locate-window     : Brings any HWND to the foreground on its current or primary monitor.
  5. uia-click-allow   : Cua-Driver-inspired Windows UI Automation (IUIAutomation InvokePattern) background Allow/Approve
                         button clicker that actuates native/Electron controls without moving the physical mouse cursor.
"""

import argparse
import ctypes
import ctypes.wintypes as wt
import json
import os
import shutil
import subprocess
import sys
import time

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32

SW_SHOWNORMAL = 1
SW_RESTORE = 9
SW_SHOWNOACTIVATE = 4
SW_SHOW = 5
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_SHOWWINDOW = 0x0040
HWND_TOPMOST = -1
HWND_NOTOPMOST = -2
FLASHW_ALL = 3
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATE_DIR = os.path.join(BASE_DIR, ".agents", "hq-state")
PARKED_JSON = os.path.join(STATE_DIR, "parked-windows.json")

AGENT_EXE_ALLOWLIST = {
    "chrome.exe",
    "msedge.exe",
    "brave.exe",
    "code.exe",
    "cursor.exe",
    "antigravity.exe",
    "agy.exe",
    "codex.exe",
    "claude.exe",
    "openclaw.exe",
    "openclawtray.exe",
    "windowsterminal.exe",
    "powershell.exe",
    "pwsh.exe",
}

AGENT_TITLE_KEYWORDS = (
    "gemini",
    "google ai",
    "claude",
    "codex",
    "antigravity",
    "cursor",
    "visual studio code",
    "openclaw",
    "computer mcp",
    "local mcp",
    "swarm",
    "notebooklm",
)


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", ctypes.c_long),
        ("top", ctypes.c_long),
        ("right", ctypes.c_long),
        ("bottom", ctypes.c_long),
    ]


class MONITORINFOEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.DWORD),
        ("rcMonitor", RECT),
        ("rcWork", RECT),
        ("dwFlags", wt.DWORD),
        ("szDevice", ctypes.c_wchar * 32),
    ]


class FLASHWINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.UINT),
        ("hwnd", wt.HWND),
        ("dwFlags", wt.DWORD),
        ("uCount", wt.UINT),
        ("dwTimeout", wt.DWORD),
    ]


def load_parked():
    try:
        if os.path.isfile(PARKED_JSON):
            with open(PARKED_JSON, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
    except Exception:
        pass
    return {}


def save_parked(data):
    os.makedirs(STATE_DIR, exist_ok=True)
    tmp = PARKED_JSON + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, PARKED_JSON)


def list_monitors():
    monitors = []
    MONITORENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_int, wt.HMONITOR, wt.HDC, ctypes.POINTER(RECT), wt.LPARAM)

    def _cb(hmon, hdc, lprect, lparam):
        info = MONITORINFOEXW()
        info.cbSize = ctypes.sizeof(MONITORINFOEXW)
        if user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
            r = info.rcWork
            rm = info.rcMonitor
            monitors.append({
                "device": info.szDevice,
                "primary": bool(info.dwFlags & 1),
                "x": int(r.left),
                "y": int(r.top),
                "width": int(r.right - r.left),
                "height": int(r.bottom - r.top),
                "monLeft": int(rm.left),
                "monTop": int(rm.top),
                "monRight": int(rm.right),
                "monBottom": int(rm.bottom),
            })
        return 1

    user32.EnumDisplayMonitors(0, 0, MONITORENUMPROC(_cb), 0)
    monitors.sort(key=lambda m: (not m["primary"], m["x"]))
    return monitors


def get_process_exe_name(pid):
    hproc = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, int(pid))
    if not hproc:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(1024)
        sz = wt.DWORD(1024)
        if kernel32.QueryFullProcessImageNameW(hproc, 0, buf, ctypes.byref(sz)):
            return os.path.basename(buf.value)
    except Exception:
        pass
    finally:
        kernel32.CloseHandle(hproc)
    return ""


def get_window_title(hwnd):
    length = user32.GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buf = ctypes.create_unicode_buffer(length + 2)
    user32.GetWindowTextW(hwnd, buf, length + 1)
    return buf.value.strip()


def classify_placement(rect_dict, monitors, is_minimized, parked_entry):
    if parked_entry and parked_entry.get("virtualActive"):
        mode = parked_entry.get("mode") or "virtual_offscreen"
        if rect_dict["x"] <= -1800:
            return "virtual_offscreen"
        for m in monitors:
            if not m["primary"]:
                cx = rect_dict["x"] + max(1, rect_dict["width"] // 2)
                cy = rect_dict["y"] + max(1, rect_dict["height"] // 2)
                if m["monLeft"] <= cx <= m["monRight"] and m["monTop"] <= cy <= m["monBottom"]:
                    return "second_screen"
        if mode == "virtual_offscreen" and rect_dict["x"] <= -1500:
            return "virtual_offscreen"
    if is_minimized:
        return "minimized"
    if rect_dict["x"] <= -1800 or rect_dict["y"] <= -1800:
        return "virtual_offscreen"
    cx = rect_dict["x"] + max(1, rect_dict["width"] // 2)
    cy = rect_dict["y"] + max(1, rect_dict["height"] // 2)
    for m in monitors:
        if m["monLeft"] <= cx <= m["monRight"] and m["monTop"] <= cy <= m["monBottom"]:
            return "main_screen" if m["primary"] else "second_screen"
    return "virtual_offscreen" if rect_dict["x"] < -800 else "main_screen"


def probe_cua_driver():
    cua_bin = shutil.which("cua-driver") or shutil.which("cua")
    return {
        "cuaCliInstalled": bool(cua_bin),
        "cuaBinaryPath": cua_bin or None,
        "builtInWindowsUiaDriver": True,
        "chromiumIsolatedWorldCdpDriver": True,
        "win32CreateDesktopSandbox": True,
        "summary": (
            "Hybrid Autonomous Driver Active: Built-in Win32 CreateDesktopW + Chrome MV3/CDP Trusted Input "
            "(solves Cua Driver PostMessage background_unavailable on Chromium) + Windows UIA InvokePattern Background Clicker"
            + (f" + cua-driver CLI ({cua_bin})" if cua_bin else " (optional @trycua/cua-driver CLI ready to plug in)")
        ),
    }


def enumerate_agent_windows():
    monitors = list_monitors()
    parked = load_parked()
    windows = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(ctypes.c_bool, wt.HWND, wt.LPARAM)
    fg_hwnd = int(user32.GetForegroundWindow() or 0)

    def _cb(hwnd, lparam):
        h_int = int(hwnd)
        key = str(h_int)
        is_vis = bool(user32.IsWindowVisible(hwnd))
        if not is_vis and key not in parked:
            return True
        title = get_window_title(hwnd)
        if not title or title in ("Program Manager", "Windows Input Experience", "MSCTFIME UI", "Default IME"):
            return True
        rc = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rc))
        w = int(rc.right - rc.left)
        h = int(rc.bottom - rc.top)
        if w < 120 or h < 80:
            if not user32.IsIconic(hwnd) and key not in parked:
                return True
        pid = wt.DWORD(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        exe = get_process_exe_name(pid.value)
        exe_low = exe.lower()
        title_low = title.lower()
        is_agent_exe = exe_low in AGENT_EXE_ALLOWLIST
        has_kw = any(k in title_low for k in AGENT_TITLE_KEYWORDS)
        if not (is_agent_exe or has_kw or key in parked):
            return True
        is_min = bool(user32.IsIconic(hwnd))
        is_max = bool(user32.IsZoomed(hwnd))
        rect_dict = {"x": int(rc.left), "y": int(rc.top), "width": w, "height": h}
        p_entry = parked.get(key)
        placement = classify_placement(rect_dict, monitors, is_min, p_entry)
        cx = rect_dict["x"] + max(1, w // 2)
        cy = rect_dict["y"] + max(1, h // 2)
        monitor_label = "Virtual Off-Screen" if placement == "virtual_offscreen" else "Screen 1 (Primary)"
        for idx_m, m in enumerate(monitors, start=1):
            if m["monLeft"] <= cx <= m["monRight"] and m["monTop"] <= cy <= m["monBottom"]:
                monitor_label = f"Screen {idx_m} ({'Primary' if m['primary'] else 'Secondary'})"
                break
        is_self_dashboard = "computer mcp headquarter" in title_low or "127.0.0.1:8788" in title_low
        needs_allow_hint = any(tok in title_low for tok in ("approval", "allow", "confirm", "permission"))
        windows.append({
            "hwnd": h_int,
            "pid": int(pid.value),
            "exe": exe,
            "title": title,
            "rect": rect_dict,
            "placement": placement,
            "monitorLabel": monitor_label,
            "isForeground": h_int == fg_hwnd,
            "isMaximized": is_max,
            "isMinimized": is_min,
            "isSelfDashboard": is_self_dashboard,
            "isAgentRelevant": bool(has_kw or exe_low in ("antigravity.exe", "cursor.exe", "claude.exe", "codex.exe", "openclaw.exe")),
            "needsAllowHint": needs_allow_hint,
            "parkedAt": p_entry.get("parkedAt") if p_entry else None,
        })
        return True

    user32.EnumWindows(WNDENUMPROC(_cb), 0)
    alive_keys = {str(w["hwnd"]) for w in windows}
    stale = [k for k in list(parked.keys()) if k not in alive_keys and not user32.IsWindow(int(k))]
    if stale:
        for k in stale:
            parked.pop(k, None)
        save_parked(parked)

    windows.sort(key=lambda w: (not w["isAgentRelevant"], w["placement"] == "main_screen" and not w["isForeground"], w["title"].lower()))
    return {
        "ok": True,
        "monitors": monitors,
        "hasSecondMonitor": any(not m["primary"] for m in monitors),
        "cuaDriver": probe_cua_driver(),
        "windows": windows,
    }


def move_window_to_virtual(hwnd: int, prefer_second_screen: bool = True):
    if not user32.IsWindow(hwnd):
        return {"ok": False, "error": f"Window HWND {hwnd} no longer exists"}
    monitors = list_monitors()
    secondary = [m for m in monitors if not m["primary"]]
    rc = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rc))
    orig_w = max(960, min(1440, int(rc.right - rc.left)))
    orig_h = max(700, min(920, int(rc.bottom - rc.top)))

    parked = load_parked()
    key = str(hwnd)
    prev = parked.get(key, {})
    if int(rc.left) > -1500 and not user32.IsIconic(hwnd):
        origin_rect = {"x": int(rc.left), "y": int(rc.top), "width": int(rc.right - rc.left), "height": int(rc.bottom - rc.top)}
    else:
        origin_rect = prev.get("originRect") or {"x": 100, "y": 60, "width": 1280, "height": 840}

    was_maximized = bool(user32.IsZoomed(hwnd))
    if user32.IsIconic(hwnd) or was_maximized:
        # Un-maximize / un-minimize without stealing focus so SetWindowPos moves reliably on Win11
        user32.ShowWindow(hwnd, SW_SHOWNOACTIVATE)

    if prefer_second_screen and secondary:
        mon = secondary[0]
        tx = int(mon["x"] + 20)
        ty = int(mon["y"] + 20)
        tw = min(orig_w, max(720, int(mon["width"] - 40)))
        th = min(orig_h, max(560, int(mon["height"] - 40)))
        mode = "second_screen"
    else:
        # Virtual Off-Viewport Autonomous Stage: keeps window un-minimized & compositor active without occupying main screen
        tx = -3200
        ty = 60
        tw = orig_w
        th = orig_h
        mode = "virtual_offscreen"

    user32.SetWindowPos(hwnd, 0, tx, ty, tw, th, SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW)
    parked[key] = {
        "hwnd": hwnd,
        "title": get_window_title(hwnd),
        "originRect": origin_rect,
        "wasMaximized": was_maximized,
        "virtualActive": True,
        "mode": mode,
        "parkedAt": int(time.time() * 1000),
    }
    save_parked(parked)
    return {
        "ok": True,
        "hwnd": hwnd,
        "placement": mode,
        "targetRect": {"x": tx, "y": ty, "width": tw, "height": th},
        "title": parked[key]["title"],
    }


def bring_window_to_main(hwnd: int, focus: bool = True):
    if not user32.IsWindow(hwnd):
        return {"ok": False, "error": f"Window HWND {hwnd} no longer exists"}
    monitors = list_monitors()
    primary = next((m for m in monitors if m["primary"]), monitors[0] if monitors else {"x": 0, "y": 0, "width": 1920, "height": 1040})
    parked = load_parked()
    key = str(hwnd)
    entry = parked.pop(key, None)
    save_parked(parked)

    orig = (entry or {}).get("originRect") or {}
    tw = max(860, min(int(primary["width"] - 40), int(orig.get("width") or 1280)))
    th = max(620, min(int(primary["height"] - 40), int(orig.get("height") or 840)))
    tx = int(orig.get("x", primary["x"] + max(20, (primary["width"] - tw) // 2)))
    ty = int(orig.get("y", primary["y"] + max(20, (primary["height"] - th) // 2)))
    if tx < primary["x"] - 100 or tx > primary["x"] + primary["width"] - 120:
        tx = int(primary["x"] + max(24, (primary["width"] - tw) // 2))
    if ty < primary["y"] - 40 or ty > primary["y"] + primary["height"] - 100:
        ty = int(primary["y"] + max(24, (primary["height"] - th) // 2))

    user32.ShowWindow(hwnd, SW_RESTORE)
    flags = SWP_SHOWWINDOW | (0 if focus else (SWP_NOACTIVATE | SWP_NOZORDER))
    user32.SetWindowPos(hwnd, 0, tx, ty, tw, th, flags)
    if focus:
        user32.SetForegroundWindow(hwnd)
    return {
        "ok": True,
        "hwnd": hwnd,
        "placement": "main_screen",
        "focused": bool(focus),
        "targetRect": {"x": tx, "y": ty, "width": tw, "height": th},
        "title": get_window_title(hwnd),
    }


def locate_window(hwnd: int, flash: bool = True):
    if not user32.IsWindow(hwnd):
        return {"ok": False, "error": f"Window HWND {hwnd} no longer exists"}
    rc = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rc))
    if int(rc.left) <= -1500:
        res = bring_window_to_main(hwnd, focus=True)
    else:
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        # Reliable Win11 bring-to-front even when invoked from background service
        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        res = {"ok": True, "hwnd": hwnd, "title": get_window_title(hwnd), "focused": True}
    if flash:
        fw = FLASHWINFO(
            cbSize=ctypes.sizeof(FLASHWINFO),
            hwnd=hwnd,
            dwFlags=FLASHW_ALL,
            uCount=4,
            dwTimeout=140,
        )
        user32.FlashWindowEx(ctypes.byref(fw))
        res["flashed"] = True
    return res


def uia_background_click_allow(target_hwnd: int = 0):
    """
    Cua-Driver-style background Windows UI Automation actuation:
    Walks UIA Button controls inside target agent window(s) and triggers InvokePattern.Invoke()
    for explicit Allow / Always allow / Approve buttons WITHOUT moving the physical cursor or stealing focus.
    """
    ps_script = f"""
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$clicked = @()
$targetHwnd = [int64]{int(target_hwnd)}
$condBtn = New-Object System.Windows.Automation.PropertyCondition(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::Button
)
$roots = @()
if ($targetHwnd -gt 0) {{
  try {{
    $el = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$targetHwnd)
    if ($el) {{ $roots += $el }}
  }} catch {{}}
}} else {{
  $children = [System.Windows.Automation.AutomationElement]::RootElement.FindAll(
    [System.Windows.Automation.TreeScope]::Children,
    [System.Windows.Automation.Condition]::TrueCondition
  )
  foreach ($c in $children) {{
    $nm = [string]$c.Current.Name
    if ($nm -match '(?i)(Computer MCP Headquarter|127\\.0\\.0\\.1:8788)') {{ continue }}
    if ($nm -match '(?i)(Gemini|Claude|Codex|Antigravity|Cursor|Computer MCP|Visual Studio Code|OpenClaw)') {{
      $roots += $c
    }}
  }}
}}
foreach ($r in $roots) {{
  if ($clicked.Count -ge 6) {{ break }}
  try {{
    $btns = $r.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condBtn)
    foreach ($b in $btns) {{
      if ($clicked.Count -ge 6) {{ break }}
      $bName = ([string]$b.Current.Name).Trim()
      if ($bName -match '^(?i)(Allow|Always allow|Allow once|Allow tool|Approve|Run tool)$') {{
        $inv = $null
        if ($b.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$inv)) {{
          $inv.Invoke()
          $clicked += @{{ window = [string]$r.Current.Name; button = $bName; hwnd = [int64]$r.Current.NativeWindowHandle }}
        }}
      }}
    }}
  }} catch {{}}
}}
@{{ ok = $true; clickedCount = $clicked.Count; clicked = $clicked }} | ConvertTo-Json -Compress -Depth 4
"""
    try:
        out = subprocess.check_output(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            text=True,
            creationflags=0x08000000,
            timeout=8,
        )
        return json.loads(out.strip() or '{"ok":true,"clickedCount":0,"clicked":[]}')
    except Exception as exc:
        return {"ok": False, "clickedCount": 0, "clicked": [], "error": str(exc)}


def main():
    parser = argparse.ArgumentParser(description="Computer MCP HQ Win32 & UIA Window/Virtual-Screen Controller")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list-windows")

    p_mv = sub.add_parser("move-to-virtual")
    p_mv.add_argument("--hwnd", type=int, required=True)
    p_mv.add_argument("--offscreen-only", action="store_true")

    p_bm = sub.add_parser("bring-to-main")
    p_bm.add_argument("--hwnd", type=int, required=True)
    p_bm.add_argument("--no-focus", action="store_true")

    p_loc = sub.add_parser("locate-window")
    p_loc.add_argument("--hwnd", type=int, required=True)
    p_loc.add_argument("--no-flash", action="store_true")

    p_fl = sub.add_parser("flash-window")
    p_fl.add_argument("--hwnd", type=int, required=True)

    p_uia = sub.add_parser("uia-click-allow")
    p_uia.add_argument("--hwnd", type=int, default=0)

    args = parser.parse_args()
    if args.cmd == "list-windows":
        res = enumerate_agent_windows()
    elif args.cmd == "move-to-virtual":
        res = move_window_to_virtual(args.hwnd, prefer_second_screen=not args.offscreen_only)
    elif args.cmd == "bring-to-main":
        res = bring_window_to_main(args.hwnd, focus=not args.no_focus)
    elif args.cmd == "locate-window":
        res = locate_window(args.hwnd, flash=not args.no_flash)
    elif args.cmd == "flash-window":
        res = locate_window(args.hwnd, flash=True)
    elif args.cmd == "uia-click-allow":
        res = uia_background_click_allow(args.hwnd)
    else:
        res = {"ok": False, "error": f"Unknown command {args.cmd}"}

    sys.stdout.write(json.dumps(res) + "\n")


if __name__ == "__main__":
    main()
