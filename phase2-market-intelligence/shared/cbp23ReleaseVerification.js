// BUILD_10J.3 - zero-network Census CBP release receipt assessment.
// A hand-entered HTTP receipt is an UNTRUSTED operator observation, not proof
// of actual TLS transport, Census file identity, source rights or approval.
import {CENSUS_ZIP,LOCAL_SHA256} from './cbp23SourceProvenance.js';

export const CBP23_RELEASE_RECEIPT_VERSION='chmi-cbp23-operator-release-receipt-v1';
export const CBP23_RELEASE_PLAN_MODE='chmi-cbp23-release-verification-plan-v1';
const SOURCE_ID='census_cbp_state_2023';
const REVIEW_DATE='2026-10-14';
const RELEASE_PAGE='https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html';
const DIRECTORY='https://www2.census.gov/programs-surveys/cbp/datasets/2023/';
const API_TERMS='https://www.census.gov/data/developers/about/terms-of-service.html';
const API_LIMITS='https://www.census.gov/data/developers/guidance/api-user-guide/query-components.html';
const CITATION='https://www.census.gov/about/policies/citation.html';
const NEWS='https://www.census.gov/programs-surveys/cbp/news-updates/updates.html';
const DATA='https://www.census.gov/programs-surveys/cbp/data.html';
const DOCS=[RELEASE_PAGE,DIRECTORY,API_TERMS,API_LIMITS,CITATION,NEWS,DATA];
const SHA=/^[a-f0-9]{64}$/;
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const MAX_AGE=180*86400000;
export const CBP23_RECEIPT_MAX_ARCHIVE_BYTES=25165824;
const FIELDS=['version','sourceId','requestMethod','requestUrl','observationState',
 'observedFinalUrl','observedAt','httpStatus','archiveByteCount','archiveSha256',
 'httpEtag','httpLastModified','supportingReferenceUrl','notes'];
