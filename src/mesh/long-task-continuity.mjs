import path from 'node:path';
import { promises as fs } from 'node:fs';

export const STUDIO_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp']);
export const STUDIO_VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.ogv']);
export const STUDIO_AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.opus']);
export const STUDIO_MODEL_EXTS = new Set(['.glb', '.obj']);
export const STUDIO_PDF_EXTS = new Set(['.pdf']);
export const STUDIO_DOC_EXTS = new Set([
  '.md', '.markdown', '.txt', '.log', '.json', '.jsonl', '.csv', '.tsv',
  '.yaml', '.yml', '.toml', '.ini', '.xml', '.py', '.mjs', '.js', '.ts',
  '.tsx', '.jsx', '.css', '.go', '.rs', '.c', '.cpp', '.h', '.java',
  '.kt', '.sql', '.sh', '.ps1', '.tex'
]);

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.agents', '.artifacts', '.bridge', '.sessions',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.cache', 'dist', 'build',
  '.worktrees', '.next', '.turbo'
]);

export function classifyStudioItemKind(filePath, { forceDocument = false } = {}) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (STUDIO_MODEL_EXTS.has(ext)) return 'model';
  if (STUDIO_VIDEO_EXTS.has(ext)) return 'video';
  if (STUDIO_AUDIO_EXTS.has(ext)) return 'audio';
  if (STUDIO_PDF_EXTS.has(ext)) return 'pdf';
  if (STUDIO_DOC_EXTS.has(ext)) return 'document';
  if ((ext === '.html' || ext === '.htm') && !forceDocument) return 'threejs';
  if (ext === '.html' || ext === '.htm') return 'document';
  if (STUDIO_IMAGE_EXTS.has(ext)) return 'image';
  return 'image';
}

export async function discoverWorkspaceStudioItems(wsRoot, { limit = 48, isSensitiveInternalMediaPath = () => false } = {}) {
  const found = [];
  const maxDepth = 4;
  let visited = 0;

  async function walk(dir, relPrefix, depth) {
    if (depth > maxDepth || visited > 3500) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (++visited > 3500) break;
      const name = ent.name;
      const low = name.toLowerCase();
      if (low.startsWith('.env') || low.includes('secret') || low.includes('credential')) continue;
      if (ent.isSymbolicLink()) continue;
      const rel = relPrefix ? `${relPrefix}/${name}` : name;
      if (isSensitiveInternalMediaPath(rel)) continue;
      const full = path.join(dir, name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(low) || low.startsWith('.mcp')) continue;
        await walk(full, rel, depth + 1);
      } else if (ent.isFile()) {
        const ext = path.extname(low);
        const supported =
          STUDIO_IMAGE_EXTS.has(ext) ||
          STUDIO_VIDEO_EXTS.has(ext) ||
          STUDIO_AUDIO_EXTS.has(ext) ||
          STUDIO_MODEL_EXTS.has(ext) ||
          STUDIO_PDF_EXTS.has(ext) ||
          STUDIO_DOC_EXTS.has(ext);
        if (!supported) continue;
        try {
          const st = await fs.stat(full);
          if (st.size <= 0 || st.size > 256 * 1024 * 1024) continue;
          const priorityBonus = rel.startsWith('renders/') ? 2e11 : (STUDIO_MODEL_EXTS.has(ext) || STUDIO_VIDEO_EXTS.has(ext) ? 1e11 : 0);
          found.push({
            path: rel,
            kind: classifyStudioItemKind(rel),
            size: st.size,
            mtimeMs: st.mtimeMs,
            sortScore: st.mtimeMs + priorityBonus
          });
        } catch {}
      }
    }
  }

  await walk(wsRoot, '', 0);
  found.sort((a, b) => b.sortScore - a.sortScore);

  // Balance media categories so a folder with 200 code files still surfaces images, videos, 3D models, and top docs!
  const buckets = { image: [], video: [], model: [], pdf: [], document: [], audio: [] };
  for (const item of found) {
    const b = buckets[item.kind] || buckets.image;
    b.push(item);
  }
  const picked = [];
  const seen = new Set();
  const pushFrom = (arr, cap) => {
    for (const it of arr) {
      if (picked.length >= limit || cap <= 0) break;
      if (seen.has(it.path)) continue;
      seen.add(it.path);
      picked.push(it);
      cap -= 1;
    }
  };
  pushFrom(buckets.image, 16);
  pushFrom(buckets.model, 8);
  pushFrom(buckets.video, 8);
  pushFrom(buckets.pdf, 6);
  pushFrom(buckets.document, 10);
  pushFrom(buckets.audio, 4);
  pushFrom(found, limit - picked.length);
  return picked.slice(0, limit);
}

