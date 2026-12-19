import os from 'node:os';
import path from 'node:path';
import fsSync, { promises as fs } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';
import { spawn } from 'node:child_process';
import { text, hostExecutables } from './bridge-schemas.mjs';
import { studioGallerySig } from '../security/http-guard.mjs';

export function parseHttpRange(rangeHeader,size){
  if(typeof rangeHeader!=='string'||!rangeHeader.startsWith('bytes=')||!Number.isSafeInteger(size)||size<=0)return {ok:false};
  const spec=rangeHeader.slice(6).trim();
  if(!spec||spec.includes(','))return {ok:false};
  const match=/^(?:(\d+)-(\d+)?|-(\d+))$/.exec(spec);
  if(!match)return {ok:false};
  if(match[3]!==undefined){
    const suffix=Number(match[3]);
    if(!Number.isSafeInteger(suffix)||suffix<=0)return {ok:false};
    return {ok:true,start:Math.max(0,size-suffix),end:size-1};
  }
  const start=Number(match[1]);
  const rawEnd=match[2]!==undefined?Number(match[2]):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(rawEnd)||start>=size||start>rawEnd)return {ok:false};
  return {ok:true,start,end:Math.min(rawEnd,size-1)};
}
let cachedFfmpegBin=undefined;
export function findSystemFfmpegBin(){
  if(cachedFfmpegBin!==undefined)return cachedFfmpegBin;
  const fromEnv=process.env.FFMPEG_BIN;
  if(fromEnv&&fsSync.existsSync(fromEnv)){cachedFfmpegBin=fromEnv;return cachedFfmpegBin;}
  for(const dir of String(process.env.PATH||'').split(path.delimiter)){
    if(!dir)continue;
    const cand=path.join(dir,process.platform==='win32'?'ffmpeg.exe':'ffmpeg');
    if(fsSync.existsSync(cand)){cachedFfmpegBin=cand;return cachedFfmpegBin;}
  }
  if(process.platform==='win32'){
    try{
      const wingetPkg=path.join(os.homedir(),'AppData','Local','Microsoft','WinGet','Packages');
      if(fsSync.existsSync(wingetPkg)){
        for(const pkg of fsSync.readdirSync(wingetPkg)){
          if(!/ffmpeg/i.test(pkg))continue;
          const pkgDir=path.join(wingetPkg,pkg);
          for(const sub of fsSync.readdirSync(pkgDir)){
            const cand=path.join(pkgDir,sub,'bin','ffmpeg.exe');
            if(cand&&fsSync.existsSync(cand)){cachedFfmpegBin=cand;return cachedFfmpegBin;}
          }
        }
      }
      const pwDir=path.join(os.homedir(),'AppData','Local','ms-playwright');
      if(fsSync.existsSync(pwDir)){
        for(const d of fsSync.readdirSync(pwDir).sort().reverse()){
          if(!/^ffmpeg/i.test(d))continue;
          const cand=path.join(pwDir,d,'ffmpeg-win64.exe');
          if(fsSync.existsSync(cand)){cachedFfmpegBin=cand;return cachedFfmpegBin;}
        }
      }
    }catch{}
  }
  cachedFfmpegBin=null;
  return null;
}
export async function ensureBrowserPlayableMp4(filename,stat,mime='video/mp4',{cacheDir}={}){
  try{
    if(!filename||!stat||!stat.isFile()||stat.size<=0||stat.size>128*1024*1024||path.extname(filename).toLowerCase()!=='.mp4'){
      return {filename,stat,mime};
    }
    const fh=await fs.open(filename,'r');
    let hasWebCodec=false,hasLegacyMp4v=false;
    try{
      const headLen=Math.min(65536,stat.size);
      const head=Buffer.alloc(headLen);
      await fh.read(head,0,headLen,0);
      let probe=head;
      if(stat.size>65536){
        const tailLen=Math.min(65536,stat.size);
        const tail=Buffer.alloc(tailLen);
        await fh.read(tail,0,tailLen,stat.size-tailLen);
        probe=Buffer.concat([head,tail]);
      }
      hasWebCodec=probe.includes('avc1')||probe.includes('hvc1')||probe.includes('hev1')||probe.includes('av01');
      hasLegacyMp4v=!hasWebCodec&&(probe.includes('mp4v')||probe.includes('FMP4'));
    }finally{
      await fh.close();
    }
    if(!hasLegacyMp4v)return {filename,stat,mime};
    const ffmpegBin=findSystemFfmpegBin();
    if(!ffmpegBin)return {filename,stat,mime};
    const cacheHash=createHash('sha1').update(`${filename}:${stat.size}:${stat.mtimeMs}`).digest('hex').slice(0,20);
    const resolvedCacheDir=cacheDir||path.join(path.dirname(filename),'.agents','cache','media');
    await fs.mkdir(resolvedCacheDir,{recursive:true}).catch(()=>{});
    const mp4Cache=path.join(resolvedCacheDir,`mcp_h264_${cacheHash}.mp4`);
    const webmCache=path.join(resolvedCacheDir,`mcp_vp8_${cacheHash}.webm`);
    for(const [candPath,candMime] of [[mp4Cache,'video/mp4'],[webmCache,'video/webm']]){
      try{
        const outStat=await fs.stat(candPath);
        if(outStat.isFile()&&outStat.size>512)return {filename:candPath,stat:outStat,mime:candMime};
      }catch{}
    }
    const isLgplPlaywright=/ffmpeg-win64\.exe$/i.test(ffmpegBin);
    if(!isLgplPlaywright){
      try{
        const tmpMp4=`${mp4Cache}.${process.pid}.tmp.mp4`;
        await new Promise((resolve,reject)=>{
          const proc=spawn(ffmpegBin,['-y','-i',filename,'-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2','-movflags','+faststart','-c:a','aac',tmpMp4],{windowsHide:true,stdio:'ignore'});
          const t=setTimeout(()=>{try{proc.kill();}catch{}reject(new Error('ffmpeg timeout'));},25000);
          proc.once('error',(e)=>{clearTimeout(t);reject(e);});
          proc.once('close',(code)=>{clearTimeout(t);code===0?resolve():reject(new Error(`ffmpeg exit ${code}`));});
        });
        await fs.rename(tmpMp4,mp4Cache).catch(async()=>{await fs.copyFile(tmpMp4,mp4Cache);await fs.unlink(tmpMp4).catch(()=>{});});
        const stMp4=await fs.stat(mp4Cache);
        if(stMp4.isFile()&&stMp4.size>512)return {filename:mp4Cache,stat:stMp4,mime:'video/mp4'};
      }catch{}
    }
    if(hostExecutables.python){
      const tmpWebm=`${webmCache}.${process.pid}.tmp.webm`;
      const pyPipe=[
        "import os, sys, subprocess, cv2",
        "cap = cv2.VideoCapture(os.environ['MCP_VID_IN'])",
        "if not cap.isOpened(): sys.exit(2)",
        "fps = cap.get(cv2.CAP_PROP_FPS) or 24.0",
        "if fps <= 0 or fps > 120: fps = 24.0",
        "cmd = [os.environ['MCP_FFMPEG'], '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', f'{fps:.3f}', '-i', 'pipe:0', '-c:v', 'libvpx', '-b:v', '2200k', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-f', 'webm', os.environ['MCP_VID_OUT']]",
        "p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)",
        "n = 0",
        "while True:",
        "    ok, frm = cap.read()",
        "    if not ok: break",
        "    ok2, jpg = cv2.imencode('.jpg', frm, [int(cv2.IMWRITE_JPEG_QUALITY), 92])",
        "    if ok2:",
        "        try: p.stdin.write(jpg.tobytes()); n += 1",
        "        except BrokenPipeError: break",
        "cap.release()",
        "try: p.stdin.close()",
        "except Exception: pass",
        "rc = p.wait(timeout=25)",
        "sys.exit(0 if rc == 0 and n > 0 else 3)"
      ].join('\n');
      await new Promise((resolve,reject)=>{
        const proc=spawn(hostExecutables.python,['-P','-c',pyPipe],{windowsHide:true,stdio:'ignore',env:{...process.env,MCP_VID_IN:filename,MCP_FFMPEG:ffmpegBin,MCP_VID_OUT:tmpWebm}});
        const t=setTimeout(()=>{try{proc.kill();}catch{}reject(new Error('pypipe timeout'));},28000);
        proc.once('error',(e)=>{clearTimeout(t);reject(e);});
        proc.once('close',(code)=>{clearTimeout(t);code===0?resolve():reject(new Error(`pypipe exit ${code}`));});
      });
      await fs.rename(tmpWebm,webmCache).catch(async()=>{await fs.copyFile(tmpWebm,webmCache);await fs.unlink(tmpWebm).catch(()=>{});});
      const stWebm=await fs.stat(webmCache);
      if(stWebm.isFile()&&stWebm.size>512)return {filename:webmCache,stat:stWebm,mime:'video/webm'};
    }
  }catch{}
  return {filename,stat,mime};
}
export async function streamMediaResponse({filename,size,rangeHeader,res,createStream,onNotFound}){
  let status=200,headers={'Content-Length':size},streamOptions={};
  if(rangeHeader!==undefined){
    const parsed=parseHttpRange(rangeHeader,size);
    if(!parsed.ok){
      res.writeHead(416,{'Content-Range':`bytes */${size}`}).end();
      return;
    }
    status=206;
    headers={'Content-Range':`bytes ${parsed.start}-${parsed.end}/${size}`,'Content-Length':(parsed.end-parsed.start)+1};
    streamOptions={start:parsed.start,end:parsed.end};
  }
  const {createReadStream}=createStream?{createReadStream:createStream}:await import('node:fs');
  const stream=createReadStream(filename,streamOptions);
  await new Promise(resolve=>{
    const cleanup=()=>{stream.destroy();};
    res.once('close',cleanup);
    stream.once('open',()=>{
      if(!res.headersSent)res.writeHead(status,headers);
      stream.pipe(res);
    });
    stream.once('error',()=>{
      res.off('close',cleanup);
      if(!res.headersSent)onNotFound();
      else res.destroy();
      resolve();
    });
    res.once('finish',()=>{res.off('close',cleanup);resolve();});
    res.once('close',()=>{res.off('close',cleanup);resolve();});
  });
}
export function keepEventStreamAlive(res){
  const cleanup=()=>{clearInterval(timer);res.off('close',cleanup);res.off('finish',cleanup);res.off('error',cleanup);};
  const timer=setInterval(()=>{
    if(res.destroyed||res.writableEnded){cleanup();return;}
    if(res.headersSent&&String(res.getHeader('Content-Type')).split(';')[0].trim().toLowerCase()==='text/event-stream'&&!res.writableNeedDrain)res.write(': keepalive\n\n');
  },15000);
  timer.unref();
  res.once('close',cleanup);res.once('finish',cleanup);res.once('error',cleanup);
}

