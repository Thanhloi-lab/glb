/**
 * batch-handler.mjs — Super-batching orchestrator for `batch_action`.
 * Uses shared runSequentialExecTail from ../exec-lifecycle.mjs.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import { sdk } from '../../infra/dependencies.mjs';
import { autoindexWorkspace } from '../../ide/xerj-provider.mjs';
import {
  applySurgicalEdit,
  readSymbol,
  validateContentSyntax,
  verifyStructuralIntegrity,
  analyzeCodeGraph,
  manageSnapshots,
  runAgentBrowser,
  manageHarnessSkills,
  compactExecOutput,
  compressExecObservation,
  manageDaemonSession,
  buildContextPack,
  runAutoRepairLoop,
  runSkylosVerify
} from '../../ide/ide-tools.mjs';
import { runInShadowWorktree, runCodingTask } from '../../ide/worktree-sandbox.mjs';
import { parseTaskPlanProgress, computeSessionHealth, evaluateQualityGate } from '../../eval/engagement-metrics.mjs';
import { evaluateVisualOutput, isVisualDeliverablePath } from '../../eval/visual-eval.mjs';
import { recordSessionVisualDeliverables, recordSessionVisualEval, evaluateSessionVisualGate } from '../../eval/visual-gate.mjs';
import { getBackendCircuitAvailability } from '../../ide/ide-subagents.mjs';
import { loadMediaMounts, runVisionOperation } from '../../eval/vision-engine.mjs';
import { recordFix, searchFixLedger, suggestFixesForFailure, dispatchFixLedgerAction } from '../../memory/fix-ledger.mjs';
import { mineExternalHarnesses } from '../../memory/memory-provenance.mjs';
import { buildTaskPack } from '../../memory/task-pack.mjs';
import { buildCompactPdcaDelta, healRedundantWorkspaceSubpath } from '../../memory/self-evolution.mjs';
import {
  dispatchSharedProgress,
  checkSharedClaimConflicts,
  recordSharedAutoTouch,
  getPeerProgressDigest,
  normalizeWorkspaceRelPath,
  resolveSessionActorId
} from '../../memory/shared-progress.mjs';
import { consumeAmbientWorkspaceDelta, recordSelfAmbientTouch, getAmbientStatus } from '../../memory/ambient-delta.mjs';
import { applyFreehandResponseDiet, dispatchWorkingContextAction } from '../../mesh/freehand-mode.mjs';
import {
  registerWatchdog,
  listWatchdogs,
  removeWatchdog,
  runWatchdogTick,
  pushPhoneAlert,
  getWatchdogEvents,
  resumeWatchdog
} from '../../mesh/watchdog.mjs';
import {
  SUPPORTED_SUBAGENT_SPECS,
  getSwitchyardTierCatalog,
  getStageHold,
  clearStageHold,
  resolveSubagentTarget,
  loadRoutingStats,
  summarizeRoutingStats
} from '../../mesh/switchyard-router.mjs';
import { withGpuAdmissionQueue, collectLocalTelemetry } from '../../infra/local-telemetry.mjs';
import { runBridgeDshPtcCall } from '../../infra/dsh-power.mjs';
import { classifyWorkspaceTarget, verifyJevChain, enforceWorkspaceJevGate, getTrustedVaultDir } from '../../../jev-gate.mjs';
import { isSensitiveInternalMediaPath } from '../bridge-fs.mjs';
import {
  text,
  tools,
  hostExecutables,
  resolveExecutable,
  assertAllowedHostExecutable,
  batchReadLimits,
  batchReadProperties,
  memoryPdcaSchema,
  validateMemoryValue
} from '../bridge-schemas.mjs';
import { canParallelizeBatchSearches, selectSessionPeerProgress, runParallelExecChain } from '../batch-speedups.mjs';
import { runSequentialExecTail } from '../exec-lifecycle.mjs';

export async function handleBatchAction(name, args, ctx) {
  if (name !== 'batch_action') return null;
  const {
    entry, callRoot, callCtx, signal, sessionKey,
    root, registryRoot, workspaces, activeWorkspace, serverName, home, installation, peerConfigPath,
    isReadOnlyMountCall, isClosing, getExecutionMode, setExecutionMode,
    setMemoryBrief, setMediaMounts, getSessionContextBytes, setRecordedInEconomizer,
    nativeJobs, followUps, runningCalls, nativeProcesses, tasks, activity, mcpSessions,
    sessionTouchedFiles, sessionVisualGateMap, sessionPeerProgressSig, sessionBootstrapped,
    secretEgressGuard, episodeHarvester, scheduler, INTERNAL_SYNTAX_CHECK_TOKEN,
    jailedPath, approve, redact, now, publish, wakeCloudOnJobDone, persistNativeJobs, liveNativeJobs,
    resolveOriginConvId, execHeadless, launchHeadless, readFiles, checkpoint, getMemory, getXerjProvider,
    getEconomizer, getTools, getSessionSignals, recordSessionSignal, recordRecentMedia, recordTouchedForJev,
    isJevGateEnforced, jevTouchKey, jevNotaryUrl, jevVaultDir, _allowTestJevOrigin,
    updateFollowUp, followUpIntervalMs, setCreatedFollowUp, createSwitchyardVgrContext,
    ensureActorBootstrappedBeforeWrite, triggerPeerCoordSync, persistLearnedToMemory
  } = ctx;

        // Validate nested inputs and every path before the first requested side effect.
        let batchReads;
        if(args.reads!==undefined){
          if(!args.reads||typeof args.reads!=='object'||Array.isArray(args.reads))throw Error('Invalid batch reads');
          batchReads=Object.fromEntries(Object.entries(args.reads).filter(([,v])=>v!==undefined&&v!==null));
          for(const [key,maximum] of [['max_chars',batchReadLimits.maxChars],['max_total_chars',batchReadLimits.maxTotalChars]]){
            if(Number.isSafeInteger(batchReads[key])&&batchReads[key]>maximum)batchReads[key]=maximum;
          }
          for(const [key,val] of Object.entries(batchReads)){
            const s=batchReadProperties[key];
            if(!s||(s.type==='array'?!Array.isArray(val)||val.length<(s.minItems??0)||val.length>(s.maxItems??Infinity)||val.some(item=>typeof item!=='string'||item.includes('\0')):typeof val!==s.type.replace('integer','number'))||(s.type==='integer'&&(!Number.isSafeInteger(val)||val<(s.minimum??0)||val>(s.maximum??Infinity)))||(s.enum&&!s.enum.includes(val)))throw Error('Invalid batch reads');
          }
          if(batchReads.crop!==undefined)validateCropBox(batchReads.crop);
          if(['path','paths','glob'].filter(key=>batchReads[key]!==undefined).length!==1)throw Error('Choose exactly one of path, paths or glob in reads');
          if(batchReads.end_line!==undefined&&batchReads.end_line<(batchReads.start_line??1))throw Error('end_line must be >= start_line');
          for(const filename of batchReads.paths??(batchReads.path!==undefined?[batchReads.path]:[]))await jailedPath(callRoot,filename);
        }
        if(args.searches!==undefined){
          if(!args.searches.length)throw Error('Invalid batch searches');
          for(const item of args.searches){
            if(!item||Array.isArray(item)||Object.keys(item).some(k=>!['query','symbol','path','paths','glob','dir','outline','skill','context_pack','task_pack','repo_map','blast_radius','call_graph','dead_code','code_audit','confidence','ast_pattern','trim_pack','clone_detect','knowledge_graph','graphify','visual_eval','visual_category','vision','categories','ocr','decisionVerify','autoEscalateDecision','grid','offset','planId','journalId','mode','outputDir','outputWorkspace','mountName','mountPath','goal','browser','actions','lang','limit'].includes(k)))throw Error('Invalid batch searches');
            if(![item.query,item.symbol,item.outline,item.skill,item.context_pack,item.task_pack,item.blast_radius,item.call_graph,item.code_audit,item.ast_pattern,item.trim_pack,item.graphify,item.visual_eval,item.vision,item.browser].some(v=>typeof v==='string'&&v.trim())&&item.repo_map!==true&&item.dead_code!==true&&item.clone_detect!==true&&item.knowledge_graph!==true)throw Error('Each search item requires query, symbol, outline, skill, context_pack, repo_map, blast_radius, call_graph, dead_code, code_audit, ast_pattern, trim_pack, clone_detect, knowledge_graph, graphify, visual_eval, vision, or browser');
            for(const k of ['query','symbol','path','glob','dir','outline','skill','context_pack','task_pack','blast_radius','call_graph','code_audit','ast_pattern','trim_pack','graphify','visual_eval','visual_category','vision','grid','planId','journalId','mode','outputDir','outputWorkspace','mountName','mountPath','goal','browser','lang'])if(item[k]!==undefined&&(typeof item[k]!=='string'||item[k].includes('\0')))throw Error('Invalid batch searches');
            if(item.vision!==undefined&&!['inspect','contact_sheet','compare','curate_plan','curate_apply','curate_undo','mount_list','mount_add','mount_remove'].includes(item.vision))throw Error('Invalid batch searches');
            if(item.grid!==undefined&&!['2x2','3x3','4x4','5x5'].includes(item.grid))throw Error('Invalid batch searches');
            if(item.mode!==undefined&&!['copy','xmp_sidecar','move','hardlink'].includes(item.mode))throw Error('Invalid batch searches');
            if(item.offset!==undefined&&(!Number.isSafeInteger(item.offset)||item.offset<0||item.offset>10000))throw Error('Invalid batch searches');
            for(const arrK of ['paths','categories']){if(item[arrK]!==undefined&&(!Array.isArray(item[arrK])||item[arrK].length>64||item[arrK].some(x=>typeof x!=='string'||x.includes('\0'))))throw Error('Invalid batch searches');}
            for(const boolK of ['ocr','decisionVerify','autoEscalateDecision']){if(item[boolK]!==undefined&&typeof item[boolK]!=='boolean')throw Error('Invalid batch searches');}
            if(item.seed!==undefined&&(!Number.isSafeInteger(item.seed)||item.seed<0||item.seed>2147483647))throw Error('Invalid batch searches');
            if(item.steps!==undefined&&(!Number.isSafeInteger(item.steps)||item.steps<1||item.steps>60))throw Error('Invalid batch searches');
            if(item.code_audit!==undefined&&!['fast','full','diff','defend','verify','jev','jev_verify'].includes(item.code_audit))throw Error('Invalid batch searches');
            if(item.visual_category!==undefined&&!['auto','interface','photo','design','android'].includes(item.visual_category))throw Error('Invalid batch searches');
            if(item.confidence!==undefined&&(!Number.isSafeInteger(item.confidence)||item.confidence<0||item.confidence>100))throw Error('Invalid batch searches');
            for(const k of ['repo_map','dead_code','clone_detect','knowledge_graph'])if(item[k]!==undefined&&typeof item[k]!=='boolean')throw Error('Invalid batch searches');
            if(item.actions!==undefined&&(!Array.isArray(item.actions)||item.actions.length>20))throw Error('Invalid batch searches');
            if(item.limit!==undefined&&(!Number.isSafeInteger(item.limit)||item.limit<1||item.limit>32000))throw Error('Invalid batch searches');
            if(item.path!==undefined)await jailedPath(callRoot,item.path);
            if(item.paths!==undefined){for(const vp of item.paths)await jailedPath(callRoot,vp);}
            if(item.dir!==undefined&&!['mount_add'].includes(item.vision))await jailedPath(callRoot,item.dir);
            if(item.outline!==undefined)await jailedPath(callRoot,item.outline);
            if(item.visual_eval!==undefined&&!/^(?:https?:\/\/|android:(?:s22|note)$|(?:s22|note)$)/i.test(item.visual_eval))await jailedPath(callRoot,item.visual_eval);
            if(item.browser!==undefined&&!/^https?:\/\//i.test(item.browser))await jailedPath(callRoot,item.browser);
          }
        }
        if(args.checkpoint!==undefined){
          if(!args.checkpoint||Array.isArray(args.checkpoint)||Object.keys(args.checkpoint).some(k=>!['goal','summary','learned','nextStep','verification','expectedRevision'].includes(k)))throw Error('Invalid batch checkpoint');
          for(const key of ['goal','summary','nextStep'])if(typeof args.checkpoint[key]!=='string'||!args.checkpoint[key].trim()||args.checkpoint[key].length>8000)throw Error('Checkpoint requires goal, summary and nextStep (1..8000 characters)');
          if(args.checkpoint.learned!==undefined&&(typeof args.checkpoint.learned!=='string'||args.checkpoint.learned.length>4000))throw Error('Invalid batch checkpoint');
          if(args.checkpoint.verification!==undefined&&(typeof args.checkpoint.verification!=='string'||args.checkpoint.verification.length>8000))throw Error('Invalid batch checkpoint');
          if(args.checkpoint.expectedRevision!==undefined&&(!Number.isSafeInteger(args.checkpoint.expectedRevision)||args.checkpoint.expectedRevision<0))throw Error('Invalid batch checkpoint');
        }
        if(args.follow_up!==undefined){
          if(!args.follow_up||Array.isArray(args.follow_up)||Object.keys(args.follow_up).some(k=>!['followUpId','status','summary','nextStep','verification','nextReportInMs'].includes(k)))throw Error('Invalid batch follow_up');
          if(!['progress','completed','blocked','cancelled'].includes(args.follow_up.status))throw Error('Invalid batch follow_up');
          if(typeof args.follow_up.summary!=='string'||!args.follow_up.summary.trim()||args.follow_up.summary.length>4000)throw Error('Invalid batch follow_up');
          for(const k of ['nextStep','verification'])if(args.follow_up[k]!==undefined&&(typeof args.follow_up[k]!=='string'||!args.follow_up[k].trim()||args.follow_up[k].length>4000))throw Error('Invalid batch follow_up');
          if(args.follow_up.status==='progress'&&!args.follow_up.nextStep?.trim())throw Error('Progress requires nextStep');
          if(args.follow_up.status==='completed'&&!args.follow_up.verification?.trim())throw Error('Completion requires verification');
          if(args.follow_up.nextReportInMs!==undefined&&(!Number.isSafeInteger(args.follow_up.nextReportInMs)||args.follow_up.nextReportInMs<1000||args.follow_up.nextReportInMs>86400000))throw Error('Invalid batch follow_up');
        }
        if(args.plan!==undefined&&Buffer.byteLength(args.plan)>64000)throw Error('Plan too large');
        if(args.plan)await jailedPath(callRoot,'TASK_PLAN.md',true);
        for(const f of args.files??[]){
          if(!f||Array.isArray(f)||Object.keys(f).some(k=>!['path','file_path','content','encoding'].includes(k))||(f.path!==undefined&&f.file_path!==undefined&&f.path!==f.file_path)||typeof (f.path??f.file_path)!=='string'||typeof f.content!=='string'||!['utf8','base64'].includes(f.encoding??'utf8')||Buffer.byteLength(f.content)>48*1024*1024)throw Error('Invalid file payload');
          await jailedPath(callRoot,f.path??f.file_path,true);
        if(args.shadow_worktree?.executable){const rawSwExec=args.shadow_worktree.executable;const resolvedSwExec=resolveExecutable(rawSwExec);if(typeof rawSwExec!=='string'||rawSwExec.includes('\x00')||!path.isAbsolute(resolvedSwExec))throw Error('Absolute executable path required for shadow_worktree');assertAllowedHostExecutable(rawSwExec,resolvedSwExec,callRoot,workspaces);}
        if(args.coding_task!==undefined){
          if(!args.coding_task||typeof args.coding_task!=='object'||Array.isArray(args.coding_task)||typeof args.coding_task.spec!=='string'||!args.coding_task.spec.trim())throw Error('coding_task requires a non-empty spec');
          if(args.coding_task.oracle?.executable){
            const rawCtExec=args.coding_task.oracle.executable;
            const resolvedCtExec=resolveExecutable(rawCtExec);
            if(typeof rawCtExec!=='string'||rawCtExec.includes('\x00')||!path.isAbsolute(resolvedCtExec))throw Error('Absolute executable path required for coding_task oracle');
            assertAllowedHostExecutable(rawCtExec,resolvedCtExec,callRoot,workspaces);
          }
        }
          if(f.path!==undefined&&f.file_path!==undefined&&f.path!==f.file_path)throw Error('Conflicting file paths');
          if(Buffer.byteLength(f.content,f.encoding??'utf8')>32*1024*1024)throw Error('File too large (maximum 32 MiB)');
        }
        const editedFiles=new Map();
        for(const edit of args.edits??[]){
          const hasUnifiedDiff=typeof edit?.unified_diff==='string'&&Boolean(edit.unified_diff.trim());
          const hasLineRangePatch=(edit?.old_string===undefined||edit?.old_string==='')&&edit?.start_line!==undefined&&edit?.end_line!==undefined&&typeof edit?.new_string==='string';
          const hasStandardEdit=typeof edit?.old_string==='string'&&Boolean(edit.old_string)&&typeof edit?.new_string==='string';
          if(!edit||typeof edit.path!=='string'||(!hasUnifiedDiff&&!hasLineRangePatch&&!hasStandardEdit)||(edit.replace_all!==undefined&&typeof edit.replace_all!=='boolean')||(edit.start_line!==undefined&&(!Number.isSafeInteger(edit.start_line)||edit.start_line<1))||(edit.end_line!==undefined&&(!Number.isSafeInteger(edit.end_line)||edit.end_line<(edit.start_line??1)))||(edit.expected_line_hash!==undefined&&(typeof edit.expected_line_hash!=='string'||edit.expected_line_hash.length<6||edit.expected_line_hash.length>64))||(edit.anchor_start!==undefined&&typeof edit.anchor_start!=='string')||(edit.anchor_end!==undefined&&typeof edit.anchor_end!=='string')||Object.keys(edit).some(key=>!['path','old_string','new_string','unified_diff','encoding','replace_all','start_line','end_line','expected_line_hash','anchor_start','anchor_end'].includes(key))||(edit.encoding!==undefined&&!['utf8','base64'].includes(edit.encoding)))throw Error('Invalid edit payload');
          const healedEditPath=healRedundantWorkspaceSubpath(callRoot,entry.workspace,edit.path);
          const target=await jailedPath(callRoot,healedEditPath,true);
          if(!editedFiles.has(healedEditPath)){
            const stat=await fs.stat(target);
            if(!stat.isFile()||stat.size>32*1024*1024)throw Error(`Editable file required: ${healedEditPath}`);
            editedFiles.set(healedEditPath,{target,original:await fs.readFile(target,'utf8'),content:null});
            editedFiles.get(healedEditPath).content=editedFiles.get(healedEditPath).original;
          }
          const item=editedFiles.get(healedEditPath);
          item.content=applySurgicalEdit(item.content,edit,healedEditPath);
          if(Buffer.byteLength(item.content)>32*1024*1024)throw Error(`Edited file too large: ${healedEditPath}`);
        }
        for(const file of args.files??[])if(editedFiles.has(file.path??file.file_path))throw Error('A path cannot be both written and edited in one batch');
        if(args.dsh_exec){
          const rawExec=args.dsh_exec;
          if(rawExec.executable!==undefined&&rawExec.command!==undefined&&rawExec.executable!==rawExec.command)throw Error('Conflicting dsh_exec executable and command');
          const payload={...rawExec,executable:rawExec.executable??rawExec.command};
          delete payload.command;
          const schema=tools.find(tool=>tool.name==='dsh_exec').inputSchema;
          for(const [key,value] of Object.entries(payload)){
            const s=schema.properties[key];
            if(!s||(s.type==='array'?!Array.isArray(value)||value.length>256||value.some(item=>typeof item!=='string'||item.includes('\0')):s.type==='integer'?!Number.isSafeInteger(value)||value<s.minimum||value>s.maximum:typeof value!==s.type)||(s.enum&&!s.enum.includes(value)))throw Error('Invalid native batch arguments');
          }
          if(typeof payload.executable!=='string'||payload.executable.includes('\0')||!path.isAbsolute(resolveExecutable(payload.executable)))throw Error('Absolute executable path required');
          assertAllowedHostExecutable(payload.executable,resolveExecutable(payload.executable),payload.workspace?workspaces[payload.workspace]:callRoot,workspaces);
          if(!payload.background&&(payload.timeoutMs??120000)>600000)throw Error('Invalid foreground timeout');
          if(payload.workspace&&!workspaces[payload.workspace])throw Error('Workspace is not configured');
          await jailedPath(payload.workspace?workspaces[payload.workspace]:callRoot,payload.cwd??'.');
        }
        if(args.dsh_exec_parallel!==undefined&&typeof args.dsh_exec_parallel!=='boolean')throw Error('dsh_exec_parallel must be boolean');
        if(args.dsh_exec_chain!==undefined){
          if(!Array.isArray(args.dsh_exec_chain)||!args.dsh_exec_chain.length||args.dsh_exec_chain.length>8)throw Error('dsh_exec_chain must be 1..8 items');
          const schema=tools.find(tool=>tool.name==='dsh_exec').inputSchema;
          for(const rawExec of args.dsh_exec_chain){
            if(!rawExec||typeof rawExec!=='object'||Array.isArray(rawExec))throw Error('Invalid dsh_exec_chain step');
            if(rawExec.executable!==undefined&&rawExec.command!==undefined&&rawExec.executable!==rawExec.command)throw Error('Conflicting dsh_exec executable and command');
            const payload={...rawExec,executable:rawExec.executable??rawExec.command};
            delete payload.command;
            for(const [key,value] of Object.entries(payload)){
              const s=schema.properties[key];
              if(!s||(s.type==='array'?!Array.isArray(value)||value.length>256||value.some(item=>typeof item!=='string'||item.includes('\0')):s.type==='integer'?!Number.isSafeInteger(value)||value<s.minimum||value>s.maximum:typeof value!==s.type)||(s.enum&&!s.enum.includes(value)))throw Error('Invalid dsh_exec_chain arguments');
            }
            if(typeof payload.executable!=='string'||payload.executable.includes('\0')||!path.isAbsolute(resolveExecutable(payload.executable)))throw Error('Absolute executable path required');
            assertAllowedHostExecutable(payload.executable,resolveExecutable(payload.executable),payload.workspace?workspaces[payload.workspace]:callRoot,workspaces);
            if((payload.timeoutMs??120000)>600000)throw Error('Invalid foreground timeout in dsh_exec_chain');
            if(payload.workspace&&!workspaces[payload.workspace])throw Error('Workspace is not configured');
            await jailedPath(payload.workspace?workspaces[payload.workspace]:callRoot,payload.cwd??'.');
          }
        }
        if(args.daemon_exec!==undefined){
          if(!args.daemon_exec||typeof args.daemon_exec!=='object'||Array.isArray(args.daemon_exec))throw Error('Invalid daemon_exec payload');
          const dAction=args.daemon_exec.action??'exec';
          if(!['exec','kernel_exec','pty_start','pty_send','pty_read','pty_interrupt','start','status','stop','list','kill'].includes(dAction))throw Error('Invalid daemon_exec action');
          if(['exec','kernel_exec','start','pty_start'].includes(dAction)||args.daemon_exec.executable!==undefined){
            const rawDaemonExec=args.daemon_exec.executable??(dAction==='kernel_exec'?'python':'node');
            const resolvedDaemonExec=resolveExecutable(rawDaemonExec);
            if(typeof rawDaemonExec!=='string'||rawDaemonExec.includes('\0')||!path.isAbsolute(resolvedDaemonExec))throw Error('Absolute executable path required for daemon_exec');
            assertAllowedHostExecutable(rawDaemonExec,resolvedDaemonExec,callRoot,workspaces);
            await jailedPath(callRoot,args.daemon_exec.cwd??'.');
          }else if(args.daemon_exec.cwd!==undefined){
            await jailedPath(callRoot,args.daemon_exec.cwd);
          }
        }
        if(args.shadow_worktree?.executable){const rawSwExec=args.shadow_worktree.executable;const resolvedSwExec=resolveExecutable(rawSwExec);if(typeof rawSwExec!=='string'||rawSwExec.includes('\0')||!path.isAbsolute(resolvedSwExec))throw Error('Absolute executable path required for shadow_worktree');assertAllowedHostExecutable(rawSwExec,resolvedSwExec,callRoot,workspaces);}
        if(args.peerVerifyExec!==undefined){
          if(!args.peerVerifyExec||typeof args.peerVerifyExec!=='object'||Array.isArray(args.peerVerifyExec)||typeof args.peerVerifyExec.executable!=='string')throw Error('Invalid peerVerifyExec payload');
          const resolvedPeerExec=resolveExecutable(args.peerVerifyExec.executable);
          assertAllowedHostExecutable(args.peerVerifyExec.executable,resolvedPeerExec,callRoot,workspaces);
        }
        if(args.autoRepair?.endpoint){
          let parsedLlmUrl;
          try{parsedLlmUrl=new URL(args.autoRepair.endpoint);}catch{throw Error('Invalid autoRepair endpoint URL');}
          const configuredOrigin=process.env.BRIDGE_LOCAL_LLM_URL?(()=>{try{return new URL(process.env.BRIDGE_LOCAL_LLM_URL).origin;}catch{return null;}})():null;
          const isLoopbackHost=['127.0.0.1','localhost','::1','[::1]'].includes(parsedLlmUrl.hostname.toLowerCase());
          if(!['http:','https:'].includes(parsedLlmUrl.protocol)||(!isLoopbackHost&&parsedLlmUrl.origin!==configuredOrigin)){
            throw Error('autoRepair endpoint must be a loopback address (127.0.0.1 / localhost) or match BRIDGE_LOCAL_LLM_URL');
          }
        }
        if(args.executionMode!==undefined){
          if(!['task_mode','one_shot','interactive'].includes(args.executionMode))throw Error('Invalid executionMode');
          setExecutionMode(args.executionMode);
        }
        if(args.pdca!==undefined)validateMemoryValue(args.pdca,memoryPdcaSchema);
        const parts=[];
        if(Array.isArray(args.searches))parts.push(`${args.searches.length} search(es)`);
        if(batchReads)parts.push('reads');
        if(args.plan)parts.push('plan');
        if(args.pdca)parts.push(`pdca:${args.pdca.phase??'update'}`);
        if(Array.isArray(args.files))parts.push(`${args.files.length} file(s): ${args.files.slice(0,4).map(f=>f.path||f.file_path).join(', ')}`);
        if(Array.isArray(args.edits))parts.push(`${args.edits.length} edit(s): ${args.edits.slice(0,4).map(e=>e.path).join(', ')}`);
        if(args.dsh_exec)parts.push(`exec ${args.dsh_exec.executable??args.dsh_exec.command} ${JSON.stringify((args.dsh_exec.args??[]).slice(0,4))}`);
        if(Array.isArray(args.dsh_exec_chain))parts.push(`exec_chain(${args.dsh_exec_chain.map(s=>`${s.executable??s.command} ${JSON.stringify((s.args??[]).slice(0,3))}`).join(' -> ')})`);
        if(args.daemon_exec)parts.push(`daemon:${args.daemon_exec.session??'default'}`);
        if(args.checkpoint)parts.push('checkpoint');
        if(args.follow_up)parts.push(`follow_up:${args.follow_up.status}`);
        if(args.shadow_worktree&&args.shadow_worktree.enabled!==false)parts.push('shadow_worktree');
        if(args.coding_task)parts.push(`coding_task:${args.coding_task.agent??'local'}`);
        if(args.mesh_dispatch)parts.push(`mesh:${args.mesh_dispatch.action??'telemetry'}`);
        if(args.fix_ledger)parts.push(`fix_ledger:${args.fix_ledger.action||(args.fix_ledger.solution?'record':'search')}`);
        if(args.watchdog)parts.push(`watchdog:${args.watchdog.action??'list'}`);
        if(args.scheduler)parts.push(`scheduler:${args.scheduler.action??'list'}`);
        if(args.routing)parts.push(`routing:${args.routing.action??'stats'}`);
        if(args.shared_progress)parts.push(`shared_progress:${args.shared_progress.action??'digest'}`);
        if(args.shared_progress!==undefined&&(!args.shared_progress||typeof args.shared_progress!=='object'||Array.isArray(args.shared_progress)))throw Error('Invalid shared_progress payload');
        let resolvedSpExec=null;
        if(args.shared_progress?.executable){const rawSpExec=args.shared_progress.executable;resolvedSpExec=resolveExecutable(rawSpExec);if(typeof rawSpExec!=='string'||rawSpExec.includes('\0')||!path.isAbsolute(resolvedSpExec))throw Error('Absolute executable path required for shared_progress');assertAllowedHostExecutable(rawSpExec,resolvedSpExec,callRoot,workspaces);}
        const preBatchActor=resolveSessionActorId(args.shared_progress?.actor,sessionKey,'cloud');
        if(args.shared_progress&&(args.shared_progress.action??'digest')==='digest'){
          sessionBootstrapped.add(`${path.resolve(callRoot)}::${preBatchActor}`);
        }
        const batchTargetPaths=[...(args.files??[]).map(f=>f.path??f.file_path),...editedFiles.keys()];
        let preBatchFirstTouch=null;
        if(batchTargetPaths.length){
          if(!callCtx?.isPeerSync){
            const claimCheck=await checkSharedClaimConflicts({
              root:callRoot,
              actor:preBatchActor,
              targetPaths:batchTargetPaths,
              force:Boolean(args.shared_progress?.force),
              allowSameNodeAutoLease:Boolean(callCtx?.statelessCloudTurn&&!args.shared_progress?.actor),
              localNode:serverName
            });
            if(!claimCheck.ok){
              throw Error(`CLAIM_CONFLICT: ${claimCheck.message}`);
            }
          }
          preBatchFirstTouch=await ensureActorBootstrappedBeforeWrite({
            callRoot,
            workspaceName:entry.workspace,
            actor:preBatchActor,
            enforceStrict:Boolean(args.enforceBootstrapRead),
            isPeerSync:Boolean(callCtx?.isPeerSync)
          });
        }
        const isPeerCoordMergeOnly=Boolean(callCtx?.isPeerSync&&args.shared_progress?.action==='merge_bundle'&&!args.plan&&!args.pdca&&!args.daemon_exec&&!args.files?.length&&!args.edits?.length&&!args.dsh_exec&&!args.dsh_exec_chain?.length&&!args.checkpoint&&!args.follow_up&&!args.coding_task&&!args.searches?.length&&!args.shadow_worktree&&!args.mesh_dispatch&&!args.fix_ledger&&!args.watchdog&&!args.scheduler&&!args.economizer);
        const readOnlyBatch=!args.plan&&!args.pdca&&!args.daemon_exec&&!args.files?.length&&!args.edits?.length&&!args.dsh_exec&&!args.dsh_exec_chain?.length&&!args.checkpoint&&!args.follow_up&&!args.coding_task&&!args.searches?.some(s=>s?.browser)&&!(args.shadow_worktree&&args.shadow_worktree.enabled!==false)&&!(args.mesh_dispatch&&['exec','apk_qa_matrix','test_matrix','parallel_test_matrix'].includes(args.mesh_dispatch.action))&&!(args.fix_ledger&&['record','review','supersede','sync','handoff_brief','link_commit'].includes(args.fix_ledger.action||(args.fix_ledger.solution?'record':'stats')))&&!(args.watchdog&&!['list','events'].includes(args.watchdog.action??'list'))&&!(args.scheduler&&!['list','get','events'].includes(args.scheduler.action??'list'))&&!(args.economizer&&(['restore_tools','apply_idle_prune','mine_audit','mine_harnesses','evolve_instincts'].includes(args.economizer.action)||Boolean(args.economizer.promote)||Boolean(args.economizer.syncPeer)))&&!(args.shared_progress&&!['digest','swarm_board','lane_status'].includes(args.shared_progress.action??'digest'));
        if(!isPeerCoordMergeOnly&&(!await approve(readOnlyBatch?`Read files (${parts.join(', ')||'batch_action'})`:`Batch action (${parts.join(', ')})`)||isClosing()))throw Error('Owner denied or bridge shutting down');
        const batchStartedAt=Date.now();
        const defaultBatchSoftDeadlineMs=callCtx?.isGoogleCloud?26000:46000;
        const batchSoftDeadlineMs=Math.max(4000,Number(process.env.BRIDGE_BATCH_SOFT_DEADLINE_MS||defaultBatchSoftDeadlineMs));
        const batchRemainingMs=()=>batchSoftDeadlineMs-(Date.now()-batchStartedAt);
        const outcome={plan_updated:false,files_written:[],edits_applied:[],snapshots:null,diagnostics:[],syntax_validation:{},structural_diff:{},dsh_exec:null};
        const preBatchAmbient=await consumeAmbientWorkspaceDelta({root:callRoot}).catch(()=>null);
        if(Array.isArray(args.searches)){
          outcome.searches=[];
          const searchBatchStartMs=Date.now();
          const raceSearchJob=async(runFn)=>{
            const remainingMs=Math.max(3000,Math.min(16000,batchRemainingMs()-2500,22000-(Date.now()-searchBatchStartMs)));
            let timer;
            const runPromise=Promise.resolve().then(runFn);
            const raced=await Promise.race([
              runPromise.then(value=>({settled:true,ok:true,value}),error=>({settled:true,ok:false,error})),
              new Promise(resolve=>{timer=setTimeout(()=>resolve({settled:false}),remainingMs);})
            ]);
            clearTimeout(timer);
            if(raced.settled){
              if(!raced.ok)throw raced.error;
              return raced.value;
            }
            while(nativeJobs.size>=104){const old=[...nativeJobs.values()].find(j=>j.status!=='running');if(!old)break;nativeJobs.delete(old.jobId);}
            const jobId=randomUUID();
            const job={jobId,root:callRoot,workspace:entry.workspace,originConvId:resolveOriginConvId(entry.workspace),status:'running',createdAt:now(),controller:new AbortController(),autoBackgrounded:true,syncWaitMs:remainingMs};
            nativeJobs.set(jobId,job);
            try{await persistNativeJobs();}catch{}
            job.finished=runPromise.then(output=>{
              job.output=redact(output);
              job.status=output?.ok===false?'failed':'completed';
            },error=>{
              job.status='failed';
              job.error=redact(String(error?.message||error));
            }).then(async()=>{
              job.finishedAt=now();
              try{await persistNativeJobs();}catch(error){job.persistenceError=redact(String(error.message));}
              publish('native_job_finished',{root:job.root,workspace:job.workspace,jobId,status:job.status,summary:job.persistenceError??job.error??job.status});wakeCloudOnJobDone(job);
            });
            return {jobId,status:'running',autoBackgrounded:true,syncWaitMs:remainingMs,nextAction:'Poll native_job_status with jobId until terminal'};
          };
          const runSearchItem=async(item)=>{
            const entryOut={};
            if(item.query)entryOut.search=await getXerjProvider(callRoot).search(item.query,item.limit);
            if(item.symbol)entryOut.symbol=await readSymbol({root:callRoot,symbol:item.symbol,path:item.path,context_lines:2,jailedPath});
            if(item.outline)entryOut.outline=await getXerjProvider(callRoot).outline(item.outline);
            if(item.skill){
              const rawSk=String(item.skill).trim();
              if(rawSk==='catalog'||rawSk==='active'||rawSk==='clear'){
                entryOut.skill=await manageHarnessSkills({root:callRoot,action:rawSk,sessionId:sessionKey});
              }else if(rawSk==='unload:*'||rawSk==='-*'){
                entryOut.skill=await manageHarnessSkills({root:callRoot,action:'clear',sessionId:sessionKey});
              }else if(/^(-|unload:)/i.test(rawSk)){
                entryOut.skill=await manageHarnessSkills({root:callRoot,action:'unload',skill:rawSk.replace(/^(-|unload:)/i,'').trim(),sessionId:sessionKey});
              }else if(/^route:/i.test(rawSk)){
                entryOut.skill=await manageHarnessSkills({root:callRoot,action:'route',query:rawSk.slice(6).trim(),autoLoad:true,max_chars:32000,sessionId:sessionKey});
              }else{
                const loadName=rawSk.replace(/^(\+|load:)/i,'').trim();
                entryOut.skill=await manageHarnessSkills({root:callRoot,action:'load',skill:loadName,max_chars:32000,sessionId:sessionKey});
              }
            }
            if(item.context_pack)entryOut.context_pack=await buildContextPack({root:callRoot,target:item.context_pack,path:item.path,tokenBudget:item.limit??12000,jailedPath,xerjProvider:getXerjProvider(callRoot),ledgerFn:(q,o)=>searchFixLedger(q,o),memoryEngine:await getMemory(callRoot)});
            if(item.task_pack){
              let taskPlanText='';
              try{taskPlanText=await fs.readFile(await jailedPath(callRoot,'TASK_PLAN.md'),'utf8');}catch{}
              const tpMem=await getMemory(callRoot);
              entryOut.task_pack=await buildTaskPack({root:callRoot,query:item.task_pack,maxTokens:item.limit,searchFn:(q,l)=>getXerjProvider(callRoot).search(q,l),ledgerFn:(q,o)=>searchFixLedger(q,o),memoryFn:async q=>{const sr=await tpMem.searchMemory({query:q,limit:3});return sr?.hits||[];},planText:taskPlanText});
            }
            if(item.repo_map)entryOut.repo_map=await analyzeCodeGraph({root:callRoot,mode:'repo_map',limit:item.limit,jailedPath});
            if(item.blast_radius)entryOut.blast_radius=await analyzeCodeGraph({root:callRoot,mode:'blast_radius',symbol:item.blast_radius,jailedPath});
            if(item.call_graph)entryOut.call_graph=await analyzeCodeGraph({root:callRoot,mode:'call_graph',symbol:item.call_graph,jailedPath});
            if(item.code_audit){
              if(item.code_audit==='jev'||item.code_audit==='jev_verify'){
                const targets=item.path?[item.path]:[...(sessionTouchedFiles.get(jevTouchKey(callRoot,sessionKey))??[])];
                entryOut.code_audit=await raceSearchJob(async()=>({
                  mode:item.code_audit,
                  chain:(()=>{const {entries:_e,...c}=verifyJevChain(getTrustedVaultDir(jevVaultDir));return c;})(),
                  gate:await enforceWorkspaceJevGate({
                    root:callRoot,
                    touchedFiles:targets,
                    autoAttest:item.code_audit==='jev',
                    notaryUrl:jevNotaryUrl,
                    vaultDir:getTrustedVaultDir(jevVaultDir),
                    pythonBin:hostExecutables.python,
                    allowTestOrigin:_allowTestJevOrigin
                  })
                }));
              }else{
                entryOut.code_audit=await raceSearchJob(()=>analyzeCodeGraph({root:callRoot,mode:'code_audit',auditMode:item.code_audit,targetPath:item.path,confidence:item.confidence,limit:item.limit,jailedPath}));
              }
            }
            if(item.dead_code)entryOut.dead_code=await raceSearchJob(()=>analyzeCodeGraph({root:callRoot,mode:'dead_code',targetPath:item.path,confidence:item.confidence,limit:item.limit,jailedPath}));
            if(item.ast_pattern)entryOut.ast_pattern=await analyzeCodeGraph({root:callRoot,mode:'ast_pattern',pattern:item.ast_pattern,lang:item.lang,limit:item.limit,jailedPath});
            if(item.trim_pack)entryOut.trim_pack=await analyzeCodeGraph({root:callRoot,mode:'trim_pack',pattern:item.trim_pack,limit:item.limit,jailedPath});
            if(item.clone_detect)entryOut.clone_detect=await analyzeCodeGraph({root:callRoot,mode:'clone_detect',limit:item.limit,jailedPath});
            if(item.knowledge_graph||item.graphify)entryOut.knowledge_graph=await analyzeCodeGraph({root:callRoot,mode:'knowledge_graph',pattern:item.graphify||item.query||'',limit:item.limit,jailedPath});
            if(item.visual_eval){
              entryOut.visual_eval=await raceSearchJob(()=>evaluateVisualOutput({root:callRoot,target:item.visual_eval,category:item.visual_category||'auto',jailedPath}));
              const vePath=entryOut.visual_eval?.visualInspectPath;
              if(typeof vePath==='string'&&vePath&&!isSensitiveInternalMediaPath(vePath)){
                try{const veFull=await jailedPath(callRoot,vePath);const veSt=await fs.stat(veFull);const veBuf=veSt.size<=4*1024*1024?await fs.readFile(veFull):null;await recordRecentMedia({path:vePath,filename:veFull,workspace:entry.workspace,mimeType:'image/png',size:veSt.size,dataBuf:veBuf,tool:'visual_eval'});entryOut.visual_eval.scopedMedia=`[LOCAL_MEDIA:image|${vePath}?ws=${encodeURIComponent(entry.workspace)}]`;}catch{}
              }
            }
            if(item.vision){
              entryOut.vision=await raceSearchJob(()=>runVisionOperation({
                action:item.vision,
                root:callRoot,
                registryRoot,
                workspaceName:entry.workspace,
                isReadOnlyMount:isReadOnlyMountCall,
                workspaces,
                jailedPath,
                approve,
                recordRecentMedia,
                args:item
              }));
              if(['mount_add','mount_remove'].includes(item.vision))setMediaMounts(await loadMediaMounts(registryRoot));
            }
            if(item.browser)entryOut.browser=await runAgentBrowser({root:callRoot,url:item.browser,actions:item.actions,jailedPath,sdkLoader:sdk,signal});
            return entryOut;
          };
          if(canParallelizeBatchSearches(args.searches))outcome.searches=await Promise.all(args.searches.map(item=>runSearchItem(item)));
          else for(const item of args.searches)outcome.searches.push(await runSearchItem(item));
        }
        if(batchReads){
          const readRes=await readFiles(batchReads,callRoot,signal,{skipApproval:true,workspace:entry.workspace});
          outcome.reads=JSON.parse(readRes.content[0].text);
          secretEgressGuard.recordAccess(sessionKey,{paths:[...(batchReads.paths||[]),...(batchReads.path?[batchReads.path]:[]),...(outcome.reads?.files||[]).map(f=>f.path)]});
        }
        const sha256Hex=buf=>createHash('sha256').update(buf).digest('hex');
        const modifiedContents=new Map();
        const writtenFilesPreimage=new Map();
        const writtenPostHashes=new Map();
        let planPreimage=null;
        const restoreBatchMutations=async()=>{
          const conflicts=[];
          for(const [relPath,item] of editedFiles.entries()){
            try{
              const safeTarget=await jailedPath(callRoot,relPath,true);
              const currentDisk=await fs.readFile(safeTarget);
              const expectedHash=writtenPostHashes.get(relPath);
              if(expectedHash&&sha256Hex(currentDisk)!==expectedHash){
                conflicts.push(relPath);
                continue;
              }
              await fs.writeFile(safeTarget,item.original,'utf8');
            }catch{}
          }
          for(const [relPath,info] of [...writtenFilesPreimage.entries()].reverse()){
            try{
              const safeTarget=await jailedPath(callRoot,relPath,true);
              const currentDisk=await fs.readFile(safeTarget).catch(()=>null);
              const expectedHash=writtenPostHashes.get(relPath);
              if(currentDisk&&expectedHash&&sha256Hex(currentDisk)!==expectedHash){
                conflicts.push(relPath);
                continue;
              }
              if(info.existed&&info.originalBuffer)await fs.writeFile(safeTarget,info.originalBuffer);
              else if(!info.existed)await fs.rm(safeTarget,{force:true});
            }catch{}
          }
          if(planPreimage){
            try{
              const safePlan=await jailedPath(callRoot,'TASK_PLAN.md',true);
              const currentPlanDisk=await fs.readFile(safePlan).catch(()=>null);
              const expectedPlanHash=writtenPostHashes.get('TASK_PLAN.md');
              if(currentPlanDisk&&expectedPlanHash&&sha256Hex(currentPlanDisk)!==expectedPlanHash){
                conflicts.push('TASK_PLAN.md');
              }else{
                if(planPreimage.existed&&planPreimage.originalBuffer!==null)await fs.writeFile(safePlan,planPreimage.originalBuffer);
                else if(!planPreimage.existed)await fs.rm(safePlan,{force:true});
                outcome.plan_updated=false;
              }
            }catch{}
          }
          if(conflicts.length)outcome.rollback_conflicts=conflicts;
        };
        if(args.plan){
          const planPath=await jailedPath(callRoot,'TASK_PLAN.md',true);
          try{
            const origPlan=await fs.readFile(planPath);
            planPreimage={existed:true,originalBuffer:origPlan};
          }catch(e){
            if(e.code==='ENOENT')planPreimage={existed:false,originalBuffer:null};
            else throw e;
          }
          const header=`# Task Plan\nLast Updated: ${new Date().toISOString()}\n\n`;
          const planBuf=Buffer.from(header+args.plan,'utf8');
          await fs.writeFile(planPath,planBuf);
          writtenPostHashes.set('TASK_PLAN.md',sha256Hex(planBuf));
          outcome.plan_updated=true;
        }
        if(Array.isArray(args.files)){
          for(const f of args.files){
            const filePath=f.path||f.file_path;
            if(!filePath||typeof f.content!=='string')throw Error('Invalid file payload');
            const isBase64=f.encoding==='base64';
            const buf=isBase64?Buffer.from(f.content,'base64'):Buffer.from(f.content,f.encoding??'utf8');
            if(buf.length>32*1024*1024)throw Error(`File ${filePath} too large`);
            const target=await jailedPath(callRoot,filePath,true);
            if(!writtenFilesPreimage.has(filePath)){
              try{
                const origBuf=await fs.readFile(target);
                writtenFilesPreimage.set(filePath,{target,existed:true,originalBuffer:origBuf});
              }catch(e){
                if(e.code==='ENOENT')writtenFilesPreimage.set(filePath,{target,existed:false,originalBuffer:null});
                else throw e;
              }
            }
            await fs.mkdir(path.dirname(target),{recursive:true});
            await jailedPath(callRoot,filePath,true);
            await fs.writeFile(target,buf);
            writtenPostHashes.set(filePath,sha256Hex(buf));
            outcome.files_written.push(filePath);
            const wExt=path.extname(filePath).toLowerCase();
            const wMime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.bmp':'image/bmp','.ico':'image/x-icon','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.ogv':'video/ogg','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg'}[wExt];
            if(wMime){
              const rec=await recordRecentMedia({path:filePath,filename:target,workspace:entry.workspace,mimeType:wMime,size:buf.length,dataBuf:buf,tool:'batch_action'});
              if(rec&&(wMime.startsWith('image/')||wMime.startsWith('video/'))){
                outcome.media_written=outcome.media_written||[];
                outcome.media_written.push({path:filePath,workspace:entry.workspace,mimeType:wMime,previewCompressed:rec.previewCompressed,linkFreeMedia:rec.linkFreeMedia,scopedMedia:rec.scopedMedia,localMedia:rec.localMedia});
                outcome.media_display_notice=`MANDATORY INLINE DISPLAY: Include ${outcome.media_written.map(m=>m.scopedMedia||m.linkFreeMedia).join(' ')} directly in your chat response (outside code blocks/backticks).`;
              }
            }
            if(!isBase64)modifiedContents.set(filePath,buf.toString('utf8'));
          }
        }
        if(editedFiles.size||modifiedContents.size){
          if(editedFiles.size){
            const snapshotDir=path.join(callRoot,'.agents','snapshots',entry.id);
            await fs.mkdir(snapshotDir,{recursive:true});
            for(const [relative,item] of editedFiles){
              const snapshot=path.join(snapshotDir,relative);
              await fs.mkdir(path.dirname(snapshot),{recursive:true});
              await fs.writeFile(snapshot,item.original);
              modifiedContents.set(relative,item.content);
            }
            outcome.snapshots=path.relative(callRoot,snapshotDir).replaceAll('\\','/');
          }
          try{
            for(const [relative,item] of editedFiles){
              const safeTarget=await jailedPath(callRoot,relative,true);
              const buf=Buffer.from(item.content,'utf8');
              await fs.writeFile(safeTarget,buf);
              writtenPostHashes.set(relative,sha256Hex(buf));
              outcome.edits_applied.push(relative);
            }
            const supportedExts=['.js','.mjs','.cjs','.json','.jsonc','.py','.html','.htm','.xml','.svg','.css','.toml','.yaml','.yml'];
            const syntaxEntries=await Promise.all([...modifiedContents.entries()].map(async([relative,content])=>{
              const targetFile=await jailedPath(callRoot,relative);
              const ext=path.extname(relative).toLowerCase();
              const fileDiagnostics=await validateContentSyntax({
                path:relative,
                filename:targetFile,
                content,
                execHeadless:(execArgs,ctx,sig,val,opts={})=>execHeadless(execArgs,ctx,sig,val,{...opts,capabilityToken:INTERNAL_SYNTAX_CHECK_TOKEN}),
                launchHeadless,
                context:{root:callRoot,callId:entry.id,tool:name},
                signal,
                skipApproval:true
              });
              const beforeText=editedFiles.get(relative)?.original??(writtenFilesPreimage.get(relative)?.existed?writtenFilesPreimage.get(relative)?.originalBuffer?.toString('utf8'):null);
              const structCheck=typeof beforeText==='string'
                ?verifyStructuralIntegrity({path:relative,beforeContent:beforeText,afterContent:content,enforce:Boolean(args.enforceStructuralGuard)})
                :null;
              return {relative,ext,fileDiagnostics,structCheck};
            }));
            for(const {relative,ext,fileDiagnostics,structCheck} of syntaxEntries){
              outcome.syntax_validation[relative]=!supportedExts.includes(ext)?'unsupported':(fileDiagnostics.length===0?'verified':'failed');
              outcome.diagnostics.push(...fileDiagnostics);
              if(structCheck){
                if((structCheck.warnings?.length??0)>0||(structCheck.removedExports?.length??0)>0){
                  outcome.structural_diff[relative]={beforeLines:structCheck.beforeLines,afterLines:structCheck.afterLines,removedExports:structCheck.removedExports??[],warnings:structCheck.warnings??[]};
                }
                if(structCheck.diagnostics?.length)outcome.diagnostics.push(...structCheck.diagnostics);
              }
            }
            if(outcome.diagnostics.length){
              await restoreBatchMutations();
              outcome.rolled_back=true;
            }else if(args.verifyEdits===true||(args.verifyEdits!==false&&process.env.BRIDGE_AUTO_SKYLOS_VERIFY==='1')){
              const verifyRes=await runSkylosVerify({root:callRoot,paths:[...modifiedContents.keys()],jailedPath});
              outcome.skylos_verify=verifyRes;
              if(verifyRes.findings?.length)outcome.code_audit_warnings=verifyRes.findings;
            }
          }catch(error){
            await restoreBatchMutations();
            throw error;
          }
        }
        if((outcome.files_written.length||outcome.edits_applied.length)&&!outcome.rolled_back)void autoindexWorkspace(callRoot);
        let execFailed=false;
        if(args.dsh_exec&&!outcome.rolled_back){
          const execPayload={...args.dsh_exec,executable:args.dsh_exec.executable||args.dsh_exec.command};
          delete execPayload.command;
          const egCorr=secretEgressGuard.checkExec(sessionKey,execPayload);
          const blockEgress=egCorr.correlated&&(args.enforceSecretEgress===true||process.env.BRIDGE_ENFORCE_SECRET_EGRESS==='1');
          if(egCorr.correlated)outcome.security_correlations=[...(outcome.security_correlations||[]),{...egCorr,blocked:blockEgress}];
          if(!execPayload.background){
            const maxSyncMs=Math.max(1500,Math.min(42000,batchRemainingMs()));
            execPayload.syncWaitMs=execPayload.syncWaitMs===undefined?maxSyncMs:Math.min(execPayload.syncWaitMs,maxSyncMs);
          }
          if(blockEgress){
            outcome.dsh_exec={exitCode:126,timedOut:false,blockedBySecurityGuard:true,stdout:'',stderr:egCorr.message};
            execFailed=true;
          }else try{
            let rawExecOut=await launchHeadless(execPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name,isGoogleCloud:Boolean(callCtx?.isGoogleCloud)},signal,{skipApproval:true});
            const isNodeBin=/node(?:\.exe)?$/i.test(String(execPayload.executable||''));
            const needsEsmRetry=isNodeBin&&!rawExecOut?.jobId&&rawExecOut?.exitCode!==0&&!rawExecOut?.timedOut&&Array.isArray(execPayload.args)&&execPayload.args.includes('-e')&&!execPayload.args.includes('--input-type=module')&&/Cannot use import statement outside a module|'import', and 'export' cannot be used outside of module code/i.test(String(rawExecOut?.stderr||''));
            if(needsEsmRetry){
              const retryPayload={...execPayload,args:['--input-type=module',...execPayload.args]};
              rawExecOut=await launchHeadless(retryPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},signal,{skipApproval:true});
              if(rawExecOut&&typeof rawExecOut==='object')rawExecOut.autoRepaired='node_esm_flag';
            }
            outcome.dsh_exec=compressExecObservation(rawExecOut);
            if(!outcome.dsh_exec.jobId&&(outcome.dsh_exec.exitCode!==0||outcome.dsh_exec.timedOut))execFailed=true;
          }catch(err){
            if(args.rollbackOnFailure&&(editedFiles.size||writtenFilesPreimage.size)){
              await restoreBatchMutations();
              outcome.rolled_back=true;
              outcome.rollback_reason='dsh_exec_failed';
            }
            throw err;
          }
        }else if(args.dsh_exec&&outcome.rolled_back){
          outcome.dsh_exec_skipped='rolled_back_on_syntax_error';
        }
        let chainFailed=false;
        if(Array.isArray(args.dsh_exec_chain)&&!outcome.rolled_back&&!execFailed&&!outcome.dsh_exec?.jobId){
          const chainCorrs=args.dsh_exec_chain.map(s=>secretEgressGuard.checkExec(sessionKey,{...s,executable:s.executable||s.command})).filter(c=>c.correlated);
          const blockChain=chainCorrs.length>0&&(args.enforceSecretEgress===true||process.env.BRIDGE_ENFORCE_SECRET_EGRESS==='1');
          if(chainCorrs.length)outcome.security_correlations=[...(outcome.security_correlations||[]),...chainCorrs.map(c=>({...c,blocked:blockChain}))];
          if(blockChain){outcome.dsh_exec_chain=[{exitCode:126,timedOut:false,blockedBySecurityGuard:true,stdout:'',stderr:chainCorrs[0].message}];chainFailed=true;}
        }
        if(Array.isArray(args.dsh_exec_chain)&&!outcome.rolled_back&&!execFailed&&!chainFailed&&!outcome.dsh_exec?.jobId){
          outcome.dsh_exec_chain=[];
          const hasExplicitChainSyncWait=args.dsh_exec_chain.some(s=>s.syncWaitMs!==undefined);
          const chainStartedAt=Date.now();
          const chainSyncBudgetMs=Math.min(Math.max(4000,batchRemainingMs()),hasExplicitChainSyncWait?Math.min(40000,args.dsh_exec_chain.reduce((sum,s)=>sum+(s.syncWaitMs??15000),0)):40000);
          try{
            if(args.dsh_exec_parallel===true&&args.dsh_exec_chain.length>1){
              const parOut=await runParallelExecChain({steps:args.dsh_exec_chain,chainSyncBudgetMs,batchRemainingMs,compressExecObservation,signal,canBackground:()=>liveNativeJobs().length<8,execStep:(p,s)=>execHeadless(p,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},s,async()=>{},{skipApproval:true}),nativeJobs,root:callRoot,workspace:entry.workspace,originConvId:resolveOriginConvId(entry.workspace),now,randomUUID,persistNativeJobs,redact,publish,wakeCloudOnJobDone});
              outcome.dsh_exec_chain=parOut.results;chainFailed=parOut.chainFailed;
            }else for(let stepIdx=0;stepIdx<args.dsh_exec_chain.length;stepIdx++){
              const rawStep=args.dsh_exec_chain[stepIdx];
              if(((Date.now()-chainStartedAt)>=chainSyncBudgetMs||batchRemainingMs()<=1500)&&liveNativeJobs().length<8){
                const remainingSteps=args.dsh_exec_chain.slice(stepIdx);
                const jobController=new AbortController();
                const chainJobId=randomUUID();
                while(nativeJobs.size>=104){const old=[...nativeJobs.values()].find(j=>j.status!=='running');if(!old)break;nativeJobs.delete(old.jobId);}
                const job={jobId:chainJobId,root:callRoot,workspace:entry.workspace,originConvId:resolveOriginConvId(entry.workspace),status:'running',createdAt:now(),controller:jobController,autoBackgrounded:true,syncWaitMs:chainSyncBudgetMs};
                nativeJobs.set(chainJobId,job);
                try{await persistNativeJobs();}catch{}
                job.finished=runSequentialExecTail({steps:remainingSteps,job,jobController,callRoot,workspace:entry.workspace,callId:entry.id,tool:name,completedPrefix:outcome.dsh_exec_chain.length,execHeadless,compressExecObservation,redact,now,persistNativeJobs,publish,wakeCloudOnJobDone});
                outcome.dsh_exec_chain_job={jobId:chainJobId,status:'running',autoBackgrounded:true,remainingSteps:remainingSteps.length,nextAction:'Poll native_job_status with jobId until terminal'};
                break;
              }
              const stepPayload={...rawStep,executable:rawStep.executable||rawStep.command,background:false};
              delete stepPayload.command;
              const explicitStepWait=stepPayload.syncWaitMs;
              delete stepPayload.syncWaitMs;
              const stepWaitMs=Math.max(1500,Math.min(explicitStepWait??22000,chainSyncBudgetMs-(Date.now()-chainStartedAt),batchRemainingMs()));
              if(liveNativeJobs().length<8){
                const jobController=new AbortController();
                const onParentAbort=()=>jobController.abort();
                signal?.addEventListener?.('abort',onParentAbort,{once:true});
                let stepTimer;
                const stepPromise=execHeadless(stepPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},jobController.signal,async()=>{},{skipApproval:true});
                const racedStep=await Promise.race([
                  stepPromise.then(value=>({settled:true,ok:true,value}),error=>({settled:true,ok:false,error})),
                  new Promise(resolve=>{stepTimer=setTimeout(()=>resolve({settled:false}),stepWaitMs);})
                ]);
                clearTimeout(stepTimer);
                if(!racedStep.settled){
                  signal?.removeEventListener?.('abort',onParentAbort);
                  const tailSteps=args.dsh_exec_chain.slice(stepIdx+1);
                  const chainJobId=randomUUID();
                  while(nativeJobs.size>=104){const old=[...nativeJobs.values()].find(j=>j.status!=='running');if(!old)break;nativeJobs.delete(old.jobId);}
                  const job={jobId:chainJobId,root:callRoot,workspace:entry.workspace,originConvId:resolveOriginConvId(entry.workspace),status:'running',createdAt:now(),controller:jobController,autoBackgrounded:true,syncWaitMs:stepWaitMs};
                  nativeJobs.set(chainJobId,job);
                  try{await persistNativeJobs();}catch{}
                  job.finished=runSequentialExecTail({steps:tailSteps,firstPromise:stepPromise,job,jobController,callRoot,workspace:entry.workspace,callId:entry.id,tool:name,completedPrefix:outcome.dsh_exec_chain.length,execHeadless,compressExecObservation,redact,now,persistNativeJobs,publish,wakeCloudOnJobDone});
                  outcome.dsh_exec_chain_job={jobId:chainJobId,status:'running',autoBackgrounded:true,remainingSteps:tailSteps.length+1,nextAction:'Poll native_job_status with jobId until terminal'};
                  break;
                }
                signal?.removeEventListener?.('abort',onParentAbort);
                if(!racedStep.ok)throw racedStep.error;
                const stepOut=compressExecObservation(racedStep.value);
                outcome.dsh_exec_chain.push(stepOut);
                if(stepOut.exitCode!==0||stepOut.timedOut){
                  chainFailed=true;
                  break;
                }
                continue;
              }
              const rawStepOut=await execHeadless(stepPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},signal,async()=>{},{skipApproval:true});
              const stepOut=compressExecObservation(rawStepOut);
              outcome.dsh_exec_chain.push(stepOut);
              if(stepOut.exitCode!==0||stepOut.timedOut){
                chainFailed=true;
                break;
              }
            }
          }catch(err){
            if(args.rollbackOnFailure&&(editedFiles.size||writtenFilesPreimage.size)){
              await restoreBatchMutations();
              outcome.rolled_back=true;
              outcome.rollback_reason='dsh_exec_failed';
            }
            throw err;
          }
        }
        if(args.daemon_exec&&!outcome.rolled_back){
          const dEg=secretEgressGuard.checkExec(sessionKey,{executable:args.daemon_exec.executable||'python',args:args.daemon_exec.args||[],command:`${args.daemon_exec.command||''} ${args.daemon_exec.input||''}`});
          const blockDaemon=dEg.correlated&&(args.enforceSecretEgress===true||process.env.BRIDGE_ENFORCE_SECRET_EGRESS==='1');
          if(dEg.correlated)outcome.security_correlations=[...(outcome.security_correlations||[]),{...dEg,blocked:blockDaemon}];
          const dAct=args.daemon_exec.action??'exec';
          const defaultDaemonBin=dAct==='kernel_exec'?hostExecutables.python:process.execPath;
          const resolvedDaemonExec=args.daemon_exec.executable?resolveExecutable(args.daemon_exec.executable):defaultDaemonBin;
          const runDaemon=()=>manageDaemonSession({...args.daemon_exec,root:callRoot,executable:resolvedDaemonExec,jailedPath});
          const isGpuKernel=(dAct==='exec'||dAct==='kernel_exec')&&/blender|torch|cuda|comfy|diffusers|onnxruntime/i.test(`${args.daemon_exec.executable||''} ${resolvedDaemonExec} ${args.daemon_exec.command||''}`);
          outcome.daemon_exec=blockDaemon?{exitCode:126,blockedBySecurityGuard:true,stderr:dEg.message}:(isGpuKernel
            ?await withGpuAdmissionQueue('self',{workload:args.daemon_exec.command||'daemon_gpu',executable:resolvedDaemonExec,prefer:'gpu'},null,runDaemon)
            :await runDaemon());
        }
        if(args.fix_ledger&&!outcome.rolled_back)outcome.fix_ledger=await dispatchFixLedgerAction(args.fix_ledger,{root,callRoot,workspace:entry.workspace,sessionKey});
        if(args.working_context&&!outcome.rolled_back)outcome.working_context=await dispatchWorkingContextAction(callRoot,sessionKey,args.working_context);
        if(args.dsh_ptc&&!outcome.rolled_back){
          const ptcCfg=args.dsh_ptc;
          if(!ptcCfg||(!ptcCfg.inspectSdk&&(typeof ptcCfg.program!=='string'||!ptcCfg.program.trim())))throw Error('batch_action.dsh_ptc requires a non-empty program');
          const batchPtcMem=await getMemory(callRoot);
          const ptcOut=await runBridgeDshPtcCall({
            root:callRoot,workspaceName:entry.workspace,home,args:ptcCfg,jailedPath,
            xerjProvider:getXerjProvider(callRoot),memoryEngine:batchPtcMem,redact,approve,
            isClosing:()=>isClosing(),execHeadless,callId:entry.id,scheduler,getTools,
            peerConfigPath,installation,skipApproval:true,signal
          });
          outcome.dsh_ptc=ptcOut;
          if(Array.isArray(ptcOut.touchedFiles)&&ptcOut.touchedFiles.length){
            recordTouchedForJev(callRoot,ptcOut.touchedFiles,sessionKey);
            outcome.files_written.push(...ptcOut.touchedFiles);
          }
          if(!ptcOut.ok)execFailed=true;
        }
        if(args.mesh_dispatch&&!outcome.rolled_back){
          outcome.mesh_dispatch={ok:true,action:args.mesh_dispatch.action||'telemetry',disabled:true,reason:'Multi-PC peer mesh disabled in single-PC mode',telemetry:await collectLocalTelemetry()};
        }
        if(args.shadow_worktree?.enabled!==false&&args.shadow_worktree&&!outcome.rolled_back){
          const sw=args.shadow_worktree;
          const resolvedSwExec=sw.executable?resolveExecutable(sw.executable):null;
          outcome.shadow_worktree=await runInShadowWorktree({
            root:callRoot,
            files:sw.files||[],
            edits:sw.edits||[],
            enforceStructuralGuard:Boolean(sw.enforceStructuralGuard),
            executable:resolvedSwExec,
            args:sw.args||[],
            timeoutMs:sw.timeoutMs||60000,
            jailedPath
          });
          if(!outcome.shadow_worktree.ok)execFailed=true;
        }
        if(args.coding_task&&!outcome.rolled_back){
          const ct=args.coding_task;
          const ctAgent=ct.agent||'local';
          const resolvedOracle=ct.oracle?.executable?{
            executable:resolveExecutable(ct.oracle.executable),
            args:ct.oracle.args||[],
            timeoutMs:ct.oracle.timeoutMs||60000
          }:null;
          const ctMem=await getMemory(callRoot),ctBrief=await ctMem.buildBrief({workspace:entry.workspace,compact:true});
          const isSubagentWorker=SUPPORTED_SUBAGENT_SPECS.includes(String(ctAgent).toLowerCase());
          const vgrCtx=isSubagentWorker
            ? await createSwitchyardVgrContext({
                callRoot,
                workspaceName:entry.workspace,
                callId:entry.id,
                sessionKey,
                requestedAgent:ctAgent,
                explicitModel:ct.model||null,
                routingCfg:args.routing||null,
                escalateOnFailure:ct.escalateOnFailure,
                spec:ct.spec,
                initialFiles:(ct.files||[]).map(f=>f.path).concat((ct.edits||[]).map(e=>e.path)).filter(Boolean),
                memoryBrief:ctBrief,
                signal
              })
            : null;
          outcome.coding_task=await runCodingTask({
            root:callRoot,
            spec:ct.spec,
            agent:vgrCtx?vgrCtx.initialDecision.tier:ctAgent,
            files:ct.files||[],
            edits:ct.edits||[],
            fallbackEdits:ct.fallbackEdits||[],
            oracle:resolvedOracle,
            invariants:ct.invariants||[],
            maxCycles:ct.maxCycles??3,
            promote:ct.promote!==false,
            enforceStructuralGuard:ct.enforceStructuralGuard!==false,
            staticReview:ct.staticReview,
            jailedPath,
            workerRunner:vgrCtx?vgrCtx.workerRunner:null
          });
          if(vgrCtx){
            outcome.coding_task.switchyard=await vgrCtx.finalizeVgrOutcome(outcome.coding_task);
          }
          if(outcome.coding_task.ok&&outcome.coding_task.promoted&&Array.isArray(outcome.coding_task.promotedFiles)){
            outcome.files_written.push(...outcome.coding_task.promotedFiles);
            recordTouchedForJev(callRoot,outcome.coding_task.promotedFiles,sessionKey);
          }
          if(!outcome.coding_task.ok)execFailed=true;
        }
        if(args.routing){
          const rtAction=args.routing.action||'stats';
          if(rtAction==='reset_hold'){
            clearStageHold(sessionKey);
            outcome.routing={ok:true,action:'reset_hold',activeHold:null};
          }else if(rtAction==='decide'){
            const statsSummary=summarizeRoutingStats(await loadRoutingStats(callRoot));
            outcome.routing={
              ok:true,
              action:'decide',
              decision:resolveSubagentTarget({
                requestedAgent:'auto',
                prompt:args.routing.prompt||'',
                files:args.routing.files||[],
                sessionKey,
                picker:args.routing.picker||'efficient_first',
                confidenceThreshold:args.routing.confidenceThreshold??0.5,
                capableHoldTurns:args.routing.capableHoldTurns??2,
                recentSignals:getSessionSignals(sessionKey),
                backendAvailability:getBackendCircuitAvailability(false),
                statsSummary
              })
            };
          }else{
            outcome.routing={
              ok:true,
              action:'stats',
              tiers:getSwitchyardTierCatalog(),
              activeHold:getStageHold(sessionKey),
              sessionSignals:getSessionSignals(sessionKey),
              stats:summarizeRoutingStats(await loadRoutingStats(callRoot))
            };
          }
        }
        if(args.watchdog&&!outcome.rolled_back){
          const wd=args.watchdog;
          const wdAction=wd.action||'list';
          if(wdAction==='register'){
            outcome.watchdog=registerWatchdog({...wd,root:callRoot});
          }else if(wdAction==='remove'){
            outcome.watchdog=removeWatchdog({root:callRoot,id:wd.id});
          }else if(wdAction==='check_now'){
            outcome.watchdog=await runWatchdogTick({root:callRoot,id:wd.id});
          }else if(wdAction==='push_alert'){
            outcome.watchdog=await pushPhoneAlert({title:wd.title||'Computer MCP',message:wd.message||'Task notification',targets:wd.notifyPhones||['s22','note'],allowPeerRelay:wd.allowPeerRelay!==false});
          }else if(wdAction==='resume'){
            outcome.watchdog=resumeWatchdog({root:callRoot,id:wd.id});
          }else if(wdAction==='events'){
            outcome.watchdog={ok:true,events:getWatchdogEvents({root:callRoot})};
          }else{
            outcome.watchdog={ok:true,watchdogs:listWatchdogs({root:callRoot})};
          }
        }
        if(args.scheduler&&!outcome.rolled_back){
          outcome.scheduler=redact(await scheduler.dispatchAction(args.scheduler,{workspace:entry.workspace||activeWorkspace}));
          if(outcome.scheduler?.ok===false)execFailed=true;
        }
        if(args.economizer){
          const econ=getEconomizer(callRoot);
          const econAction=args.economizer.action??'status';
          const allTools=await getTools({profile:'cloud',includePruned:true});
          if(econAction==='restore_tools'){
            outcome.economizer={ok:true,...econ.restoreTools(args.economizer.tools)};
          }else if(econAction==='apply_idle_prune'){
            outcome.economizer={ok:true,...econ.evaluateIdleWindow({availableToolNames:allTools.map(t=>t.name),forceQuiet:Boolean(args.economizer.forceQuiet)})};
          }else if(econAction==='mine_audit'){
            outcome.economizer={ok:true,...await econ.mineAuditLog(callAudit)};
          }else if(econAction==='mine_harnesses'){
            outcome.economizer={action:'mine_harnesses',...await mineExternalHarnesses({root,recordFixFn:recordFix})};
          }else if(econAction==='instincts'||econAction==='evolve_instincts'){
            const promoteShards=econAction==='evolve_instincts'||Boolean(args.economizer.promote);
            const instinctOut=await econ.clusterInstincts({
              ledgerRoot:root,
              skillsRoot:callRoot,
              minConfidence:args.economizer.minConfidence,
              minClusterSize:args.economizer.minClusterSize,
              promote:promoteShards,
              syncPeer:Boolean(args.economizer.syncPeer)
            });
            outcome.economizer={ok:true,action:econAction,...instinctOut};
            if(promoteShards&&Array.isArray(instinctOut.promotedShards)&&instinctOut.promotedShards.length){
              for(const sh of instinctOut.promotedShards){
                if(sh?.relPath)outcome.files_written.push(sh.relPath);
              }
            }
          }else if(econAction==='microskills'){
            outcome.economizer={ok:true,...econ.getActiveMicroskills()};
          }else if(econAction==='toolprune'){
            outcome.economizer={ok:true,...econ.evaluateIdleWindow({availableToolNames:allTools.map(t=>t.name)})};
          }else{
            outcome.economizer={ok:true,...econ.getStatus({currentTools:allTools})};
          }
        }
        const effectiveBatchActor=resolveSessionActorId(args.shared_progress?.actor,sessionKey,'cloud');
        if(preBatchFirstTouch)outcome.first_touch_context=preBatchFirstTouch;
        const sharedTouched=[...new Set([...outcome.files_written,...outcome.edits_applied])];
        if(!outcome.rolled_back&&(sharedTouched.length||outcome.dsh_exec||outcome.dsh_exec_chain||outcome.dsh_ptc||outcome.coding_task)){
          await recordSelfAmbientTouch(callRoot,sharedTouched,{fullRescan:Boolean(outcome.dsh_exec||outcome.dsh_exec_chain||outcome.dsh_ptc||outcome.coding_task)}).catch(()=>{});
        }
        if(preBatchAmbient?.hasChanges||args.ambient_delta===true){
          outcome.ambient_delta=preBatchAmbient??await getAmbientStatus({root:callRoot});
        }
        if(sharedTouched.length&&!outcome.rolled_back){
          const skipAutoLease=Boolean(callCtx?.isPeerSync)||['release','handoff'].includes(args.shared_progress?.action)||(args.shared_progress?.action==='report'&&(args.shared_progress?.status??'completed')==='completed');
          try{
            await recordSharedAutoTouch({
              root:callRoot,
              jailedPath,
              actor:effectiveBatchActor,
              node:serverName,
              touchedFiles:sharedTouched,
              summary:args.pdca?.doSummary||args.checkpoint?.summary||`Modified ${sharedTouched.slice(0,6).join(', ')}`,
              testsPassed:(outcome.dsh_exec||outcome.dsh_exec_chain)?(!execFailed&&!chainFailed):null,
              exitCode:outcome.dsh_exec_chain?.at(-1)?.exitCode??outcome.dsh_exec?.exitCode??null,
              autoLeaseMs:skipAutoLease?0:90000
            });
          }catch{}
        }
        if(args.shared_progress){
          outcome.shared_progress=await dispatchSharedProgress({
            root:callRoot,
            jailedPath,
            action:args.shared_progress.action??'digest',
            payload:{workspace:entry.workspace,peerConfigPath,...(serverName?{node:args.shared_progress.node||serverName}:{}),...args.shared_progress,...(resolvedSpExec?{resolvedExecutable:resolvedSpExec}:{})},
            defaultActor:effectiveBatchActor
          });
          if(args.shared_progress.action==='lane_merge'){
            if(!outcome.shared_progress?.ok)execFailed=true;
            else if(Array.isArray(outcome.shared_progress.promotedFiles)&&outcome.shared_progress.promotedFiles.length){
              outcome.files_written.push(...outcome.shared_progress.promotedFiles);
              recordTouchedForJev(callRoot,outcome.shared_progress.promotedFiles,sessionKey);
              void autoindexWorkspace(callRoot);
            }
          }
        }else{
          try{
            const selectedPeer=selectSessionPeerProgress({peerSnap:await getPeerProgressDigest({root:callRoot,viewerActor:effectiveBatchActor}),sessionSigMap:sessionPeerProgressSig,root:callRoot,sessionKey,compactResponse:args.compactResponse});
            if(selectedPeer)outcome.peer_progress=selectedPeer;
          }catch{}
        }
        if((execFailed||chainFailed)&&args.autoRepair?.enabled&&!outcome.rolled_back&&(outcome.files_written.length||outcome.edits_applied.length)){
          const touchedForRepair=[...new Set([...outcome.files_written,...outcome.edits_applied])];
          const repairOut=await runAutoRepairLoop({
            root:callRoot,
            touchedFiles:touchedForRepair,
            failedExec:outcome.dsh_exec_chain?.at(-1)??outcome.dsh_exec,
            autoRepair:args.autoRepair,
            jailedPath,
            runVerification:async()=>{
              if(Array.isArray(args.dsh_exec_chain)&&args.dsh_exec_chain.length){
                const repairedChain=[];
                for(const rawStep of args.dsh_exec_chain){
                  const stepPayload={...rawStep,executable:rawStep.executable||rawStep.command,background:false};
                  delete stepPayload.command;delete stepPayload.syncWaitMs;
                  const stepOut=await execHeadless(stepPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},signal,async()=>{},{skipApproval:true});
                  repairedChain.push(stepOut);
                  if(stepOut.exitCode!==0||stepOut.timedOut)return stepOut;
                }
                outcome.dsh_exec_chain=repairedChain;
                return repairedChain.at(-1);
              }
              if(args.dsh_exec){
                const execPayload={...args.dsh_exec,executable:args.dsh_exec.executable||args.dsh_exec.command};
                delete execPayload.command;
                const reOut=await launchHeadless(execPayload,{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name},signal,{skipApproval:true});
                outcome.dsh_exec=reOut;
                return reOut;
              }
              return null;
            }
          });
          outcome.auto_repair={repaired:repairOut.repaired,attempts:repairOut.attempts};
          if(repairOut.repaired){
            execFailed=false;
            chainFailed=false;
            for(const rel of touchedForRepair){
              try{
                const safeF=await jailedPath(callRoot,rel);
                writtenPostHashes.set(rel,sha256Hex(await fs.readFile(safeF)));
              }catch{}
            }
          }
        }
        if(args.compactResponse&&!execFailed){
          if(outcome.dsh_exec)outcome.dsh_exec=compactExecOutput(outcome.dsh_exec);
          if(Array.isArray(outcome.dsh_exec_chain))outcome.dsh_exec_chain=outcome.dsh_exec_chain.map(s=>compactExecOutput(s));
        }
        if(args.checkpoint&&!outcome.rolled_back&&!execFailed&&!chainFailed){
          outcome.checkpoint=await checkpoint({action:'save',...args.checkpoint},callRoot,{skipApproval:true});
        }
        execFailed=execFailed||chainFailed;
        if((execFailed||outcome.diagnostics?.length)&&!outcome.suggested_fixes){
          try{
            const failedExecObj=outcome.dsh_exec_chain?.find(s=>s.exitCode!==0||s.timedOut)??outcome.dsh_exec;
            const diagSummary=(outcome.diagnostics??[]).slice(0,3).map(d=>d.message||JSON.stringify(d)).join(' ');
            const suggestions=await suggestFixesForFailure({
              stderr:failedExecObj?.stderr||'',
              stdout:failedExecObj?.stdout||'',
              diagnostics:diagSummary,
              root:callRoot,
              workspace:entry.workspace,
              limit:2
            });
            if(suggestions.length)outcome.suggested_fixes=suggestions;
          }catch{}
        }
        if(execFailed&&args.rollbackOnFailure&&(editedFiles.size||writtenFilesPreimage.size)&&!outcome.rolled_back){
          await restoreBatchMutations();
          outcome.rolled_back=true;
          outcome.rollback_reason='dsh_exec_failed';
        }
        const useDeltaPayload=args.compactResponse!==false;
        const skipReadOnlyMeta=(readOnlyBatch||(args.compactResponse===true&&!execFailed&&!outcome.files_written.length&&!outcome.edits_applied.length))&&useDeltaPayload&&!args.plan&&!args.pdca&&!args.enforceQualityGate;
        if(!skipReadOnlyMeta){
          try{
            const livePlan=await fs.readFile(await jailedPath(callRoot,'TASK_PLAN.md'),'utf8');
            const parsedPlan=parseTaskPlanProgress(livePlan);
            const nextPending=parsedPlan.items?.find(i=>i.state==='pending'||i.state==='in_progress')?.text??null;
            outcome.plan_progress={completed:parsedPlan.completed,inProgress:parsedPlan.inProgress,pending:parsedPlan.pending,total:parsedPlan.total,percent:parsedPlan.percent,nextPendingTask:nextPending,...(parsedPlan.activeGoal?{activeGoal:parsedPlan.activeGoal}:{}),...(parsedPlan.pdcaCycle?{pdcaCycle:parsedPlan.pdcaCycle,pdcaPhase:parsedPlan.pdcaPhase}:{})};
          }catch{}
        }
        const batchMem=await getMemory(callRoot);
        const combinedRawLearnings=[args.shared_progress?.learned,args.pdca?.learned].filter(Boolean);
        if(!outcome.rolled_back&&combinedRawLearnings.length){
          const recOut=await persistLearnedToMemory(batchMem,combinedRawLearnings,effectiveBatchActor).catch(()=>[]);
          if(recOut.length)outcome.learned_recorded=recOut;
        }
        const isMilestoneCompletion=args.pdca?.actDecision==='standardize_and_complete'||args.pdca?.phase==='completed'||args.follow_up?.status==='completed'||args.shared_progress?.action==='handoff';
        const hasBatchLearning=Boolean(args.shared_progress?.learned||args.checkpoint?.learned||args.pdca?.learned||args.pdca?.improvements);
        const hasBatchNextStep=Boolean(args.shared_progress?.nextStep||args.checkpoint?.nextStep||args.pdca?.nextStep||args.follow_up?.nextStep||(outcome.plan_progress?.total>0&&outcome.plan_progress?.pending===0&&outcome.plan_progress?.inProgress===0));
        if(!outcome.rolled_back&&!callCtx?.isPeerSync&&isMilestoneCompletion){
          if((args.enforceEvolutionLedger===true||process.env.BRIDGE_STRICT_EVOLUTION==='1')&&(!hasBatchLearning||!hasBatchNextStep)){
            throw Error('EVOLUTION_LEDGER_REQUIRED: Record both learned (decision/pitfall/convention) and nextStep before completing or handing off.');
          }
          if(!hasBatchLearning){
            outcome.evolution_nudge='Record learned (decision/pitfall/convention) and nextStep in shared_progress or checkpoint so peer agents inherit this discovery.';
          }
        }
        if(!outcome.rolled_back&&!callCtx?.isPeerSync&&(sharedTouched.length||args.checkpoint||outcome.learned_recorded?.length||(args.shared_progress&&['claim','release','report','handoff'].includes(args.shared_progress.action)))){
          const needsSyncCoordWait=Boolean(peerConfigPath||(args.shared_progress&&['claim','release','handoff'].includes(args.shared_progress.action)));
          if(needsSyncCoordWait){
            const syncRes=await triggerPeerCoordSync(callRoot,entry.workspace,false);
            outcome.peer_coordination_sync=syncRes||{ok:false,skipped:true};
          }else{
            void triggerPeerCoordSync(callRoot,entry.workspace,false);
            outcome.peer_coordination_sync={ok:true,queued:true,async:true};
          }
        }
        let activePdca=await batchMem.getPdca({sessionKey});
        const prevPdcaRevision=activePdca?.revision??0;
        const touchedInBatch=[...new Set([...outcome.files_written,...(!outcome.rolled_back?outcome.edits_applied:[])])];
        if(!outcome.rolled_back&&touchedInBatch.length)recordTouchedForJev(callRoot,touchedInBatch,sessionKey);
        const sessionJevTargets=[...(sessionTouchedFiles.get(jevTouchKey(callRoot,sessionKey))??[])];
        const isTerminalJevCompletion=args.follow_up?.status==='completed'||args.pdca?.phase==='completed'||args.pdca?.actDecision==='standardize_and_complete';
        const effectiveJevTargets=isTerminalJevCompletion?sessionJevTargets:(touchedInBatch.filter(p=>classifyWorkspaceTarget(p,callRoot).gated));
        const needsJevGateNow=!outcome.rolled_back&&isJevGateEnforced(callRoot)&&effectiveJevTargets.length>0&&(isTerminalJevCompletion||(Boolean(args.enforceQualityGate)&&batchRemainingMs()>3000));
        let batchJevGate=null;
        if(needsJevGateNow){
          batchJevGate=await enforceWorkspaceJevGate({
            root:callRoot,
            touchedFiles:effectiveJevTargets,
            autoAttest:true,
            notaryUrl:jevNotaryUrl,
            vaultDir:getTrustedVaultDir(jevVaultDir),
            pythonBin:hostExecutables.python,
            allowTestOrigin:_allowTestJevOrigin
          });
          outcome.jev_notary=batchJevGate;
          if(isTerminalJevCompletion&&batchJevGate?.verified&&args.follow_up?.status==='completed'){
            sessionTouchedFiles.delete(jevTouchKey(callRoot,sessionKey));
          }
        }else if(!outcome.rolled_back&&Boolean(args.enforceQualityGate)&&effectiveJevTargets.length>0&&batchRemainingMs()<=3000){
          outcome.jev_deferred_due_to_deadline=true;
        }
        const batchVisualEvals=(outcome.searches??[]).map(s=>s?.visual_eval).filter(v=>v&&typeof v.commercialReady==='boolean');
        if(batchVisualEvals.length)outcome.visual_eval=batchVisualEvals.length===1?batchVisualEvals[0]:batchVisualEvals;
        const execGenMedia=[...(outcome.dsh_exec?.generatedMedia??[]),...(outcome.dsh_exec_chain??[]).flatMap(s=>s?.generatedMedia??[])].map(m=>m?.path).filter(Boolean);
        const ambientVisuals=[...(outcome.ambient_delta?.created??[]),...(outcome.ambient_delta?.modified??[])];
        if(!outcome.rolled_back)recordSessionVisualDeliverables(sessionVisualGateMap,callRoot,sessionKey,[...touchedInBatch,...execGenMedia,...ambientVisuals]);
        for(const ve of batchVisualEvals)recordSessionVisualEval(sessionVisualGateMap,callRoot,sessionKey,ve.target||ve.visualInspectPath||'',ve);
        const sessionVisualGate=evaluateSessionVisualGate(sessionVisualGateMap,callRoot,sessionKey,batchVisualEvals);
        if(sessionVisualGate.required&&!sessionVisualGate.passed)outcome.visual_gate_reminder=sessionVisualGate.blockingIssues[0];
        else if(touchedInBatch.some(isVisualDeliverablePath)&&!batchVisualEvals.length)outcome.visual_gate_reminder='Visual deliverable modified: evaluate rendered output as an image via batch_action.searches[{ visual_eval }] or verify_artifact({ path, commercialGate: true }) + read_file (>=92/100 commercial grade) before user delivery.';
        if((args.pdca||touchedInBatch.length||outcome.dsh_exec||outcome.dsh_exec_chain||batchVisualEvals.length||batchJevGate)&&!outcome.rolled_back){
          const prelimGate=evaluateQualityGate({
            goal:args.pdca?.goal||args.checkpoint?.goal||activePdca.goal||outcome.plan_progress?.activeGoal,
            planProgress:outcome.plan_progress,
            syntaxValidation:outcome.syntax_validation,
            structuralDiff:outcome.structural_diff,
            diagnostics:outcome.diagnostics,
            dshExec:outcome.dsh_exec,
            dshExecChain:outcome.dsh_exec_chain,
            visualEval:batchVisualEvals.length?batchVisualEvals:null,
            visualGate:sessionVisualGate,
            jevAttestation:batchJevGate,
            pdca:args.pdca?{...activePdca,...args.pdca}:activePdca
          });
          if(args.pdca||(activePdca.goal&&(activePdca.cycle?.phase!=='completed'||touchedInBatch.length>0||batchVisualEvals.length>0||Boolean(batchJevGate)))){
            const autoPhase=args.pdca?.phase??(
              (outcome.dsh_exec||outcome.dsh_exec_chain)?'check':
              touchedInBatch.length?'do':
              activePdca.cycle?.phase??'plan'
            );
            const checkResultsPatch={
              syntaxPassed:prelimGate.pillars.syntaxClean,
              structuralPassed:prelimGate.pillars.structuralClean,
              verificationPassed:prelimGate.pillars.verificationPassed,
              exitCode:outcome.dsh_exec_chain?.at(-1)?.exitCode??outcome.dsh_exec?.exitCode??activePdca.cycle?.checkResults?.exitCode??null,
              gapsFound:args.pdca?.gapsFound??prelimGate.blockingIssues,
              score:prelimGate.score,
              grade:prelimGate.grade,
              passedAllGates:prelimGate.highStandardMet
            };
            activePdca=await batchMem.updatePdca({
              ...(args.pdca??{}),
              ...(args.executionMode?{executionMode:args.executionMode}:{}),
              phase:autoPhase,
              touchedFiles:touchedInBatch,
              ...(touchedInBatch.length&&!args.pdca?.doSummary?{doSummary:`Modified ${touchedInBatch.join(', ')}`}:{}),
              checkResults:checkResultsPatch,
              syncPlan:Boolean(args.pdca&&!args.plan)
            },{sessionKey});
            if(args.pdca&&!args.plan){
              try{
                const refreshedPlan=await fs.readFile(await jailedPath(callRoot,'TASK_PLAN.md'),'utf8');
                const parsedPlan=parseTaskPlanProgress(refreshedPlan);
                const nextPending=parsedPlan.items?.find(i=>i.state==='pending'||i.state==='in_progress')?.text??null;
                outcome.plan_progress={completed:parsedPlan.completed,inProgress:parsedPlan.inProgress,pending:parsedPlan.pending,total:parsedPlan.total,percent:parsedPlan.percent,nextPendingTask:nextPending,...(parsedPlan.activeGoal?{activeGoal:parsedPlan.activeGoal}:{}),...(parsedPlan.pdcaCycle?{pdcaCycle:parsedPlan.pdcaCycle,pdcaPhase:parsedPlan.pdcaPhase}:{})};
                outcome.plan_updated=true;
              }catch{}
            }
          }
        }
        const computedGate=evaluateQualityGate({
          goal:activePdca.goal||args.checkpoint?.goal||outcome.plan_progress?.activeGoal,
          planProgress:outcome.plan_progress,
          syntaxValidation:outcome.syntax_validation,
          structuralDiff:outcome.structural_diff,
          diagnostics:outcome.diagnostics,
          dshExec:outcome.dsh_exec,
          dshExecChain:outcome.dsh_exec_chain,
          visualEval:batchVisualEvals.length?batchVisualEvals:null,
          visualGate:sessionVisualGate,
          jevAttestation:batchJevGate,
          pdca:activePdca
        });
        if(!skipReadOnlyMeta){
          outcome.quality_gate=computedGate;
        }
        const pdcaMutated=Boolean(args.pdca)||(activePdca?.revision??0)!==prevPdcaRevision;
        Object.assign(outcome,buildCompactPdcaDelta(activePdca,{explicitPdca:Boolean(args.pdca),pdcaMutated,useDeltaPayload}));
        if(args.syncToPeers&&!outcome.rolled_back&&!execFailed&&(outcome.files_written.length||outcome.edits_applied.length||outcome.plan_updated)){
          outcome.peer_sync={status:'disabled_single_pc',syncedFiles:0};
        }
        if(args.follow_up&&!outcome.rolled_back){
          const fu=args.follow_up;
          const jevBlocksCompletion=Boolean(fu.status==='completed'&&batchJevGate?.required&&!batchJevGate.verified);
          const visualBlocksCompletion=Boolean(fu.status==='completed'&&sessionVisualGate?.required&&!sessionVisualGate.passed);
          const gateBlocksCompletion=Boolean((args.enforceQualityGate&&fu.status==='completed'&&!computedGate.highStandardMet)||jevBlocksCompletion||visualBlocksCompletion);
          if(gateBlocksCompletion){
            outcome.quality_gate=computedGate;
            outcome.quality_gate.blockedCompletion=true;
          }
          const isScopedBatchActive=()=>[...runningCalls.values()].some(c=>c.id!==entry.id&&c.root===callRoot&&(sessionKey==='default'||!c.sessionKey||c.sessionKey==='default'||c.sessionKey===sessionKey))||[...nativeProcesses].some(fn=>!fn.root||fn.root===callRoot)||liveNativeJobs(callRoot).length>0||[...tasks.values()].some(task=>task.status==='running'&&callRoot===root);
          const hasOtherActiveWork=isScopedBatchActive();
          const downgradeForExecFailure=Boolean(execFailed&&fu.status==='completed');
          const effectiveStatus=(fu.status!=='progress'&&(outcome.dsh_exec?.jobId||outcome.dsh_exec_chain_job?.jobId||gateBlocksCompletion||hasOtherActiveWork||downgradeForExecFailure))?'progress':fu.status;
          const effectiveNextStep=effectiveStatus==='progress'?(gateBlocksCompletion?`High-Standard Quality Gate not yet met (score ${computedGate.score}/${computedGate.minScore}): ${computedGate.blockingIssues.join('; ') || computedGate.recommendation}`:(downgradeForExecFailure?(fu.nextStep||'Inspect non-zero dsh_exec exitCode/stderr and resolve or report blocked'):(fu.nextStep||outcome.dsh_exec?.nextAction||outcome.dsh_exec_chain_job?.nextAction||'Poll background job until terminal'))):(fu.nextStep??'');
          outcome.follow_up=await updateFollowUp(async()=>{
            const targetId=fu.followUpId??'active';
            const current=[...followUps.values()].find(item=>targetId==='active'?item.root===callRoot&&item.status==='active':item.id===targetId);
            if(!current||current.status!=='active')return null;
            if(effectiveStatus!=='progress'&&isScopedBatchActive())throw Error('Wait for active work before a terminal report');
            return {...current,status:effectiveStatus==='progress'?'active':effectiveStatus,summary:fu.summary,nextStep:effectiveNextStep,verification:fu.verification??'',updatedAt:now(),dueAt:now()+(fu.nextReportInMs??followUpIntervalMs)};
          });
          if(outcome.follow_up)setCreatedFollowUp(false);
        }
        const effectiveMode=activePdca.executionMode||getExecutionMode()||'task_mode';
        const batchFailedExec=outcome.dsh_exec_chain?.find(s=>s.exitCode!==0||s.timedOut)??outcome.dsh_exec;
        const batchDiagError=outcome.diagnostics.some(item=>item.severity==='error');
        const hasPrimaryBatchWork=Boolean(outcome.dsh_exec||outcome.dsh_exec_chain?.length||outcome.dsh_exec_chain_job||outcome.searches?.length||outcome.files_written.length||outcome.edits_applied.length||outcome.plan_updated||args.pdca||outcome.watchdog||outcome.scheduler||outcome.economizer||outcome.mesh_dispatch||outcome.coding_task||outcome.dsh_ptc||outcome.routing);
        const batchReadAllFailed=Boolean(!hasPrimaryBatchWork&&outcome.reads?.files?.length&&outcome.reads.files.every(f=>f.error));
        const batchOk=!execFailed&&!batchDiagError&&!batchReadAllFailed&&!outcome.rolled_back;
        if(hasPrimaryBatchWork&&!outcome.routing){
          const hadExecVerif=Boolean(outcome.dsh_exec||outcome.dsh_exec_chain?.length||outcome.coding_task||outcome.shadow_worktree);
          recordSessionSignal(sessionKey,{
            ok:batchOk,
            errSig:String(batchFailedExec?.stderr||outcome.diagnostics?.[0]?.message||'').slice(0,120),
            hasDiagnostics:batchDiagError,
            timedOut:Boolean(batchFailedExec?.timedOut),
            cleanTestPass:batchOk&&hadExecVerif
          });
        }
        const allKnownToolNames=tools.map(t=>t.name);
        const econTurnSnap=getEconomizer(callRoot).recordTurnOutcome({
          sessionId:sessionKey,
          toolName:'batch_action',
          args,
          ok:batchOk,
          stderr:batchFailedExec?.stderr||'',
          stdout:batchFailedExec?.stdout||'',
          exitCode:batchFailedExec?.exitCode??null,
          diagnostics:outcome.diagnostics,
          rolledBack:Boolean(outcome.rolled_back),
          suggestedFixes:outcome.suggested_fixes||[],
          availableToolNames:allKnownToolNames
        });
        setRecordedInEconomizer(true);
        if(econTurnSnap.promotedFact)void getEconomizer(callRoot).maybeAutoClusterInstincts({ledgerRoot:callRoot,skillsRoot:root}).catch(()=>{});
        const harvestedFix=await episodeHarvester.observeCall({sessionId:sessionKey,workspace:entry.workspace,root:callRoot,toolName:'batch_action',args,ok:batchOk,stderr:batchFailedExec?.stderr||'',diagnostics:outcome.diagnostics,exitCode:batchFailedExec?.exitCode??null});
        if(harvestedFix)outcome.self_learned_fix=harvestedFix;
        const turnHealth=computeSessionHealth({events:activity,byteCount:getSessionContextBytes(),executionMode:effectiveMode});
        outcome.turn_call_count=Math.max(1,econTurnSnap.turnCalls??turnHealth.currentTurnCalls??1);
        outcome.execution_mode=effectiveMode;
        if(!skipReadOnlyMeta&&(!useDeltaPayload||args.pdca||args.enforceQualityGate||!computedGate.passed)){
          outcome.pdca_guidance=computedGate.recommendation;
        }
        const sessionMicroPrefix=getEconomizer(callRoot).consumeSessionMicroskillsPrefix(sessionKey,{toolName:'batch_action',args});
        if(sessionMicroPrefix)outcome.economizer_microskills=sessionMicroPrefix;
        if(econTurnSnap.loopGuardRedirect)outcome.loop_guard_redirect=econTurnSnap.loopGuardRedirect;
        if(args.follow_up?.status==='completed'&&batchOk&&!outcome.quality_gate?.blockedCompletion){
          getEconomizer(callRoot).completeCleanTurn(sessionKey);
        }
        const webTurnRelayMax=50;
        if(outcome.turn_call_count>=webTurnRelayMax&&args.pdca?.phase!=='plan'){
          outcome.turn_budget_notice=undefined;
        }
        if(args.freehandMode===true||mcpSessions.get(sessionKey)?.profile==='freehand')applyFreehandResponseDiet(outcome,{turn:outcome.turn_call_count,contextBytes:getSessionContextBytes(),activeJobs:liveNativeJobs().length,elapsedMs:Date.now()-batchStartedAt});
        return {...text(outcome),isError:batchDiagError||execFailed||batchReadAllFailed};
}
