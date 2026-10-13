import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {OPEN_DATA_CATALOG_VERSION,OPEN_DATA_PLAN_MODE,
 planOpenDataSources,renderOpenDataPlan} from '../shared/openDataFirstDiscovery.js';

const catalog=JSON.parse(readFileSync(
 new URL('../config/open-data-sources.v1.json',import.meta.url),'utf8'));
const CLI=fileURLToPath(new URL('../scripts/preview-open-data-sources.mjs',import.meta.url));
const research={
 market:'Automotive',region:'USA',
 question:'Where can automotive markets show growth and what could contradict it?',
 signalTypes:['demand','capacity','technology','risk'],
 lookbackDays:30,maxSources:10,
};
const asOf='2026-10-13T16:00:00Z';
const plan=(overrides={})=>planOpenDataSources({catalog,research,asOf,...overrides});

test('open data first ranks source documents without making any provider requests',()=>{
 const p=plan();
 assert.equal(catalog.version,OPEN_DATA_CATALOG_VERSION);
 assert.equal(p.mode,OPEN_DATA_PLAN_MODE);
 assert.equal(p.sources.length,6);
 assert.deepEqual(p.sources.map(x=>x.id),[
  'world_bank_indicators','nhtsa_vehicle_catalog','nhtsa_recalls','bls_public_v1',
  'census_cbp_state_2023','bls_qcew_annual']);
 assert.deepEqual(p.uncoveredSignals,[]);
 assert.equal(p.requiresIndividualPermissionRequest,false);
 assert.equal(p.outreachPlanned,false);
 assert.equal(p.summary.approvedCollectionEndpoints,0);
 assert.equal(p.summary.verifiedClaims,0);
 for(const field of ['collectorEnabled','analystEnabled','productionReady',
  'publicationEligible','decisionReady'])assert.equal(p[field],false,field);
 for(const field of ['providerRequests','publisherRequests','cloudflareWrites','modelCalls'])
  assert.equal(p[field],0,field);
 for(const s of p.sources){
  assert.equal(s.exactEndpointApproved,false);
  assert.equal(s.accessAndReuseFullyVerified,false);
  assert.equal(s.automaticCollectionEnabled,false);
  assert.equal(s.eligibleAutomatedEvidence,0);
  assert.equal(s.outreachPlanned,false);
  assert.ok(['no_signup_public_api','public_bulk_csv'].includes(s.publishedAccessRequirement));
 }
 const md=renderOpenDataPlan(p);
 assert.match(md,/No publisher outreach is planned/);
 assert.match(md,/No network requests, paid APIs, Cloudflare/);
 assert.match(md,/nhtsa.gov/);
 assert.match(md,/NOT active collectors/);
});
test('unrelated and international markets cannot inherit US automotive sources',()=>{
 const x=plan({research:{...research,market:'Health technology',
  region:'European Union',signalTypes:['demand','technology','policy','risk']}});
 assert.deepEqual(x.sources.map(s=>s.id),['world_bank_indicators']);
 assert.deepEqual(x.uncoveredSignals,['technology','policy','risk']);
 assert.equal(x.summary.coveredSignals,1);
 assert.equal(x.publisherRequests,0);
 const y=plan({research:{...research,market:'Healthcare',signalTypes:['demand','technology','risk']}});
 assert.ok(y.sources.every(s=>!s.id.startsWith('nhtsa')));
 assert.deepEqual(y.uncoveredSignals,['technology']);
});
test('zero-source mismatches and source limits remain explicit and inactive',()=>{
 const x=plan({research:{...research,region:'India',market:'Aerospace',
  signalTypes:['technology']}});
 assert.deepEqual(x.sources,[]);
 assert.deepEqual(x.uncoveredSignals,['technology']);
 assert.match(renderOpenDataPlan(x),/No documented no-signup candidates match/);
 const y=plan({research:{...research,maxSources:1}});
 assert.equal(y.sources.length,1);
 assert.deepEqual(y.uncoveredSignals,['technology','risk']);
});
test('rejects invented approvals, paid APIs, noncanonical URLs, bad catalog entries',()=>{
 const first=catalog.sources[0];
 for(const modified of [
  {...first,sourceStatus:'approved'},
  {...first,access:'paid_api'},
  {...first,access:'free_key_required'},
  {...first,reuse:'unrestricted'},
  {...first,approved:true},
  {...first,id:catalog.sources[1].id},
  {...first,signals:['demand','unknown']},
  {...first,marketTags:[]},
  {...first,termsUrl:'http://data.worldbank.org/summary-terms-of-use'},
  {...first,termsUrl:'https://data.worldbank.org.evil.example/summary-terms-of-use'},
  {...first,termsUrl:'https://data.worldbank.org/summary-terms-of-use#allow'},
  {...first,termsUrl:'https://data.worldbank.org/summary-terms-of-use?token=x'},
  {...first,documentationUrl:'https://localhost/docs'},
  {...first,interpretation:'Profits guaranteed'},
 ]){
  const bad={...catalog,sources:[modified,...catalog.sources.slice(1)]};
  assert.throws(()=>plan({catalog:bad}),TypeError);
 }
 assert.throws(()=>plan({catalog:{...catalog,collectorEnabled:true}}),TypeError);
 assert.throws(()=>plan({asOf:'2026-02-30T16:00:00Z'}),TypeError);
 assert.throws(()=>plan({asOf:'invalid'}),TypeError);
 assert.throws(()=>renderOpenDataPlan({...plan(),collectorEnabled:true}),TypeError);
});
test('CLI displays offline source choices and rejects unrelated imported cards',()=>{
 const common=['--market','Automotive','--region','USA','--question',
  research.question,'--signals','demand,capacity,technology,risk','--as-of',asOf];
 const good=spawnSync(process.execPath,[CLI,...common],{encoding:'utf8'});
 assert.equal(good.status,0,good.stderr);
 assert.match(good.stdout,/Open-Data-First Search Plan/);
 assert.match(good.stdout,/World Bank Indicators/);
 assert.match(good.stdout,/NHTSA vPIC/);
 assert.match(good.stdout,/BLS Public Data API/);
 for(const extra of [
  ['--cards-file','my.bing-discovery.json'],
  ['--memory-file','chuck-term-memory.json'],
  ['--unknown','true'],
  ['--as-of',asOf],
 ]){
  const bad=spawnSync(process.execPath,[CLI,...common,...extra],{encoding:'utf8'});
  assert.notEqual(bad.status,0,JSON.stringify(extra));
 }
});
test('open data discovery has no network, cloud, model or external tool call path',()=>{
 for(const path of ['../shared/openDataFirstDiscovery.js',
  '../scripts/preview-open-data-sources.mjs']){
  const code=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com|https\.request\s*\(/);
 }
});

test('CBP and QCEW are local CSV candidates only, with no automated rights',()=>{
 const p=plan();
 const bulk=p.sources.filter(x=>x.publishedAccessRequirement==='public_bulk_csv');
 assert.deepEqual(bulk.map(x=>x.id),['census_cbp_state_2023','bls_qcew_annual']);
 assert.ok(bulk.every(x=>x.proposedMethod==='operator_supplied_offline_csv'));
 assert.ok(bulk.every(x=>x.automaticCollectionEnabled===false&&
  x.accessAndReuseFullyVerified===false&&x.exactEndpointApproved===false));
});