function exact(value,keys,context){
 if(value===null||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==keys.length||
  Object.keys(value).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+context+' fields');
}
function utc(value){
 if(typeof value!=='string'||!UTC.test(value))
  throw new TypeError('Strict UTC time required');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid calendar timestamp');
 return ms;
}
function publicCensusReference(value){
 if(typeof value!=='string'||value.length>512||value!==value.trim()||
  /[\u0000-\u0020\u007f<>]/.test(value))
  throw new TypeError('Invalid public Census citation');
 let u;
 try{u=new URL(value);}catch{throw new TypeError('Invalid citation URL');}
 if(u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash||
  u.href!==value||!['www.census.gov','www2.census.gov'].includes(u.hostname))
  throw new TypeError('Only canonical public Census HTTPS references are accepted');
 if(!DOCS.includes(value))throw new TypeError('Unreviewed or raw dataset URL as receipt citation');
 return value;
}
function note(value){
 return typeof value==='string'&&value===value.trim()&&
  value.length>=30&&value.length<=400&&
  !/[\u0000-\u001f\u007f<>]/.test(value);
}
function httpHeader(value){
 return value===null||
  typeof value==='string'&&value.length>=2&&value.length<=128&&
  !/[\u0000-\u001f\u007f<>]/.test(value);
}
function rfc1123(value){
 if(value===null)return null;
 if(typeof value!=='string'||value.length>36)
  throw new TypeError('Invalid HTTP Last-Modified header');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||new Date(ms).toUTCString()!==value)
  throw new TypeError('Last-Modified must be exact RFC1123 UTC');
 return ms;
}
export function createCbp23ReleaseReceiptDraft(){
 return {
  version:CBP23_RELEASE_RECEIPT_VERSION,sourceId:SOURCE_ID,
  requestMethod:'GET',requestUrl:CENSUS_ZIP,
  observationState:'not_collected',
  observedFinalUrl:null,observedAt:null,httpStatus:null,
  archiveByteCount:null,archiveSha256:null,httpEtag:null,httpLastModified:null,
  supportingReferenceUrl:null,notes:null,
 };
}
function validateReceipt(receipt,asOfMs){
 exact(receipt,FIELDS,'release receipt');
 if(receipt.version!==CBP23_RELEASE_RECEIPT_VERSION||
  receipt.sourceId!==SOURCE_ID||receipt.requestMethod!=='GET'||
  receipt.requestUrl!==CENSUS_ZIP)
  throw new TypeError('Wrong Census state ZIP receipt identity');
 if(receipt.observationState==='not_collected'){
  for(const field of FIELDS.slice(5))
   if(receipt[field]!==null)
    throw new TypeError('No HTTP observations permitted in uncollected draft');
  return {state:'NOT_COLLECTED',localShaComparison:'NO_OPERATOR_RECEIPT'};
 }
 if(receipt.observationState!=='operator_reported')
  throw new TypeError('Receipts cannot assert verified/approved publisher transport');
 if(receipt.observedFinalUrl!==CENSUS_ZIP||
  receipt.httpStatus!==200||
  !Number.isSafeInteger(receipt.archiveByteCount)||
  receipt.archiveByteCount<1024||
  receipt.archiveByteCount>CBP23_RECEIPT_MAX_ARCHIVE_BYTES||
  typeof receipt.archiveSha256!=='string'||!SHA.test(receipt.archiveSha256))
  throw new TypeError('Reported receipt must be one bounded HTTP 200 Census ZIP with no redirects');
 const when=utc(receipt.observedAt);
 if(when>asOfMs||when<asOfMs-MAX_AGE)
  throw new TypeError('Transport observation must be recent, not future');
 if(!httpHeader(receipt.httpEtag))
  throw new TypeError('Unsafe HTTP ETag');
 const lastModified=rfc1123(receipt.httpLastModified);
 if(lastModified!==null&&lastModified>when+86400000)
  throw new TypeError('Publisher Last-Modified cannot be after receipt observation');
 publicCensusReference(receipt.supportingReferenceUrl);
 if(!note(receipt.notes))
  throw new TypeError('Reported receipt needs explanatory notes');
 return {
  state:'OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED',
  localShaComparison:receipt.archiveSha256===LOCAL_SHA256?
   'OPERATOR_REPORTED_BYTES_HASH_MATCH_LOCAL_10I':
   'OPERATOR_REPORTED_BYTES_HASH_DIFFER_FROM_LOCAL_10I',
 };
}
function markdown(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_\x60[\]()|])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
export function buildCbp23ReleaseVerificationPlan({receipt,asOf}={}){
 const result=validateReceipt(receipt,utc(asOf));
 const pathways=Object.freeze([
  Object.freeze({
   id:'OFFICIAL_SIGNED_DIGEST',status:'NOT_VERIFIED',
   requirement:'An independently attested Census-published signature or checksum for EXACT cbp23st.zip release bytes; not located in documents reviewed',
   whyNotReady:'No publisher-signed checksum/manifest was located in reviewed sources; operator text cannot attest its origin',
   executesNetwork:false,
  }),
  Object.freeze({
   id:'CONTROLLED_OFFICIAL_HTTPS_RETRIEVAL',status:'REQUIRES_SEPARATE_OPERATOR_APPROVAL',
   requirement:'Separately approved single bounded HTTPS GET pinned to exact www2 Census archive URL, no redirects, size <=24 MiB, original response hash and acquisition log; compare hashes to prior local bytes',
   whyNotReady:'Publisher-data fetch is explicitly disallowed in present scope and no trusted acquisition receipt exists',
   executesNetwork:false,
  }),
  Object.freeze({
   id:'CENSUS_API_SPOT_CHECK',status:'CORROBORATION_ONLY_UNAPPROVED',
   requirement:'Separately scoped official API access, correct 2023 CBP measures/NAICS/geography and suppression flags, non-identification, Census API attribution and published rate limits',
   whyNotReady:'Current 2023 CBP API docs require an API key. A separate key-authorized content check is not cryptographic proof of ZIP bytes; requests are not authorized',
   executesNetwork:false,
  }),
 ]);
 const warnings=[
  'directory_2025_06_26_date_and_rounded_size_are_not_signed_release_bytes',
  'release_version_or_revision_and_errata_history_not_authenticated',
  'census_archive_sha256_or_signed_manifest_not_located_in_reviewed_pages',
  'operator_reported_http_receipts_do_not_authenticate_tls_or_publisher',
  'api_terms_do_not_automatically_govern_bulk_zip_access',
  'never_reidentify_individual_businesses_using_census_api_data',
  'no_2017_2022_naics_crosswalk_or_current_year_growth_inference',
  'publisher_fetch_and_production_gates_remain_disabled',
 ];
 if(result.state==='NOT_COLLECTED')
  warnings.unshift('no_independently_observed_archive_retrieval_receipt');
 else if(result.localShaComparison.includes('DIFFER'))
  warnings.unshift('reported_hash_conflicts_with_operator_local_10i_archive');
 else warnings.unshift('reported_hash_match_is_not_independently_attested');
 return Object.freeze({
  mode:CBP23_RELEASE_PLAN_MODE,
  asOf,sourceId:SOURCE_ID,
  officialEdition:Object.freeze({
   publisher:'U.S. Census Bureau',referenceYear:2023,naicsVintage:'2017',
   releaseDate:'2025-06-26',
   archiveUrl:CENSUS_ZIP,
   officialDirectory:DIRECTORY,directoryLastModifiedDisplayed:'2025-06-26 08:00',
   directorySizeDisplayed:'11M',releasePage:RELEASE_PAGE,
   news:NEWS,dataPage:DATA,reviewDate:REVIEW_DATE,
   directoryMetadataProofOfBytes:false,completeRevisionLedgerAvailable:false,
   authoritativePublishedChecksumFoundInReviewedMaterials:false,
  }),
  operatorLocal10I:Object.freeze({
   source:'prior operator accepted local file; not freshly read here',
   zipSha256:LOCAL_SHA256,rowsInspected:348204,
   cryptographicallyAuthenticatedToCensus:false,
  }),
  reportedReceipt:Object.freeze({
   state:result.state,requestUrl:receipt.requestUrl,
   asOfReceipt:receipt.observedAt,
   reportedHttpStatus:receipt.httpStatus,reportedEtag:receipt.httpEtag,
   reportedLastModified:receipt.httpLastModified,
   reportedArchiveSize:receipt.archiveByteCount,
   reportedSha256:receipt.archiveSha256,
   localShaComparison:result.localShaComparison,
   independentlyAttestedTransport:false,authenticationWeight:'UNTRUSTED_HUMAN_REPORT_ONLY',
  }),
  pathways,
  policy:Object.freeze({
   apiTermsUrl:API_TERMS,apiLimitsUrl:API_LIMITS,citationUrl:CITATION,
   apiAppNoticeRequiredIfUsingApi:
    'This product uses the Census Bureau Data API but is not endorsed or certified by the Census Bureau.',
   apiProhibitsReidentifyingBusinesses:true,
   apiUseMustNotImplyCensusEndorsement:true,
   apiUnkeyedDocumentationCeilingPerIpDaily:0,
   current2023CbpApiDocumentationRequiresKey:true,
   apiKeyConfiguredForChuck:false,
   apiKeyUsageAuthorized:false,
   apiRequestsApprovedForChuck:0,
   bulkZipAuthorizationNotEstablishedByApiTerms:true,
   publisherOutreachAllowed:false,paidProviderAllowed:false,
  }),
  warnings:Object.freeze(warnings),
  status:'VERIFY_RELEASE_BYTES_AND_RIGHTS_BEFORE_SOURCE_TRUST',
  archiveBytesAuthenticated:false,sourceReleaseAuthenticated:false,
  trustedSourceApproval:false,sourceCollectionEnabled:false,
  productionReady:false,marketPublicationEligible:false,
  independentCorroborationVerified:false,
  companyReidentificationAllowed:false,
  automatedPublisherRequests:0,cloudflareProductionWrites:0,modelCalls:0,
  realWorldComparisonPerformed:false,
 });
}
export function renderCbp23ReleaseVerificationPlan(packet){
 if(!packet||packet.mode!==CBP23_RELEASE_PLAN_MODE||
  packet.status!=='VERIFY_RELEASE_BYTES_AND_RIGHTS_BEFORE_SOURCE_TRUST'||
  packet.archiveBytesAuthenticated!==false||
  packet.sourceReleaseAuthenticated!==false||
  packet.trustedSourceApproval!==false||
  packet.sourceCollectionEnabled!==false||
  packet.productionReady!==false||
  packet.marketPublicationEligible!==false||
  packet.automatedPublisherRequests!==0||
  packet.cloudflareProductionWrites!==0||
  packet.modelCalls!==0||
  !Array.isArray(packet.pathways)||packet.pathways.length!==3||
  packet.pathways.some(p=>p.executesNetwork!==false))
  throw new TypeError('Only blocked, zero-network edition verification plans may be rendered');
 const out=[
  '# CHUCK | BUILD_10J.3 Census 2023 State ZIP release verification - BLOCKED','',
  '**As of:** '+markdown(packet.asOf),
  '**Census archive (listed only):** '+markdown(packet.officialEdition.archiveUrl),
  '**Reference year/vintage:** 2023 / 2017 NAICS',
  '**Publisher release:** June 26, 2025',
  '**Official listing date/rounded size:** 2025-06-26 08:00 / 11M (not signed)', '',
  '## Evidence vs authentication','',
  '- Prior local ZIP SHA256: '+packet.operatorLocal10I.zipSha256,
  '- Manual transport observation: '+markdown(packet.reportedReceipt.state),
  '- Receipt hash comparison: '+markdown(packet.reportedReceipt.localShaComparison),
  '- Neither the directory metadata nor a manual receipt authenticates Census-issued bytes.',
  '- Exact revision/errata history remains unverified.','',
  '## Release verification paths (NO network execution)','',
 ];
 for(const p of packet.pathways){
  out.push('- **'+markdown(p.id)+'** — '+markdown(p.status),
   '  - Requires: '+markdown(p.requirement),
   '  - Blocker: '+markdown(p.whyNotReady));
 }
 out.push('','## Source policy and barriers','',
  '- Census API ToS forbids identifying individual businesses from published API data.',
  '- If an application uses the Census API, the specified non-endorsement notice is required.',
  '- Current Census CBP API documentation requires a key; none configured or approved.',
  '- Published generic API query limits are not permission to run CHUCK requests.',
  '- API terms and rate guidance are NOT an unqualified licence for bulk ZIP crawling.',
  '- NO collection, source trust, D1, Cloudflare, paid models or market-thesis publication.','',
  '## Blockers','');
 for(const w of packet.warnings)out.push('- '+markdown(w));
 out.push('','**STATUS: OFFLINE REVIEW ONLY; ARCHIVE NOT AUTHENTICATED.**','');
 return out.join('\n');
}
