export function parseTaskPlanProgress(markdown = '') {
  const raw = typeof markdown === 'string' ? markdown : '';
  const lines = raw.split(/\r?\n/);
  let completed = 0;
  let inProgress = 0;
  let pending = 0;
  let activeGoal = '';
  let executionMode = '';
  let pdcaCycle = null;
  let pdcaPhase = '';
  const items = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const goalMatch = line.match(/^\*\*Active Goal:\*\*\s*(.+)$/i);
    if (goalMatch) {
      activeGoal = goalMatch[1].trim();
      continue;
    }
    const modeMatch = line.match(/^\*\*Execution Mode:\*\*\s*(.+)$/i);
    if (modeMatch) {
      executionMode = modeMatch[1].trim();
      continue;
    }
    const pdcaMatch = line.match(/^\*\*PDCA Cycle #(\d+):\*\*\s*\[([A-Z_]+)\]/i);
    if (pdcaMatch) {
      pdcaCycle = Number(pdcaMatch[1]);
      pdcaPhase = pdcaMatch[2].toLowerCase();
      continue;
    }
    const match = line.match(/^(\s*-\s*\[)([ xX/!])(\]\s*)(.+)$/);
    if (!match) continue;
    const rawMarker = match[2];
    const marker = rawMarker.toLowerCase();
    const state = marker === 'x' ? 'completed' : marker === '/' ? 'in_progress' : 'pending';
    if (state === 'completed') completed++;
    else if (state === 'in_progress') inProgress++;
    else pending++;
    items.push({
      lineIndex: i,
      state,
      marker: marker === 'x' ? 'x' : marker === '/' ? '/' : ' ',
      text: match[4].trim()
    });
  }
  const total = completed + inProgress + pending;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  return {
    completed,
    inProgress,
    pending,
    total,
    percent,
    items,
    ...(activeGoal ? { activeGoal } : {}),
    ...(executionMode ? { executionMode } : {}),
    ...(pdcaCycle !== null ? { pdcaCycle, pdcaPhase } : {})
  };
}

export function toggleTaskPlanLine(markdown = '', lineIndex, nextState) {
  if (!Number.isInteger(lineIndex) || lineIndex < 0) {
    throw Error('Invalid task line index');
  }
  const raw = typeof markdown === 'string' ? markdown : '';
  const lines = raw.split(/\r?\n/);
  if (lineIndex >= lines.length) {
    throw Error(`Task line index ${lineIndex} out of range`);
  }
  const match = lines[lineIndex].match(/^(\s*-\s*\[)([ xX/!])(\]\s*)(.+)$/);
  if (!match) {
    throw Error(`Line ${lineIndex} is not a checklist item`);
  }
  const current = match[2].toLowerCase();
  let targetMarker;
  if (nextState === 'completed' || nextState === 'x') targetMarker = 'x';
  else if (nextState === 'in_progress' || nextState === '/') targetMarker = '/';
  else if (nextState === 'pending' || nextState === ' ') targetMarker = ' ';
  else targetMarker = current === 'x' ? ' ' : 'x';

  lines[lineIndex] = `${match[1]}${targetMarker}${match[3]}${match[4]}`;
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    if (/^Last Updated:/i.test(lines[i])) {
      lines[i] = `Last Updated: ${new Date().toISOString()}`;
    }
  }
  return lines.join('\n');
}

export function appendSteeringTask(markdown = '', taskText = '', state = 'pending') {
  if (typeof taskText !== 'string' || !taskText.trim() || taskText.length > 1000) {
    throw Error('Task text must be a non-empty string up to 1000 characters');
  }
  const cleanText = taskText.replace(/[\r\n]+/g, ' ').trim();
  const marker = state === 'completed' || state === 'x' ? 'x' : state === 'in_progress' || state === '/' ? '/' : ' ';
  const nowIso = new Date().toISOString();
  const raw = typeof markdown === 'string' ? markdown : '';
  if (!raw.trim()) {
    return `# Task Plan\nLast Updated: ${nowIso}\n\n- [${marker}] ${cleanText}\n`;
  }
  const lines = raw.replace(/\s+$/, '').split(/\r?\n/);
  for (let i = 0; i < Math.min(lines.length, 6); i++) {
    if (/^Last Updated:/i.test(lines[i])) {
      lines[i] = `Last Updated: ${nowIso}`;
    }
  }
  lines.push(`- [${marker}] ${cleanText}`);
  return lines.join('\n') + '\n';
}

