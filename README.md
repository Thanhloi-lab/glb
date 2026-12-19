<p align="center">
  <img src="./assets/logo/gemini-local-bridge-horizontal.svg" alt="Gemini Local Bridge (GLB)" width="100%">
</p>

# Gemini Local Bridge (GLB)

> **A working, minimal-dependency MCP skeleton** for connecting Cloud Gemini (`gemini.google.com`) and local AI IDEs to your machine — built to be **forked, stripped down, or upgraded** with your own coding harnesses, tools, skills, and security policies.

**MIT Licensed · Single runtime npm dependency (`@modelcontextprotocol/sdk`) · Docker + bundled `cloudflared` HTTPS · Windows, macOS & Linux**

---

## About This Skeleton

This repository is a **reference starter skeleton**, not a locked-in monolithic product. It gives you a working HTTP Streamable MCP server (`:8787`), a local control dashboard (`:8788`), jailed workspace file/search/edit/exec tools, secret redaction, and HTTPS tunneling out of the box so you can:

- **Fork it as-is** to give Cloud Gemini (or any MCP client) safe access to a project folder.
- **Swap in your own coding harness** (`OpenCode`, `Codex`, `Claude Code`, `Antigravity`, `DSH`, or any CLI agent) via config.
- **Add or remove MCP tools** in clean, isolated modules (`src/bridge/`, `src/ide/`, `src/platform/`).
- **Strip it down** into a single-purpose tool bridge (e.g., database inspector, lab automation runner, doc pipeline, or read-only viewer).

---

## Installation

Choose whichever setup fits your environment best.

### Option 1 — Docker with Built-In Cloudflare Quick Tunnel (Zero Host Installs)

The included `Dockerfile` bundles Node 22, Python 3, `git`, `ripgrep`, and **Cloudflare `cloudflared`** (`amd64` / `arm64`). With `TUNNEL_PROVIDER=auto` (the default), starting the container automatically brings up a live public `https://*.trycloudflare.com` endpoint for Gemini Web without installing anything else on your host.

```bash
git clone https://github.com/drfox2025/<repo-name>.git
cd <repo-name>
docker compose up -d --build glb
```

Check the container logs to see your ready status (secrets are automatically redacted in logs), then open the local dashboard at **`http://127.0.0.1:8788`** to copy your full connector URL:

```bash
docker compose logs -f glb
```

- **Local-only mode (no public tunnel):** pass `TUNNEL_PROVIDER=local` in `docker-compose.yml` or `-e TUNNEL_PROVIDER=local`.
- **Skip bundling `cloudflared`:** build with `--build-arg INSTALL_CLOUDFLARED=0`.

### Option 2 — Local Node.js 20+ Quickstart

Requires **Node.js `>= 20`**. Docker Desktop/Engine is optional (used by default to sandbox shell commands; falls back to Host-Lite mode when absent).

```bash
npm install
npm run doctor      # 1-second check for Node, SDK, Docker, tunnels & harnesses
npm run quickstart  # starts bridge (:8787) + dashboard (:8788) and opens browser
```

For one-click launchers:
- **Windows:** double-click `Start-Gemini-Local-Bridge.bat`
- **macOS:** double-click `Start-Gemini-Local-Bridge.command`
- **Linux:** run `./start.sh`

For Cloud Gemini Web (`gemini.google.com`) when running outside Docker, install **either**:
- **Cloudflare `cloudflared`** (zero-account instant HTTPS: `winget install Cloudflare.cloudflared` or `brew install cloudflared`), or
- **Tailscale** with **Funnel** enabled (permanent `https://<node>.<tailnet>.ts.net` URL).

### Option 3 — Connect Local AI IDEs (No Tunnel Needed)

Auto-register GLB over local stdio relay in installed IDEs (Claude Desktop, Cursor, Windsurf, VS Code, Antigravity, Codex):

```bash
npm run setup:ides
```

---

## Connecting Cloud Gemini (`gemini.google.com`)

1. Start GLB (Option 1 or Option 2) and open **`http://127.0.0.1:8788`**.
2. Click **Copy Connector URL** (`https://<your-tunnel-domain>/mcp/<YOUR_SECRET>`).
3. Add it as a Custom MCP Connector in Gemini (e.g., `Local MCP`), then invoke it in chat:
   - `@Local MCP list the files in my workspace and summarize WELCOME.md`
   - `@Local MCP create an interactive timer in renders/timer.html`

