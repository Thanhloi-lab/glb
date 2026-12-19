---
name: mcp-hq-triage
description: Rapidly access, monitor, pinpoint, investigate, and fix any issue across Computer MCP servers (NODE-PRIMARY/Local MCP 1, NODE-PEER-2/Local MCP 2, NODE-PEER-3/Local MCP 3), Tailscale/diBridge mesh, agent connections, workspaces, file claims, local ports/processes, browser/virtual screens, background jobs, hardware/ADB, and HQ dashboard using the native mcp-hq CLI and layered diagnostic playbooks.
---

# mcp-hq-triage

Ultra-fast, structured access and root-cause investigation playbook for **any** issue across the Computer MCP ecosystem (`NODE-PRIMARY` / `@Local MCP`, `NODE-PEER-2` / `@Local MCP 2`, `NODE-PEER-3` / `@Local MCP 3`), active agent harnesses (`DSH`, `Antigravity`, `Codex`, `Bionic`), workspaces, local services, and host devices.

## 1. Zero-Guesswork 1-Call Triage Entry (Always Start Here)

Never blind-grep `.agents/remote-audit.jsonl` or read giant log files first. Run a single `batch_action` that sweeps live fleet status, recent issues, 10-perspective audit, active file claims, and known error signatures in parallel:

```json
{
  "workspace": "mcp",
  "dsh_exec_chain": [
    { "executable": "mcp-hq", "args": ["status", "--refresh", "--text"], "workspace": "mcp" },
    { "executable": "mcp-hq", "args": ["issues", "--since", "30m", "--text"], "workspace": "mcp" },
    { "executable": "mcp-hq", "args": ["audit", "--text"], "workspace": "mcp" }
  ],
  "shared_progress": { "action": "digest" },
  "fix_ledger": { "action": "search", "query": "<error keyword or symptom>", "limit": 5 }
}
```

- If the live HQ API (`http://127.0.0.1:8788`) is unreachable or timed out, re-run with `--offline` to read local disk state (`workspaces.json`, `dibridge.json`, `hq-state/`, and redacted audit logs) directly.
- Use `--fail-on-issue` in verification gates: exit code `0` = clean, exit code `2` = active issue or audit failure.

## 2. Symptom-to-Command Fast-Lookup Matrix

Pick the matching row to jump straight to the root cause in **1 tool call**:

| Symptom / System Issue | Immediate 1-Call Investigation Command | Primary Source / Endpoint to Inspect |
| :--- | :--- | :--- |
| **Server / Peer `OFFLINE` or high RTT** | `mcp-hq status --refresh --text` + `mcp-hq locate <NODE-PRIMARY\|NODE-PEER-2\|NODE-PEER-3>` | Peer `GET /` (primary `bridge.mjs` health), `GET /hq/workspace-meta`, `.agents/dibridge.json` |
| **Red connector / `ALLOW WAIT` / frozen tab** | `mcp-hq conn <projectOrAgent> --prompt` + `mcp-hq windows --text` | `GET /api/hq/overview`, `POST /api/hq/windows/action`, Chrome CDP / Win32 UIA window list |
| **Tool or script error (`exit 1` / timeout)** | `mcp-hq logs <projectCode> --since 1h --errors-only --tool <tool> --text` | Redacted `.agents/remote-audit.jsonl`, `fix_ledger(action="search")`, failing script stderr |
| **`CLAIM_CONFLICT` / multi-agent lock** | `shared_progress(action="digest")` | Active `activeClaims[]` owner/TTL; coordinate or `shared_progress(action="release")` if stale |
| **`ERR_CONNECTION_REFUSED` / local port down** | `dsh_exec node -e "require('net').createConnection(<port>,'127.0.0.1')..."` + `daemon_exec(action="list")` | Target local server (e.g. `:8788` HQ, `:8795` VietMath, `:8688` AnatomyForge), `watchdog(action="events")` |
| **`Path denied` / `missingOnDisk` / wrong repo** | `mcp-hq projects --missing --text` + `mcp-hq locate <nameOrPath>` | `.agents/workspaces.json`, `jailedPath()` in `bridge.mjs`, `SYS-PC (Unassigned)` fallback |
| **Background job hung or crashed** | `native_job_status` / `job_list` / `daemon_exec(action="status")` | Job exitCode, bounded stdout/stderr tail, process tree via `native_job_cancel` |
| **Wrong harness tag (`Antigravity`/`Codex`/`Bionic`/`DSH`)** | `mcp-hq conn --harness <name> --text` | `hq-controller.mjs` harness classifier + live session metadata |
| **Dashboard archive / card / duplicate drift** | `mcp-hq projects --archived --text` + `mcp-hq audit --text` | `hq-controller.mjs` (`readDirLastActivityMs`, 14d threshold, `UNLINKED_PC_PROJECT`), `public/hq-dashboard.js` |
| **GPU thermal / RAM / CPU / Android `adb` error** | `mesh_dispatch(action="telemetry")` + `dsh_exec adb devices -l` | `watchdog(action="check_now")`, peer node GPU/RAM telemetry, host `PATH` for `adb` |
| **Secret leak warning / `redact.mjs` collision** | `mcp-hq audit --text` + `mcp-hq search <keyword> --text` | `hq-controller.mjs` (`SECRET_VALUE_PATTERNS`), `redact.mjs` token rules |

