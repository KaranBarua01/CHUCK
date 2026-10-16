import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync,unlinkSync}
 from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CBP23_FULL_STATE_FIELDS,CBP23_CANONICAL_URL,crc32}
 from '../shared/cbp23ZipOffline.js';
import {createOfflineCbp23AdmissionDrafts,assessOfflineSourceAdmission}
 from '../shared/offlineSourceAdmission.js';
import {makeSyntheticCbp23Request,inspectSyntheticCbp23Capture}
 from '../shared/simulatedCbp23Capture.js';
import {LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';
import {
 buildOfflineSimulatedCaptureLineage,
 renderOfflineSimulatedCaptureLineage,
 OFFLINE_CAPTURE_LINEAGE_MODE,OFFLINE_CAPTURE_LINEAGE_STATUS,
} from '../shared/offlineSimulatedCaptureLineage.js';

const ASOF='2026-10-14T14:00:00Z';
const CLI=fileURLToPath(new URL('../scripts/preview-simulated-capture-lineage.mjs',import.meta.url));
const qcew=readFileSync(
 new URL('../examples/synthetic.qcew-annual.csv',import.meta.url),'utf8');
const old=()=>qcew.replaceAll(',2025,A,',',2024,A,')
 .replace('51,5400,482000000,1716','50,5000,450000000,1600');
const originalQuality=()=>JSON.parse(readFileSync(
 new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
const FIELDS=CBP23_FULL_STATE_FIELDS;
const hash=b=>createHash('sha256').update(b).digest('hex');
function row({state='39',industry='336412',employment='5600',
  noise='G',est='45'}={}){
 const v=Array(FIELDS.length).fill('0');
 for(const [k,x] of Object.entries({
  FIPSTATE:state,NAICS:industry,LFO:'-',EMP_NF:noise,
  EMP:employment,QP1_NF:noise,QP1:'80000',
  AP_NF:noise,AP:'350000',EST:est,
 }))v[FIELDS.indexOf(k)]=x;
 return v.join(',');
}
function csv({employment='5600',extra=[]}={}){
 const rows=[
  row({employment}),
  row({state:'09',employment:'0',noise:'N',est:'10'}),
  row({industry:'333242',employment:'18000',est:'84'}),
  row({industry:'113///'}),
  ...Array.from({length:9},(_,i)=>row({
   state:String(11+i).padStart(2,'0'),industry:'336413',
  })),
  ...extra,
 ];
 return FIELDS.map(x=>x.toLowerCase()).join(',')+'\r\n'+
  rows.join('\r\n')+'\r\n';
}
function zip(data=csv()){
 const raw=Buffer.from(data),name=Buffer.from('cbp23st.txt','utf8');
 const checksum=(crc32(raw)^0xffffffff)>>>0;
 const local=Buffer.alloc(30+name.length);
 local.writeUInt32LE(0x04034b50,0);
 local.writeUInt16LE(20,4);
 local.writeUInt32LE(checksum,14);
 local.writeUInt32LE(raw.length,18);
 local.writeUInt32LE(raw.length,22);
 local.writeUInt16LE(name.length,26);name.copy(local,30);
 const central=Buffer.alloc(46+name.length);
 central.writeUInt32LE(0x02014b50,0);
 central.writeUInt16LE((3<<8)|20,4);
 central.writeUInt16LE(20,6);
 central.writeUInt32LE(checksum,16);
 central.writeUInt32LE(raw.length,20);
 central.writeUInt32LE(raw.length,24);
 central.writeUInt16LE(name.length,28);
 central.writeUInt32LE((0x81a4<<16)>>>0,38);
 name.copy(central,46);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);
 end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(central.length,12);
 end.writeUInt32LE(local.length+raw.length,16);
 return Buffer.concat([local,raw,central,end]);
}
function admissionInput(){
 const evidenceInput=originalQuality();
 const registryCandidates=evidenceInput.brief.cards.map(card=>({
  id:card.sourceId,organization:card.publisher,
  hostname:new URL(card.url).hostname,
  sourceClass:'industry_body',allowedMethods:['public_html'],
  seedUrl:card.url,method:'public_html',
 }));
 return {
  ...createOfflineCbp23AdmissionDrafts(),
  evidenceInput,registryCandidates,asOf:ASOF,
  cohortInput:{
   baseline:{bytes:Buffer.from(old()),dataset:'qcew_annual',
    referenceYear:2024,naicsVintage:'2022'},
   candidate:{bytes:Buffer.from(qcew),dataset:'qcew_annual',
    referenceYear:2025,naicsVintage:'2022'},
   naicsCodes:['336412','333242'],asOf:ASOF,
  },
 };
}
function captureFixture(bytes=zip()){
 const mid=Math.floor(bytes.length/2);
 return {
  request:makeSyntheticCbp23Request(),
  response:{
   finalUrl:CBP23_CANONICAL_URL,status:200,
   headers:{'content-type':'application/zip',
    'content-length':String(bytes.length),
    etag:'"untrusted-fixture-etag"'},
   chunks:[{atMs:3,bytes:bytes.subarray(0,mid)},
    {atMs:5,bytes:bytes.subarray(mid)}],
   completedAtMs:6,redirectCount:0,attemptCount:1,
  },
  asOf:ASOF,codes:['336412','333242'],states:[],
 };
}
const original=()=>({admissionInput:admissionInput(),captureFixture:captureFixture()});
const run=o=>buildOfflineSimulatedCaptureLineage(o??original());
function reported(admission,bytes){
 Object.assign(admission.cbpReceipt,{
  observationState:'operator_reported',
  observedFinalUrl:CBP23_CANONICAL_URL,
  observedAt:'2026-10-14T13:00:00Z',
  httpStatus:200,
  archiveByteCount:bytes.length,
  archiveSha256:hash(bytes),httpEtag:null,httpLastModified:null,
  supportingReferenceUrl:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
  notes:'Operator entered a fictional receipt which is untrusted and not proof of a Census publication.',
 });
 return admission;
}

test('11B: original simulated capture and original 10Y evidence yield one blocked lineage; no source promoted',async()=>{
 const packet=await run(),quality=assessOfflineSourceAdmission(admissionInput());
 assert.equal(packet.mode,OFFLINE_CAPTURE_LINEAGE_MODE);
 assert.equal(packet.status,OFFLINE_CAPTURE_LINEAGE_STATUS);
 assert.equal(packet.asOf,ASOF);
 assert.equal(packet.censusArchive.canonicalCandidateUrl,CBP23_CANONICAL_URL);
 assert.equal(packet.censusArchive.sourceId,'census_cbp_state_2023');
 assert.equal(packet.censusArchive.declaredReferenceYear,2023);
 assert.equal(packet.censusArchive.declaredNaicsVintage,'2017');
 assert.equal(packet.censusArchive.operator10IZipSha256,LOCAL_SHA256);
 assert.equal(packet.censusArchive.syntheticZipSha256,hash(zip()));
 assert.equal(packet.censusArchive.simulatedZipMatches10ILocalBytes,false);
 assert.equal(packet.censusArchive.suppressedSelectedRowCount,1);
 assert.equal(packet.qcewHistoricalData.dataset,'qcew_annual');
 assert.deepEqual(packet.qcewHistoricalData.referenceYears,[2024,2025]);
 assert.equal(packet.qcewHistoricalData.naicsVintage,'2022');
 assert.equal(packet.qcewHistoricalData.crossSurveyJoinAuthorized,false);
 assert.equal(packet.qcewHistoricalData.sharesDeclaredNaicsVintageWithCbp,false);
 assert.equal(packet.researchLedger.pendingRegistryCardCount,6);
 assert.equal(packet.researchLedger.reportedOriginalFamilies,5);
 assert.deepEqual(packet.researchLedger.pendingRegistrySourceIds,
  quality.registryLineage.map(x=>x.sourceId));
 assert.deepEqual(packet.researchLedger.inheritedHumanTaskIds,
  quality.humanFollowUp.map(x=>x.taskId));
 assert.equal(packet.researchLedger.censusArchiveRegistryCardsPromoted,0);
 assert.equal(packet.researchLedger.admittedEvidenceClaims,0);
 assert.equal(packet.researchLedger.verifiedIndependentPublisherFamilies,0);
 assert.equal(packet.operatorReceipt.state,'NOT_COLLECTED');
 assert.equal(packet.operatorReceipt.hashComparedToSimulation,'NOT_REPORTED');
 assert.equal(packet.operatorReceipt.sizeComparedToSimulation,'NOT_REPORTED');
 for(const k of [
  'sourceIdentityVerified','publisherBytesAuthenticated',
  'publisherReleaseAuthenticated','sourceRightsApproved',
  'verifiedIndependentSource','sourceAdmitted','dataPublicationEligible',
  'currentMarketGrowthEstablished','crossDatasetComparabilityVerified',
  'collectorEnabled','analystAutoRunAllowed','productionReady',
  'lynxConnectionEnabled','actualTransportProvenanceAuthenticated',
 ])assert.equal(packet[k],false,k);
 for(const k of [
  'collectedRealPublisherResponses','admittedEvidenceClaims',
  'networkRequests','d1Writes','cloudflareWrites','modelCalls',
 ])assert.equal(packet[k],0,k);
 assert.equal(packet.simulatedCaptureOnly,true);
 assert.equal(packet.lineageFingerprintSha256.length,64);
 assert.match(renderOfflineSimulatedCaptureLineage(packet),/SIMULATED, BLOCKED/);
 assert.match(renderOfflineSimulatedCaptureLineage(packet),/NOT ESTABLISHED/);
});

test('11B: stable fingerprint ignores registry card ordering but detects new original fixture bytes',async()=>{
 const input=original(),expected=await run(input);
 const reordered={...input,admissionInput:{...input.admissionInput,
  registryCandidates:[...input.admissionInput.registryCandidates].reverse()}};
 const other=await run(reordered);
 assert.equal(other.lineageFingerprintSha256,expected.lineageFingerprintSha256);
 const changed=zip(csv({employment:'5700'}));
 const revised=await run({...input,captureFixture:captureFixture(changed)});
 assert.notEqual(revised.lineageFingerprintSha256,expected.lineageFingerprintSha256);
 assert.notEqual(revised.censusArchive.syntheticZipSha256,expected.censusArchive.syntheticZipSha256);
 assert.equal(revised.sourceAdmitted,false);
 assert.ok(revised.blockers.includes(
  'simulated_zip_differs_from_prior_operator_copy_not_a_verified_revision'));
});

test('11B: an operator-entered receipt matching synthetic bytes is only a text comparison',async()=>{
 const bytes=zip(),input=original();
 input.admissionInput=reported(input.admissionInput,bytes);
 const p=await run(input);
 assert.equal(p.operatorReceipt.state,'OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED');
 assert.equal(p.operatorReceipt.hashComparedToSimulation,'SAME_UNVERIFIED_TEXT');
 assert.equal(p.operatorReceipt.sizeComparedToSimulation,'SAME_UNVERIFIED_NUMBER');
 assert.equal(p.operatorReceipt.authenticTransportReceiptEstablished,false);
 assert.equal(p.researchLedger.admittedEvidenceClaims,0);
 assert.equal(p.dataPublicationEligible,false);
 assert.equal(p.sourceRightsApproved,false);
 assert.ok(p.blockers.includes('operator_receipt_hash_agrees_with_synthetic_bytes_only'));
});

test('11B: operator claims conflicting with the actual synthetic bytes are flagged, never imported as evidence',async()=>{
 const bytes=zip(),input=original();
 input.admissionInput=reported(input.admissionInput,bytes);
 input.admissionInput.cbpReceipt.archiveSha256='0'.repeat(64);
 input.admissionInput.cbpReceipt.archiveByteCount=bytes.length+100;
 const p=await run(input);
 assert.equal(p.operatorReceipt.hashComparedToSimulation,'DIFFERENT_UNVERIFIED_TEXT');
 assert.equal(p.operatorReceipt.sizeComparedToSimulation,'DIFFERENT_UNVERIFIED_NUMBER');
 assert.ok(p.blockers.includes('operator_receipt_hash_disagrees_with_synthetic_bytes'));
 assert.ok(p.blockers.includes('operator_receipt_size_disagrees_with_synthetic_bytes'));
 assert.equal(p.sourceAdmitted,false);
 assert.equal(p.publisherBytesAuthenticated,false);
});

test('11B: original 10K demo cards are distinct from Census and no fake source root becomes publisher permission',async()=>{
 const packet=await run();
 assert.equal(packet.researchLedger.pendingRegistrySourceIds.includes('source_test_cbp'),true);
 assert.equal(packet.researchLedger.pendingRegistrySourceIds.includes('census_cbp_state_2023'),false);
 assert.equal(packet.researchLedger.censusArchiveRegistryCardsPromoted,0);
 assert.equal(packet.censusArchive.originalPublisherOriginVerified,false);
 assert.equal(packet.sourceReview.originalPublisherRightsVerified,false);
 assert.ok(packet.blockers.includes(
  'the_10y_registry_cards_are_operator_claims_not_linked_to_official_zip_custody'));
});

test('11B: refuses stale/asymmetric snapshots and accepts only original input, not reports',async()=>{
 const p=original();
 const altered=[
  {...p,captureFixture:{...p.captureFixture,asOf:'2026-10-15T14:00:00Z'}},
  {...p,admissionInput:{...p.admissionInput,asOf:'2026-10-15T14:00:00Z'}},
  {...p,extraApproval:true},
  {...p,captureFixture:{...p.captureFixture,
   sourceId:'census_cbp_state_2023',publisherVerified:true}},
  {...p,admissionInput:{...p.admissionInput,sourceApproved:true}},
  {...p,captureFixture:{...p.captureFixture,report:{approved:true}}},
 ];
 for(const item of altered)
  await assert.rejects(()=>run(item),TypeError);
 const trusted10Y=assessOfflineSourceAdmission(p.admissionInput);
 const trusted11A=await inspectSyntheticCbp23Capture({
  ...p.captureFixture,accessDraft:p.admissionInput.cbpAccessDraft});
 await assert.rejects(()=>run({admissionInput:trusted10Y,
  captureFixture:p.captureFixture}),TypeError);
 await assert.rejects(()=>run({admissionInput:p.admissionInput,
  captureFixture:trusted11A}),TypeError);
});

test('11B: exact 10J draft is shared, operator-reported rights never become clearance',async()=>{
 const p=original(),draft=p.admissionInput.cbpAccessDraft;
 for(const [name,entry] of Object.entries(draft.checks)){
  Object.assign(entry,{
   state:'operator_reported',checkedAt:'2026-10-14T13:00:00Z',
   referenceUrl:name==='official_archive_listing'?
    'https://www2.census.gov/programs-surveys/cbp/datasets/2023/':
    name==='robots_and_automation_policy'?
     'https://www2.census.gov/robots.txt':
     'https://www.census.gov/about/policies/citation.html',
   notes:'Fictional operator review is not independently checked and cannot authorize automated collection.',
  });
 }
 const result=await run(p);
 assert.equal(result.sourceReview.pendingManualCensusAccessChecks,0);
 assert.equal(result.sourceReview.operatorReportedCensusAccessChecks,7);
 assert.equal(result.sourceReview.originalPublisherRightsVerified,false);
 assert.equal(result.sourceReview.operatorOneShotNetworkAuthorizationGranted,false);
 assert.equal(result.sourceAdmitted,false);
 const bad=original();
 bad.admissionInput.cbpAccessDraft.requestMode='LIVE_NETWORK';
 await assert.rejects(()=>run(bad),TypeError);
});

test('11B: preserve 2023 Census / 2024-25 QCEW scope without invented crosswalk or missing-data zeros',async()=>{
 const p=original(),r=await run(p);
 assert.equal(r.censusArchive.declaredReferenceYear,2023);
 assert.equal(r.censusArchive.declaredNaicsVintage,'2017');
 assert.equal(r.qcewHistoricalData.naicsVintage,'2022');
 assert.equal(r.censusArchive.suppressedSelectedRowCount,1);
 assert.ok(r.blockers.includes('declared_naics_vintage_differs_and_no_crosswalk_is_verified'));
 const compatibleVintage=original();
 compatibleVintage.admissionInput.cohortInput.baseline.naicsVintage='2017';
 compatibleVintage.admissionInput.cohortInput.candidate.naicsVintage='2017';
 const same=await run(compatibleVintage);
 assert.equal(same.qcewHistoricalData.sharesDeclaredNaicsVintageWithCbp,true);
 assert.equal(same.qcewHistoricalData.crossSurveyJoinAuthorized,false);
 assert.ok(same.blockers.includes(
  'same_declared_naics_vintage_does_not_establish_survey_comparability'));
});

test('11B: wrong year/vintage/host, malicious claims and corrupt bytes are rejected by composed validators',async()=>{
 const input=original();
 const wrong=[
  {...input,captureFixture:{...input.captureFixture,
   request:{...input.captureFixture.request,
    url:'https://www2.census.gov.evil.example.org/fake.zip'}}},
  {...input,captureFixture:{...input.captureFixture,
   response:{...input.captureFixture.response,redirectCount:1}}},
  {...input,captureFixture:{...input.captureFixture,
   response:{...input.captureFixture.response,status:206}}},
  {...input,admissionInput:{...input.admissionInput,
   registryCandidates:input.admissionInput.registryCandidates.map((x,i)=>
    i===0?{...x,reviewStatus:'approved'}:x)}},
  {...input,admissionInput:{...input.admissionInput,
   cbpReview:{...input.admissionInput.cbpReview,verified:true}}},
  {...input,admissionInput:{...input.admissionInput,
   cohortInput:{...input.admissionInput.cohortInput,
    candidate:{...input.admissionInput.cohortInput.candidate,
     naicsVintage:'2017'}}}},
  {...input,captureFixture:{...input.captureFixture,
   response:{...input.captureFixture.response,
    chunks:[{atMs:2,bytes:Buffer.from('bad')}]}}},
 ];
 for(const changed of wrong)
  await assert.rejects(()=>run(changed),TypeError);
});

test('11B: renderer refuses a forged source/custody approval, fingerprint or summary',async()=>{
 const good=await run();
 for(const wrong of [
  {...good,status:'PUBLISHER_READY'},
  {...good,sourceAdmitted:true},
  {...good,dataPublicationEligible:true},
  {...good,lynxConnectionEnabled:true},
  {...good,networkRequests:1},
  {...good,censusArchive:{...good.censusArchive,originalPublisherOriginVerified:true}},
  {...good,operatorReceipt:{...good.operatorReceipt,authenticTransportReceiptEstablished:true}},
  {...good,qcewHistoricalData:{...good.qcewHistoricalData,crossSurveyJoinAuthorized:true}},
  {...good,researchLedger:{...good.researchLedger,admittedEvidenceClaims:1}},
  {...good,researchLedger:{...good.researchLedger,pendingRegistrySourceIds:['source_fake']}},
  {...good,sourceReview:{...good.sourceReview,
   operatorOneShotNetworkAuthorizationGranted:true}},
  {...good,lineageFingerprintSha256:'1'.repeat(64)},
 ]){
  assert.throws(()=>renderOfflineSimulatedCaptureLineage(wrong),TypeError);
 }
});

test('11B: local-only CLI recomputes original data; refuses URL, symlink, traversal and live options',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-bridge-11b-'));
 try{
  const originalInput=admissionInput();
  const {cohortInput,...unverifiedPacket}=originalInput;
  writeFileSync(join(dir,'demo.operator-source-admission.json'),
   JSON.stringify(unverifiedPacket));
  writeFileSync(join(dir,'before.qcew-annual.csv'),old());
  writeFileSync(join(dir,'after.qcew-annual.csv'),qcew);
  writeFileSync(join(dir,'fixture.synthetic-cbp23.zip'),zip());
  const args=[
   '--packet-file','demo.operator-source-admission.json',
   '--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv',
   '--synthetic-zip-file','fixture.synthetic-cbp23.zip',
   '--baseline-year','2024','--candidate-year','2025',
   '--vintage','2022','--qcew-codes','336412,333242',
   '--cbp-codes','336412,333242',
  ];
  const runCli=a=>spawnSync(process.execPath,[CLI,...a],{
   cwd:dir,encoding:'utf8'});
  const ok=runCli(args);
  assert.equal(ok.status,0,ok.stderr);
  assert.match(ok.stdout,/SIMULATED, BLOCKED/);
  assert.match(ok.stdout,/NOT ESTABLISHED/);
  for(const options of [
   [...args,'--live','true'],
   [...args,'--output','report.json'],
   [...args,'--packet-file','../outside.operator-source-admission.json'],
   [...args,'--synthetic-zip-file','https://evil.example.org/bad.synthetic-cbp23.zip'],
   [...args,'--synthetic-zip-file','cbp23st.zip'],
   [...args,'--candidate-file','before.qcew-annual.csv'],
   [...args,'--vintage','2018'],
   [...args,'--cbp-states','00'],
  ]){
   const err=runCli(options);
   assert.notEqual(err.status,0,options.join(' '));
  }
  writeFileSync(join(dir,'forged.operator-source-admission.json'),
   JSON.stringify({...unverifiedPacket,sourceApproved:true}));
  const forged=runCli(['--packet-file',
   'forged.operator-source-admission.json',...args.slice(2)]);
  assert.notEqual(forged.status,0);
  // No mutable local path may be followed through a symbolic link.
  writeFileSync(join(dir,'other.synthetic-cbp23.zip'),zip());
  unlinkSync(join(dir,'fixture.synthetic-cbp23.zip'));
  try{symlinkSync('other.synthetic-cbp23.zip',
   join(dir,'fixture.synthetic-cbp23.zip'));}
  catch(e){
   if(process.platform==='win32'&&
    ['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Symlinks denied on Windows; Linux CI verifies');return;
   }
   throw e;
  }
  assert.notEqual(runCli(args).status,0);
 }finally{rmSync(dir,{force:true,recursive:true});}
});

test('11B: bridge and CLI cannot dispatch HTTP, use D1, invoke a model or alter LYNX',()=>{
 for(const file of [
  '../shared/offlineSimulatedCaptureLineage.js',
  '../scripts/preview-simulated-capture-lineage.mjs',
 ]){
  const text=readFileSync(new URL(file,import.meta.url),'utf8');
  assert.doesNotMatch(text,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(text,/\blocalStorage\b|\bsessionStorage\b/);
  assert.doesNotMatch(text,/new\s+Request\s*\(/);
 }
});
