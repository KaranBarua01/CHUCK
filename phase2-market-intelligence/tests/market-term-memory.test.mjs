import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {BRIEF_MODE,buildOfflineMarketBrief} from '../shared/offlineMarketBrief.js';
import {emptyTermMemory,validateTermMemory,observeMarketTerms,
 reviewMarketTerm,approvedMarketTerms,termMemoryScopeStats,TERM_MEMORY_VERSION}
 from '../shared/marketTermMemory.js';
import {readLocalTermMemory,saveLocalTermMemory} from '../scripts/local-term-store.mjs';
import {prepareDynamicResearch,parseDynamicResearchArgs}
 from '../shared/dynamicMarketResearch.js';

const cards=JSON.parse(readFileSync(new URL('../examples/term-learning-demo-cards.v1.json',import.meta.url),'utf8'));
const market='Automotive',region='USA',asOf='2026-10-12T17:11:52Z';
const research={market,region,question:'Which automotive technology terms need research?',
 lookbackDays:90,signalTypes:['technology','risk'],maxSources:5};
const brief=()=>buildOfflineMarketBrief({
 version:BRIEF_MODE,origin:'operator_supplied',asOf,research,cards,
});

test('observes new market vocabulary with linked sources; does not approve it',()=>{
 const first=observeMarketTerms(emptyTermMemory(),brief());
 assert.equal(first.memory.version,TERM_MEMORY_VERSION);
 assert.ok(first.newTerms.includes('software-defined vehicles'));
 const item=first.memory.entries.find(x=>x.term==='software-defined vehicles');
 assert.equal(item.market,'automotive');
 assert.equal(item.region,'usa');
 assert.equal(item.status,'pending');
 assert.equal(item.observations.length,2);
 assert.ok(item.observations.every(x=>x.url.startsWith('https://www.example.')));
 assert.equal(approvedMarketTerms(first.memory,{market,region}).length,0);
 assert.ok(first.newTerms.length<=12);
 assert.ok(Object.isFrozen(first.memory)&&Object.isFrozen(item.observations));
});

test('repeated material is deduplicated while preserving the oldest attribution',()=>{
 const first=observeMarketTerms(emptyTermMemory(),brief());
 const again=observeMarketTerms(first.memory,brief());
 assert.equal(again.memory.entries.length,first.memory.entries.length);
 assert.deepEqual(again.newTerms,[]);
 const item=again.memory.entries.find(x=>x.term==='software-defined vehicles');
 assert.equal(item.observations.length,2);
 assert.equal(item.firstSeen,'2026-10-12T14:00:00Z');
 assert.equal(item.lastSeen,'2026-10-12T14:01:00Z');
});

test('explicit operator review only promotes already observed terms',()=>{
 const first=observeMarketTerms(emptyTermMemory(),brief()).memory;
 assert.throws(()=>reviewMarketTerm(first,{market,region,term:'unobserved opportunity',
  action:'approve',reviewedAt:asOf}),/must already/);
 assert.throws(()=>reviewMarketTerm(first,{market:'Healthcare',region,term:'software-defined vehicles',
  action:'approve',reviewedAt:asOf}),/must already/);
 const approved=reviewMarketTerm(first,{market,region,term:'software-defined vehicles',
  action:'approve',reviewedAt:asOf});
 assert.deepEqual(approvedMarketTerms(approved,{market,region}),['software-defined vehicles']);
 assert.deepEqual(approvedMarketTerms(approved,{market:'Healthcare',region}),[]);
 assert.throws(()=>reviewMarketTerm(approved,{market,region,term:'software-defined vehicles',
  action:'approve',reviewedAt:asOf}),/already reviewed/);
 const plan=prepareDynamicResearch({research,asOf,cards,termMemory:approved});
 assert.ok(plan.queries.some(q=>q.id==='reviewed_term_1'&&
  q.suggestedQuery.includes('"software-defined vehicles"')));
 assert.equal(plan.networkRequests,0);
 assert.equal(plan.eligibleAutomatedSources,0);
 assert.equal(plan.sourceSearchExecuted,false);
 assert.equal(plan.publicationEligible,false);
});

