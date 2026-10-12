import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {planGdeltDiscovery,normalizeGdeltArticleIndex,GDELT_DISCOVERY_CAPS}
 from '../shared/gdeltDiscovery.js';
import {requestOnePublicGdeltIndex,GDELT_OPERATOR_CONFIRM}
 from '../scripts/public-gdelt-transport.mjs';
import {reserveOnePublicSearch,LOCAL_GDELT_BUDGET_FILE}
 from '../scripts/local-gdelt-budget.mjs';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief}
 from '../shared/offlineMarketBrief.js';
import {emptyTermMemory,observeMarketTerms,approvedMarketTerms}
 from '../shared/marketTermMemory.js';

const clock='2026-10-12T17:40:00Z';
const research={market:'Automotive',region:'USA',
 question:'Which automotive technology areas deserve independent verification?',
 lookbackDays:30,signalTypes:['technology','risk'],maxSources:5};
const plan=()=>planGdeltDiscovery(research,{asOf:clock});
const article=(host,path,title,seen='20261011T120000Z')=>({
 url:'https://'+host+'/'+path,title,seendate:seen,
 domain:host,language:'English',sourcecountry:'United States',
});
const payload={articles:[
 article('news.example.com','auto/sdv','Software-defined vehicles change control systems'),
 article('industry.example.net','auto/sdv','Software-defined vehicles transform supply networks'),
 article('industry.example.net','auto/sdv','Duplicate software-defined vehicles headline'),
 article('fake.example.com','a','Unsafe article','20260101T120000Z'),
 article('ignored.example.com','a','Malformed external URL').constructor===undefined?null:
  {url:'http://ignored.example.com/a',title:'Unsafe HTTP source',seendate:'20261011T120000Z'},
]};

test('request planning uses user market and region and one fixed public API endpoint',()=>{
 const p=plan();
 const url=new URL(p.requestUrl);
 assert.equal(url.hostname,'api.gdeltproject.org');
 assert.equal(url.pathname,'/api/v2/doc/doc');
 assert.equal(url.searchParams.get('mode'),'artlist');
 assert.equal(url.searchParams.get('format'),'json');
 assert.equal(url.searchParams.get('timespan'),'30d');
 assert.equal(url.searchParams.get('maxrecords'),'8');
 assert.equal(url.searchParams.get('query'),'"Automotive" "USA"');
 assert.equal(p.executed,false);
 assert.equal(p.publisherFetches,0);
 assert.equal(GDELT_DISCOVERY_CAPS.maxApiRequests,1);
 assert.equal(GDELT_DISCOVERY_CAPS.maxLocalRequestsPerUtcDay,2);
 const other=planGdeltDiscovery({...research,market:'Battery recycling',
  region:'European Union',lookbackDays:365},{asOf:clock});
 assert.notEqual(p.query,other.query);
 assert.equal(new URL(other.requestUrl).searchParams.get('timespan'),'90d');
 const focused=planGdeltDiscovery(research,{asOf:clock,termFocus:'software-defined vehicles'});
 assert.match(focused.query,/"software-defined vehicles"/);
});

test('unsafe provider query and injected request parameters are rejected',()=>{
 for(const sample of [
  {...research,market:'Automotive" OR news'},
  {...research,region:'USA (OR domain:example.com)'},
  {...research,market:'auto<script>'},
 ]){
  assert.throws(()=>planGdeltDiscovery(sample,{asOf:clock}),TypeError);
 }
 assert.throws(()=>planGdeltDiscovery(research,{asOf:'yesterday'}),TypeError);
 assert.throws(()=>planGdeltDiscovery(research,{asOf:clock,termFocus:'automotive" OR politics'}),TypeError);
 assert.throws(()=>normalizeGdeltArticleIndex({articles:[]},{
  ...plan(),requestUrl:'https://attacker.example.com/redirect'}),TypeError);
});

test('public index metadata never masquerades as publisher article evidence',()=>{
 const normalized=normalizeGdeltArticleIndex(payload,plan());
 assert.equal(normalized.returnedCount,5);
 assert.equal(normalized.acceptedCount,2);
 assert.equal(normalized.rejectedCount,3);
 assert.equal(normalized.publisherDomains,2);
 assert.equal(normalized.sourceFetched,false);
 assert.equal(normalized.publisherRequests,0);
 assert.equal(normalized.indexedDateIsNotPublicationDate,true);
 assert.equal(normalized.claimsVerified,false);
 assert.ok(normalized.cards.every(card=>
  card.sourceId.startsWith('source_discovery_')&&
  card.publishedAt===null&&card.note===null&&
  card.polarity==='context_only'&&card.signalType==='technology'));
 const brief=buildOfflineMarketBrief({
  version:BRIEF_MODE,origin:'search_discovered',asOf:clock,
  research,cards:normalized.cards,
 });
 assert.equal(brief.coverage.cards,2);
 assert.equal(brief.coverage.unknownOrOld,2);
 assert.equal(brief.publicationEligible,false);
 assert.equal(brief.decisionReady,false);
 const text=renderOfflineMarketBrief(brief);
 assert.match(text,/GDELT-indexed article LINKS only/);
 assert.match(text,/NOT READY/);
 assert.match(text,/published unknown/);
 assert.match(text,/Search-lens tags/);
});

