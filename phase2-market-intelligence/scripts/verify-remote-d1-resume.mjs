// Read-only on-disk Wrangler output validator. NEVER calls Cloudflare.
import fs from 'node:fs';
import {assertMigratedEmptyRemoteProbe} from '../shared/remoteD1ResumeGate.js';
if(process.argv.length!==4)throw Error('STOP: expected two local preflight JSON paths');
const schema=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const counts=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const state=assertMigratedEmptyRemoteProbe(schema,counts);
if(!state.canRunResumeOnly)throw Error('STOP: resume is not safe');
console.log('PASS: validated exact remote table list and empty fictional test rows.');
