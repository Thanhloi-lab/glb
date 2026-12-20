/**
 * subagent-handlers.mjs — Handlers for `harness_skills` and `subagent_exec`.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { text, resolveExecutable, assertAllowedHostExecutable } from '../bridge-schemas.mjs';
import {
  manageHarnessSkills,
  runSubagent,
  compressExecObservation,
  validateContentSyntax
} from '../../ide/ide-tools.mjs';
import { runCodingTask } from '../../ide/worktree-sandbox.mjs';
import { autoindexWorkspace } from '../../ide/xerj-provider.mjs';
import {
  dispatchSharedProgress,
  checkSharedClaimConflicts,
  getPeerProgressDigest,
  normalizeWorkspaceRelPath,
  resolveSessionActorId
} from '../../memory/shared-progress.mjs';
import { recordSelfAmbientTouch } from '../../memory/ambient-delta.mjs';

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

export async function handleSubagentTools(name, args, ctx) {
  const {
    entry, callRoot, callCtx, signal, sessionKey, root, workspaces, serverName,
    home, runner, subagentLauncher, jailedPath, approve, isClosing,
    getMemory, setMemoryBrief, checkpoint, createSwitchyardVgrContext,
    recordTouchedForJev, sessionTouchedFiles, jevTouchKey,
    execHeadless, launchHeadless, INTERNAL_SYNTAX_CHECK_TOKEN, SUBAGENT_EXEC_TOKEN,
    persistLearnedToMemory, triggerPeerCoordSync, getSessionSignals, recordSessionSignal
  } = ctx;

  if (name === 'harness_skills') {
    const action = args.action ?? ((args.skill || args.skills?.length) ? 'load' : 'list');
    if (!await approve(`harness_skills ${action}${args.skill ? ' ' + args.skill : ''}`) || isClosing()) {
      throw Error('Owner denied or bridge shutting down');
    }
    return text(await manageHarnessSkills({
      root: callRoot, action, harness: args.harness, skill: args.skill, skills: args.skills,
      query: args.query, resources: args.resources, max_chars: args.max_chars, offset: args.offset,
      subAction: args.subAction, promptId: args.promptId, variablesJson: args.variablesJson,
      limit: args.limit, sessionId: sessionKey, forceReload: Boolean(args.forceReload),
      autoLoad: Boolean(args.autoLoad), dedupe: args.dedupe
    }));
  }

  if (name === 'subagent_exec') {
    const mem = await getMemory(callRoot);
    const brief = await mem.buildBrief({ workspace: entry.workspace, compact: true });
    if (args.coding_task !== undefined) {
      const ct = args.coding_task;
      if (!ct || typeof ct !== 'object' || Array.isArray(ct)) throw Error('Invalid coding_task payload');
      for (const f of args.files ?? []) await jailedPath(callRoot, normalizeWorkspaceRelPath(callRoot, f));
      let resolvedOracle = null;
      if (ct.oracle?.executable) {
        const rawCtExec = ct.oracle.executable;
        const resolvedCtExec = resolveExecutable(rawCtExec);
        if (typeof rawCtExec !== 'string' || rawCtExec.includes('\0') || !path.isAbsolute(resolvedCtExec)) {
          throw Error('Absolute executable path required for coding_task oracle');
        }
        assertAllowedHostExecutable(rawCtExec, resolvedCtExec, callRoot, workspaces);
        resolvedOracle = { executable: resolvedCtExec, args: ct.oracle.args || [], timeoutMs: ct.oracle.timeoutMs || 60000 };
      }
      if (!await approve(`subagent_exec coding_task (${args.agent})\n${args.prompt.slice(0, 1200)}`) || isClosing()) {
        throw Error('Owner denied or bridge shutting down');
      }
      const vgrCtx = await createSwitchyardVgrContext({
        callRoot,
        workspaceName: entry.workspace,
        callId: entry.id,
        sessionKey,
        requestedAgent: args.agent || 'auto',
        explicitModel: args.model || null,
        routingCfg: args.routing || null,
        escalateOnFailure: ct.escalateOnFailure,
        spec: args.prompt,
        initialFiles: (args.files || []).map((f) => normalizeWorkspaceRelPath(callRoot, f)),
        skills: args.skills,
        extraArgs: args.args,
        cwd: args.cwd,
        timeoutMs: args.timeoutMs ?? 180000,
        syncWaitMs: args.syncWaitMs ?? 120000,
        memoryBrief: brief,
        signal
      });
      const ctOut = await runCodingTask({
        root: callRoot,
        spec: args.prompt,
        agent: vgrCtx.initialDecision.tier,
        oracle: resolvedOracle,
        invariants: ct.invariants || [],
        maxCycles: ct.maxCycles ?? 3,
        promote: ct.promote !== false,
        staticReview: ct.staticReview,
        jailedPath,
        workerRunner: vgrCtx.workerRunner
      });
      ctOut.switchyard = await vgrCtx.finalizeVgrOutcome(ctOut);
      if (ctOut.ok && ctOut.promoted && Array.isArray(ctOut.promotedFiles) && ctOut.promotedFiles.length) {
        recordTouchedForJev(callRoot, ctOut.promotedFiles, sessionKey);
        await mem.recordAutoEpisode({ agentId: `subagent:${ctOut.switchyard.finalTier}`, tool: name, files: ctOut.promotedFiles, summary: `Subagent coding_task ${ctOut.switchyard.finalTier}: ${args.prompt.slice(0, 160)}` });
        void autoindexWorkspace(callRoot);
        if (callRoot === root) setMemoryBrief(await mem.buildBrief());
      }
      return { ...text(ctOut), isError: !ctOut.ok };
    }

    const parentActor = resolveSessionActorId(undefined, sessionKey, 'cloud');
    const subActor = `${args.agent}-${String(entry.id).slice(0, 6)}`;
    const isReadOnlyVerifier = args.role === 'verifier';
    const verifierPreHashes = new Map();
    if (isReadOnlyVerifier) {
      for (const f of args.files ?? []) {
        try { verifierPreHashes.set(f, sha256Hex(await fs.readFile(await jailedPath(callRoot, f)))); } catch {}
      }
    } else if (!args.isolated && (args.files ?? []).length) {
      const subClaimCheck = await checkSharedClaimConflicts({
        root: callRoot,
        actor: subActor,
        parentActor,
        targetPaths: args.files ?? []
      });
      if (!subClaimCheck.ok) throw Error(`CLAIM_CONFLICT: ${subClaimCheck.message}`);
      await dispatchSharedProgress({
        root: callRoot,
        jailedPath,
        action: 'claim',
        payload: {
          actor: subActor,
          node: serverName,
          files: args.files,
          intent: `subagent_exec (${args.agent}): ${args.prompt.slice(0, 120)}`,
          ttlMs: Math.min(3600000, Math.max(60000, Number(args.timeoutMs) || 300000))
        }
      }).catch(() => {});
    }
    const [preSubPeer, preSubCp] = args.isolated ? [null, null] : await Promise.all([
      getPeerProgressDigest({ root: callRoot, viewerActor: parentActor }).catch(() => null),
      checkpoint({ action: 'load' }, callRoot, { skipApproval: true }).catch(() => null)
    ]);
    const releaseSubLease = async () => {
      if (!isReadOnlyVerifier && !args.isolated && (args.files ?? []).length) {
        await dispatchSharedProgress({ root: callRoot, jailedPath, action: 'release', payload: { actor: subActor, files: args.files } }).catch(() => {});
      }
    };
    const finalizeSubagent = async (output, appliedSkills = []) => {
      await releaseSubLease();
      if (output.exitCode !== 0 || output.timedOut) return {};
      void autoindexWorkspace(callRoot);
      const postDiagnostics = [];
      for (const f of args.files ?? []) {
        try {
          const targetFile = await jailedPath(callRoot, f);
          const content = await fs.readFile(targetFile, 'utf8');
          const diags = await validateContentSyntax({
            path: f, filename: targetFile, content,
            execHeadless: (execArgs, eCtx, sig, val, opts = {}) => execHeadless(execArgs, eCtx, sig, val, { ...opts, capabilityToken: INTERNAL_SYNTAX_CHECK_TOKEN }),
            launchHeadless,
            context: { root: callRoot, callId: entry.id, tool: name },
            signal: undefined,
            skipApproval: true
          });
          postDiagnostics.push(...diags);
        } catch {}
      }
      const { extractSubagentEvolutionNotes } = await import('../../ide/ide-subagents.mjs');
      const evoNotes = extractSubagentEvolutionNotes(output.stdout || '');
      let subLearnedRecorded = [];
      if (!args.isolated && evoNotes.learned.length) {
        subLearnedRecorded = await persistLearnedToMemory(mem, evoNotes.learned, subActor).catch(() => []);
      }
      await mem.recordAutoEpisode({
        agentId: `subagent:${args.agent}`,
        tool: name,
        files: args.files ?? [],
        summary: `Subagent ${args.agent}${appliedSkills?.length ? ` [skills: ${appliedSkills.map((s) => s.name).join(',')}]` : ''}: ${args.prompt.slice(0, 160)}`,
        ...(evoNotes.nextStep ? { nextStep: evoNotes.nextStep } : {})
      });
      if (!args.isolated) {
        await dispatchSharedProgress({
          root: callRoot,
          jailedPath,
          action: 'report',
          payload: {
            actor: subActor,
            title: `Subagent ${args.agent}`,
            status: 'completed',
            summary: args.prompt.slice(0, 220),
            ...(evoNotes.learned.length ? { learned: evoNotes.learned.join(' | ') } : {}),
            ...(evoNotes.nextStep ? { nextStep: evoNotes.nextStep } : {}),
            files: args.files ?? [],
            testsPassed: true
          }
        }).catch(() => {});
        void triggerPeerCoordSync(callRoot, entry.workspace, Boolean(callCtx?.isPeerSync));
      }
      let mutatedTargets = args.files ?? [];
      if (isReadOnlyVerifier) {
        mutatedTargets = [];
        for (const f of args.files ?? []) {
          try {
            const curH = sha256Hex(await fs.readFile(await jailedPath(callRoot, f)));
            if (verifierPreHashes.get(f) !== curH) mutatedTargets.push(f);
          } catch {}
        }
      }
      if (mutatedTargets.length) {
        recordTouchedForJev(callRoot, mutatedTargets, sessionKey);
        await recordSelfAmbientTouch(callRoot, mutatedTargets).catch(() => {});
      }
      if (callRoot === root) setMemoryBrief(await mem.buildBrief());
      return {
        syntaxDiagnostics: postDiagnostics,
        jevPendingFiles: [...(sessionTouchedFiles.get(jevTouchKey(callRoot, sessionKey)) ?? [])],
        ...(isReadOnlyVerifier && mutatedTargets.length ? { verifierMutatedFiles: mutatedTargets } : {}),
        ...(subLearnedRecorded.length ? { learnedRecorded: subLearnedRecorded } : {}),
        ...(evoNotes.nextStep ? { harvestedNextStep: evoNotes.nextStep } : {})
      };
    };
    let capturedSkills = [];
    let rawSubResult;
    const liveSig = {
      ...getSessionSignals(sessionKey),
      ...(preSubPeer?.latestHandoff ? { escalatedFromPeer: true } : {})
    };
    try {
      rawSubResult = await runSubagent({
        root: callRoot,
        agent: args.agent,
        model: args.model, provider: args.provider, baseUrl: args.baseUrl, apiKeyEnv: args.apiKeyEnv,
        api: args.api, role: args.role, workerTier: args.workerTier, briefPath: args.briefPath,
        reportPath: args.reportPath, reviewPackagePath: args.reviewPackagePath,
        routing: { ...(args.routing || {}), sessionKey, recentSignals: liveSig },
        sessionKey,
        nodeName: serverName,
        prompt: args.prompt,
        files: args.files,
        skills: args.skills,
        extraArgs: args.args,
        cwd: args.cwd,
        workspace: entry.workspace,
        worktree: Boolean(args.worktree),
        keepWorktree: Boolean(args.keepWorktree),
        isolated: Boolean(args.isolated),
        freehandMode: args.freehandMode ?? 'auto',
        bypassCircuitBreaker: Boolean(args.bypassCircuitBreaker),
        stallTimeoutMs: args.stallTimeoutMs,
        timeoutMs: args.timeoutMs,
        syncWaitMs: args.syncWaitMs,
        background: args.background,
        memoryBrief: brief,
        peerDigest: preSubPeer?.peerDigest ?? null,
        nextStepHint: preSubCp?.nextStep ?? null,
        jailedPath,
        dshHome: home,
        dshRunner: runner,
        approve,
        launchHeadless: subagentLauncher
          ? (execArgs, eCtx, sig) => subagentLauncher(execArgs, eCtx, sig)
          : (execArgs, eCtx, sig, opts = {}) => launchHeadless(execArgs, eCtx, sig, { ...opts, capabilityToken: SUBAGENT_EXEC_TOKEN, onSettle: (out) => finalizeSubagent(out, capturedSkills) }),
        context: { root: callRoot, workspace: entry.workspace, callId: entry.id, sessionId: sessionKey, tool: name, isGoogleCloud: Boolean(callCtx?.isGoogleCloud) },
        signal
      });
    } catch (subErr) {
      await releaseSubLease();
      throw subErr;
    }
    const subResult = compressExecObservation(rawSubResult);
    capturedSkills = subResult.appliedSkills ?? [];
    if (!subResult.jobId) {
      const subOk = subResult.exitCode === 0 && !subResult.timedOut;
      recordSessionSignal(sessionKey, {
        ok: subOk,
        errSig: String(subResult.stderr || '').slice(0, 120),
        timedOut: Boolean(subResult.timedOut),
        cleanTestPass: subOk
      });
      if (subOk) {
        const extra = await finalizeSubagent(subResult, capturedSkills);
        Object.assign(subResult, extra);
      } else {
        await releaseSubLease();
      }
    }
    return { ...text(subResult), isError: !subResult.jobId && (subResult.exitCode !== 0 || subResult.timedOut) };
  }

  return null;
}
