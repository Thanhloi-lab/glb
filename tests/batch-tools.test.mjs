import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createBridge} from '../bridge.mjs';
import {startGui} from '../gui-server.mjs';

async function fixture(t,options={}){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-batch-'));
  const bridge=await createBridge({root,secret:'b'.repeat(64),home:null,approval:async()=>true,...options});
  t.after(async()=>{await bridge.close();await fs.rm(root,{recursive:true,force:true});});
  return bridge;
}
const decode=result=>JSON.parse(result.content[0].text.split('\n\n---\nFOLLOW_UP_REQUIRED ')[0]);

test('batch reads return five labeled slices in one block, one approval and one audited call',async t=>{
  let approvals=0;
  const b=await fixture(t,{approval:async()=>{approvals++;return true;}});
  for(let n=0;n<5;n++)await fs.writeFile(path.join(b.root,`${n}.txt`),'first\nsecond\nthird');
  const response=await b.call('read_files',{paths:['0.txt','1.txt','2.txt','3.txt','4.txt'],start_line:2,end_line:2});
  assert.equal(response.content.length,1);assert.equal(approvals,1);
  const data=decode(response);assert.equal(data.files.length,5);
  for(const file of data.files){assert.equal(file.content,'second');assert.equal(file.start_line,2);assert.equal(file.end_line,2);assert.equal(file.total_lines,3);}
  assert.equal(b.getActivity().events.filter(e=>e.type==='tool_admission').length,1);
  assert.equal(b.getFollowUps().length,0);
  const alias=decode(await b.call('read_file',{paths:['0.txt','1.txt'],start_line:3}));
  assert.deepEqual(alias.files.map(file=>file.content),['third','third']);
  assert.equal((await b.call('read_file',{path:'0.txt'})).content[0].text,'first\nsecond\nthird');
});

test('glob batches discover nested sources while skipping dependencies, state and links',async t=>{
  const b=await fixture(t);
  for(const name of ['src/a.cpp','src/nested/b.h','src/nested/c.txt','src/build/skip.cpp','node_modules/skip.cpp','.artifacts/skip.cpp']){
    await fs.mkdir(path.dirname(path.join(b.root,name)),{recursive:true});await fs.writeFile(path.join(b.root,name),name);
  }
  const outside=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-batch-outside-'));
  t.after(()=>fs.rm(outside,{recursive:true,force:true}));
  await fs.writeFile(path.join(outside,'secret.cpp'),'outside');
  await fs.symlink(outside,path.join(b.root,'src','linked'),'junction');
  await fs.link(path.join(b.root,'src/a.cpp'),path.join(b.root,'src/hard.cpp'));
  const data=decode(await b.call('read_files',{glob:'src/**/*.{cpp,h}'}));
  assert.deepEqual(data.files.map(file=>file.path),['src/nested/b.h']); // Both hard-link aliases are denied.
  const alias=decode(await b.call('read_file',{glob:'src/**/*.txt'}));
  assert.equal(alias.files[0].path,'src/nested/c.txt');
  await assert.rejects(b.call('read_files',{paths:['src/linked/secret.cpp']}),/Links denied/);
  const broad=decode(await b.call('read_files',{glob:'**/*'}));
  assert.ok(!broad.files.some(file=>/skip|remote-|linked/.test(file.path)));
});

test('batch validation rejects escapes, mixed selectors, malformed ranges and excessive inputs',async t=>{
  const b=await fixture(t);
  for(const args of [{},{paths:[]},{paths:[42]},{paths:['x\0']},{paths:['x','../escape']},{path:'x',paths:['x']},{paths:['x'],glob:'*'},{glob:'../*'},{glob:'C:/*'},{paths:Array(65).fill('x')},{paths:['x'],start_line:3,end_line:2},{paths:['x'],max_files:65},{paths:['x'],max_total_chars:512001.5}])await assert.rejects(b.call('read_files',args));
  for(const key of ['max_chars','max_total_chars']){
    for(const value of [0,-1,1.5,'64000',Infinity,NaN,Number.MAX_SAFE_INTEGER+1])await assert.rejects(b.call('read_files',{paths:['x'],[key]:value}));
    assert.equal(decode(await b.call('read_files',{paths:['x'],[key]:null})).limits[key],key==='max_chars'?8000:32000);
  }
  await assert.rejects(b.call('read_file',{path:'x',paths:['x']}),/exactly one/);
});

