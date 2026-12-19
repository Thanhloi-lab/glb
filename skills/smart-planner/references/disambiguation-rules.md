# Skill Disambiguation Rules (`smart-planner` v2.5)

Use these boundary rules whenever a request touches overlapping domains so `smart-planner` selects the exact right primary skill for the right purpose:

## 1. 3D, Character, Sculpting, Texturing & Rigging Family

- **`game-character` (`v2.0`, Blender/GPU routed to `@Local MCP 2`)**: Select when producing **2.5D isometric/perspective game characters, faction rosters (e.g. Newarth / Goddess Arena), or animated 2D sprite strips/atlases from 3D rigs**. Governs the Two-Phase Faction-First workflow (Phase 1 fast `#FFFFFF` front-view drafts + `matte_white_bg.py` + `build_faction_approval_page.py` metric lineup + Human Gate -> Phase 2 Qwen 2.1 turnaround + 3D assembly + Rigging v3.2 + Cycles NPR Track A 11-state strips + MaxRects mobile atlas).
- **`2d-to-3d` (`v2.1.0`, Blender/GPU routed to `@Local MCP 2`)**: Select when converting 2D concept art or orthographic sheets into **standalone 3D `.glb`/`.blend` game or film meshes**: Track M `#7C7C7C` 2D layer-peeling + 12-15 full-frame per-part sub-assets + axial hat/grooming views (default for realistic clothed/armored heroes), Track A Dual-Scale `512^3` FlashVDM + C2 neck fusion, Track B articulated hard-surface vehicles/fortifications, or Track C photorealistic MPFB2 digital humans.
- **`hunyuan3d-2-1-human`**: Select specifically when configuring, quantizing (`16 GB` VRAM offload), delighting, or debugging **Hunyuan3D 2.1 (`3.3B` DiT + PaintPBR)** neural multi-view reconstruction directly.
- **`blender` (`v3.0`)**: Select for **direct Blender 4.x/5.2/5.3 `bpy` scripting, warm Blender kernel tasks, or live Blender MCP (`:9876`) scene work** - MPFB2/CharMorph human creation, pure-quad retopology (`retopo_pure_quad`), UV unwrapping, realistic hair grooming & XPBD cloth sim, layered human cosmetics/makeup, Geometry Nodes, Cycles baking, and `.glb`/`.fbx`/`.usd` QA (`blender_human_kit.py`, `blender_qa_oracle.py`).
- **`blender-sculpting` (`v2.1.0`)**: Select when **modifying proportions or sculpting organic details/accessories onto an already-rigged character mesh/FBX** (e.g. Mixamo `Ch46`, Chibi scaling, ponytail/clothing flare) in headless Blender 5.x using deterministic Python radial-falloff/Laplacian vertex deformers **without destroying existing UV maps or bone weights**.
- **`3D-texture`**: Select when the mesh geometry already exists and the goal is **UV parameterization, neural multi-view texture painting, inverse UV pull-baking, PBR map baking, or `.glb` material QC** (XAtlas dual-atlas `Char_Head` 2K + `Char_Body` 4K, Hunyuan3D-Paint MVD, StableGen geodesic Dirichlet UV pull-baking, Cycles High-to-Low Tangent Normal & AO baking, glTF 2.0 ORM packing, empty-scene `.glb` re-import QC).
- **`rigging` (`v3.2`, Blender routed to `@Local MCP 2`)**: Select when the goal is **skeletal rigging, skinning weight repair, rigid armor attachment, dynamic secondary bones, Animator IK/FK control rigs, or animation retargeting** (`rigging_pipeline_cli.py`, `rig_anim_oracle.py`: 83-bone schema + 52-ARKit morphs, HardArmor Kabsch `0.000 mm` warp lock, Dirichlet Laplacian skinning, SpringBone, Mixamo/Rigify/CloudRig/VRM/UE5 retargeting, and 3x3 ROM QC contact sheets).

