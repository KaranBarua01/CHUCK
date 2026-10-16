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
 buildCbp23AuthorizationDecisionDossier,
 renderCbp23AuthorizationDecisionDossier,
 SOURCE_DECISION_MODE,SOURCE_DECISION_STATUS,
} from '../shared/cbp23AuthorizationDecisionDossier.js';
const ASOF='2026-10-14T14:00:00Z';
const FIELDS=CBP23_FULL_STATE_FIELDS;
const CLI=fileURLToPath(new URL('../scripts/preview-cbp23-authorization-dossier.mjs',import.meta.url));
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
const run=i=>buildCbp23AuthorizationDecisionDossier(i??pair());
function packetInput(){
 const a=admission();
 const {cohortInput,...rest}=a;
 return rest;
}

test('11D: exact-source decision dossier remains BLOCKED and nonexecuting with eight explicit gates',async()=>{
 const x=await run();
 assert.equal(x.mode,SOURCE_DECISION_MODE);
 assert.equal(x.status,SOURCE_DECISION_STATUS);
 assert.equal(x.source.id,'census_cbp_state_2023');
 assert.equal(x.source.dataYear,2023);
 assert.equal(x.source.declaredNaicsVintage,'2017');
 assert.equal(x.source.exactCandidateUrl,CBP23_CANONICAL_URL);
 assert.equal(x.source.historicLocal10IZipSha256,LOCAL_SHA256);
 assert.equal(x.source.liveOriginalSourceCaptured,false);
 assert.equal(x.source.documentationDateIndependentlyRecheckedInThisBuild,false);
 assert.equal(x.unverifiedLocalDifference.classification,
  'IDENTICAL_LOCAL_ARCHIVE_BYTES');
 assert.equal(x.unverifiedLocalDifference.officialRevisionConfirmed,false);
 assert.deepEqual(x.operatorObservations.reportedAccessChecksBySyntheticPacket,[0,0]);
 assert.equal(x.operatorObservations.operatorAccessStatements.length,7);
 assert.ok(x.operatorObservations.operatorAccessStatements.every(y=>
  !y.grantsAccess&&!y.independentlyVerified));
 assert.equal(x.approvalMatrix.length,8);
 assert.ok(x.approvalMatrix.every(y=>
  y.decision==='BLOCKED_REQUIRES_INDEPENDENT_VERIFICATION'&&
  y.permissionGranted===false&&y.operatorClaimsAreProof===false));
 assert.equal(x.decision.currentDecision,
  'NOT_AUTHORIZED_PENDING_EXACT_SOURCE_VERIFICATION');
 assert.equal(x.decision.oneGetApprovedNow,0);
 assert.equal(x.decision.operatorMustGiveSeparateExplicitConsent,true);
 assert.equal(x.newCostAuthorizedUsd,0);
 assert.equal(x.realPublisherRequests,0);
 assert.equal(x.d1Writes,0);
 assert.equal(x.cloudflareWrites,0);
 assert.equal(x.modelCalls,0);
 assert.equal(x.simulatedInputComparisonOnly,true);
 for(const k of ['operatorAuthorizedOneGet','sourceRightsCleared',
  'robotsForExactHostVerified','publisherBytesAuthenticated',
  'sourceReleaseVerified','releaseRevisionAuthenticated',
  'realTransportSafeguardsEnforced','costCapEnforced',
  'approvedNetworkSpend','sourceRegistryEnabled','sourceAdmitted',
  'archiveAccessExecutable','collectorEnabled','analystEnabled',
  'publicationEligible','marketThesisApproved','d1ProductionWritesAllowed',
  'lynxIntegrationEnabled','productionReady'])assert.equal(x[k],false,k);
 assert.match(renderCbp23AuthorizationDecisionDossier(x),
  /CURRENT DECISION: NOT AUTHORIZED/);
 assert.match(renderCbp23AuthorizationDecisionDossier(x),
  /NO hard billing cap/);
});