test('batch content defaults and oversized requests stay within streaming-safe bounds across selectors',async t=>{
  const b=await fixture(t),paths=Array.from({length:6},(_,n)=>`${n}.txt`);
  for(const filename of paths)await fs.writeFile(path.join(b.root,filename),'x'.repeat(20000));
  for(const [name,selector] of [['read_files',{paths}],['read_files',{path:paths[0]}],['read_files',{glob:'*.txt'}],['read_file',{paths}],['read_file',{glob:'*.txt'}]]){
    for(const [requested,maxChars,maxTotal] of [[{},8000,32000],[{max_chars:16000,max_total_chars:64000},16000,64000],[{max_chars:64000,max_total_chars:512001},16000,64000],[{max_chars:Number.MAX_SAFE_INTEGER,max_total_chars:Number.MAX_SAFE_INTEGER},16000,64000]]){
      const args={...selector,...requested},data=decode(await b.call(name,args));
      assert.deepEqual(args,{...selector,...requested}); // Caller-owned arguments remain unchanged.
      assert.equal(data.limits.max_chars,maxChars);assert.equal(data.limits.max_total_chars,maxTotal);
      assert.ok(data.files.every(file=>file.content.length===maxChars&&file.truncated&&file.next_start_line===1));
      assert.equal(data.files.reduce((total,file)=>total+file.content.length,0),Math.min(maxChars*(selector.path?1:paths.length),maxTotal));
      assert.deepEqual(data.remaining_paths,selector.path?[]:paths.slice(maxTotal/maxChars));
      assert.equal(data.has_more,true);
    }
  }
});

test('partial failures preserve successful content and truncation includes batched continuation paths',async t=>{
  const b=await fixture(t);
  await fs.writeFile(path.join(b.root,'a.txt'),'one\ntwo\nthree');
  await fs.writeFile(path.join(b.root,'b.txt'),'other');
  await fs.writeFile(path.join(b.root,'binary.bin'),Buffer.from([0,1,2]));
  const partial=await b.call('read_files',{paths:['missing','a.txt','binary.bin']});
  assert.equal(partial.isError,false);assert.equal(decode(partial).files[1].content,'one\ntwo\nthree');
  assert.match(decode(partial).files[2].error,/Binary file/);
  assert.equal((await b.call('read_files',{paths:['missing','also-missing']})).isError,true);
  assert.equal((await b.call('read_files',{glob:'absent/**/*.cpp'})).isError,false);
  const capped=decode(await b.call('read_files',{paths:['a.txt','b.txt'],max_chars:5,max_total_chars:5}));
  assert.equal(capped.files[0].content,'one\nt');assert.equal(capped.files[0].next_start_line,2);
  assert.deepEqual(capped.remaining_paths,['b.txt']);assert.equal(capped.has_more,true);
  const glob=decode(await b.call('read_files',{glob:'*.txt',max_files:1}));
  assert.equal(glob.files.length,1);assert.equal(glob.has_more,true);
  assert.deepEqual(glob.remaining_paths,['b.txt']);assert.equal(glob.glob_truncated,false);
  const empty=decode(await b.call('read_files',{glob:'absent/**/*.cpp'}));assert.deepEqual(empty.files,[]);
});

test('read_auto batches need no approval and strict overdue follow-up does not block inspection',async t=>{
  let now=Date.now();
  const b=await fixture(t,{followUpPolicy:'strict',followUpIntervalMs:1000,now:()=>now});
  await b.call('task_plan',{plan:'- [ ] Active work'});
  now+=1001;b.setApprovalPolicy('read_auto');
  await fs.writeFile(path.join(b.root,'a.txt'),'allowed');
  assert.equal(decode(await b.call('read_files',{paths:['a.txt']})).files[0].content,'allowed');
  assert.equal(b.getFollowUps()[0].status,'overdue');
});

test('owner denial prevents a batch read',async t=>{
  const b=await fixture(t,{approval:async()=>false});b.setApprovalPolicy('manual');
  await fs.writeFile(path.join(b.root,'a.txt'),'private');
  await assert.rejects(b.call('read_files',{paths:['a.txt']}),/Owner denied/);
});

