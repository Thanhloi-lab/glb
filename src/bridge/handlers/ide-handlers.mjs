/**
 * ide-handlers.mjs — Handlers for check_syntax, read_symbol, snapshot_manager,
 * git_ops, verify_artifact, code_search, code_def, and file_outline.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';
import { text } from '../bridge-schemas.mjs';
import { isSensitiveInternalMediaPath } from '../bridge-fs.mjs';
import { checkPolyglotSyntax, readSymbol, manageSnapshots, runGitOps } from '../../ide/ide-tools.mjs';
import { autoindexWorkspace } from '../../ide/xerj-provider.mjs';
import { evaluateVisualOutput } from '../../eval/visual-eval.mjs';
import { recordSessionVisualEval } from '../../eval/visual-gate.mjs';

export async function handleIdeTools(name, args, ctx) {
  const {
    entry, callRoot, signal, sessionKey,
    jailedPath, approve, isClosing, execHeadless, INTERNAL_SYNTAX_CHECK_TOKEN,
    approvalController, recordRecentMedia, sessionVisualGateMap,
    mediaUrl, studioViewUrl, buildRecentBundleStudioUrl, getXerjProvider
  } = ctx;

  if (name === 'check_syntax') {
    const filename = await jailedPath(callRoot, args.path);
    const checked = await checkPolyglotSyntax({
      root: callRoot,
      path: args.path,
      filename,
      execHeadless: (execArgs, eCtx, sig, val, opts = {}) => execHeadless(execArgs, eCtx, sig, val, { ...opts, capabilityToken: INTERNAL_SYNTAX_CHECK_TOKEN }),
      approve: (msg) => approve(msg),
      closing: isClosing,
      signal,
      context: { root: callRoot, workspace: entry.workspace, callId: entry.id, tool: name }
    });
    return { ...text(checked), isError: !checked.ok };
  }

  if (name === 'read_symbol') {
    if (args.path !== undefined) await jailedPath(callRoot, args.path);
    if (!await approve(`read_symbol ${args.symbol}${args.path ? ' in ' + args.path : ''}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    const found = await readSymbol({ root: callRoot, symbol: args.symbol, path: args.path, context_lines: args.context_lines ?? 2, jailedPath });
    return { ...text(found), isError: found.found === false };
  }

  if (name === 'snapshot_manager') {
    const action = args.action ?? 'list';
    const isRead = ['list', 'diff'].includes(action);
    if (!await approve(isRead ? `snapshot_manager read (${action})` : `snapshot_manager ${action} ${args.snapshotId ?? ''}`.trim()) || isClosing()) {
      throw Error('Owner denied or bridge shutting down');
    }
    return text(await manageSnapshots({ root: callRoot, action, snapshotId: args.snapshotId, paths: args.paths, jailedPath, autoindexWorkspace }));
  }

  if (name === 'git_ops') {
    const action = args.action ?? 'status';
    if (!await approve(`git_ops ${action}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(await runGitOps({
      root: callRoot, action, path: args.path, paths: args.paths, ref: args.ref,
      staged: args.staged, limit: args.limit, context_lines: args.context_lines,
      start_line: args.start_line, end_line: args.end_line, max_chars: args.max_chars,
      jailedPath, signal
    }));
  }

  if (name === 'verify_artifact') {
    const filename = await jailedPath(callRoot, args.path);
    const extension = path.extname(filename).toLowerCase();
    if (!['.html', '.htm', '.glb', '.png', '.jpg', '.jpeg', '.webp', '.svg', '.exe'].includes(extension)) {
      throw Error('Artifact supports HTML, GLB, PNG, JPG, WEBP, SVG and EXE files');
    }
    if (args.renderPath !== undefined) {
      await jailedPath(callRoot, args.renderPath);
      if (!/\.html?$/i.test(args.renderPath)) throw Error('renderPath must be workspace HTML');
    }
    if (args.renderPath !== undefined && extension !== '.glb') throw Error('renderPath is only supported for GLB viewers');
    for (const item of args.bundledData ?? []) {
      await jailedPath(callRoot, item);
      await jailedPath(callRoot, path.join(path.dirname(args.path), item));
    }
    if (extension !== '.exe' && (args.smoke !== undefined || args.args !== undefined || args.bundledData !== undefined)) {
      throw Error('Smoke arguments and bundledData require an EXE');
    }
    if (extension === '.exe' && (args.render !== undefined || args.renderPath !== undefined)) {
      throw Error('Rendering requires a web/3D artifact');
    }
    if (!await approve('Verify artifact ' + JSON.stringify(args)) || isClosing() || signal?.aborted) {
      throw Error('Owner denied or verification cancelled');
    }
    const { inspectArtifact, runPerf } = await import('../../eval/perf.mjs');
    const output = await inspectArtifact({ root: callRoot, path: args.path, minBytes: args.minBytes });
    const structureOk = output.ok;
    const executionContext = { root: callRoot, workspace: entry.workspace, callId: entry.id, tool: name };
    const verificationSignal = AbortSignal.any([approvalController.signal, ...(signal ? [signal] : [])]);

    if (output.ok && extension === '.exe') {
      const bundle = [];
      for (const item of args.bundledData ?? []) {
        const candidate = await jailedPath(callRoot, path.join(path.dirname(args.path), item));
        let found = false;
        try { found = (await fs.stat(candidate)).isFile(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        bundle.push({ path: item, source: found ? 'sidecar' : null });
      }
      const missing = bundle.filter((item) => !item.source).map((item) => item.path.replaceAll('\\', '/'));
      if (missing.length) {
        const script = 'import json,sys\nfrom PyInstaller.archive.readers import CArchiveReader\na=CArchiveReader(sys.argv[1])\nexpected=json.loads(sys.argv[2])\nentries={n.replace(chr(92),"/"):n for n in a.toc}\nprint(json.dumps({"found":[n for n in expected if n in entries and len(a.extract(entries[n]))==a.toc[entries[n]][2]]}))';
        let checked;
        try { checked = await execHeadless({ executable: 'python', args: ['-E', '-P', '-c', script, filename, JSON.stringify(missing)], timeoutMs: args.timeoutMs ?? 5000 }, executionContext, verificationSignal, () => jailedPath(callRoot, args.path)); }
        catch (error) { if (/Owner denied|cancelled|shutting down|Links denied|Path denied/.test(error.message)) throw error; checked = { exitCode: null, timedOut: false, stdout: '', stderr: error.message }; }
        let found = [];
        try { if (checked.exitCode === 0 && !checked.timedOut) { const parsed = JSON.parse(checked.stdout); if (Array.isArray(parsed.found)) found = parsed.found; } } catch {}
        for (const item of bundle) if (found.includes(item.path.replaceAll('\\', '/'))) item.source = 'pyinstaller';
        output.bundleInspection = checked;
      }
      output.bundledData = bundle;
      for (const item of bundle) if (!item.source) output.diagnostics.push({ severity: 'error', message: 'Missing bundled data: ' + item.path });
      if ((args.smoke ?? true) && !output.diagnostics.length) {
        try { output.smoke = await execHeadless({ executable: filename, args: args.args ?? ['--help'], cwd: path.dirname(args.path), timeoutMs: args.timeoutMs ?? 5000 }, executionContext, verificationSignal, () => jailedPath(callRoot, args.path)); }
        catch (error) { if (/Owner denied|cancelled|shutting down|Links denied|Path denied/.test(error.message)) throw error; output.smoke = { exitCode: null, timedOut: false, stdout: '', stderr: error.message }; }
        if (output.smoke.exitCode !== 0 || output.smoke.timedOut) {
          output.diagnostics.push({ severity: 'error', message: output.smoke.timedOut ? 'Smoke check timed out; startup health is unconfirmed' : 'Smoke check exited unsuccessfully' });
        }
      }
    } else if (output.ok && (args.render ?? true)) {
      if (extension === '.glb' && !args.renderPath) {
        output.diagnostics.push({ severity: 'error', message: 'GLB rendering requires renderPath and a viewer readiness assertion; use render:false for structural checks only' });
      } else {
        try {
          output.render = await runPerf({ root: callRoot, url: args.renderPath ?? args.path, signal: verificationSignal, timeoutMs: args.timeoutMs ?? 30000, expectedAsset: extension === '.glb' ? args.path : undefined, requireReady: extension === '.glb' });
          output.diagnostics.push(...output.render.verification.diagnostics);
        } catch (error) {
          if (/Package "playwright" not found|Cannot find module 'playwright'|Executable doesn't exist/i.test(error.message)) {
            output.renderSkipped = 'playwright_unavailable';
          } else {
            output.diagnostics.push({ severity: 'error', message: error.message });
          }
        }
      }
    }
    if (output.ok && ['.html', '.htm', '.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(extension)) {
      try {
        output.visualEvaluation = await evaluateVisualOutput({
          root: callRoot,
          target: args.path,
          category: args.visualCategory || 'auto',
          jailedPath,
          skipBrowserRender: args.render === false || Boolean(output.renderSkipped)
        });
        const inspRel = output.visualEvaluation?.visualInspectPath;
        if (typeof inspRel === 'string' && inspRel && !isSensitiveInternalMediaPath(inspRel)) {
          try {
            const inspFull = await jailedPath(callRoot, inspRel);
            const inspSt = await fs.stat(inspFull);
            const inspBuf = inspSt.size <= 4 * 1024 * 1024 ? await fs.readFile(inspFull) : null;
            await recordRecentMedia({ path: inspRel, filename: inspFull, workspace: entry.workspace, mimeType: 'image/png', size: inspSt.size, dataBuf: inspBuf, tool: 'verify_artifact' });
            output.visualInspectMedia = `[LOCAL_MEDIA:image|${inspRel}?ws=${encodeURIComponent(entry.workspace)}]`;
          } catch {}
        }
        if (args.commercialGate === true && !output.visualEvaluation.commercialReady) {
          output.diagnostics.push({ severity: 'error', message: `Commercial visual gate failed (${output.visualEvaluation.score}/${output.visualEvaluation.minScore}): ${(output.visualEvaluation.defects || []).join('; ') || 'below commercial standard'}` });
        }
        recordSessionVisualEval(sessionVisualGateMap, callRoot, sessionKey, args.path, output.visualEvaluation);
      } catch (veErr) {
        if (args.commercialGate === true) output.diagnostics.push({ severity: 'error', message: veErr.message });
      }
    }
    output.ok = output.ok && !output.diagnostics.some((item) => item.severity === 'error');
    output.scope = { structure: structureOk, rendered: Boolean(output.render?.verification.ok), smokeTested: Boolean(output.smoke && output.smoke.exitCode === 0 && !output.smoke.timedOut) };
    const verifyMediaMimes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ogv': 'video/ogg' };
    if (verifyMediaMimes[extension] && output.ok) {
      const vMime = verifyMediaMimes[extension];
      const vKind = vMime.startsWith('video/') ? 'video' : 'image';
      const mUrl = mediaUrl(args.path, entry.workspace);
      output.url = mUrl.replace(/^https?:\/\/[^/]+/i, '');
      output.linkFreeMedia = `[LOCAL_MEDIA:${vKind}|${args.path}]`;
      output.localMedia = output.linkFreeMedia;
      try {
        const vStat = await fs.stat(filename);
        const mediaBuf = vStat.size <= 4 * 1024 * 1024 ? await fs.readFile(filename) : null;
        await recordRecentMedia({ path: args.path, filename, workspace: entry.workspace, mimeType: vMime, size: vStat.size, dataBuf: mediaBuf, tool: 'verify_artifact' });
      } catch {}
      output.mobileStudioUrl = studioViewUrl([args.path], entry.workspace);
      output.mobileBundleStudioUrl = buildRecentBundleStudioUrl(entry.workspace, [args.path]);
    }
    return { ...text(output), isError: !output.ok };
  }

  if (name === 'code_search') {
    if (!await approve(`code_search ${args.query}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(await getXerjProvider(callRoot).search(args.query, args.limit));
  }
  if (name === 'code_def') {
    if (!await approve(`code_def ${args.symbol}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(await getXerjProvider(callRoot).def(args.symbol));
  }
  if (name === 'file_outline') {
    if (!await approve(`file_outline ${args.path}`) || isClosing()) throw Error('Owner denied or bridge shutting down');
    return text(await getXerjProvider(callRoot).outline(args.path));
  }

  return null;
}
