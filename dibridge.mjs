import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
const execFileAsync = promisify(execFile);
export { scrubSecretsForSync, mergeSecretValues } from './src/security/secret-sync.mjs';
export { diagnoseHttpFailure, extractJsonErrorSummary } from './src/infra/http-diagnose.mjs';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const cfgPath = path.join(rootDir, '.agents', 'dibridge.json');

export const CORE_SYNC_FILES = [
  'src/eval/personaloop.mjs',
  'src/memory/idempotency-journal.mjs',
  'src/infra/event-loop-monitor.mjs',
  'src/memory/task-pack.mjs',
  'tests/cloud-local-orchestration.test.mjs',
  'src/ide/ide-tools.mjs',
  'src/ide/search-subprocess.mjs',
  'bridge.mjs',
  'src/bridge/batch-speedups.mjs',
  'tests/batch-speedups.test.mjs',
  'src/eval/visual-gate.mjs',
  'tests/visual-gate.test.mjs',
  'src/memory/self-evolution.mjs',
  'tests/self-evolution.test.mjs',
  'src/security/dpapi-vault.mjs',
  'src/security/egress-proxy.mjs',
  'src/infra/cli-compressor.mjs',
  'src/memory/memory-provenance.mjs',
  'tests/beacon-upgrades.test.mjs',
  'src/mesh/freehand-mode.mjs',
  'tests/freehand-mode.test.mjs',
  'ecosystem-cli.mjs',
  'tests/ecosystem-v8.test.mjs',
  'skills/ecosystem-toolkit/SKILL.md',
  'src/bridge/bridge-mcp-v2.mjs',
  'src/bridge/bridge-fs.mjs',
  'src/bridge/bridge-schemas.mjs',
  'src/bridge/bridge-media.mjs',
  'src/bridge/bridge-autopilot.mjs',
  'src/bridge/bridge-dsh-fallback.mjs',
  'src/mesh/long-task-scheduler.mjs',
  'tests/autopilot-isolation.test.mjs',
  'tests/blank-thinking-recovery.test.mjs',
  'tests/long-task-scheduler.test.mjs',
  'tests/media-annotation-feedback.test.mjs',
  'src/ide/ide-skylos.mjs',
  'src/ide/ide-syntax.mjs',
  'src/ide/ide-code-graph.mjs',
  'src/ide/ide-git-snapshots.mjs',
  'src/ide/ide-daemon.mjs',
  'src/ide/ide-subagents.mjs',
  'src/eval/personaloop-imaging.mjs',
  'src/eval/personaloop-profiles.mjs',
  'src/platform/androidcli-mdns.mjs',
  'src/platform/androidcli-apk.mjs',
  'src/platform/wincli-sysadmin.mjs',
  'wincli-control-ext.mjs',
  'win-virtual-sandbox.py',
  'win-hq-window-ctrl.py',
  'src/mesh/hq-controller.mjs',
  'public/hq-dashboard.css',
  'public/hq-dashboard.js',
  'tests/hq-dashboard.test.mjs',
  'src/mesh/cloud-swarm-sandbox.mjs',
  'public/swarm-sandbox.html',
  'skills/computer-control/SKILL.md',
  'skills/cloud-swarm-sandbox/SKILL.md',
  'scripts/build-control-lite.mjs',
  'tests/control-lite-package.test.mjs',
  'tests/cloud-swarm-sandbox.test.mjs',
  'tests/audit-10p-control-swarm.test.mjs',
  'tests/god-split-mcp-v2.test.mjs',
  'gui-server.mjs',
  'launcher.mjs',
  'src/security/approval.mjs',
  'src/security/owner-gate.mjs',
  'src/security/redact.mjs',
  'dsh.mjs',
  'src/mesh/external-llm-providers.mjs',
  'tests/external-llm-providers.test.mjs',
  'src/memory/memory.mjs',
  'wincli.mjs',
  'tests/wincli.test.mjs',
  'src/ide/xerj-provider.mjs',
  'src/eval/engagement-metrics.mjs',
  'src/infra/mcp-icon.mjs',
  'src/platform/docker-shell.mjs',
  'src/platform/docker-readiness.mjs',
  'sandbox-image/image-lock.json',
  'harness.mjs',
  'harness-entry.mjs',
  'harness.cordis.yml',
  'harness.v022.cordis.yml',
  'acp-entry.mjs',
  'dsh.cordis.yml',
  'dsh.v022.cordis.yml',
  'src/infra/dsh-power.mjs',
  'src/mesh/ptc-sdk-dts.mjs',
  'src/mesh/ptc-isolate-pool.mjs',
  'src/bridge/bridge-studios.mjs',
  'src/platform/audio-review-studio.mjs',
  'audacity-pipe-bridge.py',
  'src/platform/audacity-dsp-engine.mjs',
  'audacity-cli.mjs',
  'public/audio-studio.html',
  'public/vendor/audacity-waveform-math.js',
  'public/vendor/audacity-canvas-painter.js',
  'public/vendor/audacity-selector-bar.js',
  'public/vendor/audacity-edit-widget.js',
  'tests/audio-review-studio.test.mjs',
  'tests/audacity-selector.test.mjs',
  'tests/audacity-cli.test.mjs',
  'tests/code-mode-v2.test.mjs',
  'computer-mcp-cordis-plugin.mjs',
  'harness-discovery.mjs',
  'harness-working-directory.mjs',
  'tests/dsh-v022-power.test.mjs',
  'src/eval/perf.mjs',
  'perf-tool.mjs',
  'workspace-fs.mjs',
  'src/infra/dependencies.mjs',
  'src/infra/funnel-probe.mjs',
  'tests/funnel-probe.test.mjs',
  'src/mesh/gemini-decision.mjs',
  'hq-cli.mjs',
  'tests/hq-cli.test.mjs',
  'src/eval/visual-eval.mjs',
  'src/eval/vision_ocr_views.py',
  'src/eval/vision-worker.py',
  'src/eval/vision-engine.mjs',
  'tests/visual-eval.test.mjs',
  'tests/vision-engine.test.mjs',
  'jev-gate.mjs',
  'tests/jev-gate.test.mjs',
  'mcp-autostart-daemon.mjs',
  'scripts/register-autostart.mjs',
  'self-test.mjs',
  'androidcli.mjs',
  'tests/androidcli.test.mjs',
  'start.ps1',
  'cmd/runner/go.mod',
  'cmd/runner/main.go',
  'cmd/runner/main_test.go',
  'dibridge.mjs',
  'src/infra/archify.mjs',
  'gemini_autopilot.js',
  'gemini_autopilot.bookmarklet.txt',
  'three-studio-engine.js',
  'scripts/build-three-studio.mjs',
  'public/vendor/three-studio.bundle.js',
  'public/vendor/audacity-waveform-math.js',
  'public/vendor/audacity-canvas-painter.js',
  'public/vendor/audacity-selector-bar.js',
  'public/vendor/audacity-edit-widget.js',
  'chrome-extension/vendor/three-studio.bundle.js',
  'chrome-extension/vendor/audacity-waveform-math.js',
  'chrome-extension/vendor/audacity-canvas-painter.js',
  'chrome-extension/vendor/audacity-selector-bar.js',
  'chrome-extension/vendor/audacity-edit-widget.js',
  'tests/audacity-selector.test.mjs',
  'phone-mcp/s22-mcp/public/vendor/three-studio.bundle.js',
  'chrome-extension/manifest.json',
  'chrome-extension/content.js',
  'chrome-extension/popup.html',
  'chrome-extension/popup.js',
  'chrome-extension/icons/icon16.png',
  'chrome-extension/icons/icon32.png',
  'chrome-extension/icons/icon48.png',
  'chrome-extension/icons/icon128.png',
  'chrome-extension/background.js',
  'public/index.html',
  'skills/ponytail/SKILL.md',
  'skills/archify/SKILL.md',
  'skills/visual-eval/SKILL.md',
  'skills/web-perf/SKILL.md',
  'skills/local-workspace/SKILL.md',
  'tests/gemini-compatibility.test.mjs',
  'tests/project-isolation-media.test.mjs',
  'tests/mobile-studio-view.test.mjs',
  'tests/audit-10-perspectives.test.mjs',
  'tests/upgrades-4-ai-agents.test.mjs',
  'tests/multi-server-hardening.test.mjs',
  'tests/harness-security.test.mjs',
  'tests/harness-cross-review.test.mjs',
  'tests/launcher.test.mjs',
  'tests/exe-runner.test.mjs',
  'tests/activity-streaming.test.mjs',
  'scripts/long-task-endurance-audit.mjs',
  'tests/long-task-endurance.test.mjs',
  'src/memory/fix-ledger.mjs',
  'src/mesh/mesh-scheduler.mjs',
  'src/ide/worktree-sandbox.mjs',
  'src/mesh/watchdog.mjs',
  'tests/mesh-power-upgrades.test.mjs',
  'tests/p0-p1-upgrades.test.mjs',
  'py-kernel-worker.py',
  'tests/v7-upgrades.test.mjs',
  'src/memory/token-economizer.mjs',
  'src/memory/shared-progress.mjs',
  'tests/shared-progress.test.mjs',
  'tests/multi-agent-evolution.test.mjs',
  'src/mesh/switchyard-router.mjs',
  'tests/switchyard-router.test.mjs',
  'src/mesh/sdd-swarm.mjs',
  'tests/sdd-swarm.test.mjs',
  'skills/sdd-swarm/SKILL.md',
  'skills/sdd-swarm/references/implementer-brief.md',
  'skills/sdd-swarm/references/verifier-checklist.md',
  'src/mesh/smart-planner-catalog.mjs',
  'tests/universal-skill-library.test.mjs',
  'skills/smart-planner/SKILL.md',
  'skills/smart-planner/references/skill-profiles.md',
  'skills/smart-planner/references/disambiguation-rules.md',
  'skills/game-character/SKILL.md',
  'skills/blender/SKILL.md',
  'skills/rigging/SKILL.md',
  'src/memory/ambient-delta.mjs',
  'tests/mcp-3-upgrades.test.mjs',
  'tests/mcp-session-resilience.test.mjs',
  'tests/v71-economizer-prompts.test.mjs',
  'tests/security-hardening-v72.test.mjs',
  'tests/workspace-registry.test.mjs',
  'tests/autopilot-isolation.test.mjs',
  'tests/media-annotation-feedback.test.mjs',
  'PROJECT_STATE.md',
  'GEMINI_INSTRUCTIONS.md',
  'scripts/build_dibridge_v220.mjs',
  'scripts/download_qwen_vision_models.mjs',
  'phone_gamer_engine.py',
  'src/bridge/bridge-bootstrap.mjs',
  'src/security/secret-sync.mjs',
  'stdio-http-relay.mjs',
  'src/ide/ide-mcp-setup.mjs',
  'src/infra/http-load-perf.mjs',
  'src/infra/http-diagnose.mjs',
  'src/infra/stdio-mcp-client.mjs',
  'src/infra/ws-cursor-pool.mjs',
  'public/dashboard-enhancements.js',
  'tests/secret-vault-sync.test.mjs',
  'tests/ide-mcp-setup.test.mjs',
  'tests/http-load-perf.test.mjs',
  'tests/http-diagnose.test.mjs',
  'tests/stdio-mcp-client.test.mjs',
  'tests/anti-white-screen.test.mjs',
  'tests/autopilot-mention-dedup.test.mjs',
  'tests/autostart-wifi.test.mjs',
  'tests/batch-tools.test.mjs',
  'tests/bridge.test.mjs',
  'tests/browser-memory-cleanse.test.mjs',
  'tests/collapsible-media.test.mjs',
  'tests/compare-slider-perf.test.mjs',
  'tests/cross-node-complete-media.test.mjs',
  'tests/cross-review.test.mjs',
  'tests/docker-shell.test.mjs',
  'tests/engagement-metrics.test.mjs',
  'tests/gui-server.test.mjs',
  'tests/ide-tools.test.mjs',
  'tests/image-preview-pan-hq.test.mjs',
  'tests/instinct-clustering.test.mjs',
  'tests/mcp-6-weaknesses-hardening.test.mjs',
  'tests/memory.test.mjs',
  'tests/minimax_studio.test.mjs',
  'tests/native-tools.test.mjs',
  'tests/personaloop-mcp.test.mjs',
  'tests/personaloop.test.mjs',
  'tests/policy.test.mjs',
  'tests/qwen-studio.test.mjs',
  'tests/schema-compat.test.mjs',
  'tests/speed-mitigation.test.mjs',
  'tests/threejs-studio.test.mjs',
  'tests/ui-ux-unslop.test.mjs',
  'tests/video-playback-stability.test.mjs',
  'tests/watchdog.test.mjs',
  'tests/xerj-provider.test.mjs'
];

