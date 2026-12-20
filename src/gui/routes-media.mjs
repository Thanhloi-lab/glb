/**
 * routes-media.mjs — Local media streaming (/api/media), Three.js vendor bundle,
 * mobile gallery URL, and Chrome Extension autopilot open/upload/annotate routes.
 */

import path from 'node:path';
import childProcess from 'node:child_process';
import { readFile, writeFile, lstat, stat as fsStat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { jailedPath, isSensitiveInternalMediaPath, parseHttpRange, ensureBrowserPlayableMp4 } from '../../bridge.mjs';

const SAFE_AUTOPILOT_UPLOAD_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.ico',
  '.mp4', '.webm', '.mov', '.ogv', '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus',
  '.glb', '.gltf', '.stl', '.obj', '.pdf', '.txt', '.md', '.csv', '.json',
  '.docx', '.xlsx', '.pptx', '.ai', '.eps', '.vectorcraft'
]);
const DANGEROUS_OPEN_EXTS = /\.(?:exe|bat|cmd|ps1|ps2|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|msi|msp|scr|com|hta|wsf|wsh|ws|reg|dll|cpl|lnk|url|scf|inf|chm|jar|py|pyw|rb|pl|sh|appref-ms|msix|application|gadget)$/i;

export async function handleMediaRoutes(ctx) {
  const { req, res, url, route, send, baseInstallDir, bridge, getUrl } = ctx;
      if(req.method==='GET'&&route==='/api/mobile-gallery-url'){
        const ws=url.searchParams.get('ws')||bridge.activeWorkspace||'mcp';
        const rawLink=bridge.mobileGalleryUrl?bridge.mobileGalleryUrl(ws):`/mobile-gallery?ws=${encodeURIComponent(ws)}`;
        const link=rawLink.startsWith('/')?`http://${host||'127.0.0.1'}:${bridge.port||8787}${rawLink}`:rawLink;
        return send(200,{ok:true,workspace:ws,url:link});
      }
      if((req.method==='GET'||req.method==='HEAD')&&route==='/vendor/three-studio.bundle.js'){
        res.setHeader('Access-Control-Allow-Origin','*');
        res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
        return send(200,await readFile(path.join(baseInstallDir,'chrome-extension','vendor','three-studio.bundle.js')),'application/javascript; charset=utf-8');
      }
      if((req.method==='GET'||req.method==='HEAD'||req.method==='OPTIONS')&&route==='/api/media'){
        const mediaOrigin=req.headers.origin||'';
        const allowedMediaOrigin=!mediaOrigin||mediaOrigin==='https://gemini.google.com'||mediaOrigin.startsWith('chrome-extension://')||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(mediaOrigin);
        if(!allowedMediaOrigin)return send(403,{error:'Origin denied'});
        res.setHeader('Access-Control-Allow-Origin',mediaOrigin||'*');
        res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type, Accept, Range, X-MCP-Extension');
        res.setHeader('Access-Control-Allow-Private-Network','true');
        res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        const target=url.searchParams.get('path');
        if(!target)return send(400,{error:'path parameter required'});
        if(isSensitiveInternalMediaPath(target))return send(403,{error:'Protected internal or credential file denied on /api/media'});
        try{
          const wsParam=url.searchParams.get('ws');
          const wsMap=bridge.workspaces||{};
          const mountMap=bridge.getMediaMounts?bridge.getMediaMounts():{};
          const resolveWsRoot=w=>typeof w==='string'?w:(w&&typeof w.root==='string'?w.root:(w&&typeof w.path==='string'?w.path:''));
          let candidateRoots;
          if(wsParam){
            const explicitRoot=resolveWsRoot(wsMap[wsParam])||resolveWsRoot(mountMap[wsParam])||(wsParam===bridge.activeWorkspace?bridge.root:'');
            if(!explicitRoot){
              return send(404,{error:`Unknown workspace: ${wsParam}`});
            }
            candidateRoots=[explicitRoot];
          }else{
            candidateRoots=[bridge.root].filter(Boolean);
          }
          let filename=null;
          let stat=null;
          let lastErr=null;
          for(const r of Array.from(new Set(candidateRoots))){
            try{
              const cand=await jailedPath(r,target,true);
              const st=await lstat(cand);
              if(st.isFile()&&!st.isSymbolicLink()&&st.nlink<=1){
                filename=cand;
                stat=st;
                break;
              }
            }catch(e){
              lastErr=e;
            }
          }
          const extMap={
            '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
            '.gif':'image/gif','.svg':'image/svg+xml','.bmp':'image/bmp','.ico':'image/x-icon',
            '.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.ogv':'video/ogg',
            '.glb':'model/gltf-binary','.gltf':'model/gltf+json',
            '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4','.flac':'audio/flac','.aac':'audio/aac','.opus':'audio/ogg','.json':'application/json',
            '.pdf':'application/pdf','.zip':'application/zip','.csv':'text/csv; charset=utf-8',
            '.txt':'text/plain; charset=utf-8','.md':'text/markdown; charset=utf-8','.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8',
            '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            '.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            '.ai':'application/postscript','.eps':'application/postscript','.ps':'application/postscript',
            '.stl':'model/stl','.obj':'model/obj','.vectorcraft':'application/json'
          };
          if(!filename||!stat){
            if(lastErr&&String(lastErr.message||'').includes('escapes'))return send(403,{error:lastErr.message});
            return send(404,{error:'Media file not found'});
          }
          const ext=path.extname(filename).toLowerCase();
          const mime=extMap[ext]||'application/octet-stream';
          const safeBase=path.basename(filename).replace(/["\\\r\n]/g,'_');
          const rawLocalQual=String(url.searchParams.get('quality')||'').trim().toLowerCase();
          const wantDownload=url.searchParams.get('download')==='1'||url.searchParams.get('download')==='true';
          const wantFullLocal=wantDownload||url.searchParams.get('full')==='1'||url.searchParams.get('raw')==='1'||url.searchParams.get('preview')==='0'||['full','raw','original','lossless'].includes(rawLocalQual);
          const wantHqLocal=!wantFullLocal&&(url.searchParams.get('hq')==='1'||url.searchParams.get('hd')==='1'||['hq','hd','high','uhd','4k'].includes(rawLocalQual));
          const localMaxDim=Math.max(0,Math.min(8192,Number(url.searchParams.get('maxDim')||0)||0));
          const localPrevOpts={quality:wantHqLocal?'hq':'standard',maxDim:localMaxDim||undefined};
          const wantPreview=!wantFullLocal&&(wantHqLocal||localMaxDim>0||url.searchParams.get('preview')==='1'||((mime.startsWith('image/')&&(stat.size>10*1024*1024||bridge.needsImageWebOptimization?.(filename,stat,mime,localPrevOpts)))||(mime.startsWith('video/')&&stat.size>2560*1024)));
          if(url.searchParams.get('format')==='json'){
            if(wantPreview&&typeof bridge.getCompressedMediaPreview==='function'&&(mime.startsWith('image/')||mime.startsWith('video/'))){
              const prev=await bridge.getCompressedMediaPreview(filename,stat,mime,localPrevOpts);
              if(prev&&prev.base64){
                const pMime=prev.previewMime||mime;
                res.writeHead(200,{
                  'Content-Type':'application/json; charset=utf-8',
                  'Cache-Control':'no-store',
                  'Access-Control-Allow-Origin':mediaOrigin||'*',
                  'Access-Control-Allow-Private-Network':'true',
                  'Cross-Origin-Resource-Policy':'cross-origin',
                  'X-Content-Type-Options':'nosniff'
                });
                res.end(JSON.stringify({
                  ok:true,
                  path:target,
                  mimeType:pMime,
                  originalMimeType:mime,
                  mediaQuality:prev.previewCompressed?(wantHqLocal?'hq':'preview'):'full',
                  previewCompressed:Boolean(prev.previewCompressed),
                  width:prev.width||undefined,
                  height:prev.height||undefined,
                  originalWidth:prev.originalWidth||undefined,
                  originalHeight:prev.originalHeight||undefined,
                  size:stat.size,
                  originalSize:stat.size,
                  previewSize:prev.buffer?prev.buffer.length:stat.size,
                  dataUri:`data:${pMime};base64,${prev.base64}`
                }));
                return;
              }
            }
            if(stat.size>32*1024*1024)return send(413,{error:'Media exceeds 32 MiB JSON limit'});
            const buf=await readFile(filename);
            res.writeHead(200,{
              'Content-Type':'application/json; charset=utf-8',
              'Cache-Control':'no-store',
              'Access-Control-Allow-Origin':mediaOrigin||'*',
              'Access-Control-Allow-Private-Network':'true',
              'Cross-Origin-Resource-Policy':'cross-origin',
              'X-Content-Type-Options':'nosniff'
            });
            res.end(JSON.stringify({
              ok:true,
              path:target,
              mimeType:mime,
              mediaQuality:'full',
              previewCompressed:false,
              size:stat.size,
              originalSize:stat.size,
              dataUri:`data:${mime};base64,${buf.toString('base64')}`
            }));
            return;
          }
          if(!wantFullLocal&&(wantHqLocal||localMaxDim>0||url.searchParams.get('preview')==='1')&&typeof bridge.getCompressedMediaPreview==='function'&&(mime.startsWith('image/')||mime.startsWith('video/'))){
            const prev=await bridge.getCompressedMediaPreview(filename,stat,mime,localPrevOpts);
            if(prev&&prev.buffer){
              const pMime=prev.previewMime||mime;
              const mQual=prev.previewCompressed?(wantHqLocal?'hq':'preview'):'full';
              res.writeHead(200,{
                'Content-Type':pMime,
                'Content-Length':prev.buffer.length,
                'Cache-Control':'no-store',
                'Access-Control-Allow-Origin':mediaOrigin||'*',
                'Access-Control-Allow-Private-Network':'true',
                'Access-Control-Expose-Headers':'X-MCP-Preview-Compressed, X-MCP-Original-Size, X-MCP-Image-Width, X-MCP-Image-Height, X-MCP-Original-Width, X-MCP-Original-Height, X-MCP-Media-Quality',
                'Cross-Origin-Resource-Policy':'cross-origin',
                'X-Content-Type-Options':'nosniff',
                'X-MCP-Preview-Compressed':prev.previewCompressed?'1':'0',
                'X-MCP-Media-Quality':mQual,
                'X-MCP-Original-Size':String(stat.size),
                ...(prev.width?{'X-MCP-Image-Width':String(prev.width),'X-MCP-Image-Height':String(prev.height||0)}:{}),
                ...(prev.originalWidth?{'X-MCP-Original-Width':String(prev.originalWidth),'X-MCP-Original-Height':String(prev.originalHeight||0)}:{})
              });
              res.end(req.method==='HEAD'?'':prev.buffer);
              return;
            }
          }
          let streamMime=mime;
          if(!wantDownload&&ext==='.mp4'){
            const wsRootCache=wsParam&&resolveWsRoot(wsMap[wsParam])?resolveWsRoot(wsMap[wsParam]):(bridge.root||path.dirname(filename));
            const playable=await ensureBrowserPlayableMp4(filename,stat,mime,{cacheDir:path.join(wsRootCache,'.agents','cache','media')});
            filename=playable.filename;
            stat=playable.stat;
            streamMime=playable.mime||mime;
          }
          const headers={
            'Content-Type':streamMime,
            'Accept-Ranges':'bytes',
            'Content-Length':stat.size,
            'Content-Disposition':`${wantDownload?'attachment':'inline'}; filename="${safeBase}"`,
            'Cache-Control':'no-store',
            'Access-Control-Allow-Origin':mediaOrigin||'*',
            'Access-Control-Allow-Private-Network':'true',
            'Cross-Origin-Resource-Policy':'cross-origin',
            'X-Content-Type-Options':'nosniff'
          };
          if(ext==='.svg'){
            headers['Content-Security-Policy']="sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
          }else if(ext==='.html'||ext==='.htm'){
            headers['Content-Security-Policy']="sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob: data:; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'";
          }
          const rangeHeader=req.headers.range;
          if(rangeHeader!==undefined){
            const parsedRange=parseHttpRange(rangeHeader,stat.size);
            if(!parsedRange){
              res.writeHead(416,{...headers,'Content-Range':`bytes */${stat.size}`,'Content-Length':0});
              res.end();
              return;
            }
            const {start,end}=parsedRange;
            headers['Content-Range']=`bytes ${start}-${end}/${stat.size}`;
            headers['Content-Length']=end-start+1;
            res.writeHead(206,headers);
            if(req.method==='HEAD'){res.end();return;}
            const rStream=createReadStream(filename,{start,end});
            const cleanupR=()=>rStream.destroy();
            res.once('close',cleanupR);
            rStream.once('error',()=>{res.off('close',cleanupR);if(!res.headersSent)send(404,{error:'Media read failed'});else res.destroy();});
            rStream.once('close',()=>res.off('close',cleanupR));
            rStream.pipe(res);
            return;
          }
          res.writeHead(200,headers);
          if(req.method==='HEAD'){res.end();return;}
          const stream=createReadStream(filename);
          const cleanupStream=()=>stream.destroy();
          res.once('close',cleanupStream);
          stream.once('error',()=>{res.off('close',cleanupStream);if(!res.headersSent)send(404,{error:'Media read failed'});else res.destroy();});
          stream.once('close',()=>res.off('close',cleanupStream));
          stream.pipe(res);
          return;
        }catch(err){
          const msg=String(err.message||'');
          return send((msg.includes('escapes')||msg.includes('Protected')||msg.includes('denied'))?403:404,{error:err.message});
        }
      }
      if((req.method==='POST'||req.method==='OPTIONS')&&(route==='/api/autopilot/open'||route==='/api/autopilot/upload'||route==='/api/autopilot/annotate')){
        const reqOrigin=req.headers.origin||'';
        const allowedOrigin=reqOrigin!=='null'&&(!reqOrigin||reqOrigin==='https://gemini.google.com'||/^chrome-extension:\/\//i.test(reqOrigin)||/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(reqOrigin));
        if(!allowedOrigin)return send(403,{error:'Origin denied'});
        res.setHeader('Access-Control-Allow-Origin',reqOrigin||'*');
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Private-Network','true');
        res.setHeader('Access-Control-Allow-Methods','POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers','Content-Type, X-MCP-Extension, X-MCP-Dashboard');
        if(req.method==='OPTIONS'){res.writeHead(204).end();return;}
        if(!/^application\/json\b/i.test(req.headers['content-type']||''))return send(415,{error:'application/json required'});
        const isSameHostDashboard=Boolean((!reqOrigin||(req.headers.host&&reqOrigin===`http://${req.headers.host}`))&&req.headers['x-mcp-dashboard']==='1');
        if(route==='/api/autopilot/open'){
          let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>16384)throw Error('Request too large');}
          const {path:targetPath,reveal=true,ws:openWs=''}=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
          if(typeof targetPath!=='string'||!targetPath.trim())return send(400,{error:'path required'});
          if(isSensitiveInternalMediaPath(targetPath))return send(403,{error:'Protected internal file denied'});
          const installDir=fileURLToPath(new URL('.',import.meta.url));
          const wsMapOpen=bridge.workspaces||{};
          const resolveWsOpen=w=>typeof w==='string'?w:(w&&typeof w.root==='string'?w.root:'');
          const normOpen=targetPath.replaceAll('\\','/').replace(/^\/+/,'');
          const roots=normOpen.startsWith('gemini_cloud_images/')
            ?Array.from(new Set([installDir,bridge.root].filter(Boolean)))
            :(openWs&&resolveWsOpen(wsMapOpen[openWs])?[resolveWsOpen(wsMapOpen[openWs])]:Array.from(new Set([bridge.root,installDir].filter(Boolean))));
          let resolved=null;
          for(const r of roots){
            try{const cand=await jailedPath(r,targetPath);const st=await lstat(cand);if(st.isFile()&&!st.isSymbolicLink()){resolved=cand;break;}}catch{}
          }
          if(!resolved)return send(404,{error:'File not found on local PC'});
          const isDangerousExt=DANGEROUS_OPEN_EXTS.test(resolved);
          const safeReveal=Boolean(reveal)||isDangerousExt||!isSameHostDashboard;
          if(process.platform==='win32'&&!process.env.TEST_DISABLE_EXPLORER){
            if(safeReveal){const cp=childProcess.spawn(path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[`/select,${resolved}`],{windowsHide:false,detached:true,stdio:'ignore'});cp.on('error',()=>{});cp.unref();}
            else{const cp=childProcess.spawn(path.join(process.env.SystemRoot||'C:\\Windows','System32','cmd.exe'),['/c','start','',resolved],{windowsHide:true,detached:true,stdio:'ignore'});cp.on('error',()=>{});cp.unref();}
          }
          return send(200,{ok:true,path:isSameHostDashboard?resolved:normOpen,action:safeReveal?'reveal':'open'});
        }
        if(route==='/api/autopilot/upload'){
          let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>45*1024*1024)throw Error('Upload exceeds 32 MiB limit');}
          const {fileName,dataBase64,subdir='uploads'}=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
          if(typeof fileName!=='string'||!fileName.trim()||typeof dataBase64!=='string')return send(400,{error:'fileName and dataBase64 required'});
          const safeName=path.basename(fileName.trim()).replace(/[^a-zA-Z0-9._ -]/g,'_').replace(/^\.+|\.+$/g,'')||'upload.txt';
          const uploadExt=path.extname(safeName).toLowerCase();
          if(!SAFE_AUTOPILOT_UPLOAD_EXTS.has(uploadExt)||DANGEROUS_OPEN_EXTS.test(safeName)){
            return send(403,{error:`Disallowed upload file extension: ${uploadExt||'(none)'}`});
          }
          const rawSubdir=String(subdir||'uploads').trim();
          if(rawSubdir!=='uploads'&&rawSubdir!=='gemini_cloud_images'){
            return send(403,{error:'Upload subdir must be "uploads" or "gemini_cloud_images"'});
          }
          const safeSubdir=rawSubdir;
          const relDest=`${safeSubdir}/${safeName}`;
          const installDir=fileURLToPath(new URL('.',import.meta.url));
          const uploadBaseRoot=safeSubdir==='gemini_cloud_images'?installDir:bridge.root;
          const destPath=await jailedPath(uploadBaseRoot,relDest,true);
          const {mkdir}=await import('node:fs/promises');
          await mkdir(path.dirname(destPath),{recursive:true});
          const buf=Buffer.from(dataBase64,'base64');
          await writeFile(destPath,buf);
          return send(200,{ok:true,path:relDest,fileName:safeName,size:buf.length,workspace:bridge.activeWorkspace||'mcp',promptToken:`[LOCAL_FILE:${relDest}]`});
        }
        if(route==='/api/autopilot/annotate'){
          let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>45*1024*1024)throw Error('Annotation payload exceeds 32 MiB limit');}
          const body=cleanProtoObj(raw.trim()?JSON.parse(raw):{});
          if(!bridge.saveMediaAnnotation)return send(503,{error:'Media annotation service unavailable'});
          const saved=await bridge.saveMediaAnnotation(body);
          return send(200,saved);
        }
      }
  return false;
}
