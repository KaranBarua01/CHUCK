import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync,symlinkSync,unlinkSync}
 from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CBP23_FULL_STATE_FIELDS,CBP23_CANONICAL_URL,crc32}
 from '../shared/cbp23ZipOffline.js';
import {createOfflineCbp23AdmissionDrafts}
 from '../shared/offlineSourceAdmission.js';
import {makeSyntheticCbp23Request}
 from '../shared/simulatedCbp23Capture.js';
import {LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';
import {
 compareOfflineSyntheticArchiveRevisions,
 renderOfflineSyntheticArchiveRevisionComparison,
 LOCAL_ARCHIVE_COMPARISON_MODE,LOCAL_ARCHIVE_COMPARISON_STATUS,
 LOCAL_ARCHIVE_CLASSES,
} from '../shared/offlineSyntheticArchiveRevisionComparison.js';
const ASOF='2026-10-14T14:00:00Z';
const FIELDS=CBP23_FULL_STATE_FIELDS;
const CLI=fileURLToPath(new URL('../scripts/compare-synthetic-cbp-revisions.mjs',import.meta.url));
const qcew=readFileSync(
 new URL('../examples/synthetic.qcew-annual.csv',import.meta.url),'utf8');
const old=()=>qcew.replaceAll(',2025,A,',',2024,A,')
 .replace('51,5400,482000000,1716','50,5000,450000000,1600');
const evidence=()=>JSON.parse(readFileSync(
 new URL('../examples/synthetic.evidence-quality.json',import.meta.url),'utf8'));
function row({state='39',industry='336412',employment='5600',
 noise='G',est='45'}={}){
 const v=Array(FIELDS.length).fill('0');
 for(const [k,x] of Object.entries({
  FIPSTATE:state,NAICS:industry,LFO:'-',
  EMP_NF:noise,EMP:employment,QP1_NF:noise,QP1:'80000',
  AP_NF:noise,AP:'350000',EST:est,
 }))v[FIELDS.indexOf(k)]=x;
 return v.join(',');
}
function csv(employment='5600'){
 return FIELDS.map(x=>x.toLowerCase()).join(',')+'\r\n'+[
  row({employment}),
  row({state:'09',employment:'0',noise:'N',est:'10'}),
  row({industry:'333242',employment:'18000',est:'84'}),
  row({industry:'113///'}),
  ...Array.from({length:9},(_,i)=>row({
   state:String(11+i).padStart(2,'0'),industry:'336413',
  })),
 ].join('\r\n')+'\r\n';
}
function zip(content=csv()){
 const raw=Buffer.from(content),name=Buffer.from('cbp23st.txt');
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
 central.writeUInt16LE((name.length),28);
 central.writeUInt32LE((0x81a4<<16)>>>0,38);
 name.copy(central,46);
 const end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);
 end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);
 end.writeUInt32LE(central.length,12);
 end.writeUInt32LE(local.length+raw.length,16);
 return Buffer.concat([local,raw,central,end]);
}
function wrapperOnlyDifferent(){
 const bytes=Buffer.from(zip());
 const cd=bytes.readUInt32LE(bytes.length-6);
 // DOS modification time is packaging metadata; ZIP parser enforces
 // CRC / the ORIGINAL decompressed CSV separately. Not Census revision.
 bytes.writeUInt16LE(2,10);
 bytes.writeUInt16LE(2,cd+12);
 return bytes;
}
function admission(){
 const evidenceInput=evidence();
 const registryCandidates=evidenceInput.brief.cards.map(card=>({
  id:card.sourceId,organization:card.publisher,
  hostname:new URL(card.url).hostname,
  sourceClass:'industry_body',allowedMethods:['public_html'],
  seedUrl:card.url,method:'public_html',
 }));
 return {
  ...createOfflineCbp23AdmissionDrafts(),
  asOf:ASOF,evidenceInput,registryCandidates,
  cohortInput:{
   baseline:{bytes:Buffer.from(old()),dataset:'qcew_annual',
    referenceYear:2024,naicsVintage:'2022'},
   candidate:{bytes:Buffer.from(qcew),dataset:'qcew_annual',
    referenceYear:2025,naicsVintage:'2022'},
   naicsCodes:['336412','333242'],asOf:ASOF,
  },
 };
}
function capture(bytes=zip()){
 const mid=Math.floor(bytes.length/2);
 return {
  request:makeSyntheticCbp23Request(),
  response:{
   finalUrl:CBP23_CANONICAL_URL,status:200,
   headers:{'content-type':'application/zip',
    'content-length':String(bytes.length)},
   chunks:[{atMs:3,bytes:bytes.subarray(0,mid)},
    {atMs:6,bytes:bytes.subarray(mid)}],
   completedAtMs:7,redirectCount:0,attemptCount:1,
  },
  asOf:ASOF,codes:['336412','333242'],states:[],
 };
}
const pair=(first=zip(),second=zip())=>({
 baseline:{admissionInput:admission(),captureFixture:capture(first)},
 candidate:{admissionInput:admission(),captureFixture:capture(second)},
});
const run=i=>compareOfflineSyntheticArchiveRevisions(i??pair());
function packetInput(){
 const a=admission();
 const {cohortInput,...rest}=a;
 return rest;
}
test('11C: two distinct fake injections of identical ZIP bytes collapse to one local fingerprint only',async()=>{
 const r=await run();
 assert.equal(r.mode,LOCAL_ARCHIVE_COMPARISON_MODE);
 assert.equal(r.status,LOCAL_ARCHIVE_COMPARISON_STATUS);
 assert.equal(r.comparison.classification,LOCAL_ARCHIVE_CLASSES.SAME);
 assert.equal(r.comparison.manualReviewCode,
  'ORIGIN_AND_RIGHTS_REVIEW_STILL_REQUIRED');
 assert.equal(r.comparison.exactLocalDuplicate,true);
 assert.equal(r.comparison.localRepetitionCollapsedToOneFingerprint,true);
 assert.equal(r.comparison.zipPackagingDifferent,false);
 assert.equal(r.comparison.csvContentDifferent,false);
 assert.deepEqual(r.scope.qcewYears,[2024,2025]);
 assert.equal(r.scope.qcewVintage,'2022');
 assert.equal(r.source.referenceYear,2023);
 assert.equal(r.source.naicsVintage,'2017');
 assert.equal(r.captures[0].injectedZipSha256,
  r.captures[1].injectedZipSha256);
 assert.equal(r.captures[0].untrusted11BLineageFingerprint,
  r.captures[1].untrusted11BLineageFingerprint);
 assert.equal(r.research.reportedOriginalFamilies,5);
 assert.equal(r.research.pendingOperatorRegistryCards,6);
 assert.ok(r.research.inheritedHumanTaskIds.length>0);
 assert.equal(r.comparison.numberOfAuthenticatedIndependentPublisherSources,0);
 assert.equal(r.comparison.originalPublicationRevisionEstablished,false);
 assert.equal(r.comparison.newerOfficialEditionEstablished,false);
 assert.equal(r.comparison.versionOrderingVerified,false);
 assert.ok(Object.isFrozen(r));
 for(const key of [
  'publisherIdentityVerified','originalPublisherBytesAuthenticated',
  'publisherReleaseRevisionVerified','sourceRightsApproved',
  'independentSourceCorroborationEstablished','realCaptureOccurred',
  'historicalDataAdmitted','sourceCollectionEnabled',
  'marketGrowthEstablished','marketThesisEstablished',
  'crossSurveyJoinAuthorized','publicationEligible',
  'analystAutoRunAllowed','lynxIntegrationEnabled','productionReady',
 ])assert.equal(r[key],false,key);
 for(const key of ['verifiedRevisionCount','approvedSources',
  'admittedEvidenceClaims','networkRequests','d1Writes',
  'cloudflareWrites','modelCalls'])assert.equal(r[key],0,key);
 assert.equal(r.simulatedInputsOnly,true);
 assert.match(renderOfflineSyntheticArchiveRevisionComparison(r),
  /NOT PUBLISHER AUTHENTICATED/);
});
test('11C: different ZIP metadata but identical full CSV triggers a packaging-only human check',async()=>{
 const r=await run(pair(zip(),wrapperOnlyDifferent()));
 assert.equal(r.comparison.classification,LOCAL_ARCHIVE_CLASSES.WRAPPER);
 assert.equal(r.comparison.manualReviewCode,
  'REVIEW_LOCAL_ZIP_PACKAGING_VARIATION');
 assert.equal(r.comparison.exactLocalDuplicate,false);
 assert.equal(r.comparison.csvContentDifferent,false);
 assert.equal(r.comparison.zipPackagingDifferent,true);
 assert.notEqual(r.captures[0].injectedZipSha256,
  r.captures[1].injectedZipSha256);
 assert.equal(r.captures[0].injectedFullCsvSha256,
  r.captures[1].injectedFullCsvSha256);
 assert.ok(r.humanReviewTasks.includes(
  'CHECK_PACKAGING_METADATA_BEFORE_ASSERTING_PUBLISHER_REVISION'));
 assert.equal(r.comparison.originalPublicationRevisionEstablished,false);
});
test('11C: changed but valid fictional CSV creates possible content-difference review, not revision proof',async()=>{
 const changed=zip(csv('5700'));
 const r=await run(pair(zip(),changed));
 assert.equal(r.comparison.classification,LOCAL_ARCHIVE_CLASSES.DATA);
 assert.equal(r.comparison.manualReviewCode,
  'INVESTIGATE_UNVERIFIED_CSV_CONTENT_DIFFERENCE');
 assert.equal(r.comparison.csvContentDifferent,true);
 assert.equal(r.comparison.zipPackagingDifferent,true);
 assert.ok(r.humanReviewTasks.includes(
  'CHECK_PUBLISHER_ERRATA_AND_MATCHING_YEAR_SOURCE_RELEASES'));
 assert.equal(r.comparison.originalPublicationRevisionEstablished,false);
 assert.equal(r.comparison.numberOfAuthenticatedIndependentPublisherSources,0);
 assert.equal(r.marketGrowthEstablished,false);
 assert.equal(r.verifiedRevisionCount,0);
 assert.equal(r.sourceRightsApproved,false);
});
test('11C: scope digest and classification are deterministic under harmless candidate registry/filter reordering',async()=>{
 const x=pair();
 const first=await run(x);
 x.candidate.admissionInput.registryCandidates.reverse();
 x.candidate.captureFixture.codes.reverse();
 const second=await run(x);
 assert.equal(first.comparison.classification,second.comparison.classification);
 assert.equal(first.researchScopeSha256,second.researchScopeSha256);
 assert.equal(first.comparisonFingerprintSha256,
  second.comparisonFingerprintSha256);
 assert.equal(first.sourceRightsApproved,false);
});
test('11C: different synthetic frame scheduling is not evidence of independent publisher captures',async()=>{
 const x=pair();
 x.candidate.captureFixture.response.chunks[0].atMs=2;
 x.candidate.captureFixture.response.chunks[1].atMs=4;
 x.candidate.captureFixture.response.completedAtMs=6;
 const r=await run(x);
 assert.equal(r.comparison.classification,LOCAL_ARCHIVE_CLASSES.SAME);
 assert.equal(r.captures[0].separateIndependentCaptureAuthenticated,false);
 assert.equal(r.captures[1].separateIndependentCaptureAuthenticated,false);
 assert.equal(r.independentSourceCorroborationEstablished,false);
});
test('11C: different research evidence, candidate source methods, capture scopes, or QCEW hashes fail',async()=>{
 const cases=[];
 {
  const x=pair();x.candidate.admissionInput.evidenceInput.brief.research.question=
   'Different fictional research question for another market';cases.push(x);
 }
 {
  const x=pair();x.candidate.admissionInput.cohortInput.candidate.bytes=
   Buffer.from(qcew.replace('5400','5401'));cases.push(x);
 }
 {
  const x=pair();x.candidate.captureFixture.codes=['336412'];cases.push(x);
 }
 {
  const x=pair();x.candidate.captureFixture.states=['09'];cases.push(x);
 }
 {
  const x=pair();x.candidate.admissionInput.registryCandidates[0].method='rss';cases.push(x);
 }
 for(const x of cases)
  await assert.rejects(()=>run(x),TypeError);
});
test('11C: stale or incompatible UTC snapshots cannot masquerade as archive revision chronology',async()=>{
 const a=pair();a.candidate.captureFixture.asOf='2026-10-15T14:00:00Z';
 await assert.rejects(()=>run(a),TypeError);
 const b=pair();b.candidate.admissionInput.asOf='2026-10-15T14:00:00Z';
 await assert.rejects(()=>run(b),TypeError);
 const c=pair();c.candidate.admissionInput.cohortInput.asOf='2026-10-15T14:00:00Z';
 await assert.rejects(()=>run(c),TypeError);
});
test('11C: mismatched hardcoded Census URL, fake permission, altered NAICS year and untrusted report inputs rejected',async()=>{
 const x=pair();
 const cases=[
  {...x,approved:true},
  {...x,candidate:{...x.candidate,sourceId:'bad'}},
  {...x,candidate:{...x.candidate,captureFixture:{
   ...x.candidate.captureFixture,
   request:{...x.candidate.captureFixture.request,
    url:CBP23_CANONICAL_URL+'?cache=1'}}}},
  {...x,candidate:{...x.candidate,captureFixture:{
   ...x.candidate.captureFixture,
   response:{...x.candidate.captureFixture.response,redirectCount:1}}}},
  {...x,candidate:{...x.candidate,admissionInput:{
   ...x.candidate.admissionInput,sourceApproved:true}}},
  {...x,candidate:{...x.candidate,admissionInput:{
   ...x.candidate.admissionInput,cohortInput:{
    ...x.candidate.admissionInput.cohortInput,
    candidate:{...x.candidate.admissionInput.cohortInput.candidate,
     naicsVintage:'2017'}}}}},
 ];
 for(const value of cases)
  await assert.rejects(()=>run(value),TypeError);
 const report=await run();
 await assert.rejects(()=>run({
  baseline:report,candidate:x.candidate,
 }),TypeError);
});
test('11C: publisher rights and even claimed operator-issued receipts never grant a revision or source approval',async()=>{
 const x=pair();
 for(const id of Object.keys(x.candidate.admissionInput.cbpAccessDraft.checks)){
  const obj=x.candidate.admissionInput.cbpAccessDraft.checks[id];
  obj.state='operator_reported';
  obj.checkedAt='2026-10-14T12:00:00Z';
  obj.referenceUrl=id==='robots_and_automation_policy'?
   'https://www2.census.gov/robots.txt':
   'https://www.census.gov/about/policies/citation.html';
  obj.notes='Unverified operator documentation does not establish publisher access rights.';
 }
 // Two different access forms cannot be compared as one identical
 // original research/release context, even if neither grants rights.
 await assert.rejects(()=>run(x),TypeError);
 const y=pair();
 const bytes=zip();
 for(const target of [y.baseline,y.candidate]){
  Object.assign(target.admissionInput.cbpReceipt,{
   observationState:'operator_reported',
   observedFinalUrl:CBP23_CANONICAL_URL,
   observedAt:'2026-10-14T13:00:00Z',
   httpStatus:200,archiveByteCount:bytes.length,
   archiveSha256:'0'.repeat(64),httpEtag:null,httpLastModified:null,
   supportingReferenceUrl:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
   notes:'Operator-reported fictitious release receipt; no trusted Census origin.',
  });
 }
 const r=await run(y);
 assert.equal(r.comparison.classification,LOCAL_ARCHIVE_CLASSES.SAME);
 assert.equal(r.publisherIdentityVerified,false);
 assert.equal(r.verifiedRevisionCount,0);
 assert.equal(r.approvedSources,0);
});
test('11C: corrupted ZIP and identical-ZIP impossible metadata mismatches are refused',async()=>{
 const x=pair(),bytes=Buffer.from(zip());
 bytes[bytes.indexOf(Buffer.from('336412'))+1]^=1;
 x.candidate.captureFixture=capture(bytes);
 await assert.rejects(()=>run(x),TypeError);
 const z=pair();
 z.candidate.captureFixture.response.headers['content-length']='2';
 await assert.rejects(()=>run(z),TypeError);
});
test('11C: renderer blocks forged nested trust, collection, research, or lineage hash',async()=>{
 const r=await run();
 for(const fake of [
  {...r,status:'PUBLISHER_VERIFIED'},
  {...r,publisherBytesAuthenticated:true},
  {...r,sourceCollectionEnabled:true},
  {...r,networkRequests:1},
  {...r,verifiedRevisionCount:1},
  {...r,captures:[{...r.captures[0],separateIndependentCaptureAuthenticated:true},
   r.captures[1]]},
  {...r,source:{...r.source,exactArchiveRightsApproved:true}},
  {...r,scope:{...r.scope,surveysMethodologicallyJoined:true}},
  {...r,comparison:{...r.comparison,
   numberOfAuthenticatedIndependentPublisherSources:1}},
  {...r,comparison:{...r.comparison,originalPublicationRevisionEstablished:true}},
  {...r,research:{...r.research,copiedRegistryCardsAdmitted:1}},
  {...r,comparisonFingerprintSha256:'0'.repeat(64)},
 ]){
  assert.throws(()=>renderOfflineSyntheticArchiveRevisionComparison(fake),
   TypeError);
 }
});
test('11C: local-only CLI compares fictional ZIP files and blocks live flags, remote files, forge and symlink',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-11c-'));
 try{
  writeFileSync(join(dir,'demo.operator-source-admission.json'),
   JSON.stringify(packetInput()));
  writeFileSync(join(dir,'before.qcew-annual.csv'),old());
  writeFileSync(join(dir,'after.qcew-annual.csv'),qcew);
  writeFileSync(join(dir,'baseline.synthetic-cbp23.zip'),zip());
  writeFileSync(join(dir,'candidate.synthetic-cbp23.zip'),
   zip(csv('5700')));
  const base=[
   '--packet-file','demo.operator-source-admission.json',
   '--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv',
   '--first-zip-file','baseline.synthetic-cbp23.zip',
   '--second-zip-file','candidate.synthetic-cbp23.zip',
   '--baseline-year','2024','--candidate-year','2025',
   '--vintage','2022','--qcew-codes','336412,333242',
   '--cbp-codes','336412,333242',
  ];
  const execute=args=>spawnSync(process.execPath,[CLI,...args],
   {cwd:dir,encoding:'utf8'});
  const output=execute(base);
  assert.equal(output.status,0,output.stderr);
  assert.match(output.stdout,/DIFFERENT_LOCAL_CSV_CONTENT/);
  assert.match(output.stdout,/ZERO/);
  for(const bad of [
   [...base,'--live','true'],
   [...base,'--output-file','report.txt'],
   [...base,'--first-zip-file','../baseline.synthetic-cbp23.zip'],
   [...base,'--second-zip-file',
    'https://evil.example.org/candidate.synthetic-cbp23.zip'],
   [...base,'--second-zip-file','baseline.synthetic-cbp23.zip'],
   [...base,'--vintage','2018'],
   [...base,'--cbp-states','00'],
  ])assert.notEqual(execute(bad).status,0,bad.join(' '));
  const pkt=packetInput();
  writeFileSync(join(dir,'forged.operator-source-admission.json'),
   JSON.stringify({...pkt,sourceApproved:true}));
  assert.notEqual(execute([
   '--packet-file','forged.operator-source-admission.json',
   ...base.slice(2),
  ]).status,0);
  writeFileSync(join(dir,'copy.synthetic-cbp23.zip'),zip());
  unlinkSync(join(dir,'baseline.synthetic-cbp23.zip'));
  try{symlinkSync('copy.synthetic-cbp23.zip',
   join(dir,'baseline.synthetic-cbp23.zip'));}
  catch(e){
   if(process.platform==='win32'&&
    ['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Windows symlinks restricted; Linux CI tests this');return;
   }
   throw e;
  }
  assert.notEqual(execute(base).status,0);
 }finally{rmSync(dir,{force:true,recursive:true});}
});
test('11C: source and CLI contain no external network, database, LYNX or paid model dispatch',()=>{
 for(const filename of [
  '../shared/offlineSyntheticArchiveRevisionComparison.js',
  '../scripts/compare-synthetic-cbp-revisions.mjs',
 ]){
  const text=readFileSync(new URL(filename,import.meta.url),'utf8');
  assert.doesNotMatch(text,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(text,
   /new\s+Request\s*\(|\blocalStorage\b|\bsessionStorage\b/);
 }
});
