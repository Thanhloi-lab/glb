/**
 * routes-runtime.mjs — Task plan, approvals, snapshots, memory rebaseline, subagent trigger,
 * schedules, IDE setup, kill-stalled, restart, settings, and audit export routes.
 */

import path from 'node:path';
import { readFile, writeFile, realpath, lstat, open, stat as fsStat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { jailedPath } from '../../bridge.mjs';
import { parseTaskPlanProgress, toggleTaskPlanLine, appendSteeringTask } from '../eval/engagement-metrics.mjs';
import { scanInstalledIdes, configureInstalledIdes } from '../ide/ide-mcp-setup.mjs';

export async function handleRuntimeRoutes(ctx) {
  const {
    req, res, url, route, send, cleanProtoObj, bridge, status, server, getUrl,
    persistSecret, onRestart,
    getRestarting, setRestarting, normalizeInputPath
  } = ctx;
  let restarting = getRestarting();
      if(req.method==='GET'&&(route==='/api/plan'||route==='/api/plan/export')){
        let plan;
        if(bridge.getTaskPlan)plan=await bridge.getTaskPlan();
        else {const file=path.join(bridge.root,'TASK_PLAN.md');try{if((await lstat(file)).isSymbolicLink())throw Error('Plan path denied');plan={content:await readFile(file,'utf8'),status:'available'};}catch(error){if(error.code!=='ENOENT')throw error;plan={content:'',status:'missing'};}}
        if(route.endsWith('/export')){res.setHeader('Content-Disposition','attachment; filename="TASK_PLAN.md"');return send(200,plan.content,'text/markdown; charset=utf-8');}
        return send(200,plan);
      }
      if(req.method==='POST'&&route==='/api/plan'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(bridge.updateTaskPlan){
          const updated=await bridge.updateTaskPlan(body);
          return send(200,{ok:true,...updated});
        }
        const planPath=await jailedPath(bridge.root,'TASK_PLAN.md',true);
        let current='';
        try{current=await readFile(planPath,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
        let nextContent;
        if(typeof body.content==='string'){
          if(Buffer.byteLength(body.content,'utf8')>64000)throw Error('Plan too large (64 KB maximum)');
          nextContent=body.content;
        }else if(body.toggleLine!==undefined){
          nextContent=toggleTaskPlanLine(current,body.toggleLine,body.nextState);
        }else if(body.addTask!==undefined){
          nextContent=appendSteeringTask(current,body.addTask,body.nextState);
        }else{
          throw Error('Specify content, toggleLine, or addTask');
        }
        await writeFile(planPath,nextContent,'utf8');
        return send(200,{ok:true,content:nextContent,status:'available',progress:parseTaskPlanProgress(nextContent)});
      }
      if(req.method==='GET'&&route==='/api/approvals'){
        return send(200,{approvals:bridge.getPendingApprovals?bridge.getPendingApprovals():[]});
      }
      if(req.method==='POST'&&route==='/api/approvals/respond'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
        const {id,approved}=JSON.parse(raw);
        if(typeof id!=='string'||!id.trim()||id.length>128||typeof approved!=='boolean')throw Error('Valid approval id and boolean approved required');
        if(!bridge.resolveApproval)return send(503,{error:'Live approval broker unavailable'});
        const resolved=await bridge.resolveApproval(id.trim(),approved);
        if(!resolved)return send(404,{error:'Unknown or expired approval request'});
        return send(200,{ok:true,approval:resolved});
      }
      if(req.method==='POST'&&route==='/api/context/reset'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        const health=bridge.resetSessionContext?bridge.resetSessionContext():{currentTurnCalls:0,turnBudgetMax:4,contextBytes:0,contextKb:0,contextStatus:'optimal'};
        return send(200,{ok:true,sessionHealth:health});
      }
      if(req.method==='GET'&&route==='/api/snapshots'){
        if(!bridge.manageWorkspaceSnapshots)return send(503,{error:'Snapshot manager unavailable'});
        const action=url.searchParams.get('action')==='diff'?'diff':'list';
        const snapshotId=url.searchParams.get('id')||undefined;
        const result=await bridge.manageWorkspaceSnapshots({action,snapshotId});
        return send(200,{ok:true,...result});
      }
      if(req.method==='POST'&&route==='/api/snapshots/restore'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Request too large');}
        const {snapshotId,paths:filterPaths}=raw.trim()?JSON.parse(raw):{};
        if(typeof snapshotId!=='string'||!snapshotId.trim())throw Error('snapshotId required');
        if(!bridge.manageWorkspaceSnapshots)return send(503,{error:'Snapshot manager unavailable'});
        const restored=await bridge.manageWorkspaceSnapshots({action:'restore',snapshotId:snapshotId.trim(),paths:filterPaths});
        return send(200,{ok:true,...restored});
      }
      if(req.method==='POST'&&route==='/api/memory/rebaseline'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        if(!bridge.rebaselineMemory)return send(503,{error:'Memory rebaseline unavailable'});
        const brief=await bridge.rebaselineMemory();
        return send(200,{ok:true,memory:brief});
      }
      if(req.method==='POST'&&route==='/api/subagent'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.dispatchLocalSubagent)return send(503,{error:'Subagent launcher unavailable'});
        const launched=await bridge.dispatchLocalSubagent(body);
        return send(200,{ok:true,job:launched});
      }
      if(req.method==='POST'&&route==='/api/generate-secret'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        const crypto=await import('node:crypto');
        return send(200,{secret:crypto.randomBytes(32).toString('hex')});
      }
      if(req.method==='POST'&&route==='/api/follow-ups/dismiss'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
        const {id}=JSON.parse(raw);
        if(typeof id!=='string'||!id.trim()||id.length>128)throw Error('Invalid follow-up ID');
        if(!bridge.dismissFollowUp)return send(503,{error:'Follow-up dismissal unavailable'});
        const followUp=await bridge.dismissFollowUp(id);
        if(!followUp)return send(404,{error:'Unknown follow-up'});
        return send(200,{ok:true,followUp});
      }
      if(req.method==='POST'&&route==='/api/reload'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        const reloadResult=bridge.reloadRuntime?await bridge.reloadRuntime():{ok:true};
        return send(200,{ok:true,message:'Hot reload completed with zero connection drop',reload:reloadResult,status:{...status(),batching:bridge.batchCapabilities??null,telemetry:bridge.getRuntimeTelemetry?bridge.getRuntimeTelemetry():null}});
      }
      if(req.method==='GET'&&route==='/api/schedules'){
        return send(200,bridge.manageSchedules?await bridge.manageSchedules({action:'list'}):{ok:true,count:0,schedules:[],pendingRuns:[]});
      }
      if(req.method==='POST'&&route==='/api/schedules'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32768)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.manageSchedules)return send(503,{error:'Scheduler unavailable'});
        return send(200,await bridge.manageSchedules(body));
      }
      if(req.method==='POST'&&route==='/api/autopilot/nudge'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.nudgeAutopilot)return send(503,{error:'Auto-pilot nudge unavailable'});
        const nudge=bridge.nudgeAutopilot({
          reason:body.reason,
          prompt:body.prompt,
          workspace:body.workspace||'',
          conversationId:body.conversationId||'',
          targetConnector:body.targetConnector||'',
          deliveryId:body.deliveryId||'',
          jobReceipt:body.jobReceipt||null
        });
        return send(200,{ok:true,...nudge,nudge});
      }
      if(req.method==='POST'&&route==='/api/autopilot/complete'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.completeAutopilotNudge)return send(503,{error:'Auto-pilot completion unavailable'});
        return send(200,bridge.completeAutopilotNudge({
          nudgeId:body.nudgeId,
          deliveryId:body.deliveryId||'',
          resultSummary:body.resultSummary||'',
          ok:body.ok!==false
        }));
      }
      if(req.method==='GET'&&route==='/api/autopilot/queue'){
        if(!bridge.getAutopilotQueueStatus)return send(503,{error:'Auto-pilot queue unavailable'});
        return send(200,bridge.getAutopilotQueueStatus({
          workspace:url.searchParams.get('workspace')||'',
          status:url.searchParams.get('status')||'',
          limit:Number(url.searchParams.get('limit')||20)
        }));
      }
      if(req.method==='POST'&&route==='/api/jobs/cancel'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
        const {jobId}=JSON.parse(raw);
        if(typeof jobId!=='string'||!jobId.trim()||jobId.length>128)throw Error('Invalid jobId');
        if(!bridge.cancelNativeJob)return send(503,{error:'Job cancellation unavailable'});
        const job=await bridge.cancelNativeJob(jobId.trim());
        if(!job)return send(404,{error:'Unknown native job'});
        return send(200,{ok:true,job,status:{...status(),batching:bridge.batchCapabilities??null,telemetry:bridge.getRuntimeTelemetry?bridge.getRuntimeTelemetry():null}});
      }
      if(req.method==='GET'&&route==='/api/setup-ides')return send(200,{ok:true,ides:scanInstalledIdes()});
      if(req.method==='POST'&&route==='/api/setup-ides'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Request too large');}
        const body=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
        const entryPath=fileURLToPath(new URL('./acp-entry.mjs',import.meta.url));
        const resSetup=configureInstalledIdes({entryPath,endpointUrl:String(getUrl()||''),dryRun:Boolean(body.dryRun),targetIds:Array.isArray(body.targetIds)?body.targetIds:null});
        return send(200,{ok:true,...resSetup});
      }
      if(req.method==='POST'&&route==='/api/kill-stalled'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
        const body=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
        let out;
        if(bridge.killStalledWork){
          out=await bridge.killStalledWork(body);
        }else{
          const running=(bridge.getRuntimeTelemetry?.()?.nativeJobs??[]).filter(j=>j.status==='running');
          const killedJobs=[];
          if(bridge.cancelNativeJob){for(const j of running){await bridge.cancelNativeJob(j.jobId);killedJobs.push(j.jobId);}}
          out={ok:true,killedJobs,killedProcesses:0,killedDshTasks:[],clearedStalls:0,totalKilled:killedJobs.length};
        }
        return send(200,{...out,status:{...status(),batching:bridge.batchCapabilities??null,telemetry:bridge.getRuntimeTelemetry?bridge.getRuntimeTelemetry():null}});
      }
      if(req.method==='POST'&&route==='/api/restart'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        // Record every restart request so unexplained restarts can be traced to their caller.
        console.log(`[Restart request] from=${req.socket.remoteAddress}:${req.socket.remotePort} origin=${req.headers.origin??'-'} referer=${req.headers.referer??'-'} ua=${String(req.headers['user-agent']??'-').slice(0,120)} dashboard=${req.headers['x-mcp-dashboard']??'-'} automated=${req.headers['x-mcp-automated-restart']??'-'}`);
        // Only the dashboard's own Restart button sends this header; stray scripts, tests and other agents cannot recycle the live server.
        if(req.headers['x-mcp-dashboard']!=='1')return send(403,{error:'Restart must come from the dashboard Restart button'});
        if(restarting)return send(409,{error:'Server restart already in progress'});
        let rawBody='';for await(const chunk of req){rawBody+=chunk;if(rawBody.length>16384)return send(413,{error:'Request too large'});}
        let restartOpts={};
        if(rawBody.trim()){try{restartOpts=JSON.parse(rawBody);}catch{return send(400,{error:'Invalid JSON body'});}}
        const readBusyCounts=()=>{
          const t=bridge.getRuntimeTelemetry?bridge.getRuntimeTelemetry():null;
          const inFlightCount=Number(t?.inFlight||0);
          const runningJobs=((t?.nativeJobs||[]).filter(j=>j.status==='running').length)+((t?.dshTasks||[]).filter(d=>d.status==='running').length);
          return {inFlight:inFlightCount,runningJobs};
        };
        if(restartOpts?.force!==true){
          const isAutomated=req.headers['x-mcp-automated-restart']==='1'||restartOpts?.force===false;
          const maxDrainMs=Math.min(15000,Math.max(0,Number(restartOpts?.drainMs??(isAutomated?8000:2500))));
          const deadline=Date.now()+maxDrainMs;
          let counts=readBusyCounts();
          while((counts.inFlight>0||counts.runningJobs>0)&&Date.now()<deadline){
            await new Promise(r=>setTimeout(r,200));
            counts=readBusyCounts();
          }
          if(counts.inFlight>0||counts.runningJobs>0){
            console.warn(`[Restart deferred] active work detected (inFlight=${counts.inFlight}, runningJobs=${counts.runningJobs})`);
            return send(409,{ok:false,deferred:true,error:'Active work in progress; restart deferred to protect running sessions (pass force:true to override)',inFlight:counts.inFlight,runningJobs:counts.runningJobs});
          }
        }
        restarting=true;setRestarting(true);
        send(200,{ok:true,message:'Server restart initiated'});
        if(onRestart){
          setTimeout(async()=>{
            try{await onRestart();}catch(err){console.error('[Restart error]',err);restarting=false;setRestarting(false);}
          },300);
        }
        return;
      }
      if(req.method==='POST'&&route==='/api/settings'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw Error('Request too large');}
        const settings=JSON.parse(raw);
        if(process.platform!=='win32'){
          const maybeMapWinMount=async(val)=>{
            if(typeof val!=='string')return val;
            const trimmed=val.trim().replace(/^["']+|["']+$/g,'').trim();
            if(!/^[a-zA-Z]:[\\/]/.test(trimmed)&&!/^[a-zA-Z]:$/.test(trimmed))return val;
            const mapped=normalizeInputPath(trimmed);
            try{
              const st=await fsStat(mapped);
              if(st.isDirectory())return mapped;
            }catch{}
            return val;
          };
          if(typeof settings.root==='string'){
            settings.root=await maybeMapWinMount(settings.root);
          }
          if(settings.workspaces&&typeof settings.workspaces==='object'&&!Array.isArray(settings.workspaces)){
            const normalizedWorkspaces={};
            for(const [k,v] of Object.entries(settings.workspaces)){
              normalizedWorkspaces[k]=await maybeMapWinMount(v);
            }
            settings.workspaces=normalizedWorkspaces;
          }
        }
        if(settings.approvalPolicy!==undefined&&!['auto','read_auto','manual'].includes(settings.approvalPolicy))throw Error('Invalid approval policy');
        if(settings.followUpPolicy!==undefined&&!['advisory','strict'].includes(settings.followUpPolicy))throw Error('Invalid follow-up policy');
        if(settings.followUpIntervalMs!==undefined&&(!Number.isInteger(settings.followUpIntervalMs)||settings.followUpIntervalMs<1000||settings.followUpIntervalMs>86400000))throw Error('Follow-up interval must be 1000..86400000 ms');
        if(settings.name!==undefined&&(typeof settings.name!=='string'||!settings.name.trim()||settings.name.length>80))throw Error('Invalid server name');
        if(settings.root!==undefined&&(typeof settings.root!=='string'||!path.isAbsolute(settings.root)))throw Error('Absolute directory required');
        let cleanSecret;
        if(settings.secret!==undefined){
          if(typeof settings.secret!=='string'||!/^[a-f0-9]{64}$/i.test(settings.secret.trim()))throw Error('Secret must be a 64-character hex string (256-bit)');
          cleanSecret=settings.secret.trim().toLowerCase();
        }
        if(settings.workspaces!==undefined||settings.activeWorkspace!==undefined||settings.activeWorkspaces!==undefined){
          if(settings.root!==undefined)throw Error('Use either root or working directories in one update');
          if(!bridge.setWorkspaces)throw Error('Workspace registry unavailable');
          await bridge.setWorkspaces(
            settings.workspaces??{},
            settings.activeWorkspace??bridge.activeWorkspace,
            false,
            {
              activeWorkspaces:settings.activeWorkspaces,
              replace:Boolean(settings.replaceWorkspaces)
            }
          );
        }else if(settings.root!==undefined)await bridge.setRoot(settings.root);
        if(settings.name!==undefined)await bridge.setName(settings.name);
        if(settings.approvalPolicy!==undefined)bridge.setApprovalPolicy(settings.approvalPolicy);
        if(settings.followUpPolicy!==undefined||settings.followUpIntervalMs!==undefined)bridge.setFollowUpSettings?.({policy:settings.followUpPolicy,intervalMs:settings.followUpIntervalMs});
        if(cleanSecret){await persistSecret(cleanSecret);bridge.setSecret(cleanSecret);process.env.BRIDGE_SECRET=cleanSecret;}
        return send(200,status());
      }
      if(req.method==='GET'&&(route==='/api/audit'||route==='/api/export')){
        const audit=path.join(bridge.root,'.agents','remote-audit.jsonl');
        const parent=await realpath(path.dirname(audit));
        if(parent!==path.join(bridge.root,'.agents'))throw Error('Audit path denied');
        let info;try{info=await lstat(audit);if(!info.isFile()||info.isSymbolicLink()||info.nlink>1)throw Error('Audit path denied');}catch(error){if(error.code!=='ENOENT')throw error;}
        if(route==='/api/export'){
          res.setHeader('Content-Disposition','attachment; filename="remote-audit.jsonl"');
          if(!info)return send(200,'','application/x-ndjson; charset=utf-8');
          res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'});
          await pipeline(createReadStream(audit),res);return;
        }
        if(url.searchParams.has('cursor')){
          let cursor=Number(url.searchParams.get('cursor'));
          if(!Number.isSafeInteger(cursor)||cursor<0)throw Error('Invalid audit cursor');
          const reset=cursor>(info?.size??0);if(reset)cursor=0;
          if(!info)return send(200,{entries:[],cursor:0,reset,hasMore:false});
          const handle=await open(audit,'r');
          try{
            const buffer=Buffer.alloc(256*1024),{bytesRead}=await handle.read(buffer,0,buffer.length,cursor);
            let consumed=0;const entries=[];
            while(entries.length<200){
              const end=buffer.indexOf(10,consumed);
              if(end<0||end>=bytesRead)break;
              const line=buffer.subarray(consumed,end).toString('utf8').trim();
              consumed=end+1;
              if(line){try{entries.push(JSON.parse(line));}catch{}}
            }
            if(!consumed&&bytesRead===buffer.length){
              let scanPos=cursor+bytesRead;
              const chunkBuf=Buffer.alloc(256*1024);
              while(scanPos<(info?.size??0)){
                const {bytesRead:rBytes}=await handle.read(chunkBuf,0,chunkBuf.length,scanPos);
                if(rBytes<=0)break;
                const nlIdx=chunkBuf.indexOf(10,0);
                if(nlIdx>=0&&nlIdx<rBytes){scanPos+=nlIdx+1;break;}
                scanPos+=rBytes;
              }
              consumed=Math.max(bytesRead,scanPos-cursor);
              const headStr=buffer.subarray(0,Math.min(4096,bytesRead)).toString('utf8');
              const mId=headStr.match(/"id"\s*:\s*"([^"]+)"/)?.[1]||'oversized';
              const mTime=headStr.match(/"time"\s*:\s*"([^"]+)"/)?.[1]||new Date().toISOString();
              const mTool=headStr.match(/"tool"\s*:\s*"([^"]+)"/)?.[1]||'batch_action';
              const mPhase=headStr.match(/"phase"\s*:\s*"([^"]+)"/)?.[1]||'admission';
              const mWs=headStr.match(/"workspace"\s*:\s*"([^"]+)"/)?.[1]||'custom';
              entries.push({id:mId,time:mTime,tool:mTool,phase:mPhase,workspace:mWs,ok:true,summary:`[Oversized audit record (${Math.round(consumed/1024)} KiB) truncated]`});
            }
            return send(200,{entries,cursor:cursor+consumed,reset,hasMore:(consumed<bytesRead&&entries.length===200)||(cursor+consumed<(info?.size??0))});
          }finally{await handle.close();}
        }
        // Legacy line-offset clients remain supported with bounded memory.
        const offset=Number(url.searchParams.get('offset')??0);
        if(!Number.isSafeInteger(offset)||offset<0)throw Error('Invalid audit offset');
        if(!info)return send(200,{entries:[],offset:0});
        const input=createReadStream(audit),lines=createInterface({input,crlfDelay:Infinity}),entries=[];let count=0;
        try{for await(const line of lines){if(!line)continue;if(count++>=offset){try{entries.push(JSON.parse(line));}catch{}}if(entries.length===200)break;}}
        finally{lines.close();input.destroy();}
        return send(200,{entries,offset:count,hasMore:entries.length===200});
      }
  return false;
}