test('11D: proposed GET is one exact official HTTPS URL and limits are DESIGN ONLY',async()=>{
 const x=await run(),p=x.proposedOneShotPlan;
 assert.equal(p.exactCandidateHttpsUrl,CBP23_CANONICAL_URL);
 assert.equal(p.intendedHost,'www2.census.gov');
 assert.equal(p.proposedMethod,'GET');
 assert.equal(p.attemptsIfLaterApproved,1);
 assert.equal(p.redirectsAllowed,0);
 assert.equal(p.retriesAllowed,0);
 assert.equal(p.concurrentRequestsIfLaterApproved,1);
 assert.equal(p.maxZipBytesIfLaterApproved,25165824);
 assert.equal(p.maxExpandedCsvBytesIfLaterApproved,268435456);
 assert.equal(p.proposedRealWallClockTimeoutMs,30000);
 assert.equal(p.authenticatedCredentialsAllowed,false);
 assert.equal(p.cookiesAllowed,false);
 assert.equal(p.backgroundSchedulingAllowed,false);
 assert.equal(p.plannedCloudflareMonthlyTargetUsd,5);
 assert.equal(p.monthlyProviderHardBillingCapEstablished,false);
 assert.equal(p.newBilledResourcesAuthorized,0);
 assert.equal(p.maxRequestsCurrentlyAuthorized,0);
 assert.equal(p.actualAbortDeadlineImplemented,false);
 assert.equal(p.actualStreamingBodyCeilingImplemented,false);
 assert.equal(p.realTlsAndDnsConnectionPinningVerified,false);
 assert.equal(p.executable,false);
});

test('11D: all three local 11C cases remain manual review, never official revision or rights',async()=>{
 for(const [bytes,expected] of [
  [zip(),'IDENTICAL_LOCAL_ARCHIVE_BYTES'],
  [wrapperOnlyDifferent(),'DIFFERENT_ZIP_WRAPPER_SAME_LOCAL_CSV'],
  [zip(csv('5700')),'DIFFERENT_LOCAL_CSV_CONTENT'],
 ]){
  const x=await run(pair(zip(),bytes));
  assert.equal(x.unverifiedLocalDifference.classification,expected);
  assert.equal(x.unverifiedLocalDifference.officialRevisionConfirmed,false);
  assert.equal(x.unverifiedLocalDifference.numberOfAuthenticatedIndependentPublisherSources,0);
  assert.equal(x.decision.oneGetApprovedNow,0);
  assert.equal(x.sourceReleaseVerified,false);
  assert.equal(x.approvalMatrix.every(g=>!g.permissionGranted),true);
  if(expected==='DIFFERENT_LOCAL_CSV_CONTENT')assert.ok(x.blockers.includes(
   'different_synthetic_csv_requires_official_edition_and_errata_review'));
 }
});

test('11D: locally copied historical 10I checksum is never publisher-signed release attestation',async()=>{
 const x=await run();
 assert.equal(x.source.priorOperatorLocalHashIsPublisherAuthentication,false);
 assert.equal(x.operatorObservations.officialPublishedArchiveChecksumVerified,false);
 assert.equal(x.operatorObservations.officialReleaseEditionOrErrataLedgerVerified,false);
 assert.equal(x.operatorObservations.currentLiveWww2HostRobotsVerified,false);
 assert.equal(x.operatorObservations.currentLiveWww2BulkRightsVerified,false);
 assert.equal(x.operatorObservations.independentPublisherCaptureCount,0);
 assert.equal(x.research.cbpQcewCrossSurveyJoinPermitted,false);
 assert.deepEqual(x.research.separateQcewYears,[2024,2025]);
 assert.equal(x.research.separateQcewVintage,'2022');
});

test('11D: operator-reported seven host reviews on both packets cannot yield approval',async()=>{
 const p=pair();
 for(const side of [p.baseline,p.candidate]){
  for(const id of Object.keys(side.admissionInput.cbpAccessDraft.checks)){
   const check=side.admissionInput.cbpAccessDraft.checks[id];
   Object.assign(check,{
    state:'operator_reported',
    checkedAt:'2026-10-14T12:00:00Z',
    referenceUrl:id==='official_archive_listing'?
     'https://www2.census.gov/programs-surveys/cbp/datasets/2023/':
     id==='robots_and_automation_policy'?
     'https://www2.census.gov/robots.txt':
     'https://www.census.gov/about/policies/citation.html',
    notes:'Synthetic operator note only, not reviewed publisher rights or a permission to acquire data.',
   });
  }
 }
 const result=await run(p);
 assert.deepEqual(result.operatorObservations.reportedAccessChecksBySyntheticPacket,[7,7]);
 assert.equal(result.operatorObservations.operatorAccessStatements.every(z=>
  z.baselineOperatorStatement==='operator_reported'&&
  z.candidateOperatorStatement==='operator_reported'&&
  !z.grantsAccess),true);
 assert.equal(result.operatorAuthorizedOneGet,false);
 assert.equal(result.sourceRightsCleared,false);
 assert.equal(result.archiveAccessExecutable,false);
});

