---
name: smart-planner
description: "Universal low-token 48-skill router and session-scoped MCP library manager (v2.6). Routes intent across all connected accounts via harness_skills (route/load/unload/active/catalog), selects accurately across 3D/character pipelines (game-character, blender, blender-sculpting, rigging, 2d-to-3d, 3D-texture, hunyuan3d-2-1-human), Vision Engine v2.0 4K/8K evaluation & gallery sorting (visual-eval v5.2, photomanip, gemini-decision), game/world engineering, video/audio studios, coding swarms, and the mandatory 5-skill Scientific Writing Core Bundle."
---
# Smart Planner v2.6 - Universal 48-Skill Router & Session Lifecycle Manager

Low-token skill selector and session lifecycle controller shared across Cloud Gemini and Computer MCP (`@Local MCP` on `NODE-PRIMARY` and `@Local MCP 2` on `NODE-PEER-2`). Minimizes prompt overhead via **Context-Diff Delta Loading**, **Stage-Gated JIT Activation**, **Purpose-Aware Disambiguation**, and **Session-Scoped `harness_skills` Loading**.

## Step 1: Context-Diff & Zero-Load Fast Path

Compute `Delta = NeededForCurrentStage(prompt) - ActiveInSession`:

1. **Zero-Load Fast Path (`Delta = empty`)**:
   - **Already Active**: Never reload `smart-planner` or an already-loaded skill on follow-up or post-compaction turns.
   - **Native Solvable**: Pure Q&A, math, short explanations, or translations require `0` domain skills.
   - **Clarify First**: When missing user inputs block execution, ask first (`0` skills loaded) and load after reply.
2. **Where to Load (`lookup_skills` vs `harness_skills`)**:
   - On `@Local MCP` / `@Local MCP 2`, call `harness_skills({ workspace: "mcp", action: "route", query: "<task>", autoLoad: true })` (or `action: "load", skills: [...]`) to load canonical skills from the shared MCP library (`./skills/`) with session deduplication and `<2 KB` `references/*` shard loading.
   - In Cloud-only sessions without MCP, call `lookup_skills` for matching `user:*` skills.
3. **Stage-Gated JIT Companions**:
   - Co-load `local-workspace` only when executing on `@Local MCP` / `@Local MCP 2`; co-load `ponytail` only when writing or refactoring code.
   - Defer verification gates (`visual-eval`, `jev-notary`, `web-perf`) until the render, post-edit audit, or profiling turn unless part of a mandatory bundle.
   - Read `references/disambiguation-rules.md` whenever a prompt straddles overlapping skills (e.g., `game-character` vs `2d-to-3d` vs `blender` vs `rigging`).
4. **Cross-Node 3D, Blender & GPU Execution Routing (`@Local MCP` -> `@Local MCP 2`)**:
   - Whenever `2d-to-3d`, `3D-texture`, `hunyuan3d-2-1-human`, `blender`, `blender-sculpting`, `rigging`, or `game-character` is loaded on `@Local MCP` (`NODE-PRIMARY`), **route all Blender and GPU-based 3D reconstruction, baking, simulation, rigging, and rendering steps to `@Local MCP 2` (`NODE-PEER-2` / `n1-computer`, RTX 4060 Ti)** (`workspace: "3D"` or `"hero"`).

## Step 2: Mandatory Bundle & Multi-Agent Engineering Gates

1. **Coding & Swarm Gate**:
   - **Single-file or `< 250 LOC` bugfix/feature**: `ponytail` (`+ local-workspace` on MCP; defer `jev-notary` to Check/Act).
   - **Hard single bug / deterministic test-until-pass loop (`/goal`, `lwt-goal`)**: `goal` + `ponytail`.
   - **Multi-file feature (`>= 250 LOC`), parallel repo audit, `/swarm`, or 20-50+ step run**: `sdd-swarm` + `ponytail` (disjoint `.worktrees/` lanes, file-backed SDD briefs, Fable 5.2 `step_record`/`step_recap`, cross-model `@verifier`).
   - **Concurrent Antigravity Local + Cloud Gemini editing**: `+ dual-harness-sync`.
