---
name: cloud-swarm-sandbox
description: "Silent Win32 Virtual Desktop (WinSta0\\ComputerMCP_Sandbox via CreateDesktopW) and specialized Second-Screen Chrome sandbox for running 1 Carbon Architect window + parallel Hydrogen Executor windows simultaneously without keeping Gemini visible on screen."
---
# Silent Virtual Desktop & Second-Screen Cloud Swarm Sandbox (`v1.0`)

Eliminates foreground browser occlusion and screen clutter when orchestrating multiple Cloud Gemini Web agents (**Carbon** Planner/Verifier + parallel **Hydrogen** Executors).

## 1. Three Placement Modes (`executable: "swarm-sandbox"`)

1. **`hidden_desktop` (Default — 100% Invisible Kernel Virtual Desktop)**:
   - Spawns an isolated Chrome instance inside `WinSta0\ComputerMCP_Sandbox` via Win32 `CreateDesktopW` with `--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,PageFreeze`.
   - **Zero windows on your screen, zero taskbar icons, zero focus stealing**, while every agent runs in its **own top-level window** with native `document.visibilityState === "visible"` and full 60Hz layout.
   - Start pool: `dsh_exec({ executable: "swarm-sandbox", args: ["ensure-pool", "--mode", "hidden_desktop", "--workers", "2"], workspace: "mcp" })`
2. **`second_screen` (Specialized Secondary Monitor `\\.\DISPLAY2` Grid)**:
   - Tiles Carbon + Hydrogen windows into a `2x2` grid on Monitor 2 (`SWP_NOACTIVATE` — zero focus stealing from Monitor 1), automatically falling back to `hidden_desktop` if Monitor 2 is unplugged.
   - Switch: `args: ["switch-mode", "--mode", "second_screen", "--workers", "3"]`
3. **`setup_login` (One-Time Google Sign-In)**:
   - Opens `.agents/chrome-swarm-profile` visibly on `WinSta0\Default` so the user signs into Google once, then switch back to `hidden_desktop` — login cookies persist across restarts.

## 2. Live Mission Control UI & CLI Inspection

- **Web Studio**: `http://127.0.0.1:8788/swarm-sandbox` (live 4-window CDP CCTV stream from inside the hidden desktop, remote click/type pass-through, 1-click mode switcher, and parallel Carbon->Hydrogen launcher).
- **CLI Commands (`executable: "swarm-sandbox"`)**:
  - `["status"]` — Inspect mode, monitors, CDP health, and slot states (`architect`, `worker-1..3`).
  - `["screenshot", "--slot", "worker-1", "--out", "renders/swarm_worker1.jpg"]` — Capture live viewport from inside the hidden desktop.
  - `["rpc", "--slot", "worker-1", "--action", "dispatch_prompt", "--tier", "hydrogen", "--prompt", "..."]` — Select model tier, attach `@Local MCP`, and dispatch prompt silently.
  - `["stop"]` — Terminate only the sandbox Chrome process tree.
