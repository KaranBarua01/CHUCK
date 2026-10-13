import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildOfflineSourceReview,renderOfflineSourceReview,TRIAGE_MODE}
 from '../shared/offlineSourceReview.js';

const asOf='2026-10-12T20:00:00Z';
const research={
 market:'Automotive',region:'USA',
 question:'Which automotive growth opportunities require verification?',
 signalTypes:['demand','technology','risk'],lookbackDays:30,maxSources:5,
};
const make=(url,title,signal='demand',sourceId='source_discovery_12874b26dd42ef01',publisher='Industry Example')=>({
 sourceId,publisher,url,title,publishedAt:null,capturedAt:asOf,
 signalType:signal,polarity:'context_only',note:null,
});
const cards=[
 make('https://industry.example.net/auto/a','Supplier investment headline'),
 make('https://industry.example.net/auto/b','Factory automation headline','technology'),
 make('https://policy.example.net/report','Policy changes in automotive','risk',
  'source_discovery_66260f6e7214abc1','Policy Example'),
];
const cli=fileURLToPath(new URL('../scripts/triage-discovery-cards.mjs',import.meta.url));

test('valid index cards make a pending source queue, not verified evidence',()=>{
 const packet=buildOfflineSourceReview({research,asOf,provider:'bing',cards});
 assert.equal(packet.mode,TRIAGE_MODE);
 assert.equal(packet.status,'NOT_READY');
 assert.equal(packet.decisionReady,false);
 assert.equal(packet.publishable,false);
 assert.equal(packet.summary.indexedLinks,3);
 assert.equal(packet.summary.uniqueDomains,2);
 assert.equal(packet.summary.eligibleEvidence,0);
 assert.equal(packet.summary.verifiedClaims,0);
 assert.equal(packet.summary.independentSourcesVerified,0);
 assert.equal(packet.searchLensCounts.demand,1);
 assert.equal(packet.searchLensCounts.technology,1);
 assert.equal(packet.searchLensCounts.risk,1);
 assert.ok(packet.items.every(item=>
  item.status==='pending_operator_review'&&
  item.sourceAccessApproved===false&&
  item.publisherVerified===false&&
  item.articleTextReviewed===false&&
  item.claimVerified===false&&
  item.publisherPublishedAt===null&&
  item.publicationEligible===false));
 const displayed=renderOfflineSourceReview(packet);
 assert.match(displayed,/NOT MARKET EVIDENCE/);
 assert.match(displayed,/NOT READY/);
 assert.match(displayed,/counter evidence unreviewed/);
 assert.doesNotMatch(displayed,/verified opportunity|confirmed growth/i);
});

test('review IDs and pending checks remain stable when card ordering changes',()=>{
 const original=buildOfflineSourceReview({research,asOf,provider:'bing',cards});
 const reordered=buildOfflineSourceReview({research,asOf,provider:'bing',cards:[...cards].reverse()});
 assert.deepEqual(original.items.map(x=>x.id),reordered.items.map(x=>x.id));
 assert.ok(original.domains.every(d=>d.independentReportingVerified===false));
 assert.ok(original.items.every(item=>
  Object.values(item.checks).every(value=>value==='not_checked')));
});

test('empty real Bing card files remain blocked without inventing source records',()=>{
 const packet=buildOfflineSourceReview({
  research,asOf,provider:'bing',cards:[],
 });
 assert.equal(packet.items.length,0);
 assert.equal(packet.summary.indexedLinks,0);
 assert.ok(packet.blockers.includes('no_discovered_links'));
 assert.match(renderOfflineSourceReview(packet),/No indexed source links available/);
});

test('review queue rejects forged claims, provenance and unsupported providers',()=>{
 for(const entry of [
  {...cards[0],polarity:'supports'},
  {...cards[0],note:'Clearly an opportunity'},
  {...cards[0],publishedAt:asOf},
  {...cards[0],sourceId:'source_manual_forged'},
  {...cards[0],url:'http://industry.example.net/auto/a'},
  {...cards[0],url:'https://industry.example.net/news?api_key=SECRET'},
 ]){
  assert.throws(()=>buildOfflineSourceReview({
   research,asOf,provider:'bing',cards:[entry],
  }),TypeError);
 }
 for(const provider of [null,undefined,'news','untrusted'])
  assert.throws(()=>buildOfflineSourceReview({research,asOf,cards,provider}),TypeError);
});

