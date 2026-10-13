import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 WATCHLIST_MODE,validateManufacturingWatchlist,
 compileManufacturingWatchlist,renderManufacturingWatchlist,
} from '../shared/manufacturingWatchlist.js';

const catalog=JSON.parse(readFileSync(
 new URL('../config/manufacturing-observers.v1.json',import.meta.url),'utf8'));
const CLI=fileURLToPath(new URL('../scripts/preview-manufacturing-watchlist.mjs',import.meta.url));
const research={
 market:'Automotive',region:'USA',
 question:'Which US manufacturing expansions may create automotive supplier opportunities?',
 signalTypes:['capacity','supply','technology','risk'],
 lookbackDays:30,maxSources:10,
};
const asOf='2026-10-13T18:00:00Z';
const plan=overrides=>compileManufacturingWatchlist({
 catalog,research,asOf,...overrides,
});
const corruptSource=(i,change)=>({
 ...catalog,sources:catalog.sources.map((x,j)=>j===i?{...x,...change}:x),
});

test('100 submitted sources, 99 hosts, 6 categories and strict nonapproval',()=>{
 const a=validateManufacturingWatchlist(catalog);
 assert.equal(a.total,100);
 assert.equal(a.uniqueHosts,99);
 assert.deepEqual(catalog.groups.map(g=>g.sourceCount),[20,20,20,15,15,10]);
 assert.deepEqual(a.flags,{
  notReviewed:93,restricted:4,paidOrSubscription:2,documentedApi:1,
 });
 assert.equal(catalog.sources.filter(s=>s.submittedLocator.split('/')[0]==='asminternational.org').length,2);
 assert.ok(catalog.sources.every(s=>s.collectionEnabled===false&&
  s.verifiedFeedUrl===null&&s.verifiedApiUrl===null&&
  s.status==='discovery_candidate_only'&&s.publishedReuseApproved===false));
 assert.equal(catalog.publisherOutreachPlanned,false);
 assert.equal(catalog.automationEnabled,false);
 assert.equal(catalog.paidAccessEnabled,false);
});
test('research preview samples all sectors; no article or source becomes evidence',()=>{
 const p=plan();
 assert.equal(p.mode,WATCHLIST_MODE);
 assert.equal(p.totalSubmittedSources,100);
 assert.equal(p.uniqueHostnames,99);
 assert.equal(p.previewSources.length,10);
 assert.equal(new Set(p.previewSources.map(x=>x.group)).size,6);
 assert.equal(p.previewSources[0].name,'Manufacturing Dive');
 assert.equal(p.previewSources[0].policyFlag,'automated_scraping_restricted');
 assert.equal(p.previewSources[5].name,'Supply Chain Dive');
 for(const s of p.previewSources){
  assert.equal(s.manualResearchOnly,true);
  assert.equal(s.collectionEnabled,false);
  assert.equal(s.verifiedRssOrApi,false);
 }
 for(const k of ['sourceCollectionEnabled','publisherOutreachPlanned',
  'productionReady','publicationEligible','decisionReady'])assert.equal(p[k],false,k);
 for(const k of ['independentlyVerifiedFacts','approvedCollectionEndpoints',
  'networkRequests','cloudflareWrites','modelCalls'])assert.equal(p[k],0,k);
 const report=renderManufacturingWatchlist(p);
 assert.match(report,/Submitted sectors/);
 assert.match(report,/100 submitted entries on 99 hostnames/);
 assert.match(report,/No content collection/);
 assert.match(report,/No verified feed/);
});
test('foreign regions are flagged as out-of-scope; source cap stays bounded',()=>{
 const eu=plan({research:{...research,region:'European Union'}});
 assert.equal(eu.previewSources.length,0);
 assert.deepEqual(eu.missingSignalCandidates,research.signalTypes);
 assert.match(renderManufacturingWatchlist(eu),/primarily US\/North America focused/);
 const one=plan({research:{...research,maxSources:1}});
 assert.equal(one.previewSources.length,1);
 assert.equal(one.sourceCollectionEnabled,false);
});
test('reject forged source approvals, fake feed endpoints, duplicate and policy laundering',()=>{
 const dive=catalog.sources.findIndex(s=>s.submittedLocator==='manufacturingdive.com');
 const thomas=catalog.sources.findIndex(s=>s.submittedLocator==='thomasnet.com');
 for(const item of [
  {...catalog,automationEnabled:true},
  {...catalog,publisherOutreachPlanned:true},
  {...catalog,paidAccessEnabled:true},
  {...catalog,version:'approved'},
  {...catalog,approved:true},
  corruptSource(0,{collectionEnabled:true}),
  corruptSource(0,{publishedReuseApproved:true}),
  corruptSource(0,{status:'approved'}),
  corruptSource(0,{verifiedFeedUrl:'https://manufacturingdive.com/rss'}),
  corruptSource(0,{verifiedApiUrl:'https://api.example.com'}),
  corruptSource(0,{submittedLocator:'https://localhost/private'}),
  corruptSource(0,{submittedLocator:'manufacturingdive.com?token=abc'}),
  corruptSource(0,{submittedLocator:'manufacturingdive.com/path/../../private'}),
  corruptSource(1,{submittedLocator:catalog.sources[0].submittedLocator}),
  corruptSource(dive,{policyFlag:'not_reviewed'}),
  corruptSource(thomas,{policyReference:'https://wrong.example/policy'}),
  {...catalog,sources:catalog.sources.slice(1)},
  {...catalog,groups:catalog.groups.map((g,i)=>i?g:{...g,sourceCount:999})},
  {...catalog,groups:catalog.groups.map((g,i)=>i?g:{...g,signals:['not_a_signal']})},
 ]){
  assert.throws(()=>validateManufacturingWatchlist(item),TypeError);
 }
 assert.throws(()=>plan({asOf:'2026-02-30T18:00:00Z'}),TypeError);
 assert.throws(()=>renderManufacturingWatchlist({...plan(),sourceCollectionEnabled:true}),TypeError);
});
test('CLI reads only bundled local catalog; rejects unknown actions and memory/cards',()=>{
 const args=['--market','Automotive','--region','USA',
  '--question',research.question,'--signals','capacity,supply,technology,risk',
  '--max-sources','10','--as-of',asOf];
 const good=spawnSync(process.execPath,[CLI,...args],{encoding:'utf8'});
 assert.equal(good.status,0,good.stderr);
 assert.match(good.stdout,/100 submitted entries on 99 hostnames/);
 assert.match(good.stdout,/DISCOVERY/);
 assert.match(good.stdout,/No content collection/);
 for(const extra of [
  ['--live','yes'],['--source','https://example.com'],
  ['--cards-file','my.bing-discovery.json'],
  ['--memory-file','chuck-term-memory.json'],
  ['--max-sources','11'],
  ['--as-of',asOf],
 ]){
  const bad=spawnSync(process.execPath,[CLI,...args,...extra],{encoding:'utf8'});
  assert.notEqual(bad.status,0,JSON.stringify(extra));
 }
});
test('watchlist has no network transport, database, deployment or model calls',()=>{
 for(const path of ['../shared/manufacturingWatchlist.js',
  '../scripts/preview-manufacturing-watchlist.mjs']){
  const code=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