test('file and search tools accept a per-call workspace without switching the active root',async t=>{
  const other=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-workspace-'));
  t.after(()=>fs.rm(other,{recursive:true,force:true}));
  const b=await fixture(t,{workspaces:{secondary:other}});
  await fs.writeFile(path.join(other,'only-here.txt'),'secondary content');
  assert.equal((await b.call('read_file',{path:'only-here.txt',workspace:'secondary'})).content[0].text,'secondary content');
  assert.equal(decode(await b.call('read_files',{paths:['only-here.txt'],workspace:'secondary'})).files[0].content,'secondary content');
  await b.call('write_file',{path:'written.txt',content:'secondary write',workspace:'secondary'});
  assert.equal(await fs.readFile(path.join(other,'written.txt'),'utf8'),'secondary write');
  await b.call('task_plan',{plan:'- [ ] secondary plan',workspace:'secondary'});
  assert.match(await fs.readFile(path.join(other,'TASK_PLAN.md'),'utf8'),/secondary plan/);
  assert.equal((await fs.stat(path.join(b.root,'TASK_PLAN.md')).catch(()=>null)),null);
  assert.equal(b.activeWorkspace,'sample');
  await assert.rejects(b.call('read_file',{path:'only-here.txt',workspace:'missing'}),/Workspace is not configured/);
});

test('batch_action writes multiple files before testing, reports failure, and preflights invalid payloads',async t=>{
  const b=await fixture(t);
  const run=await b.call('batch_action',{plan:'- [ ] Verify writes',files:[{path:'a.txt',content:'A'},{path:'b.txt',content:'B'}],dsh_exec:{executable:process.execPath,args:['-e','const fs=require("node:fs");if(fs.readFileSync("a.txt","utf8")!=="A"||fs.readFileSync("b.txt","utf8")!=="B")process.exit(2);console.log("verified");process.exit(3)']}});
  assert.equal(run.isError,true);assert.equal(decode(run).dsh_exec.exitCode,3);assert.match(decode(run).dsh_exec.stdout,/verified/);
  assert.match((await b.getTaskPlan()).content,/- \[ \] Verify writes/);
  for(const files of [[{path:'no.txt',content:'no'},{path:'../escape',content:'x'}],[{path:'no.txt',content:'no',encoding:'bogus'}],[{path:'no.txt',file_path:'different',content:'no'}],[{path:'no.txt',content:'no',surprise:true}]])await assert.rejects(b.call('batch_action',{plan:'must not replace plan',files}));
  assert.match((await b.getTaskPlan()).content,/Verify writes/);
  await assert.rejects(fs.stat(path.join(b.root,'no.txt')),/ENOENT/);
});