test('new market and region are runtime values, not hardcoded automotive taxonomy',()=>{
 const other={...research,market:'Battery recycling',region:'European Union'};
 const packet=buildOfflineSourceReview({
  research:other,asOf,provider:'gdelt',cards,
 });
 assert.equal(packet.research.market,'Battery recycling');
 assert.equal(packet.research.region,'European Union');
 assert.equal(packet.operatorDeclaredProvider,'gdelt');
 assert.equal(packet.providerIdentityAuthenticated,false);
 assert.equal(packet.summary.verifiedClaims,0);
});

test('CLI reads saved empty Bing cards and may safely save a pending review snapshot',()=>{
 const directory=mkdtempSync(join(tmpdir(),'chuck-triage-'));
 try{
  writeFileSync(join(directory,'automotive.bing-discovery.json'),'[]');
  const argv=['--market','Automotive','--region','USA',
   '--question',research.question,'--signals','demand,technology,risk',
   '--provider','bing','--cards-file','automotive.bing-discovery.json',
   '--as-of',asOf,'--save-review-file','automotive.review-queue.json'];
  const result=spawnSync(process.execPath,[cli,...argv],{cwd:directory,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/Discovered links: 0/);
  const output=JSON.parse(readFileSync(join(directory,'automotive.review-queue.json'),'utf8'));
  assert.equal(output.status,'NOT_READY');
  assert.equal(output.summary.eligibleEvidence,0);
  assert.equal(output.summary.verifiedClaims,0);
  const repeat=spawnSync(process.execPath,[cli,...argv],{cwd:directory,encoding:'utf8'});
  assert.notEqual(repeat.status,0);
  assert.equal(existsSync(join(directory,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(directory,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('CLI disallows nonexistent input, unsafe output names and memory writes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-triage-invalid-'));
 try{
  const args=['--market','Automotive','--region','USA',
   '--question',research.question,'--provider','bing'];
  const missing=spawnSync(process.execPath,[cli,...args,
   '--cards-file','no-cards.json'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(missing.status,0);
  writeFileSync(join(dir,'cards.json'),'[]');
  const unsafe=spawnSync(process.execPath,[cli,...args,
   '--cards-file','cards.json','--save-review-file','../outside.review-queue.json'],{
    cwd:dir,encoding:'utf8'});
  assert.notEqual(unsafe.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  const memory=spawnSync(process.execPath,[cli,...args,
   '--cards-file','cards.json','--memory-file','chuck-term-memory.json'],{
    cwd:dir,encoding:'utf8'});
  assert.notEqual(memory.status,0);
  assert.match(memory.stderr,/cannot modify vocabulary memory/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('new code has no network, D1, LLM or production Worker hooks',()=>{
 for(const name of ['../shared/offlineSourceReview.js',
  '../scripts/triage-discovery-cards.mjs']){
  const code=readFileSync(new URL(name,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|api\.openai\.com|wrangler\s+deploy/);
 }
});

test('a recent Bing category page remains only a flagged URL candidate, not market evidence',()=>{
 const url='https://www.chartmill.com/stock/markets/usa/industry/122-automotive-retail';
 const candidate=make(url,'Automotive Retail Industry Stocks & Companies | USA',
  'demand','source_discovery_66a6ff50b10010aa','www.chartmill.com');
 const packet=buildOfflineSourceReview({research,asOf,provider:'bing',cards:[candidate]});
 assert.equal(packet.items.length,1);
 assert.equal(packet.items[0].pageShapeHint,'possible_directory_or_listing');
 assert.equal(packet.summary.possibleListingPages,1);
 assert.equal(packet.items[0].claimVerified,false);
 assert.equal(packet.summary.eligibleEvidence,0);
 assert.equal(packet.decisionReady,false);
 assert.match(renderOfflineSourceReview(packet),/may be a directory or listing/);
});

test('normal-looking link shapes still require manual inspection; no auto-approval',()=>{
 const packet=buildOfflineSourceReview({research,asOf,provider:'bing',cards});
 assert.equal(packet.summary.possibleListingPages,0);
 assert.ok(packet.items.every(c=>c.pageShapeHint==='unclassified_unverified_page'));
 assert.ok(packet.items.every(c=>c.claimVerified===false));
});
