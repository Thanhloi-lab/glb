import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img',
  'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

function stripJsonComments(input) {
  let out = '';
  let inString = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inLineComment) {
      if (ch === '\n' || ch === '\r') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      } else if (ch === '\n' || ch === '\r') {
        out += ch;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function checkMarkupSyntax(content, ext) {
  const diagnostics = [];
  const isHtml = ext === '.html' || ext === '.htm';
  const stack = [];
  const tagRegex = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\/?)>/g;

  if (content.includes('<!--') && !/<!--[\s\S]*?-->/.test(content.slice(content.lastIndexOf('<!--')))) {
    diagnostics.push({ severity: 'error', message: 'Unclosed HTML/XML comment' });
  }

  let match;
  while ((match = tagRegex.exec(content)) !== null) {
    if (!match[2]) continue;
    const isClosing = match[1] === '/';
    const rawName = match[2];
    const tagName = isHtml ? rawName.toLowerCase() : rawName;
    const selfClosing = match[4] === '/' || (isHtml && VOID_HTML_TAGS.has(tagName));
    const line = content.slice(0, match.index).split(/\r?\n/).length;

    if (!isClosing && !selfClosing) {
      if (isHtml && (tagName === 'script' || tagName === 'style')) {
        const closeRe = new RegExp(`</${tagName}\\s*>`, 'i');
        const rest = content.slice(tagRegex.lastIndex);
        const closeMatch = closeRe.exec(rest);
        if (!closeMatch) {
          diagnostics.push({ severity: 'error', line, message: `Unclosed <${rawName}> element` });
          break;
        }
        const body = rest.slice(0, closeMatch.index);
        if (tagName === 'script') {
          const attrs = match[3] || '';
          const typeMatch = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i);
          const scriptType = (typeMatch?.[1] || '').toLowerCase();
          if (scriptType === 'application/json' || scriptType === 'importmap') {
            try {
              JSON.parse(body);
            } catch (err) {
              diagnostics.push({ severity: 'error', line, message: `Invalid inline JSON script: ${err.message}` });
            }
          } else if (!scriptType || scriptType === 'module' || scriptType === 'text/javascript' || scriptType === 'application/javascript') {
            try {
              if (scriptType === 'module' && typeof vm.SourceTextModule === 'function') {
                new vm.SourceTextModule(body, { identifier: 'inline-module.mjs' });
              } else if (scriptType !== 'module') {
                new vm.Script(body, { filename: 'inline-script.js' });
              }
            } catch (err) {
              diagnostics.push({ severity: 'error', line, message: `Inline <script> syntax error: ${err.message}` });
            }
          }
        }
        tagRegex.lastIndex += closeMatch.index + closeMatch[0].length;
        continue;
      }
      stack.push({ tagName, rawName, line });
    } else if (isClosing) {
      if (isHtml && VOID_HTML_TAGS.has(tagName)) continue;
      const top = stack.pop();
      if (!top) {
        diagnostics.push({ severity: 'error', line, message: `Unexpected closing tag </${rawName}>` });
      } else if (top.tagName !== tagName) {
        diagnostics.push({ severity: 'error', line, message: `Mismatched closing tag </${rawName}>; expected </${top.rawName}> (opened at line ${top.line})` });
      }
    }
  }
  for (const unclosed of stack) {
    diagnostics.push({ severity: 'error', line: unclosed.line, message: `Unclosed tag <${unclosed.rawName}>` });
  }
  return diagnostics;
}