2. **Mandatory 5-Skill Scientific Writing Core Bundle (Hard Rule)**:
   - Whenever authoring, revising, plotting, or auditing a scientific manuscript, load all 5 together via `harness_skills`: `scientific-writing`, `graph-statistics`, `audit-article-jev`, `scientific-review`, and `visual-eval`.
   - Add topic companions only when matched: `+ gromacs` & `+ gromacs-audit` (MD simulation), `+ genomics` (WGS/WES/RNA-seq/variants), `+ vpa` & `+ smartdocs-manuscript` (journal selection & EndNote 21 CWYW `.docx`), `+ research-co-writer` (raw lab `.xlsx`/`.csv` co-authoring), `+ collect` (full-text/PDB/sequence retrieval).
3. **Mandatory Visual Evaluation Gate & Two-Tier `4K/8K` Pixel Inspection (Hard Rule)**:
   - Whenever any skill produces or edits visual outputs, enforce `visual-eval` (`v5.2`, `>= 92/100`, `>= 9.6/10.0` for manuscript figures, `0` Critical/Major, `0` overlaps) + direct pixel inspection via `read_file({ path, viewMode: "overview" })` and `1:1` `crop: { x, y, w, h }` (never rely on plain `read_file` without `viewMode`/`crop` on `>12 KB` images, which omits `b64Data` to save context tokens) + `media_vision` (`100%-res` `vi+en` OCR / `compare`) + explicit `Visual Evaluation:` summary before delivering to the user.

## Step 3: Purpose-Driven Skill Selection Matrix

### A. 3D Modeling, Game Characters, Texturing & Rigging

| User Goal / Signal | Primary Skill | Exact Purpose (What It Is Used For) | Deferred / Paired |
| :--- | :--- | :--- | :--- |
| 2.5D faction units, isometric/perspective sprite strips, Phase 1 front roster lineup | `game-character` | Two-Phase Faction-First 2.5D character pipeline: fast `#FFFFFF` front drafts + metric approval page + Human Gate -> Qwen 2.1 turnaround + MPFB2/Hunyuan3D + Rigging v3.1 + Cycles NPR 6-clip strips + MaxRects mobile atlas | `visual-eval`, `blender`, `rigging` |
| Blender `bpy` scripts, MPFB2/CharMorph human, retopo, hair/XPBD cloth, cosmetics, GN, Blender MCP (`:9876`) | `blender` | Production Blender 4.x/5.2/5.3 modeling, pure-quad retopology, UVs, realistic hair & cloth sim, layered human makeup, Cycles baking, GLB/FBX/USD export (`blender_human_kit.py`, `blender_qa_oracle.py`) | `visual-eval`, `rigging` |
| Python vertex/proportion sculpting on existing rigged FBX/character without breaking UVs/weights | `blender-sculpting` | Headless Blender 5.x radial-falloff Grab/Inflate/Laplacian/proportion sculpting on pre-rigged meshes (e.g. Mixamo `Ch46`, Chibi edits, sculpted hair/accessories) preserving UVs & bone weights | `blender`, `visual-eval` |
| Auto-rigging, bone weights, IK/FK control rig, rigid armor lock, SpringBone, Mixamo/VRM/UE5 retargeting | `rigging` | Autonomous 83-bone + 52-ARKit skeletal rigging (v3.2), Blender 5.2 IK/FK Control Rig, HardArmor Kabsch `0.000 mm` lock, Dirichlet Laplacian skinning, 3x3 ROM sheet & PDCA deformation repair (`rigging_pipeline_cli.py`) | `blender`, `visual-eval` |
| 2D concept/turnaround -> standalone 3D `.glb`/`.blend` character, creature, vehicle, or photoreal human | `2d-to-3d` | 4-track 2D-to-3D pipeline (Blender/GPU routed to `@Local MCP 2`): Track M `#7C7C7C` 2D layer-peel + per-part sub-asset 3D, Track A Dual-Scale `512^3` FlashVDM, Track B hard-surface, Track C `MPFB2` humans | `3D-texture`, `rigging`, `visual-eval` |
| 3D UV unwrapping, Hunyuan3D-Paint MVD, inverse UV pull-baking, Normal/AO/ORM maps, `.glb` lookdev QC | `3D-texture` | XAtlas dual-atlas (`Char_Head` 2K + `Char_Body` 4K), StableGen geodesic Dirichlet UV pull-baking, Cycles High-to-Low Tangent Normal & AO baking, glTF 2.0 ORM packing, empty-scene `.glb` QC | `visual-eval` |
| Direct Hunyuan3D 2.1 (`3.3B` DiT + PaintPBR) inference, 16 GB VRAM quantization, multi-view delighting | `hunyuan3d-2-1-human` | Dedicated Hunyuan3D 2.1 model execution, VRAM offload orchestration, and multi-view delighting/PBR generation | `blender`, `visual-eval` |

