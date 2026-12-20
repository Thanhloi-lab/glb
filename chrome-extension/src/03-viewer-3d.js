  function mountCardInlineAtToken(responseEl, mKey, cleanUrl, card) {
    if (!responseEl || !card) return false;
    const baseKeyNoWs = stripKeyWs(mKey);
    const targetRel = baseKeyNoWs.replace(/^\/media\//, '');
    if (!targetRel) return false;
    try {
      const walker = document.createTreeWalker(responseEl, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const val = node.nodeValue || '';
          if (!val.includes('[LOCAL_MEDIA:')) return NodeFilter.FILTER_SKIP;
          const p = node.parentElement;
          if (!p) return NodeFilter.FILTER_REJECT;
          if (p.closest('pre, code, script, style, model-thoughts, [data-test-id*="thought"], .thought-container, .mcp-inline-media-gallery, .mcp-inline-media-card, .mcp-local-media-token, rich-textarea, .ql-editor')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let textNode;
      while ((textNode = walker.nextNode()) !== null) {
        const val = textNode.nodeValue || '';
        LOCAL_MEDIA_TOKEN_REGEX.lastIndex = 0;
        let tm;
        while ((tm = LOCAL_MEDIA_TOKEN_REGEX.exec(val)) !== null) {
          const rawTokenPath = (tm[1] || '').trim();
          const qSplitIdx = rawTokenPath.indexOf('?');
          const { relPath, inferredWs } = normalizeWorkspaceRelPath(qSplitIdx >= 0 ? rawTokenPath.slice(0, qSplitIdx) : rawTokenPath);
          if (relPath !== targetRel) continue;
          const tokenQueryWs = (qSplitIdx >= 0 ? extractWsFromUrl(rawTokenPath) : '') || inferredWs;
          const targetWs = extractWsFromUrl(mKey) || extractWsFromUrl(cleanUrl);
          if (tokenQueryWs && targetWs && tokenQueryWs !== targetWs) continue;
          const matchStart = tm.index;
          const matchEnd = matchStart + tm[0].length;
          const beforeText = val.slice(0, matchStart);
          const matchedToken = val.slice(matchStart, matchEnd);
          const afterText = val.slice(matchEnd);
          const frag = document.createDocumentFragment();
          if (beforeText) frag.appendChild(document.createTextNode(beforeText));
          const hiddenToken = document.createElement('span');
          hiddenToken.className = 'mcp-local-media-token';
          hiddenToken.style.cssText = 'display:none !important;';
          hiddenToken.textContent = matchedToken;
          frag.appendChild(hiddenToken);
          frag.appendChild(card);
          if (afterText) frag.appendChild(document.createTextNode(afterText));
          textNode.replaceWith(frag);
          return true;
        }
      }
    } catch {}
    return false;
  }

  function fetchStudioDataUri(cleanUrl, onHydrated, isBinaryModel = false, onFail = null) {
    if (!cleanUrl || typeof onHydrated !== 'function') { if (onFail) onFail(); return; }
    if (cleanUrl.startsWith('data:')) {
      onHydrated(cleanUrl);
      return;
    }
    const cached = getCachedDataUri(cleanUrl);
    if (cached && cached.startsWith('data:')) {
      onHydrated(cached);
      return;
    }
    const maxBytes = isBinaryModel ? (96 * 1024 * 1024) : (32 * 1024 * 1024);
    const runFetchLoop = () => {
      const rawCandidates = [];
      if (isFixture && /^http:\/\/(?:127\.0\.0\.1|localhost):/i.test(location.origin)) {
        try {
          const u = new URL(normalizeMediaUrl(cleanUrl), location.origin);
          const idx = u.pathname.indexOf('/media/');
          let rel = u.searchParams.get('path') || '';
          if (!rel && idx >= 0) {
            rel = decodeURIComponent(u.pathname.slice(idx + 7));
            const parts = rel.split('/');
            if (parts.length > 1 && /^[a-f0-9]{32,64}$/i.test(parts[0])) rel = parts.slice(1).join('/');
          }
          const ws = u.searchParams.get('ws') || '';
          if (rel) {
            const localOriginApi = location.origin + '/api/media?path=' + encodeURIComponent(rel) + (ws ? '&ws=' + encodeURIComponent(ws) : '');
            rawCandidates.push(localOriginApi);
            rawCandidates.push(localOriginApi + '&node=peer');
          }
        } catch {}
      }
      const guiUrl = toGuiMediaUrl(cleanUrl);
      if (guiUrl) rawCandidates.push(guiUrl);
      const loopback = toLoopbackMediaUrl(cleanUrl);
      if (loopback) rawCandidates.push(loopback);
      rawCandidates.push(cleanUrl);
      if (guiUrl && !guiUrl.includes('node=peer')) rawCandidates.push(guiUrl + '&node=peer');
      const candidates = [];
      for (const c of rawCandidates) {
        if (!c || candidates.includes(c)) continue;
        if (!isBinaryModel && /^http:\/\/(?:127\.0\.0\.1|localhost):/i.test(c) && !c.includes('preview=')) {
          candidates.push(c + (c.includes('?') ? '&' : '?') + 'preview=1');
        }
        candidates.push(c);
      }
      (async () => {
        for (const candidateUrl of candidates) {
          try {
            const res = await fetch(candidateUrl, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store' });
            if (!res.ok) continue;
            if (isBinaryModel) {
              const ab = await res.arrayBuffer();
              if (!ab || ab.byteLength === 0 || ab.byteLength > maxBytes) continue;
              onHydrated(ab);
              return;
            }
            const blob = await res.blob();
            if (!blob || blob.size === 0 || blob.size > maxBytes) continue;
            const dUri = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            if (dUri && dUri.startsWith('data:')) {
              setCachedDataUri(cleanUrl, dUri);
              onHydrated(dUri);
              return;
            }
          } catch {}
        }
        if (onFail) onFail();
      })();
    };
    if (isBinaryModel && !isFixture) {
      const fastGui = toGuiMediaUrl(cleanUrl);
      if (fastGui) {
        (async () => {
          try {
            const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
            const res = await fetch(fastGui, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', signal: ctrl?.signal });
            if (timer) clearTimeout(timer);
            if (res.ok) {
              const ab = await res.arrayBuffer();
              if (ab && ab.byteLength > 0 && ab.byteLength <= maxBytes) {
                onHydrated(ab);
                return;
              }
            }
          } catch {}
          if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
            const failKey = canonicalMediaKey(cleanUrl) || cleanUrl;
            if (isMediaFetchSuppressed(failKey)) { if (onFail) onFail(); return; }
            try {
              chrome.runtime.sendMessage({ type: 'MCP_FETCH_MEDIA_DATA_URI', url: cleanUrl }, resp => {
                if (!chrome.runtime?.lastError && resp?.ok && typeof resp.dataUri === 'string' && resp.dataUri.startsWith('data:')) {
                  setCachedDataUri(cleanUrl, resp.dataUri);
                  onHydrated(resp.dataUri);
                  return;
                }
                if (!chrome.runtime?.lastError && (resp?.notFound || /\b(?:403|404|410)\b/.test(String(resp?.error || '')))) {
                  markMediaFetchNotFound(failKey);
                  if (onFail) onFail();
                  return;
                }
                if (!chrome.runtime?.lastError && resp && resp.ok === false && /^HTTP\s+\d{3}\b/i.test(String(resp.error || ''))) {
                  if (onFail) onFail();
                  return;
                }
                runFetchLoop();
              });
              return;
            } catch {}
          }
          runFetchLoop();
        })();
        return;
      }
    }
    if (!isFixture && typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
      const failKey = canonicalMediaKey(cleanUrl) || cleanUrl;
      if (isMediaFetchSuppressed(failKey)) {
        if (onFail) onFail();
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: 'MCP_FETCH_MEDIA_DATA_URI', url: cleanUrl }, resp => {
          if (!chrome.runtime?.lastError && resp?.ok && typeof resp.dataUri === 'string' && resp.dataUri.startsWith('data:')) {
            setCachedDataUri(cleanUrl, resp.dataUri);
            onHydrated(resp.dataUri);
            return;
          }
          if (!chrome.runtime?.lastError && (resp?.notFound || /\b(?:403|404|410)\b/.test(String(resp?.error || '')))) {
            markMediaFetchNotFound(failKey);
            if (onFail) onFail();
            return;
          }
          if (!chrome.runtime?.lastError && resp && resp.ok === false && /^HTTP\s+\d{3}\b/i.test(String(resp.error || ''))) {
            if (onFail) onFail();
            return;
          }
          runFetchLoop();
        });
        return;
      } catch {}
    }
    runFetchLoop();
  }

  function parseGlbGeometry(ab) {
    if (!ab || ab.byteLength < 20) throw Error('Invalid GLB buffer');
    const dv = new DataView(ab);
    if (dv.getUint32(0, true) !== 0x46546C67 || dv.getUint32(4, true) !== 2) {
      throw Error('Unsupported GLB header');
    }
    let offset = 12;
    let json = null;
    let binOffset = 0;
    let binLen = 0;
    while (offset + 8 <= ab.byteLength) {
      const chunkLen = dv.getUint32(offset, true);
      const chunkType = dv.getUint32(offset + 4, true);
      offset += 8;
      if (offset + chunkLen > ab.byteLength) break;
      if (chunkType === 0x4E4F534A) {
        json = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(ab, offset, chunkLen)));
      } else if (chunkType === 0x004E4942) {
        binOffset = offset;
        binLen = chunkLen;
      }
      offset += chunkLen;
    }
    if (!json || !Array.isArray(json.meshes) || !binLen) throw Error('GLB contains no binary mesh data');
    const accessors = json.accessors || [];
    const bufferViews = json.bufferViews || [];
    const typeComps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    const compBytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

    const readScalar = (bytePos, compType, normalized) => {
      switch (compType) {
        case 5126: return dv.getFloat32(bytePos, true);
        case 5125: return dv.getUint32(bytePos, true);
        case 5123: { const v = dv.getUint16(bytePos, true); return normalized ? v / 65535 : v; }
        case 5122: { const v = dv.getInt16(bytePos, true); return normalized ? Math.max(-1, v / 32767) : v; }
        case 5121: { const v = dv.getUint8(bytePos); return normalized ? v / 255 : v; }
        case 5120: { const v = dv.getInt8(bytePos); return normalized ? Math.max(-1, v / 127) : v; }
        default: return 0;
      }
    };

    const readAccessor = (accIdx) => {
      const acc = accessors[accIdx];
      if (!acc || acc.bufferView === undefined) return null;
      const bv = bufferViews[acc.bufferView];
      if (!bv) return null;
      const nComp = typeComps[acc.type] || 1;
      const cSize = compBytes[acc.componentType] || 4;
      const stride = bv.byteStride || (nComp * cSize);
      const start = binOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
      const count = acc.count || 0;
      const out = acc.type === 'SCALAR' && acc.componentType !== 5126
        ? new Uint32Array(count)
        : new Float32Array(count * nComp);
      for (let i = 0; i < count; i++) {
        const base = start + i * stride;
        for (let c = 0; c < nComp; c++) {
          out[i * nComp + c] = readScalar(base + c * cSize, acc.componentType, Boolean(acc.normalized));
        }
      }
      return { data: out, count, nComp };
    };

    const mul4 = (a, b) => {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          o[c * 4 + r] = a[0 * 4 + r] * b[c * 4 + 0] + a[1 * 4 + r] * b[c * 4 + 1] + a[2 * 4 + r] * b[c * 4 + 2] + a[3 * 4 + r] * b[c * 4 + 3];
        }
      }
      return o;
    };
    const nodeLocalMat = (node) => {
      if (Array.isArray(node?.matrix) && node.matrix.length === 16) return new Float32Array(node.matrix);
      const [tx = 0, ty = 0, tz = 0] = node?.translation || [];
      const [qx = 0, qy = 0, qz = 0, qw = 1] = node?.rotation || [];
      const [sx = 1, sy = 1, sz = 1] = node?.scale || [];
      const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
      const xx = qx * x2, xy = qx * y2, xz = qx * z2;
      const yy = qy * y2, yz = qy * z2, zz = qz * z2;
      const wx = qw * x2, wy = qw * y2, wz = qw * z2;
      return new Float32Array([
        (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
        (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
        (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
        tx, ty, tz, 1
      ]);
    };

    const posChunks = [], normChunks = [], colChunks = [], idxChunks = [];
    let totalVerts = 0;
    const materials = json.materials || [];

    const appendMesh = (meshIdx, worldMat) => {
      const mesh = json.meshes[meshIdx];
      if (!mesh || !Array.isArray(mesh.primitives)) return;
      for (const prim of mesh.primitives) {
        if (prim.mode !== undefined && prim.mode !== 4) continue;
        const posAcc = prim.attributes?.POSITION !== undefined ? readAccessor(prim.attributes.POSITION) : null;
        if (!posAcc || !posAcc.count) continue;
        const vCount = posAcc.count;
        const pOut = new Float32Array(vCount * 3);
        for (let i = 0; i < vCount; i++) {
          const x = posAcc.data[i * 3], y = posAcc.data[i * 3 + 1], z = posAcc.data[i * 3 + 2];
          pOut[i * 3] = worldMat[0] * x + worldMat[4] * y + worldMat[8] * z + worldMat[12];
          pOut[i * 3 + 1] = worldMat[1] * x + worldMat[5] * y + worldMat[9] * z + worldMat[13];
          pOut[i * 3 + 2] = worldMat[2] * x + worldMat[6] * y + worldMat[10] * z + worldMat[14];
        }
        let idxArr;
        if (prim.indices !== undefined) {
          const iAcc = readAccessor(prim.indices);
          idxArr = iAcc ? iAcc.data : null;
        }
        if (!idxArr) {
          idxArr = new Uint32Array(vCount);
          for (let i = 0; i < vCount; i++) idxArr[i] = i;
        }
        let nOut = new Float32Array(vCount * 3);
        const normAcc = prim.attributes?.NORMAL !== undefined ? readAccessor(prim.attributes.NORMAL) : null;
        if (normAcc && normAcc.count === vCount) {
          for (let i = 0; i < vCount; i++) {
            const nx = normAcc.data[i * 3], ny = normAcc.data[i * 3 + 1], nz = normAcc.data[i * 3 + 2];
            const rx = worldMat[0] * nx + worldMat[4] * ny + worldMat[8] * nz;
            const ry = worldMat[1] * nx + worldMat[5] * ny + worldMat[9] * nz;
            const rz = worldMat[2] * nx + worldMat[6] * ny + worldMat[10] * nz;
            const len = Math.hypot(rx, ry, rz) || 1;
            nOut[i * 3] = rx / len; nOut[i * 3 + 1] = ry / len; nOut[i * 3 + 2] = rz / len;
          }
        } else {
          for (let t = 0; t + 2 < idxArr.length; t += 3) {
            const i0 = idxArr[t] * 3, i1 = idxArr[t + 1] * 3, i2 = idxArr[t + 2] * 3;
            const ux = pOut[i1] - pOut[i0], uy = pOut[i1 + 1] - pOut[i0 + 1], uz = pOut[i1 + 2] - pOut[i0 + 2];
            const vx = pOut[i2] - pOut[i0], vy = pOut[i2 + 1] - pOut[i0 + 1], vz = pOut[i2 + 2] - pOut[i0 + 2];
            const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
            nOut[i0] += cx; nOut[i0 + 1] += cy; nOut[i0 + 2] += cz;
            nOut[i1] += cx; nOut[i1 + 1] += cy; nOut[i1 + 2] += cz;
            nOut[i2] += cx; nOut[i2 + 1] += cy; nOut[i2 + 2] += cz;
          }
          for (let i = 0; i < vCount; i++) {
            const len = Math.hypot(nOut[i * 3], nOut[i * 3 + 1], nOut[i * 3 + 2]) || 1;
            nOut[i * 3] /= len; nOut[i * 3 + 1] /= len; nOut[i * 3 + 2] /= len;
          }
        }
        const cOut = new Float32Array(vCount * 3);
        const matFactor = materials[prim.material]?.pbrMetallicRoughness?.baseColorFactor || [0.76, 0.80, 0.86, 1];
        const colAcc = prim.attributes?.COLOR_0 !== undefined ? readAccessor(prim.attributes.COLOR_0) : null;
        for (let i = 0; i < vCount; i++) {
          const cr = colAcc ? colAcc.data[i * colAcc.nComp] : 1;
          const cg = colAcc ? colAcc.data[i * colAcc.nComp + 1] : 1;
          const cb = colAcc ? colAcc.data[i * colAcc.nComp + 2] : 1;
          cOut[i * 3] = cr * matFactor[0];
          cOut[i * 3 + 1] = cg * matFactor[1];
          cOut[i * 3 + 2] = cb * matFactor[2];
        }
        const shiftedIdx = new Uint32Array(idxArr.length);
        for (let i = 0; i < idxArr.length; i++) shiftedIdx[i] = idxArr[i] + totalVerts;
        posChunks.push(pOut);
        normChunks.push(nOut);
        colChunks.push(cOut);
        idxChunks.push(shiftedIdx);
        totalVerts += vCount;
      }
    };

    const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const nodes = json.nodes || [];
    const visited = new Set();
    const walkNode = (nIdx, parentMat) => {
      if (visited.has(nIdx) || !nodes[nIdx]) return;
      visited.add(nIdx);
      const wMat = mul4(parentMat, nodeLocalMat(nodes[nIdx]));
      if (nodes[nIdx].mesh !== undefined) appendMesh(nodes[nIdx].mesh, wMat);
      for (const ch of nodes[nIdx].children || []) walkNode(ch, wMat);
    };
    const rootNodes = json.scenes?.[json.scene ?? 0]?.nodes;
    if (Array.isArray(rootNodes) && rootNodes.length) {
      for (const rn of rootNodes) walkNode(rn, ident);
    } else if (nodes.length) {
      for (let i = 0; i < nodes.length; i++) walkNode(i, ident);
    } else {
      for (let m = 0; m < json.meshes.length; m++) appendMesh(m, ident);
    }
    if (!totalVerts) throw Error('GLB yielded 0 vertices');

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = new Float32Array(totalVerts * 3);
    let vOff = 0;
    for (let k = 0; k < posChunks.length; k++) {
      positions.set(posChunks[k], vOff);
      normals.set(normChunks[k], vOff);
      colors.set(colChunks[k], vOff);
      vOff += posChunks[k].length;
    }
    const totalIndices = idxChunks.reduce((acc, a) => acc + a.length, 0);
    const indices = new Uint32Array(totalIndices);
    let iOff = 0;
    for (const ic of idxChunks) { indices.set(ic, iOff); iOff += ic.length; }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
    const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-5);
    const scale = 1.75 / span;
    for (let i = 0; i < positions.length; i += 3) {
      positions[i] = (positions[i] - cx) * scale;
      positions[i + 1] = (positions[i + 1] - cy) * scale;
      positions[i + 2] = (positions[i + 2] - cz) * scale;
    }
    const wireIndices = new Uint32Array((totalIndices / 3 | 0) * 6);
    let wOff = 0;
    for (let t = 0; t + 2 < totalIndices; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2];
      wireIndices[wOff++] = a; wireIndices[wOff++] = b;
      wireIndices[wOff++] = b; wireIndices[wOff++] = c;
      wireIndices[wOff++] = c; wireIndices[wOff++] = a;
    }
    return { positions, normals, colors, indices, wireIndices, vertCount: totalVerts, triCount: (totalIndices / 3) | 0 };
  }

  function mountGlbTurntableViewer(card, canvas, hudEl, dataUri, fileName, state) {
    try {
      let ab;
      if (dataUri instanceof ArrayBuffer) {
        ab = dataUri;
      } else if (ArrayBuffer.isView(dataUri)) {
        ab = dataUri.buffer.slice(dataUri.byteOffset, dataUri.byteOffset + dataUri.byteLength);
      } else {
        const comma = dataUri.indexOf(',');
        const binStr = atob(comma >= 0 ? dataUri.slice(comma + 1) : dataUri);
        const bytes = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        ab = bytes.buffer;
      }
      const geom = parseGlbGeometry(ab);
      card.setAttribute('data-mcp-hydrated', 'glb-ready');
      card.setAttribute('data-glb-verts', String(geom.vertCount));
      card.setAttribute('data-glb-tris', String(geom.triCount));
      hudEl.textContent = `${fileName} · ${geom.vertCount.toLocaleString()} verts · ${geom.triCount.toLocaleString()} tris`;

      if (!window.__mcpActiveWebGlEntries) window.__mcpActiveWebGlEntries = [];
      while (window.__mcpActiveWebGlEntries.length >= 4) {
        const victimIdx = window.__mcpActiveWebGlEntries.findIndex(e => !e?.canvas?.isConnected || !e?.state?.inViewport);
        const drop = window.__mcpActiveWebGlEntries.splice(victimIdx >= 0 ? victimIdx : 0, 1)[0];
        if (drop && typeof drop.dispose === 'function') {
          try { drop.dispose(); } catch {}
        } else if (drop?.gl) {
          try {
            if (drop.state) drop.state.demotedTo2d = true;
            if (typeof drop.gl.isContextLost !== 'function' || !drop.gl.isContextLost()) {
              drop.gl.getExtension('WEBGL_lose_context')?.loseContext();
            }
          } catch {}
          drop.gl = null;
        }
      }
      let gl = canvas.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true })
        || canvas.getContext('experimental-webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
      if (gl && typeof gl.isContextLost === 'function' && gl.isContextLost()) gl = null;

      let glRes = null;
      if (gl) {
        const vsSrc = `
          attribute vec3 aPos;
          attribute vec3 aNorm;
          attribute vec3 aCol;
          uniform float uYaw;
          uniform float uPitch;
          uniform float uDist;
          uniform float uAspect;
          varying vec3 vNorm;
          varying vec3 vCol;
          varying vec3 vViewPos;
          void main() {
            float cy = cos(uYaw), sy = sin(uYaw);
            float cx = cos(uPitch), sx = sin(uPitch);
            vec3 p1 = vec3(cy * aPos.x + sy * aPos.z, aPos.y, -sy * aPos.x + cy * aPos.z);
            vec3 p2 = vec3(p1.x, cx * p1.y - sx * p1.z, sx * p1.y + cx * p1.z);
            vec3 n1 = vec3(cy * aNorm.x + sy * aNorm.z, aNorm.y, -sy * aNorm.x + cy * aNorm.z);
            vNorm = normalize(vec3(n1.x, cx * n1.y - sx * n1.z, sx * n1.y + cx * n1.z));
            vCol = aCol;
            vec3 vp = vec3(p2.x, p2.y, p2.z - uDist);
            vViewPos = vp;
            float f = 2.82;
            float near = 0.05, far = 40.0;
            gl_Position = vec4((f / uAspect) * vp.x, f * vp.y, (vp.z * (far + near) + 2.0 * far * near) / (near - far), -vp.z);
          }
        `;
        const fsSrc = `
          precision mediump float;
          varying vec3 vNorm;
          varying vec3 vCol;
          varying vec3 vViewPos;
          uniform int uMode;
          void main() {
            if (uMode == 2) {
              gl_FragColor = vec4(0.62, 0.90, 1.0, 0.95);
              return;
            }
            vec3 N = normalize(vNorm);
            if (!gl_FrontFacing) N = -N;
            vec3 V = normalize(-vViewPos);
            vec3 L1 = normalize(vec3(0.58, 0.72, 0.65));
            vec3 L2 = normalize(vec3(-0.68, 0.22, 0.48));
            vec3 L3 = normalize(vec3(0.0, 0.45, -0.88));
            float d1 = max(dot(N, L1), 0.0);
            float d2 = max(dot(N, L2), 0.0);
            float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6) * max(dot(N, L3) * 0.5 + 0.5, 0.0);
            vec3 H = normalize(L1 + V);
            float spec = pow(max(dot(N, H), 0.0), 32.0) * (uMode == 1 ? 0.16 : 0.22);
            vec3 base = uMode == 1 ? vec3(0.83, 0.77, 0.72) : (uMode == 3 ? vec3(0.11, 0.15, 0.24) : vCol);
            vec3 lit = base * (0.20 + 0.78 * d1 * vec3(1.0, 0.98, 0.95) + 0.28 * d2 * vec3(0.72, 0.84, 1.0))
                     + vec3(0.38, 0.54, 0.76) * rim * 0.35
                     + vec3(1.0) * spec;
            gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
          }
        `;
        const compile = (type, src) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
        };
        const vs = compile(gl.VERTEX_SHADER, vsSrc);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (vs && fs) {
          const prog = gl.createProgram();
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            const uintExt = geom.vertCount > 65535 ? gl.getExtension('OES_element_index_uint') : true;
            const mkBuf = (target, arr) => {
              const b = gl.createBuffer();
              gl.bindBuffer(target, b);
              gl.bufferData(target, arr, gl.STATIC_DRAW);
              return b;
            };
            const useUint32 = geom.vertCount > 65535 && Boolean(uintExt);
            const idxType = useUint32 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
            const triData = useUint32 ? geom.indices : new Uint16Array(geom.indices);
            const wireData = useUint32 ? geom.wireIndices : new Uint16Array(geom.wireIndices);
            glRes = {
              prog,
              posBuf: mkBuf(gl.ARRAY_BUFFER, geom.positions),
              normBuf: mkBuf(gl.ARRAY_BUFFER, geom.normals),
              colBuf: mkBuf(gl.ARRAY_BUFFER, geom.colors),
              triBuf: mkBuf(gl.ELEMENT_ARRAY_BUFFER, triData),
              wireBuf: mkBuf(gl.ELEMENT_ARRAY_BUFFER, wireData),
              idxType,
              triLen: triData.length,
              wireLen: wireData.length,
              aPos: gl.getAttribLocation(prog, 'aPos'),
              aNorm: gl.getAttribLocation(prog, 'aNorm'),
              aCol: gl.getAttribLocation(prog, 'aCol'),
              uYaw: gl.getUniformLocation(prog, 'uYaw'),
              uPitch: gl.getUniformLocation(prog, 'uPitch'),
              uDist: gl.getUniformLocation(prog, 'uDist'),
              uAspect: gl.getUniformLocation(prog, 'uAspect'),
              uMode: gl.getUniformLocation(prog, 'uMode')
            };
          }
        }
      }

      const drawFrame = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(320, Math.round((canvas.clientWidth || 680) * dpr));
        const h = Math.max(240, Math.round((canvas.clientHeight || 420) * dpr));
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        const aspect = w / h;

        if (gl && glRes && !state.demotedTo2d && !state.contextLost) {
          gl.viewport(0, 0, w, h);
          gl.clearColor(0.03, 0.06, 0.12, 1.0);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST);
          gl.useProgram(glRes.prog);
          const bindAttr = (buf, loc) => {
            if (loc < 0) return;
            gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.enableVertexAttribArray(loc);
            gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
          };
          bindAttr(glRes.posBuf, glRes.aPos);
          bindAttr(glRes.normBuf, glRes.aNorm);
          bindAttr(glRes.colBuf, glRes.aCol);
          gl.uniform1f(glRes.uYaw, state.yaw);
          gl.uniform1f(glRes.uPitch, state.pitch);
          gl.uniform1f(glRes.uDist, state.dist);
          gl.uniform1f(glRes.uAspect, aspect);
          if (state.shaderMode === 'wire') {
            gl.enable(gl.POLYGON_OFFSET_FILL);
            gl.polygonOffset(1.0, 1.0);
            gl.uniform1i(glRes.uMode, 3);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.triBuf);
            gl.drawElements(gl.TRIANGLES, glRes.triLen, glRes.idxType, 0);
            gl.disable(gl.POLYGON_OFFSET_FILL);
            gl.uniform1i(glRes.uMode, 2);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.wireBuf);
            gl.drawElements(gl.LINES, glRes.wireLen, glRes.idxType, 0);
          } else {
            gl.uniform1i(glRes.uMode, state.shaderMode === 'clay' ? 1 : 0);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, glRes.triBuf);
            gl.drawElements(gl.TRIANGLES, glRes.triLen, glRes.idxType, 0);
          }
          return;
        }

        const ctx2d = canvas.getContext('2d');
        if (!ctx2d) return;
        ctx2d.fillStyle = '#070d1a';
        ctx2d.fillRect(0, 0, w, h);
        const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw);
        const cx = Math.cos(state.pitch), sx = Math.sin(state.pitch);
        const f = 2.82;
        const step = Math.max(1, Math.ceil(geom.triCount / 4000)) * 3;
        const tris = [];
        for (let t = 0; t + 2 < geom.indices.length; t += step) {
          const idxs = [geom.indices[t], geom.indices[t + 1], geom.indices[t + 2]];
          const pts = [];
          let avgZ = 0, nxSum = 0, nySum = 0, nzSum = 0;
          let cr = 0, cg = 0, cb = 0;
          let clipped = false;
          for (const vi of idxs) {
            const px = geom.positions[vi * 3], py = geom.positions[vi * 3 + 1], pz = geom.positions[vi * 3 + 2];
            const p1x = cy * px + sy * pz, p1z = -sy * px + cy * pz;
            const p2y = cx * py - sx * p1z, p2z = sx * py + cx * p1z - state.dist;
            if (p2z >= -0.06) { clipped = true; break; }
            const invW = 1 / (-p2z);
            pts.push([(0.5 + 0.5 * (f / aspect) * p1x * invW) * w, (0.5 - 0.5 * f * p2y * invW) * h]);
            avgZ += p2z;
            const nx = geom.normals[vi * 3], ny = geom.normals[vi * 3 + 1], nz = geom.normals[vi * 3 + 2];
            const n1x = cy * nx + sy * nz, n1z = -sy * nx + cy * nz;
            nxSum += n1x; nySum += cx * ny - sx * n1z; nzSum += sx * ny + cx * n1z;
            cr += geom.colors[vi * 3]; cg += geom.colors[vi * 3 + 1]; cb += geom.colors[vi * 3 + 2];
          }
          if (!clipped) tris.push({ pts, z: avgZ / 3, nx: nxSum, ny: nySum, nz: nzSum, cr: cr / 3, cg: cg / 3, cb: cb / 3 });
        }
        tris.sort((a, b) => a.z - b.z);
        for (const tr of tris) {
          ctx2d.beginPath();
          ctx2d.moveTo(tr.pts[0][0], tr.pts[0][1]);
          ctx2d.lineTo(tr.pts[1][0], tr.pts[1][1]);
          ctx2d.lineTo(tr.pts[2][0], tr.pts[2][1]);
          ctx2d.closePath();
          if (state.shaderMode === 'wire') {
            ctx2d.strokeStyle = '#9dd2ff';
            ctx2d.lineWidth = 1;
            ctx2d.stroke();
          } else {
            const nLen = Math.hypot(tr.nx, tr.ny, tr.nz) || 1;
            const shade = 0.24 + 0.76 * Math.abs((tr.nx * 0.58 + tr.ny * 0.72 + tr.nz * 0.65) / nLen);
            const br = state.shaderMode === 'clay' ? 0.83 : tr.cr;
            const bg = state.shaderMode === 'clay' ? 0.77 : tr.cg;
            const bb = state.shaderMode === 'clay' ? 0.72 : tr.cb;
            ctx2d.fillStyle = `rgb(${Math.min(255, Math.round(br * shade * 255))},${Math.min(255, Math.round(bg * shade * 255))},${Math.min(255, Math.round(bb * shade * 255))})`;
            ctx2d.fill();
          }
        }
      };

      state.redraw = drawFrame;
      state.contextLost = false;
      state.inViewport = true;
      if (gl) window.__mcpActiveWebGlEntries.push({ canvas, gl, state });
      canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); state.contextLost = true; });
      canvas.addEventListener('webglcontextrestored', () => { state.contextLost = false; drawFrame(); });
      drawFrame();
      let rafActive = false;
      let io = null;
      const cleanupViewer = () => {
        rafActive = false;
        visAbort.abort();
        try { io?.disconnect(); } catch {}
      };
      const tick = () => {
        if (!canvas.isConnected) { cleanupViewer(); return; }
        if (document.visibilityState === 'hidden' || !state.inViewport || (state.contextLost && !state.demotedTo2d)) { rafActive = false; return; }
        if (state.autoSpin && !state.dragging) {
          state.yaw += 0.008;
          drawFrame();
        }
        requestAnimationFrame(tick);
      };
      const maybeResumeTick = () => {
        if (document.visibilityState !== 'hidden' && state.inViewport && canvas.isConnected && !rafActive) {
          rafActive = true;
          drawFrame();
          requestAnimationFrame(tick);
        }
      };
      if (typeof IntersectionObserver === 'function') {
        io = new IntersectionObserver((entries) => {
          for (const ent of entries) {
            state.inViewport = Boolean(ent.isIntersecting);
          }
          if (state.inViewport) maybeResumeTick();
        }, { threshold: 0.05 });
        io.observe(canvas);
      }
      const visAbort = new AbortController();
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') maybeResumeTick();
      }, { passive: true, signal: visAbort.signal });
      maybeResumeTick();
    } catch (err) {
      hudEl.textContent = `${fileName} · GLB parse error: ${err?.message || err}`;
    }
  }

  const vendorBundlePromises = new Map();
  function ensureVendorBundleLoaded(bundle) {
    if (bundle === 'three' && window.MCPThreeStudio?.mountThreeModelingStudio) return Promise.resolve(true);
    if (vendorBundlePromises.has(bundle)) return vendorBundlePromises.get(bundle);
    const p = new Promise((resolve) => {
      if (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage) {
        try {
          chrome.runtime.sendMessage({ type: 'MCP_LOAD_VENDOR_BUNDLE', bundle }, (res) => {
            void chrome.runtime.lastError;
            resolve(Boolean(res?.ok));
          });
          return;
        } catch {}
      }
      resolve(false);
    }).finally(() => {
      if (bundle === 'three' && !window.MCPThreeStudio?.mountThreeModelingStudio) vendorBundlePromises.delete(bundle);
    });
    vendorBundlePromises.set(bundle, p);
    return p;
  }

