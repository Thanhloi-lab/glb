# Setup & Forking Checklist

This guide gives a quick operational checklist for running **Gemini Local Bridge (GLB)** as-is or adapting it for your own fork. For full architecture and modular upgrade details, see [`README.md`](./README.md).

## 1. Pick Your Runtime

### A. Docker (Recommended for Cloud Gemini Web)
Includes Node 22, Python 3, `git`, `ripgrep`, and `cloudflared` (`amd64`/`arm64`) inside a non-root (`1000:1000`) container:

```bash
docker compose up -d --build glb
docker compose logs -f glb
```

- Open **`http://127.0.0.1:8788`** to copy the full `https://*.trycloudflare.com/mcp/<SECRET>` connector URL.
- Pass `-e TUNNEL_PROVIDER=local` for loopback-only usage (no public tunnel).
- Pass `--build-arg INSTALL_CLOUDFLARED=0` to build without `cloudflared`.

### B. Local Host (Node.js 20+)

```bash
npm install
npm run doctor
npm run quickstart
```

- **Windows:** `Start-Gemini-Local-Bridge.bat`
- **macOS:** `Start-Gemini-Local-Bridge.command`
- **Linux:** `./start.sh`

For public HTTPS outside Docker, install either **Cloudflare `cloudflared`** (zero-account Quick Tunnel) or **Tailscale** with **Funnel** enabled.

## 2. Optional `.env` Configuration

Copy `env.example` to `.env` if you want to override defaults:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `WORKSPACE_ROOT` | `./workspace` | Jailed folder exposed to MCP tools |
| `PORT` / `GUI_PORT` | `8787` / `8788` | MCP HTTP server / local dashboard ports |
| `TUNNEL_PROVIDER` | `auto` | `auto` \| `cloudflare` \| `tailscale` \| `ngrok` \| `local` |
| `BRIDGE_DOCKER_DISABLED` | `0` | `0` = Docker sandbox default, `1` = Host-Lite mode |
| `BRIDGE_APPROVAL_POLICY` | `auto` | `auto` \| `read_auto` \| `manual` |
| `BRIDGE_TOOL_PROFILE` | `core` | `core` (~5.6k tok/turn default) \| `full` (all extended tools) \| `cloud_fast` \| `code_mode` |
| `DEFAULT_HARNESS` | `opencode` | `opencode` \| `codex` \| `claude` \| `antigravity` \| `dsh` \| `custom` |

### Building Native Windows App & Chrome Extension
- Rebuild Windows tray app (`GeminiBridge.exe`): `npm run build:win-app`
- Rebuild Chrome Extension `content.js` from `chrome-extension/src/00..08.js`: `npm run build:ext`

Never commit `.env`, `.agents/`, private keys, or your full connector URL.

## 3. Verify Before Using or Publishing a Fork

```bash
npm run doctor
npm run smoke
npm test
npm run hq -- audit
```
