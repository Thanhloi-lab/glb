---
name: sdd-swarm
description: "Disjoint-lane Multi-Agent Swarm, File-Backed Subagent-Driven Development (SDD), Cross-Model Adversarial Verifier, and Fable 5.2 Flat-Window Context Compaction (v1.0) across @Local MCP (NODE-PRIMARY) and @Local MCP 2 (NODE-PEER-2). Use for multi-file features (>=250 LOC), parallel repository audits, multi-package repairs, or 20-50+ step coding runs."
chains_to:
  - ponytail
  - local-workspace
  - jev-notary
file_names:
  - references/implementer-brief.md
  - references/verifier-checklist.md
  - SKILL.md
---
# SDD-Swarm & Flat-Window Orchestration Skill (`sdd-swarm` v1.0)

Combines **obra/superpowers** file-backed SDD, **Antigravity `/swarm`** disjoint lanes + cross-model `@verifier`, and **Harness Notes (Fable 5.2)** `~5,000`-token flat-window compaction natively on Computer MCP.

## 1. Upfront Execution Topology Gate (Never Swarm Sequential Work)

1. **Repetitive / Deterministic Transform** -> Use `dsh_ptc` (single V8 Worker CoW transaction).
2. **One Hard Bug / Race Condition** -> Use `goal` + `ponytail` (3-tier Auto-Oracle + root-cause trace).
3. **Coupled `< 250 LOC` Edit (1–3 files)** -> Inline execution in parent session + 1 final cross-model review.
4. **Broad Multi-File / Multi-Package Work (`>= 250 LOC` with disjoint files)** -> Run **SDD-Swarm** below.
5. **Long 20–50+ Step Run** -> Enable **Flat-Window State** (`step_record` + `step_recap` every `8` steps).

## 2. Decision-Only Plan & File-Backed Briefs (Zero Context Bloat)

1. Save a concise contract plan (`docs/plans/YYYY-MM-DD-<slug>.md`) with:
   - `## Global Constraints` (verbatim rules: `"#ffffff/#000000"` buttons, `python -P`, `<= 1023`-char schemas).
   - `## Review Focus` (up to 5 implied failure modes pinned to tests).
   - `### Task <ID>: <Name>` with exact `Files`, `Interfaces (Consumes / Produces)`, signature, and RED->GREEN test assertions (no full-code transcripts).
2. Initialize `.agents/sdd/<slug>/` and extract per-task briefs via `batch_action`:
   - `shared_progress: { action: "sdd_brief", planPath, taskId }` -> writes `task-<id>-brief.md` and records `baseSha`.
   - Resolve non-destructive ambiguities immediately via `shared_progress: { action: "sdd_ruling", planPath, ruling: "<decision> — <why> — <cost if wrong>" }` instead of stalling on humans.

## 3. Disjoint `.worktrees/` Lanes, Mesh Split & Append-Only Swarm Board

1. **One Lane, One Owner**: Create isolated worktrees via `shared_progress: { action: "lane_create", planPath, lane, owns: ["src/pkgA/**"], mustNotTouch: ["tests/**"] }`. Post public brief `#N` via `action: "swarm_post"` (`swarmKind: "brief"`, `owns`, `mustNotTouch`, `doneMeans`).
2. **Hardware Split (`NODE-PRIMARY` <-> `NODE-PEER-2`)**: Keep coordinator, Chrome/UI, and Android ADB lanes on `@Local MCP` (`NODE-PRIMARY`); dispatch heavy Rust/Cargo, Playwright, and GPU/VRAM lanes to `@Local MCP 2` (`NODE-PEER-2`) via `mesh_dispatch`.
3. **Dispatch Implementer**: Call `subagent_exec` with `role: "implementer"`, `agent: "agy-hydrogen"` (or `"auto"`), `briefPath`, and `reportPath` (read `references/implementer-brief.md` when customizing prompts).

## 4. Cross-Model Adversarial `@verifier` & 5-Round Circuit Breaker

1. Build the multi-commit `BASE..HEAD` diff package (`never HEAD~1`) via `shared_progress: { action: "sdd_review_package", planPath, baseSha, taskId }` (automatically counts `deletedAssertions`).
2. Dispatch `subagent_exec` with `role: "verifier"`, `agent: "auto"`, `workerTier`, `briefPath`, `reportPath`, and `reviewPackagePath`. Switchyard automatically pins a **different model** (`codex` or `agy-carbon` vs `agy-hydrogen`/`agy-flash`).
3. **Fix Loop Cap**: Rounds 1–3 resume the worker tier; Rounds 4–5 escalate one tier higher (`selectFixLoopTier`); after Round 5, adjudicate with a `Ruling:` or escalate.
4. Once `@verifier` posts `swarmKind: "pass"`, merge via `action: "lane_merge"`, clean up via `action: "lane_cleanup"`, and run **Jev Notary** (`code_audit: "jev"`) + `visual-eval` (`>= 92/100`).

## 5. Flat-Window Compaction (`step_record` + `step_recap`)

On runs `>= 10` steps, spill each step's raw JSON via `shared_progress: { action: "step_record", runId, stepNumber, compactEvery: 8, summary }` so only a 1-line pointer stays in context. When `shouldCompact: true`, call `action: "step_recap"` (and `task_scheduler` if continuing in a fresh window) to hold active context flat near `~5,000` tokens.