## 2. Game Engineering vs. Settlement Building vs. Character Production vs. Playtesting

- **`game-engineer`**: Engine code, architecture, GDScript/Godot 4 and Phaser/Three.js gameplay systems, fixed-timestep physics, A*/hex pathfinding, combat/economy balance simulation, save/netcode serialization, and OpenGame living debug ledgers.
- **`newarth-build`**: Architectural environment & settlement vista design (`village`, `city`, `capital`) - metric 3D pinhole-perspective layout (`vfov 36-37 deg`), terrace-grid alignment, `>= 5.0 m` unobstructed forecourts, curtain walls vs open village barricades, and overhead UI bar clearance.
- **`game-character`**: Unit/hero roster visual design, 3D-to-2.5D Cycles NPR combat animation strips, and mobile sprite atlases.
- **`personaloop` / `personaloop-gamer`**: Post-implementation human-behavior playtesting, Fitts/Hick input feel, rage-click detection, learnability (Run 1 vs Run 2), and HUD overlap QA.

## 3. Coding, Autonomous Loops, Swarms & Dual-Harness Sync

- **`ponytail` (`v2.4`)**: Default minimal-diff YAGNI & falsifiable RED-GREEN TDD discipline for single-file or `< 250 LOC` bugfixes, features, and refactors.
- **`goal` (`v2.3`)**: Single-target autonomous PDCA test-until-pass loop (`/goal`, `lwt-goal`) driven by a 3-tier deterministic Auto-Oracle.
- **`sdd-swarm` (`v1.0`)**: Multi-file (`>= 250 LOC`) parallel engineering, repo-wide audits, `/swarm`, or 20-50+ step runs requiring disjoint `.worktrees/<plan>/<lane>` isolation, file-backed SDD briefs, Fable 5.2 flat-window compaction (`step_record`/`step_recap`), and cross-model `@verifier` review.
- **`dual-harness-sync`**: Co-execution lock and peer-digest protocol when Antigravity Local and Cloud Gemini actively share a workspace.
- **`archify` (`v1.3`)**: Read-only cross-file AST/SQL/`.env` dependency mapping and interactive HTML architecture explorer before touching unfamiliar multi-module systems.

## 4. Video, Cinematic, Audio & Gemini Multimodal SDKs

- **`video-engineering` (`v3.2`)**: Full multi-scene commercial ad, product showcase, or AI V2V film production (`VideoCraft :8490`) using `.veproj.json` manifests, Blender 5.2 greybox 3D shot-previz, LTX-Video 2B / Seedance diffusion mastering, OpenTimelineIO/FFmpeg editing, and 10-gate video QC.
- **`minimax-h3-director` (`v2.1`)**: Direct ComfyUI `:8388`/`:8189` MiniMax H3 16 GB VRAM `comfy-aimdo` multi-shot storyboard-to-video rendering.
- **`voice-director` (`v3.0`)**: `48 kHz` cloned-voice science/documentary podcast direction (`18.49h` Prosody-RAG closed-loop `SPS`, Exact-Ratio Glottal `PS-WSOLA`, `2.5 ms` unscripted word-delay excision, connected Latin/English IPA, 5-Act staging & `-31.5 dB` lo-fi bed; GPU routed to `@Local MCP 2`) plus multi-speaker `.vds` 20-persona audiobooks (`:8768`).
- **`gemini-omni-flash-api` vs `gemini-live-api-dev` vs `gemini-api-dev`**: Software SDK skills for writing Python/TS code against `google-genai` - `gemini-omni-flash-api` for `gemini-omni-1.1-flash` video generation/editing, `gemini-live-api-dev` for real-time WebSocket bidirectional audio/video streaming, and `gemini-api-dev` for text/chat/function-calling/structured output.

## 5. Scientific Writing Core Bundle, Literature, Simulation & Genomics