export function createBridgeMediaSubsystem({ getRoot, getActiveWorkspace, getWorkspaces, getSecret, getPublicHost, getConfiguredOrigin, getServerPort, now, recentMedia, bumpRecentMediaSeq }) {
  const proxyVars = {
    get root() { return getRoot(); },
    get activeWorkspace() { return getActiveWorkspace(); },
    get workspaces() { return getWorkspaces(); },
    get currentSecret() { return getSecret(); },
    get publicHost() { return getPublicHost(); }
  };
  const MCP_SAFE_IMAGE_MAX_LONG_EDGE = 1024;
  const WEB_IMAGE_MAX_LONG_EDGE = 4096;
  const WEB_IMAGE_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
  const WEB_IMAGE_HQ_MAX_LONG_EDGE = 8192;
  const WEB_IMAGE_HQ_MAX_BYTES = 28 * 1024 * 1024;

  function readImageDimensions(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 10) return null;
    try {
      if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
        const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
        return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
      }
      if (buf.toString('ascii', 0, 3) === 'GIF') {
        const width = buf.readUInt16LE(6), height = buf.readUInt16LE(8);
        return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
      }
      if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4d) {
        const width = Math.abs(buf.readInt32LE(18)), height = Math.abs(buf.readInt32LE(22));
        return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
      }
      if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        const chunk = buf.toString('ascii', 12, 16);
        if (chunk === 'VP8 ') {
          const width = buf.readUInt16LE(26) & 0x3fff, height = buf.readUInt16LE(28) & 0x3fff;
          return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
        }
        if (chunk === 'VP8L') {
          const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
          const width = 1 + (((b1 & 0x3f) << 8) | b0);
          const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
          return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
        }
        if (chunk === 'VP8X') {
          const width = 1 + buf.readUIntLE(24, 3), height = 1 + buf.readUIntLE(27, 3);
          return (width > 0 && height > 0) ? { width, height, hasExif: false } : null;
        }
      }
      if (buf[0] === 0xff && buf[1] === 0xd8) {
        let pos = 2, hasExif = false;
        while (pos + 4 <= buf.length) {
          if (buf[pos] !== 0xff) { pos++; continue; }
          while (pos + 1 < buf.length && buf[pos + 1] === 0xff) pos++;
          if (pos + 4 > buf.length) break;
          const marker = buf[pos + 1];
          if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
          if (marker === 0xd9 || marker === 0xda) break;
          const segLen = buf.readUInt16BE(pos + 2);
          if (segLen < 2) break;
          if (marker === 0xe1 && pos + 10 <= buf.length && buf.toString('ascii', pos + 4, pos + 8) === 'Exif') hasExif = true;
          if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && pos + 9 <= buf.length) {
            const height = buf.readUInt16BE(pos + 5), width = buf.readUInt16BE(pos + 7);
            return (width > 0 && height > 0) ? { width, height, hasExif } : null;
          }
          pos += 2 + segLen;
        }
      }
    } catch {}
    return null;
  }

  function readImageDimensionsFromFile(filename, existingBuf = null) {
    if (Buffer.isBuffer(existingBuf) && existingBuf.length >= 10) {
      const d = readImageDimensions(existingBuf);
      if (d) return d;
    }
    if (!filename) return null;
    let fd = null;
    try {
      fd = fsSync.openSync(filename, 'r');
      const head = Buffer.alloc(65536);
      const bytesRead = fsSync.readSync(fd, head, 0, head.length, 0);
      return bytesRead >= 10 ? readImageDimensions(head.subarray(0, bytesRead)) : null;
    } catch {
      return null;
    } finally {
      if (fd !== null) { try { fsSync.closeSync(fd); } catch {} }
    }
  }

  function needsImageWebOptimization(filename, stat, mimeType, opts = {}) {
    if (typeof mimeType !== 'string' || !mimeType.startsWith('image/')) return false;
    if (mimeType === 'image/svg+xml' || mimeType === 'image/gif') return false;
    const reqQual = String(opts?.quality || 'standard').toLowerCase();
    if (reqQual === 'full' || reqQual === 'raw' || reqQual === 'original' || reqQual === 'lossless') return false;
    if (mimeType === 'image/bmp') return true;
    const isHq = reqQual === 'hq' || reqQual === 'hd' || reqQual === 'high';
    const maxBytes = Number(opts?.maxBytes) > 0 ? Number(opts.maxBytes) : (isHq ? WEB_IMAGE_HQ_MAX_BYTES : WEB_IMAGE_PREVIEW_MAX_BYTES);
    const maxDim = Number(opts?.maxDim) > 0 ? Number(opts.maxDim) : (isHq ? WEB_IMAGE_HQ_MAX_LONG_EDGE : WEB_IMAGE_MAX_LONG_EDGE);
    if (stat && stat.size > maxBytes) return true;
    const dims = readImageDimensionsFromFile(filename, null);
    if (!dims) return Boolean(stat && stat.size > 1024 * 1024);
    return Math.max(dims.width, dims.height) > maxDim || Boolean(dims.hasExif);
  }

  const mediaPreviewCache = new Map();
  function rememberPreviewCache(key, val) {
    if (!key || !val) return val;
    if (mediaPreviewCache.has(key)) mediaPreviewCache.delete(key);
    mediaPreviewCache.set(key, val);
    while (mediaPreviewCache.size > 32) {
      const oldest = mediaPreviewCache.keys().next().value;
      mediaPreviewCache.delete(oldest);
    }
    const cacheRoot = proxyVars.root;
    if (cacheRoot) {
      const cacheDir = path.join(cacheRoot, '.agents', 'cache', 'media');
      const hash = createHash('sha1').update(String(key)).digest('hex').slice(0, 20);
      const meta = {
        previewMime: val.previewMime,
        previewCompressed: Boolean(val.previewCompressed),
        width: val.width || 0,
        height: val.height || 0,
        originalWidth: val.originalWidth || 0,
        originalHeight: val.originalHeight || 0,
        updatedAt: Date.now()
      };
      void fs.mkdir(cacheDir, { recursive: true }).then(async () => {
        await fs.writeFile(path.join(cacheDir, `preview_${hash}.json`), JSON.stringify(meta));
        if (Buffer.isBuffer(val.buffer) && val.buffer.length > 0 && val.buffer.length <= 12 * 1024 * 1024) {
          await fs.writeFile(path.join(cacheDir, `preview_${hash}.bin`), val.buffer);
        }
      }).catch(() => {});
    }
    return val;
  }

  let activeMediaWorkers = 0;
  const mediaWorkerQueue = [];
  function runMediaProcess(bin, args, { env = process.env, input, timeoutMs = 15000, maxBuffer = 16 * 1024 * 1024 } = {}) {
    return new Promise((resolve, reject) => {
      const start = () => {
        activeMediaWorkers++;
        let settled = false;
        let outBytes = 0;
        const chunks = [];
        let timer;
        const finish = (err, val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          activeMediaWorkers = Math.max(0, activeMediaWorkers - 1);
          const next = mediaWorkerQueue.shift();
          if (next) next();
          if (err) reject(err);
          else resolve(val);
        };
        let child;
        try {
          child = spawn(bin, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        } catch (err) {
          finish(err);
          return;
        }
        timer = setTimeout(() => {
          try { child.kill(); } catch {}
          finish(new Error('Media preview worker timed out'));
        }, timeoutMs);
        timer.unref?.();
        child.stdout.on('data', (chunk) => {
          outBytes += chunk.length;
          if (outBytes > maxBuffer) {
            try { child.kill(); } catch {}
            finish(new Error('Media preview output exceeded maxBuffer'));
            return;
          }
          chunks.push(chunk);
        });
        child.on('error', (err) => finish(err));
        child.on('close', (code) => {
          if (code !== 0) finish(new Error(`Media worker exited with code ${code}`));
          else finish(null, Buffer.concat(chunks).toString('utf8'));
        });
        child.stdin.on('error', () => {});
        if (Buffer.isBuffer(input)) child.stdin.end(input);
        else child.stdin.end();
      };
      if (activeMediaWorkers < 2) start();
      else mediaWorkerQueue.push(start);
    });
  }

  async function buildCompressedImagePreview(filename, rawBuf, imageMime, { maxBytes = WEB_IMAGE_PREVIEW_MAX_BYTES, maxDim = WEB_IMAGE_MAX_LONG_EDGE, preferLosslessAlpha = true, preferLosslessPng = false } = {}) {
    if (imageMime === 'image/svg+xml') {
      const svgBuf = Buffer.isBuffer(rawBuf) ? rawBuf : (filename ? (() => { try { return fsSync.readFileSync(filename); } catch { return null; } })() : null);
      if (Buffer.isBuffer(svgBuf) && svgBuf.length > 0) {
        return { buffer: svgBuf, base64: svgBuf.toString('base64'), previewMime: 'image/svg+xml', previewCompressed: false, width: 0, height: 0, originalWidth: 0, originalHeight: 0 };
      }
    }
    const dims = readImageDimensionsFromFile(filename, rawBuf);
    const fitsLongEdge = Boolean(dims && Math.max(dims.width, dims.height) <= maxDim && !dims.hasExif);
    if (fitsLongEdge && imageMime !== 'image/bmp') {
      let passBuf = Buffer.isBuffer(rawBuf) ? rawBuf : null;
      if (!passBuf && filename) {
        try {
          const st = fsSync.statSync(filename);
          if (st.isFile() && st.size > 0 && st.size <= maxBytes) passBuf = fsSync.readFileSync(filename);
        } catch {}
      }
      if (Buffer.isBuffer(passBuf) && passBuf.length > 0 && passBuf.length <= maxBytes) {
        return {
          buffer: passBuf,
          base64: passBuf.toString('base64'),
          previewMime: imageMime,
          previewCompressed: false,
          width: dims.width,
          height: dims.height,
          originalWidth: dims.width,
          originalHeight: dims.height
        };
      }
    }
    let cacheKey = '';
    try {
      if (filename) {
        const st = fsSync.statSync(filename);
        if (dims && !dims.hasExif && imageMime !== 'image/bmp' && maxDim >= 1024 && maxDim <= 1400 && st.isFile() && st.size > 0 && st.size <= 240 * 1024 && Math.max(dims.width, dims.height) <= 2200) {
          const lightBuf = Buffer.isBuffer(rawBuf) ? rawBuf : fsSync.readFileSync(filename);
          return {
            buffer: lightBuf,
            base64: lightBuf.toString('base64'),
            previewMime: imageMime,
            previewCompressed: false,
            width: dims.width,
            height: dims.height,
            originalWidth: dims.width,
            originalHeight: dims.height
          };
        }
        cacheKey = `img:${filename}:${st.size}:${st.mtimeMs}:${maxBytes}:${maxDim}:${preferLosslessAlpha ? 1 : 0}:${preferLosslessPng ? 1 : 0}`;
        if (mediaPreviewCache.has(cacheKey)) return mediaPreviewCache.get(cacheKey);
        const cacheRoot = proxyVars.root;
        if (cacheRoot) {
          const hash = createHash('sha1').update(String(cacheKey)).digest('hex').slice(0, 20);
          const cacheDir = path.join(cacheRoot, '.agents', 'cache', 'media');
          const binPath = path.join(cacheDir, `preview_${hash}.bin`);
          const metaPath = path.join(cacheDir, `preview_${hash}.json`);
          if (fsSync.existsSync(binPath) && fsSync.existsSync(metaPath)) {
            const diskBuf = await fs.readFile(binPath);
            const diskMeta = JSON.parse(await fs.readFile(metaPath, 'utf8'));
            if (diskBuf.length > 0 && diskMeta && diskMeta.previewMime) {
              const hydrated = {
                buffer: diskBuf,
                base64: diskBuf.toString('base64'),
                previewMime: diskMeta.previewMime,
                previewCompressed: Boolean(diskMeta.previewCompressed),
                width: diskMeta.width || 0,
                height: diskMeta.height || 0,
                originalWidth: diskMeta.originalWidth || 0,
                originalHeight: diskMeta.originalHeight || 0
              };
              mediaPreviewCache.set(cacheKey, hydrated);
              return hydrated;
            }
          }
        }
      }
    } catch {}

    if ((filename || Buffer.isBuffer(rawBuf)) && hostExecutables.python) {
      try {
        const pyScript = [
          "import os, sys, io, json, base64",
          "from PIL import Image, ImageOps, ImageFilter, ImageFile",
          "ImageFile.MAXBLOCK = 16 * 1024 * 1024",
          "p = os.environ.get('MCP_MEDIA_IN', '')",
          "max_b = int(os.environ.get('MCP_MAX_BYTES', '1450000'))",
          "max_d = int(os.environ.get('MCP_MAX_DIM', '1024'))",
          "prefer_alpha = os.environ.get('MCP_PREFER_ALPHA', '1') == '1'",
          "prefer_png = os.environ.get('MCP_PREFER_PNG', '0') == '1'",
          "src_ctx = Image.open(p) if p else Image.open(io.BytesIO(sys.stdin.buffer.read()))",
          "with src_ctx as raw_im:",
          "    src_fmt = (raw_im.format or '').upper()",
          "    im = ImageOps.exif_transpose(raw_im)",
          "    orig_w, orig_h = im.size",
          "    has_alpha = (('A' in im.getbands() and im.getchannel('A').getextrema()[0] < 255) or (im.mode == 'P' and 'transparency' in im.info))",
          "    if has_alpha and prefer_alpha:",
          "        work_base = im.convert('RGBA')",
          "    else:",
          "        if im.mode not in ('RGB', 'L'):",
          "            bg = Image.new('RGB', im.size, (15, 23, 42))",
          "            if 'A' in im.getbands():",
          "                rgba = im.convert('RGBA')",
          "                bg.paste(rgba, mask=rgba.getchannel('A'))",
          "            else:",
          "                bg.paste(im.convert('RGB'))",
          "            work_base = bg",
          "        elif im.mode == 'L':",
          "            work_base = im.convert('RGB')",
          "        else:",
          "            work_base = im.copy()",
          "    def resize_sharp(img, target_long):",
          "        w, h = img.size",
          "        le = max(w, h)",
          "        if le <= target_long:",
          "            return img.copy()",
          "        sc = target_long / float(le)",
          "        nw = max(1, int(round(w * sc)))",
          "        nh = max(1, int(round(h * sc)))",
          "        if img.mode == 'RGBA':",
          "            try:",
          "                import numpy as np",
          "                arr = np.asarray(img, dtype=np.float32)",
          "                alpha = arr[:, :, 3:4] / 255.0",
          "                premul = np.concatenate([arr[:, :, :3] * alpha, arr[:, :, 3:4]], axis=2)",
          "                pre_im = Image.fromarray(np.clip(np.round(premul), 0, 255).astype(np.uint8), 'RGBA')",
          "                res_pre = pre_im.resize((nw, nh), Image.Resampling.LANCZOS)",
          "                ra = np.asarray(res_pre, dtype=np.float32)",
          "                a_out = ra[:, :, 3:4]",
          "                safe_a = np.where(a_out > 0.5, a_out / 255.0, 1.0)",
          "                rgb_unpre = np.where(a_out > 0.5, np.clip(ra[:, :, :3] / safe_a, 0, 255), 0.0)",
          "                rgb_im = Image.fromarray(np.round(rgb_unpre).astype(np.uint8), 'RGB')",
          "                if sc < 0.92:",
          "                    rgb_im = rgb_im.filter(ImageFilter.UnsharpMask(radius=0.55, percent=40, threshold=2))",
          "                r, g, b = rgb_im.split()",
          "                a_ch = Image.fromarray(np.clip(np.round(a_out[:, :, 0]), 0, 255).astype(np.uint8), 'L')",
          "                return Image.merge('RGBA', (r, g, b, a_ch))",
          "            except Exception:",
          "                return img.resize((nw, nh), Image.Resampling.LANCZOS)",
          "        out_im = img.resize((nw, nh), Image.Resampling.LANCZOS)",
          "        if sc < 0.92:",
          "            out_im = out_im.filter(ImageFilter.UnsharpMask(radius=0.55, percent=42, threshold=2))",
          "        return out_im",
          "    master = resize_sharp(work_base, max_d)",
          "    best_size = master.size",
          "    best_bytes = None",
          "    best_mime = 'image/jpeg'",
          "    if work_base.mode == 'RGBA':",
          "        bio = io.BytesIO()",
          "        master.save(bio, format='PNG', optimize=True, compress_level=6)",
          "        if bio.tell() <= max_b:",
          "            best_bytes = bio.getvalue()",
          "            best_mime = 'image/png'",
          "        else:",
          "            for q, aq in [(96, 100), (92, 96), (86, 92), (78, 85)]:",
          "                bio = io.BytesIO()",
          "                master.save(bio, format='WEBP', quality=q, alpha_quality=aq, method=6)",
          "                if bio.tell() <= max_b or q == 78:",
          "                    best_bytes = bio.getvalue()",
          "                    best_mime = 'image/webp'",
          "                    break",
          "    else:",
          "        if (prefer_png or (src_fmt == 'PNG' and max_b >= 2500000)):",
          "            bio = io.BytesIO()",
          "            master.save(bio, format='PNG', optimize=True, compress_level=6)",
          "            if bio.tell() <= max_b:",
          "                best_bytes = bio.getvalue()",
          "                best_mime = 'image/png'",
          "        if best_bytes is None:",
          "            q_ladder = [(98, 0), (96, 0), (93, 0), (90, 0), (86, 0), (86, 2), (80, 2), (74, 2), (66, 2)] if prefer_png else [(96, 0), (93, 0), (90, 0), (86, 0), (86, 2), (80, 2), (74, 2), (66, 2)]",
          "            for q, sub in q_ladder:",
          "                bio = io.BytesIO()",
          "                master.save(bio, format='JPEG', quality=q, subsampling=sub, optimize=True, progressive=True)",
          "                raw = bio.getvalue()",
          "                best_bytes = raw",
          "                best_mime = 'image/jpeg'",
          "                if len(raw) <= max_b:",
          "                    break",
          "        if len(best_bytes) > max_b:",
          "            for sc_f, q in [(0.82, 74), (0.68, 66), (0.52, 58)]:",
          "                sub_d = max(64, int(round(max_d * sc_f)))",
          "                sub_im = resize_sharp(work_base, sub_d)",
          "                bio = io.BytesIO()",
          "                sub_im.save(bio, format='JPEG', quality=q, optimize=True, progressive=True)",
          "                raw = bio.getvalue()",
          "                best_bytes = raw",
          "                best_size = sub_im.size",
          "                if len(raw) <= max_b or sc_f == 0.52:",
          "                    break",
          "    sys.stdout.write(json.dumps({'mime': best_mime, 'w': best_size[0], 'h': best_size[1], 'origW': orig_w, 'origH': orig_h, 'b64': base64.b64encode(best_bytes).decode('ascii')}))"
        ].join('\n');
        const out = (await runMediaProcess(hostExecutables.python, ['-P', '-c', pyScript], {
          env: {
            ...process.env,
            MCP_MEDIA_IN: filename || '',
            MCP_MAX_BYTES: String(maxBytes),
            MCP_MAX_DIM: String(maxDim),
            MCP_PREFER_ALPHA: preferLosslessAlpha ? '1' : '0',
            MCP_PREFER_PNG: preferLosslessPng ? '1' : '0'
          },
          input: (!filename && Buffer.isBuffer(rawBuf)) ? rawBuf : undefined,
          timeoutMs: 20000,
          maxBuffer: 28 * 1024 * 1024
        })).trim();
        const lastLine = out.split(/\r?\n/).pop() || '';
        const parsed = JSON.parse(lastLine);
        if (parsed && parsed.b64 && parsed.b64.length > 32) {
          const buf = Buffer.from(parsed.b64, 'base64');
          return rememberPreviewCache(cacheKey, {
            buffer: buf,
            base64: parsed.b64,
            previewMime: parsed.mime || 'image/jpeg',
            previewCompressed: true,
            width: parsed.w || 0,
            height: parsed.h || 0,
            originalWidth: parsed.origW || 0,
            originalHeight: parsed.origH || 0
          });
        }
      } catch {}
    }

    if (filename) {
      try {
        const safePath = filename.replace(/'/g, "''");
        const psExe = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
        const ps = [
          "Add-Type -AssemblyName System.Drawing",
          "$src = [System.Drawing.Image]::FromFile('" + safePath + "')",
          "try {",
          "  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }",
          "  foreach ($cfg in @(@(" + maxDim + ",95), @(" + maxDim + ",88), @(" + maxDim + ",80), @(800,72), @(640,62))) {",
          "    $maxW = $cfg[0]; $q = $cfg[1]",
          "    $w = $src.Width; $h = $src.Height",
          "    if ($w -gt $maxW -or $h -gt $maxW) {",
          "      $sc = [double]$maxW / [Math]::Max($w, $h)",
          "      $w = [Math]::Max(1, [int][Math]::Round($w * $sc))",
          "      $h = [Math]::Max(1, [int][Math]::Round($h * $sc))",
          "    }",
          "    $bmp = New-Object System.Drawing.Bitmap($w, $h)",
          "    $g = [System.Drawing.Graphics]::FromImage($bmp)",
          "    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic",
          "    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality",
          "    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality",
          "    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality",
          "    $g.DrawImage($src, 0, 0, $w, $h)",
          "    $g.Dispose()",
          "    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)",
          "    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]$q)",
          "    $ms = New-Object System.IO.MemoryStream",
          "    $bmp.Save($ms, $codec, $ep)",
          "    $bytes = $ms.ToArray()",
          "    $ms.Dispose(); $bmp.Dispose()",
          "    if ($bytes.Length -le " + maxBytes + " -or $maxW -eq 640) {",
          "      [Console]::Out.Write([Convert]::ToBase64String($bytes))",
          "      break",
          "    }",
          "  }",
          "} finally {",
          "  if ($src) { $src.Dispose() }",
          "}"
        ].join('; ');
        const out = (await runMediaProcess(psExe, ['-NoProfile', '-Command', ps], { timeoutMs: 10000 })).trim();
        if (out && out.length > 64) {
          const buf = Buffer.from(out, 'base64');
          const outDims = readImageDimensions(buf);
          return rememberPreviewCache(cacheKey, {
            buffer: buf,
            base64: out,
            previewMime: 'image/jpeg',
            previewCompressed: true,
            width: outDims?.width || 0,
            height: outDims?.height || 0,
            originalWidth: dims?.width || 0,
            originalHeight: dims?.height || 0
          });
        }
      } catch {}
    }

    if (Buffer.isBuffer(rawBuf) && rawBuf.length <= 65536) {
      return { buffer: rawBuf, base64: rawBuf.toString('base64'), previewMime: imageMime, previewCompressed: false, width: dims?.width || 0, height: dims?.height || 0, originalWidth: dims?.width || 0, originalHeight: dims?.height || 0 };
    }
    const placeholderB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    return { buffer: Buffer.from(placeholderB64, 'base64'), base64: placeholderB64, previewMime: 'image/png', previewCompressed: true, fallbackPlaceholder: true };
  }

  async function buildMcpSafeImageBase64(filename, rawBuf, imageMime) {
    return buildCompressedImagePreview(filename, rawBuf, imageMime, { maxBytes: 48000, maxDim: MCP_SAFE_IMAGE_MAX_LONG_EDGE, preferLosslessAlpha: false, preferLosslessPng: false });
  }

  async function buildCompressedVideoPreview(filename, rawBuf, videoMime, { maxBytes = 2200000, maxDim = 480 } = {}) {
    const isNativeBrowserVideo = videoMime === 'video/mp4' || videoMime === 'video/webm';
    if (Buffer.isBuffer(rawBuf) && rawBuf.length > 0 && rawBuf.length <= maxBytes && isNativeBrowserVideo) {
      return { buffer: rawBuf, base64: rawBuf.toString('base64'), previewMime: videoMime, previewCompressed: false, storyboardB64: null };
    }
    let cacheKey = '';
    try {
      if (filename) {
        const st = fsSync.statSync(filename);
        cacheKey = `vid:${filename}:${st.size}:${st.mtimeMs}:${maxBytes}:${maxDim}`;
        if (mediaPreviewCache.has(cacheKey)) return mediaPreviewCache.get(cacheKey);
      }
    } catch {}

    if (filename && hostExecutables.python) {
      try {
        const pyScript = [
          "import os, sys, json, base64, tempfile, io",
          "import cv2, numpy as np",
          "from PIL import Image",
          "in_path = os.environ['MCP_MEDIA_IN']",
          "max_bytes = int(os.environ.get('MCP_MAX_BYTES', '2200000'))",
          "max_dim = int(os.environ.get('MCP_MAX_DIM', '480'))",
          "cap = cv2.VideoCapture(in_path)",
          "if not cap.isOpened(): sys.exit(1)",
          "fps = cap.get(cv2.CAP_PROP_FPS) or 24.0",
          "if fps <= 0 or fps > 120: fps = 24.0",
          "total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)",
          "w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)",
          "h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 360)",
          "scale = min(1.0, float(max_dim) / max(w, h, 1))",
          "ow = max(16, int(round(w * scale / 2) * 2))",
          "oh = max(16, int(round(h * scale / 2) * 2))",
          "out_fps = min(10.0, max(5.0, fps))",
          "max_frames = 36",
          "step = max(1, int(total // max_frames)) if total > max_frames else max(1, int(round(fps / out_fps)))",
          "cache_dir = os.environ.get('MCP_CACHE_DIR') or tempfile.gettempdir()",
          "os.makedirs(cache_dir, exist_ok=True)",
          "tmp_webm = os.path.join(cache_dir, f'mcp_vid_prev_{os.getpid()}.webm')",
          "writer = None",
          "try:",
          "    writer = cv2.VideoWriter(tmp_webm, cv2.VideoWriter_fourcc(*'VP80'), out_fps, (ow, oh))",
          "except Exception:",
          "    writer = None",
          "frames_rgb = []",
          "idx = 0; written = 0",
          "while written < max_frames:",
          "    if idx % step == 0:",
          "        ok, frm = cap.read()",
          "        if not ok: break",
          "        small = cv2.resize(frm, (ow, oh), interpolation=cv2.INTER_AREA) if (ow, oh) != (w, h) else frm",
          "        if writer is not None and writer.isOpened():",
          "            try: writer.write(small)",
          "            except Exception: writer = None",
          "        if len(frames_rgb) < 4 and (written % max(1, max_frames // 4) == 0 or len(frames_rgb) == 0):",
          "            frames_rgb.append(cv2.cvtColor(small, cv2.COLOR_BGR2RGB))",
          "        written += 1",
          "    else:",
          "        if not cap.grab(): break",
          "    idx += 1",
          "cap.release()",
          "if writer is not None:",
          "    try: writer.release()",
          "    except Exception: pass",
          "storyboard_b64 = ''",
          "if frames_rgb:",
          "    while len(frames_rgb) < 4: frames_rgb.append(frames_rgb[-1])",
          "    th, tw = frames_rgb[0].shape[:2]",
          "    grid = np.zeros((th * 2, tw * 2, 3), dtype=np.uint8)",
          "    grid[0:th, 0:tw] = frames_rgb[0]; grid[0:th, tw:tw*2] = frames_rgb[1]",
          "    grid[th:th*2, 0:tw] = frames_rgb[2]; grid[th:th*2, tw:tw*2] = frames_rgb[3]",
          "    im = Image.fromarray(grid)",
          "    im.thumbnail((800, 800), Image.Resampling.LANCZOS)",
          "    for q in [72, 58, 45]:",
          "        bio = io.BytesIO()",
          "        im.save(bio, format='JPEG', quality=q, optimize=True)",
          "        if bio.tell() <= 44000 or q == 45:",
          "            storyboard_b64 = base64.b64encode(bio.getvalue()).decode('ascii')",
          "            break",
          "webm_b64 = ''",
          "webm_mime = 'video/webm'",
          "if written > 0 and os.path.exists(tmp_webm) and os.path.getsize(tmp_webm) > 1024:",
          "    raw = open(tmp_webm, 'rb').read()",
          "    try: os.remove(tmp_webm)",
          "    except: pass",
          "    if len(raw) <= max_bytes:",
          "        webm_b64 = base64.b64encode(raw).decode('ascii')",
          "if not webm_b64 and storyboard_b64:",
          "    webm_b64 = storyboard_b64",
          "    webm_mime = 'image/jpeg'",
          "sys.stdout.write(json.dumps({'ok': bool(webm_b64), 'mimeType': webm_mime, 'b64': webm_b64, 'storyboardB64': storyboard_b64}))"
        ].join('\n');
        const localCacheDir = path.join(proxyVars.root, '.agents', 'cache', 'media');
        const out = (await runMediaProcess(hostExecutables.python, ['-P', '-c', pyScript], {
          env: { ...process.env, MCP_MEDIA_IN: filename, MCP_MAX_BYTES: String(maxBytes), MCP_MAX_DIM: String(maxDim), MCP_CACHE_DIR: localCacheDir },
          timeoutMs: 20000,
          maxBuffer: 16 * 1024 * 1024
        })).trim();
        const line = out.split(/\r?\n/).pop() || '';
        const parsed = JSON.parse(line);
        if (parsed && parsed.ok && parsed.b64) {
          const buf = Buffer.from(parsed.b64, 'base64');
          return rememberPreviewCache(cacheKey, {
            buffer: buf,
            base64: parsed.b64,
            previewMime: parsed.mimeType || 'video/webm',
            previewCompressed: true,
            storyboardB64: parsed.storyboardB64 || null
          });
        }
      } catch {}
    }

    if (!Buffer.isBuffer(rawBuf) && filename) {
      try {
        const st = fsSync.statSync(filename);
        if (st.isFile() && st.size > 0 && st.size <= 8 * 1024 * 1024) rawBuf = fsSync.readFileSync(filename);
      } catch {}
    }
    if (Buffer.isBuffer(rawBuf) && rawBuf.length > 0 && rawBuf.length <= 8 * 1024 * 1024) {
      return { buffer: rawBuf, base64: rawBuf.toString('base64'), previewMime: videoMime, previewCompressed: false, storyboardB64: null };
    }
    return null;
  }

  async function getCompressedMediaPreview(filename, stat, mimeType, opts = {}) {
    const isImg = typeof mimeType === 'string' && mimeType.startsWith('image/');
    const isVid = typeof mimeType === 'string' && mimeType.startsWith('video/');
    if (isImg) {
      if (mimeType === 'image/gif') return null;
      const reqQual = String(opts?.quality || 'standard').toLowerCase();
      if (reqQual === 'full' || reqQual === 'raw' || reqQual === 'original' || reqQual === 'lossless') return null;
      const isHq = reqQual === 'hq' || reqQual === 'hd' || reqQual === 'high';
      const maxBytes = Number(opts?.maxBytes) > 0 ? Number(opts.maxBytes) : (isHq ? WEB_IMAGE_HQ_MAX_BYTES : WEB_IMAGE_PREVIEW_MAX_BYTES);
      const maxDim = Number(opts?.maxDim) > 0 ? Number(opts.maxDim) : (isHq ? WEB_IMAGE_HQ_MAX_LONG_EDGE : WEB_IMAGE_MAX_LONG_EDGE);
      const rawBuf = stat.size <= maxBytes ? await fs.readFile(filename).catch(() => null) : null;
      return buildCompressedImagePreview(filename, rawBuf, mimeType, { maxBytes, maxDim, preferLosslessAlpha: true, preferLosslessPng: isHq });
    }
    if (isVid) {
      const rawBuf = stat.size <= 2560 * 1024 ? await fs.readFile(filename).catch(() => null) : null;
      return buildCompressedVideoPreview(filename, rawBuf, mimeType, { maxBytes: 2200000, maxDim: 480 });
    }
    return null;
  }

  let dibridgeOriginChecked=false,dibridgeConfiguredOrigin='';
  function getStudioFallbackOrigin(){
    if(!dibridgeOriginChecked){
      dibridgeOriginChecked=true;
      try{
        const dbFile=path.join(proxyVars.root,'.agents','dibridge.json');
        if(fsSync.existsSync(dbFile)){
          const dbCfg=JSON.parse(fsSync.readFileSync(dbFile,'utf8'));
          const dom=String(dbCfg?.selfNode?.domain||'').trim().replace(/^https?:\/\//i,'').replace(/\/+$/,'');
          if(dom&&/^[a-z0-9.-]+$/i.test(dom))dibridgeConfiguredOrigin=`https://${dom}`;
        }
      }catch{}
    }
    return (getConfiguredOrigin()||proxyVars.publicHost)||dibridgeConfiguredOrigin;
  }
  function sanitizeStudioRelPath(rawP){
    if(typeof rawP!=='string')return '';
    const clean=rawP.trim().replaceAll('\\','/').replace(/^\/+/,'').split('?')[0];
    if(!clean||clean.length>320||clean.startsWith('.')||clean.includes('..')||clean.includes('/.')||/[\x00-\x1f<>;"'`~|]/.test(clean))return '';
    if(/(?:^|\/)(?:\.agents|\.artifacts|\.sessions|\.bridge|\.git|node_modules)(?:\/|$)/i.test(clean))return '';
    return clean;
  }
  function parseStudioViewItems(rawSpec){
    const list=Array.isArray(rawSpec)?rawSpec:String(rawSpec??'').split(';');
    const items=[];
    const canonParts=[];
    for(const entry of list){
      if(items.length>=24)break;
      const s=String(entry??'').trim();
      if(!s)continue;
      if(/^compare:/i.test(s)){
        const rest=s.slice(8);
        const tilde=rest.indexOf('~');
        if(tilde<=0)continue;
        const before=sanitizeStudioRelPath(rest.slice(0,tilde));
        const after=sanitizeStudioRelPath(rest.slice(tilde+1));
        if(!before||!after)continue;
        items.push({kind:'compare',before,after});
        canonParts.push(`compare:${before}~${after}`);
      }else{
        const single=sanitizeStudioRelPath(s);
        if(!single)continue;
        items.push({kind:'single',path:single});
        canonParts.push(single);
      }
    }
    return {items,canon:canonParts.join(';')};
  }
  function studioViewSig(canonItems,wsName=proxyVars.activeWorkspace){
    return createHmac('sha256',proxyVars.currentSecret).update(`studio-view:${wsName}:${canonItems}`).digest('hex').slice(0,32);
  }
  function studioViewUrl(itemsInput,wsName=proxyVars.activeWorkspace){
    const parsed=parseStudioViewItems(itemsInput);
    if(!parsed.canon)return '';
    const tunnel=getStudioFallbackOrigin();
    const sig=studioViewSig(parsed.canon,wsName);
    const query=`ws=${encodeURIComponent(wsName)}&items=${encodeURIComponent(parsed.canon)}&sig=${sig}`;
    return tunnel?`${tunnel}/studio-view?${query}`:`/studio-view?${query}`;
  }
  function mobileGalleryUrl(wsName=proxyVars.activeWorkspace){
    const tunnel=getStudioFallbackOrigin();
    const sig=studioGallerySig(proxyVars.currentSecret,wsName);
    const query=`ws=${encodeURIComponent(wsName)}&sig=${sig}`;
    return tunnel?`${tunnel}/mobile-gallery?${query}`:`/mobile-gallery?${query}`;
  }
  function renderStudioViewHtml({wsName,resolvedItems,studioSig=''}){
    const escHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const safeJson=JSON.stringify(resolvedItems).replace(/<\//g,'<\\/');
    const titleText=`Studio Gallery • ${wsName} (${resolvedItems.length})`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5,viewport-fit=cover"/><title>${escHtml(titleText)}</title><style>
:root{--bg:#0f172a;--panel:#162238;--stage:#0b1324;--tray:#101a2d;--border:rgba(148,163,184,0.22);--border-btn:rgba(148,163,184,0.34);--text:#f8fafc;--muted:#cbd5e1;--primary:#2563eb;--primary-hover:#1d4ed8;--primary-border:#60a5fa;--secondary:#243552;--secondary-hover:#2e4366;--soft:#1b3152;--accent:#38bdf8;--focus:#60a5fa;}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}
html,body{margin:0;padding:0;background:var(--bg);color:var(--text);color-scheme:dark;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;min-height:100vh;}
body{display:flex;flex-direction:column;min-height:100dvh;}
button,a,input{transition:background-color 150ms cubic-bezier(0.16,1,0.3,1),border-color 150ms cubic-bezier(0.16,1,0.3,1),color 150ms cubic-bezier(0.16,1,0.3,1),transform 120ms ease;}
button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--focus);outline-offset:2px;}
@media(prefers-reduced-motion:reduce){button,a,input,.ab-knob{transition:none!important;}}
.topbar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 18px;background:var(--panel);border-bottom:1px solid var(--border);flex-wrap:wrap;}
.brand{display:flex;align-items:center;gap:10px;min-width:0;}
.ws-pill{background:var(--soft);color:#dbeafe;border:1px solid #3b82f6;font-weight:700;font-size:12px;padding:4px 10px;border-radius:999px;letter-spacing:0.3px;}
.title-wrap{min-width:0;}
.title-wrap h1{margin:0;font-size:15px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text);}
.title-wrap p{margin:2px 0 0;font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums;}
.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
button.btn-primary,a.btn-primary{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border:1px solid var(--primary-border);border-radius:10px;min-height:42px;padding:8px 14px;font-size:13px;font-weight:700;text-decoration:none;cursor:pointer;}
button.btn-primary:hover,a.btn-primary:hover{background:var(--primary-hover);border-color:#93c5fd;}
button.btn-secondary,a.btn-secondary{display:inline-flex;align-items:center;justify-content:center;gap:6px;background:var(--secondary);color:#f1f5f9;border:1px solid var(--border-btn);border-radius:10px;min-height:42px;padding:8px 14px;font-size:13px;font-weight:600;text-decoration:none;cursor:pointer;}
button.btn-secondary:hover,a.btn-secondary:hover{background:var(--secondary-hover);border-color:#60a5fa;color:#ffffff;}
.stage-wrap{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;position:relative;overflow:hidden;min-height:380px;}
.stage-wrap.is-collapsed{display:none!important;}
.cards-section{width:100%;max-width:1180px;margin:0 auto;padding:14px 16px 28px;display:flex;flex-direction:column;gap:10px;}
.cards-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;background:var(--panel);border:1px solid var(--border);border-radius:12px;padding:10px 14px;}
.cards-bar-title{font-size:13.5px;font-weight:700;color:var(--text);}
.cards-bar-actions{display:flex;gap:8px;flex-wrap:wrap;}
.c-card{background:var(--panel);border:1px solid var(--border);border-radius:12px;overflow:hidden;}
.c-card-hdr{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 14px;cursor:pointer;user-select:none;}
.c-card-title{font-size:13px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0;}
.c-card-body{padding:12px 14px;border-top:1px solid var(--border);display:flex;flex-direction:column;align-items:center;gap:10px;background:var(--stage);}
.c-card.is-collapsed .c-card-body{display:none!important;}
.c-card-body img,.c-card-body video{max-width:100%;max-height:420px;object-fit:contain;border-radius:8px;background:var(--stage);}
.viewport{width:100%;max-width:1180px;height:min(72dvh,760px);background:var(--stage);border:1px solid var(--border);border-radius:14px;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;touch-action:pan-y pinch-zoom;}
.viewport.is-zoomed{touch-action:none;cursor:grab;}
.viewport.is-dragging{cursor:grabbing;}
.viewport img.single-img,.viewport canvas.gif-stage-canvas{max-width:100%;max-height:100%;object-fit:contain;transform-origin:center center;image-rendering:auto;user-select:none;-webkit-user-drag:none;flex-shrink:0;}
.gif-scrub-bar{width:100%;max-width:1180px;display:flex;align-items:center;gap:10px;margin-top:10px;padding:8px 12px;background:var(--panel);border:1px solid var(--border);border-radius:10px;flex-wrap:wrap;}
.gif-scrub-bar input[type="range"]{flex:1;min-width:160px;accent-color:var(--primary);cursor:pointer;}
.gif-hud{font-size:12px;font-weight:700;color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap;}
.viewport video{max-width:100%;max-height:100%;border-radius:8px;background:var(--stage);}
.ab-stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;touch-action:none;user-select:none;overflow:hidden;--split:50%;}
.ab-stage img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transform-origin:center center;pointer-events:none;}
.ab-before-clip{position:absolute;inset:0;overflow:hidden;clip-path:inset(0 calc(100% - var(--split)) 0 0);pointer-events:none;}
.ab-line{position:absolute;top:0;bottom:0;left:var(--split);width:2px;background:#60a5fa;transform:translate3d(-1px,0,0);box-shadow:0 2px 6px rgba(15,23,42,0.55);pointer-events:none;}
.ab-knob{position:absolute;top:50%;left:var(--split);width:42px;height:42px;border-radius:50%;background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border:2px solid #bfdbfe;transform:translate3d(-50%,-50%,0);display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px;box-shadow:0 4px 14px rgba(15,23,42,0.55);pointer-events:none;}
.ab-badge{position:absolute;top:12px;padding:5px 10px;border-radius:8px;font-size:11.5px;font-weight:700;background:rgba(22,34,56,0.92);color:#f1f5f9;border:1px solid var(--border-btn);backdrop-filter:blur(6px);pointer-events:none;}
.ab-badge.left{left:12px;}
.ab-badge.right{right:12px;background:rgba(37,99,235,0.92);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.35);border-color:#93c5fd;}
.toolbar{display:flex;align-items:center;justify-content:center;gap:8px;margin-top:12px;padding:6px 10px;background:var(--tray);border:1px solid var(--border);border-radius:12px;flex-wrap:wrap;}
.mcp-studio-btn{min-height:42px;min-width:48px;padding:6px 13px;border-radius:10px;font-size:12.5px;font-weight:700;cursor:pointer;background:var(--secondary);color:#f1f5f9;border:1px solid var(--border-btn);display:inline-flex;align-items:center;justify-content:center;gap:5px;}
.mcp-studio-btn:hover{background:var(--secondary-hover);border-color:#60a5fa;color:#ffffff;}
.mcp-studio-btn.is-active{background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border-color:var(--primary-border);}
.mcp-studio-preset-btn{min-height:36px;padding:4px 10px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;background:var(--secondary);color:#f1f5f9;border:1px solid var(--border-btn);}
.mcp-studio-preset-btn:hover{background:var(--secondary-hover);border-color:#60a5fa;color:#ffffff;}
.mcp-studio-preset-btn.is-active{background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border-color:var(--primary-border);}
.model-hud{position:absolute;left:12px;bottom:12px;background:rgba(15,23,42,0.9);color:var(--text);border:1px solid var(--border-btn);border-radius:8px;padding:5px 10px;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;pointer-events:none;}
.pin-banner{display:none;width:100%;max-width:1180px;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px;padding:8px 12px;background:var(--panel);border:1px solid var(--border);border-radius:10px;color:var(--text);}
.sv-annot-overlay{position:absolute;inset:0;z-index:24;pointer-events:none;touch-action:none;user-select:none;}
.sv-annot-overlay.is-selecting{pointer-events:auto;cursor:crosshair;outline:none;}
.sv-annot-svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;}
.sv-annot-dot{position:absolute;width:6px;height:6px;border:1.5px solid #1e3a8a;background:#60a5fa;border-radius:50%;transform:translate(-50%,-50%);pointer-events:none;}
.sv-annot-dot.is-start{width:9px;height:9px;background:#ffffff;border-color:#2563eb;}
.sv-annot-tag{position:absolute;background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border:1px solid #93c5fd;border-radius:4px;padding:0 5px;font-size:11px;font-weight:700;font-family:Consolas,monospace;transform:translate(0,-100%);pointer-events:none;}
.sv-annot-drawer{display:none;width:100%;max-width:1180px;margin-top:10px;padding:12px 14px;background:var(--panel);color:var(--text);border:1px solid var(--border-btn);border-radius:12px;flex-direction:column;gap:8px;}
.sv-annot-drawer.is-open{display:flex;}
.sv-annot-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.sv-annot-input{flex:1;min-width:180px;min-height:38px;padding:6px 10px;border-radius:8px;border:1px solid var(--border-btn);background:var(--stage);color:var(--text);font-size:13px;}
.sv-annot-input::placeholder{color:var(--muted);}
.sv-annot-btn{min-height:36px;padding:5px 12px;border-radius:8px;border:1px solid var(--primary-border);background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);font-size:12.5px;font-weight:700;cursor:pointer;}
.sv-annot-btn:hover{background:var(--primary-hover);border-color:#93c5fd;}
.sv-annot-btn-secondary{min-height:36px;padding:5px 12px;border-radius:8px;border:1px solid var(--border-btn);background:var(--secondary);color:#f1f5f9;font-size:12.5px;font-weight:600;cursor:pointer;}
.sv-annot-btn-secondary:hover{background:var(--secondary-hover);border-color:#60a5fa;color:#ffffff;}
.rail{display:flex;gap:10px;overflow-x:auto;padding:12px 16px;background:var(--panel);border-top:1px solid var(--border);}
.thumb{flex:0 0 auto;display:flex;align-items:center;gap:8px;background:var(--secondary);color:#f1f5f9;border:1px solid var(--border-btn);border-radius:10px;padding:6px 10px;min-height:52px;cursor:pointer;font-size:12px;font-weight:600;}
.thumb:hover{background:var(--secondary-hover);border-color:#60a5fa;color:#ffffff;}
.thumb.active{background:var(--primary);color:#ffffff;text-shadow:0 1px 1px rgba(15,23,42,0.38);border-color:#93c5fd;}
.thumb img{width:40px;height:40px;object-fit:cover;border-radius:6px;background:var(--stage);}
</style></head><body>
<header class="topbar">
  <div class="brand">
    <span class="ws-pill">${escHtml(wsName)}</span>
    <div class="title-wrap">
      <h1 id="item-title">Studio Render</h1>
      <p id="item-meta">1 / ${resolvedItems.length} • Pinch or tap zoom</p>
    </div>
  </div>
  <div class="actions">
    <button type="button" class="btn-secondary" id="annot-mode-btn" aria-pressed="false" onclick="toggleStudioAnnotate()">✎ Select &amp; Comment</button>
    <button type="button" class="btn-secondary" id="toggle-stage-btn" aria-expanded="true" onclick="toggleStage()">▾ Collapse Stage</button>
    <button type="button" class="btn-secondary" id="prev-btn" onclick="stepItem(-1)">Prev</button>
    <button type="button" class="btn-secondary" id="next-btn" onclick="stepItem(1)">Next</button>
    <a class="btn-primary" id="dl-btn" href="#" download>Download HD</a>
  </div>
</header>
<main class="stage-wrap" id="stage-wrap">
  <div class="viewport" id="viewport"></div>
  <div class="toolbar" id="toolbar"></div>
  <div class="toolbar" id="sub-toolbar" style="margin-top:6px;"></div>
  <div class="pin-banner" id="pin-banner"></div>
  <div class="sv-annot-drawer" id="annot-drawer"></div>
</main>
<nav class="rail" id="rail" aria-label="Gallery items"></nav>
<section class="cards-section" id="cards-section" aria-label="Collapsible media list">
  <div class="cards-bar">
    <span class="cards-bar-title" id="cards-summary">Collapsible Media Cards</span>
    <div class="cards-bar-actions">
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('all')">All</button>
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('image')">Images</button>
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('video')">Video</button>
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('doc')">Docs / Text</button>
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('model')">3D Models</button>
      <button type="button" class="btn-secondary" onclick="filterCardsByKind('compare')">A/B Compare</button>
      <button type="button" class="btn-secondary" onclick="setAllCardsCollapsed(true)">▾ Collapse All</button>
      <button type="button" class="btn-primary" onclick="setAllCardsCollapsed(false)">▸ Reveal All</button>
    </div>
  </div>
  <div id="cards-list" style="display:flex;flex-direction:column;gap:10px;"></div>
</section>
<script>
const ITEMS=${safeJson};
const WS_NAME=${JSON.stringify(wsName)};
const STUDIO_SIG=${JSON.stringify(studioSig||'')};
let idx=0,zoom=1,panX=0,panY=0,splitPct=50,stageCollapsed=false,activeThreeHandle=null;
let studioAnnotMode=false;
let activeCardKindFilter='all';
const itemAnnotations={};
const collapsedCards={};
const isMobileViewport=typeof window!=='undefined'&&window.innerWidth>0&&window.innerWidth<=820;
const isRemoteTunnelHost=typeof location!=='undefined'&&!/^(127\\.0\\.0\\.1|localhost|\\[::1\\])$/i.test(location.hostname||'')&&location.hostname!=='gemini.google.com';
let threeBundlePromise=null,audacityBundlePromise=null;
function loadStudioVendorScript(src){
  return new Promise((resolve,reject)=>{
    const el=document.createElement('script');
    el.src=src;el.async=true;
    el.onload=()=>resolve(true);
    el.onerror=()=>reject(new Error('Failed to load '+src));
    document.head.appendChild(el);
  });
}
function ensureThreeStudioLoaded(){
  if(window.MCPThreeStudio&&typeof window.MCPThreeStudio.mountThreeModelingStudio==='function')return Promise.resolve(true);
  if(!threeBundlePromise)threeBundlePromise=loadStudioVendorScript('/vendor/three-studio.bundle.js').catch(e=>{threeBundlePromise=null;throw e;});
  return threeBundlePromise;
}
function ensureAudacityStudioLoaded(){
  if(window.MCPAudacityEditWidget&&typeof window.MCPAudacityEditWidget.mountAudacityAudioWorkbench==='function')return Promise.resolve(true);
  if(!audacityBundlePromise){
    audacityBundlePromise=['/vendor/audacity-waveform-math.js','/vendor/audacity-canvas-painter.js','/vendor/audacity-selector-bar.js','/vendor/audacity-edit-widget.js']
      .reduce((p,u)=>p.then(()=>loadStudioVendorScript(u)),Promise.resolve())
      .catch(e=>{audacityBundlePromise=null;throw e;});
  }
  return audacityBundlePromise;
}
function filterCardsByKind(kind){
  activeCardKindFilter=kind||'all';
  renderCardsList();
}
const vp=document.getElementById('viewport'),tb=document.getElementById('toolbar'),subTb=document.getElementById('sub-toolbar'),pinBanner=document.getElementById('pin-banner'),annotDrawer=document.getElementById('annot-drawer'),rail=document.getElementById('rail'),stageWrap=document.getElementById('stage-wrap'),cardsList=document.getElementById('cards-list'),cardsSummary=document.getElementById('cards-summary');
function toggleStage(force){
  stageCollapsed=typeof force==='boolean'?force:!stageCollapsed;
  stageWrap.classList.toggle('is-collapsed',stageCollapsed);
  const b=document.getElementById('toggle-stage-btn');
  if(b){
    b.setAttribute('aria-expanded',stageCollapsed?'false':'true');
    b.className=stageCollapsed?'btn-primary':'btn-secondary';
    b.textContent=stageCollapsed?'▸ Reveal Stage':'▾ Collapse Stage';
  }
}
function cardKey(it,i){return String((it&&(it.url||it.afterUrl||it.label))||i);}
if(isMobileViewport){ITEMS.forEach((it,i)=>{if(i>0)collapsedCards[cardKey(it,i)]=true;});}
function updateCardsSummary(){
  const openCount=ITEMS.filter((it,i)=>!collapsedCards[cardKey(it,i)]).length;
  if(cardsSummary)cardsSummary.textContent='Collapsible Media Cards ('+openCount+'/'+ITEMS.length+' open)';
}
function setAllCardsCollapsed(flag){
  ITEMS.forEach((it,i)=>{collapsedCards[cardKey(it,i)]=Boolean(flag);});
  renderCardsList();
}
function renderCardsList(){
  if(!cardsList)return;
  cardsList.replaceChildren();
  ITEMS.forEach((it,i)=>{
    if(activeCardKindFilter==='compare'&&it.kind!=='compare')return;
    if(activeCardKindFilter==='image'&&it.kind!=='single'&&it.kind!=='image')return;
    if(activeCardKindFilter==='video'&&it.kind!=='video')return;
    if(activeCardKindFilter==='doc'&&!['document','pdf'].includes(it.kind))return;
    if(activeCardKindFilter==='model'&&!['model','threejs'].includes(it.kind))return;
    if(activeCardKindFilter==='media'&&!['video','model','audio'].includes(it.kind))return;
    const k=cardKey(it,i);
    const isCol=Boolean(collapsedCards[k]);
    const card=document.createElement('div');
    card.className='c-card'+(isCol?' is-collapsed':'');
    const hdr=document.createElement('div');
    hdr.className='c-card-hdr';
    const ttl=document.createElement('span');
    ttl.className='c-card-title';
    ttl.textContent='#'+(i+1)+' • '+(it.kind==='compare'?'A/B: ':'')+(it.label||('Item '+(i+1)));
    const tBtn=document.createElement('button');
    tBtn.type='button';
    tBtn.className=isCol?'btn-primary':'btn-secondary';
    tBtn.setAttribute('aria-expanded',isCol?'false':'true');
    tBtn.textContent=isCol?'▸ Reveal':'▾ Collapse';
    const flip=(ev)=>{if(ev)ev.stopPropagation();collapsedCards[k]=!collapsedCards[k];renderCardsList();};
    tBtn.onclick=flip;
    hdr.onclick=(ev)=>{if(ev.target&&ev.target.closest('button,a'))return;flip();};
    hdr.append(ttl,tBtn);
    const body=document.createElement('div');
    body.className='c-card-body';
    if(!isCol){
      if(it.kind==='video'){
        const v=document.createElement('video');const vSrc=it.url||'';v.src=vSrc&&!vSrc.includes('#')?(vSrc+'#t=0.001'):vSrc;v.controls=true;v.playsInline=true;v.preload='metadata';body.appendChild(v);
      }else if(it.kind==='model'){
        const mBox=document.createElement('div');mBox.style.cssText='padding:14px 18px;border-radius:10px;border:1px solid #334155;background:#0f172a;color:#38bdf8;font-weight:800;font-size:13px;';
        mBox.textContent='🧊 Interactive Three.js 3D Mesh • '+(it.label||'Model');
        body.appendChild(mBox);
      }else if(it.kind==='document'||it.kind==='pdf'){
        const dBox=document.createElement('div');dBox.style.cssText='padding:14px 18px;border-radius:10px;border:1px solid #334155;background:#0f172a;color:#e2e8f0;font-weight:700;font-size:13px;';
        dBox.textContent=(it.kind==='pdf'?'📕 PDF Document Review • ':'📄 Text / Document Review • ')+(it.path||it.label||'Document');
        body.appendChild(dBox);
      }else if(it.kind==='audio'){
        const aud=document.createElement('audio');aud.controls=true;aud.preload='metadata';aud.src=it.url;aud.style.cssText='width:100%;max-width:520px;';
        body.appendChild(aud);
      }else{
        const im=document.createElement('img');im.src=it.thumbUrl||it.hqUrl||it.afterUrl||it.url||'';im.alt=it.label||'Preview';im.loading='lazy';
        im.onerror=()=>{if(im.src!==(it.afterUrl||it.url||'')){im.src=it.afterUrl||it.url||'';}};
        body.appendChild(im);
      }
      const act=document.createElement('div');act.style.cssText='display:flex;gap:8px;flex-wrap:wrap;justify-content:center;';
      const focusBtn=document.createElement('button');focusBtn.type='button';focusBtn.className='btn-secondary';focusBtn.textContent='Inspect in Stage';
      focusBtn.onclick=()=>{selectItem(i);toggleStage(false);window.scrollTo({top:0,behavior:'smooth'});};
      const dlA=document.createElement('a');dlA.className='btn-primary';dlA.href=it.downloadUrl||it.afterUrl||it.url||'#';dlA.setAttribute('download','');dlA.textContent='Download';
      act.append(focusBtn,dlA);
      body.appendChild(act);
    }
    card.append(hdr,body);
    cardsList.appendChild(card);
  });
  updateCardsSummary();
}
function computeStudioBaseBox(im){
  const vr=vp.getBoundingClientRect();
  const vw=vr.width||800,vh=vr.height||560;
  const nw=(im&&im.naturalWidth)||0,nh=(im&&im.naturalHeight)||0;
  if(nw>0&&nh>0){
    const sc=Math.min(vw/nw,vh/nh);
    return {vw,vh,bw:Math.max(1,nw*sc),bh:Math.max(1,nh*sc),nw,nh};
  }
  return {vw,vh,bw:(im&&im.offsetWidth)||vw,bh:(im&&im.offsetHeight)||vh,nw,nh};
}
function clampStudioPan(){
  if(zoom<=1.001){zoom=1;panX=0;panY=0;return;}
  const im=vp.querySelector('img.single-img')||vp.querySelector('.ab-stage img');
  const {vw,vh,bw,bh}=computeStudioBaseBox(im);
  const maxX=Math.max((bw*(zoom-1))*0.5,(bw*zoom-vw)*0.5)+Math.min(vw,bw)*0.12;
  const maxY=Math.max((bh*(zoom-1))*0.5,(bh*zoom-vh)*0.5)+Math.min(vh,bh)*0.12;
  panX=Math.max(-maxX,Math.min(maxX,panX));
  panY=Math.max(-maxY,Math.min(maxY,panY));
}
function toFullStudioHref(u){
  if(!u)return '';
  let out=String(u).replace(/([?&])preview=1(&?)/g,(m,p1,p2)=>p2?p1:'');
  if(!/[?&]full=1(?:&|$)/.test(out))out+=(out.includes('?')?'&':'?')+'full=1';
  return out;
}
function maybeUpgradeStudioHd(){
  const it=ITEMS[idx];
  if(!it)return;
  if(it.kind==='compare'){
    const bIm=vp.querySelector('img.ab-before'),aIm=vp.querySelector('img.ab-after');
    if(bIm&&bIm.getAttribute('data-mcp-hd')!=='1'){
      const fb=it.beforeFullUrl||it.beforeHqUrl||toFullStudioHref(it.beforeUrl);
      if(fb){bIm.setAttribute('data-mcp-hd','1');const l=new Image();l.onload=()=>{if(vp.contains(bIm))bIm.src=fb;};l.src=fb;}
    }
    if(aIm&&aIm.getAttribute('data-mcp-hd')!=='1'){
      const fa=it.afterFullUrl||it.afterHqUrl||toFullStudioHref(it.afterUrl);
      if(fa){aIm.setAttribute('data-mcp-hd','1');const l=new Image();l.onload=()=>{if(vp.contains(aIm)){aIm.src=fa;const hdB=tb.querySelector('[data-studio-hd="1"]');if(hdB){hdB.className='btn-primary';hdB.setAttribute('aria-pressed','true');hdB.textContent='✨ HD Ready';}}};l.src=fa;}
    }
    return;
  }
  const im=vp.querySelector('img.single-img');
  if(!im||im.getAttribute('data-mcp-hd')==='1')return;
  const fullSrc=it.fullUrl||it.hqUrl||toFullStudioHref(it.url);
  if(!fullSrc||fullSrc===im.getAttribute('src'))return;
  im.setAttribute('data-mcp-hd','1');
  const loader=new Image();
  loader.onload=()=>{
    if(vp.contains(im)){
      im.src=fullSrc;
      const hdB=tb.querySelector('[data-studio-hd="1"]');
      if(hdB){hdB.className='btn-primary';hdB.setAttribute('aria-pressed','true');hdB.textContent='✨ HD Ready';}
    }
  };
  loader.src=fullSrc;
}
function applyStudioTransform(){
  clampStudioPan();
  const zoomed=zoom>1.001;
  vp.classList.toggle('is-zoomed',zoomed);
  vp.setAttribute('data-mcp-zoom',zoom.toFixed(3));
  vp.setAttribute('data-mcp-pan-x',panX.toFixed(1));
  vp.setAttribute('data-mcp-pan-y',panY.toFixed(1));
  const im=vp.querySelector('img.single-img');
  if(im){
    if(zoomed){
      const {bw,bh,nw,nh}=computeStudioBaseBox(im);
      im.style.maxWidth='none';
      im.style.maxHeight='none';
      im.style.width=(bw*zoom).toFixed(1)+'px';
      im.style.height=(bh*zoom).toFixed(1)+'px';
      im.style.imageRendering=(nw>0&&(bw*zoom)/(nw/(window.devicePixelRatio||1))>2.2)?'crisp-edges':'auto';
      im.style.transform='translate('+panX.toFixed(1)+'px,'+panY.toFixed(1)+'px)';
    }else{
      im.style.maxWidth='';
      im.style.maxHeight='';
      im.style.width='';
      im.style.height='';
      im.style.imageRendering='auto';
      im.style.transform='';
    }
    const metaEl=document.getElementById('item-meta');
    if(metaEl&&im.naturalWidth>0){
      metaEl.textContent=(idx+1)+' / '+ITEMS.length+' • '+im.naturalWidth+'×'+im.naturalHeight+'px Lossless HD • '+zoom.toFixed(1)+'× (2-Finger Swipe to Pan)';
    }
  }
  const abTx=zoomed?'translate('+panX.toFixed(1)+'px,'+panY.toFixed(1)+'px) scale('+zoom.toFixed(4)+')':'';
  vp.querySelectorAll('.ab-stage img').forEach(el=>{el.style.transform=abTx;});
  if(zoom>1.05)maybeUpgradeStudioHd();
  tb.querySelectorAll('[data-zoom-val]').forEach(b=>{
    const zv=Number(b.getAttribute('data-zoom-val')||1);
    const on=Math.abs(zoom-zv)<0.08;
    b.className=on?'btn-primary':'btn-secondary';
    b.setAttribute('aria-pressed',on?'true':'false');
  });
}
function setZoom(z,focalX,focalY){
  const prev=zoom;
  const nextZ=Math.max(1,Math.min(12,Number(z)||1));
  if(nextZ<=1.001){zoom=1;panX=0;panY=0;applyStudioTransform();return;}
  if(typeof focalX==='number'&&typeof focalY==='number'){
    const r=vp.getBoundingClientRect();
    const cx=r.left+r.width*0.5,cy=r.top+r.height*0.5;
    const ratio=nextZ/Math.max(1,prev);
    panX=panX*ratio+(focalX-cx)*(1-ratio);
    panY=panY*ratio+(focalY-cy)*(1-ratio);
  }else if(prev>1.001){
    const ratio=nextZ/prev;
    panX*=ratio;panY*=ratio;
  }
  zoom=nextZ;
  applyStudioTransform();
}
function setSplit(p){splitPct=Math.max(2,Math.min(98,Number(p)||50));const st=vp.querySelector('.ab-stage');if(st)st.style.setProperty('--split',splitPct.toFixed(1)+'%');}
function stepItem(d){if(!ITEMS.length)return;idx=(idx+d+ITEMS.length)%ITEMS.length;renderActive();}
function selectItem(i){idx=i;renderActive();}
let activeGestureAbort=null;
function bindTwoFingerPanZoom(targetEl,opts={}){
  if(activeGestureAbort){try{activeGestureAbort.abort();}catch{}}
  const gAbort=new AbortController();
  activeGestureAbort=gAbort;
  const sig={signal:gAbort.signal};
  const act={passive:false,signal:gAbort.signal};
  const allowOneFingerPan=opts.allowOneFingerPan!==false;
  let dragging=false,sx=0,sy=0,lastTap=0,touchActive=false,tMx=0,tMy=0,tDist=0;
  const ptrs=new Map();
  let pMx=0,pMy=0,pDist=0;
  const applyTwoFingerStep=(mx,my,dist,prevMx,prevMy,prevDist)=>{
    const r=vp.getBoundingClientRect();
    const cx=r.left+r.width*0.5,cy=r.top+r.height*0.5;
    const dmx=mx-prevMx,dmy=my-prevMy;
    const rawRatio=(prevDist>8&&dist>8)?(dist/prevDist):1;
    const nextZ=Math.max(1,Math.min(8,zoom*rawRatio));
    const zRatio=nextZ/Math.max(1,zoom);
    panX=(panX+dmx)*zRatio+(mx-cx)*(1-zRatio);
    panY=(panY+dmy)*zRatio+(my-cy)*(1-zRatio);
    zoom=nextZ;
    applyStudioTransform();
  };
  targetEl.addEventListener('touchstart',ev=>{
    if(studioAnnotMode)return;
    if(ev.touches.length>=2){
      touchActive=true;dragging=false;
      ev.preventDefault();
      const t0=ev.touches[0],t1=ev.touches[1];
      tMx=(t0.clientX+t1.clientX)*0.5;tMy=(t0.clientY+t1.clientY)*0.5;
      tDist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
    }else if(ev.touches.length===1&&allowOneFingerPan){
      touchActive=true;
      const t0=ev.touches[0];
      const now=Date.now();
      if(now-lastTap<280){ev.preventDefault();setZoom(zoom>1.2?1:2.5,t0.clientX,t0.clientY);lastTap=0;return;}
      lastTap=now;
      if(zoom>1.001){dragging=true;sx=t0.clientX-panX;sy=t0.clientY-panY;}
    }
  },act);
  targetEl.addEventListener('touchmove',ev=>{
    if(studioAnnotMode)return;
    if(ev.touches.length>=2){
      ev.preventDefault();
      const t0=ev.touches[0],t1=ev.touches[1];
      const mx=(t0.clientX+t1.clientX)*0.5,my=(t0.clientY+t1.clientY)*0.5;
      const dist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
      applyTwoFingerStep(mx,my,dist,tMx,tMy,tDist);
      tMx=mx;tMy=my;tDist=dist;
    }else if(ev.touches.length===1&&allowOneFingerPan&&dragging&&zoom>1.001){
      ev.preventDefault();
      panX=ev.touches[0].clientX-sx;panY=ev.touches[0].clientY-sy;
      applyStudioTransform();
    }
  },act);
  const endTouch=ev=>{
    if(ev.touches.length>=2){
      const t0=ev.touches[0],t1=ev.touches[1];
      tMx=(t0.clientX+t1.clientX)*0.5;tMy=(t0.clientY+t1.clientY)*0.5;
      tDist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
    }else if(ev.touches.length===1){
      tDist=0;
      if(allowOneFingerPan&&zoom>1.001){dragging=true;sx=ev.touches[0].clientX-panX;sy=ev.touches[0].clientY-panY;}
    }else{
      dragging=false;tDist=0;
      setTimeout(()=>{touchActive=false;},60);
    }
  };
  targetEl.addEventListener('touchend',endTouch,sig);
  targetEl.addEventListener('touchcancel',endTouch,sig);
  targetEl.addEventListener('pointerdown',ev=>{
    if(studioAnnotMode||(touchActive&&ev.pointerType==='touch'))return;
    ptrs.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(ptrs.size>=2){
      dragging=false;
      const arr=[...ptrs.values()];
      pMx=(arr[0].x+arr[1].x)*0.5;pMy=(arr[0].y+arr[1].y)*0.5;
      pDist=Math.hypot(arr[1].x-arr[0].x,arr[1].y-arr[0].y);
    }else if(allowOneFingerPan&&zoom>1.001){
      dragging=true;vp.classList.add('is-dragging');
      try{targetEl.setPointerCapture?.(ev.pointerId);}catch{}
      sx=ev.clientX-panX;sy=ev.clientY-panY;
    }
  },sig);
  targetEl.addEventListener('pointermove',ev=>{
    if(studioAnnotMode||(touchActive&&ev.pointerType==='touch'))return;
    if(ptrs.has(ev.pointerId))ptrs.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});
    if(ptrs.size>=2){
      const arr=[...ptrs.values()];
      const mx=(arr[0].x+arr[1].x)*0.5,my=(arr[0].y+arr[1].y)*0.5;
      const dist=Math.hypot(arr[1].x-arr[0].x,arr[1].y-arr[0].y);
      applyTwoFingerStep(mx,my,dist,pMx,pMy,pDist);
      pMx=mx;pMy=my;pDist=dist;
    }else if(allowOneFingerPan&&dragging&&zoom>1.001){
      panX=ev.clientX-sx;panY=ev.clientY-sy;
      applyStudioTransform();
    }
  },sig);
  const endPtr=ev=>{
    ptrs.delete(ev.pointerId);
    if(ptrs.size>=2){
      const arr=[...ptrs.values()];
      pMx=(arr[0].x+arr[1].x)*0.5;pMy=(arr[0].y+arr[1].y)*0.5;
      pDist=Math.hypot(arr[1].x-arr[0].x,arr[1].y-arr[0].y);
    }else if(ptrs.size===1){
      pDist=0;
      const rem=[...ptrs.values()][0];
      if(allowOneFingerPan&&zoom>1.001){dragging=true;sx=rem.x-panX;sy=rem.y-panY;}
    }else{
      dragging=false;pDist=0;vp.classList.remove('is-dragging');
    }
  };
  targetEl.addEventListener('pointerup',endPtr,sig);
  targetEl.addEventListener('pointercancel',endPtr,sig);
  targetEl.addEventListener('wheel',ev=>{
    if(studioAnnotMode)return;
    const mult=ev.deltaMode===1?16:(ev.deltaMode===2?100:1);
    const dx=ev.deltaX*mult,dy=ev.deltaY*mult;
    if(ev.ctrlKey||ev.metaKey){
      ev.preventDefault();
      setZoom(zoom*Math.exp(-dy*0.0045),ev.clientX,ev.clientY);
    }else if(zoom>1.001){
      ev.preventDefault();
      panX-=dx;panY-=dy;
      applyStudioTransform();
    }
  },act);
}
function renderRail(){
  rail.replaceChildren();
  ITEMS.forEach((it,i)=>{
    const b=document.createElement('button');
    b.type='button';
    b.className='thumb'+(i===idx?' active':'');
    b.onclick=()=>selectItem(i);
    if(it.thumbUrl){const im=document.createElement('img');im.loading='lazy';im.decoding='async';im.src=it.thumbUrl;im.alt=it.label;b.appendChild(im);}
    const sp=document.createElement('span');
    sp.textContent=(it.kind==='compare'?'A/B: ':'')+it.label;
    b.appendChild(sp);
    rail.appendChild(b);
  });
}
function renderActive(){
  if(!ITEMS.length){
    vp.replaceChildren();
    const empty=document.createElement('div');
    empty.style.cssText='padding:28px;text-align:center;color:#cbd5e1;font-size:14px;max-width:460px;line-height:1.6;';
    empty.textContent='No reviewable images, videos, documents, or 3D models in this workspace yet. Generate or add files and refresh.';
    vp.appendChild(empty);
    return;
  }
  const it=ITEMS[idx];if(!it)return;
  if(activeGestureAbort){try{activeGestureAbort.abort();}catch{}activeGestureAbort=null;}
  if(activeThreeHandle){try{activeThreeHandle.dispose();}catch{}activeThreeHandle=null;}
  zoom=1;panX=0;panY=0;
  vp.classList.remove('is-zoomed','is-dragging');
  document.getElementById('item-title').textContent=it.label;
  document.getElementById('item-meta').textContent=(idx+1)+' / '+ITEMS.length+' • '+(it.kind==='compare'?'Drag slider to compare Before vs After':(it.kind==='model'?'Three.js Modeling Studio • Orbit / Two-Finger Pan / Tap-to-Pin':(it.kind==='video'?'Streaming Range Video':(it.kind==='document'?'Text & Document Reviewer • Tap any line to annotate & send to Gemini':(it.kind==='pdf'?'PDF Document Reviewer • Read inline & add page/section notes':(it.kind==='audio'?'Audacity Top Selector Bar • Enlarge Area & Queue Edit Request':'Tap 1x / 2x / 4x to inspect details'))))));
  const dl=document.getElementById('dl-btn');
  dl.href=it.downloadUrl||it.url||'#';
  vp.replaceChildren();tb.replaceChildren();if(subTb)subTb.replaceChildren();if(pinBanner){pinBanner.replaceChildren();pinBanner.style.display='none';}
  if(it.kind==='pdf'){
    const wrap=document.createElement('div');
    wrap.style.cssText='width:100%;height:100%;display:flex;flex-direction:column;background:#0b1324;';
    const ifr=document.createElement('iframe');
    ifr.src=(it.url||'')+'#view=FitH';
    ifr.style.cssText='width:100%;flex:1;border:0;background:#1e293b;';
    wrap.appendChild(ifr);
    vp.appendChild(wrap);
    const addNoteBtn=document.createElement('button');
    addNoteBtn.type='button';addNoteBtn.className='btn-primary';addNoteBtn.textContent='+ Add PDF Page / Section Comment';
    addNoteBtn.onclick=()=>{
      const pg=prompt('Page number (optional, e.g. 1):','1');
      const cm=prompt('Review comment for Gemini:');
      if(cm===null)return;
      const anns=getActiveAnns();
      anns.push({index:anns.length+1,shape:'page',page:Number(pg)||undefined,viewLabel:pg?('Page '+pg):'PDF',comment:cm.trim()});
      renderStudioAnnotations(true);
    };
    const openTabA=document.createElement('a');
    openTabA.className='btn-secondary';openTabA.href=it.url||'#';openTabA.target='_blank';openTabA.rel='noopener';openTabA.textContent='↗ Open Full PDF';
    tb.append(addNoteBtn,openTabA);
    renderRail();renderCardsList();renderStudioAnnotations(false);
    return;
  }
  if(it.kind==='document'){
    const docStage=document.createElement('div');
    docStage.style.cssText='width:100%;height:100%;overflow:auto;padding:16px 18px;background:#0b1324;color:#f1f5f9;text-align:left;font-size:14px;line-height:1.6;';
    docStage.textContent='Loading document…';
    vp.appendChild(docStage);
    let docFontPx=14;
    let docMode=(/\\.(md|markdown|csv|tsv)$/i.test(it.label||it.path||''))?'rendered':'lines';
    let rawDocText='';
    let rangeStartLine=null;
    const btCh=String.fromCharCode(96);
    const fenceStr=btCh+btCh+btCh;
    const codeSpanRe=new RegExp(btCh+'([^'+btCh+']+)'+btCh,'g');
    const esc=s=>String(s||'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
    const fmtInline=s=>esc(s).replace(codeSpanRe,'<code style="background:#1e293b;padding:2px 6px;border-radius:5px;color:#7dd3fc;">$1</code>').replace(/\\*\\*([^*]+)\\*\\*/g,'<strong>$1</strong>');

    const renderDocView=()=>{
      docStage.style.fontSize=docFontPx+'px';
      docStage.replaceChildren();
      const lines=rawDocText.replace(/\\r\\n/g,'\\n').split('\\n');
      const anns=getActiveAnns();
      const markedLines=new Set();
      anns.forEach(a=>{if(a.lineStart){const e=a.lineEnd||a.lineStart;for(let k=a.lineStart;k<=e;k++)markedLines.add(k);}});

      if(docMode==='rendered'&&/\\.(csv|tsv)$/i.test(it.label||it.path||'')){
        const sep=/\\.tsv$/i.test(it.label||it.path||'')?'\\t':',';
        const tbl=document.createElement('table');
        tbl.style.cssText='width:100%;border-collapse:collapse;font-size:13px;';
        lines.filter(Boolean).slice(0,250).forEach((ln,ri)=>{
          const tr=document.createElement('tr');
          ln.split(sep).forEach(cell=>{
            const el=document.createElement(ri===0?'th':'td');
            el.textContent=cell.replace(/^"|"$/g,'');
            el.style.cssText='padding:7px 10px;border:1px solid #334155;'+(ri===0?'background:#162238;color:#7dd3fc;position:sticky;top:0;':'');
            tr.appendChild(el);
          });
          tbl.appendChild(tr);
        });
        docStage.appendChild(tbl);
        return;
      }

      if(docMode==='rendered'&&/\\.(md|markdown)$/i.test(it.label||it.path||'')){
        const box=document.createElement('div');
        box.style.cssText='max-width:860px;margin:0 auto;display:flex;flex-direction:column;gap:8px;';
        let inCode=false,codeAcc=[];
        lines.forEach((ln,li)=>{
          const lNum=li+1;
          if(ln.trim().startsWith(fenceStr)){
            if(inCode){
              const pre=document.createElement('pre');
              pre.style.cssText='background:#111c30;border:1px solid #334155;border-radius:10px;padding:12px;overflow-x:auto;margin:4px 0;font-family:Consolas,monospace;font-size:12.5px;';
              pre.textContent=codeAcc.join('\\n');
              box.appendChild(pre);
              codeAcc=[];inCode=false;
            }else{inCode=true;}
            return;
          }
          if(inCode){codeAcc.push(ln);return;}
          const row=document.createElement('div');
          row.style.cssText='padding:3px 8px;border-radius:6px;cursor:pointer;'+(markedLines.has(lNum)?'background:rgba(37,99,235,0.28);border-left:3px solid #60a5fa;':'');
          row.title='Tap paragraph (Line '+lNum+') to add review comment';
          if(/^#{1,3}\\s+/.test(ln)){
            const lvl=(ln.match(/^#+/)[0]).length;
            row.style.fontWeight='800';
            row.style.fontSize=(lvl===1?docFontPx+6:(lvl===2?docFontPx+3:docFontPx+1))+'px';
            row.style.color='#f8fafc';
            row.style.marginTop='8px';
            row.innerHTML=fmtInline(ln.replace(/^#+\\s+/,''));
          }else if(/^[-*]\\s+/.test(ln)){
            row.innerHTML='• '+fmtInline(ln.replace(/^[-*]\\s+/,''));
          }else if(!ln.trim()){
            row.style.height='6px';
          }else{
            row.innerHTML=fmtInline(ln);
          }
          row.onclick=()=>{
            const cm=prompt('Review comment for Line '+lNum+' ("'+ln.trim().slice(0,70)+'"):');
            if(cm===null)return;
            anns.push({index:anns.length+1,shape:'linerange',lineStart:lNum,lineEnd:lNum,excerpt:ln.slice(0,300),comment:cm.trim()});
            renderDocView();renderStudioAnnotations(true);
          };
          box.appendChild(row);
        });
        docStage.appendChild(box);
        return;
      }

      const list=document.createElement('div');
      list.style.cssText='font-family:ui-monospace,SFMono-Regular,Consolas,monospace;display:flex;flex-direction:column;';
      lines.slice(0,2500).forEach((ln,li)=>{
        const lNum=li+1;
        const isSel=rangeStartLine===lNum||markedLines.has(lNum);
        const r=document.createElement('div');
        r.style.cssText='display:flex;gap:12px;padding:2px 8px;border-radius:4px;cursor:pointer;white-space:pre-wrap;word-break:break-word;'+(isSel?'background:rgba(37,99,235,0.32);':'');
        const num=document.createElement('span');
        num.style.cssText='color:#64748b;min-width:40px;text-align:right;user-select:none;flex-shrink:0;';
        num.textContent=String(lNum);
        const txt=document.createElement('span');
        txt.style.cssText='flex:1;color:#e2e8f0;';
        txt.textContent=ln||' ';
        r.append(num,txt);
        r.onclick=()=>{
          if(rangeStartLine===null){
            rangeStartLine=lNum;
            renderDocView();
          }else{
            const sL=Math.min(rangeStartLine,lNum),eL=Math.max(rangeStartLine,lNum);
            rangeStartLine=null;
            const excerpt=lines.slice(sL-1,Math.min(eL,sL+7)).join('\\n');
            const cm=prompt('Comment for Line'+(sL===eL?' '+sL:'s '+sL+'-'+eL)+':');
            if(cm!==null){
              anns.push({index:anns.length+1,shape:'linerange',lineStart:sL,lineEnd:eL,excerpt,comment:cm.trim()});
            }
            renderDocView();renderStudioAnnotations(true);
          }
        };
        list.appendChild(r);
      });
      docStage.appendChild(list);
    };

    const modeBtn=document.createElement('button');
    modeBtn.type='button';modeBtn.className='btn-primary';
    modeBtn.textContent=docMode==='rendered'?'<> Line-Numbered Source':'📖 Rendered View';
    modeBtn.onclick=()=>{docMode=docMode==='rendered'?'lines':'rendered';modeBtn.textContent=docMode==='rendered'?'<> Line-Numbered Source':'📖 Rendered View';renderDocView();};
    const decBtn=document.createElement('button');decBtn.type='button';decBtn.className='btn-secondary';decBtn.textContent='A-';
    decBtn.onclick=()=>{docFontPx=Math.max(11,docFontPx-2);renderDocView();};
    const incBtn=document.createElement('button');incBtn.type='button';incBtn.className='btn-secondary';incBtn.textContent='A+';
    incBtn.onclick=()=>{docFontPx=Math.min(24,docFontPx+2);renderDocView();};
    const noteBtn=document.createElement('button');noteBtn.type='button';noteBtn.className='btn-secondary';noteBtn.textContent='+ Overall Doc Note';
    noteBtn.onclick=()=>{
      const cm=prompt('Overall document review note for Gemini:');
      if(cm===null)return;
      const anns=getActiveAnns();
      anns.push({index:anns.length+1,shape:'docnote',viewLabel:'Overall',comment:cm.trim()});
      renderStudioAnnotations(true);
    };
    tb.append(modeBtn,decBtn,incBtn,noteBtn);

    fetch(it.url,{credentials:'omit'}).then(r=>r.text()).then(t=>{
      if(ITEMS[idx]!==it)return;
      rawDocText=t.slice(0,350000);
      renderDocView();
    }).catch(e=>{docStage.textContent='Failed to load document: '+(e&&e.message||e);});

    renderRail();renderCardsList();renderStudioAnnotations(false);
    return;
  }
  if(it.kind==='model'){
    const cv=document.createElement('canvas');cv.style.cssText='width:100%;height:100%;display:block;';
    const hud=document.createElement('div');hud.className='model-hud';hud.textContent='Loading Three.js Studio…';
    vp.append(cv,hud);
    ensureThreeStudioLoaded().then(()=>{
      if(ITEMS[idx]!==it||!vp.contains(cv))return;
      if(window.MCPThreeStudio&&typeof window.MCPThreeStudio.mountThreeModelingStudio==='function'){
        window.MCPThreeStudio.mountThreeModelingStudio({stageEl:vp,canvas:cv,hudEl:hud,toolbarEl:tb,subToolbarEl:subTb,pinBannerEl:pinBanner,source:it.url,fileName:it.label||'model.glb'}).then(h=>{activeThreeHandle=h;}).catch(err=>{hud.textContent='3D Load Error: '+(err&&err.message||err);});
      }else{
        hud.textContent='Three.js bundle unavailable';
      }
    }).catch(err=>{hud.textContent='3D Load Error: '+(err&&err.message||err);});
    renderRail();
    renderCardsList();
    mountStudioAnnotatorOverlay();
    return;
  }
  if(it.kind==='threejs'){
    const ifr=document.createElement('iframe');
    ifr.src=it.url;
    ifr.setAttribute('sandbox','allow-scripts allow-same-origin');
    ifr.style.cssText='width:100%;height:100%;border:0;background:#070b12;';
    vp.appendChild(ifr);
    renderRail();
    renderCardsList();
    mountStudioAnnotatorOverlay();
    return;
  }
  if(it.kind==='compare'){
    const st=document.createElement('div');st.className='ab-stage';st.style.setProperty('--split',splitPct+'%');
    const useFastCmp=(isMobileViewport||isRemoteTunnelHost)&&it.beforePreviewUrl&&it.afterPreviewUrl;
    const afterIm=document.createElement('img');afterIm.className='ab-after';afterIm.src=useFastCmp?it.afterPreviewUrl:it.afterUrl;afterIm.alt='After';
    const beforeClip=document.createElement('div');beforeClip.className='ab-before-clip';
    const beforeIm=document.createElement('img');beforeIm.className='ab-before';beforeIm.src=useFastCmp?it.beforePreviewUrl:it.beforeUrl;beforeIm.alt='Before';
    beforeClip.appendChild(beforeIm);
    const line=document.createElement('div');line.className='ab-line';
    const knob=document.createElement('div');knob.className='ab-knob';knob.textContent='⇄';
    const bLeft=document.createElement('div');bLeft.className='ab-badge left';bLeft.textContent='BEFORE • '+it.beforeLabel;
    const bRight=document.createElement('div');bRight.className='ab-badge right';bRight.textContent='AFTER • '+it.afterLabel;
    st.append(afterIm,beforeClip,line,knob,bLeft,bRight);
    let dragging=false,activeSplitPointers=new Set();
    const upd=ev=>{const r=st.getBoundingClientRect();if(r.width>0)setSplit(((ev.clientX-r.left)/r.width)*100);};
    st.addEventListener('pointerdown',ev=>{activeSplitPointers.add(ev.pointerId);if(activeSplitPointers.size>=2){dragging=false;return;}dragging=true;st.setPointerCapture?.(ev.pointerId);upd(ev);});
    st.addEventListener('pointermove',ev=>{if(dragging&&activeSplitPointers.size===1)upd(ev);});
    const endSplit=ev=>{activeSplitPointers.delete(ev.pointerId);if(activeSplitPointers.size===0)dragging=false;};
    st.addEventListener('pointerup',endSplit);
    st.addEventListener('pointercancel',endSplit);
    vp.appendChild(st);
    bindTwoFingerPanZoom(st,{allowOneFingerPan:false});
    [['Before 100%',98],['Split 50%',50],['After 100%',2]].forEach(([lbl,val])=>{
      const btn=document.createElement('button');btn.type='button';btn.className=val===50?'btn-primary':'btn-secondary';btn.textContent=lbl;btn.onclick=()=>setSplit(val);tb.appendChild(btn);
    });
    [[1,'1x'],[2,'2x'],[4,'4x']].forEach(([z,lbl])=>{
      const btn=document.createElement('button');btn.type='button';btn.className=z===1?'btn-primary':'btn-secondary';btn.setAttribute('data-zoom-val',String(z));btn.textContent=lbl;btn.onclick=()=>setZoom(z);tb.appendChild(btn);
    });
    const hdBtn=document.createElement('button');hdBtn.type='button';hdBtn.className=useFastCmp?'btn-secondary':'btn-primary';hdBtn.setAttribute('data-studio-hd','1');hdBtn.textContent=useFastCmp?'✨ Load Lossless HD':'✨ HD Ready';hdBtn.onclick=()=>maybeUpgradeStudioHd();tb.appendChild(hdBtn);
  }else if(it.kind==='audio'){
    const audStage=document.createElement('div');audStage.style.cssText='width:min(960px,96%);padding:12px;display:flex;flex-direction:column;gap:8px;background:#0b1324;border:1px solid #334155;border-radius:10px;margin:auto;';
    const audEl=document.createElement('audio');audEl.crossOrigin='anonymous';audEl.controls=true;audEl.preload='auto';audEl.src=it.url;audEl.style.cssText='width:100%;height:38px;';
    const waveHost=document.createElement('div');waveHost.style.cssText='display:flex;flex-direction:column;gap:4px;';
    const drwHost=document.createElement('div');drwHost.style.cssText='display:flex;flex-direction:column;gap:8px;padding-top:6px;border-top:1px solid #334155;';
    audStage.append(audEl,waveHost,drwHost);vp.appendChild(audStage);
    ensureAudacityStudioLoaded().then(()=>{
      if(ITEMS[idx]!==it||!vp.contains(audStage))return;
      if(window.MCPAudacityEditWidget&&typeof window.MCPAudacityEditWidget.mountAudacityAudioWorkbench==='function'){
        window.MCPAudacityEditWidget.mountAudacityAudioWorkbench({
          stageHost:waveHost,drawerHost:drwHost,audioEl:audEl,fileName:it.label||'audio.wav',
          onSubmit:async(req)=>{
            const r=await fetch('/autopilot/annotate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileBaseName:it.label||'audio',sourcePath:it.path||it.label||'',mediaKind:'audio',workspace:WS_NAME,studioSig:STUDIO_SIG,durationSec:req.durationSec,saveMarkdown:true,imageBase64:req.imageBase64,overallComment:req.overallComment,annotations:req.annotations,nudgeCloud:Boolean(req.sendToGemini)})});
            const d=await r.json();if(!r.ok||!d.ok)throw new Error((d&&d.error)||('HTTP '+r.status));
            req.setStatus(req.sendToGemini?('✓ Saved '+d.markdownPath+' & queued to Gemini Cloud Agent'):('✓ Saved '+d.markdownPath));
          }
        });
      }
    }).catch(()=>{});
  }else if(it.kind==='video'){
    const v=document.createElement('video');const vSrc=it.url||'';v.crossOrigin='anonymous';v.src=vSrc&&!vSrc.includes('#')?(vSrc+'#t=0.001'):vSrc;v.controls=true;v.playsInline=true;v.preload='metadata';
    v.onerror=()=>{if(v.crossOrigin){v.removeAttribute('crossorigin');v.src=vSrc;v.load();}};
    vp.appendChild(v);
    const spdBtns=[];
    [0.5,1,1.5,2].forEach(rate=>{
      const b=document.createElement('button');b.type='button';b.className=rate===1?'btn-primary':'btn-secondary';b.textContent=rate+'x';
      b.onclick=()=>{v.playbackRate=rate;spdBtns.forEach(x=>{x.el.className=x.r===rate?'btn-primary':'btn-secondary';});};
      spdBtns.push({el:b,r:rate});tb.appendChild(b);
    });
    const loopBtn=document.createElement('button');loopBtn.type='button';loopBtn.className='btn-secondary';loopBtn.setAttribute('aria-pressed','false');loopBtn.textContent='↻ Loop';
    loopBtn.onclick=()=>{v.loop=!v.loop;loopBtn.className=v.loop?'btn-primary':'btn-secondary';loopBtn.setAttribute('aria-pressed',v.loop?'true':'false');};
    tb.appendChild(loopBtn);
  }else if(/\\.gif(?:\\?|$)/i.test(String(it.url||it.fullUrl||it.path||it.label||''))&&typeof ImageDecoder!=='undefined'){
    const imFallback=document.createElement('img');imFallback.className='single-img';imFallback.src=it.fullUrl||it.url;imFallback.alt=it.label;
    vp.appendChild(imFallback);
    const scrubBar=document.createElement('div');scrubBar.className='gif-scrub-bar';
    const scrub=document.createElement('input');scrub.type='range';scrub.min='0';scrub.max='0';scrub.value='0';scrub.setAttribute('aria-label','GIF frame scrubber');
    const hud=document.createElement('span');hud.className='gif-hud';hud.textContent='Decoding GIF frames…';
    scrubBar.append(scrub,hud);
    tb.parentNode.insertBefore(scrubBar,tb);
    let gifStop=false;
    const prevCleanup=window.__mcpGifCleanup;if(typeof prevCleanup==='function'){try{prevCleanup();}catch{}}
    window.__mcpGifCleanup=()=>{gifStop=true;scrubBar.remove();};
    (async()=>{
      try{
        const resp=await fetch(it.fullUrl||it.url,{mode:'cors',credentials:'omit'});
        if(!resp.ok||gifStop)return;
        const bytes=new Uint8Array(await resp.arrayBuffer());
        const dec=new ImageDecoder({data:bytes,type:'image/gif'});
        await dec.tracks.ready;
        const fCount=dec.tracks.selectedTrack?dec.tracks.selectedTrack.frameCount:1;
        if(fCount<=1||gifStop){try{dec.close();}catch{}scrubBar.remove();return;}
        const lim=Math.min(fCount,240),frames=[];let cum=0,cw=0,ch=0;
        for(let fi=0;fi<lim;fi++){
          const r=await dec.decode({frameIndex:fi});const vf=r.image;
          const dMs=Math.max(16,Math.round((vf.duration||100000)/1000));
          if(!cw){cw=vf.displayWidth||vf.codedWidth||640;ch=vf.displayHeight||vf.codedHeight||480;}
          const bmp=await createImageBitmap(vf);vf.close();
          frames.push({bmp,delayMs:dMs,cumMs:cum});cum+=dMs;
        }
        try{dec.close();}catch{}
        if(gifStop){frames.forEach(f=>{try{f.bmp.close();}catch{}});return;}
        const srcFps=Number((frames.length/(Math.max(16,cum)/1000)).toFixed(1));
        const cv=document.createElement('canvas');cv.className='gif-stage-canvas';cv.width=cw;cv.height=ch;
        const gctx=cv.getContext('2d');
        imFallback.style.display='none';vp.appendChild(cv);
        scrub.max=String(frames.length-1);
        let cur=0,playing=true,spd=1,pp=false,dir=1,onion=false,lastT=0,acc=0;
        const draw=(fi)=>{
          cur=((fi%frames.length)+frames.length)%frames.length;
          gctx.clearRect(0,0,cw,ch);
          if(onion&&frames.length>1){const pv=(cur-1+frames.length)%frames.length;gctx.save();gctx.globalAlpha=0.28;gctx.drawImage(frames[pv].bmp,0,0,cw,ch);gctx.restore();}
          gctx.drawImage(frames[cur].bmp,0,0,cw,ch);
          scrub.value=String(cur);
          hud.textContent='Frame '+(cur+1)+' / '+frames.length+' · '+spd+'× · '+(srcFps*spd).toFixed(1)+' FPS (src '+srcFps+') · '+frames[cur].delayMs+'ms';
        };
        const mkB=(txt,prim,fn)=>{const b=document.createElement('button');b.type='button';b.className=prim?'btn-primary':'btn-secondary';b.textContent=txt;b.onclick=()=>fn(b);return b;};
        const playB=mkB('⏸ Pause',true,()=>{playing=!playing;playB.textContent=playing?'⏸ Pause':'▶ Play';playB.className=playing?'btn-primary':'btn-secondary';lastT=0;});
        const prevB=mkB('⏮ -1f',false,()=>{playing=false;playB.textContent='▶ Play';playB.className='btn-secondary';draw(cur-1);});
        const nextB=mkB('+1f ⏭',false,()=>{playing=false;playB.textContent='▶ Play';playB.className='btn-secondary';draw(cur+1);});
        tb.append(playB,prevB,nextB);
        const spBtns=[];
        [0.1,0.25,0.5,1,1.5,2].forEach(s=>{
          const b=mkB(s+'×',s===1,()=>{spd=s;spBtns.forEach(x=>{x.el.className=x.v===spd?'btn-primary':'btn-secondary';});draw(cur);});
          spBtns.push({el:b,v:s});tb.appendChild(b);
        });
        const ppB=mkB('🔁 Loop',false,()=>{pp=!pp;dir=1;ppB.textContent=pp?'↔ Ping-Pong':'🔁 Loop';ppB.className=pp?'btn-primary':'btn-secondary';});
        const onB=mkB('👻 Onion',false,()=>{onion=!onion;onB.className=onion?'btn-primary':'btn-secondary';draw(cur);});
        tb.append(ppB,onB);
        scrub.oninput=()=>{playing=false;playB.textContent='▶ Play';playB.className='btn-secondary';draw(Number(scrub.value)||0);};
        window.__mcpActiveGif={canvas:cv,pause:()=>{playing=false;playB.textContent='▶ Play';playB.className='btn-secondary';},getInfo:()=>({frameIndex:cur,frameCount:frames.length,t:Number(((frames[cur]?.cumMs||0)/1000).toFixed(2)),speed:spd})};
        window.__mcpGifCleanup=()=>{gifStop=true;scrubBar.remove();window.__mcpActiveGif=null;frames.forEach(f=>{try{f.bmp.close();}catch{}});};
        draw(0);applyStudioTransform();bindTwoFingerPanZoom(vp,{allowOneFingerPan:true});
        const step=(ts)=>{
          if(gifStop||!cv.isConnected){frames.forEach(f=>{try{f.bmp.close();}catch{}});return;}
          if(playing){if(!lastT)lastT=ts;const dt=Math.min(250,Math.max(0,ts-lastT));lastT=ts;acc+=dt*spd;const cd=frames[cur]?.delayMs||80;if(acc>=cd){acc%=cd;let nx=cur+dir;if(pp){if(nx>=frames.length){dir=-1;nx=Math.max(0,frames.length-2);}else if(nx<0){dir=1;nx=Math.min(frames.length-1,1);}}else{nx=(nx+frames.length)%frames.length;}draw(nx);}}else{lastT=0;}
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }catch{scrubBar.remove();}
    })();
  }else{
    if(typeof window.__mcpGifCleanup==='function'){try{window.__mcpGifCleanup();}catch{}window.__mcpGifCleanup=null;}
    const im=document.createElement('img');im.className='single-img';im.decoding='async';
    const useFastPreview=(isMobileViewport||isRemoteTunnelHost)&&Boolean(it.previewUrl);
    const hdTargetSrc=it.hqUrl||it.fullUrl||it.url;
    const primarySrc=useFastPreview?it.previewUrl:hdTargetSrc;
    const fallbacks=[hdTargetSrc,it.url,it.fullUrl,it.thumbUrl].filter(u=>u&&u!==primarySrc);
    let fbIdx=0,upgradedBg=false;
    im.src=primarySrc;
    if(primarySrc===it.fullUrl)im.setAttribute('data-mcp-hd','1');
    im.alt=it.label;
    im.onload=()=>{
      applyStudioTransform();
      if(useFastPreview&&!upgradedBg&&hdTargetSrc&&hdTargetSrc!==primarySrc){
        upgradedBg=true;
        const bgLoader=new Image();
        bgLoader.onload=()=>{
          if(vp.contains(im)){
            im.src=hdTargetSrc;
            if(hdTargetSrc===it.fullUrl)im.setAttribute('data-mcp-hd','1');
            const hdB=tb.querySelector('[data-studio-hd="1"]');
            if(hdB){hdB.className='btn-primary';hdB.setAttribute('aria-pressed','true');hdB.textContent='✨ HD Ready';}
          }
        };
        bgLoader.src=hdTargetSrc;
      }
    };
    im.onerror=()=>{if(fbIdx<fallbacks.length){im.src=fallbacks[fbIdx++];}};
    im.ondblclick=ev=>setZoom(zoom>1.2?1:2.5,ev.clientX,ev.clientY);
    vp.appendChild(im);
    applyStudioTransform();
    bindTwoFingerPanZoom(vp,{allowOneFingerPan:true});
    const hasPair=ITEMS.length>=2&&ITEMS.some((x,j)=>j!==idx&&x.kind==='image');
    [[1,'1x Fit'],[2,'2x Zoom'],[4,'4x Loupe'],[8,'8x Micro']].forEach(([z,lbl])=>{
      const btn=document.createElement('button');btn.type='button';btn.className=z===1?'btn-primary':'btn-secondary';btn.setAttribute('data-zoom-val',String(z));btn.setAttribute('aria-pressed',z===1?'true':'false');btn.textContent=lbl;btn.onclick=()=>setZoom(z);tb.appendChild(btn);
    });
    const pxBtn=document.createElement('button');pxBtn.type='button';pxBtn.className='btn-secondary';pxBtn.textContent='1:1 Pixel';
    pxBtn.onclick=()=>{const {bw,nw}=computeStudioBaseBox(im);const dpr=window.devicePixelRatio||1;const z1to1=nw>0?Math.max(1,Math.min(12,(nw/dpr)/Math.max(1,bw))):2;setZoom(z1to1);};
    tb.appendChild(pxBtn);
    const hdBtn=document.createElement('button');hdBtn.type='button';hdBtn.className=useFastPreview?'btn-secondary':'btn-primary';hdBtn.setAttribute('data-studio-hd','1');hdBtn.setAttribute('aria-pressed',useFastPreview?'false':'true');hdBtn.textContent=useFastPreview?'⚡ Upgrading HD…':'✨ HD Ready';hdBtn.onclick=()=>maybeUpgradeStudioHd();tb.appendChild(hdBtn);
    if(hasPair){
      const cmpBtn=document.createElement('button');cmpBtn.type='button';cmpBtn.className='btn-secondary';cmpBtn.textContent='Compare w/ Next';
      cmpBtn.onclick=()=>{
        const other=ITEMS.find((x,j)=>j!==idx&&x.kind==='image');
        if(!other)return;
        ITEMS.splice(idx+1,0,{kind:'compare',label:it.label+' vs '+other.label,beforeLabel:it.label,afterLabel:other.label,beforeUrl:it.url,afterUrl:other.url,beforeFullUrl:it.fullUrl,afterFullUrl:other.fullUrl,thumbUrl:other.thumbUrl,downloadUrl:other.downloadUrl});
        idx=idx+1;renderActive();
      };
      tb.appendChild(cmpBtn);
    }
  }
  renderRail();
  renderCardsList();
  mountStudioAnnotatorOverlay();
}

function getActiveAnns(){
  const it=ITEMS[idx];
  const k=cardKey(it,idx);
  if(!itemAnnotations[k])itemAnnotations[k]=[];
  return itemAnnotations[k];
}

function captureStudioStageFrame(){
  const it=ITEMS[idx];
  const outC=document.createElement('canvas');
  outC.width=1280;outC.height=720;
  const ctx=outC.getContext('2d');
  ctx.fillStyle='#070b12';ctx.fillRect(0,0,outC.width,outC.height);
  if(!it)return {dataUri:outC.toDataURL('image/png'),w:1280,h:720,t:null};
  if(it.kind==='model'&&activeThreeHandle&&activeThreeHandle.captureViewportSnapshot){
    const s=activeThreeHandle.captureViewportSnapshot();
    return {dataUri:s.dataUri,w:s.width||1280,h:s.height||720,t:null};
  }
  const safeExport=(c,lbl)=>{
    try{return c.toDataURL('image/png');}
    catch{
      const fb=document.createElement('canvas');fb.width=1280;fb.height=720;
      const fx=fb.getContext('2d');fx.fillStyle='#0b1324';fx.fillRect(0,0,1280,720);
      fx.strokeStyle='#3b82f6';fx.lineWidth=2;fx.strokeRect(24,24,1232,672);
      fx.fillStyle='#f8fafc';fx.font='700 22px system-ui,sans-serif';fx.fillText(String(lbl||'Studio Frame').slice(0,80),48,352);
      return fb.toDataURL('image/png');
    }
  };
  const gifCv=vp.querySelector('canvas.gif-stage-canvas');
  if(gifCv&&gifCv.width>0){
    if(window.__mcpActiveGif&&window.__mcpActiveGif.pause)window.__mcpActiveGif.pause();
    const gInfo=(window.__mcpActiveGif&&window.__mcpActiveGif.getInfo)?window.__mcpActiveGif.getInfo():{t:null};
    return {dataUri:safeExport(gifCv,(it.label||'GIF')),w:gifCv.width,h:gifCv.height,t:gInfo.t};
  }
  const vid=vp.querySelector('video');
  if(vid&&vid.videoWidth>0){
    outC.width=vid.videoWidth;outC.height=vid.videoHeight;
    try{ctx.drawImage(vid,0,0,outC.width,outC.height);}catch{}
    const tSec=Number((vid.currentTime||0).toFixed(2));
    return {dataUri:safeExport(outC,(it.label||'Video')+' @ '+tSec+'s'),w:outC.width,h:outC.height,t:tSec};
  }
  const im=vp.querySelector('img.single-img')||vp.querySelector('.ab-stage img');
  if(im&&im.naturalWidth>0){
    outC.width=Math.min(1600,im.naturalWidth);
    outC.height=Math.max(1,Math.round(im.naturalHeight*(outC.width/im.naturalWidth)));
    try{ctx.drawImage(im,0,0,outC.width,outC.height);}catch{}
    return {dataUri:safeExport(outC,it.label||'Image'),w:im.naturalWidth,h:im.naturalHeight,t:null};
  }
  const ifr=vp.querySelector('iframe');
  if(ifr&&ifr.contentDocument){
    const icv=ifr.contentDocument.querySelector('canvas');
    if(icv&&icv.width>0){
      outC.width=icv.width;outC.height=icv.height;
      try{ctx.drawImage(icv,0,0);}catch{}
      return {dataUri:outC.toDataURL('image/png'),w:outC.width,h:outC.height,t:null};
    }
  }
  return {dataUri:outC.toDataURL('image/png'),w:1280,h:720,t:null};
}

let svDraftPts=[],svCursorPt=null;
function toggleStudioAnnotate(force){
  studioAnnotMode=typeof force==='boolean'?force:!studioAnnotMode;
  if(!studioAnnotMode){svDraftPts=[];svCursorPt=null;}
  const btn=document.getElementById('annot-mode-btn');
  if(btn){
    btn.setAttribute('aria-pressed',studioAnnotMode?'true':'false');
    btn.className=studioAnnotMode?'btn-primary':'btn-secondary';
    btn.textContent=studioAnnotMode?'✓ Selecting Area (Connect Dots)':'✎ Select & Comment';
  }
  const vid=vp.querySelector('video');
  if(studioAnnotMode&&vid){try{vid.pause();}catch{}}
  mountStudioAnnotatorOverlay();
}

function commitStudioPolygon(pts,r,shapeKind){
  const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
  const minX=Math.max(0,Math.min(...xs)),maxX=Math.min(1,Math.max(...xs));
  const minY=Math.max(0,Math.min(...ys)),maxY=Math.min(1,Math.max(...ys));
  const nx=Number(minX.toFixed(4)),ny=Number(minY.toFixed(4));
  const nw=Number(Math.max(0.01,maxX-minX).toFixed(4)),nh=Number(Math.max(0.01,maxY-minY).toFixed(4));
  const snap=captureStudioStageFrame();
  const it=ITEMS[idx];
  const threeD=(it&&it.kind==='model'&&activeThreeHandle&&activeThreeHandle.raycastRegionRect)?activeThreeHandle.raycastRegionRect({x:nx,y:ny,w:nw,h:nh}):null;
  const normPoints=pts.map(p=>({x:Number(p.x.toFixed(4)),y:Number(p.y.toFixed(4))}));
  const pixelPoints=pts.map(p=>({x:Math.round(p.x*snap.w),y:Math.round(p.y*snap.h)}));
  const anns=getActiveAnns();
  anns.push({
    index:anns.length+1,
    comment:'',
    shape:shapeKind||'polygon',
    normPoints,
    pixelPoints,
    normRect:{x:nx,y:ny,w:nw,h:nh},
    pixelRect:{x:Math.round(nx*snap.w),y:Math.round(ny*snap.h),w:Math.max(1,Math.round(nw*snap.w)),h:Math.max(1,Math.round(nh*snap.h))},
    timestampSec:snap.t,
    threeD,
    snapshotDataUri:snap.dataUri
  });
  svDraftPts=[];svCursorPt=null;
  renderStudioAnnotations(true);
}

function mountStudioAnnotatorOverlay(){
  let ov=vp.querySelector('.sv-annot-overlay');
  if(!ov){
    ov=document.createElement('div');
    ov.className='sv-annot-overlay';
    let press=null;
    ov.addEventListener('pointerdown',ev=>{
      if(!studioAnnotMode||ev.button!==0)return;
      ev.preventDefault();ev.stopPropagation();
      const r=ov.getBoundingClientRect();
      if(!r.width||!r.height)return;
      try{ov.setPointerCapture(ev.pointerId);}catch{}
      press={id:ev.pointerId,x0:ev.clientX,y0:ev.clientY,moved:false,r};
    });
    ov.addEventListener('pointermove',ev=>{
      if(!studioAnnotMode)return;
      const r=ov.getBoundingClientRect();
      if(!r.width||!r.height)return;
      const cx=Math.max(0,Math.min(1,(ev.clientX-r.left)/r.width));
      const cy=Math.max(0,Math.min(1,(ev.clientY-r.top)/r.height));
      if(press&&ev.pointerId===press.id&&svDraftPts.length===0){
        if(Math.hypot(ev.clientX-press.x0,ev.clientY-press.y0)>=6){
          press.moved=true;
          press.x1=ev.clientX;press.y1=ev.clientY;
          renderStudioOverlaySvg(ov,press);
          return;
        }
      }
      if(svDraftPts.length>0){
        svCursorPt={x:cx,y:cy};
        renderStudioOverlaySvg(ov,null);
      }
    });
    const finish=ev=>{
      if(!press||ev.pointerId!==press.id)return;
      const r=press.r,wasDrag=press.moved&&svDraftPts.length===0;
      const px0=press.x0,py0=press.y0;
      press=null;
      const x1=Math.max(r.left,Math.min(r.right,ev.clientX));
      const y1=Math.max(r.top,Math.min(r.bottom,ev.clientY));
      if(wasDrag){
        const nx0=(Math.min(px0,x1)-r.left)/r.width,ny0=(Math.min(py0,y1)-r.top)/r.height;
        const nx1=(Math.max(px0,x1)-r.left)/r.width,ny1=(Math.max(py0,y1)-r.top)/r.height;
        commitStudioPolygon([{x:nx0,y:ny0},{x:nx1,y:ny0},{x:nx1,y:ny1},{x:nx0,y:ny1}],r,'rect');
        return;
      }
      const pt={x:Math.max(0,Math.min(1,(x1-r.left)/r.width)),y:Math.max(0,Math.min(1,(y1-r.top)/r.height))};
      if(svDraftPts.length>=3){
        const d0=Math.hypot((pt.x-svDraftPts[0].x)*r.width,(pt.y-svDraftPts[0].y)*r.height);
        if(d0<=14||ev.detail>=2){
          commitStudioPolygon(svDraftPts.slice(),r,'polygon');
          return;
        }
      }
      const prev=svDraftPts[svDraftPts.length-1];
      if(!prev||Math.hypot((pt.x-prev.x)*r.width,(pt.y-prev.y)*r.height)>2){
        svDraftPts.push(pt);
        svCursorPt=pt;
      }
      renderStudioAnnotations(false);
    };
    ov.addEventListener('pointerup',finish);
    ov.addEventListener('pointercancel',()=>{press=null;renderStudioOverlaySvg(ov,null);});
    vp.appendChild(ov);
  }
  ov.classList.toggle('is-selecting',studioAnnotMode);
  renderStudioAnnotations(false);
}

async function sendStudioAnnotationsToCloud(){
  const it=ITEMS[idx];
  const anns=getActiveAnns();
  if(!it||!anns.length)return;
  if(it.kind==='document'||it.kind==='pdf'){
    const res=await fetch('/autopilot/annotate',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        fileBaseName:it.label||'document',
        sourcePath:it.path||it.label||'',
        mediaKind:it.kind,
        workspace:WS_NAME,
        studioSig:STUDIO_SIG,
        saveMarkdown:true,
        annotations:anns,
        nudgeCloud:true
      })
    });
    const data=await res.json();
    const stEl=document.getElementById('sv-annot-status');
    if(stEl)stEl.textContent=data&&data.ok?('✓ Sent Review Spec to Gemini: '+(data.markdownPath||data.annotationsJsonPath)):('Error: '+(data&&data.error||'Failed'));
    return;
  }
  const baseSnap=anns[0].snapshotDataUri||captureStudioStageFrame().dataUri;
  const im=new Image();
  await new Promise(res=>{im.onload=res;im.onerror=res;im.src=baseSnap;});
  const cw=Math.max(640,Math.min(1600,im.naturalWidth||1280));
  const ch=Math.max(360,Math.round((im.naturalHeight||720)*(cw/Math.max(1,im.naturalWidth||1280))));
  const footerH=64+anns.length*38;
  const cv=document.createElement('canvas');
  cv.width=cw;cv.height=ch+footerH;
  const ctx=cv.getContext('2d');
  ctx.fillStyle='#ffffff';ctx.fillRect(0,0,cv.width,cv.height);
  if(im.naturalWidth>0)ctx.drawImage(im,0,0,cw,ch);
  anns.forEach((a,i)=>{
    a.index=i+1;
    const pts=(Array.isArray(a.normPoints)&&a.normPoints.length>=3)?a.normPoints:[
      {x:a.normRect.x,y:a.normRect.y},
      {x:a.normRect.x+a.normRect.w,y:a.normRect.y},
      {x:a.normRect.x+a.normRect.w,y:a.normRect.y+a.normRect.h},
      {x:a.normRect.x,y:a.normRect.y+a.normRect.h}
    ];
    ctx.beginPath();
    pts.forEach((p,pi)=>{const px=p.x*cw,py=p.y*ch;if(pi===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);});
    ctx.closePath();
    ctx.fillStyle='rgba(255,255,255,0.06)';ctx.fill();
    ctx.strokeStyle='#000000';ctx.lineWidth=1;ctx.stroke();
    pts.forEach(p=>{ctx.beginPath();ctx.arc(p.x*cw,p.y*ch,2.5,0,Math.PI*2);ctx.fillStyle='#ffffff';ctx.fill();ctx.strokeStyle='#000000';ctx.lineWidth=1;ctx.stroke();});
    const bx=pts[0].x*cw,by=pts[0].y*ch;
    ctx.fillStyle='#ffffff';ctx.fillRect(bx,Math.max(0,by-20),32,18);
    ctx.strokeStyle='#000000';ctx.lineWidth=1;ctx.strokeRect(bx,Math.max(0,by-20),32,18);
    ctx.fillStyle='#000000';ctx.font='600 12px Consolas,monospace';ctx.fillText('#'+a.index,bx+5,Math.max(13,by-7));
    const ry=ch+20+i*36;
    ctx.fillStyle='#ffffff';ctx.fillRect(16,ry,cw-32,30);
    ctx.strokeStyle='#000000';ctx.lineWidth=1;ctx.strokeRect(16,ry,cw-32,30);
    ctx.fillStyle='#000000';ctx.font='600 13px system-ui,sans-serif';
    ctx.fillText(('#'+a.index+' '+(a.comment||'(selected area)')).slice(0,110),26,ry+20);
  });
  ctx.beginPath();ctx.moveTo(0,ch+0.5);ctx.lineTo(cw,ch+0.5);ctx.strokeStyle='#000000';ctx.lineWidth=1;ctx.stroke();
  const kindMap={model:'3d',threejs:'threejs',video:'video',audio:'audio',compare:'compare',image:'image'};
  const res=await fetch('/autopilot/annotate',{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      fileBaseName:it.label||'studio_item',
      sourcePath:it.path||it.after||it.label||'',
      mediaKind:kindMap[it.kind]||'image',
      workspace:WS_NAME,
      studioSig:STUDIO_SIG,
      imageBase64:cv.toDataURL('image/png'),
      annotations:anns,
      nudgeCloud:true
    })
  });
  const data=await res.json();
  const stEl=document.getElementById('sv-annot-status');
  if(stEl)stEl.textContent=data&&data.ok?('✓ Sent to Cloud Agent: '+data.annotatedImagePath):('Error: '+(data&&data.error||'Failed'));
}

function renderStudioOverlaySvg(ov,dragPreview){
  if(!ov)return;
  ov.replaceChildren();
  const svgNS='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(svgNS,'svg');
  svg.setAttribute('class','sv-annot-svg');
  svg.setAttribute('viewBox','0 0 1000 1000');
  svg.setAttribute('preserveAspectRatio','none');
  const anns=getActiveAnns();
  anns.forEach((a,i)=>{
    a.index=i+1;
    const pts=(Array.isArray(a.normPoints)&&a.normPoints.length>=3)?a.normPoints:[
      {x:a.normRect.x,y:a.normRect.y},{x:a.normRect.x+a.normRect.w,y:a.normRect.y},
      {x:a.normRect.x+a.normRect.w,y:a.normRect.y+a.normRect.h},{x:a.normRect.x,y:a.normRect.y+a.normRect.h}
    ];
    const poly=document.createElementNS(svgNS,'polygon');
    poly.setAttribute('points',pts.map(p=>(p.x*1000).toFixed(1)+','+(p.y*1000).toFixed(1)).join(' '));
    poly.setAttribute('fill','rgba(255,255,255,0.05)');
    poly.setAttribute('stroke','#000000');
    poly.setAttribute('stroke-width','1');
    poly.setAttribute('vector-effect','non-scaling-stroke');
    svg.appendChild(poly);
    pts.forEach(p=>{
      const dot=document.createElement('span');
      dot.className='sv-annot-dot';
      dot.style.left=(p.x*100).toFixed(2)+'%';dot.style.top=(p.y*100).toFixed(2)+'%';
      ov.appendChild(dot);
    });
    const t=document.createElement('span');
    t.className='sv-annot-tag';
    t.style.left=(pts[0].x*100).toFixed(2)+'%';
    t.style.top=Math.max(3,pts[0].y*100).toFixed(2)+'%';
    t.textContent='#'+a.index;
    ov.appendChild(t);
  });
  if(dragPreview){
    const r=dragPreview.r;
    const x0=Math.max(0,Math.min(1,(Math.min(dragPreview.x0,dragPreview.x1)-r.left)/r.width));
    const y0=Math.max(0,Math.min(1,(Math.min(dragPreview.y0,dragPreview.y1)-r.top)/r.height));
    const x1=Math.max(0,Math.min(1,(Math.max(dragPreview.x0,dragPreview.x1)-r.left)/r.width));
    const y1=Math.max(0,Math.min(1,(Math.max(dragPreview.y0,dragPreview.y1)-r.top)/r.height));
    const poly=document.createElementNS(svgNS,'polygon');
    poly.setAttribute('points',(x0*1000)+','+(y0*1000)+' '+(x1*1000)+','+(y0*1000)+' '+(x1*1000)+','+(y1*1000)+' '+(x0*1000)+','+(y1*1000));
    poly.setAttribute('fill','rgba(255,255,255,0.04)');
    poly.setAttribute('stroke','#000000');
    poly.setAttribute('stroke-width','1');
    poly.setAttribute('vector-effect','non-scaling-stroke');
    svg.appendChild(poly);
  }else if(svDraftPts.length>0){
    const allPts=svCursorPt?svDraftPts.concat([svCursorPt]):svDraftPts;
    const pl=document.createElementNS(svgNS,'polyline');
    pl.setAttribute('points',allPts.map(p=>(p.x*1000).toFixed(1)+','+(p.y*1000).toFixed(1)).join(' '));
    pl.setAttribute('fill','none');
    pl.setAttribute('stroke','#000000');
    pl.setAttribute('stroke-width','1');
    pl.setAttribute('vector-effect','non-scaling-stroke');
    svg.appendChild(pl);
    svDraftPts.forEach((p,pi)=>{
      const dot=document.createElement('span');
      dot.className='sv-annot-dot'+(pi===0?' is-start':'');
      dot.style.left=(p.x*100).toFixed(2)+'%';dot.style.top=(p.y*100).toFixed(2)+'%';
      ov.appendChild(dot);
    });
  }
  ov.insertBefore(svg,ov.firstChild);
}

function renderStudioAnnotations(focusLast){
  const ov=vp.querySelector('.sv-annot-overlay');
  const anns=getActiveAnns();
  if(ov)renderStudioOverlaySvg(ov,null);
  if(!annotDrawer)return;
  const open=studioAnnotMode||anns.length>0||svDraftPts.length>0;
  annotDrawer.classList.toggle('is-open',open);
  annotDrawer.replaceChildren();
  if(!open)return;
  const hdr=document.createElement('div');
  hdr.className='sv-annot-row';
  const info=document.createElement('span');
  info.style.cssText='font-size:12.5px;font-weight:600;color:#e2e8f0;flex:1;';
  info.textContent=svDraftPts.length>0
    ?('Connecting dots ('+svDraftPts.length+' placed) — click next dot, or click 1st dot / Finish Area to close.')
    :(anns.length?('Selected Areas ('+anns.length+') — Add comments & send to Cloud Agent'):'Click points on the stage above to connect dots around an area (click 1st dot to close, or drag).');
  hdr.appendChild(info);
  if(svDraftPts.length>=3){
    const finBtn=document.createElement('button');
    finBtn.type='button';finBtn.className='sv-annot-btn';
    finBtn.textContent='✓ Finish Area';
    finBtn.onclick=()=>{const r=ov?ov.getBoundingClientRect():{width:800,height:600};commitStudioPolygon(svDraftPts.slice(),r,'polygon');};
    hdr.appendChild(finBtn);
  }
  if(svDraftPts.length>0){
    const cancelPts=document.createElement('button');
    cancelPts.type='button';cancelPts.className='sv-annot-btn-secondary';
    cancelPts.textContent='Cancel Dots';
    cancelPts.onclick=()=>{svDraftPts=[];svCursorPt=null;renderStudioAnnotations(false);};
    hdr.appendChild(cancelPts);
  }
  annotDrawer.appendChild(hdr);
  let lastInp=null;
  anns.forEach((a,i)=>{
    const row=document.createElement('div');
    row.className='sv-annot-row';
    const badge=document.createElement('span');
    badge.style.cssText='background:#1b3152;color:#dbeafe;border:1px solid #3b82f6;font-weight:700;font-size:12px;padding:3px 8px;border-radius:6px;font-family:Consolas,monospace;';
    badge.textContent='#'+(i+1)+(a.lineStart?(' L'+a.lineStart+(a.lineEnd&&a.lineEnd!==a.lineStart?'-'+a.lineEnd:'')):'')+(a.page?(' P'+a.page):'')+(a.timestampSec!==null&&a.timestampSec!==undefined?(' @'+a.timestampSec+'s'):'')+(a.threeD&&a.threeD.mesh?(' • '+a.threeD.mesh):'');
    const inp=document.createElement('input');
    inp.type='text';
    inp.className='sv-annot-input';
    inp.placeholder='Comment for area #'+(i+1)+'…';
    inp.value=a.comment||'';
    inp.oninput=()=>{a.comment=inp.value;};
    lastInp=inp;
    const del=document.createElement('button');
    del.type='button';
    del.className='sv-annot-btn-secondary';
    del.textContent='✕';
    del.onclick=()=>{anns.splice(i,1);renderStudioAnnotations(false);};
    row.append(badge,inp,del);
    annotDrawer.appendChild(row);
  });
  if(anns.length>0){
    const actions=document.createElement('div');
    actions.className='sv-annot-row';
    const sendBtn=document.createElement('button');
    sendBtn.type='button';
    sendBtn.className='sv-annot-btn';
    sendBtn.textContent='🚀 Send to Cloud Agent';
    sendBtn.onclick=()=>void sendStudioAnnotationsToCloud();
    const clrBtn=document.createElement('button');
    clrBtn.type='button';
    clrBtn.className='sv-annot-btn-secondary';
    clrBtn.textContent='Clear All';
    clrBtn.onclick=()=>{anns.length=0;renderStudioAnnotations(false);};
    const stSpan=document.createElement('span');
    stSpan.id='sv-annot-status';
    stSpan.style.cssText='font-size:12.5px;color:#93c5fd;font-weight:700;';
    actions.append(sendBtn,clrBtn,stSpan);
    annotDrawer.appendChild(actions);
  }
  if(focusLast&&lastInp)lastInp.focus();
}
renderActive();
</script></body></html>`;
  }
  function mediaSig(relPath,wsName=proxyVars.activeWorkspace){
    const clean=relPath.replaceAll('\\','/').replace(/^\/+/,'');
    return createHmac('sha256',proxyVars.currentSecret).update(`${wsName}:${clean}`).digest('hex').slice(0,32);
  }
  function mediaUrl(relPath,wsName=proxyVars.activeWorkspace){
    const clean=relPath.replaceAll('\\','/').replace(/^\/+/,'');
    const tunnel=(getConfiguredOrigin()||proxyVars.publicHost);
    const sig=mediaSig(clean,wsName);
    const pathPart=clean.split('/').map(encodeURIComponent).join('/');
    const query=`sig=${sig}&ws=${encodeURIComponent(wsName)}`;
    return tunnel?`${tunnel}/media/${pathPart}?${query}`:`/media/${pathPart}?${query}`;
  }
    async function recordRecentMedia({path:relPath,filename=null,workspace:wsName=proxyVars.activeWorkspace,mimeType='image/png',size=0,dataBuf=null,tool='read_file'}={}){
    if(typeof relPath!=='string'||!relPath.trim())return null;
    const clean=relPath.replaceAll('\\','/').replace(/^\/+/,'');
    const url=mediaUrl(clean,wsName);
    const sig=mediaSig(clean,wsName);
    const pathPart=clean.split('/').map(encodeURIComponent).join('/');
    const query=`sig=${sig}&ws=${encodeURIComponent(wsName)}`;
    const portNum=(getServerPort()??8787);
    const localUrl=`http://127.0.0.1:${portNum}/media/${pathPart}?${query}`;
    const guiMediaUrl=`http://127.0.0.1:8788/api/media?path=${encodeURIComponent(clean)}&ws=${encodeURIComponent(wsName)}`;
    const isImg=typeof mimeType==='string'&&mimeType.startsWith('image/');
    const isVid=typeof mimeType==='string'&&mimeType.startsWith('video/');
    const isAud=typeof mimeType==='string'&&mimeType.startsWith('audio/');
    const isModel=(typeof mimeType==='string'&&mimeType.startsWith('model/'))||/\.(?:glb|obj)$/i.test(clean);
    let resolvedFile = filename;
    if (!resolvedFile) {
      try {
        const wsRoot = proxyVars.workspaces?.[wsName] || proxyVars.root;
        const cand = path.resolve(wsRoot, clean);
        if (fsSync.existsSync(cand)) resolvedFile = cand;
      } catch {}
    }
    let dataUri = null;
    let previewCompressed = false;
    let previewMimeType = mimeType;
    let previewSize = size;
    let previewWidth = 0;
    let previewHeight = 0;
    let originalWidth = 0;
    let originalHeight = 0;
    let storyboardB64 = null;
    const reqRecQual = String(arguments[0]?.quality || 'standard').toLowerCase();
    const wantRecFull = reqRecQual === 'full' || reqRecQual === 'raw' || reqRecQual === 'original' || reqRecQual === 'lossless';
    const wantRecHq = !wantRecFull && (reqRecQual === 'hq' || reqRecQual === 'hd' || reqRecQual === 'high');
    let mediaQuality = undefined;
    if (isImg) {
      const imgDims = mimeType === 'image/svg+xml' ? null : readImageDimensionsFromFile(resolvedFile, dataBuf);
      const targetMaxDim = wantRecHq ? WEB_IMAGE_HQ_MAX_LONG_EDGE : WEB_IMAGE_MAX_LONG_EDGE;
      const targetMaxBytes = wantRecFull ? (16 * 1024 * 1024) : (wantRecHq ? WEB_IMAGE_HQ_MAX_BYTES : WEB_IMAGE_PREVIEW_MAX_BYTES);
      const fitsLongEdge = wantRecFull || mimeType === 'image/svg+xml' || Boolean(imgDims && Math.max(imgDims.width, imgDims.height) <= targetMaxDim && !imgDims.hasExif);
      let fullPassBuf = Buffer.isBuffer(dataBuf) ? dataBuf : null;
      if (!fullPassBuf && fitsLongEdge && resolvedFile) {
        try {
          const st = fsSync.statSync(resolvedFile);
          if (st.isFile() && st.size > 0 && st.size <= targetMaxBytes) fullPassBuf = fsSync.readFileSync(resolvedFile);
        } catch {}
      }
      if (fitsLongEdge && Buffer.isBuffer(fullPassBuf) && fullPassBuf.length > 0 && fullPassBuf.length <= targetMaxBytes && mimeType !== 'image/bmp') {
        dataUri = `data:${mimeType};base64,${fullPassBuf.toString('base64')}`;
        previewSize = fullPassBuf.length;
        previewWidth = imgDims?.width || 0;
        previewHeight = imgDims?.height || 0;
        originalWidth = imgDims?.width || 0;
        originalHeight = imgDims?.height || 0;
        mediaQuality = 'full';
      } else if (resolvedFile || Buffer.isBuffer(dataBuf)) {
        const prev = await buildCompressedImagePreview(resolvedFile, dataBuf, mimeType, {
          maxBytes: wantRecFull ? WEB_IMAGE_HQ_MAX_BYTES : targetMaxBytes,
          maxDim: wantRecFull ? WEB_IMAGE_HQ_MAX_LONG_EDGE : targetMaxDim,
          preferLosslessAlpha: true,
          preferLosslessPng: wantRecHq || wantRecFull
        });
        if (prev && prev.base64) {
          previewMimeType = prev.previewMime || 'image/jpeg';
          dataUri = `data:${previewMimeType};base64,${prev.base64}`;
          previewCompressed = Boolean(prev.previewCompressed);
          previewSize = prev.buffer ? prev.buffer.length : Math.round(prev.base64.length * 0.75);
          previewWidth = prev.width || 0;
          previewHeight = prev.height || 0;
          originalWidth = prev.originalWidth || imgDims?.width || 0;
          originalHeight = prev.originalHeight || imgDims?.height || 0;
          mediaQuality = previewCompressed ? ((wantRecHq || wantRecFull) ? 'hq' : 'preview') : 'full';
        }
      }
    } else if (isVid) {
      const isNativeBrowserVid = mimeType === 'video/mp4' || mimeType === 'video/webm';
      if (Buffer.isBuffer(dataBuf) && dataBuf.length > 0 && dataBuf.length <= 2560 * 1024 && isNativeBrowserVid) {
        dataUri = `data:${mimeType};base64,${dataBuf.toString('base64')}`;
        previewSize = dataBuf.length;
      } else if (resolvedFile || Buffer.isBuffer(dataBuf)) {
        const prev = await buildCompressedVideoPreview(resolvedFile, dataBuf, mimeType, { maxBytes: 2200000, maxDim: 480 });
        if (prev && prev.base64) {
          previewMimeType = prev.previewMime || 'video/webm';
          dataUri = `data:${previewMimeType};base64,${prev.base64}`;
          previewCompressed = Boolean(prev.previewCompressed);
          previewSize = prev.buffer ? prev.buffer.length : Math.round(prev.base64.length * 0.75);
          storyboardB64 = prev.storyboardB64 || null;
        }
      }
    } else if (isAud) {
      if (Buffer.isBuffer(dataBuf) && dataBuf.length > 0 && dataBuf.length <= 8 * 1024 * 1024) {
        dataUri = `data:${mimeType};base64,${dataBuf.toString('base64')}`;
      }
    } else if (isModel) {
      if (Buffer.isBuffer(dataBuf) && dataBuf.length > 0 && dataBuf.length <= 2 * 1024 * 1024) {
        dataUri = `data:model/gltf-binary;base64,${dataBuf.toString('base64')}`;
      }
    }
    const mediaKind=isImg?'image':isVid?'video':isAud?'audio':isModel?'model':'binary';
    const wsEnc=encodeURIComponent(wsName);
    const urlSep=url.includes('?')?'&':'?';
    const item={
      id:bumpRecentMediaSeq(),
      path:clean,
      fileName:path.posix.basename(clean)||'media',
      workspace:wsName,
      mimeType,
      previewMimeType,
      mediaQuality,
      previewCompressed,
      size,
      originalSize:size,
      previewSize,
      width:previewWidth||undefined,
      height:previewHeight||undefined,
      originalWidth:originalWidth||undefined,
      originalHeight:originalHeight||undefined,
      storyboardB64,
      url,
      hqUrl:isImg?`${url}${urlSep}hq=1`:undefined,
      fullUrl:isImg?`${url}${urlSep}full=1`:undefined,
      localUrl,
      guiMediaUrl,
      mobileStudioUrl:studioViewUrl([clean],wsName),
      linkFreeMedia:`[LOCAL_MEDIA:${mediaKind}|${clean}]`,
      scopedMedia:`[LOCAL_MEDIA:${mediaKind}|${clean}?ws=${wsEnc}]`,
      hqMedia:isImg?`[LOCAL_MEDIA:image|${clean}?ws=${wsEnc}&hq=1]`:undefined,
      fullMedia:isImg?`[LOCAL_MEDIA:image|${clean}?ws=${wsEnc}&full=1]`:undefined,
      localMedia:`[LOCAL_MEDIA:${mediaKind}|${clean}|${url}]`,
      dataUri,
      tool,
      timestamp:now()
    };
    const existingIdx=recentMedia.findIndex(m=>m.workspace===wsName&&m.path===clean);
    if(existingIdx>=0)recentMedia.splice(existingIdx,1);
    recentMedia.push(item);
    while(recentMedia.length>10)recentMedia.shift();
    return item;
  }
  function buildRecentBundleStudioUrl(wsName=proxyVars.activeWorkspace,extraPaths=[]){
    const cutoff=now()-10*60*1000;
    const paths=[];
    const seen=new Set();
    for(const m of recentMedia){
      if(m.workspace===wsName&&m.timestamp>=cutoff&&(m.mimeType?.startsWith('image/')||m.mimeType?.startsWith('video/')||m.mimeType?.startsWith('model/')||/\.(?:glb|obj)$/i.test(m.path||''))){
        if(!seen.has(m.path)){seen.add(m.path);paths.push(m.path);}
      }
    }
    for(const rawP of extraPaths){
      const cp=sanitizeStudioRelPath(rawP);
      if(cp&&!seen.has(cp)){seen.add(cp);paths.push(cp);}
    }
    const specs=[...paths];
    for(const p of paths){
      if(/(?:^|[/_-])before(?:[/_.-]|$)/i.test(p)){
        const candAfter=p.replace(/((?:^|[/_-]))before((?:[/_.-]|$))/i,'$1after$2');
        if(seen.has(candAfter)){
          specs.unshift(`compare:${p}~${candAfter}`);
        }
      }
    }
    return studioViewUrl(specs,wsName);
  }
  return {
    readImageDimensions,
    readImageDimensionsFromFile,
    needsImageWebOptimization,
    buildCompressedImagePreview,
    buildMcpSafeImageBase64,
    buildCompressedVideoPreview,
    getCompressedMediaPreview,
    sanitizeStudioRelPath,
    parseStudioViewItems,
    studioViewSig,
    studioViewUrl,
    mobileGalleryUrl,
    renderStudioViewHtml,
    mediaSig,
    mediaUrl,
    recordRecentMedia,
    buildRecentBundleStudioUrl
  };
}