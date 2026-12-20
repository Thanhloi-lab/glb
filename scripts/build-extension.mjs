#!/usr/bin/env node
/**
 * Zero-dependency bundler for Chrome Extension MV3 content script.
 * Concatenates chrome-extension/src/00-*.js .. 08-*.js into chrome-extension/content.js
 * preserving the single IIFE boundary so manifest.json and chrome-extension/background.js
 * executeScript({ files: ['content.js'] }) remain 100% intact.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(rootDir, 'chrome-extension', 'src');
const outFile = path.join(rootDir, 'chrome-extension', 'content.js');

const parts = fs.readdirSync(srcDir)
  .filter((f) => /^\d{2}-.*\.js$/.test(f))
  .sort();

if (!parts.length) {
  console.error('No source modules found in', srcDir);
  process.exit(1);
}

const chunks = parts.map((file) => {
  const body = fs.readFileSync(path.join(srcDir, file), 'utf8').replace(/\r\n/g, '\n');
  return `// === [module: chrome-extension/src/${file}] ===\n${body.trimEnd()}\n`;
});

const combined = chunks.join('\n');
fs.writeFileSync(outFile, combined, 'utf8');
execFileSync(process.execPath, ['--check', outFile], { stdio: 'inherit' });

const lines = combined.split('\n').length;
console.log(`Built chrome-extension/content.js from ${parts.length} modules (${lines} lines, ${Buffer.byteLength(combined)} bytes) — syntax OK`);
