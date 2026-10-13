import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 compareOfflineBingSnapshots,renderOfflineBingComparison,COMPARISON_MODE,
} from '../shared/offlineBingSnapshotComparison.js';

const asOfA='2026-10-13T08:44:08Z',asOfB='2026-10-13T09:55:43Z';
const research={market:'Automotive',region:'USA',
 question:'Where are emerging automotive growth opportunities?',
 signalTypes:['demand','technology','risk'],lookbackDays:30,maxSources:5};
const cli=fileURLToPath(new URL('../scripts/compare-bing-snapshots.mjs',import.meta.url));
const encode=s=>new TextEncoder().encode(s);
const xml=items=>'<?xml version="1.0" encoding="UTF-8"?>'+
 '<rss version="2.0"><channel><title>Index only</title>'+items.join('')+'</channel></rss>';
const item=(title,url,date)=>'<item><title>'+title+'</title>'+
 '<link>'+url+'</link><pubDate>'+date+'</pubDate></item>';
const baselineText=xml([
 item('Automotive Retail Industry Stocks &amp; Companies | USA',
  'https://www.chartmill.com/stock/markets/usa/industry/122-automotive-retail',
  'Tue, 06 Oct 2026 17:00:00 GMT'),
 ...Array.from({length:8},(_,i)=>item('Archived industry headline '+i,
  'https://news.example.net/auto/old'+i,'Mon, 15 Jan 2024 10:00:00 GMT')),
]);
const focusedText=xml([
 item('Archived vehicle software deployment',
  'https://publisher.example.net/vehicle/technology',
  'Sun, 22 Feb 2026 09:45:00 GMT'),
 item('Archived industrial robotics outlook',
  'https://publisher.example.net/vehicle/automation',
  'Wed, 02 Sep 2026 22:48:00 GMT'),
]);
const args=['--market','Automotive','--region','USA',
 '--question',research.question,'--signals','demand,technology,risk',
 '--lookback-days','30',
 '--baseline-feed-file','baseline.bing-feed.xml',
 '--baseline-as-of',asOfA,
 '--focused-feed-file','focused.bing-feed.xml',
 '--focused-as-of',asOfB,'--focused-lens','technology'];
