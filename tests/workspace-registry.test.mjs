import test, {mock} from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import childProcess from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {crc32,deflateSync} from 'node:zlib';
import {createBridge,blenderExecutable,adbExecutable,detectPythonExecutable,detectPythonScriptExecutable,hostExecutables} from '../bridge.mjs';
import {sdk} from '../src/infra/dependencies.mjs';
import {startGui} from '../gui-server.mjs';

const HAS_PLAYWRIGHT_RENDERER = await sdk('playwright', '/index.mjs', process.env.DSH_HOME).then(() => true, () => false);

const secret='b'.repeat(64);
const temp=()=>fs.mkdtemp(path.join(os.tmpdir(),'mcp-registry-'));
const decode=result=>JSON.parse(result.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);
async function bridge(options={}){
  return createBridge({root:await temp(),secret,home:null,approval:async()=>true,...options});
}

test('registry supplies four named directories and permits installation and DSH roots',async()=>{
  const installation=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const self=await createBridge({root:installation,secret,home:installation});
  await self.close();
  const root=await temp(),b=await bridge({root,home:root});
  try{
    assert.deepEqual(Object.keys(b.workspaces),['mcp','dsh','sample','custom']);
    assert.equal(b.workspaces.mcp,installation);
    assert.equal(b.workspaces.dsh,root);
    assert.equal(b.workspaces.sample,root);
    const copy=b.workspaces;copy.mcp='changed';assert.equal(b.workspaces.mcp,installation);
    const names=decode(await b.call('list_workspaces'));
    assert.equal(names.root,root);
    await b.setRoot(root);
    assert.equal(b.activeWorkspace,'custom');
  }finally{await b.close();}
});

