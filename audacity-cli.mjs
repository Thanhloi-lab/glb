#!/usr/bin/env node
/**
 * audacity-cli.mjs — Default Audacity 3.7.7 CLI Sound-Engineering Engine for Computer MCP
 * Trusted dsh_exec alias (`audacity-cli` / `audacity`) & programmatic API (`runAudacitySoundEngineer`).
 */
import fsSync from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detectPythonExecutable } from './src/bridge/bridge-schemas.mjs';
import {
  DEFAULT_SOUND_PRESET, SOUND_ENGINEER_PRESETS,
  parseAudioReviewContent, buildMasteringCommands, compileReviewToAudacityCommands,
  analyzeAudioMetrics, runFfmpegFallbackMaster
} from './src/platform/audacity-dsp-engine.mjs';

export { SOUND_ENGINEER_PRESETS as SOUND_PRESETS };

const installDir = path.dirname(fileURLToPath(import.meta.url));
const pipeBridgeScript = path.join(installDir, 'audacity-pipe-bridge.py');
export const DEFAULT_AUDACITY_BIN = process.env.AUDACITY_BIN || String.raw`C:\Program Files\Audacity\Audacity.exe`;

export function runAudacityPipeBatch(payload) {
  const pyBin = detectPythonExecutable();
  return new Promise((resolve) => {
    const child = spawn(pyBin, ['-P', pipeBridgeScript], { cwd: installDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} resolve({ ok: false, error: 'Audacity pipe bridge timed out' }); }, (Number(payload?.timeoutSec || 35) + 5) * 1000);
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.stderr.on('data', (d) => { err += d.toString('utf8'); });
    child.on('close', () => {
      clearTimeout(timer);
      try { resolve(JSON.parse(out.trim())); }
      catch { resolve({ ok: false, error: err.trim() || out.trim() || 'Invalid bridge JSON' }); }
    });
    child.stdin.write(JSON.stringify({ audacityBin: DEFAULT_AUDACITY_BIN, ...payload }));
    child.stdin.end();
  });
}

export async function probeAudacityCli({ live = false } = {}) {
  const binExists = fsSync.existsSync(DEFAULT_AUDACITY_BIN);
  const dllExists = fsSync.existsSync(path.join(path.dirname(DEFAULT_AUDACITY_BIN), 'modules', 'mod-script-pipe.dll'));
  const livePipe = (live && binExists && dllExists)
    ? await runAudacityPipeBatch({ commands: ['Help: Command="LoudnessNormalization"'], timeoutSec: 18 })
    : null;
  return {
    ok: binExists && dllExists && (!live || Boolean(livePipe?.ok)),
    defaultEngine: 'audacity-cli',
    audacityBin: DEFAULT_AUDACITY_BIN,
    audacityInstalled: binExists,
    modScriptPipeInstalled: dllExists,
    presets: Object.keys(SOUND_ENGINEER_PRESETS),
    ...(livePipe ? { livePipe: { ok: livePipe.ok, elapsedMs: livePipe.elapsedMs, coldBoot: livePipe.coldBoot } } : {})
  };
}

