import {spawn} from 'node:child_process';
import path from 'node:path';
import {realpath,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {pathToFileURL} from 'node:url';
const networkScope=new AsyncLocalStorage();
// Retain bytes at UTF-8 boundaries; an arbitrary byte tail can expand on decoding.
export function utf8Tail(buffer,cap=64000){
  let start=Math.max(0,buffer.length-cap);
  while(start<buffer.length&&(buffer[start]&0xc0)===0x80)start++;
  let end=buffer.length;
  if(end>start){
    let trail=0;
    while(end-1-trail>=start&&(buffer[end-1-trail]&0xc0)===0x80)trail++;
    const leadIdx=end-1-trail;
    if(leadIdx>=start){
      const lead=buffer[leadIdx];
      const expectedLen=(lead&0x80)===0?1:(lead&0xe0)===0xc0?2:(lead&0xf0)===0xe0?3:(lead&0xf8)===0xf0?4:1;
      if(trail+1<expectedLen)end=leadIdx;
    }
  }
  return buffer.subarray(start,end);
}
const decodeOutput=buffer=>new TextDecoder('utf-8',{fatal:false}).decode(buffer).replace(/\uFFFD/g,'');
export const withNetworkApproval=(fn)=>networkScope.run(true,fn);
const validImage=image=>/^sha256:[a-f0-9]{64}$/.test(image??'');
// Windows searches the current directory before PATH. The task cwd is untrusted.
const dockerExecutable=process.platform==='win32'
  ? path.join(process.env.ProgramFiles??'C:\\Program Files','Docker','Docker','resources','bin','docker.exe')
  : 'docker';
// Only the Docker CLI inherits host environment. No host entries are passed to exec/create.
export function docker(args,{check=true,env={},timeoutMs=15000,onData,stdin}={}){
  return new Promise((resolve,reject)=>{
    const child=spawn(dockerExecutable,args,{windowsHide:true,env:{...process.env,...env},stdio:['pipe','pipe','pipe']});
    let stdout='',stderr='';
    const timer=setTimeout(()=>{child.kill();reject(Error('Docker CLI timeout'));},timeoutMs);
    child.stdout.on('data',b=>{stdout=(stdout+b).slice(-128000);onData?.('stdout',b);});
    child.stderr.on('data',b=>{stderr=(stderr+b).slice(-128000);onData?.('stderr',b);});
    child.stdin.on('error',()=>{});child.stdin.end(stdin);
    child.once('error',e=>{clearTimeout(timer);reject(e);});
    child.once('close',(exitCode,signal)=>{clearTimeout(timer);const result={stdout,stderr,exitCode,signal};if(check&&exitCode!==0)reject(Error('Docker failed: '+stderr));else resolve(result);});
  });
}
export async function loadImage(){return JSON.parse((await readFile(new URL('../../sandbox-image/image-lock.json',import.meta.url),'utf8')).replace(/^\uFEFF/,'')).image;}
export class DockerShell{
  constructor({root=process.env.WORKSPACE_ROOT??process.cwd(),image,dockerEnv={}}={}){
    if(!validImage(image))throw Error('Sandbox requires a locally pinned sha256 image digest');
    this.root=path.resolve(root);this.image=image;this.dockerEnv=dockerEnv;this.container=null;this.names=new Set();this.pending=new Set();this.stoppers=new Set();this.closed=false;
    this.dockerBacked=true;
  }
  cli(args,opts={}){return docker(args,{...opts,env:this.dockerEnv});}
  resolve(request){
    if(typeof request.command!=='string'||!request.command.trim())throw Error('Empty command');
    if(request.sandboxPolicy?.mode==='danger-full-access')throw Error('Escalation disabled');
    const timeoutMs=request.timeoutMs??60000;
    const stdoutMaxBytes=request.stdoutMaxBytes??64000;
    if(!Number.isFinite(stdoutMaxBytes)||stdoutMaxBytes<=0)throw Error('Invalid output cap');
    if(!Number.isFinite(timeoutMs)||timeoutMs<=0)throw Error('Invalid timeout');
    let workdir=request.workdir??this.root;
    if(process.platform!=='win32'&&typeof request.workdir==='string'&&/^[a-zA-Z]:[\\/]/.test(request.workdir))throw Error('Outside workspace');
    if(workdir==='/workspace'||workdir.startsWith('/workspace/')){
      const relative=path.posix.relative('/workspace',path.posix.normalize(workdir));
      if(relative.startsWith('..'))throw Error('Outside workspace');
      workdir=path.resolve(this.root,relative);
    }else workdir=path.resolve(this.root,workdir);
    const relative=path.relative(this.root,workdir);
    if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('Outside workspace');
    return {command:request.command,workdir:'/workspace'+(relative?'/'+relative.split(path.sep).join('/') : ''),timeoutMs:Math.min(timeoutMs,600000),stdoutMaxBytes:Math.min(stdoutMaxBytes,64000),signal:request.signal,stdin:request.stdin,network:request.network===true||networkScope.getStore()===true,approvedNetwork:networkScope.getStore()===true};
  }
  async create(network){
    if(this.closed)throw Error('Sandbox disposed');
    if(this.root.includes(','))throw Error('Workspace path contains unsupported mount separator');
    const root=await realpath(this.root);
    const name='computer-mcp-'+randomUUID();this.names.add(name);
    try{
      const memory=process.env.BRIDGE_CONTAINER_MEMORY??'2g';
      if(!/^[1-9][0-9]*[mg]$/i.test(memory))throw Error('Invalid BRIDGE_CONTAINER_MEMORY');
      const rawEgressUrl = network && process.env.BRIDGE_EGRESS_PROXY_URL ? String(process.env.BRIDGE_EGRESS_PROXY_URL).trim() : '';
      const egressProxyUrl = rawEgressUrl.replace(/^(https?:\/\/)(127\.0\.0\.1|localhost)(?=[:/]|$)/i, '$1host.docker.internal');
      const needsHostGateway = Boolean(egressProxyUrl && /host\.docker\.internal/i.test(egressProxyUrl));
      const proxyEnvArgs = egressProxyUrl
        ? [
            ...(needsHostGateway ? ['--add-host', 'host.docker.internal:host-gateway'] : []),
            '--env', `HTTP_PROXY=${egressProxyUrl}`,
            '--env', `HTTPS_PROXY=${egressProxyUrl}`,
            '--env', `http_proxy=${egressProxyUrl}`,
            '--env', `https_proxy=${egressProxyUrl}`,
            '--env', 'NO_PROXY=localhost,127.0.0.1',
            '--env', 'no_proxy=localhost,127.0.0.1',
            '--env', 'ALL_PROXY=', '--env', 'FTP_PROXY=', '--env', 'all_proxy=', '--env', 'ftp_proxy='
          ]
        : ['HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','FTP_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','ftp_proxy','no_proxy'].flatMap(k=>['--env',k+'=']);
      await this.cli(['create','--pull','never','--name',name,'--label','computer-mcp.sandbox=true',...(process.env.BRIDGE_SANDBOX_ID?['--label',`computer-mcp.task=${process.env.BRIDGE_SANDBOX_ID}`]:[]),'--network',network?'bridge':'none','--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges','--pids-limit','128','--memory',memory,'--cpus','2','--init','--mount',`type=bind,source=${root},target=/workspace`,'--workdir','/workspace',...proxyEnvArgs,this.image]);
      await this.cli(['start',name]);if(this.closed){await this.remove(name);throw Error('Sandbox disposed');}return name;
    }catch(e){await this.remove(name);throw e;}
  }
  async remove(name){
    if(!name)return;
    this.removing??=new Map();
    if(this.removing.has(name))return this.removing.get(name);
    // Names are generated by this provider, never accepted from commands/model input.
    const pending=this.cli(['rm','--force',name]).catch(e=>{
      if(/No such container|already in progress/i.test(e.message))return;
      throw e;
    }).finally(()=>{
      this.removing.delete(name);
      this.names.delete(name);
      if(this.container===name)this.container=null;
    });
    this.removing.set(name,pending);
    return pending;
  }
  async execute(spec,background=false,onData){
    if(spec.network&&!spec.approvedNetwork)throw Error('Separate owner network approval required');
    if(this.closed)throw Error('Sandbox disposed');
    let name,timedOut=false,aborted=false,cause,stopPromise;
    const stop=(why)=>{if(cause)return;cause=why;timedOut=why==='timeout';aborted=!timedOut;if(name){stopPromise=this.remove(name);stopPromise.catch(()=>{});}};
    const abort=()=>stop('abort');this.stoppers.add(abort);
    spec.signal?.addEventListener('abort',abort,{once:true});
    if(spec.signal?.aborted)abort();
    const timer=background?null:setTimeout(()=>stop('timeout'),spec.timeoutMs);
    const output={stdout:Buffer.alloc(0),stderr:Buffer.alloc(0)},truncated={stdout:false,stderr:false};
    const collect=(stream,b)=>{const cap=stream==='stdout'?spec.stdoutMaxBytes:64000;const joined=Buffer.concat([output[stream],b]);truncated[stream] ||= joined.length>cap;output[stream]=joined.subarray(-cap);onData?.(stream,b);};
    try{
      if(!cause){
        // A background kill/timeout must never remove another job's container.
        if(spec.network||background)name=await this.create(spec.network);
        else {if(!this.container){this.creating??=this.create(false).then(n=>{this.container=n;return n;}).finally(()=>{this.creating=null;});await this.creating;}name=this.container;}
        if(cause){await this.remove(name);}else{
          const result=await this.cli(['exec',...(spec.stdin!==undefined?['-i']:[]),'--workdir',spec.workdir,name,'bash','--noprofile','--norc','-c',spec.command],{check:false,timeoutMs:background?2147483647:spec.timeoutMs+20000,onData:collect,stdin:spec.stdin});
          await stopPromise;
          if(spec.network||background)await this.remove(name);
          return {exitCode:cause?null:result.exitCode,signal:cause?'SIGKILL':result.signal,timedOut,aborted,timeoutMs:spec.timeoutMs,stdout:{text:decodeOutput(utf8Tail(output.stdout)),truncated:truncated.stdout},stderr:{text:decodeOutput(utf8Tail(output.stderr)),truncated:truncated.stderr}};
        }
      }
      return {exitCode:null,signal:'SIGKILL',timedOut,aborted,timeoutMs:spec.timeoutMs,stdout:{text:'',truncated:false},stderr:{text:'',truncated:false}};
    }finally{
      clearTimeout(timer);this.stoppers.delete(abort);spec.signal?.removeEventListener('abort',abort);
      await stopPromise;
      if((spec.network||background)&&name&&this.names.has(name))await this.remove(name);
    }
  }
  run(spec){
    const pending=this.execute(spec);
    this.pending.add(pending);pending.finally(()=>this.pending.delete(pending)).catch(()=>{});return pending;
  }
  start(spec){
    const controller=new AbortController();let bytes=Buffer.alloc(0),lossy=false;
    const proc={status:'running',exitCode:null,signal:null,readOutput(){const delta=decodeOutput(utf8Tail(bytes));bytes=Buffer.alloc(0);const read={delta,lossy};lossy=false;return read;},kill(){if(proc.status!=='running')return false;proc.status='killed';controller.abort();return true;}};
    const abort=()=>proc.kill();spec.signal?.addEventListener('abort',abort,{once:true});if(spec.signal?.aborted)abort();
    const pending=this.execute({...spec,signal:controller.signal},true,(stream,b)=>{const joined=Buffer.concat([bytes,stream==='stderr'?Buffer.concat([Buffer.from('[stderr]\n'),b]):b]);lossy ||= joined.length>64000;bytes=joined.subarray(-64000);});
    proc.done=pending.then(r=>{proc.exitCode=r.exitCode;proc.signal=r.signal;proc.status=r.aborted?'killed':r.timedOut||r.exitCode!==0?'failed':'completed';},e=>{proc.status=controller.signal.aborted||this.closed?'killed':'failed';bytes=Buffer.from(String(e).slice(-64000));}).finally(()=>spec.signal?.removeEventListener('abort',abort));
    this.pending.add(proc.done);proc.done.finally(()=>this.pending.delete(proc.done));return proc;
  }
  async dispose(){this.closed=true;for(const stop of this.stoppers)stop();await this.creating?.catch(()=>{});await Promise.allSettled([...this.pending]);const cleanup=await Promise.allSettled([...this.names].map(n=>this.remove(n)));return {cleanupFailed:cleanup.some(r=>r.status==='rejected')};}
}
export async function cleanupSandbox(id){
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid sandbox task identity');
  const result=await docker(['ps','-a','--filter','label=computer-mcp.sandbox=true','--filter','label=computer-mcp.task='+id,'--format','{{.Names}}'],{check:false,timeoutMs:5000}).catch(()=>null);
  if(!result||result.exitCode!==0)return;
  for(const name of result.stdout.trim().split(/\s+/).filter(n=>/^computer-mcp-[a-f0-9-]{36}$/.test(n)))await docker(['rm','--force',name]);
}
export const name='docker-shell';
export async function apply(ctx){
  const { resolveDshModuleUrl } = await import('../infra/dependencies.mjs');
  const {ShellExecutor}=await import(resolveDshModuleUrl('@deepseek-ai/dsh-shell','packages/shell/shell/src/index.ts'));
  let executor;
  try{executor=new DockerShell({image:await loadImage()});}catch{}
  class Provider extends ShellExecutor{
    constructor(ctx){super(ctx);this.executor=executor;this.available=!!executor&&process.env.BRIDGE_DOCKER_DISABLED!=='1';}
    get dockerBacked(){return true;}
    get image(){return this.executor?.image;}
    checked(){if(!this.available)throw Error('Docker sandbox unavailable');return this.executor;}
    resolve(r){return this.checked().resolve(r);}run(s){return this.checked().run(s);}start(s){return this.checked().start(s);}
  }
  // A missing lock leaves the service present but all commands denied by the gate.
  const provider=new Provider(ctx);
  ctx.on('dispose',()=>provider.executor?.dispose());
  ctx.inject(['systemPrompt'],ctx=>ctx.systemPrompt.section({name:'docker-workspace',order:106,text:'Bash runs in a Linux Docker container at /workspace. Only the workspace is mounted. No host environment is forwarded. Network is OFF. To request network for exactly one command pass network: true to bash; this requires a separate owner NETWORK ACCESS approval. No sandbox escalation or Windows-native execution is available.'}));
}
