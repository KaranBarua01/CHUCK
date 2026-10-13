import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {canScheduleSource} from '../shared/sourceRegistry.js';
import {parseOfflineFrbG17Csv} from '../shared/offlineFrbG17Dataset.js';
import {FRB_SOURCE_PACKET_MODE,createFrbG17SourceReviewDraft,
 buildFrbG17SourceVerification,renderFrbG17SourceVerification}
 from '../shared/frbG17SourceVerification.js';

const CATALOG=JSON.parse(readFileSync(new URL(
 '../config/automotive-usa.publisher-candidates.json',import.meta.url),'utf8'));
const CLI=fileURLToPath(new URL('../scripts/verify-frb-g17-source.mjs',import.meta.url));
const ASOF='2026-10-13T15:00:00Z';
const REVIEWED_AT='2026-10-13T14:00:00Z';
const FED='https://www.federalreserve.gov/';
const make=(o={})=>buildFrbG17SourceVerification({
 catalog:CATALOG,review:createFrbG17SourceReviewDraft(),asOf:ASOF,...o,
});
const deep=o=>structuredClone(o);
const data=(review,key,url=FED+'releases/g17/current/table3.htm')=>{
 review.checks[key]={state:'operator_reported',referenceUrl:url,
  notes:'Operator-reported source note; this is a manual claim and not an independently verified finding.',
  checkedAt:REVIEWED_AT};
 return review;
};

