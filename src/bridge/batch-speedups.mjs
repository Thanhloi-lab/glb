import fs from 'node:fs';
import path from 'node:path';

export function canParallelizeBatchSearches(searches) {
  return (
    Array.isArray(searches) &&
    searches.length > 1 &&
    !searches.some((s) => s?.skill || s?.browser || s?.visual_eval || s?.code_audit === 'jev')
  );
}

export function selectSessionPeerProgress({ peerSnap, sessionSigMap, root, sessionKey, compactResponse }) {
  if (!peerSnap?.active || !peerSnap?.peerDigest) return null;
  const peerSigKey = `${path.resolve(root)}::${sessionKey}`;
  const stableDigest = String(peerSnap.peerDigest).replace(/\(\d+s left\)/g, '(active)');
  const claimIds = (peerSnap.activeClaims || []).map((c) => c?.claimId || c?.actor || '').join(',');
  const peerSig = `${peerSnap.updatedAt || ''}|${stableDigest}|${claimIds}`;
  const isCompactPeer = compactResponse !== false;
  if (isCompactPeer && sessionSigMap.get(peerSigKey) === peerSig) {
    return null;
  }
  if (sessionSigMap.size >= 512) {
    const oldest = sessionSigMap.keys().next().value;
    if (oldest !== undefined) sessionSigMap.delete(oldest);
  }
  sessionSigMap.set(peerSigKey, peerSig);
  if (!isCompactPeer) return peerSnap;
  return {
    active: true,
    updatedAt: peerSnap.updatedAt,
    peerDigest: peerSnap.peerDigest,
    activeClaims: peerSnap.activeClaims ?? [],
    latestHandoff: peerSnap.latestHandoff ?? null,
    recentMilestoneCount: peerSnap.recentMilestones?.length ?? 0
  };
}

const CLOUD_FAST_OMIT_BATCH_PROPS = new Set([
  'watchdog',
  'scheduler',
  'routing',
  'economizer',
  'working_context',
  'shadow_worktree',
  'autoRepair',
  'coding_task',
  'peerVerifyExec',
  'mesh_dispatch',
  'syncToPeers'
]);

const CORE_OMIT_BATCH_PROPS = new Set([
  ...CLOUD_FAST_OMIT_BATCH_PROPS,
  'pdca',
  'shared_progress',
  'fix_ledger',
  'dsh_ptc',
  'daemon_exec',
  'enforceQualityGate',
  'enforceEvolutionLedger',
  'enforceBootstrapRead',
  'enforceSecretEgress',
  'freehandMode',
  'ambient_delta',
  'enforceStructuralGuard',
  'executionMode'
]);

const CORE_OMIT_SEARCH_PROPS = new Set([
  'vision', 'categories', 'ocr', 'decisionVerify', 'autoEscalateDecision',
  'grid', 'offset', 'planId', 'journalId', 'mode', 'outputDir', 'outputWorkspace',
  'mountName', 'mountPath', 'goal', 'graphify', 'knowledge_graph', 'trim_pack',
  'clone_detect', 'dead_code', 'confidence', 'task_pack', 'visual_eval', 'visual_category'
]);

function stripNestedDescriptions(schema, depth = 0, omitTopProps = CLOUD_FAST_OMIT_BATCH_PROPS, slimSearches = false) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return schema;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'description' && depth >= 1) continue;
    if (k === 'properties' && v && typeof v === 'object') {
      const nextProps = {};
      for (const [pk, pv] of Object.entries(v)) {
        if (depth === 0 && omitTopProps.has(pk)) continue;
        if (slimSearches && depth === 2 && CORE_OMIT_SEARCH_PROPS.has(pk)) continue;
        nextProps[pk] = stripNestedDescriptions(pv, depth + 1, omitTopProps, slimSearches && (depth === 0 ? pk === 'searches' : true));
      }
      out[k] = nextProps;
    } else if (k === 'items' && v && typeof v === 'object') {
      out[k] = stripNestedDescriptions(v, depth + 1, omitTopProps, slimSearches);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function slimCloudFastBatchSchema(toolDef) {
  if (!toolDef || toolDef.name !== 'batch_action' || !toolDef.inputSchema) return toolDef;
  return {
    ...toolDef,
    inputSchema: stripNestedDescriptions(toolDef.inputSchema, 0, CLOUD_FAST_OMIT_BATCH_PROPS, false)
  };
}

export function slimCoreBatchSchema(toolDef) {
  if (!toolDef || toolDef.name !== 'batch_action' || !toolDef.inputSchema) return toolDef;
  return {
    ...toolDef,
    inputSchema: stripNestedDescriptions(toolDef.inputSchema, 0, CORE_OMIT_BATCH_PROPS, true)
  };
}

const CORE_OMIT_READ_PROPS = new Set(['viewMode', 'crop', 'grid', 'tileIndex', 'offset']);

export function slimToolSchemaForCore(toolDef, stripFooterFn) {
  if (!toolDef) return toolDef;
  const keepBudget = ['read_file', 'read_files', 'batch_action'].includes(toolDef.name);
  const rawDesc = typeof toolDef.description === 'string' ? toolDef.description : '';
  const stripped = typeof stripFooterFn === 'function' ? stripFooterFn(rawDesc) : rawDesc;
  const desc = keepBudget && !stripped.includes('TOOL BUDGET AWARENESS')
    ? `${stripped}\n\nTOOL BUDGET AWARENESS: Batch reads and edits; inspect truncation.`
    : stripped;
  if (toolDef.name === 'batch_action') {
    return slimCoreBatchSchema({ ...toolDef, description: desc });
  }
  const omitSet = (toolDef.name === 'read_file' || toolDef.name === 'read_files') ? CORE_OMIT_READ_PROPS : new Set();
  return {
    ...toolDef,
    description: desc,
    inputSchema: stripNestedDescriptions(toolDef.inputSchema, 0, omitSet, false)
  };
}

const HINT_SCAN_SUBDIRS = ['scripts', 'tests', 'docs', 'studio', 'chrome-extension', 'skills', 'src', 'launchers'];

export function resolveMissingPathHint(root, requestedPath) {
  if (!root || typeof requestedPath !== 'string' || !requestedPath.trim()) {
    return { autoResolved: null, suggestions: [] };
  }
  const normReq = requestedPath.replace(/\\/g, '/').replace(/^\.\//, '').trim();
  const base = path.posix.basename(normReq).toLowerCase();
  if (!base || base === '.' || base === '..') return { autoResolved: null, suggestions: [] };
  const matches = [];
  const seen = new Set();
  const visit = (dirAbs, relPrefix, depth) => {
    if (matches.length >= 8 || depth > 2) return;
    let entries;
    try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === 'projects' || ent.name === 'renders' || ent.name === 'releases') continue;
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      if (ent.isFile()) {
        if (ent.name.toLowerCase() === base && !seen.has(rel)) {
          seen.add(rel);
          matches.push(rel);
        }
      } else if (ent.isDirectory() && depth < 2) {
        if (depth === 0 && !HINT_SCAN_SUBDIRS.includes(ent.name)) continue;
        visit(path.join(dirAbs, ent.name), rel, depth + 1);
      }
    }
  };
  visit(root, '', 0);
  return {
    autoResolved: matches.length === 1 ? matches[0] : null,
    suggestions: matches.slice(0, 5)
  };
}

