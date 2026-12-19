import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SKYLOS_CODE_EXTENSIONS = new Set([
  '.py', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.go', '.java', '.rs', '.rb', '.php', '.cs', '.cpp', '.c', '.h', '.hpp', '.kt', '.swift', '.sh'
]);
export const SKYLOS_EXCLUDED_DIRS = [
  '.agents', '.artifacts', '.bridge', '.sessions', '.snapshots', '.worktrees', 'ComputerMCP-Portable',
  'Gemini-AutoPilot-Chrome-Plugin', 'renders', 'projects', 'gba_v6_neural_lab', '_v15_biopol_previews',
  'releases', 'design_vault',
  'gemini_cloud_images', 'qwen_studio_outputs', 'qwen_studio_models', 'node_modules',
  '.git', '.svn', '.hg', 'dist', 'build', 'target', '.next', '.nuxt', '.turbo',
  'coverage', '.coverage', 'htmlcov', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.tox', '.venv', 'venv', 'vendor', 'models', 'textures', 'sprites', 'images',
  'recordings', 'logs', 'scratch', 'scratch_cnamp', 'media_showcase', 'photomanip-engine',
  'games', 'qwen-android-apk', 'tmp_qwen_apk_inspect', 'viking_renders', 'audit_clean',
  'audit_clean2', 'Transfers', 'sandbox-image', 'skills'
];

async function isEmbeddedDataUriSecretFalsePositive(rootReal, relPath, lineNo) {
  try {
    const abs = path.resolve(rootReal, relPath);
    const txt = await fs.readFile(abs, 'utf8');
    const line = txt.split(/\r?\n/)[Math.max(0, (Number(lineNo) || 1) - 1)] || '';
    return /data:image\/(?:png|jpeg|jpg|webp|svg\+xml|gif);base64,/i.test(line);
  } catch {
    return false;
  }
}

async function listGitChangedCodeFiles(rootReal, maxFiles = 16) {
  const exclSet = new Set(SKYLOS_EXCLUDED_DIRS);
  const runGit = async (args) => {
    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: rootReal,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
        maxBuffer: 4 * 1024 * 1024
      });
      return String(stdout || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    } catch {
      return [];
    }
  };
  const [tracked, staged, untracked] = await Promise.all([
    runGit(['diff', '--name-only', '--diff-filter=ACMR', 'HEAD']),
    runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR']),
    runGit(['ls-files', '--others', '--exclude-standard'])
  ]);
  const out = [];
  const seen = new Set();
  for (const raw of [...tracked, ...staged, ...untracked]) {
    const norm = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!norm || seen.has(norm)) continue;
    const segs = norm.split('/');
    if (segs.some(s => exclSet.has(s) || s.startsWith('scratch_'))) continue;
    if (!SKYLOS_CODE_EXTENSIONS.has(path.extname(norm).toLowerCase())) continue;
    try {
      const st = await fs.stat(path.resolve(rootReal, norm));
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue;
    } catch {
      continue;
    }
    seen.add(norm);
    out.push(norm);
    if (out.length >= maxFiles) break;
  }
  return out;
}

let cachedSkylosRuntime = null;
let cachedSkylosCheckedAt = 0;
const skylosScanCache = new Map();
const skylosInFlightMap = new Map();

function killSkylosProcessTree(child) {
  if (!child) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      killer.unref();
    } catch {}
  }
  try { child.kill('SIGKILL'); } catch {}
}

export function relativizeSkylosFile(rootReal, rawFile) {
  if (!rawFile || typeof rawFile !== 'string') return '';
  const resolved = path.isAbsolute(rawFile) ? path.normalize(rawFile) : path.resolve(rootReal, rawFile);
  const rel = path.relative(rootReal, resolved).replace(/\\/g, '/');
  if (!rel || rel === '.') return path.basename(resolved);
  return rel.startsWith('..') ? path.basename(resolved) : rel;
}