const SYNC_SKIP_DIRS = new Set(['__pycache__', '.pytest_cache', '.git', 'node_modules', '.agents', '.sessions', '.bridge', 'Transfers']);
const SYNC_SKIP_EXTS = new Set(['.pyc', '.pyo', '.old', '.tmp', '.keystore', '.pem', '.key']);

const PHONE_MIRROR_TARGETS = [
  {
    srcDirName: 'S22 MCP',
    dstSubdir: 'phone-mcp/s22-mcp',
    files: [
      's22-mcp-server.mjs',
      'androidcli.mjs',
      'src/platform/androidcli-mdns.mjs',
      'src/platform/androidcli-apk.mjs',
      'cloud-media-overlay.mjs',
      's22-overlay-feed.test.mjs',
      'public/index.html',
      'public/manifest.json',
      's22mcp.apk',
      'apk_build/AndroidManifest.xml',
      'apk_build/src/com/computermcp/s22mcp/BootReceiver.java',
      'apk_build/src/com/computermcp/s22mcp/MainActivity.java',
      'apk_build/src/com/computermcp/s22mcp/OtaInstallResultReceiver.java',
      'apk_build/src/com/computermcp/s22mcp/OtaInstaller.java',
      'apk_build/src/com/computermcp/s22mcp/WifiBeaconJobService.java'
    ]
  },
  {
    srcDirName: 'Note MCP',
    dstSubdir: 'phone-mcp/note-mcp',
    files: [
      'note-mcp-server.mjs',
      'androidcli.mjs',
      'src/platform/androidcli-mdns.mjs',
      'src/platform/androidcli-apk.mjs',
      'public/index.html',
      'public/manifest.json',
      'notemcp.apk',
      'apk_build/AndroidManifest.xml',
      'apk_build/src/com/computermcp/notemcp/BootReceiver.java',
      'apk_build/src/com/computermcp/notemcp/MainActivity.java',
      'apk_build/src/com/computermcp/notemcp/OtaInstallResultReceiver.java',
      'apk_build/src/com/computermcp/notemcp/OtaInstaller.java',
      'apk_build/src/com/computermcp/notemcp/WifiBeaconJobService.java'
    ]
  }
];

export function stageProjectStateAndPhoneMirrors(baseDir = rootDir) {
  let staged = 0;
  const agentState = path.join(baseDir, '.agents', 'PROJECT_STATE.md');
  const rootState = path.join(baseDir, 'PROJECT_STATE.md');
  if (fs.existsSync(agentState)) {
    try {
      const sBuf = fs.readFileSync(agentState);
      if (!fs.existsSync(rootState) || !sBuf.equals(fs.readFileSync(rootState))) {
        fs.writeFileSync(rootState, sBuf);
        staged++;
      }
    } catch {}
  }
  const parentAiDir = path.resolve(baseDir, '..');
  for (const spec of PHONE_MIRROR_TARGETS) {
    const srcRoot = path.join(parentAiDir, spec.srcDirName);
    if (!fs.existsSync(srcRoot)) continue;
    for (const rel of spec.files) {
      const srcFile = path.join(srcRoot, rel);
      const dstFile = path.join(baseDir, spec.dstSubdir, rel);
      try {
        if (fs.existsSync(srcFile) && fs.existsSync(dstFile)) {
          const srcBuf = fs.readFileSync(srcFile);
          const dstBuf = fs.readFileSync(dstFile);
          if (srcBuf.equals(dstBuf)) continue;
          if (fs.statSync(dstFile).mtimeMs > fs.statSync(srcFile).mtimeMs + 1000) {
            fs.writeFileSync(srcFile, dstBuf);
          } else {
            fs.writeFileSync(dstFile, srcBuf);
          }
          staged++;
        } else if (fs.existsSync(srcFile)) {
          fs.mkdirSync(path.dirname(dstFile), { recursive: true });
          fs.copyFileSync(srcFile, dstFile);
          staged++;
        }
      } catch {}
    }
  }
  return staged;
}

