// BUILD_10Z: Original local CBP archive custody, not publisher authentication.
// Composes accepted BUILD_10I ZIP streaming/CRC and 10H statistical parsing
// with BUILD_10J manual release receipt and independent local hash computation.
// ZERO network, worker, database, deployment, source approval, or model calls.
import {parseOfflineIndustryStatistics} from './offlineIndustryStatistics.js';
import {projectCbp23Zip,CBP23_ZIP_MAX_BYTES,CBP23_CANONICAL_URL}
 from './cbp23ZipOffline.js';
import {LOCAL_SHA256} from './cbp23SourceProvenance.js';
import {
 buildCbp23ReleaseVerificationPlan,createCbp23ReleaseReceiptDraft,
} from './cbp23ReleaseVerification.js';

export const CBP23_CUSTODY_MODE='chmi-cbp23-original-local-custody-v1';
export const CBP23_CUSTODY_STATUS='LOCAL_INTEGRITY_ONLY_PUBLISHER_NOT_AUTHENTICATED';
const REQUIRED=['archiveBytes','asOf','codes','states','receipt'];
const HASH=/^[0-9a-f]{64}$/;
function exact(value,names,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==names.length||
  names.some(k=>!Object.hasOwn(value,k))||
  Object.keys(value).some(k=>!names.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
/**
 * Original archive bytes must be supplied by a trusted local CLI file read,
 * NOT an HTTP user request or arbitrary "verified" metadata packet.
 *
 * Even the exact local 10I SHA-256 cannot prove that the archive ever came
 * from Census. A claimed receipt can show local agreement only.
 */
export async function inspectOfflineCbp23Custody(input){
 exact(input,REQUIRED,'offline custody request');
 if(!Buffer.isBuffer(input.archiveBytes)||input.archiveBytes.length<104||
  input.archiveBytes.length>CBP23_ZIP_MAX_BYTES)
  throw new TypeError('Census ZIP must be a bounded local Buffer');
 const receipt=input.receipt===null?
  createCbp23ReleaseReceiptDraft():input.receipt;
 const release=buildCbp23ReleaseVerificationPlan({
  receipt,asOf:input.asOf,
 });
 if(release.sourceId!=='census_cbp_state_2023'||
  release.officialEdition.archiveUrl!==CBP23_CANONICAL_URL||
  release.archiveBytesAuthenticated!==false||
  release.sourceReleaseAuthenticated!==false||
  release.automatedPublisherRequests!==0)
  throw new TypeError('Census release receipt crossed its no-trust boundary');
 // Recompute local archive SHA-256, inflate under existing stream bounds,
 // verify complete CSV CRC and original 73-column layout.
 const projection=await projectCbp23Zip(input.archiveBytes,{
  codes:input.codes,states:input.states,asOf:input.asOf,
 });
 // Reuse 10H for strict selected six-digit industry, noise flags,
 // suppressed values and duplicate state/industry rejection.
 const statistics=parseOfflineIndustryStatistics(projection.projectedCsvBytes,{
  dataset:'cbp_state_2023',referenceYear:2023,
  naicsVintage:'2017',naicsCodes:input.codes,asOf:input.asOf,
 });
 if(projection.origin!=='operator_local_zip_unverified'||
  projection.recordLayoutMatchesPublishedDictionary!==true||
  projection.publisherBytesAuthenticated!==false||
  projection.releaseVersionVerified!==false||
  statistics.publisherBytesAuthenticated!==false||
  statistics.releaseDateAuthenticated!==false||
  projection.ZIP.localZipSha256===undefined||
  !HASH.test(projection.ZIP.localZipSha256)||
  !HASH.test(projection.fullCsvSha256)||
  statistics.localFileSha256!==projection.projectedCsvSha256)
  throw new TypeError('Offline parsed archive or statistical lineage invalid');
 const sha=projection.ZIP.localZipSha256;
 const claimed=release.reportedReceipt;
 const observed=claimed.state==='OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED';
 if(!['NOT_COLLECTED','OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED']
  .includes(claimed.state))
  throw new TypeError('No publisher-trusted receipts are accepted');
 const sizeMatched=observed?
  claimed.reportedArchiveSize===input.archiveBytes.length:null;
 const digestMatched=observed?
  claimed.reportedSha256===sha:null;
 const anchorMatched=sha===LOCAL_SHA256;
 const blockers=[
  'archive_bytes_were_supplied_locally_not_captured_by_trusted_publisher_transport',
  'published_census_checksum_or_signature_has_not_been_authenticated',
  'release_revision_and_complete_errata_chain_are_unverified',
  'www2_census_host_robots_bulk_access_and_reuse_rights_not_cleared',
  'operator_reported_http_headers_and_url_cannot_authenticate_tls_or_original_origin',
  'local_zip_crc_and_csv_layout_do_not_prove_publisher_authenticity',
  'suppression_noise_and_2017_naics_are_historical_not_current_demand',
  'no_independent_same_release_copy_or_chain_of_custody_attested',
  'no_publisher_request_or_source_admission_is_authorized',
 ];
 if(!anchorMatched)blockers.push(
  'local_zip_hash_differs_from_previously_inspected_10i_copy');
 else blockers.push('local_zip_matches_10i_hash_but_not_independently_attested');
 if(!observed)blockers.push('no_operator_reported_http_receipt');
 else{
  if(!digestMatched)blockers.push('operator_reported_digest_differs_from_actual_local_bytes');
  if(!sizeMatched)blockers.push('operator_reported_size_differs_from_actual_local_bytes');
  if(digestMatched&&sizeMatched)blockers.push(
   'operator_receipt_agreement_is_only_local_text_comparison');
 }
 return Object.freeze({
  mode:CBP23_CUSTODY_MODE,status:CBP23_CUSTODY_STATUS,
  asOf:input.asOf,
  archive:Object.freeze({
   declaredPublisher:'U.S. Census Bureau',
   exactCandidateUrl:CBP23_CANONICAL_URL,
   localArchiveBytes:input.archiveBytes.length,
   locallyComputedZipSha256:sha,
   accepted10ILocalSha256:LOCAL_SHA256,
   matches10ILocalCopy:anchorMatched,
   archiveMember:projection.ZIP.entryName,
   memberCompression:projection.ZIP.compression,
   compressedBytes:projection.ZIP.compressedBytes,
   expandedBytes:projection.ZIP.expandedBytes,
   archiveMemberCrcVerified:true,
   strictOriginalCsvLayoutVerified:true,
   locallyComputedFullCsvSha256:projection.fullCsvSha256,
   locallyComputedFullCsvCrc32:projection.fullCsvCRC32,
   locallyComputedProjectedCsvSha256:statistics.localFileSha256,
   scannedCsvRows:projection.csvDataRowsInspected,
   matchedTotalsRows:statistics.matchedRecordCount,
   selectedCodes:Object.freeze([...projection.selectedCodes]),
   selectedStates:Object.freeze([...projection.selectedStates]),
   declaredReferenceYear:2023,declaredNaicsVintage:'2017',
   publisherOriginIndependentlyAttested:false,
   officialReleaseRevisionAuthenticated:false,
  }),
  claimedReceipt:Object.freeze({
   status:claimed.state,
   operatorReportedArchiveSha256:claimed.reportedSha256,
   operatorReportedArchiveSize:claimed.reportedArchiveSize,
   operatorReportedHttpStatus:claimed.reportedHttpStatus,
   hashEqualsActualLocalBytes:digestMatched,
   sizeEqualsActualLocalBytes:sizeMatched,
   independentTransportAuthentication:false,
  }),
  dataInterpretation:Object.freeze({
   sourceDataYear:2023,naicsVintage:'2017',
   checkedSelectedRows:statistics.matchedRecordCount,
   suppressedSelectedRows:statistics.rows.filter(r=>r.suppressionApplied).length,
   noMissingValueTreatedAsZero:true,
   dataPublisherOriginVerified:false,comparabilityTo2022NaicsVerified:false,
   independentGrowthConclusions:0,
  }),
  blockers:Object.freeze(blockers),
  publisherBytesAuthenticated:false,
  releaseVersionAuthenticated:false,sourceRightsApproved:false,
  sourceCollectionEnabled:false,publicationEligible:false,
  currentMarketGrowthEstablished:false,analystAutoRunAllowed:false,
  trustedSourceApproval:false,productionReady:false,
  networkRequests:0,automatedPublisherRequests:0,d1Writes:0,
  cloudflareWrites:0,modelCalls:0,
 });
}
function safe(x){
 return String(x).replace(/\\/g,'\\\\').replace(/[*_|[\]()]/g,'\\$&')
  .replace(/[\x60<>|\r\n]/g,' ').slice(0,250);
}
export function renderOfflineCbp23Custody(packet){
 const flags=['publisherBytesAuthenticated','releaseVersionAuthenticated',
  'sourceRightsApproved','sourceCollectionEnabled','publicationEligible',
  'currentMarketGrowthEstablished','analystAutoRunAllowed',
  'trustedSourceApproval','productionReady'];
 if(!packet||packet.mode!==CBP23_CUSTODY_MODE||
  packet.status!==CBP23_CUSTODY_STATUS||
  flags.some(k=>packet[k]!==false)||
  packet.networkRequests!==0||packet.automatedPublisherRequests!==0||
  packet.d1Writes!==0||packet.cloudflareWrites!==0||packet.modelCalls!==0||
  packet.archive?.publisherOriginIndependentlyAttested!==false||
  packet.archive?.officialReleaseRevisionAuthenticated!==false||
  packet.dataInterpretation?.dataPublisherOriginVerified!==false||
  packet.claimedReceipt?.independentTransportAuthentication!==false||
  packet.archive?.archiveMemberCrcVerified!==true||
  packet.archive?.strictOriginalCsvLayoutVerified!==true||
  !Array.isArray(packet.blockers)||packet.blockers.length<5||
  !HASH.test(packet.archive?.locallyComputedZipSha256??'')||
  !HASH.test(packet.archive?.locallyComputedFullCsvSha256??''))
  throw new TypeError('Only blocked, computed local integrity receipts may be rendered');
 const a=packet.archive,c=packet.claimedReceipt;
 const out=[
  '# CHUCK | Census CBP 2023 local ZIP custody — NOT PUBLISHER AUTHENTICATED','',
  '**Dataset:** 2023 State County Business Patterns ZIP (2017 NAICS)',
  '**Candidate source:** '+safe(a.exactCandidateUrl),
  '**Original local ZIP SHA256 (computed):** '+a.locallyComputedZipSha256,
  '**Local ZIP SHA256 matches prior 10I copy:** '+(a.matches10ILocalCopy?'YES':'NO'),
  '**ZIP member CRC and full CSV layout:** VERIFIED LOCALLY',
  '**Full CSV SHA256 (computed):** '+a.locallyComputedFullCsvSha256,
  '**Operator-reported transport receipt:** '+safe(c.status),
  '**Reported hash matches actual local bytes:** '+
   (c.hashEqualsActualLocalBytes===null?'NOT REPORTED':
    c.hashEqualsActualLocalBytes?'YES':'NO'),
  '**Reported size matches actual local bytes:** '+
   (c.sizeEqualsActualLocalBytes===null?'NOT REPORTED':
    c.sizeEqualsActualLocalBytes?'YES':'NO'),
  '**Source identity/rights/release authenticated:** NO',
  '**Publication or live collector eligibility:** NO','',
  '## Original-byte and release blockers','',
 ];
 for(const warning of packet.blockers)out.push('- '+safe(warning));
 out.push('','**NO live Census download, D1 write, Worker deploy, AI or MI website change.**','');
 return out.join('\n');
}