*(Optional)* Load the unpacked **`chrome-extension/`** folder in `chrome://extensions` (Developer mode) if you want inline media cards and Auto-Pilot background-job wakeups inside Gemini Web.

---

## Modular Upgrades (Customize Your Fork)

Copy `env.example` to `.env` (optional — GLB auto-bootstraps defaults if omitted) and upgrade only the layers you need.

### 1. Plug In or Swap Coding Harnesses
All built-in MCP workspace tools work with **zero external CLI installed**. To delegate multi-file subagent runs via `subagent_exec`, set `DEFAULT_HARNESS`:

```ini
# Built-in harness presets: opencode | codex | claude | antigravity | dsh | custom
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

### 2. Add, Modify, or Remove MCP & Coding Tools
| Layer | Where to Edit | Purpose |
| :--- | :--- | :--- |
| **Tool schemas & routing** | `src/bridge/bridge-schemas.mjs` | Add/prune exposed MCP tools and tune descriptions for Gemini |
| **Server core & auth** | `bridge.mjs`, `src/security/` | Path-token auth, redaction, rate limiting, and owner approval gates |
| **Coding & search tools** | `src/ide/` | File/AST search, git snapshots, syntax checks, subagent runners, worktrees |
| **Sandbox & platform adapters** | `src/platform/` | Docker shell isolation, container readiness, host CLI integrations |
| **Tunnel & lifecycle** | `launcher.mjs`, `src/infra/` | Swap or add HTTPS tunnel providers (`auto`, `cloudflare`, `tailscale`, `ngrok`, `local`) |
| **Skills library** | `skills/` | Drop in `<2 KB` Markdown skill files loaded on demand via `smart-planner` |
| **Multi-PC mesh & HQ (optional)** | `src/mesh/`, `hq-cli.mjs` | Coordinate multiple machines/GPUs and inspect health via `npm run hq -- status` |

### 3. Tune Sandbox & Approval Policies

```ini
WORKSPACE_ROOT=./workspace
BRIDGE_APPROVAL_POLICY=auto     # auto | read_auto | manual
BRIDGE_DOCKER_DISABLED=0        # 0 = Docker sandbox default, 1 = Host-Lite mode
BRIDGE_CONTAINER_MEMORY=2g
TUNNEL_PROVIDER=auto            # auto | cloudflare | tailscale | ngrok | local
```

---

## Ideas for Forks & What Else Can Be Built

Because this skeleton keeps core transport, security, and tool routing cleanly separated, it's a good starting point for:

- **OAuth / SSO Auth Layer:** Replace the default 256-bit path-token secret with OAuth 2.1, mTLS, or reverse-proxy JWT auth for team deployments.
- **Domain-Specific MCP Packs:** Fork and strip out coding tools to ship focused servers for databases, home labs, IoT/robotics, bioinformatics pipelines, 3D rendering, or document automation.
- **Minimal Single-Tool Bridges:** Keep `launcher.mjs`, `bridge.mjs`, and `src/security/`, then register just 1–3 custom tools for ultra-lean context overhead.
- **Custom Approval & Audit UIs:** Extend the `:8788` dashboard (`gui-server.mjs`, `public/`) with webhooks, Slack/Discord approvals, or OpenTelemetry tracing.
- **CI / Remote Lab Workers:** Run the Dockerized image on ephemeral cloud VMs or Raspberry Pi nodes using `cloudflared` (or Tailscale Funnel) for instant remote tool access.
- **Model-Specific Tool Profiles:** Define slim toolsets (like `?profile=freehand`) tailored to different cloud or local LLM context budgets.

---

## Common Commands

```bash
npm run doctor        # Verify Node, SDK, workspace, Docker, tunnels & harnesses
npm run smoke         # End-to-end local MCP handshake & tool smoke test
npm test              # Full unit & security regression test suite
npm run hq -- status  # Terminal HQ status (`audit` for 10-perspective check)
npm run setup:ides    # Auto-configure local desktop AI IDEs
docker compose up -d --build glb   # Run GLB + bundled cloudflared in Docker
```

See [`SETUP.md`](./SETUP.md) for a quick configuration checklist and [`env.example`](./env.example) for all environment variables.

## License

[MIT](./LICENSE) — Copyright (c) 2026 [drfox2025](https://github.com/drfox2025)
