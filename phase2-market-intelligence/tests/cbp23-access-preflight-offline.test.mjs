import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync,mkdtempSync,rmSync,symlinkSync}
 from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {CENSUS_ZIP,LOCAL_SHA256} from '../shared/cbp23SourceProvenance.js';
import {CBP23_PREFLIGHT_PACKET_MODE,CBP23_PREFLIGHT_DRAFT_VERSION,
 createCbp23AccessPreflightDraft,buildCbp23AccessPreflight,
 renderCbp23AccessPreflight} from '../shared/cbp23AccessPreflight.js';

const CLI=fileURLToPath(new URL('../scripts/preview-cbp23-access.mjs',import.meta.url));
const ASOF='2026-10-14T14:00:00Z';
const REVIEWED='2026-10-14T12:00:00Z';
const OFFICIAL_DIR='https://www2.census.gov/programs-surveys/cbp/datasets/2023/';
const OFFICIAL_RELEASE='https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html';
const POLICY='https://www.census.gov/about/policies.html';
const ROBOTS='https://www2.census.gov/robots.txt';
const REVIEW_NAME='example.cbp-access-review.json';
const PACKET_NAME='example.cbp-access-preflight.json';
const make=(extra={})=>buildCbp23AccessPreflight({
 draft:createCbp23AccessPreflightDraft(),asOf:ASOF,...extra,
});
function report(draft,id,url=OFFICIAL_RELEASE,notes=
 'This manually provided observation is not verified publication access permission.'){
 draft.checks[id]={state:'operator_reported',referenceUrl:url,notes,checkedAt:REVIEWED};
 return draft;
}

test('10J.4 blank plan uses exactly one fixed proposed ZIP and ZERO approved network attempts',()=>{
 const p=make();
 assert.equal(p.mode,CBP23_PREFLIGHT_PACKET_MODE);
 assert.equal(p.status,'BLOCKED_PREPARED_NONEXECUTABLE_SOURCE_ACCESS_PREFLIGHT');
 assert.equal(p.humanChecksPending,7);
 assert.equal(p.humanChecksReported,0);
 assert.equal(p.proposedTransport.url,CENSUS_ZIP);
 assert.equal(p.proposedTransport.expectedHost,'www2.census.gov');
 assert.equal(p.proposedTransport.method,'GET');
 assert.equal(p.proposedTransport.executable,false);
 assert.equal(p.proposedTransport.proposedMaxOneShotRequests,1);
 assert.equal(p.proposedTransport.activeAuthorizedRequestCount,0);
 assert.equal(p.proposedTransport.maxAttemptsPerAuthorization,1);
 assert.equal(p.proposedTransport.maxRetries,0);
 assert.equal(p.proposedTransport.maxRedirects,0);
 assert.equal(p.proposedTransport.followRedirects,false);
 assert.equal(p.proposedTransport.scheduledExecution,false);
 assert.equal(p.proposedTransport.maxArchiveBytes,25165824);
 assert.equal(p.proposedTransport.maxExpandedCsvBytes,268435456);
 assert.equal(p.proposedTransport.maxSourceRows,1000000);
 assert.equal(p.proposedTransport.maxSelectedRows,1000);
 assert.equal(p.proposedTransport.maxProjectedCsvBytes,262144);
 assert.equal(p.proposedTransport.archiveSha256ExpectedFromPreviouslyAcceptedLocalFile,LOCAL_SHA256);
 for(const flag of ['sourcePermissionsIndependentlyCleared','sourceBytesAuthenticated',
  'networkRequestExecuted','sourceCollectionEnabled','trustedSourceApproval',
  'operatorReleaseAuthorized','productionReady','publicationEligible',
  'marketClaimApproved','automationEnabled','requestTransportImplemented'])
  assert.equal(p[flag],false,flag);
 for(const field of ['deployedWorkers','cloudflareProductionWrites',
  'paidModelCalls','actualPublisherRequests'])assert.equal(p[field],0,field);
 assert.match(renderCbp23AccessPreflight(p),/NO PUBLISHER GET/);
});

