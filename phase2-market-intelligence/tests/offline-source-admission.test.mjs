import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {
 SOURCE_ADMISSION_MODE,SOURCE_ADMISSION_STATUS,SOURCE_ADMISSION_MAX_CARDS,
 createOfflineCbp23AdmissionDrafts,assessOfflineSourceAdmission,
 renderOfflineSourceAdmission,
} from '../shared/offlineSourceAdmission.js';
import {CENSUS_ZIP,LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';

const ASOF='2026-10-14T14:00:00Z';
const CLI=fileURLToPath(new URL('../scripts/assess-source-admission.mjs',import.meta.url));
const source=readFileSync(
 new URL('../examples/synthetic.qcew-annual.csv',import.meta.url),'utf8');
const inputQuality=()=>JSON.parse(readFileSync(
 new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
const before=()=>source.replaceAll(',2025,A,',',2024,A,')
 .replace('51,5400,482000000,1716','50,5000,450000000,1600');
const registry=quality=>quality.brief.cards.map(card=>({
 id:card.sourceId,organization:card.publisher,
 hostname:new URL(card.url).hostname,sourceClass:'industry_body',
 allowedMethods:['public_html'],seedUrl:card.url,method:'public_html',
}));
const review=(quality=inputQuality())=>{
 assert.equal(quality.brief.asOf,ASOF);
 return {...createOfflineCbp23AdmissionDrafts(),evidenceInput:quality,
  registryCandidates:registry(quality),asOf:ASOF};
};
const cohort=(older=before(),newer=source)=>({
 baseline:{bytes:Buffer.from(older),dataset:'qcew_annual',
  referenceYear:2024,naicsVintage:'2022'},
 candidate:{bytes:Buffer.from(newer),dataset:'qcew_annual',
  referenceYear:2025,naicsVintage:'2022'},
 naicsCodes:['336412','333242'],asOf:ASOF,
});
const full=(packet=review(),a=cohort())=>({...packet,cohortInput:a});
const check=(p=full())=>assessOfflineSourceAdmission(p);

test('10Y recomputes registry, 10J and 10K/L/W/X, preserving all no-trust boundaries',()=>{
 const p=check();
 assert.equal(p.mode,SOURCE_ADMISSION_MODE);
 assert.equal(p.status,SOURCE_ADMISSION_STATUS);
 assert.equal(p.asOf,ASOF);
 assert.equal(p.summary.cards,6);
 assert.equal(p.summary.pendingRegistryDrafts,6);
 assert.equal(p.summary.declaredRootFamilies,5);
 assert.equal(p.summary.repeatedReportedRootFamilies,1);
 assert.equal(p.summary.cbpManualChecksReported,0);
 assert.equal(p.summary.cbpManualChecksPending,7);
 assert.equal(p.summary.cbpHostChecksPending,7);
 assert.ok(p.summary.manualResearchTasks>0);
 assert.equal(p.summary.historicalOperatorConflicts,1);
 assert.equal(p.summary.admittedEvidenceClaims,0);
 assert.equal(p.cbpReleaseLineage.canonicalArchiveUrl,CENSUS_ZIP);
 assert.equal(p.cbpReleaseLineage.historicallyAcceptedOperatorLocalSha256,LOCAL_SHA256);
 assert.equal(p.cbpReleaseLineage.reportedReceiptStatus,'NOT_COLLECTED');
 assert.equal(p.researchLineage.verifiedMarketSignals,0);
 assert.equal(p.researchLineage.verifiedContradictions,0);
 assert.equal(p.registryLineage.every(x=>
  x.sourceReviewStatus==='PENDING_OPERATOR_REVIEW'&&
  x.publisherOwnershipAuthenticated===false&&
  x.sourceUrlCollectionAuthorized===false),true);
 for(const key of [
  'registrySourceEnabled','publisherIdentityAuthenticated',
  'cbpArchiveAuthenticated','cbpReleaseVersionAuthenticated',
  'cbpBulkAccessAllowed','operatorLocalDataAuthenticated',
  'independentSourcesVerified','trustedSourceApproval',
  'verifiedMarketContradiction','marketDirectionEstablished',
  'publicationEligible','sourceCollectionEnabled','analystAutoRunAllowed',
  'productionReady','lynxConnectionEnabled',
 ])assert.equal(p[key],false,key);
 for(const key of [
  'admittedEvidenceClaims','manuallyPromotedSourceRecords',
  'automatedPublisherRequests','networkRequests','cloudflareWrites',
  'd1Writes','modelCalls',
 ])assert.equal(p[key],0,key);
 assert.match(renderOfflineSourceAdmission(p),/BLOCKED/);
 assert.match(renderOfflineSourceAdmission(p),/NOT ESTABLISHED/);
});

test('source registry drafts must match exactly the original 10K publisher, domain, URL and method',()=>{
 const base=full();
 for(const candidate of [
  {...base,registryCandidates:base.registryCandidates.slice(1)},
  {...base,registryCandidates:[
   base.registryCandidates[0],base.registryCandidates[0],
   ...base.registryCandidates.slice(2)]},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,reviewStatus:'approved'}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,hostname:'other.example.org'}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,organization:'Different operator organization'}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,seedUrl:'https://council.example.org/reports/other'}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,allowedMethods:['rss']}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,sourceClass:'all_sources_approved'}:s)},
  {...base,registryCandidates:base.registryCandidates.map((s,i)=>i===0?
   {...s,id:'source_privileged'}:s)},
 ]){
  assert.throws(()=>check(candidate),TypeError);
 }
 // Reordering registry metadata cannot change deterministic matched lineage.
 const reversed=check({...base,registryCandidates:[...base.registryCandidates].reverse()});
 assert.deepEqual(reversed.registryLineage,check(base).registryLineage);
});