export function computeSessionHealth({ events = [], byteCount = 0, turnGapMs = 45000, turnBudgetMax, executionMode } = {}) {
  const effectiveMax = Number.isSafeInteger(turnBudgetMax) && turnBudgetMax > 0
    ? turnBudgetMax
    : (executionMode === 'one_shot' ? 128 : executionMode === 'task_mode' ? 32 : 4);
  const resolvedMode = executionMode || 'interactive';
  let currentTurnCalls = 0;
  let totalAdmissions = 0;
  let lastAdmissionTs = 0;
  const safeEvents = Array.isArray(events) ? events : [];
  for (const ev of safeEvents) {
    if (!ev) continue;
    if (ev.type === 'autopilot_nudged' || ev.type === 'turn_reset') {
      currentTurnCalls = 0;
      continue;
    }
    if (ev.type !== 'tool_admission' && ev.phase !== 'admission') continue;
    if (ev.tool === 'activity_stream') continue;
    if (ev.tool === 'batch_action' && ev.arguments?.pdca?.phase === 'plan') {
      currentTurnCalls = 0;
    }
    totalAdmissions++;
    const ts = typeof ev.ts === 'number' ? ev.ts : Date.parse(ev.time || ev.timestamp || '') || 0;
    if (lastAdmissionTs > 0 && ts > 0 && ts - lastAdmissionTs > turnGapMs) {
      currentTurnCalls = 0;
    }
    currentTurnCalls++;
    if (ts > 0) lastAdmissionTs = ts;
  }
  const safeBytes = Number.isFinite(byteCount) && byteCount > 0 ? Math.floor(byteCount) : 0;
  const contextKb = Math.round(safeBytes / 1024);
  const contextStatus = contextKb >= 250 ? 'critical' : contextKb >= 120 ? 'warm' : 'optimal';
  const turnStatus = currentTurnCalls >= effectiveMax ? 'limit_reached' : currentTurnCalls >= effectiveMax - 1 ? 'near_limit' : 'ready';
  return {
    executionMode: resolvedMode,
    currentTurnCalls,
    turnBudgetMax: effectiveMax,
    turnBudgetExceeded: currentTurnCalls > effectiveMax,
    turnStatus,
    totalAdmissions,
    contextBytes: safeBytes,
    contextKb,
    contextStatus
  };
}

export function evaluateQualityGate({
  goal = '',
  planProgress = null,
  syntaxValidation = {},
  structuralDiff = {},
  diagnostics = [],
  dshExec = null,
  dshExecChain = null,
  visualEval = null,
  visualGate = null,
  jevAttestation = null,
  pdca = null
} = {}) {
  const effectiveGoal = String(goal || pdca?.goal || planProgress?.activeGoal || '').trim();
  const clearGoalDefined = Boolean(effectiveGoal && effectiveGoal !== '(none set)');
  const structuredPlanActive = Boolean((planProgress?.total ?? 0) > 0 || (pdca?.wbs?.length ?? 0) > 0);
  const syntaxEntries = Object.values(syntaxValidation || {});
  const hasSyntaxFailure = syntaxEntries.includes('failed') || (Array.isArray(diagnostics) && diagnostics.some(d => d?.severity === 'error'));
  const syntaxClean = !hasSyntaxFailure;

  const structEntries = Object.values(structuralDiff || {});
  const removedExports = structEntries.flatMap(s => s?.removedExports ?? []);
  const structuralClean = removedExports.length === 0;

  let verificationExecuted = false;
  let verificationPassed = false;
  if (Array.isArray(dshExecChain) && dshExecChain.length > 0) {
    verificationExecuted = true;
    verificationPassed = dshExecChain.every(step => step && step.exitCode === 0 && !step.timedOut);
  } else if (dshExec && !dshExec.jobId && dshExec.exitCode !== undefined) {
    verificationExecuted = true;
    verificationPassed = dshExec.exitCode === 0 && !dshExec.timedOut;
  } else if (pdca?.cycle?.checkResults?.verificationPassed === true) {
    verificationExecuted = true;
    verificationPassed = true;
  }

  let score = 0;
  if (clearGoalDefined) score += 20;
  if (structuredPlanActive) score += 20;
  if (syntaxClean) score += 25;
  if (structuralClean) score += 15;
  if (verificationPassed) score += 20;
  else if (!verificationExecuted && syntaxClean && structuralClean) score += 10;

  const evalItems = Array.isArray(visualEval) ? visualEval.filter(Boolean) : (visualEval && typeof visualEval === 'object' ? [visualEval] : []);
  const visualEvaluated = evalItems.length > 0;
  const failingVisual = evalItems.find(v => v.commercialReady === false);
  const visualGateRequired = Boolean(visualGate && visualGate.required);
  const visualGatePassed = !visualGateRequired || Boolean(visualGate.passed);
  const visualCommercialReady = (!visualEvaluated || !failingVisual) && visualGatePassed;
  if ((visualEvaluated || visualGateRequired) && !visualCommercialReady) {
    score = Math.max(0, score - 20);
  }
  const jevRequired = Boolean(jevAttestation && jevAttestation.required);
  const jevNotarized = !jevRequired || Boolean(jevAttestation.verified);
  if (jevRequired && !jevNotarized) {
    score = Math.max(0, score - 25);
  }

  const minScore = pdca?.qualityStandard?.minScore ?? 90;
  const grade = score >= 95 ? 'A+' : score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : 'F';
  const blockingIssues = [];
  if (!clearGoalDefined) blockingIssues.push('Clear project/cycle goal is not yet defined');
  if (!structuredPlanActive) blockingIssues.push('Structured WBS or TASK_PLAN.md checklist is empty');
  if (!syntaxClean) blockingIssues.push('Syntax validation reported errors');
  if (!structuralClean) blockingIssues.push(`Removed exported symbols detected: ${removedExports.join(', ')}`);
  if (verificationExecuted && !verificationPassed) blockingIssues.push('Verification command failed or timed out');
  if (visualEvaluated && failingVisual) {
    const defectSummary = (failingVisual.defects || []).slice(0, 3).join('; ') || 'below commercial threshold';
    blockingIssues.push(`Commercial Visual Gate (<${failingVisual.minScore ?? 92}/100, got ${failingVisual.score ?? 0}): ${defectSummary}`);
  }
  if (visualGateRequired && !visualGatePassed) {
    for (const issue of (visualGate.blockingIssues || ['Visual evaluation + read_file inspection required for generated image/3D deliverables']).slice(0, 3)) {
      blockingIssues.push(issue);
    }
  }
  if (jevRequired && !jevNotarized) {
    const jevIssues = (jevAttestation.blockingIssues || []).slice(0, 3).join('; ') || 'missing or rejected Ed25519 attestation';
    blockingIssues.push(`Jev Notary Cryptographic Gate failed: ${jevIssues}`);
  }

  const passed = syntaxClean && structuralClean && (!verificationExecuted || verificationPassed) && visualCommercialReady && jevNotarized;
  const highStandardMet = passed && score >= minScore && clearGoalDefined && structuredPlanActive && verificationPassed;

  let nextPdcaRecommendation = 'Continue execution';
  if (!clearGoalDefined || !structuredPlanActive) {
    nextPdcaRecommendation = 'PDCA [PLAN]: Define a clear goal, quality standard criteria, and WBS milestones';
  } else if (!syntaxClean || !structuralClean || (verificationExecuted && !verificationPassed)) {
    nextPdcaRecommendation = 'PDCA [ACT -> PLAN]: Analyze root cause of verification/syntax failure and iterate next cycle';
  } else if (jevRequired && !jevNotarized) {
    nextPdcaRecommendation = 'PDCA [CHECK -> DO]: Resolve Jev Notary audit/concordance findings and obtain genuine Ed25519 attestation';
  } else if ((visualEvaluated || visualGateRequired) && !visualCommercialReady) {
    nextPdcaRecommendation = 'PDCA [CHECK -> DO]: Run visual_eval (>=92/100) AND inspect the rendered image via read_file before reporting generated images or 3D models';
  } else if (!verificationExecuted) {
    nextPdcaRecommendation = 'PDCA [CHECK]: Run deterministic test/verification suite (dsh_exec / dsh_exec_chain) to prove high standard';
  } else if (highStandardMet) {
    nextPdcaRecommendation = 'PDCA [ACT]: High standard verified (100/100); standardize invariants and mark milestone/task completed';
  }

  return {
    score,
    minScore,
    grade,
    passed,
    highStandardMet,
    pillars: {
      clearGoalDefined,
      structuredPlanActive,
      syntaxClean,
      structuralClean,
      verificationExecuted,
      verificationPassed,
      ...((visualEvaluated || visualGateRequired) ? { visualCommercialReady } : {}),
      ...(jevRequired ? { jevNotarized } : {})
    },
    blockingIssues,
    recommendation: nextPdcaRecommendation
  };
}

