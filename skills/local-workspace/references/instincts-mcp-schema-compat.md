---
domain: "mcp-schema-compat"
target_skill: "local-workspace"
confidence: 0.77
instinct_count: 2
sources: ["fix_ledger"]
trust: "verified_local_telemetry"
---
# Cloud Gemini MCP Schema & Budget Discipline

Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence `0.77`).
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: throw new Error('Gemini Decisions API error (${res.status}): ${msg}');`
  - *Cause:* Observed failure during DiagnosisF task: throw new Error(`Gemini Decisions API error (${res.status}): ${msg}`);
  - *Action:* verified via node -e const fs = require('node:fs'); const rd = f => fs.readFileSync('.agents/jev-evidence/' + f, 'utf8'); const pw = (f, kw)
- **[0.72 | fix_ledger | 1x]** *Trigger:* `Tool description exceeds 1024 characters schema-compat`
  - *Cause:* Cloud Gemini rejects or truncates MCP tool definitions whose description exceeds 1024 chars or contains empty object nodes / additionalProperties.
  - *Action:* Keep every tool description under 1024 chars (including appended suffixes in describeTool) and run node --test schema-compat.test.mjs.
