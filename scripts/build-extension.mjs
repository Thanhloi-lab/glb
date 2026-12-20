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
  const fullPath = path.join(srcDir, file);
  execFileSync(process.execPath, ['--check', fullPath], { stdio: 'inherit' });
  const body = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  return `// === [module: chrome-extension/src/${file}] ===\n${body.trimEnd()}\n`;
});

let joined = chunks.join('\n');
if (!joined.includes('// @GLB_BOOT_GUARD')) {
  console.error('Missing // @GLB_BOOT_GUARD marker in chrome-extension/src/00-core-state.js');
  process.exit(1);
}
joined = joined.replace('// @GLB_BOOT_GUARD', 'if (__glbShouldAbortBoot()) return;');
const combined = `(function() {\n${joined}\n})();\n`;
fs.writeFileSync(outFile, combined, 'utf8');
execFileSync(process.execPath, ['--check', outFile], { stdio: 'inherit' });

const lines = combined.split('\n').length;
console.log(`Built chrome-extension/content.js from ${parts.length} modules (${lines} lines, ${Buffer.byteLength(combined)} bytes) — all source modules + bundle syntax OK`);
