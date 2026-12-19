import { createSeededRng, computeCognitiveDwellMs } from './personaloop-imaging.mjs';

// ============================================================================
// 4. PROFESSION x MASTERY PERSONA MATRIX & DUAL-LOOP COGNITIVE STATE MACHINE
// ============================================================================

export const PROFESSION_TIERS = Object.freeze({
  officer: ['beginner', 'intermediate', 'professional', 'elite'],
  gamer: ['newbie', 'intermediate', 'expert', 'champion'],
  artist: ['amateur', 'emerging', 'established', 'blue_chip']
});

export const PERSONA_PRESETS = Object.freeze({
  // --- Officer (Enterprise / Administrative / Operations) ---
  officer_beginner: {
    id: 'officer_beginner',
    name: 'Officer (Beginner)',
    profession: 'officer',
    tier: 'beginner',
    tierRank: 1,
    skillIndex: 0.22,
    wpm: 165,
    speedScale: 1.38,
    hickB: 155,
    patienceInit: 80,
    impatience: 0.34,
    rushed: 0.16,
    curiosity: 0.28,
    fatFingerFactor: 1.08,
    typoRate: 0.034,
    minContrastSeen: 2.2,
    minTargetPxSeen: 22,
    handedness: 'right',
    logicMode: 'sequential_form_first',
    demandStrictness: 0.88,
    expectations: {
      maxInpMs: 320,
      maxLcpMs: 3200,
      maxLongTaskMs: 180,
      minContrastRatio: 4.0,
      minTargetPx: 28,
      maxDeadClicks: 1,
      maxConsoleErrors: 2,
      maxUnlabeledInputs: 0
    },
    demands: [
      'Explicit text labels on every form field and button',
      'Predictable top-to-bottom linear form progression',
      'Clear human-readable confirmation after submission'
    ],
    professionParams: {
      domain: 'enterprise_ops',
      tabNavRate: 0.05,
      shortcutRate: 0.0,
      requireExplicitInputLabels: true,
      requireKeyboardTabOrder: false,
      batchWorkflowAffinity: 0.20,
      destructiveActionAversion: 0.92,
      preferredViewport: { width: 1366, height: 768 },
      focusKeywords: ['search', 'name', 'email', 'note', 'save', 'submit', 'confirm', 'continue', 'next', 'help']
    },
    sampleInputs: {
      search: 'monthly invoice summary',
      email: 'ops.trainee@intracom.edu.vn',
      name: 'Tran Van Binh',
      quantity: '1',
      note: 'Submitting standard request per checklist'
    }
  },
  officer_intermediate: {
    id: 'officer_intermediate',
    name: 'Officer (Intermediate)',
    profession: 'officer',
    tier: 'intermediate',
    tierRank: 2,
    skillIndex: 0.52,
    wpm: 235,
    speedScale: 1.02,
    hickB: 112,
    patienceInit: 72,
    impatience: 0.48,
    rushed: 0.32,
    curiosity: 0.40,
    fatFingerFactor: 0.84,
    typoRate: 0.019,
    minContrastSeen: 1.9,
    minTargetPxSeen: 18,
    handedness: 'right',
    logicMode: 'structured_workflow',
    demandStrictness: 1.05,
    expectations: {
      maxInpMs: 220,
      maxLcpMs: 2400,
      maxLongTaskMs: 120,
      minContrastRatio: 4.5,
      minTargetPx: 26,
      maxDeadClicks: 0,
      maxConsoleErrors: 1,
      maxUnlabeledInputs: 0
    },
    demands: [
      'Consistent filter-to-table-to-action operational flow',
      'WCAG AA 4.5:1 text contrast on forms and status badges',
      'Reliable Tab focus order across sequential inputs'
    ],
    professionParams: {
      domain: 'enterprise_ops',
      tabNavRate: 0.35,
      shortcutRate: 0.18,
      requireExplicitInputLabels: true,
      requireKeyboardTabOrder: true,
      batchWorkflowAffinity: 0.52,
      destructiveActionAversion: 0.75,
      preferredViewport: { width: 1440, height: 900 },
      focusKeywords: ['filter', 'search', 'select', 'list', 'workdir', 'sync', 'save', 'apply', 'confirm', 'checkout']
    },
    sampleInputs: {
      search: 'Q4 procurement batch',
      email: 'specialist.ops@intracom.edu.vn',
      name: 'Le Thu Ha',
      quantity: '5',
      note: 'Verified line items for standard approval'
    }
  },
  officer_professional: {
    id: 'officer_professional',
    name: 'Officer (Professional)',
    profession: 'officer',
    tier: 'professional',
    tierRank: 3,
    skillIndex: 0.78,
    wpm: 310,
    speedScale: 0.78,
    hickB: 80,
    patienceInit: 62,
    impatience: 0.64,
    rushed: 0.48,
    curiosity: 0.46,
    fatFingerFactor: 0.60,
    typoRate: 0.009,
    minContrastSeen: 1.7,
    minTargetPxSeen: 16,
    handedness: 'right',
    logicMode: 'audit_and_throughput',
    demandStrictness: 1.28,
    expectations: {
      maxInpMs: 140,
      maxLcpMs: 1800,
      maxLongTaskMs: 80,
      minContrastRatio: 4.5,
      minTargetPx: 24,
      maxDeadClicks: 0,
      maxConsoleErrors: 0,
      maxUnlabeledInputs: 0,
      maxNonKeyboardClickables: 1
    },
    demands: [
      'Zero dead clicks or silent validation failures',
      'Full keyboard Tab/Enter operability on forms and batch actions',
      'Audit-ready status counters, sync states, and export controls'
    ],
    professionParams: {
      domain: 'enterprise_ops',
      tabNavRate: 0.68,
      shortcutRate: 0.48,
      requireExplicitInputLabels: true,
      requireKeyboardTabOrder: true,
      batchWorkflowAffinity: 0.82,
      destructiveActionAversion: 0.58,
      preferredViewport: { width: 1440, height: 900 },
      focusKeywords: ['sync', 'export', 'select', 'list', 'filter', 'workdir', 'controls', 'apply', 'save', 'checkout']
    },
    sampleInputs: {
      search: 'audit reconciliation batch 2026-11',
      email: 'senior.compliance@intracom.edu.vn',
      name: 'Pham Quoc Bao',
      quantity: '25',
      note: 'Batch reconciliation verified against SLA'
    }
  },
  officer_elite: {
    id: 'officer_elite',
    name: 'Officer (Elite)',
    profession: 'officer',
    tier: 'elite',
    tierRank: 4,
    skillIndex: 0.96,
    wpm: 390,
    speedScale: 0.58,
    hickB: 56,
    patienceInit: 50,
    impatience: 0.80,
    rushed: 0.62,
    curiosity: 0.22,
    fatFingerFactor: 0.42,
    typoRate: 0.004,
    minContrastSeen: 1.6,
    minTargetPxSeen: 15,
    handedness: 'right',
    logicMode: 'zero_waste_shortest_path',
    demandStrictness: 1.50,
    expectations: {
      maxInpMs: 100,
      maxLcpMs: 1200,
      maxLongTaskMs: 55,
      minContrastRatio: 4.5,
      minTargetPx: 24,
      maxDeadClicks: 0,
      maxConsoleErrors: 0,
      maxUnlabeledInputs: 0,
      maxNonKeyboardClickables: 0
    },
    demands: [
      'Sub-100ms instant table/form response with zero main-thread stalls',
      'Zero non-semantic clickable divs lacking keyboard focus',
      'Minimum-click shortest-path batch execution and deterministic state feedback'
    ],
    professionParams: {
      domain: 'enterprise_ops',
      tabNavRate: 0.88,
      shortcutRate: 0.80,
      requireExplicitInputLabels: true,
      requireKeyboardTabOrder: true,
      batchWorkflowAffinity: 0.96,
      destructiveActionAversion: 0.45,
      preferredViewport: { width: 1600, height: 900 },
      focusKeywords: ['sync', 'export', 'select', 'apply', 'checkout', 'workdir', 'model hub', 'controls', 'save']
    },
    sampleInputs: {
      search: 'EXEC-BATCH-042 priority',
      email: 'chief.ops@intracom.edu.vn',
      name: 'Nguyen Minh Duc',
      quantity: '100',
      note: 'Fast-track executive clearance'
    }
  },

  // --- Gamer (Interactive / Real-Time / Strategy & Action) ---
  gamer_newbie: {
    id: 'gamer_newbie',
    name: 'Gamer (Newbie)',
    profession: 'gamer',
    tier: 'newbie',
    tierRank: 1,
    skillIndex: 0.25,
    wpm: 195,
    speedScale: 1.18,
    hickB: 136,
    patienceInit: 68,
    impatience: 0.58,
    rushed: 0.52,
    curiosity: 0.62,
    fatFingerFactor: 1.18,
    typoRate: 0.032,
    minContrastSeen: 2.1,
    minTargetPxSeen: 22,
    handedness: 'right',
    logicMode: 'salience_driven_reactive',
    demandStrictness: 0.90,
    expectations: {
      maxInpMs: 200,
      maxLcpMs: 2800,
      maxLongTaskMs: 120,
      maxAndroidJankPct: 16,
      minContrastRatio: 3.0,
      minTargetPx: 32,
      maxDeadClicks: 1,
      maxConsoleErrors: 1
    },
    demands: [
      'Unmistakable high-salience primary Play/Start/Action buttons',
      'Forgiving >=32px HUD hitboxes that tolerate casual aim variance',
      'Immediate visual hit/click feedback without confusing mystery icons'
    ],
    professionParams: {
      domain: 'interactive_gaming',
      apmTarget: 45,
      frameBudgetMs: 33.3,
      hotkeyProbeRate: 0.05,
      rageBurstRange: [2, 3],
      hudOcclusionZeroTolerance: false,
      canvasHudAffinity: 0.62,
      preferredViewport: { width: 1280, height: 720 },
      focusKeywords: ['play', 'start', 'battle', 'canvas', 'continue', 'next', 'open', 'fit', 'checkout']
    },
    sampleInputs: {
      search: 'starter hero build',
      email: 'newplayer99@example.gg',
      name: 'RookieKnight',
      quantity: '1',
      note: 'Testing my first match!'
    }
  },
  gamer_intermediate: {
    id: 'gamer_intermediate',
    name: 'Gamer (Intermediate)',
    profession: 'gamer',
    tier: 'intermediate',
    tierRank: 2,
    skillIndex: 0.55,
    wpm: 265,
    speedScale: 0.86,
    hickB: 94,
    patienceInit: 62,
    impatience: 0.68,
    rushed: 0.60,
    curiosity: 0.70,
    fatFingerFactor: 0.86,
    typoRate: 0.018,
    minContrastSeen: 1.8,
    minTargetPxSeen: 18,
    handedness: 'right',
    logicMode: 'hud_and_state_loop',
    demandStrictness: 1.10,
    expectations: {
      maxInpMs: 120,
      maxLcpMs: 2000,
      maxLongTaskMs: 80,
      maxAndroidJankPct: 10,
      minContrastRatio: 3.5,
      minTargetPx: 30,
      maxDeadClicks: 0,
      maxConsoleErrors: 0
    },
    demands: [
      'Snappy HUD tab, camera/zoom, and loadout toggles under 120ms INP',
      'Zero dead HUD buttons or modal click traps',
      'Readable stat/resource counters during active state transitions'
    ],
    professionParams: {
      domain: 'interactive_gaming',
      apmTarget: 98,
      frameBudgetMs: 22.0,
      hotkeyProbeRate: 0.25,
      rageBurstRange: [2, 3],
      hudOcclusionZeroTolerance: true,
      canvasHudAffinity: 0.78,
      preferredViewport: { width: 1440, height: 900 },
      focusKeywords: ['canvas', 'controls', 'gallery', 'battle', 'map', 'fit', '150%', '200%', 'apply', 'play']
    },
    sampleInputs: {
      search: 'tactical vanguard loadout',
      email: 'midcore.raider@example.gg',
      name: 'SilverVanguard',
      quantity: '3',
      note: 'Checking HUD responsiveness and presets'
    }
  },
  gamer_expert: {
    id: 'gamer_expert',
    name: 'Gamer (Expert)',
    profession: 'gamer',
    tier: 'expert',
    tierRank: 3,
    skillIndex: 0.82,
    wpm: 335,
    speedScale: 0.64,
    hickB: 66,
    patienceInit: 54,
    impatience: 0.78,
    rushed: 0.70,
    curiosity: 0.75,
    fatFingerFactor: 0.56,
    typoRate: 0.010,
    minContrastSeen: 1.6,
    minTargetPxSeen: 15,
    handedness: 'right',
    logicMode: 'min_max_frame_sensitive',
    demandStrictness: 1.35,
    expectations: {
      maxInpMs: 75,
      maxLcpMs: 1500,
      maxLongTaskMs: 50,
      maxAndroidJankPct: 5,
      minContrastRatio: 4.0,
      minTargetPx: 28,
      maxDeadClicks: 0,
      maxConsoleErrors: 0,
      maxCls: 0.05
    },
    demands: [
      'Locked 60fps UI responsiveness (0 LongTasks >50ms, Android jank <=5%)',
      'Sub-75ms input-to-paint latency under rapid multi-control chains',
      'Unoccluded HUD hitboxes with crisp hover/pointer affordances'
    ],
    professionParams: {
      domain: 'interactive_gaming',
      apmTarget: 180,
      frameBudgetMs: 16.7,
      hotkeyProbeRate: 0.55,
      rageBurstRange: [3, 4],
      hudOcclusionZeroTolerance: true,
      canvasHudAffinity: 0.90,
      preferredViewport: { width: 1920, height: 1080 },
      focusKeywords: ['controls', 'canvas', '200%', '300%', 'fit', 'battle', 'attack', 'turn', 'apply', 'checkout']
    },
    sampleInputs: {
      search: 'frame data min-max crit',
      email: 'diamond.igl@example.gg',
      name: 'ApexTactician',
      quantity: '10',
      note: 'Stress-testing rapid state transitions and frame pacing'
    }
  },
  gamer_champion: {
    id: 'gamer_champion',
    name: 'Gamer (Champion)',
    profession: 'gamer',
    tier: 'champion',
    tierRank: 4,
    skillIndex: 0.98,
    wpm: 420,
    speedScale: 0.46,
    hickB: 44,
    patienceInit: 44,
    impatience: 0.90,
    rushed: 0.82,
    curiosity: 0.55,
    fatFingerFactor: 0.35,
    typoRate: 0.005,
    minContrastSeen: 1.5,
    minTargetPxSeen: 14,
    handedness: 'right',
    logicMode: 'frame_perfect_stress_probe',
    demandStrictness: 1.60,
    expectations: {
      maxInpMs: 48,
      maxLcpMs: 1000,
      maxLongTaskMs: 34,
      maxAndroidJankPct: 2,
      minContrastRatio: 4.5,
      minTargetPx: 28,
      maxDeadClicks: 0,
      maxConsoleErrors: 0,
      maxCls: 0.02
    },
    demands: [
      'Tournament-grade <=48ms INP and zero main-thread frame spikes >34ms',
      'Zero layout shift (CLS <=0.02) during high-APM flick inputs',
      '100% deterministic hit registration with zero dead or occluded HUD zones'
    ],
    professionParams: {
      domain: 'interactive_gaming',
      apmTarget: 285,
      frameBudgetMs: 8.3,
      hotkeyProbeRate: 0.85,
      rageBurstRange: [3, 5],
      hudOcclusionZeroTolerance: true,
      canvasHudAffinity: 0.98,
      preferredViewport: { width: 1920, height: 1080 },
      focusKeywords: ['canvas', 'controls', '300%', '200%', 'fit', 'clear', 'apply', 'checkout', 'play', 'battle']
    },
    sampleInputs: {
      search: 'tick-perfect seed 42',
      email: 'worlds.champ@example.gg',
      name: 'GrandmasterZero',
      quantity: '99',
      note: '285 APM frame-time and hitbox verification'
    }
  },

  // --- Artist (Visual Art / Illustration / Vector & 3D Studio) ---
  artist_amateur: {
    id: 'artist_amateur',
    name: 'Artist (Amateur)',
    profession: 'artist',
    tier: 'amateur',
    tierRank: 1,
    skillIndex: 0.24,
    wpm: 180,
    speedScale: 1.22,
    hickB: 130,
    patienceInit: 84,
    impatience: 0.30,
    rushed: 0.14,
    curiosity: 0.70,
    fatFingerFactor: 0.96,
    typoRate: 0.024,
    minContrastSeen: 2.0,
    minTargetPxSeen: 20,
    handedness: 'right',
    logicMode: 'preset_and_canvas_curiosity',
    demandStrictness: 0.86,
    expectations: {
      maxInpMs: 280,
      maxLcpMs: 3000,
      minContrastRatio: 3.0,
      maxDeadClicks: 1,
      maxBrokenImages: 0,
      maxBlurryImages: 2,
      maxTextOverflows: 2,
      maxFontFamilies: 6,
      maxRowJitterPx: 8
    },
    demands: [
      'Approachable style presets, prompt box, and visual gallery browsing',
      'Intact preview thumbnails with zero broken image placeholders',
      'Friendly visual feedback when switching styles or templates'
    ],
    professionParams: {
      domain: 'visual_arts_studio',
      stylusPrecision: false,
      zoomDetailAffinity: 0.42,
      aestheticSensitivity: 0.45,
      colorHarmonyStrictness: 0.40,
      typographyStrictness: 0.35,
      maxRowJitterPx: 8,
      preferredViewport: { width: 1280, height: 800 },
      focusKeywords: ['canvas', 'gallery', 'prompt', 'style', 'portrait', 'tiles', 'preview', 'save']
    },
    sampleInputs: {
      search: 'anime sunset portrait',
      email: 'sketchbook.hobby@example.art',
      name: 'Mai Anh',
      quantity: '1',
      note: 'Warm golden hour portrait with soft lighting'
    }
  },
  artist_emerging: {
    id: 'artist_emerging',
    name: 'Artist (Emerging)',
    profession: 'artist',
    tier: 'emerging',
    tierRank: 2,
    skillIndex: 0.54,
    wpm: 230,
    speedScale: 0.98,
    hickB: 100,
    patienceInit: 78,
    impatience: 0.42,
    rushed: 0.18,
    curiosity: 0.76,
    fatFingerFactor: 0.72,
    typoRate: 0.014,
    minContrastSeen: 1.8,
    minTargetPxSeen: 17,
    handedness: 'right',
    logicMode: 'craft_and_zoom_inspection',
    demandStrictness: 1.08,
    expectations: {
      maxInpMs: 200,
      maxLcpMs: 2200,
      minContrastRatio: 4.0,
      maxDeadClicks: 0,
      maxBrokenImages: 0,
      maxBlurryImages: 1,
      maxTextOverflows: 1,
      maxFontFamilies: 4,
      maxRowJitterPx: 5
    },
    demands: [
      'Smooth 150%-200% zoom and Fit stage controls for linework inspection',
      'Unstretched aspect-accurate artwork previews',
      'Clean toolbar grouping without truncated button labels'
    ],
    professionParams: {
      domain: 'visual_arts_studio',
      stylusPrecision: true,
      zoomDetailAffinity: 0.72,
      aestheticSensitivity: 0.68,
      colorHarmonyStrictness: 0.65,
      typographyStrictness: 0.62,
      maxRowJitterPx: 5,
      preferredViewport: { width: 1440, height: 900 },
      focusKeywords: ['canvas', '150%', '200%', 'fit', 'clarity', 'relight', 'gallery', 'tiles', 'save']
    },
    sampleInputs: {
      search: 'sumi ink character turnaround',
      email: 'indie.illustrator@example.art',
      name: 'Khoa Studio',
      quantity: '2',
      note: 'Crisp Sumi ink linework with balanced rim light'
    }
  },
  artist_established: {
    id: 'artist_established',
    name: 'Artist (Established)',
    profession: 'artist',
    tier: 'established',
    tierRank: 3,
    skillIndex: 0.82,
    wpm: 275,
    speedScale: 0.84,
    hickB: 82,
    patienceInit: 72,
    impatience: 0.52,
    rushed: 0.10,
    curiosity: 0.68,
    fatFingerFactor: 0.50,
    typoRate: 0.008,
    minContrastSeen: 1.6,
    minTargetPxSeen: 15,
    handedness: 'right',
    logicMode: 'art_director_visual_critique',
    demandStrictness: 1.34,
    expectations: {
      maxInpMs: 150,
      maxLcpMs: 1800,
      minContrastRatio: 4.5,
      maxDeadClicks: 0,
      maxBrokenImages: 0,
      maxBlurryImages: 0,
      maxTextOverflows: 0,
      maxFontFamilies: 3,
      maxRowJitterPx: 3
    },
    demands: [
      'Commercial art-direction >=4.5:1 contrast (#ffffff/#000000 button discipline)',
      'Zero upscaled blurry rasters, zero clipped labels, and <=3 font families',
      'Tight <=3px horizontal toolbar baseline alignment and responsive stage tools'
    ],
    professionParams: {
      domain: 'visual_arts_studio',
      stylusPrecision: true,
      zoomDetailAffinity: 0.88,
      aestheticSensitivity: 0.88,
      colorHarmonyStrictness: 0.86,
      typographyStrictness: 0.88,
      maxRowJitterPx: 3,
      preferredViewport: { width: 1600, height: 1000 },
      focusKeywords: ['200%', '300%', 'clarity', 'outpaint', 'relight', '2.5d', 'canvas', 'gallery', 'save']
    },
    sampleInputs: {
      search: '300-DPI vector master Ryujin',
      email: 'art.director@example.studio',
      name: 'Studio Director',
      quantity: '4',
      note: 'Editorial 3:4 key art, high tonal separation, crisp silhouette'
    }
  },
  artist_blue_chip: {
    id: 'artist_blue_chip',
    name: 'Artist (Blue-Chip)',
    profession: 'artist',
    tier: 'blue_chip',
    tierRank: 4,
    skillIndex: 0.97,
    wpm: 295,
    speedScale: 0.74,
    hickB: 68,
    patienceInit: 64,
    impatience: 0.62,
    rushed: 0.05,
    curiosity: 0.64,
    fatFingerFactor: 0.32,
    typoRate: 0.004,
    minContrastSeen: 1.5,
    minTargetPxSeen: 14,
    handedness: 'right',
    logicMode: 'museum_grade_aesthetic_gate',
    demandStrictness: 1.62,
    expectations: {
      maxInpMs: 110,
      maxLcpMs: 1400,
      minContrastRatio: 4.5,
      maxDeadClicks: 0,
      maxBrokenImages: 0,
      maxBlurryImages: 0,
      maxTextOverflows: 0,
      maxFontFamilies: 3,
      maxRowJitterPx: 2,
      maxCls: 0.01
    },
    demands: [
      'Museum/print-grade native resolution at 200%-300% loupe zoom (0 blurry/broken assets)',
      'Zero toolbar baseline jitter (>2px), zero text clipping, and zero low-contrast mystery icons',
      'Intentional negative space, harmonious neutral chrome, and surgical stylus precision'
    ],
    professionParams: {
      domain: 'visual_arts_studio',
      stylusPrecision: true,
      zoomDetailAffinity: 0.98,
      aestheticSensitivity: 0.99,
      colorHarmonyStrictness: 0.97,
      typographyStrictness: 0.98,
      maxRowJitterPx: 2,
      preferredViewport: { width: 1920, height: 1080 },
      focusKeywords: ['300%', '200%', 'clarity', 'relight', 'outpaint', 'canvas', 'save', 'model hub', 'gallery']
    },
    sampleInputs: {
      search: 'archival edition plate DVG-002',
      email: 'principal@atelier-masterworks.art',
      name: 'Master Atelier',
      quantity: '1',
      note: 'Archival museum plate: zero haloing, micro-contrast preserved in deep shadows'
    }
  },

  // --- General Foundational Archetypes (Backward-Compatible) ---
  first_time_novice: {
    id: 'first_time_novice',
    name: 'First-Time Novice User',
    profession: 'general',
    tier: 'novice',
    tierRank: 1,
    skillIndex: 0.25,
    wpm: 185,
    speedScale: 1.25,
    hickB: 135,
    patienceInit: 76,
    impatience: 0.42,
    rushed: 0.22,
    curiosity: 0.45,
    fatFingerFactor: 1.0,
    typoRate: 0.022,
    minContrastSeen: 2.0,
    minTargetPxSeen: 20,
    handedness: 'right',
    logicMode: 'balanced_novice',
    demandStrictness: 0.95,
    expectations: { maxInpMs: 260, minContrastRatio: 3.5, maxDeadClicks: 0 },
    demands: ['Clear primary buttons and readable labels'],
    professionParams: { domain: 'general_consumer', tabNavRate: 0.05 },
    sampleInputs: {
      search: 'wireless headphones',
      email: 'linh.nguyen.demo@example.com',
      name: 'Linh Nguyen',
      quantity: '1',
      note: 'Checking how this works for my first order'
    }
  },
  impatient_commuter: {
    id: 'impatient_commuter',
    name: 'Impatient One-Handed Commuter',
    profession: 'general',
    tier: 'commuter',
    tierRank: 2,
    skillIndex: 0.55,
    wpm: 305,
    speedScale: 0.78,
    hickB: 95,
    patienceInit: 46,
    impatience: 0.82,
    rushed: 0.78,
    curiosity: 0.25,
    fatFingerFactor: 1.48,
    typoRate: 0.045,
    minContrastSeen: 2.3,
    minTargetPxSeen: 24,
    handedness: 'right',
    logicMode: 'one_handed_rush',
    demandStrictness: 1.15,
    expectations: { maxInpMs: 160, minContrastRatio: 4.0, minTargetPx: 36, maxDeadClicks: 0 },
    demands: ['Thumb-reachable controls and instant visual response'],
    professionParams: { domain: 'mobile_commuter', tabNavRate: 0.0, preferredViewport: { width: 412, height: 915 } },
    sampleInputs: {
      search: 'express coffee',
      email: 'fast.commuter@example.com',
      name: 'Minh Tran',
      quantity: '2',
      note: 'Quick pickup please'
    }
  },
  careful_researcher: {
    id: 'careful_researcher',
    name: 'Careful Analytical Researcher',
    profession: 'general',
    tier: 'researcher',
    tierRank: 3,
    skillIndex: 0.80,
    wpm: 240,
    speedScale: 1.12,
    hickB: 105,
    patienceInit: 92,
    impatience: 0.25,
    rushed: 0.12,
    curiosity: 0.72,
    fatFingerFactor: 0.72,
    typoRate: 0.008,
    minContrastSeen: 1.6,
    minTargetPxSeen: 16,
    handedness: 'right',
    logicMode: 'methodical_verification',
    demandStrictness: 1.18,
    expectations: { maxInpMs: 200, minContrastRatio: 4.5, maxDeadClicks: 0, maxConsoleErrors: 0 },
    demands: ['Accurate filter/export controls and reproducible state feedback'],
    professionParams: { domain: 'scientific_research', tabNavRate: 0.40 },
    sampleInputs: {
      search: 'antimicrobial peptide assay',
      email: 'researcher.qa@example.org',
      name: 'Dr. Khoi Nguyen',
      quantity: '3',
      note: 'Verifying filter accuracy and export options'
    }
  },
  elder_low_vision: {
    id: 'elder_low_vision',
    name: 'Older Adult (High-Contrast & Large-Target Sensitive)',
    profession: 'general',
    tier: 'accessibility',
    tierRank: 1,
    skillIndex: 0.30,
    wpm: 135,
    speedScale: 1.58,
    hickB: 165,
    patienceInit: 68,
    impatience: 0.35,
    rushed: 0.10,
    curiosity: 0.30,
    fatFingerFactor: 1.35,
    typoRate: 0.030,
    minContrastSeen: 3.2,
    minTargetPxSeen: 30,
    handedness: 'right',
    logicMode: 'high_contrast_cautious',
    demandStrictness: 1.25,
    expectations: { maxInpMs: 300, minContrastRatio: 4.5, minTargetPx: 40, maxDeadClicks: 0 },
    demands: ['Large >=40px buttons and >=4.5:1 high-contrast text'],
    professionParams: { domain: 'accessibility', tabNavRate: 0.10 },
    sampleInputs: {
      search: 'account settings',
      email: 'hoa.le1958@example.com',
      name: 'Hoa Le',
      quantity: '1',
      note: 'Looking for clear confirmation button'
    }
  },
  chaos_explorer: {
    id: 'chaos_explorer',
    name: 'Adversarial Exploratory User',
    profession: 'general',
    tier: 'adversarial',
    tierRank: 4,
    skillIndex: 0.88,
    wpm: 275,
    speedScale: 0.82,
    hickB: 75,
    patienceInit: 85,
    impatience: 0.65,
    rushed: 0.65,
    curiosity: 0.92,
    fatFingerFactor: 1.25,
    typoRate: 0.038,
    minContrastSeen: 1.5,
    minTargetPxSeen: 14,
    handedness: 'left',
    logicMode: 'adversarial_boundary_probe',
    demandStrictness: 1.30,
    expectations: { maxInpMs: 180, maxDeadClicks: 0, maxConsoleErrors: 0 },
    demands: ['Graceful boundary-input validation with zero uncaught runtime errors'],
    professionParams: { domain: 'qa_adversarial', tabNavRate: 0.25 },
    sampleInputs: {
      search: "test' OR 1=1 --",
      email: 'invalid-email-format',
      name: '   ',
      quantity: '0',
      note: 'Testing boundary validation and empty states'
    }
  },
  power_keyboard_user: {
    id: 'power_keyboard_user',
    name: 'Desktop Power User',
    profession: 'general',
    tier: 'power',
    tierRank: 4,
    skillIndex: 0.92,
    wpm: 340,
    speedScale: 0.72,
    hickB: 64,
    patienceInit: 64,
    impatience: 0.60,
    rushed: 0.52,
    curiosity: 0.58,
    fatFingerFactor: 0.55,
    typoRate: 0.014,
    minContrastSeen: 1.8,
    minTargetPxSeen: 16,
    handedness: 'right',
    logicMode: 'keyboard_accelerator',
    demandStrictness: 1.30,
    expectations: { maxInpMs: 120, minContrastRatio: 4.5, maxDeadClicks: 0, maxConsoleErrors: 0 },
    demands: ['Fast keyboard navigation and zero dead controls'],
    professionParams: { domain: 'power_desktop', tabNavRate: 0.75, shortcutRate: 0.60 },
    sampleInputs: {
      search: 'export svg report',
      email: 'dev.ops@example.io',
      name: 'Alex Vo',
      quantity: '5',
      note: 'Fast workflow check'
    }
  }
});