export async function resolveSkylosRuntime() {
  const nowMs = Date.now();
  if (cachedSkylosRuntime && (cachedSkylosRuntime.available || nowMs - cachedSkylosCheckedAt < 30000)) {
    return cachedSkylosRuntime;
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const candidates = [
    process.env.PYTHON_BIN,
    'C:\\Python314\\python.exe',
    'C:\\Python313\\python.exe',
    'C:\\Python312\\python.exe',
    path.join(localAppData, 'Programs', 'Python', 'Python314', 'python.exe'),
    path.join(localAppData, 'Programs', 'Python', 'Python313', 'python.exe'),
    path.join(localAppData, 'Programs', 'Python', 'Python312', 'python.exe'),
        'C:\\Users\\Public\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
    process.platform === 'win32' ? 'python' : 'python3',
    'python'
  ].filter(Boolean);
  const seen = new Set();
  for (const bin of candidates) {
    const key = bin.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (path.isAbsolute(bin)) {
      try {
        const st = await fs.stat(bin);
        if (!st.isFile()) continue;
      } catch {
        continue;
      }
    }
    const probe = await new Promise(resolve => {
      let out = '';
      let settled = false;
      const done = val => { if (!settled) { settled = true; resolve(val); } };
      let child;
      try {
        child = spawn(bin, ['-E', '-P', '-c', 'import skylos; print(getattr(skylos, "__version__", "unknown"))'], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: { ...process.env, SKYLOS_CUSTOM_RULES: '[]', PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
        });
      } catch {
        return done(null);
      }
      const timer = setTimeout(() => { try { child.kill(); } catch {} done(null); }, 4500);
      child.stdout.on('data', chunk => { out += chunk.toString('utf8'); });
      child.on('error', () => { clearTimeout(timer); done(null); });
      child.on('close', code => {
        clearTimeout(timer);
        done(code === 0 && out.trim() ? out.trim().split(/\r?\n/)[0].trim() : null);
      });
    });
    if (probe) {
      cachedSkylosRuntime = { available: true, pythonBin: bin, version: probe };
      cachedSkylosCheckedAt = nowMs;
      return cachedSkylosRuntime;
    }
  }
  cachedSkylosRuntime = { available: false, pythonBin: null, version: null };
  cachedSkylosCheckedAt = nowMs;
  return cachedSkylosRuntime;
}

export async function execSkylosAnalyzerJson({
  targetAbs,
  cwd,
  conf = 60,
  excludeFolders = SKYLOS_EXCLUDED_DIRS,
  enableSecrets = false,
  enableDanger = false,
  enableQuality = false,
  enableAiDefects = false,
  enableDepHallucinations = false,
  enableSca = false,
  timeoutMs = 45000
}) {
  const runtime = await resolveSkylosRuntime();
  if (!runtime.available) {
    return { ok: false, reason: 'skylos_not_installed' };
  }
  const nowCacheMs = Date.now();
  for (const [k, v] of skylosScanCache.entries()) {
    if (nowCacheMs - v.ts > 25000) skylosScanCache.delete(k);
  }
  const exactKey = `${targetAbs}|${conf}|${enableSecrets ? 1 : 0}|${enableDanger ? 1 : 0}|${enableQuality ? 1 : 0}|${enableAiDefects ? 1 : 0}|${enableDepHallucinations ? 1 : 0}|${enableSca ? 1 : 0}`;
  const supersetFastKey = `${targetAbs}|${conf}|1|1|0|1|0|0`;
  if (skylosScanCache.has(exactKey)) {
    return skylosScanCache.get(exactKey).res;
  }
  if (!enableSecrets && !enableDanger && !enableQuality && !enableAiDefects && !enableDepHallucinations && !enableSca && skylosScanCache.has(supersetFastKey)) {
    return skylosScanCache.get(supersetFastKey).res;
  }
  if (skylosInFlightMap.has(exactKey)) {
    return skylosInFlightMap.get(exactKey);
  }
  if (!enableSecrets && !enableDanger && !enableQuality && !enableAiDefects && !enableDepHallucinations && !enableSca && skylosInFlightMap.has(supersetFastKey)) {
    return skylosInFlightMap.get(supersetFastKey);
  }
  const pyRunner = [
    'import os, sys, json, warnings',
    'from pathlib import Path',
    'warnings.filterwarnings("ignore", category=SyntaxWarning)',
    'cfg = json.loads(sys.argv[1])',
    '_orig_cpu_count = os.cpu_count',
    'os.cpu_count = (lambda: min(8, _orig_cpu_count() or 4)) if cfg.get("full_mode") else (lambda: 1)',
    'import skylos.analyzer as a',
    'from skylos.constants import DEFAULT_EXCLUDE_FOLDERS',
    'ws = Path(cfg["ws_root"]).resolve()',
    'merged_excl_set = set(DEFAULT_EXCLUDE_FOLDERS) | set(cfg["exclude"])',
    'merged_excl = list(merged_excl_set)',
    '_orig_walk = os.walk',
    'def _pruned_walk(top, *args, **kwargs):',
    '  for root, dirs, files in _orig_walk(top, *args, **kwargs):',
    '    dirs[:] = [d for d in dirs if d not in merged_excl_set]',
    '    yield root, dirs, files',
    'os.walk = _pruned_walk',
    '_orig_res = a._resolve_analysis_root',
    'def _clamped_root(p):',
    '  cand = Path(_orig_res(Path(p))).resolve()',
    '  try:',
    '    cand.relative_to(ws)',
    '    return cand',
    '  except ValueError:',
    '    return ws',
    'a._resolve_analysis_root = _clamped_root',
    'try:',
    '  import skylos.agents.center as _ac',
    '  _orig_ac = _ac.resolve_project_root',
    '  _ac.resolve_project_root = lambda p: _clamped_root(_orig_ac(p))',
    'except Exception:',
    '  pass',
    'scan_target = cfg["target"]',
    'if not cfg.get("full_mode"):',
    '  try:',
    '    import skylos.security.agent_instruction_paths as _aip',
    '    _aip.AI_REVIEWER_GLOBS = ()',
    '  except Exception:',
    '    pass',
    '  try:',
    '    import skylos.deadcode.browser_refs as _br',
    '    _br.collect_browser_script_entry_files = lambda *x, **y: set()',
    '    _br.collect_browser_event_handler_refs = lambda *x, **y: []',
    '    _br.collect_mdx_ts_imports = lambda *x, **y: {}',
    '  except Exception:',
    '    pass',
    '  tpath = Path(scan_target)',
    '  try:',
    '    import skylos.analysis.file_processing as _fp',
    '    _orig_ts = _fp.scan_typescript_file',
    '    def _fast_ts(file, fcfg, *, enable_quality_rules=True, enable_danger_rules=True, **kw):',
    '      try:',
    '        if os.path.getsize(str(file)) > 24576:',
    '          enable_quality_rules = False',
    '          enable_danger_rules = False',
    '      except OSError:',
    '        pass',
    '      return _orig_ts(file, fcfg, enable_quality_rules=enable_quality_rules, enable_danger_rules=enable_danger_rules, **kw)',
    '    _fp.scan_typescript_file = _fast_ts',
    '    _orig_pf = _fp.proc_file',
    '    def _fast_pf(f_or_a, mod=None, **kw):',
    '      fpath = f_or_a[0] if isinstance(f_or_a, tuple) else f_or_a',
    '      try:',
    '        if os.path.getsize(str(fpath)) > 24576:',
    '          kw["enable_quality_rules"] = False',
    '          kw["enable_danger_rules"] = False',
    '      except OSError:',
    '        pass',
    '      return _orig_pf(f_or_a, mod, **kw)',
    '    _fp.proc_file = _fast_pf',
    '    a.proc_file = _fast_pf',
    '  except Exception:',
    '    pass',
    '  try:',
    '    import skylos.rules.danger.danger_web.namespace_provenance as _np',
    '    _np.sanitizer_namespace_effects = lambda *x, **y: {}',
    '  except Exception:',
    '    pass',
    '  try:',
    '    import skylos.rules.secrets.secret_decoding as _sd',
    '    _sd.decode_provider_views = lambda *x, **y: ()',
    '  except Exception:',
    '    pass',
    '  try:',
    '    import skylos.rules.config as _rc',
    '    _rc.scan_config_files = lambda *x, **y: []',
    '  except Exception:',
    '    pass',
    '  try:',
    '    import skylos.rules.ai_defect.api_signature_hallucination as _ash',
    '    _ash.scan_python_api_signature_hallucinations = lambda *x, **y: []',
    '  except Exception:',
    '    pass',
    '  a._scan_secret_config_candidates = lambda **kw: []',
    '  if tpath.is_dir():',
    '    disc_files, _ = a.Skylos()._discover_files(str(tpath), merged_excl)',
    '    if len(disc_files) > 12:',
    '      def _keep_fast(p):',
    '        bn = os.path.basename(str(p)).lower()',
    '        if bn.startswith("_") or bn.endswith(".go") or ".test." in bn or ".spec." in bn or bn.startswith("test_") or bn.endswith("_test.py") or bn.startswith("qwen_portrait_studio"):',
    '          return False',
    '        try:',
    '          return os.path.getsize(str(p)) <= (20480 if bn.endswith(".py") else 131072)',
    '        except OSError:',
    '          return False',
    '      filtered = [p for p in disc_files if _keep_fast(p)]',
    '      if len(filtered) > 20:',
    '        filtered.sort(key=lambda p: os.path.getmtime(str(p)) if os.path.exists(str(p)) else 0, reverse=True)',
    '        filtered = filtered[:20]',
    '      if filtered:',
    '        scan_target = [str(p) for p in filtered]',
    'out = a.analyze(',
    '  scan_target,',
    '  conf=cfg["conf"],',
    '  exclude_folders=merged_excl,',
    '  enable_secrets=cfg["secrets"],',
    '  enable_danger=cfg["danger"],',
    '  enable_quality=cfg["quality"],',
    '  enable_ai_defects=cfg["ai_defects"],',
    '  enable_dependency_hallucinations=cfg["dep_hallucinations"],',
    '  enable_sca=cfg["sca"],',
    '  custom_rules_data=[],',
    '  project_config_overrides=(None if cfg.get("full_mode") else {"ignore": ["SKY-D260", "SKY-D266"]}),',
    '  grep_verify=False,',
    '  skip_generated=True',
    ')',
    'sys.stdout.write(out if isinstance(out, str) else json.dumps(out))'
  ].join('\n');
  const payloadJson = JSON.stringify({
    ws_root: cwd,
    target: targetAbs,
    conf,
    exclude: excludeFolders,
    secrets: enableSecrets,
    danger: enableDanger,
    quality: enableQuality,
    ai_defects: enableAiDefects,
    dep_hallucinations: enableDepHallucinations,
    sca: enableSca,
    full_mode: enableDepHallucinations || enableSca
  });
  const runPromise = new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let settled = false;
    const maxBytes = 8 * 1024 * 1024;
    const finish = out => {
      if (!settled) {
        settled = true;
        skylosInFlightMap.delete(exactKey);
        resolve(out);
      }
    };
    let child;
    try {
      child = spawn(runtime.pythonBin, ['-E', '-P', '-c', pyRunner, payloadJson], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          SKYLOS_JOBS: '1',
          SKYLOS_CUSTOM_RULES: '[]',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          NO_COLOR: '1'
        }
      });
    } catch (err) {
      return finish({ ok: false, reason: err.message });
    }
    const timer = setTimeout(() => {
      killSkylosProcessTree(child);
      finish({ ok: false, reason: 'skylos_timeout', timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      if (stdoutBytes < maxBytes) {
        stdout += chunk.toString('utf8');
        stdoutBytes += chunk.length;
      }
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < 16000) stderr += chunk.toString('utf8');
    });
    child.on('error', err => {
      clearTimeout(timer);
      finish({ ok: false, reason: err.message });
    });
    child.on('close', exitCode => {
      clearTimeout(timer);
      const trimmed = stdout.trim();
      const firstBrace = trimmed.indexOf('{');
      const jsonCandidate = firstBrace >= 0 ? trimmed.slice(firstBrace) : trimmed;
      try {
        const data = JSON.parse(jsonCandidate);
        const okRes = { ok: true, exitCode, version: runtime.version, data };
        if (skylosScanCache.size >= 16) {
          const oldest = skylosScanCache.keys().next().value;
          if (oldest) skylosScanCache.delete(oldest);
        }
        skylosScanCache.set(exactKey, { ts: Date.now(), res: okRes });
        finish(okRes);
      } catch {
        finish({
          ok: false,
          exitCode,
          version: runtime.version,
          reason: 'invalid_skylos_json',
          stderr: stderr.slice(0, 1000),
          stdoutPreview: trimmed.slice(0, 600)
        });
      }
    });
  });
  skylosInFlightMap.set(exactKey, runPromise);
  return runPromise;
}

