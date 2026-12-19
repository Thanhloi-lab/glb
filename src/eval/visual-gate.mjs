import path from 'node:path';

export const IMAGE_OR_3D_GATE_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif',
  '.glb', '.gltf', '.blend', '.fbx', '.obj', '.stl', '.3mf'
]);

const INTERNAL_IGNORE_RE = /(?:^|\/)(?:\.agents|\.git|node_modules|\.artifacts)(?:\/|$)|(?:^|\/)(?:_tmp_|visual_eval_|preview_)/i;

function normalizeRel(p) {
  return String(p || '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

export function isImageOr3DDeliverablePath(filePath = '') {
  const norm = normalizeRel(filePath);
  if (!norm || INTERNAL_IGNORE_RE.test(norm)) return false;
  const ext = path.extname(norm).toLowerCase();
  return IMAGE_OR_3D_GATE_EXTS.has(ext);
}

function getOrCreateState(gateMap, root, sessionKey) {
  const key = `${path.resolve(root)}::${sessionKey || 'default'}`;
  let st = gateMap.get(key);
  if (!st) {
    if (gateMap.size >= 512) {
      const oldest = gateMap.keys().next().value;
      if (oldest !== undefined) gateMap.delete(oldest);
    }
    st = { pendingTargets: new Set(), evals: new Map(), inspectedImages: new Set() };
    gateMap.set(key, st);
  }
  return st;
}

export function recordSessionVisualDeliverables(gateMap, root, sessionKey, paths = []) {
  if (!Array.isArray(paths) || !paths.length) return;
  const matched = paths.map(normalizeRel).filter(isImageOr3DDeliverablePath);
  if (!matched.length) return;
  const st = getOrCreateState(gateMap, root, sessionKey);
  for (const rel of matched) st.pendingTargets.add(rel);
}

export function recordSessionVisualEval(gateMap, root, sessionKey, targetPath, evalResult) {
  if (!evalResult || typeof evalResult !== 'object') return;
  const st = getOrCreateState(gateMap, root, sessionKey);
  const norm = normalizeRel(targetPath || evalResult.target || evalResult.visualInspectPath || 'visual_eval');
  st.evals.set(norm, {
    commercialReady: evalResult.commercialReady !== false,
    score: Number(evalResult.score ?? 0),
    minScore: Number(evalResult.minScore ?? 92),
    defects: Array.isArray(evalResult.defects) ? evalResult.defects : []
  });
}

export function recordSessionVisualRead(gateMap, root, sessionKey, relPath) {
  const norm = normalizeRel(relPath);
  if (!norm) return;
  const st = getOrCreateState(gateMap, root, sessionKey);
  st.inspectedImages.add(norm);
}

export function evaluateSessionVisualGate(gateMap, root, sessionKey, batchVisualEvals = []) {
  const key = `${path.resolve(root)}::${sessionKey || 'default'}`;
  const st = gateMap.get(key);
  if (!st || st.pendingTargets.size === 0) {
    return { required: false, passed: true, pendingTargets: [], blockingIssues: [] };
  }
  const pendingTargets = [...st.pendingTargets];
  const allEvals = [...st.evals.values(), ...(Array.isArray(batchVisualEvals) ? batchVisualEvals.filter(Boolean) : [])];
  const hasAnyEval = allEvals.length > 0;
  const hasPassingEval = allEvals.some((e) => e.commercialReady === true);
  const failingEval = allEvals.find((e) => e.commercialReady === false);
  const hasVisualRead = st.inspectedImages.size > 0;

  const blockingIssues = [];
  const sampleList = pendingTargets.slice(0, 4).join(', ');
  if (!hasAnyEval) {
    blockingIssues.push(
      `Visual Eval Gate required for generated image/3D deliverables (${sampleList}): run batch_action.searches[{ visual_eval }] or verify_artifact({ commercialGate: true }) (>=92/100) before reporting.`
    );
  } else if (!hasPassingEval && failingEval) {
    blockingIssues.push(
      `Visual Eval Gate failed (${failingEval.score ?? 0}/${failingEval.minScore ?? 92}) for (${sampleList}): fix visual defects and re-verify until commercialReady=true.`
    );
  }
  if (!hasVisualRead) {
    blockingIssues.push(
      `Direct visual inspection required for (${sampleList}): inspect the rendered image (or _inspect_q85.jpg proxy) via read_file before reporting to the user.`
    );
  }

  return {
    required: true,
    passed: blockingIssues.length === 0,
    pendingTargets,
    hasPassingEval,
    hasVisualRead,
    blockingIssues
  };
}
