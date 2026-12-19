# Computer MCP — Clean Project Architecture (`ARCHITECTURE.md`)

Synchronized across **`NODE-PRIMARY` (`@Local MCP`)** and **`NODE-PEER-2` (`@Local MCP 2`)** with **Jev Notary Ed25519** cryptographic gate enforcement.

## 1. Directory Taxonomy

```text
Computer MCP/
├── [Root Core Runtime]          # Boot entrypoints, MCP HTTP/SSE bridge, IDE/DSH/OS drivers, & Jev gate (~85 files)
├── benchmarks/                  # Cloud Gemini vs. Antigravity FluxLedger benchmark suite & telemetry
├── chrome-extension/            # Gemini Auto-Pilot & inline studio media Chrome MV3 extension
├── Gemini-AutoPilot-Chrome-Plugin/ # Packaged Chrome extension mirror for diBridge distribution
├── cmd/                         # Go native supervisor source (`cmd/runner` -> `ComputerMCP.exe`) & CLI shims
├── docs/                        # Architecture catalog (`FILE_ROLES_AND_STRUCTURE.md`), guides & `docs/audits/`
├── launchers/                   # Windows `.bat` / `.cmd` launchers & autostart watchdogs
├── logs/                        # Rotating supervisor, autostart, and studio logs
├── phone-mcp/                   # Synchronized Android MCP mirrors (`s22-mcp/`, `note-mcp/`)
├── projects/                    # Self-contained sibling labs & preserved deliverables (`design_vault/`, `deliverables/`, `games/`, `gba_*`, `SciForge/`, `upgrades/`)
├── public/                      # Web dashboard UI, mobile `/studio-view` gallery, and Three.js vendor bundles
├── qwen_studio_models/          # Local Qwen-Image 2.1 LoRA / UNet / ControlNet model cache
├── qwen_studio_outputs/         # Canonical Qwen Portrait Studio gallery outputs & atomic index (`root_variants/` preserved)
├── gemini_cloud_images/         # Inbound Cloud Gemini media cache served by `bridge-media.mjs`
├── studio_outputs/              # General studio upload & thumbnail workspace cache
├── releases/                    # Signed Android `.apk` packages, extension `.zip` bundles, standalone `.exe` tools & `.crt`
├── renders/                     # Categorized verification screenshots (`verification/`), `media_showcase/`, `smartcomic_*`, `viking_renders/`
├── sandbox-image/               # Docker sandbox container `Dockerfile` and `image-lock.json`
├── scripts/                     # Portable `.zip` builder, Three.js bundler, diBridge builder, smoke harnesses & sync CLIs
├── skills/                      # Synchronized 32-skill `SKILL.md` library (`local-workspace`, `ponytail`, `visual-eval`, `dual-harness-sync`, etc.)
├── studio/                      # Self-contained AI creative studios (`studio/qwen/`, `studio/minimax/`, `studio/photomanip-engine/`, `studio/namiko/`)
└── tests/                       # Unified `node --test` verification suite (`57` suites on NODE-PRIMARY / `45` on NODE-PEER-2)
```

## 2. Core Root Runtime Domains

1. **Boot, Supervision & Cross-Node Sync**: `ComputerMCP.exe`, `start.ps1`, `launcher.mjs`, `mcp-autostart-daemon.mjs`, `watchdog.mjs`, `dibridge.mjs`, `package.json`.
2. **Security, Vault & Cryptographic Gate**: `jev-gate.mjs` (tamper-protected Ed25519 + RFC 8785 JCS + live SHA-256 gate), `approval.mjs`, `owner-gate.mjs`, `dpapi-vault.mjs`, `redact.mjs`.
3. **MCP Bridge, Schemas & Media**: `bridge.mjs`, `bridge-schemas.mjs`, `bridge-fs.mjs`, `bridge-media.mjs`, `bridge-mcp-v2.mjs`, `gui-server.mjs`, `mcp-icon.mjs`, `three-studio-engine.js`, `gemini_autopilot.js`.
4. **IDE, AST/XERJ & Subagent Runtime**: `ide-tools.mjs`, `ide-daemon.mjs` (warm Python/Blender kernels + PTY pool), `ide-subagents.mjs`, `ide-code-graph.mjs`, `ide-skylos.mjs`, `ide-syntax.mjs`, `ide-git-snapshots.mjs`, `xerj-provider.mjs`, `search-subprocess.mjs`, `archify.mjs`, `py-kernel-worker.py`.
5. **DeepSeek Harness (DSH) & Docker Sandbox**: `dsh.mjs`, `dsh-power.mjs` (`vm-fast` TypeScript PTC + isolated Cordis worker), `computer-mcp-cordis-plugin.mjs`, `harness.mjs`, `harness-entry.mjs`, `harness-discovery.mjs`, `harness-working-directory.mjs`, `acp-entry.mjs`, `workspace-fs.mjs`, `dependencies.mjs`, `docker-shell.mjs`, `docker-readiness.mjs`, `*.cordis.yml`.
6. **Orchestration, Speed Stack, Memory & QA**: `ambient-delta.mjs` (`0.60 ms` `ReadDirectoryChangesW` fast-path), `shared-progress.mjs`, `token-economizer.mjs`, `memory.mjs`, `task-pack.mjs`, `fix-ledger.mjs`, `idempotency-journal.mjs`, `event-loop-monitor.mjs`, `engagement-metrics.mjs`, `long-task-scheduler.mjs`, `mesh-scheduler.mjs`, `worktree-sandbox.mjs`, `visual-eval.mjs`, `perf.mjs`, `perf-tool.mjs`, `personaloop*.mjs`, `self-test.mjs`.
7. **Windows & Android Automation Drivers**: `wincli.mjs`, `wincli-sysadmin.mjs`, `androidcli.mjs`, `androidcli-apk.mjs`, `androidcli-mdns.mjs`, `phone_gamer_engine.py`, `qwen_studio_proxy_8288.mjs`.

See `docs/FILE_ROLES_AND_STRUCTURE.md` for the complete file-by-file role catalog and ghost/orphan cleanup ledger.
