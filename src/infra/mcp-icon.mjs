import zlib from 'node:zlib';

export function buildMcpLogoSvg({ nodeId = 1, size = 64 } = {}) {
  const isNode2 = Number(nodeId) === 2;
  const gBridge = isNode2
    ? '<stop offset="0%" stop-color="#FBBF24"/><stop offset="55%" stop-color="#F59E0B"/><stop offset="100%" stop-color="#EA580C"/>'
    : '<stop offset="0%" stop-color="#38BDF8"/><stop offset="55%" stop-color="#2563EB"/><stop offset="100%" stop-color="#6366F1"/>';
  const gSpark = isNode2
    ? '<stop offset="0%" stop-color="#FEF08A"/><stop offset="100%" stop-color="#F97316"/>'
    : '<stop offset="0%" stop-color="#67E8F9"/><stop offset="100%" stop-color="#A855F7"/>';
  const idSuf = isNode2 ? '2' : '1';
  // v3 Integrated Architectural Block Monogram: G · [L + Spark Keystone] · B
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="Gemini Local Bridge (GLB) Icon">
  <defs>
    <linearGradient id="glb_l_${idSuf}" x1="25" y1="20" x2="38" y2="44" gradientUnits="userSpaceOnUse">${gBridge}</linearGradient>
    <linearGradient id="glb_k_${idSuf}" x1="31" y1="22" x2="38" y2="30" gradientUnits="userSpaceOnUse">${gSpark}</linearGradient>
  </defs>
  <rect width="64" height="64" rx="15" fill="#0B1120"/>
  <rect x="1.25" y="1.25" width="61.5" height="61.5" rx="13.75" fill="none" stroke="#1E293B" stroke-width="1.25"/>
  <path fill="#FFFFFF" d="M 13.5 21.0 L 22.0 21.0 L 22.0 25.2 L 13.8 25.2 C 12.6 25.2, 12.0 25.8, 12.0 27.0 L 12.0 37.0 C 12.0 38.2, 12.6 38.8, 13.8 38.8 L 18.2 38.8 L 18.2 33.8 L 14.8 33.8 L 14.8 29.8 L 22.4 29.8 L 22.4 39.2 C 22.4 41.5, 20.8 43.0, 18.4 43.0 L 11.8 43.0 C 9.3 43.0, 7.6 41.3, 7.6 38.8 L 7.6 25.2 C 7.6 22.7, 9.3 21.0, 11.8 21.0 Z"/>
  <path fill="url(#glb_l_${idSuf})" d="M 25.4 21.0 L 29.8 21.0 L 29.8 38.6 L 38.2 38.6 L 38.2 43.0 L 27.8 43.0 C 26.2 43.0, 25.4 42.1, 25.4 40.5 Z"/>
  <path fill="url(#glb_k_${idSuf})" d="M 34.4 22.2 C 35.1 24.7, 35.9 25.5, 38.4 26.2 C 35.9 26.9, 35.1 27.7, 34.4 30.2 C 33.7 27.7, 32.9 26.9, 30.4 26.2 C 32.9 25.5, 33.7 24.7, 34.4 22.2 Z"/>
  <path fill="#FFFFFF" fill-rule="evenodd" d="M 41.0 21.0 L 51.4 21.0 C 54.4 21.0, 56.2 22.7, 56.2 25.6 C 56.2 27.6, 55.2 29.1, 53.6 29.8 C 55.5 30.5, 56.6 32.2, 56.6 34.6 C 56.6 37.8, 54.6 43.0, 51.2 43.0 L 41.0 43.0 Z M 45.2 24.8 L 45.2 29.8 L 50.4 29.8 C 51.5 29.8, 52.1 29.1, 52.1 27.3 C 52.1 25.6, 51.5 24.8, 50.4 24.8 Z M 45.2 33.4 L 45.2 39.0 L 50.8 39.0 C 51.9 39.0, 52.5 38.1, 52.5 36.2 C 52.5 34.3, 51.9 33.4, 50.8 33.4 Z"/>
</svg>`;
}

export const MCP_PC_ICON_SVG = buildMcpLogoSvg({ nodeId: 1, size: 64 });
export const MCP_PC_ICON_SVG_NODE2 = buildMcpLogoSvg({ nodeId: 2, size: 64 });
export const MCP_PC_ICON_DATA_URI = `data:image/svg+xml;utf8,${encodeURIComponent(MCP_PC_ICON_SVG.replace(/\s+/g, ' ').trim())}`;
export const MCP_PC_ICON_NODE2_DATA_URI = `data:image/svg+xml;utf8,${encodeURIComponent(MCP_PC_ICON_SVG_NODE2.replace(/\s+/g, ' ').trim())}`;

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

export function buildPcIconPng(size = 64, nodeId = 1) {
  const isNode2 = Number(nodeId) === 2;
  const [lr, lg, lb] = isNode2 ? [245, 158, 11] : [37, 99, 235];
  const [kr, kg, kb] = isNode2 ? [253, 224, 71] : [56, 189, 248];
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const setPx = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    const idx = y * (size * 4 + 1) + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };
  const fillRect = (x0, y0, w, h, r, g, b, a = 255) => {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) setPx(x, y, r, g, b, a);
    }
  };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const dx = Math.max(0, 13 - x, x - (size - 14));
      const dy = Math.max(0, 13 - y, y - (size - 14));
      if (Math.hypot(dx, dy) > 12.5) setPx(x, y, 0, 0, 0, 0);
      else setPx(x, y, 11, 17, 32, 255);
    }
  }
  // Block 'G' (X: 8..22, Y: 21..43)
  fillRect(8, 21, 14, 4, 255, 255, 255);
  fillRect(8, 21, 4, 22, 255, 255, 255);
  fillRect(8, 39, 14, 4, 255, 255, 255);
  fillRect(18, 31, 4, 12, 255, 255, 255);
  fillRect(15, 31, 7, 4, 255, 255, 255);
  // Block 'L' (X: 25..38, Y: 21..43)
  fillRect(25, 21, 5, 22, kr, kg, kb);
  fillRect(25, 39, 13, 4, lr, lg, lb);
  // Integrated Spark Keystone inside L upper bay (cx=34, cy=27)
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (Math.pow(Math.abs(dx) / 4.3, 0.7) + Math.pow(Math.abs(dy) / 4.3, 0.7) <= 1.0) {
        setPx(34 + dx, 27 + dy, kr, kg, kb);
      }
    }
  }
  // Block 'B' (X: 41..56, Y: 21..43)
  fillRect(41, 21, 4, 22, 255, 255, 255);
  fillRect(41, 21, 14, 4, 255, 255, 255);
  fillRect(41, 30, 14, 4, 255, 255, 255);
  fillRect(41, 39, 15, 4, 255, 255, 255);
  fillRect(52, 23, 4, 8, 255, 255, 255);
  fillRect(52, 33, 4, 8, 255, 255, 255);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

export const MCP_PC_ICON_PNG = buildPcIconPng(64, 1);
export const MCP_PC_ICON_PNG_NODE2 = buildPcIconPng(64, 2);
export const MCP_PC_ICON_PNG_DATA_URI = `data:image/png;base64,${MCP_PC_ICON_PNG.toString('base64')}`;
export const MCP_PC_ICON_PNG_NODE2_DATA_URI = `data:image/png;base64,${MCP_PC_ICON_PNG_NODE2.toString('base64')}`;

function buildPcIconIco(pngBuf) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const dir = Buffer.alloc(16);
  dir[0] = 64;
  dir[1] = 64;
  dir.writeUInt16LE(1, 4);
  dir.writeUInt16LE(32, 6);
  dir.writeUInt32LE(pngBuf.length, 8);
  dir.writeUInt32LE(22, 12);
  return Buffer.concat([header, dir, pngBuf]);
}

export const MCP_PC_ICON_ICO = buildPcIconIco(MCP_PC_ICON_PNG);
export const MCP_PC_ICON_ICO_NODE2 = buildPcIconIco(MCP_PC_ICON_PNG_NODE2);

export function getMcpNodeIconSuite(nodeOrName = 1) {
  const raw = String(nodeOrName ?? '').trim();
  const isNode2 = (nodeOrName === 1 || raw === '1')
    ? false
    : (nodeOrName === 2 || raw === '2' || /2\b|portable/i.test(raw));
  return {
    nodeId: isNode2 ? 2 : 1,
    svg: isNode2 ? MCP_PC_ICON_SVG_NODE2 : MCP_PC_ICON_SVG,
    dataUri: isNode2 ? MCP_PC_ICON_NODE2_DATA_URI : MCP_PC_ICON_DATA_URI,
    png: isNode2 ? MCP_PC_ICON_PNG_NODE2 : MCP_PC_ICON_PNG,
    pngDataUri: isNode2 ? MCP_PC_ICON_PNG_NODE2_DATA_URI : MCP_PC_ICON_PNG_DATA_URI,
    ico: isNode2 ? MCP_PC_ICON_ICO_NODE2 : MCP_PC_ICON_ICO
  };
}

export function isMcpIconPath(pathname) {
  return /(?:^|\/)(?:favicon\.(?:ico|png|svg)|icon\.(?:svg|png)|logo\.(?:svg|png)|apple-touch-icon(?:-precomposed)?\.png)$/i.test(pathname);
}

export function serveMcpIcon(pathname, req, res, defaultNode = 1) {
  if (!isMcpIconPath(pathname)) return false;
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Private-Network': 'true',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Access-Control-Max-Age': '86400'
    }).end();
    return true;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD, OPTIONS' }).end();
    return true;
  }
  let nodeHint = defaultNode;
  try {
    const reqUrl = new URL(req.url || pathname, 'http://localhost');
    if (reqUrl.searchParams.get('node')) nodeHint = reqUrl.searchParams.get('node');
  } catch {}
  const suite = getMcpNodeIconSuite(nodeHint);
  const lower = pathname.toLowerCase();
  let body, contentType;
  if (lower.endsWith('.svg')) {
    body = Buffer.from(suite.svg, 'utf8');
    contentType = 'image/svg+xml; charset=utf-8';
  } else if (lower.endsWith('.ico')) {
    body = suite.ico;
    contentType = 'image/x-icon';
  } else {
    body = suite.png;
    contentType = 'image/png';
  }
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    'Cache-Control': 'public, max-age=86400',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Private-Network': 'true',
    'Timing-Allow-Origin': '*',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}