test('10C default review is eight unchecked, disabled source gates',()=>{
 const packet=make();
 assert.equal(packet.mode,FRB_SOURCE_PACKET_MODE);
 assert.equal(packet.reviewChecks.length,8);
 assert.equal(packet.pendingCheckCount,8);
 assert.equal(packet.reportedCheckCount,0);
 assert.equal(packet.source.reviewStatus,'pending');
 assert.equal(packet.source.enabled,false);
 assert.equal(packet.plannedSafety.activeMaximumRequestsPerDay,0);
 assert.equal(packet.plannedSafety.executable,false);
 assert.equal(packet.proposedDataEndpointUrl,null);
 assert.equal(packet.declaredReleaseDate,null);
 assert.equal(packet.networkRequests,0);
 assert.equal(packet.cloudflareWrites,0);
 assert.equal(packet.modelCalls,0);
 for(const key of ['sourceCollectionEnabled','analystEnabled','productionReady',
  'publicationEligible','decisionReady','trustedSourceApproval',
  'actualPublisherTermsVerified','actualRobotsPermissionVerified'])
  assert.equal(packet[key],false);
 assert.equal(packet.blockers.length,14);
 assert.match(renderFrbG17SourceVerification(packet),/NOT READY FOR AUTOMATED COLLECTION OR ANALYSIS/);
 const c=CATALOG.candidates.find(x=>x.signal==='capacity');
 assert.equal(canScheduleSource({
  ...c.source,reviewStatus:'pending',enabled:false,maxPagesPerDay:0,
 },c.source.seedUrl,c.method),false);
});
test('operator-reported release/endpoint never become approvals or evidence',()=>{
 const review=createFrbG17SourceReviewDraft();
 for(const key of Object.keys(review.checks))
  data(review,key,key==='robots_automation'?FED+'robots.txt':
   key==='independent_corroboration'?'https://www.nhtsa.gov/nhtsa-datasets-and-apis':
   FED+'releases/g17/current/table3.htm');
 review.claimedReleaseDate='2026-09-18';
 review.candidateDataEndpointUrl=FED+'releases/g17/current/table3.htm';
 const packet=make({review});
 assert.equal(packet.pendingCheckCount,0);
 assert.equal(packet.reportedCheckCount,8);
 assert.equal(packet.declaredReleaseDate,'2026-09-18');
 assert.equal(packet.proposedEndpointVerified,false);
 assert.equal(packet.actualPublisherTermsVerified,false);
 assert.equal(packet.independentCorroborationVerified,false);
 assert.equal(packet.trustedSourceApproval,false);
 assert.equal(packet.sourceCollectionEnabled,false);
 assert.equal(packet.eligibleAutomatedEvidence,0);
 assert.equal(packet.blockers.length,6);
 assert.match(renderFrbG17SourceVerification(packet),/OPERATOR-REPORTED ONLY/);
});
test('forged approvals, invalid scopes and unsafe source URLs fail closed',()=>{
 const valid=createFrbG17SourceReviewDraft();
 const mutate=[
  r=>r.collectionEnabled=true,
  r=>r.version='wrong',
  r=>r.sourceId='source_other',
  r=>r.checks.publisher_identity.state='approved',
  r=>r.checks.publisher_identity.notes='fake',
  r=>r.checks.publisher_identity.referenceUrl=FED+'robots.txt',
  r=>r.checks.extra={state:'operator_reported'},
  r=>{data(r,'publisher_identity','http://www.federalreserve.gov/a');},
  r=>{data(r,'publisher_identity','https://localhost/');},
  r=>{data(r,'publisher_identity','https://www.federalreserve.gov.evil.com/a');},
  r=>{data(r,'publisher_identity',FED+'releases/g17/current/table3.htm?api_key=secret');},
  r=>{data(r,'publisher_identity','https://www.federalreserve.gov/a#f');},
  r=>{data(r,'robots_automation',FED+'disclaimer.htm');},
  r=>{data(r,'independent_corroboration',FED+'releases/g17/current/table3.htm');},
  r=>{data(r,'publisher_identity');r.checks.publisher_identity.checkedAt='2025-01-01T00:00:00Z';},
  r=>{data(r,'publisher_identity');r.checks.publisher_identity.checkedAt='2026-10-14T00:00:00Z';},
  r=>{data(r,'publisher_identity');r.checks.publisher_identity.notes='short';},
  r=>r.claimedReleaseDate='2026-09-18',
  r=>r.candidateDataEndpointUrl=FED+'releases/g17/current/table3.htm',
 ];
 for(const edit of mutate){
  const r=deep(valid);edit(r);
  assert.throws(()=>make({review:r}),TypeError);
 }
 const c=deep(CATALOG);
 c.candidates.find(x=>x.signal==='capacity').source.seedUrl=
  'https://www.federalreserve.gov/releases/g17/current/table1.htm';
 assert.throws(()=>make({catalog:c}),TypeError);
 const dupe=deep(CATALOG);
 dupe.candidates.push(deep(dupe.candidates[1]));
 assert.throws(()=>make({catalog:dupe}),TypeError);
 for(const asOf of ['2026-02-30T00:00:00Z','invalid','2026-10-13T22:22Z'])
  assert.throws(()=>make({asOf}),TypeError);
});
test('links bounded local G.17 parsed data but never authenticates source bytes',()=>{
 const months=Array.from({length:12},(_,i)=>'2025-'+String(i+1).padStart(2,'0'));
 const series=[
  ['MVA.TOTASS.S','Total motor vehicle assemblies; s.a.'],
  ['MVA.AUTOAS.S','Auto assemblies; s.a.'],
  ['MVA.TRUCKS.S','Truck assemblies; s.a.'],
  ['MVA.LTTRCK.S','Light truck assemblies; s.a.'],
  ['MVA.HMTRCK.S','Heavy and medium truck assemblies; s.a.'],
  ['MVA.AUTLTT.S','Autos and light truck assemblies; s.a.'],
 ];
 const head=['Description:','Unit:','Multiplier:','Currency:','Unique Identifier:','Series Name:',...months];
 const csv=[head,...series.map(([id,label])=>
  [label,'Number','1000000','NA','G17/MVA/'+id,id,...months.map(()=>'10.2500')]
 )].map(r=>r.join(',')).join('\n')+'\n';
 const dataset=parseOfflineFrbG17Csv(new TextEncoder().encode(csv),{capturedAt:ASOF});
 const packet=make({localDataset:dataset});
 assert.equal(packet.localCsv.monthCount,12);
 assert.equal(packet.localCsv.populatedValues,72);
 assert.equal(packet.localCsv.sha256,dataset.rawCsvSha256);
 assert.equal(packet.localCsv.authenticatedPublisherBytes,false);
 assert.equal(packet.eligibleAutomatedEvidence,0);
 assert.equal(packet.publicationEligible,false);
 assert.equal(packet.sourceCollectionEnabled,false);
 const bad={...dataset,publisherAuthenticityVerified:true};
 assert.throws(()=>make({localDataset:bad}),TypeError);
});
test('CLI creates no-clobber local review and packet files; no budget writes',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-g17-source-'));
 try{
  const args=['--as-of',ASOF,
   '--save-draft-file','sample.frb-source-review.json',
   '--save-packet-file','sample.frb-source-verification.json'];
  const proc=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(proc.status,0,proc.stderr);
  assert.match(proc.stdout,/NOT APPROVED/);
  const draft=JSON.parse(readFileSync(join(dir,'sample.frb-source-review.json'),'utf8'));
  const packet=JSON.parse(readFileSync(join(dir,'sample.frb-source-verification.json'),'utf8'));
  assert.equal(Object.keys(draft.checks).length,8);
  assert.equal(packet.productionReady,false);
  assert.equal(packet.networkRequests,0);
  const again=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.notEqual(again.status,0);
  assert.equal(existsSync(join(dir,'chuck-gdelt-budget.json')),false);
  assert.equal(existsSync(join(dir,'chuck-bing-news-budget.json')),false);
  const read=spawnSync(process.execPath,[CLI,'--review-file',
   'sample.frb-source-review.json','--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.equal(read.status,0,read.stderr);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI denies traversal, unknown options and forged review states',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-g17-source-invalid-'));
 try{
  writeFileSync(join(dir,'original.frb-source-review.json'),
   JSON.stringify(createFrbG17SourceReviewDraft()));
  const invalid=[
   ['--review-file','../original.frb-source-review.json'],
   ['--review-file','missing.frb-source-review.json'],
   ['--csv-file','../FRB_G17.csv'],
   ['--save-packet-file','../bad.frb-source-verification.json'],
   ['--save-draft-file','bad.json'],
   ['--review-file','original.frb-source-review.json',
    '--save-draft-file','second.frb-source-review.json'],
   ['--fetch','true'],
   ['--as-of','not-timestamp'],
   ['--as-of',ASOF,'--as-of',ASOF],
  ];
  for(const a of invalid){
   const p=spawnSync(process.execPath,[CLI,...a],{cwd:dir,encoding:'utf8'});
   assert.notEqual(p.status,0,JSON.stringify(a));
  }
  const forged=createFrbG17SourceReviewDraft();
  forged.checks.publisher_identity.state='verified';
  writeFileSync(join(dir,'forged.frb-source-review.json'),JSON.stringify(forged));
  const run=spawnSync(process.execPath,[CLI,'--review-file','forged.frb-source-review.json',
   '--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.notEqual(run.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI rejects symlinked review files when the OS permits link creation',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-g17-source-symlink-'));
 try{
  const original=join(dir,'original.frb-source-review.json');
  const link=join(dir,'link.frb-source-review.json');
  writeFileSync(original,JSON.stringify(createFrbG17SourceReviewDraft()));
  try{
   symlinkSync(original,link,'file');
  }catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(error?.code)){
    t.skip('Windows account cannot create file symlinks; Linux CI checks this guard.');
    return;
   }
   throw error;
  }
  const p=spawnSync(process.execPath,[CLI,'--review-file','link.frb-source-review.json'],
   {cwd:dir,encoding:'utf8'});
  assert.notEqual(p.status,0,p.stdout);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10C code has no publisher networking, Cloudflare deployments, or AI operations',()=>{
 for(const p of ['../shared/frbG17SourceVerification.js',
  '../scripts/verify-frb-g17-source.mjs']){
  const source=readFileSync(new URL(p,import.meta.url),'utf8');
  assert.doesNotMatch(source,/\bfetch\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 }
});