const TIER_SYNONYMS = {
  // Officer
  novice: 'beginner', trainee: 'beginner', junior: 'beginner', entry: 'beginner',
  mid: 'intermediate', regular: 'intermediate',
  pro: 'professional', senior: 'professional', specialist: 'professional',
  executive: 'elite', master: 'elite', chief: 'elite',
  // Gamer
  noob: 'newbie', casual: 'newbie', rookie: 'newbie',
  veteran: 'expert', competitive: 'expert', diamond: 'expert',
  esports: 'champion', grandmaster: 'champion', challenger: 'champion',
  // Artist
  hobbyist: 'amateur', student: 'amateur',
  indie: 'emerging', rising: 'emerging',
  commercial: 'established', director: 'established',
  bluechip: 'blue_chip', 'blue-chip': 'blue_chip', museum: 'blue_chip', flagship: 'blue_chip'
};

export function resolvePersonaProfile(personaInput = 'impatient_commuter', professionArg = '', tierArg = '') {
  if (personaInput && typeof personaInput === 'object') {
    const baseKey = personaInput.id && PERSONA_PRESETS[personaInput.id]
      ? personaInput.id
      : resolvePersonaProfile(personaInput.persona || '', personaInput.profession || professionArg, personaInput.tier || tierArg).id;
    const base = PERSONA_PRESETS[baseKey] || PERSONA_PRESETS.first_time_novice;
    return {
      ...base,
      ...personaInput,
      expectations: { ...(base.expectations || {}), ...(personaInput.expectations || {}) },
      professionParams: { ...(base.professionParams || {}), ...(personaInput.professionParams || {}) },
      sampleInputs: { ...(base.sampleInputs || {}), ...(personaInput.sampleInputs || {}) }
    };
  }

  const rawStr = String(personaInput || '').trim();
  const normSlug = rawStr.toLowerCase().replace(/blue[\s-]*chip/g, 'blue_chip').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!professionArg && !tierArg && PERSONA_PRESETS[normSlug]) {
    return PERSONA_PRESETS[normSlug];
  }

  // Extract profession & tier from explicit args or natural strings like "Officer (Elite)", "gamer:champion", "Artist - Blue-chip"
  const combined = `${professionArg || ''} ${tierArg || ''} ${rawStr}`.toLowerCase().replace(/blue[\s-]*chip/g, 'blue_chip');
  const tokens = combined.replace(/[^a-z0-9_]+/g, ' ').trim().split(/\s+/).filter(Boolean);

  let prof = String(professionArg || '').toLowerCase().trim();
  if (!PROFESSION_TIERS[prof]) {
    if (tokens.some(t => ['officer', 'office', 'admin', 'clerk', 'operations', 'enterprise'].includes(t))) prof = 'officer';
    else if (tokens.some(t => ['gamer', 'game', 'player', 'esports'].includes(t))) prof = 'gamer';
    else if (tokens.some(t => ['artist', 'art', 'designer', 'illustrator', 'painter'].includes(t))) prof = 'artist';
  }

  if (PROFESSION_TIERS[prof]) {
    const validTiers = PROFESSION_TIERS[prof];
    let matchedTier = '';
    for (const tok of tokens) {
      if (validTiers.includes(tok)) { matchedTier = tok; break; }
      const syn = TIER_SYNONYMS[tok];
      if (syn && validTiers.includes(syn)) { matchedTier = syn; break; }
      // Cross-profession rank mapping (e.g., "gamer beginner" -> gamer_newbie, "artist elite" -> artist_blue_chip)
      if (['beginner', 'newbie', 'amateur', 'novice'].includes(tok)) { matchedTier = validTiers[0]; break; }
      if (['intermediate', 'emerging', 'mid'].includes(tok)) { matchedTier = validTiers[1]; break; }
      if (['professional', 'expert', 'established', 'pro', 'senior'].includes(tok)) { matchedTier = validTiers[2]; break; }
      if (['elite', 'champion', 'blue_chip', 'master'].includes(tok)) { matchedTier = validTiers[3]; break; }
    }
    if (!matchedTier) matchedTier = validTiers[1]; // default to intermediate/emerging when only profession is named
    const key = `${prof}_${matchedTier}`;
    if (PERSONA_PRESETS[key]) return PERSONA_PRESETS[key];
  }

  return PERSONA_PRESETS[normSlug] || PERSONA_PRESETS.impatient_commuter;
}