function checkCssSyntax(content) {
  const diagnostics = [];
  let braceDepth = 0;
  let parenDepth = 0;
  let inString = null;
  let stringLine = 1;
  let inComment = false;
  let commentLine = 1;
  let line = 1;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    const next = content[i + 1];
    if (ch === '\n') {
      line++;
      if (inString && content[i - 1] !== '\\') {
        diagnostics.push({ severity: 'error', line: stringLine, message: 'Unclosed CSS string literal' });
        inString = null;
      }
      continue;
    }
    if (inComment) {
      if (ch === '*' && next === '/') {
        inComment = false;
        i++;
      }
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inString) inString = null;
      continue;
    }
    if (ch === '/' && next === '*') {
      inComment = true;
      commentLine = line;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      stringLine = line;
      continue;
    }
    if (ch === '{') braceDepth++;
    else if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) {
        diagnostics.push({ severity: 'error', line, message: 'Unexpected closing brace "}" in CSS' });
        braceDepth = 0;
      }
    } else if (ch === '(') parenDepth++;
    else if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        diagnostics.push({ severity: 'error', line, message: 'Unexpected closing parenthesis ")" in CSS' });
        parenDepth = 0;
      }
    }
  }
  if (inComment) diagnostics.push({ severity: 'error', line: commentLine, message: 'Unclosed CSS comment "/*"' });
  if (inString) diagnostics.push({ severity: 'error', line: stringLine, message: 'Unclosed CSS string literal' });
  if (braceDepth > 0) diagnostics.push({ severity: 'error', line, message: `Unclosed CSS block (${braceDepth} missing "}")` });
  if (parenDepth > 0) diagnostics.push({ severity: 'error', line, message: `Unclosed CSS parenthesis (${parenDepth} missing ")")` });
  return diagnostics;
}