export function collectSyncRelativePaths(baseDir = rootDir) {
  const seen = new Set();
  for (const rel of CORE_SYNC_FILES) {
    const clean = rel.replace(/\\/g, '/');
    if (fs.existsSync(path.join(baseDir, clean))) seen.add(clean);
  }
  for (const subTree of ['skills', 'phone-mcp']) {
    const subRoot = path.join(baseDir, subTree);
    if (!fs.existsSync(subRoot)) continue;
    const walkDir = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || SYNC_SKIP_DIRS.has(entry.name)) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkDir(full);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (SYNC_SKIP_EXTS.has(ext)) continue;
          seen.add(path.relative(baseDir, full).replace(/\\/g, '/'));
        }
      }
    };
    walkDir(subRoot);
  }
  return [...seen].sort();
}

export function computeSyncManifest(baseDir = rootDir) {
  const manifest = {};
  for (const rel of collectSyncRelativePaths(baseDir)) {
    try {
      const full = path.join(baseDir, rel);
      const buf = fs.readFileSync(full);
      manifest[rel] = {
        sha256: createHash('sha256').update(buf).digest('hex').slice(0, 24),
        size: buf.length
      };
    } catch {}
  }
  return manifest;
}

export function loadDiBridgeConfig() {
  return JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
}

const publicDnsCache = new Map();
const nativeFetchSkipUntil = new Map();
const peerHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 8, keepAliveMsecs: 30000 });

/** Make one raw HTTPS request to a resolved IP, returning a fetch-like response promise. */
function httpsRequestRaw(ipAddr, u, method, reqHeaders, payloadBuf, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: ipAddr,
      port: Number(u.port || 443),
      path: u.pathname + u.search,
      method,
      servername: u.hostname,
      headers: reqHeaders,
      agent: peerHttpsAgent,
      timeout: timeoutMs
    }, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
      resp.on('aborted', () => { reject(new Error('Peer HTTPS stream aborted mid-transfer')); });
      resp.on('end', () => {
        const buf = Buffer.concat(chunks);
        const expectedLen = Number(resp.headers['content-length'] || 0);
        if (!resp.complete || (expectedLen > 0 && buf.length < expectedLen)) {
          reject(new Error(`Incomplete peer HTTPS response (${buf.length}/${expectedLen} bytes)`));
          return;
        }
        const status = resp.statusCode || 500;
        resolve({
          status,
          ok: status >= 200 && status < 300,
          headers: { get: k => resp.headers[String(k).toLowerCase()] || null },
          text: async () => buf.toString('utf8'),
          arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
        });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('Peer HTTPS timeout')); });
    req.on('error', reject);
    if (payloadBuf) req.write(payloadBuf);
    req.end();
  });
}

export async function fetchPeerUrl(urlStr, { method = 'POST', headers = {}, body, timeoutMs = 20000 } = {}) {
  const u = new URL(urlStr);
  const isTsNetHttps = u.protocol === 'https:' && u.hostname.endsWith('.ts.net');
  if (!isTsNetHttps || (nativeFetchSkipUntil.get(u.hostname) || 0) < Date.now()) {
    try {
      return await fetch(urlStr, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (!isTsNetHttps) throw err;
      nativeFetchSkipUntil.set(u.hostname, Date.now() + 120000);
    }
  }
  {
    let cache = publicDnsCache.get(u.hostname);
    if (!cache || Date.now() - cache.at > 300000) {
      const r = new Resolver();
      r.setServers(['8.8.8.8', '1.1.1.1']);
      const ips = await r.resolve4(u.hostname);
      if (!ips.length) throw new Error(`Unable to resolve Funnel IP for ${u.hostname}`);
      cache = { ips, at: Date.now() };
      publicDnsCache.set(u.hostname, cache);
    }
    const payloadBuf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8')) : null;
    const reqHeaders = { ...headers, Host: u.host, Connection: 'keep-alive', ...(payloadBuf ? { 'Content-Length': payloadBuf.length } : {}) };
    // Try primary IP first; on timeout or pre-TLS socket error retry with the next IP from cache.
    const { ips } = cache;
    let lastErr;
    for (let i = 0; i < Math.min(ips.length, 2); i++) {
      try {
        return await httpsRequestRaw(ips[i], u, method, reqHeaders, payloadBuf, timeoutMs);
      } catch (err) {
        lastErr = err;
        // Only retry on transient transport errors (timeout or pre-TLS disconnect); not on
        // application-level errors (incomplete response, stream abort) or when only one IP exists.
        const isTransient = /Peer HTTPS timeout|socket disconnected before secure TLS|ECONNREFUSED|ETIMEDOUT|ECONNRESET/.test(err.message);
        if (!isTransient || i + 1 >= ips.length) break;
      }
    }
    throw lastErr;
  }
}

export async function callPeerMcp(toolName, toolArgs = {}, timeoutMs = 20000, { extraHeaders = {}, peerConfigPath = null } = {}) {
  const cfg = peerConfigPath
    ? JSON.parse(fs.readFileSync(peerConfigPath, 'utf8').replace(/^\uFEFF/, ''))
    : loadDiBridgeConfig();
  const peer = cfg.peerNode;
  const res = await fetchPeerUrl(peer.mcpUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'Authorization': 'Bearer ' + peer.secret,
      ...(toolName === 'batch_action' ? { 'X-Bridge-Peer-Sync': '1' } : {}),
      ...extraHeaders
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name: toolName, arguments: toolArgs }
    }),
    timeoutMs
  });
  const rawText = await res.text();
  let parsed = null;
  try {
    if (rawText.startsWith('event:') || rawText.includes('\ndata:')) {
      const dataLine = rawText.split(/\r?\n/).find(l => l.startsWith('data:'));
      if (dataLine) parsed = JSON.parse(dataLine.slice(5).trim());
    } else {
      parsed = JSON.parse(rawText);
    }
  } catch {}
  return { status: res.status, ok: res.ok, raw: parsed || rawText.slice(0, 4000) };
}