## 3. Complete `mcp-hq` CLI Command & Flag Reference

Invoke via `dsh_exec` (`executable: "mcp-hq"` or `"hq-cli"`, `workspace: "mcp"`):

- `status` (`overview`): Fleet online/RTT status, active workspaces, live/issue connection counts, harness totals, and window counts.
- `issues` (`triage`): Ranked list of server offline alerts, connection errors, `ALLOW WAIT` windows, missing-on-disk workspaces, and recent tool failures.
- `search <query>` (`find`): Single-pass search across servers, projects, connections, windows, and logs.
- `locate <target>`: Pinpoint any project (`P01-ALPHA`, `SYS-PC`, folder name), server (`NODE-PRIMARY`, `NODE-PEER-2`, `NODE-PEER-3`), or browser/OS window.
- `conn [filter]` (`diagnose`): Inspect active/past connectors and multi-hop server relays. Pass `--prompt` to generate a copy-ready external-agent diagnostic brief.
- `logs [project]`: Cross-account redacted audit logs (supports `all`, `SYS-PC`, or `Pxx-CODE`).
- `projects`: Full registry with chronological code names, disk existence, `daysInactive`, and `>14d` archive status.
- `windows`: All tracked Chrome/Edge tabs, Win32 windows, virtual-screen placement, and `ALLOW WAIT` flags.
- `audit`: 10-perspective security, redaction, mesh parity, topology integrity, window safety, and status accuracy check.

**Key Flags**:
- Output format: `--text` (compact scannable), `--json` (default structured), `--md`, `--jsonl`, `--prompt`, `--compact`
- Filters: `--project <code>`, `--node <NODE-PRIMARY|NODE-PEER-2|NODE-PEER-3>`, `--harness <dsh|antigravity|codex|bionic>`, `--tool <name>`, `--since <15m|2h|24h|7d>`, `--q <text>`, `--errors-only`, `--active-only`, `--archived`, `--missing`, `--limit <1..2000>`
- Transport & gating: `--refresh` (bypass cold peer cache), `--offline` (direct disk mode), `--timeout <ms>`, `--fail-on-issue` (exit `2` on any issue/fail), `--url <base>` (loopback-only unless `--allow-remote`)

## 4. Layered Deep-Dive Playbooks

### Layer A — MCP Server, HQ API & Stale In-Memory Process Detection
1. **Check live API vs disk**: If a fix exists on disk (`hq-controller.mjs`, `bridge.mjs`, `gui-server.mjs`, `public/hq-dashboard.js`) and unit tests pass, yet `mcp-hq status --refresh --text` still reports old behavior (e.g., `NODE-PEER-3 OFFLINE` or old archive counts), the running Node process is serving **pre-restart code in memory**.
2. **Key HTTP endpoints** (loopback `http://127.0.0.1:8788`):
   - `GET /api/hq/overview?refresh=1` — full topology snapshot, servers, projects, windows.
   - `GET /api/hq/logs?project=<code|all>&limit=200&q=<term>` — redacted cross-account logs.
   - `GET /api/hq/evaluate?project=<code>` — automated health/error evaluation for one project.
   - `POST /api/hq/windows/action` — focus, move to virtual screen, or inspect a window.
3. **Bridge health check**: `bridge.mjs` answers its primary online JSON check on **`GET /`** (not `/health`), and serves peer workspace timestamps on `GET /hq/workspace-meta` (loopback or authenticated `x-dibridge-media-hop: 1`).

