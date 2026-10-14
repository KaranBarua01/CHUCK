import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync,mkdtempSync,rmSync,symlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CENSUS_ZIP,LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';
import {
 CBP23_RELEASE_RECEIPT_VERSION,CBP23_RELEASE_PLAN_MODE,
 createCbp23ReleaseReceiptDraft,buildCbp23ReleaseVerificationPlan,
 renderCbp23ReleaseVerificationPlan,
} from '../shared/cbp23ReleaseVerification.js';

const CLI=fileURLToPath(new URL('../scripts/review-cbp23-release.mjs',import.meta.url));
const ASOF='2026-10-14T13:00:00Z';
const DIRECTORY='https://www2.census.gov/programs-surveys/cbp/datasets/2023/';
const RECEIPT='example.cbp-release-receipt.json';
const PLAN='example.cbp-release-plan.json';
const make=(x={})=>buildCbp23ReleaseVerificationPlan({
 receipt:createCbp23ReleaseReceiptDraft(),asOf:ASOF,...x,
});
function reported(){
 return {
  version:CBP23_RELEASE_RECEIPT_VERSION,sourceId:'census_cbp_state_2023',
  requestMethod:'GET',requestUrl:CENSUS_ZIP,
  observationState:'operator_reported',
  observedFinalUrl:CENSUS_ZIP,
  observedAt:'2026-10-14T12:00:00Z',
  httpStatus:200,archiveByteCount:11840000,
  archiveSha256:LOCAL_SHA256,
  httpEtag:'"sample-untrusted-etag"',
  httpLastModified:'Thu, 26 Jun 2025 08:00:00 GMT',
  supportingReferenceUrl:DIRECTORY,
  notes:'Operator manually described a hypothetical acquisition log; untrusted unless independently attested.',
 };
}
test('10J.3 blank receipt is wholly blocked without publisher access',()=>{
 const draft=createCbp23ReleaseReceiptDraft();
 const packet=make({receipt:draft});
 assert.equal(packet.mode,CBP23_RELEASE_PLAN_MODE);
 assert.equal(packet.reportedReceipt.state,'NOT_COLLECTED');
 assert.equal(packet.reportedReceipt.localShaComparison,'NO_OPERATOR_RECEIPT');
 assert.equal(packet.officialEdition.releaseDate,'2025-06-26');
 assert.equal(packet.officialEdition.naicsVintage,'2017');
 assert.equal(packet.officialEdition.authoritativePublishedChecksumFoundInReviewedMaterials,false);
 assert.equal(packet.operatorLocal10I.zipSha256,LOCAL_SHA256);
 assert.equal(packet.reportedReceipt.reportedSha256,null);
 assert.equal(packet.pathways.length,3);
 for(const route of packet.pathways)assert.equal(route.executesNetwork,false);
 for(const field of ['archiveBytesAuthenticated','sourceReleaseAuthenticated',
  'trustedSourceApproval','sourceCollectionEnabled','productionReady',
  'marketPublicationEligible','independentCorroborationVerified',
  'companyReidentificationAllowed','realWorldComparisonPerformed'])
  assert.equal(packet[field],false,field);
 for(const field of ['automatedPublisherRequests','cloudflareProductionWrites',
  'modelCalls'])assert.equal(packet[field],0,field);
 assert.match(renderCbp23ReleaseVerificationPlan(packet),/NOT AUTHENTICATED/);
});
test('operator HTTP receipt with exactly matching local SHA never proves publisher bytes',()=>{
 const p=make({receipt:reported()});
 assert.equal(p.reportedReceipt.state,'OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED');
 assert.equal(p.reportedReceipt.localShaComparison,'OPERATOR_REPORTED_BYTES_HASH_MATCH_LOCAL_10I');
 assert.equal(p.reportedReceipt.independentlyAttestedTransport,false);
 assert.equal(p.archiveBytesAuthenticated,false);
 assert.equal(p.sourceReleaseAuthenticated,false);
 assert.equal(p.sourceCollectionEnabled,false);
 assert.equal(p.trustedSourceApproval,false);
 assert.equal(p.automatedPublisherRequests,0);
 assert.ok(p.warnings.some(x=>x.includes('not_independently_attested')));
 assert.match(renderCbp23ReleaseVerificationPlan(p),/OFFLINE REVIEW ONLY/);
});
test('reported different archive hash becomes explicit conflict, not source approval',()=>{
 const receipt=reported();
 receipt.archiveSha256='a'.repeat(64);
 const p=make({receipt});
 assert.equal(p.reportedReceipt.localShaComparison,
  'OPERATOR_REPORTED_BYTES_HASH_DIFFER_FROM_LOCAL_10I');
 assert.ok(p.warnings.some(x=>x.includes('conflicts_with_operator_local')));
 assert.equal(p.archiveBytesAuthenticated,false);
});
test('API policy is separate from bulk ZIP access and forbids business reidentification',()=>{
 const p=make();
 assert.equal(p.policy.apiUnkeyedDocumentationCeilingPerIpDaily,0);
 assert.equal(p.policy.current2023CbpApiDocumentationRequiresKey,true);
 assert.equal(p.policy.apiKeyConfiguredForChuck,false);
 assert.equal(p.policy.apiKeyUsageAuthorized,false);
 assert.equal(p.policy.apiRequestsApprovedForChuck,0);
 assert.equal(p.policy.apiProhibitsReidentifyingBusinesses,true);
 assert.equal(p.policy.bulkZipAuthorizationNotEstablishedByApiTerms,true);
 assert.equal(p.policy.publisherOutreachAllowed,false);
 assert.match(p.policy.apiAppNoticeRequiredIfUsingApi,/not endorsed or certified/);
 assert.equal(p.pathways[2].id,'CENSUS_API_SPOT_CHECK');
 assert.equal(p.pathways[2].status,'CORROBORATION_ONLY_UNAPPROVED');
 assert.equal(p.pathways[1].status,'REQUIRES_SEPARATE_OPERATOR_APPROVAL');
});
test('receipt cannot forge approval, redirect, status, metadata or a signed source',()=>{
 const good=reported();
 const variants=[
  r=>r.trustedSourceApproval=true,
  r=>r.version='fake',
  r=>r.sourceId='unexpected',
  r=>r.requestMethod='POST',
  r=>r.requestUrl='https://www2.census.gov/other.zip',
  r=>r.requestUrl=CENSUS_ZIP+'?auth=token',
  r=>r.observationState='verified',
  r=>r.observationState='approved',
  r=>r.observedFinalUrl='https://www.census.gov/other.zip',
  r=>r.httpStatus=304,
  r=>r.archiveByteCount=0,
  r=>r.archiveByteCount=25165825,
  r=>r.archiveByteCount=1.5,
  r=>r.archiveSha256='ABCDEF',
  r=>r.archiveSha256=null,
  r=>r.observedAt='2025-01-01T00:00:00Z',
  r=>r.observedAt='2026-10-14T14:00:00Z',
  r=>r.httpEtag='a\nInjected: true',
  r=>r.httpLastModified='2025-06-26',
  r=>r.httpLastModified='Thu, 26 Jun 2027 08:00:00 GMT',
  r=>r.supportingReferenceUrl='http://www2.census.gov/programs-surveys/cbp/datasets/2023/',
  r=>r.supportingReferenceUrl='https://www2.census.gov.evil.example/a',
  r=>r.supportingReferenceUrl=DIRECTORY+'?token=secret',
  r=>r.supportingReferenceUrl=CENSUS_ZIP,
  r=>r.notes='short',
  r=>r.notes='This looks fine <script>alert(1)</script>, but no authentication.',
 ];
 for(const edit of variants){
  const value=structuredClone(good);
  edit(value);
  assert.throws(()=>make({receipt:value}),TypeError,String(edit));
 }
});
test('uncollected draft cannot hide claims, and UTC input is strictly checked',()=>{
 const a=createCbp23ReleaseReceiptDraft();
 a.archiveSha256=LOCAL_SHA256;
 assert.throws(()=>make({receipt:a}),TypeError);
 const b=createCbp23ReleaseReceiptDraft();
 b.observationState='operator_reported';
 assert.throws(()=>make({receipt:b}),TypeError);
 for(const invalid of ['2026-02-30T00:00:00Z','not-a-date',
  '2026-10-14T13:00Z','2026-10-14T13:00:00+00:00'])
  assert.throws(()=>make({asOf:invalid}),TypeError);
});
test('renderer refuses a modified plan that claims production or publisher authorization',()=>{
 const clean=make();
 for(const forged of [
  {...clean,productionReady:true},
  {...clean,archiveBytesAuthenticated:true},
  {...clean,automatedPublisherRequests:1},
  {...clean,pathways:clean.pathways.map(x=>({...x,executesNetwork:true}))},
 ])
  assert.throws(()=>renderCbp23ReleaseVerificationPlan(forged),TypeError);
});
test('CLI runs GitHub-safe preview with no files or publisher fetch',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10j3-preview-'));
 try{
  const p=spawnSync(process.execPath,[CLI,'--as-of',ASOF],
   {cwd:dir,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.match(p.stdout,/ARCHIVE NOT AUTHENTICATED/);
  assert.equal(existsSync(join(dir,'cbp23st.zip')),false);
  assert.equal(existsSync(join(dir,RECEIPT)),false);
  const help=spawnSync(process.execPath,[CLI,'--help'],{cwd:dir,encoding:'utf8'});
  assert.equal(help.status,0,help.stderr);
  assert.match(help.stdout,/NO archive download/);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI optional no-clobber review draft and plan still deny approvals',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10j3-files-'));
 try{
  const args=['--as-of',ASOF,'--save-draft-file',RECEIPT,'--save-plan-file',PLAN];
  const created=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
  assert.equal(created.status,0,created.stderr);
  const draft=JSON.parse(readFileSync(join(dir,RECEIPT),'utf8'));
  const plan=JSON.parse(readFileSync(join(dir,PLAN),'utf8'));
  assert.equal(draft.observationState,'not_collected');
  assert.equal(plan.archiveBytesAuthenticated,false);
  assert.equal(plan.sourceCollectionEnabled,false);
  assert.equal(plan.automatedPublisherRequests,0);
  assert.notEqual(spawnSync(process.execPath,[CLI,...args],
   {cwd:dir,encoding:'utf8'}).status,0);
  const viewed=spawnSync(process.execPath,[CLI,'--receipt-file',RECEIPT,
   '--as-of',ASOF],{cwd:dir,encoding:'utf8'});
  assert.equal(viewed.status,0,viewed.stderr);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI rejects traversal, invalid JSON, unexpected network options and forgery',()=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10j3-invalid-'));
 try{
  const inputFile='candidate.cbp-release-receipt.json';
  writeFileSync(join(dir,inputFile),JSON.stringify(createCbp23ReleaseReceiptDraft()));
  const invalid=[
   ['--receipt-file','../'+inputFile],
   ['--receipt-file','missing.cbp-release-receipt.json'],
   ['--save-draft-file','bad.json'],
   ['--save-plan-file','../escape.cbp-release-plan.json'],
   ['--fetch',CENSUS_ZIP],
   ['--download','true'],
   ['--as-of',ASOF,'--as-of',ASOF],
   ['--receipt-file',inputFile,'--save-draft-file',RECEIPT],
  ];
  for(const args of invalid){
   const out=spawnSync(process.execPath,[CLI,...args],{cwd:dir,encoding:'utf8'});
   assert.notEqual(out.status,0,args.join(' '));
  }
  const fake=reported();
  fake.sourceCollectionEnabled=true;
  writeFileSync(join(dir,'forged.cbp-release-receipt.json'),JSON.stringify(fake));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--receipt-file',
   'forged.cbp-release-receipt.json','--as-of',ASOF],
   {cwd:dir,encoding:'utf8'}).status,0);
  writeFileSync(join(dir,'invalid.cbp-release-receipt.json'),'{bad json');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--receipt-file',
   'invalid.cbp-release-receipt.json','--as-of',ASOF],
   {cwd:dir,encoding:'utf8'}).status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('CLI rejects symlinked human receipt when OS supports symlink creation',t=>{
 const dir=mkdtempSync(join(tmpdir(),'chuck-10j3-link-'));
 try{
  const a=join(dir,'real.cbp-release-receipt.json');
  const b=join(dir,'alias.cbp-release-receipt.json');
  writeFileSync(a,JSON.stringify(createCbp23ReleaseReceiptDraft()));
  try{symlinkSync(a,b);}catch{t.diagnostic('Symlink creation restricted');return;}
  const result=spawnSync(process.execPath,[CLI,'--receipt-file',
   'alias.cbp-release-receipt.json','--as-of',ASOF],
   {cwd:dir,encoding:'utf8'});
  assert.notEqual(result.status,0);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
