// BUILD_11D — offline, NO-AUTHORITY Census source-access decision dossier.
// Recomputes original BUILD_11C/11B/10Y and 10J input worksheets.
// A pretty document, operator claim or fingerprint grants NO privileges.
// No transport, cloud binding, D1, model, LYNX or external request.
import {createHash} from 'node:crypto';
import {
 compareOfflineSyntheticArchiveRevisions,
 LOCAL_ARCHIVE_COMPARISON_MODE,LOCAL_ARCHIVE_COMPARISON_STATUS,
 LOCAL_ARCHIVE_CLASSES,
} from './offlineSyntheticArchiveRevisionComparison.js';
import {buildCbp23AccessPreflight} from './cbp23AccessPreflight.js';
import {buildCbp23ReleaseVerificationPlan} from './cbp23ReleaseVerification.js';
import {buildCbp23ProvenancePacket,CENSUS_ZIP,LOCAL_SHA256}
 from './cbp23SourceProvenance.js';

export const SOURCE_DECISION_MODE='chmi-cbp23-offline-authorization-dossier-v1';
export const SOURCE_DECISION_STATUS='BLOCKED_NO_REAL_SOURCE_PERMISSION_OR_TRUST';
const INPUT=['baseline','candidate'];
const PARENT=['admissionInput','captureFixture'];
const SHA=/^[a-f0-9]{64}$/;
const NEVER=[
 'operatorAuthorizedOneGet','sourceRightsCleared','robotsForExactHostVerified',
 'publisherBytesAuthenticated','sourceReleaseVerified',
 'releaseRevisionAuthenticated','realTransportSafeguardsEnforced',
 'costCapEnforced','approvedNetworkSpend','sourceRegistryEnabled',
 'sourceAdmitted','archiveAccessExecutable','collectorEnabled',
 'analystEnabled','publicationEligible','marketThesisApproved',
 'd1ProductionWritesAllowed','lynxIntegrationEnabled','productionReady',
];
const REQUIRED_STOPS=[
 'www2_host_specific_robots_policy_not_independently_verified',
 'www2_bulk_zip_access_and_reuse_rights_not_independently_cleared',
 'publisher_original_archive_sha_or_signed_manifest_not_authenticated',
 'publisher_release_revision_and_errata_not_independently_authenticated',
 'operator_reported_evidence_is_not_separate_source_authorization',
 'proposed_request_limits_are_not_live_transport_enforcement',
 'real_tls_dns_deadline_connection_and_stream_abort_not_tested',
 'provider_cost_quotas_and_hard_spend_ceiling_not_audited',
 'separate_explicit_operator_consent_to_exact_single_get_missing',
 'source_and_market_publication_permissions_absent',
];
function exact(x,keys,label){
 if(x===null||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  keys.some(k=>!Object.hasOwn(x,k))||
  Object.keys(x).some(k=>!keys.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
function digest(x){return createHash('sha256').update(JSON.stringify(x)).digest('hex');}
function canonical(x){
 if(Array.isArray(x))return x.map(canonical);
 if(x&&typeof x==='object')
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));
 return x;
}
const PLAN=Object.freeze({
 sourceId:'census_cbp_state_2023',
 exactCandidateHttpsUrl:CENSUS_ZIP,
 intendedHost:'www2.census.gov',proposedMethod:'GET',
 exactPathRequired:true,queryStringsAllowed:false,
 redirectsAllowed:0,retriesAllowed:0,attemptsIfLaterApproved:1,
 concurrentRequestsIfLaterApproved:1,
 maxZipBytesIfLaterApproved:25165824,
 maxExpandedCsvBytesIfLaterApproved:268435456,
 proposedRealWallClockTimeoutMs:30000,
 authenticatedCredentialsAllowed:false,cookiesAllowed:false,
 backgroundSchedulingAllowed:false,
 plannedCloudflareMonthlyTargetUsd:5,
 monthlyProviderHardBillingCapEstablished:false,
 newBilledResourcesAuthorized:0,
 dollarsOfNewSpendAuthorized:0,
 maxRequestsCurrentlyAuthorized:0,
 actualAbortDeadlineImplemented:false,
 actualStreamingBodyCeilingImplemented:false,
 realTlsAndDnsConnectionPinningVerified:false,
 executable:false,
});
const CHECK_IDS=[
 'official_archive_listing','bulk_download_access_policy',
 'robots_and_automation_policy','attribution_and_reuse',
 'edition_revisions','privacy_and_statistical_use',
 'cost_and_transport_safeguards',
];
const GATES=Object.freeze([
 {id:'exact_publisher_origin_and_edition',condition:'Independently validate official publisher archive bytes, original TLS/DNS custody, release identity, correction/errata and authoritative checksum or authenticated acquisition'},
 {id:'www2_robots_and_automation',condition:'Independently review current rules for the exact www2 archive host and intended one-shot automated GET; unavailable robots is not permission'},
 {id:'bulk_download_rights_and_attribution',condition:'Independently verify actual static ZIP access rights, reuse/citation restrictions and privacy; API documentation cannot authorize ZIP crawling'},
 {id:'local_integrity_and_duplicate_review',condition:'Inspect 11C local ZIP/CSV differences with verifiable publisher origin; matching hashes alone cannot establish publisher version'},
 {id:'real_transport_enforcement',condition:'Separately implement and validate real one-attempt GET, no redirect/retry, actually enforced 30-second deadline, abort/stream ceiling, source identity and credential stripping'},
 {id:'cost_and_free_tier_audit',condition:'Confirm Cloudflare operations, limit/rate costs, budget exposure and rollback; $5 target is not a hard billing cap'},
 {id:'operator_specific_consent',condition:'Obtain separate explicit approval for the exact URL, one permitted request, byte/deadline costs and verified source-host terms'},
 {id:'fact_publication_and_cross_survey',condition:'Keep source admission and Part 3 claims separate; verify NAICS/years, suppressions and independent corroboration before publication'},
].map(x=>Object.freeze(x)));
function assertPreflight(p){
 const t=p.proposedTransport,f=p.financialGuard,s=p.sourcePolicy;
 const expect=PLAN;
 if(p.mode!=='chmi-cbp23-zero-network-access-preflight-v1'||
  p.status!=='BLOCKED_PREPARED_NONEXECUTABLE_SOURCE_ACCESS_PREFLIGHT'||
  t.sourceId!==expect.sourceId||t.url!==CENSUS_ZIP||
  t.expectedHost!==expect.intendedHost||t.method!==expect.proposedMethod||
  t.tlsRequired!==true||t.exactPathRequired!==true||
  t.allowQueryParameters!==false||
  t.maxAttemptsPerAuthorization!==1||t.maxRetries!==0||
  t.maxRedirects!==0||t.followRedirects!==false||
  t.maxConcurrentRequests!==1||
  t.maxArchiveBytes!==expect.maxZipBytesIfLaterApproved||
  t.maxExpandedCsvBytes!==expect.maxExpandedCsvBytesIfLaterApproved||
  t.timeoutMs!==expect.proposedRealWallClockTimeoutMs||
  t.allowCookies!==false||t.allowAuthenticationHeaders!==false||
  t.allowProxyCredentials!==false||t.scheduledExecution!==false||
  t.archiveSha256ExpectedFromPreviouslyAcceptedLocalFile!==LOCAL_SHA256||
  t.executable!==false||t.activeAuthorizedRequestCount!==0||
  p.sourcePermissionsIndependentlyCleared!==false||
  p.operatorReleaseAuthorized!==false||p.sourceCollectionEnabled!==false||
  p.trustedSourceApproval!==false||p.actualPublisherRequests!==0||
  p.networkRequestExecuted!==false||p.requestTransportImplemented!==false||
  s.bulkZipAutomatedAccessVerified!==false||
  s.robotsForWww2Status!=='NOT_VERIFIED'||
  s.automatedBulkDownloadPermissionIndependentlyCleared!==false||
  s.apiTermsCannotAuthorizeBulkArchiveFetch!==true||
  s.datasetReleaseByteIdentityVerified!==false||
  t.publisherAuthenticatedExpectedDigestAvailable!==false||
  f.cloudflareTargetUsdMonthly!==5||
  f.enforceableCloudflareBillingCapPresent!==false||
  f.plannedNewBilledResources!==0||f.authorizedNewSpendUsd!==0||
  f.prospectiveEgressOrExecutionCostNotAudited!==true||
  f.productionD1WritesAllowed!==0||f.paidLlmOrApiCallsAllowed!==0)
  throw new TypeError('The 10J proposed nonexecutable scope or independent permission gates changed');
 if(!Array.isArray(p.findings)||p.findings.length!==CHECK_IDS.length||
  CHECK_IDS.some(id=>!p.findings.some(x=>x.id===id&&
    x.permissionGranted===false&&x.independentlyVerified===false)))
  throw new TypeError('10J must retain seven unverified source-policy checkpoints');
}
function assertRelease(p){
 if(p.sourceId!=='census_cbp_state_2023'||
  p.officialEdition.archiveUrl!==CENSUS_ZIP||
  p.officialEdition.referenceYear!==2023||
  p.officialEdition.naicsVintage!=='2017'||
  p.operatorLocal10I.zipSha256!==LOCAL_SHA256||
  p.operatorLocal10I.cryptographicallyAuthenticatedToCensus!==false||
  p.officialEdition.completeRevisionLedgerAvailable!==false||
  p.officialEdition.authoritativePublishedChecksumFoundInReviewedMaterials!==false||
  p.archiveBytesAuthenticated!==false||
  p.sourceReleaseAuthenticated!==false||
  p.trustedSourceApproval!==false||
  p.sourceCollectionEnabled!==false||
  p.reportedReceipt.independentlyAttestedTransport!==false)
  throw new TypeError('10J release plan claims unknown publisher source trust');
}
function assertProvenance(p){
 if(p.source.id!=='census_cbp_state_2023'||
  p.source.canonicalArchiveUrl!==CENSUS_ZIP||
  p.source.enabled!==false||p.source.reviewStatus!=='pending'||
  p.officialPublishedMetadata.referenceYear!==2023||
  p.officialPublishedMetadata.naicsVintage!=='2017'||
  p.operatorLocalEvidence.zipSha256!==LOCAL_SHA256||
  p.archiveBytesAuthenticated!==false||
  p.releaseVersionAuthenticated!==false||
  p.publisherChecksumIndependentlyVerified!==false||
  p.independentPublisherSignatureVerified!==false||
  p.trustedSourceApproval!==false||
  p.sourceCollectionEnabled!==false||
  p.eligibleAutomatedEvidence!==0)
  throw new TypeError('10J provenance has no approved signed original');
}
function paperFingerprint(packet){
 return digest({
  mode:packet.mode,status:packet.status,
  asOf:packet.asOf,source:packet.source,
  proposedOneShotPlan:packet.proposedOneShotPlan,
  localDifference:packet.unverifiedLocalDifference,
  operatorObservations:packet.operatorObservations,
  approvalMatrix:packet.approvalMatrix,
  humanReviewTasks:packet.humanReviewTasks,
  blockers:packet.blockers,decision:packet.decision,
  never:NEVER.map(k=>packet[k]),
 });
}
/**
 * "Original" == two original 11C/11B inputs, not approved result packets.
 * The function does not accept or interpret a user's approval checkbox.
 */
export async function buildCbp23AuthorizationDecisionDossier(input){
 exact(input,INPUT,'11D source-access dossier request');
 exact(input.baseline,['admissionInput','captureFixture'],'first original 11C input');
 exact(input.candidate,['admissionInput','captureFixture'],'second original 11C input');
 const comparison=await compareOfflineSyntheticArchiveRevisions(input);
 if(comparison.mode!==LOCAL_ARCHIVE_COMPARISON_MODE||
  comparison.status!==LOCAL_ARCHIVE_COMPARISON_STATUS||
  !Object.values(LOCAL_ARCHIVE_CLASSES).includes(comparison.comparison.classification)||
  comparison.source.archiveUrl!==CENSUS_ZIP||
  comparison.source.sourceId!=='census_cbp_state_2023'||
  comparison.source.referenceYear!==2023||
  comparison.source.naicsVintage!=='2017'||
  comparison.publisherReleaseRevisionVerified!==false||
  comparison.sourceRightsApproved!==false||
  comparison.publicationEligible!==false||
  comparison.approvedSources!==0||
  comparison.verifiedRevisionCount!==0||
  comparison.networkRequests!==0||
  comparison.d1Writes!==0||comparison.modelCalls!==0)
  throw new TypeError('11C simulated comparison breached admission boundary');
 const admissions=[input.baseline.admissionInput,input.candidate.admissionInput];
 const reviews=admissions.map(a=>({
  policy:buildCbp23AccessPreflight({draft:a.cbpAccessDraft,asOf:a.asOf}),
  release:buildCbp23ReleaseVerificationPlan({receipt:a.cbpReceipt,asOf:a.asOf}),
  provenance:buildCbp23ProvenancePacket({review:a.cbpReview,asOf:a.asOf}),
 }));
 for(const each of reviews){
  assertPreflight(each.policy);assertRelease(each.release);
  assertProvenance(each.provenance);
 }
 const delta=comparison.comparison;
 const operatorChecks=Object.freeze(CHECK_IDS.map(id=>Object.freeze({
  id,
  baselineOperatorStatement:reviews[0].policy.findings.find(f=>f.id===id).state,
  candidateOperatorStatement:reviews[1].policy.findings.find(f=>f.id===id).state,
  independentlyVerified:false,
  grantsAccess:false,
 })));
 const checksReported=reviews.map(r=>r.policy.humanChecksReported);
 const approvals=Object.freeze(GATES.map(g=>Object.freeze({
  id:g.id,requiredProof:g.condition,
  decision:'BLOCKED_REQUIRES_INDEPENDENT_VERIFICATION',
  operatorClaimsAreProof:false,
  permissionGranted:false,
 })));
 const localDifference=Object.freeze({
  classification:delta.classification,
  reviewCode:delta.manualReviewCode,
  firstSyntheticArchiveSha256:comparison.captures[0].injectedZipSha256,
  secondSyntheticArchiveSha256:comparison.captures[1].injectedZipSha256,
  fullCsvBytesDifferent:delta.csvContentDifferent,
  zipPackagingDifferent:delta.zipPackagingDifferent,
  numberOfAuthenticatedIndependentPublisherSources:0,
  officialRevisionConfirmed:false,publicationEligible:false,
  sourceOnlyFictionalInputs:true,
 });
 const observation=Object.freeze({
  reportedAccessChecksBySyntheticPacket:Object.freeze(checksReported),
  operatorAccessStatements:operatorChecks,
  operatorReceiptStates:Object.freeze(reviews.map(x=>x.release.reportedReceipt.state)),
  operatorClaimedZipDigestRelationToPriorCopy:Object.freeze(
   reviews.map(x=>x.release.reportedReceipt.localShaComparison)),
  reportedProvenanceChecks:Object.freeze(reviews.map(x=>x.provenance.reportedCount)),
  exactCensusArchiveCandidateListedInHistoricalDocumentation:true,
  directoryMetadataProvesOriginalArchiveBytes:false,
  officialPublishedArchiveChecksumVerified:false,
  officialReleaseEditionOrErrataLedgerVerified:false,
  currentLiveWww2HostRobotsVerified:false,
  currentLiveWww2BulkRightsVerified:false,
  independentPublisherCaptureCount:0,
 });
 const requiredHumanTasks=Object.freeze([
  'VERIFY_CURRENT_EXACT_WWW2_HOST_ROBOTS_AND_BULK_ZIP_AUTOMATION_POLICY',
  'VERIFY_CBP2023_RELEASE_EDITION_ERRATA_AND_AUTHENTIC_ORIGINAL_BYTE_CUSTODY',
  'VERIFY_DATASET_REUSE_CITATION_PRIVACY_AND_EXACT_SOURCE_RIGHTS',
  'IMPLEMENT_AND_TEST_REAL_TLS_DNS_TIMEOUT_STREAMING_ABORT_BEFORE_ANY_APPROVED_GET',
  'AUDIT_PROVIDER_RATE_FREE_TIER_OPERATIONAL_COST_AND_FAIL_CLOSED_ROLLBACK',
  'OBTAIN_SEPARATE_OPERATOR_APPROVAL_WITH_EXACT_URL_AND_LIMITS',
  'KEEP_CBP_AND_QCEW_HISTORICAL_SURVEYS_UNJOINED_AND_UNPUBLISHED',
  ...comparison.humanReviewTasks,
 ]);
 const report={
  mode:SOURCE_DECISION_MODE,status:SOURCE_DECISION_STATUS,
  asOf:comparison.asOf,
  source:Object.freeze({
   id:'census_cbp_state_2023',publisher:'U.S. Census Bureau',
   exactCandidateUrl:CENSUS_ZIP,expectedHost:'www2.census.gov',
   dataYear:2023,declaredNaicsVintage:'2017',
   documentedReleaseDateInEarlier10JReview:'2025-06-26',
   documentationDateIndependentlyRecheckedInThisBuild:false,
   historicLocal10IZipSha256:LOCAL_SHA256,
   priorOperatorLocalHashIsPublisherAuthentication:false,
   liveOriginalSourceCaptured:false,
  }),
  proposedOneShotPlan:PLAN,
  unverifiedLocalDifference:localDifference,
  research:Object.freeze({
   elevenCComparisonFingerprint:comparison.comparisonFingerprintSha256,
   separateQcewYears:Object.freeze([...comparison.scope.qcewYears]),
   separateQcewVintage:comparison.scope.qcewVintage,
   inheritedHumanResearchTasks:comparison.research.inheritedHumanTaskIds.length,
   sourcesIndependentlyAuthenticated:0,
   cbpQcewCrossSurveyJoinPermitted:false,
  }),
  operatorObservations:observation,
  approvalMatrix:approvals,
  humanReviewTasks:requiredHumanTasks,
  blockers:Object.freeze([...REQUIRED_STOPS,
   ...(delta.csvContentDifferent?
    ['different_synthetic_csv_requires_official_edition_and_errata_review']:
    delta.zipPackagingDifferent?
    ['same_synthetic_csv_but_zip_wrapper_difference_requires_human_review']:
    ['identical_synthetic_local_zip_does_not_establish_separate_source']),
  ]),
  decision:Object.freeze({
   currentDecision:'NOT_AUTHORIZED_PENDING_EXACT_SOURCE_VERIFICATION',
   proposalNotAnApproval:true,
   oneGetApprovedNow:0,realRequestsAllowedNow:0,
   sourceRegistryApprovalGranted:false,
   independentRightsEvidenceSatisfied:false,
   officialArchiveReleaseAuthenticated:false,
   actualWallClockAndStreamControlsTested:false,
   operatorMustGiveSeparateExplicitConsent:true,
   readyForProduction:false,
  }),
  ...Object.fromEntries(NEVER.map(x=>[x,false])),
  simulatedInputComparisonOnly:true,realPublisherRequests:0,
  d1Writes:0,cloudflareWrites:0,modelCalls:0,
  newCostAuthorizedUsd:0,
 };
 report.localDossierFingerprintSha256=paperFingerprint(report);
 return Object.freeze(report);
}
function md(x){
 return String(x).replace(/\\/g,'\\\\').replace(/([*_|[\]()])/g,'\\$1')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/[\r\n]/g,' ').slice(0,290);
}
export function renderCbp23AuthorizationDecisionDossier(report){
 const r=report;
 if(!r||r.mode!==SOURCE_DECISION_MODE||
  r.status!==SOURCE_DECISION_STATUS||
  NEVER.some(x=>r[x]!==false)||
  r.simulatedInputComparisonOnly!==true||
  r.realPublisherRequests!==0||r.d1Writes!==0||
  r.cloudflareWrites!==0||r.modelCalls!==0||
  r.newCostAuthorizedUsd!==0||
  r.source?.exactCandidateUrl!==CENSUS_ZIP||
  r.source?.liveOriginalSourceCaptured!==false||
  r.source?.priorOperatorLocalHashIsPublisherAuthentication!==false||
  r.source?.documentationDateIndependentlyRecheckedInThisBuild!==false||
  r.proposedOneShotPlan!==PLAN&&
   JSON.stringify(canonical(r.proposedOneShotPlan))!==
    JSON.stringify(canonical(PLAN))||
  r.decision?.currentDecision!=='NOT_AUTHORIZED_PENDING_EXACT_SOURCE_VERIFICATION'||
  r.decision?.oneGetApprovedNow!==0||
  r.decision?.realRequestsAllowedNow!==0||
  r.decision?.sourceRegistryApprovalGranted!==false||
  r.decision?.operatorMustGiveSeparateExplicitConsent!==true||
  r.decision?.actualWallClockAndStreamControlsTested!==false||
  r.unverifiedLocalDifference?.sourceOnlyFictionalInputs!==true||
  r.unverifiedLocalDifference?.officialRevisionConfirmed!==false||
  r.unverifiedLocalDifference?.numberOfAuthenticatedIndependentPublisherSources!==0||
  !Object.values(LOCAL_ARCHIVE_CLASSES).includes(r.unverifiedLocalDifference?.classification)||
  r.research?.sourcesIndependentlyAuthenticated!==0||
  r.research?.cbpQcewCrossSurveyJoinPermitted!==false||
  r.operatorObservations?.currentLiveWww2HostRobotsVerified!==false||
  r.operatorObservations?.currentLiveWww2BulkRightsVerified!==false||
  !Array.isArray(r.approvalMatrix)||
  r.approvalMatrix.length!==GATES.length||
  GATES.some((spec,i)=>r.approvalMatrix[i]?.id!==spec.id||
   r.approvalMatrix[i]?.decision!=='BLOCKED_REQUIRES_INDEPENDENT_VERIFICATION'||
   r.approvalMatrix[i]?.permissionGranted!==false||
   r.approvalMatrix[i]?.operatorClaimsAreProof!==false)||
  !Array.isArray(r.humanReviewTasks)||r.humanReviewTasks.length>20||
  !Array.isArray(r.blockers)||r.blockers.length<REQUIRED_STOPS.length||
  REQUIRED_STOPS.some(x=>!r.blockers.includes(x))||
  !SHA.test(r.localDossierFingerprintSha256??'')||
  paperFingerprint(r)!==r.localDossierFingerprintSha256)
  throw new TypeError('Only an unapproved, deterministic source review dossier may be rendered');
 const d=r.unverifiedLocalDifference,plan=r.proposedOneShotPlan;
 const lines=[
  '# CHUCK | BUILD_11D Census CBP original-source authorization review','',
  '**CURRENT DECISION: NOT AUTHORIZED — ZERO PUBLISHER REQUESTS**','',
  '**Candidate original ZIP (not contacted):** '+r.source.exactCandidateUrl,
  '**Dataset:** 2023 State CBP, declared 2017 NAICS',
  '**Original operator research snapshot:** '+md(r.asOf),
  '**Synthetic pair classification:** '+md(d.classification),
  '**Official edition/revision verified:** NO',
  '**www2 robots, bulk rights and release authenticity:** NOT VERIFIED',
  '**Separate operator permission:** NOT GIVEN',
  '**Local dossier fingerprint (NOT a signature):** '+r.localDossierFingerprintSha256,'',
  '## Proposed future ONE-SHOT limits — NOT EXECUTABLE','',
  '- Exact HTTPS GET URL and host: '+plan.exactCandidateHttpsUrl,
  '- Attempts/retries/redirects: 1 / 0 / 0 (proposed only)',
  '- Max response ZIP: '+plan.maxZipBytesIfLaterApproved+' bytes (24 MiB)',
  '- Deadline: '+plan.proposedRealWallClockTimeoutMs+' ms; NOT enforced by current code',
  '- Credentials/cookies/scheduling: forbidden',
  '- Target Cloudflare budget: $'+plan.plannedCloudflareMonthlyTargetUsd+
   '/month; NO hard billing cap and NO authorized new spend',
  '- Current real publisher request allowance: ZERO','',
  '## Admission and authorization gates (all blocked)','',
 ];
 for(const gate of r.approvalMatrix)
  lines.push('- **'+md(gate.id)+'** — BLOCKED. Requires: '+md(gate.requiredProof));
 lines.push('','## Operator-reported review checkpoints (NOT permissions)','');
 for(const check of r.operatorObservations.operatorAccessStatements)
  lines.push('- '+md(check.id)+': baseline '+md(check.baselineOperatorStatement)+
   ', candidate '+md(check.candidateOperatorStatement)+'; independently verified: NO');
 lines.push('','## Manual follow-up only','');
 for(const task of r.humanReviewTasks)lines.push('- '+md(task));
 lines.push('','**No live fetch, publisher-data admission, producer queue, production D1, Worker deploy, paid AI, market conclusion or LYNX change.**','');
 return lines.join('\n');
}
