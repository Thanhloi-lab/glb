import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,readFile,copyFile,rm} from 'node:fs/promises';
import path from 'node:path';
import {DockerShell,docker} from '../src/platform/docker-shell.mjs';
import {dockerReady} from '../src/platform/docker-readiness.mjs';
await mkdir(path.join(process.cwd(),'.agents'),{recursive:true});
const DOCKER_ONLINE=await dockerReady({waitMs:400,autoStart:false});
const root=await mkdtemp(path.join(process.cwd(),'.agents/sandbox-test-'));
const image=JSON.parse(await readFile(new URL('../sandbox-image/image-lock.json',import.meta.url),'utf8')).image;
const shell=new DockerShell({root,image});
const run=(command,extra={})=>shell.run(shell.resolve({command,...extra}));
test.after(async()=>{await shell.dispose();await rm(root,{recursive:true,force:true});});
test('workspace docker executable cannot replace the trusted host CLI',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  const hostile=await mkdtemp(path.join(process.cwd(),'.agents/review-cli-regression-'));
  const marker=path.join(hostile,'host-executed');
  if(process.platform==='win32'){
    await copyFile(process.execPath,path.join(hostile,'docker.exe'));
    await writeFile(path.join(hostile,'create'),`require('node:fs').writeFileSync(${JSON.stringify(marker)},'escaped')`);
  }else await writeFile(path.join(hostile,'docker'),'#!/bin/sh\ntouch host-executed\n',{mode:0o755});
  const isolated=new DockerShell({root:hostile,image});
  const previous=process.cwd();
  try{
    process.chdir(hostile);
    assert.equal((await isolated.run(isolated.resolve({command:'true'}))).exitCode,0);
    await assert.rejects(readFile(marker),{code:'ENOENT'});
    assert.equal(JSON.parse((await docker(['inspect',isolated.container])).stdout)[0].HostConfig.NetworkMode,'none');
  }finally{process.chdir(previous);await isolated.dispose();await rm(hostile,{recursive:true,force:true});}
});
test('real container: required hardening and exactly one workspace mount',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  assert.equal((await run('node --version')).exitCode,0);
  const c=JSON.parse((await docker(['inspect',shell.container])).stdout)[0];
  assert.equal(c.HostConfig.NetworkMode,'none');assert.equal(c.HostConfig.ReadonlyRootfs,true);
  assert.equal(c.Config.User,'1000:1000');assert.deepEqual(c.HostConfig.CapDrop,['ALL']);
  assert.ok(c.HostConfig.SecurityOpt.includes('no-new-privileges'));assert.ok(c.HostConfig.Init);
  assert.ok(c.HostConfig.PidsLimit>0);assert.ok(c.HostConfig.Memory>0);assert.ok(c.HostConfig.NanoCpus>0);
  assert.equal(c.Mounts.filter(m=>m.Type==='bind').length,1);assert.equal(c.Mounts.find(m=>m.Type==='bind').Destination,'/workspace');
});
test('real container: host drives, outside writes, socket, host network and secrets denied',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  process.env.SANDBOX_SECRET_CANARY='never-forward-this';
  for(const command of ["cat /mnt/c/Windows/win.ini",String.raw`cat 'C:\Windows\win.ini'`,'touch /escape','test -S /var/run/docker.sock',
    `node -e "require('net').connect(80,'1.1.1.1').on('error',()=>process.exit(1))"`,
    'env | grep -E "SANDBOX_SECRET_CANARY|DEEPSEEK_API_KEY|BRIDGE_SECRET|NGROK_AUTHTOKEN"']){
    assert.notEqual((await run(command,{timeoutMs:4000,env:{SANDBOX_SECRET_CANARY:'never-forward-this'}})).exitCode,0,command);
  }
  assert.equal((await run('echo permitted > /workspace/allowed')).exitCode,0);
  assert.match(await readFile(path.join(root,'allowed'),'utf8'),/permitted/);
});
test('resolve rejects cwd traversal, invalid timeouts and network without owner grant',async()=>{
  for(const workdir of ['../','/etc','C:\\Windows'])assert.throws(()=>shell.resolve({command:'pwd',workdir}));
  assert.throws(()=>shell.resolve({command:'true',timeoutMs:NaN}));
  await assert.rejects(run('true',{network:true}),/approval/i);
});
test('real container: output capped and timeout removes task container and descendants',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  const output=await run("node -e \"process.stdout.write('x'.repeat(2000000))\"");
  assert.ok(output.stdout.truncated);assert.ok(Buffer.byteLength(output.stdout.text)<=64000);
  const name=shell.container;
  const result=await run('sleep 100 & wait',{timeoutMs:500});assert.equal(result.timedOut,true);
  assert.notEqual((await docker(['inspect',name],{check:false})).exitCode,0);
});
test('real container: abort and background kill remove container',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  const controller=new AbortController();
  const pending=run('sleep 100',{signal:controller.signal});
  setTimeout(()=>controller.abort(),1500);
  assert.equal((await pending).aborted,true);assert.equal(shell.container,null);
  const proc=shell.start(shell.resolve({command:'sleep 100'}));
  setTimeout(()=>proc.kill(),1500);await proc.done;assert.equal(proc.status,'killed');assert.equal(shell.container,null);
});
test('Docker-down fails closed without running host command',async()=>{
  const offline=new DockerShell({root,image,dockerEnv:{DOCKER_HOST:'tcp://127.0.0.1:1'}});
  await assert.rejects(offline.run(offline.resolve({command:'echo escaped > host-escape'})));
  await assert.rejects(readFile(path.join(root,'host-escape')));await offline.dispose();
});

