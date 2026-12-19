import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn,execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';
import {createBridge,cloudSchema,parseHttpRange,streamMediaResponse} from '../bridge.mjs';

const HAS_PYTHON_VISION = (() => {
  try {
    execFileSync('python', ['-P', '-c', 'import cv2, numpy, PIL'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    return true;
  } catch {
    return false;
  }
})();

function inspectSchema(schema){
  if(!schema||typeof schema!=='object')return;
  if(schema.type==='object')assert.ok(schema.properties&&!Array.isArray(schema.properties));
  if(schema.description)assert.ok(schema.description.length<1024);
  for(const value of Object.values(schema.properties??{}))inspectSchema(value);
  if(schema.items)inspectSchema(schema.items);
  for(const key of ['anyOf','oneOf','allOf'])for(const value of schema[key]??[])inspectSchema(value);
  if(typeof schema.additionalProperties==='object')inspectSchema(schema.additionalProperties);
  for(const key of ['$defs','definitions'])for(const value of Object.values(schema[key]??{}))inspectSchema(value);
}

test('cloud schema normalization covers nested objects without mutating harness declarations',()=>{
  const original={type:'object',description:'x'.repeat(2000),properties:{records:{type:'array',items:{type:'object'}},choice:{anyOf:[{type:'object'}]}},additionalProperties:{type:'object'},$defs:{entry:{type:'object'}}};
  const normalized=cloudSchema(original);inspectSchema(normalized);
  assert.equal(original.description.length,2000);
  assert.equal(original.properties.records.items.properties,undefined);
});

test('Gemini-style HTTP handshake discovers compliant native and real harness tools',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-catalog-'));
  const b=await createBridge({root,secret:'a'.repeat(64),approval:async()=>true});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.listen(0);
  const post=async(method,params={})=>{
    const res=await fetch(`${b.url}/mcp/${b.secret}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    assert.equal(res.status,200);const reply=await res.json();assert.equal(reply.error,undefined);return reply.result;
  };
  assert.ok((await post('initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'gemini-regression',version:'1'}})).serverInfo);
  const {tools}=await post('tools/list');
  const sessRes=await fetch(`${b.url}/mcp/${b.secret}`,{method:'POST',headers:{'Content-Type':'application/json','Mcp-Session-Id':'task-session-123'},body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})});
  assert.equal(sessRes.status,200);assert.equal(sessRes.headers.get('mcp-session-id'),'task-session-123');
  const delRes=await fetch(`${b.url}/mcp/${b.secret}`,{method:'DELETE',headers:{'Mcp-Session-Id':'task-session-123'}});
  assert.equal(delRes.status,204);assert.equal(delRes.headers.get('mcp-session-id'),'task-session-123');
  if(process.env.DSH_HOME){assert.equal(b.dshStatus.status,'ready');assert.ok(tools.some(tool=>tool.name==='run_command'));}
  for(const tool of tools){assert.ok(tool.description.length<1024,tool.name);inspectSchema(tool.inputSchema);}
  const memory=tools.find(tool=>tool.name==='memory_record').inputSchema.properties;
  assert.ok(memory.constitution.properties.commands.properties.test);
  assert.ok(memory.tasks.items.properties.title);
  assert.equal((await post('tools/call',{name:'memory_record',arguments:{action:'brief'}})).isError,undefined);
  // Gemini Task mode session header continuity and DELETE teardown
  const sessionRes=await fetch(`${b.url}/mcp/${b.secret}`,{method:'POST',headers:{'Content-Type':'application/json','Mcp-Session-Id':'gemini-task-session-01'},body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/list',params:{}})});
  assert.equal(sessionRes.status,200);
  assert.equal(sessionRes.headers.get('mcp-session-id'),'gemini-task-session-01');
  assert.equal(delRes.status,204);
  const withoutHarness=await createBridge({root,secret:'b'.repeat(64),home:null});
  try{for(const tool of await withoutHarness.getTools()){assert.ok(tool.description.length<1024);inspectSchema(tool.inputSchema);}}
  finally{await withoutHarness.close();}
});

test('malformed media escapes and multibyte signatures cannot crash the HTTP server',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-media-'));
  const b=await createBridge({root,secret:'a'.repeat(64),home:null});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.listen(0);
  for(const [url,status] of [['/media/%ZZ',400],['/media/x?sig='+encodeURIComponent('é'.repeat(32)),403],['/media/'+encodeURIComponent('é'.repeat(32))+'/x',403]])assert.equal((await fetch(b.url+url)).status,status);
  assert.equal((await fetch(b.url)).status,200);
});

test('dashboard restart preserves registry anchor, selected workspace and current policy',async t=>{
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-restart-'));
  const root=path.join(base,'registry'),selected=path.join(base,'selected'),capture=path.join(base,'restart.json');
  await fs.mkdir(root);await fs.mkdir(selected);
  const launcher=fileURLToPath(new URL('../launcher.mjs',import.meta.url));
  const preload=path.join(base,'preload.mjs');
  // Stub external tunnel/indexer processes; exercise the real launcher, bridge and dashboard.
  await fs.writeFile(preload,`import cp from 'node:child_process';import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';
const spawn=cp.spawn,exec=cp.execFileSync,fetch=globalThis.fetch;
cp.execFileSync=(file,args,options)=>file==='audit-tailscale'? '':exec(file,args,options);
cp.spawn=(file,args,options)=>{
 if(args?.[0]===${JSON.stringify(launcher)}){const e=options.env;fs.writeFileSync(${JSON.stringify(capture)},JSON.stringify({root:e.WORKSPACE_ROOT,policy:e.BRIDGE_APPROVAL_POLICY,secret:e.BRIDGE_SECRET,port:e.PORT,guiPort:e.GUI_PORT,hidden:options.windowsHide}));return spawn(process.execPath,['-e',''],options);}
 if(args?.[0]==='autoindex')return spawn(process.execPath,['-e',''],options);
 return spawn(file,args,options);
};
globalThis.fetch=(url,...args)=>String(url)==='http://audit-xerj.invalid'?Promise.resolve(new Response('{}')):fetch(url,...args);syncBuiltinESMExports();`);
  const child=spawn(process.execPath,['--import',pathToFileURL(preload).href,launcher],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,DSH_HOME:process.env.DSH_HOME??base,WORKSPACE_ROOT:root,BRIDGE_SECRET:'A'.repeat(64),BRIDGE_APPROVAL_POLICY:'auto',BRIDGE_DOCKER_DISABLED:'1',TUNNEL_PROVIDER:'tailscale',TAILSCALE_BIN:'audit-tailscale',TAILSCALE_DOMAIN:'audit.ts.net',XERJ_URL:'http://audit-xerj.invalid',PORT:'0',GUI_PORT:'0'}});
  const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}await fs.rm(base,{recursive:true,force:true});});
  let output='',errors='';child.stderr.on('data',chunk=>errors+=chunk);
  const gui=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Dashboard startup timeout: '+errors)),20000);
    child.stdout.on('data',chunk=>{output+=chunk;const match=output.match(/Dashboard: (http:\/\/[^\s]+)/);if(match){clearTimeout(timer);resolve(match[1]);}});
    exited.then(()=>{clearTimeout(timer);reject(Error('Launcher exited: '+errors));},reject);
  });
  const settings=await fetch(gui+'/api/settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaces:{project:selected},activeWorkspace:'project',approvalPolicy:'manual'})});
  assert.equal(settings.status,200);
  assert.equal((await fetch(gui+'/api/restart',{method:'POST',headers:{'X-MCP-Dashboard':'1'}})).status,200);
  assert.equal(await exited,0,errors);
  const next=JSON.parse(await fs.readFile(capture,'utf8'));
  assert.deepEqual(next,{root,policy:'manual',secret:'a'.repeat(64),port:'0',guiPort:'0',hidden:true});
  const restored=await createBridge({root,secret:next.secret,home:null});
  try{assert.equal(restored.root,selected);assert.equal(restored.activeWorkspace,'project');}
  finally{await restored.close();}
});

test('invalid nested memory cannot poison durable state or prevent a restart',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-memory-validation-'));
  let b=await createBridge({root,secret:'a'.repeat(64),home:null,approval:async()=>true});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  for(const tasks of [[null],[[]],[{}],[{id:'T-1',title:42}],[{id:'T-1',title:'Test',touchedFiles:[null]}]])await assert.rejects(b.call('memory_record',{action:'tasks',tasks}));
  await assert.rejects(b.call('memory_record',{action:'constitution',constitution:{commands:[]}}));
  const state=JSON.parse(await fs.readFile(path.join(root,'.agents/memory/tasks.json'),'utf8'));
  assert.equal(state.revision,0);assert.deepEqual(state.tasks,[]);
  await b.close();b=await createBridge({root,secret:'a'.repeat(64),home:null});
  assert.ok(await b.getMemoryBrief());
});

test('workspace fallback and rejected settings keep root and active selection synchronized',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-workspace-fallback-')),project=path.join(root,'project');await fs.mkdir(project);
  let b=await createBridge({root,secret:'a'.repeat(64),home:null});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.setWorkspaces({project},'project');
  const previous=b.activeWorkspaces;
  await assert.rejects(b.setWorkspaces({},'missing',false,{activeWorkspaces:[]}));
  assert.deepEqual(b.activeWorkspaces,previous);
  await b.close();await fs.rename(project,project+'-moved');
  b=await createBridge({root,secret:'a'.repeat(64),home:null});
  assert.equal(b.root,root);assert.equal(b.workspaces[b.activeWorkspace],root);
  assert.ok(b.activeWorkspaces.includes(b.activeWorkspace));
});

test('O01 & O06: unauthenticated headers cannot poison media origins and serverName persists across restarts',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-origin-name-'));
  const prevDomain=process.env.TAILSCALE_DOMAIN;
  process.env.TAILSCALE_DOMAIN='trusted-node.ts.net';
  let b=await createBridge({root,secret:'a'.repeat(64),home:null,approval:async()=>true});
  t.after(async()=>{
    if(prevDomain===undefined)delete process.env.TAILSCALE_DOMAIN;
    else process.env.TAILSCALE_DOMAIN=prevDomain;
    await b.close();
    await fs.rm(root,{recursive:true,force:true});
  });
  await b.listen(0);
  await fetch(b.url+'/',{headers:{'X-Forwarded-Host':'evil.attacker.invalid','X-Forwarded-Proto':'http'}});
  await fetch(b.url+'/mcp/wrong',{headers:{'X-Forwarded-Host':'evil.attacker.invalid'}});
  assert.ok(b.mediaUrl('demo.png').startsWith('https:'+'//trusted-node.ts.net/media/demo.png?sig='));
  await b.setName('Persistent Audit Bridge');
  assert.equal(b.name,'Persistent Audit Bridge');
  await b.close();
  b=await createBridge({root,secret:'a'.repeat(64),home:null,approval:async()=>true});
  assert.equal(b.name,'Persistent Audit Bridge');
});

test('O02: HTTP Range parser and media streaming handle suffix, clamped EOF, multi-range and stream errors',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-range-'));
  const content=Buffer.from('0123456789abcdefghijklmnopqrstuvwxyzABCD');
  await fs.writeFile(path.join(root,'clip.mp4'),content);
  const b=await createBridge({root,secret:'b'.repeat(64),home:null,approval:async()=>true});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.listen(0);
  const mediaUrlStr=b.mediaUrl('clip.mp4');
  const qIndex=mediaUrlStr.indexOf('/media/');
  const targetUrl=b.url+mediaUrlStr.slice(qIndex);

  // 1. Suffix range bytes=-10
  const suffixRes=await fetch(targetUrl,{headers:{Range:'bytes=-10'}});
  assert.equal(suffixRes.status,206);
  assert.equal(suffixRes.headers.get('content-range'),`bytes 30-39/${content.length}`);
  assert.deepEqual(Buffer.from(await suffixRes.arrayBuffer()),content.subarray(30,40));

  // 2. Clamped EOF range bytes=35-9999
  const clampedRes=await fetch(targetUrl,{headers:{Range:'bytes=35-9999'}});
  assert.equal(clampedRes.status,206);
  assert.equal(clampedRes.headers.get('content-range'),`bytes 35-39/${content.length}`);
  assert.equal(clampedRes.headers.get('content-length'),'5');
  assert.deepEqual(Buffer.from(await clampedRes.arrayBuffer()),content.subarray(35,40));

  // 3. Invalid / multi-range rejected with 416
  for(const bad of ['bytes=-0','bytes=0-2, 4-6','bytes=100-200','bytes=20-10','items=0-5']){
    const badRes=await fetch(targetUrl,{headers:{Range:bad}});
    assert.equal(badRes.status,416,bad);
  }
  assert.equal(parseHttpRange('bytes=-5',10).start,5);

  // 4. Stream error before open invokes onNotFound without unhandled exception
  let notFoundCalled=false;
  const fakeRes=Object.assign(new EventEmitter(),{headersSent:false,writeHead(){this.headersSent=true;return this;},end(){},destroy(){}});
  await streamMediaResponse({
    filename:'missing.mp4',
    size:10,
    rangeHeader:undefined,
    res:fakeRes,
    createStream:()=>{
      const s=Object.assign(new EventEmitter(),{destroy(){},pipe(){}});
      setImmediate(()=>s.emit('error',new Error('ENOENT')));
      return s;
    },
    onNotFound:()=>{notFoundCalled=true;}
  });
  assert.equal(notFoundCalled,true);
});

test('O03, O04 & O08: serialized memory revisions, bounded tail reads and corrupt-state backup recovery',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-mem-resilience-'));
  const memDir=path.join(root,'.agents','memory');
  await fs.mkdir(memDir,{recursive:true});
  await fs.writeFile(path.join(memDir,'constitution.json'),'{corrupt json','utf8');
  await fs.writeFile(path.join(memDir,'tasks.json'),JSON.stringify({revision:4,tasks:[null]}),'utf8');
  const episodesFile=path.join(memDir,'episodes.jsonl');
  const lines=[];
  for(let i=1;i<=600;i++)lines.push(JSON.stringify({id:`ep-${i}`,time:new Date().toISOString(),agentId:'test',action:`step-${i}`,files:['x.js'],summary:'padding '.repeat(25)+`#${i}`}));
  await fs.writeFile(episodesFile,lines.join('\n')+'\n','utf8');

  const b=await createBridge({root,secret:'c'.repeat(64),home:null,approval:async()=>true});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});

  // O08: Corrupt files were backed up and repaired
  const entries=await fs.readdir(memDir);
  assert.ok(entries.some(name=>name.startsWith('constitution.json.corrupt-')&&name.endsWith('.bak')));
  assert.ok(entries.some(name=>name.startsWith('tasks.json.corrupt-')&&name.endsWith('.bak')));

  // O04: Bounded backward read returns the exact last 5 episodes from >100 KiB log
  const brief=await b.getMemoryBrief();
  assert.equal(brief.recentActivity.length,5);
  assert.equal(brief.recentActivity.at(-1).action,'step-600');

  // O03: Concurrent expectedRevision:0 mutations serialize so exactly one succeeds and one fails with revision conflict
  const results=await Promise.allSettled([
    b.call('memory_record',{action:'tasks',expectedRevision:0,activeGoal:'Goal A',tasks:[{id:'T-1',title:'Task A',status:'in_progress'}]}),
    b.call('memory_record',{action:'tasks',expectedRevision:0,activeGoal:'Goal B',tasks:[{id:'T-2',title:'Task B',status:'in_progress'}]})
  ]);
  const fulfilled=results.filter(r=>r.status==='fulfilled');
  const rejected=results.filter(r=>r.status==='rejected');
  assert.equal(fulfilled.length,1);
  assert.equal(rejected.length,1);
  assert.match(rejected[0].reason.message,/revision conflict/i);
});

test('read_file, write_file, and dsh_exec on local images and videos populate autopilot recentMedia with CSP-safe dataUri and localMedia tokens',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-recent-media-'));
  const pngBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
  const mp4Bytes=Buffer.from('00000018667479706d703432000000006d70343269736f6d','hex');
  const b=await createBridge({root,secret:'d'.repeat(64),home:null,approval:async()=>true});
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.listen(0);

  await b.call('write_file',{path:'assets/pixel.png',content:pngBytes.toString('base64'),encoding:'base64'});
  let nudge=b.getAutopilotNudge();
  assert.equal(nudge.recentMedia.length,1);
  assert.equal(nudge.recentMedia[0].path,'assets/pixel.png');
  assert.match(nudge.recentMedia[0].dataUri,/^data:image\/png;base64,/);

  const readRes=await b.call('read_file',{path:'assets/pixel.png'});
  const meta=JSON.parse(readRes.content.find(c=>c.type==='text').text.split('\n\n---\n')[0]);
  assert.match(meta.localMedia,/^\[LOCAL_MEDIA:image\|assets\/pixel\.png\|/);
  assert.ok(meta.displayHint.includes('localMedia'));
  nudge=b.getAutopilotNudge();
  assert.equal(nudge.recentMedia.length,1);
  assert.equal(nudge.recentMedia[0].tool,'read_file');

  // Video write_file and read_file populate recentMedia with data:video/mp4;base64,...
  await b.call('write_file',{path:'assets/demo.mp4',content:mp4Bytes.toString('base64'),encoding:'base64'});
  nudge=b.getAutopilotNudge();
  const vidItem=nudge.recentMedia.find(m=>m.path==='assets/demo.mp4');
  assert.ok(vidItem,'Video must be recorded in recentMedia on write_file');
  assert.match(vidItem.dataUri,/^data:video\/mp4;base64,/);
  assert.equal(vidItem.linkFreeMedia,'[LOCAL_MEDIA:video|assets/demo.mp4]');

  const readVidRes=await b.call('read_file',{path:'assets/demo.mp4'});
  const vidMeta=JSON.parse(readVidRes.content.find(c=>c.type==='text').text.split('\n\n---\n')[0]);
  assert.equal(vidMeta.linkFreeMedia,'[LOCAL_MEDIA:video|assets/demo.mp4]');
  assert.match(vidMeta.localMedia,/^\[LOCAL_MEDIA:video\|assets\/demo\.mp4\|/);
  nudge=b.getAutopilotNudge();
  const vidAfterRead=nudge.recentMedia.find(m=>m.path==='assets/demo.mp4');
  assert.equal(vidAfterRead.tool,'read_file');
  assert.match(vidAfterRead.dataUri,/^data:video\/mp4;base64,/);

  // dsh_exec auto-captures newly generated image/video files referenced in args/stdout
  await b.call('dsh_exec',{
    executable:'node',
    args:['-e',`require('fs').writeFileSync('assets/generated_plot.png', Buffer.from('${pngBytes.toString('base64')}', 'base64')); console.log('Saved assets/generated_plot.png');`]
  });
  nudge=b.getAutopilotNudge();
  const genPlot=nudge.recentMedia.find(m=>m.path==='assets/generated_plot.png');
  assert.ok(genPlot,'dsh_exec must auto-record newly generated image into recentMedia');
  assert.equal(genPlot.tool,'dsh_exec');
  assert.match(genPlot.dataUri,/^data:image\/png;base64,/);

  // Loopback /media/ request with X-MCP-Extension header succeeds even without signature
  const extMediaRes=await fetch(`${b.url}/media/assets/demo.mp4`,{headers:{'X-MCP-Extension':'1'}});
  assert.equal(extMediaRes.status,200);
  assert.equal(extMediaRes.headers.get('content-type'),'video/mp4');

  // Oversized image (>1.5 MiB BMP/PNG) and oversized video (.mov / >2.5 MiB) auto-compress into lightweight previews
  if (!HAS_PYTHON_VISION) return;
  await b.call('dsh_exec',{
    executable:'python',
    args:['-c',`
import cv2, numpy as np
from PIL import Image
arr = np.random.randint(0, 255, (1400, 1800, 3), dtype=np.uint8)
Image.fromarray(arr).save('assets/huge_render.bmp')
vw = cv2.VideoWriter('assets/huge_clip.mov', cv2.VideoWriter_fourcc(*'mp4v'), 24.0, (1280, 720))
for i in range(24):
    frm = np.zeros((720, 1280, 3), dtype=np.uint8)
    frm[:, :] = (40 + i*4, 100, 180)
    cv2.putText(frm, f'F{i}', (100, 360), cv2.FONT_HERSHEY_SIMPLEX, 3, (255, 255, 255), 5)
    vw.write(frm)
vw.release()
print('Generated assets/huge_render.bmp and assets/huge_clip.mov')
`]
  });
  const readHugeImg=await b.call('read_file',{path:'assets/huge_render.bmp'});
  const hugeImgMeta=JSON.parse(readHugeImg.content.find(c=>c.type==='text').text.split('\n\n---\n')[0]);
  assert.equal(hugeImgMeta.previewCompressed,true);
  assert.ok(hugeImgMeta.previewSize<hugeImgMeta.originalSize,'Preview size must be smaller than original BMP');
  nudge=b.getAutopilotNudge();
  const hugeImgNudge=nudge.recentMedia.find(m=>m.path==='assets/huge_render.bmp');
  assert.ok(hugeImgNudge);
  assert.equal(hugeImgNudge.previewCompressed,true);
  assert.match(hugeImgNudge.dataUri,/^data:image\/jpeg;base64,/);

  const previewHttpRes=await fetch(`${b.url}/media/assets/huge_render.bmp?preview=1`,{headers:{'X-MCP-Extension':'1'}});
  assert.equal(previewHttpRes.status,200);
  assert.equal(previewHttpRes.headers.get('x-mcp-preview-compressed'),'1');
  assert.equal(previewHttpRes.headers.get('content-type'),'image/jpeg');

  const readHugeVid=await b.call('read_file',{path:'assets/huge_clip.mov'});
  const hugeVidMeta=JSON.parse(readHugeVid.content.find(c=>c.type==='text').text.split('\n\n---\n')[0]);
  assert.equal(hugeVidMeta.previewCompressed,true);
  assert.ok(hugeVidMeta.storyboardB64&&hugeVidMeta.storyboardB64.length>100,'Oversized/MOV video read_file must include 2x2 storyboard JPEG');
  nudge=b.getAutopilotNudge();
  const hugeVidNudge=nudge.recentMedia.find(m=>m.path==='assets/huge_clip.mov');
  assert.ok(hugeVidNudge);
  assert.equal(hugeVidNudge.previewCompressed,true);
  assert.match(hugeVidNudge.dataUri,/^data:(?:video\/webm|image\/jpeg);base64,/);

  // batch_action.reads (readFiles) supports images and videos with preview compression and linkFreeMedia
  const batchReadMedia=await b.call('batch_action',{reads:{paths:['assets/huge_render.bmp','assets/huge_clip.mov']}});
  const batchReadPayload=JSON.parse(batchReadMedia.content[0].text.split('\n\n---\n')[0]);
  assert.equal(batchReadPayload.reads.files.length,2);
  assert.equal(batchReadPayload.reads.files[0].linkFreeMedia,'[LOCAL_MEDIA:image|assets/huge_render.bmp]');
  assert.equal(batchReadPayload.reads.files[0].previewCompressed,true);
  assert.equal(batchReadPayload.reads.files[1].linkFreeMedia,'[LOCAL_MEDIA:video|assets/huge_clip.mov]');
  assert.equal(batchReadPayload.reads.files[1].previewCompressed,true);
});

test('chrome-extension/content.js renders inline images and videos on live https://gemini.google.com DOM and upgrades blocked links to blob URLs',async t=>{
  let chromium;
  try{({chromium}=await import('playwright'));}catch{t.skip('Playwright not available');return;}
  const autopilotCode=await fs.readFile(new URL('../chrome-extension/content.js',import.meta.url),'utf8');
  const samplePngDataUri='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sampleMp4DataUri='data:video/mp4;base64,AAAAGGZ0eXBtcDQyAAAAAG1wNDJpc29t';
  const browser=await chromium.launch({headless:true}).catch(()=>chromium.launch({channel:'chrome',headless:true}));
  t.after(async()=>{await browser.close();});
  const context=await browser.newContext();
  const page=await context.newPage();
  await page.route('https://gemini.google.com/**',async route=>{
    await route.fulfill({
      status:200,
      contentType:'text/html; charset=utf-8',
      body:`<!doctype html><html><head><title>Gemini</title></head><body>
        <user-query><strong>@Local MCP</strong> Render chart and video</user-query>
        <model-response id="resp-1">
          <p>Blocked link: <a id="blocked-chat-link" href="https://node1.example.ts.net/media/charts/revenue.png?sig=abc&ws=mcp">revenue.png</a></p>
          <p>Code-wrapped token: <code>[LOCAL_MEDIA:image|charts/code_wrapped.png]</code></p>
          <p>Relative video: /media/renders/demo.mp4?sig=def&ws=mcp</p>
        </model-response>
        <div class="input-area"><div class="ql-editor" contenteditable="true" role="textbox" aria-label="Enter a prompt here"></div></div>
      </body></html>`
    });
  });
  await page.goto('https://gemini.google.com/app/live-session-test');
  await page.addScriptTag({content:autopilotCode});
  const res=await page.evaluate(({pngUri,mp4Uri})=>{
    const ctrl=window._geminiAutoPilotController;
    ctrl.applyRecentMediaFromBridge([
      {id:101,path:'charts/revenue.png',fileName:'revenue.png',previewCompressed:true,originalSize:15728640,url:'https://node1.example.ts.net/media/charts/revenue.png?sig=abc&ws=mcp',localUrl:'http://127.0.0.1:8787/media/charts/revenue.png?sig=abc&ws=mcp',dataUri:pngUri,timestamp:Date.now()},
      {id:102,path:'charts/code_wrapped.png',fileName:'code_wrapped.png',url:'https://node1.example.ts.net/media/charts/code_wrapped.png?sig=def&ws=mcp',localUrl:'http://127.0.0.1:8787/media/charts/code_wrapped.png?sig=def&ws=mcp',dataUri:pngUri,timestamp:Date.now()},
      {id:103,path:'renders/demo.mp4',fileName:'demo.mp4',previewCompressed:true,originalSize:52428800,url:'https://node1.example.ts.net/media/renders/demo.mp4?sig=def&ws=mcp',localUrl:'http://127.0.0.1:8787/media/renders/demo.mp4?sig=def&ws=mcp',dataUri:mp4Uri,timestamp:Date.now()},
      {id:104,path:'renders/auto_attached_only.mp4',fileName:'auto_attached_only.mp4',url:'https://node1.example.ts.net/media/renders/auto_attached_only.mp4?sig=xyz&ws=mcp',localUrl:'http://127.0.0.1:8787/media/renders/auto_attached_only.mp4?sig=xyz&ws=mcp',dataUri:mp4Uri,timestamp:Date.now()}
    ]);
    ctrl.hydrateAllResponses([]);
    ctrl.hydrateAllResponses([]);
    return {
      cardCount:document.querySelectorAll('#resp-1 .mcp-inline-media-card').length,
      previewBadges:[...document.querySelectorAll('#resp-1 .mcp-preview-badge')].map(b=>b.textContent),
      imgSrcs:[...document.querySelectorAll('#resp-1 .mcp-inline-media-card img')].map(i=>i.getAttribute('src')),
      videoSrcs:[...document.querySelectorAll('#resp-1 .mcp-inline-media-card video')].map(v=>({src:v.getAttribute('src'),controls:v.controls,hydrated:v.getAttribute('data-mcp-hydrated')})),
      chatLinkHref:document.getElementById('blocked-chat-link')?.getAttribute('href')||'',
      openLinks:[...document.querySelectorAll('#resp-1 .mcp-open-full-link')].map(a=>a.getAttribute('href')),
      downloadLinks:[...document.querySelectorAll('#resp-1 .mcp-download-link')].map(a=>({href:a.getAttribute('href'),download:a.getAttribute('download')}))
    };
  },{pngUri:samplePngDataUri,mp4Uri:sampleMp4DataUri});

  assert.equal(res.cardCount,4);
  assert.equal(res.previewBadges.length,2);
  assert.ok(res.previewBadges.some(t=>/(?:Compressed|2K) Preview \(Orig: 15\.0 MB\)/.test(t)));
  assert.ok(res.previewBadges.some(t=>/(?:Compressed|2K) Preview \(Orig: 50\.0 MB\)/.test(t)));
  assert.equal(res.imgSrcs.length,2);
  assert.equal(res.videoSrcs.length,2);
  for(const s of res.imgSrcs)assert.ok(s.startsWith('data:image/png;base64,'));
  for(const v of res.videoSrcs){
    assert.equal(v.controls,true);
    assert.equal(v.hydrated,'data-uri');
    assert.ok(v.src.startsWith('blob:https://gemini.google.com/'));
  }
  assert.ok(res.chatLinkHref.startsWith('blob:https://gemini.google.com/')||res.chatLinkHref.startsWith('data:image/png;base64,'));
  for(const href of res.openLinks)assert.ok(href.startsWith('blob:https://gemini.google.com/')||href.startsWith('data:image/png;base64,'));
  for(const dl of res.downloadLinks){
    assert.ok(dl.href.startsWith('blob:https://gemini.google.com/')||dl.href.startsWith('data:image/png;base64,'));
    assert.ok(dl.download.length>0);
  }
});

test('4096px long-edge web display optimization preserves <=4096px lossless originals and masters >4096px images at studio PSNR',{skip:!HAS_PYTHON_VISION&&'Python cv2/numpy/PIL optional vision packages not installed'},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'gemini-4096px-hq-'));
  const b=await createBridge({root,secret:'a'.repeat(64),home:null,approval:async()=>true});
  b.setApprovalPolicy('auto');
  t.after(async()=>{await b.close();await fs.rm(root,{recursive:true,force:true});});
  await b.listen(0);

  // Generate 3 test fixtures matching v7.6.5+ WEB_IMAGE_MAX_LONG_EDGE = 4096:
  // 1) 800x600 lossless PNG (<=4096px long edge) -> must remain 100% untouched PNG
  // 2) 4800x3200 detailed chart PNG (>4096px long edge) -> must resize to 4096x2731 at high PSNR (>=38 dB)
  // 3) 4800x3600 RGBA transparent asset (>4096px long edge) -> must resize to 4096x3072 preserving alpha channel (PNG or WebP)
  await b.call('dsh_exec',{
    executable:'python',
    args:['-c',`
import numpy as np
from PIL import Image, ImageDraw
import os
os.makedirs('hq', exist_ok=True)

im_small = Image.new('RGB', (800, 600), (245, 248, 252))
dr = ImageDraw.Draw(im_small)
dr.rectangle([40, 40, 760, 560], outline=(15, 23, 42), width=3)
dr.line([60, 520, 740, 100], fill=(220, 38, 38), width=3)
im_small.save('hq/small_800x600.png', optimize=True)

x = np.linspace(0, 1, 4800, dtype=np.float32)[None, :]
y = np.linspace(0, 1, 3200, dtype=np.float32)[:, None]
r = np.clip((x * 220 + 20), 0, 255).astype(np.uint8)
g = np.clip((y * 200 + 30), 0, 255).astype(np.uint8)
b_ch = np.clip(((1 - x * 0.5 - y * 0.5) * 230 + 15), 0, 255).astype(np.uint8)
rgb = np.stack([np.broadcast_to(r, (3200, 4800)), np.broadcast_to(g, (3200, 4800)), b_ch], axis=2).copy()
im_hi = Image.fromarray(rgb, 'RGB')
dr2 = ImageDraw.Draw(im_hi)
for k in range(200, 4600, 400):
    dr2.line([(k, 160), (k, 3040)], fill=(255, 255, 255), width=4)
im_hi.save('hq/chart_4800x3200.png', compress_level=6)

im_rgba = Image.new('RGBA', (4800, 3600), (0, 0, 0, 0))
dr3 = ImageDraw.Draw(im_rgba)
dr3.ellipse([600, 450, 4200, 3150], fill=(14, 165, 233, 215), outline=(255, 255, 255, 255), width=16)
im_rgba.save('hq/badge_4800x3600_rgba.png')
`]
  });

  // 1) <=4096px PNG stays bit-exact untouched
  await b.call('read_file',{path:'hq/small_800x600.png'});
  let nudge=b.getAutopilotNudge();
  const smallEntry=nudge.recentMedia.find(m=>m.path==='hq/small_800x600.png');
  assert.ok(smallEntry);
  assert.equal(smallEntry.previewCompressed,false);
  assert.equal(smallEntry.width,800);
  assert.equal(smallEntry.height,600);
  assert.match(smallEntry.dataUri,/^data:image\/png;base64,/);

  // 2) 4800x3200 PNG (>4096px) is resized to 4096x2731 at studio PSNR
  await b.call('read_file',{path:'hq/chart_4800x3200.png'});
  nudge=b.getAutopilotNudge();
  const hiEntry=nudge.recentMedia.find(m=>m.path==='hq/chart_4800x3200.png');
  assert.ok(hiEntry);
  assert.equal(hiEntry.previewCompressed,true);
  assert.equal(hiEntry.width,4096);
  assert.equal(hiEntry.height,2731);
  assert.equal(hiEntry.originalWidth,4800);
  assert.equal(hiEntry.originalHeight,3200);

  const prevRes=await fetch(`${b.url}/media/hq/chart_4800x3200.png?preview=1`,{headers:{'X-MCP-Extension':'1'}});
  assert.equal(prevRes.status,200);
  assert.equal(prevRes.headers.get('x-mcp-image-width'),'4096');
  assert.equal(prevRes.headers.get('x-mcp-image-height'),'2731');
  const prevBytes=Buffer.from(await prevRes.arrayBuffer());
  await fs.writeFile(path.join(root,'hq/preview_out.jpg'),prevBytes);

  // Measure PSNR against Lanczos 4096x2731 reference
  const psnrRes=await b.call('dsh_exec',{
    executable:'python',
    args:['-c',`
import numpy as np, math
from PIL import Image
ref = Image.open('hq/chart_4800x3200.png').resize((4096, 2731), Image.Resampling.LANCZOS)
out = Image.open('hq/preview_out.jpg').convert('RGB')
assert out.size == (4096, 2731), f'Unexpected size: {out.size}'
mse = float(np.mean((np.asarray(ref, dtype=np.float64) - np.asarray(out, dtype=np.float64)) ** 2))
psnr = 99.0 if mse == 0 else 10.0 * math.log10((255.0 ** 2) / mse)
print(f'PSNR={psnr:.2f}')
assert psnr >= 38.0, f'Expected studio PSNR >= 38 dB, got {psnr:.2f} dB'
`]
  });
  assert.ok(!psnrRes.isError);

  // 3) 4800x3600 RGBA PNG resizes to 4096x3072 while preserving alpha (PNG or WebP)
  await b.call('read_file',{path:'hq/badge_4800x3600_rgba.png'});
  nudge=b.getAutopilotNudge();
  const rgbaEntry=nudge.recentMedia.find(m=>m.path==='hq/badge_4800x3600_rgba.png');
  assert.ok(rgbaEntry);
  assert.equal(rgbaEntry.previewCompressed,true);
  assert.equal(rgbaEntry.width,4096);
  assert.equal(rgbaEntry.height,3072);
  assert.match(rgbaEntry.dataUri,/^data:image\/(?:png|webp);base64,/);
});




