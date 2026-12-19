/**
 * audio-review-studio.mjs — Millisecond-precision Audio Review & Markdown Specification Engine
 * for Computer MCP (NODE-PRIMARY @Local MCP & NODE-PEER-2 @Local MCP 2).
 *
 * Saves structured `.md` review files (`renders/annotations/<stem>_audio_review_<ts>.md`)
 * alongside `.json` metadata and builds actionable Gemini Cloud Agent prompts.
 */

import path from 'node:path';
import { promises as fs } from 'node:fs';

export const AUDIO_EXTENSIONS = new Set([
  '.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus'
]);

const SCAN_SKIP_DIRS = new Set([
  'node_modules', '.git', '.venv', 'venv', '__pycache__',
  '.agents', '.artifacts', '.bridge', '.sessions', '.worktrees',
  'backups', 'target', 'build', '.next', 'Cache'
]);

export function formatAudioTimecode(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s - hrs * 3600 - mins * 60;
  const wholeSec = Math.floor(rem);
  const ms = Math.min(999, Math.round((rem - wholeSec) * 1000));
  const mm = String(mins).padStart(2, '0');
  const ss = String(wholeSec).padStart(2, '0');
  const mmm = String(ms).padStart(3, '0');
  return hrs > 0 ? `${String(hrs).padStart(2, '0')}:${mm}:${ss}.${mmm}` : `${mm}:${ss}.${mmm}`;
}

export function sanitizeMarkdownRelPath(rawName, fallbackFileName) {
  const trimmed = String(rawName || '').trim().replaceAll('\\', '/').replace(/^\/+/, '');
  if (!trimmed) return `renders/annotations/${fallbackFileName}`;
  const base = path.posix.basename(trimmed)
    .replace(/\.md$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 72);
  if (!base) return `renders/annotations/${fallbackFileName}`;
  return `renders/annotations/${base}.md`;
}

function escapeMdCell(str) {
  return String(str || '').replace(/\|/g, '\\|').replace(/\r?\n+/g, ' ').trim();
}