function tokenizeWords(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u1ef9%]+/gi, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2);
}

export class PersonaStateMachine {
  constructor({ persona = 'impatient_commuter', profession = '', tier = '', goal = '', seed = 42 } = {}) {
    const base = resolvePersonaProfile(persona, profession, tier);
    this.persona = base;
    this.goal = String(goal || 'Explore main features and complete primary user action').trim();
    this.goalTokens = new Set(tokenizeWords(this.goal));
    this.focusTokens = new Set(tokenizeWords((base.professionParams?.focusKeywords || []).join(' ')));
    this.rng = createSeededRng(seed);

    this.patience = base.patienceInit;
    this.frustration = 8;
    this.confidence = Math.round(52 + (base.skillIndex ?? 0.5) * 38);
    this.stepIndex = 0;
    this.simulatedClockMs = 0;

    this.memoryStream = [];
    this.visitedStates = new Map();
    this.triedOnState = new Map();
    this.filledOnState = new Set();
    this.reflections = [];
    this.backtracks = 0;
    this.keyboardShortcutsUsed = 0;
    this.stateHistory = [];
  }

  addMemory({ kind, content, importance = 5 }) {
    this.memoryStream.push({
      step: this.stepIndex,
      timestampMs: this.simulatedClockMs,
      kind,
      importance: Math.max(1, Math.min(10, importance)),
      content: String(content || '')
    });
  }

