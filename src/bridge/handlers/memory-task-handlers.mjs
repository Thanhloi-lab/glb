/**
 * memory-task-handlers.mjs — Handlers for activity_stream, task_checkpoint, memory_record,
 * task_follow_up, workspace_bootstrap, task_plan, and task_scheduler.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import {
  text,
  resolveExecutable,
  hostExecutables,
  memoryConstitutionSchema,
  memoryTaskSchema,
  memoryPdcaSchema,
  validateMemoryValue
} from '../bridge-schemas.mjs';
import { executeWorkspaceBootstrap } from '../bridge-bootstrap.mjs';
import { resolveSessionActorId } from '../../memory/shared-progress.mjs';
import { querySessionHistory } from '../../memory/session-history-query.mjs';
import { enforceWorkspaceJevGate, getTrustedVaultDir } from '../../../jev-gate.mjs';

export async function handleMemoryTaskTools(name, args, ctx) {
  const {
    entry, callRoot, callCtx, signal, sessionKey, root, activeWorkspace,
    jailedPath, approve, isClosing, redact, now,
    streamActivity, checkpoint, getMemory, sessionBootstrapped,
    getSessionContextBytes, setSessionContextBytes, execHeadless,
    setExecutionMode, getExecutionMode, setMemoryBrief,
    isJevGateEnforced, sessionTouchedFiles, jevTouchKey, jevNotaryUrl,
    jevVaultDir, _allowTestJevOrigin, runningCalls, nativeProcesses,
    liveNativeJobs, tasks, updateFollowUp, followUps, getHarnessPromise,
    followUpIntervalMs, triggerPeerCoordSync, getXerjProvider, idemJournal,
    home, workspaceStatus, nativeJobs, jobRecord, getEconomizer, getTools,
    getSessionSignals, buildAgentInstructions, scheduler
  } = ctx;

  if (name === 'activity_stream') {
    return text(await streamActivity(args, signal));
  }
  if (name === 'task_checkpoint') {
    return text(await checkpoint(args, callRoot));
  }
  if (name === 'memory_record') {
    if (args.constitution !== undefined) validateMemoryValue(args.constitution, memoryConstitutionSchema);
    if (args.tasks !== undefined) validateMemoryValue(args.tasks, { type: 'array', items: memoryTaskSchema });
    if (args.pdca !== undefined) validateMemoryValue(args.pdca, memoryPdcaSchema);
    const mem = await getMemory(callRoot);
    const action = args.action ?? (args.pdca ? 'pdca' : 'decision');
    const readOnlyMemActions = ['brief', 'search', 'timeline', 'get_observations', 'history_query', 'handbrake', 'dsh_sessions', 'cache_status'];
    let result;
    if (action === 'brief') {
      sessionBootstrapped.add(`${path.resolve(callRoot)}::${resolveSessionActorId(args.agentId, sessionKey, 'cloud')}`);
      result = text(await mem.buildBrief({ workspace: entry.workspace, compact: Boolean(args.compact) }));
    } else if (action === 'history_query') {
      result = text(await querySessionHistory({
        root: callRoot,
        workspace: entry.workspace,
        query: args.query,
        onlyErrors: Boolean(args.onlyErrors),
        tool: args.tool,
        limit: args.limit
      }));
    } else if (action === 'search') {
      result = text(await mem.searchMemory({ query: args.query, kind: args.kind, limit: args.limit, workspace: entry.workspace }));
    } else if (action === 'dsh_sessions') {
      result = text(await mem.queryDshSessions({ query: args.query, limit: args.limit, workspace: entry.workspace }));
    } else if (action === 'timeline') {
      result = text(await mem.timelineMemory({ anchorId: args.anchorId, query: args.query, window: args.window, workspace: entry.workspace }));
    } else if (action === 'get_observations') {
      result = text(await mem.getObservations({ ids: args.ids, workspace: entry.workspace }));
    } else if (action === 'handbrake') {
      result = text(await mem.getHandbrake({ date: args.date, tail: args.tail, workspace: entry.workspace }));
    } else if (action === 'cache_status') {
      result = text(await mem.getCacheStatus());
    } else {
      if (!await approve(`memory_record ${action}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
      if (action === 'compact_context') {
        const digest = await mem.buildNotebookDigest();
        const pruned = mem.pruneProjectCaches ? await mem.pruneProjectCaches() : { removedFiles: 0, reclaimedBytes: 0 };
        const previousContextBytes = getSessionContextBytes();
        setSessionContextBytes(0);
        const brief = await mem.buildBrief({ workspace: entry.workspace, compact: true });
        result = text({
          status: 'context_compacted',
          previousContextBytes,
          previousContextKb: Math.round(previousContextBytes / 1024),
          newContextBytes: 0,
          prunedCaches: pruned,
          digest,
          compactBrief: brief,
          resumeInstruction: `Context compacted to local disk (${digest.digestPath}). Start a fresh chat tab and call workspace_bootstrap({ workspace: "${entry.workspace}" }) to resume with near-zero input tokens.`
        });
      } else if (action === 'sync_notebook') {
        const digest = await mem.buildNotebookDigest();
        const nlmBin = resolveExecutable('nlm') || resolveExecutable('notebooklm-mcp');
        let notebookSync = { status: 'local_digest_ready', note: 'Digest saved to local project cache. Pass notebookId/notebookTitle or use Gemini Notebook tools to upload.', ...digest };
        if (nlmBin && (args.notebookId || args.notebookTitle)) {
          try {
            const digestAbs = await jailedPath(callRoot, digest.digestPath);
            let targetNotebookId = args.notebookId || '';
            let createOut = null;
            if (!targetNotebookId && args.notebookTitle) {
              createOut = await execHeadless({ executable: nlmBin, args: ['notebook', 'create', args.notebookTitle], timeoutMs: 30000 }, { root: callRoot, workspace: entry.workspace, callId: entry.id, tool: name }, signal, () => digestAbs, { skipApproval: true });
              const idMatch = String(createOut.stdout || '').match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/);
              if (idMatch) targetNotebookId = idMatch[0];
            }
            if (targetNotebookId) {
              const nlmOut = await execHeadless({ executable: nlmBin, args: ['source', 'add', targetNotebookId, '--file', digestAbs], timeoutMs: 30000 }, { root: callRoot, workspace: entry.workspace, callId: entry.id, tool: name }, signal, () => digestAbs, { skipApproval: true });
              notebookSync = { status: nlmOut.exitCode === 0 ? 'synced_to_notebook' : 'nlm_failed', notebookId: targetNotebookId, exitCode: nlmOut.exitCode, stdout: String(nlmOut.stdout || '').slice(0, 1000), stderr: String(nlmOut.stderr || '').slice(0, 500), ...digest };
            } else if (createOut) {
              notebookSync = { status: createOut.exitCode === 0 ? 'notebook_created_source_pending' : 'nlm_failed', exitCode: createOut.exitCode, stdout: String(createOut.stdout || '').slice(0, 1000), stderr: String(createOut.stderr || '').slice(0, 500), ...digest };
            }
          } catch (err) {
            notebookSync = { status: 'nlm_error', error: err.message, ...digest };
          }
        }
        result = text(notebookSync);
      } else if (action === 'constitution') {
        if (!args.constitution || typeof args.constitution !== 'object' || Array.isArray(args.constitution)) throw Error('Invalid constitution payload');
        result = text(await mem.updateConstitution(args.constitution));
      } else if (action === 'tasks') {
        result = text(await mem.updateTasks({ activeGoal: args.activeGoal, tasks: args.tasks, expectedRevision: args.expectedRevision, agentId: args.agentId ?? 'cloud-agent' }));
      } else if (action === 'pdca' || action === 'charter') {
        const patch = { ...(args.pdca ?? {}), ...(args.activeGoal ? { goal: args.activeGoal } : {}) };
        if (patch.executionMode) setExecutionMode(patch.executionMode);
        result = text(await mem.updatePdca(patch, { sessionKey }));
      } else {
        if (!['decision', 'pitfall', 'convention'].includes(args.kind) || !args.title?.trim() || !args.reason?.trim()) throw Error('Missing kind, title or reason');
        if (args.scope?.some((item) => item.includes('\0'))) throw Error('Invalid memory scope');
        result = text(await mem.recordDecision({ kind: args.kind, title: args.title, reason: args.reason, scope: args.scope, agentId: args.agentId ?? 'cloud-agent' }));
      }
    }
    if (callRoot === root && !readOnlyMemActions.includes(action)) setMemoryBrief(await mem.buildBrief());
    return result;
  }
  if (name === 'task_follow_up') {
    for (const key of ['summary', 'nextStep', 'verification']) {
      if (args[key] !== undefined && (!args[key].trim() || args[key].length > 4000)) throw Error('Report fields must contain 1..4000 characters');
    }
    if (args.status === 'progress' && !args.nextStep?.trim()) throw Error('Progress requires nextStep');
    if (args.status === 'completed' && !args.verification?.trim()) throw Error('Completion requires verification');
    if (args.status === 'completed' && isJevGateEnforced(callRoot)) {
      const pendingJevFiles = [...(sessionTouchedFiles.get(jevTouchKey(callRoot, sessionKey)) ?? [])];
      if (pendingJevFiles.length > 0) {
        const jevCheck = await enforceWorkspaceJevGate({
          root: callRoot,
          touchedFiles: pendingJevFiles,
          autoAttest: true,
          notaryUrl: jevNotaryUrl,
          vaultDir: getTrustedVaultDir(jevVaultDir),
          pythonBin: hostExecutables.python,
          allowTestOrigin: _allowTestJevOrigin
        });
        if (jevCheck.required && !jevCheck.verified) {
          throw Error(`Jev Notary Cryptographic Gate blocked task completion: ${jevCheck.blockingIssues.join('; ')}`);
        }
        sessionTouchedFiles.delete(jevTouchKey(callRoot, sessionKey));
      }
    }
    const hasScopedActiveWork = (scopeRoot, scopeSession, excludeId = null) =>
      [...runningCalls.values()].some((c) => c.id !== excludeId && c.root === scopeRoot && (scopeSession === 'default' || !c.sessionKey || c.sessionKey === 'default' || c.sessionKey === scopeSession)) ||
      [...nativeProcesses].some((fn) => !fn.root || fn.root === scopeRoot) ||
      liveNativeJobs(scopeRoot).length > 0 ||
      [...tasks.values()].some((task) => task.status === 'running' && scopeRoot === root);
    const harnessPromise = getHarnessPromise();
    const item = await updateFollowUp(async () => {
      const current = [...followUps.values()].find((it) => args.followUpId === 'active' ? it.root === callRoot && it.status === 'active' : it.id === args.followUpId);
      if (!current || current.status !== 'active') throw Error('Unknown or already closed follow-up');
      if (args.status !== 'progress' && hasScopedActiveWork(callRoot, sessionKey)) throw Error('Wait for active work before a terminal report');
      if (args.status !== 'progress' && harnessPromise) {
        const h = await harnessPromise;
        if (h?.tools.some((tool) => tool.name === 'job_list')) {
          const jobs = await h.call('job_list', {});
          if (jobs.isError || !Array.isArray(jobs.value) || jobs.value.some((job) => !['completed', 'failed', 'killed'].includes(job.status))) {
            throw Error('Read or stop background jobs before a terminal report');
          }
        }
        if (hasScopedActiveWork(callRoot, sessionKey)) throw Error('Wait for active work before a terminal report');
      }
      return {
        ...current,
        status: args.status === 'progress' ? 'active' : args.status,
        summary: args.summary,
        nextStep: args.nextStep ?? '',
        verification: args.verification ?? '',
        updatedAt: now(),
        dueAt: now() + (args.nextReportInMs ?? followUpIntervalMs)
      };
    });
    return text(item);
  }
  if (name === 'workspace_bootstrap') {
    if (!await approve(`workspace_bootstrap ${entry.workspace}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return await executeWorkspaceBootstrap({
      args, entry, callRoot, callCtx, sessionKey, sessionBootstrapped, triggerPeerCoordSync,
      getMemory, checkpoint, getXerjProvider, idemJournal, home,
      executionMode: getExecutionMode(), workspaceStatus, nativeJobs, jobRecord,
      getEconomizer, getTools, getSessionSignals, buildAgentInstructions
    });
  }
  if (name === 'task_plan') {
    if (!args.plan || !args.plan.trim()) {
      let planInfo;
      try { planInfo = { content: await fs.readFile(await jailedPath(callRoot, 'TASK_PLAN.md'), 'utf8'), status: 'available' }; }
      catch (error) { if (error.code === 'ENOENT') planInfo = { content: '', status: 'missing' }; else throw error; }
      return text(planInfo.status === 'available' ? planInfo.content : 'No TASK_PLAN.md found in workspace root. Use task_plan({ plan: "- [ ] checklist" }) to initialize one.');
    }
    if (Buffer.byteLength(args.plan) > 64000) throw Error('Plan too large (64 KB maximum)');
    if (!await approve(`Update task plan\n${args.plan.slice(0, 1000)}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    const planPath = await jailedPath(callRoot, 'TASK_PLAN.md', true);
    const header = `# Task Plan\nLast Updated: ${new Date().toISOString()}\n\n`;
    await fs.writeFile(planPath, header + args.plan, 'utf8');
    return text('Task plan updated in TASK_PLAN.md');
  }
  if (name === 'task_scheduler') {
    const schedAction = args.action ?? 'list';
    const isRead = ['list', 'get', 'events'].includes(schedAction);
    if (!await approve(isRead ? `task_scheduler read (${schedAction})` : `task_scheduler ${schedAction} ${args.id ?? args.title ?? ''}`.trim()) || isClosing()) {
      throw Error('Owner denied or bridge shutting down');
    }
    const schedOut = redact(await scheduler.dispatchAction(args, { workspace: entry.workspace || activeWorkspace }));
    return { ...text(schedOut), isError: schedOut?.ok === false };
  }
  return null;
}
