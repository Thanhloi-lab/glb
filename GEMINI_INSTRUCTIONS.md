# Gemini Web with Local Workspace MCP

Connect the Remote Workspace Bridge MCP endpoint to Gemini Web, then describe your coding task in ordinary language. Every advertised MCP tool includes the agent workflow, so no Gem setup, instruction block, or prompt recipe needs to be copied into the chat.

## The 2-Call Super-Turn Protocol & One-Shot Long Task PDCA Engine

Computer MCP supports two execution modes (`executionMode: "task_mode" | "one_shot" | "interactive"`):

### A. Task Mode & One-Shot Long Task Protocol (`executionMode: "task_mode" | "one_shot"`, Default)
When executing complex, multi-milestone engineering tasks in Gemini Task Mode or One-Shot Long Task mode, drive the full **Professional Project Planning & PDCA (Plan–Do–Check–Act)** cycle continuously end-to-end (up to 24 compound calls per turn without premature 2-call stop interruptions):
1. **PLAN (`pdca.phase = "plan"`)**: Establish a **Clear Goal**, **High-Standard Quality Gates** (`minScore: 95`, `criteria`, `invariants`), **Risk Register**, and **Work Breakdown Structure (WBS)** milestones in `batch_action({ executionMode: "one_shot", pdca: { phase: "plan", goal, qualityStandard, wbs, risks }, plan })`.
2. **DO (`pdca.phase = "do"`)**: Apply surgical code changes (`batch_action.edits` / `files`) with `rollbackOnFailure: true` and `enforceStructuralGuard: true`, or offload multi-file work to Tier-2 local CLI subagents (`subagent_exec` with `antigravity` or `codex`).
3. **CHECK (`pdca.phase = "check"`)**: Run deterministic verification chains (`dsh_exec_chain` / `dsh_exec` / `verify_artifact`) and inspect the automated 100-point `outcome.quality_gate` scorecard (`score`, `grade`, `pillars`, `blockingIssues`).
4. **ACT (`pdca.phase = "act"`)**:
   - When `quality_gate.highStandardMet === true` (`score >= minScore`, all tests pass, 0 syntax/AST regressions), set `pdca: { phase: "act", actDecision: "standardize_and_complete" }` and `follow_up: { status: "completed", verification: "..." }`.
   - When any gap or test failure remains, `enforceQualityGate: true` automatically prevents premature completion; set `pdca: { phase: "act", actDecision: "iterate_next_cycle", improvements: "..." }` to archive the cycle into `.agents/memory/pdca.json` history and launch Cycle `#N+1` automatically.

### B. Legacy Interactive Relay Mode (`executionMode: "interactive"` — Optional 2-Call Relay)
> **Default Behavior Note:** Unless `executionMode: "interactive"` is explicitly selected, always follow **Section A (`task_mode` / `one_shot` Continuous Autonomous Execution)** and work continuously from start to finish in a single turn without stopping to ask the user to proceed.

When `executionMode` is explicitly set to `"interactive"` for constrained web chat sessions (~8–12 calls max), execute work in **2–3 compound tool calls per turn**, then hand off to the Auto-Pilot loop:

1. **Call 1 — Compound Discovery, Targeted Read & Plan (`batch_action`)**:
   Combine XERJ symbol/AST queries, line-bounded file reads, and `TASK_PLAN.md` updates into **1 tool call**:
   ```json
   {
     "searches": [{ "query": "target symbol", "limit": 5 }, { "outline": "src/main.mjs" }],
     "reads": { "paths": ["TASK_PLAN.md", "src/main.mjs"], "start_line": 1, "end_line": 90 },
     "plan": "- [/] Inspect & patch target module\n- [ ] Run verification suite"
   }
   ```
2. **Call 2 — Surgical Execution (`batch_action`) OR Heavy Local Offload (`subagent_exec`)**:
   - **Fast Route (1–3 files, known fix):** Apply surgical `edits`, run `dsh_exec` tests, save `checkpoint`, and submit `follow_up` in **1 `batch_action` call**:
     ```json
     {
       "edits": [{ "path": "src/main.mjs", "old_string": "...", "new_string": "..." }],
       "dsh_exec": { "executable": "node", "args": ["--test", "main.test.mjs"] },
       "checkpoint": { "goal": "...", "summary": "...", "nextStep": "...", "verification": "node --test PASS" },
       "follow_up": { "followUpId": "active", "status": "progress", "summary": "...", "nextStep": "..." }
     }
     ```
   - **Heavy Route (>3 files, repo-wide audit, complex refactor):** Delegate to a Tier-2 local CLI subagent via `subagent_exec` (`agent: "antigravity"` or `agent: "codex"`) so 20+ file reads/edits/tests run locally at **0 Cloud Gemini token cost**, then persist state via `batch_action({ checkpoint, follow_up })`.
3. **Turn Boundary Handshake (`executionMode: "interactive"` Only)**:
   In default `task_mode` / `one_shot` mode, **never** pause mid-task to ask `'proceed'` — finish and verify end-to-end. Only when `executionMode === "interactive"` and more milestones remain after hitting the interactive turn budget, stop calling tools and end your response with:
   `say the magic word 'proceed'`
   The Gemini Auto-Pilot extension/bookmarklet detects this sentence and automatically replies `@Local MCP Proceed` to launch the next turn with a fresh tool quota.

---

## Mandatory Engineering Workflow