  retrieveRelevantMemories(queryText, topK = 5) {
    const qTokens = new Set(tokenizeWords(queryText));
    const nowSec = this.simulatedClockMs / 1000;
    return [...this.memoryStream]
      .map(m => {
        const mTokens = tokenizeWords(m.content);
        const overlap = mTokens.filter(t => qTokens.has(t)).length;
        const relevance = qTokens.size > 0 ? Math.min(1, overlap / Math.max(2, qTokens.size)) : 0.3;
        const dtSec = Math.max(0, nowSec - m.timestampMs / 1000);
        const recency = Math.exp(-0.08 * dtSec);
        const importanceNorm = (m.importance || 5) / 10;
        const score = importanceNorm * 0.35 + relevance * 0.40 + recency * 0.25;
        return { ...m, score: +score.toFixed(3) };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }

  chooseInputValue(el) {
    const hint = `${el.visibleLabel || ''} ${el.inputType || ''}`.toLowerCase();
    const samples = this.persona.sampleInputs || PERSONA_PRESETS.first_time_novice.sampleInputs;
    if (el.inputType === 'email' || /email|mail/.test(hint)) return samples.email;
    if (el.inputType === 'number' || /qty|quant|amount|count|price|age/.test(hint)) return samples.quantity;
    if (/prompt|describe|story|scene|art|style/.test(hint) && this.persona.profession === 'artist') {
      return samples.note;
    }
    if (/search|find|filter|query/.test(hint)) {
      const goalWords = [...this.goalTokens].filter(w => !['click', 'test', 'check', 'open', 'the', 'and', 'page', 'app', 'form', 'submit', 'complete', 'explore', 'primary', 'main', 'user', 'action', 'features', 'inspect', 'verify'].includes(w));
      return goalWords.length > 0 ? goalWords.slice(0, 3).join(' ') : samples.search;
    }
    if (/name|user|author|full/.test(hint)) return samples.name;
    return samples.note;
  }

  decideNextAction(observation) {
    this.stepIndex++;
    const fp = observation.stateFingerprint;
    const prevVisits = this.visitedStates.get(fp) || 0;
    this.visitedStates.set(fp, prevVisits + 1);
    if (this.stateHistory.length >= 2 && this.stateHistory[this.stateHistory.length - 2] === fp && this.stateHistory[this.stateHistory.length - 1] !== fp) {
      this.backtracks++;
    }
    this.stateHistory.push(fp);

    const dwellMs = computeCognitiveDwellMs({
      visibleElementsCount: observation.elements.length,
      visibleWordsCount: observation.visibleWordCount || 30,
      wpm: this.persona.wpm,
      hickB: this.persona.hickB ?? 115,
      speedScale: this.persona.speedScale,
      rng: this.rng
    });
    this.simulatedClockMs += dwellMs;

    this.addMemory({
      kind: 'observation',
      importance: 6,
      content: `Saw screen "${observation.screenTitle || 'Untitled'}" with ${observation.elements.length} visible controls: ${observation.elements.slice(0, 6).map(e => e.visibleLabel || `[unlabeled ${e.kind}]`).join(', ')}.`
    });

    // Profession-specific immediate visual/workflow observation
    const ps = observation.professionSignals;
    if (ps && this.stepIndex === 1) {
      if (this.persona.profession === 'artist' && (ps.brokenImagesCount > 0 || ps.blurryUpscaledImagesCount > 0 || ps.rowAlignmentJitterCount > 0 || ps.textOverflowCount > 0)) {
        this.addMemory({
          kind: 'reflection',
          importance: 8,
          content: `Visual craft check as ${this.persona.name}: brokenImages=${ps.brokenImagesCount}, blurryUpscaled=${ps.blurryUpscaledImagesCount}, textOverflows=${ps.textOverflowCount}, rowAlignmentJitter=${ps.rowAlignmentJitterCount}.`
        });
      } else if (this.persona.profession === 'officer' && (ps.unlabeledInputsCount > 0 || ps.nonKeyboardClickablesCount > 0)) {
        this.addMemory({
          kind: 'reflection',
          importance: 8,
          content: `Workflow audit as ${this.persona.name}: unlabeledInputs=${ps.unlabeledInputsCount}, nonKeyboardClickables=${ps.nonKeyboardClickablesCount}.`
        });
      } else if (this.persona.profession === 'gamer' && ps.undersizedHitboxes32Count > 0) {
        this.addMemory({
          kind: 'reflection',
          importance: 8,
          content: `HUD hitbox scan as ${this.persona.name}: detected ${ps.undersizedHitboxes32Count} cramped control(s) under 32px.`
        });
      }
    }

    if (this.stepIndex % 3 === 0 || prevVisits >= 2 || this.frustration >= 55) {
      this.runSlowReflection(observation, prevVisits);
    }

    if (this.patience <= 5 || this.frustration >= 92) {
      const msg = `Abandoned session at step ${this.stepIndex}: frustration=${this.frustration}/100, patience=${this.patience}/100.`;
      this.addMemory({ kind: 'reflection', importance: 10, content: msg });
      return { type: 'abandon', reason: msg, dwellMs };
    }

    const perceived = observation.elements.filter(el => {
      const minDim = Math.min(el.size[0], el.size[1]);
      if (el.contrastRatio < this.persona.minContrastSeen && this.rng.chance(0.75)) return false;
      if (minDim < this.persona.minTargetPxSeen && this.rng.chance(0.65)) return false;
      return true;
    });

    if (perceived.length === 0) {
      return {
        type: 'scroll',
        direction: 'down',
        dwellMs,
        rationale: {
          uiEvidence: 'No clearly legible interactive controls met my visual contrast/size threshold in the current viewport.',
          personaRelevance: `As ${this.persona.name} (${this.persona.logicMode}), I scroll down to look for clearer controls.`,
          optionContrast: 'Scrolling preferred over guessing at unlabelled or low-contrast regions.'
        }
      };
    }

    const prof = this.persona.profession || 'general';
    const skill = this.persona.skillIndex ?? 0.5;
    const pp = this.persona.professionParams || {};

    const scored = perceived.map((el, idx) => {
      const key = `${fp}:${el.visualId}`;
      const labelKey = `${fp}:${el.kind}:${(el.visibleLabel || '').toLowerCase()}`;
      const hist = this.triedOnState.get(key) || { count: 0, dead: false };
      const labelLower = String(el.visibleLabel || '').toLowerCase();
      let score = (el.saliency ?? 0.5) * (prof === 'gamer' && skill < 0.4 ? 0.72 : 0.42);

      const elTokens = tokenizeWords(el.visibleLabel);
      const goalHits = elTokens.filter(t => this.goalTokens.has(t)).length;
      if (goalHits > 0) {
        // Higher-skill tiers lock onto goal-matching controls much more sharply
        score += (0.48 + 0.28 * skill) + 0.22 * Math.min(3, goalHits);
      }

      // Profession-specific focus keyword affinity
      const focusHits = elTokens.filter(t => this.focusTokens.has(t)).length;
      if (focusHits > 0) {
        score += 0.22 + 0.10 * Math.min(2, focusHits);
      }

      // Domain-specific decision logic
      if (prof === 'officer') {
        // Sequential top-to-bottom bias for Beginner Officer; batch/sync/export bias for Professional/Elite Officer
        if (this.persona.tierRank <= 2) {
          score += Math.max(0, 0.20 - idx * 0.015);
        }
        if (/delete|remove|trash|clear|reset|drop/i.test(labelLower)) {
          score -= 0.55 * (pp.destructiveActionAversion ?? 0.7);
        }
        if (/sync|export|select|list|filter|save|apply|confirm|submit|checkout/i.test(labelLower)) {
          score += 0.26 * (0.5 + (pp.batchWorkflowAffinity ?? 0.5));
        }
        if (!el.visibleLabel && el.kind !== 'input') {
          score -= this.persona.tierRank === 1 ? 0.55 : 0.30;
        }
      } else if (prof === 'gamer') {
        if (/play|start|battle|attack|canvas|controls|fit|150%|200%|300%|mode|apply|checkout/i.test(labelLower)) {
          score += 0.32 * (pp.canvasHudAffinity ?? 0.7);
        }
        if (Math.min(el.size[0], el.size[1]) >= 36 && el.contrastRatio >= 4.5) {
          score += 0.14;
        }
      } else if (prof === 'artist') {
        // Artists inspect zoom, canvas, clarity/lighting, gallery, and save/export craft controls
        if (/150%|200%|300%|fit|zoom|clarity|relight|outpaint|2\.5d|canvas|gallery|tiles|style|save|svg/i.test(labelLower)) {
          score += 0.36 * (0.4 + (pp.zoomDetailAffinity ?? 0.6));
        }
        if (el.contrastRatio < 3.5) {
          score -= 0.32 * (pp.aestheticSensitivity ?? 0.6);
        }
      } else {
        if (/submit|save|apply|search|checkout|buy|continue|next|login|confirm|add|create|start|filter/i.test(labelLower)) {
          score += 0.28;
        }
      }

      if (el.cursorCue === 'pointer' || el.kind === 'button' || el.kind === 'input') score += 0.14;

      // Unfilled input priority: Officers strongly complete forms first; Gamers prefer jumping to action unless required
      if (el.kind === 'input' && !String(el.currentValue || '').trim() && !this.filledOnState.has(labelKey)) {
        if (this.persona.id === 'chaos_explorer') score -= 0.10;
        else if (prof === 'officer') score += 0.74;
        else if (prof === 'gamer' && goalHits === 0) score += 0.24;
        else score += 0.58;
      } else if (el.kind === 'input' && (String(el.currentValue || '').trim() || this.filledOnState.has(labelKey))) {
        score -= 0.90;
      }

      if (el.thumbZone === 'hard' && this.persona.impatience > 0.6) score -= 0.20;
      if (!el.visibleLabel) score -= (this.persona.id === 'chaos_explorer' ? -0.15 : 0.28);
      if (el.contrastRatio < 3.0) score -= 0.18;

      if (hist.dead) score -= 2.5;
      if (hist.count > 0) score -= (0.85 + 0.35 * skill) * hist.count;

      // Lower noise for Elite/Champion/Blue-Chip specialists; higher exploratory spread for Amateur/Newbie/Chaos
      const noiseSigma = (0.04 + 0.13 * this.persona.curiosity) * (1.25 - 0.65 * skill);
      score += this.rng.gaussian(0, Math.max(0.02, noiseSigma), 2.0);
      return { el, score: +score.toFixed(3), hist };
    }).sort((a, b) => b.score - a.score);

    const best = scored[0];
    const alternatives = scored.slice(1, 3).map(s => `"${s.el.visibleLabel || s.el.kind}" (${s.el.visualId}, score=${s.score})`);

    if (best.score < -0.35) {
      return {
        type: prevVisits >= 2 ? 'back' : 'scroll',
        direction: 'down',
        dwellMs,
        rationale: {
          uiEvidence: `All visible controls on "${observation.screenTitle}" were already tried or unresponsive.`,
          personaRelevance: `${this.persona.name} [${this.persona.logicMode}] avoids repeating dead actions and explores further.`,
          optionContrast: `Chose navigation over repeating ${best.el.visualId} ("${best.el.visibleLabel || best.el.kind}").`
        }
      };
    }

    const chosen = best.el;
    const useTabAccelerator = Boolean(
      (pp.tabNavRate || 0) > 0 &&
      this.stepIndex > 1 &&
      (chosen.kind === 'input' || chosen.kind === 'button') &&
      this.rng.chance(pp.tabNavRate * 0.55)
    );

    const rationale = {
      uiEvidence: `Control ${chosen.visualId} ("${chosen.visibleLabel || chosen.kind}") at [${chosen.bounds.join(', ')}] (contrast ${chosen.contrastRatio}:1, ${chosen.cursorCue} cue).`,
      personaRelevance: `${this.persona.name} [${this.persona.logicMode}, skill=${Math.round(skill * 100)}%, patience=${this.patience}/100] pursuing "${this.goal}".`,
      optionContrast: alternatives.length > 0
        ? `Selected over ${alternatives.join(' and ')} via ${prof} domain weighting and unvisited priority.`
        : `Only salient actionable control matching ${this.persona.name}'s perceptual gate.`
    };

    if (chosen.kind === 'input') {
      const textToType = this.chooseInputValue(chosen);
      this.filledOnState.add(`${fp}:${chosen.kind}:${(chosen.visibleLabel || '').toLowerCase()}`);
      this.triedOnState.set(`${fp}:${chosen.visualId}`, { count: (best.hist.count || 0) + 1, dead: false });
      return {
        type: 'type',
        target: chosen,
        text: textToType,
        useTabAccelerator,
        submitAfter: /search|query|filter/i.test(chosen.visibleLabel || '') || Boolean((pp.shortcutRate || 0) >= 0.45 && /promo|code|email/i.test(chosen.visibleLabel || '')),
        dwellMs,
        rationale
      };
    }

    this.triedOnState.set(`${fp}:${chosen.visualId}`, { count: (best.hist.count || 0) + 1, dead: best.hist.dead });
    return {
      type: 'click',
      target: chosen,
      useTabAccelerator,
      dwellMs,
      rationale
    };
  }

  recordOutcome({ decision, deadClick = false, rageClicks = 0, slippedOutside = false, stateChanged = false, usedKeyboardShortcut = false }) {
    if (usedKeyboardShortcut) this.keyboardShortcutsUsed++;
    const strictness = this.persona.demandStrictness ?? 1.0;
    if (deadClick) {
      const fp = this.stateHistory[this.stateHistory.length - 1];
      if (fp && decision?.target?.visualId) {
        const key = `${fp}:${decision.target.visualId}`;
        const prev = this.triedOnState.get(key) || { count: 1, dead: false };
        this.triedOnState.set(key, { count: prev.count, dead: true });
      }
      this.frustration = Math.min(100, Math.round(this.frustration + (15 + rageClicks * 5) * strictness));
      this.patience = Math.max(0, this.patience - Math.round(12 * (0.6 + this.persona.impatience) * strictness));
      this.confidence = Math.max(10, this.confidence - 10);
      this.addMemory({
        kind: 'reflection',
        importance: 9,
        content: `Clicked "${decision?.target?.visibleLabel || decision?.target?.visualId}" as ${this.persona.name} but nothing happened${rageClicks > 0 ? ` — fired ${rageClicks} follow-up rage clicks` : ''}.`
      });
    } else if (stateChanged) {
      this.frustration = Math.max(0, this.frustration - 5);
      this.patience = Math.max(0, this.patience - 3);
      this.confidence = Math.min(99, this.confidence + 4);
      this.addMemory({
        kind: 'action',
        importance: 7,
        content: `Completed ${decision.type} on "${decision?.target?.visibleLabel || decision.type}" and observed expected UI response.`
      });
    } else {
      this.patience = Math.max(0, this.patience - 5);
      if (slippedOutside) {
        this.frustration = Math.min(100, this.frustration + 7);
        this.addMemory({
          kind: 'action',
          importance: 8,
          content: `Pointer/finger slipped outside cramped target "${decision?.target?.visibleLabel || decision?.target?.visualId}".`
        });
      }
    }
  }

  runSlowReflection(observation, repeatVisits) {
    let insight;
    const prof = this.persona.profession || 'general';
    if (repeatVisits >= 2) {
      insight = `Returned to "${observation.screenTitle || 'this screen'}" ${repeatVisits + 1} times; ${prof === 'officer' ? 'workflow state transition is ambiguous' : prof === 'gamer' ? 'HUD navigation loop is stalling progression' : 'studio navigation hierarchy feels circular'}.`;
    } else if (this.frustration >= 45) {
      insight = `Frustration at ${this.frustration}/100 against ${this.persona.name}'s expectations (${(this.persona.demands || [])[0] || 'responsive controls'}).`;
    } else {
      insight = `${this.persona.name} [${this.persona.logicMode}] progressing steadily on "${observation.screenTitle || 'current view'}" toward "${this.goal}".`;
    }
    this.reflections.push({ step: this.stepIndex, timestampMs: this.simulatedClockMs, insight });
    this.addMemory({ kind: 'reflection', importance: 8, content: insight });

    if (this.rng.chance(0.35)) {
      const wonderByProf = {
        officer: `As ${this.persona.name}, I wonder if batch keyboard shortcuts, Tab-order hints, or an export confirmation log exist here.`,
        gamer: `As ${this.persona.name}, I wonder if hotkeys, instant animation cancel, or tighter frame response are supported on this HUD.`,
        artist: `As ${this.persona.name}, I wonder how the linework, tonal dynamic range, and typography spacing hold up at 300% zoom.`
      };
      this.addMemory({
        kind: 'wonder',
        importance: 3,
        content: wonderByProf[prof] || `As ${this.persona.name}, I wonder if there's a faster shortcut or clearer confirmation message here.`
      });
    }
  }

  evaluateExpectations({ rawTelemetry = {}, affordanceIssues = [], professionSignals = {} } = {}) {
    const exp = this.persona.expectations || {};
    const breaches = [];
    let checks = 0;

    const checkMax = (metric, actual, limit, label, severity = 6) => {
      if (limit === undefined || actual === undefined || actual === null) return;
      checks++;
      if (actual > limit) {
        breaches.push({ metric, actual, expectedMax: limit, label: `${label} (${actual} > ${limit})`, severity });
      }
    };
    const checkMin = (metric, actual, limit, label, severity = 6) => {
      if (limit === undefined || actual === undefined || actual === null) return;
      checks++;
      if (actual < limit) {
        breaches.push({ metric, actual, expectedMin: limit, label: `${label} (${actual} < ${limit})`, severity });
      }
    };

    const wv = rawTelemetry.webVitals || {};
    const ag = rawTelemetry.androidGfx || {};
    checkMax('deadClicks', rawTelemetry.deadClicks ?? 0, exp.maxDeadClicks, 'Dead clicks exceeded persona tolerance', 12);
    checkMax('INP', wv.INP, exp.maxInpMs, 'Input latency (INP ms) exceeded persona SLA', 9);
    checkMax('LCP', wv.LCP, exp.maxLcpMs, 'Largest Contentful Paint (ms) exceeded persona SLA', 6);
    checkMax('longTaskMaxMs', wv.longTasksCount > 0 ? Math.round((wv.longTasksTotalMs || 55) / Math.max(1, wv.longTasksCount)) : 0, exp.maxLongTaskMs, 'Main-thread LongTask frame spike exceeded budget', 8);
    checkMax('CLS', wv.CLS, exp.maxCls, 'Cumulative Layout Shift exceeded stability threshold', 7);
    checkMax('androidJankPct', ag.jankyPct, exp.maxAndroidJankPct, 'Android frame jank % exceeded target', 8);
    checkMax('consoleErrors', (rawTelemetry.consoleErrors || []).length, exp.maxConsoleErrors, 'Runtime console errors exceeded tolerance', 9);

    // Perceptual & profession-specific structural checks
    if (exp.minContrastRatio !== undefined) {
      checks++;
      const lowContrast = affordanceIssues.filter(i => i.issue === 'low_contrast_control' || (i.contrastRatio && i.contrastRatio < exp.minContrastRatio));
      if (lowContrast.length > 0) {
        breaches.push({ metric: 'contrastRatio', actual: lowContrast[0].contrastRatio ?? '<threshold', expectedMin: exp.minContrastRatio, label: `${lowContrast.length} control(s) below ${exp.minContrastRatio}:1 contrast demand`, severity: 8 });
      }
    }
    if (exp.minTargetPx !== undefined) {
      checks++;
      const tiny = affordanceIssues.filter(i => i.issue === 'undersized_target' || i.issue === 'undersized_touch_target');
      if (tiny.length > 0) {
        breaches.push({ metric: 'targetSizePx', actual: tiny.length, expectedMax: 0, label: `${tiny.length} control(s) smaller than target hitbox demand`, severity: 6 });
      }
    }
    checkMax('unlabeledInputs', professionSignals.unlabeledInputsCount, exp.maxUnlabeledInputs, 'Unlabeled form inputs violated Officer clarity demand', 8);
    checkMax('nonKeyboardClickables', professionSignals.nonKeyboardClickablesCount, exp.maxNonKeyboardClickables, 'Non-focusable div click handlers violated Officer keyboard demand', 7);
    checkMax('brokenImages', professionSignals.brokenImagesCount, exp.maxBrokenImages, 'Broken image assets violated Artist fidelity demand', 14);
    checkMax('blurryImages', professionSignals.blurryUpscaledImagesCount, exp.maxBlurryImages, 'Upscaled blurry raster assets violated Artist resolution demand', 10);
    checkMax('textOverflows', professionSignals.textOverflowCount, exp.maxTextOverflows, 'Clipped/overflowing control text violated Artist typography demand', 8);
    checkMax('fontFamilies', professionSignals.distinctFontFamiliesCount, exp.maxFontFamilies, 'Font-family sprawl violated Artist typographic discipline', 6);
    checkMax('rowAlignmentJitter', professionSignals.rowAlignmentJitterCount, exp.maxRowJitterPx !== undefined ? 0 : undefined, `Toolbar controls misaligned beyond ${exp.maxRowJitterPx}px baseline tolerance`, 7);

    const strictness = this.persona.demandStrictness ?? 1.0;
    const totalPenalty = breaches.reduce((s, b) => s + b.severity * strictness, 0);
    const domainSatisfactionScore = Math.max(5, Math.min(100, +(100 - totalPenalty).toFixed(1)));

    return {
      profession: this.persona.profession || 'general',
      tier: this.persona.tier || 'standard',
      demandStrictness: strictness,
      demands: this.persona.demands || [],
      checksEvaluated: checks,
      metCount: Math.max(0, checks - breaches.length),
      violatedCount: breaches.length,
      slaBreaches: breaches,
      domainSatisfactionScore
    };
  }

  computeSusScore({ deadClicks = 0, rageClickBursts = 0, affordanceIssuesCount = 0, jankEvents = 0, totalActions = 1, crashes = 0, expectationsReport = null }) {
    const strictness = this.persona.demandStrictness ?? 1.0;
    const deadRate = deadClicks / Math.max(1, totalActions);
    const breachPenalty = expectationsReport
      ? Math.min(26, expectationsReport.slaBreaches.reduce((s, b) => s + b.severity * 0.45, 0) * strictness)
      : 0;
    let sus = 90
      - deadRate * 40 * strictness
      - rageClickBursts * 5.8 * strictness
      - Math.min(18, affordanceIssuesCount * 2.1 * strictness)
      - Math.min(16, jankEvents * 3.0 * strictness)
      - Math.min(12, this.backtracks * 3.5)
      - (crashes > 0 ? 30 : 0)
      - breachPenalty * 0.55
      - Math.max(0, (this.frustration - 25) * 0.20);
    sus = Math.max(5, Math.min(98, +sus.toFixed(1)));
    const grade = sus >= 85 ? 'A+' : sus >= 78 ? 'A' : sus >= 68 ? 'B' : sus >= 52 ? 'C' : 'D';
    return { susScore: sus, uxGrade: grade };
  }
}

export function interviewPersona(report, question) {
  const q = String(question || 'What was most confusing, slow, or below your professional standards during this session?').trim();
  const qTokens = new Set(tokenizeWords(q));
  const memories = (report?.memoryStream || [])
    .map(m => {
      const overlap = tokenizeWords(m.content).filter(t => qTokens.has(t)).length;
      return { ...m, matchScore: overlap * 2 + (m.importance || 5) * 0.3 };
    })
    .sort((a, b) => b.matchScore - a.matchScore || b.step - a.step)
    .slice(0, 4);

  const p = report?.persona || {};
  const expRep = report?.expectationsReport;
  const roleHeader = p.profession && p.profession !== 'general'
    ? `${p.name} [${p.profession.toUpperCase()} • tier=${p.tier}, logic=${p.logicMode}, SUS ${report?.telemetry?.susScore ?? 'N/A'}/100, DomainFit ${expRep?.domainSatisfactionScore ?? 'N/A'}/100]`
    : `${p.name || 'Simulated User'} (SUS ${report?.telemetry?.susScore ?? 'N/A'}/100)`;

  const deadSummary = (report?.telemetry?.deadClicks || 0) > 0
    ? `I ran into ${report.telemetry.deadClicks} unresponsive click(s) (and rage-clicked ${report.telemetry.rageClickBursts || 0} time(s)) where the UI looked clickable but gave no visual feedback.`
    : 'Every control I activated responded without dead clicks.';

  const breachSummary = expRep?.slaBreaches?.length > 0
    ? `Against my ${p.tier || 'role'} demands, ${expRep.slaBreaches.length} SLA breach(es) stood out: ${expRep.slaBreaches.slice(0, 3).map(b => b.label).join('; ')}.`
    : (report?.affordanceIssues || []).length > 0
      ? `I also noticed ${report.affordanceIssues.length} usability issue(s), such as ${report.affordanceIssues.slice(0, 2).map(a => `${a.issue} on "${a.label || a.visualId}"`).join(' and ')}.`
      : 'All of my core speed, clarity, and visual craft expectations were satisfied.';

  return {
    persona: p.name || 'Simulated User',
    profession: p.profession || 'general',
    tier: p.tier || 'standard',
    question: q,
    response: `Speaking as ${roleHeader}: ${deadSummary} ${breachSummary} Key moments from my memory: ${memories.map(m => `[Step ${m.step}] ${m.content}`).join(' ')}`,
    slaBreaches: expRep?.slaBreaches || [],
    groundedMemories: memories
  };
}

// ============================================================================
// 5. DETERMINISTIC REPLAY EXPORTERS (Maestro YAML + Playwright Spec)
// ============================================================================

function yamlQuote(val) {
  return JSON.stringify(String(val ?? ''));
}

export function exportMaestroYaml({ target, packageName, url, actionTrace = [], selectorVault = new Map() }) {
  const headerId = packageName || (url ? url : String(target || 'com.example.app'));
  const lines = [
    `# Auto-generated by PersonaLoop Human-Behavior QA Engine`,
    packageName ? `appId: ${headerId}` : `url: ${yamlQuote(headerId)}`,
    `---`,
    `- launchApp`
  ];

  for (const step of actionTrace) {
    const sealed = selectorVault.get(`${step.step}:${step.visualId}`) || {};
    if (step.type === 'click') {
      if (sealed.androidResourceId) {
        lines.push(`- tapOn:`, `    id: ${yamlQuote(sealed.androidResourceId)}`);
      } else if (step.visibleLabel) {
        lines.push(`- tapOn: ${yamlQuote(step.visibleLabel)}`);
      } else {
        lines.push(`- tapOn:`, `    point: "${Math.round(step.x)},${Math.round(step.y)}"`);
      }
      if (step.deadClick) {
        lines.push(`# WARNING [Step ${step.step}]: Dead click detected on ${yamlQuote(step.visibleLabel || step.visualId)} (rageClicks=${step.rageClicks || 0})`);
      }
    } else if (step.type === 'type') {
      if (sealed.androidResourceId) {
        lines.push(`- tapOn:`, `    id: ${yamlQuote(sealed.androidResourceId)}`);
      } else if (step.visibleLabel) {
        lines.push(`- tapOn: ${yamlQuote(step.visibleLabel)}`);
      }
      lines.push(`- inputText: ${yamlQuote(step.typedText || '')}`);
      if (step.submitted) lines.push(`- pressKey: Enter`);
    } else if (step.type === 'scroll') {
      lines.push(`- scroll`);
    } else if (step.type === 'back') {
      lines.push(`- back`);
    }
  }
  return lines.join('\n') + '\n';
}

export function exportPlaywrightSpec({ url, seed = 42, personaId = 'impatient_commuter', viewport = { width: 1280, height: 800 }, actionTrace = [], selectorVault = new Map() }) {
  const stepLines = [];
  for (const step of actionTrace) {
    const sealed = selectorVault.get(`${step.step}:${step.visualId}`) || {};
    stepLines.push(`  // Step ${step.step}: ${step.type.toUpperCase()} "${(step.visibleLabel || step.visualId || '').replace(/\r?\n/g, ' ')}"${step.deadClick ? ' [DEAD-CLICK FLAGGED]' : ''}`);
    if (step.type === 'click') {
      if (sealed.cssSelector) {
        stepLines.push(`  await page.locator(${JSON.stringify(sealed.cssSelector)}).first().click({ position: { x: ${Math.max(1, Math.round((step.x ?? 10) - (step.bounds?.[0] ?? 0)))}, y: ${Math.max(1, Math.round((step.y ?? 10) - (step.bounds?.[1] ?? 0)))} } });`);
      } else {
        stepLines.push(`  await page.mouse.click(${step.x ?? 100}, ${step.y ?? 100});`);
      }
    } else if (step.type === 'type') {
      if (sealed.cssSelector) {
        stepLines.push(`  await page.locator(${JSON.stringify(sealed.cssSelector)}).first().fill(${JSON.stringify(step.typedText || '')});`);
      } else {
        stepLines.push(`  await page.mouse.click(${step.x ?? 100}, ${step.y ?? 100});`);
        stepLines.push(`  await page.keyboard.type(${JSON.stringify(step.typedText || '')});`);
      }
      if (step.submitted) stepLines.push(`  await page.keyboard.press('Enter');`);
    } else if (step.type === 'scroll') {
      stepLines.push(`  await page.mouse.wheel(0, 420);`);
    } else if (step.type === 'back') {
      stepLines.push(`  await page.goBack();`);
    }
  }

  return [
    `// Auto-generated by PersonaLoop Human-Behavior QA Engine (seed=${seed}, persona=${personaId})`,
    `import { test, expect } from '@playwright/test';`,
    ``,
    `test('PersonaLoop replay (${personaId}, seed=${seed})', async ({ page }) => {`,
    `  const consoleErrors = [];`,
    `  page.on('pageerror', err => consoleErrors.push(err.message));`,
    `  await page.setViewportSize({ width: ${viewport.width}, height: ${viewport.height} });`,
    `  await page.goto(${JSON.stringify(url || 'http://127.0.0.1:3000')});`,
    ...stepLines,
    `  expect(consoleErrors).toEqual([]);`,
    `});`,
    ``
  ].join('\n');
}