function checkTomlYamlSyntax(content, ext) {
  const diagnostics = [];
  const lines = content.split(/\r?\n/);
  const isYaml = ext === '.yaml' || ext === '.yml';

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    if (isYaml && /^\t+/.test(raw)) {
      diagnostics.push({ severity: 'error', line: lineNo, message: 'YAML forbids tabs for indentation' });
    }
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    let inSingle = false;
    let inDouble = false;
    for (let c = 0; c < trimmed.length; c++) {
      const ch = trimmed[c];
      if (ch === '\\' && inDouble) {
        c++;
        continue;
      }
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (ch === '#' && !inSingle && !inDouble) break;
    }
    if (inSingle || inDouble) {
      diagnostics.push({ severity: 'error', line: lineNo, message: 'Unclosed quoted string literal' });
    }
    if (!isYaml) {
      if (trimmed.startsWith('[') && !/^\[+[a-zA-Z0-9_."'\s-]+\]+(\s*#.*)?$/.test(trimmed)) {
        diagnostics.push({ severity: 'error', line: lineNo, message: `Invalid TOML table header: ${trimmed}` });
      } else if (!trimmed.startsWith('[') && !trimmed.includes('=') && !trimmed.startsWith(']') && !trimmed.startsWith('}')) {
        diagnostics.push({ severity: 'error', line: lineNo, message: `Invalid TOML statement (expected key = value): ${trimmed}` });
      }
    }
  }
  return diagnostics;
}

function checkPythonFallbackSyntax(content) {
  const diagnostics = [];
  const lines = content.split(/\r?\n/);
  let parenDepth = 0;
  let tripleQuote = null;
  let tripleLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const lineNo = i + 1;
    let c = 0;
    let inSingle = false;
    let inDouble = false;
    while (c < raw.length) {
      const sub3 = raw.slice(c, c + 3);
      if (tripleQuote) {
        if (sub3 === tripleQuote) {
          tripleQuote = null;
          c += 3;
          continue;
        }
        c++;
        continue;
      }
      if (!inSingle && !inDouble && (sub3 === '"""' || sub3 === "'''")) {
        tripleQuote = sub3;
        tripleLine = lineNo;
        c += 3;
        continue;
      }
      const ch = raw[c];
      if (ch === '\\') {
        c += 2;
        continue;
      }
      if (!inSingle && !inDouble && ch === '#') break;
      if (ch === "'" && !inDouble) inSingle = !inSingle;
      else if (ch === '"' && !inSingle) inDouble = !inDouble;
      else if (!inSingle && !inDouble) {
        if (ch === '(' || ch === '[' || ch === '{') parenDepth++;
        else if (ch === ')' || ch === ']' || ch === '}') {
          parenDepth--;
          if (parenDepth < 0) {
            diagnostics.push({ severity: 'error', line: lineNo, message: `SyntaxError: unmatched '${ch}'` });
            parenDepth = 0;
          }
        }
      }
      c++;
    }
    if (inSingle || inDouble) {
      diagnostics.push({ severity: 'error', line: lineNo, message: 'SyntaxError: unterminated string literal' });
    }
    if (!tripleQuote && parenDepth === 0) {
      const stripped = raw.replace(/#.*$/, '').trim();
      if (/^(?:async\s+def|def|class|if|elif|else|for|while|try|except|finally|with)\b/.test(stripped) && !stripped.endsWith(':') && !stripped.endsWith('\\')) {
        diagnostics.push({ severity: 'error', line: lineNo, message: "SyntaxError: expected ':'" });
      }
    }
  }
  if (tripleQuote) {
    diagnostics.push({ severity: 'error', line: tripleLine, message: 'SyntaxError: unterminated triple-quoted string literal' });
  }
  if (parenDepth > 0) {
    diagnostics.push({ severity: 'error', line: lines.length, message: 'SyntaxError: unclosed parenthesis/bracket/brace' });
  }
  return diagnostics;
}

export async function checkPolyglotSyntax({
  root,
  path: relPath,
  filename,
  execHeadless,
  approve,
  closing,
  signal,
  context
}) {
  const extension = path.extname(filename).toLowerCase();
  const stat = await fs.stat(filename);
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
    throw Error('Syntax check requires a regular file <=2 MiB');
  }
  if (!(await approve('Read file ' + relPath)) || closing()) {
    throw Error('Owner denied or bridge shutting down');
  }
  if (extension === '.json') {
    try {
      JSON.parse(await fs.readFile(filename, 'utf8'));
      return { path: relPath, language: 'json', ok: true, diagnostics: [] };
    } catch (error) {
      return { path: relPath, language: 'json', ok: false, diagnostics: [{ severity: 'error', message: error.message }] };
    }
  }
  if (['.js', '.mjs', '.cjs'].includes(extension)) {
    const checked = await execHeadless(
      { executable: process.execPath, args: ['--check', filename], timeoutMs: 30000 },
      context,
      signal,
      async () => {},
      { skipApproval: true }
    );
    const ok = checked.exitCode === 0 && !checked.timedOut;
    return {
      path: relPath,
      language: 'javascript',
      ok,
      diagnostics: ok ? [] : [{ severity: 'error', message: checked.stderr || 'Syntax check failed' }]
    };
  }
  if (extension === '.py') {
    const script = 'import ast,pathlib,sys\nsrc=pathlib.Path(sys.argv[1]).read_bytes()\nast.parse(src,filename=sys.argv[1])';
    try {
      const checked = await execHeadless(
        { executable: 'python', args: ['-E', '-P', '-c', script, filename], timeoutMs: 30000 },
        context,
        signal,
        async () => {},
        { skipApproval: true }
      );
      const ok = checked.exitCode === 0 && !checked.timedOut;
      return {
        path: relPath,
        language: 'python',
        ok,
        diagnostics: ok ? [] : [{ severity: 'error', message: (checked.stderr || 'Python syntax check failed').trim() }]
      };
    } catch (error) {
      if (/Owner denied|cancelled|shutting down|Links denied|Path denied/.test(error.message)) throw error;
      const diagnostics = checkPythonFallbackSyntax(await fs.readFile(filename, 'utf8'));
      return { path: relPath, language: 'python', ok: diagnostics.length === 0, diagnostics };
    }
  }
  if (['.jsonc', '.html', '.htm', '.xml', '.svg', '.css', '.toml', '.yaml', '.yml'].includes(extension)) {
    const content = await fs.readFile(filename, 'utf8');
    let diagnostics = [];
    let language = extension.slice(1);
    if (extension === '.jsonc') {
      language = 'jsonc';
      try {
        JSON.parse(stripJsonComments(content));
      } catch (error) {
        diagnostics = [{ severity: 'error', message: error.message }];
      }
    } else if (['.html', '.htm', '.xml', '.svg'].includes(extension)) {
      language = extension === '.html' || extension === '.htm' ? 'html' : 'xml';
      diagnostics = checkMarkupSyntax(content, extension);
    } else if (extension === '.css') {
      language = 'css';
      diagnostics = checkCssSyntax(content);
    } else {
      language = extension === '.toml' ? 'toml' : 'yaml';
      diagnostics = checkTomlYamlSyntax(content, extension);
    }
    return { path: relPath, language, ok: diagnostics.length === 0, diagnostics };
  }
  throw Error('Syntax check supports .js, .mjs, .cjs, .json, .jsonc, .py, .html, .css, .toml, .yaml, .yml, .xml and .svg; use project diagnostics for other languages');
}

