import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {explainPublicDiscoveryFailure} from '../shared/discoveryFailure.js';
import {planGdeltDiscovery}
 from '../shared/gdeltDiscovery.js';
import {requestOnePublicGdeltIndex,GDELT_OPERATOR_CONFIRM}
 from '../scripts/public-gdelt-transport.mjs';
import {reserveOnePublicSearch,inspectLocalPublicSearchBudget,
 LOCAL_GDELT_BUDGET_FILE} from '../scripts/local-gdelt-budget.mjs';

const clock='2026-10-12T17:50:00Z';
const baseResearch={market:'Automotive',region:'USA',
 question:'Which automotive market developments require source review?',
 signalTypes:['demand','risk'],maxSources:5,lookbackDays:30};
const plan=()=>planGdeltDiscovery(baseResearch,{asOf:clock});
const cli=fileURLToPath(new URL('../scripts/discover-market-index.mjs',import.meta.url));
const statusCli=fileURLToPath(new URL('../scripts/inspect-discovery-status.mjs',import.meta.url));

test('timeout DOMException gets a specific category without leaking provider data',()=>{
 const diagnostic=explainPublicDiscoveryFailure(
  new DOMException('The operation was aborted due to timeout','TimeoutError'),
  {stage:'provider_request',quotaReserved:true});
 assert.equal(diagnostic.stage,'provider_request');
 assert.equal(diagnostic.category,'REQUEST_TIMEOUT');
 assert.match(diagnostic.detail,/timed out/);
 assert.match(diagnostic.budgetNotice,/RESERVED/);
 assert.doesNotMatch(JSON.stringify(diagnostic),/https?:\/\/|password=|api_key=/);
});

test('provider rate limit, DNS and local file collision are distinct',()=>{
 const limited=explainPublicDiscoveryFailure(
  new TypeError('GDELT API returned HTTP 429 rate limit'),
  {stage:'provider_request',quotaReserved:true});
 assert.equal(limited.category,'PROVIDER_RATE_LIMIT');
 const dns=explainPublicDiscoveryFailure(
  new TypeError('fetch failed',{cause:{code:'ENOTFOUND'}}),
  {stage:'provider_request',quotaReserved:true});
 assert.equal(dns.category,'DNS_RESOLUTION');
 const file=explainPublicDiscoveryFailure(
  Object.assign(new Error('file already exists'),{code:'EEXIST'}),
  {stage:'local_output_preflight',quotaReserved:false});
 assert.equal(file.category,'OUTPUT_FILE_EXISTS');
 assert.match(file.detail,/already exists/);
 assert.doesNotMatch(file.budgetNotice,/RESERVED/);
});

test('unknown exceptions are summarized without spilling stack traces or credentials',()=>{
 const unknown=explainPublicDiscoveryFailure(
  new Error('failed at https://somewhere.com?api_key=secret'),
  {stage:'provider_request',quotaReserved:true});
 assert.equal(unknown.category,'NETWORK_OR_PROVIDER_ERROR');
 assert.doesNotMatch(JSON.stringify(unknown),/somewhere.com|api_key=secret/);
 const suspicious=explainPublicDiscoveryFailure(
  new TypeError('Request contains token=secret'),
  {stage:'provider_request',quotaReserved:false});
 assert.doesNotMatch(JSON.stringify(suspicious),/token=secret/);
});

test('a mocked GDELT 429 response identifies HTTP status without retries or body echo',async()=>{
 let calls=0;
 const response=()=>new Response('do not reveal provider body',{
  status:429,headers:{'content-type':'text/plain'},
 });
 await assert.rejects(()=>requestOnePublicGdeltIndex(plan(),{
  confirmation:GDELT_OPERATOR_CONFIRM,
  request:async()=>{calls++;return response();}
 }),/GDELT API returned HTTP 429 rate limit/);
 assert.equal(calls,1);
});

test('a mocked timeout is categorized without sending a second request',async()=>{
 let calls=0;
 const failure=new DOMException('The operation was aborted due to timeout','TimeoutError');
 let caught;
 try{
  await requestOnePublicGdeltIndex(plan(),{
   confirmation:GDELT_OPERATOR_CONFIRM,
   request:async()=>{calls++;throw failure;}
  });
 }catch(e){caught=e;}
 assert.equal(calls,1);
 assert.equal(explainPublicDiscoveryFailure(caught,{
  stage:'provider_request',quotaReserved:true}).category,'REQUEST_TIMEOUT');
});

test('budget inspection is read-only and shows reservations without modifying the ledger',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-status-'));
 const path=join(dir,LOCAL_GDELT_BUDGET_FILE);
 try{
  const before=inspectLocalPublicSearchBudget(path,{nowUtc:clock});
  assert.equal(before.ledgerPresent,false);
  assert.equal(before.usedToday,0);
  assert.equal(before.remainingToday,2);
  reserveOnePublicSearch(path,{nowUtc:clock});
  const bytesBefore=readFileSync(path,'utf8');
  const during=inspectLocalPublicSearchBudget(path,{nowUtc:clock});
  const after=inspectLocalPublicSearchBudget(path,{nowUtc:clock});
  assert.equal(during.usedToday,1);
  assert.equal(during.remainingToday,1);
  assert.deepEqual(during,after);
  assert.equal(readFileSync(path,'utf8'),bytesBefore);
  assert.equal(during.networkRequests,0);
  assert.equal(during.localWrites,0);
  assert.equal(inspectLocalPublicSearchBudget(path,{
   nowUtc:'2026-10-13T17:50:00Z'}).usedToday,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('status command makes no HTTP request and never creates a missing ledger',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-readonly-'));
 try{
  const run=spawnSync(process.execPath,[statusCli],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/READ ONLY/);
  assert.match(run.stdout,/Today allowance reserved: 0\/2/);
  assert.match(run.stdout,/0 network requests and changed 0 files/);
  assert.equal(existsSync(join(dir,LOCAL_GDELT_BUDGET_FILE)),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('pre-existing output file is rejected BEFORE local quota reservation and any live request',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-collision-'));
 try{
  const output='blocked.gdelt-discovery.json';
  writeFileSync(join(dir,output),'already here');
  const run=spawnSync(process.execPath,[cli,
   '--market','Automotive','--region','USA',
   '--question','What automotive innovations deserve research?',
   '--signals','technology,risk',
   '--save-cards-file',output,
   '--confirm-live-search',GDELT_OPERATOR_CONFIRM,
  ],{cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
  assert.match(run.stderr,/Failure stage: local_output_preflight/);
  assert.match(run.stderr,/Selected output file already exists/);
  assert.match(run.stderr,/reservation was not confirmed/i);
  assert.equal(existsSync(join(dir,LOCAL_GDELT_BUDGET_FILE)),false);
  assert.equal(readFileSync(join(dir,output),'utf8'),'already here');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('diagnostic and status source stays detached from deployed Workers',()=>{
 const status=readFileSync(new URL('../scripts/inspect-discovery-status.mjs',import.meta.url),'utf8');
 const formatter=readFileSync(new URL('../shared/discoveryFailure.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 for(const src of [status,formatter]){
  assert.doesNotMatch(src,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
 assert.ok(collector.includes('status: 404'));
});
