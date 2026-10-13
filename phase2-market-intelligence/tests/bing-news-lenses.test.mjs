import test from 'node:test';
import assert from 'node:assert/strict';
import {TextEncoder} from 'node:util';
import {mkdtempSync,rmSync,existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 BING_LENS_IDS,compileBingLensQuery,listBingLensQueries,
} from '../shared/bingNewsSearchLenses.js';
import {
 planBingNewsDiscovery,assertBingNewsPlan,normalizeBingNewsRss,
} from '../shared/bingNewsDiscovery.js';

const asOf='2026-10-13T08:44:08Z';
const research={
 market:'Automotive',region:'USA',
 question:'Where are emerging automotive growth opportunities?',
 signalTypes:['demand','technology','risk'],lookbackDays:30,maxSources:5,
};
const cli=fileURLToPath(new URL('../scripts/discover-bing-news.mjs',import.meta.url));
const preview=fileURLToPath(new URL('../scripts/preview-bing-news-lenses.mjs',import.meta.url));
const replay=fileURLToPath(new URL('../scripts/replay-bing-rss.mjs',import.meta.url));
const args=['--market','Automotive','--region','USA',
 '--question',research.question,'--signals','demand,technology,risk',
 '--lookback-days','30'];
const mockFeed='<?xml version="1.0" encoding="UTF-8"?>'+
 '<rss version="2.0"><channel><title>News search metadata</title>'+
 '<item><title>New vehicle electronics factory program</title>'+
 '<link>https://news.example.net/auto/technology</link>'+
 '<pubDate>Tue, 13 Oct 2026 07:00:00 GMT</pubDate></item>'+
 '</channel></rss>';

test('focused query plans use requested market and geographic alternatives without remote calls',()=>{
 const plan=listBingLensQueries(research);
 assert.deepEqual(plan.map(x=>x.searchLens),
  ['demand','technology','risk','counter_evidence']);
 assert.ok(plan.every(x=>x.claimClassification===false&&
  x.geographyVerified===false&&x.providerSyntaxVerified===false));
 assert.equal(BING_LENS_IDS.includes('technology'),true);
 const tech=compileBingLensQuery(research,'technology');
 assert.match(tech.query,/"Automotive"/);
 assert.match(tech.query,/\("USA" OR "United States" OR "U\.S\."\)/);
 assert.match(tech.query,/\("automation" OR "technology investment"\)/);
 const counter=compileBingLensQuery(research,'counter_evidence');
 assert.match(counter.query,/"declining demand"/);
 assert.match(counter.query,/"business closures"/);
 assert.notEqual(tech.query,counter.query);
});

test('other markets and regions work with strictly bounded distinct lenses',()=>{
 const another={...research,market:'Medical devices',region:'Europe',
  signalTypes:['policy','cost']};
 const plans=listBingLensQueries(another);
 assert.deepEqual(plans.map(x=>x.searchLens),['policy','cost','counter_evidence']);
 assert.match(plans[0].query,/"Medical devices" "Europe"/);
 assert.doesNotMatch(plans[0].query,/"USA"/);
 assert.ok(plans.every(p=>p.query.length<=300));
 assert.throws(()=>compileBingLensQuery(another,'technology'),TypeError);
 assert.throws(()=>compileBingLensQuery(another,'risk'),TypeError);
 assert.throws(()=>compileBingLensQuery(research,'technology OR risk'),TypeError);
 assert.throws(()=>compileBingLensQuery(research,'__proto__'),TypeError);
 assert.throws(()=>compileBingLensQuery({...research,region:'USA" site:evil.com'},'risk'),TypeError);
});

test('legacy Bing query remains identical when no search lens is selected',()=>{
 const legacy=planBingNewsDiscovery(research,{asOf});
 assert.equal(legacy.query,'"Automotive" "USA"');
 assert.equal(legacy.searchLens,null);
 assert.equal(new URL(legacy.requestUrl).searchParams.get('q'),legacy.query);
 assert.equal(assertBingNewsPlan(legacy).requestUrl,legacy.requestUrl);
 const explicit=planBingNewsDiscovery(research,{asOf,searchLens:'demand'});
 assert.equal(explicit.searchLens,'demand');
 assert.equal(new URL(explicit.requestUrl).searchParams.size,2);
 assert.equal(new URL(explicit.requestUrl).searchParams.get('q'),
  compileBingLensQuery(research,'demand').query);
 assert.equal(assertBingNewsPlan(explicit).requestUrl,explicit.requestUrl);
 assert.throws(()=>assertBingNewsPlan({
  ...explicit,requestUrl:legacy.requestUrl,
 }),TypeError);
 assert.throws(()=>planBingNewsDiscovery(research,{
  asOf,searchLens:'technology',termFocus:'software defined vehicles',
 }),TypeError);
 assert.throws(()=>planBingNewsDiscovery(research,{asOf,searchLens:'capacity'}),TypeError);
});