- **Mandatory 5-Skill Scientific Writing Core Bundle** (always co-loaded for manuscript drafting/revision/figures/audits):
  1. **`scientific-writing` (`v3.2`)**: IMRaD narrative synthesis, journal house style, and citation integration.
  2. **`graph-statistics` (`v2.5`)**: 600-1200 DPI publication figures (`pub_graphics_engine.py`, `decollide_stat_brackets()`, `>= 9.6/10` figure gatekeeper).
  3. **`audit-article-jev`**: Raw-data-to-manuscript numerical traceability + Ed25519 Jev Notary verification.
  4. **`scientific-review` (`v3.2`)**: 5-phase critical referee review, SciFlow v3.2 discourse check, and copyediting.
  5. **`visual-eval` (`v5.2`)**: Commercial & publication visual gate (`>= 92/100` + zero AABB collisions + Vision Engine v2.0 Two-Tier `read_file` `viewMode: "overview"` / `1:1` `crop` & `media_vision` 100%-res `vi+en` OCR).
- **Specialized Academic Companions**:
  - **`research-co-writer`**: Interactive section-by-section empirical paper co-authoring from raw lab `.xlsx`/`.csv` tables before manuscript compilation.
  - **`smartdocs-manuscript`**: Automated OOXML `.docx`/`.pdf` assembly with live SQLite EndNote 21 `.enl`/`.Data` CWYW citation fields.
  - **`vpa`**: Scimago Q1-Q4 / Scopus / NAFOSTED journal selection, `$0 APC` vs Gold OA filtering, CrossRef OA-flip detection, and submission bundling.
  - **`collect`**: Downloading peer-reviewed PDFs, preprints, protocols, FASTA sequences, and 3D PDB/AlphaFold structures.
  - **`gromacs` + `gromacs-audit`**: GROMACS MD simulation execution (`gromacs`) + LIVE-COMS thermodynamic/convergence anti-fabrication auditing (`gromacs-audit`).
  - **`genomics`**: WGS/WES/RNA-seq alignment, variant calling, and bioinformatics QC.

## 6. 2D Vector, Logo, Font, Painting, Photo, Comic & UI Design

- **`vectorart` (`v12.1`)**: Artistic multi-layer `.ai`/`.eps`/`.svg` vector illustrations, POD DTG T-shirt graphics, and 17 crystallographic symmetry tiles.
- **`logo-designer` (`v32.0`)**: Minimalist brand marks, pure wordmarks, superellipse monograms, and adaptive app icons.
- **`font-designer` (`v7.0`)**: OS-installable `.ttf`/`.otf` Vietnamese/Unicode typefaces with ray-cast diacritics and bigram GPOS kerning.
- **`painting` (`v8.0`)**: 55-layer digital/oil/impasto brush synthesis (`.psd`) vs **`photomanip` (`v14.1`)**: LightCraft RAW photo grading, projective height metrology, Qwen `:8288` portrait retouching, and DINOv2-AVA neural gallery curation (`media_vision` 2-phase undoable sorting) vs **`visual-eval` (`v5.2`)**: cross-domain `>= 92/100` QA gate, 4K/8K `read_file` `viewMode`/`crop`/`contact_sheet`, 100%-res `vi+en` OCR, and read-only external photo mounts.
- **`comic-author`**: Sequential multi-panel comic/manga/webtoon pages (`SmartComic :8588` 12-layer editable format).
- **`ui-ux-design` (`v3.1`)**: Web, mobile, desktop, and game UI theming, 6-axis anti-sameness direction dealing, and WCAG AA `>= 4.5:1` intentional button tokens (never forced plain B/W).

## 7. University OBE Curriculum (`sce` vs. `curriculumn-skill-sce-system`)

- **`sce`**: Academic OBE curriculum pedagogy (`PEO/PLO/PPC/CLO`, IPM matrices, `BM05`/`BM06` syllabi).
- **`curriculumn-skill-sce-system`**: TypeScript/IndexedDB code & JSON schema pipeline (`ToolAddSubject` 11-module import, FNV-1a `CourseID` sanitization).