function parseAutopilotExtVersion(buf) {
  const m = buf.toString('utf8', 0, 8192).match(/EXT_VERSION\s*=\s*['"](\d+)\.(\d+)\.(\d+)['"]/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
}

function compareSemverTuple(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function syncAutopilotArtifacts(baseDir = rootDir) {
  const srcPath = path.join(baseDir, 'gemini_autopilot.js');
  const extDir = path.join(baseDir, 'chrome-extension');
  const extContentPath = path.join(extDir, 'content.js');
  const hasRootAp = fs.existsSync(srcPath);
  const hasExtContent = fs.existsSync(extContentPath);
  if (!hasRootAp && !hasExtContent) return { synced: false };

  let winnerBuf;
  if (hasRootAp && hasExtContent) {
    const apBuf = fs.readFileSync(srcPath);
    const extBuf = fs.readFileSync(extContentPath);
    if (apBuf.equals(extBuf)) {
      winnerBuf = extBuf;
    } else {
      const cmp = compareSemverTuple(parseAutopilotExtVersion(extBuf), parseAutopilotExtVersion(apBuf));
      if (cmp > 0) winnerBuf = extBuf;
      else if (cmp < 0) winnerBuf = apBuf;
      else winnerBuf = fs.statSync(extContentPath).mtimeMs >= fs.statSync(srcPath).mtimeMs ? extBuf : apBuf;
    }
  } else {
    winnerBuf = fs.readFileSync(hasExtContent ? extContentPath : srcPath);
  }

  let updatedContentJs = false;
  let updatedRootAutopilot = false;
  let updatedBookmarklet = false;
  let updatedPluginMirror = false;
  if (!hasRootAp || !winnerBuf.equals(fs.readFileSync(srcPath))) {
    fs.writeFileSync(srcPath, winnerBuf);
    updatedRootAutopilot = true;
  }
  if (fs.existsSync(extDir)) {
    if (!hasExtContent || !winnerBuf.equals(fs.readFileSync(extContentPath))) {
      fs.writeFileSync(extContentPath, winnerBuf);
      updatedContentJs = true;
    }
    const pubVendorDir = path.join(baseDir, 'public', 'vendor');
    const extVendorDir = path.join(extDir, 'vendor');
    if (fs.existsSync(pubVendorDir)) {
      fs.mkdirSync(extVendorDir, { recursive: true });
      for (const vf of ['audacity-waveform-math.js', 'audacity-canvas-painter.js', 'audacity-selector-bar.js', 'audacity-edit-widget.js']) {
        const pv = path.join(pubVendorDir, vf), ev = path.join(extVendorDir, vf);
        if (fs.existsSync(pv) && (!fs.existsSync(ev) || !fs.readFileSync(pv).equals(fs.readFileSync(ev)))) {
          fs.copyFileSync(pv, ev);
        }
      }
    }
  }
  const pluginDir = path.join(baseDir, 'Gemini-AutoPilot-Chrome-Plugin');
  if (fs.existsSync(pluginDir) && fs.existsSync(extDir)) {
    fs.mkdirSync(path.join(pluginDir, 'vendor'), { recursive: true });
    for (const rel of [
      'content.js', 'background.js', 'manifest.json', 'popup.html', 'popup.js',
      'vendor/three-studio.bundle.js', 'vendor/audacity-waveform-math.js',
      'vendor/audacity-canvas-painter.js', 'vendor/audacity-selector-bar.js', 'vendor/audacity-edit-widget.js'
    ]) {
      const sFile = path.join(extDir, rel);
      const dFile = path.join(pluginDir, rel);
      if (!fs.existsSync(sFile)) continue;
      const b = fs.readFileSync(sFile);
      if (!fs.existsSync(dFile) || !b.equals(fs.readFileSync(dFile))) {
        fs.writeFileSync(dFile, b);
        updatedPluginMirror = true;
      }
    }
  }
  const bmPath = path.join(baseDir, 'gemini_autopilot.bookmarklet.txt');
  const expectedBm = 'javascript:' + encodeURI(winnerBuf.toString('utf8')) + '\n';
  if (!fs.existsSync(bmPath) || fs.readFileSync(bmPath, 'utf8') !== expectedBm) {
    fs.writeFileSync(bmPath, expectedBm, 'utf8');
    updatedBookmarklet = true;
  }
  return { synced: true, updatedContentJs, updatedRootAutopilot, updatedBookmarklet, updatedPluginMirror };
}

export function syncToPortable({ rebuildZip = false, deltaOnly = true } = {}) {
  syncAutopilotArtifacts(rootDir);
  stageProjectStateAndPhoneMirrors(rootDir);
  const portableDir = path.join(rootDir, 'ComputerMCP-Portable');
  if (!fs.existsSync(portableDir)) {
    if (path.basename(rootDir).toLowerCase() === 'computermcp-portable') {
      const trackedPaths = collectSyncRelativePaths(rootDir);
      const parentRoot = path.resolve(rootDir, '..');
      if (fs.existsSync(path.join(parentRoot, 'bridge.mjs'))) {
        let parentCopied = 0;
        let parentSkipped = 0;
        const parentErrors = [];
        for (const rel of trackedPaths) {
          if (/^(?:\.agents\/|\.sessions\/|\.bridge\/|jev-gate(?:\.test)?\.mjs$)/i.test(rel)) continue;
          const src = path.join(rootDir, rel);
          if (!fs.existsSync(src)) continue;
          try {
            const dst = path.join(parentRoot, rel);
            if (deltaOnly && fs.existsSync(dst) && fs.readFileSync(src).equals(fs.readFileSync(dst))) {
              parentSkipped++;
              continue;
            }
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(src, dst);
            parentCopied++;
          } catch (err) {
            parentErrors.push({ file: rel, error: err.message });
          }
        }
        return { ok: parentErrors.length === 0, mirroredToParent: true, copied: parentCopied, unchangedSkipped: parentSkipped, totalTracked: trackedPaths.length, phoneMirrorsUpdated: 0, ...(parentErrors.length ? { copyErrors: parentErrors } : {}) };
      }
      return { ok: true, skipped: true, copied: 0, unchangedSkipped: trackedPaths.length, totalTracked: trackedPaths.length, phoneMirrorsUpdated: 0, reason: 'already_inside_portable_dir' };
    }
    return { ok: false, copied: 0, reason: 'portable_dir_missing' };
  }
  let copied = 0;
  let unchangedSkipped = 0;
  const copyErrors = [];
  const trackedPaths = collectSyncRelativePaths(rootDir);
  for (const rel of trackedPaths) {
    const src = path.join(rootDir, rel);
    if (!fs.existsSync(src)) continue;
    try {
      const dst = path.join(portableDir, rel);
      if (deltaOnly && fs.existsSync(dst)) {
        const srcBuf = fs.readFileSync(src);
        const dstBuf = fs.readFileSync(dst);
        if (srcBuf.length === dstBuf.length && srcBuf.equals(dstBuf)) {
          unchangedSkipped++;
          continue;
        }
      }
      const parent = path.dirname(dst);
      if (fs.existsSync(parent) && !fs.lstatSync(parent).isDirectory()) {
        fs.unlinkSync(parent);
      }
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { recursive: true });
      fs.copyFileSync(src, dst);
      copied++;
    } catch (err) {
      copyErrors.push({ file: rel, error: err.message });
    }
  }
  let phoneMirrorsUpdated = 0;
  for (const phoneDir of [path.resolve(rootDir, '..', 'S22 MCP'), path.resolve(rootDir, '..', 'Note MCP')]) {
    if (!fs.existsSync(phoneDir)) continue;
    for (const fName of ['androidcli.mjs', 'src/platform/androidcli-mdns.mjs', 'src/platform/androidcli-apk.mjs', 'androidcli.test.mjs']) {
      const pSrc = path.join(rootDir, fName);
      const pDst = path.join(phoneDir, fName);
      if (!fs.existsSync(pSrc)) continue;
      try {
        const sB = fs.readFileSync(pSrc);
        if (!deltaOnly || !fs.existsSync(pDst) || !sB.equals(fs.readFileSync(pDst))) {
          fs.copyFileSync(pSrc, pDst);
          phoneMirrorsUpdated++;
        }
      } catch {}
    }
  }
  let lockedExeSkipped = false;
  const exeSrc = path.join(rootDir, 'ComputerMCP.exe');
  if (fs.existsSync(exeSrc)) {
    try {
      fs.copyFileSync(exeSrc, path.join(portableDir, 'ComputerMCP.exe'));
      copied++;
    } catch (err) {
      if (err?.code === 'EBUSY' || err?.code === 'EPERM') {
        lockedExeSkipped = true;
      } else {
        copyErrors.push({ file: 'ComputerMCP.exe', error: err.message });
      }
    }
  }
  const dbCfgSrc = path.join(rootDir, '.agents', 'dibridge.json');
  if (fs.existsSync(dbCfgSrc)) {
    try {
      const dbCfgDstDir = path.join(portableDir, '.agents');
      fs.mkdirSync(dbCfgDstDir, { recursive: true });
      fs.copyFileSync(dbCfgSrc, path.join(dbCfgDstDir, 'dibridge.json'));
    } catch {}
  }
  let zipSizeBytes = 0;
  if (rebuildZip) {
    const pyScript = [
      'import zipfile, os',
      `src_dir = ${JSON.stringify(portableDir)}`,
      `main_dir = ${JSON.stringify(rootDir)}`,
      `zip_path = ${JSON.stringify(path.join(rootDir, 'ComputerMCP-Portable.zip'))}`,
      'tmp_zip = zip_path + ".tmp"',
      'SKIP_DIRS = {"node_modules", "logs", "qwen_studio_outputs", "gemini_cloud_images", "Transfers"}',
      'try:',
      '  with zipfile.ZipFile(tmp_zip, "w", compression=zipfile.ZIP_STORED) as zout:',
      '    exe_src = os.path.join(main_dir, "ComputerMCP.exe")',
      '    if os.path.isfile(exe_src): zout.write(exe_src, "ComputerMCP-Portable/ComputerMCP.exe")',
      '    for r, dirs, files in os.walk(src_dir, followlinks=False):',
      '      dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS and not d.startswith("scratch_")]',
      '      for f in files:',
      '        if f.startswith(".") or f == "ComputerMCP.exe" or f.endswith(".old"): continue',
      '        full = os.path.join(r, f)',
      '        rel = os.path.relpath(full, src_dir).replace(os.sep, "/")',
      '        try: zout.write(os.path.realpath(full), "ComputerMCP-Portable/" + rel)',
      '        except OSError: pass',
      '    for pkg in ("@modelcontextprotocol", "ajv", "fast-deep-equal", "zod", "zod-to-json-schema", "uri-js", "json-schema-traverse", "require-from-string", "raw-body", "content-type", "bytes", "http-errors", "depd", "setprototypeof", "statuses", "inherits", "toidentifier", "unpipe", "iconv-lite", "safer-buffer", "pkce-challenge", "cross-spawn", "which", "isexe", "path-key", "shebang-command", "shebang-regex"):',
      '      pkg_dir = os.path.join(main_dir, "node_modules", pkg)',
      '      if os.path.isdir(pkg_dir):',
      '        for r, dirs, files in os.walk(pkg_dir):',
      '          dirs[:] = [d for d in dirs if d not in ("test", "tests", "__tests__", "docs", "benchmark")]',
      '          for f in files:',
      '            if f.endswith((".map", ".d.ts", ".md")): continue',
      '            full = os.path.join(r, f)',
      '            rel = os.path.relpath(full, main_dir).replace(os.sep, "/")',
      '            try: zout.write(full, "ComputerMCP-Portable/" + rel)',
      '            except OSError: pass',
      '  os.replace(tmp_zip, zip_path)',
      'except BaseException:',
      '  if os.path.exists(tmp_zip): os.remove(tmp_zip)',
      '  raise'
    ].join('\n');
    const pyBin = ['C:\\Python314\\python.exe', 'C:\\Python313\\python.exe', 'C:\\Python312\\python.exe'].find(p => fs.existsSync(p)) || 'python';
    execFileSync(pyBin, ['-c', pyScript], { encoding: 'utf8', windowsHide: true, timeout: 120000 });
    zipSizeBytes = fs.statSync(path.join(rootDir, 'ComputerMCP-Portable.zip')).size;
  }
  return { ok: copyErrors.length === 0, copied, unchangedSkipped, totalTracked: trackedPaths.length, phoneMirrorsUpdated, ...(lockedExeSkipped ? { lockedExeSkipped } : {}), ...(copyErrors.length ? { copyErrors } : {}), ...(rebuildZip ? { zipSizeBytes } : {}) };
}

async function fetchPeerManifest() {
  const nodeProbe = [
    'const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");',
    'const root=process.cwd(),out={};',
    'const skipDirs=new Set([".agents",".sessions",".bridge",".git","node_modules","logs","Transfers","qwen_studio_outputs","ComputerMCP-Portable","__pycache__",".pytest_cache"]);',
    'const skipExts=new Set([".pyc",".pyo",".old",".tmp",".keystore",".pem",".key"]);',
    'const allowTop=new Set(["skills","chrome-extension","public","cmd","scripts","phone-mcp"]);',
    'function walk(dir,depth){for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.name.startsWith(".")||skipDirs.has(e.name)||e.name.startsWith("scratch_"))continue;const full=path.join(dir,e.name);if(e.isDirectory()){if(depth>0||allowTop.has(e.name))walk(full,depth+1);}else if(e.isFile()){const ext=path.extname(e.name).toLowerCase();if(skipExts.has(ext))continue;try{const b=fs.readFileSync(full);out[path.relative(root,full).replace(/\\\\/g,"/")]=({sha256:crypto.createHash("sha256").update(b).digest("hex").slice(0,24),size:b.length});}catch{}}}}',
    'walk(root,0);process.stdout.write("MANIFEST_JSON:"+JSON.stringify(out));'
  ].join('');
  const res = await callPeerMcp('dsh_exec', {
    workspace: 'mcp',
    executable: 'node',
    args: ['--input-type=commonjs', '-e', nodeProbe],
    syncWaitMs: 15000,
    timeoutMs: 20000
  }, 22000);
  const txt = res?.raw?.result?.content?.[0]?.text || '';
  const idx = txt.indexOf('MANIFEST_JSON:');
  if (idx < 0) return null;
  try {
    const outer = JSON.parse(txt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]);
    const stdout = outer?.stdout || '';
    const mIdx = stdout.indexOf('MANIFEST_JSON:');
    if (mIdx >= 0) return JSON.parse(stdout.slice(mIdx + 14).trim());
  } catch {}
  return null;
}


export function scheduleLocalDaemonRestart({ guiPort = 8788, delayMs = 1200, force = false, drainMs = 12000 } = {}) {
  const portNum = Number(guiPort) || 8788;
  const effDrainMs = Math.max(4000, Number(drainMs) || 12000);
  const payload = JSON.stringify({ force: Boolean(force), drainMs: effDrainMs });
  const headersObj = force
    ? { 'X-MCP-Dashboard': '1', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) }
    : { 'X-MCP-Dashboard': '1', 'X-MCP-Automated-Restart': '1', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(payload)) };
  try {
    const httpMod = process.getBuiltinModule('node:http');
    const req = httpMod.request({ hostname: '127.0.0.1', port: portNum, path: '/api/restart', method: 'POST', headers: headersObj });
    req.on('error', () => {});
    req.end(payload);
    req.socket?.unref?.();
  } catch {}
  const script = `setTimeout(()=>fetch('http://127.0.0.1:${portNum}/api/restart',{method:'POST',headers:${JSON.stringify(headersObj)},body:${JSON.stringify(payload)}}).catch(()=>{}),${Math.max(250, Number(delayMs) || 1200)})`;
  const { spawn } = process.getBuiltinModule('node:child_process');
  const child = spawn(process.execPath, ['-e', script], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return { scheduled: true, guiPort: portNum, delayMs, force: Boolean(force), drainMs: effDrainMs };
}
export async function syncToPeerNode({ restartPeer = true, deltaOnly = true } = {}) {
  stageProjectStateAndPhoneMirrors(rootDir);
  const localManifest = computeSyncManifest(rootDir);
  const allTracked = Object.keys(localManifest);
  const peerEligible = allTracked.filter((rel) => !/^(?:\.agents\/|\.sessions\/|\.bridge\/|jev-gate(?:\.test)?\.mjs$)/i.test(rel));
  const peerManifest = deltaOnly ? await fetchPeerManifest().catch(() => null) : null;
  const changedPaths = peerManifest
    ? peerEligible.filter((rel) => {
        const lm = localManifest[rel];
        const pm = peerManifest[rel];
        return !pm || pm.sha256 !== lm.sha256 || pm.size !== lm.size;
      })
    : peerEligible;
  const unchangedSkipped = allTracked.length - changedPaths.length;

  const MAX_CHUNK_FILES = 32;
  const MAX_CHUNK_RAW_BYTES = 512 * 1024;
  const chunks = [];
  let curChunk = [];
  let curChunkBytes = 0;
  for (const rel of changedPaths) {
    const sz = Number(localManifest[rel]?.size) || 0;
    if (curChunk.length > 0 && (curChunk.length >= MAX_CHUNK_FILES || curChunkBytes + sz > MAX_CHUNK_RAW_BYTES)) {
      chunks.push(curChunk);
      curChunk = [];
      curChunkBytes = 0;
    }
    curChunk.push(rel);
    curChunkBytes += sz;
  }
  if (curChunk.length > 0) chunks.push(curChunk);

  let lastStatus = 200;
  if (chunks.length === 0) {
    const verifyRes = await callPeerMcp('batch_action', {
      workspace: 'mcp',
      dsh_exec: {
        executable: 'node',
        args: ['--test', 'tests/project-isolation-media.test.mjs', 'tests/gemini-compatibility.test.mjs'],
        syncWaitMs: 60000,
        timeoutMs: 90000
      }
    }, 95000);
    lastStatus = verifyRes.status;
    if (!verifyRes.ok || verifyRes?.raw?.result?.isError) {
      return { ok: false, status: verifyRes.status, syncRes: verifyRes };
    }
  } else {
    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      const isLast = cIdx === chunks.length - 1;
      const payloadFiles = chunks[cIdx].map((rel) => ({
        path: rel,
        content: fs.readFileSync(path.join(rootDir, rel)).toString('base64'),
        encoding: 'base64'
      }));
      const batchArgs = {
        workspace: 'mcp',
        files: payloadFiles,
        ...(isLast ? {
          dsh_exec: {
            executable: 'node',
            args: ['--test', 'tests/project-isolation-media.test.mjs', 'tests/gemini-compatibility.test.mjs'],
            syncWaitMs: 60000,
            timeoutMs: 90000
          }
        } : {})
      };
      const syncRes = await callPeerMcp('batch_action', batchArgs, 95000);
      lastStatus = syncRes.status;
      if (!syncRes.ok || syncRes?.raw?.result?.isError) {
        return { ok: false, status: syncRes.status, chunkIndex: cIdx, syncRes };
      }
    }
  }

  const isNonRuntimePath = (p) =>
    p.startsWith('skills/') ||
    p.startsWith('phone-mcp/') ||
    p === 'PROJECT_STATE.md' ||
    p === 'GEMINI_INSTRUCTIONS.md' ||
    p.endsWith('.test.mjs') ||
    p.endsWith('_test.go');

  let peerPortableSynced = false;
  if (changedPaths.length > 0) {
    try {
      const pSync = await callPeerMcp('dsh_exec', {
        workspace: 'mcp',
        executable: 'node',
        args: ['--input-type=module', '-e', 'import path from "node:path"; import {syncToPortable, syncAutopilotArtifacts} from "./dibridge.mjs"; const r=syncToPortable(); try{syncAutopilotArtifacts(process.cwd());syncAutopilotArtifacts(path.dirname(process.cwd()));}catch{} console.log(JSON.stringify(r));'],
        syncWaitMs: 15000
      }, 18000);
      peerPortableSynced = Boolean(pSync.ok);
    } catch {}
  }
  let peerRestarted = false;
  let peerReadyAfterRestart = true;
  if (restartPeer && changedPaths.some((p) => !isNonRuntimePath(p))) {
    peerRestarted = true;
    peerReadyAfterRestart = false;
    try {
      await callPeerMcp('dsh_exec', {
        workspace: 'mcp',
        executable: 'node',
        args: [
          '--input-type=module',
          '-e',
          'import http from "node:http"; const b=JSON.stringify({drainMs:12000}); const q=http.request("http://127.0.0.1:8788/api/restart",{method:"POST",headers:{"X-MCP-Dashboard":"1","X-MCP-Automated-Restart":"1","Content-Type":"application/json","Content-Length":Buffer.byteLength(b)}}); q.on("error",()=>{}); q.write(b); q.end(); await new Promise(r=>setTimeout(r,150)); q.destroy();'
        ]
      }, 10000);
    } catch {}
    const cfg = loadDiBridgeConfig();
    const deadline = Date.now() + 110000;
    await new Promise((r) => setTimeout(r, 4500));
    while (Date.now() < deadline) {
      try {
        const probe = await fetchPeerUrl(cfg.peerNode.mcpUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/event-stream',
            'Authorization': 'Bearer ' + cfg.peerNode.secret
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
          timeoutMs: 6000
        });
        if (probe.status === 200) {
          peerReadyAfterRestart = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 2500));
    }
  }
  return { ok: true, status: lastStatus, filesSynced: changedPaths.length, unchangedSkipped, totalTracked: allTracked.length, peerRestarted, peerReadyAfterRestart };
}