### B. Game Engineering, World Settlements & Interactive QA

| User Goal / Signal | Primary Skill | Exact Purpose (What It Is Used For) | Deferred / Paired |
| :--- | :--- | :--- | :--- |
| Godot 4 / GDScript, Phaser/Three.js game systems, A*/hex pathfinding, physics, combat/economy math, saves | `game-engineer` | Engine architecture, gameplay state machines, fixed-timestep physics, balance simulation (`balance_simulator.py`), OpenGame debug ledger, and `game_audit.py` | `ponytail`, `personaloop-gamer`, `visual-eval` |
| Newarth town/city/capital panoramas, 3D pinhole perspective terraces, curtain walls vs village barricades | `newarth-build` | Metric 3D architectural layout (`vfov 36-37 deg`), terrace-grid alignment, `>= 5.0 m` unobstructed forecourts, overhead UI bar rules, and blueprint-conditioned vistas | `game-engineer`, `visual-eval` |
| Human-like QA playtesting, UX friction, Fitts/Hick latency, rage-clicks, SUS score (levels 1-4) | `personaloop` | PersonaLoop v3.1 behavioral testing orchestrator (`+ personaloop-gamer` for games, `personaloop-officer` for forms/dashboards, `personaloop-artist` for visual/studio UIs) | `visual-eval`, `web-perf` |

### C. Coding, Architecture, Video, Audio & Visual Design