### Layer B — 3-Node Tailscale / diBridge Mesh (`NODE-PRIMARY`, `NODE-PEER-2`, `NODE-PEER-3`)
1. Run `mcp-hq status --refresh --text` to see per-node RTT and active workspace.
2. Run `mesh_dispatch(action="telemetry")` to inspect live CPU/RAM/GPU and peer reachability across the mesh.
3. For cross-node peer issues, verify `.agents/dibridge.json` exists and check whether the peer's `bridge.mjs` is listening on its configured Tailscale IP/port.
4. When checking if code is out of sync across nodes, compare file hashes/behavior on `NODE-PRIMARY`, `NODE-PEER-2`, and `NODE-PEER-3` before debugging node-specific symptoms.

### Layer C — Connections, Browser Tabs & Virtual Screen
1. Run `mcp-hq windows --text` to list all detected Gemini/browser tabs, Win32 windows, virtual screen count, and `allowWait` flags.
2. Run `mcp-hq conn <projectCode> --prompt` to get the exact cloud agent ID, harness (`DSH`/`Antigravity`/`Codex`/`Bionic`), server hops, traffic bytes, and failing tool calls in one block.
3. If `allowWait > 0`, locate the exact window title from `mcp-hq windows --text` before taking action.

### Layer D — Local Ports, Services, Workspaces & Claims
1. **Fast port/process probe without PowerShell quoting bugs**: Always prefer `dsh_exec` with `node -e` (using `net.createConnection` / `fetch`) over fragile PowerShell one-liners when checking whether local services (`:8788`, `:8795`, `:8688`, etc.) are listening.
2. **Managed daemons & watchdogs**: Check `daemon_exec(action="list")` and `watchdog(action="events")` / `watchdog(action="check_now")` before manually restarting a service.
3. **File claims**: If `CLAIM_CONFLICT` appears in `mcp-hq issues`, run `shared_progress(action="digest")` to see which session holds the file and whether its TTL is active before touching the file.
4. **Missing or misrouted workspaces**: Run `mcp-hq projects --missing --text`; remember that host/system calls without a mapped project workspace land under **`SYS-PC` (`Unassigned`)**.

### Layer E — Hardware, GPU & Android ADB
1. Use `mesh_dispatch(action="telemetry")` for instant GPU/VRAM/RAM/CPU health across PCs.
2. For `adb` failures (`exit 1`), verify `adb devices -l` and check whether `adb.exe` is in the host `PATH` or platform-tools directory, and verify USB/wireless debugging authorization.

## 5. Minimal-Diff Fix, Verification & Sync Loop

1. **Check prior fixes first**: Search `fix_ledger(action="search", query="...")` so you never re-debug a solved signature.
2. **Fix the root cause**: Apply minimal, surgical edits (never mask errors or disable guards).
3. **Verify with targeted tests + CLI gate**:
   - Run `node --test tests/hq-cli.test.mjs tests/hq-dashboard.test.mjs tests/gui-server.test.mjs` (or the affected project's test suite).
   - Re-run `mcp-hq issues --since 15m --text` and `mcp-hq audit --fail-on-issue --text`.
4. **Record & mirror**:
   - Record non-trivial verified fixes in `fix_ledger(action="record")` so future agents resolve them instantly.
   - When modifying Computer MCP core files on `NODE-PRIMARY`, mirror to `ComputerMCP-Portable/` and sync verified updates to `NODE-PEER-2` and `NODE-PEER-3`.

## 6. Critical Gotchas

- **Loopback security guard**: Never pass a non-loopback `--url` to `mcp-hq` unless explicitly authorized with `--allow-remote`.
- **Stale live process vs disk**: Unit tests verify disk code; live `mcp-hq status` queries the running server process (`:8788`). Flag when a restart is required for on-disk fixes to activate.
- **Historical vs active errors**: Always pass `--since 15m` or `--since 30m` when triaging live issues; `remote-audit.jsonl` retains resolved historical errors that should not be confused with active failures.
- **Primary bridge health endpoint**: Always probe `GET /` on `bridge.mjs` first (do not assume `/health` is the sole online check).
- **Archive accuracy**: Never judge project activity from `.agents/remote-audit.jsonl` file `mtime`—background sweeps touch audit files on dormant projects (`readDirLastActivityMs` explicitly ignores `.agents`, `.git`, `node_modules`, and `.mcp*`).