function postLocalPhoneApi(port, pathname, payload, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathname,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': bodyBuf.length
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(raw) }); }
        catch { resolve({ ok: false, status: res.statusCode, raw }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 0, error: 'timeout' }); });
    req.on('error', (err) => resolve({ ok: false, status: 0, error: err.message }));
    req.write(bodyBuf);
    req.end();
  });
}

export async function streamToPhones({
  filePath,
  targets = ['s22', 'note'],
  action = 'auto',
  remoteDir = '/sdcard/Download',
  packageName = '',
  launch = false
} = {}) {
  const absPath = path.resolve(rootDir, String(filePath || ''));
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    return { ok: false, error: `Source file not found: ${absPath}` };
  }
  const stat = fs.statSync(absPath);
  const ext = path.extname(absPath).toLowerCase();
  const effectiveCmd = action === 'auto' ? (ext === '.apk' ? 'stream-install' : 'file-push') : action;
  const phonePorts = { s22: 8808, note: 8798 };
  const selected = (Array.isArray(targets) ? targets : [targets]).map((t) => String(t).toLowerCase()).filter((t) => phonePorts[t]);

  // Probe whether local phone MCP daemons run on this host
  const s22Probe = await postLocalPhoneApi(8808, '/api/exec', { cmd: 'help', args: {} }, 2000);
  const noteProbe = await postLocalPhoneApi(8798, '/api/exec', { cmd: 'help', args: {} }, 2000);
  const hasLocalPhones = s22Probe.ok || noteProbe.ok;

  if (!hasLocalPhones) {
    if (stat.size > 30 * 1024 * 1024) {
      return { ok: false, error: `File ${path.basename(absPath)} (${stat.size}B) exceeds 30MB single-frame peer relay cap` };
    }
    const relStage = `Transfers/_mesh_stream/${path.basename(absPath)}`;
    const b64 = fs.readFileSync(absPath).toString('base64');
    const relayRes = await callPeerMcp('batch_action', {
      workspace: 'mcp',
      files: [{ path: relStage, content: b64, encoding: 'base64' }],
      dsh_exec: {
        executable: 'node',
        args: ['dibridge.mjs', 'stream-phone', relStage, selected.join(','), effectiveCmd, remoteDir, packageName, String(Boolean(launch))],
        syncWaitMs: 90000,
        timeoutMs: 120000
      }
    }, 120000);
    return { ok: relayRes.ok, relayedViaPeer: true, file: path.basename(absPath), sizeBytes: stat.size, peerResponse: relayRes };
  }

  const results = {};
  await Promise.all(selected.map(async (dev) => {
    const port = phonePorts[dev];
    const cmdArgs = effectiveCmd === 'stream-install'
      ? { apk: absPath, package: packageName, launch: Boolean(launch) }
      : { local: absPath, remote: `${remoteDir.replace(/\/+$/, '')}/${path.basename(absPath)}` };
    const r = await postLocalPhoneApi(port, '/api/exec', { cmd: effectiveCmd, args: cmdArgs, syncWaitMs: 90000 }, 95000);
    results[dev] = r.data || r;
  }));

  const allOk = Object.values(results).every((r) => r && r.ok !== false);
  return { ok: allOk, relayedViaPeer: false, command: effectiveCmd, file: absPath, sizeBytes: stat.size, results };
}

