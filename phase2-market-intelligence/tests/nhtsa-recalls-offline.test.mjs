import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,existsSync,rmSync,symlinkSync}
 from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 NHTSA_RECALL_MODE,NHTSA_RECALL_PLAN_MODE,NHTSA_RECALL_MAX_BYTES,
 planNhtsaRecallRequest,parseOfflineNhtsaRecalls,
 renderOfflineNhtsaRecallReport,renderNhtsaRecallPlan,
} from '../shared/nhtsaRecallOffline.js';

const CLI=fileURLToPath(new URL('../scripts/preview-nhtsa-recalls.mjs',import.meta.url));
const EXAMPLE=new URL('../examples/synthetic.nhtsa-recalls.json',import.meta.url);
const raw=readFileSync(EXAMPLE);
const source=JSON.parse(raw.toString('utf8'));
const input={make:'Example Motors',model:'Prototype',modelYear:2025,
 capturedAt:'2026-10-13T17:00:00Z'};
const bytes=x=>Buffer.from(JSON.stringify(x),'utf8');
const parsed=(data,opts=input)=>parseOfflineNhtsaRecalls(bytes(data),opts);

test('NHTSA requested make/model/year is a disabled one-method URL plan, not a fetch',()=>{
 const p=planNhtsaRecallRequest(input);
 assert.equal(p.mode,NHTSA_RECALL_PLAN_MODE);
 assert.equal(p.proposedExactUrl,
  'https://api.nhtsa.gov/recalls/recallsByVehicle?make=example%20motors&model=prototype&modelYear=2025');
 assert.equal(p.maximumApprovedRequestsPerDay,0);
 for(const k of ['executable','permissionAndReuseApproved',
  'sourceCollectionEnabled','productionReady'])assert.equal(p[k],false,k);
 for(const k of ['publisherRequests','cloudflareWrites','modelCalls'])assert.equal(p[k],0,k);
 assert.match(renderNhtsaRecallPlan(p),/NOT executed/);
 assert.throws(()=>planNhtsaRecallRequest({...input,make:'https://bad.example/path'}),TypeError);
 assert.throws(()=>planNhtsaRecallRequest({...input,model:'Proto?x=1'}),TypeError);
 assert.throws(()=>planNhtsaRecallRequest({...input,modelYear:2099}),TypeError);
 assert.throws(()=>planNhtsaRecallRequest({...input,capturedAt:'2026-02-30T00:00:00Z'}),TypeError);
});

test('fictional local JSON is bounded, exact, attributed and barred from evidence',()=>{
 const p=parseOfflineNhtsaRecalls(raw,input);
 assert.equal(p.mode,NHTSA_RECALL_MODE);
 assert.equal(p.observationCount,2);
 assert.equal(p.rawByteCount,raw.byteLength);
 assert.equal(p.localJsonSha256.length,64);
 assert.deepEqual(p.records.map(r=>r.campaignNumber),['25V999991','25V999992']);
 assert.equal(p.records[0].reportReceivedDate,'2025-04-02');
 assert.equal(p.records[1].overTheAirUpdate,true);
 assert.equal(p.origin,'unverified_operator_local_json');
 assert.equal(p.declaredVehicle.make,'Example Motors');
 for(const k of ['responseDateVerified','publisherBytesAuthenticated',
  'sourceAccessApproved','licensedReuseVerified','independentCorroborationVerified',
  'decisionReady','publicationEligible','analystAutoRunAllowed',
  'sourceCollectionEnabled','productionReady'])assert.equal(p[k],false,k);
 for(const k of ['networkRequests','cloudflareWrites','modelCalls',
  'eligibleAutomatedEvidence','factualMarketClaimsVerified'])
  assert.equal(p[k],0,k);
 const markdown=renderOfflineNhtsaRecallReport(p);
 assert.match(markdown,/NHTSA Recalls — OFFLINE LOCAL JSON ONLY/);
 assert.match(markdown,/not incident rates, safety rankings, consumer demand/);
 assert.match(markdown,/NOT VERIFIED EVIDENCE/);
});