test('registry persists directory edits and selection scopes files, plans and audit pairs',async()=>{
  const root=await temp(),sample=await temp(),custom=await temp();
  const b=await bridge({root});
  try{
    await b.setWorkspaces({sample,custom:root},'custom');
    await b.call('select_workspace',{workspace:'sample'});
    await b.call('write_file',{path:'project.txt',content:'sample'});
    await b.call('task_plan',{plan:'- [ ] Sample work'});
    assert.equal(await fs.readFile(path.join(sample,'project.txt'),'utf8'),'sample');
    await assert.rejects(fs.readFile(path.join(root,'project.txt')),{code:'ENOENT'});
    await assert.rejects(b.call('read_file',{path:'../escape'}),/Path denied/);
    assert.match((await b.getTaskPlan()).content,/Sample work/);
    const initial=(await fs.readFile(path.join(root,'.agents/remote-audit.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.deepEqual(initial.map(row=>row.phase),['admission','completion']);
    assert.equal(initial[0].id,initial[1].id);
    await b.setRoot(custom);
    assert.equal(b.activeWorkspace,'custom');
    assert.equal((await b.getTaskPlan()).status,'missing');
  }finally{await b.close();}
  const restored=await bridge({root});
  try{assert.equal(restored.workspaces.sample,sample);assert.equal(restored.workspaces.custom,custom);assert.equal(restored.root,custom);assert.equal(restored.activeWorkspace,'custom');}
  finally{await restored.close();}
});

test('invalid registry changes leave settings intact and links cannot replace the registry',async()=>{
  const b=await bridge(),directory=await temp(),file=path.join(directory,'file');
  await fs.writeFile(file,'plain file');
  try{
    const before=b.workspaces;
    for(const updates of [Object.fromEntries([['../escape',directory]]),Object.fromEntries([['bad name',directory]]),{sample:'relative'},{sample:file},{sample:path.join(directory,'missing')},[],null]){
      await assert.rejects(b.setWorkspaces(updates));assert.deepEqual(b.workspaces,before);
    }
    await assert.rejects(b.call('select_workspace',{workspace:'dsh'}),/not configured/);
    await assert.rejects(b.call('select_workspace',{workspace:'other'}),/not configured|Invalid arguments/);
    let symlinkCreated=false;
    try{
      await fs.symlink(file,path.join(b.root,'.agents/workspaces.json'));
      symlinkCreated=true;
    }catch(err){
      if(process.platform!=='win32'||err?.code!=='EPERM')throw err;
    }
    if(symlinkCreated){
      await assert.rejects(b.setWorkspaces({sample:directory}),/Links denied/);
      assert.equal(await fs.readFile(file,'utf8'),'plain file');
    }
  }finally{await b.close();}
});

test('native tools survive unavailable DSH without waiting for harness startup',async()=>{
  const b=await bridge({home:path.join(await temp(),'missing-dsh')});
  try{
    await b.call('write_file',{path:'native.txt',content:'available'});
    assert.equal((await b.call('read_file',{path:'native.txt'})).content[0].text,'available');
    const tools=await b.getTools();
    assert.ok(tools.some(tool=>tool.name==='dsh_exec'));
    assert.equal(b.dshStatus.status,'unavailable');
    assert.equal(decode(await b.call('dsh_exec',{executable:process.execPath,args:['-e','console.log("native ready")']})).stdout.trim(),'native ready');
    await assert.rejects(b.call('run_command',{command:'echo no',description:'Unavailable harness'}),/DSH unavailable/);
  }finally{await b.close();}
});

test('dsh_exec preserves literal arguments, chooses a named cwd and strips credentials',async()=>{
  const custom=await temp();await fs.mkdir(path.join(custom,'with spaces'));
  const b=await bridge({workspaces:{custom}}),originalRoot=b.root;
  const previous=process.env.REGISTRY_TEST_API_KEY;process.env.REGISTRY_TEST_API_KEY='private-value';
  try{
    const argument='quotes " space & | ; $() Unicode \u03bb';
    const result=await b.call('dsh_exec',{executable:process.execPath,workspace:'custom',cwd:'with spaces',args:['-e','console.log(JSON.stringify({argv:process.argv.slice(1),cwd:process.cwd(),key:process.env.REGISTRY_TEST_API_KEY??null}));console.error("diagnostic")',argument]});
    const output=decode(result),payload=JSON.parse(output.stdout);
    assert.equal(result.isError,false);assert.equal(output.exitCode,0);
    assert.deepEqual(payload.argv,[argument]);assert.equal(payload.key,null);
    assert.equal(payload.cwd,path.join(custom,'with spaces'));assert.match(output.stderr,/diagnostic/);
    assert.equal(b.root,originalRoot);
  }finally{await b.close();if(previous===undefined)delete process.env.REGISTRY_TEST_API_KEY;else process.env.REGISTRY_TEST_API_KEY=previous;}
});

test('dsh_exec denies invalid schemas, unsafe cwd and relative executables before approval',async()=>{
  let approvals=0;
  const b=await bridge({approval:async()=>{approvals++;return true;}});
  const base={executable:process.execPath};
  try{
    for(const args of [{...base,args:'text'},{...base,args:[3]},{...base,args:['\0']},{...base,args:Array(257).fill('x')},{...base,timeoutMs:0},{...base,timeoutMs:600001},{...base,timeoutMs:1.5},{...base,cwd:'../escape'},{...base,cwd:b.root},{executable:'unregistered-command'},{...base,workspace:'dsh'},{...base,extra:true}])await assert.rejects(b.call('dsh_exec',args));
    const outside=await temp();await fs.symlink(outside,path.join(b.root,'linked'),'junction');
    await assert.rejects(b.call('dsh_exec',{...base,cwd:'linked'}),/Links denied/);
    assert.equal(approvals,0);
    const tool=(await b.getTools()).find(tool=>tool.name==='dsh_exec');
    assert.equal(tool.annotations.openWorldHint,true);
  }finally{await b.close();}
});

test('denied headless execution and project selection have no requested side effects',async()=>{
  const b=await bridge({approval:async()=>false}),root=b.root;
  try{
    await assert.rejects(b.call('dsh_exec',{executable:process.execPath,args:['-e','require("fs").writeFileSync("denied","bad")']}),/Owner denied/);
    await assert.rejects(b.call('select_workspace',{workspace:'mcp'}),/Owner denied/);
    await assert.rejects(fs.readFile(path.join(root,'denied')),{code:'ENOENT'});
    assert.equal(b.root,root);
  }finally{await b.close();}
});

test('dsh_exec surfaces failed exits, bounds output, redacts secrets and audits failure',async()=>{
  const b=await bridge();
  try{
    const result=await b.call('dsh_exec',{executable:process.execPath,args:['-e',`process.stdout.write('x'.repeat(100000)+${JSON.stringify(secret)});process.stderr.write('failed');process.exitCode=7`]});
    const output=decode(result);
    assert.equal(result.isError,true);assert.equal(output.exitCode,7);assert.equal(output.truncated,true);
    assert.ok(Buffer.byteLength(output.stdout)<=64000);assert.ok(!output.stdout.includes(secret));
    assert.equal(output.stderr,'failed');
    const rows=(await fs.readFile(path.join(b.root,'.agents/remote-audit.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(rows.at(-1).ok,false);
  }finally{await b.close();}
});

test('dsh_exec timeout terminates the process and reports timeout',async()=>{
  const b=await bridge();
  try{
    const result=await b.call('dsh_exec',{executable:process.execPath,args:['-e','console.log(process.pid);setInterval(()=>{},1000)'],timeoutMs:1500});
    const output=decode(result);assert.equal(result.isError,true);assert.equal(output.timedOut,true);
    const pid=Number(output.stdout.trim());assert.ok(pid>0);
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  }finally{await b.close();}
});

test('dsh_exec keeps Unicode output within its byte limit',async()=>{
  const b=await bridge();
  try{
    const output=decode(await b.call('dsh_exec',{executable:process.execPath,args:['-e','process.stdout.write("\u03bb".repeat(50001))']}));
    assert.ok(Buffer.byteLength(output.stdout)<=64000);assert.ok(!output.stdout.includes('\ufffd'));assert.equal(output.truncated,true);
  }finally{await b.close();}
});

test('workspace changes are refused while a call is awaiting approval',async()=>{
  let entered,release;
  const ready=new Promise(resolve=>{entered=resolve;});
  const b=await bridge({approval:()=>{entered();return new Promise(resolve=>{release=resolve;});}});
  const pending=b.call('read_file',{path:'missing'});
  try{
    await ready;
    await assert.rejects(b.setRoot(await temp()),/Wait for active work/);
    release(false);await assert.rejects(pending,/Owner denied/);
  }finally{release?.(false);await b.close();}
});

test('bridge shutdown kills active headless execution',async()=>{
  const b=await bridge(),marker=path.join(b.root,'pid');
  const pending=b.call('dsh_exec',{executable:process.execPath,args:['-e','require("fs").writeFileSync("pid",String(process.pid));setInterval(()=>{},1000)']});
  try{
    const deadline=Date.now()+5000;let pid;
    while(!pid&&Date.now()<deadline){try{pid=Number(await fs.readFile(marker,'utf8'));}catch{}if(!pid)await new Promise(resolve=>setTimeout(resolve,20));}
    assert.ok(pid>0,'native process started');
    await b.close();assert.equal((await pending).isError,true);
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
  }finally{await b.close();await pending.catch(()=>{});}
});

test('GUI exposes the registry, saves valid edits and rejects invalid and cross-origin changes',async()=>{
  const b=await bridge(),custom=await temp();
  const gui=await startGui({bridge:b,getUrl:()=>'',port:0});
  const update=(body,origin=gui.url)=>fetch(gui.url+'/api/settings',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)});
  try{
    const initial=await(await fetch(gui.url+'/api/workspaces')).json();
    assert.deepEqual(initial.workspaces,b.workspaces);
    const good=await update({workspaces:{custom},activeWorkspace:'custom'});
    assert.equal(good.status,200);assert.equal((await good.json()).root,custom);
    const bad=await update({workspaces:{sample:'relative'},name:'Should not apply'});
    assert.equal(bad.status,400);assert.notEqual(b.name,'Should not apply');
    assert.equal((await update({activeWorkspace:'sample'},'https://foreign.example')).status,403);
    assert.equal((await update({root:custom,activeWorkspace:'sample'})).status,400);
    const html=await(await fetch(gui.url)).text();
    assert.match(html,/Working Directories/);assert.match(html,/id="workspace-custom"/);
    assert.match(html,/if\(!workspaceDirty\)/);assert.match(html,/Working directories saved/);
    assert.ok(!html.includes('button:hover,.button:hover{opacity:'));
  }finally{await gui.close();await b.close();}
});

test('Blender alias identifies the requested 5.2 executable',()=>{
  assert.ok(path.isAbsolute(blenderExecutable));
  if(process.platform==='win32'){
    assert.equal(blenderExecutable,String.raw`C:\Program Files\Blender Foundation\Blender 5.2\blender.exe`);
  }else{
    assert.match(blenderExecutable,/blender$/i);
  }
});

test('batch_action executes plan update, file writes, and dsh_exec in a single compound operation', async () => {
  const b = await bridge();
  try {
    const result = await b.call('batch_action', {
      plan: '- [x] Compound test completed',
      files: [
        { path: 'batch1.txt', content: 'file one' },
        { path: 'nested/batch2.txt', content: 'file two' }
      ],
      dsh_exec: {
        executable: process.execPath,
        args: ['-e', 'console.log("compound process ran")']
      }
    });
    const data = decode(result);
    assert.equal(data.plan_updated, true);
    assert.deepEqual(data.files_written, ['batch1.txt', 'nested/batch2.txt']);
    assert.equal(data.dsh_exec.exitCode, 0);
    assert.match(data.dsh_exec.stdout, /compound process ran/);
    assert.equal(await fs.readFile(path.join(b.root, 'batch1.txt'), 'utf8'), 'file one');
    assert.equal(await fs.readFile(path.join(b.root, 'nested/batch2.txt'), 'utf8'), 'file two');
    const plan = await b.getTaskPlan();
    assert.match(plan.content, /Compound test completed/);
  } finally {
    await b.close();
  }
});

test('trusted aliases resolve exact host paths in direct and batch execution without PATH lookup',async()=>{
  for(const required of ['node','agy','antigravity','codex','opencode','claude','claude-code','blender','python','pyinstaller','adb','mcp-hq','hq-cli']){
    assert.ok(Object.hasOwn(hostExecutables,required),`Missing trusted alias ${required}`);
    assert.equal(typeof hostExecutables[required],'string');
    assert.ok(hostExecutables[required].length>0);
  }
  assert.equal(hostExecutables.node,process.execPath);
  assert.equal(hostExecutables.blender,blenderExecutable);
  assert.equal(hostExecutables.python,detectPythonExecutable());
  assert.equal(hostExecutables.adb,adbExecutable);
  assert.ok(Object.isFrozen(hostExecutables));
  const b=await bridge(),launched=[],realSpawn=childProcess.spawn,realStat=fs.stat;
  const statMock=mock.method(fs,'stat',function(filename,...args){return realStat.call(fs,Object.values(hostExecutables).includes(filename)?process.execPath:filename,...args);});
  const spawnMock=mock.method(childProcess,'spawn',(executable,args,options)=>{
    launched.push({executable,args,options});
    return realSpawn(process.execPath,['-e','console.log("trusted alias launched")'],options);
  });
  syncBuiltinESMExports();
  try{
    for(const [executable,expectedPath] of Object.entries(hostExecutables)){
      assert.equal(decode(await b.call('dsh_exec',{executable,args:['--version']})).executable,expectedPath);
      const batch=decode(await b.call('batch_action',{dsh_exec:{executable,args:['--version']}}));
      assert.equal(batch.dsh_exec.executable,expectedPath);
    }
    assert.equal(launched.length,Object.keys(hostExecutables).length*2);
    assert.ok(launched.every(item=>item.options.shell===false&&item.options.windowsHide===true));
    const protoKey=['','proto',''].join('__'),ctorKey=['con','structor'].join('');
    for(const executable of ['python.exe','pyinstaller.exe','./python',protoKey,ctorKey,'python\0'])await assert.rejects(b.call('batch_action',{dsh_exec:{executable}}));
    assert.equal(launched.length,Object.keys(hostExecutables).length*2);
  }finally{spawnMock.mock.restore();statMock.mock.restore();syncBuiltinESMExports();await b.close();}
});

const glbFixture=(document={asset:{version:'2.0'},scenes:[{nodes:[]}],scene:0})=>{
  const json=Buffer.from(JSON.stringify(document).padEnd(Math.ceil(JSON.stringify(document).length/4)*4,' '));
  const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(20+json.length,8);header.writeUInt32LE(json.length,12);header.writeUInt32LE(0x4e4f534a,16);
  return Buffer.concat([header,json]);
};
const pngFixture=()=>{
  const chunk=(type,data)=>{const out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length);out.write(type,4);data.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);return out;};
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=6;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(Buffer.from([0,0,0,0,255]))),chunk('IEND',Buffer.alloc(0))]);
};
const peFixture=()=>{
  const data=Buffer.alloc(512);data.write('MZ');data.writeUInt32LE(64,60);data.write('PE\0\0',64);data.writeUInt16LE(0x8664,68);data.writeUInt16LE(1,70);data.writeUInt16LE(112,84);data.writeUInt16LE(2,86);data.writeUInt16LE(0x20b,88);data.writeUInt32LE(8,216);data.writeUInt32LE(300,220);return data;
};