test('owner gate: Docker identity required and network gets a separate, exact-command approval',async()=>{
  const {apply}=await import('../src/security/owner-gate.mjs');
  const hooks=new Map(),messages=[];const original=process.send;
  process.send=(message,callback)=>{messages.push(message);queueMicrotask(()=>process.emit('message',{type:'bridge-approval-result',id:message.id,allowed:message.name!=='NETWORK ACCESS'}));callback?.();};
  try{
    apply({on:(n,f)=>hooks.set(n,f),get:()=>({dockerBacked:true,available:true,image})});
    const exec={name:'bash',arguments:{command:'echo '+ 'x'.repeat(8000),network:true},signal:new AbortController().signal};
    assert.equal((await hooks.get('tools/pre-execute')(exec)).kind,'allow');
    let executed=false;
    await assert.rejects(hooks.get('tools/execute')(exec,()=>{executed=true;}),/network approval denied/);
    assert.equal(executed,false);assert.equal(messages.length,2);assert.equal(messages[1].name,'NETWORK ACCESS');
    assert.equal(messages[0].arguments.command,exec.arguments.command);assert.equal(messages[1].arguments.command,exec.arguments.command);assert.equal(messages[0].arguments.image,image);
    apply({on:(n,f)=>hooks.set(n,f),get:()=>undefined});
    assert.equal((await hooks.get('tools/pre-execute')(exec)).kind,'deny');assert.equal(messages.length,2);
  }finally{process.send=original;}
});

test('Docker readiness has a bounded, fail-closed probe',async()=>{
  const {dockerReady}=await import('../src/platform/docker-readiness.mjs');
  const saved=process.env.DOCKER_HOST,savedContext=process.env.DOCKER_CONTEXT;
  process.env.DOCKER_HOST='tcp://127.0.0.1:1';delete process.env.DOCKER_CONTEXT;
  try{const start=Date.now();assert.equal(await dockerReady({waitMs:100,autoStart:false}),false);assert.ok(Date.now()-start<3000);}
  finally{if(saved===undefined)delete process.env.DOCKER_HOST;else process.env.DOCKER_HOST=saved;if(savedContext!==undefined)process.env.DOCKER_CONTEXT=savedContext;}
});

test('composition disposal kills and joins active background work',{skip:!DOCKER_ONLINE&&'Docker daemon not running'},async()=>{
  assert.equal((await run('true')).exitCode,0);
  const name=shell.container;
  const proc=shell.start(shell.resolve({command:'sleep 100'}));
  const cleanup=await shell.dispose();await proc.done;
  assert.equal(proc.status,'killed');assert.equal(cleanup.cleanupFailed,false);
  assert.equal(shell.container,null);assert.equal(shell.names.size,0);
  assert.notEqual((await docker(['inspect',name],{check:false})).exitCode,0);
});