test('manually reporting every check still cannot approve ZIP access or spending',()=>{
 const r=createCbp23AccessPreflightDraft();
 for(const id of Object.keys(r.checks)){
  report(r,id,id==='official_archive_listing'?OFFICIAL_DIR:
   id==='robots_and_automation_policy'?ROBOTS:POLICY);
 }
 const p=make({draft:r});
 assert.equal(p.humanChecksPending,0);
 assert.equal(p.humanChecksReported,7);
 assert.equal(p.findings.every(x=>x.operatorAssertionOnly===true),true);
 assert.equal(p.findings.every(x=>x.permissionGranted===false),true);
 assert.equal(p.sourcePolicy.bulkZipAutomatedAccessVerified,false);
 assert.equal(p.sourcePolicy.robotsForWww2Status,'NOT_VERIFIED');
 assert.equal(p.operatorReleaseAuthorized,false);
 assert.equal(p.proposedTransport.activeAuthorizedRequestCount,0);
 assert.equal(p.productionReady,false);
 assert.ok(p.blockers.includes('reported_manual_review_never_grants_publisher_access'));
 assert.match(renderCbp23AccessPreflight(p),/OPERATOR-REPORTED ONLY/);
});
test('one-off scope excludes cookies, authenticated requests, redirects, proxies and retries',()=>{
 const p=make();
 const t=p.proposedTransport;
 assert.equal(t.tlsRequired,true);
 assert.equal(t.maxConcurrentRequests,1);
 assert.equal(t.timeoutMs,30000);
 assert.equal(t.allowQueryParameters,false);
 assert.equal(t.allowCookies,false);
 assert.equal(t.allowAuthenticationHeaders,false);
 assert.equal(t.allowProxyCredentials,false);
 assert.equal(t.maxRetries,0);
 assert.equal(t.maxRedirects,0);
 assert.equal(p.financialGuard.authorizedNewSpendUsd,0);
 assert.equal(p.financialGuard.enforceableCloudflareBillingCapPresent,false);
 assert.equal(p.financialGuard.cloudflareTargetUsdMonthly,5);
 assert.equal(p.financialGuard.plannedNewBilledResources,0);
 assert.equal(p.financialGuard.prospectiveEgressOrExecutionCostNotAudited,true);
});
test('2023 Census CBP API currently requires a key and cannot be used as ZIP permission',()=>{
 const p=make();
 assert.equal(p.apiAlternative.current2023CbpApiDocsRequireKey,true);
 assert.equal(p.apiAlternative.apiKeyProvided,false);
 assert.equal(p.apiAlternative.apiRequestAllowance,0);
 assert.equal(p.apiAlternative.APIIsNotArchiveHashAuthentication,true);
 assert.equal(p.apiAlternative.status,'DEFERRED_REQUIRES_API_KEY_AND_SEPARATE_APPROVAL');
 assert.equal(p.sourcePolicy.apiTermsCannotAuthorizeBulkArchiveFetch,true);
 assert.equal(p.apiAlternative.noBusinessReidentification,true);
});
test('forged approval, alternate host, unexpected method and unsafe citations fail closed',()=>{
 const good=createCbp23AccessPreflightDraft();
 const tests=[
  r=>{r.version='v2';},
  r=>{r.sourceId='other';},
  r=>{r.targetKind='any_file';},
  r=>{r.proposedUrl='https://www2.census.gov/different.zip';},
  r=>{r.proposedUrl=CENSUS_ZIP+'?token=secret';},
  r=>{r.requestMode='FETCH_APPROVED';},
  r=>{r.productionReady=true;},
  r=>{r.sourceCollectionEnabled=true;},
  r=>{r.authorizedRequests=1;},
  r=>{r.checks.official_archive_listing.state='approved';},
  r=>{r.checks.official_archive_listing.referenceUrl=OFFICIAL_DIR;},
  r=>{r.checks.unknown={state:'not_reviewed'};},
  r=>report(r,'official_archive_listing','https://evil.example/a'),
  r=>report(r,'official_archive_listing','https://www.census.gov.evil.example/'),
  r=>report(r,'official_archive_listing','http://www.census.gov/'),
  r=>report(r,'official_archive_listing','https://user:pwd@www.census.gov/'),
  r=>report(r,'official_archive_listing','https://www.census.gov/a?key=secret'),
  r=>report(r,'official_archive_listing',CENSUS_ZIP),
  r=>report(r,'official_archive_listing','https://www.census.gov/a#ref'),
  r=>report(r,'official_archive_listing','https://www.census.gov/a.csv'),
  r=>report(r,'official_archive_listing',POLICY),
  r=>report(r,'robots_and_automation_policy',OFFICIAL_RELEASE),
  r=>report(r,'robots_and_automation_policy','https://www.census.gov/robots.txt'),
  r=>report(r,'official_archive_listing',OFFICIAL_DIR,'short'),
  r=>{report(r,'official_archive_listing',OFFICIAL_DIR);r.checks.official_archive_listing.checkedAt='2025-01-01T00:00:00Z';},
  r=>{report(r,'official_archive_listing',OFFICIAL_DIR);r.checks.official_archive_listing.checkedAt='2026-10-15T00:00:00Z';},
 ];
 for(const mutate of tests){
  const r=structuredClone(good);mutate(r);
  assert.throws(()=>make({draft:r}),TypeError,String(mutate));
 }
 for(const time of ['2026-02-30T00:00:00Z','2026-10-14T14:00Z',
  '2026-10-14T14:00:00+00:00','garbage'])
  assert.throws(()=>make({asOf:time}),TypeError);
});
test('report rendering refuses modified packets that try to enable network or production',()=>{
 const p=make();
 const cases=[
  {...p,sourceCollectionEnabled:true},
  {...p,trustedSourceApproval:true},
  {...p,operatorReleaseAuthorized:true},
  {...p,networkRequestExecuted:true},
  {...p,productionReady:true},
  {...p,actualPublisherRequests:1},
  {...p,proposedTransport:{...p.proposedTransport,executable:true}},
  {...p,proposedTransport:{...p.proposedTransport,activeAuthorizedRequestCount:1}},
  {...p,proposedTransport:{...p.proposedTransport,maxRedirects:1}},
  {...p,apiAlternative:{...p.apiAlternative,apiRequestAllowance:1}},
 ];
 for(const c of cases)assert.throws(()=>renderCbp23AccessPreflight(c),TypeError);
});
test('default GitHub CLI is a zero-network, no-file preview; --help is safe',()=>{
 const folder=mkdtempSync(join(tmpdir(),'chuck-cbp-preflight-'));
 try{
  const a=spawnSync(process.execPath,[CLI,'--as-of',ASOF],{cwd:folder,encoding:'utf8'});
  assert.equal(a.status,0,a.stderr);
  assert.match(a.stdout,/PREFLIGHT - BLOCKED/);
  assert.match(a.stdout,/Active allowed publisher requests:\*\* 0/);
  assert.equal(existsSync(join(folder,'cbp23st.zip')),false);
  assert.equal(existsSync(join(folder,REVIEW_NAME)),false);
  const h=spawnSync(process.execPath,[CLI,'--help'],{cwd:folder,encoding:'utf8'});
  assert.equal(h.status,0,h.stderr);
  assert.match(h.stdout,/ZERO network requests/);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('optional local draft and blocked packet have no-clobber semantics',()=>{
 const folder=mkdtempSync(join(tmpdir(),'chuck-cbp-preflight-files-'));
 try{
  const args=['--as-of',ASOF,'--save-draft-file',REVIEW_NAME,
   '--save-packet-file',PACKET_NAME];
  const first=spawnSync(process.execPath,[CLI,...args],{cwd:folder,encoding:'utf8'});
  assert.equal(first.status,0,first.stderr);
  const draft=JSON.parse(readFileSync(join(folder,REVIEW_NAME),'utf8'));
  const packet=JSON.parse(readFileSync(join(folder,PACKET_NAME),'utf8'));
  assert.equal(draft.version,CBP23_PREFLIGHT_DRAFT_VERSION);
  assert.equal(draft.requestMode,'PLAN_ONLY_NO_NETWORK');
  assert.equal(packet.proposedTransport.executable,false);
  assert.equal(packet.actualPublisherRequests,0);
  const again=spawnSync(process.execPath,[CLI,...args],{cwd:folder,encoding:'utf8'});
  assert.notEqual(again.status,0);
  const review=spawnSync(process.execPath,[CLI,'--review-file',REVIEW_NAME,
   '--as-of',ASOF],{cwd:folder,encoding:'utf8'});
  assert.equal(review.status,0,review.stderr);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('CLI refuses path traversal, ZIP/fetch flags, invalid JSON and forged state',()=>{
 const folder=mkdtempSync(join(tmpdir(),'chuck-cbp-preflight-invalid-'));
 try{
  writeFileSync(join(folder,REVIEW_NAME),JSON.stringify(createCbp23AccessPreflightDraft()));
  const invalid=[
   ['--review-file','../'+REVIEW_NAME],
   ['--review-file','missing.cbp-access-review.json'],
   ['--save-draft-file','not-safe.json'],
   ['--save-packet-file','../bad.cbp-access-preflight.json'],
   ['--fetch',CENSUS_ZIP],
   ['--execute','true'],
   ['--zip-file','cbp23st.zip'],
   ['--as-of',ASOF,'--as-of',ASOF],
   ['--review-file',REVIEW_NAME,'--save-draft-file','again.cbp-access-review.json'],
  ];
  for(const args of invalid){
   const p=spawnSync(process.execPath,[CLI,...args],{cwd:folder,encoding:'utf8'});
   assert.notEqual(p.status,0,args.join(' '));
  }
  const bad=createCbp23AccessPreflightDraft();
  bad.checks.official_archive_listing.state='approved';
  writeFileSync(join(folder,'forged.cbp-access-review.json'),JSON.stringify(bad));
  assert.notEqual(spawnSync(process.execPath,[CLI,'--review-file',
   'forged.cbp-access-review.json','--as-of',ASOF],
   {cwd:folder,encoding:'utf8'}).status,0);
  writeFileSync(join(folder,'broken.cbp-access-review.json'),'{notjson');
  assert.notEqual(spawnSync(process.execPath,[CLI,'--review-file',
   'broken.cbp-access-review.json','--as-of',ASOF],
   {cwd:folder,encoding:'utf8'}).status,0);
 }finally{rmSync(folder,{recursive:true,force:true});}
});
test('CLI refuses symlinked review input where OS supports symlink creation',t=>{
 const folder=mkdtempSync(join(tmpdir(),'chuck-cbp-preflight-link-'));
 try{
  const source=join(folder,REVIEW_NAME);
  const link=join(folder,'alias.cbp-access-review.json');
  writeFileSync(source,JSON.stringify(createCbp23AccessPreflightDraft()));
  try{symlinkSync(source,link);}catch{t.diagnostic('Symlink creation prohibited by OS');return;}
  const result=spawnSync(process.execPath,[CLI,'--review-file',
   'alias.cbp-access-review.json','--as-of',ASOF],
   {cwd:folder,encoding:'utf8'});
  assert.notEqual(result.status,0);
 }finally{rmSync(folder,{recursive:true,force:true});}
});

test('10J.5 official public bulk-download support cannot clear automation or source trust',()=>{
 const p=make();
 assert.equal(p.researchBasis.reviewedPublicBulkDistributionDocumentation,true);
 assert.equal(p.researchBasis.officialBulkDownloadDoesNotAuthenticateExactZipBytes,true);
 assert.equal(p.sourcePolicy.publicFullDatasetDownloadDocumented,true);
 assert.equal(p.sourcePolicy.publicFullDatasetDownloadConfirmsAutomatedAccess,false);
 assert.equal(p.sourcePolicy.www2RobotsTxtContentsVerifiedAsOfReview,false);
 assert.equal(p.sourcePolicy.unableToRetrieveRobotsDoesNotMeanAllowedOrDisallowed,true);
 assert.equal(p.sourcePolicy.automatedBulkDownloadPermissionIndependentlyCleared,false);
 assert.equal(p.apiAlternative.apiKeyRegistrationOfficiallyDescribedAsFree,true);
 assert.equal(p.apiAlternative.apiKeyProvided,false);
 assert.equal(p.apiAlternative.apiRequestAllowance,0);
 assert.equal(p.sourcePolicy.bulkZipAutomatedAccessVerified,false);
 assert.equal(p.sourcePolicy.robotsForWww2Status,'NOT_VERIFIED');
 assert.equal(p.proposedTransport.executable,false);
 assert.equal(p.proposedTransport.activeAuthorizedRequestCount,0);
 assert.equal(p.operatorReleaseAuthorized,false);
 assert.equal(p.trustedSourceApproval,false);
 assert.equal(p.networkRequestExecuted,false);
 assert.equal(p.actualPublisherRequests,0);
 assert.match(renderCbp23AccessPreflight(p),/FTP server for full public datasets/);
 assert.match(renderCbp23AccessPreflight(p),/UNKNOWN, not Allow or Disallow/);
});