export function buildDocumentReviewMarkdown({
  sourcePath,
  workspace,
  mediaKind = 'document',
  createdAt,
  overallComment = '',
  annotations = [],
  markdownPath = '',
  annotationsJsonPath = ''
}) {
  const lines = [
    `# Document Review Specification — \`${sourcePath}\``,
    '',
    `- **Workspace:** \`${workspace}\``,
    `- **Kind:** \`${mediaKind}\``,
    `- **Created:** \`${createdAt}\``,
    ...(markdownPath ? [`- **Review Markdown:** \`${markdownPath}\``] : []),
    ...(annotationsJsonPath ? [`- **Structured JSON:** \`${annotationsJsonPath}\``] : []),
    ''
  ];
  if (overallComment) {
    lines.push('## Overall Review Summary', '', overallComment, '');
  }
  lines.push(`## Line & Section Annotations (${annotations.length})`, '');
  if (!annotations.length) {
    lines.push('_No line-specific markers added._', '');
  } else {
    for (const a of annotations) {
      const loc = a.lineStart
        ? (a.lineEnd && a.lineEnd !== a.lineStart ? `Lines ${a.lineStart}–${a.lineEnd}` : `Line ${a.lineStart}`)
        : (a.page ? `Page ${a.page}` : (a.viewLabel || 'Section'));
      lines.push(`### #${a.index} · ${loc}`);
      if (a.excerpt) {
        lines.push('```text', String(a.excerpt).slice(0, 600), '```');
      }
      lines.push(`- **Requested Change / Note:** ${a.comment || '(flagged for review)'}`, '');
    }
  }
  return lines.join('\n');
}

export function attachLiveJobTelemetry(job, { now = Date.now } = {}) {
  if (!job || typeof job !== 'object') return job;
  job.stdoutTail ??= '';
  job.stderrTail ??= '';
  job.outputLines ??= 0;
  job.lastOutputAt ??= job.createdAt || now();
  return job;
}

export function recordLiveJobOutput(job, stream, lineText, { redact = (x) => x, now = Date.now } = {}) {
  if (!job || job.status !== 'running' || typeof lineText !== 'string') return;
  const clean = redact(lineText);
  job.outputLines = (Number(job.outputLines) || 0) + 1;
  job.lastOutputAt = now();
  if (stream === 'stderr') {
    job.stderrTail = `${job.stderrTail ? job.stderrTail + '\n' : ''}${clean}`.slice(-900);
  } else {
    job.stdoutTail = `${job.stdoutTail ? job.stdoutTail + '\n' : ''}${clean}`.slice(-1400);
  }
}

export async function writeContinuationBrief({
  root,
  workspace = 'mcp',
  goal = '',
  summary = '',
  nextStep = '',
  verification = '',
  runningJobs = [],
  pendingTasks = [],
  jailedPath,
  redact = (x) => x,
  now = Date.now
}) {
  if (!root) return null;
  const target = jailedPath ? await jailedPath(root, '.agents/CONTINUATION_BRIEF.md') : path.join(root, '.agents', 'CONTINUATION_BRIEF.md');
  await fs.mkdir(path.dirname(target), { recursive: true });
  const iso = new Date(now()).toISOString();
  const lines = [
    `# GLB Long-Task Continuation Brief (\`${workspace}\`)`,
    `Updated: \`${iso}\``,
    '',
    `## Active Goal`,
    redact(String(goal || '(unspecified goal)').slice(0, 800)),
    '',
    `## Latest Verified Progress`,
    redact(String(summary || '(in progress)').slice(0, 1200)),
    ...(verification ? ['', `**Verification:** ${redact(String(verification).slice(0, 600))}`] : []),
    '',
    `## Immediate Next Step`,
    redact(String(nextStep || 'Inspect TASK_PLAN.md and continue next unchecked item').slice(0, 1000))
  ];
  if (runningJobs.length > 0) {
    lines.push('', '## Active Background Jobs');
    for (const j of runningJobs.slice(0, 8)) {
      lines.push(`- \`${j.jobId}\` (${j.status}, elapsed ${Math.round(((now() - (j.createdAt || now())) / 1000))}s) — poll via \`native_job_status\``);
    }
  }
  if (pendingTasks.length > 0) {
    lines.push('', '## Remaining Checklist Items (`TASK_PLAN.md`)');
    for (const t of pendingTasks.slice(0, 10)) {
      lines.push(`- ${redact(String(t).slice(0, 220))}`);
    }
  }
  lines.push(
    '',
    '## 1-Call Resume Command',
    `\`workspace_bootstrap({ workspace: "${workspace}", compact: true })\``,
    ''
  );
  const content = lines.join('\n');
  await fs.writeFile(target, content, 'utf8');
  return content;
}

export async function readContinuationBrief(root, jailedPath) {
  try {
    const target = jailedPath ? await jailedPath(root, '.agents/CONTINUATION_BRIEF.md', false) : path.join(root, '.agents', 'CONTINUATION_BRIEF.md');
    return (await fs.readFile(target, 'utf8')).slice(0, 3600);
  } catch {
    return null;
  }
}
