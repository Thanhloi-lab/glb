/**
 * routes-windows.mjs — HQ overview, logs/eval, gallery, Windows window controller, and swarm-sandbox routes.
 */

import { readFile } from 'node:fs/promises';
import { handleSwarmSandboxHttp } from '../mesh/cloud-swarm-sandbox.mjs';
import {
  buildHqOverview,
  buildProjectCodenameRegistry,
  collectCrossAccountProjectLogs,
  evaluateProjectLogs,
  formatLogsAsMarkdown,
  discoverHqGalleryMedia,
  executeHqWindowAction
} from '../mesh/hq-controller.mjs';

export async function handleWindowsRoutes(ctx) {
  const { req, res, url, route, send, cleanProtoObj, baseInstallDir, bridge, swarmSandboxPage, getFleetSlo, getUrl } = ctx;
      if(req.method==='GET'&&route==='/swarm-sandbox'){
        const html=await readFile(swarmSandboxPage,'utf8');
        res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
        return send(200,html,'text/html; charset=utf-8');
      }
      if(route.startsWith('/api/swarm-sandbox/')){
        return await handleSwarmSandboxHttp({req,res,url,route,send,cleanProtoObj,baseInstallDir,bridge});
      }
      if(req.method==='GET'&&route==='/api/hq/overview'){
        const force=url.searchParams.get('refresh')==='1';
        const overview=await buildHqOverview({bridge,fleetSlo:getFleetSlo(),getUrl,forceRefresh:force});
        return send(200,overview);
      }
      if(req.method==='GET'&&(route==='/api/hq/logs'||route==='/api/hq/evaluate')){
        const projParam=url.searchParams.get('project')||'all';
        const limitParam=Number(url.searchParams.get('limit')||300);
        const searchParam=url.searchParams.get('q')||'';
        const fmt=(url.searchParams.get('format')||'json').toLowerCase();
        const wantDownload=url.searchParams.get('download')==='1';
        const peerWs=bridge.getPeerWorkspaceRoots?bridge.getPeerWorkspaceRoots():{};
        const registry=buildProjectCodenameRegistry({selfWorkspaces:bridge.workspaces||{},peerWorkspaces:peerWs,selfRoot:bridge.root||''});
        const entries=await collectCrossAccountProjectLogs({bridge,registry,projectCode:projParam,limit:limitParam,search:searchParam});
        const matchedProj=projParam==='all'?null:(registry.allNodes.find(p=>p.codeName.toLowerCase()===projParam.toLowerCase()||p.name.toLowerCase()===projParam.toLowerCase())||null);
        const evaluation=evaluateProjectLogs({project:matchedProj,entries});
        if(route==='/api/hq/evaluate'){
          return send(200,evaluation);
        }
        const safeCode=(matchedProj?.codeName||projParam||'all').replace(/[^a-zA-Z0-9_-]/g,'_');
        if(fmt==='jsonl'){
          const bodyText=entries.map(e=>JSON.stringify(e)).join('\n')+(entries.length?'\n':'');
          if(wantDownload)res.setHeader('Content-Disposition',`attachment; filename="hq-logs-${safeCode}.jsonl"`);
          return send(200,bodyText,'application/x-ndjson; charset=utf-8');
        }
        if(fmt==='md'||fmt==='markdown'){
          const mdText=formatLogsAsMarkdown({project:matchedProj,evaluation,entries});
          if(wantDownload)res.setHeader('Content-Disposition',`attachment; filename="hq-eval-${safeCode}.md"`);
          return send(200,mdText,'text/markdown; charset=utf-8');
        }
        if(wantDownload)res.setHeader('Content-Disposition',`attachment; filename="hq-logs-${safeCode}.json"`);
        return send(200,{ok:true,project:matchedProj,evaluation,count:entries.length,entries});
      }
      if(req.method==='GET'&&route==='/api/hq/gallery'){
        const projParam=url.searchParams.get('project')||'all';
        const limitParam=Number(url.searchParams.get('limit')||48);
        const peerWs=bridge.getPeerWorkspaceRoots?bridge.getPeerWorkspaceRoots():{};
        const registry=buildProjectCodenameRegistry({selfWorkspaces:bridge.workspaces||{},peerWorkspaces:peerWs,selfRoot:bridge.root||''});
        const gallery=await discoverHqGalleryMedia({bridge,registry,projectCode:projParam,limit:limitParam});
        return send(200,gallery);
      }
      if(req.method==='POST'&&route==='/api/hq/windows/action'){
        let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32768)throw Error('Request too large');}
        const body=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
        const out=await executeHqWindowAction({body,bridge});
        return send(200,out);
      }
  return false;
}
