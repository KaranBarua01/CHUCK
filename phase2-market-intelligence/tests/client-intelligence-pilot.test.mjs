import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {buildClientPilot,validateClientPilot,PILOT_SCHEMA} from '../client-pilot/clientIntelligence.js';
import {renderClientPilotHtml} from '../client-pilot/renderClientPilotHtml.js';

const fixture=JSON.parse(fs.readFileSync(new URL('../examples/bremer-public-pilot.v1.json',import.meta.url),'utf8'));
const fresh=()=>structuredClone(fixture);

test('pilot fixture is public-source-only and schema is versioned',()=>{
  const item=validateClientPilot(fresh());
  assert.equal(item.schemaVersion,PILOT_SCHEMA);
  assert.equal(item.dataHandling.containsRestrictedRecords,false);
  assert.equal(item.signals.length,3);
  assert.equal(item.campaigns.length,0);
});

test('three public announcements are research leads, never QBOs',()=>{
  const r=buildClientPilot(fresh());
  assert.equal(r.prospects.length,3);
  assert.equal(r.boundaries.confirmedQbos,0);
  assert.equal(r.boundaries.aiCalls,0);
  assert.equal(r.boundaries.externalRequests,0);
  assert.equal(r.boundaries.databaseWrites,0);
  assert.ok(r.prospects.every(x=>x.qualifiedBusinessOpportunity===false));
  assert.ok(r.prospects.every(x=>x.evidenceStatus==='public_publisher_statement_not_buyer_demand'));
});

test('priority is a research workflow, not a propensity or qualified lead score',()=>{
  const r=buildClientPilot(fresh());
  assert.deepEqual(r.prospects.map(x=>x.id),[
    'gea-janesville-2026','vermeer-bondurant-2026','rehlko-kenosha-2026'
  ]);
  assert.equal(r.prospects[0].researchPriority,'investigate_first');
  assert.equal(r.prospects[1].researchPriority,'investigate_later');
  assert.equal(r.prospects[2].researchPriority,'watch_only');
  assert.equal(r.gtmDirection.status,'research_hypothesis_only');
  assert.equal(r.gtmDirection.buyerSegment,'food_processing_equipment');
});

test('missing campaign data produces no fabricated campaign recommendation',()=>{
  const r=buildClientPilot(fresh());
  assert.equal(r.campaignStatus,'not_evaluable_without_authorized_campaign_records');
  assert.ok(r.prospects.every(x=>x.matchingCampaigns.length===0));
});

test('named metadata campaigns remain provisional, never predicted winners',()=>{
  const item=fresh();
  item.campaigns.push({
    id:'food-equipment',name:'Food equipment exploratory campaign',
    targetIndustries:['food_processing_equipment'],targetProcesses:['aluminum_sand_casting']
  });
  const r=buildClientPilot(item);
  assert.equal(r.prospects[0].campaignAssessment,'provisional_topic_overlap');
  assert.equal(r.prospects[0].matchingCampaigns[0].assessment,'industry_and_process_metadata_overlap_only');
  assert.equal(r.campaignStatus,'metadata_only_no_performance_or_buyer_verification');
});

test('explicit cast iron requirement overrides public adjacency',()=>{
  const item=fresh();
  item.signals[0].buyerRequirement={material:'cast_iron',process:'cast_iron_sand_casting',directlyConfirmed:true};
  const r=buildClientPilot(item);
  const g=r.prospects.find(s=>s.id==='gea-janesville-2026');
  assert.equal(g.technicalFit,'technical_mismatch');
  assert.equal(g.researchPriority,'hold');
  assert.ok(g.blocks.length>=1);
  assert.equal(g.qualifiedBusinessOpportunity,false);
});

test('standalone contract machining does not qualify when client cannot provide it',()=>{
  const item=fresh();
  item.signals[0].buyerRequirement={
    material:'aluminum',process:'standalone_contract_machining',directlyConfirmed:true
  };
  const r=buildClientPilot(item);
  assert.equal(r.prospects.find(s=>s.id==='gea-janesville-2026').technicalFit,'technical_mismatch');
});

test('an industry-matching campaign cannot override a known technical mismatch',()=>{
  const item=fresh();
  item.campaigns.push({id:'casting-campaign',name:'Aluminum casting outreach',
    targetIndustries:['food_processing_equipment'],
    targetProcesses:['aluminum_sand_casting']});
  item.signals[0].buyerRequirement={
    material:'cast_iron',process:'cast_iron_sand_casting',directlyConfirmed:true
  };
  const candidate=buildClientPilot(item).prospects.find(x=>x.id==='gea-janesville-2026');
  assert.equal(candidate.technicalFit,'technical_mismatch');
  assert.equal(candidate.matchingCampaigns.length,0);
  assert.equal(candidate.campaignAssessment,'no_matching_metadata');
});

