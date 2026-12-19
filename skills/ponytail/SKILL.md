---
name: ponytail
description: "Senior-engineer YAGNI, minimal-diff, falsifiable RED-GREEN TDD, and root-cause coding discipline (v2.4, DietrichGebert/ponytail + obra/superpowers TDD). Automatically applied to subagents and workspace edits to eliminate over-abstraction, weak tests, and dependency bloat while enforcing #ffffff/#000000 contrast, python -P isolation, redact.mjs collision-safe fixtures, explicit dsh_exec.workspace, and post-edit Jev Notary gating."
file_names:
  - SKILL.md
---
# Ponytail — Senior-Engineer Minimal-Diff, YAGNI & Falsifiable TDD Discipline (`v2.4`)

Apply the **7-Rung Laziest-Solution Ladder** before writing or refactoring any code:

1. **Does it need to exist at all? (YAGNI)** — Delete dead paths instead of wrapping them; never add plugin hooks or abstract base classes for single-caller requirements.
2. **Already in this codebase?** — Run `batch_action({ searches: [{ query: "...", knowledge_graph: true }] })` or `read_symbol` first and reuse existing helpers/schemas.
3. **Standard library covers it?** — Prefer built-in Node.js (`node:fs`, `node:test`, `node:crypto`), Python stdlib, or browser Web APIs (`ResizeObserver`, `requestAnimationFrame`, `Blob`).
4. **Native platform primitive covers it?** — Use native CSS/SVG/Canvas (`contain: layout paint`, GPU `translate3d`), Git worktrees, and atomic file renames directly.
5. **Already-installed dependency covers it?** — Never add a new `npm`/`pip` package for functionality achievable in `<= 40` lines of clear local code.
6. **Can it be one clear expression?** — Collapse factory-of-factory wrappers, pass-through adapters, and redundant DTO mappers into direct functions.
7. **Minimum code that solves the root cause** — Fix the underlying state/invariant bug rather than adding polling retries or silent `catch {}` blocks.

## Iron-Law Falsifiable TDD & Anti-Flake Rules (`v2.4`)

1. **Watch RED Fail Before GREEN**: Write the minimal behavioral test first and watch it fail for the expected reason (missing feature/bug, not syntax error) before writing production code. A test you never watched fail proves nothing.
2. **Falsifiability Gate (Ban Two AI Test Traps)**:
   - **No String-Presence Trap**: Never write `grep`/substring assertions against scripts, prompts, or source text when testing behavior—execute the real function/CLI and assert observable outputs.
   - **No Constant Change-Detector Trap**: Derive expected values independently of the code under test, and name the concrete production mutation that would break the test.
3. **Never Delete Assertions & Run Full Suite**: Never weaken or delete existing `assert`/`expect` checks to reach green (`buildReviewPackage` flags deleted test assertions). Run the project's full test suite (not just the single file) before reporting completion.
4. **Condition-Based Waiting (Zero `sleep` Guesswork)**: Replace arbitrary `setTimeout`/`sleep` delays in async/UI/Playwright tests with bounded condition polling against real state transitions.

## Battle-Tested Execution & Safety Invariants (`v2.4`)

- **Non-Negotiable Safety Floor**: Never simplify away path-jailing (`jailedPath`), input validation, camelCase-safe secret redaction (`redact.mjs`), error diagnostics, `#ffffff`/`#000000` button contrast, or the **Jev Notary Cryptographic Gate** (`jev-gate.mjs`).
- **Quote YAML `#` Tokens**: Always wrap YAML frontmatter strings containing `#` (such as `"#ffffff/#000000"`) or `:` in double quotes so YAML parsers never strip trailing text as a comment.
- **Python Isolation Flag (`-P`, Not `-E`)**: Pass `python -P` (`PYTHONSAFEPATH`) to block workspace files (`types.py`, `ast.py`) from shadowing stdlib while keeping user site-packages (`cv2`, `PIL`) importable; never pass `-E`/`-I`/`-s` when user site-packages are required.
- **Direct Process Spawning & Explicit `workspace`**: Spawn `.venv\Scripts\python.exe` or host tools directly (`windowsHide: true`, never `cmd.exe /c`), invoke `'node'` via `PATH` (never `C:\Program Files\...` strings in `args`), and always pass explicit `workspace: "<ws>"` inside `dsh_exec` / `dsh_exec_chain`.
- **Redactor-Safe Test Fixtures (`redact.mjs`)**: Never write literal `/mcp/<64-hex>`, `sk-...`, unbroken `>=32-char` hex/base64 blobs, or `token/secret/api_key = "<8+ chars>"` strings directly in `batch_action.files`/`edits`; build test tokens dynamically (`'a'.repeat(64)`, `['sk', 'test123456'].join('-')`) so `redact.mjs` never scrubs source literals into `[REDACTED]`.
- **Schema & Post-Edit Jev Discipline**:
  - Prefer surgical `batch_action.edits` (`old_string`/`new_string`, `rollbackOnFailure: true`, `enforceStructuralGuard: true`) over full-file overwrites on existing modules.
  - Unlink temporary helper scripts (`_tmp*.py`, `oracle_test.*`) before running post-edit **Jev Notary** (`searches: [{ code_audit: "jev" }]`) in the verification call **after** edits land on disk.