export async function runParallelExecChain({
  steps,
  chainSyncBudgetMs,
  batchRemainingMs,
  execStep,
  compressExecObservation,
  canBackground,
  nativeJobs,
  root,
  workspace,
  originConvId,
  now,
  randomUUID,
  persistNativeJobs,
  redact,
  publish,
  wakeCloudOnJobDone,
  signal
}) {
  const results = await Promise.all(
    steps.map(async (rawStep) => {
      const stepPayload = { ...rawStep, executable: rawStep.executable || rawStep.command, background: false };
      delete stepPayload.command;
      const explicitStepWait = stepPayload.syncWaitMs;
      delete stepPayload.syncWaitMs;
      const stepWaitMs = Math.max(1500, Math.min(explicitStepWait ?? 22000, chainSyncBudgetMs, batchRemainingMs()));
      if (canBackground()) {
        const jobController = new AbortController();
        const onParentAbort = () => jobController.abort();
        signal?.addEventListener?.('abort', onParentAbort, { once: true });
        let stepTimer;
        const stepPromise = execStep(stepPayload, jobController.signal);
        const racedStep = await Promise.race([
          stepPromise.then(
            (value) => ({ settled: true, ok: true, value }),
            (error) => ({ settled: true, ok: false, error })
          ),
          new Promise((resolve) => {
            stepTimer = setTimeout(() => resolve({ settled: false }), stepWaitMs);
          })
        ]);
        clearTimeout(stepTimer);
        if (!racedStep.settled) {
          signal?.removeEventListener?.('abort', onParentAbort);
          const stepJobId = randomUUID();
          while (nativeJobs.size >= 104) {
            const old = [...nativeJobs.values()].find((j) => j.status !== 'running');
            if (!old) break;
            nativeJobs.delete(old.jobId);
          }
          const job = {
            jobId: stepJobId,
            root,
            workspace,
            originConvId,
            status: 'running',
            createdAt: now(),
            controller: jobController,
            autoBackgrounded: true,
            syncWaitMs: stepWaitMs
          };
          nativeJobs.set(stepJobId, job);
          try { await persistNativeJobs(); } catch {}
          job.finished = stepPromise
            .then(
              (out) => {
                const c = compressExecObservation(out);
                job.output = redact(c);
                job.status = jobController.signal.aborted
                  ? 'cancelled'
                  : (c.exitCode === 0 && !c.timedOut ? 'completed' : 'failed');
              },
              (err) => {
                job.status = jobController.signal.aborted ? 'cancelled' : 'failed';
                job.error = redact(String(err?.message || err));
              }
            )
            .finally(async () => {
              job.finishedAt = now();
              try { await persistNativeJobs(); } catch (e) { job.persistenceError = redact(String(e.message)); }
              publish('native_job_finished', {
                root: job.root,
                workspace: job.workspace,
                jobId: stepJobId,
                status: job.status,
                summary: job.persistenceError ?? job.error ?? job.status
              });
              wakeCloudOnJobDone(job);
            });
          return {
            jobId: stepJobId,
            status: 'running',
            autoBackgrounded: true,
            syncWaitMs: stepWaitMs,
            nextAction: 'Poll native_job_status with jobId until terminal'
          };
        }
        signal?.removeEventListener?.('abort', onParentAbort);
        if (!racedStep.ok) throw racedStep.error;
        return compressExecObservation(racedStep.value);
      }
      const rawOut = await execStep(stepPayload, signal);
      return compressExecObservation(rawOut);
    })
  );
  const chainFailed = results.some((s) => !s.jobId && (s.exitCode !== 0 || s.timedOut));
  return { results, chainFailed };
}
