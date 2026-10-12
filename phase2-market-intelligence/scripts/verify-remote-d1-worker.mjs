// Verify an already-fetched, READ-ONLY /fixture/status response.
// Does not access Cloudflare or make HTTP requests of its own.
import fs from 'node:fs';
import {assertReadOnlyWorkerD1Ready} from '../shared/remoteD1ResumeGate.js';
if(process.argv.length!==3)throw Error('STOP: expected a local Worker status JSON file');
const payload=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const state=assertReadOnlyWorkerD1Ready(payload);
if(!state.workerD1ReadVerified)throw Error('STOP: remote D1 binding not verified');
console.log('PASS: Worker D1 binding responded to read-only SQL and quota counters are empty.');