export function buildAudioReviewMarkdown({
  sourcePath = 'audio.mp3',
  workspace = 'mcp',
  createdAt = new Date().toISOString(),
  durationSec = null,
  overallComment = '',
  annotations = [],
  markdownPath = '',
  annotationsJsonPath = ''
} = {}) {
  const lines = [
    `# Audio Review Specification: \`${sourcePath}\``,
    '',
    `- **Source Audio**: \`${sourcePath}\``,
    `- **Workspace**: \`${workspace}\``,
    ...(durationSec !== null && Number.isFinite(Number(durationSec))
      ? [`- **Track Duration**: \`${formatAudioTimecode(durationSec)}\` (\`${Number(durationSec).toFixed(3)}s\`)`]
      : []),
    `- **Created At**: \`${createdAt}\``,
    `- **Marked Time Points / Segments**: \`${annotations.length}\``,
    ...(markdownPath ? [`- **Review Markdown Path**: \`${markdownPath}\``] : []),
    ...(annotationsJsonPath ? [`- **Structured JSON Path**: \`${annotationsJsonPath}\``] : []),
    '',
    '## Overall Requirements & Global Direction',
    '',
    overallComment && overallComment.trim()
      ? overallComment.trim()
      : '_(No overall global note specified — apply the time-point instructions below.)_',
    '',
    '## Time-Point & Segment Comments (Millisecond Precision)',
    ''
  ];

  if (!annotations.length) {
    lines.push('_(No individual time markers added — apply the Overall Requirements above.)_', '');
  } else {
    lines.push(
      '| # | Time / Range (`MM:SS.mmm`) | Exact Seconds (`s`) | Category | Specific Comment / Action Required |',
      '| :--- | :--- | :--- | :--- | :--- |'
    );
    for (const a of annotations) {
      const tStart = Number(a.timestampSec ?? 0);
      const hasRange = Number.isFinite(Number(a.endTimestampSec)) && Number(a.endTimestampSec) > tStart + 0.004;
      const tEnd = hasRange ? Number(a.endTimestampSec) : null;
      const timeCol = hasRange
        ? `\`${formatAudioTimecode(tStart)} – ${formatAudioTimecode(tEnd)}\``
        : `\`${formatAudioTimecode(tStart)}\``;
      const secCol = hasRange
        ? `\`${tStart.toFixed(3)}s – ${tEnd.toFixed(3)}s\` (\`Δ ${(tEnd - tStart).toFixed(3)}s\`)`
        : `\`${tStart.toFixed(3)}s\``;
      const cat = escapeMdCell(a.category || a.viewLabel || 'Note');
      const note = escapeMdCell(a.comment || '(marked point)');
      lines.push(`| **#${a.index}** | ${timeCol} | ${secCol} | \`${cat}\` | ${note} |`);
    }
    lines.push('', '### Detailed Chronological Notes', '');
    for (const a of annotations) {
      const tStart = Number(a.timestampSec ?? 0);
      const hasRange = Number.isFinite(Number(a.endTimestampSec)) && Number(a.endTimestampSec) > tStart + 0.004;
      const tEnd = hasRange ? Number(a.endTimestampSec) : null;
      const rangeTxt = hasRange
        ? `${formatAudioTimecode(tStart)} → ${formatAudioTimecode(tEnd)} (${tStart.toFixed(3)}s–${tEnd.toFixed(3)}s, span ${(tEnd - tStart).toFixed(3)}s)`
        : `${formatAudioTimecode(tStart)} (${tStart.toFixed(3)}s)`;
      const cat = a.category || a.viewLabel || 'Note';
      lines.push(`- **#${a.index}** @ \`${rangeTxt}\` **[${cat}]**: ${(a.comment || '(marked point)').trim()}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

export function buildAudioFeedbackPrompt({
  sourcePath = 'audio.mp3',
  workspace = 'mcp',
  durationSec = null,
  markdownPath = '',
  annotationsJsonPath = '',
  annotatedImagePath = '',
  overallComment = '',
  annotations = []
} = {}) {
  const durLabel = durationSec !== null && Number.isFinite(Number(durationSec))
    ? ` (duration ${formatAudioTimecode(durationSec)} / ${Number(durationSec).toFixed(3)}s)`
    : '';
  const lines = [
    `User reviewed AUDIO "${sourcePath}"${durLabel} in workspace "${workspace}" with ${annotations.length} precision time marker${annotations.length === 1 ? '' : 's'}:`,
    ...(markdownPath ? [`- Saved Markdown review specification: \`${markdownPath}\``] : []),
    ...(annotationsJsonPath ? [`- Structured timestamps JSON: \`${annotationsJsonPath}\``] : []),
    ...(annotatedImagePath ? [`- Waveform visual callout snapshot: \`${annotatedImagePath}\``] : [])
  ];
  if (overallComment && overallComment.trim()) {
    lines.push(`- **Overall Requirement**: ${overallComment.trim()}`);
  }
  for (const a of annotations) {
    const tStart = Number(a.timestampSec ?? 0);
    const hasRange = Number.isFinite(Number(a.endTimestampSec)) && Number(a.endTimestampSec) > tStart + 0.004;
    const tEnd = hasRange ? Number(a.endTimestampSec) : null;
    const tStr = hasRange
      ? `${formatAudioTimecode(tStart)}–${formatAudioTimecode(tEnd)} (${tStart.toFixed(3)}s..${tEnd.toFixed(3)}s)`
      : `${formatAudioTimecode(tStart)} (${tStart.toFixed(3)}s)`;
    const cat = a.category ? ` [${a.category}]` : '';
    lines.push(`- #${a.index} @ t=${tStr}${cat}: ${a.comment || '(marked point)'}`);
  }
  lines.push(
    `Read "${markdownPath || annotationsJsonPath}" in workspace "${workspace}" and apply all time-point adjustments and overall requirements to "${sourcePath}" using the default Audacity CLI Sound Engineer via dsh_exec (executable: "audacity-cli", args: ["apply-review", "${annotationsJsonPath || markdownPath}", "--in", "${sourcePath}", "--preset", "podcast"], workspace: "${workspace}").`
  );
  return lines.join('\n').slice(0, 7800);
}

export async function discoverWorkspaceAudioCatalog({ root, jailedPath, maxFiles = 80 } = {}) {
  const audioFiles = [];
  const savedReviews = [];

  async function walk(relDir, depth) {
    if (depth > 5 || audioFiles.length >= maxFiles * 2) return;
    const absDir = relDir ? path.join(root, relDir) : root;
    let entries = [];
    try {
      entries = await fs.readdir(absDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const name = ent.name;
      if (name.startsWith('.') && name !== '.') continue;
      const relPath = relDir ? `${relDir}/${name}` : name;
      if (ent.isDirectory()) {
        if (SCAN_SKIP_DIRS.has(name)) continue;
        await walk(relPath, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(name).toLowerCase();
        if (AUDIO_EXTENSIONS.has(ext)) {
          try {
            const safeAbs = await jailedPath(root, relPath, true);
            const st = await fs.stat(safeAbs);
            audioFiles.push({
              path: relPath,
              name,
              size: st.size,
              mtimeMs: Math.round(st.mtimeMs)
            });
          } catch {}
        } else if (relDir === 'renders/annotations' && ext === '.md' && name.includes('review')) {
          try {
            const safeAbs = await jailedPath(root, relPath, true);
            const st = await fs.stat(safeAbs);
            savedReviews.push({
              path: relPath,
              name,
              size: st.size,
              mtimeMs: Math.round(st.mtimeMs)
            });
          } catch {}
        }
      }
    }
  }

  await walk('', 0);
  audioFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);
  savedReviews.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return {
    audioFiles: audioFiles.slice(0, maxFiles),
    savedReviews: savedReviews.slice(0, 30)
  };
}