export function classifyAuditCategory(entry = {}) {
  if (!entry || typeof entry !== 'object') return 'read';
  if (entry.ok === false && entry.phase === 'completion') return 'error';
  const tool = String(entry.tool || '');
  if (['write_file', 'write', 'edit', 'task_plan', 'snapshot_manager', 'memory_record', 'task_checkpoint'].includes(tool)) {
    return 'mutation';
  }
  if (tool === 'batch_action') {
    const args = entry.arguments || {};
    if (args.files?.length || args.edits?.length || args.plan || args.checkpoint || args.pdca) return 'mutation';
    if (args.dsh_exec || args.dsh_exec_chain?.length) return 'exec';
    return 'read';
  }
  if (['dsh_exec', 'subagent_exec', 'run_command', 'bash', 'verify_artifact', 'web_perf', 'dsh_task_start'].includes(tool)) {
    return 'exec';
  }
  return 'read';
}

export function buildFollowUpRecoveryPrompt(followUp = {}) {
  const id = typeof followUp?.id === 'string' && followUp.id.trim() ? followUp.id.trim() : 'active';
  const ws = typeof followUp?.workspace === 'string' && followUp.workspace.trim() ? followUp.workspace.trim() : 'custom';
  const next = typeof followUp?.nextStep === 'string' && followUp.nextStep.trim() ? followUp.nextStep.trim() : 'Continue the active task plan';
  const conn = followUp?.connectorName || (process.env.BRIDGE_SERVER_NAME && /2\b/.test(process.env.BRIDGE_SERVER_NAME) ? "Local MCP 2" : "Local MCP");
  return `@${conn} Call task_follow_up({ followUpId: "${id}", status: "progress", summary: "Resuming workspace (${ws}) after turn boundary", nextStep: ${JSON.stringify(next)} }) and proceed.`;
}
