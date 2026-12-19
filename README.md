<p align="center">
  <img src="./assets/logo/gemini-local-bridge-horizontal.svg" alt="Gemini Local Bridge (GLB)" width="100%">
</p>

# Gemini Local Bridge (GLB)

> **A forkable MCP framework skeleton** connecting Cloud Gemini (`gemini.google.com`) and local AI IDEs to your workspaces — with built-in Docker isolation, `cloudflared` HTTPS, an HQ dashboard, and pluggable coding harnesses.

**MIT Licensed · Single runtime npm dependency (`@modelcontextprotocol/sdk`) · Windows, macOS & Linux**

---

## Quick Start: 4 Steps to Connect Gemini

### Step 1 — Run GLB

**Option A — Docker (Recommended, Zero Host Installs)**
Includes Node 22, Python 3, `git`, `ripgrep`, and **Cloudflare `cloudflared`** (`amd64` / `arm64`) inside a non-root container. Starts a live public `https://*.trycloudflare.com` endpoint automatically with no account needed.

```bash
git clone https://github.com/drfox2025/glb.git
cd glb
docker compose up -d --build glb
```

- Pass `TUNNEL_PROVIDER=local` in `docker-compose.yml` (or `-e TUNNEL_PROVIDER=local`) for loopback-only mode without a public tunnel.
- Build with `--build-arg INSTALL_CLOUDFLARED=0` if you want to skip bundling `cloudflared`.

