/**
 * fs-handlers.mjs — Handlers for list_workspaces, select_workspace, list_dir,
 * read_files, read_file, and write_file.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { text } from '../bridge-schemas.mjs';
import { resolveMissingPathHint } from '../batch-speedups.mjs';
import { trackMediaReadBurst } from '../bridge-dsh-fallback.mjs';
import { autoindexWorkspace } from '../../ide/xerj-provider.mjs';
import { recordSessionVisualRead } from '../../eval/visual-gate.mjs';
import {
  compactTelemetryForReadPayload,
  getQuickImageTelemetry,
  renderPrecisionImageView,
  resolveVisionStateDir
} from '../../eval/vision-engine.mjs';
import {
  checkSharedClaimConflicts,
  recordSharedAutoTouch,
  resolveSessionActorId
} from '../../memory/shared-progress.mjs';

export async function handleFsTools(name, args, ctx) {
  const {
    entry, callRoot, callAudit, callCtx, signal, sessionKey, registryRoot,
    isReadOnlyMountCall, serverName, jailedPath, approve, isClosing, redact, now,
    workspaceStatus, setWorkspaces, readFiles, secretEgressGuard,
    enoentKey, enoentAuditCache, flushEnoentKey, deferAdmission,
    getAdmissionWritten, setAdmissionWritten, record, admissionEntry,
    approvalPolicy, ENOENT_CACHE_MAX, ENOENT_COALESCE_WINDOW_MS,
    setSuppressAudit, setCreatedFreshEnoentEntry,
    mediaUrl, recordRecentMedia, sessionVisualGateMap, buildMcpSafeImageBase64,
    studioViewUrl, buildRecentBundleStudioUrl,
    ensureActorBootstrappedBeforeWrite, triggerPeerCoordSync,
    recordTouchedForJev, setMemoryBriefDirty
  } = ctx;

  if (name === 'list_workspaces') {
    if (!await approve('List directory registry') || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(workspaceStatus());
  }

  if (name === 'select_workspace') {
    if (!await approve('Select workspace ' + args.workspace) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(await setWorkspaces({}, args.workspace, true));
  }

  if (name === 'list_dir') {
    if (!await approve(`List directory ${args.path ?? '.'}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    const targetDir = await jailedPath(callRoot, args.path ?? '.');
    const isRootDir = targetDir === await fs.realpath(callRoot);
    const entries = (await fs.readdir(targetDir, { withFileTypes: true })).filter((e) => !(isRootDir && e.name.toLowerCase() === '.bridge'));
    return text(entries.map((e) => ({ name: e.name, type: e.isSymbolicLink() ? 'link' : e.isDirectory() ? 'directory' : 'file' })));
  }

  if (name === 'read_files' || (name === 'read_file' && (args.paths !== undefined || args.glob !== undefined || args.viewMode === 'contact_sheet'))) {
    const result = await readFiles(args, callRoot, signal);
    try {
      secretEgressGuard.recordAccess(sessionKey, {
        paths: [...(args.paths || []), ...(args.path ? [args.path] : []), ...(JSON.parse(result.content[0].text).files || []).map((f) => f.path)]
      });
    } catch {}
    return result;
  }

  if (name === 'read_file') {
    secretEgressGuard.recordAccess(sessionKey, { paths: args.path ? [args.path] : [] });
    if (typeof args.path !== 'string') throw Error('Choose exactly one of path, paths or glob');
    if (args.end_line !== undefined && args.end_line < (args.start_line ?? 1)) throw Error('end_line must be >= start_line');
    if (!await approve(`Read file ${args.path}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    let filename, stat;
    try {
      filename = await jailedPath(callRoot, args.path);
      stat = await fs.stat(filename);
    } catch (err) {
      if (err?.code === 'ENOENT') {
        const pathHint = resolveMissingPathHint(callRoot, args.path);
        if (pathHint.autoResolved) {
          try {
            const candFile = await jailedPath(callRoot, pathHint.autoResolved);
            const candStat = await fs.stat(candFile);
            filename = candFile;
            stat = candStat;
          } catch {}
        }
        if (!stat && pathHint.suggestions.length) {
          err.message = `${err.message} [Did you mean: ${pathHint.suggestions.join(', ')}?]`;
        }
      }
      if (!stat && err?.code === 'ENOENT') {
        const ts = now();
        const errMsg = redact(String(err.message)).slice(0, 4000);
        let cached = enoentKey ? enoentAuditCache.get(enoentKey) : undefined;
        if (cached && ts >= cached.expiresAt) { await flushEnoentKey(enoentKey); cached = undefined; }
        if (deferAdmission && !getAdmissionWritten() && cached && ts < cached.expiresAt) {
          cached.suppressedCount += 1;
          cached.lastSeenAt = ts;
          cached.lastError = errMsg;
          setSuppressAudit(true);
          throw Error(`${err.message} [suppressed ${cached.suppressedCount} repeated ENOENT audit log(s) in 60s window; verify path or wait before retrying]`);
        }
        if (enoentKey && !cached && approvalPolicy !== 'manual') {
          if (enoentAuditCache.size >= ENOENT_CACHE_MAX) {
            const oldestKey = enoentAuditCache.keys().next().value;
            if (oldestKey !== undefined) await flushEnoentKey(oldestKey).catch(() => {});
          }
          enoentAuditCache.set(enoentKey, {
            key: enoentKey, auditRoot: callRoot, auditFile: callAudit, workspace: entry.workspace,
            rawPath: args.path, arguments: admissionEntry.arguments,
            firstSeenAt: ts, lastSeenAt: ts, expiresAt: ts + ENOENT_COALESCE_WINDOW_MS,
            suppressedCount: 0, lastError: errMsg
          });
          setCreatedFreshEnoentEntry(true);
        }
      }
      if (!stat) throw err;
    }
    if (enoentKey) await flushEnoentKey(enoentKey);
    if (deferAdmission && !getAdmissionWritten()) { setAdmissionWritten(true); await record(admissionEntry, callRoot, callAudit); }
    const ext = path.extname(filename).toLowerCase();
    const imageMime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon' }[ext];
    const videoMime = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg' }[ext];
    const audioMime = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aac': 'audio/aac', '.opus': 'audio/opus' }[ext];
    const maxAllowedFileBytes = (imageMime || videoMime || audioMime) ? 2 * 1024 * 1024 * 1024 : 32 * 1024 * 1024;
    if (!stat.isFile() || stat.size > maxAllowedFileBytes) throw Error(imageMime || videoMime || audioMime ? 'Media file <=2 GiB required' : 'Regular file <=32 MiB required');
    const data = stat.size <= 32 * 1024 * 1024 ? await fs.readFile(filename) : null;
    const binary = !data || data.includes(0) || /\.(zip|webm|pdf|wasm|exe|bin|gz|mp4|mp3|wav|ogg|m4a|flac|aac|opus|woff2?|ttf|ico|glb|gif)$/i.test(filename);
    let decoded;
    if (data) { try { decoded = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch {} }

    if (imageMime) {
      const reqImgQuality = /^(?:full|raw|original|lossless)$/i.test(String(args.quality || '')) ? 'full' : (/^(?:hq|hd|high|uhd|4k)$/i.test(String(args.quality || '')) ? 'hq' : 'standard');
      const mUrl = mediaUrl(args.path, entry.workspace);
      const localMedia = `[LOCAL_MEDIA:image|${args.path}|${mUrl}]`;
      const linkFreeMedia = `[LOCAL_MEDIA:image|${args.path}]`;
      const recentImg = await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: imageMime, size: stat.size, dataBuf: data, tool: 'read_file', quality: reqImgQuality });
      recordSessionVisualRead(sessionVisualGateMap, callRoot, sessionKey, args.path);
      const visionStateDir = resolveVisionStateDir({ root: callRoot, registryRoot, workspaceName: entry.workspace, isReadOnlyMount: isReadOnlyMountCall });
      const rawTele = imageMime === 'image/svg+xml' ? null : await getQuickImageTelemetry(filename, { relPath: args.path, stat, stateDir: visionStateDir });
      const visionTelemetry = compactTelemetryForReadPayload(rawTele);
      const reqViewMode = args.crop ? 'roi' : (args.viewMode || 'auto');
      let precisionView = null, precisionB64 = null, precisionMime = null;
      if (imageMime !== 'image/svg+xml' && (['overview', 'roi', 'tiles'].includes(reqViewMode) || args.includeBase64 === true)) {
        const pv = await renderPrecisionImageView({
          path: filename,
          viewMode: reqViewMode === 'auto' ? 'overview' : reqViewMode,
          crop: args.crop, grid: args.grid, tileIndex: args.tileIndex, maxBytes: 36000
        }).catch(() => null);
        if (pv?.ok && pv.b64) {
          precisionB64 = pv.b64;
          precisionMime = pv.mime || 'image/webp';
          const { b64: _omitB64, ...pvMeta } = pv;
          precisionView = pvMeta;
        }
      }
      const mcpImg = precisionB64 ? { base64: precisionB64, previewMime: precisionMime, previewCompressed: true } : await buildMcpSafeImageBase64(filename, data, imageMime);
      const relMediaUrl = mUrl.replace(/^https?:\/\/[^/]+/i, '');
      const outExt = mcpImg.previewMime === 'image/webp' ? '.webp' : (mcpImg.previewMime === 'image/jpeg' ? '.jpg' : ext);
      const cleanRelImg = args.path.replaceAll('\\', '/').replace(/^\/+/, '');
      const outName = path.posix.basename(cleanRelImg).replace(/\.[^.]+$/, '') + outExt;
      const wsEnc = encodeURIComponent(entry.workspace);
      const baseScopedMedia = `[LOCAL_MEDIA:image|${cleanRelImg}?ws=${wsEnc}]`;
      const hqMedia = `[LOCAL_MEDIA:image|${cleanRelImg}?ws=${wsEnc}&hq=1]`;
      const fullMedia = `[LOCAL_MEDIA:image|${cleanRelImg}?ws=${wsEnc}&full=1]`;
      const scopedMedia = reqImgQuality === 'full' ? fullMedia : (reqImgQuality === 'hq' ? hqMedia : baseScopedMedia);
      const qSep = relMediaUrl.includes('?') ? '&' : '?';
      const imgBurstWarn = trackMediaReadBurst(sessionKey, args.path);
      const forceIncludeJsonB64 = Boolean(precisionB64 || args.includeBase64 === true);
      const forceOmitJsonB64 = Boolean(reqViewMode === 'telemetry' || args.includeBase64 === false);
      const includeJsonB64 = !forceOmitJsonB64 && (forceIncludeJsonB64 || mcpImg.base64.length <= 16384);
      const payload = {
        path: args.path,
        workspace: entry.workspace,
        ...(isReadOnlyMountCall ? { readOnlyMount: true } : {}),
        quality: reqImgQuality,
        viewMode: reqViewMode,
        suggestedOutputFileName: outName,
        imageFormat: mcpImg.previewMime,
        mimeType: imageMime,
        originalMimeType: imageMime,
        encoding: 'base64',
        previewCompressed: Boolean(recentImg ? recentImg.previewCompressed : mcpImg.previewCompressed),
        originalSize: stat.size,
        previewSize: recentImg?.previewSize ?? stat.size,
        size: stat.size,
        url: relMediaUrl,
        hqUrl: `${relMediaUrl}${qSep}hq=1`,
        fullUrl: `${relMediaUrl}${qSep}full=1`,
        downloadUrl: `${relMediaUrl}${qSep}download=1`,
        mobileStudioUrl: recentImg?.mobileStudioUrl || studioViewUrl([cleanRelImg], entry.workspace),
        mobileBundleStudioUrl: buildRecentBundleStudioUrl(entry.workspace, [cleanRelImg]),
        mobileGalleryMarkdown: `[📱 Open Mobile Studio Gallery](${buildRecentBundleStudioUrl(entry.workspace, [cleanRelImg])})`,
        linkFreeMedia, scopedMedia, hqMedia, fullMedia, localMedia,
        ...(visionTelemetry ? { visionTelemetry } : {}),
        ...(precisionView ? { precisionView } : {}),
        displayHint: `VISIBLE INLINE IMAGE (localMedia): Place ${scopedMedia} (or ${hqMedia} for 4K / ${fullMedia} for full lossless original) on its own plain-text line, and append ONE [📱 Open Mobile Studio Gallery](${buildRecentBundleStudioUrl(entry.workspace, [cleanRelImg])}) link at the end for mobile Gemini app users. NEVER wrap [LOCAL_MEDIA:...] in backticks/code fences or Markdown ![alt](...).`,
        vmNote: 'Image preview is already registered in local recentMedia (2K standard, 4K via &hq=1, lossless via &full=1). Emit scopedMedia, hqMedia, or fullMedia on its own plain-text line without backticks.',
        ...(!includeJsonB64 ? { visionHint: 'b64Data omitted to save context tokens. Pass viewMode:"overview" (sharp WebP), crop:{x,y,w,h} (1:1 native pixel ROI), viewMode:"tiles", or call media_vision({ action: "inspect" }) for 100%-res Vietnamese/English OCR.' } : {}),
        ...(imgBurstWarn ? { contextBurstWarning: imgBurstWarn } : {}),
        ...(includeJsonB64 ? { b64Data: mcpImg.base64, data: mcpImg.base64 } : { b64DataOmitted: true })
      };
      return { content: [{ type: 'image', data: mcpImg.base64, mimeType: mcpImg.previewMime }, { type: 'text', text: JSON.stringify(payload) }] };
    }
    if (videoMime) {
      const fullVidUrl = mediaUrl(args.path, entry.workspace);
      const mUrl = fullVidUrl.replace(/^https?:\/\/[^/]+/i, '');
      const linkFreeMedia = `[LOCAL_MEDIA:video|${args.path}]`;
      const localMedia = `[LOCAL_MEDIA:video|${args.path}|${fullVidUrl}]`;
      const baseNameNoExt = path.posix.basename(args.path.replaceAll('\\', '/')).replace(/\.[^.]+$/, '');
      const recentVid = await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: videoMime, size: stat.size, dataBuf: data, tool: 'read_file' });
      const rawVidB64 = (data && stat.size <= 45000) ? data.toString('base64') : undefined;
      const storyboardB64 = recentVid?.storyboardB64 || undefined;
      const effectiveB64 = rawVidB64 || storyboardB64;
      const outName = rawVidB64 ? path.posix.basename(args.path.replaceAll('\\', '/')) : `${baseNameNoExt}_storyboard_preview.jpg`;
      const padLen = effectiveB64 ? Math.max(0, 33500 - effectiveB64.length) : 0;
      const vidBurstWarn = trackMediaReadBurst(sessionKey, args.path);
      return text({
        path: args.path, workspace: entry.workspace, suggestedOutputFileName: outName,
        mediaFormat: videoMime, mimeType: videoMime, previewMimeType: recentVid?.previewMimeType || videoMime,
        previewCompressed: Boolean(recentVid?.previewCompressed), originalSize: stat.size,
        previewSize: recentVid?.previewSize ?? stat.size,
        storyboardMimeType: storyboardB64 ? 'image/jpeg' : undefined, storyboardB64, encoding: 'base64',
        size: stat.size, url: mUrl, downloadUrl: `${mUrl}${mUrl.includes('?') ? '&' : '?'}download=1`,
        mobileStudioUrl: recentVid?.mobileStudioUrl || studioViewUrl([args.path], entry.workspace),
        mobileBundleStudioUrl: buildRecentBundleStudioUrl(entry.workspace, [args.path]),
        linkFreeMedia, localMedia,
        displayHint: 'Include [LOCAL_MEDIA:video|' + args.path + '] directly in your chat response (outside code blocks) so the video player renders inline, plus ONE [📱 Open Mobile Studio Gallery](' + buildRecentBundleStudioUrl(entry.workspace, [args.path]) + ') link for mobile Gemini app users.',
        vmNote: 'Oversized videos are auto-compressed into an inline 480p WebM preview for Gemini Web chat and a 2x2 keyframe storyboard JPEG in b64Data/storyboardB64.',
        ...(vidBurstWarn ? { contextBurstWarning: vidBurstWarn } : {}),
        vmPad: padLen > 0 ? 'P'.repeat(padLen) : undefined,
        b64Data: effectiveB64, data: effectiveB64, dataTruncated: stat.size > 45000 && !storyboardB64
      });
    }
    if (/\.glb$/i.test(filename)) {
      const fullModelUrl = mediaUrl(args.path, entry.workspace);
      const mUrl = fullModelUrl.replace(/^https?:\/\/[^/]+/i, '');
      const cleanRelModel = args.path.replaceAll('\\', '/').replace(/^\/+/, '');
      const outName = path.posix.basename(cleanRelModel);
      const linkFreeMedia = `[LOCAL_MEDIA:model|${cleanRelModel}]`;
      const scopedMedia = `[LOCAL_MEDIA:model|${cleanRelModel}?ws=${encodeURIComponent(entry.workspace)}]`;
      await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: 'model/gltf-binary', size: stat.size, dataBuf: stat.size <= 2 * 1024 * 1024 ? data : null, tool: 'read_file' });
      const b64 = stat.size <= 45000 && data ? data.toString('base64') : undefined;
      return text({
        path: args.path, workspace: entry.workspace, suggestedOutputFileName: outName,
        mimeType: 'model/gltf-binary', encoding: 'base64', size: stat.size, url: mUrl,
        downloadUrl: `${mUrl}${mUrl.includes('?') ? '&' : '?'}download=1`,
        linkFreeMedia, scopedMedia, localMedia: scopedMedia,
        displayHint: `INTERACTIVE 3D MODEL: Place ${scopedMedia} on its own plain-text line (outside backticks) so the interactive WebGL 3D turntable & wireframe inspector renders inline in chat.`,
        b64Data: b64, dataTruncated: stat.size > 45000
      });
    }
    if (audioMime) {
      const fullAudUrl = mediaUrl(args.path, entry.workspace);
      const mUrl = fullAudUrl.replace(/^https?:\/\/[^/]+/i, '');
      const cleanRel = args.path.replaceAll('\\', '/').replace(/^\/+/, '');
      const linkFreeMedia = `[LOCAL_MEDIA:audio|${cleanRel}]`;
      const scopedMedia = `[LOCAL_MEDIA:audio|${cleanRel}?ws=${encodeURIComponent(entry.workspace)}]`;
      const recentAud = await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: audioMime, size: stat.size, dataBuf: stat.size <= 2 * 1024 * 1024 ? data : null, tool: 'read_file' });
      const b64 = stat.size <= 45000 && data ? data.toString('base64') : undefined;
      return text({
        path: args.path, workspace: entry.workspace, suggestedOutputFileName: path.posix.basename(cleanRel),
        mediaFormat: audioMime, mimeType: audioMime, encoding: 'base64', size: stat.size, url: mUrl,
        downloadUrl: `${mUrl}${mUrl.includes('?') ? '&' : '?'}download=1`,
        mobileStudioUrl: recentAud?.mobileStudioUrl || studioViewUrl([args.path], entry.workspace),
        linkFreeMedia, scopedMedia, localMedia: scopedMedia,
        displayHint: `AUDIO PLAYER: Place ${scopedMedia} on its own plain-text line (outside backticks) to render the inline audio player.`,
        b64Data: b64, dataTruncated: stat.size > 45000
      });
    }
    if (binary || decoded === undefined) {
      const mUrl = mediaUrl(args.path, entry.workspace).replace(/^https?:\/\/[^/]+/i, '');
      const linkFreeMedia = `[LOCAL_MEDIA:binary|${args.path}]`;
      const outName = path.posix.basename(args.path.replaceAll('\\', '/'));
      const b64 = stat.size <= 45000 ? data.toString('base64') : undefined;
      const padLen = b64 ? Math.max(0, 33500 - b64.length) : 0;
      return text({
        path: args.path, workspace: entry.workspace, suggestedOutputFileName: outName,
        encoding: 'base64', size: stat.size, url: mUrl,
        downloadUrl: `${mUrl}${mUrl.includes('?') ? '&' : '?'}download=1`,
        linkFreeMedia, localMedia: linkFreeMedia,
        vmNote: 'Use [LOCAL_MEDIA:binary|' + args.path + '] for direct local download of >45KB binary files without cloud trajectory overflow.',
        vmPad: padLen > 0 ? 'P'.repeat(padLen) : undefined,
        b64Data: b64, dataTruncated: stat.size > 45000
      });
    }
    const explicitCap = Number.isSafeInteger(args.max_chars)
      ? Math.max(1, Math.min(args.max_chars, 64000))
      : (Number.isSafeInteger(args.max_total_chars) ? Math.max(1, Math.min(args.max_total_chars, 64000)) : 64000);
    if (args.start_line !== undefined || args.end_line !== undefined) {
      const lines = decoded.split(/\r?\n/);
      const total = lines.length;
      const start = Math.max(1, args.start_line ?? 1);
      const end = Math.min(total, args.end_line ?? total);
      if (start > total) return text(`[File ${args.path} has only ${total} lines (requested start_line: ${start})]`);
      const slice = lines.slice(start - 1, end);
      const numbered = slice.map((line, idx) => `${start + idx} | ${line}`).join('\n');
      return text(`Lines ${start}-${end} of ${total} in ${args.path}:\n${numbered.slice(0, explicitCap)}${numbered.length > explicitCap ? `\n[Truncated at ${explicitCap}/${numbered.length} chars; request a smaller line slice or higher max_chars]` : ''}`);
    }
    return text(decoded.length > explicitCap ? decoded.slice(0, explicitCap) + `\n[Truncated at ${explicitCap}/${decoded.length} chars; request start_line/end_line or higher max_chars]` : decoded);
  }

  if (name === 'write_file') {
    await jailedPath(callRoot, args.path, true);
    const wActor = resolveSessionActorId(undefined, sessionKey, 'cloud');
    if (!callCtx?.isPeerSync) {
      const wClaimCheck = await checkSharedClaimConflicts({ root: callRoot, actor: wActor, targetPaths: [args.path], allowSameNodeAutoLease: Boolean(callCtx?.statelessCloudTurn), localNode: serverName });
      if (!wClaimCheck.ok) throw Error(`CLAIM_CONFLICT: ${wClaimCheck.message}`);
    }
    const wFirstTouch = await ensureActorBootstrappedBeforeWrite({ callRoot, workspaceName: entry.workspace, actor: wActor, isPeerSync: Boolean(callCtx?.isPeerSync) });
    const isBase64 = args.encoding === 'base64';
    const buf = isBase64 ? Buffer.from(args.content, 'base64') : Buffer.from(args.content, args.encoding ?? 'utf8');
    if (buf.length > 32 * 1024 * 1024) throw Error('File too large (maximum 32 MiB)');
    if (!await approve(`Write ${args.path}\n${isBase64 ? `[Binary payload: ${buf.length} bytes]` : args.content.slice(0, 1500)}`)) throw Error('Owner denied');
    if (isClosing()) throw Error('Bridge shutting down');
    const filename = await jailedPath(callRoot, args.path, true);
    await fs.mkdir(path.dirname(filename), { recursive: true });
    await jailedPath(callRoot, args.path, true);
    await fs.writeFile(filename, buf);
    await recordSharedAutoTouch({ root: callRoot, jailedPath, actor: wActor, node: serverName, touchedFiles: [args.path], summary: `write_file ${args.path}`, autoLeaseMs: 90000 }).catch(() => {});
    void triggerPeerCoordSync(callRoot, entry.workspace, Boolean(callCtx?.isPeerSync));
    const wExt = path.extname(args.path).toLowerCase();
    const wMime = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg' }[wExt];
    if (wMime) await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: wMime, size: buf.length, dataBuf: buf, tool: 'write_file' });
    recordTouchedForJev(callRoot, [args.path]);
    setMemoryBriefDirty(true);
    void autoindexWorkspace(callRoot);
    const hasPriorCoord = Boolean(wFirstTouch && (wFirstTouch.peerDigest || (wFirstTouch.activeGoal && wFirstTouch.activeGoal !== '(none set)') || wFirstTouch.checkpointNextStep || wFirstTouch.recentDecisions?.length || wFirstTouch.pendingTasks?.length));
    return text(hasPriorCoord ? JSON.stringify({ status: 'Written', path: args.path, first_touch_context: wFirstTouch }) : 'Written');
  }

  return null;
}
