import { spawn } from 'node:child_process';
import path from 'node:path';
import { installedPath } from '../src/infra/dependencies.mjs';
const cli=path.join(path.dirname(installedPath('playwright')),'cli.js');
const child=spawn(process.execPath,[cli,'install','chromium'],{stdio:'inherit',windowsHide:true});
child.once('error',e=>{console.error(e.message);process.exitCode=1;});
child.once('exit',code=>{process.exitCode=code??1;});
