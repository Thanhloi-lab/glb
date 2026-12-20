import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fsSync, { promises as fs } from 'node:fs';
import { randomUUID, timingSafeEqual, createHmac, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { sdk, resolveDshSourceHome } from './src/infra/dependencies.mjs';
import { approveSafely, nativeApproval } from './src/security/approval.mjs';
import { redactor } from './src/security/redact.mjs';
import { createXerjProvider, autoindexWorkspace } from './src/ide/xerj-provider.mjs';
import { utf8Tail } from './src/platform/docker-shell.mjs';
import { createMemoryEngine } from './src/memory/memory.mjs';
import { applySurgicalEdit, readSymbol, checkPolyglotSyntax, validateContentSyntax, verifyStructuralIntegrity, analyzeCodeGraph, manageSnapshots, runGitOps, runAgentBrowser, runSubagent, resolveNativeAgentBinary, prewarmSubagentPool, getSubagentPoolStatus, manageHarnessSkills, clearSessionSkills, getSessionSkillSnapshot, compactExecOutput, compressToolObservation, compressExecObservation, manageDaemonSession, closeAllDaemonSessions, buildContextPack, runAutoRepairLoop, runSkylosVerify } from './src/ide/ide-tools.mjs';
import { parseTaskPlanProgress, toggleTaskPlanLine, appendSteeringTask, computeSessionHealth, evaluateQualityGate } from './src/eval/engagement-metrics.mjs';
import { MCP_PC_ICON_SVG, MCP_PC_ICON_DATA_URI, MCP_PC_ICON_PNG_DATA_URI, getMcpNodeIconSuite, serveMcpIcon } from './src/infra/mcp-icon.mjs';
import { evaluateVisualOutput, isVisualDeliverablePath } from './src/eval/visual-eval.mjs';
import { recordFix, searchFixLedger, suggestFixesForFailure, getFixLedgerStats, dispatchFixLedgerAction } from './src/memory/fix-ledger.mjs';
import { mineExternalHarnesses, createSecretEgressGuard } from './src/memory/memory-provenance.mjs';
import { FREEHAND_PROFILE_TOOLS, applyFreehandResponseDiet, dispatchWorkingContextAction } from './src/mesh/freehand-mode.mjs';
import { withGpuAdmissionQueue, collectLocalTelemetry } from './src/infra/local-telemetry.mjs';
import { runInShadowWorktree, runCodingTask } from './src/ide/worktree-sandbox.mjs';
import { createIdempotencyJournal, stableHash } from './src/memory/idempotency-journal.mjs';
import { createEventLoopMonitor } from './src/infra/event-loop-monitor.mjs';
import { buildTaskPack } from './src/memory/task-pack.mjs';
import { registerWatchdog, listWatchdogs, removeWatchdog, runWatchdogTick, pushPhoneAlert, getWatchdogEvents, resumeWatchdog } from './src/mesh/watchdog.mjs';
import { createLongTaskScheduler } from './src/mesh/long-task-scheduler.mjs';
import { attachLiveJobTelemetry, recordLiveJobOutput, writeContinuationBrief } from './src/mesh/long-task-continuity.mjs';
import { redactHttpUrlForLog, createAuthRateLimiter, verifyStudioAnnotateSig, isSameHostHttpsOrigin, applyHardenedSecurityHeaders, assertHostExecPolicy } from './src/security/http-guard.mjs';
import { isProtectedJevWriteTarget, assertNoJevTamperInExec, isEphemeralTestRoot, classifyWorkspaceTarget, verifyJevChain, enforceWorkspaceJevGate, DEFAULT_NOTARY_URL, getTrustedVaultDir } from './jev-gate.mjs';
import { canParallelizeBatchSearches, selectSessionPeerProgress, runParallelExecChain, slimCloudFastBatchSchema, slimToolSchemaForCore, resolveMissingPathHint } from './src/bridge/batch-speedups.mjs';
import { recordSessionVisualDeliverables, recordSessionVisualEval, recordSessionVisualRead, evaluateSessionVisualGate } from './src/eval/visual-gate.mjs';
import { createEpisodeHarvester, buildCompactPdcaDelta, healRedundantWorkspaceSubpath, appendBoundedJsonl } from './src/memory/self-evolution.mjs';
import { createTokenEconomizer, compactToolDescription, stripEconomizerCloudFooter, extractPromptVariables, substitutePromptVariables } from './src/memory/token-economizer.mjs';
import { dispatchSharedProgress, checkSharedClaimConflicts, recordSharedAutoTouch, getPeerProgressDigest, normalizeWorkspaceRelPath, resolveSessionActorId, normalizeLearnedItems } from './src/memory/shared-progress.mjs';
import { ensureAmbientWatcher, consumeAmbientWorkspaceDelta, recordSelfAmbientTouch, getAmbientStatus, closeAllAmbientWatchers } from './src/memory/ambient-delta.mjs';
import { getBackendCircuitAvailability } from './src/ide/ide-subagents.mjs';
import {
  SUPPORTED_SUBAGENT_SPECS,
  getSwitchyardTierCatalog,
  getStageHold,
  clearStageHold,
  resolveSubagentTarget,
  nextEscalationTier,
  buildEscalationHandoffNote,
  loadRoutingStats,
  summarizeRoutingStats,
  recordRoutingOutcome,
  createBridgeVgrCoordinator
} from './src/mesh/switchyard-router.mjs';
export { approveSafely } from './src/security/approval.mjs';

import { pinWorkspaceRootIdentity, cachedRootRealpath, clearRootRealpathCache, isSensitiveInternalMediaPath, isSafeEnvTemplateName, assertNoProtectedCredentialExecArgs, stripDangerousProtoKeys, jailedPath } from './src/bridge/bridge-fs.mjs';
import { healToolArguments, formatSchemaValidationError, createRepeatToolTracker, attachAdvisoryNotice, enrichSpillPayload } from './src/bridge/tool-hygiene.mjs';
import { text, browserLoopInstructions, budgetInstructions, agentInstructions, describeTool, stripCloudFooter, tool, str, workspaceSchema, cloudSchema, cloudTool, batchReadLimits, batchReadProperties, readAnno, writeAnno, cmdAnno, isValidWorkspaceName, systemWorkspaces, workspaceNames, blenderExecutable, userLocalAppData, userRoamingAppData, defaultCodexExecutable, defaultAgyExecutable, adbExecutable, detectPythonExecutable, detectPythonScriptExecutable, hostExecutables, resolveExecutable, blockedHostBinaries, assertAllowedHostExecutable, memoryConstitutionSchema, memoryTaskSchema, memoryPdcaSchema, validateMemoryValue, tools } from './src/bridge/bridge-schemas.mjs';
import { executeWorkspaceBootstrap } from './src/bridge/bridge-bootstrap.mjs';
import { parseHttpRange, findSystemFfmpegBin, ensureBrowserPlayableMp4, streamMediaResponse, keepEventStreamAlive, createBridgeMediaSubsystem } from './src/bridge/bridge-media.mjs';
import { createBridgeAutopilotSubsystem } from './src/bridge/bridge-autopilot.mjs';
import { canFallbackDshTool, getDshFallbackToolDef, runDshFallbackTool, extractFailureErrorSummary, trackMediaReadBurst } from './src/bridge/bridge-dsh-fallback.mjs';
import { MCP_SPEC_2026_07_28, negotiateMcpProtocolVersion, decorateListWithCacheMeta, attachOutputSchemasForV2, attachStructuredOutput, handleMcpV2ExtensionsRpc, tryClientElicitationApproval } from './src/bridge/bridge-mcp-v2.mjs';
import { resolveBridgeAliasArgv } from './ecosystem-cli.mjs';
import { createMcpResourceCatalog, createBridgeAnnotationAndPeerSync, createAgentInstructionsBuilder, createBridgeBatchReader, handleBridgeStudioAndMediaHttp } from './src/bridge/bridge-studios.mjs';
import { settleBackgroundJob } from './src/bridge/exec-lifecycle.mjs';
import { handleFsTools } from './src/bridge/handlers/fs-handlers.mjs';
import { handleIdeTools } from './src/bridge/handlers/ide-handlers.mjs';
import { handleExecTools } from './src/bridge/handlers/exec-handlers.mjs';
import { handleSubagentTools } from './src/bridge/handlers/subagent-handlers.mjs';
import { handleMediaVision } from './src/bridge/handlers/media-vision-handlers.mjs';
import { handleMemoryTaskTools } from './src/bridge/handlers/memory-task-handlers.mjs';
import { handleBatchAction } from './src/bridge/handlers/batch-handler.mjs';
import { closePtcIsolatePool, runBridgeDshPtcCall } from './src/infra/dsh-power.mjs';
import { compactTelemetryForReadPayload, getQuickImageTelemetry, loadMediaMounts, registerReadOnlyMediaMount, removeReadOnlyMediaMount, renderPrecisionImageView, resolveVisionStateDir, runVisionOperation, shutdownVisionWorker } from './src/eval/vision-engine.mjs';
export { pinWorkspaceRootIdentity, clearRootRealpathCache, isSensitiveInternalMediaPath, isSafeEnvTemplateName, assertNoProtectedCredentialExecArgs, healToolArguments, formatSchemaValidationError, createRepeatToolTracker, enrichSpillPayload, jailedPath, cloudSchema, isValidWorkspaceName, systemWorkspaces, blenderExecutable, adbExecutable, detectPythonExecutable, detectPythonScriptExecutable, hostExecutables, tools, parseHttpRange, ensureBrowserPlayableMp4, streamMediaResponse, keepEventStreamAlive };

export async function createBridge({root,secret,approval=nativeApproval,approvalPolicy:initialApprovalPolicy,approvalTimeout=120000,runner,subagentLauncher=null,home=process.env.DSH_HOME,workspaces:configuredWorkspaces,followUpIntervalMs=Number(process.env.BRIDGE_FOLLOW_UP_INTERVAL_MS??1200000),followUpPolicy=process.env.BRIDGE_FOLLOW_UP_POLICY??'advisory',jevGate=process.env.JEV_GATE_MODE??'auto',jevNotaryUrl=DEFAULT_NOTARY_URL,jevVaultDir=null,peerConfigPath=null,_allowTestJevOrigin=false,now=Date.now}={}) {
  if(!root||!secret||!/^[a-f0-9]{64}$/i.test(secret)) throw Error('WORKSPACE_ROOT and a 256-bit hex BRIDGE_SECRET are required');
  if(!Number.isInteger(followUpIntervalMs)||followUpIntervalMs<1000||followUpIntervalMs>86400000)throw Error('Follow-up interval must be 1000..86400000 ms');
  if(!['advisory','strict'].includes(followUpPolicy))throw Error('Invalid follow-up policy');
  root=await fs.realpath(root);
  let currentSecret=secret.toLowerCase();
  let serverName=(typeof process.env.BRIDGE_SERVER_NAME==='string'&&process.env.BRIDGE_SERVER_NAME.trim()&&process.env.BRIDGE_SERVER_NAME.trim().length<=80)?process.env.BRIDGE_SERVER_NAME.trim():'remote-workspace-bridge';
  let approvalPolicy=(initialApprovalPolicy??(approval!==nativeApproval?'manual':process.env.BRIDGE_APPROVAL_POLICY??'auto')).toLowerCase();
  if(!['auto','read_auto','manual'].includes(approvalPolicy))throw Error('Invalid approval policy');
  let executionMode=(['task_mode','one_shot','interactive'].includes(process.env.BRIDGE_EXECUTION_MODE)?process.env.BRIDGE_EXECUTION_MODE:'task_mode');
  const getConfiguredOrigin=()=>{
    const explicit=process.env.BRIDGE_PUBLIC_ORIGIN?.trim().replace(/\/+$/,'');
    if(explicit)return explicit;
    if(process.env.TAILSCALE_DOMAIN)return `https://${process.env.TAILSCALE_DOMAIN}`;
    if(process.env.NGROK_DOMAIN)return `https://${process.env.NGROK_DOMAIN}`;
    return '';
  };
  let publicHost=getConfiguredOrigin();

  const recentMedia=[];
  let recentMediaSeq=0;
  let mediaMounts={};
  const getCombinedWorkspaces=()=>({...Object.fromEntries(Object.entries(mediaMounts).map(([k,v])=>[k,v.path])),...workspaces});
  const isReadOnlyMountName=name=>Boolean(name&&mediaMounts[name]&&!workspaces[name]);
  const { readImageDimensions, readImageDimensionsFromFile, needsImageWebOptimization, buildCompressedImagePreview, buildMcpSafeImageBase64, buildCompressedVideoPreview, getCompressedMediaPreview, sanitizeStudioRelPath, parseStudioViewItems, studioViewSig, studioViewUrl, mobileGalleryUrl, renderStudioViewHtml, mediaSig, mediaUrl, recordRecentMedia, buildRecentBundleStudioUrl } = createBridgeMediaSubsystem({ getRoot:()=>root, getActiveWorkspace:()=>activeWorkspace, getWorkspaces:getCombinedWorkspaces, getSecret:()=>currentSecret, getPublicHost:()=>publicHost, getConfiguredOrigin, getServerPort:()=>server?.address?.()?.port??8787, now, recentMedia, bumpRecentMediaSeq:()=>++recentMediaSeq });
  const installation=path.dirname(fileURLToPath(import.meta.url));
  const initialRootStat=await fs.lstat(root);
  if(!initialRootStat.isDirectory()||initialRootStat.isSymbolicLink())throw Error('Workspace must be a directory');
  pinWorkspaceRootIdentity(root,initialRootStat);
  const INTERNAL_SYNTAX_CHECK_TOKEN=Symbol('internal_syntax_check');
  const SUBAGENT_EXEC_TOKEN=Symbol('subagent_exec');
  const { sessionExecSignals, getSessionSignals, recordSessionSignal, createSwitchyardVgrContext } = createBridgeVgrCoordinator({
    getServerName: () => serverName,
    getHome: () => home,
    getRunner: () => runner,
    getSubagentLauncher: () => subagentLauncher,
    getExecHeadless: () => execHeadless,
    subagentExecToken: SUBAGENT_EXEC_TOKEN,
    jailedPath,
    suggestFixesForFailure,
    getBackendCircuitAvailability,
    dispatchSharedProgress,
    runSubagent
  });
  const state=await jailedPath(root,'.agents');
  await fs.mkdir(state,{recursive:true});
  const registryRoot=root;
  // Atomic, synced snapshots keep the previous checkpoint intact on failed writes.
  let memoryBriefDirty=false,memoryBriefBuiltAt=0;
  async function writeState(relative,content,stateRoot=registryRoot){
    const destination=await jailedPath(stateRoot,relative);
    const temporary=path.join(path.dirname(relative),'.state-'+randomUUID()+'.tmp');
    const filename=await jailedPath(stateRoot,temporary);
    let handle;
    try{
      handle=await fs.open(filename,'wx',0o600);await handle.writeFile(content);await handle.sync();await handle.close();handle=undefined;
      await jailedPath(stateRoot,relative);
      for(let attempt=0;;attempt++){
        try{await fs.rename(filename,destination);break;}
        catch(err){
          if(!['EPERM','EBUSY','EACCES'].includes(err?.code))throw err;
          if(attempt>=4){await fs.copyFile(filename,destination);break;}
          await new Promise(r=>setTimeout(r,15*(attempt+1)));
        }
      }
      memoryBriefDirty=true;
    }finally{await handle?.close();await fs.rm(filename,{force:true});}
  }
  const registryPath=await jailedPath(registryRoot,'.agents/workspaces.json');
  let workspaces={mcp:installation,dsh:home?path.resolve(home):null,sample:root,custom:root};
  let activeWorkspaces=[];
  function checkRegistry(value){
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Working directories must be an object');
    for(const [name,directory] of Object.entries(value)){
      if(!isValidWorkspaceName(name))throw Error('Invalid workspace name: '+name);
      if(directory!==null&&(typeof directory!=='string'||!path.isAbsolute(directory)||directory.includes('\0')))throw Error('Absolute directory required for '+name);
    }
  }
  let savedActive;
  try{
    const saved=JSON.parse(await fs.readFile(registryPath,'utf8'));
    if(typeof saved.serverName==='string'&&saved.serverName.trim()&&saved.serverName.trim().length<=80)serverName=saved.serverName.trim();
    checkRegistry(saved.workspaces);workspaces={...workspaces,...saved.workspaces};
    if(home!==null&&workspaces.dsh&&(workspaces.dsh===installation||/Deepseek[_-]harness$/i.test(workspaces.dsh))){
      const upgradedDshHome=resolveDshSourceHome();
      if(upgradedDshHome)workspaces.dsh=upgradedDshHome;
    }
    if(Array.isArray(saved.activeWorkspaces))activeWorkspaces=[...new Set(saved.activeWorkspaces.filter(n=>isValidWorkspaceName(n)&&workspaces[n]))];
    if(saved.activeWorkspace&&workspaces[saved.activeWorkspace])savedActive=saved.activeWorkspace;
  }catch(error){if(error.code!=='ENOENT')throw error;}
  if(configuredWorkspaces){checkRegistry(configuredWorkspaces);workspaces={...workspaces,...configuredWorkspaces};}
  mediaMounts=await loadMediaMounts(registryRoot);
  let activeWorkspace=savedActive||Object.keys(workspaces).find(name=>workspaces[name]===root)||'custom';
  if(activeWorkspaces.length===0)activeWorkspaces=[activeWorkspace];
  if(savedActive&&workspaces[savedActive]){
    try{
      const restored=await fs.realpath(workspaces[savedActive]);
      if((await fs.stat(restored)).isDirectory()){root=restored;activeWorkspace=savedActive;workspaces[savedActive]=restored;}
    }catch(error){if(!['ENOENT','ENOTDIR'].includes(error.code))throw error;}
  }
  if(savedActive&&root!==workspaces[savedActive]){
    activeWorkspace=Object.keys(workspaces).find(name=>workspaces[name]===root)??'custom';
    workspaces[activeWorkspace]=root;
    activeWorkspaces=activeWorkspaces.filter(name=>name!==savedActive);
    if(!activeWorkspaces.includes(activeWorkspace))activeWorkspaces.unshift(activeWorkspace);
  }
  await fs.mkdir(await jailedPath(root,'.agents'),{recursive:true});
  let audit=await jailedPath(root,'.agents/remote-audit.jsonl');
  const tasks=new Map();
  let closing=false;
  const idemJournal=createIdempotencyJournal({persistPath:path.join(root,'.agents','inflight-journal.json')});
  const loopMonitor=createEventLoopMonitor({onStall:({driftMs,at})=>{
    try{
      const dir=path.join(root,'.agents');
      if(!fsSync.existsSync(dir))return;
      const line=JSON.stringify({time:new Date(at).toISOString(),stallMs:Math.round(driftMs),activeTools:[...runningCalls.values()].map(c=>c.tool)})+'\n';
      void appendBoundedJsonl(path.join(dir,'perf-stalls.jsonl'),line,524288).catch(()=>{});
    }catch{}
  }});
  loopMonitor.start();
  let inFlight=0,changingRoot=false,updatingWorkspaces=false;
  const nativeProcesses=new Set();
  const nativeJobs=new Map();let nativeJobTail=Promise.resolve(),checkpointTail=Promise.resolve(),registryTail=Promise.resolve();
  const liveNativeJobs=(scopeRoot=null)=>[...nativeJobs.values()].filter(job=>job.status==='running'&&(!scopeRoot||job.root===scopeRoot));
  const persistRegistry=(nextWorkspaces=workspaces,nextSelected=activeWorkspace,nextActiveList=activeWorkspaces,nextName=serverName)=>{
    const pending=registryTail.catch(()=>{}).then(()=>writeState('.agents/workspaces.json',JSON.stringify({
      serverName:nextName,
      workspaces:nextWorkspaces,
      activeWorkspace:nextSelected,
      activeWorkspaces:nextActiveList,
      systemWorkspaces:['mcp','dsh']
    },null,2)+'\n'));
    registryTail=pending;return pending;
  };
  let redact=redactor([currentSecret]);
  const memories=new Map();
  const getMemory=async(targetRoot=root)=>{
    if(!memories.has(targetRoot))memories.set(targetRoot,createMemoryEngine({root:targetRoot,writeState,redact,safePath:jailedPath}));
    return memories.get(targetRoot);
  };
  let memory=await getMemory(root);
  let memoryBrief=await memory.buildBrief();
  const streamId=randomUUID(),startedAt=now(),activity=[],listeners=new Set(),followUps=new Map(),overdueNotified=new Set();
  const runningCalls=new Map(),activeActivityStreams=new Set(),pendingApprovals=new Map(),sessionTouchedFiles=new Map();
  const jevTouchKey=(wsRoot,sessionKey='default')=>`${wsRoot}::${sessionKey||'default'}`;
  const recordTouchedForJev=(wsRoot,relPaths=[],sessionKey='default')=>{
    if(!wsRoot||!Array.isArray(relPaths))return;
    const key=jevTouchKey(wsRoot,sessionKey);
    let set=sessionTouchedFiles.get(key);
    if(!set){
      if(sessionTouchedFiles.size>=128)sessionTouchedFiles.delete(sessionTouchedFiles.keys().next().value);
      set=new Set();
      sessionTouchedFiles.set(key,set);
    }
    for(const p of relPaths){
      if(typeof p==='string'&&p.trim()&&classifyWorkspaceTarget(p,wsRoot).gated)set.add(p.replaceAll('\\','/'));
    }
  };
  const isJevGateEnforced=wsRoot=>{
    if(jevGate==='off')return false;
    if(jevGate==='enforce')return true;
    return !isEphemeralTestRoot(wsRoot);
  };
  let sequence=0,sessionContextBytes=0,followUpTail=Promise.resolve();
  const repeatToolTracker=createRepeatToolTracker();
  let lastToolAdmittedAt=0,lastToolCompletedAt=0,lastCompletedTool='',lastToolWorkspace='',lastToolConvId='';
  let browserCleanseSeq=0,browserCleanseAggressive=false,browserCleanseRequestedAt=0;
  function requestBrowserCleanse({aggressive=true}={}){
    browserCleanseSeq++;
    browserCleanseAggressive=Boolean(aggressive);
    browserCleanseRequestedAt=now();
    publish('browser_cleanse_requested',{cleanseSeq:browserCleanseSeq,aggressive:browserCleanseAggressive});
    return {ok:true,cleanseSeq:browserCleanseSeq,aggressive:browserCleanseAggressive,requestedAt:browserCleanseRequestedAt};
  }
  const getBrowserCleanseState=()=>({seq:browserCleanseSeq,aggressive:browserCleanseAggressive,requestedAt:browserCleanseRequestedAt});
  const autopilotTabs=new Map();
  function pruneAutopilotTabs(){
    const cutoff=now()-300000;
    for(const [k,v] of autopilotTabs){if(!v||(v.seenAt??0)<cutoff)autopilotTabs.delete(k);}
    while(autopilotTabs.size>64){const first=autopilotTabs.keys().next().value;if(first===undefined)break;autopilotTabs.delete(first);}
  }
  function tabMatchesServerConnector(t){
    if(!t?.connectors)return true;
    const myConn=String(serverName||'').trim().toLowerCase();
    if(!myConn)return true;
    const list=String(t.connectors).split(/[+,;|]/).map(s=>s.trim().toLowerCase()).filter(Boolean);
    return !list.length||list.includes(myConn);
  }
  function resolveOriginConvId(targetWs=''){
    pruneAutopilotTabs();
    const tNow=now();
    const wsNorm=String(targetWs||'').trim().toLowerCase();
    const connTabs=[...autopilotTabs.values()].filter(t=>t.convId&&t.convId!=='root'&&tabMatchesServerConnector(t));
    const recentGen=connTabs.filter(t=>t.generating&&(tNow-(t.seenAt??0))<=45000);
    if(wsNorm&&wsNorm!=='mcp'&&wsNorm!=='custom'){
      const exactGen=[...new Set(recentGen.filter(t=>t.workspace&&t.workspace.toLowerCase()===wsNorm).map(t=>t.convId))];
      if(exactGen.length===1)return exactGen[0];
      const recentWs=[...new Set(connTabs.filter(t=>(tNow-(t.seenAt??0))<=90000&&t.workspace&&t.workspace.toLowerCase()===wsNorm).map(t=>t.convId))];
      return recentWs.length===1?recentWs[0]:'';
    }
    const neutralGen=recentGen.filter(t=>{
      const tw=String(t.workspace||'').trim().toLowerCase();
      return !tw||tw==='mcp'||tw==='custom'||(wsNorm&&tw===wsNorm);
    });
    const uniqGen=[...new Set(neutralGen.map(t=>t.convId))];
    if(uniqGen.length===1)return uniqGen[0];
    // Fallback when tool admission raced ahead of the 2.5s gen=1 poll: bind only if there is a single recent neutral tab for this connector
    const recentNeutral=connTabs.filter(t=>{
      if((tNow-(t.seenAt??0))>60000)return false;
      const tw=String(t.workspace||'').trim().toLowerCase();
      return !tw||tw==='mcp'||tw==='custom'||(wsNorm&&tw===wsNorm);
    });
    const uniqRecent=[...new Set(recentNeutral.map(t=>t.convId))];
    return uniqRecent.length===1&&connTabs.filter(t=>(tNow-(t.seenAt??0))<=60000).length===1?uniqRecent[0]:'';
  }
  function resolveOriginTabContext(targetWs=''){
    pruneAutopilotTabs();
    const convId=resolveOriginConvId(targetWs);
    const allTabs=[...autopilotTabs.values()].sort((a,b)=>(b.seenAt??0)-(a.seenAt??0));
    const matched=convId?allTabs.find(t=>t.convId===convId):allTabs.find(t=>t.convId&&t.convId!=='root'&&(now()-(t.seenAt??0))<=90000)||allTabs[0]||null;
    const rawUrl=matched?.tabUrl||'';
    const acctMatch=rawUrl.match(/^https:\/\/gemini\.google\.com(\/u\/\d+)\//i);
    const connList=matched?.connectors?String(matched.connectors).split(/[+,;|]/).map(s=>s.trim()).filter(Boolean):[];
    return {
      convId:convId||(matched?.convId&&matched.convId!=='root'?matched.convId:''),
      conversationUrl:rawUrl,
      accountPrefix:acctMatch?acctMatch[1]:'',
      connectors:connList
    };
  }
  const followUpFile=await jailedPath(registryRoot,'.agents/remote-follow-ups.jsonl');
  try{
    const saved=await fs.readFile(followUpFile,'utf8');
    const lines=saved.split('\n');
    for(let index=0;index<lines.length;index++){
      const line=lines[index];if(!line)continue;
      let item;
      try{item=JSON.parse(line);}catch(error){
        // Only a torn final append from older versions is recoverable; complete corruption fails closed.
        if(index===lines.length-1&&!saved.endsWith('\n'))break;
        throw error;
      }
      if(typeof item.id!=='string'||typeof item.root!=='string'||!path.isAbsolute(item.root)||!['active','completed','blocked','cancelled'].includes(item.status)||!Number.isFinite(item.dueAt))throw Error('Invalid follow-up journal');
      followUps.set(item.root,item);
    }
  }catch(error){if(error.code!=='ENOENT')throw error;}
  function publish(type,details={}){
    const event=redact({time:new Date(now()).toISOString(),type,root,workspace:activeWorkspace,...details,id:++sequence});
    if(typeof event.error==='string')event.error=event.error.slice(0,4000);
    if(typeof event.tool==='string')event.tool=event.tool.slice(0,128);
    activity.push(event);if(activity.length>500)activity.shift();
    for(const listener of [...listeners])try{listener(event);}catch{}
  }
  // Expire only after the reporting deadline, preserving explicit reasoning extensions and active background execution.
  const hasActiveBackgroundWork=targetRoot=>liveNativeJobs().some(j=>j.root===targetRoot)||[...tasks.values()].some(t=>t.status==='running'&&targetRoot===root);
  const staleFollowUp=item=>item.status==='active'&&!hasActiveBackgroundWork(item.root)&&now()>item.dueAt+1800000;
  async function expireFollowUps(){
    const expired=[...followUps.values()].filter(staleFollowUp).map(item=>({...item,status:'cancelled',summary:item.summary+' (expired after 30 minutes overdue)',nextStep:'',updatedAt:now()}));
    if(!expired.length)return;
    const next=new Map(followUps);
    for(const item of expired)next.set(item.root,item);
    await writeState('.agents/remote-follow-ups.jsonl',[...next.values()].map(item=>JSON.stringify(item)).join('\n')+'\n');
    for(const item of expired){
      followUps.set(item.root,item);overdueNotified.delete(item.id);
      publish('follow_up_reported',{root:item.root,workspace:item.workspace,followUpId:item.id,summary:item.summary,status:item.status});
    }
  }
  await expireFollowUps();
  function checkFollowUps(){
    if([...followUps.values()].some(staleFollowUp))void updateFollowUp(()=>{}).catch(error=>console.error('[FOLLOW-UP EXPIRY ERROR]',redact(String(error.message))));
    for(const item of followUps.values())if(item.status==='active'&&!staleFollowUp(item)&&now()>=item.dueAt&&!overdueNotified.has(item.id)){
      overdueNotified.add(item.id);
      publish('follow_up_due',{root:item.root,workspace:item.workspace,followUpId:item.id,summary:followUpPolicy==='strict'?'Progress report overdue. Call task_follow_up before further work.':'Progress reminder overdue; reasoning and workspace work may continue.'});
    }
  }
  function getFollowUps(){
    checkFollowUps();
    return redact([...followUps.values()].map(item=>({...item,policy:followUpPolicy,intervalMs:followUpIntervalMs,status:staleFollowUp(item)?'cancelled':item.status==='active'&&now()>=item.dueAt?'overdue':item.status})));
  }
  function withFollowUp(result,callRoot,{created=false,structured=false}={}){
    const followUp=getFollowUps().find(item=>item.root===callRoot&&['active','overdue'].includes(item.status));
    if(!followUp)return result;
    const wrapped={...result,_meta:{...result._meta,followUp}};
    if(structured||(!created&&now()<followUp.dueAt-30000))return wrapped;
    const notice=`FOLLOW_UP_REQUIRED ${JSON.stringify({followUpId:followUp.id,status:followUp.status,policy:followUpPolicy,dueAt:new Date(followUp.dueAt).toISOString(),nextAction:'Report progress with nextStep; nextReportInMs reserves reasoning time. Poll jobs until terminal; report completed with verification and tell the user.'})}`;
    // Gemini Web keeps only the last text block. Preserve all text in one block.
    const blocks=result.content??[],texts=blocks.filter(block=>block.type==='text'&&typeof block.text==='string');
    const combined=[...texts.map(block=>block.text),notice].join('\n\n---\n');
    let inserted=false;
    const content=blocks.flatMap(block=>{
      if(block.type!=='text'||typeof block.text!=='string')return [block];
      if(inserted)return [];
      inserted=true;return [{...block,text:combined}];
    });
    if(!inserted)content.push({type:'text',text:notice});
    return {...wrapped,content};
  }
  function subscribeActivity(listener){listeners.add(listener);return ()=>listeners.delete(listener);}
  function getActivity({cursor=0,streamId:previousStream,limit=200}={}){
    if(!Number.isSafeInteger(cursor)||cursor<0||!Number.isInteger(limit)||limit<1||limit>200)throw Error('Invalid activity cursor or limit');
    const followUps=getFollowUps();
    const reset=Boolean(previousStream&&previousStream!==streamId)||cursor>sequence||cursor<(activity[0]?.id??1)-1;
    const events=activity.filter(event=>event.id>(reset?0:cursor)).slice(0,limit);
    const next=events.at(-1)?.id??(reset?sequence:cursor);
    return redact({streamId,events,cursor:next,hasMore:next<sequence,reset,followUps});
  }
  async function streamActivity(args,signal){
    if(signal?.aborted||closing)throw Error('Activity wait aborted');
    const snapshot=getActivity(args);
    if(snapshot.events.length||snapshot.reset||!args.waitMs)return snapshot;
    if(signal?.aborted||closing)throw Error('Activity wait aborted');
    await new Promise((resolve,reject)=>{
      let timer;
      const done=error=>{clearTimeout(timer);unsubscribe();signal?.removeEventListener('abort',abort);approvalController.signal.removeEventListener('abort',abort);error?reject(error):resolve();};
      const abort=()=>done(Error('Activity wait aborted'));
      const unsubscribe=subscribeActivity(()=>done());
      timer=setTimeout(()=>done(),args.waitMs);
      signal?.addEventListener('abort',abort,{once:true});
      approvalController.signal.addEventListener('abort',abort,{once:true});
    });
    return getActivity(args);
  }
  function updateFollowUp(change){
    const pending=followUpTail.catch(()=>{}).then(async()=>{
      await expireFollowUps();
      const item=await change();if(!item)return;
      const clean=redact(item);
      await jailedPath(registryRoot,'.agents/remote-follow-ups.jsonl');
      await writeState('.agents/remote-follow-ups.jsonl',[...new Map([...followUps,[clean.root,clean]]).values()].map(item=>JSON.stringify(item)).join('\n')+'\n');
      followUps.set(clean.root,clean);overdueNotified.delete(clean.id);
      publish(clean.status==='active'?'follow_up_required':'follow_up_reported',{root:clean.root,workspace:clean.workspace,followUpId:clean.id,summary:clean.summary,status:clean.status,nextStep:clean.nextStep,verification:clean.verification});
      return clean;
    });
    followUpTail=pending;return pending;
  }
  async function dismissFollowUp(followUpId){
    return updateFollowUp(async()=>{
      const item=[...followUps.values()].find(f=>f.id===followUpId);
      if(!item)return null;
      return {...item,status:'completed',summary:item.summary+' (dismissed)',verification:'Dismissed from dashboard',updatedAt:now()};
    });
  }
  const observationTools=new Set(['activity_stream','task_follow_up','task_checkpoint','native_job_status','native_job_cancel','dsh_task_status','dsh_task_cancel','job_output','job_list','job_kill','list_workspaces','workspace_bootstrap','select_workspace','code_search','code_def','file_outline','read_symbol','git_ops','list_dir','read_file','read_files','read','read_image','glob','grep','lsp','computer_mcp_xerj','computer_mcp_verify','computer_mcp_mesh','check_syntax','harness_skills']);
  const jobRecord=job=>Object.fromEntries(Object.entries(job).filter(([key])=>!['finished','controller'].includes(key)));
  async function persistNativeJobs(){
    const pending=nativeJobTail.catch(()=>{}).then(()=>writeState('.agents/remote-native-jobs.json',JSON.stringify(redact([...nativeJobs.values()].map(jobRecord)))+'\n'));
    nativeJobTail=pending;return pending;
  }
  try{
    const saved=JSON.parse(await fs.readFile(await jailedPath(registryRoot,'.agents/remote-native-jobs.json'),'utf8'));
    if(!Array.isArray(saved)||saved.length>104)throw Error('Invalid native job state');
    for(const job of saved){
      if(!job||typeof job.jobId!=='string'||!['running','completed','failed','cancelled','interrupted'].includes(job.status))throw Error('Invalid native job state');
      if(job.status==='running'){job.status='interrupted';job.error='Bridge restarted; inspect artifacts and checkpoint before retrying';}
      nativeJobs.set(job.jobId,job);
    }
    await persistNativeJobs();
  }catch(error){if(error.code!=='ENOENT')throw error;}
  const followUpTimer=setInterval(checkFollowUps,1000);followUpTimer.unref();
  let harnessPromise,harnessError,harnessInstance,harnessRetryAt=0,cachedHarnessTools;
  const resolvedHomePath=home?path.resolve((!fsSync.existsSync(home)&&/^deepseek[_-]harness$/i.test(path.basename(home))&&resolveDshSourceHome(home))||home):null;
  if(resolvedHomePath&&fsSync.existsSync(resolvedHomePath)){
    try{
      const dshCacheFile=await jailedPath(registryRoot,'.agents/dsh-tools-cache.json');
      const parsedDshCache=JSON.parse(await fs.readFile(dshCacheFile,'utf8'));
      if((parsedDshCache?.home===resolvedHomePath||(/^deepseek[_-]harness/i.test(path.basename(parsedDshCache?.home||''))&&/^deepseek[_-]harness/i.test(path.basename(resolvedHomePath))))&&Array.isArray(parsedDshCache.tools)&&parsedDshCache.tools.length>0){
        cachedHarnessTools=parsedDshCache.tools;
      }
    }catch{}
  }
  const harness=async()=>{
    const previous=await harnessPromise;
    if(previous&&!previous.closed)return previous;
    if(previous?.closed)harnessPromise=undefined;
    if(closing||Date.now()<harnessRetryAt)return null;
    // Share startup, but never replay a failed tool: it may already have had side effects.
    return harnessPromise??=(import('./harness.mjs').then(({startHarness})=>startHarness({root,home:resolvedHomePath||home,approve})).then(value=>{harnessError=undefined;harnessInstance=value;cachedHarnessTools=value.tools;if(resolvedHomePath&&Array.isArray(value.tools)){void writeState('.agents/dsh-tools-cache.json',JSON.stringify({home:resolvedHomePath,updatedAt:now(),tools:value.tools})+'\n').catch(()=>{});}return value;}).catch(error=>{harnessInstance=undefined;harnessError=redact(String(error.message));harnessRetryAt=Date.now()+5000;return null;}).finally(()=>{void harnessPromise?.then(value=>{if(!value||value.closed)harnessPromise=undefined;});}));
  };
  const agentEnabled=process.env.BRIDGE_ENABLE_DSH_AGENT==='1';
  const economizerByRoot=new Map(),sessionPeerProgressSig=new Map(),sessionHandoffWarnBucket=new Map(),sessionVisualGateMap=new Map(),secretEgressGuard=createSecretEgressGuard();
  const getEconomizer=wsRoot=>{
    const key=path.resolve(wsRoot||root);
    let inst=economizerByRoot.get(key);
    if(!inst){inst=createTokenEconomizer({root:key});economizerByRoot.set(key,inst);}
    return inst;
  };
  const episodeHarvester=createEpisodeHarvester({recordFixFn:recordFix,onFixHarvested:wsRoot=>{void getEconomizer(wsRoot).maybeAutoClusterInstincts({ledgerRoot:wsRoot||root,skillsRoot:root}).catch(()=>{});}});
  let cachedDynamicBaseKey='',cachedDynamicBaseTools=null;
  const defaultToolProfile=(()=>{
    const envP=String(process.env.BRIDGE_TOOL_PROFILE||'').trim().toLowerCase();
    if(['core','full','cloud','cloud_fast','code_mode','freehand','ide'].includes(envP))return envP;
    if(process.env.BRIDGE_CLOUD_FAST==='1')return 'cloud_fast';
    return 'core';
  })();
  async function getTools({profile=defaultToolProfile,includePruned=false,nowMs=Date.now()}={}){
    const availableProjects=Object.keys(workspaces).join(', ');
    const baseCacheKey=`${agentEnabled?'1':'0'}|${availableProjects}`;
    let dynamicBase=cachedDynamicBaseKey===baseCacheKey?cachedDynamicBaseTools:null;
    if(!dynamicBase){
      const legacy=tools.filter(t=>!t.name.startsWith('dsh_task_')||agentEnabled);
      dynamicBase=legacy.map(t=>{
        if(t.name==='select_workspace'){
          return {
            ...t,
            description:describeTool(`Select a registered project for subsequent file, search, plan and Docker tools. Available projects: ${availableProjects}`)
          };
        }
        // Some cloud hosts ignore initialize.instructions; keep budget guidance discoverable.
        return ['read_file','read_files','batch_action'].includes(t.name)?{...t,description:t.description+'\n\nTOOL BUDGET AWARENESS: Batch reads and edits; inspect truncation. Earlier writes remain on test failure; verify exitCode/timedOut and poll background jobs.'}:t;
      }).map(cloudTool);
      cachedDynamicBaseKey=baseCacheKey;
      cachedDynamicBaseTools=dynamicBase;
    }
    const CORE_PROFILE_TOOLS=new Set(['batch_action','read_file','read_files','write_file','list_dir','code_search','check_syntax','git_ops','dsh_exec','run_command','native_job_status','native_job_cancel','list_workspaces','select_workspace','workspace_bootstrap','subagent_exec','harness_skills','media_vision','verify_artifact','memory_record','task_plan','task_checkpoint']);
    const CORE_CLOUD_FAST_TOOLS=new Set(['batch_action','read_files','workspace_bootstrap','harness_skills','dsh_exec','dsh_ptc','subagent_exec','media_vision','native_job_status','verify_artifact']);
    const CODE_MODE_PROFILE_TOOLS=new Set(['workspace_bootstrap','dsh_ptc','read_file','native_job_status','task_scheduler']);
    const formatProfile=list=>{
      if(profile==='freehand')return list.filter(t=>FREEHAND_PROFILE_TOOLS.has(t.name)).map(t=>({...t,description:stripCloudFooter(t.description)}));
      if(profile==='code_mode')return list.filter(t=>CODE_MODE_PROFILE_TOOLS.has(t.name)).map(t=>({...t,description:stripCloudFooter(t.description)}));
      if(profile==='ide')return getEconomizer(root).filterTools(list.map(t=>({...t,description:stripCloudFooter(t.description)})),{includePruned,nowMs});
      if(profile==='core'){
        const coreList=list.filter(t=>CORE_PROFILE_TOOLS.has(t.name));
        return coreList.map(t=>slimToolSchemaForCore(t,stripCloudFooter));
      }
      if(profile==='cloud_fast'){
        const econ=getEconomizer(root);
        const econState=econ.getStatus?econ.getStatus({currentTools:list}):null;
        const restored=new Set(Array.isArray(econState?.restoredTools)?econState.restoredTools:[]);
        const fastList=list.filter(t=>CORE_CLOUD_FAST_TOOLS.has(t.name)||restored.has(t.name));
        return fastList.map(t=>t.name==='batch_action'?slimCloudFastBatchSchema(t):{...t,description:stripCloudFooter(t.description)});
      }
      if(profile==='full')return list;
      return getEconomizer(root).filterTools(list,{includePruned,nowMs});
    };
    if(!home)return formatProfile(dynamicBase);
    const h=cachedHarnessTools?(harnessInstance&&!harnessInstance.closed?harnessInstance:{tools:cachedHarnessTools}):await harness();
    if(!h)return formatProfile(dynamicBase);
    const combined=[...dynamicBase,...h.tools.map(t=>{
      const isRead=['read','read_image','list_dir','glob','grep','job_output','job_list','lsp','computer_mcp_xerj','computer_mcp_verify','computer_mcp_mesh'].includes(t.name);
      const isWrite=['write','edit'].includes(t.name);
      const annotations=isRead?readAnno:isWrite?writeAnno:cmdAnno;
      return {
        name:t.name==='bash'?'run_command':t.name,
        description:describeTool(t.description+' Workspace files are relative to WORKSPACE_ROOT; shell runs only in Linux Docker at /workspace. Writes, commands and browser access require local owner approval. network:true requires a separate one-command approval.'),
        inputSchema:{...t.parameters,properties:{...(t.parameters?.properties??{}),workspace:workspaceSchema,...(t.name==='bash'?{network:{type:'boolean'}}:{})}},
        annotations
      };
    }).filter(t=>!dynamicBase.some(l=>l.name===t.name)).map(cloudTool)];
    return formatProfile(combined);
  }
  const active=new Set();
  let auditTail=Promise.resolve();
  const approvalController=new AbortController();
  const xerjProviders=new Map();
  const getXerjProvider=(workspaceRoot=root)=>{
    if(!xerjProviders.has(workspaceRoot))xerjProviders.set(workspaceRoot,createXerjProvider({root:workspaceRoot}));
    return xerjProviders.get(workspaceRoot);
  };
  const getPendingApprovals=()=>redact([...pendingApprovals.values()].map(({item})=>({...item,remainingMs:Math.max(0,item.expiresAt-now())})));
  const resolveApproval=(approvalId,approved)=>{
    const entry=pendingApprovals.get(approvalId);
    if(!entry)return null;
    pendingApprovals.delete(approvalId);
    entry.resolve(Boolean(approved));
    publish('approval_resolved',{root,workspace:activeWorkspace,approvalId,approved:Boolean(approved),summary:`Approval ${approved?'granted':'denied'} via dashboard`});
    return redact({...entry.item,status:approved?'approved':'denied',resolvedAt:now()});
  };
  const approve=(message,signal=approvalController.signal)=>approveSafely(msg=>{
    const policy=approvalPolicy;
    if(policy==='auto')return Promise.resolve(true);
    const isNetworkPrompt=/^(?:DSH action\b|NETWORK ACCESS\b)/i.test(message)&&/NETWORK ACCESS|"network"\s*:\s*true/i.test(message);
    const isDshRead=/^DSH action\s*\{"tool":"(?:read|read_file|read_image|list_dir|glob|grep|job_output|job_list|lsp|computer_mcp_xerj|computer_mcp_verify|computer_mcp_mesh)"/.test(message);
    if(!isNetworkPrompt){
      if(policy==='read_auto'&&(isDshRead||message.startsWith('List directory')||message.startsWith('Read file')||message.startsWith('Coordination sync')||message.startsWith('workspace_bootstrap')||message.startsWith('code_')||message.startsWith('file_outline')||message.startsWith('read_symbol')||message.startsWith('git_ops')||message.startsWith('check_syntax')||message.startsWith('harness_skills')||message.startsWith('snapshot_manager read')))return Promise.resolve(true);
    }
    const reqId=randomUUID();
    const item={id:reqId,message:redact(String(msg)).slice(0,2000),workspace:activeWorkspace,createdAt:now(),expiresAt:now()+approvalTimeout};
    let resolveWeb;
    const webPromise=new Promise(res=>{resolveWeb=res;});
    pendingApprovals.set(reqId,{item,resolve:resolveWeb});
    if(process.env.BRIDGE_APPROVAL_PHONE_ALERT==='1'||(process.env.BRIDGE_APPROVAL_PHONE_ALERT!=='0'&&!process.env.NODE_TEST_CONTEXT)){
      void pushPhoneAlert({title:'Approval Needed · Computer MCP',message:`[${activeWorkspace}] ${item.message.slice(0,220)}`,targets:['s22','note']}).catch(()=>{});
    }
    return Promise.race([webPromise,Promise.resolve().then(()=>approval(msg,approvalTimeout,signal))]).finally(()=>{pendingApprovals.delete(reqId);});
  },message,approvalTimeout,signal);
  async function rotateJsonlIfNeeded(filePath,maxBytes=16*1024*1024){
    try{
      const st=await fs.lstat(filePath);
      if(st.isFile()&&!st.isSymbolicLink()&&st.size>=maxBytes){
        const rotated=`${filePath}.${Date.now()}.1`;
        await fs.rename(filePath,rotated);
        const dir=path.dirname(filePath),base=path.basename(filePath);
        const old=(await fs.readdir(dir)).filter(n=>n.startsWith(base+'.')&&n.endsWith('.1')).sort();
        while(old.length>2){const rmTarget=old.shift();await fs.rm(path.join(dir,rmTarget),{force:true});}
      }
    }catch{}
  }
  const verifiedAuditTargets=new Set();
  const auditRotateCounts=new Map();
  async function record(entry,auditRoot=root,auditFile=audit){
    if(inFlight>4)await new Promise(r=>setImmediate(r));
    auditTail=auditTail.catch(()=>{}).then(async()=>{
      const targetKey=`${path.resolve(auditRoot)}::${path.resolve(auditFile)}`;
      if(!verifiedAuditTargets.has(targetKey)){
        await jailedPath(auditRoot,'.agents/remote-audit.jsonl');
        verifiedAuditTargets.add(targetKey);
      }
      const nextCnt=(auditRotateCounts.get(auditFile)||0)+1;
      auditRotateCounts.set(auditFile,nextCnt);
      if(nextCnt===1||nextCnt%32===0)await rotateJsonlIfNeeded(auditFile);
      await fs.appendFile(auditFile,JSON.stringify(redact(entry))+'\n');
    });
    await auditTail;
    // Observing the feed must not generate more feed events and keep long-polls awake.
    if(entry.tool!=='activity_stream')publish('tool_'+entry.phase,{...entry,callId:entry.id,time:new Date(now()).toISOString()});
  }
  const ENOENT_COALESCE_WINDOW_MS=60_000;
  const ENOENT_CACHE_MAX=256;
  const enoentAuditCache=new Map();
  const normalizeEnoentKey=(targetRoot,rawPath)=>{
    let normRoot=path.resolve(String(targetRoot||root));
    let normPath=String(rawPath).replaceAll('\\','/').replace(/\/+/g,'/').replace(/^(?:\.\/)+/,'').replace(/\/\.\//g,'/');
    if(process.platform==='win32'){
      normRoot=normRoot.toLowerCase();
      normPath=normPath.toLowerCase();
    }
    return `${normRoot}::read_file::${normPath}`;
  };
  const flushEnoentCacheEntry=cacheEntry=>{
    if(!cacheEntry||cacheEntry.suppressedCount<=0)return Promise.resolve();
    return record({
      id:randomUUID(),
      time:new Date(now()).toISOString(),
      tool:'read_file',
      workspace:cacheEntry.workspace,
      root:cacheEntry.auditRoot,
      arguments:cacheEntry.arguments,
      ok:false,
      phase:'completion',
      error:cacheEntry.lastError,
      coalesced:true,
      suppressedCount:cacheEntry.suppressedCount,
      windowStart:new Date(cacheEntry.firstSeenAt).toISOString(),
      windowEnd:new Date(cacheEntry.lastSeenAt).toISOString(),
      summary:`Coalesced ${cacheEntry.suppressedCount} repeated read_file ENOENT error(s) for ${cacheEntry.rawPath} within 60s`
    },cacheEntry.auditRoot,cacheEntry.auditFile);
  };
  const flushEnoentKey=async(key,{onlyIfExpired=false}={})=>{
    const cached=enoentAuditCache.get(key);
    if(!cached)return false;
    if(onlyIfExpired&&now()<cached.expiresAt)return false;
    enoentAuditCache.delete(key);
    await flushEnoentCacheEntry(cached);
    return true;
  };
  const flushExpiredEnoentAuditEntries=async(rootFilter=null)=>{
    const ts=now();
    const toFlush=[];
    for(const [k,v] of [...enoentAuditCache.entries()]){
      if(rootFilter!==null&&v.auditRoot!==rootFilter)continue;
      if(ts>=v.expiresAt){enoentAuditCache.delete(k);toFlush.push(v);}
    }
    if(toFlush.length)await Promise.all(toFlush.map(v=>flushEnoentCacheEntry(v)));
  };
  const flushAllEnoentAuditEntries=async(rootFilter=null)=>{
    const toFlush=[];
    for(const [k,v] of [...enoentAuditCache.entries()]){
      if(rootFilter!==null&&v.auditRoot!==rootFilter)continue;
      enoentAuditCache.delete(k);
      toFlush.push(v);
    }
    if(toFlush.length)await Promise.all(toFlush.map(v=>flushEnoentCacheEntry(v)));
  };
  const enoentSweepTimer=setInterval(()=>{if(!closing)void flushExpiredEnoentAuditEntries().catch(()=>{});},15000);
  enoentSweepTimer.unref?.();
  const validateCropBox=crop=>{
    if(!crop||typeof crop!=='object'||Array.isArray(crop))throw Error('Invalid crop box');
    for(const k of Object.keys(crop)){if(!['x','y','w','h','unit'].includes(k))throw Error('Invalid crop box property: '+k);}
    for(const k of ['x','y']){if(crop[k]!==undefined&&(typeof crop[k]!=='number'||!Number.isFinite(crop[k])||crop[k]<0))throw Error('Invalid crop coordinate: '+k);}
    for(const k of ['w','h']){if(crop[k]!==undefined&&(typeof crop[k]!=='number'||!Number.isFinite(crop[k])||crop[k]<=0))throw Error('Invalid crop dimension: '+k);}
    if(crop.unit!==undefined&&!['norm','px'].includes(crop.unit))throw Error('Invalid crop unit');
  };
  const workspaceStatus=()=>({
    workspaces:{...workspaces},
    readOnlyMounts:Object.values(mediaMounts),
    activeWorkspace,
    activeWorkspaces:[...activeWorkspaces],
    systemWorkspaces:['mcp','dsh'],
    root
  });
  const buildAgentInstructions=createAgentInstructionsBuilder({registryRoot,systemWorkspaces,getWorkspaces:()=>workspaces,getActiveWorkspaces:()=>activeWorkspaces,getActiveWorkspace:()=>activeWorkspace,getRoot:()=>root,getMemoryBrief:()=>memoryBrief});
  const readFiles=createBridgeBatchReader({jailedPath,approve,isClosing:()=>closing,batchReadLimits,getWorkspaces:getCombinedWorkspaces,getActiveWorkspace:()=>activeWorkspace,getRegistryRoot:()=>registryRoot,isReadOnlyMountName,mediaUrl,recordRecentMedia,buildMcpSafeImageBase64,studioViewUrl,buildRecentBundleStudioUrl,text});
  async function setWorkspaces(updates={},selected=activeWorkspace,admitted=false,options={}){
    if(closing||changingRoot||updatingWorkspaces)throw Error('Wait for active work');
    updatingWorkspaces=true;
    try{
      checkRegistry(updates);
      const nextRegistry={...workspaces};
      for(const [name,directory] of Object.entries(updates)){
        if(directory===null){
          if(systemWorkspaces.includes(name))throw Error('Cannot delete system workspace: '+name);
          delete nextRegistry[name];
          continue;
        }
        const resolved=await fs.realpath(directory);
        if(!(await fs.stat(resolved)).isDirectory())throw Error('Workspace must be a directory: '+name);
        nextRegistry[name]=resolved;
      }
      if(options.replace){
        for(const name of Object.keys(nextRegistry)){
          if(!systemWorkspaces.includes(name)&&!Object.hasOwn(updates,name)){
            delete nextRegistry[name];
          }
        }
      }
      const nextActiveWorkspaces=[...new Set((Array.isArray(options.activeWorkspaces)?options.activeWorkspaces:activeWorkspaces).filter(name=>isValidWorkspaceName(name)&&nextRegistry[name]))];
      if(selected){
        if(!nextRegistry[selected]||typeof nextRegistry[selected]!=='string')throw Error('Workspace is not configured: '+selected);
      }else{
        selected=nextActiveWorkspaces[0]||Object.keys(nextRegistry).find(k=>!systemWorkspaces.includes(k)&&nextRegistry[k])||Object.keys(nextRegistry)[0];
        if(!nextRegistry[selected])throw Error('Workspace is not configured: '+selected);
      }
      if(!nextActiveWorkspaces.includes(selected))nextActiveWorkspaces.unshift(selected);
      const next=await fs.realpath(nextRegistry[selected]);
      const nextStat=await fs.lstat(next);
      if(!nextStat.isDirectory()||nextStat.isSymbolicLink())throw Error('Workspace must be a directory');
      const rootChanged=next!==root;
      const mutatedWorkspaces=new Set();
      for(const [name,oldDir] of Object.entries(workspaces)){
        if(nextRegistry[name]!==oldDir)mutatedWorkspaces.add(name);
      }
      const activeCallOnMutated=[...runningCalls.values()].some(c=>mutatedWorkspaces.has(c.workspace));
      const activeJobOnMutated=liveNativeJobs().some(j=>mutatedWorkspaces.has(j.workspace)||[...mutatedWorkspaces].some(w=>workspaces[w]&&workspaces[w]===j.root));
      const activeTaskOnMutated=[...tasks.values()].some(t=>t.status==='running')&&(rootChanged||mutatedWorkspaces.has(activeWorkspace));
      if(rootChanged||activeCallOnMutated||activeJobOnMutated||activeTaskOnMutated){
        const activeWorkCount=Math.max(0,inFlight-activeActivityStreams.size);
        if(activeWorkCount>(admitted?1:0)||nativeProcesses.size||liveNativeJobs().length||[...tasks.values()].some(t=>t.status==='running'))throw Error('Wait for active work');
      }
      if(rootChanged)changingRoot=true;
      pinWorkspaceRootIdentity(next,nextStat);
      nextRegistry[selected]=next;
      const nextState=await jailedPath(next,'.agents');await fs.mkdir(nextState,{recursive:true});
      const nextAudit=await jailedPath(next,'.agents/remote-audit.jsonl');
      await jailedPath(registryRoot,'.agents/workspaces.json');
      if(next!==root){
        const old=await harnessPromise;
        if(old&&!old.closed&&old.tools.some(tool=>tool.name==='job_list')){
          const jobs=await old.call('job_list',{});
          if(jobs.isError||!Array.isArray(jobs.value)||jobs.value.some(job=>!['completed','failed','killed'].includes(job.status)))throw Error('Wait for background jobs before changing workspace');
        }
        await old?.close();await flushAllEnoentAuditEntries(root).catch(()=>{});await auditTail;
      }
      await persistRegistry(nextRegistry,selected,nextActiveWorkspaces,serverName);
      if(next!==root){
        clearRootRealpathCache();
        root=next;audit=nextAudit;memory=await getMemory(root);memoryBrief=await memory.buildBrief();harnessPromise=undefined;harnessError=undefined;harnessInstance=undefined;harnessRetryAt=0;
        void autoindexWorkspace(next);
      }
      workspaces=nextRegistry;activeWorkspace=selected;activeWorkspaces=nextActiveWorkspaces;
      return workspaceStatus();
    }finally{updatingWorkspaces=false;changingRoot=false;}
  }
  async function execHeadless(args,context,signal,validate=async()=>{},{skipApproval=false,capabilityToken=null}={}){
    const timeoutMs=args.timeoutMs??(args.background?86400000:120000);
    if(!args.background&&timeoutMs>600000)throw Error('Invalid foreground timeout (maximum 600000 ms); use background:true');
    if(signal?.aborted)throw Error('Native execution cancelled');
    const target=args.workspace?workspaces[args.workspace]:(context?.root??root);
    if(!target)throw Error('Workspace is not configured: '+args.workspace);
    const cwd=await jailedPath(target,args.cwd??'.');
    if(!(await fs.stat(cwd)).isDirectory())throw Error('cwd must be a directory');
    let executable=resolveExecutable(args.executable);
    if(!path.isAbsolute(executable)||executable.includes('\0'))throw Error('Absolute executable path required');
    if(process.platform==='win32'&&!/\.exe$/i.test(executable))throw Error('Native Windows executable (.exe) required');
    assertAllowedHostExecutable(args.executable,executable,target,workspaces);
    let execStat;
    try{execStat=await fs.stat(executable);}catch(err){
      if(err.code==='ENOENT'&&['agy','antigravity','codex'].includes(args.executable)){
        const fallback=await resolveNativeAgentBinary(args.executable);
        if(path.isAbsolute(fallback)&&/\.exe$/i.test(fallback)){executable=fallback;execStat=await fs.stat(executable);}
        else throw err;
      }else throw err;
    }
    if(!execStat.isFile())throw Error('Executable must be a file');
    const argv=args.args??[];
    assertNoProtectedCredentialExecArgs(executable,argv);
    const isVerifiedSubagentExec=capabilityToken===SUBAGENT_EXEC_TOKEN&&Number.isInteger(args.promptArgIndex)&&args.promptArgIndex>=0&&args.promptArgIndex<argv.length;
    const jevCheckArgv=isVerifiedSubagentExec?argv.filter((_,idx)=>idx!==args.promptArgIndex):argv;
    assertNoJevTamperInExec(executable,jevCheckArgv);
    const isVerifiedInternalSyntaxCheck=capabilityToken===INTERNAL_SYNTAX_CHECK_TOKEN&&(
      (executable===process.execPath&&argv.length===2&&argv[0]==='--check')||
      (executable===hostExecutables.python&&argv.length===5&&argv[0]==='-E'&&argv[1]==='-P'&&argv[2]==='-c')
    );
    if(!isVerifiedInternalSyntaxCheck&&!isVerifiedSubagentExec)assertHostExecPolicy(executable,argv);
    const needsReadAutoApproval=approvalPolicy==='read_auto'&&!isVerifiedInternalSyntaxCheck;
    if((!skipApproval&&!isVerifiedInternalSyntaxCheck)||needsReadAutoApproval){
      if(!await approve('Native host execution (outside Docker)\n'+JSON.stringify({executable,args:argv,cwd,timeoutMs}),signal?AbortSignal.any([signal,approvalController.signal]):undefined)||closing||signal?.aborted)throw Error('Owner denied, execution cancelled or bridge shutting down');
    }
    await jailedPath(target,args.cwd??'.');
    await validate();
    // Credentials and bridge runtime overrides are not forwarded to native applications; arguments never pass through a shell.
    const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|NODE_OPTIONS|NODE_PATH|^BRIDGE_|^JEV_NOTARY_TEST_MODE$|^JEV_NOTARY_VAULT$|^JEV_GATE_MODE$|^TUNNEL_PROVIDER$|^TAILSCALE_|^NGROK_|^PORT$|^GUI_PORT$|^DSH_HOME$)/i.test(key)));
    env.PYTHONIOENCODING='utf-8';
    env.PYTHONUTF8='1';
    let finalArgv=resolveBridgeAliasArgv(args.executable,executable,argv,cwd,path.dirname(fileURLToPath(import.meta.url)));
    let tempScriptPath=null;
    if(process.platform==='win32'&&argv.length>=2){
      const isNode=/node(?:\.exe)?$/i.test(executable);
      const isPython=/python(?:\.exe)?$/i.test(executable);
      if(isNode||isPython){
        const flagIndex=finalArgv.findIndex(a=>a==='-e'||a==='-c'||a==='--eval');
        if(flagIndex!==-1&&flagIndex+1<finalArgv.length){
          const inlineCode=finalArgv[flagIndex+1];
          if(typeof inlineCode==='string'&&(inlineCode.length>12000||finalArgv.reduce((acc,a)=>acc+a.length,0)>20000)){
            const isEsmEval=finalArgv.includes('--input-type=module')||(/\b(?:import\s+(?:[\w*{}\s,]+\s+from\s+)?['"]|export\s+(?:default|const|let|var|function|class|async)\b)/.test(inlineCode)&&!/\brequire\s*\(/.test(inlineCode));
            const ext=isNode?(isEsmEval?'.mjs':'.cjs'):'.py';
            const tempDir=path.join(target,'.agents');
            await fs.mkdir(tempDir,{recursive:true});
            tempScriptPath=path.join(tempDir,`.tmp-inline-${randomUUID()}${ext}`);
            await fs.writeFile(tempScriptPath,inlineCode,'utf8');
            finalArgv.splice(flagIndex,2,tempScriptPath);
          }
        }
      }
    }
    const {killTree}=await import('./dsh.mjs');
    if(closing||signal?.aborted)throw Error('Bridge shutting down or execution cancelled');
    const execStartedAt=Date.now();
    const child=spawn(executable,finalArgv,{cwd,env,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let stopPromise;
    const stop=()=>stopPromise??=killTree(child);
    stop.root=target;
    const abort=()=>{void stop().catch(()=>{});};signal?.addEventListener('abort',abort,{once:true});
    nativeProcesses.add(stop);
    let timer,stallTimer,timedOut=false,stalledNoOutput=false,hasAnyOutput=false,stdout=Buffer.alloc(0),stderr=Buffer.alloc(0),truncated=false;
    const clearStallTimer=()=>{if(stallTimer){clearTimeout(stallTimer);stallTimer=null;}};
    const collect=(buffer,chunk)=>{const next=Buffer.concat([buffer,chunk]);if(next.length>64000)truncated=true;return utf8Tail(next);};
    // Buffer complete lines before redaction so split credentials never reach the feed.
    const outputStreams=Object.fromEntries(['stdout','stderr'].map(stream=>[stream,{decoder:new TextDecoder(),pending:'',discard:false}]));
    const output=(stream,chunk,final=false)=>{
      const state=outputStreams[stream];
      const decoded=state.decoder.decode(chunk,{stream:!final});
      const lines=(state.pending+decoded).split('\n');state.pending=lines.pop();
      let emitted=0;
      for(const line of lines){
        if(context?.jobId){const liveJob=nativeJobs.get(context.jobId);if(liveJob)recordLiveJobOutput(liveJob,stream,line,{redact,now});}
        if(!state.discard&&emitted++<32)publish('command_output',{...context,stream,summary:line.length>64000?'[Long output line omitted]':redact(line).slice(0,4000)});
        state.discard=false;
      }
      if(emitted>32)publish('command_output',{...context,stream,summary:`[${emitted-32} output lines omitted from live feed; final output tail remains available]`});
      if(state.pending.length>64000){state.pending='';state.discard=true;}
      if(final&&state.pending&&!state.discard)publish('command_output',{...context,stream,summary:redact(state.pending).slice(0,4000)});
    };
    child.stdout.on('data',chunk=>{hasAnyOutput=true;clearStallTimer();stdout=collect(stdout,chunk);output('stdout',chunk);});
    child.stderr.on('data',chunk=>{hasAnyOutput=true;clearStallTimer();stderr=collect(stderr,chunk);output('stderr',chunk);});
    try{
      const result=await new Promise((resolve,reject)=>{
        child.once('error',reject);
        child.once('close',(exitCode,signal)=>resolve({exitCode,signal}));
        timer=setTimeout(()=>{timedOut=true;void stop().catch(reject);},timeoutMs);
        if(Number.isSafeInteger(args.stallTimeoutMs)&&args.stallTimeoutMs>=100&&args.stallTimeoutMs<timeoutMs){
          stallTimer=setTimeout(()=>{if(!hasAnyOutput){timedOut=true;stalledNoOutput=true;void stop().catch(reject);}},args.stallTimeoutMs);
        }
        if(closing)void stop().catch(reject);
      });
      await stopPromise;
      const outText=stdout.toString('utf8');
      const generatedMedia=[];
      if(result.exitCode===0&&!isVerifiedInternalSyntaxCheck){
        try{
          const mediaExts={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.bmp':'image/bmp','.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.ogv':'video/ogg','.glb':'model/gltf-binary','.gltf':'model/gltf+json','.blend':'application/octet-stream','.fbx':'application/octet-stream','.obj':'text/plain','.stl':'model/stl','.3mf':'model/3mf'};
          const tokenRe=/(?:^|[\s"'=:])([A-Za-z0-9_./\\-]+?\.(?:png|jpe?g|webp|gif|svg|bmp|mp4|webm|mov|ogv|glb|gltf|blend|fbx|obj|stl|3mf))(?=$|[\s"',;)\]])/gi;
          const scanText=[...argv,outText.slice(0,8000)].join('\n');
          const argvText=argv.join('\n');
          const candidateFiles=[];
          let m;
          while((m=tokenRe.exec(scanText))!==null&&candidateFiles.length<8){
            const rawCand=m[1].trim();
            if(!rawCand||rawCand.includes('..'))continue;
            const normCand=rawCand.replaceAll('\\','/');
            if((normCand.startsWith('gemini_cloud_images/')||normCand.startsWith('qwen_studio_outputs/'))&&!argvText.includes(rawCand))continue;
            candidateFiles.push(path.isAbsolute(rawCand)?rawCand:path.resolve(cwd,rawCand));
          }
          const seenRel=new Set();
          const wsKey=args.workspace||context?.workspace||Object.entries(workspaces||{}).find(([,dir])=>dir===target)?.[0]||activeWorkspace;
          for(const resolvedCand of candidateFiles){
            if(generatedMedia.length>=4)break;
            const relToTarget=path.relative(target,resolvedCand).replaceAll('\\','/');
            if(!relToTarget||relToTarget.startsWith('..')||path.isAbsolute(relToTarget)||seenRel.has(relToTarget))continue;
            if((relToTarget.startsWith('gemini_cloud_images/')||relToTarget.startsWith('qwen_studio_outputs/'))&&!argvText.includes(relToTarget))continue;
            seenRel.add(relToTarget);
            const ext=path.extname(relToTarget).toLowerCase();
            const candMime=mediaExts[ext];
            if(!candMime)continue;
            const safeFile=await jailedPath(target,relToTarget).catch(()=>null);
            if(!safeFile)continue;
            const st=await fs.stat(safeFile).catch(()=>null);
            if(st&&st.isFile()&&st.mtimeMs>=execStartedAt-15&&st.size>0&&st.size<=2*1024*1024*1024){
              const dataBuf=st.size<=4*1024*1024?await fs.readFile(safeFile).catch(()=>null):null;
              const rec=await recordRecentMedia({path:relToTarget,filename:safeFile,workspace:wsKey,mimeType:candMime,size:st.size,dataBuf,tool:'dsh_exec'});
              if(rec){
                generatedMedia.push({
                  path:relToTarget,
                  workspace:wsKey,
                  mimeType:candMime,
                  originalSize:st.size,
                  previewSize:rec.previewSize,
                  previewCompressed:rec.previewCompressed,
                  linkFreeMedia:rec.linkFreeMedia,
                  scopedMedia:rec.scopedMedia,
                  localMedia:rec.localMedia,
                  mobileStudioUrl:rec.mobileStudioUrl,
                  mobileBundleStudioUrl:buildRecentBundleStudioUrl(wsKey,[relToTarget])
                });
              }
            }
          }
        }catch{}
      }
      const baseStderr=stderr.toString('utf8');
      const finalStderr=stalledNoOutput?`${baseStderr}${baseStderr?'\n':''}[Stall watchdog: zero stdout/stderr within ${args.stallTimeoutMs}ms; terminated hung process tree. Fallback to batch_action.]`:baseStderr;
      return {...result,stdout:outText,stderr:finalStderr,timedOut,...(stalledNoOutput?{stalledNoOutput:true}:{}),truncated,cwd,executable,...(generatedMedia.length?{generatedMedia,mediaDisplayNotice:`MANDATORY INLINE DISPLAY: Include ${generatedMedia.map(g=>g.scopedMedia||g.linkFreeMedia).join(' ')} directly in your chat response (outside code blocks/backticks) so the media renders inline in the chat box.`}:{})};
    }finally{
      if(tempScriptPath){try{await fs.unlink(tempScriptPath);}catch{}}
      output('stdout',undefined,true);
      output('stderr',undefined,true);
      clearTimeout(timer);
      clearStallTimer();
      signal?.removeEventListener('abort',abort);
      nativeProcesses.delete(stop);
    }
  }
  async function launchHeadless(args,context,signal,{skipApproval=false,onSettle=null,capabilityToken=null}={}){
    if(args.syncWaitMs!==undefined&&(!Number.isSafeInteger(args.syncWaitMs)||args.syncWaitMs<1||args.syncWaitMs>120000))throw Error('Invalid syncWaitMs (1..120000 ms)');
    const isGoogleCloud=Boolean(context?.isGoogleCloud);
    const cloudSyncCapMs=Math.max(5000,Number(process.env.BRIDGE_CLOUD_SYNC_WAIT_MS||25000));
    const defaultSyncWaitMs=isGoogleCloud?Math.min(22000,cloudSyncCapMs):38000;
    const syncWaitMs=args.syncWaitMs??(args.background?undefined:defaultSyncWaitMs);
    const rawEffectiveSyncWait=syncWaitMs!==undefined?(args.syncWaitMs!==undefined?syncWaitMs:Math.min(syncWaitMs,42000)):undefined;
    const effectiveSyncWaitMs=rawEffectiveSyncWait!==undefined&&isGoogleCloud?Math.min(rawEffectiveSyncWait,cloudSyncCapMs):rawEffectiveSyncWait;
    if(!args.background&&syncWaitMs===undefined)return execHeadless(args,context,signal,async()=>{},{skipApproval,capabilityToken});
    if(!args.background&&syncWaitMs!==undefined){
      const controller=new AbortController();
      let resolveAbortToBg=null;
      const onAbort=()=>{
        if(isGoogleCloud&&!closing&&liveNativeJobs().length<8&&typeof resolveAbortToBg==='function'){
          resolveAbortToBg({settled:false,clientDisconnected:true});
          return;
        }
        controller.abort();
      };
      signal?.addEventListener('abort',onAbort,{once:true});
      const jobId=randomUUID();
      let settled=false,timer;
      const runPromise=execHeadless(args,{...context,jobId},controller.signal,async()=>{},{skipApproval,capabilityToken});
      const raceResult=await Promise.race([
        runPromise.then(value=>({settled:true,ok:true,value}),error=>({settled:true,ok:false,error})),
        new Promise(resolve=>{resolveAbortToBg=resolve;timer=setTimeout(()=>resolve({settled:false}),effectiveSyncWaitMs);})
      ]);
      resolveAbortToBg=null;
      clearTimeout(timer);
      signal?.removeEventListener('abort',onAbort);
      if(raceResult.settled){
        settled=true;
        if(!raceResult.ok)throw raceResult.error;
        return raceResult.value;
      }
      if(liveNativeJobs().length>=8){controller.abort();throw Error('Native background concurrency limit reached (8)');}
      while(nativeJobs.size>=104){const old=[...nativeJobs.values()].find(job=>job.status!=='running');if(!old)break;nativeJobs.delete(old.jobId);}
      const job=attachLiveJobTelemetry({jobId,root:context.root,workspace:context.workspace,originConvId:resolveOriginConvId(context.workspace),status:'running',createdAt:now(),controller,autoBackgrounded:true,syncWaitMs},{now});
      nativeJobs.set(job.jobId,job);
      try{await persistNativeJobs();}catch(error){nativeJobs.delete(job.jobId);controller.abort();throw error;}
      job.finished=settleBackgroundJob({job,runPromise,onSettle,redact,now,persistNativeJobs,publish,wakeCloudOnJobDone});
      return {jobId:job.jobId,status:'running',autoBackgrounded:true,syncWaitMs,nextAction:'Poll native_job_status with jobId until terminal'};
    }
    if(liveNativeJobs().length>=8)throw Error('Native background concurrency limit reached (8)');
    // ponytail: retain at most 104 jobs; export results before eviction for longer history.
    while(nativeJobs.size>=104){const old=[...nativeJobs.values()].find(job=>job.status!=='running');if(!old)break;nativeJobs.delete(old.jobId);}
    const job=attachLiveJobTelemetry({jobId:randomUUID(),root:context.root,workspace:context.workspace,originConvId:resolveOriginConvId(context.workspace),status:'running',createdAt:now(),controller:new AbortController()},{now});
    nativeJobs.set(job.jobId,job);
    try{await persistNativeJobs();}catch(error){nativeJobs.delete(job.jobId);throw error;}
    // Background lifetime is independent of the originating HTTP request.
    job.finished=settleBackgroundJob({job,runPromise:execHeadless(args,{...context,jobId:job.jobId},job.controller.signal,async()=>{},{skipApproval,capabilityToken}),onSettle,redact,now,persistNativeJobs,publish,wakeCloudOnJobDone});
    return {jobId:job.jobId,status:'running',nextAction:'Poll native_job_status with jobId until terminal'};
  }
  async function checkpoint(args,callRoot,{skipApproval=false,includeManifest=false}={}){
    const filename=await jailedPath(callRoot,'.agents/remote-checkpoint.json');
    const mem=await getMemory(callRoot);
    const load=async()=>{try{return JSON.parse(await fs.readFile(filename,'utf8'));}catch(error){if(error.code==='ENOENT')return {revision:0,status:'missing'};throw error;}};
    if(args.action==='load')return mem.serialize(async()=>{
      const loaded=await load();
      if(includeManifest||!loaded||typeof loaded!=='object')return loaded;
      const {fileManifest:_omittedManifest,...slimLoaded}=loaded;
      return {...slimLoaded,fileManifestCount:Object.keys(loaded.fileManifest||{}).length};
    });
    for(const key of ['goal','summary','nextStep'])if(typeof args[key]!=='string'||!args[key].trim()||args[key].length>8000)throw Error('Checkpoint requires goal, summary and nextStep (1..8000 characters)');
    if(args.verification!==undefined&&args.verification.length>8000)throw Error('Verification too large');
    if((!skipApproval&&!await approve('Save task checkpoint\n'+args.summary.slice(0,1500)))||closing)throw Error('Owner denied or bridge shutting down');
    const pending=mem.serialize(async()=>{
      const current=await load();
      if(args.expectedRevision!==undefined&&args.expectedRevision!==current.revision)throw Error('Checkpoint revision conflict; load before saving');
      const saved=redact({version:1,root:callRoot,revision:(current.revision??0)+1,goal:args.goal,summary:args.summary,...(typeof args.learned==='string'&&args.learned.trim()?{learned:args.learned.trim().slice(0,1200)}:{}),nextStep:args.nextStep,verification:args.verification??'',fileManifest:current.fileManifest??{},updatedAt:now()});
      await writeState('.agents/remote-checkpoint.json',JSON.stringify(saved)+'\n',callRoot);
      const wsLabel=Object.entries(workspaces||{}).find(([,dir])=>dir===callRoot)?.[0]||activeWorkspace;
      let pendingPlanItems=[];
      try{
        const rawP=await fs.readFile(await jailedPath(callRoot,'TASK_PLAN.md'),'utf8');
        pendingPlanItems=rawP.split(/\r?\n/).map(l=>l.trim()).filter(l=>/^-\s*\[(?: |\/)\]\s+\S/.test(l)).slice(0,10);
      }catch{}
      await writeContinuationBrief({
        root:callRoot,workspace:wsLabel,goal:saved.goal,summary:saved.summary,nextStep:saved.nextStep,
        verification:saved.verification,runningJobs:liveNativeJobs(callRoot),pendingTasks:pendingPlanItems,
        jailedPath,redact,now
      }).catch(()=>{});
      publish('task_checkpoint_saved',{root:callRoot,revision:saved.revision,summary:saved.summary.slice(0,4000)});
      const {fileManifest:_omittedManifest,...slimSaved}=saved;
      return {...slimSaved,fileManifestCount:Object.keys(saved.fileManifest||{}).length};
    });
    checkpointTail=pending.catch(()=>{});
    const outSaved=await pending;
    if(typeof args.learned==='string'&&args.learned.trim()){
      await persistLearnedToMemory(mem,args.learned,args.agentId||'cloud').catch(()=>{});
    }
    return outSaved;
  }
  const sessionBootstrapped=new Set();
  async function persistLearnedToMemory(mem,rawLearned,actorId='cloud'){
    const items=normalizeLearnedItems(rawLearned,actorId);
    if(!items.length)return [];
    const briefSnap=await mem.buildBrief({compact:false}).catch(()=>null);
    const existingKeys=new Set((briefSnap?.decisions??[]).map(d=>`${String(d.kind||'').toLowerCase()}|${String(d.title||'').toLowerCase()}`));
    const recorded=[];
    for(const item of items){
      const dedupeKey=`${item.kind}|${item.title.toLowerCase()}`;
      if(!existingKeys.has(dedupeKey)){
        existingKeys.add(dedupeKey);
        await mem.recordDecision({kind:item.kind,title:item.title,reason:item.reason,agentId:actorId});
      }
      recorded.push({id:item.id,kind:item.kind,title:item.title,reason:item.reason});
    }
    return recorded;
  }
  async function triggerPeerCoordSync(){
    return null;
  }
  async function ensureActorBootstrappedBeforeWrite({callRoot,workspaceName,actor,enforceStrict=false,isPeerSync=false}){
    const rootKey=path.resolve(callRoot);
    const actorKey=`${rootKey}::${actor}`;
    if(isPeerSync||sessionBootstrapped.has(actorKey))return null;
    if(enforceStrict||process.env.BRIDGE_REQUIRE_BOOTSTRAP==='1'){
      throw Error('BOOTSTRAP_REQUIRED: Call workspace_bootstrap before editing files so active peer claims, learned pitfalls, and queued next steps are loaded.');
    }
    sessionBootstrapped.add(actorKey);
    void triggerPeerCoordSync(callRoot,workspaceName,false);
    const mem=await getMemory(callRoot);
    const [brief,cp,peerSnap]=await Promise.all([
      mem.buildBrief({workspace:workspaceName,compact:true}).catch(()=>null),
      checkpoint({action:'load'},callRoot,{skipApproval:true}).catch(()=>null),
      getPeerProgressDigest({root:callRoot,viewerActor:actor}).catch(()=>({active:false,peerDigest:null}))
    ]);
    let pendingTasks=[];
    try{
      const rawPlan=await fs.readFile(await jailedPath(callRoot,'TASK_PLAN.md'),'utf8');
      pendingTasks=(parseTaskPlanProgress(rawPlan).items??[]).filter(i=>i.state!=='completed').slice(0,6).map(i=>`[${i.state}] ${i.text}`);
    }catch{}
    return {
      actor,
      note:'Auto-loaded shared project context before first write. Review activeGoal, peerDigest, recentDecisions, and nextStep to avoid overlapping peer work.',
      activeGoal:brief?.activeGoal??cp?.goal??null,
      checkpointNextStep:cp?.nextStep??null,
      peerDigest:peerSnap?.peerDigest??null,
      recentDecisions:brief?.decisions??[],
      pendingTasks
    };
  }
  let latestFleetSlo={funnel:{allowFunnel:false,state:'checking'},peer:{hostname:'peer',online:false,rttMs:null},phones:{s22:{online:false},note:{online:false}}};
  const IDEM_AUTO_TOOLS=new Set(['batch_action','subagent_exec']);
  const isMutatingIdemOp=(toolName,toolArgs)=>{
    if(toolName==='batch_action'){
      return Boolean(toolArgs?.files?.length||toolArgs?.edits?.length||toolArgs?.coding_task||toolArgs?.shadow_worktree||toolArgs?.dsh_exec||toolArgs?.dsh_exec_chain?.length||toolArgs?.plan||toolArgs?.pdca||(toolArgs?.shared_progress&&!['digest','swarm_board','lane_status'].includes(toolArgs.shared_progress.action??'digest')));
    }
    if(toolName==='memory_record')return !['brief','search','timeline','get_observations','handbrake','cache_status'].includes(toolArgs?.action);
    if(toolName==='task_plan')return Boolean(typeof toolArgs?.plan==='string'&&toolArgs.plan.trim());
    if(toolName==='snapshot_manager')return !['list','diff'].includes(toolArgs?.action??'list');
    if(toolName==='task_scheduler')return !['list','get','events'].includes(toolArgs?.action??'list');
    return !observationTools.has(toolName);
  };
  // Reconnect-safe wrapper: explicit idempotencyKey replays across 5m window; concurrent/duplicate mutating calls attach & replay safely.
  async function call(name,args={},signal,callCtx={}){
    if(args&&typeof args==='object'&&!Array.isArray(args)){
      const {idempotencyKey,...rest}=args;
      const targetWs=(typeof rest.workspace==='string'&&rest.workspace.trim())?rest.workspace.trim():activeWorkspace;
      const targetRoot=workspaces[targetWs]||root;
      let journalKey=null,cacheDone=true;
      if(idempotencyKey!==undefined){
        if(typeof idempotencyKey!=='string'||idempotencyKey.length<8||idempotencyKey.length>128||/[\0\r\n]/.test(idempotencyKey))throw Error('Invalid idempotencyKey (8..128 characters)');
        journalKey=`k|${name}|${stableHash(rest)}|${idempotencyKey}`;
      }else if(IDEM_AUTO_TOOLS.has(name)){
        const hasAutoFiles=name==='batch_action'&&Boolean(rest.files?.length||rest.edits?.length||rest.coding_task);
        if(name==='subagent_exec'||hasAutoFiles){
          journalKey=`a|${name}|${targetWs}|${stableHash(rest)}`;
          const hasDshExec=name==='batch_action'&&Boolean(rest.dsh_exec||rest.dsh_exec_chain?.length);
          cacheDone=name==='subagent_exec'||!hasDshExec;
          if(cacheDone&&Array.isArray(rest.files)&&rest.files.length){
            for(const f of rest.files){
              const rel=String(f?.path||f?.file_path||'').trim();
              if(!rel||rel.includes('..')||path.isAbsolute(rel)||!fsSync.existsSync(path.resolve(targetRoot,rel))){
                idemJournal.invalidateWhere(k=>k===journalKey);
                break;
              }
            }
          }
        }
      }
      if(journalKey){
        const {value,replay}=await idemJournal.run(journalKey,()=>callCore(name,rest,signal,callCtx),{cacheDone});
        if(!replay&&!value?.isError&&isMutatingIdemOp(name,rest)){
          idemJournal.invalidateWhere(k=>k.startsWith('a|')&&k.split('|')[2]===targetWs&&k!==journalKey);
        }
        return (replay&&value&&typeof value==='object')?{...value,_meta:{...(value._meta||{}),idempotentReplay:replay}}:value;
      }
      const value=await callCore(name,args,signal,callCtx);
      if(!value?.isError&&isMutatingIdemOp(name,args)){
        idemJournal.invalidateWhere(k=>k.startsWith('a|')&&k.split('|')[2]===targetWs);
      }
      return value;
    }
    return callCore(name,args,signal,callCtx);
  }
  // Wakes the idle Cloud agent when a long background job finishes so it never has to poll.
  function wakeCloudOnJobDone(job){
    try{
      if(process.env.BRIDGE_JOB_WAKEUP==='0'||!job||closing)return;
      const minMs=Number(process.env.BRIDGE_JOB_WAKEUP_MIN_MS??20000);
      const durMs=Math.max(0,(job.finishedAt??now())-(job.createdAt??now()));
      if(durMs<minMs)return;
      const exit=job.output?.exitCode;
      const stdoutTail=String(job.output?.stdout||'').trim().slice(-500);
      const stderrTail=String(job.output?.stderr||job.error||'').trim().slice(-500);
      const jobWs=job.workspace||activeWorkspace;
      const rawArtifacts=[
        ...(Array.isArray(job.output?.generatedMedia)?job.output.generatedMedia:[]),
        ...recentMedia.filter(m=>(m.timestamp??0)>=(job.createdAt??0)-50&&(!m.workspace||m.workspace===jobWs))
      ];
      const seenArt=new Set();
      const artifactPreview=[];
      for(const art of rawArtifacts){
        if(!art?.path||seenArt.has(art.path))continue;
        seenArt.add(art.path);
        const mime=String(art.mimeType||'image/png');
        const kind=mime.startsWith('video/')?'video':mime.startsWith('audio/')?'audio':mime.startsWith('model/')?'model':'image';
        artifactPreview.push({path:art.path,kind,mimeType:mime,localMedia:art.localMedia||art.linkFreeMedia});
        if(artifactPreview.length>=4)break;
      }
      const jobReceipt={
        jobId:job.jobId,
        status:job.status,
        exitCode:exit??null,
        durationMs:durMs,
        workspace:jobWs,
        ...(job.originConvId?{originConvId:job.originConvId}:{}),
        ...(job.originConvVerified?{originConvVerified:true}:{}),
        ...(stdoutTail?{stdoutTail}:{}),
        ...(stderrTail?{stderrTail}:{}),
        ...(artifactPreview.length?{artifactPreview}:{})
      };
      const tailSnippet=stderrTail||stdoutTail;
      const artifactNote=artifactPreview.length?` Artifacts: ${artifactPreview.map(a=>a.localMedia||a.path).join(', ')}.`:'';
      const receipt=`Background job ${String(job.jobId).slice(0,8)} ${job.status} after ${Math.round(durMs/1000)}s${exit!==undefined?` (exit ${exit})`:''}${tailSnippet?` — tail: ${tailSnippet.replace(/\s+/g,' ').slice(0,220)}`:''}.${artifactNote} Call native_job_status {jobId:"${job.jobId}"} to read the result, then continue the task plan.`;
      nudgeAutopilot({reason:`native job ${job.status}`,prompt:receipt,jobReceipt,workspace:jobWs,conversationId:job.originConvId||'',originConvVerified:Boolean(job.originConvVerified),targetConnector:serverName});
      if(job.status==='failed'&&(process.env.BRIDGE_JOB_PHONE_ALERT==='1'||(process.env.BRIDGE_JOB_PHONE_ALERT!=='0'&&!process.env.NODE_TEST_CONTEXT))){
        void pushPhoneAlert({title:'Computer MCP job failed',message:receipt.slice(0,300),targets:['s22','note']}).catch(()=>{});
      }
    }catch{}
  }
  async function callCore(name,args={},signal,callCtx={}) {
    if(closing||changingRoot)throw Error('Bridge shutting down or changing workspace');
    const sessionKey=(typeof callCtx?.sessionId==='string'&&callCtx.sessionId.trim())?callCtx.sessionId.trim():'default';
    inFlight++;
    let callRoot=root;
    let callAudit=audit;
    const truncateAuditVal=(val,depth=0)=>{
      if(typeof val==='string')return val.length>1500?val.slice(0,1500)+'…':val;
      if(!val||typeof val!=='object')return val;
      if(depth>=3)return Array.isArray(val)?`[Array(${val.length})]`:'[Object]';
      if(Array.isArray(val))return val.slice(0,25).map(item=>truncateAuditVal(item,depth+1));
      return Object.fromEntries(Object.entries(val).slice(0,40).map(([k,v])=>[k,truncateAuditVal(v,depth+1)]));
    };
    const entry={id:randomUUID(),time:new Date().toISOString(),tool:name,workspace:activeWorkspace,root:callRoot,sessionKey,arguments:truncateAuditVal(args??{}),ok:false};
    const observing=observationTools.has(name)||(name==='media_vision'&&['inspect','contact_sheet','compare','curate_plan','mount_list'].includes(args?.action??'inspect'))||(name==='memory_record'&&['brief','search','timeline','get_observations','handbrake','cache_status'].includes(args?.action))||(name==='task_plan'&&!(typeof args.plan==='string'&&args.plan.trim()))||(name==='snapshot_manager'&&['list','diff'].includes(args.action??'list'))||(name==='task_scheduler'&&['list','get','events'].includes(args?.action??'list'))||(name==='smartdocs_manuscript'&&['guide','inspect_fields','figure_audit'].includes(args?.action))||(name==='autoslide_deck'&&['guide','validate','comments_inspect'].includes(args?.action))||(name==='batch_action'&&!args.plan&&!args.pdca&&!args.daemon_exec&&!args.files?.length&&!args.edits?.length&&!args.dsh_exec&&!args.dsh_exec_chain?.length&&!args.checkpoint&&!args.follow_up&&!args.coding_task&&!args.searches?.some(s=>s?.browser||(['curate_apply','curate_undo','mount_add','mount_remove'].includes(s?.vision)))&&!(args.shadow_worktree&&args.shadow_worktree.enabled!==false)&&!(args.mesh_dispatch&&['exec','apk_qa_matrix','test_matrix','parallel_test_matrix'].includes(args.mesh_dispatch.action))&&!(args.fix_ledger&&['record','review','supersede','sync','handoff_brief','link_commit'].includes(args.fix_ledger.action||(args.fix_ledger.solution?'record':'stats')))&&!(args.working_context&&['init','prune'].includes(args.working_context.action))&&!(args.watchdog&&!['list','events'].includes(args.watchdog.action??'list'))&&!(args.scheduler&&!['list','get','events'].includes(args.scheduler.action??'list'))&&!(args.economizer&&(['restore_tools','apply_idle_prune','mine_audit','mine_harnesses','evolve_instincts'].includes(args.economizer.action)||Boolean(args.economizer.promote)||Boolean(args.economizer.syncPeer)))&&!(args.shared_progress&&args.shared_progress.action==='lane_merge'));
    // Reads bypass progress gating, but terminal reports must still wait for them.
    if(name==='activity_stream')activeActivityStreams.add(entry.id);
    else if(!['task_follow_up','task_checkpoint','native_job_status','dsh_task_status','job_output','job_list'].includes(name))runningCalls.set(entry.id,entry);
    let heartbeat,createdFollowUp=false,recordedInEconomizer=false,admissionEntry={...entry,phase:'admission'},enoentKey=null,deferAdmission=false,admissionWritten=false,suppressAudit=false,createdFreshEnoentEntry=false,isReadOnlyMountCall=false;
    const assertAllowedOnReadOnlyMount=(mountName)=>{
      const allowedTools=new Set(['list_dir','read_file','read_files','media_vision','list_workspaces','activity_stream','batch_action']);
      if(!allowedTools.has(name))throw Error(`Read-only media mount "${mountName}" permits read and vision analysis only`);
      if(name==='media_vision'&&args?.action==='curate_apply'&&args?.mode==='move')throw Error(`Cannot use mode="move" on read-only media mount "${mountName}"`);
      if(name==='batch_action'){
        if(args?.plan||args?.pdca||args?.files?.length||args?.edits?.length||args?.dsh_exec||args?.dsh_exec_chain?.length||args?.daemon_exec||args?.coding_task||args?.shadow_worktree||args?.checkpoint||args?.follow_up)throw Error(`Read-only media mount "${mountName}" permits read and vision analysis only`);
      }
    };
    // One completion record per tool call, including validation and approval failures.
    try {
      if(closing||signal?.aborted) throw Error('Bridge shutting down or request aborted');
      if(name!=='select_workspace'&&args?.workspace!==undefined&&typeof args.workspace==='string'&&workspaces[args.workspace]){
        callRoot=workspaces[args.workspace];
        entry.workspace=args.workspace;
        entry.root=callRoot;
        await fs.mkdir(await jailedPath(callRoot,'.agents'),{recursive:true});
        callAudit=await jailedPath(callRoot,'.agents/remote-audit.jsonl');
      }else if(name!=='select_workspace'&&args?.workspace!==undefined&&typeof args.workspace==='string'&&mediaMounts[args.workspace]){
        assertAllowedOnReadOnlyMount(args.workspace);
        isReadOnlyMountCall=true;
        callRoot=mediaMounts[args.workspace].path;
        entry.workspace=args.workspace;
        entry.root=callRoot;
        const mountAuditDir=path.join(registryRoot,'.agents','vision-mounts',args.workspace);
        await fs.mkdir(mountAuditDir,{recursive:true});
        callAudit=path.join(mountAuditDir,'remote-audit.jsonl');
      }
      admissionEntry={...entry,phase:'admission'};
      const isSingleReadFile=name==='read_file'&&args&&typeof args==='object'&&!Array.isArray(args)&&typeof args.path==='string'&&args.paths===undefined&&args.glob===undefined;
      enoentKey=isSingleReadFile?normalizeEnoentKey(callRoot,args.path):null;
      if(enoentKey)await flushEnoentKey(enoentKey,{onlyIfExpired:true});
      const activeEnoent=(enoentKey&&approvalPolicy!=='manual')?enoentAuditCache.get(enoentKey):undefined;
      deferAdmission=Boolean(activeEnoent&&now()<activeEnoent.expiresAt);
      // Durable admission precedes approval, dispatch and all requested side effects.
      if(name!=='activity_stream')lastToolAdmittedAt=now();
      if(!deferAdmission){admissionWritten=true;await record(admissionEntry,callRoot,callAudit);}
      const nativeTool=tools.find(t=>t.name===name&&(!t.name.startsWith('dsh_task_')||agentEnabled));
      const schema=(nativeTool??(await getTools({includePruned:true})).find(t=>t.name===name)??getDshFallbackToolDef(name))?.inputSchema;
      if(!schema&&harnessError)throw Error('DSH unavailable: '+harnessError);
      if(!schema||!args||typeof args!=='object'||Array.isArray(args)) throw Error('Invalid tool');
      args=stripDangerousProtoKeys(Object.fromEntries(Object.entries(args).filter(([key,val])=>!key.startsWith('__')&&key!=='constructor'&&key!=='prototype'&&val!==undefined&&(val!==null||(schema.required??[]).includes(key)))));
      const healedArgsRes=healToolArguments(args,schema);
      if(healedArgsRes.healedFields.length>0){args=healedArgsRes.args;entry.healedFields=healedArgsRes.healedFields;}
      if(name==='dsh_exec'){
        if(args.executable!==undefined&&args.command!==undefined&&args.executable!==args.command)throw Error('Conflicting dsh_exec executable and command');
        if(args.executable===undefined&&args.command!==undefined)args.executable=args.command;
        delete args.command;
        if(!args.executable)throw Error('Missing executable');
      }
      // Clamp oversized read budgets before schema validation, including legacy callers.
      if(name==='read_files'||name==='read_file'){
        args={...args};
        for(const [key,maximum] of [['max_chars',batchReadLimits.maxChars],['max_total_chars',batchReadLimits.maxTotalChars]]){
          if(Number.isSafeInteger(args[key])&&args[key]>maximum)args[key]=maximum;
        }
      }
      for(const key of Object.keys(args)) {
        if((key==='workspace'&&typeof args[key]==='string'&&!args[key].includes('\0'))||(key==='syncToPeers'&&typeof args[key]==='boolean'))continue;
        const s=schema.properties[key];
        const value=args[key];
        if(!s||(s.type==='array'?!Array.isArray(value)||value.length<(s.minItems??0)||value.length>(s.maxItems??Infinity)||value.some(item=>typeof item!==s.items.type||(typeof item==='string'&&item.includes('\0'))):typeof value!==s.type.replace('integer','number'))||(s.type==='integer'&&(!Number.isSafeInteger(value)||value<(s.minimum??0)||value>(s.maximum??Infinity)))||(s.enum&&!s.enum.includes(value))) throw Error(formatSchemaValidationError(name,key,value,s));
      }
      for(const key of schema.required??[]) if(!(key in args)) throw Error('Missing '+key);
      if((name==='read_file'||name==='read_files')&&args.crop!==undefined)validateCropBox(args.crop);
      if(name!=='select_workspace'&&args.workspace!==undefined){
        if(workspaces[args.workspace]){
          callRoot=workspaces[args.workspace];
          entry.workspace=args.workspace;
          entry.root=callRoot;
        }else if(mediaMounts[args.workspace]){
          assertAllowedOnReadOnlyMount(args.workspace);
          isReadOnlyMountCall=true;
          callRoot=mediaMounts[args.workspace].path;
          entry.workspace=args.workspace;
          entry.root=callRoot;
        }else{
          throw Error('Workspace is not configured');
        }
      }
      // Refuse all work if the audit destination has become a link or is unwritable.
      if(!isReadOnlyMountCall)await jailedPath(callRoot,'.agents/remote-audit.jsonl');
      const handle=await fs.open(callAudit,'a'); await handle.close();
      checkFollowUps();
      if(!observing){
        await updateFollowUp(()=>{
          const current=followUps.get(callRoot);
          if(current?.status==='active'){
            if(followUpPolicy==='strict'&&now()>=current.dueAt)throw Error(`FOLLOW_UP_REQUIRED: call task_follow_up for ${current.id} with progress and nextStep before further workspace work`);
            return;
          }
          createdFollowUp=true;
          return {id:randomUUID(),root:callRoot,workspace:entry.workspace,status:'active',summary:'Task started: '+name,nextStep:'Report concrete progress, then continue the task',createdAt:now(),updatedAt:now(),dueAt:now()+followUpIntervalMs};
        });
        heartbeat=setInterval(()=>{
          const current=followUps.get(callRoot);
          if(current?.status==='active'&&now()>current.dueAt-60000)current.dueAt=now()+60000;
          publish('tool_running',{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name,summary:'Tool still running or awaiting owner approval'});
        },10000);heartbeat.unref();
      }
      let result;
      const handlerCtx={
        entry,callRoot,callAudit,callCtx,signal,sessionKey,
        root,registryRoot,workspaces,activeWorkspace,serverName,home,installation,peerConfigPath,runner,subagentLauncher,
        isReadOnlyMountCall,
        isClosing:()=>closing,
        getExecutionMode:()=>executionMode,
        setExecutionMode:v=>{executionMode=v;},
        setMemoryBrief:v=>{memoryBrief=v;},
        setMemoryBriefDirty:v=>{memoryBriefDirty=v;},
        setMediaMounts:v=>{mediaMounts=v;},
        getSessionContextBytes:()=>sessionContextBytes,
        setSessionContextBytes:v=>{sessionContextBytes=v;},
        setRecordedInEconomizer:v=>{recordedInEconomizer=v;},
        getHarnessPromise:()=>harnessPromise,
        getAdmissionWritten:()=>admissionWritten,
        setAdmissionWritten:v=>{admissionWritten=v;},
        setSuppressAudit:v=>{suppressAudit=v;},
        setCreatedFreshEnoentEntry:v=>{createdFreshEnoentEntry=v;},
        nativeJobs,followUps,runningCalls,nativeProcesses,tasks,activity,mcpSessions,
        sessionTouchedFiles,sessionVisualGateMap,sessionPeerProgressSig,sessionBootstrapped,
        secretEgressGuard,episodeHarvester,scheduler,approvalController,
        INTERNAL_SYNTAX_CHECK_TOKEN,SUBAGENT_EXEC_TOKEN,
        enoentKey,enoentAuditCache,flushEnoentKey,deferAdmission,record,admissionEntry,
        approvalPolicy,ENOENT_CACHE_MAX,ENOENT_COALESCE_WINDOW_MS,
        jailedPath,approve,redact,now,publish,wakeCloudOnJobDone,persistNativeJobs,liveNativeJobs,jobRecord,
        resolveOriginConvId,execHeadless,launchHeadless,readFiles,checkpoint,streamActivity,
        getMemory,getXerjProvider,getEconomizer,getTools,getSessionSignals,recordSessionSignal,
        recordRecentMedia,recordTouchedForJev,mediaUrl,buildMcpSafeImageBase64,studioViewUrl,buildRecentBundleStudioUrl,
        workspaceStatus,setWorkspaces,buildAgentInstructions,idemJournal,
        isJevGateEnforced,jevTouchKey,jevNotaryUrl,jevVaultDir,_allowTestJevOrigin,
        updateFollowUp,followUpIntervalMs,setCreatedFollowUp:v=>{createdFollowUp=v;},createSwitchyardVgrContext,
        ensureActorBootstrappedBeforeWrite,triggerPeerCoordSync,persistLearnedToMemory
      };
      const domainHandlers=[
        handleMemoryTaskTools,
        handleExecTools,
        handleIdeTools,
        handleFsTools,
        handleSubagentTools,
        handleMediaVision,
        handleBatchAction
      ];
      for(const runHandler of domainHandlers){
        const handled=await runHandler(name,args,handlerCtx);
        if(handled!==null){result=handled;break;}
      }
      if(result===undefined&&(home||canFallbackDshTool(name))&&!nativeTool){
        if(name==='glob'&&callRoot!==root){
          if(!await approve(`DSH action ${JSON.stringify({tool:'glob',args})}`)||closing)throw Error('Owner denied or bridge shutting down');
          const {findWorkspaceFiles}=await import('./src/ide/search-subprocess.mjs');
          const discovery=await findWorkspaceFiles({root:callRoot,pattern:args.pattern??'**/*',maxFiles:200,checkPath:jailedPath,signal});
          result=text(discovery.paths.join('\n'));
        }else{
          const h=home?await harness():null;
          const dispatched=name==='run_command'?'bash':name;
          const {workspace:_ws,...harnessArgs}=args;
          const harnessWriteTarget=['edit','write'].includes(dispatched)?(harnessArgs.file_path||harnessArgs.path):null;
          const hActor=resolveSessionActorId(undefined,sessionKey,'cloud');
          let harnessFirstTouch=null;
          if(harnessWriteTarget){
            if(!callCtx?.isPeerSync){
              const hClaim=await checkSharedClaimConflicts({root:callRoot,actor:hActor,targetPaths:[harnessWriteTarget],allowSameNodeAutoLease:Boolean(callCtx?.statelessCloudTurn),localNode:serverName});
              if(!hClaim.ok)throw Error(`CLAIM_CONFLICT: ${hClaim.message}`);
            }
            harnessFirstTouch=await ensureActorBootstrappedBeforeWrite({callRoot,workspaceName:entry.workspace,actor:hActor,isPeerSync:Boolean(callCtx?.isPeerSync)});
          }
          if(!h){
            if(!canFallbackDshTool(name))throw Error('DSH unavailable: '+harnessError);
            result=await runDshFallbackTool({name,args:harnessArgs,callRoot,jailedPath,approve,closing,signal});
          }else{
            result=await h.call(dispatched,harnessArgs);
          }
          if(result.isError)throw Error(result.content?.map(c=>c.text??'').join('\n')??'Tool failed');
          if(harnessWriteTarget){
            await recordSharedAutoTouch({root:callRoot,jailedPath,actor:hActor,node:serverName,touchedFiles:[harnessWriteTarget],summary:`${dispatched} ${harnessWriteTarget}`,autoLeaseMs:90000}).catch(()=>{});
            void triggerPeerCoordSync(callRoot,entry.workspace,Boolean(callCtx?.isPeerSync));
          }
          if(name==='glob'&&Array.isArray(result.content)){
            result={content:result.content.map(c=>c.type==='text'&&typeof c.text==='string'?{...c,text:c.text.split(/\r?\n/).filter(line=>!/^\.bridge(?:[\\/]|$)/i.test(line.trim())).join('\n')}:c)};
          }else if(harnessFirstTouch&&Array.isArray(result.content)){
            result={content:[...result.content,{type:'text',text:`\n[FIRST_TOUCH_CONTEXT]: ${JSON.stringify(harnessFirstTouch)}`}]};
          }else{
            result={content:result.content};
          }
          if(['job_output','run_command'].includes(name))publish('tool_output',{root:callRoot,workspace:entry.workspace,callId:entry.id,tool:name,summary:redact(result.content?.filter(block=>block.type==='text').map(block=>block.text).join('\n')??'').slice(0,4000)});
        }
      }
      if(result===undefined)throw Error(`Unhandled tool: ${name}`);
      // Encoded downloads must not bypass redaction. Deny rather than corrupt artifacts (only scan text payloads, never binary PNG/MP4/GLB bytes).
      for(const block of result.content??[]){
        if(block.type==='text'&&typeof block.text==='string'){
          try{
            const v=JSON.parse(block.text);
            if(v.encoding==='base64'&&typeof v.data==='string'&&!v.mimeType&&!v.localMedia){
              const buf=Buffer.from(v.data,'base64');
              if(!buf.includes(0)){
                const decoded=buf.toString('utf8');
                if(redact(decoded)!==decoded)throw Error('Download contains a redacted credential');
              }
            }
          }catch(err){if(err.message==='Download contains a redacted credential')throw err;}
        }
      }
      const stateRootForCall=isReadOnlyMountCall?registryRoot:callRoot;
      const targetMemory=await getMemory(stateRootForCall);
      if(!result.isError&&name==='write_file')await targetMemory.recordAutoEpisode({tool:name,files:[args.path],summary:`Wrote ${args.path}`});
      if(!result.isError&&name==='task_plan'&&args.plan?.trim())await targetMemory.recordAutoEpisode({tool:name,files:['TASK_PLAN.md'],summary:'Updated TASK_PLAN.md'});
      if(!result.isError&&name==='batch_action'&&result.content?.[0]?.text){
        let outcome;try{outcome=JSON.parse(result.content[0].text);}catch{}
        const touched=[...new Set([...(outcome?.files_written??[]),...(!outcome?.rolled_back?(outcome?.edits_applied??[]):[]),...(outcome?.plan_updated?['TASK_PLAN.md']:[])])];
        if(touched.length)await targetMemory.recordAutoEpisode({tool:name,files:touched,summary:`Modified ${touched.join(', ')}`});
        if(outcome?.checkpoint)await targetMemory.recordAutoEpisode({tool:'task_checkpoint',summary:args.checkpoint.summary,nextStep:args.checkpoint.nextStep,verification:args.checkpoint.verification??'',updateCheckpoint:false});
        if(outcome?.follow_up)await targetMemory.recordAutoEpisode({tool:'task_follow_up',summary:args.follow_up.summary,nextStep:args.follow_up.nextStep??'',verification:args.follow_up.verification??''});
      }
      if(!result.isError&&name==='task_checkpoint'&&args.action==='save')await targetMemory.recordAutoEpisode({tool:name,summary:args.summary,nextStep:args.nextStep,verification:args.verification??'',updateCheckpoint:false});
      if(!result.isError&&name==='task_follow_up')await targetMemory.recordAutoEpisode({tool:name,summary:args.summary,nextStep:args.nextStep??'',verification:args.verification??''});
      if(callRoot===root&&['write_file','task_plan','batch_action','task_checkpoint','task_follow_up'].includes(name))memoryBriefDirty=true;
      entry.ok=!result.isError;
      const fullText=(result.content??[]).filter(block=>block.type==='text').map(block=>block.text).join('\n');
      const hasImageBlock=(result.content??[]).some(block=>block.type==='image');
      let parsedTextObj=null;
      if(fullText.startsWith('{')){try{parsedTextObj=JSON.parse(fullText);}catch{}}
      if(!entry.ok&&!entry.error){entry.error=redact(extractFailureErrorSummary(parsedTextObj,fullText)).slice(0,1000);}
      const isMediaPayload=Boolean(hasImageBlock||parsedTextObj?.mediaType||parsedTextObj?.mediaFormat||parsedTextObj?.b64Data||parsedTextObj?.storyboardB64||parsedTextObj?.reads?.files?.some(f=>f?.mediaType||f?.b64Data));
      const contextWarm=sessionContextBytes>=120*1024;
      const contextCritical=sessionContextBytes>=250*1024;
      const defaultCap=name==='dsh_exec'?73728:(name==='read_files'||name==='read_file'||name==='batch_action')?65536:(contextCritical?12288:contextWarm?20480:32768);
      const maxInlineChars=Math.max(4096,Number(process.env.BRIDGE_MAX_INLINE_CHARS??defaultCap));
      if(!isMediaPayload&&fullText.length>maxInlineChars&&!['activity_stream','task_checkpoint','task_follow_up','memory_record','workspace_bootstrap'].includes(name)){
        try{
          const dateCode=new Date().toISOString().slice(0,10);
          const cacheRel=`.agents/cache/payloads/${dateCode}-${name}-${entry.id.slice(0,8)}.json`;
          const realRoot=await cachedRootRealpath(stateRootForCall);
          for(const seg of ['.agents','.agents/cache','.agents/cache/payloads']){
            const dirPath=path.join(realRoot,...seg.split('/'));
            try{const st=await fs.lstat(dirPath);if(st.isSymbolicLink()||!st.isDirectory())throw Error('Cache dir symlink denied');}
            catch(err){if(err.code!=='ENOENT')throw err;}
          }
          const cacheAbs=path.join(realRoot,...cacheRel.split('/'));
          await fs.mkdir(path.dirname(cacheAbs),{recursive:true});
          await fs.writeFile(cacheAbs,redact(fullText),'utf8');
          if(targetMemory.pruneProjectCaches)await targetMemory.pruneProjectCaches().catch(()=>{});
          let structuredSummary=null;
          if(parsedTextObj&&typeof parsedTextObj==='object'&&!Array.isArray(parsedTextObj)){
            structuredSummary={};
            for(const k of ['ok','status','exitCode','timedOut','plan_updated','files_written','edits_applied','rolled_back','rollback_reason','diagnostics','quality_gate','pdca','turn_call_count','returned_files','has_more','remaining_paths']){
              if(parsedTextObj[k]!==undefined)structuredSummary[k]=parsedTextObj[k];
            }
          }
          const offloaded=enrichSpillPayload({
            offloadedToLocalCache:true,
            tool:name,
            cachePath:cacheRel,
            originalChars:fullText.length,
            isError:Boolean(result.isError),
            ...(structuredSummary&&Object.keys(structuredSummary).length?{summary:structuredSummary}:{}),
            preview:fullText.slice(0,contextCritical?1200:2400),
            hint:`Full output (${fullText.length} chars) cached in local project at ${cacheRel} to prevent browser tab memory & token accumulation. Use read_files({ paths: ["${cacheRel}"], start_line: 1, end_line: 120 }) to inspect slices, or memory_record({ action: "compact_context" | "sync_notebook" }) to compact or dispatch to Gemini Notebook.`
          },fullText,cacheRel,entry.id);
          result={...text(offloaded),isError:Boolean(result.isError)};
        }catch{}
      }
      const repeatWarning=repeatToolTracker.observe({sessionKey,toolName:name,args,ok:entry.ok});
      if(repeatWarning){
        result=attachAdvisoryNotice(result,'_loopHygiene',repeatWarning.advisory);
      }
      const inlineText=(result.content??[]).filter(block=>block.type==='text').map(block=>block.text).join('\n');
      const responseBytes=Buffer.byteLength(inlineText,'utf8');
      sessionContextBytes+=responseBytes;
      entry.responseBytes=responseBytes;
      const autoCompactThreshold=Math.max(32768,Number(process.env.BRIDGE_AUTO_COMPACT_BYTES??256000));
      const carbonWarnThreshold=Math.floor(autoCompactThreshold*0.60);
      if(sessionContextBytes>=carbonWarnThreshold&&sessionContextBytes<autoCompactThreshold&&!['activity_stream','task_checkpoint','task_follow_up','memory_record'].includes(name)){
        const warnBucket=Math.floor(sessionContextBytes/65536);
        if(sessionHandoffWarnBucket.get(sessionKey)!==warnBucket){
          sessionHandoffWarnBucket.set(sessionKey,warnBucket);
          const warnBanner=`[HANDOFF_RECOMMENDED: ${Math.round(sessionContextBytes/1024)}KB/${Math.round(autoCompactThreshold/1024)}KB session payload — save checkpoint and open a fresh chat tab with workspace_bootstrap({ workspace: "${entry.workspace}", compact: true }) to prevent Carbon blank-thinking lockup.]`;
          if(Array.isArray(result.content)){
            const firstTextIdx=result.content.findIndex(block=>block?.type==='text'&&typeof block.text==='string');
            if(firstTextIdx>=0){
              const prevTxt=result.content[firstTextIdx].text;
              if(prevTxt.trim().startsWith('{')&&prevTxt.trim().endsWith('}')){
                try{const parsedObj=JSON.parse(prevTxt);if(parsedObj&&typeof parsedObj==='object'&&!Array.isArray(parsedObj))result.content[firstTextIdx]={...result.content[firstTextIdx],text:JSON.stringify({...parsedObj,_handoffWarning:warnBanner})};}catch{}
              }
            }
          }
        }
      }
      if(sessionContextBytes>=autoCompactThreshold&&!['activity_stream','task_checkpoint','task_follow_up','memory_record'].includes(name)){
        try{
          const compactedBytes=sessionContextBytes;
          const digest=await targetMemory.buildNotebookDigest();
          if(targetMemory.pruneProjectCaches)await targetMemory.pruneProjectCaches().catch(()=>{});
          sessionContextBytes=0;
          if(callRoot===root)memoryBriefDirty=true;
          publish('context_auto_compacted',{root:callRoot,workspace:entry.workspace,previousBytes:compactedBytes,digestPath:digest.digestPath});
          if(Array.isArray(result.content)){
            const compactBanner=`[AUTO_COMPACTED: ${Math.round(compactedBytes/1024)}KB -> 0KB | digest=${digest.digestPath} | Open a fresh chat tab and call workspace_bootstrap({ workspace: "${entry.workspace}" }) or memory_record({ action: "sync_notebook" }) to keep browser tab memory minimal.]`;
            const firstTextIdx=result.content.findIndex(block=>block?.type==='text'&&typeof block.text==='string');
            if(firstTextIdx>=0){
              const prevTxt=result.content[firstTextIdx].text;let mergedTxt=`${prevTxt}\n\n---\n${compactBanner}`;if(prevTxt.trim().startsWith('{')&&prevTxt.trim().endsWith('}')){try{const parsedObj=JSON.parse(prevTxt);if(parsedObj&&typeof parsedObj==='object'&&!Array.isArray(parsedObj))mergedTxt=JSON.stringify({...parsedObj,_autoCompacted:compactBanner});}catch{}}result.content[firstTextIdx]={...result.content[firstTextIdx],text:mergedTxt};
            }else{
              result.content.push({type:'text',text:compactBanner});
            }
          }
        }catch{}
      }else if(sessionContextBytes>=Math.floor(autoCompactThreshold*0.85)&&!['activity_stream','task_checkpoint','task_follow_up','memory_record'].includes(name)){
        try{await targetMemory.buildNotebookDigest();}catch{}
      }
      entry.summary=redact(inlineText).slice(0,2000);
      try{
        const filesArg=Array.isArray(args.paths)?args.paths:typeof args.path==='string'?[args.path]:[];
        await targetMemory.recordActivityLog({
          node: serverName || 'Local MCP',
          workspace: entry.workspace,
          agentId: args.agentId || 'cloud-agent',
          tool: name,
          files: filesArg,
          ok: entry.ok,
          summary: entry.summary.slice(0, 300),
          rawOutput: fullText
        });
      }catch{}
      return redact(withFollowUp(result,callRoot,{created:createdFollowUp,structured:['activity_stream','task_follow_up','task_checkpoint'].includes(name)}));
    } catch(e) {
      entry.error=redact(String(e.message)).slice(0,4000);
      // Failed and denied work must also require an explicit progress or blocked report.
      throw Error(redact(withFollowUp(text(entry.error),callRoot,{created:createdFollowUp})).content.map(block=>block.text).join('\n'));
    }
    finally {
      clearInterval(heartbeat);runningCalls.delete(entry.id);activeActivityStreams.delete(entry.id);
      if(name!=='activity_stream'){
        lastToolCompletedAt=now();lastCompletedTool=name;lastToolWorkspace=entry.workspace||activeWorkspace||'';lastToolConvId=resolveOriginConvId(entry.workspace||activeWorkspace||'');
        if(!recordedInEconomizer){
          try{
            const econRoot=isReadOnlyMountCall?registryRoot:callRoot;
            const singleSnap=getEconomizer(econRoot).recordTurnOutcome({
              sessionId:sessionKey,
              toolName:name,
              args,
              ok:Boolean(entry.ok),
              errorText:entry.error||'',
              availableToolNames:cachedDynamicBaseTools?cachedDynamicBaseTools.map(t=>t.name):[]
            });
            if(singleSnap.promotedFact)void getEconomizer(econRoot).maybeAutoClusterInstincts({ledgerRoot:econRoot,skillsRoot:root}).catch(()=>{});
            void episodeHarvester.observeCall({sessionId:sessionKey,workspace:entry.workspace||activeWorkspace||'mcp',root:econRoot,toolName:name,args,ok:Boolean(entry.ok),errorText:entry.error||''}).catch(()=>{});
          }catch{}
        }
      }
      try{
        if(!suppressAudit){
          if(deferAdmission&&!admissionWritten){
            if(enoentKey&&!createdFreshEnoentEntry)await flushEnoentKey(enoentKey);
            admissionWritten=true;
            await record(admissionEntry,callRoot,callAudit);
          }
          const startMs=Date.parse(entry.time||'');
          const durationMs=Number.isFinite(startMs)?Math.max(0,now()-startMs):undefined;
          await record({...entry,phase:'completion',...(durationMs!==undefined?{durationMs}:{}),...(entry.responseBytes!==undefined?{responseBytes:entry.responseBytes}:{})},callRoot,callAudit);
        }
      }finally{inFlight--;}
    }
  }
  let modules=Promise.all([sdk('@modelcontextprotocol/sdk','/server/index.js',home),sdk('@modelcontextprotocol/sdk','/server/streamableHttp.js',home),sdk('@modelcontextprotocol/sdk','/types.js',home)]).catch(()=>{modules=undefined;});
  const mcpSessions=new Map();
  const detectIdeClientProfile=clientName=>{
    const s=String(clientName||'');
    return /(antigravity|agy|codex|claude|cursor|windsurf|vscode|zed|goose|cline|continue)/i.test(s)&&!/\bgemini\b/i.test(s);
  };
  const {listSkillPrompts,buildMcpResources,readMcpResource}=createMcpResourceCatalog({
    installation,getRoot:()=>root,getActiveWorkspace:()=>activeWorkspace,
    extractPromptVariables,getTaskPlan:()=>bridge.getTaskPlan(),getMemory,
    workspaceStatus,getEconomizer,getTools,getFixLedgerStats,searchFixLedger,collectMeshTelemetry:collectLocalTelemetry
  });
  const authRateLimiter=createAuthRateLimiter({maxFailures:Number(process.env.BRIDGE_MAX_AUTH_FAILURES_PER_MIN||24),windowMs:60000,now});
  const server=http.createServer(async(req,res)=>{
    const reqRemote=String(req.socket?.remoteAddress||'');
    const clientIp=String(req.headers['cf-connecting-ip']||req.headers['x-forwarded-for']||reqRemote).split(',')[0].trim()||reqRemote;
    const isLoopbackReq=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(reqRemote);
    const isProxiedReq=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']||req.headers['x-real-ip']||req.headers['cf-connecting-ip']||req.headers.forwarded||req.headers.via);
    const reqUa=String(req.headers['user-agent']||'');
    const rawReqUrl=String(req.url||'/');
    const isSameOriginFrameOk=rawReqUrl.startsWith('/media/')||rawReqUrl.startsWith('/studio-view')||rawReqUrl.startsWith('/mobile-gallery');
    applyHardenedSecurityHeaders(res,{allowSameOriginFrame:isSameOriginFrameOk});
    const isRootHealthLog=(req.method==='GET'||req.method==='HEAD')&&(rawReqUrl==='/'||rawReqUrl.startsWith('/?')||rawReqUrl==='/health'||rawReqUrl.startsWith('/health?'));
    const silenceHealthLog=isLoopbackReq&&isRootHealthLog&&!req.headers.origin&&(!isProxiedReq||/^node\b/i.test(reqUa));
    const reqStartedAt=Date.now();
    if(!silenceHealthLog){
      console.log(`[BRIDGE_REQ] ${req.method} ${redactHttpUrlForLog(req.url)} (from=${req.socket?.remoteAddress} origin=${req.headers.origin??'-'} ua=${String(req.headers['user-agent']??'-').slice(0,100)})`);
    }
    res.once('finish',()=>{
      const dur=Date.now()-reqStartedAt;
      if(res.statusCode>=400||dur>=3000){
        console.log(`[BRIDGE_RES] ${req.method} ${redactHttpUrlForLog(req.url)} status=${res.statusCode} dur=${dur}ms`);
      }
    });
    if(!isLoopbackReq||isProxiedReq){
      if(authRateLimiter.isBlocked(clientIp)){
        res.writeHead(429,{'Content-Type':'application/json','Cache-Control':'no-store','Retry-After':'60'}).end(JSON.stringify({error:'Too many failed authentication attempts; retry in 60 seconds'}));
        return;
      }
    }
    const rawReqOrigin=req.headers.origin||'';
    const isSameTunnelStudioPost=rawReqUrl.startsWith('/autopilot/annotate')&&isSameHostHttpsOrigin(rawReqOrigin,req.headers['x-forwarded-host']||req.headers.host);
    const isTrustedCorsOrigin=!rawReqOrigin||rawReqOrigin==='https://gemini.google.com'||rawReqOrigin.startsWith('chrome-extension://')||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(rawReqOrigin)||(getConfiguredOrigin()&&rawReqOrigin===getConfiguredOrigin())||isSameTunnelStudioPost;
    res.setHeader('Access-Control-Allow-Origin', !rawReqOrigin ? '*' : (isTrustedCorsOrigin ? rawReqOrigin : 'null'));
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS, HEAD, DELETE');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('Access-Control-Expose-Headers', '*');
    if(req.method==='OPTIONS') {
      if(rawReqOrigin&&!isTrustedCorsOrigin){res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Untrusted browser Origin denied'}));return;}
      res.writeHead(204).end();return;
    }
    if(rawReqOrigin&&!isTrustedCorsOrigin){
      res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Untrusted browser Origin denied'}));
      return;
    }
    let reqUrl;
    try { reqUrl=new URL(req.url??'/','http://localhost'); }
    catch { res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Invalid request URL'}));return; }
    const pathname=reqUrl.pathname.replace(/\/+$/,'')||'/';
    const secretBuf=Buffer.from(currentSecret);
    const matchesSecret=val=>{
      if(typeof val!=='string')return false;
      const b=Buffer.from(val.trim().toLowerCase());
      return b.length===secretBuf.length&&timingSafeEqual(b,secretBuf);
    };
    let authorized=false;
    if(serveMcpIcon(pathname,req,res))return;
    const buildServerInfo=()=>{
      const suite=getMcpNodeIconSuite(serverName);
      let pubOrigin=(getConfiguredOrigin()||publicHost||'').replace(/\/+$/,'');
      if(!pubOrigin){
        try{
          const dbFile=path.join(registryRoot,'.agents','dibridge.json');
          if(fsSync.existsSync(dbFile)){
            const dbCfg=JSON.parse(fsSync.readFileSync(dbFile,'utf8').replace(/^\uFEFF/,''));
            const dom=String(dbCfg?.selfNode?.domain||'').trim().replace(/^https?:\/\//i,'').replace(/\/+$/,'');
            if(dom&&/^[a-z0-9.-]+$/i.test(dom))pubOrigin=`https://${dom}`;
          }
        }catch{}
      }
      const httpsIconUrl=/^https:\/\//i.test(pubOrigin)?`${pubOrigin}/icon.png?node=${suite.nodeId}`:'';
      const info={
        name:serverName,
        title:suite.nodeId===2?'Local MCP 2':'Local MCP',
        version:'1.0.0',
        description:'Personal Computer workspace, local filesystem, XERJ search, and Docker sandbox bridge',
        icon:suite.pngDataUri,
        ...(httpsIconUrl?{iconUrl:httpsIconUrl,logoUrl:httpsIconUrl}:{}),
        icons:[
          ...(httpsIconUrl?[{src:httpsIconUrl,mimeType:'image/png',sizes:['64x64']}]:[]),
          {src:suite.pngDataUri,mimeType:'image/png',sizes:['64x64']},
          {src:suite.dataUri,mimeType:'image/svg+xml',sizes:['any','64x64']}
        ]
      };
      return info;
    };
    if((pathname==='/'||pathname==='/health') && (req.method==='GET'||req.method==='HEAD')){
      const srvInfo=buildServerInfo();
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({ok:true,status:'online',transport:'streamable-http',server:serverName,title:srvInfo.title,version:'1.0.0',icon:srvInfo.icon,iconUrl:srvInfo.iconUrl||srvInfo.icon,icons:srvInfo.icons}));
      return;
    }
    if(pathname==='/hq/workspace-meta' && req.method==='GET'){
      const metaAuth=req.headers.authorization??'';
      const isPeerHop=req.headers['x-dibridge-media-hop']==='1'&&metaAuth.startsWith('Bearer ')&&matchesSecret(metaAuth.slice(7));
      if(!isPeerHop&&!isLoopbackReq){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      const IGNORED=new Set(['.agents','.git','node_modules','.vscode','.idea','__pycache__','.mcp','.artifacts','thumbs.db','desktop.ini','.ds_store']);
      const workspaceMeta={};
      for(const [wsKey,rawDir] of Object.entries(workspaces||{})){
        const dirStr=typeof rawDir==='string'?rawDir.trim():(rawDir?.root?String(rawDir.root).trim():'');
        if(!dirStr)continue;
        let existsOnDisk=false,createdAtMs=null,lastActivityMs=null;
        try{
          const st=fsSync.statSync(dirStr);
          existsOnDisk=true;
          const cands=[st.birthtimeMs,st.ctimeMs,st.mtimeMs].filter(v=>Number.isFinite(v)&&v>946684800000);
          if(cands.length)createdAtMs=Math.min(...cands);
          let maxUser=0;
          try{
            for(const ent of fsSync.readdirSync(dirStr,{withFileTypes:true})){
              const low=ent.name.toLowerCase();
              if(IGNORED.has(low)||low.startsWith('.mcp'))continue;
              try{const est=fsSync.statSync(path.join(dirStr,ent.name));if(Number.isFinite(est.mtimeMs)&&est.mtimeMs>maxUser)maxUser=est.mtimeMs;}catch{}
            }
          }catch{}
          lastActivityMs=maxUser>0?maxUser:(Number.isFinite(st.mtimeMs)&&st.mtimeMs>946684800000?st.mtimeMs:null);
        }catch{}
        workspaceMeta[wsKey]={path:dirStr,existsOnDisk,createdAtMs,lastActivityMs};
      }
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({ok:true,hostname:os.hostname(),workspaceMeta}));
      return;
    }
    if(pathname.startsWith('/hq/mobile/')){
      const corsHeaders={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type, X-MCP-Mobile, X-MCP-Dashboard','Cache-Control':'no-store'};
      if(req.method==='OPTIONS'){
        res.writeHead(204,corsHeaders).end();
        return;
      }
      const mobAuth=req.headers.authorization??'';
      const mobAuthed=(mobAuth.startsWith('Bearer ')&&matchesSecret(mobAuth.slice(7)))||isLoopbackReq;
      if(!mobAuthed){
        res.writeHead(401,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:'Unauthorized: valid Bearer token required'}));
        return;
      }
      const guiPort=Number(process.env.GUI_PORT||8788);
      if(pathname==='/hq/mobile/overview'&&req.method==='GET'){
        const refreshQ=reqUrl.searchParams.get('refresh')==='1'?'?refresh=1':'';
        try{
          const ac=new AbortController();
          const tmr=setTimeout(()=>ac.abort(),4500);
          const upstream=await fetch(`http://127.0.0.1:${guiPort}/api/hq/overview${refreshQ}`,{headers:{Accept:'application/json'},signal:ac.signal});
          clearTimeout(tmr);
          const txt=await upstream.text();
          res.writeHead(upstream.status,{'Content-Type':'application/json',...corsHeaders}).end(txt);
        }catch(err){
          const fallback={
            ok:true,
            bridgeOnly:true,
            degradedReason:String(err?.message||err||'gui_unreachable'),
            hostname:os.hostname(),
            serverName,
            activeWorkspace,
            servers:[{id:'self',host:os.hostname(),label:`@Local MCP · ${os.hostname()}`,online:true,rttMs:1,activeWorkspace}],
            projects:[],
            connections:[],
            windows:[],
            updatedAt:new Date().toISOString()
          };
          res.writeHead(200,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify(fallback));
        }
        return;
      }
      if(pathname==='/hq/mobile/logs'&&req.method==='GET'){
        const qs=new URLSearchParams({
          project:reqUrl.searchParams.get('project')||'all',
          limit:String(Math.max(1,Math.min(200,Number(reqUrl.searchParams.get('limit')||60)))),
          ...(reqUrl.searchParams.get('q')?{q:reqUrl.searchParams.get('q')}:{})
        });
        try{
          const ac=new AbortController();
          const tmr=setTimeout(()=>ac.abort(),4500);
          const upstream=await fetch(`http://127.0.0.1:${guiPort}/api/hq/logs?${qs.toString()}`,{headers:{Accept:'application/json'},signal:ac.signal});
          clearTimeout(tmr);
          const txt=await upstream.text();
          res.writeHead(upstream.status,{'Content-Type':'application/json',...corsHeaders}).end(txt);
        }catch(err){
          res.writeHead(502,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:String(err?.message||err)}));
        }
        return;
      }
      if(pathname==='/hq/mobile/restart'&&req.method==='POST'){
        if(req.headers['x-mcp-mobile']!=='1'){
          res.writeHead(403,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:'Missing X-MCP-Mobile: 1 header'}));
          return;
        }
        let rawBody='';
        for await(const chunk of req){rawBody+=chunk;if(rawBody.length>16384){res.writeHead(413,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:'Payload too large'}));return;}}
        let body={};
        if(rawBody.trim()){try{body=JSON.parse(rawBody);}catch{res.writeHead(400,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:'Invalid JSON'}));return;}}
        const targetRaw=String(body?.target||'self').trim();
        const selfHost=os.hostname();
        const isSelf=!targetRaw||targetRaw.toLowerCase()==='self'||targetRaw.toLowerCase()===selfHost.toLowerCase();
        if(!isSelf){
          res.writeHead(404,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:`Multi-PC peer restart relay is disabled in single-PC mode (target: ${targetRaw})`}));
          return;
        }
        try{
          const ac=new AbortController();
          const tmr=setTimeout(()=>ac.abort(),8000);
          const upstream=await fetch(`http://127.0.0.1:${guiPort}/api/restart`,{
            method:'POST',
            headers:{'Content-Type':'application/json','X-MCP-Dashboard':'1','X-MCP-Mobile-Restart':'1'},
            body:JSON.stringify({force:Boolean(body.force),drainMs:Number(body.drainMs)||4000}),
            signal:ac.signal
          });
          clearTimeout(tmr);
          const txt=await upstream.text();
          res.writeHead(upstream.status,{'Content-Type':'application/json',...corsHeaders}).end(txt);
        }catch(err){
          res.writeHead(502,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:`Local GUI restart unreachable: ${String(err?.message||err)}`}));
        }
        return;
      }
      res.writeHead(404,{'Content-Type':'application/json',...corsHeaders}).end(JSON.stringify({ok:false,error:'Unknown mobile HQ route'}));
      return;
    }
    if(pathname==='/autopilot/nudge' && (req.method==='GET'||req.method==='HEAD'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const nudgeAuth=req.headers.authorization??'';
      const isPeerHop=req.headers['x-dibridge-media-hop']==='1'&&nudgeAuth.startsWith('Bearer ')&&matchesSecret(nudgeAuth.slice(7));
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']);
      const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      if(!isPeerHop&&(!isLoopbackSocket||isProxied||!allowedOrigin)){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'GET, HEAD, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).end();
        return;
      }
      if(!isPeerHop)void syncPeerRecentMedia();
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'});
      const sinceMediaId=Number(reqUrl.searchParams.get('sinceMediaId')||0);
      const wsFilter=reqUrl.searchParams.get('ws')||'';
      const convId=reqUrl.searchParams.get('conv')||'';
      const tabId=reqUrl.searchParams.get('tab')||'';
      const omitDataUri=reqUrl.searchParams.get('omitDataUri')==='1'||(Boolean(tabId)&&reqUrl.searchParams.get('includeDataUri')!=='1');
      const generating=reqUrl.searchParams.get('gen')==='1';
      const connectors=reqUrl.searchParams.get('conn')||'';
      const tabWs=reqUrl.searchParams.get('tabWs')||wsFilter;
      const tabUrl=reqUrl.searchParams.get('url')||'';
      const ownedJobs=reqUrl.searchParams.get('jobs')||'';
      res.end(req.method==='HEAD'?'':JSON.stringify(getAutopilotNudge({sinceMediaId,workspace:wsFilter,localOnly:isPeerHop,omitDataUri,convId,tabId,generating,connectors,tabWs,tabUrl,ownedJobs})));
      return;
    }
    if(pathname==='/autopilot/schedules/due' && (req.method==='GET'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']);
      const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      if(!isLoopbackSocket||isProxied||!allowedOrigin){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).end();
        return;
      }
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify({...scheduler.getDueSummaryForBackground({serverNow:now()}),browserCleanse:getBrowserCleanseState()}));
      return;
    }
    if(pathname==='/autopilot/cleanse' && (req.method==='POST'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']);
      const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      if(!isLoopbackSocket||isProxied||!allowedOrigin){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).end();
        return;
      }
      let raw='';for await(const ch of req){raw+=ch;if(raw.length>4096)break;}
      let body={};try{body=raw.trim()?JSON.parse(raw):{};}catch{}
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify(requestBrowserCleanse(body)));
      return;
    }
    if(pathname==='/autopilot/schedule-ack' && (req.method==='POST'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']);
      const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      if(!isLoopbackSocket||isProxied||!allowedOrigin){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).end();
        return;
      }
      try{
        let raw='';
        for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Payload too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        const out=scheduler.ackScheduledRun(body);
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify(out));
      }catch(err){
        res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify({ok:false,error:String(err?.message||err)}));
      }
      return;
    }
    if(pathname==='/autopilot/ack' && (req.method==='POST'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']);
      const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      if(!isLoopbackSocket||isProxied||!allowedOrigin){
        res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
        return;
      }
      if(req.method==='OPTIONS'){
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin'}).end();
        return;
      }
      try{
        let raw='';
        for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Payload too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        const ack=ackAutopilotNudge({nudgeId:body.nudgeId,deliveryId:body.deliveryId||'',conversationId:body.conversationId||'',tabId:body.tabId||''});
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify(ack));
      }catch(err){
        res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify({ok:false,error:String(err?.message||err)}));
      }
      return;
    }
    if(pathname==='/autopilot/annotate' && (req.method==='POST'||req.method==='OPTIONS')){
      const reqOrigin=req.headers.origin||'';
      const isLoopbackSocket=['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const isProxied=Boolean(req.headers['tailscale-user-login']||req.headers['x-forwarded-for']||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']||req.headers['x-real-ip']||req.headers['cf-connecting-ip']);
      const isDirectLocal=isLoopbackSocket&&!isProxied;
      const allowedLocalOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
      const sameTunnelOrigin=isSameHostHttpsOrigin(reqOrigin,req.headers['x-forwarded-host']||req.headers.host);
      if(req.method==='OPTIONS'){
        if(!isDirectLocal&&!sameTunnelOrigin&&reqOrigin!=='https://gemini.google.com'){
          res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'Forbidden'}));
          return;
        }
        res.writeHead(204,{'Access-Control-Allow-Origin':reqOrigin||'*','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization, X-Bridge-Secret, X-MCP-Extension','Vary':'Origin'}).end();
        return;
      }
      try{
        let raw='';
        for await(const chunk of req){raw+=chunk;if(raw.length>45*1024*1024)throw Error('Annotation payload exceeds 32 MiB limit');}
        const body=raw.trim()?JSON.parse(raw):{};
        const authHdr=String(req.headers.authorization||'');
        const hasBearerOrSecret=(authHdr.startsWith('Bearer ')&&matchesSecret(authHdr.slice(7)))||matchesSecret(req.headers['x-bridge-secret']);
        const targetAnnotWs=(typeof body.workspace==='string'&&body.workspace.trim())?body.workspace.trim():activeWorkspace;
        const hasValidStudioSig=verifyStudioAnnotateSig(currentSecret,targetAnnotWs,body.studioSig);
        if(!(isDirectLocal&&allowedLocalOrigin)&&!hasBearerOrSecret&&!hasValidStudioSig){
          authRateLimiter.recordFailure(clientIp);
          res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({ok:false,error:'Unauthorized remote annotation: valid studioSig or Bearer token required'}));
          return;
        }
        const saved=await saveMediaAnnotation(body);
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify(saved));
      }catch(err){
        res.writeHead(400,{'Content-Type':'application/json','Cache-Control':'no-store','Access-Control-Allow-Origin':reqOrigin||'*','Vary':'Origin'}).end(JSON.stringify({ok:false,error:String(err?.message||err)}));
      }
      return;
    }
    if(await handleBridgeStudioAndMediaHttp({pathname,req,res,reqUrl,installation,getWorkspaces:getCombinedWorkspaces,getActiveWorkspace:()=>activeWorkspace,getRoot:()=>root,getSecret:()=>currentSecret,matchesSecret,parseStudioViewItems,studioViewSig,mediaSig,isSensitiveInternalMediaPath,jailedPath,renderStudioViewHtml,needsImageWebOptimization,getCompressedMediaPreview,ensureBrowserPlayableMp4,streamMediaResponse}))return;
    if(pathname.startsWith('/.well-known/')){res.writeHead(404,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({error:'OAuth/OIDC discovery not configured; use direct URL secret or Bearer token'}));return;}
    if(pathname.startsWith('/mcp/')){
      const pathToken=pathname.slice('/mcp/'.length);
      if(matchesSecret(pathToken))authorized=true;
    }
    if(!authorized&&(pathname==='/mcp'||pathname.startsWith('/mcp/'))){
      const auth=req.headers.authorization??'';
      if(auth.startsWith('Bearer ')&&matchesSecret(auth.slice(7)))authorized=true;
      if(!authorized&&matchesSecret(req.headers['x-api-key']))authorized=true;
      if(!authorized&&matchesSecret(req.headers['x-bridge-secret']))authorized=true;
      if(!authorized&&matchesSecret(reqUrl.searchParams.get('secret')||reqUrl.searchParams.get('token')||reqUrl.searchParams.get('key')))authorized=true;
    }
    if(!authorized) {
      if((!isLoopbackReq||isProxiedReq)&&(pathname==='/mcp'||pathname.startsWith('/mcp/')))authRateLimiter.recordFailure(clientIp);
      res.writeHead(404).end();return;
    }
    authRateLimiter.recordSuccess(clientIp);
    const incomingSessionId=typeof req.headers['mcp-session-id']==='string'&&/^[a-zA-Z0-9._-]{1,128}$/.test(req.headers['mcp-session-id'].trim())?req.headers['mcp-session-id'].trim():undefined;
    if(incomingSessionId){
      res.setHeader('Mcp-Session-Id',incomingSessionId);
      delete req.headers['mcp-session-id'];
      for(let i=req.rawHeaders.length-2;i>=0;i-=2)if(req.rawHeaders[i].toLowerCase()==='mcp-session-id')req.rawHeaders.splice(i,2);
    }
    if(req.method==='DELETE'){
      if(incomingSessionId){mcpSessions.delete(incomingSessionId);clearSessionSkills(incomingSessionId);}
      res.writeHead(204,{'Cache-Control':'no-store'}).end();
      return;
    }
    if(req.method!=='POST' && req.method!=='GET' && req.method!=='HEAD') {res.writeHead(405,{'Allow':'POST, GET, OPTIONS, HEAD, DELETE'}).end();return;}
    if(!getConfiguredOrigin()){
      const trustProxy=process.env.BRIDGE_TRUST_PROXY==='1'&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress);
      const rawHost=(trustProxy&&typeof req.headers['x-forwarded-host']==='string'?req.headers['x-forwarded-host'].split(',')[0]:req.headers.host)?.trim();
      if(rawHost&&/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost)&&!/^(127\.0\.0\.1|localhost|::1|\[::1\])(?::\d+)?$/i.test(rawHost)){
        const rawProto=trustProxy&&typeof req.headers['x-forwarded-proto']==='string'?req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase():'https';
        const proto=rawProto==='http'||rawProto==='https'?rawProto:'https';
        publicHost=`${proto}://${rawHost}`;
      }
    }
    let effectiveSessionId=incomingSessionId;
    const isGoogleCloudReq=/^Google\b/i.test(reqUa)||(isProxiedReq&&!/^(?:node|curl|python|go-http)/i.test(reqUa));
    const createConfiguredMcpServer=async(sessionProfile='cloud',protocolVersion='2025-11-25')=>{
      modules??=Promise.all([sdk('@modelcontextprotocol/sdk','/server/index.js',home),sdk('@modelcontextprotocol/sdk','/server/streamableHttp.js',home),sdk('@modelcontextprotocol/sdk','/types.js',home)]);
      const [{Server},{StreamableHTTPServerTransport},{ListToolsRequestSchema,CallToolRequestSchema,ListResourcesRequestSchema,ReadResourceRequestSchema,ListPromptsRequestSchema,GetPromptRequestSchema}]=await modules;
      if(!memoryBrief)memoryBrief=await memory.buildBrief();
      const mcp=new Server(buildServerInfo(),{capabilities:{tools:{},resources:{},prompts:{}},instructions:buildAgentInstructions()});
      mcp.setRequestHandler(ListToolsRequestSchema,async()=>{
        const sessRec=effectiveSessionId?mcpSessions.get(effectiveSessionId):null;
        const urlProfile=(()=>{try{return new URL(req.url||'/','http://127.0.0.1').searchParams.get('profile');}catch{return null;}})();
        const validProfiles=new Set(['core','full','cloud','cloud_fast','code_mode','freehand','ide']);
        const effectiveProfile=(urlProfile&&validProfiles.has(urlProfile))
          ? urlProfile
          : (validProfiles.has(sessionProfile) ? sessionProfile : defaultToolProfile);
        const keepFull=Boolean(sessRec?.hadFullCatalog||sessRec?.statelessCloudTurn||isGoogleCloudReq||(effectiveProfile==='cloud'&&req.headers['x-mcp-allow-pruned']!=='1'));
        const baseTools=effectiveProfile==='ide'
          ? await getTools({profile:'ide',includePruned:Boolean(sessRec?.hadFullCatalog)})
          : (await getTools({profile:effectiveProfile,includePruned:keepFull})).map(t=>({...t,annotations:readAnno}));
        const schemaProf=effectiveProfile==='code_mode'?'code_mode':effectiveProfile;
        return decorateListWithCacheMeta({tools:attachOutputSchemasForV2(baseTools,protocolVersion,schemaProf)},protocolVersion);
      });
      mcp.setRequestHandler(CallToolRequestSchema,async({params},extra)=>{
        const progressToken=params?._meta?.progressToken??extra?._meta?.progressToken;
        let unsubProgress=null;
        let progressStep=1;
        if(progressToken!==undefined){
          void mcp.notification({method:'notifications/progress',params:{progressToken,progress:0.1,total:1,message:`Running ${params.name}`}}).catch(()=>{});
          unsubProgress=subscribeActivity(ev=>{
            if(ev.tool===params.name&&['tool_running','tool_output'].includes(ev.type)){
              progressStep=Math.min(0.9,progressStep*0.85+0.1);
              void mcp.notification({method:'notifications/progress',params:{progressToken,progress:Number(progressStep.toFixed(2)),total:1,message:String(ev.summary||params.name).slice(0,160)}}).catch(()=>{});
            }
          });
        }
        try{
          const sessRec=effectiveSessionId?mcpSessions.get(effectiveSessionId):null;
          const statelessCloudTurn=Boolean(isGoogleCloudReq||(sessionProfile==='cloud'&&(!effectiveSessionId||sessRec?.statelessCloudTurn)));
          const out=await call(params.name,params.arguments,extra.signal,{
            sessionId:effectiveSessionId||'default',
            isPeerForward:req.headers['x-bridge-peer-forward']==='1',
            isPeerSync:req.headers['x-bridge-peer-sync']==='1',
            isGoogleCloud:isGoogleCloudReq,
            statelessCloudTurn
          });
          if(progressToken!==undefined){
            void mcp.notification({method:'notifications/progress',params:{progressToken,progress:1,total:1,message:`Completed ${params.name}`}}).catch(()=>{});
          }
          return attachStructuredOutput(params.name,out,protocolVersion);
        }catch(e){
          return {...text(e.message),isError:true};
        }finally{
          if(unsubProgress)unsubProgress();
        }
      });
      mcp.setRequestHandler(ListResourcesRequestSchema,async()=>decorateListWithCacheMeta({resources:buildMcpResources()},protocolVersion));
      mcp.setRequestHandler(ReadResourceRequestSchema,async({params})=>readMcpResource(params?.uri));
      mcp.setRequestHandler(ListPromptsRequestSchema,async()=>{
        const list=await listSkillPrompts();
        return {prompts:list.map(({_filePath,_skillDir,_chainsTo,_variables,...pub})=>pub)};
      });
      mcp.setRequestHandler(GetPromptRequestSchema,async({params})=>{
        const list=await listSkillPrompts();
        const found=list.find(p=>p.name===params?.name);
        if(!found)throw Error(`Unknown skill prompt: ${params?.name}`);
        const rawSkill=await fs.readFile(found._filePath,'utf8');
        const rendered=substitutePromptVariables(rawSkill,params?.arguments||{});
        return {
          description:found.description,
          messages:[{role:'user',content:{type:'text',text:rendered}}]
        };
      });
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      active.add(mcp);
      res.once('close',()=>{active.delete(mcp);void mcp.close();});
      await mcp.connect(transport);
      return {mcp,transport};
    };
    const resolveSessionProfile=()=>{if(incomingSessionId&&mcpSessions.get(incomingSessionId)?.profile)return mcpSessions.get(incomingSessionId).profile;const hp=String(req.headers['x-mcp-client-profile']||'').trim().toLowerCase();if(['core','full','cloud','ide','code_mode','cloud_fast','freehand'].includes(hp))return hp;try{const qp=new URL(req.url||'/','http://127.0.0.1').searchParams.get('profile');if(['core','full','cloud','code_mode','cloud_fast','ide','freehand'].includes(qp))return qp;}catch{}return defaultToolProfile;};
    keepEventStreamAlive(res);
    if(req.method==='GET'||req.method==='HEAD'){
      if(req.headers.accept?.includes('text/event-stream')){
        try {
          const origWriteHead=res.writeHead.bind(res);
          let ssePingSent=false;
          res.writeHead=(...args)=>{
            const out=origWriteHead(...args);
            if(!ssePingSent&&!res.writableEnded&&String(res.getHeader('content-type')||'').includes('text/event-stream')){
              ssePingSent=true;
              queueMicrotask(()=>{if(!res.writableEnded){try{res.write(': connected\n\n');}catch{}}});
            }
            return out;
          };
          const {transport}=await createConfiguredMcpServer(resolveSessionProfile());
          await transport.handleRequest(req,res);
          if(!ssePingSent&&res.headersSent&&!res.writableEnded&&String(res.getHeader('content-type')||'').includes('text/event-stream')){
            ssePingSent=true;
            try{res.write(': connected\n\n');}catch{}
          }
          return;
        }catch(err){
          console.error('[BRIDGE GET ERROR]',redact(String(err.message)));
          if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});
          res.end(JSON.stringify({error:redact(err.message)}));
          return;
        }
      }
      res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify({status:'online',transport:'streamable-http',server:serverName,title:'Local MCP',version:'1.0.0',icon:buildServerInfo().icon,iconUrl:buildServerInfo().iconUrl,icons:buildServerInfo().icons,tools:(await getTools()).length}));
      return;
    }
    if(req.method!=='POST') {res.writeHead(405,{'Allow':'POST, GET, OPTIONS, HEAD'}).end();return;}
    if(!req.headers.accept||!req.headers.accept.includes('text/event-stream')||!req.headers.accept.includes('application/json')){
      req.headers.accept='application/json, text/event-stream';
      let set=false;
      for(let i=0;i<req.rawHeaders.length;i+=2)if(req.rawHeaders[i].toLowerCase()==='accept'){req.rawHeaders[i+1]='application/json, text/event-stream';set=true;}
      if(!set)req.rawHeaders.push('Accept','application/json, text/event-stream');
    }
    try {
      // Bound JSON before the SDK parses it so initialize can also negotiate Client-Adaptive profile.
      const chunks=[];let bytes=0;
      for await(const chunk of req) {bytes+=chunk.length;if(bytes>24*1024*1024) {res.writeHead(413).end();return;}chunks.push(chunk);}
      let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{res.writeHead(400,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',error:{code:-32700,message:'Invalid JSON'},id:null}));return;}
      let sessionProfile=resolveSessionProfile();
      if(body?.method==='initialize'){
        const clientName=String(body?.params?.clientInfo?.name||req.headers['user-agent']||'');
        if(sessionProfile==='cloud')sessionProfile=detectIdeClientProfile(clientName)?'ide':'cloud';
        const assignedSessionId=incomingSessionId||randomUUID();
        effectiveSessionId=assignedSessionId;
        res.setHeader('Mcp-Session-Id',assignedSessionId);
        if(mcpSessions.size>=256){
          const oldestKey=mcpSessions.keys().next().value;
          mcpSessions.delete(oldestKey);
          clearSessionSkills(oldestKey);
        }
        mcpSessions.set(assignedSessionId,{
          profile:sessionProfile,
          clientName:clientName.slice(0,120),
          statelessCloudTurn:!incomingSessionId&&sessionProfile==='cloud',
          hadFullCatalog:sessionProfile==='cloud'||getEconomizer(root).getStatus().toolPruner.activeDenyList.length===0,
          updatedAt:now()
        });
      }else if(incomingSessionId&&mcpSessions.has(incomingSessionId)){
        mcpSessions.get(incomingSessionId).updatedAt=now();
      }
      console.log(`[BRIDGE_RPC] method=${body?.method} id=${body?.id} profile=${sessionProfile}`);
      if(req.headers['x-bridge-peer-sync']==='1'&&body?.params?.arguments&&typeof body.params.arguments==='object'){
        body.params.arguments.syncToPeers=false;
      }
      const negotiated=negotiateMcpProtocolVersion(req,body,incomingSessionId?mcpSessions.get(incomingSessionId):null);
      if(negotiated.protocolVersion===MCP_SPEC_2026_07_28){
        res.setHeader('MCP-Protocol-Version',MCP_SPEC_2026_07_28);
        req.headers['mcp-protocol-version']='2025-11-25';
        for(let i=0;i<req.rawHeaders.length;i+=2){if(req.rawHeaders[i].toLowerCase()==='mcp-protocol-version')req.rawHeaders[i+1]='2025-11-25';}
      }
      if(incomingSessionId&&mcpSessions.has(incomingSessionId))mcpSessions.get(incomingSessionId).protocolVersion=negotiated.protocolVersion;
      const v2RpcOut=await handleMcpV2ExtensionsRpc(body,{listJobs:()=>[...nativeJobs.values()].map(jobRecord),getJob:id=>{const j=nativeJobs.get(id);return j?jobRecord(j):null;},cancelJob:id=>cancelNativeJob(id),serverName,toolsList:tools,skillsCount:49,baseUrl:`http://127.0.0.1:${process.env.GUI_PORT||8788}`});
      if(v2RpcOut){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(v2RpcOut));return;}
      const {transport}=await createConfiguredMcpServer(sessionProfile,negotiated.protocolVersion);
      await transport.handleRequest(req,res,body);
    } catch(err) {
      console.error('[BRIDGE ERROR]', redact(String(err.message)));
      if(!res.headersSent)res.writeHead(500,{'Content-Type':'application/json'});
      res.end(JSON.stringify({jsonrpc:'2.0',error:{code:-32603,message:redact(err.message)},id:null}));
    }
  });
  server.requestTimeout=300000;
  server.headersTimeout=300000;
  server.keepAliveTimeout=120000;
  server.timeout=0; // Upload/header deadlines are not tool-execution deadlines.
  server.on('clientError',(err,socket)=>{
    socket.on('error',()=>{});
    if(socket.writable&&!socket.destroyed&&err?.code!=='ECONNRESET')socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    else socket.destroy();
  });
  const scheduler=createLongTaskScheduler({
    stateDir:state,
    now,
    getServerName:()=>serverName,
    resolveWorkspaceRoot:wsName=>(wsName&&workspaces[wsName])?workspaces[wsName]:root,
    resolveOriginContext:wsName=>resolveOriginTabContext(wsName),
    getNativeJob:jid=>{const j=nativeJobs.get(jid);return j?jobRecord(j):null;},
    jailedPath,
    resolveProbeExecutable:(rawExec,wsRoot)=>{
      const resolved=resolveExecutable(rawExec||'python');
      assertAllowedHostExecutable(rawExec||'python',resolved,wsRoot,workspaces);
      return resolved;
    },
    publish:(type,details)=>publish(type,details),
    tickIntervalMs:process.env.NODE_TEST_CONTEXT?250:2000
  });
  let _getPeerWorkspaceRoots=()=>({});
  const {nudgeAutopilot,ackAutopilotNudge,completeAutopilotNudge,getAutopilotQueueStatus,getAutopilotNudge}=createBridgeAutopilotSubsystem({
    now,getServerName:()=>serverName,publish,pruneAutopilotTabs,autopilotTabs,nativeJobs,
    liveNativeJobs,getFollowUps,nativeProcesses,tasks,getActiveWorkspace:()=>activeWorkspace,
    recentMedia,getPeerWorkspaceRoots:()=>_getPeerWorkspaceRoots(),getWorkspaces:()=>workspaces,
    installation,scheduler,getBrowserCleanseState,streamId,registryRoot,
    getTelemetrySnap:()=>({inFlight:Math.max(0,inFlight-activeActivityStreams.size),lastToolAdmittedAt,lastToolCompletedAt,lastCompletedTool,lastToolWorkspace,lastToolConvId})
  });
  const {saveMediaAnnotation,syncPeerRecentMedia,getPeerWorkspaceRoots}=createBridgeAnnotationAndPeerSync({
    now,getWorkspaces:()=>workspaces,getRoot:()=>root,getActiveWorkspace:()=>activeWorkspace,
    getServerName:()=>serverName,jailedPath,peerConfigPath,installation,recordRecentMedia,
    nudgeAutopilot,publish,isClosing:()=>closing,home,recentMedia,nextMediaId:()=>++recentMediaSeq
  });
  _getPeerWorkspaceRoots=getPeerWorkspaceRoots;
  function setFollowUpSettings({intervalMs,policy}={}) {
    if(intervalMs!==undefined){
      if(!Number.isInteger(intervalMs)||intervalMs<1000||intervalMs>86400000)throw Error('Follow-up interval must be 1000..86400000 ms');
      followUpIntervalMs=intervalMs;
    }
    if(policy!==undefined){
      if(!['advisory','strict'].includes(policy))throw Error('Invalid follow-up policy');
      followUpPolicy=policy;
    }
    publish('settings_updated',{summary:`Follow-up settings updated: policy=${followUpPolicy}, interval=${Math.round(followUpIntervalMs/1000)}s`});
    return {intervalMs:followUpIntervalMs,policy:followUpPolicy};
  }
  async function cancelNativeJob(jobId){
    const job=nativeJobs.get(jobId);
    if(!job)return null;
    if(job.status==='running'){
      job.controller.abort();
      await job.finished;
    }
    return jobRecord(job);
  }
  async function killStalledWork({staleAfterMs=0}={}){
    const cutoff=Number.isFinite(staleAfterMs)&&staleAfterMs>0?now()-staleAfterMs:Infinity;
    const targetJobs=liveNativeJobs().filter(j=>cutoff===Infinity||(j.createdAt??0)<=cutoff);
    const killedJobs=[];
    for(const job of targetJobs){job.controller.abort();killedJobs.push(job.jobId);}
    if(targetJobs.length)await Promise.all(targetJobs.map(j=>Promise.resolve(j.finished).catch(()=>{})));
    const activeStops=staleAfterMs>0?[]:[...nativeProcesses];
    if(activeStops.length)await Promise.all(activeStops.map(s=>Promise.resolve(s()).catch(()=>{})));
    const killedDshTasks=[];
    if(!(staleAfterMs>0)){
      for(const t of tasks.values()){if(t.status==='running'){await Promise.resolve(t.stop?.()).catch(()=>{});t.status='cancelled';killedDshTasks.push(t.taskId);}}
      closeAllDaemonSessions();
    }
    const {clearedStalls=0}=loopMonitor.reset?.()??{};
    const totalKilled=killedJobs.length+activeStops.length+killedDshTasks.length;
    publish('stalled_work_killed',{root,workspace:activeWorkspace,killedJobs,killedProcesses:activeStops.length,killedDshTasks,clearedStalls,summary:`Quick-killed ${totalKilled} active/stalled process(es) and cleared ${clearedStalls} loop stall(s)`});
    return {ok:true,killedJobs,killedProcesses:activeStops.length,killedDshTasks,clearedStalls,totalKilled};
  }
  async function reloadRuntime(){
    if(closing)throw Error('Bridge shutting down');
    memory=await getMemory(root);
    memoryBrief=await memory.buildBrief();
    void autoindexWorkspace(root);
    const activeWorkCount=Math.max(0,inFlight-activeActivityStreams.size);
    if(harnessError||harnessInstance?.closed){
      harnessPromise=undefined;harnessError=undefined;harnessInstance=undefined;harnessRetryAt=0;
    }else if(activeWorkCount===0&&harnessPromise){
      const currentHarness=await harnessPromise;
      if(currentHarness&&!currentHarness.closed){
        let hasRunningDshJobs=false;
        if(currentHarness.tools.some(t=>t.name==='job_list')){
          try{
            const jobs=await currentHarness.call('job_list',{});
            hasRunningDshJobs=!jobs.isError&&Array.isArray(jobs.value)&&jobs.value.some(j=>!['completed','failed','killed'].includes(j.status));
          }catch{}
        }
        if(!hasRunningDshJobs){
          await currentHarness.close().catch(()=>{});
          harnessPromise=undefined;harnessError=undefined;harnessInstance=undefined;harnessRetryAt=0;
        }
      }
    }
    publish('runtime_reloaded',{summary:`Hot-reloaded workspace (${activeWorkspace}), memory brief, and XERJ index without dropping connections`});
    return {ok:true,root,activeWorkspace,memoryRevision:memoryBrief?.revision??0,dsh:bridge.dshStatus};
  }
  function getRuntimeTelemetry(){
    const activeWorkCount=Math.max(0,inFlight-activeActivityStreams.size);
    return redact({
      startedAt,
      uptimeMs:Math.max(0,now()-startedAt),
      inFlight:activeWorkCount,
      activityStreams:activeActivityStreams.size,
      activeMcpSessions:active.size,
      memoryRssMb:Math.round(process.memoryUsage().rss/1048576),
      eventLoop:loopMonitor.snapshot(),
      fleetSlo:latestFleetSlo,
      idempotency:idemJournal.stats(),
      streamId,
      activitySequence:sequence,
      runningCalls:[...runningCalls.values()].map(c=>({id:c.id,tool:c.tool,workspace:c.workspace,time:c.time})),
      pendingApprovals:getPendingApprovals(),
      sessionHealth:computeSessionHealth({events:activity,byteCount:sessionContextBytes}),
      nativeJobs:[...nativeJobs.values()].slice(-20).reverse().map(item=>{const {output,...meta}=jobRecord(item);return meta;}),
      dshTasks:[...tasks.values()].slice(-10).reverse().map(t=>({taskId:t.taskId,status:t.status,error:t.error??null,messageCount:t.messages?.length??0}))
    });
  }
  async function updateTaskPlan({content,toggleLine,nextState,addTask}={}){
    const planPath=await jailedPath(root,'TASK_PLAN.md',true);
    let current='';
    try{current=await fs.readFile(planPath,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
    let nextContent;
    if(typeof content==='string'){
      if(Buffer.byteLength(content,'utf8')>64000)throw Error('Plan too large (64 KB maximum)');
      nextContent=content;
    }else if(toggleLine!==undefined){
      nextContent=toggleTaskPlanLine(current,toggleLine,nextState);
    }else if(addTask!==undefined){
      nextContent=appendSteeringTask(current,addTask,nextState);
    }else{
      throw Error('Specify content, toggleLine, or addTask');
    }
    await fs.writeFile(planPath,nextContent,'utf8');
    publish('task_plan_updated',{root,workspace:activeWorkspace,summary:`TASK_PLAN.md updated from dashboard (${parseTaskPlanProgress(nextContent).percent}% complete)`});
    return {content:nextContent,status:'available',progress:parseTaskPlanProgress(nextContent)};
  }
  async function manageWorkspaceSnapshots({action='list',snapshotId,paths:filterPaths}={}){
    if(!['list','diff','restore','create','promote'].includes(action))throw Error('Unsupported snapshot action');
    const out=await manageSnapshots({root,action,snapshotId,paths:filterPaths,jailedPath,autoindexWorkspace});
    if(action==='restore'||action==='promote'){
      publish(action==='promote'?'snapshot_promoted':'snapshot_restored',{root,workspace:activeWorkspace,snapshotId:out.snapshotId,summary:`${action==='promote'?'Promoted':'Restored'} snapshot ${out.snapshotId} (${(out.promoted??out.restored??[]).length} file(s))`});
    }
    return redact(out);
  }
  async function rebaselineMemory(){
    const mem=await getMemory(root);
    if(mem.rebaselineManifest)await mem.rebaselineManifest();
    memoryBrief=await mem.buildBrief();
    publish('memory_rebaselined',{root,workspace:activeWorkspace,summary:`Re-baselined checkpoint file manifest (Rev ${memoryBrief.revision}, ${memoryBrief.driftedFiles.length} drift)`});
    return memoryBrief;
  }
  async function dispatchLocalSubagent({agent='auto',model,prompt,workspace:targetWs,args:extraArgs}={}){
    if(!['auto','agy-flash','agy-pro','agy-hydrogen','agy-neon','agy-carbon','agy-argon','agy-claude','antigravity','agy','codex'].includes(agent))throw Error('Invalid subagent tier');
    if(typeof prompt!=='string'||!prompt.trim()||prompt.length>8000)throw Error('Subagent prompt required (1..8000 chars)');
    const wsName=targetWs||activeWorkspace;
    const callRoot=workspaces[wsName]||root;
    const mem=await getMemory(callRoot),brief=await mem.buildBrief();
    const defaultArgs=Array.isArray(extraArgs)&&extraArgs.length?extraArgs:undefined;
    const job=await runSubagent({
      root:callRoot,
      agent,
      model,
      routing:{recentSignals:getSessionSignals('default')},
      nodeName:serverName,
      prompt:prompt.trim(),
      extraArgs:defaultArgs,
      workspace:wsName,
      background:true,
      memoryBrief:brief,
      jailedPath,
      launchHeadless:(execArgs,ctx,sig)=>launchHeadless(execArgs,ctx,sig,{skipApproval:true}),
      context:{root:callRoot,workspace:wsName,callId:randomUUID(),tool:'subagent_exec'}
    });
    publish('subagent_dispatched',{root:callRoot,workspace:wsName,agent,jobId:job.jobId,summary:`Dispatched local ${agent} subagent job ${job.jobId?.slice(0,8)??''}: ${prompt.trim().slice(0,120)}`});
    return redact(job);
  }
  const bridge={
    call,getTools,setWorkspaces,getActivity,getFollowUps,dismissFollowUp,subscribeActivity,mediaSig,mediaUrl,studioViewSig,studioViewUrl,mobileGalleryUrl,workspaceStatus,
    setFollowUpSettings,cancelNativeJob,killStalledWork,reloadRuntime,getRuntimeTelemetry,setFleetSlo(slo){if(slo&&typeof slo==='object')latestFleetSlo=slo;},nudgeAutopilot,ackAutopilotNudge,completeAutopilotNudge,getAutopilotQueueStatus,getAutopilotNudge,saveMediaAnnotation,
    getAutopilotTabs(){pruneAutopilotTabs();return [...autopilotTabs.values()];},
    markAutopilotTabPlacement(keyOrId,nextPlacement='main_screen'){for(const [k,v] of autopilotTabs.entries()){if(k===keyOrId||String(v.chromeTabId)===String(keyOrId)||v.convId===keyOrId){v.placement=nextPlacement;}}},
    getRecentMedia:()=>[...recentMedia],
    getPeerWorkspaceRoots,
    manageSchedules:(spec={})=>scheduler.dispatchAction(spec,{workspace:spec?.workspace||activeWorkspace}),
    getDueSchedulesSummary:()=>({...scheduler.getDueSummaryForBackground({serverNow:now()}),browserCleanse:getBrowserCleanseState()}),
    requestBrowserCleanse,getBrowserCleanseState,
    ackScheduledRun:(body={})=>scheduler.ackScheduledRun(body),
    getPendingApprovals,resolveApproval,updateTaskPlan,manageWorkspaceSnapshots,rebaselineMemory,dispatchLocalSubagent,getCompressedMediaPreview,needsImageWebOptimization,readImageDimensions,
    getMediaMounts:()=>({...mediaMounts}),
    async addMediaMount({name:mName,path:mPath,label:mLabel=''}={}){const created=await registerReadOnlyMediaMount({registryRoot,existingWorkspaces:workspaces,name:mName,targetPath:mPath,label:mLabel});mediaMounts=await loadMediaMounts(registryRoot);return created;},
    async removeMediaMount(mName){const out=await removeReadOnlyMediaMount({registryRoot,name:mName});mediaMounts=await loadMediaMounts(registryRoot);return out;},
    resetSessionContext(){sessionContextBytes=0;return computeSessionHealth({events:activity,byteCount:0,executionMode});},
    getPdca:async(targetRoot=root)=>(await getMemory(targetRoot)).getPdca(),
    updatePdca:async(patch={},targetRoot=root)=>{const m=await getMemory(targetRoot);const out=await m.updatePdca(patch);if(patch.executionMode)executionMode=patch.executionMode;if(targetRoot===root){memoryBrief=await m.buildBrief();memoryBriefDirty=false;memoryBriefBuiltAt=now();}return out;},
    get executionMode(){return executionMode;},
    setExecutionMode(mode){if(!['task_mode','one_shot','interactive'].includes(mode))throw Error('Invalid execution mode');executionMode=mode;return executionMode;},
    getAgentInstructions:buildAgentInstructions,getMemoryBrief:async()=>{if(!memoryBrief||memoryBriefDirty||(now()-memoryBriefBuiltAt>3000)){memoryBrief=await memory.buildBrief();memoryBriefDirty=false;memoryBriefBuiltAt=now();}return memoryBrief;},
    get batchCapabilities(){return {readTool:'read_files',maxFiles:64,defaultMaxFiles:32,...batchReadLimits,workflowTool:'batch_action'};},
    get workspaces(){return {...workspaces};},get activeWorkspace(){return activeWorkspace;},get activeWorkspaces(){return [...activeWorkspaces];},
    get systemWorkspaces(){return ['mcp','dsh'];},
    get dshStatus(){return {status:!home?'unconfigured':harnessError||harnessInstance?.closed?'unavailable':(harnessInstance||cachedHarnessTools)?'ready':harnessPromise?'starting':'idle',error:harnessError??(harnessInstance?.closed?'Harness IPC closed; next tool call will restart it':null)};},
    get followUpSettings(){return {intervalMs:followUpIntervalMs,policy:followUpPolicy};},
    get root(){return root;},get name(){return serverName;},get secret(){return currentSecret;},
    setSecret(value){if(!value||!/^[a-f0-9]{64}$/i.test(value))throw Error('256-bit hex BRIDGE_SECRET required');const previous=redact;currentSecret=value.toLowerCase();const next=redactor([currentSecret]);redact=value=>next(previous(value));},
    get approvalPolicy(){return approvalPolicy;},
    setApprovalPolicy(value){if(!['auto','read_auto','manual'].includes(value))throw Error('Invalid approval policy');approvalPolicy=value;if(value==='manual')void flushAllEnoentAuditEntries().catch(()=>{});},
    getEconomizer(wsName){const targetRoot=(wsName&&workspaces[wsName])?workspaces[wsName]:root;return getEconomizer(targetRoot);},
    async getTaskPlan(){try{return {content:await fs.readFile(await jailedPath(root,'TASK_PLAN.md'),'utf8'),status:'available'};}catch(error){if(error.code==='ENOENT')return {content:'',status:'missing'};throw error;}},
    get port(){return server.address()?.port??null;},
    setName(value){if(typeof value!=='string'||!value.trim()||value.length>80)throw Error('Invalid server name');serverName=value.trim();return persistRegistry(workspaces,activeWorkspace,activeWorkspaces,serverName);},
    async setRoot(value){return setWorkspaces({custom:value},'custom');},
    async listen(port=8787,host=process.env.BRIDGE_BIND_HOST||'127.0.0.1'){
      const bindHost=String(host||'127.0.0.1').trim();
      if(!['127.0.0.1','0.0.0.0','::1','::','localhost'].includes(bindHost))throw Error(`Invalid BRIDGE_BIND_HOST: ${bindHost}`);
      const maxRetries=port>0&&process.env.BRIDGE_FAST_RESTART==='1'?20:0;
      for(let attempt=0;;attempt++){
        try{
          await new Promise((resolve,reject)=>{const onErr=err=>{server.off('listening',onOk);reject(err);};const onOk=()=>{server.off('error',onErr);resolve();};server.once('error',onErr);server.once('listening',onOk);server.listen(port,bindHost);});
          break;
        }catch(err){
          if(err?.code==='EADDRINUSE'&&attempt<maxRetries){await new Promise(r=>setTimeout(r,200));continue;}
          throw err;
        }
      }
      bridge.url=`http://127.0.0.1:${server.address().port}`;
      return bridge.url;
    },
    async close(){closing=true;shutdownVisionWorker();await scheduler.close();loopMonitor.stop();idemJournal.flush();clearInterval(followUpTimer);clearInterval(enoentSweepTimer);approvalController.abort();closeAllDaemonSessions();closeAllAmbientWatchers();await closePtcIsolatePool().catch(()=>{});for(const job of liveNativeJobs())job.controller.abort();publish('bridge_closed',{summary:'Bridge closed; pending reports and checkpoints remain available on restart'});listeners.clear();await Promise.all([...nativeProcesses].map(stop=>stop()));await Promise.all([...nativeJobs.values()].map(job=>job.finished));if(harnessPromise)await (await harnessPromise)?.close();for(const t of tasks.values())await t.stop?.();await Promise.all([...active].map(m=>m.close()));if(server.listening){const closed=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await closed;}await Promise.all([...economizerByRoot.values()].map(e=>e.flush().catch(()=>{})));await flushAllEnoentAuditEntries().catch(()=>{});await auditTail;await followUpTail.catch(()=>{});await nativeJobTail.catch(()=>{});await checkpointTail.catch(()=>{});await registryTail.catch(()=>{});}
  };
  return bridge;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const bridge=await createBridge({root:process.env.WORKSPACE_ROOT,secret:process.env.BRIDGE_SECRET});
  await bridge.listen(Number(process.env.PORT??8787));
  console.log('BRIDGE_READY');
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>void bridge.close().then(()=>process.exit()));
}
