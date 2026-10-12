import test from 'node:test';
import assert from 'node:assert/strict';
import {TextEncoder} from 'node:util';
import {readFileSync,writeFileSync,mkdtempSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {planBingNewsDiscovery,normalizeBingNewsRss,BING_NEWS_LIMITS}
 from '../shared/bingNewsDiscovery.js';
import {BING_NEWS_CONFIRM,requestOneBingNewsRss}
 from '../scripts/public-bing-rss-transport.mjs';
import {reserveOneBingNewsSearch,inspectLocalBingNewsBudget,LOCAL_BING_NEWS_BUDGET_FILE}
 from '../scripts/local-bing-news-budget.mjs';
import {explainPublicDiscoveryFailure} from '../shared/discoveryFailure.js';

const clock='2026-10-12T18:05:00Z';
const research={market:'Automotive',region:'USA',question:'Where can industry opportunities emerge?',
 lookbackDays:30,signalTypes:['technology','risk'],maxSources:5};
const plan=()=>planBingNewsDiscovery(research,{asOf:clock});
const xml=new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>'+
 '<rss version="2.0"><channel><title>News</title><item>'+
 '<title>Software-defined vehicles change market outlook</title>'+
 '<link>https://news.example.net/article</link>'+
 '</item></channel></rss>');
const cli=fileURLToPath(new URL('../scripts/discover-bing-news.mjs',import.meta.url));
const statusCli=fileURLToPath(new URL('../scripts/inspect-bing-news-status.mjs',import.meta.url));

test('RSS transport requires per-request confirmation and uses exactly one safe GET',async()=>{
 let n=0;
 const request=async (url,opts)=>{
  n++;
  assert.equal(new URL(url).origin,'https://www.bing.com');
  assert.equal(new URL(url).pathname,'/news/search');
  assert.equal(opts.method,'GET');
  assert.equal(opts.redirect,'error');
  assert.ok(opts.signal);
  return new Response(xml,{status:200,headers:{'content-type':'application/rss+xml'}});
 };
 await assert.rejects(()=>requestOneBingNewsRss(plan(),{request}),/consent/);
 assert.equal(n,0);
 const payload=await requestOneBingNewsRss(plan(),{
  confirmation:BING_NEWS_CONFIRM,request,
 });
 assert.equal(n,1);
 assert.equal(payload.providerRequests,1);
 assert.equal(payload.publisherRequests,0);
 assert.equal(payload.remoteD1Writes,0);
 assert.equal(payload.modelCalls,0);
 assert.equal(normalizeBingNewsRss(payload.bytes,plan()).acceptedCount,1);
});

test('transport rejects rate limits, redirects, unexpected MIME and oversized responses',async()=>{
 const req=async resp=>requestOneBingNewsRss(plan(),{
  confirmation:BING_NEWS_CONFIRM,request:async()=>resp,
 });
 for(const response of [
  new Response('rate limited',{status:429,headers:{'content-type':'text/plain'}}),
  new Response('<html>block</html>',{status:200,headers:{'content-type':'text/html'}}),
  new Response('x'.repeat(BING_NEWS_LIMITS.maxFeedBytes+1),{
   status:200,headers:{'content-type':'application/rss+xml'}}),
 ]){
  await assert.rejects(()=>req(response),TypeError);
 }
 let attempts=0;
 await assert.rejects(()=>requestOneBingNewsRss({
  ...plan(),requestUrl:'https://evil.example.com/rss',
 },{confirmation:BING_NEWS_CONFIRM,request:async()=>{attempts++;}}),TypeError);
 assert.equal(attempts,0);
 const reported=explainPublicDiscoveryFailure(
  new TypeError('Bing News RSS returned HTTP 429 rate limit'),
  {stage:'provider_request',quotaReserved:true});
 assert.equal(reported.category,'PROVIDER_RATE_LIMIT');
});

test('Bing budget is independent and read-only status makes no requests',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-budget-'));
 const ledger=join(dir,LOCAL_BING_NEWS_BUDGET_FILE);
 try{
  assert.equal(inspectLocalBingNewsBudget(ledger,{nowUtc:clock}).remainingToday,2);
  assert.equal(reserveOneBingNewsSearch(ledger,{nowUtc:clock}).used,1);
  assert.equal(reserveOneBingNewsSearch(ledger,{nowUtc:clock}).used,2);
  assert.throws(()=>reserveOneBingNewsSearch(ledger,{nowUtc:clock}),/limit reached/);
  const before=readFileSync(ledger,'utf8');
  assert.equal(inspectLocalBingNewsBudget(ledger,{nowUtc:clock}).usedToday,2);
  assert.equal(readFileSync(ledger,'utf8'),before);
  assert.equal(inspectLocalBingNewsBudget(ledger,{
   nowUtc:'2026-10-13T18:00:00Z'}).usedToday,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('dry-run command is always offline and never reserves a Bing budget',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-preview-'));
 try{
  const command=spawnSync(process.execPath,[cli,
   '--market','Batteries','--region','Europe',
   '--question','How may manufacturing demand change?',
   '--signals','demand,risk'],{cwd:dir,encoding:'utf8'});
  assert.equal(command.status,0,command.stderr);
  assert.match(command.stdout,/PLAN ONLY/);
  assert.match(command.stdout,/"Batteries" "Europe"/);
  assert.match(command.stdout,/Network requests: 0/);
  assert.equal(existsSync(join(dir,LOCAL_BING_NEWS_BUDGET_FILE)),false);
  const status=spawnSync(process.execPath,[statusCli],{cwd:dir,encoding:'utf8'});
  assert.equal(status.status,0,status.stderr);
  assert.match(status.stdout,/READ ONLY/);
  assert.match(status.stdout,/Today reserved: 0\/2/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('wrong confirmation or existing output file prevents quota reservation',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-failclosed-'));
 try{
  const args=['--market','Automotive','--region','USA',
   '--question','Which automotive developments deserve research?',
   '--signals','demand,risk'];
  const wrong=spawnSync(process.execPath,[cli,...args,
   '--confirm-live-search','WRONG'],{cwd:dir,encoding:'utf8'});
  assert.notEqual(wrong.status,0);
  assert.match(wrong.stderr,/confirmation did not match/);
  const file='existing.bing-discovery.json';
  writeFileSync(join(dir,file),'do not overwrite');
  const collision=spawnSync(process.execPath,[cli,...args,
   '--save-cards-file',file,
   '--confirm-live-search',BING_NEWS_CONFIRM],{cwd:dir,encoding:'utf8'});
  assert.notEqual(collision.status,0);
  assert.match(collision.stderr,/local_output_preflight/);
  assert.equal(existsSync(join(dir,LOCAL_BING_NEWS_BUDGET_FILE)),false);
  assert.equal(readFileSync(join(dir,file),'utf8'),'do not overwrite');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('Bing discovery source is not imported by production Workers or paid AI',()=>{
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const api=readFileSync(new URL('../chph2-mi-api/src/index.js',import.meta.url),'utf8');
 assert.doesNotMatch(collector,/bingNewsDiscovery|discover-bing-news|public-bing-rss-transport/);
 assert.doesNotMatch(api,/bingNewsDiscovery|discover-bing-news|public-bing-rss-transport/);
 assert.ok(collector.includes('status: 404'));
});
