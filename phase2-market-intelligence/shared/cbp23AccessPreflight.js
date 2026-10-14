// BUILD_10J.4 - Census CBP 2023 single-archive preflight. SOURCE-ONLY.
// No network imports, no live credentials, no approval or execution path.
import {CENSUS_ZIP,LOCAL_SHA256} from './cbp23SourceProvenance.js';

export const CBP23_PREFLIGHT_DRAFT_VERSION='chmi-cbp23-bulk-access-review-v1';
export const CBP23_PREFLIGHT_PACKET_MODE='chmi-cbp23-zero-network-access-preflight-v1';
export const CBP23_PREFLIGHT_TARGET='census_cbp_state_2023';
const MAX_AGE_MS=30*86400000;
const DATE_RE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const OFFICIAL_DIR='https://www2.census.gov/programs-surveys/cbp/datasets/2023/';
const OFFICIAL_RELEASE='https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html';
const API_DOC='https://www.census.gov/data/developers/data-sets/cbp-zbp/cbp-api.html';
const API_TERMS='https://www.census.gov/data/developers/about/terms-of-service.html';
const CITATION='https://www.census.gov/about/policies/citation.html';
const OPEN_DATA='https://www.census.gov/topics/research/research-transparency-public-access/open-data.html';
const FREE_API_KEY_GUIDE='https://www.census.gov/data/developers/guidance/api-user-guide.API_Key.html';
const POLICIES='https://www.census.gov/about/policies.html';
const CHECKS=Object.freeze([
 {id:'official_archive_listing',label:'Official dataset page and exact ZIP directory listing'},
 {id:'bulk_download_access_policy',label:'Host-specific published bulk-download access conditions'},
 {id:'robots_and_automation_policy',label:'www2 host robots and automation restrictions'},
 {id:'attribution_and_reuse',label:'Dataset citation, derivative work and use restrictions'},
 {id:'edition_revisions',label:'Exact file release revision and errata handling'},
 {id:'privacy_and_statistical_use',label:'Disclosure controls, 2017 NAICS and non-identification'},
 {id:'cost_and_transport_safeguards',label:'One-shot byte, timeout, cost and no-credential constraints'},
].map(x=>Object.freeze(x)));
const IDS=CHECKS.map(x=>x.id);
const CHECK_FIELDS=['state','referenceUrl','notes','checkedAt'];
const DRAFT_FIELDS=['version','sourceId','targetKind','proposedUrl','requestMode','checks'];
function exact(value,expected,context){
 if(value===null||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==expected.length||
  Object.keys(value).some(k=>!expected.includes(k))||
  expected.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+context+' fields');
}
function strictUtc(value){
 if(typeof value!=='string'||!DATE_RE.test(value))
  throw new TypeError('Review time must be a strict UTC instant');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid review calendar date');
 return ms;
}
function citation(value){
 if(typeof value!=='string'||value.length>512||value!==value.trim()||
  /[\u0000-\u0020\u007f<>\\]/.test(value))
  throw new TypeError('Source review requires a bounded public Census URL');
 let url;
 try{url=new URL(value);}catch{throw new TypeError('Invalid public URL');}
 if(url.protocol!=='https:'||url.username||url.password||url.port||
  url.search||url.hash||url.href!==value||
  !['www.census.gov','www2.census.gov'].includes(url.hostname)||
  !/^\/[a-zA-Z0-9/_.-]*$/.test(url.pathname)||
  (/\.(?:zip|csv|xlsx?|txt)$/i.test(url.pathname)&&
   url.href!=='https://www2.census.gov/robots.txt'))
  throw new TypeError('Only canonical official Census documentation citations allowed');
 return value;
}
function reviewNote(value){
 return typeof value==='string'&&value===value.trim()&&
  value.length>=30&&value.length<=400&&
  !/[\u0000-\u001f\u007f<>]/.test(value);
}
export function createCbp23AccessPreflightDraft(){
 return {
  version:CBP23_PREFLIGHT_DRAFT_VERSION,
  sourceId:CBP23_PREFLIGHT_TARGET,
  targetKind:'official_2023_state_zip_once',
  proposedUrl:CENSUS_ZIP,
  requestMode:'PLAN_ONLY_NO_NETWORK',
  checks:Object.fromEntries(IDS.map(id=>[id,{
   state:'not_reviewed',referenceUrl:null,notes:null,checkedAt:null,
  }])),
 };
}
function inspectDraft(draft,asOf){
 exact(draft,DRAFT_FIELDS,'preflight draft');
 if(draft.version!==CBP23_PREFLIGHT_DRAFT_VERSION||
  draft.sourceId!==CBP23_PREFLIGHT_TARGET||
  draft.targetKind!=='official_2023_state_zip_once'||
  draft.proposedUrl!==CENSUS_ZIP||
  draft.requestMode!=='PLAN_ONLY_NO_NETWORK')
  throw new TypeError('Unknown source, target or executable request mode');
 exact(draft.checks,IDS,'publisher review checks');
 const findings=[];
 for(const spec of CHECKS){
  const c=draft.checks[spec.id];
  exact(c,CHECK_FIELDS,'review checkpoint');
  if(!['not_reviewed','operator_reported'].includes(c.state))
   throw new TypeError('Manual evidence cannot approve a collector');
  if(c.state==='not_reviewed'){
   if(c.referenceUrl!==null||c.notes!==null||c.checkedAt!==null)
    throw new TypeError('Unreviewed checks must keep null evidence fields');
  }else{
   if(!reviewNote(c.notes))
    throw new TypeError('Review note must explain a specific source finding');
   const time=strictUtc(c.checkedAt);
   if(time>asOf||time<asOf-MAX_AGE_MS)
    throw new TypeError('Human review observation is stale or future');
   citation(c.referenceUrl);
   if(spec.id==='official_archive_listing'&&
    c.referenceUrl!==OFFICIAL_DIR&&c.referenceUrl!==OFFICIAL_RELEASE)
    throw new TypeError('Archive listing evidence must cite the exact official listing');
   if(spec.id==='robots_and_automation_policy'&&
    c.referenceUrl!=='https://www2.census.gov/robots.txt'&&
    c.referenceUrl!==POLICIES)
    throw new TypeError('Robots policy requires an explicit host-specific reference');
  }
  findings.push(Object.freeze({
   id:spec.id,label:spec.label,
   state:c.state,notes:c.notes,referenceUrl:c.referenceUrl,checkedAt:c.checkedAt,
   operatorAssertionOnly:c.state==='operator_reported',
   independentlyVerified:false,permissionGranted:false,
  }));
 }
 return findings;
}
function markdown(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_\x60[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function buildCbp23AccessPreflight({draft,asOf}={}){
 const findings=inspectDraft(draft,strictUtc(asOf));
 const pending=findings.filter(x=>!x.operatorAssertionOnly).map(x=>x.id);
 // Planning limits are not a real network enforcement mechanism.
 const proposal=Object.freeze({
  id:'ONE_OFFICIAL_CBP_2023_STATE_ZIP',
  sourceId:CBP23_PREFLIGHT_TARGET,
  method:'GET',url:CENSUS_ZIP,
  expectedHost:'www2.census.gov',tlsRequired:true,
  exactPathRequired:true,allowQueryParameters:false,
  followRedirects:false,maxRedirects:0,
  maxAttemptsPerAuthorization:1,maxRetries:0,maxConcurrentRequests:1,
  maxArchiveBytes:25165824,maxExpandedCsvBytes:268435456,
  maxSourceRows:1000000,maxSelectedRows:1000,maxProjectedCsvBytes:262144,
  timeoutMs:30000,allowCookies:false,allowAuthenticationHeaders:false,
  allowProxyCredentials:false,scheduledExecution:false,
  archiveSha256ExpectedFromPreviouslyAcceptedLocalFile:LOCAL_SHA256,
  publisherAuthenticatedExpectedDigestAvailable:false,
  proposedMaxOneShotRequests:1,
  activeAuthorizedRequestCount:0,
  executable:false,
 });
 const rights=Object.freeze({
  bulkZipTermsStatus:'UNKNOWN_NEEDS_EXACT_HOST_REVIEW',
  bulkZipAutomatedAccessVerified:false,
  robotsForWww2Status:'NOT_VERIFIED',
  officialPageListsDownload:true,
  officialListingDoesNotGrantAutomatedCrawlingRights:true,
  publicFullDatasetDownloadDocumented:true,
  publicFullDatasetDownloadConfirmsAutomatedAccess:false,
  www2RobotsTxtContentsVerifiedAsOfReview:false,
  unableToRetrieveRobotsDoesNotMeanAllowedOrDisallowed:true,
  automatedBulkDownloadPermissionIndependentlyCleared:false,
  apiTermsCannotAuthorizeBulkArchiveFetch:true,
  citationInstructionsDocumented:true,
  publishedPublisherChecksumLocated:false,
  datasetReleaseByteIdentityVerified:false,
  operatorApprovalForOneGet:false,
 });
 const costs=Object.freeze({
  cloudflareTargetUsdMonthly:5,
  enforceableCloudflareBillingCapPresent:false,
  plannedNewBilledResources:0,
  authorizedNewSpendUsd:0,
  expectedDevGithubActionsOnly:true,
  prospectiveEgressOrExecutionCostNotAudited:true,
  paidLlmOrApiCallsAllowed:0,
  productionD1WritesAllowed:0,
 });
 const api=Object.freeze({
  status:'DEFERRED_REQUIRES_API_KEY_AND_SEPARATE_APPROVAL',
  docsUrl:API_DOC,termsUrl:API_TERMS,
  current2023CbpApiDocsRequireKey:true,
  apiKeyProvided:false,apiKeyRequiredForCurrentDocumentedApi:true,
  apiKeyRegistrationOfficiallyDescribedAsFree:true,
  freeApiKeyDocumentationUrl:FREE_API_KEY_GUIDE,
  apiRequestAllowance:0,APIIsNotArchiveHashAuthentication:true,
  noBusinessReidentification:true,
  attributionNoticeIfUsed:
   'This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.',
 });
 const blockers=[
  ...pending.map(id=>'manual_check_not_reported:'+id),
  'reported_manual_review_never_grants_publisher_access',
  'www2_host_robots_and_bulk_download_access_not_independently_cleared',
  'publisher_archive_byte_hash_and_release_revision_not_authenticated',
  'no_separately_scoped_one_time_user_approval_for_actual_GET',
  'network_cost_and_execution_controls_not_implemented_or_verified',
  'cloudflare_five_dollars_is_a_goal_not_enforced_billing_ceiling',
  'real_census_data_collection_and_production_release_not_authorized',
 ];
 return Object.freeze({
  mode:CBP23_PREFLIGHT_PACKET_MODE,asOf,
  researchBasis:Object.freeze({
   censusArchiveDirectory:OFFICIAL_DIR,censusReleasePage:OFFICIAL_RELEASE,
   censusCitationGuidance:CITATION,censusPolicyIndex:POLICIES,
   censusOpenDataBulkDownloads:OPEN_DATA,
   reviewedPublicBulkDistributionDocumentation:true,
   officialBulkDownloadDoesNotAuthenticateExactZipBytes:true,
   censusApiDocumentation:API_DOC,censusApiTerms:API_TERMS,
   referenceYear:2023,naicsVintage:'2017',publisherReleaseDate:'2025-06-26',
   indexHasDocumentedArchive:true,
   directoryHasSignedChecksum:false,
   independentlyAuthenticatedArchiveHash:false,
   historicalRevisionLedgerComplete:false,
  }),
  proposedTransport:proposal,
  sourcePolicy:rights,
  financialGuard:costs,
  apiAlternative:api,
  findings:Object.freeze(findings),
  humanChecksReported:findings.length-pending.length,
  humanChecksPending:pending.length,
  blockers:Object.freeze(blockers),
  status:'BLOCKED_PREPARED_NONEXECUTABLE_SOURCE_ACCESS_PREFLIGHT',
  requestTransportImplemented:false,
  networkRequestExecuted:false,
  sourcePermissionsIndependentlyCleared:false,
  sourceBytesAuthenticated:false,
  sourceCollectionEnabled:false,
  trustedSourceApproval:false,
  operatorReleaseAuthorized:false,
  productionReady:false,
  publicationEligible:false,
  marketClaimApproved:false,
  automationEnabled:false,
  deployedWorkers:0,cloudflareProductionWrites:0,paidModelCalls:0,
  actualPublisherRequests:0,
 });
}
export function renderCbp23AccessPreflight(packet){
 if(!packet||packet.mode!==CBP23_PREFLIGHT_PACKET_MODE||
  packet.status!=='BLOCKED_PREPARED_NONEXECUTABLE_SOURCE_ACCESS_PREFLIGHT'||
  packet.networkRequestExecuted!==false||
  packet.sourceCollectionEnabled!==false||
  packet.trustedSourceApproval!==false||
  packet.productionReady!==false||
  packet.operatorReleaseAuthorized!==false||
  packet.requestTransportImplemented!==false||
  packet.actualPublisherRequests!==0||
  packet.cloudflareProductionWrites!==0||
  packet.paidModelCalls!==0||
  packet.proposedTransport?.executable!==false||
  packet.proposedTransport?.activeAuthorizedRequestCount!==0||
  packet.proposedTransport?.maxRedirects!==0||
  packet.apiAlternative?.apiRequestAllowance!==0||
  !Array.isArray(packet.findings)||packet.findings.length!==CHECKS.length)
  throw new TypeError('Cannot publish an executable or approved source-access preflight');
 const out=[
  '# CHUCK | BUILD_10J.4 CBP 2023 SOURCE ACCESS PREFLIGHT - BLOCKED','',
  '**Scope:** Official 2023 CBP State ZIP; PREPARATION ONLY',
  '**As-of:** '+markdown(packet.asOf),
  '**Exact future URL:** '+markdown(packet.proposedTransport.url),
  '**Future method:** GET (NOT EXECUTED)',
  '**Active allowed publisher requests:** 0',
  '**Prospective maximum if separately authorized:** 1 total attempt; 0 retries; 0 redirects',
  '**Proposed archive ceiling:** 25165824 bytes; decompressed 268435456 bytes',
  '**Monthly Cloudflare goal:** USD 5, NOT an enforced billing cap','',
  '## Source and access rules','',
  '- Census Open Data expressly directs users to its FTP server for full public datasets.',
  '- That official public download channel is NOT blanket automated-access approval.',
  '- Listing an official bulk ZIP is not approval for unreviewed automated retrieval.',
  '- Exact www2 robots directives were not retrievable in this documentary review: UNKNOWN, not Allow or Disallow.',
  '- www2-host robots/access restrictions: NOT VERIFIED.',
  '- Census Data API terms do not automatically authorize bulk ZIP downloading.',
  '- Current documented CBP API requires an API key; API is NOT in this proposed ZIP request.',
  '- Operator-reported human checks are never actual permission or publisher authenticity.','',
  '## Manual, non-authoritative review checks','',
 ];
 for(const f of packet.findings){
  out.push('- **'+markdown(f.label)+'**: '+(f.operatorAssertionOnly?
   'OPERATOR-REPORTED ONLY':'NOT REVIEWED'));
  if(f.referenceUrl!==null)out.push('  - Reference: '+markdown(f.referenceUrl));
  if(f.notes!==null)out.push('  - Notes: '+markdown(f.notes));
 }
 out.push('','## Blocking issues','');
 for(const b of packet.blockers)out.push('- '+markdown(b));
 out.push('','**NO PUBLISHER GET. NO COLLECTOR. NO PRODUCTION. NO PAID AI/API.**','');
 return out.join('\n');
}
