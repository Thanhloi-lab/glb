---
domain: "workspace-general"
target_skill: "local-workspace"
confidence: 0.93
instinct_count: 30
sources: ["envfacts", "fix_ledger"]
trust: "verified_local_telemetry"
---
# General Workspace Recovery Instincts

Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence `0.93`).
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string. Received undefined`
  - *Cause:* Observed failure during mcp task: TypeError [ERR_INVALID_ARG_TYPE]: The "path" argument must be of type string. Received undefined
  - *Action:* verified via node -e import fs from 'node:fs'; const show = (f, a, b) => { const ls = fs.readFileSync(f, 'utf8').split('\n'); console.l
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: TypeError: bridge.handleRpc is not a function`
  - *Cause:* Observed failure during mcp task: TypeError: bridge.handleRpc is not a function
  - *Action:* verified via node -e import fs from 'node:fs'; const ide = fs.readFileSync('ide-subagents.mjs', 'utf8').split('\n'); const ci = ide.findInd
- **[0.72 | fix_ledger | 1x]** *Trigger:* `C:\Program Files\nodejs\node.exe: {"exitCode":1,"signal":null,"stdout":"","stderr":"<path> MCP\\ComputerMCP-Portable\\_patch_v4.cjs:20\r\n throw new Error('Patt`
  - *Cause:* Observed failure during mcp task: {"exitCode":1,"signal":null,"stdout":"","stderr":".\\ComputerMCP-Portable\\_patch_v4.cjs:20\r\n t
  - *Action:* verified via C:\Program Files\nodejs\node.exe -e require('fs').unlinkSync('_patch_v4.cjs'); console.log('cleaned');
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: const err = new Error(message);`
  - *Cause:* Observed failure during mcp task: const err = new Error(message);
  - *Action:* verified via node --input-type=module -e import fs from 'node:fs'; import crypto from 'node:crypto'; import { execFileSync } from 'node:chil
