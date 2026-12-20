# Gemini Local Bridge (GLB) — Modular Architecture (`ARCHITECTURE.md`)

Single-dependency (`@modelcontextprotocol/sdk`) local MCP bridge connecting **Gemini Web** (`gemini.google.com`) and local coding agents to your Windows/Docker workspace with strict path-jail security, token-efficient MCP tool profiles, inline 3D/image inspection, Windows control, and pluggable subagent harnesses.

## 1. Directory Structure

```text
glb/
├── bridge.mjs                     # MCP HTTP/SSE Composition Root & profile-aware tool router
├── gui-server.mjs                 # HQ Dashboard HTTP server Composition Root (:8788)
├── launcher.mjs                   # Cross-platform supervisor + Cloudflare/Tailscale/ngrok tunnel
├── GeminiBridge.exe               # Native Windows system-tray supervisor app (cmd/win-app/Program.cs)
├── Setup-GeminiBridge.bat         # 1-click Windows installer (scripts/setup-new-pc.ps1)
├── src/
│   ├── bridge/
│   │   ├── bridge-schemas.mjs     # MCP tool schemas & Gemini Cloud schema normalizer
│   │   ├── tool-hygiene.mjs       # Argument healing, actionable schema errors, repeat-tool reminder (3/5/8), spill locators
│   │   ├── batch-speedups.mjs     # Core/cloud_fast schema slimmers & parallel search/exec helpers
│   │   ├── exec-lifecycle.mjs     # Shared background job settlement & sequential exec tail runner
│   │   ├── handlers/              # Domain tool handlers split cleanly from callCore:
│   │   │   ├── fs-handlers.mjs          # list_dir, read_file, read_files, write_file, workspaces
│   │   │   ├── ide-handlers.mjs         # code_search/def/outline, check_syntax, git_ops, snapshots, verify_artifact
│   │   │   ├── exec-handlers.mjs        # dsh_exec, dsh_ptc, native_job_*, dsh_task_*
│   │   │   ├── batch-handler.mjs        # batch_action super-batching orchestrator
│   │   │   ├── subagent-handlers.mjs    # subagent_exec, harness_skills
│   │   │   ├── media-vision-handlers.mjs# media_vision (OCR, contact sheets, mounts, sorting)
│   │   │   └── memory-task-handlers.mjs # workspace_bootstrap, memory_record, task_plan/checkpoint/follow_up/scheduler
│   │   ├── bridge-fs.mjs          # Path jail, realpath cache, secret-file guards
│   │   ├── bridge-bootstrap.mjs   # 1-call workspace bootstrap (auto-injects bounded .agents/HARNESS_PROFILE.md)
│   │   ├── bridge-media.mjs       # Media preview/compression, Range streaming, mobile studio gallery
│   │   ├── bridge-autopilot.mjs   # Cloud Gemini auto-pilot wakeup & durable delivery queue (.agents/autopilot-queue.json)
│   │   ├── bridge-studios.mjs     # MCP resource catalog, media annotation persistence, /vendor/ serving
│   │   ├── bridge-dsh-fallback.mjs# Native fallback when DSH harness is absent
│   │   └── bridge-mcp-v2.mjs      # MCP protocol negotiation & structured output metadata
│   ├── gui/                       # Modular HQ Dashboard HTTP route handlers:
│   │   ├── routes-workspaces.mjs  # /api/workspaces, /api/media-mounts, Docker /api/fs-dirs, /api/browse-folder
│   │   ├── routes-media.mjs       # /api/media streaming, /vendor/three-studio.bundle.js, autopilot upload/annotate
│   │   ├── routes-windows.mjs     # /api/hq/overview, /api/hq/logs, /api/hq/gallery, /api/hq/windows/action
│   │   └── routes-runtime.mjs     # /api/plan, /api/approvals, /api/autopilot/{nudge,complete,queue}, /api/snapshots, /api/settings, /api/restart, /api/audit
│   ├── ide/                       # XERJ search/AST, syntax check, git snapshots, daemon, worktrees, pluggable subagents
│   ├── eval/                      # Vision Engine v2 (vision-worker.py, vision_ocr_views.py), visual-eval, visual-gate, perf
│   ├── memory/                    # Project memory, PDCA, task-pack, fix-ledger, session-history-query, harness-profile, token-economizer, ambient-delta
│   ├── mesh/                      # Switchyard router, external LLM providers, HQ controller, gemini-decision, long-task scheduler
│   ├── platform/                  # Hardened DockerShell, docker-readiness, wincli-sysadmin
│   ├── infra/                     # local-telemetry (local GPU admission queue + CPU/RAM/GPU probe), dsh-power, funnel-probe, mcp-icon
│   └── security/                  # Owner approval, DPAPI vault, egress-proxy, http-guard, redact
├── public/                        # Vietnamese HQ Dashboard (:8788)
│   ├── index.html                 # Dashboard shell loading /js/app-main.js (ES modules)
│   ├── hq-dashboard.css           # Dashboard styles
│   └── js/                        # Modular ES frontend (api-client, tab-home-approvals, tab-projects-docker, tab-logs-tasks, tab-settings-gallery, app-main)
├── chrome-extension/              # Chrome MV3 Auto-Pilot, @Local MCP Auto-Tag & inline Image/3D Viewer
│   ├── src/                       # 9 feature source modules (00-core-state.js .. 08-cloud-saver-bootstrap.js)
│   ├── content.js                 # Built by `npm run build:ext` (scripts/build-extension.mjs, 0 npm deps)
│   ├── background.js              # Service worker, dead-tab recovery, on-demand vendor injection
│   ├── popup.html / popup.js      # Vietnamese extension popup UI
│   └── vendor/three-studio.bundle.js  # Single source of truth for Three.js 3D GLB viewer (shared with gui-server & bridge)
├── cmd/                           # Native apps: cmd/win-app (C# GeminiBridge.exe) & cmd/runner (Go)
├── scripts/                       # doctor, smoke, reflect-harness, build-extension, build-win-app, setup-new-pc, sandbox-image builder
├── skills/                        # Local MCP skill library (smart-planner, local-workspace, sdd-swarm, etc.)
└── tests/                         # `node --test` verification suites
```