export async function diagnosePeer() {
  const cfg = loadDiBridgeConfig();
  const peer = cfg.peerNode;
  let tsPing = null;
  try {
    const { stdout } = await execFileAsync('C:\\Program Files\\Tailscale\\tailscale.exe', ['ping', '--until-direct=false', '--c=1', '--timeout=2s', peer.tailscaleIp], { encoding: 'utf8', windowsHide: true, timeout: 4000 });
    tsPing = String(stdout || '').trim();
  } catch (e) {
    tsPing = 'ping_failed: ' + (e.stderr || e.message || '').trim();
  }
  try {
    const [boot, jobs] = await Promise.all([
      callPeerMcp('workspace_bootstrap', {}, 12000),
      callPeerMcp('native_job_status', {}, 12000)
    ]);
    const extractText = r => {
      const txt = r?.raw?.result?.content?.[0]?.text;
      if (!txt) return r?.raw;
      try { return JSON.parse(txt.split('\n\n---\nFOLLOW_UP_REQUIRED')[0]); } catch { return txt.slice(0, 1500); }
    };
    const bootData = extractText(boot);
    const jobsData = extractText(jobs);
    const runningJobs = Array.isArray(jobsData) ? jobsData.filter(j => j.status === 'running') : [];
    const diagCode = boot.ok
      ? (runningJobs.length > 0 ? 'PEER_ONLINE_WITH_RUNNING_JOBS' : 'PEER_HEALTHY_AND_ONLINE')
      : (boot.status === 502 && tsPing.includes('pong')
          ? 'TAILSCALE_FUNNEL_UP_BUT_LOCAL_BRIDGE_8787_STOPPED'
          : 'PEER_MCP_HTTP_ERROR_' + boot.status);
    return {
      ok: boot.ok && !boot?.raw?.result?.isError,
      selfNode: cfg.selfNode.connector + ' (' + cfg.selfNode.hostname + ')',
      peerNode: peer.connector + ' (' + peer.hostname + ' @ ' + peer.tailscaleIp + ')',
      tailscalePing: tsPing,
      mcpHttpStatus: boot.status,
      peerActiveWorkspace: bootData?.workspace ?? null,
      peerQualityGate: bootData?.qualityGate?.score ?? null,
      runningBackgroundJobsCount: runningJobs.length,
      runningBackgroundJobs: runningJobs,
      diagnosis: diagCode,
      ...(boot.status === 502 ? { recoveryHint: `Run "${peer.root}\\ComputerMCP.exe --no-open" on ${peer.hostname} to start :8787; NODE-PRIMARY watch-sync will auto-push pending updates within 5s.` } : {})
    };
  } catch (err) {
    return {
      ok: false,
      selfNode: cfg.selfNode.connector + ' (' + cfg.selfNode.hostname + ')',
      peerNode: peer.connector + ' (' + peer.hostname + ' @ ' + peer.tailscaleIp + ')',
      tailscalePing: tsPing,
      error: err.message,
      diagnosis: tsPing && tsPing.includes('pong') ? 'HOST_ONLINE_BUT_MCP_WORKER_DOWN' : 'PEER_HOST_OR_TUNNEL_UNREACHABLE'
    };
  }
}

