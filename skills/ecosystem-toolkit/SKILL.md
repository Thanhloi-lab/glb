---
name: ecosystem-toolkit
description: "Computer MCP v8.0 Complementary Ecosystem Toolkit: headless accessibility-tree desktop control (agent-desktop), token-lean browser automation & live DevTools debugging (agent-browser, chrome-devtools), structural AST search/refactor (sg/ast-grep), sub-25ms CLI compression (rtk), zero-secret phantom-token egress firewall (egress-proxy), MCP Apps/ETag/Push/DPoP/Progressive Discovery, and evidence-linked memory provenance & self-evolving recipes."
---
# Computer MCP v8.0 Ecosystem Toolkit

Use these trusted `dsh_exec` aliases (zero `.cmd` EINVAL on Windows; auto-dispatched via `ecosystem-cli.mjs`) whenever the task matches:

## 1. Quick Routing Matrix

| Need | Preferred `dsh_exec` Executable | Example `args` | Why |
| :--- | :--- | :--- | :--- |
| Check all tool versions & status | `ecosystem-cli` | `["doctor"]` | Live probe of all installed ecosystem binaries |
| Desktop UI control (no focus steal) | `agent-desktop` | `["snapshot", "--app", "Code", "-i"]` | Headless accessibility-tree refs (`@id:e8`); beats vision/coordinate clicks |
| Web flows & form automation | `agent-browser` | `["open", "https://example.com"]`, `["snapshot", "-i"]` | Compact `@e1` refs; persistent session; CDP attach |
| Live web app debugging | `chrome-devtools` | `["--help"]` | Console logs, network waterfall, source-mapped stack traces |
| Structural code search / rewrite | `sg` (or `ast-grep`) | `["run", "-p", "foo($A)", "-l", "js", "."]` | Syntax-aware AST matching & safe codemods |
| Compress noisy dev CLI output | `rtk` | `["git", "status"]` or `["gain"]` | 60–90% token savings in <25 ms; preserves prompt cache |
| Zero-secret network egress | `egress-proxy` | `["test-policy", "api.github.com"]` | Default-deny domains, DNS-rebinding/IMDS block, phantom-token swap |
| Memory staleness & tool recipes | `ecosystem-cli` | `["provenance", "check"]` / `["recipes", "match", "test"]` | Verifies `commit:<sha>` & file SHA-256 claims; recalls proven workflows |

## 2. Protocol & Sandbox Integration

- **Docker Egress Firewall**: Set `BRIDGE_EGRESS_PROXY_URL=http://127.0.0.1:<port>` when running network-approved `docker-shell.mjs` workloads so containers receive only `mcp_phantom_*` tokens while `egress-proxy.mjs` swaps real `dpapi-vault.mjs` secrets at egress.
- **MCP `2026-07-28+` Extensions (`bridge-mcp-v2.mjs`)**:
  - `server/discover` & `tools/discover`: Progressive domain-filtered tool catalog without full schema bloat.
  - `events/subscribe` / `events/unsubscribe` / `events/list`: SSRF-guarded webhook push subscriptions with HMAC-SHA256 signing.
  - **MCP Apps (`ext-apps` `2026-01-26`)**: `ui://computer-mcp/audio-studio` and `ui://computer-mcp/studio-view` for native studio rendering in VS Code, Claude Desktop, and Goose.
  - **ETag & DPoP**: Weak ETag cache validation (`decorateWithEtag`) and RFC 9449 Ed25519/ES256 DPoP proof verification (`verifyDpopProof`).
- **ACP v2**: Run `node acp-entry.mjs --capabilities` to inspect the full Agent Client Protocol v2 manifest.