test('industry overlap alone does not promote campaigns outside client capabilities',()=>{
  const item=fresh();
  item.campaigns.push({id:'precision-grinding',name:'Grinding qualification campaign',
    targetIndustries:['food_processing_equipment'],
    targetProcesses:['cylindrical_grinding']});
  const candidate=buildClientPilot(item).prospects.find(x=>x.id==='gea-janesville-2026');
  assert.equal(candidate.matchingCampaigns.length,0);
  assert.equal(candidate.qualifiedBusinessOpportunity,false);
});

test('direct buyer technical requirements do not imply an approved QBO',()=>{
  const item=fresh();
  item.signals[0].buyerRequirement={
    material:'aluminum',process:'aluminum_sand_casting',directlyConfirmed:true
  };
  const r=buildClientPilot(item);
  assert.equal(r.prospects[0].technicalFit,'technical_candidate_unqualified');
  assert.equal(r.prospects[0].qualifiedBusinessOpportunity,false);
});

test('strict envelope refuses NDA or transcript data even if source has public URL',()=>{
  for(const key of ['meetingNotes','rawRFQ','purchaseOrder','ndaTranscript','quotedPrice']){
    const item=fresh();
    item.signals[0][key]='secret';
    assert.throws(()=>buildClientPilot(item),/missing or unexpected fields|private data/i);
  }
});

test('flagged restricted records fail closed',()=>{
  const item=fresh();item.dataHandling.containsRestrictedRecords=true;
  assert.throws(()=>buildClientPilot(item),/public-source/);
});

test('future, malformed and nonexistent dates are rejected',()=>{
  for(const date of ['2027-01-01','2026-02-30','2026-13-01','2026-09-3']){
    const item=fresh();item.signals[0].publishedAt=date;
    assert.throws(()=>buildClientPilot(item),/Future evidence|Invalid/);
  }
});

test('untrusted private and loopback URL forms are rejected',()=>{
  for(const sourceUrl of [
    'http://example.org/report','https://localhost/report',
    'https://127.0.0.1/report','https://user:pass@example.org/report',
    'https://example.org/report?api_key=secret','https://example.org/report#section'
  ]){
    const item=fresh();item.signals[0].sourceUrl=sourceUrl;
    assert.throws(()=>buildClientPilot(item),/Invalid|Unsafe/);
  }
});

test('rendered HTML is local-only, escaped and preserves source citations',()=>{
  const report=buildClientPilot(fresh());
  const html=renderClientPilotHtml(report);
  assert.match(html,/Content-Security-Policy/);
  assert.match(html,/script-src &#39;none&#39;/);
  assert.match(html,/GEA Group/);
  assert.match(html,/NOT CONFIRMED/);
  assert.match(html,/gea\.com/);
  assert.match(html,/NO.*buyer intent|No buyer intent/i);
  assert.ok(!html.includes('<script'));
});

test('HTML escapes text and does not execute analyst supplied strings',()=>{
  const item=fresh();
  item.signals[0].hypothesis='Engineer research & supplier screening';
  const html=renderClientPilotHtml(buildClientPilot(item));
  assert.match(html,/Engineer research &amp; supplier screening/);
});

test('CLI outputs HTML and JSON locally without creating files',()=>{
  const base=new URL('..',import.meta.url);
  const args=['scripts/build-client-intelligence-pilot.mjs','--input',
    'examples/bremer-public-pilot.v1.json','--format'];
  for(const format of ['json','html']){
    const child=spawnSync(process.execPath,[...args,format],{
      cwd:base,encoding:'utf8',timeout:10000,maxBuffer:512000
    });
    assert.equal(child.status,0,child.stderr);
    if(format==='json')assert.equal(JSON.parse(child.stdout).prospects.length,3);
    else assert.match(child.stdout,/<!doctype html>/);
  }
});

test('data input is copied so external edits do not mutate original report',()=>{
  const item=fresh();const r=buildClientPilot(item);
  item.signals[0].announcement='changed after build';
  assert.notEqual(r.prospects.find(x=>x.id==='gea-janesville-2026').announcement,'changed after build');
});