| User Goal / Signal | Primary Skill | Exact Purpose (What It Is Used For) | Deferred / Paired |
| :--- | :--- | :--- | :--- |
| `@Local MCP`, `@Local MCP 2`, `diBridge`, warm kernels, `[LOCAL_MEDIA:...]` | `local-workspace` | Computer MCP multi-node workspace routing, TokenEconomizer, redactor guard, and studio media delivery | `ponytail`, `visual-eval` |
| `< 250 LOC` bugfix, feature, script, minimal-diff TDD | `ponytail` | YAGNI root-cause coding discipline, WCAG AA `>= 4.5:1` contrast lock, and RED-GREEN TDD | `jev-notary` |
| `/goal`, `lwt-goal`, autonomous oracle test-until-pass loop | `goal` | Sandboxed PDCA loop with 3-tier Auto-Oracle validation until all invariants pass | `ponytail`, `jev-notary` |
| `>= 250 LOC` multi-file build, `/swarm`, `.worktrees/` lanes, flat-window run | `sdd-swarm` | Parallel SDD worktree lanes, file-backed briefs, Fable 5.2 step compaction, cross-model `@verifier` | `ponytail`, `jev-notary` |
| Concurrent Antigravity + Cloud Gemini workspace co-editing | `dual-harness-sync` | Shared file-claim locking and handoff digests to prevent cross-agent edit collisions | `local-workspace` |
| Repo architecture map, AST/SQL/`.env` blast radius, HTML explorer | `archify` | Deterministic cross-file knowledge graph, interactive HTML explorer, and NotebookLM sync | `ponytail` |
| Ed25519 + live SHA-256 code/manuscript attestation (`:11436`) | `jev-notary` | Out-of-process cryptographic verification gate (`code_audit: "jev"`) | - |
| Fast calibrated multimodal audit, concordance & routing (`gemini-decision-2`) | `gemini-decision` | Jev-compatible zero-output-token Decisions API gate (`noul`/`choice`/`score`, live disk SHA-256) used alongside any skill when requested | - |
| Commercial ad, AI V2V film, `.veproj.json`, 3D shot-previz, LTX-Video 2B (`:8490`) | `video-engineering` | Full multi-scene commercial/cinematic engineering, Blender 3D greybox previz, diffusion V2V mastering, OTIO/FFmpeg assembly, and 10-gate video QC | `visual-eval`, `local-workspace` |
| ComfyUI `:8388`/`:8189` MiniMax H3 multi-shot storyboard video | `minimax-h3-director` | 16 GB VRAM `comfy-aimdo` MiniMax H3 multi-shot storyboard-to-video execution | `visual-eval` |
| Multi-speaker audiobook/podcast `.vds`, `:8768` TTS WAV synthesis | `voice-director` | Dramatic `.vds` voice direction and resident 20-persona bilingual TTS synthesis | `local-workspace` |
| Comic, manga, webtoon, 12-layer SmartComic (`:8588`) page | `comic-author` | Sequential comic storyboarding, lettering, and 12-layer editable SmartComic/Qwen `:8288` pages | `visual-eval` |
| UI/UX design system, 6-axis theme dealer, Material 3 / HIG / desktop | `ui-ux-design` | Anti-sameness UI theming, anti-reskin diff gate, layout specs, and design/copy linters | `visual-eval`, `web-perf` |
| Playwright LCP/CLS/INP profiling on localhost or extension | `web-perf` | Synthetic pointer/INP dispatch, Web Vitals measurement, and trace capture | `visual-eval` |
| Commercial visual/character/UI/manuscript QA (`>= 92/100`), 4K ROI/OCR & media sorting | `visual-eval` | v5.2 Vision Engine v2.0 (`read_file` `viewMode:"overview"` + `1:1` `crop`/`tiles`/`contact_sheet`, `media_vision` 100%-res `vi+en` OCR, read-only mounts, 2-phase undoable sorting), `HANT_01..25`, `character_visual_oracle.py`, WCAG AA `>= 4.5:1`, `>= 9.6/10` figure gate | `gemini-decision` |
| Multi-layer `.ai`/`.eps`/`.svg` illustration, symmetry tile, DTG PNG | `vectorart` | v12.1 16-preset vector illustration, 17 symmetry tiles, and 16-gate pre-press CutContour compilation | `visual-eval` |
| Brand logo, wordmark, monogram, adaptive app icon | `logo-designer` | Dieter Rams minimal vector brand marks and 16px-to-4500px icon systems | `visual-eval` |
| OS-installable `.ttf`/`.otf` Vietnamese/Unicode typeface | `font-designer` | Shapely ray-cast diacritics and 320-pair Vietnamese GPOS collision-free font compilation | `visual-eval` |
| 50-60 layer digital/oil/2.5D impasto painting `.psd` | `painting` | Albedo-separated impasto normal shading, Laplacian foreground clearing, 300-DPI `.psd` | `visual-eval` |
| RAW photo grading, perspective height metrology, Qwen `:8288` portrait | `photomanip` | LightCraft RAW, projective metrology, face-locked portrait retouching, 4-layer `.psd` | `visual-eval` |
| Editable PowerPoint `.pptx` / Keynote presentation deck | `autoslide` | Automated structured slide deck generation (`autoslide_deck`) | `visual-eval` |
| Cloud Gemini SDK / Live API / Omni Video / BigQuery Data Apps | `gemini-api-dev` / `gemini-live-api-dev` / `gemini-omni-flash-api` / `building-data-apps` | Official `google-genai` SDK code (`gemini-api-dev`), WebSocket Live API (`gemini-live-api-dev`), `gemini-omni-1.1-flash` video (`gemini-omni-flash-api`), or React/Streamlit + BigQuery UIs (`building-data-apps`) | `ponytail` |

### D. Scientific Research, Bioinformatics, Simulation & Curriculum

