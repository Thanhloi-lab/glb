/**
 * exec-lifecycle.mjs — Shared background-job settlement and sequential dsh_exec_chain tail runner.
 * Eliminates duplicated background-job promise/persistence/publish pipelines in bridge.mjs.
 */

export function settleBackgroundJob({
  job,
  runPromise,
  onSettle = null,
  redact,
  now,
  persistNativeJobs,
  publish,
  wakeCloudOnJobDone
}) {
  return runPromise.then(async (output) => {
    let finalOutput = output;
    if (typeof onSettle === 'function') {
      try {
        const extra = await onSettle(finalOutput);
        if (extra && typeof extra === 'object') finalOutput = { ...finalOutput, ...extra };
      } catch {}
    }
    job.output = redact(finalOutput);
    job.status = job.controller.signal.aborted
      ? 'cancelled'
      : (finalOutput.exitCode === 0 && !finalOutput.timedOut ? 'completed' : 'failed');
  }, (error) => {
    job.status = job.controller.signal.aborted ? 'cancelled' : 'failed';
    job.error = redact(String(error?.message ?? error));
  }).then(async () => {
    job.finishedAt = now();
    try { await persistNativeJobs(); } catch (error) { job.persistenceError = redact(String(error?.message ?? error)); }
    publish('native_job_finished', {
      root: job.root,
      workspace: job.workspace,
      jobId: job.jobId,
      status: job.status,
      summary: job.persistenceError ?? job.error ?? job.status
    });
    wakeCloudOnJobDone(job);
  });
}

export function runSequentialExecTail({
  steps,
  firstPromise = null,
  job,
  jobController,
  callRoot,
  workspace,
  callId,
  tool,
  completedPrefix = 0,
  execHeadless,
  compressExecObservation,
  redact,
  now,
  persistNativeJobs,
  publish,
  wakeCloudOnJobDone
}) {
  return (async () => {
    const tailResults = [];
    let shouldContinue = true;
    if (firstPromise) {
      const firstOut = compressExecObservation(await firstPromise);
      tailResults.push(firstOut);
      shouldContinue = firstOut.exitCode === 0 && !firstOut.timedOut;
    }
    if (shouldContinue) {
      for (const remStep of steps) {
        if (jobController.signal.aborted) break;
        const p = { ...remStep, executable: remStep.executable || remStep.command, background: false };
        delete p.command;
        delete p.syncWaitMs;
        const rOut = await execHeadless(
          p,
          { root: callRoot, workspace, callId, tool, jobId: job.jobId },
          jobController.signal,
          async () => {},
          { skipApproval: true }
        );
        tailResults.push(compressExecObservation(rOut));
        if (rOut.exitCode !== 0 || rOut.timedOut) break;
      }
    }
    const okAll = tailResults.every((r) => r.exitCode === 0 && !r.timedOut);
    job.output = redact({ completedSteps: completedPrefix + tailResults.length, tailResults });
    job.status = jobController.signal.aborted ? 'cancelled' : (okAll ? 'completed' : 'failed');
  })().catch((err) => {
    job.status = jobController.signal.aborted ? 'cancelled' : 'failed';
    job.error = redact(String(err?.message || err));
  }).finally(async () => {
    job.finishedAt = now();
    try { await persistNativeJobs(); } catch (e) { job.persistenceError = redact(String(e?.message || e)); }
    publish('native_job_finished', {
      root: job.root,
      workspace: job.workspace,
      jobId: job.jobId,
      status: job.status,
      summary: job.persistenceError ?? job.error ?? job.status
    });
    wakeCloudOnJobDone(job);
  });
}