test('source grouping collapses reprints and never authenticates different publisher labels',()=>{
 const p=check();
 const reprint=p.reportedOriginalFamilies.find(x=>x.repeatedOperatorRoot);
 assert.ok(reprint);
 assert.equal(reprint.noteCount,2);
 assert.deepEqual(reprint.sourceIds,['source_test_council','source_test_mirror']);
 assert.equal(reprint.declaredHosts.length,2);
 assert.equal(reprint.provenIndependentOriginals,0);
 assert.equal(reprint.samePublisherDocumentAuthenticated,false);
 assert.ok(p.blockers.includes(
  'operator_declared_document_roots_cannot_prove_independent_origins'));
});

test('even every operator-reported Census checkpoint and identical hash strings grant NO source permission',()=>{
 const p=review();
 for(const [id,row] of Object.entries(p.cbpReview.checks)){
  Object.assign(row,{
   state:'operator_reported',checkedAt:'2026-10-14T13:00:00Z',
   referenceUrl:id==='archive_listing'?
    'https://www2.census.gov/programs-surveys/cbp/datasets/2023/':
    'https://www.census.gov/about/policies/citation.html',
   notes:'Synthetic operator statement cannot independently verify an original Census file or its release.',
  });
 }
 p.cbpReview.operatorClaimedOfficialSha256=LOCAL_SHA256;
 for(const [id,row] of Object.entries(p.cbpAccessDraft.checks)){
  Object.assign(row,{
   state:'operator_reported',checkedAt:'2026-10-14T13:00:00Z',
   referenceUrl:id==='official_archive_listing'?
    'https://www2.census.gov/programs-surveys/cbp/datasets/2023/':
    id==='robots_and_automation_policy'?
     'https://www2.census.gov/robots.txt':
     'https://www.census.gov/about/policies/citation.html',
   notes:'Synthetic operator checkpoint is not permission, source custody, rights or a signed release receipt.',
  });
 }
 Object.assign(p.cbpReceipt,{
  observationState:'operator_reported',
  observedFinalUrl:CENSUS_ZIP,observedAt:'2026-10-14T12:00:00Z',
  httpStatus:200,archiveByteCount:11500000,archiveSha256:LOCAL_SHA256,
  supportingReferenceUrl:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
  notes:'Operator reported an apparent Census file; actual TLS and original publisher bytes not independently inspected.',
 });
 const result=check(full(p));
 assert.equal(result.summary.cbpManualChecksReported,7);
 assert.equal(result.summary.cbpManualChecksPending,0);
 assert.equal(result.summary.cbpHostChecksReported,7);
 assert.equal(result.summary.cbpHostChecksPending,0);
 assert.equal(result.cbpReleaseLineage.claimedChecksumComparison,
  'OPERATOR_REPORTED_BYTES_HASH_MATCH_LOCAL_10I');
 assert.equal(result.cbpArchiveAuthenticated,false);
 assert.equal(result.sourceCollectionEnabled,false);
 assert.equal(result.admittedEvidenceClaims,0);
 assert.ok(result.blockers.includes(
  'operator_entered_checksum_match_is_not_publisher_authentication'));
 p.cbpReceipt.archiveSha256='0'.repeat(64);
 const mismatch=check(full(p));
 assert.ok(mismatch.blockers.includes(
  'operator_receipt_hash_differs_from_accepted_local_bytes'));
 assert.equal(mismatch.cbpReleaseLineage.sourceAdmitted,false);
});