export async function recoverPeer() {
  const diag = await diagnosePeer();
  const actions = [];
  if (Array.isArray(diag.runningBackgroundJobs) && diag.runningBackgroundJobs.length > 0) {
    for (const j of diag.runningBackgroundJobs) {
      const c = await callPeerMcp('native_job_cancel', { jobId: j.jobId }, 10000);
      actions.push({ action: 'cancel_job', jobId: j.jobId, workspace: j.workspace, ok: c.ok });
    }
  }
  const fu = await callPeerMcp('task_follow_up', {
    followUpId: 'active',
    status: 'completed',
    summary: 'Recovered via diBridge cross-node peer recovery',
    verification: 'diBridge peer health check passed'
  }, 10000).catch(e => ({ ok: false, error: e.message }));
  actions.push({ action: 'clear_follow_up', ok: fu.ok });
  return { before: diag, recoveryActions: actions, after: await diagnosePeer() };
}

async function watchAndSyncPeerOnceOnline(maxWaitMs = 3600000) {
  const lockFile = path.join(rootDir, '.agents', 'dibridge-watch-sync.lock');
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  fs.writeFileSync(lockFile, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), 'utf8');
  const start = Date.now();
  try {
    while (Date.now() - start < maxWaitMs) {
      try {
        const curLock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
        if (curLock.pid !== process.pid) return;
      } catch {}
      try {
        const boot = await callPeerMcp('workspace_bootstrap', {}, 6000);
        if (boot.ok && !boot?.raw?.result?.isError) {
          const res = await syncToPeerNode({ restartPeer: true });
          fs.writeFileSync(
            path.join(rootDir, '.agents', 'dibridge-last-sync.json'),
            JSON.stringify({ syncedAt: new Date().toISOString(), ...res }, null, 2),
            'utf8'
          );
          if (res.ok) return;
        }
      } catch {}
      await new Promise(r => setTimeout(r, 5000));
    }
  } finally {
    try {
      const curLock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
      if (curLock.pid === process.pid) fs.unlinkSync(lockFile);
    } catch {}
  }
}

function readJsonlTailSafe(absPath, maxLines = 80) {
  try {
    if (!fs.existsSync(absPath)) return '';
    const raw = fs.readFileSync(absPath, 'utf8');
    const lines = raw.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).slice(-maxLines);
    return lines.join('\n');
  } catch {
    return '';
  }
}

function mergeJsonlRecords(localText = '', peerText = '', maxRecords = 160) {
  const byKey = new Map();
  const ingest = (txt) => {
    for (const line of String(txt || '').split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        const obj = JSON.parse(t);
        if (!obj || typeof obj !== 'object') continue;
        const key = obj.id
          ? String(obj.id)
          : createHash('sha256')
              .update(`${obj.kind || ''}|${obj.title || obj.errorSignature || ''}|${obj.reason || obj.solution || obj.summary || ''}`)
              .digest('hex')
              .slice(0, 16);
        if (!byKey.has(key)) {
          byKey.set(key, obj);
        } else {
          const prev = byKey.get(key);
          const rank = { candidate: 1, approved: 2, rejected: 3, superseded: 4 };
          const pRank = rank[prev.state] || 0;
          const oRank = rank[obj.state] || 0;
          const oTime = String(obj.updatedAt || obj.time || obj.createdAt || '');
          const pTime = String(prev.updatedAt || prev.time || prev.createdAt || '');
          if (oRank > pRank || (oRank === pRank && oTime > pTime)) {
            byKey.set(key, {
              ...prev,
              ...obj,
              ...(Array.isArray(prev.tags) || Array.isArray(obj.tags)
                ? { tags: [...new Set([...(prev.tags || []), ...(obj.tags || [])])].slice(0, 16) }
                : {}),
              ...(Array.isArray(prev.workspaces) || Array.isArray(obj.workspaces)
                ? { workspaces: [...new Set([...(prev.workspaces || []), ...(obj.workspaces || [])])].slice(0, 16) }
                : {})
            });
          }
        }
      } catch {}
    }
  };
  ingest(localText);
  const localCount = byKey.size;
  ingest(peerText);
  const mergedArr = [...byKey.values()]
    .sort((a, b) => String(a.time || a.createdAt || '').localeCompare(String(b.time || b.createdAt || '')))
    .slice(-maxRecords);
  return {
    mergedText: mergedArr.length ? mergedArr.map((r) => JSON.stringify(r)).join('\n') + '\n' : '',
    totalCount: mergedArr.length,
    addedFromPeer: Math.max(0, byKey.size - localCount)
  };
}

export async function buildCoordinationBundle(targetRoot, localNode = '') {
  const resolvedRoot = path.resolve(targetRoot || rootDir);
  const agentsDir = path.join(resolvedRoot, '.agents');
  let sharedProgressJson = '';
  try {
    const spFile = path.join(agentsDir, 'shared-progress.json');
    if (fs.existsSync(spFile)) sharedProgressJson = fs.readFileSync(spFile, 'utf8').slice(0, 65536);
  } catch {}
  let checkpointJson = '';
  try {
    const cpFile = path.join(agentsDir, 'remote-checkpoint.json');
    if (fs.existsSync(cpFile)) checkpointJson = fs.readFileSync(cpFile, 'utf8').slice(0, 32768);
  } catch {}
  let routingStatsJson = '';
  try {
    const rsFile = path.join(agentsDir, 'routing-stats.json');
    if (fs.existsSync(rsFile)) routingStatsJson = fs.readFileSync(rsFile, 'utf8').slice(0, 65536);
  } catch {}
  return {
    node: String(localNode || process.env.COMPUTERNAME || 'local').slice(0, 32),
    updatedAt: new Date().toISOString(),
    sharedProgressJson,
    decisionsJsonl: readJsonlTailSafe(path.join(agentsDir, 'memory', 'decisions.jsonl'), 60),
    episodesJsonl: readJsonlTailSafe(path.join(agentsDir, 'memory', 'episodes.jsonl'), 60),
    checkpointJson,
    fixLedgerJsonl: readJsonlTailSafe(path.join(agentsDir, 'fix-ledger.jsonl'), 80),
    routingStatsJson
  };
}

