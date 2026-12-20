/**
 * routes-workspaces.mjs — Workspace registry, read-only media mounts, Docker/Windows drive browser (/api/fs-dirs),
 * and native Windows folder picker (/api/browse-folder).
 */

import path from 'node:path';
import childProcess from 'node:child_process';
import { readFile, lstat, stat as fsStat, readdir } from 'node:fs/promises';
import { parseTaskPlanProgress } from '../eval/engagement-metrics.mjs';

const FS_NOISE_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  '$sysreset',
  'recovery',
  'config.msi',
  'node_modules',
  '.git',
  '__pycache__'
]);

export function toWindowsPath(p) {
  if (process.platform !== 'win32') {
    const m = String(p || '').match(/^\/mnt\/([a-z])(?:\/(.*))?$/i);
    if (m) return `${m[1].toUpperCase()}:\\${(m[2] || '').replace(/\//g, '\\')}`;
  }
  return p;
}

export function normalizeInputPath(raw) {
  const trimmed = String(raw ?? '').trim().replace(/^["']+|["']+$/g, '').trim();
  if (process.platform !== 'win32') {
    const m = trimmed.match(/^([a-zA-Z]):[\\/]?(.*)$/);
    if (m) {
      const rest = m[2].replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      return `/mnt/${m[1].toLowerCase()}${rest ? '/' + rest : ''}`;
    }
  }
  return trimmed;
}

export async function handleWorkspaceRoutes(ctx) {
  const { req, res, url, route, send, bridge, listFsRoots } = ctx;
      if(req.method==='GET'&&route==='/api/workspaces'){
        const base=bridge.workspaceStatus?bridge.workspaceStatus():{workspaces:bridge.workspaces??{},activeWorkspace:bridge.activeWorkspace??'custom',activeWorkspaces:bridge.activeWorkspaces??[bridge.activeWorkspace??'custom'],systemWorkspaces:bridge.systemWorkspaces??['mcp','dsh'],root:bridge.root};
        const summaries={};
        for(const [name,dir] of Object.entries(base.workspaces??{})){
          if(!dir||typeof dir!=='string')continue;
          try{
            const planFile=path.join(dir,'TASK_PLAN.md');
            const st=await lstat(planFile);
            if(st.isFile()&&!st.isSymbolicLink()){
              const rawPlan=await readFile(planFile,'utf8');
              summaries[name]={hasPlan:true,progress:parseTaskPlanProgress(rawPlan),updatedAt:st.mtimeMs};
            }else{
              summaries[name]={hasPlan:false,progress:{completed:0,inProgress:0,pending:0,total:0,percent:0,items:[]},updatedAt:null};
            }
          }catch{
            summaries[name]={hasPlan:false,progress:{completed:0,inProgress:0,pending:0,total:0,percent:0,items:[]},updatedAt:null};
          }
        }
        return send(200,{...base,summaries});
      }
      if(route==='/api/media-mounts'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        if(req.method==='GET'){
          const mounts=bridge.getMediaMounts?Object.values(bridge.getMediaMounts()):[];
          return send(200,{ok:true,mounts});
        }
        if(req.method==='POST'){
          if(!bridge.addMediaMount)return send(501,{error:'Media mounts unsupported by bridge instance'});
          let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw Error('Request too large');}
          const body=raw.trim()?JSON.parse(raw):{};
          const mount=await bridge.addMediaMount({name:body.name,path:body.path,label:body.label||''});
          return send(200,{ok:true,mount});
        }
        if(req.method==='DELETE'){
          if(!bridge.removeMediaMount)return send(501,{error:'Media mounts unsupported by bridge instance'});
          const targetName=url.searchParams.get('name')||'';
          const out=await bridge.removeMediaMount(targetName);
          return send(200,{ok:true,...out});
        }
      }
      if(req.method==='GET'&&route==='/api/fs-dirs'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        const roots=await listFsRoots();
        const rawPath=(url.searchParams.get('path')||'').trim();
        const normalized=rawPath?normalizeInputPath(rawPath):'';
        if(!normalized){
          return send(200,{ok:true,platform:process.platform,roots,currentPath:'',currentWindowsPath:'',parentPath:'',dirs:[]});
        }
        if(!path.isAbsolute(normalized)){
          return send(400,{error:'Thư mục không tồn tại hoặc không thể truy cập'});
        }
        const target=path.resolve(normalized);
        let dirEntries;
        try{
          const st=await fsStat(target);
          if(!st.isDirectory())return send(400,{error:'Thư mục không tồn tại hoặc không thể truy cập'});
          dirEntries=await readdir(target,{withFileTypes:true});
        }catch{
          return send(400,{error:'Thư mục không tồn tại hoặc không thể truy cập'});
        }
        const dirs=[];
        for(const entry of dirEntries){
          if(FS_NOISE_DIRS.has(entry.name.toLowerCase()))continue;
          const fullPath=path.join(target,entry.name);
          let isDir=entry.isDirectory();
          if(!isDir&&!entry.isFile()&&!entry.isSymbolicLink()){
            try{isDir=(await fsStat(fullPath)).isDirectory();}catch{continue;}
          }
          if(!isDir)continue;
          dirs.push({name:entry.name,path:fullPath,windowsPath:toWindowsPath(fullPath)});
        }
        dirs.sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'}));
        const cappedDirs=dirs.slice(0,300);
        const normKey=p=>process.platform==='win32'?path.resolve(p).toLowerCase():path.resolve(p);
        const targetKey=normKey(target);
        const isRoot=roots.some(r=>normKey(r.path)===targetKey);
        const rawParent=path.dirname(target);
        const parentPath=(isRoot||normKey(rawParent)===targetKey)?'':rawParent;
        return send(200,{
          ok:true,
          platform:process.platform,
          roots,
          currentPath:target,
          currentWindowsPath:toWindowsPath(target),
          parentPath,
          dirs:cappedDirs
        });
      }
      if(req.method==='POST'&&route==='/api/browse-folder'){
        if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return send(403,{error:'Origin denied'});
        if(process.env.TEST_BROWSE_FOLDER_OVERRIDE)return send(200,{path:process.env.TEST_BROWSE_FOLDER_OVERRIDE});
        try {
          const psCmd=`Add-Type -AssemblyName System.Windows.Forms; $owner = New-Object System.Windows.Forms.Form; $owner.TopMost = $true; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Select Project Folder'; try { if ($f.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $f.SelectedPath } } finally { $f.Dispose(); $owner.Dispose() }`;
          const child=childProcess.spawn('powershell.exe',['-NoProfile','-STA','-Command',psCmd],{windowsHide:false,timeout:60000});
          let stdout='';
          child.stdout.on('data',d=>{stdout+=d.toString();});
          const code=await new Promise(resolve=>{child.once('close',resolve);child.once('error',()=>resolve(1));});
          const selected=stdout.trim();
          if(code===0&&selected)return send(200,{path:selected});
          return send(200,{cancelled:true});
        } catch(err) {
          return send(200,{cancelled:true,error:err.message});
        }
      }
  return false;
}