async function execSkylosJson(cliArgs, { cwd, timeoutMs = 45000 } = {}) {
  const runtime = await resolveSkylosRuntime();
  if (!runtime.available) {
    return { ok: false, reason: 'skylos_not_installed' };
  }
  return new Promise(resolve => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let settled = false;
    const maxBytes = 8 * 1024 * 1024;
    const finish = payload => { if (!settled) { settled = true; resolve(payload); } };
    const cliBoot = [
      'import sys, warnings',
      'from pathlib import Path',
      'warnings.filterwarnings("ignore", category=SyntaxWarning)',
      'import skylos.analyzer as a, skylos.cli as c',
      'ws = Path(sys.argv[1]).resolve()',
      '_orig_res = a._resolve_analysis_root',
      'def _clamped(p):',
      '  cand = Path(_orig_res(Path(p))).resolve()',
      '  try:',
      '    cand.relative_to(ws)',
      '    return cand',
      '  except ValueError:',
      '    return ws',
      'a._resolve_analysis_root = _clamped',
      'if hasattr(c, "find_project_root"):',
      '  _orig_find = c.find_project_root',
      '  c.find_project_root = lambda p: str(_clamped(_orig_find(p)))',
      'try:',
      '  import skylos.agents.center as _ac',
      '  _orig_ac = _ac.resolve_project_root',
      '  _ac.resolve_project_root = lambda p: _clamped(_orig_ac(p))',
      'except Exception:',
      '  pass',
      'sys.argv = ["skylos", *sys.argv[2:]]',
      'c.main()'
    ].join('\n');
    let child;
    try {
      child = spawn(runtime.pythonBin, ['-E', '-P', '-c', cliBoot, cwd, ...cliArgs], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          SKYLOS_JOBS: '1',
          SKYLOS_CUSTOM_RULES: '[]',
          PYTHONUTF8: '1',
          PYTHONIOENCODING: 'utf-8',
          NO_COLOR: '1'
        }
      });
    } catch (err) {
      return finish({ ok: false, reason: err.message });
    }
    const timer = setTimeout(() => {
      killSkylosProcessTree(child);
      finish({ ok: false, reason: 'skylos_timeout', timedOut: true });
    }, timeoutMs);
    child.stdout.on('data', chunk => {
      if (stdoutBytes < maxBytes) {
        stdout += chunk.toString('utf8');
        stdoutBytes += chunk.length;
      }
    });
    child.stderr.on('data', chunk => {
      if (stderr.length < 16000) stderr += chunk.toString('utf8');
    });
    child.on('error', err => {
      clearTimeout(timer);
      finish({ ok: false, reason: err.message });
    });
    child.on('close', exitCode => {
      clearTimeout(timer);
      const trimmed = stdout.trim();
      const firstBrace = trimmed.indexOf('{');
      const jsonCandidate = firstBrace >= 0 ? trimmed.slice(firstBrace) : trimmed;
      try {
        const data = JSON.parse(jsonCandidate);
        finish({ ok: true, exitCode, version: runtime.version, data });
      } catch {
        finish({
          ok: false,
          exitCode,
          version: runtime.version,
          reason: 'invalid_skylos_json',
          stderr: stderr.slice(0, 1000),
          stdoutPreview: trimmed.slice(0, 600)
        });
      }
    });
  });
}

