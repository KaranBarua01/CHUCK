import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync,existsSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {prepareOfflineEvidenceGapQueue} from '../shared/offlineEvidenceGapQueue.js';
import {
 MANUAL_REVIEW_INPUT_VERSION,MANUAL_REVIEW_REPORT_MODE,
 createOfflineHumanResearchDraft,prepareOfflineHumanResearchReport,
 renderOfflineHumanResearchReport
} from '../shared/offlineHumanResearchReview.js';

const INPUT_EXAMPLE=new URL('../examples/synthetic.evidence-quality.json',import.meta.url);
const REVIEWS_EXAMPLE=new URL('../examples/synthetic.human-research-activity.json',import.meta.url);
const CLI=fileURLToPath(new URL('../scripts/review-human-research.mjs',import.meta.url));
const evidence=()=>JSON.parse(readFileSync(INPUT_EXAMPLE,'utf8'));
const fixture=()=>JSON.parse(readFileSync(REVIEWS_EXAMPLE,'utf8')).reviews;
function sample(){return {
 ...createOfflineHumanResearchDraft(evidence()),reviews:fixture(),
};}
const report=()=>prepareOfflineHumanResearchReport(sample());
const entry=(p,id)=>p.entries.find(e=>e.taskId===id);

test('10M default draft requires prevalidated 10K evidence and has no fake completions',()=>{
 const draft=createOfflineHumanResearchDraft(evidence());
 assert.equal(draft.version,MANUAL_REVIEW_INPUT_VERSION);
 assert.deepEqual(draft.reviews,[]);
 const q=prepareOfflineEvidenceGapQueue(draft.evidence);
 const p=prepareOfflineHumanResearchReport(draft);
 assert.equal(p.summary.operatorActivityLogged,0);
 assert.equal(p.summary.stillAwaitingOperatorReview,q.tasks.length);
 assert.equal(p.summary.displayedTasks,q.tasks.length);
 assert.equal(p.summary.totalProposedResearchTasks,q.summary.totalProposed);
 assert.equal(p.entries.every(x=>x.state==='AWAITING_HUMAN_REVIEW'),true);
 assert.equal(p.sourceAccessApproved,false);
 assert.equal(p.publicationEligible,false);
});
test('10M fictional demonstration records four distinct manual outcomes, ZERO independently verified claims',()=>{
 const p=report();
 assert.equal(p.mode,MANUAL_REVIEW_REPORT_MODE);
 assert.equal(p.origin,'fictional_demo');
 assert.equal(p.reportStatus,'OFFLINE_OPERATOR_ACTIVITY_LOG_NOT_SOURCE_VERIFICATION');
 assert.equal(p.summary.operatorActivityLogged,4);
 assert.equal(p.summary.manualOutcomeCounts.manual_document_checked,1);
 assert.equal(p.summary.manualOutcomeCounts.manual_conflict_noted,1);
 assert.equal(p.summary.manualOutcomeCounts.manual_evidence_not_located,1);
 assert.equal(p.summary.manualOutcomeCounts.manual_deferred,1);
 assert.equal(p.summary.stillAwaitingOperatorReview,p.summary.displayedTasks-4);
 assert.equal(p.summary.factuallyVerifiedTasks,0);
 assert.equal(p.summary.independentlyAuthenticatedPublishers,0);
 assert.equal(p.summary.marketDecisionsApproved,0);
 for(const field of ['factVerificationEstablished','publisherByteAuthentication',
  'independentCorroborationEstablished','sourceAccessApproved','sourceCollectionEnabled',
  'marketDirectionEstablished','economicGrowthEstablished','decisionReady',
  'publicationEligible','productionReady','paidServicesAllowed',
  'companyReidentificationAllowed'])assert.equal(p[field],false,field);
 for(const field of ['scheduledChecks','sourceRequests','searchRequests',
  'modelCalls','productionD1Writes','cloudflareWrites'])
  assert.equal(p[field],0,field);
 assert.match(renderOfflineHumanResearchReport(p),/FICTIONAL DEMONSTRATION/);
 assert.match(renderOfflineHumanResearchReport(p),/UNVERIFIED/);
});
test('10M alleged opposing documentation remains disputed human tags, not factual corroboration',()=>{
 const p=report(),x=entry(p,'gap_demand_adjudicate_apparent_opposition_1');
 assert.ok(x);
 assert.equal(x.state,'OPERATOR_ACTIVITY_LOGGED_UNVERIFIED');
 assert.equal(x.priority,'P0');
 assert.equal(x.manualReview.outcome,'manual_conflict_noted');
 assert.equal(x.manualReview.citations.length,2);
 assert.equal(x.manualReview.citationsIndependentlyInspected,false);
 assert.equal(x.manualReview.taskFactuallyResolved,false);
 assert.equal(x.manualReview.independentlyCorroborated,false);
 assert.equal(x.independentlyResolved,false);
 assert.equal(p.marketDirectionEstablished,false);
});
test('10M suppression, missing publication and NAICS deferred states preserve review boundaries',()=>{
 const p=report();
 const suppressed=entry(p,'gap_capacity_preserve_disclosure_unknown');
 assert.equal(suppressed.manualReview.outcome,'manual_document_checked');
 assert.equal(suppressed.manualReview.citations.length,1);
 assert.equal(suppressed.manualReview.originalPublisherBytesAuthenticated,false);
 const missing=entry(p,'gap_risk_verify_publication_date');
 assert.equal(missing.manualReview.outcome,'manual_evidence_not_located');
 assert.deepEqual(missing.manualReview.citations,[]);
 const naics=entry(p,'gap_capacity_verify_code_specific_crosswalk');
 assert.equal(naics.manualReview.outcome,'manual_deferred');
 assert.equal(naics.factVerified,false);
 assert.equal(p.independentCorroborationEstablished,false);
});
test('10M order of manually entered reviews does not affect deterministic report',()=>{
 const x=sample();
 const first=prepareOfflineHumanResearchReport(x);
 x.reviews.reverse();
 const second=prepareOfflineHumanResearchReport(x);
 assert.deepEqual(first,second);
});
test('10M rejects forged source approvals, duplicate/unknown task references and alternate inputs',()=>{
 const changes=[
  x=>{x.version='chmi-approved-input-v2';},
  x=>{x.sourceCollectionEnabled=true;},
  x=>{x.reviews[0].sourceApproved=true;},
  x=>{x.reviews[0].outcome='verified';},
  x=>{x.reviews[0].outcome='approved';},
  x=>{x.reviews[0].taskId='gap_demand_fake_approval';},
  x=>{x.reviews.push(structuredClone(x.reviews[0]));},
  x=>{x.reviews.push(...Array.from({length:75},()=>structuredClone(x.reviews[1])));},
  x=>{x.evidence.brief.origin='search_discovered';},
  x=>{x.evidence.annotations[0].sourceId='source_test_forged';},
  x=>{x.evidence.annotations[3].value='0';},
  x=>{x.reviews='all_done';},
  x=>{x.reviews[1].status='complete';},
 ];
 for(const change of changes){
  const x=sample();change(x);
  assert.throws(()=>prepareOfflineHumanResearchReport(x),TypeError,String(change));
 }
 assert.throws(()=>prepareOfflineHumanResearchReport(
  prepareOfflineEvidenceGapQueue(evidence())),TypeError);
});
test('10M reviewed timestamp must be real UTC and within original evidence snapshot period',()=>{
 const cases=['2026-10-15T13:00:00Z','2026-02-01T00:00:00Z',
  '2026-02-30T00:00:00Z','2026-10-14T13:00:00+00:00',
  '2026-10-14T13:00Z',null];
 for(const at of cases){
  const x=sample();x.reviews[0].checkedAt=at;
  assert.throws(()=>prepareOfflineHumanResearchReport(x),TypeError,String(at));
 }
});
test('10M document pointers require canonical public HTTPS and no credential, query or private host',()=>{
 const urls=[
  'http://survey.example.org/reports/order-index-fall',
  'https://admin:secret@survey.example.org/reports/order-index-fall',
  'https://survey.example.org:443/reports/order-index-fall',
  'https://survey.example.org/reports/order-index-fall?token=123',
  'https://survey.example.org/reports/order-index-fall#fragment',
  'https://localhost/private',
  'https://127.0.0.1/internal',
  'https://localhost.local/private',
  'https://survey.example.org.evil.local/path',
  'https://survey.example.org/%3Cscript%3E',
  'https://bad..example.org/page',
  'https://192.168.0.1/private',
  'file:///tmp/notes',
 ];
 for(const url of urls){
  const x=sample();x.reviews[0].citations[0].url=url;
  assert.throws(()=>prepareOfflineHumanResearchReport(x),TypeError,url);
 }
});
test('10M does not accept forged citation verification, duplicate pointers, or false date',()=>{
 const mods=[
  x=>{x.reviews[0].citations[0].sourceAuthenticated=true;},
  x=>{x.reviews[0].citations[0].publishedOn='2027-01-01';},
  x=>{x.reviews[0].citations[0].publishedOn='2026-02-30';},
  x=>{x.reviews[0].citations[1].url=x.reviews[0].citations[0].url;},
  x=>{x.reviews[0].citations[0].title='x';},
  x=>{x.reviews[0].citations[0].section='<script>';},
  x=>{x.reviews[0].citations.push(structuredClone(x.reviews[0].citations[0]),
   structuredClone(x.reviews[0].citations[1]));},
 ];
 for(const mod of mods){
  const x=sample();mod(x);
  assert.throws(()=>prepareOfflineHumanResearchReport(x),TypeError,String(mod));
 }
});
test('10M checked and disputed outcomes require citations, and not located/deferred forbid them',()=>{
 const cases=[
  x=>{x.reviews[0].citations=[];},
  x=>{x.reviews[0].citations.pop();},
  x=>{x.reviews[1].citations=[];},
  x=>{x.reviews[2].citations=[structuredClone(x.reviews[1].citations[0])];},
  x=>{x.reviews[3].citations=[structuredClone(x.reviews[1].citations[0])];},
 ];
 for(const change of cases){
  const x=sample();change(x);
  assert.throws(()=>prepareOfflineHumanResearchReport(x),TypeError,String(change));
 }
});
test('10M report render never allows one task to claim verified, publishable or authorized',()=>{
 const p=report();
 const variants=[
  {...p,sourceAccessApproved:true},
  {...p,sourceCollectionEnabled:true},
  {...p,productionReady:true},
  {...p,decisionReady:true},
  {...p,marketDirectionEstablished:true},
  {...p,publisherByteAuthentication:true},
  {...p,cloudflareWrites:1},
  {...p,sourceRequests:1},
  {...p,scheduledChecks:1},
  {...p,entries:p.entries.map((v,i)=>i?v:{...v,factVerified:true})},
  {...p,entries:p.entries.map((v,i)=>i?v:{...v,readyToPublish:true})},
  {...p,entries:p.entries.map((v,i)=>i?v:{
   ...v,manualReview:{...v.manualReview,sourceApproved:true},
  })},
 ];
 for(const x of variants)assert.throws(()=>renderOfflineHumanResearchReport(x),TypeError);
});
test('10M CLI demo reports only fictional review activity, not an actual source verification',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10m-demo-'));
 try{
  const p=spawnSync(process.execPath,[CLI,'--demo'],{cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.match(p.stdout,/FICTIONAL DEMONSTRATION/);
  assert.match(p.stdout,/OPERATOR_ACTIVITY_LOGGED_UNVERIFIED/);
  assert.match(p.stdout,/Verified tasks: 0/);
  assert.equal(existsSync(join(dir,'cbp23st.zip')),false);
  assert.equal(existsSync(join(dir,'demo.operator-human-review.json')),false);
  const h=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(h.status,0,h.stderr);
  assert.match(h.stdout,/no search/i);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10M CLI draft from quality is empty, local manual input yields no-clobber review',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10m-files-'));
 const qualityName='demo.operator-evidence-quality.json';
 const draftName='demo.operator-human-review.json';
 const reportName='demo.operator-human-review-report.json';
 try{
  writeFileSync(join(dir,qualityName),JSON.stringify(evidence()));
  const draft=spawnSync(process.execPath,[CLI,'--from-quality-file',qualityName,
   '--save-draft-file',draftName],{cwd:dir,encoding:'utf8'});
  assert.equal(draft.status,0,draft.stderr);
  const raw=JSON.parse(readFileSync(join(dir,draftName),'utf8'));
  assert.deepEqual(raw.reviews,[]);
  raw.reviews=fixture();
  writeFileSync(join(dir,draftName),JSON.stringify(raw));
  const reviewed=spawnSync(process.execPath,[CLI,'--input-file',draftName,
   '--save-report-file',reportName],{cwd:dir,encoding:'utf8'});
  assert.equal(reviewed.status,0,reviewed.stderr);
  const packet=JSON.parse(readFileSync(join(dir,reportName),'utf8'));
  assert.equal(packet.summary.operatorActivityLogged,4);
  assert.equal(packet.summary.factuallyVerifiedTasks,0);
  assert.equal(packet.sourceRequests,0);
  const second=spawnSync(process.execPath,[CLI,'--input-file',draftName,
   '--save-report-file',reportName],{cwd:dir,encoding:'utf8'});
  assert.notEqual(second.status,0);
  const repeat=spawnSync(process.execPath,[CLI,'--from-quality-file',qualityName,
   '--save-draft-file',draftName],{cwd:dir,encoding:'utf8'});
  assert.notEqual(repeat.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('10M CLI rejects traversal, unknown execution flags, oversized JSON and symlinks',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10m-invalid-'));
 const valid='valid.operator-human-review.json';
 try{
  writeFileSync(join(dir,valid),JSON.stringify(sample()));
  const cases=[
   [],['--demo','--demo'],
   ['--input-file','../'+valid],['--input-file','missing.operator-human-review.json'],
   ['--input-file',valid,'--save-draft-file','dup.operator-human-review.json'],
   ['--from-quality-file','cbp23st.zip'],
   ['--from-quality-file','../invalid.operator-evidence-quality.json'],
   ['--save-report-file','orphan.operator-human-review-report.json'],
   ['--demo','--save-report-file','../bad.operator-human-review-report.json'],
   ['--download','https://www.census.gov'],['--fetch','true'],['--execute','true'],
  ];
  for(const args of cases)
   assert.notEqual(spawnSync(process.execPath,[CLI,...args],
    {cwd:dir,encoding:'utf8'}).status,0,args.join(' '));
  const unsafe=sample();unsafe.productionReady=true;
  writeFileSync(join(dir,'fake.operator-human-review.json'),JSON.stringify(unsafe));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'fake.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'bad.operator-human-review.json'),'{broken');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'bad.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'large.operator-human-review.json'),'x'.repeat(262145));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'large.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
  try{symlinkSync(join(dir,valid),join(dir,'link.operator-human-review.json'));}
  catch{t.diagnostic('Symlink creation restricted');return;}
  assert.notEqual(spawnSync(process.execPath,[CLI,'--input-file',
   'link.operator-human-review.json'],{cwd:dir,encoding:'utf8'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