test('ignored terms never join suggested queries and never auto-upgrade',()=>{
 const first=observeMarketTerms(emptyTermMemory(),brief()).memory;
 const ignored=reviewMarketTerm(first,{market,region,term:'software-defined vehicles',
  action:'ignore',reviewedAt:asOf});
 const again=observeMarketTerms(ignored,brief()).memory;
 assert.equal(again.entries.find(x=>x.term==='software-defined vehicles').status,'ignored');
 assert.equal(approvedMarketTerms(again,{market,region}).length,0);
});

test('memory refuses invalid schema, forged publisher approvals and duplicate keys',()=>{
 const baseline=observeMarketTerms(emptyTermMemory(),brief()).memory;
 for(const changed of [
  {version:'unsupported'}, {verified:true},
  {entries:[...baseline.entries,baseline.entries[0]]},
  {entries:baseline.entries.map((x,i)=>i===0?{...x,status:'verified'}:x)},
  {entries:baseline.entries.map((x,i)=>i===0?{...x,observations:[]}:x)},
 ]){
  assert.throws(()=>validateTermMemory({...baseline,...changed}),TypeError);
 }
 const forged={...brief(),publicationEligible:true};
 assert.throws(()=>observeMarketTerms(emptyTermMemory(),forged),TypeError);
});

test('local memory saves/loads safely and ignores untracked default file',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-terms-'));
 try{
  const path=join(dir,'test.term-memory.json');
  assert.equal(readLocalTermMemory(path).entries.length,0);
  const memory=observeMarketTerms(emptyTermMemory(),brief()).memory;
  saveLocalTermMemory(path,memory);
  assert.deepEqual(readLocalTermMemory(path),memory);
  assert.throws(()=>saveLocalTermMemory(join(dir,'wrong.json'),memory),/filename/);
  assert.equal(existsSync(join(dir,'wrong.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('CLI remembers terms across runs and only reviewed terms affect new queries',()=>{
 const cli=fileURLToPath(new URL('../scripts/dynamic-market-research.mjs',import.meta.url));
 const reviewer=fileURLToPath(new URL('../scripts/review-market-term.mjs',import.meta.url));
 const cardsFile=fileURLToPath(new URL('../examples/term-learning-demo-cards.v1.json',import.meta.url));
 const dir=mkdtempSync(join(tmpdir(),'chuck-learning-'));
 const file=join(dir,'research.term-memory.json');
 const args=[
  '--market',market,'--region',region,
  '--question',research.question,
  '--signals','technology,risk',
  '--as-of',asOf,'--cards-file',cardsFile,'--memory-file',file,
 ];
 try{
  const learn=spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
  assert.equal(learn.status,0,learn.stderr);
  assert.match(learn.stderr,/remembered [1-9]/);
  assert.match(learn.stdout,/software-defined vehicles — pending/);
  assert.equal(readLocalTermMemory(file).entries.find(x=>x.term==='software-defined vehicles').status,'pending');
  const review=spawnSync(process.execPath,[reviewer,
    '--memory-file',file,'--market',market,'--region',region,
    '--term','software-defined vehicles','--action','approve'],{encoding:'utf8'});
  assert.equal(review.status,0,review.stderr);
  assert.match(review.stdout,/TERM REVIEW RECORDED/);
  const query=spawnSync(process.execPath,[cli,
   '--market',market,'--region',region,
   '--question',research.question,'--signals','technology,risk',
   '--as-of',asOf,'--memory-file',file],{encoding:'utf8'});
  assert.equal(query.status,0,query.stderr);
  assert.match(query.stdout,/reviewed_term/);
  assert.match(query.stdout,/"software-defined vehicles"/);
  assert.equal(query.stderr,'');
  assert.equal(readLocalTermMemory(file).entries.find(x=>x.term==='software-defined vehicles').status,'approved');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('standalone term engine cannot fetch, deploy, publish or access D1',()=>{
 const term=readFileSync(new URL('../shared/marketTermMemory.js',import.meta.url),'utf8');
 const store=readFileSync(new URL('../scripts/local-term-store.mjs',import.meta.url),'utf8');
 const reviewer=readFileSync(new URL('../scripts/review-market-term.mjs',import.meta.url),'utf8');
 for(const code of [term,store,reviewer])
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|api\.openai\.com|wrangler\s+deploy/);
 const report=prepareDynamicResearch(parseDynamicResearchArgs([
  '--market','Automotive','--region','USA',
  '--question','Where are growth opportunities in automotive?']));
 assert.equal(report.modelCalls,0);
 assert.equal(report.cloudflareWrites,0);
});