| User Goal / Signal | Primary Skill | Exact Purpose (What It Is Used For) | Deferred / Paired |
| :--- | :--- | :--- | :--- |
| IMRaD manuscript drafting, revision, cover letter, journal prose | `scientific-writing` (+ 5-Skill Core Bundle) | Graph-engineered IMRaD synthesis & journal style; mandatorily co-loads `graph-statistics`, `audit-article-jev`, `scientific-review`, `visual-eval` | `+ vpa`, `+ smartdocs-manuscript` |
| 600-1200 DPI biostatistics/MD plots, SuperPlots, stat brackets | `graph-statistics` | `pub_graphics_engine.py` with `decollide_stat_brackets()`, `.xlsx`/`.gridcraft` export, and `>= 9.6/10` figure gatekeeper | `visual-eval` |
| Raw-data-to-manuscript numerical concordance & Jev audit | `audit-article-jev` | Verifies every number/p-value in text/tables against raw data with Ed25519 Jev attestation | `jev-notary` |
| Referee peer review, SciFlow v3.3 discourse & DOI/stat critique | `scientific-review` | 5-phase critical peer review, X-Ray flow audit, and AMA/APA/Elsevier/Wiley copyediting | `vpa` |
| Co-writing empirical biology/computational paper from raw `.xlsx`/`.csv` | `research-co-writer` | Section-by-section empirical co-authoring with mechanistic control gatekeeping | `smartdocs-manuscript` |
| EndNote 21 `.enl`/`.Data` CWYW `.docx`/`.pdf` manuscript build | `smartdocs-manuscript` | Automated lit crawl + OOXML `.docx` serializer with live EndNote CWYW fields | `vpa`, `jev-notary` |
| Scimago Q1-Q4, Scopus, NAFOSTED, `$0 APC` journal match, DOI audit | `vpa` | Deterministic SQLite FTS5 + CrossRef journal verification, OA-flip check, and submission bundling | `smartdocs-manuscript` |
| Retrieve PDFs, preprints, protocols, sequences, PDB/AlphaFold structures | `collect` | Multi-material scientific collector with cascading fallbacks and provenance tracking | `scientific-writing` |
| GROMACS `.mdp`, MD simulation setup, trajectory analysis & QC | `gromacs` + `gromacs-audit` | GROMACS workflow execution (`gromacs`) paired with LIVE-COMS anti-fabrication thermodynamic auditing (`gromacs-audit`) | `graph-statistics` |
| WGS/WES/RNA-seq, variant calling, genomics bioinformatics | `genomics` | End-to-end genomics alignment, variant interpretation, and multi-omics QC | `graph-statistics` |
| Multi-chapter book, textbook, or monograph continuity | `book-continuity-ledger` | Dual Canon + Ledger continuity tracking across multi-chapter books | `smartdocs-manuscript` |
| University OBE curriculum (`CTDT`, `PEO/PLO/CLO`, `BM05`/`BM06`) | `sce` | Academic OBE pedagogy, IPM progression auditing, and syllabus authoring | `curriculumn-skill-sce-system` |
| Smart Curriculum Editor TS/JSON (`ToolAddSubject`, `CourseID`) | `curriculumn-skill-sce-system` | SCE TypeScript/IndexedDB schema transforms and 11-module atomic JSON import | `ponytail`, `sce` |
| Classical Vietnamese Tu Vi Dau So chart & van han analysis | `luan-giai-dau-so` | Solar-to-Lunar chart construction, mandatory Stage-2 ASCII confirmation, and interpretation | - |

## Step 4: Dynamic Unloading & Quality Floor

1. **Ephemeral Subagent Unloading**: Delegate one-off heavy specialist tasks (`>= 1,500` tokens) to `subagent_exec` / `invoke_subagent`, or call `harness_skills({ action: "unload", skill: "<name>" })` when switching domains.
2. **Non-Negotiable Quality Floor**: Never bypass Jev Notary attestation (`code_audit: "jev"`), WCAG AA `>= 4.5:1` high-contrast intentional button contrast (never forced plain B/W), `visual-eval >= 92/100` (`>= 9.6/10.0` for manuscript figures), direct `read_file` visual inspection, or bare `[LOCAL_MEDIA:...]` lines.
