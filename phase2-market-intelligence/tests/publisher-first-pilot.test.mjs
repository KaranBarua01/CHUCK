import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 compilePublisherFirstReviewPacket,renderPublisherFirstReviewPacket,
 PUBLISHER_FIRST_VERSION,PUBLISHER_FIRST_MODE,
} from '../shared/publisherFirstPilot.js';
import {canScheduleSource} from '../shared/sourceRegistry.js';
import {previewSourceCollection} from '../shared/sourceApproval.js';

const catalog=JSON.parse(readFileSync(
 new URL('../config/automotive-usa.publisher-candidates.json',import.meta.url),'utf8'));
const cli=fileURLToPath(new URL('../scripts/preview-publisher-first.mjs',import.meta.url));
const asOf='2026-10-13T14:00:00Z';
const research={
 market:'Automotive',region:'USA',
 question:'Where are emerging automotive growth opportunities?',
 signalTypes:['demand','capacity','technology','risk'],lookbackDays:30,maxSources:5,
};
const build=(options={})=>compilePublisherFirstReviewPacket({
 catalog,research,asOf,...options,
});

test('four official landing pages produce disabled and pending registry drafts only',()=>{
 const packet=build();
 assert.equal(catalog.version,PUBLISHER_FIRST_VERSION);
 assert.equal(packet.mode,PUBLISHER_FIRST_MODE);
 assert.equal(packet.reviewItems.length,4);
 assert.deepEqual(packet.reviewItems.map(x=>x.signal),
  ['demand','capacity','risk','technology']);
 assert.equal(packet.summary.approvedCollectionEndpoints,0);
 assert.equal(packet.summary.independentlyVerifiedClaims,0);
 assert.equal(packet.status,'MANUAL_SOURCE_REVIEW_REQUIRED');
 for(const key of ['collectionEnabled','analystEnabled','productionReady',
  'publicationEligible','decisionReady'])assert.equal(packet[key],false);
 for(const key of ['providerRequests','publisherRequests','cloudflareWrites',
  'modelCalls'])assert.equal(packet[key],0);
 for(const entry of packet.reviewItems){
  const draft=entry.candidateReviewDraft;
  assert.equal(entry.actualDataEndpointVerified,false);
  assert.equal(entry.approvedSource,false);
  assert.equal(draft.executable,false);
  assert.equal(draft.collectionEnabled,false);
  assert.equal(draft.source.enabled,false);
  assert.equal(draft.source.reviewStatus,'pending');
  assert.equal(draft.review.review_status,'pending');
  assert.equal(draft.review.max_pages_per_day,0);
  assert.equal(draft.review.endpoint_url,entry.landingPage);
  assert.equal(canScheduleSource(draft.source,entry.landingPage,draft.review.method),false);
  assert.equal(previewSourceCollection(null,null,{
   url:entry.landingPage,method:draft.review.method,now:asOf,
  }).readyForManualReview,false);
 }
 const rendered=renderPublisherFirstReviewPacket(packet);
 for(const term of ['U.S. Census Bureau','Federal Reserve Board',
  'National Highway Traffic Safety Administration',
  'Joint Office of Energy and Transportation','pending',
  '0; approved endpoints: 0; verified claims: 0'])
  assert.ok(rendered.includes(term),term);
 assert.match(rendered,/No remote publisher or search-provider requests/);
});

test('filters selected research angles while showing catalog gaps',()=>{
 const input={...research,signalTypes:['demand','technology','policy']};
 const packet=build({research:input});
 assert.equal(packet.reviewItems.length,2);
 assert.deepEqual(packet.reviewItems.map(x=>x.signal),['demand','technology']);
 assert.deepEqual(packet.missingSignals,['policy']);
 assert.equal(packet.summary.requestedSignalsCovered,2);
 assert.match(renderPublisherFirstReviewPacket(packet),/policy: no source candidate/);
});