test('tampered Census source URL, invented approval fields and impossible release states fail closed',()=>{
 const p=full();
 for(const altered of [
  {...p,cbpReview:{...p.cbpReview,
   sourceZipUrl:'https://evil.example.org/cbp23st.zip'}},
  {...p,cbpReview:{...p.cbpReview,archiveBytesAuthenticated:true}},
  {...p,cbpReceipt:{...p.cbpReceipt,
   observationState:'publisher_verified'}},
  {...p,cbpReceipt:{...p.cbpReceipt,archiveSha256:LOCAL_SHA256}},
  {...p,cbpAccessDraft:{...p.cbpAccessDraft,
   requestMode:'EXECUTE_NETWORK'}},
  {...p,cbpAccessDraft:{...p.cbpAccessDraft,
   checks:{...p.cbpAccessDraft.checks,
    official_archive_listing:{state:'approved',referenceUrl:null,
     notes:null,checkedAt:null}}}},
  {...p,asOf:'2026-10-15T14:00:00Z'},
  {...p,independentVerification:true},
 ]){
  assert.throws(()=>check(altered),TypeError);
 }
});

test('10K suppressed values and 10W cross-vintage failures cannot turn into approved numbers',()=>{
 const p=full();
 const quality=structuredClone(p.evidenceInput);
 quality.annotations[3].valueStatus='suppressed';
 quality.annotations[3].value='0';
 assert.throws(()=>check({...p,evidenceInput:quality}),TypeError);
 assert.throws(()=>check({...p,cohortInput:{
  ...p.cohortInput,candidate:{...p.cohortInput.candidate,naicsVintage:'2017'},
 }}),TypeError);
 assert.throws(()=>check({...p,cohortInput:{
  ...p.cohortInput,candidate:{...p.cohortInput.candidate,dataset:'cbp_state_2023'},
 }}),TypeError);
 // Even accepted same-vintage annual data remain operator-local.
 const r=check();
 assert.equal(r.qcewLocalLineage.publisherCaptureAuthenticated,false);
 assert.equal(r.qcewLocalLineage.methodologyAndVintageIndependentlyAligned,false);
 assert.equal(r.cbpReleaseLineage.referenceYear,2023);
 assert.deepEqual(r.qcewLocalLineage.referenceYears,[2024,2025]);
 assert.ok(r.blockers.includes('cross_survey_cbp_qcew_join_not_approved_or_methodologically_verified'));
});

test('historical diagnostic lineage and bounded inherited manual tasks stay unexecutable',()=>{
 const r=check();
 assert.equal(r.researchLineage.historicalDisagreementMode,
  'chmi-offline-historical-disagreements-v1');
 assert.equal(r.researchLineage.sourceGapMode,
  'chmi-offline-evidence-gap-queue-v1');
 assert.ok(r.summary.historicalDiagnosticFlags>=1);
 assert.ok(r.humanFollowUp.length>0);
 assert.ok(r.humanFollowUp.every(x=>x.status==='PENDING_HUMAN_RESEARCH'));
 assert.equal(r.networkRequests,0);
 assert.equal(r.verifiedMarketContradiction,false);
});