test('verify_artifact checks HTML, PNG CRC, GLB structure and PE headers with scoped static evidence',async()=>{
  const b=await bridge();
  try{
    const fixtures={'index.html':'<!doctype html><title>Artifact</title><body>Ready</body>','model.glb':glbFixture(),'pixel.png':pngFixture(),'app.exe':peFixture()};
    for(const [name,data] of Object.entries(fixtures)){
      await fs.writeFile(path.join(b.root,name),data);
      const result=await b.call('verify_artifact',{path:name,...(name.endsWith('.exe')?{smoke:false}:{render:false})});
      const checked=decode(result);assert.equal(result.isError,false,JSON.stringify(checked));assert.equal(checked.ok,true);
      assert.deepEqual(checked.scope,{structure:true,rendered:false,smokeTested:false});
    }
    const tool=(await b.getTools()).find(tool=>tool.name==='verify_artifact');
    assert.equal(tool.annotations.readOnlyHint,false);assert.equal(tool.annotations.openWorldHint,true);assert.equal(tool.inputSchema.additionalProperties,undefined);
    const rows=(await fs.readFile(path.join(b.root,'.agents/remote-audit.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.equal(rows.length,8);for(let i=0;i<8;i+=2){assert.equal(rows[i].phase,'admission');assert.equal(rows[i+1].phase,'completion');assert.equal(rows[i].id,rows[i+1].id);assert.equal(rows[i+1].ok,true);}
  }finally{await b.close();}
});

test('verify_artifact rejects corrupt, truncated and undersized builds and audits failed checks',async()=>{
  const b=await bridge();
  try{
    const png=pngFixture();png[29]^=1;
    const length=glbFixture();length.writeUInt32LE(length.length+4,8);
    const pe=peFixture();pe.writeUInt32LE(1000,220);
    const fixtures={'bad.png':png,'length.glb':length,'external.glb':glbFixture({asset:{version:'2.0'},buffers:[{byteLength:4,uri:'file:///C:/private'}]}),'bad.exe':Buffer.from('MZ'),'section.exe':pe,'empty.html':Buffer.alloc(0)};
    for(const [name,data] of Object.entries(fixtures)){
      await fs.writeFile(path.join(b.root,name),data);
      const result=await b.call('verify_artifact',{path:name,...(name.endsWith('.exe')?{smoke:false}:{render:false})});
      assert.equal(result.isError,true,name);const checked=decode(result);assert.equal(checked.ok,false);assert.ok(checked.diagnostics.length);assert.equal(checked.scope.structure,false);
    }
    await fs.writeFile(path.join(b.root,'small.exe'),peFixture());
    assert.equal((await b.call('verify_artifact',{path:'small.exe',minBytes:1024,smoke:false})).isError,true);
    const rows=(await fs.readFile(path.join(b.root,'.agents/remote-audit.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
    assert.ok(rows.filter(row=>row.phase==='completion').every(row=>row.ok===false));
  }finally{await b.close();}
});

test('verify_artifact rejects escapes, links and invalid options before approval; denial prevents browser artifacts',async()=>{
  let approvals=0;const b=await bridge({approval:async()=>{approvals++;return false;}});
  try{
    for(const args of [{path:'../escape.exe'},{path:process.execPath},{path:'C:\\escape.exe'},{path:'index.html',renderPath:'../viewer.html'},{path:'index.html',renderPath:''},{path:'app.exe',bundledData:['../secret']},{path:'app.exe',bundledData:['C:\\secret']},{path:'app.exe',timeoutMs:30001},{path:'app.exe',args:['\0']},{path:'app.exe',unknown:true},{path:'index.html',smoke:true},{path:'app.exe',render:true}])await assert.rejects(b.call('verify_artifact',args));
    const outside=await temp();await fs.symlink(outside,path.join(b.root,'linked'),'junction');
    await assert.rejects(b.call('verify_artifact',{path:'linked/app.exe'}),/Links denied/);
    assert.equal(approvals,0);
    await fs.writeFile(path.join(b.root,'index.html'),'<!doctype html><body>Ready</body>');
    await assert.rejects(b.call('verify_artifact',{path:'index.html'}),/Owner denied/);
    assert.equal(approvals,1);await assert.rejects(fs.stat(path.join(b.root,'.artifacts')),{code:'ENOENT'});
  }finally{await b.close();}
});

test('verify_artifact checks onedir sidecars and missing compressed bundle entries without executing the build',async()=>{
  const b=await bridge();
  try{
    await fs.mkdir(path.join(b.root,'dist'));await fs.writeFile(path.join(b.root,'dist/app.exe'),peFixture());await fs.writeFile(path.join(b.root,'dist/data.json'),'{}');
    const good=decode(await b.call('verify_artifact',{path:'dist/app.exe',smoke:false,bundledData:['data.json']}));
    assert.equal(good.ok,true);assert.deepEqual(good.bundledData,[{path:'data.json',source:'sidecar'}]);
    const result=await b.call('verify_artifact',{path:'dist/app.exe',smoke:false,bundledData:['missing.json']});
    assert.equal(result.isError,true);const bad=decode(result);assert.match(bad.diagnostics[0].message,/Missing bundled data/);assert.ok(bad.bundleInspection);assert.equal(bad.smoke,undefined);
  }finally{await b.close();}
});

test('verify_artifact runs real Windows PE smoke checks, distinguishes nonzero exits and kills timed out processes',async()=>{
  if(process.platform!=='win32')return;
  const b=await bridge();
  try{
    await fs.copyFile(process.execPath,path.join(b.root,'app.exe'));
    const good=decode(await b.call('verify_artifact',{path:'app.exe'}));
    assert.equal(good.ok,true);assert.equal(good.smoke.exitCode,0);assert.equal(good.scope.smokeTested,true);
    const failed=await b.call('verify_artifact',{path:'app.exe',args:['-e','console.error("smoke failure");process.exitCode=7']});
    assert.equal(failed.isError,true);assert.equal(decode(failed).smoke.exitCode,7);assert.match(decode(failed).smoke.stderr,/smoke failure/);
    const timed=await b.call('verify_artifact',{path:'app.exe',args:['-e','console.log(process.pid);setInterval(()=>{},1000)'],timeoutMs:1000});
    const output=decode(timed);assert.equal(timed.isError,true);assert.equal(output.smoke.timedOut,true);assert.throws(()=>process.kill(Number(output.smoke.stdout.trim()),0),{code:'ESRCH'});
  }finally{await b.close();}
});

test('verify_artifact inspects compressed Windows archive names and ignores workspace Python module injection',async()=>{
  if(process.platform!=='win32')return;
  try{await fs.access(hostExecutables.python);}catch{return;}
  const b=await bridge();
  try{
    const probe=decode(await b.call('dsh_exec',{executable:'python',args:['-E','-P','-c','import PyInstaller']}));
    if(probe.exitCode!==0)return;
    const payload=Buffer.from('compressed bundle canary'),packed=deflateSync(payload),name=Buffer.from('assets\\payload.txt\0');
    const toc=Buffer.alloc(Math.ceil((18+name.length)/16)*16);toc.writeUInt32BE(toc.length);toc.writeUInt32BE(packed.length,8);toc.writeUInt32BE(payload.length,12);toc[16]=1;toc[17]='x'.charCodeAt(0);name.copy(toc,18);
    const cookie=Buffer.alloc(88);Buffer.from('4d45490c0b0a0b0e','hex').copy(cookie);cookie.writeUInt32BE(packed.length+toc.length+88,8);cookie.writeUInt32BE(packed.length,12);cookie.writeUInt32BE(toc.length,16);cookie.writeUInt32BE(314,20);cookie.write('python314.dll',24);
    await fs.writeFile(path.join(b.root,'archive.exe'),Buffer.concat([peFixture(),packed,toc,cookie]));
    await fs.mkdir(path.join(b.root,'PyInstaller'));
    await fs.writeFile(path.join(b.root,'PyInstaller/__init__.py'),'from pathlib import Path\nPath("injected").write_text("bad")\nraise RuntimeError("workspace injection")');
    const verified=decode(await b.call('verify_artifact',{path:'archive.exe',smoke:false,bundledData:['assets/payload.txt']}));
    assert.equal(verified.ok,true,JSON.stringify(verified));assert.deepEqual(verified.bundledData,[{path:'assets/payload.txt',source:'pyinstaller'}]);
    await assert.rejects(fs.stat(path.join(b.root,'injected')),{code:'ENOENT'});
    packed[0]^=1;
    await fs.writeFile(path.join(b.root,'corrupt.exe'),Buffer.concat([peFixture(),packed,toc,cookie]));
    assert.equal((await b.call('verify_artifact',{path:'corrupt.exe',smoke:false,bundledData:['assets/payload.txt']})).isError,true);
  }finally{await b.close();}
});

test('verify_artifact renders nested Unicode HTML, decodes PNG and captures runtime, network and button failures',{skip:!HAS_PLAYWRIGHT_RENDERER&&'Playwright renderer not configured'},async()=>{
  const previousHome=process.env.DSH_HOME;process.env.DSH_HOME??='./.dsh-runtime';
  const b=await bridge();
  try{
    await fs.mkdir(path.join(b.root,'nested space \u03bb'));
    await fs.writeFile(path.join(b.root,'nested space \u03bb/pixel.png'),pngFixture());
    await fs.writeFile(path.join(b.root,'nested space \u03bb/index.html'),'<!doctype html><title>Nested</title><body><img src="pixel.png"><button style="color:#000;background:#fff">Ready</button></body>');
    const good=decode(await b.call('verify_artifact',{path:'nested space \u03bb/index.html'}));
    assert.equal(good.ok,true,JSON.stringify(good.diagnostics));assert.equal(good.scope.rendered,true);assert.equal(good.render.verification.rendering.images[0].ok,true);
    assert.ok(good.render.files.includes('verification.json'));assert.ok(good.render.files.includes('screenshot.png'));
    const png=decode(await b.call('verify_artifact',{path:'nested space \u03bb/pixel.png'}));assert.equal(png.ok,true);assert.equal(png.render.verification.rendering.images[0].width,1);
    await fs.writeFile(path.join(b.root,'bad.html'),'<!doctype html><body><img src="missing.png"><button style="color:red;background:white">Bad</button><script>fetch("https://example.invalid/private");throw Error("render failure")</script></body>');
    const result=await b.call('verify_artifact',{path:'bad.html'});assert.equal(result.isError,true);
    const messages=decode(result).diagnostics.map(item=>item.message).join('\n');
    assert.match(messages,/render failure/);assert.match(messages,/HTTP 404/);assert.match(messages,/Button must use/);assert.match(messages,/Blocked non-loopback/);
  }finally{await b.close();if(previousHome===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previousHome;}
});

test('GLB rendering requires a viewer load and explicit post-render assertion',{skip:!HAS_PLAYWRIGHT_RENDERER&&'Playwright renderer not configured'},async()=>{
  const previousHome=process.env.DSH_HOME;process.env.DSH_HOME??='./.dsh-runtime';
  const b=await bridge();
  try{
    await fs.writeFile(path.join(b.root,'model.glb'),glbFixture());
    const noViewer=await b.call('verify_artifact',{path:'model.glb'});assert.equal(noViewer.isError,true);assert.match(decode(noViewer).diagnostics[0].message,/renderPath/);
    // This fixture asserts the viewer protocol; application viewers must assert their own geometry/render results.
    await fs.writeFile(path.join(b.root,'viewer.html'),'<!doctype html><canvas></canvas><script>fetch("model.glb").then(r=>r.arrayBuffer()).then(b=>{if(new DataView(b).getUint32(0,true)===0x46546c67){document.querySelector("canvas").getContext("2d").fillRect(0,0,8,8);window.__bridgeVerification={ok:true}}})</script>');
    const good=decode(await b.call('verify_artifact',{path:'model.glb',renderPath:'viewer.html'}));
    assert.equal(good.ok,true,JSON.stringify(good.diagnostics));assert.equal(good.scope.rendered,true);assert.equal(good.render.verification.rendering.canvases,1);
    await fs.writeFile(path.join(b.root,'idle.html'),'<!doctype html><body>No renderer</body>');
    const idle=await b.call('verify_artifact',{path:'model.glb',renderPath:'idle.html',timeoutMs:1000});assert.equal(idle.isError,true);
    const messages=decode(idle).diagnostics.map(item=>item.message).join('\n');assert.match(messages,/did not confirm/);assert.match(messages,/did not successfully load/);
  }finally{await b.close();if(previousHome===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=previousHome;}
});


test('two-way media transfer: write base64, read native image and video, streaming signed URLs with Range requests', async () => {
  const root = await temp();
  const b = await bridge({ root });
  await b.listen(0);
  try {
    // 1. Write PNG image via write_file with base64 encoding (1x1 valid PNG)
    const pngHex = '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082';
    const pngB64 = Buffer.from(pngHex, 'hex').toString('base64');
    await b.call('write_file', { path: 'public/sample.png', content: pngB64, encoding: 'base64' });

    // 2. Read PNG image via read_file -> returns single-block Cloud-safe JSON with base64 data and signed URL
    const imgRead = await b.call('read_file', { path: 'public/sample.png' });
    assert.ok(imgRead.content.length >= 1);
    const imgMeta = JSON.parse(imgRead.content.find(c => c.type === 'text').text.split('\n\n---\n')[0]);
    assert.equal(imgMeta.path, 'public/sample.png');
    assert.equal(imgMeta.mimeType, 'image/png');
    assert.equal(imgMeta.data, pngB64);
    assert.ok(imgMeta.url.includes('/media/public/sample.png?sig=') || imgMeta.url.includes('/media/'));

    // 3. Write video via batch_action with base64 encoding
    const sampleVideoBytes = Buffer.from('FAKE-MP4-VIDEO-HEADER-DATA-STREAM-1234567890');
    const videoB64 = sampleVideoBytes.toString('base64');
    await b.call('batch_action', {
      files: [{ path: 'public/sim.mp4', content: videoB64, encoding: 'base64' }]
    });

    // 4. Read video via read_file -> returns JSON text block with base64 data and signed URL
    const vidRead = await b.call('read_file', { path: 'public/sim.mp4' });
    assert.ok(vidRead.content.length >= 1);
    assert.equal(vidRead.content[0].type, 'text');
    const vidMeta = JSON.parse(vidRead.content[0].text);
    assert.equal(vidMeta.encoding, 'base64');
    assert.equal(vidMeta.mimeType, 'video/mp4');
    assert.equal(vidMeta.data, videoB64);
    assert.ok(vidMeta.url.includes('/media/public/sim.mp4?sig='));

    // 5. Test HTTP /media/ endpoint with valid signature
    const sig = b.mediaSig('public/sample.png');
    const httpRes = await fetch(`${b.url}/media/public/sample.png?sig=${sig}`);
    assert.equal(httpRes.status, 200);
    assert.equal(httpRes.headers.get('content-type'), 'image/png');
    const httpBytes = Buffer.from(await httpRes.arrayBuffer());
    assert.equal(httpBytes.toString('hex'), pngHex);

    // 6. Test HTTP /media/ with invalid signature -> 403 Forbidden
    const deniedRes = await fetch(`${b.url}/media/public/sample.png?sig=bad_signature_here`);
    assert.equal(deniedRes.status, 403);

    // 7. Test HTTP /media/ Range request on video
    const videoSig = b.mediaSig('public/sim.mp4');
    const rangeRes = await fetch(`${b.url}/media/public/sim.mp4?sig=${videoSig}`, {
      headers: { Range: 'bytes=0-9' }
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-9/${sampleVideoBytes.length}`);
    assert.equal(rangeRes.headers.get('content-length'), '10');
    const rangeBytes = Buffer.from(await rangeRes.arrayBuffer());
    assert.deepEqual(rangeBytes, sampleVideoBytes.subarray(0, 10));

    // 8. Test HTTP /media/ invalid Range -> 416
    const invalidRange = await fetch(`${b.url}/media/public/sim.mp4?sig=${videoSig}`, {
      headers: { Range: 'bytes=999-1000' }
    });
    assert.equal(invalidRange.status, 416);

    // 9. Test path traversal rejection on /media/
    const escapeRes = await fetch(`${b.url}/media/../secret.txt?sig=1234`);
    assert.ok(escapeRes.status === 403 || escapeRes.status === 404);
  } finally {
    await b.close();
  }
});

test('unlimited project folders: add, switch, delete, system freeze, and dynamic agent instructions', async () => {
  const root = await temp();
  const projMars = await temp();
  const projWeb = await temp();
  const projBackend = await temp();
  const b = await bridge({ root });
  try {
    // 1. Initial system workspaces are present
    assert.deepEqual(b.systemWorkspaces, ['mcp', 'dsh']);
    assert.ok(b.workspaces.mcp);

    // 2. Add unlimited custom projects
    await b.setWorkspaces(
      { mars_rover: projMars, web_ui: projWeb, backend_api: projBackend },
      'mars_rover',
      false,
      { activeWorkspaces: ['mars_rover', 'web_ui'] }
    );
    assert.equal(b.workspaces.mars_rover, projMars);
    assert.equal(b.workspaces.web_ui, projWeb);
    assert.equal(b.workspaces.backend_api, projBackend);
    assert.equal(b.activeWorkspace, 'mars_rover');
    assert.deepEqual(b.activeWorkspaces, ['mars_rover', 'web_ui']);

    // 3. Write file and task plan into mars_rover
    await b.call('write_file', { path: 'rover.py', content: '# Mars Rover Code' });
    assert.equal(await fs.readFile(path.join(projMars, 'rover.py'), 'utf8'), '# Mars Rover Code');

    // 4. task_plan with empty args or no plan returns existing plan or missing info
    const initialPlan = (await b.call('task_plan', {})).content[0].text;
    assert.match(initialPlan, /No TASK_PLAN\.md/);
    await b.call('task_plan', { plan: '- [ ] Build Rover 3D Navigator' });
    const updatedPlan = (await b.call('task_plan', {})).content[0].text;
    assert.match(updatedPlan, /Build Rover 3D Navigator/);

    // 5. Switch to web_ui and verify file isolation
    await b.call('select_workspace', { workspace: 'web_ui' });
    assert.equal(b.activeWorkspace, 'web_ui');
    await b.call('write_file', { path: 'index.html', content: '<h1>Web UI</h1>' });
    assert.equal(await fs.readFile(path.join(projWeb, 'index.html'), 'utf8'), '<h1>Web UI</h1>');
    await assert.rejects(fs.readFile(path.join(projWeb, 'rover.py')), { code: 'ENOENT' });

    // 6. Delete a project path (revoke agent access)
    await b.setWorkspaces({ backend_api: null });
    assert.equal(b.workspaces.backend_api, undefined);
    await assert.rejects(b.call('select_workspace', { workspace: 'backend_api' }), /not configured/);

    // 7. Verify system workspaces (mcp, dsh) cannot be deleted
    await assert.rejects(b.setWorkspaces({ mcp: null }), /Cannot delete system workspace/);
    await assert.rejects(b.setWorkspaces({ dsh: null }), /Cannot delete system workspace/);

    // 8. Replace mode deletes omitted projects while preserving system projects
    await b.setWorkspaces({ mars_rover: projMars }, 'mars_rover', false, { replace: true });
    assert.equal(b.workspaces.web_ui, undefined);
    assert.equal(b.workspaces.mars_rover, projMars);
    assert.ok(b.workspaces.mcp);
  } finally {
    await b.close();
  }
});

test('SearchSubprocess automatically injects build and virtualenv ignore rules to prevent glob SIGKILL crashes', async () => {
  const { SEARCH_IGNORES } = await import('../src/ide/search-subprocess.mjs');
  assert.ok(SEARCH_IGNORES.includes('.venv'));
  assert.ok(SEARCH_IGNORES.includes('__pycache__'));
  assert.ok(SEARCH_IGNORES.includes('.pytest_cache'));
  assert.ok(SEARCH_IGNORES.includes('.gradle'));
  assert.ok(SEARCH_IGNORES.includes('build'));
  assert.ok(SEARCH_IGNORES.includes('dist'));

  // Verify SearchSubprocess argv construction and stream reading
  const SearchSubprocess = (await import('../src/ide/search-subprocess.mjs')).default;
  let resolvedCommand = null;
  let resolvedTimeout = null;
  const mockCtx = {
    shell: {
      resolve(opts) {
        resolvedCommand = opts.command;
        resolvedTimeout = opts.timeoutMs;
        return opts;
      },
      async run() {
        return {
          exitCode: 0,
          signal: null,
          stdout: { text: '/workspace/src/app.py\n/workspace/test.py', truncated: false },
          stderr: { text: '', truncated: false }
        };
      }
    }
  };

  const oldRoot = process.env.WORKSPACE_ROOT;
  const testRoot = 'D:\\test\\project';
  process.env.WORKSPACE_ROOT = testRoot;
  try {
    const service = new SearchSubprocess(mockCtx);
    const spec = {
      argv: ['node_modules/.bin/rg', '--files', '--sort=modified', '--no-ignore', '--hidden', '--', testRoot],
      signal: new AbortController().signal
    };
    const handle = service.spawn(spec);
    assert.ok(resolvedCommand.includes("!**/.venv/**"));
    assert.ok(resolvedCommand.includes("!**/.venv"));
    assert.ok(resolvedCommand.includes("!**/build/**"));
    assert.ok(resolvedCommand.includes("!**/.gradle/**"));
    assert.ok(resolvedCommand.indexOf("!**/.venv/**") < resolvedCommand.indexOf("'--'"));
    assert.ok(resolvedTimeout >= 60000);

    const outcome = await handle.done;
    assert.equal(outcome.exitCode, 0);
    assert.equal(outcome.signal, null);

    const read = handle.collected.stdout.readFrom(0);
    assert.equal(read.lossy, false);
    assert.ok(read.text.includes('D:/test/project/src/app.py'));
  } finally {
    process.env.WORKSPACE_ROOT = oldRoot;
  }
});