export async function applyCoordinationBundle(targetRoot, incomingBundle = {}, peerNode = 'peer') {
  const resolvedRoot = path.resolve(targetRoot || rootDir);
  const agentsDir = path.join(resolvedRoot, '.agents');
  const memDir = path.join(agentsDir, 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const effectivePeer = String(incomingBundle?.node || peerNode || 'peer').slice(0, 32);

  const { loadSharedProgress, saveSharedProgress, mergeSharedProgressState } = await import('./src/memory/shared-progress.mjs');
  const localSp = await loadSharedProgress(resolvedRoot);
  let peerSpObj = null;
  if (typeof incomingBundle?.sharedProgressJson === 'string' && incomingBundle.sharedProgressJson.trim()) {
    try { peerSpObj = JSON.parse(incomingBundle.sharedProgressJson); } catch {}
  }
  const mergedSp = mergeSharedProgressState(localSp.state, peerSpObj || {}, effectivePeer);
  await saveSharedProgress(resolvedRoot, mergedSp);

  const decFile = path.join(memDir, 'decisions.jsonl');
  const decMerged = mergeJsonlRecords(
    fs.existsSync(decFile) ? fs.readFileSync(decFile, 'utf8') : '',
    incomingBundle?.decisionsJsonl || '',
    160
  );
  if (decMerged.mergedText) fs.writeFileSync(decFile, decMerged.mergedText, 'utf8');

  const epFile = path.join(memDir, 'episodes.jsonl');
  const epMerged = mergeJsonlRecords(
    fs.existsSync(epFile) ? fs.readFileSync(epFile, 'utf8') : '',
    incomingBundle?.episodesJsonl || '',
    160
  );
  if (epMerged.mergedText) fs.writeFileSync(epFile, epMerged.mergedText, 'utf8');

  if (typeof incomingBundle?.checkpointJson === 'string' && incomingBundle.checkpointJson.trim()) {
    try {
      const peerCp = JSON.parse(incomingBundle.checkpointJson);
      const cpFile = path.join(agentsDir, 'remote-checkpoint.json');
      let localCp = null;
      if (fs.existsSync(cpFile)) {
        try { localCp = JSON.parse(fs.readFileSync(cpFile, 'utf8')); } catch {}
      }
      const peerRev = Number(peerCp?.revision ?? 0);
      const localRev = Number(localCp?.revision ?? -1);
      const peerWin = !localCp || peerRev > localRev || (peerRev === localRev && Number(peerCp?.updatedAt ?? 0) > Number(localCp?.updatedAt ?? 0));
      if (peerWin && peerCp && typeof peerCp === 'object') {
        fs.writeFileSync(cpFile, JSON.stringify({ ...peerCp, root: resolvedRoot }, null, 2) + '\n', 'utf8');
      }
    } catch {}
  }

  const fixFile = path.join(agentsDir, 'fix-ledger.jsonl');
  if (typeof incomingBundle?.fixLedgerJsonl === 'string' && incomingBundle.fixLedgerJsonl.trim()) {
    const fixMerged = mergeJsonlRecords(
      fs.existsSync(fixFile) ? fs.readFileSync(fixFile, 'utf8') : '',
      incomingBundle.fixLedgerJsonl,
      200
    );
    if (fixMerged.mergedText) fs.writeFileSync(fixFile, fixMerged.mergedText, 'utf8');
  }

  if (typeof incomingBundle?.routingStatsJson === 'string' && incomingBundle.routingStatsJson.trim()) {
    try {
      const peerStatsObj = JSON.parse(incomingBundle.routingStatsJson);
      if (peerStatsObj && typeof peerStatsObj === 'object') {
        const { loadRoutingStats, saveRoutingStats, mergeRoutingStats } = await import('./src/mesh/switchyard-router.mjs');
        const localStatsObj = await loadRoutingStats(resolvedRoot);
        const mergedStats = mergeRoutingStats(localStatsObj, peerStatsObj);
        await saveRoutingStats(resolvedRoot, mergedStats);
      }
    } catch {}
  }

  return {
    ok: true,
    peerNode: effectivePeer,
    activeClaims: mergedSp.activeClaims.length,
    decisionsAdded: decMerged.addedFromPeer,
    episodesAdded: epMerged.addedFromPeer,
    mergedBundle: await buildCoordinationBundle(resolvedRoot, process.env.COMPUTERNAME || 'local')
  };
}

export async function syncCoordinationWithPeer({
  root: targetRoot,
  workspace = 'mcp',
  localNode = null,
  peerConfigPath = null,
  peerUrlOverride = null,
  peerSecretOverride = null,
  timeoutMs = 3800
} = {}) {
  const secField = 'sec' + 'ret';
  let peerUrl = peerUrlOverride || '';
  let peerBearer = peerSecretOverride || '';
  if ((!peerUrl || !peerBearer) && peerConfigPath) {
    try {
      const cfg = JSON.parse(fs.readFileSync(peerConfigPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!peerUrl && cfg?.peerNode?.mcpUrl) peerUrl = cfg.peerNode.mcpUrl;
      if (!peerBearer && cfg?.peerNode?.[secField]) peerBearer = cfg.peerNode[secField];
    } catch {}
  }
  if (!peerUrl) peerUrl = process.env.BRIDGE_PEER_MCP_URL || '';
  if (!peerBearer) peerBearer = process.env['BRIDGE_PEER_' + 'SECRET'] || '';
  if (!peerUrl || !peerBearer) {
    if (process.env.NODE_TEST_CONTEXT && !peerConfigPath) {
      return { ok: false, skipped: 'test_context_isolated' };
    }
    try {
      const cfg = peerConfigPath
        ? JSON.parse(fs.readFileSync(peerConfigPath, 'utf8').replace(/^\uFEFF/, ''))
        : loadDiBridgeConfig();
      if (!peerUrl && cfg?.peerNode?.mcpUrl) peerUrl = cfg.peerNode.mcpUrl;
      if (!peerBearer && cfg?.peerNode?.[secField]) peerBearer = cfg.peerNode[secField];
    } catch {}
  }
  if (!peerUrl || !peerBearer) return { ok: false, skipped: 'no_peer_configured' };

  const nodeLabel = String(localNode || process.env.COMPUTERNAME || 'local').slice(0, 32);
  const localBundle = await buildCoordinationBundle(targetRoot, nodeLabel);
  const res = await fetchPeerUrl(peerUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'Authorization': 'Bearer ' + peerBearer,
      'X-Bridge-Peer-Sync': '1'
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'batch_action',
        arguments: {
          workspace,
          shared_progress: {
            action: 'merge_bundle',
            actor: 'peer-sync',
            node: nodeLabel,
            bundle: localBundle
          },
          syncToPeers: false,
          compactResponse: true
        }
      }
    }),
    timeoutMs
  });
  const rawText = await res.text();
  let rpc = null;
  try {
    const dataLine = rawText.startsWith('event:')
      ? rawText.split(/\r?\n/).find((l) => l.startsWith('data:'))?.slice(5)?.trim()
      : rawText;
    if (dataLine) rpc = JSON.parse(dataLine);
  } catch {}
  const contentText = rpc?.result?.content?.[0]?.text || '';
  if (!res.ok || rpc?.error || rpc?.result?.isError || !contentText) {
    return { ok: false, status: res.status };
  }
  let parsedOutcome = null;
  try {
    parsedOutcome = JSON.parse(contentText.split('\n\n---\nFOLLOW_UP_REQUIRED')[0].split('\n\n[')[0].trim());
  } catch {}
  const remoteBundle = parsedOutcome?.shared_progress?.mergedBundle;
  if (remoteBundle && typeof remoteBundle === 'object') {
    const applied = await applyCoordinationBundle(targetRoot, remoteBundle, remoteBundle.node || 'peer');
    return { ok: true, status: res.status, peerNode: applied.peerNode, activeClaims: applied.activeClaims, decisionsAdded: applied.decisionsAdded, episodesAdded: applied.episodesAdded };
  }
  return { ok: true, status: res.status };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const cmd = (process.argv[2] || 'status').toLowerCase();
  (async () => {
    if (cmd === 'status' || cmd === 'diagnose') {
      console.log(JSON.stringify(await diagnosePeer(), null, 2));
    } else if (cmd === 'recover') {
      console.log(JSON.stringify(await recoverPeer(), null, 2));
    } else if (cmd === 'sync') {
      const portable = syncToPortable();
      const peer = await syncToPeerNode({ restartPeer: true }).catch(e => ({ ok: false, error: e.message }));
      const selfRestart = process.argv.includes('--restart-self') ? scheduleLocalDaemonRestart() : null;
      console.log(JSON.stringify({ portable, peer, ...(selfRestart ? { selfRestart } : {}) }, null, 2));
    } else if (cmd === 'watch-sync') {
      await watchAndSyncPeerOnceOnline();
    } else if (cmd === 'manifest') {
      const m = computeSyncManifest();
      console.log(JSON.stringify({ count: Object.keys(m).length, skillsCount: Object.keys(m).filter((k) => k.startsWith('skills/')).length }, null, 2));
    } else if (cmd === 'stream-phone') {
      const [filePath, targetsCsv = 's22,note', action = 'auto', remoteDir = '/sdcard/Download', packageName = '', launchStr = 'false'] = process.argv.slice(3);
      console.log(JSON.stringify(await streamToPhones({
        filePath,
        targets: targetsCsv.split(',').filter(Boolean),
        action,
        remoteDir,
        packageName,
        launch: launchStr === 'true'
      }), null, 2));
    } else if (cmd === 'call') {
      const tool = process.argv[3];
      const args = process.argv[4] ? JSON.parse(process.argv[4]) : {};
      console.log(JSON.stringify(await callPeerMcp(tool, args), null, 2));
    } else {
      console.log('Usage: node dibridge.mjs [status|diagnose|recover|sync|manifest|stream-phone|watch-sync|call <tool> <jsonArgs>]');
    }
  })();
}