export async function runAudacitySoundEngineer({
  mode = 'master', inputPath, outputPath = '', reviewPath = '', annotations = null,
  commands = null, preset = '', lufs = null, truePeakDb = null,
  channels = null, trimSilence = false, closeAfter = false, allowFallback = true, cwd = process.cwd()
} = {}) {
  let parsedRev = null;
  if (reviewPath) {
    const absRev = path.resolve(cwd, reviewPath);
    const rawRev = await fs.readFile(absRev, 'utf8');
    parsedRev = parseAudioReviewContent(rawRev, absRev.toLowerCase().endsWith('.json'));
    if (!inputPath && parsedRev.sourcePath) {
      const candCwd = path.resolve(cwd, parsedRev.sourcePath);
      inputPath = fsSync.existsSync(candCwd) ? candCwd : path.resolve(path.dirname(absRev), parsedRev.sourcePath);
    }
  }
  if (!inputPath) throw new Error('inputPath is required');
  const absIn = path.resolve(cwd, inputPath);
  let resolvedPreset = preset || DEFAULT_SOUND_PRESET;
  if (!preset && parsedRev?.overallComment) {
    if (/-18\s*LUFS/i.test(parsedRev.overallComment)) resolvedPreset = 'voiceover';
    else if (/-14\s*LUFS/i.test(parsedRev.overallComment)) resolvedPreset = 'broadcast';
  }
  const before = await analyzeAudioMetrics(absIn);
  const ch = channels || before.channels || 1;
  const sr = before.sampleRate || 48000;
  const ext = path.extname(absIn) || '.wav';
  let absOut = outputPath ? path.resolve(cwd, outputPath) : absIn.replace(/(\.[^./\\]+)?$/, `_mastered${ext}`);
  if (absOut.toLowerCase() === absIn.toLowerCase()) {
    absOut = absIn.replace(/(\.[^./\\]+)?$/, `_mastered${ext}`);
  }
  await fs.mkdir(path.dirname(absOut), { recursive: true });
  if (fsSync.existsSync(absOut)) await fs.unlink(absOut).catch(() => {});

  const anns = annotations || parsedRev?.annotations || [];
  let batchCmds = commands;
  if (!batchCmds) {
    batchCmds = mode === 'apply-review'
      ? compileReviewToAudacityCommands({ inputPath: absIn, outputPath: absOut, annotations: anns, preset: resolvedPreset, lufs, channels: ch, sampleRate: sr })
      : buildMasteringCommands({ inputPath: absIn, outputPath: absOut, preset: resolvedPreset, lufs, truePeakDb, channels: ch, sampleRate: sr, trimSilence });
  }

  let execRes = await runAudacityPipeBatch({ commands: batchCmds, closeAfter, timeoutSec: 40 });
  const outExists = fsSync.existsSync(absOut) && fsSync.statSync(absOut).size > 128;
  if ((!execRes.ok || !outExists) && allowFallback) {
    const fb = await runFfmpegFallbackMaster({ inputPath: absIn, outputPath: absOut, preset: resolvedPreset, lufs, truePeakDb, sampleRate: sr, annotations: anns });
    execRes = { ...fb, fallbackReason: execRes.error || 'Export missing' };
  }
  const after = fsSync.existsSync(absOut) ? await analyzeAudioMetrics(absOut) : null;
  return {
    ok: Boolean(after && after.bytes > 128), engine: execRes.engine || 'audacity-pipe', preset: resolvedPreset,
    coldBoot: Boolean(execRes.coldBoot), elapsedMs: execRes.elapsedMs ?? null,
    inputPath: absIn, outputPath: absOut, commandsExecuted: batchCmds.length, before, after,
    ...(execRes.fallbackReason ? { fallbackReason: execRes.fallbackReason } : {})
  };
}

function parseCliFlags(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cmd' && i + 1 < argv.length) (flags.cmds ||= []).push(argv[++i]);
    else if (a.startsWith('--')) {
      const k = a.slice(2), nx = argv[i + 1];
      flags[k] = (nx !== undefined && !nx.startsWith('--')) ? argv[++i] : true;
    } else pos.push(a);
  }
  return { pos, flags };
}

export async function runAudacityCliCommand(rawArgv, { cwd = process.cwd() } = {}) {
  const { pos, flags } = parseCliFlags(rawArgv);
  const sub = (pos[0] || 'probe').toLowerCase();
  const resPath = (p) => (p ? path.resolve(cwd, p) : '');
  if (sub === 'probe' || sub === 'doctor') return probeAudacityCli({ live: Boolean(flags.live) });
  if (sub === 'analyze') {
    if (!pos[1]) throw new Error('Usage: audacity-cli analyze <audio-file>');
    return { ok: true, metrics: await analyzeAudioMetrics(resPath(pos[1])) };
  }
  if (sub === 'master') {
    return runAudacitySoundEngineer({
      mode: 'master', inputPath: resPath(pos[1] || flags.in), outputPath: resPath(flags.out || ''),
      preset: flags.preset || '', lufs: flags.lufs, truePeakDb: flags.tp,
      channels: flags.channels, trimSilence: Boolean(flags['trim-silence']), closeAfter: Boolean(flags.close), cwd
    });
  }
  if (sub === 'apply-review') {
    return runAudacitySoundEngineer({
      mode: 'apply-review', reviewPath: resPath(pos[1] || flags.review), inputPath: resPath(flags.in || ''),
      outputPath: resPath(flags.out || ''), preset: flags.preset || '',
      lufs: flags.lufs, closeAfter: Boolean(flags.close), cwd
    });
  }
  if (sub === 'macro') {
    const cleanP = (p) => resPath(p).replace(/[\r\n\0"]+/g, '').replaceAll('\\', '\\\\');
    const cmds = [...(flags.cmds || [])];
    if (flags.in) cmds.unshift('RemoveTracks:', `Import2: Filename="${cleanP(flags.in)}"`);
    if (flags.out) cmds.push(`Export2: Filename="${cleanP(flags.out)}" NumChannels=1`, 'RemoveTracks:');
    return runAudacityPipeBatch({ commands: cmds, closeAfter: Boolean(flags.close) });
  }
  return { ok: false, error: `Unknown subcommand: ${sub}. Expected probe|analyze|master|apply-review|macro` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const out = await runAudacityCliCommand(process.argv.slice(2));
    process.stdout.write(JSON.stringify(out, null, 2) + '\n');
    process.exitCode = out.ok === false ? 1 : 0;
  } catch (err) {
    process.stderr.write(JSON.stringify({ ok: false, error: err?.message || String(err) }) + '\n');
    process.exitCode = 1;
  }
}
