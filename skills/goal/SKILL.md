---
name: goal
description: "Goal-oriented autonomous PDCA execution (v2.3) with sandbox isolation, 3-tier Auto-Oracle validation, pre-Jev temp-script cleanup, Jev Notary Ed25519 attestation, and Visual Final Gate (>=92/100) across Computer MCP (@Local MCP / @Local MCP 2) and Cloud Gemini VM. Use whenever the user mentions goal, lwt-goal, lwt_goal, /goal, /lwt-goal, oracle-driven execution, sandboxed goal loop, or autonomous test-until-pass workflows."
file_names:
  - scripts/goal_sandbox_oracle.py
  - references/mcp_and_cloud_oracle_patterns.md
  - SKILL.md
---
# Goal-Oriented Autonomous Sandbox & Auto-Oracle Skill (`goal` v2.3)

Execute complex engineering, auditing, and file-generation tasks using **sandbox isolation** and **deterministic auto-generated Oracle validation** in a closed **Plan-Do-Check-Act (PDCA)** loop continuously until the Oracle returns `exitCode == 0`, seamlessly unified across **Computer MCP** (`@Local MCP` / `@Local MCP 2`) and **Cloud Gemini VM** (`execute_bash`).

## Core Workflow (4-Stage Continuous PDCA Loop)

### Stage 1: Auto-Oracle Generation (Plan)

1. Map existing modules, schemas, and tests first (`batch_action({ workspace: "<ws>", searches: [{ knowledge_graph: true }] })` on Computer MCP).
2. Pair the project's test suite (`node --test`, `pytest`) with a deterministic **3-Tier Auto-Oracle script** (`oracle_test.py` or `oracle_test.mjs`) that exits `0` **only** when every invariant holds (see domain templates in `references/mcp_and_cloud_oracle_patterns.md`):
   - **Tier 1 (Syntax & Structural Integrity)**: Compile all modified `.py` (`py_compile`), `.js/.mjs/.cjs` (`node --check`), `.json`, and `.docx` (`officecli validate == 0` / Word COM `OpenAndRepair=False`), and verify `0` `[REDACTED]` substrings in written files.
   - **Tier 2 (Functional, Physical & Domain Invariants)**: Verify domain-specific mathematical, topological, biomechanical, or cross-artifact numerical invariants (`0` drift, `16/16` pre-press gates, `36/36` combat gates, `>= 99%` sagittal IoU).
   - **Tier 3 (Deliverable & Visual Completeness)**: Verify outputs are non-empty, free of placeholder tokens (`TODO`, `TBD`, `NaN`), and pass `#ffffff`/`#000000` button contrast + `visual-eval >= 92/100`.
3. **Mandatory CWD Anchor & Python Flag**: Start every generated Python script with `import os; os.chdir(os.path.dirname(os.path.abspath(__file__)))`, and invoke Python with `-P` (`PYTHONSAFEPATH`) rather than `-E` when user site-packages (`cv2`, `PIL`) are needed.

### Stage 2: Sandbox & Snapshot Provisioning (Plan)

- **Environment A — Local Computer MCP (`@Local MCP` / `@Local MCP 2`, Preferred)**:
  - Configure `pdca: { phase: "plan", goal: "...", hypothesis: "...", qualityStandard: { minScore: 95, requireSyntaxPass: true, requireStructuralPass: true, requireVerificationPass: true } }` inside `batch_action`.
  - Protect production baselines (`v9.4`, `(BLM).docx`) via isolated lab folders, atomic `batch_action` snapshots (`rollbackOnFailure: true`), or `scripts/goal_sandbox_oracle.py create --src <project_dir>`.
- **Environment B — Cloud Gemini VM (`execute_bash`)**:
  - Run `scripts/goal_sandbox_oracle.py create --src <project_dir>` and execute all edits/tests inside `sandbox_dir`.

### Stage 3: Continuous PDCA Looping, Pre-Audit Cleanup & Post-Edit Gates (Do & Check)

1. **Apply Minimal-Diff Changes (`ponytail` Discipline)**:
   - Use `batch_action.edits` (`rollbackOnFailure: true`, `enforceQualityGate: true`, `enforceStructuralGuard: true`) and set explicit `workspace` on both `batch_action` and inner `dsh_exec`.
2. **Execute the Auto-Oracle Continuously (Zero `"proceed"` Interruptions)**:
   - Iterate `dsh_exec` (`python -P oracle_test.py` or `node --test`) continuously until `exitCode == 0`—never pause mid-loop to ask `"proceed"`.
3. **Unlink Ephemeral Oracles BEFORE Post-Edit Jev Notary (Critical Ordering Law)**:
   - Inside `batch_action`, `searches` executes *before* `files`/`edits`, and `enforceWorkspaceJevGate` attests every existing file in `touchedFiles`. Delete temporary `oracle_test.*` / `_tmp*` scripts at the end of the `dsh_exec` Oracle run so `searches: [{ code_audit: "jev", path: "<permanent_file>" }]` in the Check/Act call signs only permanent deliverables without triggering `25s` Laya SLM cold-starts or `FILE_NOT_FOUND` on temp scripts.
   - **Visual Final Gate**: Run `visual_eval` (`score >= 92/100`) + Sybill-safe proxy/ROI inspection before committing UI, game, design, or figure outputs.

### Stage 4: Atomic Commit, Peer Sync & Cleanup (Act)

- Transition `pdca` to `phase: "act"` (`actDecision: "standardize_and_complete"`), sync across `NODE-PRIMARY` <-> `NODE-PEER-2` (`diBridge`), save a `checkpoint`, and mark `follow_up` `completed`.
