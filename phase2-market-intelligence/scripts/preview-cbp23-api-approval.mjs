#!/usr/bin/env node
// BUILD_12A — static, nonexecuting operator approval summary.
// No keys, network, data file, Worker or environment variables used.
import {makeOhioMachineShopsMockPlan} from '../shared/cbp23ApiMockCapture.js';
import {CBP12A_LIVE_REQUEST_ENABLED} from '../shared/cbp23ApiStreamPreflight.js';

if(process.argv.length!==2){
 console.error('Only zero-argument BUILD_12A approval preview allowed; live/key/URL options are disabled.');
 process.exitCode=1;
}else if(CBP12A_LIVE_REQUEST_ENABLED!==false){
 console.error('BLOCKED: source-only preview cannot enable a publisher request.');
 process.exitCode=1;
}else{
 const p=makeOhioMachineShopsMockPlan();
 const scope=[
  '# CHUCK BUILD_12A — OPERATOR APPROVAL REQUIRED','',
  'Dataset: Census 2023 County Business Patterns',
  'State: Ohio 39 | 2017 NAICS: Machine Shops 332710',
  'Endpoint: '+p.origin+p.path,
  'Method: GET (PROPOSED ONLY)',
  'Query (NO KEY): '+Object.entries(p.query)
    .map(([k,v])=>k+'='+v).join('&'),
  'Maximum later approved GETs: 1',
  'Real deadline (proposed): 15 seconds',
  'Maximum body: 131072 bytes',
  'Redirects / retries: 0 / 0',
  'Credentials: operator-managed private key, NOT in GitHub, browser or logs',
  'Cost plan: prefer operator-local execution; no Cloudflare resource/deploy',
  'Approval to register a key: NO',
  'Approval to send a real GET: NO',
  'Authenticated Census response: NOT CAPTURED',
  'Current code contains no live publisher transport.',
  'No network calls, production D1 writes, deployments, AI or spend.','',
 ];
 process.stdout.write(scope.join('\n'));
}