function compare(a=baselineText,b=focusedText,focus='technology'){
 return compareOfflineBingSnapshots({
  research,baseline:{bytes:encode(a),asOf:asOfA,searchLens:null},
  focused:{bytes:encode(b),asOf:asOfB,searchLens:focus},
 });
}
test('reuses actual narrow RSS parser and pending-source review to compare two synthetic snapshots',()=>{
 const result=compare();
 assert.equal(result.mode,COMPARISON_MODE);
 assert.equal(result.baseline.feedItems,9);
 assert.equal(result.baseline.dateWithinWindow,1);
 assert.equal(result.baseline.dateBeforeLookback,8);
 assert.equal(result.baseline.retainedCandidateUrls,1);
 assert.equal(result.baseline.possibleListingUrls,1);
 assert.equal(result.baseline.candidateDomains,1);
 assert.equal(result.focused.feedItems,2);
 assert.equal(result.focused.dateWithinWindow,0);
 assert.equal(result.focused.dateBeforeLookback,2);
 assert.equal(result.focused.retainedCandidateUrls,0);
 assert.equal(result.focused.possibleListingUrls,0);
 assert.equal(result.baseline.rejectedCount,8);
 assert.equal(result.focused.rejectedCount,2);
 assert.equal(result.baseline.rejectionReasons.outside_time_window,8);
 assert.equal(result.focused.rejectionReasons.outside_time_window,2);
 assert.equal(result.baseline.sha256.length,64);
 assert.notEqual(result.baseline.sha256,result.focused.sha256);
 assert.ok(result.diagnosticCodes.includes('candidate_looks_like_directory_or_listing'));
 assert.ok(result.diagnosticCodes.includes('provider_returned_out_of_window_feed_dates'));
});
test('even a source-rich local snapshot cannot establish query quality, accuracy or permission',()=>{
 const result=compare();
 assert.equal(result.searchProviderEffectivenessEstablished,false);
 assert.equal(result.publishable,false);
 assert.equal(result.decisionReady,false);
 assert.equal(result.marketDirectionEstablished,false);
 assert.equal(result.noPublisherContentRead,true);
 assert.equal(result.baseline.verifiedArticleRelevance,0);
 assert.equal(result.baseline.verifiedPublisherDates,0);
 assert.equal(result.baseline.independentlyVerifiedClaims,0);
 assert.equal(result.baseline.approvedPublisherSources,0);
 assert.equal(result.networkRequests,0);
 assert.equal(result.bingQuotaReservations,0);
 assert.equal(result.cloudflareWrites,0);
 assert.equal(result.modelCalls,0);
 const rendered=renderOfflineBingComparison(result);
 assert.match(rendered,/Offline Bing RSS Query Quality Comparison/);
 assert.match(rendered,/\| Feed entries \| 9 \| 2 \|/);
 assert.match(rendered,/\| Retained URL candidates \| 1 \| 0 \|/);
 assert.match(rendered,/NOT authenticated by XML/);
 assert.match(rendered,/NOT independent sources/);
 assert.doesNotMatch(rendered,/Confirmed investment opportunity|Market outlook approved/);
});
test('counter-evidence is always query context, even if results are fresh',()=>{
 const synthetic=xml([item('Potential closure headline',
  'https://publisher.example.net/new/report',
  'Tue, 13 Oct 2026 08:00:00 GMT')]);
 const report=compare(baselineText,synthetic,'counter_evidence');
 assert.equal(report.focused.retainedCandidateUrls,1);
 assert.equal(report.focused.independentlyVerifiedClaims,0);
 assert.equal(report.decisionReady,false);
 assert.equal(report.focused.operatorDeclaredLens,'counter_evidence');
});
test('identical snapshots are flagged; neither can authenticate a query',()=>{
 const report=compare(baselineText,baselineText);
 assert.ok(report.diagnosticCodes.includes('identical_feed_bytes_not_independent_search_proof'));
 assert.equal(report.searchProviderEffectivenessEstablished,false);
});
test('invalid capture clocks, unsupported lenses and malformed XML fail closed',()=>{
 assert.throws(()=>compareOfflineBingSnapshots({research,
  baseline:{bytes:encode(baselineText),asOf:'2026-02-30T08:00:00Z',searchLens:null},
  focused:{bytes:encode(focusedText),asOf:asOfB,searchLens:'technology'},
 }),TypeError);
 assert.throws(()=>compare(baselineText,focusedText,'policy'),TypeError);
 assert.throws(()=>compare(baselineText,'not rss'),TypeError);
 assert.throws(()=>compareOfflineBingSnapshots({research,
  baseline:{bytes:encode(baselineText),asOf:asOfA,searchLens:'technology'},
  focused:{bytes:encode(focusedText),asOf:asOfB,searchLens:'technology'},
 }),TypeError);
 assert.throws(()=>compareOfflineBingSnapshots({research,
  baseline:{bytes:encode('a'.repeat(65537)),asOf:asOfA,searchLens:null},
  focused:{bytes:encode(focusedText),asOf:asOfB,searchLens:'technology'},
 }),TypeError);
});
test('read-only CLI loads two bounded files and reports with zero quota changes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-compare-'));
 try{
  writeFileSync(join(dir,'baseline.bing-feed.xml'),baselineText);
  writeFileSync(join(dir,'focused.bing-feed.xml'),focusedText);
  const run=spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.match(run.stdout,/\| Feed entries \| 9 \| 2 \|/);
  assert.match(run.stdout,/0 Bing quota reservations/);
  assert.equal(readFileSync(join(dir,'baseline.bing-feed.xml'),'utf8'),baselineText);
  assert.equal(readFileSync(join(dir,'focused.bing-feed.xml'),'utf8'),focusedText);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('comparison command rejects duplicate inputs, traversal, missing and forged context',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-bing-compare-neg-'));
 try{
  writeFileSync(join(dir,'baseline.bing-feed.xml'),baselineText);
  writeFileSync(join(dir,'focused.bing-feed.xml'),focusedText);
  const attempts=[
   [...args,'--focused-lens','technology'],
   args.map(x=>x==='focused.bing-feed.xml'?'baseline.bing-feed.xml':x),
   args.map(x=>x==='focused.bing-feed.xml'?'../other.bing-feed.xml':x),
   args.map(x=>x==='focused.bing-feed.xml'?'missing.bing-feed.xml':x),
   args.map(x=>x==='technology'?'capacity':x),
   [...args,'--as-of',asOfA],
   [...args,'--memory-file','chuck-term-memory.json'],
  ];
  for(const attempt of attempts){
   const p=spawnSync(process.execPath,[cli,...attempt],{cwd:dir,encoding:'utf8'});
   assert.notEqual(p.status,0,'unsafe CLI arguments should fail');
  }
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('comparison module and CLI cannot fetch, run Workers or invoke AI',()=>{
 for(const name of ['../shared/offlineBingSnapshotComparison.js',
  '../scripts/compare-bing-snapshots.mjs']){
  const code=readFileSync(new URL(name,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