test('local reader rejects spoofed response fields, duplicate campaigns, bad records',()=>{
 for(const data of [
  {...source,Count:3},
  {...source,results:'not records'},
  {...source,sourceAccessApproved:true},
  {...source,Message:42},
  {...source,results:[source.results[0],source.results[0]]},
  {...source,results:source.results.map((x,i)=>i?{...x,NHTSACampaignNumber:'X'}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,ReportReceivedDate:'31/02/2026'}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,ReportReceivedDate:'01/01/2027'}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,Summary:'\u0000script'}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,parkIt:'false'}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,ConfirmedInvestmentOpportunity:true}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,Manufacturer:''}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,Component:'A'.repeat(221)}:x)},
  {...source,results:source.results.map((x,i)=>i?{...x,Summary:'x'.repeat(5001)}:x)},
  {...source,results:Array.from({length:65},()=>source.results[0]),Count:65},
 ])assert.throws(()=>parsed(data),TypeError);
 assert.throws(()=>parseOfflineNhtsaRecalls(Buffer.from('x'),input),TypeError);
 assert.throws(()=>parseOfflineNhtsaRecalls(Buffer.alloc(NHTSA_RECALL_MAX_BYTES+1),input),TypeError);
 assert.throws(()=>parseOfflineNhtsaRecalls(Uint8Array.of(255),input),TypeError);
});

test('zero results is a valid local result but never proof of zero real-world risk',()=>{
 const p=parsed({Count:0,Message:'No results',results:[]});
 assert.equal(p.observationCount,0);
 assert.deepEqual(p.records,[]);
 assert.equal(p.factualMarketClaimsVerified,0);
 assert.match(renderOfflineNhtsaRecallReport(p),/NOT VERIFIED EVIDENCE/);
});

test('CLI parses only an operator local file, optionally saves unverified no-clobber packet',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-nhtsa-local-'));
 try{
  writeFileSync(join(dir,'sample.nhtsa-recalls.json'),raw);
  const common=['--make','Example Motors','--model','Prototype','--year','2025',
   '--as-of',input.capturedAt];
  const plan=spawnSync(process.execPath,[CLI,...common],{cwd:dir,encoding:'utf8'});
  assert.equal(plan.status,0,plan.stderr);
  assert.match(plan.stdout,/Request PLAN ONLY/);
  assert.doesNotMatch(plan.stdout,/Recall records parsed/);
  const args=[...common,'--json-file','sample.nhtsa-recalls.json',
   '--save-normalized-file','sample.nhtsa-recalls-normalized.json'];
  const run=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/\\*\\*Recall records parsed:\\*\\* 2/);
  const out=JSON.parse(readFileSync(join(dir,'sample.nhtsa-recalls-normalized.json'),'utf8'));
  assert.equal(out.observationCount,2);
  assert.equal(out.sourceCollectionEnabled,false);
  const duplicate=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(duplicate.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI denies traversal, missing files, invalid options and unsupported live mode',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-nhtsa-negative-'));
 try{
  writeFileSync(join(dir,'sample.nhtsa-recalls.json'),raw);
  const base=['--make','Example Motors','--model','Prototype','--year','2025',
   '--as-of',input.capturedAt];
  for(const extra of [
   ['--json-file','../sample.nhtsa-recalls.json'],
   ['--json-file','https://api.nhtsa.gov/recalls/recallsByVehicle'],
   ['--json-file','missing.nhtsa-recalls.json'],
   ['--json-file','sample.nhtsa-recalls.json','--save-normalized-file','../outside.json'],
   ['--json-file','sample.nhtsa-recalls.json','--save-normalized-file','data.json'],
   ['--save-normalized-file','out.nhtsa-recalls-normalized.json'],
   ['--live','yes'],['--year','2025'],['--json-file','sample.nhtsa-recalls.json',
    '--as-of','2026-02-30T00:00:00Z'],
  ]){
   const run=spawnSync(process.execPath,[CLI,...base,...extra],{
    cwd:dir,encoding:'utf8'});
   assert.notEqual(run.status,0,JSON.stringify(extra));
  }
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI rejects symbolic links when OS permits their creation',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-nhtsa-link-'));
 try{
  writeFileSync(join(dir,'sample.nhtsa-recalls.json'),raw);
  try{symlinkSync(join(dir,'sample.nhtsa-recalls.json'),
   join(dir,'link.nhtsa-recalls.json'),'file');}
  catch(e){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.skip('Windows blocks symlink creation; Linux CI verifies rejection');
    return;
   }
   throw e;
  }
  const run=spawnSync(process.execPath,[CLI,
   '--make','Example Motors','--model','Prototype','--year','2025',
   '--json-file','link.nhtsa-recalls.json'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('10F has no HTTP client, Worker binding, Cloudflare or model invocation',()=>{
 for(const path of ['../shared/nhtsaRecallOffline.js',
  '../scripts/preview-nhtsa-recalls.mjs']){
  const sourceText=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(sourceText,/\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