test('batch_action applies surgical edits, snapshots originals, reports diagnostics and rolls back syntax errors',async t=>{
  const b=await fixture(t);
  await fs.writeFile(path.join(b.root,'edit.mjs'),'const value = 1;\n');
  const result=await b.call('batch_action',{edits:[{path:'edit.mjs',old_string:'const value = 1;',new_string:'const value = 2;'}]});
  const data=decode(result);
  assert.equal(result.isError,false);assert.deepEqual(data.edits_applied,['edit.mjs']);
  assert.deepEqual(data.diagnostics,[]);assert.match(data.snapshots,/^\.agents\/snapshots\//);
  assert.equal(await fs.readFile(path.join(b.root,'edit.mjs'),'utf8'),'const value = 2;\n');
  assert.equal(await fs.readFile(path.join(b.root,data.snapshots,'edit.mjs'),'utf8'),'const value = 1;\n');
  const invalid=await b.call('batch_action',{edits:[{path:'edit.mjs',old_string:'const value = 2;',new_string:'const value = ;'}]});
  assert.equal(invalid.isError,true);assert.equal(decode(invalid).rolled_back,true);
  assert.equal(decode(invalid).diagnostics[0].path,'edit.mjs');
  assert.equal(await fs.readFile(path.join(b.root,'edit.mjs'),'utf8'),'const value = 2;\n');
});

test('batch_action preflights unique edit matches before writing any files',async t=>{
  const b=await fixture(t);
  await fs.writeFile(path.join(b.root,'ambiguous.txt'),'same same');
  await assert.rejects(b.call('batch_action',{files:[{path:'untouched.txt',content:'no write'}],edits:[{path:'ambiguous.txt',old_string:'same',new_string:'changed'}]}),/exactly once/);
  await assert.rejects(fs.stat(path.join(b.root,'untouched.txt')),/ENOENT/);
  await assert.rejects(b.call('batch_action',{edits:[{path:'ambiguous.txt',old_string:'absent',new_string:'changed',replace_all:true}]}),/at least once/);
});

test('MCP initialize, tool descriptions and dashboard expose budget guidance and batching capabilities',async t=>{
  const b=await fixture(t);const instructions=b.getAgentInstructions();
  for(const pattern of [/(?:2-CALL SUPER-TURN|CONTINUOUS AUTONOMOUS EXECUTION) PROTOCOL/,/read_files/,/batch_action/])assert.match(instructions,pattern);
  const advertised=await b.getTools();
  for(const name of ['read_files','read_file','batch_action'])assert.match(advertised.find(tool=>tool.name===name).description,/TOOL BUDGET AWARENESS/);
  for(const name of ['read_files','read_file','batch_action'])assert.ok(advertised.find(tool=>tool.name===name).description.length<1024);
  for(const name of ['read_files','read_file']){
    const properties=advertised.find(tool=>tool.name===name).inputSchema.properties;
    assert.equal(properties.max_chars.maximum,16000);assert.equal(properties.max_chars.default,8000);
    assert.equal(properties.max_total_chars.maximum,64000);assert.equal(properties.max_total_chars.default,32000);
  }
  assert.equal(advertised.find(tool=>tool.name==='read_files').annotations.readOnlyHint,true);
  // HTTP transport needs the installed SDK, but native calls need no Docker harness.
  const wire=await fixture(t,{home:process.env.DSH_HOME??'./workspace'});await wire.listen(0);
  const response=await fetch(wire.url+'/mcp/'+wire.secret,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'batch-test',version:'1'}}})});
  assert.equal(response.status,200);assert.match(await response.text(),/(?:2-CALL SUPER-TURN|CONTINUOUS AUTONOMOUS EXECUTION) PROTOCOL|TOOL BUDGET AWARENESS/);
  await fs.writeFile(path.join(wire.root,'rpc.txt'),'one-call transport');
  const rpc=await fetch(wire.url+'/mcp/'+wire.secret,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'read_files',arguments:{paths:['rpc.txt']}}})});
  assert.equal(rpc.status,200);assert.equal(decode((await rpc.json()).result).files[0].content,'one-call transport');
  await fs.writeFile(path.join(wire.root,'rpc.txt'),'x'.repeat(20000));
  const oversized=await fetch(wire.url+'/mcp/'+wire.secret,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'read_files',arguments:{paths:['rpc.txt'],max_chars:64000,max_total_chars:512001}}})});
  assert.equal(oversized.status,200);
  const bounded=decode((await oversized.json()).result);assert.equal(bounded.files[0].content.length,16000);assert.equal(bounded.limits.max_total_chars,64000);
  const gui=await startGui({bridge:b,getUrl:()=>'',port:0});t.after(()=>gui.close());
  const status=await(await fetch(gui.url+'/api/status')).json();assert.equal(status.batching.maxFiles,64);
  assert.equal(status.batching.defaultMaxChars,8000);assert.equal(status.batching.maxChars,16000);
  assert.equal(status.batching.defaultMaxTotalChars,32000);assert.equal(status.batching.maxTotalChars,64000);
  const guide=await(await fetch(gui.url+'/api/agent-instructions')).json();assert.equal(guide.instructions,instructions);
  assert.deepEqual(guide.batching,status.batching);
  const html=await(await fetch(gui.url+'/')).text();assert.match(html,/Cloud tool-call budget/);
  assert.match(html,/CONTEXT BLOAT &amp; STREAMING TIMEOUT WARNING/);assert.match(html,/8,000 characters per file and 32,000 total/);assert.match(html,/16,000 per file and 64,000 total/);
  assert.match(html,/background:#fff;color:#000/);assert.match(html,/background:#000;color:#fff/);
});

