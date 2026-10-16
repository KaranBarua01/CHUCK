// BUILD_11E — review-only PUBLIC official-document evidence contract.
// Validates an operator-reviewed snapshot of Census *documentation*.
// It is not a live fetch, a DNS/TLS/robots verifier, a rights
// adjudicator, a publisher-signed receipt or source admission.
import {createHash} from 'node:crypto';
import {CENSUS_ZIP,LOCAL_SHA256}
 from './cbp23SourceProvenance.js';
import {createCbp23AccessPreflightDraft,buildCbp23AccessPreflight}
 from './cbp23AccessPreflight.js';

export const PUBLISHED_REVIEW_MODE='chmi-cbp23-documentary-review-offline-11E-v1';
export const PUBLISHED_REVIEW_STATUS='DOCUMENTED_ARCHIVE_PUBLICATION_BUT_ACCESS_AND_BYTES_BLOCKED';
const SCHEMA='chmi-cbp23-external-official-document-evidence-11E-v1';
const DOCS=Object.freeze([
 ['dataset_release','https://www.census.gov/data/datasets/2023/econ/cbp/2023-cbp.html','DOCUMENTED_ON_OFFICIAL_PAGE'],
 ['archive_directory','https://www2.census.gov/programs-surveys/cbp/datasets/2023/','DOCUMENTED_ON_OFFICIAL_INDEX'],
 ['current_reference_year','https://www.census.gov/programs-surveys/cbp/data.html','DOCUMENTED_ON_OFFICIAL_PAGE'],
 ['cbp_methodology','https://www.census.gov/programs-surveys/cbp/technical-documentation/methodology.html','DOCUMENTED_ON_OFFICIAL_PAGE'],
 ['data_citation','https://www.census.gov/about/policies/citation.html','DOCUMENTED_ON_OFFICIAL_PAGE'],
 ['api_terms_only','https://www.census.gov/data/developers/about/terms-of-service.html','DOCUMENTED_VIA_OFFICIAL_SEARCH_INDEX'],
 ['cbp_updates','https://www.census.gov/programs-surveys/cbp/news-updates/updates.html','DOCUMENTED_ON_OFFICIAL_PAGE'],
 ['general_errata','https://www.census.gov/data/errata-notes.html','DYNAMIC_PAGE_INCONCLUSIVE'],
 ['www_robots_different_host','https://www.census.gov/robots.txt','VISIBLE_BUT_DIFFERENT_HOST'],
 ['www2_robots_exact_host','https://www2.census.gov/robots.txt','INACCESSIBLE_TO_REVIEW_BROWSER'],
].map(x=>Object.freeze(x)));
const GATES=Object.freeze([
 'exact_www2_robots_and_automation_rules',
 'static_zip_bulk_access_permission',
 'archive_specific_reuse_and_attribution_conditions',
 'authenticated_original_census_archive_bytes',
 'publisher_signed_archive_checksum_or_controlled_original_custody',
 'exact_release_edition_revision_and_full_errata_history',
 'actual_enforced_network_timeout_size_and_peer_safety',
 'cloudflare_cost_quota_and_spend_review',
 'separate_one_get_operator_authorization',
 'independent_market_evidence_admission_and_survey_comparability',
]);
const DENIAL_FIELDS=Object.freeze([
 'exactArchiveSignedDigestAttested','originalPublisherBytesAuthenticated',
 'originalPublisherEditionAndErrataAuthenticated',
 'realWww2RobotsFetchedAndVerified',
 'staticZipAutomatedDownloadRightsIndependentlyCleared',
 'apiTermsGrantZipCrawlingRights','publisherReleaseRevisionsComplete',
 'local10IHashIsPublisherSignature',
 'externalDocumentReviewGrantsCollection',
 'exactSourceOperatorOneGetApproved',
 'originalZipDownloadedThisBuild',
 'enforceableHardBillingCap','sourceRegistrationAllowed',
 'analystAutoRunAllowed','publicationEligible','miProductionReady',
]);
const ZERO_FIELDS=Object.freeze([
 'totalCollectorPublisherRequests','realCloudflareOperations',
 'd1Writes','workerDeploys','modelCalls','newBilledSpendAuthorizedUsd',
]);
const CONSTANTS=Object.freeze({
 schema:SCHEMA,researchAsOfDateUTC:'2026-10-16',
 researchMethod:'public indexed official-document review only, no ZIP, no real collector, no signed publisher receipt',
 sourceId:'census_cbp_state_2023',
 exactArchiveCandidateUrl:CENSUS_ZIP,
 declaredReferenceYear:2023,declaredNaicsVintage:'2017',
 documentedPublisherReleaseDate:'2025-06-26',
 archiveIndexDisplay:'2025-06-26 08:00; 11M rounded; NOT an authenticated byte checksum',
 requiredOriginalHostPolicyReview:true,
 documentedPublicDistributionPagePresent:true,
 proposedZipMaxBytes:25165824,proposedTimeoutMs:30000,
 proposedMaxAttempts:1,proposedRetries:0,proposedRedirects:0,
 proposedCloudflareTargetUsdMonthly:5,
 nextDecision:'CONTINUE_HUMAN_SOURCE_RIGHTS_AND_ORIGINAL_RELEASE_EVIDENCE_REVIEW_ONLY',
});
const EVIDENCE_FIELDS=['id','url','observation','conclusion'];
const GATE_FIELDS=['id','status','independentlyCleared'];
const FIELDS=[
 ...Object.keys(CONSTANTS),'publisherDocuments','authorizationGates',
 ...DENIAL_FIELDS,...ZERO_FIELDS,
];
function exact(record,keys,label){
 if(!record||typeof record!=='object'||Array.isArray(record)||
  Object.keys(record).length!==keys.length||
  Object.keys(record).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(record,k)))
  throw new TypeError('Invalid '+label+' structure');
}
function sha256(value){
 return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
/**
 * This function checks the *local structure and non-promotable status*
 * of written notes. It does NOT verify the linked websites in real time.
 */
export function inspectCbp23OfficialDocumentEvidence(review){
 exact(review,FIELDS,'11E external-document review packet');
 for(const [field,required] of Object.entries(CONSTANTS))
  if(review[field]!==required)
   throw new TypeError('11E documentary source claim or proposed limit changed: '+field);
 for(const key of DENIAL_FIELDS)
  if(review[key]!==false)
   throw new TypeError('11E cannot grant independent publisher trust or rights: '+key);
 for(const key of ZERO_FIELDS)
  if(review[key]!==0)
   throw new TypeError('11E cannot execute or authorize billed operations: '+key);
 if(!Array.isArray(review.publisherDocuments)||
  review.publisherDocuments.length!==DOCS.length)
  throw new TypeError('11E requires ten exact official-document observations');
 for(let i=0;i<DOCS.length;i++){
  const record=review.publisherDocuments[i],expected=DOCS[i];
  exact(record,EVIDENCE_FIELDS,'original publisher-document observation');
  if(record.id!==expected[0]||record.url!==expected[1]||
   record.observation!==expected[2]||
   typeof record.conclusion!=='string'||
   record.conclusion.trim()!==record.conclusion||
   record.conclusion.length<70||record.conclusion.length>650||
   /[\x00-\x1f\x7f<>]/.test(record.conclusion))
   throw new TypeError('11E source host/URL, evidence class or note was rewritten');
  const u=new URL(record.url);
  if(u.protocol!=='https:'||u.username||u.password||
   u.search||u.hash||u.port||
   !['www.census.gov','www2.census.gov'].includes(u.hostname)||
   /\.(zip|csv|pdf|xlsx?)$/i.test(u.pathname))
   throw new TypeError('11E document source is not approved review-only URL');
 }
 if(!Array.isArray(review.authorizationGates)||
  review.authorizationGates.length!==GATES.length)
  throw new TypeError('11E missing exact unreleased external-evidence gates');
 for(let i=0;i<GATES.length;i++){
  const gate=review.authorizationGates[i];
  exact(gate,GATE_FIELDS,'11E original publisher gate');
  if(gate.id!==GATES[i]||gate.status!=='BLOCKED'||
   gate.independentlyCleared!==false)
   throw new TypeError('11E original publisher policy gate may not be cleared');
 }
 const policy=buildCbp23AccessPreflight({
  draft:createCbp23AccessPreflightDraft(),
  asOf:'2026-10-16T00:00:00Z',
 });
 if(policy.sourcePermissionsIndependentlyCleared!==false||
  policy.operatorReleaseAuthorized!==false||
  policy.sourcePolicy.robotsForWww2Status!=='NOT_VERIFIED'||
  policy.proposedTransport.url!==CENSUS_ZIP||
  policy.proposedTransport.maxArchiveBytes!==25165824||
  policy.proposedTransport.timeoutMs!==30000||
  policy.proposedTransport.executable!==false||
  policy.proposedTransport.archiveSha256ExpectedFromPreviouslyAcceptedLocalFile!==LOCAL_SHA256||
  policy.financialGuard.enforceableCloudflareBillingCapPresent!==false||
  policy.actualPublisherRequests!==0)
  throw new TypeError('11E conflicts with the frozen Census 10J source access constraints');
 const material={
  mode:PUBLISHED_REVIEW_MODE,status:PUBLISHED_REVIEW_STATUS,
  researchAsOfDateUTC:review.researchAsOfDateUTC,
  sourceId:review.sourceId,officialArchiveCandidateUrl:CENSUS_ZIP,
  recordCount:DOCS.length,requiredUnresolvedGates:GATES.length,
  officialReferenceYear:2023,declaredNaicsVintage:'2017',
  documentedPublisherReleaseDate:'2025-06-26',
  originalPublisherBytesAuthenticated:false,
  currentWww2RobotsAccessVerified:false,
  originalArchiveEditionAuthenticated:false,
  bulkZipRightsCleared:false,
  officialReleaseErrataChainComplete:false,
  rightToFetchApproved:false,
  sourcePublicationApproved:false,
  reporterWebsiteContentNotCryptographicCensusReceipt:true,
  originalZipDownloaded:false,
  collectorRequests:0,productionD1Writes:0,
  cloudflareDeploys:0,newSpendUsd:0,aiCalls:0,
 };
 material.localDocumentFingerprintSha256=sha256(review);
 return Object.freeze(material);
}
export function renderCbp23OfficialDocumentEvidence(review,report){
 const r=inspectCbp23OfficialDocumentEvidence(review);
 if(!report||Object.keys(r).some(k=>report[k]!==r[k])||
  Object.keys(report).length!==Object.keys(r).length)
  throw new TypeError('Only an unchanged blocked official-document review may be rendered');
 return [
  '# CHUCK BUILD_11E | Published Census source policy review — BLOCKED','',
  '**Review date UTC:** '+r.researchAsOfDateUTC,
  '**Public original archive listing:** DOCUMENTED (ZIP not accessed)',
  '**www2 archive robots:** NOT ACCESSIBLE to review browser',
  '**www robots:** DIFFERENT HOST, not www2 permission',
  '**Static ZIP automated access and rights:** NOT INDEPENDENTLY CLEARED',
  '**Publisher checksum, actual ZIP bytes, full revision/errata:** NOT AUTHENTICATED',
  '**Documentation entries / blocked gates:** '+r.recordCount+' / '+r.requiredUnresolvedGates,
  '**One-shot GET authorization:** ZERO',
  '**$5 monthly planning target:** NOT A HARD BILLING CAP',
  '**Local document fingerprint (NOT publisher signature):** '+
    r.localDocumentFingerprintSha256,
  '','## Official documents and scope','',
  ...review.publisherDocuments.map(x=>'- '+x.id+': '+x.url+
   ' ['+x.observation+'] — '+x.conclusion),
  '','**No ZIP fetch, collector activation, D1 write, AI, Cloudflare deployment or LYNX change.**','',
 ].join('\n');
}
