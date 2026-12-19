/**
 * audacity-dsp-engine.mjs — Audacity 3.7.7 Sound-Engineering Presets, Review-to-Macro Compiler & Loudness Analyzer
 * Separated DSP planning & EBU R128 verification module (<220 LOC, zero god-file bloat).
 */
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
export const DEFAULT_SOUND_PRESET = 'podcast';

export const SOUND_ENGINEER_PRESETS = Object.freeze({
  podcast: {
    label: 'Podcast & Cloned Voice (-16 LUFS, -1.5 dBTP)',
    lufs: -16, truePeakDb: -1.5, highPassHz: 80, clickRemoval: false,
    comp: { thresholdDb: -18, kneeWidthDb: 5, compressionRatio: 3, lookaheadMs: 1, attackMs: 15, releaseMs: 140 }
  },
  voiceover: {
    label: 'Clean Studio Voiceover (-18 LUFS, Breath Control)',
    lufs: -18, truePeakDb: -1.5, highPassHz: 85, clickRemoval: false, truncateSilence: true,
    comp: { thresholdDb: -19, kneeWidthDb: 4, compressionRatio: 3.2, lookaheadMs: 1, attackMs: 12, releaseMs: 120 }
  },
  broadcast: {
    label: 'Broadcast / YouTube Loud (-14 LUFS, -1.0 dBTP)',
    lufs: -14, truePeakDb: -1.0, highPassHz: 75, clickRemoval: false,
    comp: { thresholdDb: -16, kneeWidthDb: 5, compressionRatio: 3.5, lookaheadMs: 1, attackMs: 10, releaseMs: 130 }
  },
  music: {
    label: 'Music Bus Glue (-14 LUFS, Stereo Independent)',
    lufs: -14, truePeakDb: -1.0, highPassHz: 30, stereoIndependent: true,
    comp: { thresholdDb: -14, kneeWidthDb: 6, compressionRatio: 2.0, lookaheadMs: 1, attackMs: 25, releaseMs: 180 }
  },
  clean: {
    label: 'Transparent De-Rumble & Normalize (-16 LUFS)',
    lufs: -16, truePeakDb: -1.5, highPassHz: 75, clickRemoval: false, comp: null
  }
});
export const SOUND_PRESETS = SOUND_ENGINEER_PRESETS;