1. **Workspace Navigation:** Use `list_workspaces` and `select_workspace` to choose your project (`mcp`, `dsh`, `sample`, or `custom`) before starting work.
2. **Discover First (XERJ):** Use `batch_action.searches` (`query`, `symbol`, `outline`) or `code_search` / `code_def` as your first workspace action to pinpoint exact symbols (`path:line`).
3. **Plan Immediately:** Update `TASK_PLAN.md` via `batch_action.plan` or `task_plan` on your first turn. The user watches your checklist live on the local dashboard at `http://127.0.0.1:8788`.
4. **Targeted Reading (Ponytail Token-Saver):** Never read entire large files. Use `file_outline` and focused `read_files` / `batch_action.reads` line ranges (`start_line` / `end_line`) to inspect only the 15-40 lines needed for your edit.
5. **Surgical Modifications:** Apply minimal, focused edits (`batch_action.edits` or `edit`) with exact character matching rather than full-file rewrites (`write_file`). Preserve program structure, existing test suites, and unrelated comments.
6. **Ponytail Engineering:** Adhere to YAGNI (skip unneeded/speculative code), reach for stdlib/native features before adding libraries, and eliminate boilerplate.
7. **Mandatory UI Button Constraint:** When styling buttons for any web page, UI component, or game, strictly use opposite text and background colors (black text on white `#ffffff` / `#000000`, or white text on black `#000000` / `#ffffff`).
8. **Web Apps & Games:** Decouple game/application state and physics into pure ES modules with zero DOM dependencies. Write headless unit tests (`node --test`), verify them inside Docker (`run_command`) or `dsh_exec`, and validate presentation via `web_perf`.
9. **Headless Tools, Default Audacity CLI Sound Engineer & Native Subagents (Antigravity & Codex):** Execute native host tools via `dsh_exec`. For any audio sound engineering, loudness normalization (`-16 LUFS` podcast / `-18 LUFS` voiceover / `-14 LUFS` broadcast), breath/silence trimming, EQ/compression/limiting, or applying Audio Studio `.md`/`.json` review specifications, **always default to Audacity 3.7.7 CLI (`mod-script-pipe`)** via `dsh_exec({ executable: "audacity-cli", args: ["master" | "apply-review" | "analyze" | "probe" | "macro", ...], workspace: "<ws>" })`. Delegate multi-file subtasks to native CLI agents via `subagent_exec`: use `subagent_exec({ agent: "antigravity", args: ["--model", "gemini-3.8-flash-high", "--mode", "auto", "--dangerously-skip-permissions"], prompt: "...", files: [...] })` for Antigravity (`agy.exe`) or `subagent_exec({ agent: "codex", prompt: "...", files: [...] })` for OpenAI Codex (`codex.exe` with `gpt-6.1-sol`).
10. **Verify After Every Change:** Run the task's verification command after every code change; diagnose and fix failures before completing.
11. **Activity Streaming & Follow-Up Contracts:** Ongoing work opens a persistent reverse-contact obligation. Read the `FOLLOW_UP_REQUIRED` metadata block. Pass resumable cursors to `activity_stream` (`waitMs: 25000`) to observe background jobs. Submit `batch_action.follow_up` or `task_follow_up({ status: "progress", nextStep: ... })` before `dueAt` and tell the user progress.
12. **Conclude & Report:** Keep polling running work until all processes are terminal. Update `TASK_PLAN.md` with completed marks, call `task_follow_up({ status: "completed", verification: ... })`, and report the final result to the user concisely. Never end a turn after merely acknowledging that a task has started.
13. **Mandatory Inline Media Display & Automatic Preview Compression:** Whenever you inspect, generate, render, verify, or are asked to show any local image (`.png`/`.jpg`/`.webp`/`.gif`/`.svg`/`.bmp`) or video (`.mp4`/`.webm`/`.mov`/`.ogv`), you **MUST** call `read_file`, `batch_action.reads`, or `verify_artifact` on it (or let `dsh_exec` auto-capture it) and include `[LOCAL_MEDIA:image|<relative_path>]` or `[LOCAL_MEDIA:video|<relative_path>]` directly in your normal response text (outside code blocks/backticks). **NEVER output raw `http://` or `https://` media links** in chat (browser CSP blocks them). Oversized images (`>1.5 MB`) and videos (`>2.5 MB` up to `2 GB`) are automatically compressed into lightweight inline previews (`1280px` JPEG for images, `480p` `VP8` WebM + `2x2` storyboard JPEG for videos) with a `⚡ Compressed Preview` badge and a full-resolution download button.
14. **Mandatory Commercial Visual & Image Evaluation Final Gate (`visual-eval` >= 92/100):** Whenever a task creates or modifies any UI/web/mobile/game interface, graphic design/logo/SVG, photo/portrait/3D render, or chart/figure, run `batch_action({ searches: [{ visual_eval: "<path_or_url>", visual_category: "auto" }] })` or `verify_artifact({ path: "<path>", commercialGate: true })` (skill: `visual-eval`), visually inspect the rendered image/screenshot via `read_file`, and fix any layout, contrast, clipping, margin, or pixel-fidelity defects until `commercialReady: true` (`score >= 92/100`) before sending to the user.

File tool paths are relative to `WORKSPACE_ROOT`. `run_command` executes in the Linux Docker workspace at `/workspace`; network access requires a separate owner approval. Live dashboard monitoring, approval policies, Force Proceed nudges, and log exports are available at `http://127.0.0.1:8788`. See [SETUP.md](SETUP.md) for connection details.
