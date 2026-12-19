---
domain: "gpu-mesh"
target_skill: "local-workspace"
confidence: 0.95
instinct_count: 27
sources: ["envfacts", "fix_ledger"]
trust: "verified_local_telemetry"
---
# Dual-PC GPU VRAM & Mesh Routing

Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence `0.95`).
- **[0.95 | fix_ledger | 7x]** *Trigger:* `python: EBUSY: resource busy or locked, open '<path> MCP\ComputerMCP-Portable\.agents\remote-audit.j`
  - *Cause:* Observed failure during mcp task: EBUSY: resource busy or locked, open '.\ComputerMCP-Portable\.agents\remote-audit.jsonl'
  - *Action:* verified via python -c with open(r"./workspace\Qwen image 2.1\_tmp_export.b64", "r",
- **[0.82 | fix_ledger | 2x]** *Trigger:* `python: EBUSY: resource busy or locked, open '<path> MCP\ComputerMCP-Portable\.agents\remote-audit.j`
  - *Cause:* Observed failure during mcp task: EBUSY: resource busy or locked, open '.\ComputerMCP-Portable\.agents\remote-audit.jsonl'
  - *Action:* verified via python -c import cv2, base64, json img = cv2.imread(r"./workspace
- **[0.72 | fix_ledger | 1x]** *Trigger:* `python: {"exitCode":1,"signal":null,"stdout":"","stderr":" File \"<string>\", line 12\r\n tabs = re.`
  - *Cause:* Observed failure during mcp task: {"exitCode":1,"signal":null,"stdout":"","stderr":" File \"<string>\", line 12\r\n tabs = re.findall(r\"data-tab=[\"'
  - *Action:* verified via python -c import os, re target = r"./workspace\Qwen image 2.1\RuiC-PoseA