test('bounded, operator-approved public request uses one GET and no redirect or publisher fetch',async()=>{
 let times=0;
 const fake=async (url,options)=>{
  times++;
  assert.equal(new URL(url).origin,'https://api.gdeltproject.org');
  assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');
  assert.equal(options.cache,'no-store');
  assert.ok(options.signal);
  return new Response(JSON.stringify(payload),{
   status:200,headers:{'content-type':'application/json'},
  });
 };
 await assert.rejects(()=>requestOnePublicGdeltIndex(plan(),{
  confirmation:'',request:fake}),/confirmation/);
 assert.equal(times,0);
 const result=await requestOnePublicGdeltIndex(plan(),{
  confirmation:GDELT_OPERATOR_CONFIRM,request:fake,
 });
 assert.equal(times,1);
 assert.equal(result.remoteRequests,1);
 assert.equal(result.publisherRequests,0);
 assert.equal(result.d1Writes,0);
 assert.equal(result.modelCalls,0);
 assert.equal(result.json.articles.length,5);
});

test('transport fails closed on HTTP errors, unexpected MIME, unsafe URL and oversized bytes',async()=>{
 const confirmed=GDELT_OPERATOR_CONFIRM;
 const one=async resp=>requestOnePublicGdeltIndex(plan(),{
  confirmation:confirmed,request:async()=>resp,
 });
 for(const resp of [
  new Response('rate limited',{status:429,headers:{'content-type':'text/plain'}}),
  new Response('<html></html>',{headers:{'content-type':'text/html'}}),
  new Response('not-json',{headers:{'content-type':'application/json'}}),
  new Response('a'.repeat(GDELT_DISCOVERY_CAPS.maxProviderResponseBytes+1),
   {headers:{'content-type':'application/json'}}),
 ]){
  await assert.rejects(()=>one(resp),TypeError);
 }
 await assert.rejects(()=>requestOnePublicGdeltIndex({...plan(),
  requestUrl:'https://evil.example.org/a'},{
  confirmation:confirmed,request:async()=>{throw Error('Should not call');},
 }),TypeError);
});

test('index metadata creates pending vocabulary with source provenance only',()=>{
 const normalized=normalizeGdeltArticleIndex(payload,plan());
 const brief=buildOfflineMarketBrief({
  version:BRIEF_MODE,origin:'search_discovered',asOf:clock,
  research,cards:normalized.cards,
 });
 const observed=observeMarketTerms(emptyTermMemory(),brief);
 assert.ok(observed.newTerms.includes('software-defined vehicles'));
 assert.deepEqual(approvedMarketTerms(observed.memory,{market:'Automotive',region:'USA'}),[]);
 const entry=observed.memory.entries.find(x=>x.term==='software-defined vehicles');
 assert.equal(entry.observations.length,2);
 assert.ok(entry.observations.every(o=>o.sourceId.startsWith('source_discovery_')));
});

test('local budget reserves before network and fails on third same-day request',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-gdelt-budget-'));
 const path=join(dir,LOCAL_GDELT_BUDGET_FILE);
 try{
  const one=reserveOnePublicSearch(path,{nowUtc:clock});
  const two=reserveOnePublicSearch(path,{nowUtc:clock});
  assert.equal(one.used,1);
  assert.equal(two.used,2);
  assert.throws(()=>reserveOnePublicSearch(path,{nowUtc:clock}),/limit reached/);
  const later=reserveOnePublicSearch(path,{nowUtc:'2026-10-13T10:00:00Z'});
  assert.equal(later.used,1);
  assert.throws(()=>reserveOnePublicSearch(join(dir,'other.json'),{nowUtc:clock}),/filename/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI defaults to dry run with zero network, dynamic fields, and no fictional data',()=>{
 const cli=fileURLToPath(new URL('../scripts/discover-market-index.mjs',import.meta.url));
 const run=spawnSync(process.execPath,[cli,
  '--market','Industrial robotics','--region','Europe',
  '--question','Where may technology investments be emerging?',
  '--signals','technology,risk','--as-of',clock],{encoding:'utf8'});
 assert.equal(run.status,0,run.stderr);
 assert.match(run.stdout,/PLAN ONLY/);
 assert.match(run.stdout,/"Industrial robotics" "Europe"/);
 assert.match(run.stdout,/Network requests: 0/);
 assert.doesNotMatch(run.stdout,/FICTIONAL DEMO/);
 assert.equal(run.stderr,'');
 const bad=spawnSync(process.execPath,[cli,
  '--market','Industrial robotics','--region','Europe',
  '--question','Where may technology investments be emerging?',
  '--confirm-live-search','WRONG_CONFIRMATION'],{encoding:'utf8'});
 assert.notEqual(bad.status,0);
 assert.match(bad.stderr,/confirmation did not match/);
});

test('provider code remains detached from production Workers and AI',()=>{
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const api=readFileSync(new URL('../chph2-mi-api/src/index.js',import.meta.url),'utf8');
 assert.doesNotMatch(collector,/gdeltDiscovery|discover-market-index|public-gdelt-transport/);
 assert.doesNotMatch(api,/gdeltDiscovery|discover-market-index|public-gdelt-transport/);
 assert.ok(collector.includes('status: 404'));
});