test('the pilot does not pretend to cover uncurated markets or regions',()=>{
 const other={...research,market:'Battery recycling',region:'European Union'};
 assert.throws(()=>build({research:other}),TypeError);
 assert.throws(()=>build({catalog:{...catalog,region:'European Union'}}),TypeError);
 const adapted=build({research:other,
  catalog:{...catalog,market:'Battery recycling',region:'European Union'}});
 assert.equal(adapted.market,'Battery recycling');
 assert.equal(adapted.productionReady,false);
});

test('rejects forged approvals, unsafe URLs, invalid methods and duplicate candidates',()=>{
 const one=catalog.candidates[0];
 const badSources=[
  {...one.source,enabled:true},
  {...one.source,reviewStatus:'approved'},
  {...one.source,seedUrl:'http://www.census.gov/retail/marts/www/timeseries.html'},
  {...one.source,seedUrl:'https://www.census.gov/data?api_key=abc'},
  {...one.source,seedUrl:'https://localhost/x'},
  {...one.source,seedUrl:'https://different.example.net/x'},
  {...one.source,hostname:'localhost'},
  {...one.source,allowedMethods:['public_api']},
 ];
 for(const bad of badSources){
  assert.throws(()=>build({catalog:{...catalog,candidates:[
   {...one,source:bad},...catalog.candidates.slice(1),
  ]}}),TypeError);
 }
 assert.throws(()=>build({catalog:{...catalog,
  candidates:[...catalog.candidates,catalog.candidates[0]]}}),TypeError);
 assert.throws(()=>build({catalog:{...catalog,collectionEnabled:true}}),TypeError);
 assert.throws(()=>build({catalog:{...catalog,candidates:[
  {...one,method:'public_api'},...catalog.candidates.slice(1),
 ]}}),TypeError);
});

test('CLI emits a local no-clobber review packet; search budgets remain untouched',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-publisher-pilot-'));
 try{
  const argv=['--market','Automotive','--region','USA',
   '--question',research.question,'--signals','demand,technology,risk',
   '--as-of',asOf,'--catalog-file','pilot.publisher-candidates.json',
   '--save-packet-file','pilot.publisher-review.json'];
  writeFileSync(join(dir,'pilot.publisher-candidates.json'),JSON.stringify(catalog));
  const run=spawnSync(process.execPath,[cli,...argv],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/Source landing pages: 3/);
  assert.match(run.stdout,/No remote publisher or search-provider requests/);
  const saved=JSON.parse(readFileSync(join(dir,'pilot.publisher-review.json'),'utf8'));
  assert.equal(saved.reviewItems.length,3);
  assert.ok(saved.reviewItems.every(x=>x.approvedSource===false));
  const again=spawnSync(process.execPath,[cli,...argv],{cwd:dir,encoding:'utf8'});
  assert.notEqual(again.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI fails closed on unsafe paths, wrong scope, memory/card inputs',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-publisher-invalid-'));
 try{
  const base=['--market','Automotive','--region','USA',
   '--question',research.question,'--signals','risk','--as-of',asOf];
  writeFileSync(join(dir,'pilot.publisher-candidates.json'),JSON.stringify(catalog));
  const cases=[
   [...base,'--catalog-file','../out.publisher-candidates.json'],
   [...base,'--catalog-file','missing.publisher-candidates.json'],
   [...base,'--catalog-file','pilot.publisher-candidates.json',
    '--save-packet-file','../out.publisher-review.json'],
   [...base,'--catalog-file','pilot.publisher-candidates.json',
    '--memory-file','chuck-term-memory.json'],
   [...base,'--catalog-file','pilot.publisher-candidates.json',
    '--cards-file','sample.bing-discovery.json'],
   ['--market','Biotechnology','--region','USA','--question',
    research.question,'--catalog-file','pilot.publisher-candidates.json'],
  ];
  for(const c of cases){
   const run=spawnSync(process.execPath,[cli,...c],{cwd:dir,encoding:'utf8'});
   assert.notEqual(run.status,0);
  }
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('no publisher network calls, Worker deployments, D1 writes or model inference',()=>{
 for(const p of ['../shared/publisherFirstPilot.js',
  '../scripts/preview-publisher-first.mjs']){
  const source=readFileSync(new URL(p,import.meta.url),'utf8');
  assert.doesNotMatch(source,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