test('11D: claimed HTTP 200, correct final URL or checksum remains a reported receipt',async()=>{
 const p=pair();
 for(const side of [p.baseline,p.candidate]){
  Object.assign(side.admissionInput.cbpReceipt,{
   observationState:'operator_reported',
   observedFinalUrl:CBP23_CANONICAL_URL,
   observedAt:'2026-10-14T13:00:00Z',
   httpStatus:200,
   archiveByteCount:zip().length,archiveSha256:'0'.repeat(64),
   httpEtag:null,httpLastModified:null,
   supportingReferenceUrl:'https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html',
   notes:'Untrusted operator-entered test receipt; TLS and Census archive origin are not authenticated.',
  });
 }
 const x=await run(p);
 assert.deepEqual(x.operatorObservations.operatorReceiptStates,
  ['OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED',
   'OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED']);
 assert.equal(x.sourceReleaseVerified,false);
 assert.equal(x.publisherBytesAuthenticated,false);
 assert.equal(x.operatorObservations.independentPublisherCaptureCount,0);
});

test('11D: extra flags, faked publisher permissions, source URL substitutions and vintage drift rejected',async()=>{
 const orig=pair(),bad=[];
 bad.push({...orig,ownerApproved:true});
 {
  const p=pair();p.candidate.admissionInput.cbpAccessDraft.requestMode='EXECUTE_GET';bad.push(p);
 }
 {
  const p=pair();p.baseline.admissionInput.cbpAccessDraft.collectionApproved=true;bad.push(p);
 }
 {
  const p=pair();p.baseline.admissionInput.cbpReview.archiveBytesAuthenticated=true;bad.push(p);
 }
 {
  const p=pair();p.baseline.captureFixture.request={...p.baseline.captureFixture.request,url:CBP23_CANONICAL_URL+'?token=1'};bad.push(p);
 }
 {
  const p=pair();p.candidate.captureFixture.response.redirectCount=1;bad.push(p);
 }
 {
  const p=pair();p.candidate.admissionInput.cohortInput.candidate.naicsVintage='2017';bad.push(p);
 }
 {
  const p=pair();p.candidate.admissionInput.asOf='2026-10-15T14:00:00Z';bad.push(p);
 }
 for(const b of bad)await assert.rejects(()=>run(b),TypeError);
});

test('11D: independently changed untrusted access worksheets cannot be consolidated as one permission',async()=>{
 const p=pair(),check=p.candidate.admissionInput.cbpAccessDraft.checks.attribution_and_reuse;
 Object.assign(check,{
  state:'operator_reported',checkedAt:'2026-10-14T12:00:00Z',
  referenceUrl:'https://www.census.gov/about/policies/citation.html',
  notes:'Different operator note in only one fixture, never a matching independently validated source policy.',
 });
 await assert.rejects(()=>run(p),TypeError);
});

test('11D: decision renderer rejects forged authority, transport, spend and tampered review matrix',async()=>{
 const x=await run();
 const edits=[
  {...x,operatorAuthorizedOneGet:true},
  {...x,sourceRightsCleared:true},
  {...x,costCapEnforced:true},
  {...x,publicationEligible:true},
  {...x,realPublisherRequests:1},
  {...x,newCostAuthorizedUsd:0.01},
  {...x,decision:{...x.decision,oneGetApprovedNow:1}},
  {...x,decision:{...x.decision,realRequestsAllowedNow:1}},
  {...x,proposedOneShotPlan:{...x.proposedOneShotPlan,executable:true}},
  {...x,proposedOneShotPlan:{...x.proposedOneShotPlan,monthlyProviderHardBillingCapEstablished:true}},
  {...x,source:{...x.source,liveOriginalSourceCaptured:true}},
  {...x,unverifiedLocalDifference:{...x.unverifiedLocalDifference,officialRevisionConfirmed:true}},
  {...x,approvalMatrix:[{...x.approvalMatrix[0],permissionGranted:true},...x.approvalMatrix.slice(1)]},
  {...x,operatorObservations:{...x.operatorObservations,currentLiveWww2HostRobotsVerified:true}},
  {...x,localDossierFingerprintSha256:'f'.repeat(64)},
 ];
 for(const f of edits)assert.throws(()=>renderCbp23AuthorizationDecisionDossier(f),TypeError);
});