test('source-admission Markdown rejects forged publication, approval, or document custody flags',()=>{
 const p=check();
 for(const candidate of [
  {...p,status:'READY_FOR_COLLECTION'},
  {...p,publicationEligible:true},
  {...p,sourceCollectionEnabled:true},
  {...p,modelCalls:1},
  {...p,admittedEvidenceClaims:1},
  {...p,cbpReleaseLineage:{...p.cbpReleaseLineage,sourceAdmitted:true}},
  {...p,registryLineage:[
   {...p.registryLineage[0],publisherOwnershipAuthenticated:true},
   ...p.registryLineage.slice(1)]},
  {...p,qcewLocalLineage:{...p.qcewLocalLineage,
   publisherCaptureAuthenticated:true}},
  {...p,researchLineage:{...p.researchLineage,
   verifiedMarketSignals:1}},
  {...p,registryLineage:Array(SOURCE_ADMISSION_MAX_CARDS+1).fill(p.registryLineage[0])},
 ]){
  assert.throws(()=>renderOfflineSourceAdmission(candidate),TypeError);
 }
});

test('CLI reads only named local files, has no internet or database path and produces blocked report',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-admission-10Y-'));
 try{
  const sample=review();
  writeFileSync(join(dir,'demo.operator-source-admission.json'),JSON.stringify(sample));
  writeFileSync(join(dir,'before.qcew-annual.csv'),before());
  writeFileSync(join(dir,'after.qcew-annual.csv'),source);
  const flags=['--packet-file','demo.operator-source-admission.json',
   '--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv',
   '--baseline-year','2024','--candidate-year','2025',
   '--vintage','2022','--codes','336412,333242'];
  const pass=spawnSync(process.execPath,[CLI,...flags],{cwd:dir,encoding:'utf8'});
  assert.equal(pass.status,0,pass.stderr);
  assert.match(pass.stdout,/Offline Source Admission/);
  assert.match(pass.stdout,/NOT ESTABLISHED/);
  assert.match(pass.stdout,/Admitted evidence claims:\*\* ZERO/);
  for(const args of [
   [...flags,'--live','true'],
   [...flags,'--packet-file','../archive.operator-source-admission.json'],
   [...flags,'--packet-file','https://example.org/demo.operator-source-admission.json'],
   [...flags,'--candidate-file','before.qcew-annual.csv'],
   [...flags,'--vintage','2025'],
   [...flags,'--baseline-year','2020'],
   [...flags,'--codes','3364*2'],
  ]){
   const bad=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(bad.status,0,args.join(' '));
  }
  const forged={...sample,sourceCollectionEnabled:true};
  writeFileSync(join(dir,'forged.operator-source-admission.json'),JSON.stringify(forged));
  const forgedRun=spawnSync(process.execPath,[CLI,'--packet-file',
   'forged.operator-source-admission.json',...flags.slice(2)],{cwd:dir,encoding:'utf8'});
  assert.notEqual(forgedRun.status,0);
  try{symlinkSync(join(dir,'before.qcew-annual.csv'),
   join(dir,'linked.qcew-annual.csv'));}
  catch(error){
   if(process.platform==='win32'&&['EPERM','EACCES','ENOTSUP'].includes(error?.code)){
    t.diagnostic('Windows symlink restricted; Linux CI covers it');return;
   }throw error;
  }
  const linked=spawnSync(process.execPath,[CLI,...flags.slice(0,3),
   'linked.qcew-annual.csv',...flags.slice(4)],{cwd:dir,encoding:'utf8'});
  assert.notEqual(linked.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('BUILD 10Y source files cannot call external publishers, remote DB or model services',()=>{
 for(const path of [
  '../shared/offlineSourceAdmission.js',
  '../scripts/assess-source-admission.mjs',
 ]){
  const content=readFileSync(new URL(path,import.meta.url),'utf8');
  assert.doesNotMatch(content,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(content,/\blocalStorage\b|\bsessionStorage\b/);
 }
});