const q = (val) => `"${String(val).replace(/[\r\n\0]+/g, ' ').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const hasNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

export function parseAudioReviewContent(rawText, isJson = false) {
  const txt = String(rawText || '');
  if (isJson || txt.trimStart().startsWith('{')) {
    const j = JSON.parse(txt);
    return { sourcePath: j.sourcePath || j.fileBaseName || '', overallComment: String(j.overallComment || ''), annotations: Array.isArray(j.annotations) ? j.annotations : [] };
  }
  const srcM = txt.match(/-\s*\*\*Source Audio\*\*:\s*`([^`]+)`/i);
  const ovM = txt.match(/##\s*Overall Requirements[^\r\n]*\r?\n+([\s\S]*?)(?=\r?\n##\s+|\s*$)/i);
  const annotations = [];
  const rowRe = /^\|\s*\*\*#(\d+)\*\*\s*\|\s*[^|]+\|\s*`([\d.]+)s(?:\s*[–-]\s*([\d.]+)s)?`[^|]*\|\s*`([^`]+)`\s*\|\s*(.+?)\s*\|$/gm;
  for (const m of txt.matchAll(rowRe)) {
    annotations.push({
      index: Number(m[1]),
      timestampSec: Number(m[2]),
      endTimestampSec: m[3] !== undefined ? Number(m[3]) : null,
      category: m[4].replace(/\\\|/g, '|').trim(),
      comment: m[5].replace(/\\\|/g, '|').trim()
    });
  }
  return { sourcePath: srcM ? srcM[1].trim() : '', overallComment: ovM ? ovM[1].trim() : '', annotations };
}

export function buildMasteringCommands({
  inputPath, outputPath, preset = DEFAULT_SOUND_PRESET, lufs = null, truePeakDb = null, channels = 1, sampleRate = null, trimSilence = false
}) {
  const p = SOUND_ENGINEER_PRESETS[preset] || SOUND_ENGINEER_PRESETS.podcast;
  const targetLufs = hasNum(lufs) ? Number(lufs) : p.lufs;
  const targetTp = hasNum(truePeakDb) ? Number(truePeakDb) : p.truePeakDb;
  const cmds = [`RemoveTracks:`, `Import2: Filename=${q(path.resolve(inputPath))}`];
  if (hasNum(sampleRate) && Number(sampleRate) >= 8000 && Number(sampleRate) <= 192000) cmds.push(`SetProject: Rate=${Math.round(Number(sampleRate))}`);
  cmds.push(`SelectAll:`);
  if (p.highPassHz > 0) cmds.push(`High-passFilter: FREQUENCY=${p.highPassHz} ROLLOFF="dB24"`);
  if (p.clickRemoval) cmds.push(`ClickRemoval:`);
  if (trimSilence || p.truncateSilence) cmds.push(`TruncateSilence: Threshold=-38 Action="Compress Excess Silence" Minimum=0.6 Compress=55 Independent="False"`);
  if (p.comp) {
    const c = p.comp;
    cmds.push('SelectAll:', `Compressor: thresholdDb=${c.thresholdDb} makeupGainDb=0 kneeWidthDb=${c.kneeWidthDb} compressionRatio=${c.compressionRatio} lookaheadMs=${c.lookaheadMs} attackMs=${c.attackMs} releaseMs=${c.releaseMs}`);
  }
  cmds.push('SelectAll:', `LoudnessNormalization: StereoIndependent=${p.stereoIndependent ? '"True"' : '"False"'} LUFSLevel=${targetLufs} DualMono=${p.stereoIndependent ? '"False"' : '"True"'} NormalizeTo=0`);
  cmds.push('SelectAll:', `Limiter: thresholdDb=${targetTp} makeupTargetDb=${targetTp} kneeWidthDb=2 lookaheadMs=1 releaseMs=20`);
  cmds.push('SelectAll:', `Export2: Filename=${q(path.resolve(outputPath))} NumChannels=${Math.max(1, Math.min(2, Number(channels) || 1))}`, `RemoveTracks:`);
  return cmds;
}

export function compileReviewToAudacityCommands({
  inputPath, outputPath, annotations = [], preset = DEFAULT_SOUND_PRESET, applyMaster = true, lufs = null, channels = 1, sampleRate = null
}) {
  const cmds = [`RemoveTracks:`, `Import2: Filename=${q(path.resolve(inputPath))}`];
  if (hasNum(sampleRate) && Number(sampleRate) >= 8000 && Number(sampleRate) <= 192000) cmds.push(`SetProject: Rate=${Math.round(Number(sampleRate))}`);
  const sortedDesc = [...annotations].filter((a) => hasNum(a.timestampSec)).sort((a, b) => Number(b.timestampSec) - Number(a.timestampSec));
  for (const a of sortedDesc) {
    const t0 = Math.max(0, Number(a.timestampSec));
    const hasSpan = hasNum(a.endTimestampSec) && Number(a.endTimestampSec) > t0 + 0.005;
    const t1 = hasSpan ? Number(a.endTimestampSec) : t0 + 0.25;
    const cat = String(a.category || '').toLowerCase(), note = String(a.comment || '');
    const neg = /\b(?:do\s*not|don't|dont|never|no|avoid|keep)\s+(?:cut|delete|remove|trim|silence|mute)\b/i.test(note);
    let effectCmd = null;
    if (hasSpan && !neg && (cat.includes('cut') || cat.includes('trim') || /\b(?:delete|remove|cut)\b/i.test(note))) {
      effectCmd = `Delete:`;
    } else if (hasSpan && !neg && (cat.includes('pause') || cat.includes('silence'))) {
      if (/\b(?:shorten|trim|compress|reduce|tighten)\b/i.test(note)) effectCmd = `TruncateSilence: Threshold=-36 Action="Compress Excess Silence" Minimum=0.25 Compress=50`;
      else if (/\b(?:mute|silence|zero|erase)\b/i.test(note) || cat === 'silence') effectCmd = `Silence:`;
    } else if (cat.includes('speed') || cat.includes('pacing') || cat.includes('tempo') || (hasSpan && /([+-]?\d+(?:\.\d+)?)\s*%\s*(?:faster|slower)/i.test(note))) {
      const m = note.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
      let pct = m ? Number(m[1]) : 10;
      if (/\bslower\b/i.test(note) && pct > 0) pct = -pct;
      effectCmd = `ChangeTempo: Percentage=${Math.max(-50, Math.min(100, pct))} SBSMS="False"`;
    } else if (cat.includes('pitch')) {
      const m = note.match(/([+-]?\d+(?:\.\d+)?)\s*%/);
      if (m) effectCmd = `ChangePitch: Percentage=${Math.max(-50, Math.min(100, Number(m[1])))} SBSMS="False"`;
    } else if (cat.includes('gain') || cat.includes('lufs') || (hasSpan && /([+-]?\d+(?:\.\d+)?)\s*dB\b/i.test(note))) {
      const m = note.match(/([+-]?\d+(?:\.\d+)?)\s*dB\b/i);
      effectCmd = `Amplify: Ratio=${Number(Math.pow(10, (m ? Number(m[1]) : 3) / 20).toFixed(4))} AllowClipping="False"`;
    } else if (cat.includes('eq') || cat.includes('echo') || cat.includes('denoise')) {
      effectCmd = `High-passFilter: FREQUENCY=95 ROLLOFF="dB24"`;
    }
    if (effectCmd) {
      cmds.push(hasSpan ? `SelectTime: Start=${t0.toFixed(4)} End=${t1.toFixed(4)} RelativeTo="ProjectStart"` : `SelectAll:`, effectCmd);
    }
  }
  const masterSliceIdx = (hasNum(sampleRate) && Number(sampleRate) >= 8000 && Number(sampleRate) <= 192000) ? 3 : 2;
  if (applyMaster) cmds.push(...buildMasteringCommands({ inputPath, outputPath, preset, lufs, channels, sampleRate }).slice(masterSliceIdx));
  else cmds.push(`SelectAll:`, `Export2: Filename=${q(path.resolve(outputPath))} NumChannels=${Math.max(1, Math.min(2, Number(channels) || 1))}`, `RemoveTracks:`);
  return cmds;
}

export async function analyzeAudioMetrics(filePath) {
  const abs = path.resolve(filePath), st = await fs.stat(abs);
  try {
    const { stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-nostats', '-i', abs, '-af', 'ebur128=dualmono=true:peak=true', '-f', 'null', '-'], { timeout: 25000, windowsHide: true });
    const iMatch = [...stderr.matchAll(/I:\s*([-\d.]+)\s*LUFS/g)].pop();
    const tpMatch = [...stderr.matchAll(/Peak:\s*([-\d.]+)\s*dBFS/g)].pop();
    const lraMatch = [...stderr.matchAll(/LRA:\s*([-\d.]+)\s*LU/g)].pop();
    const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const srMatch = stderr.match(/(\d{4,6})\s*Hz,\s*(mono|stereo|\d+\s*channels)/i);
    const durationSec = durMatch ? (Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])) : null;
    return { path: abs, bytes: st.size, durationSec: durationSec ? Number(durationSec.toFixed(3)) : null, sampleRate: srMatch ? Number(srMatch[1]) : null, channels: srMatch ? (/mono/i.test(srMatch[2]) ? 1 : 2) : null, integratedLufs: iMatch ? Number(iMatch[1]) : null, truePeakDb: tpMatch ? Number(tpMatch[1]) : null, lraLu: lraMatch ? Number(lraMatch[1]) : null };
  } catch {
    const buf = await fs.readFile(abs);
    if (buf.length >= 44 && buf.toString('ascii', 0, 4) === 'RIFF') {
      let sr = 48000, ch = 1, bits = 16, dataStart = 44, dataLen = buf.length - 44;
      let off = 12;
      while (off + 8 <= buf.length) {
        const cid = buf.toString('ascii', off, off + 4);
        const csz = buf.readUInt32LE(off + 4);
        if (cid === 'fmt ' && off + 24 <= buf.length) {
          ch = buf.readUInt16LE(off + 10) || 1;
          sr = buf.readUInt32LE(off + 12) || 48000;
          bits = buf.readUInt16LE(off + 22) || 16;
        } else if (cid === 'data') {
          dataStart = off + 8;
          dataLen = Math.min(csz, buf.length - dataStart);
          break;
        }
        off += 8 + csz + (csz % 2);
      }
      const bytesPerSample = Math.max(2, Math.floor(bits / 8));
      let sq = 0, pk = 0, cnt = 0;
      for (let i = dataStart; i + bytesPerSample <= dataStart + dataLen; i += bytesPerSample) {
        const v = bits === 24 ? ((buf.readIntLE(i, 3)) / 8388608) : (buf.readInt16LE(i) / 32768);
        sq += v * v;
        if (Math.abs(v) > pk) pk = Math.abs(v);
        cnt++;
      }
      const frames = cnt / Math.max(1, ch);
      const lufsApprox = Number((-0.691 + 10 * Math.log10(Math.max(1e-9, 2 * (sq / Math.max(1, cnt))))).toFixed(1));
      return { path: abs, bytes: st.size, durationSec: Number((frames / Math.max(1, sr)).toFixed(3)), sampleRate: sr, channels: ch, integratedLufs: lufsApprox, truePeakDb: Number((20 * Math.log10(Math.max(1e-6, pk))).toFixed(1)), lraLu: null };
    }
    return { path: abs, bytes: st.size, durationSec: null, sampleRate: null, channels: null, integratedLufs: null, truePeakDb: null, lraLu: null };
  }
}

export async function runFfmpegFallbackMaster({ inputPath, outputPath, preset = DEFAULT_SOUND_PRESET, lufs = null, truePeakDb = null, sampleRate = 48000, annotations = [] }) {
  const p = SOUND_ENGINEER_PRESETS[preset] || SOUND_ENGINEER_PRESETS.podcast;
  const targetLufs = hasNum(lufs) ? Number(lufs) : p.lufs;
  const targetTp = hasNum(truePeakDb) ? Number(truePeakDb) : p.truePeakDb;
  const cuts = annotations.filter((a) => /cut|trim/i.test(String(a.category || '')) && Number(a.endTimestampSec) > Number(a.timestampSec));
  const cutExpr = cuts.length ? [`aselect='${cuts.map((c) => `not(between(t,${Number(c.timestampSec).toFixed(3)},${Number(c.endTimestampSec).toFixed(3)}))`).join('*')}',asetpts=N/SR/TB`] : [];
  const af = [...cutExpr, `highpass=f=${p.highPassHz || 75}`, `acompressor=threshold=-18dB:ratio=3:attack=15:release=140`, `loudnorm=I=${targetLufs}:TP=${targetTp}:LRA=9`, `aresample=${sampleRate || 48000}`].join(',');
  await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-i', path.resolve(inputPath), '-af', af, '-ar', String(sampleRate || 48000), path.resolve(outputPath)], { timeout: 60000, windowsHide: true });
  return { ok: true, engine: 'ffmpeg-fallback' };
}