export async function runSkylosVerify({
  root,
  paths = [],
  confidence = 60,
  limit = 25,
  jailedPath
}) {
  const rootReal = await fs.realpath(root);
  const conf = Number.isSafeInteger(confidence) ? Math.max(0, Math.min(100, confidence)) : 60;
  const cap = Math.min(100, Math.max(1, Number(limit) || 25));
  const uniqueRelPaths = [];
  const seen = new Set();
  for (const rel of paths) {
    if (typeof rel !== 'string' || !rel.trim()) continue;
    const norm = rel.replace(/\\/g, '/');
    if (seen.has(norm)) continue;
    if (norm !== '.' && !SKYLOS_CODE_EXTENSIONS.has(path.extname(norm).toLowerCase())) continue;
    seen.add(norm);
    uniqueRelPaths.push(norm);
    if (uniqueRelPaths.length >= 8) break;
  }
  if (uniqueRelPaths.length === 0) {
    return {
      engine: 'skylos-verify',
      skipped: true,
      reason: 'no_supported_code_files',
      filesChecked: [],
      totalFindings: 0,
      findings: []
    };
  }
  const runtime = await resolveSkylosRuntime();
  if (!runtime.available) {
    return {
      engine: 'skylos-verify',
      skipped: true,
      reason: 'skylos_not_installed',
      filesChecked: uniqueRelPaths,
      totalFindings: 0,
      findings: []
    };
  }
  const excludeFolderArgs = SKYLOS_EXCLUDED_DIRS.flatMap(d => ['--exclude-folder', d]);
  const aggregated = [];
  const checked = [];
  let worstStatus = 'pass';
  const concurrency = Math.min(4, uniqueRelPaths.length);
  const perFileResults = new Array(uniqueRelPaths.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < uniqueRelPaths.length) {
      const idx = cursor++;
      const relPath = uniqueRelPaths[idx];
      const absTarget = jailedPath ? await jailedPath(root, relPath) : path.resolve(rootReal, relPath);
      const res = await execSkylosJson(
        [
          'verify',
          absTarget,
          '--format', 'json',
          '--no-dependency-hallucinations',
          '--no-behavior',
          '--no-fail',
          '--confidence', String(conf),
          ...excludeFolderArgs
        ],
        { cwd: rootReal, timeoutMs: 30000 }
      );
      const fileFindings = [];
      let fileFailed = false;
      if (res.ok && res.data) {
        for (const f of res.data.findings ?? []) {
          const fileOut = relativizeSkylosFile(rootReal, f.range?.file || relPath);
          const lineNo = f.range?.start_line ?? f.line ?? 1;
          if ((f.rule_id === 'SKY-S101' || f.category === 'secret') && await isEmbeddedDataUriSecretFalsePositive(rootReal, relPath, lineNo)) {
            continue;
          }
          fileFindings.push({
            path: fileOut,
            line: lineNo,
            endLine: f.range?.end_line ?? f.range?.start_line ?? 1,
            rule_id: f.rule_id || 'SKYLOS',
            severity: f.severity || 'MEDIUM',
            category: f.category || 'quality',
            vibe_category: f.vibe_category || undefined,
            ai_likelihood: f.ai_likelihood || undefined,
            confidence: f.confidence ?? conf,
            message: f.message || '',
            suggested_fix: f.suggested_fix || f.fix || undefined
          });
        }
        if (res.data.status === 'fail' && fileFindings.length > 0) fileFailed = true;
      }
      perFileResults[idx] = { relPath, fileFindings, fileFailed };
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  for (const item of perFileResults) {
    if (!item) continue;
    checked.push(item.relPath);
    if (item.fileFailed) worstStatus = 'fail';
    aggregated.push(...item.fileFindings);
  }
  return {
    engine: `skylos-verify-${runtime.version}`,
    status: worstStatus,
    filesChecked: checked,
    totalFindings: aggregated.length,
    findings: aggregated.slice(0, cap)
  };
}

export async function runSkylosAudit({
  root,
  auditMode = 'fast',
  targetPath = '.',
  confidence = 60,
  limit = 25,
  jailedPath
}) {
  const cleanMode = String(auditMode || 'fast').trim().toLowerCase();
  if (!['fast', 'full', 'diff', 'defend', 'verify'].includes(cleanMode)) {
    throw Error(`Invalid code_audit mode: ${auditMode}`);
  }
  if (cleanMode === 'verify') {
    const vRes = await runSkylosVerify({
      root,
      paths: [targetPath || '.'],
      confidence,
      limit,
      jailedPath
    });
    return { mode: 'code_audit', auditMode: 'verify', ...vRes };
  }
  const rootReal = await fs.realpath(root);
  const safeTargetAbs = jailedPath ? await jailedPath(root, targetPath || '.') : path.resolve(rootReal, targetPath || '.');
  const conf = Number.isSafeInteger(confidence) ? Math.max(0, Math.min(100, confidence)) : 60;
  const cap = Math.min(100, Math.max(1, Number(limit) || 25));

  if (cleanMode === 'defend') {
    const res = await execSkylosJson(
      [
        'defend',
        safeTargetAbs,
        '--json',
        '--owasp-framework', 'agentic',
        '--exclude', ...SKYLOS_EXCLUDED_DIRS
      ],
      { cwd: rootReal, timeoutMs: 45000 }
    );
    if (!res.ok) {
      return { mode: 'code_audit', auditMode: 'defend', ok: false, reason: res.reason };
    }
    const raw = res.data || {};
    return {
      mode: 'code_audit',
      auditMode: 'defend',
      ok: true,
      engine: `skylos-defend-${res.version}`,
      owaspFramework: raw.owasp_framework || 'agentic',
      summary: raw.summary || {},
      findings: (raw.findings ?? []).slice(0, cap).map(f => ({
        path: relativizeSkylosFile(rootReal, f.file || f.path || ''),
        line: f.line ?? 1,
        rule_id: f.rule_id || f.plugin || 'DEFEND',
        severity: f.severity || 'MEDIUM',
        owasp_id: f.owasp_id || f.owasp || undefined,
        message: f.message || f.description || '',
        fix: f.fix || f.remediation || undefined
      }))
    };
  }

  let res;
  if (cleanMode === 'diff') {
    const changedFiles = await listGitChangedCodeFiles(rootReal, 16);
    if (changedFiles.length === 0) {
      return {
        mode: 'code_audit',
        auditMode: 'diff',
        ok: true,
        engine: 'skylos-diff-scoped',
        status: 'pass',
        filesChecked: [],
        totalFindings: 0,
        findings: []
      };
    }
    const vRes = await runSkylosVerify({
      root: rootReal,
      paths: changedFiles,
      confidence: conf,
      limit: cap,
      jailedPath
    });
    return {
      mode: 'code_audit',
      auditMode: 'diff',
      ok: !vRes.skipped || vRes.reason === 'no_supported_code_files',
      ...vRes
    };
  } else {
    res = await execSkylosAnalyzerJson({
      targetAbs: safeTargetAbs,
      cwd: rootReal,
      conf,
      excludeFolders: SKYLOS_EXCLUDED_DIRS,
      enableSecrets: true,
      enableDanger: true,
      enableQuality: cleanMode === 'full',
      enableAiDefects: true,
      enableDepHallucinations: cleanMode === 'full',
      enableSca: cleanMode === 'full',
      timeoutMs: cleanMode === 'full' ? 180000 : 90000
    });
  }
  if (!res.ok) {
    return { mode: 'code_audit', auditMode: cleanMode, ok: false, reason: res.reason };
  }
  const raw = res.data || {};
  const mapFinding = f => ({
    path: relativizeSkylosFile(rootReal, f.file || f.basename || ''),
    line: f.line ?? 1,
    rule_id: f.rule_id || 'SKYLOS',
    severity: f.severity || 'MEDIUM',
    title: f.title || f.kind || undefined,
    message: f.message || f.title || '',
    fix: f.fix || f.suggested_fix || undefined,
    blocking: Boolean(f.blocking)
  });

  const computedSummary = raw.issue_summary?.by_category ?? {
    security: (raw.danger ?? raw.vulnerabilities ?? []).length,
    secrets: (raw.secrets ?? []).length,
    dependencies: cleanMode === 'full' ? (raw.sca ?? raw.dependencies ?? []).length : null,
    ai_defects: (raw.ai_defects ?? []).length,
    quality: (raw.quality ?? []).length,
    dead_code:
      (raw.unused_functions ?? []).length +
      (raw.unused_imports ?? []).length +
      (raw.unused_classes ?? []).length +
      (raw.unused_variables ?? []).length +
      (raw.unused_files ?? []).length
  };

  return {
    mode: 'code_audit',
    auditMode: cleanMode,
    ok: true,
    engine: `skylos-${res.version}`,
    verdict: raw.issue_summary?.verdict ?? raw.assessment?.risk ?? null,
    issueSummary: computedSummary,
    topRisks: (raw.top_risks ?? []).slice(0, cap).map(mapFinding),
    security: (raw.danger ?? raw.vulnerabilities ?? []).slice(0, cap).map(mapFinding),
    secrets: (raw.secrets ?? []).slice(0, cap).map(s => ({
      path: relativizeSkylosFile(rootReal, s.file || ''),
      line: s.line ?? 1,
      rule_id: s.rule_id || 'SKY-S101',
      severity: s.severity || 'CRITICAL',
      provider: s.provider || 'generic',
      preview: s.preview || '[REDACTED]',
      message: s.message || 'Hardcoded secret detected',
      fix: s.fix || undefined
    })),
    aiDefects: (raw.ai_defects ?? []).slice(0, cap).map(mapFinding),
    quality: (raw.quality ?? []).slice(0, cap).map(mapFinding),
    suppressedReview: (raw.suppressed ?? []).slice(0, Math.min(10, cap)).map(mapFinding),
    deadCodeSummary: {
      unusedFunctions: (raw.unused_functions ?? []).length,
      unusedImports: (raw.unused_imports ?? []).length,
      unusedClasses: (raw.unused_classes ?? []).length,
      unusedVariables: (raw.unused_variables ?? []).length,
      unusedFiles: (raw.unused_files ?? []).length
    },
    architectureMetrics: raw.architecture_metrics?.system_metrics ?? null
  };
}

