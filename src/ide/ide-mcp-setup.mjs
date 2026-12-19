/**
 * ide-mcp-setup.mjs — Multi-IDE JSON/JSONC MCP Auto-Discovery & Atomic Configurator
 * Adapted from h3ma209/Blitz (src/core/mcp_setup.rs: scan_installed_ides, strip_json_comments).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function stripJsonComments(raw) {
  const src = String(raw || '').replace(/^\uFEFF/, '');
  let out = '';
  let inStr = false;
  let esc = false;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];

    if (inStr) {
      out += ch;
      if (esc) {
        esc = false;
      } else if (ch === '\\') {
        esc = true;
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      if (i < src.length) out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += ch;
  }

  let cleaned = '';
  inStr = false;
  esc = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (inStr) {
      cleaned += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] === '}' || out[j] === ']') continue;
    }
    cleaned += ch;
  }
  return cleaned;
}

export function resolveIdeTargets({
  homeDir = os.homedir(),
  appDataDir = process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming')
} = {}) {
  const codeUser = path.join(appDataDir, 'Code', 'User');
  const extStorage = path.join(codeUser, 'globalStorage');
  return [
    { id: 'antigravity', label: 'Antigravity / Gemini', configPath: path.join(homeDir, '.gemini', 'antigravity', 'mcp_config.json'), detectDir: path.join(homeDir, '.gemini'), format: 'mcpServers' },
    { id: 'cursor', label: 'Cursor', configPath: path.join(homeDir, '.cursor', 'mcp.json'), detectDir: path.join(homeDir, '.cursor'), format: 'mcpServers' },
    { id: 'vscode', label: 'VS Code', configPath: path.join(codeUser, 'mcp.json'), detectDir: codeUser, format: 'servers' },
    { id: 'claude-desktop', label: 'Claude Desktop', configPath: path.join(appDataDir, 'Claude', 'claude_desktop_config.json'), detectDir: path.join(appDataDir, 'Claude'), format: 'mcpServers' },
    { id: 'windsurf', label: 'Windsurf', configPath: path.join(homeDir, '.codeium', 'windsurf', 'mcp_config.json'), detectDir: path.join(homeDir, '.codeium', 'windsurf'), format: 'mcpServers' },
    { id: 'cline', label: 'Cline', configPath: path.join(extStorage, 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json'), detectDir: path.join(extStorage, 'saoudrizwan.claude-dev'), format: 'mcpServers' },
    { id: 'roo-code', label: 'Roo Code', configPath: path.join(extStorage, 'rooveterinaryinc.roo-cline', 'settings', 'cline_mcp_settings.json'), detectDir: path.join(extStorage, 'rooveterinaryinc.roo-cline'), format: 'mcpServers' },
    { id: 'zed', label: 'Zed', configPath: path.join(appDataDir, 'Zed', 'settings.json'), detectDir: path.join(appDataDir, 'Zed'), format: 'context_servers' },
    { id: 'claude-code', label: 'Claude Code CLI', configPath: path.join(homeDir, '.claude.json'), detectDir: homeDir, requireExistingFile: true, format: 'mcpServers' }
  ];
}

function getContainerKey(doc, format) {
  if (format === 'context_servers') return 'context_servers';
  if (format === 'servers') return doc && typeof doc.mcpServers === 'object' && !doc.servers ? 'mcpServers' : 'servers';
  return 'mcpServers';
}

export function scanInstalledIdes({ serverName = 'computer-mcp', homeDir, appDataDir } = {}) {
  return resolveIdeTargets({ homeDir, appDataDir }).map((t) => {
    const fileExists = fs.existsSync(t.configPath);
    const installed = t.requireExistingFile ? fileExists : (fileExists || fs.existsSync(t.detectDir));
    let configured = false;
    if (fileExists) {
      try {
        const parsed = JSON.parse(stripJsonComments(fs.readFileSync(t.configPath, 'utf8')));
        const key = getContainerKey(parsed, t.format);
        configured = Boolean(parsed?.[key]?.[serverName]);
      } catch {}
    }
    return { ...t, installed, fileExists, configured };
  });
}

export function buildIdeServerEntry(target, { entryPath, endpointUrl, nodeExecutable = 'node' }) {
  const args = [entryPath];
  const env = endpointUrl ? { BRIDGE_MCP_URL: endpointUrl } : {};
  if (target.format === 'context_servers') {
    return { command: { path: nodeExecutable, args, env } };
  }
  if (target.format === 'servers') {
    return { type: 'stdio', command: nodeExecutable, args, env };
  }
  return { command: nodeExecutable, args, env };
}

export function configureIdeTarget(target, serverEntry, { serverName = 'computer-mcp', dryRun = false } = {}) {
  let doc = {};
  const existed = fs.existsSync(target.configPath);
  if (existed) {
    const raw = fs.readFileSync(target.configPath, 'utf8');
    doc = raw.trim() ? JSON.parse(stripJsonComments(raw)) : {};
  }
  const key = getContainerKey(doc, target.format);
  if (!doc[key] || typeof doc[key] !== 'object' || Array.isArray(doc[key])) doc[key] = {};
  doc[key][serverName] = serverEntry;

  const serialized = JSON.stringify(doc, null, 2) + '\n';
  let backupPath = null;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(target.configPath), { recursive: true });
    if (existed) {
      backupPath = `${target.configPath}.bak`;
      fs.copyFileSync(target.configPath, backupPath);
    }
    fs.writeFileSync(target.configPath, serialized, 'utf8');
  }
  return { id: target.id, label: target.label, configPath: target.configPath, containerKey: key, backupPath, dryRun, updated: true };
}

export function configureInstalledIdes({
  entryPath,
  endpointUrl = '',
  serverName = 'computer-mcp',
  nodeExecutable = 'node',
  homeDir,
  appDataDir,
  dryRun = false,
  targetIds = null
} = {}) {
  if (!entryPath) throw new Error('entryPath to acp-entry.mjs is required');
  const scanned = scanInstalledIdes({ serverName, homeDir, appDataDir });
  const filterSet = Array.isArray(targetIds) && targetIds.length > 0 ? new Set(targetIds) : null;
  const results = [];
  for (const t of scanned) {
    if (!t.installed) continue;
    if (filterSet && !filterSet.has(t.id)) continue;
    const entry = buildIdeServerEntry(t, { entryPath, endpointUrl, nodeExecutable });
    results.push(configureIdeTarget(t, entry, { serverName, dryRun }));
  }
  return { scannedCount: scanned.length, installedCount: scanned.filter((s) => s.installed).length, updatedCount: results.length, results };
}
