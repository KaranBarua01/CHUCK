// BUILD_11B — recomputed, non-promoting synthetic capture -> source lineage.
// Original 10Y and original 11A inputs ONLY. No user-supplied reports,
// source promotion, publisher fetch, real TLS, D1, Worker or model calls.
import {createHash} from 'node:crypto';
import {
 assessOfflineSourceAdmission,SOURCE_ADMISSION_MODE,SOURCE_ADMISSION_STATUS,
} from './offlineSourceAdmission.js';
import {
 inspectSyntheticCbp23Capture,SYNTH_CAPTURE_MODE,SYNTH_CAPTURE_STATUS,
} from './simulatedCbp23Capture.js';
import {CENSUS_ZIP,LOCAL_SHA256} from './cbp23SourceProvenance.js';

export const OFFLINE_CAPTURE_LINEAGE_MODE='chmi-offline-simulated-capture-lineage-v1';
export const OFFLINE_CAPTURE_LINEAGE_STATUS='BLOCKED_SIMULATED_CENSUS_SOURCE_NOT_ADMITTED';
const INPUT_FIELDS=['admissionInput','captureFixture'];
const CAPTURE_FIELDS=['request','response','asOf','codes','states'];
const SHA=/^[a-f0-9]{64}$/;
const DISABLED=[
 'sourceIdentityVerified','publisherBytesAuthenticated',
 'publisherReleaseAuthenticated','sourceRightsApproved',
 'verifiedIndependentSource','sourceAdmitted',
 'dataPublicationEligible','currentMarketGrowthEstablished',
 'crossDatasetComparabilityVerified','collectorEnabled',
 'analystAutoRunAllowed','productionReady','lynxConnectionEnabled',
 'actualTransportProvenanceAuthenticated',
];
function exact(x,keys,label){
 if(!x||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  keys.some(k=>!Object.hasOwn(x,k))||
  Object.keys(x).some(k=>!keys.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
// SHA256 is just a reproducible local fingerprint, not a MAC,
// publisher signature, trusted timestamp or attestation of origin.
function fingerprint(record){
 const facts={
  mode:record.mode,asOf:record.asOf,
  sourceId:record.censusArchive.sourceId,
  censusUrl:record.censusArchive.canonicalCandidateUrl,
  simulatedSha256:record.censusArchive.syntheticZipSha256,
  simulatedCsvSha256:record.censusArchive.syntheticCsvSha256,
  accepted10ILocalSha256:record.censusArchive.operator10IZipSha256,
  simulatedSize:record.censusArchive.syntheticArchiveBytes,
  priorCopyEqual:record.censusArchive.simulatedZipMatches10ILocalBytes,
  receiptState:record.operatorReceipt.state,
  receiptDigestComparedToSimulation:record.operatorReceipt.hashComparedToSimulation,
  receiptSizeComparedToSimulation:record.operatorReceipt.sizeComparedToSimulation,
  qcewHashes:record.qcewHistoricalData.localSha256,
  qcewYears:record.qcewHistoricalData.referenceYears,
  qcewVintage:record.qcewHistoricalData.naicsVintage,
  pendingRegistrySourceIds:record.researchLedger.pendingRegistrySourceIds,
  inheritedHumanTaskIds:record.researchLedger.inheritedHumanTaskIds,
 };
 return createHash('sha256').update(JSON.stringify(facts)).digest('hex');
}
export async function buildOfflineSimulatedCaptureLineage(input){
 exact(input,INPUT_FIELDS,'capture/admission bridge');
 exact(input.captureFixture,CAPTURE_FIELDS,'original capture fixture');
 // 10Y validates ORIGINAL 10K, 10J, 10L, 10W and 10X inputs.
 // 11A validates ORIGINAL in-memory response frames via 10Z and 10J.
 // Neither trusts caller-created summary reports or approval booleans.
 const admission=assessOfflineSourceAdmission(input.admissionInput);
 if(input.captureFixture.asOf!==admission.asOf)
  throw new TypeError('Census fixture and source-admission snapshot UTC timestamps differ');
 const simulated=await inspectSyntheticCbp23Capture({
  ...input.captureFixture,
  accessDraft:input.admissionInput.cbpAccessDraft,
 });
 if(admission.mode!==SOURCE_ADMISSION_MODE||
  admission.status!==SOURCE_ADMISSION_STATUS||
  simulated.mode!==SYNTH_CAPTURE_MODE||
  simulated.status!==SYNTH_CAPTURE_STATUS||
  simulated.sourceId!==admission.cbpReleaseLineage.sourceId||
  simulated.sourceId!=='census_cbp_state_2023'||
  simulated.requestPlan.url!==CENSUS_ZIP||
  simulated.fixtureObservation.exactResponseUrl!==CENSUS_ZIP||
  admission.cbpReleaseLineage.canonicalArchiveUrl!==CENSUS_ZIP||
  admission.cbpReleaseLineage.historicallyAcceptedOperatorLocalSha256!==LOCAL_SHA256||
  admission.cbpReleaseLineage.referenceYear!==2023||
  admission.cbpReleaseLineage.declaredNaicsVintage!=='2017'||
  simulated.originalArchiveCustody.acceptedPrevious10IZipSha256!==LOCAL_SHA256||
  simulated.originalArchiveCustody.originalZipSha256!==
   simulated.fixtureObservation.locallyComputedBodySha256||
  simulated.sourceReview.reportedHumanChecks!==admission.summary.cbpHostChecksReported||
  simulated.sourceReview.pendingHumanChecks!==admission.summary.cbpHostChecksPending||
  admission.cbpReleaseLineage.sourceAdmitted!==false||
  admission.qcewLocalLineage.publisherCaptureAuthenticated!==false||
  admission.publicationEligible!==false||
  admission.networkRequests!==0||admission.d1Writes!==0||
  simulated.sourceCaptureExecuted!==false||
  simulated.simulatedOnly!==true||
  simulated.publisherBytesAuthenticated!==false||
  simulated.publicationEligible!==false||
  simulated.networkRequests!==0||simulated.d1Writes!==0)
  throw new TypeError('Census publisher scope, local custody, source-review or nonexecution contract mismatch');

 // 10Y's Census receipt was already validated as UNTRUSTED by BUILD_10J.
 // It is compared to *actual local synthetic frame bytes*, not confused
 // with equality to the historical local 10I checksum.
 const reported=input.admissionInput.cbpReceipt;
 const state=admission.cbpReleaseLineage.reportedReceiptStatus;
 if(!['NOT_COLLECTED','OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED'].includes(state))
  throw new TypeError('Unexpected Census receipt verification state');
 if(state==='NOT_COLLECTED'&&reported.observationState!=='not_collected')
  throw new TypeError('Census release receipt observation and 10Y status conflict');
 if(state==='OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED'&&
  reported.observationState!=='operator_reported')
  throw new TypeError('Census operator receipt observation and 10Y status conflict');
 const isClaimed=state!=='NOT_COLLECTED';
 const digestStatus=!isClaimed?'NOT_REPORTED':
  reported.archiveSha256===simulated.fixtureObservation.locallyComputedBodySha256?
  'SAME_UNVERIFIED_TEXT':'DIFFERENT_UNVERIFIED_TEXT';
 const sizeStatus=!isClaimed?'NOT_REPORTED':
  reported.archiveByteCount===simulated.fixtureObservation.bytesReceivedInMemory?
  'SAME_UNVERIFIED_NUMBER':'DIFFERENT_UNVERIFIED_NUMBER';
 const priorMatch=simulated.originalArchiveCustody.matchesHistorical10ILocalBytes;
 const qcewVintage=admission.qcewLocalLineage.declaredNaicsVintage;
 const declaredVintagesSame=qcewVintage==='2017';
 const registryIds=Object.freeze(admission.registryLineage.map(x=>x.sourceId));
 const taskIds=Object.freeze(admission.humanFollowUp.map(x=>x.taskId));
 const blockers=Object.freeze([
  'injected_capture_frames_cannot_authenticate_a_real_census_response',
  'the_10y_registry_cards_are_operator_claims_not_linked_to_official_zip_custody',
  'census_cbp_archive_has_distinct_2023_2017_naics_historical_scope',
  'qcew_local_series_is_separate_from_cbp_and_no_survey_join_is_permitted',
  'source_release_revision_robots_bulk_access_rights_and_origins_unverified',
  'simulated_digest_and_copied_local_checksum_are_not_publisher_signatures',
  'source_admission_and_all_manual_evidence_tasks_remain_blocked',
  'one_exact_host_approval_and_real_transport_controls_have_not_been_authorized',
  ...(priorMatch?
    ['simulated_zip_matches_prior_operator_copy_only']:
    ['simulated_zip_differs_from_prior_operator_copy_not_a_verified_revision']),
  ...(isClaimed&&digestStatus==='SAME_UNVERIFIED_TEXT'?
    ['operator_receipt_hash_agrees_with_synthetic_bytes_only']:
    isClaimed?['operator_receipt_hash_disagrees_with_synthetic_bytes']:
    ['publisher_transport_receipt_not_collected']),
  ...(isClaimed&&sizeStatus==='DIFFERENT_UNVERIFIED_NUMBER'?
    ['operator_receipt_size_disagrees_with_synthetic_bytes']:[]),
  ...(declaredVintagesSame?
    ['same_declared_naics_vintage_does_not_establish_survey_comparability']:
    ['declared_naics_vintage_differs_and_no_crosswalk_is_verified']),
 ]);
 const report={
  mode:OFFLINE_CAPTURE_LINEAGE_MODE,
  status:OFFLINE_CAPTURE_LINEAGE_STATUS,
  asOf:admission.asOf,
  sourceDataset:'census_cbp_state_2023',
  censusArchive:Object.freeze({
   sourceId:admission.cbpReleaseLineage.sourceId,
   canonicalCandidateUrl:CENSUS_ZIP,
   declaredReferenceYear:2023,declaredNaicsVintage:'2017',
   syntheticZipSha256:simulated.originalArchiveCustody.originalZipSha256,
   syntheticCsvSha256:simulated.originalArchiveCustody.originalCsvSha256,
   operator10IZipSha256:LOCAL_SHA256,
   simulatedZipMatches10ILocalBytes:priorMatch,
   syntheticArchiveBytes:simulated.fixtureObservation.bytesReceivedInMemory,
   simulatedChunkCount:simulated.fixtureObservation.chunkCount,
   zipCrcAndLayoutCheckedLocally:simulated.originalArchiveCustody.validZipMemberCrcAndLayout,
   selectedHistoricalRowCount:simulated.originalArchiveCustody.selectedRows,
   suppressedSelectedRowCount:simulated.originalArchiveCustody.suppressedSelectedRows,
   syntheticSourceCapture:true,
   originalPublisherOriginVerified:false,exactEditionAndRevisionVerified:false,
  }),
  operatorReceipt:Object.freeze({
   state,hashComparedToSimulation:digestStatus,
   sizeComparedToSimulation:sizeStatus,
   claimedChecksumComparedToPrior10I:
    admission.cbpReleaseLineage.claimedChecksumComparison,
   authenticTransportReceiptEstablished:false,
  }),
  qcewHistoricalData:Object.freeze({
   dataset:admission.qcewLocalLineage.dataset,
   referenceYears:Object.freeze([...admission.qcewLocalLineage.referenceYears]),
   naicsVintage:qcewVintage,
   localSha256:Object.freeze([...admission.qcewLocalLineage.localHashes]),
   sharesDeclaredNaicsVintageWithCbp:declaredVintagesSame,
   crossSurveyJoinAuthorized:false,methodologyComparabilityVerified:false,
   originalQcewSourcesIndependentlyVerified:false,
  }),
  researchLedger:Object.freeze({
   sourceAdmissionMode:admission.mode,
   historicalDisagreementMode:admission.researchLineage.historicalDisagreementMode,
   sourceGapMode:admission.researchLineage.sourceGapMode,
   pendingRegistrySourceIds:registryIds,
   pendingRegistryCardCount:admission.summary.pendingRegistryDrafts,
   reportedOriginalFamilies:admission.summary.declaredRootFamilies,
   censusArchiveRegistryCardsPromoted:0,
   inheritedHumanTaskIds:taskIds,
   inheritedHumanTasks:admission.summary.manualResearchTasks,
   verifiedIndependentPublisherFamilies:0,
   admittedEvidenceClaims:0,verifiedMarketContradictions:0,
  }),
  sourceReview:Object.freeze({
   mode:simulated.sourceReview.mode,
   pendingManualCensusAccessChecks:admission.summary.cbpHostChecksPending,
   operatorReportedCensusAccessChecks:admission.summary.cbpHostChecksReported,
   originalPublisherRightsVerified:false,
   operatorOneShotNetworkAuthorizationGranted:false,
  }),
  blockers,
  ...Object.fromEntries(DISABLED.map(k=>[k,false])),
  simulatedCaptureOnly:true,
  collectedRealPublisherResponses:0,admittedEvidenceClaims:0,
  networkRequests:0,d1Writes:0,cloudflareWrites:0,modelCalls:0,
 };
 report.lineageFingerprintSha256=fingerprint(report);
 return Object.freeze(report);
}
function md(x){
 return String(x).replace(/\\/g,'\\\\').replace(/([*_|[\]()])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/[\r\n]/g,' ')
  .slice(0,255);
}
export function renderOfflineSimulatedCaptureLineage(r){
 if(!r||r.mode!==OFFLINE_CAPTURE_LINEAGE_MODE||
  r.status!==OFFLINE_CAPTURE_LINEAGE_STATUS||
  DISABLED.some(key=>r[key]!==false)||
  r.simulatedCaptureOnly!==true||
  r.collectedRealPublisherResponses!==0||r.admittedEvidenceClaims!==0||
  r.networkRequests!==0||r.d1Writes!==0||
  r.cloudflareWrites!==0||r.modelCalls!==0||
  r.censusArchive?.sourceId!=='census_cbp_state_2023'||
  r.censusArchive?.canonicalCandidateUrl!==CENSUS_ZIP||
  r.censusArchive?.syntheticSourceCapture!==true||
  r.censusArchive?.originalPublisherOriginVerified!==false||
  r.censusArchive?.exactEditionAndRevisionVerified!==false||
  r.censusArchive?.zipCrcAndLayoutCheckedLocally!==true||
  r.operatorReceipt?.authenticTransportReceiptEstablished!==false||
  r.qcewHistoricalData?.crossSurveyJoinAuthorized!==false||
  r.qcewHistoricalData?.originalQcewSourcesIndependentlyVerified!==false||
  r.researchLedger?.admittedEvidenceClaims!==0||
  r.researchLedger?.censusArchiveRegistryCardsPromoted!==0||
  r.researchLedger?.verifiedIndependentPublisherFamilies!==0||
  r.sourceReview?.originalPublisherRightsVerified!==false||
  r.sourceReview?.operatorOneShotNetworkAuthorizationGranted!==false||
  !Array.isArray(r.researchLedger?.pendingRegistrySourceIds)||
  r.researchLedger.pendingRegistrySourceIds.length>30||
  !Array.isArray(r.researchLedger?.inheritedHumanTaskIds)||
  r.researchLedger.inheritedHumanTaskIds.length>72||
  !Array.isArray(r.qcewHistoricalData?.localSha256)||
  r.qcewHistoricalData.localSha256.length!==2||
  !r.qcewHistoricalData.localSha256.every(x=>SHA.test(x))||
  !SHA.test(r.censusArchive?.syntheticZipSha256??'')||
  !SHA.test(r.censusArchive?.syntheticCsvSha256??'')||
  !SHA.test(r.lineageFingerprintSha256??'')||
  !Array.isArray(r.blockers)||r.blockers.length<8||
  r.blockers.length>35||
  fingerprint(r)!==r.lineageFingerprintSha256)
  throw new TypeError('Only recomputed, unapproved offline capture lineage may be rendered');
 const a=r.censusArchive,q=r.qcewHistoricalData;
 return [
  '# CHUCK | BUILD_11B source lineage — SIMULATED, BLOCKED','',
  '**Dataset:** 2023 Census CBP State ZIP; 2017 NAICS',
  '**Candidate endpoint (NOT CALLED):** '+CENSUS_ZIP,
  '**As of UTC:** '+md(r.asOf),
  '**Simulated ZIP SHA-256:** '+a.syntheticZipSha256,
  '**Historical operator 10I ZIP SHA-256:** '+a.operator10IZipSha256,
  '**Local matching bytes:** '+(a.simulatedZipMatches10ILocalBytes?'YES':'NO'),
  '**Operator receipt hash versus simulated bytes:** '+
   md(r.operatorReceipt.hashComparedToSimulation),
  '**Operator receipt size versus simulated bytes:** '+
   md(r.operatorReceipt.sizeComparedToSimulation),
  '**QCEW operator-local years:** '+q.referenceYears.join(' and '),
  '**QCEW declared NAICS vintage:** '+md(q.naicsVintage),
  '**10Y pending registry cards (NOT Census archive rights):** '+
   r.researchLedger.pendingRegistryCardCount,
  '**Inherited human-research tasks (NOT EXECUTED):** '+
   r.researchLedger.inheritedHumanTasks,
  '**Admitted evidence claims:** 0',
  '**Current market growth conclusion:** NOT ESTABLISHED',
  '**Local lineage fingerprint (NOT AUTHENTICATION):** '+
   r.lineageFingerprintSha256,
  '','## Source custody / rights blockers','',
  ...r.blockers.map(b=>'- '+md(b)),
  '',
  '**No publisher GET, trusted source promotion, cross-survey join, D1 write, AI, Cloudflare deploy or LYNX change.**','',
 ].join('\n');
}
