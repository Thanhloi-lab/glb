/**
 * stdio-http-relay.mjs — Zero-DSH Dual-Framing JSON-RPC 2.0 STDIO-to-HTTP MCP Relay
 * Adapted from h3ma209/Blitz (src/core/mcp_server.rs: run_stdio_server).
 * Accepts both newline-delimited JSON and LSP Content-Length framing on stdin/stdout.
 */

import http from 'node:http';
import https from 'node:https';

export function encodeJsonRpcFrame(payload, mode = 'ndjson') {
  const json = typeof payload === 'string' ? payload : JSON.stringify(payload);
  if (mode === 'lsp') {
    const byteLen = Buffer.byteLength(json, 'utf8');
    return `Content-Length: ${byteLen}\r\n\r\n${json}`;
  }
  return `${json}\n`;
}

export function createJsonRpcFrameSplitter(onMessage, onError = () => {}) {
  let buf = Buffer.alloc(0);

  function drain() {
    while (buf.length > 0) {
      let lead = 0;
      while (lead < buf.length && (buf[lead] === 0x20 || buf[lead] === 0x09 || buf[lead] === 0x0d || buf[lead] === 0x0a)) {
        lead++;
      }
      if (lead > 0) buf = buf.subarray(lead);
      if (buf.length === 0) return;

      const asciiHead = buf.subarray(0, Math.min(buf.length, 64)).toString('ascii');
      if (/^content-length\s*:/i.test(asciiHead)) {
        let sepIdx = buf.indexOf('\r\n\r\n');
        let sepLen = 4;
        if (sepIdx === -1) {
          sepIdx = buf.indexOf('\n\n');
          sepLen = 2;
        }
        if (sepIdx === -1) return;
        const headerBlock = buf.subarray(0, sepIdx).toString('ascii');
        const m = headerBlock.match(/content-length\s*:\s*(\d+)/i);
        if (!m) {
          buf = buf.subarray(sepIdx + sepLen);
          onError(new Error('Malformed Content-Length header'));
          continue;
        }
        const bodyLen = Number(m[1]);
        const totalNeeded = sepIdx + sepLen + bodyLen;
        if (buf.length < totalNeeded) return;
        const rawJson = buf.subarray(sepIdx + sepLen, totalNeeded).toString('utf8');
        buf = buf.subarray(totalNeeded);
        try {
          onMessage(JSON.parse(rawJson), 'lsp');
        } catch (err) {
          onError(err);
        }
        continue;
      }

      const nlIdx = buf.indexOf(0x0a);
      if (nlIdx === -1) return;
      const line = buf.subarray(0, nlIdx).toString('utf8').trim();
      buf = buf.subarray(nlIdx + 1);
      if (!line) continue;
      try {
        onMessage(JSON.parse(line), 'ndjson');
      } catch (err) {
        onError(err);
      }
    }
  }

  return {
    push(chunk) {
      const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      buf = buf.length === 0 ? next : Buffer.concat([buf, next]);
      drain();
    }
  };
}

export function forwardJsonRpcToHttp(rpcPayload, { endpointUrl, protocolVersion = '2026-07-28', timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(endpointUrl);
    const bodyBuf = Buffer.from(JSON.stringify(rpcPayload), 'utf8');
    const mod = parsed.protocol === 'https:' ? https : http;
    const isNotification = !Array.isArray(rpcPayload) && rpcPayload && rpcPayload.id === undefined;

    const req = mod.request(
      parsed,
      {
        method: 'POST',
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json, text/event-stream',
          'Content-Length': bodyBuf.length,
          'MCP-Protocol-Version': protocolVersion,
          'X-MCP-Client-Profile': 'ide'
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').trim();
          if (isNotification || res.statusCode === 202 || res.statusCode === 204 || !text) {
            return resolve(null);
          }
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`Non-JSON upstream response (${res.statusCode}): ${text.slice(0, 180)}`));
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Upstream MCP HTTP request timed out')));
    req.on('error', reject);
    req.end(bodyBuf);
  });
}

export function runStdioHttpRelay({
  endpointUrl,
  input = process.stdin,
  output = process.stdout,
  errOutput = process.stderr,
  protocolVersion = '2026-07-28',
  timeoutMs = 60000
} = {}) {
  if (!endpointUrl) throw new Error('endpointUrl is required for stdio HTTP relay');
  let queue = Promise.resolve();
  let ended = false;

  const splitter = createJsonRpcFrameSplitter(
    (msg, mode) => {
      queue = queue
        .then(async () => {
          const reply = await forwardJsonRpcToHttp(msg, { endpointUrl, protocolVersion, timeoutMs });
          if (reply !== null && reply !== undefined) {
            output.write(encodeJsonRpcFrame(reply, mode));
          }
        })
        .catch((err) => {
          errOutput.write(`[stdio-http-relay] ${err?.message || err}\n`);
          if (msg && msg.id !== undefined) {
            output.write(
              encodeJsonRpcFrame(
                { jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(err?.message || err) } },
                mode
              )
            );
          }
        });
    },
    (parseErr) => {
      errOutput.write(`[stdio-http-relay] parse error: ${parseErr?.message || parseErr}\n`);
    }
  );

  input.on('data', (chunk) => splitter.push(chunk));
  input.on('end', () => {
    ended = true;
    queue.finally(() => {
      if (ended && input === process.stdin) process.exit(0);
    });
  });
  return { splitter };
}
