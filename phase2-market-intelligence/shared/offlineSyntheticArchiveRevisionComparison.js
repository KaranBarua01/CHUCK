// BUILD_11C — compare TWO fictional, separately checked 11B captures.
// A binary difference is a LOCAL observation, never a confirmed
// Census release revision, independently sourced evidence, or publication.
import {createHash} from 'node:crypto';
import {buildOfflineSimulatedCaptureLineage,
 OFFLINE_CAPTURE_LINEAGE_MODE,OFFLINE_CAPTURE_LINEAGE_STATUS}
 from './offlineSimulatedCaptureLineage.js';
import {CENSUS_ZIP,LOCAL_SHA256} from './cbp23SourceProvenance.js';

export const LOCAL_ARCHIVE_COMPARISON_MODE='chmi-cbp23-synthetic-archive-comparison-v1';
export const LOCAL_ARCHIVE_COMPARISON_STATUS='UNVERIFIED_TWO_LOCAL_CAPTURES_REVIEW_ONLY';
export const LOCAL_ARCHIVE_CLASSES=Object.freeze({
 SAME:'IDENTICAL_LOCAL_ARCHIVE_BYTES',
 WRAPPER:'DIFFERENT_ZIP_WRAPPER_SAME_LOCAL_CSV',
 DATA:'DIFFERENT_LOCAL_CSV_CONTENT',
});
const INPUT=['baseline','candidate'];
const ENVELOPE=['admissionInput','captureFixture'];
const SHA=/^[0-9a-f]{64}$/;
const BLOCKED=[
 'publisherIdentityVerified','publisherBytesAuthenticated',
 'originalPublisherBytesAuthenticated',
 'publisherReleaseRevisionVerified','sourceRightsApproved',
 'independentSourceCorroborationEstablished','realCaptureOccurred',
 'historicalDataAdmitted','sourceCollectionEnabled',
 'marketGrowthEstablished','marketThesisEstablished',
 'crossSurveyJoinAuthorized','publicationEligible',
 'analystAutoRunAllowed','lynxIntegrationEnabled','productionReady',
];
function exact(x,keys,label){
 if(!x||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  keys.some(k=>!Object.hasOwn(x,k))||
  Object.keys(x).some(k=>!keys.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
function digest(x){
 return createHash('sha256').update(JSON.stringify(x)).digest('hex');
}
function canonical(x){
 if(Array.isArray(x))return x.map(canonical);
 if(x&&typeof x==='object'){
  if(Buffer.isBuffer(x))throw new TypeError('Do not hash raw QCEW bytes as metadata');
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
 }
 return x;
}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
function sortedStrings(x){
 if(!Array.isArray(x)||x.some(a=>typeof a!=='string'))
  throw new TypeError('Expected bounded source-industry/state filters');
 return [...x].sort();
}
function comparableResearchInput(x,report){
 // Original operator evidence and access-policy forms must be identical,
 // not merely share a task ID or registry card count.
 const a=x.admissionInput,c=x.captureFixture;
 const registry=[...a.registryCandidates].sort((m,n)=>m.id.localeCompare(n.id));
 return canonical({
  originEvidence:a.evidenceInput,
  registryCandidateDrafts:registry,
  untrustedCensusProvenance:a.cbpReview,
  unapprovedHostAccessDraft:a.cbpAccessDraft,
  qcewYears:report.qcewHistoricalData.referenceYears,
  qcewVintage:report.qcewHistoricalData.naicsVintage,
  qcewHashPair:report.qcewHistoricalData.localSha256,
  qcewNaicsFilters:sortedStrings(a.cohortInput.naicsCodes),
  cbpNaicsFilters:sortedStrings(c.codes),
  cbpStateFilters:sortedStrings(c.states),
 });
}
function comparisonFingerprint(x){
 return digest({
  mode:x.mode,status:x.status,asOf:x.asOf,
  sourceId:x.source.sourceId,archiveUrl:x.source.archiveUrl,
  dataYear:x.source.referenceYear,vintage:x.source.naicsVintage,
  researchScopeSha256:x.researchScopeSha256,
  scope:x.scope,
  baseline:x.captures[0],
  candidate:x.captures[1],
  classification:x.comparison.classification,
  manualReviewCode:x.comparison.manualReviewCode,
  exactLocalDuplicate:x.comparison.exactLocalDuplicate,
  csvContentDifferent:x.comparison.csvContentDifferent,
  zipPackagingDifferent:x.comparison.zipPackagingDifferent,
  inheritedResearchTaskIds:x.research.inheritedHumanTaskIds,
 });
}
/**
 * Both inputs must be ORIGINAL 11B input pairs:
 * {admissionInput, captureFixture}. No synthesized result packets accepted.
 * At most two injected fake archives, no network method anywhere.
 */
export async function compareOfflineSyntheticArchiveRevisions(input){
 exact(input,INPUT,'11C two-capture request');
 exact(input.baseline,ENVELOPE,'first original 11B capture');
 exact(input.candidate,ENVELOPE,'second original 11B capture');
 const [a,b]=await Promise.all([
  buildOfflineSimulatedCaptureLineage(input.baseline),
  buildOfflineSimulatedCaptureLineage(input.candidate),
 ]);
 for(const result of [a,b]){
  if(result.mode!==OFFLINE_CAPTURE_LINEAGE_MODE||
   result.status!==OFFLINE_CAPTURE_LINEAGE_STATUS||
   result.sourceDataset!=='census_cbp_state_2023'||
   result.censusArchive.sourceId!=='census_cbp_state_2023'||
   result.censusArchive.canonicalCandidateUrl!==CENSUS_ZIP||
   result.censusArchive.operator10IZipSha256!==LOCAL_SHA256||
   result.censusArchive.declaredReferenceYear!==2023||
   result.censusArchive.declaredNaicsVintage!=='2017'||
   result.censusArchive.syntheticSourceCapture!==true||
   result.censusArchive.originalPublisherOriginVerified!==false||
   result.censusArchive.exactEditionAndRevisionVerified!==false||
   result.censusArchive.zipCrcAndLayoutCheckedLocally!==true||
   result.operatorReceipt.authenticTransportReceiptEstablished!==false||
   result.sourceReview.originalPublisherRightsVerified!==false||
   result.sourceReview.operatorOneShotNetworkAuthorizationGranted!==false||
   result.qcewHistoricalData.crossSurveyJoinAuthorized!==false||
   result.simulatedCaptureOnly!==true||
   result.sourceAdmitted!==false||
   result.publisherBytesAuthenticated!==false||
   result.publicationEligible===true||
   result.dataPublicationEligible!==false||
   result.admittedEvidenceClaims!==0||result.networkRequests!==0||
   result.d1Writes!==0||result.cloudflareWrites!==0||result.modelCalls!==0)
   throw new TypeError('Prior capture lineage breached its unverified offline boundary');
 }
 // Same experiment, SAME research snapshot. Different as-of times could
 // be operator-entered and do not establish a temporal version order.
 if(a.asOf!==b.asOf)
  throw new TypeError('Cannot infer revisions from different or stale research snapshots');
 const researchA=comparableResearchInput(input.baseline,a);
 const researchB=comparableResearchInput(input.candidate,b);
 if(!same(researchA,researchB))
  throw new TypeError('Two injected archives have incompatible research or selection scope');
 const commonSha=digest(researchA);
 if(!same(a.qcewHistoricalData.localSha256,b.qcewHistoricalData.localSha256)||
  !same(a.qcewHistoricalData.referenceYears,b.qcewHistoricalData.referenceYears)||
  a.qcewHistoricalData.naicsVintage!==b.qcewHistoricalData.naicsVintage||
  !same(a.researchLedger.pendingRegistrySourceIds,b.researchLedger.pendingRegistrySourceIds)||
  !same(a.researchLedger.inheritedHumanTaskIds,b.researchLedger.inheritedHumanTaskIds)||
  a.sourceReview.pendingManualCensusAccessChecks!==b.sourceReview.pendingManualCensusAccessChecks||
  a.sourceReview.operatorReportedCensusAccessChecks!==b.sourceReview.operatorReportedCensusAccessChecks)
  throw new TypeError('Historical survey, pending sources, review policy or task lineage differ');
 const first=a.censusArchive,second=b.censusArchive;
 const sameZip=first.syntheticZipSha256===second.syntheticZipSha256;
 const sameCsv=first.syntheticCsvSha256===second.syntheticCsvSha256;
 if(sameZip&&!sameCsv)
  throw new TypeError('Matching original ZIP cannot generate different full-CSV bytes');
 // Identical ZIPs cannot have different sizes under this bounded experiment.
 if(sameZip&&first.syntheticArchiveBytes!==second.syntheticArchiveBytes)
  throw new TypeError('Identical original local archives have inconsistent sizes');
 const classification=sameZip?LOCAL_ARCHIVE_CLASSES.SAME:
  sameCsv?LOCAL_ARCHIVE_CLASSES.WRAPPER:LOCAL_ARCHIVE_CLASSES.DATA;
 const manualReviewCode=sameZip?
  'ORIGIN_AND_RIGHTS_REVIEW_STILL_REQUIRED':
  sameCsv?'REVIEW_LOCAL_ZIP_PACKAGING_VARIATION':
  'INVESTIGATE_UNVERIFIED_CSV_CONTENT_DIFFERENCE';
 const reviewTasks=Object.freeze([
  'VERIFY_EXACT_CENSUS_PUBLICATION_AND_ORIGINAL_RELEASE_IDENTITY',
  'REVIEW_WWW2_HOST_RIGHTS_ROBOTS_AND_ARCHIVE_REUSE_POLICY',
  ...(sameZip?[]:sameCsv?
   ['CHECK_PACKAGING_METADATA_BEFORE_ASSERTING_PUBLISHER_REVISION']:
   ['CHECK_PUBLISHER_ERRATA_AND_MATCHING_YEAR_SOURCE_RELEASES']),
  'RETAIN_SUPPRESSION_AND_NO_CBP_QCEW_AUTOMATIC_JOIN',
  'REQUIRE_SEPARATELY_AUTHORIZED_ORIGINAL_PUBLISHER_ACQUISITION',
 ]);
 const observations=[a,b].map(result=>Object.freeze({
  sourceId:result.censusArchive.sourceId,
  injectedZipSha256:result.censusArchive.syntheticZipSha256,
  injectedFullCsvSha256:result.censusArchive.syntheticCsvSha256,
  untrusted11BLineageFingerprint:result.lineageFingerprintSha256,
  originalArchiveBytes:result.censusArchive.syntheticArchiveBytes,
  selectedHistoricalRows:result.censusArchive.selectedHistoricalRowCount,
  suppressedSelectedRows:result.censusArchive.suppressedSelectedRowCount,
  matchesEarlierOperator10ILocalZip:result.censusArchive.simulatedZipMatches10ILocalBytes,
  originalPublisherOriginVerified:false,
  officialEditionOrRevisionVerified:false,
  separateIndependentCaptureAuthenticated:false,
 }));
 const report={
  mode:LOCAL_ARCHIVE_COMPARISON_MODE,
  status:LOCAL_ARCHIVE_COMPARISON_STATUS,
  asOf:a.asOf,
  source:Object.freeze({
   sourceId:'census_cbp_state_2023',
   archiveUrl:CENSUS_ZIP,referenceYear:2023,naicsVintage:'2017',
   officialEditionAuthenticated:false,
   exactArchiveRightsApproved:false,
  }),
  researchScopeSha256:commonSha,
  scope:Object.freeze({
   cbpNaicsFilters:Object.freeze(sortedStrings(input.baseline.captureFixture.codes)),
   cbpStateFilters:Object.freeze(sortedStrings(input.baseline.captureFixture.states)),
   qcewYears:Object.freeze([...a.qcewHistoricalData.referenceYears]),
   qcewVintage:a.qcewHistoricalData.naicsVintage,
   qcewLocalHashes:Object.freeze([...a.qcewHistoricalData.localSha256]),
   surveysMethodologicallyJoined:false,
   sameSnapshot:true,
  }),
  captures:Object.freeze(observations),
  comparison:Object.freeze({
   classification,
   manualReviewCode,
   exactLocalDuplicate:sameZip,
   zipPackagingDifferent:!sameZip,
   csvContentDifferent:!sameCsv,
   localRepetitionCollapsedToOneFingerprint:sameZip,
   numberOfAuthenticatedIndependentPublisherSources:0,
   originalPublicationRevisionEstablished:false,
   newerOfficialEditionEstablished:false,
   currentMarketMovementEstablished:false,
   versionOrderingVerified:false,
  }),
  research:Object.freeze({
   inheritedHumanTaskIds:Object.freeze([...a.researchLedger.inheritedHumanTaskIds]),
   reportedOriginalFamilies:a.researchLedger.reportedOriginalFamilies,
   pendingOperatorRegistryCards:a.researchLedger.pendingRegistryCardCount,
   copiedRegistryCardsAdmitted:0,
   verifiedMarketClaims:0,
  }),
  humanReviewTasks:reviewTasks,
  blockers:Object.freeze([
   'both_capture_receipts_are_injected_fixtures_not_real_network_evidence',
   'identical_hashes_do_not_create_two_independent_publisher_sources',
   'different_bytes_do_not_prove_official_revision_or_temporal_order',
   'zip_wrapper_metadata_and_uncompressed_csv_must_be_distinguished',
   'publisher_release_rights_robots_origin_revision_and_errata_unverified',
   'local_10i_sha256_is_not_a_census_authenticated_signature',
   'naics_vintage_and_survey_methodology_do_not_establish_comparability',
   'all_manual_10l_research_tasks_remain_pending_not_executed',
   'a_separate_operator_authorization_is_required_for_real_access',
  ]),
  ...Object.fromEntries(BLOCKED.map(k=>[k,false])),
  simulatedInputsOnly:true,
  verifiedRevisionCount:0,approvedSources:0,admittedEvidenceClaims:0,
  networkRequests:0,d1Writes:0,cloudflareWrites:0,modelCalls:0,
 };
 report.comparisonFingerprintSha256=comparisonFingerprint(report);
 return Object.freeze(report);
}
function safe(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_|[\]()])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/[\r\n]/g,' ').slice(0,190);
}
export function renderOfflineSyntheticArchiveRevisionComparison(report){
 const r=report;
 if(!r||r.mode!==LOCAL_ARCHIVE_COMPARISON_MODE||
  r.status!==LOCAL_ARCHIVE_COMPARISON_STATUS||
  BLOCKED.some(key=>r[key]!==false)||
  r.simulatedInputsOnly!==true||
  r.verifiedRevisionCount!==0||r.approvedSources!==0||
  r.admittedEvidenceClaims!==0||r.networkRequests!==0||
  r.d1Writes!==0||r.cloudflareWrites!==0||r.modelCalls!==0||
  r.source?.sourceId!=='census_cbp_state_2023'||
  r.source?.archiveUrl!==CENSUS_ZIP||
  r.source?.officialEditionAuthenticated!==false||
  r.source?.exactArchiveRightsApproved!==false||
  r.scope?.surveysMethodologicallyJoined!==false||
  r.scope?.sameSnapshot!==true||
  !Array.isArray(r.captures)||r.captures.length!==2||
  r.captures.some(x=>
   x.sourceId!=='census_cbp_state_2023'||
   x.originalPublisherOriginVerified!==false||
   x.officialEditionOrRevisionVerified!==false||
   x.separateIndependentCaptureAuthenticated!==false||
   !SHA.test(x.injectedZipSha256??'')||
   !SHA.test(x.injectedFullCsvSha256??'')||
   !SHA.test(x.untrusted11BLineageFingerprint??''))||
  !Object.values(LOCAL_ARCHIVE_CLASSES).includes(r.comparison?.classification)||
  r.comparison?.numberOfAuthenticatedIndependentPublisherSources!==0||
  r.comparison?.originalPublicationRevisionEstablished!==false||
  r.comparison?.newerOfficialEditionEstablished!==false||
  r.comparison?.currentMarketMovementEstablished!==false||
  r.comparison?.versionOrderingVerified!==false||
  !Array.isArray(r.humanReviewTasks)||
  r.humanReviewTasks.length<3||r.humanReviewTasks.length>6||
  !Array.isArray(r.blockers)||r.blockers.length<8||
  !Array.isArray(r.research?.inheritedHumanTaskIds)||
  r.research.inheritedHumanTaskIds.length>72||
  r.research?.copiedRegistryCardsAdmitted!==0||
  r.research?.verifiedMarketClaims!==0||
  !SHA.test(r.researchScopeSha256??'')||
  !SHA.test(r.comparisonFingerprintSha256??'')||
  comparisonFingerprint(r)!==r.comparisonFingerprintSha256)
  throw new TypeError('Only blocked synthetic archive change reviews may be rendered');
 const c=r.comparison;
 return [
  '# CHUCK | BUILD_11C Two simulated archives — NOT PUBLISHER AUTHENTICATED','',
  '**Official source candidate (NOT CALLED):** '+CENSUS_ZIP,
  '**Research snapshot UTC:** '+safe(r.asOf),
  '**Binary classification:** '+c.classification,
  '**Human review code:** '+c.manualReviewCode,
  '**Baseline local ZIP SHA256:** '+r.captures[0].injectedZipSha256,
  '**Candidate local ZIP SHA256:** '+r.captures[1].injectedZipSha256,
  '**Original CSV data equal:** '+(c.csvContentDifferent?'NO':'YES'),
  '**Known official revision or chronological order:** NONE',
  '**Separate authenticated publisher sources:** ZERO',
  '**Admitted market claims:** ZERO','',
  '## Human-only source review requirements','',
  ...r.humanReviewTasks.map(x=>'- '+safe(x)),
  '','## Evidence admission blockers','',
  ...r.blockers.map(x=>'- '+safe(x)),
  '','**No real publisher HTTP, D1 writes, Cloudflare deployment, LYNX, AI or market thesis.**','',
 ].join('\n');
}
