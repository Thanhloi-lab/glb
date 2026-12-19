// Separated Smart Planner v2.5 skill purpose catalog, intent routing rules, disambiguations & chains.
export const SMART_PLANNER_PURPOSE_INDEX = Object.freeze({
  'smart-planner': { category: 'coding-mcp', chainsTo: ['local-workspace', 'ponytail', 'visual-eval'], purpose: 'Turn-1 intent classification, overlapping skill disambiguation, and stage-gated companion pairing' },
  'local-workspace': { category: 'coding-mcp', chainsTo: ['ponytail', 'visual-eval', 'ecosystem-toolkit'], purpose: 'Computer MCP multi-node workspace routing, TokenEconomizer, Vision Engine v2.0 Two-Tier 4K/8K media inspection & read-only mounts, warm kernels, redactor guard, and [LOCAL_MEDIA] delivery' },
  'ecosystem-toolkit': { category: 'coding-mcp', chainsTo: ['local-workspace', 'ponytail'], purpose: 'v8.0 complementary toolkit: agent-desktop headless UI, agent-browser & chrome-devtools debugging, sg/ast-grep structural refactor, rtk CLI compression, egress-proxy phantom-token firewall, MCP Apps/ETag/DPoP, and evidence-linked provenance/recipes' },
  ponytail: { category: 'coding-mcp', chainsTo: ['jev-notary', 'local-workspace'], purpose: 'Minimal-diff YAGNI, root-cause debugging, #fff/#000 contrast lock, and RED-GREEN TDD for <250 LOC tasks' },
  goal: { category: 'coding-mcp', chainsTo: ['ponytail', 'local-workspace'], purpose: '3-tier oracle test-until-pass PDCA loop -> minimal-diff YAGNI & Jev Notary Ed25519 attestation' },
  'sdd-swarm': { category: 'coding-mcp', chainsTo: ['ponytail', 'local-workspace', 'jev-notary'], purpose: 'Disjoint worktree lanes + file-backed SDD briefs + Fable 5.2 flat-window state -> cross-model @verifier & Jev Notary' },
  'dual-harness-sync': { category: 'coding-mcp', chainsTo: ['local-workspace'], purpose: 'Shared-workspace file-claim locking and handoffs between Antigravity Local and Cloud Gemini' },
  archify: { category: 'coding-mcp', chainsTo: ['ponytail', 'local-workspace'], purpose: 'Cross-file/SQL/.env blast-radius graph -> surgical minimal-diff code modification' },
  'jev-notary': { category: 'coding-mcp', chainsTo: ['local-workspace'], purpose: 'Out-of-process Ed25519 + live disk SHA-256 cryptographic attestation (:11436) for code and manuscripts' },
  'gemini-decision': { category: 'video-multimodal-qa', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Zero-output-token Gemini Decision 2 (gemini-decision-2) source validation, full-res media tie-breaking (classifyMediaWithDecision), A/B ranking, and live SHA-256 visual/code QA' },
  'game-character': { category: '3d-character-game', chainsTo: ['visual-eval', 'blender', 'rigging'], purpose: 'Two-Phase Faction-First 2.5D character & sprite-strip production (white-BG front lineup + human gate -> Qwen turnaround + 3D + Rigging v3.1 + Cycles NPR strips + mobile atlas)' },
  blender: { category: '3d-character-game', chainsTo: ['rigging', '3D-texture', 'visual-eval'], purpose: 'Blender 4.x/5.2/5.3 bpy & Blender MCP (:9876) toolkit for MPFB2/CharMorph humans, pure-quad retopo, UVs, hair/XPBD cloth sim, cosmetics, GN, Cycles baking, and GLB/FBX/USD export' },
  'blender-sculpting': { category: '3d-character-game', chainsTo: ['blender', 'visual-eval'], purpose: 'Headless Blender 5.x radial-falloff/Laplacian Python vertex sculpting on pre-rigged FBX/character meshes without breaking existing UVs or bone weights' },
  rigging: { category: '3d-character-game', chainsTo: ['blender', 'visual-eval'], purpose: 'Autonomous 83-bone + 52-ARKit skeletal auto-rigging (v3.2, Blender routed to @Local MCP 2), Blender 5.2 IK/FK Control Rig, HardArmor 0.000mm Kabsch lock, SpringBone, Mixamo/Rigify/VRM/UE5 retargeting, and 3x3 ROM QC' },
  '2d-to-3d': { category: '3d-character-game', chainsTo: ['3D-texture', 'rigging', 'visual-eval'], purpose: '2D concept/turnaround to standalone rigged 3D .glb/.blend mesh (Track M #7C7C7C 2D layer-peel + per-part sub-assets, Track A Dual-Scale FlashVDM, Track B hard-surface, Track C MPFB2 humans; Blender/GPU routed to @Local MCP 2)' },
  '3D-texture': { category: '3d-character-game', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Per-part multi-UDIM & XAtlas UVs, tiled weave/leather micro-normals, Hunyuan3D-Paint MVD, StableGen Dirichlet UV pull-baking, Cycles 16-bit Normal/AO baking, ORM packing, and .glb QC (routed to @Local MCP 2)' },
  'hunyuan3d-2-1-human': { category: '3d-character-game', chainsTo: ['blender', 'visual-eval'], purpose: 'Dedicated Hunyuan3D 2.1 (3.3B DiT + PaintPBR) multi-view 3D reconstruction, 16GB VRAM quantization/offload, and delighting' },
  'game-engineer': { category: '3d-character-game', chainsTo: ['ponytail', 'personaloop', 'visual-eval'], purpose: 'Full-lifecycle Godot 4 (GDScript) & Web (Phaser/Three.js) architecture, fixed-timestep physics, A*/hex pathfinding, combat/economy simulation, saves/netcode, and OpenGame debug ledger' },
  'newarth-build': { category: '3d-character-game', chainsTo: ['game-engineer', 'visual-eval'], purpose: 'Metric 3D pinhole-perspective settlement vistas (village/city/capital), terrace-grid alignment, >=5.0m forecourts, and curtain-wall vs barricade defense rules' },
  personaloop: { category: 'video-multimodal-qa', chainsTo: ['visual-eval', 'web-perf'], purpose: 'Human-behavior UX/playtest diagnostics (Shannon-Fitts, Hick load, rage-clicks, Run 1 vs 2 learnability, SUS score) across levels 1-4' },
  'personaloop-testing-agent': { category: 'video-multimodal-qa', chainsTo: ['visual-eval'], purpose: 'Offline multi-persona PersonaLoop orchestrator across web, Android, desktop, and Godot apps' },
  'personaloop-gamer': { category: 'video-multimodal-qa', chainsTo: ['visual-eval'], purpose: 'Gamer persona playtesting for combat feel, frame pacing, controls, and HUD overlap' },
  'personaloop-officer': { category: 'video-multimodal-qa', chainsTo: ['visual-eval'], purpose: 'Officer persona QA for forms, admin tables, spreadsheets, and enterprise workflows' },
  'personaloop-artist': { category: 'video-multimodal-qa', chainsTo: ['visual-eval'], purpose: 'Artist persona audit for creative studios, typography, #fff/#000 contrast, and alignment' },
  'video-engineering': { category: 'video-multimodal-qa', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Modular .veproj.json commercial & AI V2V film production (:8490), Blender 3D greybox shot-previz, LTX-Video 2B / Seedance mastering, OTIO/FFmpeg editing, and 10-gate video QC' },
  'minimax-h3-director': { category: 'video-multimodal-qa', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Blender 5.2 3D previz + Qwen storyboard plates -> Film-Strip MiniMax H3 production (:8388/:8189)' },
  'voice-director': { category: 'video-multimodal-qa', chainsTo: ['local-workspace'], purpose: '48 kHz cloned-voice podcast mastering (18.49h Prosody-RAG + Exact Glottal PS-WSOLA + 2.5ms delay excision + Latin/EN IPA + -31.5dB lo-fi bed, GPU routed to @Local MCP 2) & 5-Act .vds 20-persona audiobooks (:8768)' },
  'comic-author': { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Sequential comic/manga/webtoon storyboarding, lettering, and 12-layer editable SmartComic (:8588) page compilation' },
  'ui-ux-design': { category: 'visual-art-design', chainsTo: ['visual-eval', 'web-perf'], purpose: 'UI/UX design intelligence (v3.1), 6-axis anti-sameness theme dealer, anti-reskin diff gate, Material 3 / HIG / desktop layouts, and copy/design linters' },
  'web-perf': { category: 'coding-mcp', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Playwright LCP/CLS/INP Web Vitals trace -> >=92/100 #fff/#000 interface evaluation' },
  'visual-eval': { category: 'visual-art-design', chainsTo: ['local-workspace', 'gemini-decision'], purpose: 'v5.2 >=92/100 commercial visual gate, Vision Engine v2.0 (Two-Tier overview + 1:1 ROI crop/tiles/contact_sheet, 100%-res vi+en OCR, read-only mounts, 2-phase undoable sorting), HANT_01..25 anatomy & character_visual_oracle.py, UI contrast, and >=9.6/10 figure gate' },
  vectorart: { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: '16-preset vector illustration & 16-gate pre-press QC -> >=92/100 visual gate + bare [LOCAL_MEDIA]' },
  'logo-designer': { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Vector emblem/wordmark compilation (.ai/.svg/.pdf) -> >=92/100 visual gate + bare [LOCAL_MEDIA]' },
  'font-designer': { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Vietnamese Unicode .ttf/.otf compilation -> specimen board >=92/100 visual gate' },
  painting: { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Kubelka-Munk / impasto layered .psd synthesis -> >=92/100 visual gate + [LOCAL_MEDIA:compare]' },
  photomanip: { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'v14.1 LightCraft RAW / perspective metrology / Qwen Studio / DINOv2-AVA neural gallery curation & media_vision 2-phase undoable photo sorting -> >=92/100 visual gate' },
  autoslide: { category: 'visual-art-design', chainsTo: ['visual-eval', 'local-workspace'], purpose: 'Editable PowerPoint (.pptx) & Keynote presentation generation' },
  'scientific-writing': { category: 'academic-bio-sim', chainsTo: ['graph-statistics', 'audit-article-jev', 'scientific-review', 'visual-eval'], purpose: 'Graph-engineered IMRaD scientific prose & journal house style (mandatorily paired with the 5-skill Scientific Writing Core Bundle)' },
  'graph-statistics': { category: 'academic-bio-sim', chainsTo: ['visual-eval', 'smartdocs-manuscript'], purpose: '3-round PDCA publication figure + .gridcraft/.xlsx -> >=92/100 visual gate -> manuscript embedding' },
  'audit-article-jev': { category: 'academic-bio-sim', chainsTo: ['jev-notary', 'scientific-review'], purpose: 'Empirical raw-data-to-manuscript numerical concordance audit with mandatory Ed25519 Jev Notary attestation' },
  'scientific-review': { category: 'academic-bio-sim', chainsTo: ['smartdocs-manuscript', 'graph-statistics'], purpose: 'Methodological/statistical/DOI referee audit -> targeted manuscript & figure revision' },
  'research-co-writer': { category: 'academic-bio-sim', chainsTo: ['smartdocs-manuscript', 'graph-statistics', 'scientific-review'], purpose: '7-phase empirical life-sciences co-authoring -> CWYW compilation -> statistical & referee critique' },
  'smartdocs-manuscript': { category: 'academic-bio-sim', chainsTo: ['graph-statistics', 'visual-eval', 'scientific-review'], purpose: 'OpenAlex/PubMed retrieval + EndNote 21 CWYW .docx/.pdf + Jev Notary concordance -> peer review audit' },
  vpa: { category: 'academic-bio-sim', chainsTo: ['smartdocs-manuscript', 'scientific-review'], purpose: 'Deterministic Scimago Q1-Q4 / Scopus / NAFOSTED journal matching, $0 APC vs Gold OA filtering, CrossRef OA-flip check, and bundling' },
  collect: { category: 'academic-bio-sim', chainsTo: ['scientific-writing', 'smartdocs-manuscript'], purpose: 'Autonomous scientific collector for full-text PDFs, preprints, protocols, sequences, and 3D PDB/AlphaFold structures' },
  gromacs: { category: 'academic-bio-sim', chainsTo: ['gromacs-audit', 'graph-statistics'], purpose: 'GROMACS molecular dynamics compilation, .mdp setup, simulation execution, and trajectory analysis' },
  'gromacs-audit': { category: 'academic-bio-sim', chainsTo: ['graph-statistics', 'audit-article-jev'], purpose: 'LIVE-COMS anti-fabrication thermodynamic, equilibration, and convergence auditor for GROMACS MD' },
  genomics: { category: 'academic-bio-sim', chainsTo: ['graph-statistics', 'scientific-writing'], purpose: 'WGS/WES/RNA-seq alignment, variant calling, and multi-omics bioinformatics QC' },
  'book-continuity-ledger': { category: 'academic-bio-sim', chainsTo: ['smartdocs-manuscript', 'local-workspace'], purpose: 'Partitioned Canon + Ledger Gemini Notebooks -> multi-chapter CWYW compilation & Jev concordance' },
  sce: { category: 'curriculum-obe', chainsTo: ['curriculumn-skill-sce-system', 'local-workspace'], purpose: 'OBE PEO/PLO/CLO/IPM academic design -> SCE JSON schema export & validation' },
  'curriculumn-skill-sce-system': { category: 'curriculum-obe', chainsTo: ['sce', 'ponytail', 'local-workspace'], purpose: 'SCE JSON import/export & NFC CourseID audit -> minimal-diff TypeScript/JSON verification' },
  'luan-giai-dau-so': { category: 'curriculum-obe', chainsTo: [], purpose: 'Deterministic Vietnamese Tu Vi Dau So chart construction, Stage-2 ASCII confirmation, and interpretation' }
});

export const DEFAULT_SKILL_CHAINS = Object.freeze(
  Object.fromEntries(Object.entries(SMART_PLANNER_PURPOSE_INDEX).map(([k, v]) => [k, { chainsTo: v.chainsTo, stageRole: v.purpose }]))
);

export const SMART_PLANNER_RULES = [
  { re: /\b(game[- ]character|2\.5d\s+character|faction[- ]first|faction\s+roster|sprite\s+strip|matte_white_bg|build_faction_approval_page|goddess\s+arena)\b/i, primary: ['game-character'], deferred: ['visual-eval', 'blender', 'rigging'] },
  { re: /\b(blender[- ]sculpting|sculpt.*rigged|mixamo.*ch46|radial\s+falloff\s+sculpt|preserve.*uv.*sculpt)\b/i, primary: ['blender-sculpting'], deferred: ['blender', 'visual-eval'] },
  { re: /\b(rigging|auto[- ]?rig\w*|rigging_pipeline_cli|rig_anim_oracle|armature|skinning\s+weight\w*|bone\s+roll\w*|ik\/fk|control\s+rig|springbone|retarget\w*|mixamo|rigify|cloudrig|arkit|hardarmor|kabsch)\b/i, primary: ['rigging'], deferred: ['blender', 'visual-eval'] },
  { re: /\b(blender|\bbpy\b|mpfb2?|charmorph|blender_human_kit|blender_qa_oracle|geometry\s+nodes|xpbd\s+cloth|hair\s+grooming|human\s+cosmetics|retopo_pure_quad|9876)\b/i, primary: ['blender'], deferred: ['visual-eval', 'rigging'] },
  { re: /\b(2d[- ]to[- ]3d|concept\s+to\s+3d|turnaround\s+to\s+3d|flashvdm|track_c_realistic_human|roi\s+qem)\b/i, primary: ['2d-to-3d'], deferred: ['3D-texture', 'rigging', 'visual-eval'] },
  { re: /\b(3d[- ]texture|xatlas|uv\s+pull[- ]?bak\w*|hunyuan3d[- ]paint|stablegen|orm\s+pack\w*|tangent\s+normal.*bake|empty[- ]scene.*glb)\b/i, primary: ['3D-texture'], deferred: ['visual-eval'] },
  { re: /\b(hunyuan3d[- ]2[._-]1|hy3dgen|paintpbr|3\.3b\s+dit)\b/i, primary: ['hunyuan3d-2-1-human'], deferred: ['blender', 'visual-eval'] },
  { re: /\b(game[- ]engineer|godot\s*4|\bgdscript\b|phaser|hex\s+pathfinding|a\*\s*pathfinding|fixed[- ]timestep|balance_simulator|opengame|game_audit)\b/i, primary: ['game-engineer'], deferred: ['ponytail', 'personaloop-gamer'] },
  { re: /\b(newarth[- ]build|settlement\s+panorama|pinhole\s+perspective|terrace[- ]grid|curtain\s+wall\w*|forecourt\s+clearance|village\s+barricade\w*)\b/i, primary: ['newarth-build'], deferred: ['game-engineer', 'visual-eval'] },
  { re: /\b(video[- ]engineering|videocraft|\.veproj|8490|ltx[- ]video|seedance|\bv2v\b|3d\s+previz|commercial\s+ad|opentimelineio)\b/i, primary: ['video-engineering'], deferred: ['visual-eval', 'local-workspace'] },
  { re: /\b(comic[- ]author|comicmaster|smartcomic|8588|manga|webtoon|graphic\s+novel|speech\s+balloon\w*)\b/i, primary: ['comic-author'], deferred: ['visual-eval'] },
  { re: /\b(scientific[- ]writing|\bimrad\b|write\s+(?:a\s+)?(?:scientific\s+)?(?:paper|manuscript|article)|journal\s+revision|cover\s+letter.*journal)\b/i, primary: ['scientific-writing', 'graph-statistics', 'audit-article-jev', 'scientific-review', 'visual-eval'], deferred: ['vpa', 'smartdocs-manuscript'] },
  { re: /\b(audit[- ]article[- ]jev|numerical\s+traceability|empirical\s+concordance|manuscript.*jev)\b/i, primary: ['audit-article-jev'], deferred: ['jev-notary', 'scientific-review'] },
  { re: /\b(gromacs|gromacs[- ]audit|\.mdp\b|\bgmx\b|molecular\s+dynamics|\brmsd\b|\brmsf\b)\b/i, primary: ['gromacs', 'gromacs-audit'], deferred: ['graph-statistics'] },
  { re: /\b(genomics|\bwgs\b|\bwes\b|rna[- ]?seq|variant\s+calling|\bvcf\b|\bfastq\b|alphagenome)\b/i, primary: ['genomics'], deferred: ['graph-statistics'] },
  { re: /@local mcp|dibridge|bridge\.mjs|batch_action|local workspace|mcp server/i, primary: ['local-workspace'], deferred: ['ecosystem-toolkit'] },
  { re: /\b(agent-desktop|agent-browser|chrome-devtools|ast-grep|\bsg\b|rtk|iron-proxy|egress-proxy|phantom[- ]token|mcp[- ]apps|ext-apps|dpop|etag|context7|serena|ecosystem-cli|provenance|tool[- ]recipe)\b/i, primary: ['ecosystem-toolkit'], deferred: ['local-workspace', 'ponytail'] },
  { re: /\b(sdd-swarm|\/swarm|subagent-driven|flat[- ]window|adversarial verifier|worktree lane)\b/i, primary: ['sdd-swarm', 'ponytail'], deferred: ['jev-notary'] },
  { re: /(\/goal|lwt-goal|lwt_goal|test-until-pass|oracle loop)/i, primary: ['goal', 'ponytail'], deferred: [] },
  { re: /\b(dual-harness|co-execution|file claim|antigravity sync)\b/i, primary: ['dual-harness-sync'], deferred: [] },
  { re: /\b(archify|graphify|knowledge graph|architecture explorer|foreign key|dependency map)\b/i, primary: ['archify'], deferred: [] },
  { re: /\b(jev|notary|ed25519|attestation|11436)\b/i, primary: ['jev-notary'], deferred: [] },
  { re: /\b(ui\/ux|design system|glassmorphism|theme dealer|wireframe layout|material 3)\b/i, primary: ['ui-ux-design'], deferred: ['visual-eval'] },
  { re: /\b(web-perf|web vitals|lcp|cls|inp\b|layout thrash|playwright trace)\b/i, primary: ['web-perf'], deferred: ['visual-eval'] },
  { re: /\b(gemini[- ]decision|decisions?\s+api|decision[- ]2|classifyMediaWithDecision)\b/i, primary: ['gemini-decision'], deferred: ['visual-eval'] },
  { re: /\b(visual_eval|visual-eval|media_vision|character_visual_oracle|human_anatomy_oracle|contact_sheet|curate_plan|curate_apply|mount_add|screenshot audit|pixel forensics|commercial gate|roi\s+crop|4k\s+ocr|vietnamese\s+ocr)\b/i, primary: ['visual-eval'], deferred: ['local-workspace'] },
  { re: /\b(sort\s+(?:local\s+)?(?:photos?|images?|media|gallery)|deduplicat\w+\s+(?:photos?|images?)|burst\s+photos?|gallery\s+curat\w*)\b/i, primary: ['visual-eval', 'photomanip'], deferred: ['local-workspace'] },
  { re: /\b(personaloop|human[- ]behavior|test like a human|sus score|rage[- ]?click|fitts|gamer level|officer level|artist level)\b/i, primary: ['personaloop'], deferred: ['visual-eval'] },
  { re: /\b(logo|wordmark|monogram|adaptive icon|brand mark)\b/i, primary: ['logo-designer'], deferred: ['visual-eval'] },
  { re: /\b(vectorart|vector illustration|\.ai\b|\.eps\b|cutcontour|dtg|t-shirt|engraving)\b/i, primary: ['vectorart'], deferred: ['visual-eval'] },
  { re: /\b(font|typeface|\.ttf\b|\.otf\b|diacritics|vietnamese unicode|glyph)\b/i, primary: ['font-designer'], deferred: ['visual-eval'] },
  { re: /\b(painting|impasto|oil paint|watercolor|kubelka|\.psd\b)\b/i, primary: ['painting'], deferred: ['visual-eval'] },
  { re: /\b(photomanip|retouch|lightcraft|horizon solver|qwen portrait|8288)\b/i, primary: ['photomanip'], deferred: ['visual-eval'] },
  { re: /\b(minimax|video script|storyboard|8388|8189|filmstrip)\b/i, primary: ['minimax-h3-director'], deferred: [] },
  { re: /\b(voice-director|voice[\s_-]?clon\w*|prosody|vieneu|wsola|psola|audiobook|podcast|\.vds\b|8768|tts)\b/i, primary: ['voice-director'], deferred: [] },
  { re: /\b(scimago|scopus|nafosted|oa-flip|journal finder|\bvpa\b)\b/i, primary: ['vpa'], deferred: [] },
  { re: /\b(superplot|biostatistics|violin plot|pub_graphics|stat bracket|gridcraft)\b/i, primary: ['graph-statistics'], deferred: ['visual-eval'] },
  { re: /\b(smartdocs|manuscript|endnote|\.enl\b|cwyw|pubmed|openalex)\b/i, primary: ['smartdocs-manuscript'], deferred: ['jev-notary'] },
  { re: /\b(autoslide|powerpoint|\.pptx\b|keynote deck|slide deck)\b/i, primary: ['autoslide'], deferred: ['visual-eval'] },
  { re: /\b(co-write|co-author|wet[- ]lab|raw lab data|sequencing qc)\b/i, primary: ['research-co-writer'], deferred: ['smartdocs-manuscript'] },
  { re: /\b(peer review|referee|concordance audit|scientific review|doi audit)\b/i, primary: ['scientific-review'], deferred: ['vpa'] },
  { re: /\b(monograph|textbook|multi-chapter|continuity ledger)\b/i, primary: ['book-continuity-ledger'], deferred: ['smartdocs-manuscript'] },
  { re: /\b(obe\b|ctdt|ctđt|\bplo\b|\bclo\b|bm05|bm06|syllabus)\b/i, primary: ['sce'], deferred: [] },
  { re: /\b(tooladdsubject|sce json|resolveppclevel|strictnamematch)\b/i, primary: ['curriculumn-skill-sce-system'], deferred: ['ponytail'] },
  { re: /\b(tu vi|tử vi|dau so|đẩu số|van han|đại hạn|lưu niên)\b/i, primary: ['luan-giai-dau-so'], deferred: [] },
  { re: /\b(bug|fix|refactor|implement|function|class|script|typescript|javascript|python|gdscript|code|ponytail|yagni)\b/i, primary: ['ponytail'], deferred: ['jev-notary'] }
];

const FAMILY_DISAMBIGUATIONS = [
  { members: ['game-character', 'blender', 'blender-sculpting', 'rigging', '2d-to-3d', '3D-texture', 'hunyuan3d-2-1-human'], hint: '3D/Character split: game-character = 2.5D faction rosters & Cycles NPR sprite strips; 2d-to-3d = standalone 3D .glb/.blend meshes from 2D art; blender = direct Blender 5.x bpy/MPFB2/retopo/hair/cloth/cosmetics; blender-sculpting = non-destructive vertex sculpting on pre-rigged FBXs; rigging = 63-bone IK/FK rigging, Kabsch armor lock & retargeting; 3D-texture = XAtlas UVs, pull-baking & ORM .glb QC.' },
  { members: ['game-engineer', 'newarth-build', 'game-character', 'personaloop'], hint: 'Game split: game-engineer = Godot 4/Web gameplay, physics, pathfinding & balance code; newarth-build = 3D perspective town/city/capital vistas; game-character = 2.5D unit rosters & combat strips; personaloop = human-like playtest QA.' },
  { members: ['video-engineering', 'minimax-h3-director', 'voice-director'], hint: 'Media split: video-engineering = .veproj.json commercial/V2V films (:8490) + Blender previz + LTX-Video 2B; minimax-h3-director = ComfyUI :8388 MiniMax H3 storyboards; voice-director = 48 kHz cloned-voice Prosody-RAG/PS-WSOLA podcasts (routed to @Local MCP 2) & .vds 20-persona audiobooks (:8768).' },
  { members: ['ponytail', 'goal', 'sdd-swarm', 'dual-harness-sync'], hint: 'Coding split: ponytail = <250 LOC minimal-diff TDD; goal = single-target autonomous oracle loop; sdd-swarm = >=250 LOC disjoint .worktrees/ lanes + flat-window + @verifier; dual-harness-sync = concurrent Antigravity + Cloud file claims.' }
];

export function explainSkillSelection(recommended = []) {
  const recLower = new Set(recommended.map(s => String(s).toLowerCase()));
  const recommendedDetails = recommended.map(name => {
    const entry = SMART_PLANNER_PURPOSE_INDEX[name] || Object.entries(SMART_PLANNER_PURPOSE_INDEX).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
    return { name, category: entry?.category || 'general', purpose: entry?.purpose || 'Domain workflow skill', chainsTo: entry?.chainsTo || [] };
  });
  const disambiguationHints = FAMILY_DISAMBIGUATIONS
    .filter(f => f.members.some(m => recLower.has(m.toLowerCase())))
    .map(f => f.hint);
  return { recommendedDetails, disambiguationHints };
}
