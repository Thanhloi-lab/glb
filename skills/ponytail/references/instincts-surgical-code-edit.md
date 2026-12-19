---
domain: "surgical-code-edit"
target_skill: "ponytail"
confidence: 0.93
instinct_count: 11
sources: ["envfacts", "fix_ledger"]
trust: "verified_local_telemetry"
---
# Surgical Edits, Syntax & Redactor Safety

Auto-clustered from verified Fix Ledger and session recovery telemetry (cluster confidence `0.93`).
- **[0.72 | fix_ledger | 1x]** *Trigger:* `delete_file: DSH unavailable: Harness startup failed: I/Deepseek-harness/vendor/loader/lib/index.js:299:9)`
  - *Cause:* Observed failure during mcp task: DSH unavailable: Harness startup failed: I/Deepseek-harness/vendor/loader/lib/index.js:299:9)
  - *Action:* Updated _qwen_tmp.py
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: Edit text must occur exactly once in projects/game-anything/games/viet-math-quest/game/dh-sim.mjs`
  - *Cause:* Observed failure during custom task: Edit text must occur exactly once in projects/game-anything/games/viet-math-quest/game/dh-sim.mjs
  - *Action:* Updated projects/game-anything/games/viet-math-quest/game/dh-sim.mjs and verified via node -e import('./projects/game-anything/games/viet-math-quest/game/dh-sim.mjs').then((m) => { const { createSimulation, gen
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: AssertionError [ERR_ASSERTION]: Combat bonus drop must activate a new bonus`
  - *Cause:* Observed failure during custom task: AssertionError [ERR_ASSERTION]: Combat bonus drop must activate a new bonus
  - *Action:* Updated projects/game-anything/games/viet-math-quest/tests/dh-sim.test.mjs and verified via node tests/dh-sim.test.mjs
- **[0.72 | fix_ledger | 1x]** *Trigger:* `node: Error: Wave-End Chest Sprint did not activate on wave clear`
  - *Cause:* Observed failure during custom task: Error: Wave-End Chest Sprint did not activate on wave clear
  - *Action:* Updated projects/game-anything/games/viet-math-quest/game/dh-sim.mjs, projects/game-anything/games/viet-math-quest/game/dh-stage3d.mjs
