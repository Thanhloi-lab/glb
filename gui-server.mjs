import http from 'node:http';
import {networkInterfaces} from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import {readFile, lstat, stat as fsStat} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import { serveMcpIcon } from './src/infra/mcp-icon.mjs';
import { probePublicFunnel } from './src/infra/funnel-probe.mjs';
import { popExtensionWindowCommand } from './src/mesh/hq-controller.mjs';
import { handleWindowsRoutes } from './src/gui/routes-windows.mjs';
import { handleMediaRoutes } from './src/gui/routes-media.mjs';
import { handleWorkspaceRoutes, toWindowsPath, normalizeInputPath } from './src/gui/routes-workspaces.mjs';
import { handleRuntimeRoutes } from './src/gui/routes-runtime.mjs';

function cleanProtoObj(val, depth = 0) {
  if (!val || typeof val !== 'object' || depth > 10) return val;
  if (Array.isArray(val)) return val.map((x) => cleanProtoObj(x, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (k.startsWith('__') || k === 'constructor' || k === 'prototype') continue;
    out[k] = cleanProtoObj(v, depth + 1);
  }
  return out;
}

const publicJsDir=fileURLToPath(new URL('./public/js',import.meta.url));

const page=fileURLToPath(new URL('./public/index.html',import.meta.url));
const swarmSandboxPage=fileURLToPath(new URL('./public/swarm-sandbox.html',import.meta.url));
export function parseTailscaleFunnelAllow(jsonText,hostname=''){
  try{
    const parsed=typeof jsonText==='string'?JSON.parse(jsonText):jsonText;
    const af=parsed?.AllowFunnel;
    if(!af||typeof af!=='object')return false;
    const cleanHost=String(hostname||'').trim().replace(/\.$/,'').toLowerCase();
    const entries=Object.entries(af);
    if(!cleanHost)return entries.some(([,v])=>Boolean(v));
    return entries.some(([k,v])=>Boolean(v)&&(k.toLowerCase()===cleanHost||k.toLowerCase()===`${cleanHost}:443`));
  }catch{
    return false;
  }
}
export async function startGui({bridge,getUrl,port=8788,host=process.env.GUI_BIND_HOST||process.env.BRIDGE_BIND_HOST||'127.0.0.1',persistSecret=async()=>{},onRestart=null}) {
  const bindHost=String(host||'127.0.0.1').trim();
  if(!['127.0.0.1','0.0.0.0','::1','::','localhost'].includes(bindHost))throw Error(`Invalid GUI_BIND_HOST: ${bindHost}`);
  let restarting=false;
  const streams=new Set();
  const baseInstallDir=fileURLToPath(new URL('.',import.meta.url));
  const tailscaleBin=process.env.TAILSCALE_BIN||(process.platform==='win32'?path.join(process.env.ProgramFiles??'C:\\Program Files','Tailscale','tailscale.exe'):'tailscale');
  let fleetSloCache={sampledAt:0,refreshing:false,data:{funnel:{allowFunnel:false,state:'checking'},peer:{hostname:'peer',online:false,rttMs:null},phones:{s22:{online:false},note:{online:false}}}};
  let publicFunnelCache={sampledAt:0,result:null};
  const probeLocalJson=(portNum,pathname,timeoutMs=1200)=>new Promise(resolve=>{
    const req=http.get({hostname:'127.0.0.1',port:portNum,path:pathname,timeout:timeoutMs},r=>{
      const ch=[];r.on('data',c=>ch.push(c));
      r.on('end',()=>{try{resolve({ok:r.statusCode>=200&&r.statusCode<300,data:JSON.parse(Buffer.concat(ch).toString('utf8'))});}catch{resolve({ok:false});}});
    });
    req.on('timeout',()=>{req.destroy();resolve({ok:false});});
    req.on('error',()=>resolve({ok:false}));
  });
  const refreshFleetSlo=()=>{
    if(fleetSloCache.refreshing||process.env.NODE_TEST_CONTEXT)return;
    if(Date.now()-fleetSloCache.sampledAt<10000)return;
    fleetSloCache.refreshing=true;
    (async()=>{
      const pubUrl=String(getUrl()||'');
      let funnelHost='';
      try{funnelHost=new URL(pubUrl).hostname;}catch{}
      let allowFunnel=/^https:\/\/[^/]+\.ts\.net\b/i.test(pubUrl);
      let funnelVerified=false;
      if(funnelHost.endsWith('.ts.net')&&tailscaleBin&&existsSync(tailscaleBin)){
        const fnJson=await new Promise(resolve=>{
          childProcess.execFile(tailscaleBin,['funnel','status','--json'],{encoding:'utf8',windowsHide:true,timeout:3500},(err,stdout)=>resolve(err?'':String(stdout||'')));
        });
        if(fnJson){
          allowFunnel=parseTailscaleFunnelAllow(fnJson,funnelHost);
          funnelVerified=true;
        }
      }
      let pub=publicFunnelCache.result;
      const hasVpn=Object.keys(networkInterfaces()).some(n=>/proton|wireguard|nord|mullvad|warp|vpn/i.test(n));
      if(allowFunnel&&funnelHost.endsWith('.ts.net')&&(Date.now()-publicFunnelCache.sampledAt>=30000||!pub)){
        const probed=await probePublicFunnel(funnelHost,{timeoutMs:hasVpn?8000:4500,slowThresholdMs:hasVpn?7500:3500}).catch(()=>null);
        if(probed){
          pub=probed;
          publicFunnelCache={sampledAt:Date.now(),result:probed};
        }
      }
      let funnelState=!allowFunnel
        ?(funnelVerified?'Tailnet Only (Funnel OFF)':(pubUrl?'configured':'offline'))
        :(pub&&!pub.ok
          ?'Funnel UNREACHABLE (Public)'
          :(pub&&pub.degraded
            ?`Public Degraded (${pub.maxRttMs??'timeout'}ms)`
            :(pub&&pub.ok
              ?`Public OK · ${pub.minRttMs}ms`
              :'AllowFunnel ON')));
      const peer={hostname:'peer',online:false,rttMs:null};
      const [s22,note]=await Promise.all([probeLocalJson(8808,'/api/status'),probeLocalJson(8798,'/api/status')]);
      fleetSloCache.data={
        sampledAt:new Date().toISOString(),
        funnel:{
          allowFunnel,
          state:funnelState,
          publicReachable:pub?pub.ok:null,
          publicDegraded:pub?pub.degraded:false,
          publicRttMs:pub?pub.minRttMs:null,
          publicMaxRttMs:pub?pub.maxRttMs:null,
          publicIps:pub?pub.results:[],
          ...(funnelVerified?{verified:true}:{})
        },
        peer,
        phones:{
          s22:{present:Boolean(s22.ok),online:Boolean(s22.data?.deviceOnline),beacon:Boolean(s22.data?.wifiStandbyReady)},
          note:{present:Boolean(note.ok),online:Boolean(note.data?.deviceOnline),beacon:Boolean(note.data?.wifiStandbyReady)}
        }
      };
      fleetSloCache.sampledAt=Date.now();
      bridge.setFleetSlo?.(fleetSloCache.data);
    })().catch(()=>{}).finally(()=>{fleetSloCache.refreshing=false;});
  };
  const getFleetSlo=()=>{
    refreshFleetSlo();
    const pubUrl=String(getUrl()||'');
    if(fleetSloCache.data?.funnel?.verified)return fleetSloCache.data;
    const allowFunnel=/^https:\/\/[^/]+\.ts\.net\b/i.test(pubUrl);
    return {...fleetSloCache.data,funnel:{allowFunnel,state:allowFunnel?'AllowFunnel ON':(pubUrl?'configured':'offline')}};
  };
  const listFsRoots = async () => {
    const candidates = process.platform !== 'win32'
      ? [
          { label: 'Thư mục mặc định', path: '/workspace' },
          { label: 'Ổ C', path: '/mnt/c' },
          { label: 'Ổ D', path: '/mnt/d' },
          { label: 'Ổ E', path: '/mnt/e' },
          { label: 'Ổ F', path: '/mnt/f' }
        ]
      : [
          { label: 'Ổ C', path: 'C:\\' },
          { label: 'Ổ D', path: 'D:\\' },
          { label: 'Ổ E', path: 'E:\\' },
          { label: 'Ổ F', path: 'F:\\' },
          ...(bridge.root ? [{ label: 'Thư mục mặc định', path: path.resolve(bridge.root) }] : [])
        ];
    const roots = [];
    const seen = new Set();
    for (const c of candidates) {
      if (!c.path) continue;
      const key = process.platform === 'win32' ? path.resolve(c.path).toLowerCase() : path.resolve(c.path);
      if (seen.has(key)) continue;
      try {
        const st = await fsStat(c.path);
        if (st.isDirectory()) {
          seen.add(key);
          roots.push({ label: c.label, path: c.path, windowsPath: toWindowsPath(c.path) });
        }
      } catch {}
    }
    return roots;
  };
  const status=()=>({url:getUrl(),status:'online',name:bridge.name,root:bridge.root,workspaces:bridge.workspaces??{},activeWorkspace:bridge.activeWorkspace??'custom',activeWorkspaces:bridge.activeWorkspaces??[bridge.activeWorkspace??'custom'],systemWorkspaces:bridge.systemWorkspaces??['mcp','dsh'],dsh:bridge.dshStatus??{status:'unconfigured',error:null},approvalPolicy:bridge.approvalPolicy??'manual',port:bridge.port??null,guiPort:server.address()?.port??null,tunnel:{url:getUrl(),status:getUrl()?'configured':'offline'},fleetSlo:getFleetSlo(),secret:bridge.secret,followUps:bridge.getFollowUps?.()??[],followUpSettings:bridge.followUpSettings??{intervalMs:300000,policy:'advisory'}});
  const server=http.createServer(async(req,res)=>{
    const send=(status,data,type='application/json')=>{if(!res.getHeader('Cross-Origin-Resource-Policy'))res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('Referrer-Policy','no-referrer');res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(type==='application/json'?JSON.stringify(data):data);return true;};
    try {
      const host=req.headers.host?new URL('http://'+req.headers.host).hostname.toLowerCase():undefined;
      if(host&&!['127.0.0.1','localhost','::1','[::1]'].includes(host))return send(403,{error:'Host denied'});
      const url=new URL(req.url,'http://localhost'),route=url.pathname;
      if(serveMcpIcon(route,req,res))return;
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Content-Security-Policy',"frame-ancestors 'none'");
      if(route==='/api/autopilot/nudge'&&(req.method==='GET'||req.method==='OPTIONS')){
        const reqOrigin=req.headers.origin||'';
        const allowedNudgeOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
        if(!allowedNudgeOrigin)return send(403,{error:'Origin denied for autopilot nudge'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        const sinceMediaId=Number(url.searchParams.get('sinceMediaId')||0);
        const wsFilter=url.searchParams.get('ws')||'';
        const convId=url.searchParams.get('conv')||'';
        const tabId=url.searchParams.get('tab')||'';
        const omitDataUri=url.searchParams.get('omitDataUri')==='1'||(Boolean(tabId)&&url.searchParams.get('includeDataUri')!=='1');
        const generating=url.searchParams.get('gen')==='1';
        const connectors=url.searchParams.get('conn')||'';
        const tabWs=url.searchParams.get('tabWs')||wsFilter;
        const tabUrl=url.searchParams.get('url')||'';
        const ownedJobs=url.searchParams.get('jobs')||'';
        const account=url.searchParams.get('acct')||'';
        const title=url.searchParams.get('title')||'';
        const allowWait=url.searchParams.get('allowWait')==='1';
        const allowClicks=Number(url.searchParams.get('allowClicks')||0);
        const chromeTabId=Number(url.searchParams.get('chromeTabId')||0)||null;
        const chromeWinId=Number(url.searchParams.get('chromeWinId')||0)||null;
        const placement=url.searchParams.get('place')||'';
        const baseNudge=bridge.getAutopilotNudge?bridge.getAutopilotNudge({sinceMediaId,workspace:wsFilter,omitDataUri,convId,tabId,generating,connectors,tabWs,tabUrl,ownedJobs,account,title,allowWait,allowClicks,chromeTabId,chromeWinId,placement}):{seq:0,requestedAt:0,reason:''};
        const hqWindowCommand=popExtensionWindowCommand({tabId,chromeTabId,convId});
        return send(200,hqWindowCommand?{...baseNudge,hqWindowCommand}:baseNudge);
      }
      if(route==='/api/autopilot/schedules/due'&&(req.method==='GET'||req.method==='OPTIONS')){
        const reqOrigin=req.headers.origin||'';
        const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
        if(!allowedOrigin)return send(403,{error:'Origin denied for autopilot schedules'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        return send(200,bridge.getDueSchedulesSummary?bridge.getDueSchedulesSummary():{ok:true,dueCount:0,dueRuns:[],activeSchedules:[]});
      }
      if(route==='/api/autopilot/cleanse'&&(req.method==='POST'||req.method==='OPTIONS')){
        const reqOrigin=req.headers.origin||'';
        if(reqOrigin==='null')return send(403,{error:'Null origin denied'});
        const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
        if(!allowedOrigin)return send(403,{error:'Origin denied for autopilot cleanse'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)break;}
        const body=raw.trim()?JSON.parse(raw):{};
        return send(200,bridge.requestBrowserCleanse?bridge.requestBrowserCleanse(body):{ok:false,error:'cleanse_unavailable'});
      }
      if(route==='/api/autopilot/schedule-ack'&&(req.method==='POST'||req.method==='OPTIONS')){
        const reqOrigin=req.headers.origin||'';
        if(reqOrigin==='null')return send(403,{error:'Null origin denied'});
        const allowedOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
        if(!allowedOrigin)return send(403,{error:'Origin denied for autopilot schedule ack'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>8192)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.ackScheduledRun)return send(200,{ok:false,error:'scheduler_unavailable'});
        return send(200,bridge.ackScheduledRun(body));
      }
      if(route==='/api/autopilot/ack'&&(req.method==='POST'||req.method==='OPTIONS')){
        const reqOrigin=req.headers.origin||'';
        if(reqOrigin==='null')return send(403,{error:'Null origin denied'});
        const allowedAckOrigin=!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin);
        if(!allowedAckOrigin)return send(403,{error:'Origin denied for autopilot ack'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error('Request too large');}
        const body=raw.trim()?JSON.parse(raw):{};
        if(!bridge.ackAutopilotNudge)return send(200,{ok:true,claimed:true});
        return send(200,bridge.ackAutopilotNudge({nudgeId:body.nudgeId,deliveryId:body.deliveryId||'',conversationId:body.conversationId||'',tabId:body.tabId||''}));
      }
      if(route.startsWith('/api/')&&route!=='/api/media'&&route!=='/api/public-url'&&route!=='/api/autopilot.js'&&route!=='/api/handbrake'&&!route.startsWith('/api/autopilot/')){
        if(req.headers['sec-fetch-site']==='cross-site'||req.headers.origin==='null')return send(403,{error:'Cross-site request denied'});
        if(req.headers.origin){
          const parsedOrigin=new URL(req.headers.origin);
          if(parsedOrigin.protocol!=='http:'||parsedOrigin.host!==req.headers.host)return send(403,{error:'Origin denied'});
        }
        if(req.method==='POST'&&req.headers['content-type']&&!/^application\/json\b/i.test(req.headers['content-type']))return send(415,{error:'application/json required'});
      }
      if(req.method==='GET'&&route==='/')return send(200,await readFile(page),'text/html; charset=utf-8');
      if(req.method==='GET'&&route==='/hq-dashboard.css')return send(200,await readFile(fileURLToPath(new URL('./public/hq-dashboard.css',import.meta.url))),'text/css; charset=utf-8');
      if(req.method==='GET'&&route==='/hq-dashboard.js')return send(200,await readFile(fileURLToPath(new URL('./public/hq-dashboard.js',import.meta.url))),'application/javascript; charset=utf-8');
      if(req.method==='GET'&&/^\/js\/[a-zA-Z0-9._-]+\.js$/.test(route)){
        const jsFile=path.basename(route);
        return send(200,await readFile(path.join(publicJsDir,jsFile)),'application/javascript; charset=utf-8');
      }
      if(req.method==='GET'&&route==='/api/status')return send(200,{...status(),batching:bridge.batchCapabilities??null,telemetry:bridge.getRuntimeTelemetry?bridge.getRuntimeTelemetry():null});
      if(req.method==='GET'&&route==='/api/agent-instructions')return bridge.getAgentInstructions?send(200,{instructions:bridge.getAgentInstructions(),batching:bridge.batchCapabilities??null}):send(503,{error:'Agent instructions unavailable'});
      if(req.method==='GET'&&route==='/api/memory')return bridge.getMemoryBrief?send(200,await bridge.getMemoryBrief()):send(503,{error:'Project memory unavailable'});
      if(req.method==='GET'&&route==='/api/pdca')return bridge.getPdca?send(200,await bridge.getPdca()):send(503,{error:'PDCA engine unavailable'});
      if(req.method==='POST'&&route==='/api/pdca'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>65536)throw Error('Request too large');}
        const body=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
        if(!bridge.updatePdca)return send(503,{error:'PDCA engine unavailable'});
        const updated=await bridge.updatePdca(body);
        return send(200,{ok:true,pdca:updated});
      }
      if(req.method==='GET'&&(route==='/api/activity'||route==='/api/activity/stream')){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        if(!bridge.getActivity||!bridge.subscribeActivity)return send(503,{error:'Activity unavailable'});
        let cursor=Number(url.searchParams.get('cursor')??0),streamId=url.searchParams.get('streamId')??undefined;
        const lastId=req.headers['last-event-id'];
        if(lastId){const split=lastId.lastIndexOf(':');if(split<1)throw Error('Invalid Last-Event-ID');streamId=lastId.slice(0,split);cursor=Number(lastId.slice(split+1));}
        const initial=bridge.getActivity({cursor,streamId});
        if(route==='/api/activity')return send(200,initial);
        res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
        res.flushHeaders();
        let heartbeat,drainTimeout,scheduled,unsubscribe=()=>{},closed=false,paused=false,dirty=false;
        const cleanup=()=>{if(closed)return;closed=true;clearInterval(heartbeat);clearTimeout(drainTimeout);clearImmediate(scheduled);res.off('drain',resume);unsubscribe();streams.delete(stop);};
        const stop=()=>{cleanup();res.end();};
        const resume=()=>{paused=false;clearTimeout(drainTimeout);if(dirty){dirty=false;flush();}};
        const write=data=>{
          if(closed||paused)return false;
          if(!res.write(data)){
            // One bounded frame may be buffered; resume from its cursor after drain.
            paused=true;res.once('drain',resume);
            drainTimeout=setTimeout(()=>{cleanup();res.destroy();},30000);drainTimeout.unref();
            return false;
          }
          return true;
        };
        const flush=initialBatch=>{
          if(closed)return;
          if(paused){dirty=true;return;}
          let batch=initialBatch??bridge.getActivity({cursor,streamId});
          do{
            cursor=batch.cursor;streamId=batch.streamId;
            if(!write(`id: ${streamId}:${cursor}\nevent: activity\ndata: ${JSON.stringify(batch)}\n\n`)){dirty=dirty||batch.hasMore;return;}
            if(!batch.hasMore)break;
            batch=bridge.getActivity({cursor,streamId});
          }while(!closed);
        };
        unsubscribe=bridge.subscribeActivity(()=>{if(!scheduled&&!closed)scheduled=setImmediate(()=>{scheduled=undefined;flush();});});
        streams.add(stop);res.once('close',cleanup);req.once('aborted',cleanup);
        heartbeat=setInterval(()=>write(': heartbeat\n\n'),15000);heartbeat.unref();
        flush(initial);
        return;
      }
      const routeCtx={
        req,res,url,route,send,cleanProtoObj,baseInstallDir,bridge,status,server,
        swarmSandboxPage,getFleetSlo,getUrl,listFsRoots,normalizeInputPath,
        persistSecret,onRestart,
        getRestarting:()=>restarting,setRestarting:v=>{restarting=v;}
      };
      for(const handler of [handleWindowsRoutes,handleMediaRoutes,handleWorkspaceRoutes,handleRuntimeRoutes]){
        const handled=await handler(routeCtx);
        if(handled!==false||res.writableEnded||res.headersSent)return;
      }
      send(404,{error:'Not found'});
    }catch(error){if(res.headersSent)res.destroy();else send(400,{error:error.message});}
  });
  server.on('clientError',(err,socket)=>{
    socket.on('error',()=>{});
    if(socket.writable&&!socket.destroyed&&err?.code!=='ECONNRESET')socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    else socket.destroy();
  });
  const maxGuiRetries=port>0&&process.env.BRIDGE_FAST_RESTART==='1'?20:0;
  for(let attempt=0;;attempt++){
    try{
      await new Promise((resolve,reject)=>{const onErr=err=>{server.off('listening',onOk);reject(err);};const onOk=()=>{server.off('error',onErr);resolve();};server.once('error',onErr);server.once('listening',onOk);server.listen(port,bindHost);});
      break;
    }catch(err){
      if(err?.code==='EADDRINUSE'&&attempt<maxGuiRetries){await new Promise(r=>setTimeout(r,200));continue;}
      throw err;
    }
  }
  const companionTimers=[];
  if(port===8788&&process.platform==='win32'&&process.env.BRIDGE_DISABLE_S22_WATCHDOG!=='1'){
    const companions=[
      {script:'./workspace\\s22-mcp-server.mjs',url:'http://127.0.0.1:8807/'},
      {script:'./workspace\\note-mcp-server.mjs',url:'http://127.0.0.1:8797/'}
    ];
    for(const comp of companions){
      let spawning=false;
      let consecutiveCompanionFails=0;
      const ensureAlive=async()=>{
        if(restarting||spawning)return;
        const exists=await lstat(comp.script).then(s=>s.isFile()).catch(()=>false);
        if(!exists)return;
        try{
          const r=await fetch(comp.url,{signal:AbortSignal.timeout(3500)});
          await r.body?.cancel();
          if(r.ok){consecutiveCompanionFails=0;return;}
        }catch{}
        consecutiveCompanionFails++;
        if(consecutiveCompanionFails<2)return;
        consecutiveCompanionFails=0;
        spawning=true;
        try{
          const c=childProcess.spawn(process.execPath,[comp.script],{cwd:path.dirname(comp.script),detached:true,stdio:'ignore',windowsHide:true});
          c.unref();
        }catch{}finally{setTimeout(()=>{spawning=false;},5000).unref?.();}
      };
      setTimeout(()=>{void ensureAlive();},1500).unref?.();
      const t=setInterval(()=>{void ensureAlive();},25000);
      t.unref?.();
      companionTimers.push(t);
    }
  }
  return {url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>{for(const t of companionTimers)clearInterval(t);for(const stop of [...streams])stop();if(!server.listening){resolve();return;}server.close(resolve);server.closeIdleConnections?.();server.closeAllConnections?.();})};
}
