/**
 * ptc-sdk-dts.mjs — Compact Return-Typed TypeScript SDK Declarations for Computer MCP Code Mode
 * Kept strictly <= 2,200 bytes (~500 tokens) for zero-bloat discovery via mcp://api/sdk.d.ts
 * and dsh_ptc({ inspectSdk: true }), plus on-demand JSON Schema -> TypeScript synthesizer.
 */

export const ALL_PTC_CAPABILITIES = Object.freeze([
  'fs.read',
  'fs.write',
  'code',
  'git',
  'exec',
  'mesh.peer',
  'memory',
  'schedule'
]);

export const PTC_SDK_DTS = [
  "type PtcCap='fs.read'|'fs.write'|'code'|'git'|'exec'|'mesh.peer'|'memory'|'schedule';",
  "type RO={path:string;startLine?:number;endLine?:number};type ROpt=string|RO;type POpt=string|{path?:string};",
  "type WOpt={path:string;content:string};type EOpt={path:string;oldString:string;newString:string;replaceAll?:boolean};",
  "type ReadSlice={path:string;text:string;startLine:number;endLine:number;totalLines:number;staged:boolean};",
  "type SyntaxRes={ok:boolean;path:string;language:string;staged:boolean;diagnostics:{message:string;line?:number}[]};",
  "type ExecRes={exitCode:number;timedOut:boolean;stdout:string;stderr:string};",
  "type WriteRec={ok:boolean;path:string;bytes:number;staged:boolean};",
  "interface FsNs{read(o:ROpt):Promise<ReadSlice>;write(o:WOpt):Promise<WriteRec>;edit(o:EOpt):Promise<WriteRec>;listDir(o?:POpt):Promise<{name:string;type:string}[]>;glob(o?:string|{pattern?:string;maxFiles?:number}):Promise<{paths:string[];files:string[];count:number}>}",
  "interface CodeNs{search(o:string|{query:string;limit?:number}):Promise<string>;def(o:string|{symbol:string}):Promise<string>;outline(o:POpt):Promise<string>;checkSyntax(o:POpt):Promise<SyntaxRes>}",
  "export interface McpSdk{",
  "fs:FsNs;code:CodeNs;schedule:{list():Promise<unknown>};schema:{describe(tool?:string):Promise<string>};",
  "git:{status(o?:{path?:string}):Promise<{branch:string;clean:boolean;entries:unknown[]}>;diff(o?:{path?:string;staged?:boolean;maxChars?:number}):Promise<{truncated:boolean;diff:string}>;log(o?:{limit?:number;path?:string}):Promise<{commits:{shortHash:string;subject:string}[]}>};",
  "exec:{run(o:{executable:string;args?:string[];timeoutMs?:number}):Promise<ExecRes>};",
  "mesh:{telemetry():Promise<unknown>;peerRead(o:RO&{workspace?:string}):Promise<string>};",
  "memory:{search(o:string|{query:string;kind?:string;limit?:number}):Promise<{hits:unknown[];totalMatched:number}>};",
  "readText(o:ROpt):Promise<string>;listDir:FsNs['listDir'];glob:FsNs['glob'];xerjSearch:CodeNs['search'];xerjDef:CodeNs['def'];fileOutline:CodeNs['outline'];memorySearch:McpSdk['memory']['search'];writeText:FsNs['write'];editText:FsNs['edit'];",
  "}",
  "declare const mcp: McpSdk;"
].join('\n') + '\n';

function schemaNodeToTs(schema, depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 4) return 'unknown';
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
  }
  if (schema.type === 'string') return 'string';
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'array') return `Array<${schemaNodeToTs(schema.items, depth + 1)}>`;
  if (schema.type === 'object' || schema.properties) {
    const props = schema.properties ?? {};
    const req = new Set(Array.isArray(schema.required) ? schema.required : []);
    const entries = Object.entries(props).slice(0, 24).map(([k, v]) => {
      const safeKey = /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(k) ? k : JSON.stringify(k);
      return `${safeKey}${req.has(k) ? '' : '?'}: ${schemaNodeToTs(v, depth + 1)}`;
    });
    return entries.length ? `{ ${entries.join('; ')} }` : 'Record<string, unknown>';
  }
  return 'unknown';
}

export function renderToolSchemaAsDts(toolDef) {
  if (!toolDef || typeof toolDef !== 'object') return '';
  const inputTs = schemaNodeToTs(toolDef.inputSchema ?? { type: 'object', properties: {} });
  const outTs = toolDef.outputSchema ? schemaNodeToTs(toolDef.outputSchema) : 'unknown';
  const doc = String(toolDef.description ?? '').split(/\r?\n/)[0].slice(0, 140);
  return `/** ${doc} */\ndeclare function ${toolDef.name}(args: ${inputTs}): Promise<${outTs}>;`;
}

export function renderToolsCatalogDts(toolsList = [], filterName = '') {
  const needle = String(filterName || '').trim().toLowerCase();
  const filtered = needle
    ? toolsList.filter((t) => String(t?.name || '').toLowerCase().includes(needle))
    : toolsList;
  if (!filtered.length) return `// No tool matching "${filterName}"`;
  return filtered.slice(0, 40).map(renderToolSchemaAsDts).join('\n\n');
}
