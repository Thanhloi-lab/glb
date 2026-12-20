/**
 * exec-handlers.mjs — Handlers for native_job_status, native_job_cancel, dsh_exec, dsh_ptc,
 * dsh_task_start, dsh_task_status, and dsh_task_cancel.
 */

import { randomUUID } from 'node:crypto';
import { text } from '../bridge-schemas.mjs';
import { compressExecObservation } from '../../ide/ide-tools.mjs';
import { autoindexWorkspace } from '../../ide/xerj-provider.mjs';
import { runBridgeDshPtcCall } from '../../infra/dsh-power.mjs';

export async function handleExecTools(name, args, ctx) {
  const {
    entry, callRoot, callCtx, signal, sessionKey, root, home,
    jailedPath, approve, isClosing, redact, publish,
    nativeJobs, jobRecord, secretEgressGuard, launchHeadless, execHeadless,
    recordSessionSignal, getMemory, getXerjProvider, scheduler, getTools,
    peerConfigPath, installation, recordTouchedForJev, tasks, runner
  } = ctx;

  if (name === 'native_job_status' || name === 'native_job_cancel') {
    const job = args.jobId ? nativeJobs.get(args.jobId) : undefined;
    if (args.jobId && !job) {
      return text({
        jobId: args.jobId,
        status: 'expired_or_not_found',
        terminal: true,
        message: 'Job ID is no longer active (bridge restarted or job expired). Do NOT poll native_job_status for this jobId again; inspect workspace files or run verification directly.'
      });
    }
    if (name === 'native_job_cancel' && job.status === 'running') {
      job.controller.abort();
      await job.finished;
    }
    if (name === 'native_job_status' && job && job.status === 'running' && Number.isSafeInteger(args.waitMs) && args.waitMs > 0) {
      const maxWait = Math.min(args.waitMs, callCtx?.isGoogleCloud ? 18000 : 30000);
      let wt;
      await Promise.race([job.finished, new Promise((r) => { wt = setTimeout(r, maxWait); })]);
      clearTimeout(wt);
    }
    return text(job ? jobRecord(job) : [...nativeJobs.values()].map((item) => { const { output, ...metadata } = jobRecord(item); return metadata; }));
  }

  if (name === 'dsh_exec') {
    const eg = secretEgressGuard.checkExec(sessionKey, { ...args, executable: args.executable || args.command });
    if (eg.correlated && process.env.BRIDGE_ENFORCE_SECRET_EGRESS === '1') {
      return {
        ...text({ exitCode: 126, timedOut: false, blockedBySecurityGuard: true, stdout: '', stderr: eg.message, security_correlations: [{ ...eg, blocked: true }] }),
        isError: true
      };
    }
    const rawOutput = await launchHeadless(args, { root: callRoot, workspace: entry.workspace, callId: entry.id, tool: name, isGoogleCloud: Boolean(callCtx?.isGoogleCloud) }, signal);
    const output = { ...compressExecObservation(rawOutput), ...(eg.correlated ? { security_correlations: [{ ...eg, blocked: false }] } : {}) };
    if (!output.jobId) {
      recordSessionSignal(sessionKey, { ok: output.exitCode === 0 && !output.timedOut, errSig: String(output.stderr || '').slice(0, 120), timedOut: Boolean(output.timedOut), cleanTestPass: output.exitCode === 0 && !output.timedOut });
    }
    return { ...text(output), isError: !output.jobId && (output.exitCode !== 0 || output.timedOut) };
  }

  if (name === 'dsh_ptc') {
    const mem = await getMemory(callRoot);
    const ptcOut = await runBridgeDshPtcCall({
      root: callRoot, workspaceName: entry.workspace, home, args, jailedPath,
      xerjProvider: getXerjProvider(callRoot), memoryEngine: mem, redact, approve,
      isClosing, execHeadless, callId: entry.id, scheduler, getTools,
      peerConfigPath, installation, signal
    });
    if (Array.isArray(ptcOut.touchedFiles) && ptcOut.touchedFiles.length) {
      recordTouchedForJev(callRoot, ptcOut.touchedFiles, sessionKey);
      await mem.recordAutoEpisode({ tool: 'dsh_ptc', files: ptcOut.touchedFiles, summary: `PTC program modified ${ptcOut.touchedFiles.join(', ')}` });
      void autoindexWorkspace(callRoot);
    }
    return { ...text(ptcOut), isError: !ptcOut.ok };
  }

  if (name === 'dsh_task_start') {
    if ([...tasks.values()].some((t) => t.status === 'running')) throw Error('One active DSH task at a time');
    if (tasks.size >= 100) {
      const old = [...tasks.entries()].find(([, task]) => task.status !== 'running');
      if (old) tasks.delete(old[0]);
    }
    if (!await approve(`Start DSH task in ${root}\n${args.prompt.slice(0, 6000)}`)) throw Error('Owner denied');
    if (isClosing() || [...tasks.values()].some((t) => t.status === 'running')) throw Error('Task admission closed');
    const id = randomUUID();
    const task = { taskId: id, status: 'running', messages: [] };
    tasks.set(id, task);
    task.messages.push = (...updates) => {
      const length = Array.prototype.push.apply(task.messages, updates.slice(0, Math.max(0, 2000 - task.messages.length)));
      for (const update of updates) publish('task_progress', { root: callRoot, workspace: entry.workspace, taskId: id, summary: redact(JSON.stringify(update)).slice(0, 4000) });
      return length;
    };
    const run = runner ?? (await import('../../../dsh.mjs')).runDsh;
    task.finished = Promise.resolve().then(() => {
      if (isClosing() || task.status !== 'running') return;
      return run({ root, home, prompt: args.prompt, approve, task, register: (stop) => { task.stop = stop; if (isClosing() || task.status !== 'running') void stop(); } });
    }).then(() => {
      if (task.status === 'running') task.status = 'done';
    }, (e) => {
      if (task.status === 'running') { task.status = 'failed'; task.error = String(e.message); }
    }).finally(() => publish('task_finished', { root: callRoot, workspace: entry.workspace, taskId: id, status: task.status, summary: redact(task.error ?? task.status) }));
    return text({ taskId: id });
  }

  if (name === 'dsh_task_status' || name === 'dsh_task_cancel') {
    const task = tasks.get(args.taskId);
    if (!task) throw Error('Unknown task');
    if (name === 'dsh_task_cancel') {
      task.status = 'cancelled';
      await task.stop?.();
    }
    const cursor = args.cursor ?? 0;
    return text({ taskId: task.taskId, status: task.status, error: task.error, messages: task.messages.slice(cursor), cursor: task.messages.length });
  }

  return null;
}