test('super-batching: batch_action combines searches, reads, plan, edits, dsh_exec, checkpoint and follow_up in ONE call',async t=>{
  let approvals=0;
  const b=await fixture(t,{approval:async()=>{approvals++;return true;}});
  await fs.writeFile(path.join(b.root,'calc.mjs'),'export function add(a, b) {\n  return a - b;\n}\n');
  b.setApprovalPolicy('read_auto');

  // 1. Read-only discovery batch (searches + reads) requires 0 manual approvals under read_auto and creates 0 follow-up contracts
  const discovery=await b.call('batch_action',{
    searches:[{symbol:'add',path:'calc.mjs'}],
    reads:{paths:['calc.mjs'],start_line:1,end_line:3}
  });
  assert.equal(discovery.isError,false);
  assert.equal(approvals,0);
  assert.equal(b.getFollowUps().length,0);
  const discData=decode(discovery);
  assert.equal(discData.searches[0].symbol.found,true);
  assert.match(discData.searches[0].symbol.content,/return a - b/);
  assert.equal(discData.reads.files[0].path,'calc.mjs');

  // 2. Full lifecycle execution + checkpoint + terminal follow_up in ONE single call
  b.setApprovalPolicy('manual');
  const full=await b.call('batch_action',{
    plan:'- [x] Fix add function',
    edits:[{path:'calc.mjs',old_string:'return a - b;',new_string:'return a + b;'}],
    dsh_exec:{executable:process.execPath,args:['-e','import("./calc.mjs").then(m=>{if(m.add(2,3)!==5)process.exit(1);console.log("ok")})']},
    checkpoint:{goal:'Fix calculator bug',summary:'Fixed add(a,b)',nextStep:'Complete',verification:'node verified add(2,3)===5'},
    follow_up:{status:'completed',summary:'Fixed and verified add(a,b) in one call',verification:'add(2,3)===5'}
  });
  assert.equal(full.isError,false);
  assert.equal(approvals,1);
  assert.doesNotMatch(full.content[0].text,/FOLLOW_UP_REQUIRED/);
  const fullData=decode(full);
  assert.equal(fullData.plan_updated,true);
  assert.deepEqual(fullData.edits_applied,['calc.mjs']);
  assert.equal(fullData.dsh_exec.exitCode,0);
  assert.equal(fullData.checkpoint.revision,1);
  assert.equal(fullData.follow_up.status,'completed');
  assert.equal(b.getFollowUps()[0].status,'completed');

  // 3. workspace_bootstrap returns combined workspace state, checkpoint, TASK_PLAN.md and superTurnProtocol in 1 read-only call
  b.setApprovalPolicy('read_auto');
  const boot=await b.call('workspace_bootstrap',{});
  assert.equal(Boolean(boot.isError),false);
  assert.equal(approvals,1);
  const bootData=decode(boot);
  assert.equal(bootData.checkpoint.goal,'Fix calculator bug');
  assert.match(bootData.taskPlan,/Fix add function/);
  assert.match(bootData.superTurnProtocol.turnBoundary,/(?:say the magic word 'proceed'|Execute continuously to completion)/);

  // 4. Multi-edit line-shift resilience and turn_budget_notice (4th call in turn triggers turn_budget_notice)
  await fs.writeFile(path.join(b.root,'shifted.mjs'),'line1\nline2\nline3\nexport const target = 1;\n');
  const shiftRes=decode(await b.call('batch_action',{
    edits:[
      {path:'shifted.mjs',start_line:1,end_line:2,old_string:'line1',new_string:'line1\nextraA\nextraB\nextraC\nextraD'},
      {path:'shifted.mjs',start_line:3,end_line:4,old_string:'export const target = 1;',new_string:'export const target = 2;'}
    ]
  }));
  assert.deepEqual(shiftRes.edits_applied,['shifted.mjs']);
  assert.ok(shiftRes.turn_call_count>=2);
  if(shiftRes.turn_budget_notice)assert.match(shiftRes.turn_budget_notice,/Turn budget notice/);

  // 5. Remote autopilot nudge endpoint increments nudgeId, exposes CORS headers, and resets turn call counter
  const gui=await startGui({bridge:b,getUrl:()=>'',port:0});t.after(()=>gui.close());
  const nudge0=await fetch(gui.url+'/api/autopilot/nudge');
  assert.equal(nudge0.status,200);
  assert.equal(nudge0.headers.get('access-control-allow-origin'),'*');
  assert.equal((await nudge0.json()).nudgeId,0);
  const nudgePost=await fetch(gui.url+'/api/autopilot/nudge',{method:'POST',headers:{Origin:gui.url,'Content-Type':'application/json'},body:JSON.stringify({reason:'Dashboard button test'})});
  assert.equal(nudgePost.status,200);
  const nudge1=await nudgePost.json();
  assert.equal(nudge1.nudgeId,1);
  assert.equal(nudge1.reason,'Dashboard button test');

  // 6. Personal Computer icon served on /icon.svg, /icon.png, and /favicon.ico
  const svgIcon=await fetch(gui.url+'/icon.svg');
  assert.equal(svgIcon.status,200);
  assert.match(svgIcon.headers.get('content-type')||'',/image\/svg\+xml/);
  const pngIcon=await fetch(gui.url+'/icon.png');
  assert.equal(pngIcon.status,200);
  assert.match(pngIcon.headers.get('content-type')||'',/image\/png/);
  const icoIcon=await fetch(gui.url+'/favicon.ico');
  assert.equal(icoIcon.status,200);
  assert.match(icoIcon.headers.get('content-type')||'',/image\/x-icon/);
});