**Option B — Local Node.js 20+**
Docker is optional (falls back to Host-Lite mode if Docker isn't running). For public HTTPS outside Docker, install either **Cloudflare `cloudflared`** (`winget install Cloudflare.cloudflared` / `brew install cloudflared`) or **Tailscale** with **Funnel** enabled.

```bash
npm install
npm run doctor      # check Node, SDK, Docker, tunnels & harnesses
npm run quickstart  # start bridge (:8787) + HQ dashboard (:8788) and open browser
```

One-click launchers: `Start-Gemini-Local-Bridge.bat` (Windows) · `Start-Gemini-Local-Bridge.command` (macOS) · `./start.sh` (Linux).

**Option C — Local AI IDEs Only (No Tunnel Needed)**
Auto-register GLB in installed IDEs (Claude Desktop, Cursor, Windsurf, VS Code, Antigravity, Codex):

```bash
npm run setup:ides
```

---

### Step 2 — Get the Connector URL

1. Open the HQ Dashboard at **`http://127.0.0.1:8788`** (or check container logs with `docker compose logs -f glb` — note that secrets are redacted in logs).
2. Under **Cloud connector setup**, click **`Copy Complete URL`** (or the **`🔗 Copy MCP URL`** button in the top bar).
   - It looks like: `https://<your-tunnel-domain>/mcp/<YOUR_256_BIT_SECRET>`
   - If your client separates URL and token, use **Option 2: Base URL + Password** (`Copy Base URL` + `Show` / `Copy Secret`).
3. Keep this URL private — anyone with the full URL can reach your connected workspace.

---

### Step 3 — Add It to Gemini Web

1. Open **`gemini.google.com`** and add a new Custom MCP Connector (for example, named **`Local MCP`** or **`GLB`**).
2. Paste your copied `https://<your-tunnel-domain>/mcp/<YOUR_256_BIT_SECRET>` URL (no trailing slash).
3. Tag it in any chat:
   - `@Local MCP list the files in my workspace and summarize WELCOME.md`
   - `@Local MCP run the tests and explain any failures`

*(Optional)* Load the unpacked **`chrome-extension/`** folder in `chrome://extensions` (Developer mode) for inline image/video/3D media cards and Auto-Pilot wakeups when long background jobs finish.

---

### Step 4 — Using Gemini: Chat Mode vs Task Mode

GLB supports both quick conversational turns and long autonomous builds. Switch execution mode anytime inside the HQ Dashboard (**`One-Shot`**, **`Task Mode`**, or **`Interactive`**) or via `.env` (`BRIDGE_EXECUTION_MODE`).

| Mode | Best For | How It Behaves | Example Prompt |
| :--- | :--- | :--- | :--- |
| **Chat Mode** (`One-Shot` / `Interactive`) | Quick Q&A, reading files, code review, small single-file edits, running a fast command | Runs each tool call directly and returns results in the current turn | `@Local MCP explain how launcher.mjs picks the HTTPS tunnel provider` |
| **Task Mode** (`Task Mode`) | Multi-file features, refactors, build-test-fix loops, and long-running jobs (`>30s`) | Tracks a **`Task plan`** checklist, auto-backgrounds slow commands (`>28s`) with live log polling, and writes checkpoint handoffs so long work survives context compaction | `@Local MCP add input validation to src/server.mjs, write unit tests, run npm test until green, and summarize the diff` |

---

## Managing the HQ Dashboard (`http://127.0.0.1:8788`)

The **`Gemini Local Bridge (GLB) HQ`** dashboard is your local control panel for workspaces, runtime controls, logs, and credentials:

- **Cloud connector setup:** Copy your live MCP URL (`Copy Complete URL`), switch to `Base URL + Password`, or rotate keys under **`🔐 Credentials`** / **`Generate 24/7 Key`** (remember to update Gemini if you rotate the secret).
- **Target & Working Directories (`Manage Projects`):** Add folders (**`+ Add Project`**), switch the active workspace (**`Switch Target`**), and click **`Save directories`**.
- **HQ Monitoring Views:** Inspect **`Servers`**, **`Projects`**, **`Connections`**, **`Windows`**, **`Logs`**, and **`Gallery`** from one place.
- **Task Plan & Memory:** Add or track checklist items (**`+ Add Task`**), reset the tool-call budget meter (**`Reset Meter`**), and export context with **`Copy Handoff Brief`**.
- **Runtime Controls:** Apply config changes without dropping connections (**`Save settings (Zero-Drop)`** / **`Apply Live Controls`**), hot-reload runtime code (**`⚡ Hot Reload Runtime`**), or restart cleanly (**`Restart Server`**).
- **Terminal Equivalent:** Manage and audit from the CLI anytime:
  ```bash
  npm run hq -- status
  npm run hq -- issues --since 1h
  npm run hq -- audit
  ```

---

## About This Skeleton & Modular Upgrades

This repo is intentionally structured as a **forkable starter skeleton**. Keep what you need, strip out the rest, or upgrade individual modules independently. Copy `env.example` to `.env` to override defaults (optional — GLB auto-bootstraps without it).

### 1. Plug In or Swap Coding Harnesses
All built-in workspace tools work with **zero external CLI installed**. To delegate multi-file subagent runs via `subagent_exec`, set `DEFAULT_HARNESS` in `.env`:

```ini
# Built-in presets: opencode | codex | claude | antigravity | dsh | custom
DEFAULT_HARNESS=opencode

# Optional binary overrides (auto-discovered from PATH if omitted):
# OPENCODE_BIN=opencode
# CODEX_BIN=codex
# CLAUDE_BIN=claude
# AGY_BIN=agy
# DSH_HOME=/path/to/Deepseek-harness

# Plug in ANY custom CLI coding agent (Aider, Goose, internal runner, etc.):
# CUSTOM_HARNESS_BIN=aider
# CUSTOM_HARNESS_ARGS=["--yes-always","--message","{prompt}"]
```

### 2. Add, Modify, or Remove Coding & Workspace Tools
| Module | Path | What to Customize |
| :--- | :--- | :--- |
| **Tool schemas & routing** | `src/bridge/bridge-schemas.mjs` | Add/prune exposed MCP tools and tune descriptions for Gemini |
| **Server core & security** | `bridge.mjs`, `src/security/` | Path-token auth, redaction, rate limiting, owner approval gates |
| **Coding & search tools** | `src/ide/` | File/AST search, git snapshots, syntax checks, subagent runners, worktrees |
| **Sandbox & platform** | `src/platform/` | Docker shell isolation, container readiness, host CLI adapters |
| **Tunnels & lifecycle** | `launcher.mjs`, `src/infra/` | Configure or add HTTPS tunnel providers (`auto`, `cloudflare`, `tailscale`, `ngrok`, `local`) |
| **Skills library** | `skills/` | Drop in `<2 KB` Markdown skill files loaded on demand via `smart-planner` |
| **Multi-PC mesh & HQ** | `src/mesh/`, `hq-cli.mjs` | Optional multi-machine coordination and health auditing |

### 3. Sandbox & Approval Policy

```ini
WORKSPACE_ROOT=./workspace
BRIDGE_APPROVAL_POLICY=auto     # auto | read_auto | manual
BRIDGE_DOCKER_DISABLED=0        # 0 = Docker sandbox default, 1 = Host-Lite mode
BRIDGE_CONTAINER_MEMORY=2g
TUNNEL_PROVIDER=auto            # auto | cloudflare | tailscale | ngrok | local
```

---

## Ideas for Forks (What Else You Can Build)

- **OAuth / SSO Auth Layer:** Replace the 256-bit path-token secret with OAuth 2.1, mTLS, or reverse-proxy JWT auth for teams.
- **Domain-Specific MCP Packs:** Strip out coding tools and ship focused servers for databases, home labs, IoT/robotics, bioinformatics, 3D rendering, or document automation.
- **Minimal Single-Tool Bridges:** Keep `launcher.mjs`, `bridge.mjs`, and `src/security/`, then expose just 1–3 custom tools for ultra-lean context overhead.
- **Custom Approval & Audit UIs:** Extend `gui-server.mjs` and `public/` with Slack/Discord approvals, webhooks, or OpenTelemetry tracing.
- **CI / Remote Lab Workers:** Run the Dockerized image on ephemeral cloud VMs or Raspberry Pi nodes with bundled `cloudflared` for instant remote HTTPS access.
- **Slim Model Profiles:** Define lightweight toolsets (like `?profile=freehand`) tailored to different cloud or local LLM context budgets.

---

## Useful Commands

```bash
npm run doctor        # Check Node, SDK, workspace, Docker, tunnels & harnesses
npm run smoke         # End-to-end local MCP handshake & tool verification
npm test              # Unit & security regression test suite
npm run hq -- status  # HQ status (`audit` for 10-perspective check)
npm run setup:ides    # Auto-register GLB in local desktop AI IDEs
docker compose up -d --build glb   # Run GLB + bundled cloudflared in Docker
```

See [`SETUP.md`](./SETUP.md) for a quick configuration checklist and [`env.example`](./env.example) for all environment variables.

## License

[MIT](./LICENSE) — Copyright (c) 2026 [drfox2025](https://github.com/drfox2025)