export async function validateContentSyntax({
  path: relative,
  filename,
  content,
  execHeadless,
  launchHeadless,
  context,
  signal,
  skipApproval = false
}) {
  const extension = path.extname(relative).toLowerCase();
  if (['.js', '.mjs', '.cjs'].includes(extension)) {
    if (extension === '.cjs' || (extension === '.js' && !/\b(?:import|export)\b/.test(content))) {
      try {
        new vm.Script(content, { filename: relative });
        return [];
      } catch (err) {
        return [{ path: relative, severity: 'error', message: `${err.name}: ${err.message}` }];
      }
    }
    if (typeof vm.SourceTextModule === 'function') {
      try {
        new vm.SourceTextModule(content, { identifier: relative });
        return [];
      } catch (err) {
        return [{ path: relative, severity: 'error', message: `${err.name}: ${err.message}` }];
      }
    }
    const check = execHeadless
      ? await execHeadless(
          { executable: process.execPath, args: ['--check', filename], timeoutMs: 30000 },
          context,
          signal,
          async () => {},
          { skipApproval }
        )
      : await launchHeadless(
          { executable: process.execPath, args: ['--check', filename], timeoutMs: 30000, syncWaitMs: 30000 },
          context,
          signal,
          { skipApproval }
        );
    if (check.exitCode !== 0 || check.timedOut) {
      return [{ path: relative, severity: 'error', message: check.stderr || 'JavaScript syntax check failed' }];
    }
    return [];
  }
  if (extension === '.json') {
    try {
      JSON.parse(content);
      return [];
    } catch (error) {
      return [{ path: relative, severity: 'error', message: error.message }];
    }
  }
  if (extension === '.jsonc') {
    try {
      JSON.parse(stripJsonComments(content));
      return [];
    } catch (error) {
      return [{ path: relative, severity: 'error', message: error.message }];
    }
  }
  if (extension === '.py') {
    const ruffBin = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'ruff.exe' : 'ruff');
    try {
      await fs.stat(ruffBin);
      const ruffOut = await new Promise((resolve, reject) => {
        const child = spawn(ruffBin, ['check', '--select', 'E9,F63,F7,F82', '--output-format', 'json', '--no-cache', filename], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        const timer = setTimeout(() => { child.kill(); reject(Error('ruff timeout')); }, 5000);
        child.stdout.on('data', d => { out += d.toString('utf8'); });
        child.on('close', () => { clearTimeout(timer); resolve(out); });
        child.on('error', err => { clearTimeout(timer); reject(err); });
      });
      const items = JSON.parse(ruffOut || '[]');
      return items.map(item => ({
        path: relative,
        line: item.location?.row ?? 1,
        severity: 'error',
        message: `${item.code}: ${item.message}`
      }));
    } catch {}
    if (execHeadless) {
      const script = 'import ast,pathlib,sys\nsrc=pathlib.Path(sys.argv[1]).read_bytes()\nast.parse(src,filename=sys.argv[1])';
      try {
        const checked = await execHeadless(
          { executable: 'python', args: ['-E', '-P', '-c', script, filename], timeoutMs: 30000 },
          context,
          signal,
          async () => {},
          { skipApproval: true }
        );
        if (checked.exitCode !== 0 || checked.timedOut) {
          return [{ path: relative, severity: 'error', message: (checked.stderr || 'Python syntax check failed').trim() }];
        }
        return [];
      } catch (error) {
        if (/Owner denied|cancelled|shutting down|Links denied|Path denied/.test(error.message)) throw error;
      }
    }
    const diagnostics = checkPythonFallbackSyntax(content);
    return diagnostics.map(d => ({ ...d, path: relative }));
  }
  if (['.html', '.htm', '.xml', '.svg'].includes(extension)) {
    return checkMarkupSyntax(content, extension).map(d => ({ ...d, path: relative }));
  }
  if (extension === '.css') {
    return checkCssSyntax(content).map(d => ({ ...d, path: relative }));
  }
  if (['.toml', '.yaml', '.yml'].includes(extension)) {
    return checkTomlYamlSyntax(content, extension).map(d => ({ ...d, path: relative }));
  }
  return [];
}

export async function listFilesRecursive(baseDir, relDir = '') {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(path.join(baseDir, relDir), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...(await listFilesRecursive(baseDir, rel)));
    } else if (entry.isFile()) {
      const st = await fs.stat(path.join(baseDir, rel));
      out.push({ path: rel, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  return out;
}