test('11D: stable local dossier hash and unchanged scope under harmless registry order',async()=>{
 const x=pair();
 const first=await run(x);
 x.candidate.admissionInput.registryCandidates.reverse();
 x.baseline.admissionInput.registryCandidates.reverse();
 const second=await run(x);
 assert.equal(first.localDossierFingerprintSha256,second.localDossierFingerprintSha256);
 assert.equal(second.decision.readyForProduction,false);
 assert.equal(first.asOf,second.asOf);
});

test('11D: local preview prints NOT AUTHORIZED and rejects URLs, live flags, symlinks, forged packets',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chmi-11d-'));
 try{
  writeFileSync(join(dir,'demo.operator-source-admission.json'),
   JSON.stringify(packetInput()));
  writeFileSync(join(dir,'before.qcew-annual.csv'),old());
  writeFileSync(join(dir,'after.qcew-annual.csv'),qcew);
  writeFileSync(join(dir,'baseline.synthetic-cbp23.zip'),zip());
  writeFileSync(join(dir,'candidate.synthetic-cbp23.zip'),zip(csv('5700')));
  const a=[
   '--packet-file','demo.operator-source-admission.json',
   '--baseline-file','before.qcew-annual.csv',
   '--candidate-file','after.qcew-annual.csv',
   '--first-zip-file','baseline.synthetic-cbp23.zip',
   '--second-zip-file','candidate.synthetic-cbp23.zip',
   '--baseline-year','2024','--candidate-year','2025',
   '--vintage','2022','--qcew-codes','336412,333242',
   '--cbp-codes','336412,333242',
  ];
  const cli=opts=>spawnSync(process.execPath,[CLI,...opts],{cwd:dir,encoding:'utf8'});
  const good=cli(a);
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/CURRENT DECISION: NOT AUTHORIZED/);
  assert.match(good.stdout,/NO hard billing cap/);
  assert.match(good.stdout,/one-shot|ONE-SHOT/);
  for(const bad of [
   [...a,'--live','true'],
   [...a,'--output-file','report.md'],
   [...a,'--second-zip-file','https://example.org/candidate.synthetic-cbp23.zip'],
   [...a,'--first-zip-file','../baseline.synthetic-cbp23.zip'],
   [...a,'--cbp-states','00'],
   [...a,'--vintage','2018'],
   [...a,'--second-zip-file','baseline.synthetic-cbp23.zip'],
  ])assert.notEqual(cli(bad).status,0);
  writeFileSync(join(dir,'fake.operator-source-admission.json'),
   JSON.stringify({...packetInput(),oneGetApproved:true}));
  assert.notEqual(cli([
   '--packet-file','fake.operator-source-admission.json',
   ...a.slice(2),
  ]).status,0);
  writeFileSync(join(dir,'replacement.synthetic-cbp23.zip'),zip());
  unlinkSync(join(dir,'baseline.synthetic-cbp23.zip'));
  try{symlinkSync('replacement.synthetic-cbp23.zip',
   join(dir,'baseline.synthetic-cbp23.zip'));}
  catch(e){
   if(process.platform==='win32'&&
    ['EPERM','EACCES','ENOTSUP'].includes(e?.code)){
    t.diagnostic('Windows symlinks blocked; Linux CI verifies');return;
   }throw e;
  }
  assert.notEqual(cli(a).status,0);
 }finally{rmSync(dir,{force:true,recursive:true});}
});

test('11D: source and CLI do not contain network dispatch, D1 handles, deployment or model requests',()=>{
 for(const p of [
  '../shared/cbp23AuthorizationDecisionDossier.js',
  '../scripts/preview-cbp23-authorization-dossier.mjs',
 ]){
  const code=readFileSync(new URL(p,import.meta.url),'utf8');
  assert.doesNotMatch(code,
   /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
  assert.doesNotMatch(code,
   /new\s+Request\s*\(|\blocalStorage\b|\bsessionStorage\b/);
 }
});