test('selected search lens tags only the request angle; never invents publisher dates or claims',()=>{
 const plan=planBingNewsDiscovery(research,{asOf,searchLens:'technology'});
 const result=normalizeBingNewsRss(new TextEncoder().encode(mockFeed),plan);
 assert.equal(result.acceptedCount,1);
 assert.equal(result.searchLens,'technology');
 assert.equal(result.cards[0].signalType,'technology');
 assert.equal(result.cards[0].polarity,'context_only');
 assert.equal(result.cards[0].publishedAt,null);
 assert.equal(result.cards[0].note,null);
 assert.equal(result.rightsVerified,false);
 assert.equal(result.claimsVerified,false);
 assert.equal(result.publisherRequests,0);
 const counter=normalizeBingNewsRss(new TextEncoder().encode(mockFeed),
  planBingNewsDiscovery(research,{asOf,searchLens:'counter_evidence'}));
 assert.equal(counter.cards[0].polarity,'context_only');
 assert.equal(counter.searchLens,'counter_evidence');
 assert.equal(counter.cards[0].signalType,'risk');
 assert.equal(counter.cards[0].note,null);
});

test('offline preview prints one plan per lens and spends no Bing or GDELT quotas',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-lenses-preview-'));
 try{
  const run=spawnSync(process.execPath,[preview,...args],{
   cwd:dir,encoding:'utf8',
  });
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/NO NETWORK/);
  assert.match(run.stdout,/## demand/);
  assert.match(run.stdout,/## technology/);
  assert.match(run.stdout,/## risk/);
  assert.match(run.stdout,/## counter_evidence/);
  assert.match(run.stdout,/--search-lens technology/);
  assert.match(run.stdout,/quota reservations:\*\* 0/);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('one lens selection without confirmation is preview-only and never reserves requests',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-single-lens-'));
 try{
  const run=spawnSync(process.execPath,[cli,...args,
   '--search-lens','technology'],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/PLAN ONLY/);
  assert.match(run.stdout,/Search lens:\*\* technology/);
  assert.match(run.stdout,/technology investment/);
  assert.match(run.stdout,/Network requests: 0/);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  const malicious=spawnSync(process.execPath,[cli,...args,
   '--search-lens','risk OR site:evil.com',
   '--confirm-live-search','I_APPROVE_ONE_BING_NEWS_RSS_SEARCH',
  ],{cwd:dir,encoding:'utf8'});
  assert.notEqual(malicious.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('offline saved-feed replay remains backward-compatible and permits matching operator lens',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-lens-replay-'));
 try{
  writeFileSync(join(dir,'sample.bing-feed.xml'),mockFeed);
  const common=['--feed-file','sample.bing-feed.xml',
   '--as-of',asOf,...args];
  const old=spawnSync(process.execPath,[replay,...common],{
   cwd:dir,encoding:'utf8'});
  assert.equal(old.status,0,old.stderr);
  assert.match(old.stdout,/Feed records:\*\* 1; accepted: 1/);
  assert.match(old.stdout,/Search lens:\*\* broad_legacy/);
  const focused=spawnSync(process.execPath,[replay,...common,
   '--search-lens','technology'],{cwd:dir,encoding:'utf8'});
  assert.equal(focused.status,0,focused.stderr);
  assert.match(focused.stdout,/Search lens:\*\* technology/);
  assert.match(focused.stdout,/technology \/ context_only/);
  const repeated=spawnSync(process.execPath,[replay,...common,
   '--search-lens','demand','--search-lens','risk'],{
   cwd:dir,encoding:'utf8'});
  assert.notEqual(repeated.status,0);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('new planner and query lens module cannot contact providers or spend money',async()=>{
 for(const filename of ['../shared/bingNewsSearchLenses.js',
  '../scripts/preview-bing-news-lenses.mjs']){
  const code=(await import('node:fs')).readFileSync(new URL(filename,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler deploy|api\.openai\.com/);
 }
});
