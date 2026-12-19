---
name: smart-planner
description: "Default pinned low-token skill router and session-scoped MCP library manager for Gemini Local Bridge (GLB). Auto-pinned on every session so agents can dynamically route, load, and unload skills via harness_skills (route/load/unload/active/catalog) across the 9 bundled skills and any custom skills added to ./skills/."
---
# Smart Planner — Default Pinned Skill Router & Session Lifecycle Manager

Pinned automatically by default on every GLB session (`DEFAULT_PINNED_SKILLS = ['smart-planner']` in `src/ide/ide-subagents.mjs`). Keeps prompt overhead minimal via **Context-Diff Delta Loading**, **Stage-Gated JIT Activation**, and **Session-Scoped `harness_skills` Loading/Unloading**.

## Step 1: Context-Diff & Zero-Load Fast Path

Compute `Delta = NeededForCurrentStage(prompt) - ActiveInSession`:

1. **Zero-Load Fast Path (`Delta = empty`)**:
   - **Already Active**: `smart-planner` is pinned by default—never reload it or any already-active skill on follow-up turns.
   - **Native Solvable**: Pure Q&A, math, short explanations, or translations need `0` extra domain skills.
   - **Clarify First**: When missing user inputs block execution, ask first (`0` extra skills loaded) and load after reply.
2. **Load & Unload Dynamically (`harness_skills`)**:
   - Route & load matching skills: `harness_skills({ action: "route", query: "<task>", autoLoad: true })`
   - Explicit load: `harness_skills({ action: "load", skills: ["ponytail"] })`
   - Unload when switching domains: `harness_skills({ action: "unload", skill: "<name>" })` (`smart-planner` stays pinned unless `forceReload: true` is passed).
   - Inspect active/available skills: `harness_skills({ action: "active" })` or `action: "catalog"`.
   - Load `<2 KB` reference shards on demand via `resources: ["references/<file>.md"]`.

## Step 2: Bundled Public Skills (`./skills/`)

| User Goal / Signal | Skill | Purpose |
| :--- | :--- | :--- |
| Turn-1 routing & session skill lifecycle | `smart-planner` | **Pinned default.** Intent classification, delta loading, and unload hygiene |
| Local workspace routing & media delivery | `local-workspace` | Workspace targeting, TokenEconomizer, redactor safety, and `[LOCAL_MEDIA:...]` rules |
| `< 250 LOC` bugfix, feature, refactor | `ponytail` | Minimal-diff YAGNI discipline, root-cause debugging, and test verification |
| Hard single bug / test-until-pass loop | `goal` | Autonomous PDCA loop with oracle validation until invariants pass |
| Multi-file feature (`>= 250 LOC`), parallel audit | `sdd-swarm` | Disjoint `.worktrees/` lanes, file-backed SDD briefs, and review packages |
| Sandboxed multi-agent cloud execution | `cloud-swarm-sandbox` | Isolated Docker/sandbox worker orchestration patterns |
| Desktop / browser / CLI automation | `computer-control` | Host OS control, GUI/accessibility checks, and safe command execution |
| Extended CLI & developer tooling | `ecosystem-toolkit` | AST search (`sg`), output compression (`rtk`), headless browser/devtools, and provenance |
| Multi-node health & issue triage | `mcp-hq-triage` | Live `:8788` HQ dashboard monitoring, audit sweeps, and claim-conflict diagnostics |

## Step 3: Extending with Custom Skills

Drop any new `<skill-name>/SKILL.md` folder into `./skills/` (with `name` and `description` YAML frontmatter). `harness_skills({ action: "catalog" })` discovers it immediately with zero rebuilds. Delegate heavy one-off skills via `subagent_exec({ skills: ["<name>"] })` or call `harness_skills({ action: "unload", skill: "<name>" })` when switching domains.