## 2. MCP Tool Profiles (`BRIDGE_TOOL_PROFILE`)

To keep Gemini Cloud system-prompt token overhead low on every turn while retaining full power when needed:

- **`core` (default, `BRIDGE_TOOL_PROFILE=core` or `?profile=core`):** Advertises 21 core tools (~22.5 KB / ~5,636 tokens/turn — **54.5% smaller** than the legacy 34-tool catalog), including full `batch_action` (core slim schema), `read_file`/`read_files`/`write_file`/`list_dir`, `code_search`/`check_syntax`/`git_ops`, `dsh_exec` (Windows & local CLI), `subagent_exec` + `harness_skills`, `media_vision`, `verify_artifact`, `memory_record`, `workspace_bootstrap`, `task_plan`, and `task_checkpoint`.
- **`full` (`BRIDGE_TOOL_PROFILE=full` or `?profile=full`):** Exposes all remaining extended tools (`dsh_ptc`, `task_scheduler`, `task_follow_up`, `activity_stream`, `code_def`, `file_outline`, `read_symbol`, `snapshot_manager`, and full `batch_action` sub-schemas).
- **Additional profiles:** `?profile=cloud_fast`, `?profile=code_mode`, `?profile=freehand`, `?profile=ide`.

## 3. Protected Core Capabilities

1. **Subagent & Coding Harnesses:** `subagent_exec` + `harness_skills` + Switchyard Router supporting `auto`, `opencode`, `codex`, `claude`, `antigravity`, `dsh`, `nvidia`, `external`, and `custom`.
2. **Inline Images, OCR & 3D `.glb` Inspection:** `media_vision` + `vision-engine.mjs` + `gemini-decision.mjs` + single-source `chrome-extension/vendor/three-studio.bundle.js` served at `/vendor/three-studio.bundle.js` for both Chrome Extension and HQ Dashboard / Mobile Gallery.
3. **Windows Control & Native Tray App:** `wincli.mjs`, `src/platform/wincli-sysadmin.mjs`, `win-hq-window-ctrl.py`, `win-virtual-sandbox.py`, `/api/hq/windows/action`, and `GeminiBridge.exe` (`cmd/win-app/Program.cs`).
4. **Vietnamese HQ Dashboard & Docker Drive Browser:** Modular ES UI in `public/js/` with `/api/fs-dirs` Windows/Docker drive picker.

## 4. Pragmatic Harness Layer (Phases 1–3)

1. **Boundary Hygiene (`src/bridge/tool-hygiene.mjs`):** Automatically heals string-encoded scalars/arrays/enums/objects from web models prior to schema validation, emits field-specific `"Invalid arguments: ..."` hints, appends non-blocking `_loopHygiene` reminders on consecutive identical calls at thresholds `3 / 5 / 8`, and enriches offloaded spill payloads (`.agents/cache/payloads/`) with `spillId`, `spillPath`, `totalBytes`, `totalLines`, and `nextSlice`.
2. **Two-Way Coordination (`src/bridge/bridge-autopilot.mjs`, `src/memory/session-history-query.mjs`):** Persists Auto-Pilot nudges to `.agents/autopilot-queue.json` with `deliveryId` deduplication and `queued -> claimed -> completed | expired` lifecycle (`/api/autopilot/nudge`, `/api/autopilot/ack`, `/api/autopilot/complete`, `/api/autopilot/queue`), and exposes read-only `memory_record({ action: "history_query" })` for token-bounded inspection of recent failures, fix lessons, and shared progress.
3. **Project Harness Profile & Reflection (`src/memory/harness-profile.mjs`, `scripts/reflect-harness.mjs`):** Auto-injects bounded per-workspace rules from `.agents/HARNESS_PROFILE.md` (`<= 1500` chars) during `workspace_bootstrap`, and provides `npm run reflect:harness` to mine invariant vs. domain pitfalls from `.agents/remote-audit.jsonl` + `.agents/fix-ledger.jsonl`.
