// BUILD_10Y — offline source-admission and lineage gate.
// The registry drafts, Census 10J worksheets and 10K/L/W/X diagnostics are
// recomputed from ORIGINAL operator inputs. No submitted approvals are trusted.
// NEVER grants source admission, publication, crawling, D1, model or LYNX access.
import {prepareSourceReviewDraft} from './sourceApproval.js';
import {
 createCbp23ProvenanceReviewDraft,buildCbp23ProvenancePacket,
 CENSUS_ZIP,LOCAL_SHA256,
} from './cbp23SourceProvenance.js';
import {
 createCbp23ReleaseReceiptDraft,buildCbp23ReleaseVerificationPlan,
} from './cbp23ReleaseVerification.js';
import {
 createCbp23AccessPreflightDraft,buildCbp23AccessPreflight,
} from './cbp23AccessPreflight.js';
import {assessOfflineEvidenceQuality} from './offlineEvidenceQuality.js';
import {assessOfflineHistoricalDisagreements} from './offlineHistoricalDisagreements.js';

export const SOURCE_ADMISSION_MODE='chmi-offline-source-admission-lineage-v1';
export const SOURCE_ADMISSION_STATUS='BLOCKED_ORIGIN_RELEASE_RIGHTS_NOT_ATTESTED';
export const SOURCE_ADMISSION_MAX_CARDS=30;
const FIELDS=['evidenceInput','cohortInput','registryCandidates',
 'cbpReview','cbpReceipt','cbpAccessDraft','asOf'];
const REGISTRY=['id','organization','hostname','sourceClass',
 'allowedMethods','seedUrl','method'];
const FALSE_KEYS=[
 'registrySourceEnabled','publisherIdentityAuthenticated',
 'cbpArchiveAuthenticated','cbpReleaseVersionAuthenticated',
 'cbpBulkAccessAllowed','operatorLocalDataAuthenticated',
 'independentSourcesVerified','trustedSourceApproval',
 'verifiedMarketContradiction','marketDirectionEstablished',
 'publicationEligible','sourceCollectionEnabled','analystAutoRunAllowed',
 'productionReady','lynxConnectionEnabled',
];
const SAFE_CHECK='NOT_INDEPENDENTLY_AUTHENTICATED';
function exact(x,keys,label){
 if(x===null||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  Object.keys(x).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(x,k)))
  throw new TypeError('Invalid '+label+' fields');
}
function registryLineage(quality,candidates){
 if(!Array.isArray(candidates)||candidates.length!==quality.annotations.length||
  candidates.length>SOURCE_ADMISSION_MAX_CARDS)
  throw new TypeError('One pending source-registry identity is required per operator card');
 const requested=new Map();
 for(const source of candidates){
  exact(source,REGISTRY,'unapproved source registry candidate');
  if(requested.has(source.id))throw new TypeError('Duplicate source registry identity');
  requested.set(source.id,source);
 }
 return Object.freeze(quality.annotations.map(card=>{
  const candidate=requested.get(card.sourceId);
  if(!candidate||candidate.organization!==card.publisher||
   candidate.hostname!==card.host||candidate.seedUrl!==card.url)
   throw new TypeError('Registry draft does not match original source card identity, host and URL');
  // Strict sourceApproval -> sourceRegistry / URL policy. Even an otherwise
  // valid draft is pending and max_pages_per_day = 0.
  const draft=prepareSourceReviewDraft({
   id:candidate.id,organization:candidate.organization,
   hostname:candidate.hostname,sourceClass:candidate.sourceClass,
   allowedMethods:candidate.allowedMethods,seedUrl:candidate.seedUrl,
  },{endpointUrl:card.url,method:candidate.method});
  if(draft.collectionEnabled!==false||draft.executable!==false||
   draft.source.enabled!==false||draft.source.reviewStatus!=='pending'||
   draft.review.review_status!=='pending'||
   draft.review.max_pages_per_day!==0)
   throw new TypeError('Registry draft must remain disabled and pending');
  return Object.freeze({
   sourceId:card.sourceId,claimedPublisher:card.publisher,
   declaredHostname:card.host,canonicalCandidateUrl:card.url,
   operatorReportedOriginal:card.rootDocumentId,
   declaredSourceClass:draft.source.sourceClass,
   declaredMethod:draft.review.method,
   sourceReviewStatus:'PENDING_OPERATOR_REVIEW',
   publisherOwnershipAuthenticated:false,sourceRightsApproved:false,
   sourceUrlCollectionAuthorized:false,
   independentDocumentOriginConfirmed:false,
  });
 }).sort((a,b)=>a.sourceId.localeCompare(b.sourceId)));
}
function originalFamilies(items){
 const groups=new Map();
 for(const c of items){
  if(!groups.has(c.operatorReportedOriginal))groups.set(c.operatorReportedOriginal,[]);
  groups.get(c.operatorReportedOriginal).push(c);
 }
 return Object.freeze([...groups.entries()].sort(([a],[b])=>a.localeCompare(b))
  .map(([root,group])=>Object.freeze({
   reportedOriginalId:root,
   noteCount:group.length,
   sourceIds:Object.freeze(group.map(x=>x.sourceId).sort()),
   declaredPublisherLabels:Object.freeze([...new Set(
    group.map(x=>x.claimedPublisher.toLowerCase().trim()))].sort()),
   declaredHosts:Object.freeze([...new Set(group.map(x=>x.declaredHostname))].sort()),
   repeatedOperatorRoot:group.length>1,
   provenIndependentOriginals:0,
   samePublisherDocumentAuthenticated:false,
   republicationChainAuthenticated:false,
  })));
}
export function createOfflineCbp23AdmissionDrafts(){
 // These are not trust assertions and not an authorization to fetch ZIP bytes.
 return {
  cbpReview:createCbp23ProvenanceReviewDraft(),
  cbpReceipt:createCbp23ReleaseReceiptDraft(),
  cbpAccessDraft:createCbp23AccessPreflightDraft(),
 };
}
export function assessOfflineSourceAdmission(input){
 exact(input,FIELDS,'source admission request');
 if(input.asOf!==input.evidenceInput?.brief?.asOf||
  input.asOf!==input.cohortInput?.asOf)
  throw new TypeError('All offline source/research snapshots must share an exact UTC instant');
 const quality=assessOfflineEvidenceQuality(input.evidenceInput);
 const historical=assessOfflineHistoricalDisagreements({
  evidenceInput:input.evidenceInput,cohortInput:input.cohortInput,
 });
 const lineage=registryLineage(quality,input.registryCandidates);
 const families=originalFamilies(lineage);
 const cbp=buildCbp23ProvenancePacket({
  review:input.cbpReview,asOf:input.asOf,
 });
 const receipt=buildCbp23ReleaseVerificationPlan({
  receipt:input.cbpReceipt,asOf:input.asOf,
 });
 const access=buildCbp23AccessPreflight({
  draft:input.cbpAccessDraft,asOf:input.asOf,
 });
 if(cbp.source.canonicalArchiveUrl!==CENSUS_ZIP||
  receipt.officialEdition.archiveUrl!==CENSUS_ZIP||
  access.proposedTransport.url!==CENSUS_ZIP||
  cbp.operatorLocalEvidence.zipSha256!==LOCAL_SHA256||
  receipt.operatorLocal10I.zipSha256!==LOCAL_SHA256||
  access.proposedTransport.archiveSha256ExpectedFromPreviouslyAcceptedLocalFile!==LOCAL_SHA256||
  cbp.archiveBytesAuthenticated!==false||
  receipt.archiveBytesAuthenticated!==false||
  access.sourceBytesAuthenticated!==false||
  access.sourcePermissionsIndependentlyCleared!==false||
  access.proposedTransport.executable!==false||
  access.actualPublisherRequests!==0)
  throw new TypeError('Census source identity or zero-network provenance boundary changed');
 const reported=receipt.reportedReceipt;
 const digestState=reported.localShaComparison;
 const missing=[];
 if(reported.state!=='NOT_COLLECTED'&&
  reported.state!=='OPERATOR_REPORTED_NOT_INDEPENDENTLY_ATTESTED')
  throw new TypeError('Receipt source is not a blocked operator observation');
 if(digestState==='OPERATOR_REPORTED_BYTES_HASH_DIFFER_FROM_LOCAL_10I')
  missing.push('operator_receipt_hash_differs_from_accepted_local_bytes');
 else if(digestState==='OPERATOR_REPORTED_BYTES_HASH_MATCH_LOCAL_10I')
  missing.push('operator_entered_checksum_match_is_not_publisher_authentication');
 else if(digestState==='NO_OPERATOR_RECEIPT')
  missing.push('no_original_publisher_response_receipt');
 else throw new TypeError('Unexpected source byte attestation state');
 const blockers=Object.freeze([...new Set([
  'registry_entries_are_pending_drafts_not_trusted_source_records',
  'publisher_ownership_of_source_card_domains_not_authenticated',
  'operator_declared_document_roots_cannot_prove_independent_origins',
  'cbp_documentation_host_and_archive_host_are_distinct_access_scopes',
  'cbp_archive_binary_transport_not_approved_by_registry_html_methods',
  'census_release_revision_rights_robots_and_original_bytes_not_authenticated',
  'qcew_historical_file_bytes_are_operator_local_not_publisher_attested',
  'cross_survey_cbp_qcew_join_not_approved_or_methodologically_verified',
  'no_verified_primary_market_claim_or_current_market_growth_thesis',
  'no_approved_network_transport_or_live_collector_implementation',
  'separate_operator_authorization_for_any_publisher_get_missing',
  ...missing,
  ...cbp.blockers.map(x=>'cbp_provenance:'+x),
  ...receipt.warnings.map(x=>'cbp_release:'+x),
  ...access.blockers.map(x=>'cbp_access:'+x),
  ...(historical.summary.rootValueDisagreements?
   ['operator_reported_numeric_disagreement_is_not_verified_contradiction']:[]),
  ...(historical.summary.historicalFlagsIdentified?
   ['historical_value_suppression_absence_or_scope_needs_manual_review']:[]),
 ])]);
 const statusFlags=Object.fromEntries(FALSE_KEYS.map(k=>[k,false]));
 return Object.freeze({
  mode:SOURCE_ADMISSION_MODE,status:SOURCE_ADMISSION_STATUS,
  asOf:input.asOf,origin:quality.origin,research:Object.freeze(quality.research),
  summary:Object.freeze({
   cards:quality.summary.cards,
   pendingRegistryDrafts:lineage.length,
   declaredRootFamilies:families.length,
   repeatedReportedRootFamilies:families.filter(x=>x.repeatedOperatorRoot).length,
   cbpManualChecksReported:cbp.reportedCount,
   cbpManualChecksPending:cbp.pendingCount,
   cbpHostChecksReported:access.humanChecksReported,
   cbpHostChecksPending:access.humanChecksPending,
   historicalOperatorConflicts:historical.summary.rootValueDisagreements,
   historicalQcewNoteChecks:historical.summary.qcewOperatorNotes,
   historicalQcewValueDisagreements:historical.summary.qcewTextDisagreements,
   historicalDiagnosticFlags:historical.summary.historicalFlagsIdentified,
   manualResearchTasks:historical.summary.inheritedTenLTasks,
   researchTasksOmitted:historical.summary.inheritedTenLTasksOmitted,
   authenticatedPublisherSources:0,admittedEvidenceClaims:0,
  }),
  registryLineage:lineage,reportedOriginalFamilies:families,
  cbpReleaseLineage:Object.freeze({
   sourceId:cbp.source.id,canonicalArchiveUrl:CENSUS_ZIP,
   referenceYear:cbp.officialPublishedMetadata.referenceYear,
   declaredNaicsVintage:cbp.officialPublishedMetadata.naicsVintage,
   historicallyAcceptedOperatorLocalSha256:LOCAL_SHA256,
   reportedReceiptStatus:reported.state,
   claimedChecksumComparison:digestState,
   documentedReleaseDate:cbp.officialPublishedMetadata.documentedReleaseDate,
   sourceBytesProvenPublisherOrigin:false,revisionHistoryAttested:false,
   hostAccessRightsCleared:false,sourceAdmitted:false,
  }),
  qcewLocalLineage:Object.freeze({
   dataset:'qcew_annual',
   referenceYears:Object.freeze([...historical.localQcewYears]),
   declaredNaicsVintage:historical.declaredNaicsVintage,
   localHashes:Object.freeze([...historical.localQcewHashes]),
   publisherCaptureAuthenticated:false,
   methodologyAndVintageIndependentlyAligned:false,
  }),
  researchLineage:Object.freeze({
   sourceQualityMode:quality.mode,
   historicalDisagreementMode:historical.mode,
   sourceGapMode:historical.sourceGapMode,
   historicalFlags:historical.summary.historicalFlagsIdentified,
   reportedDisagreementCandidates:historical.summary.rootValueDisagreements,
   qcewTextDisagreementCandidates:historical.summary.qcewTextDisagreements,
   verifiedMarketSignals:0,verifiedContradictions:0,
  }),
  humanFollowUp:Object.freeze(historical.inheritedHumanResearch.map(x=>Object.freeze({
   taskId:x.taskId,priority:x.priority,issueCode:x.issueCode,
   status:'PENDING_HUMAN_RESEARCH',
  }))),
  blockers,
  ...statusFlags,
  sourceFileImportAllowedForOfflineChecksOnly:true,
  manuallyPromotedSourceRecords:0,
  admittedEvidenceClaims:0,
  automatedPublisherRequests:0,networkRequests:0,cloudflareWrites:0,
  d1Writes:0,modelCalls:0,
 });
}
function escapeMd(value){
 return String(value).replace(/\\/g,'\\\\')
  .replace(/([*_|[\]()])/g,'\\$1').replace(/\x60/g,'&#96;')
  .replace(/</g,'&lt;').replace(/>/g,'&gt;')
  .replace(/[\r\n]/g,' ').slice(0,280);
}
export function renderOfflineSourceAdmission(report){
 if(!report||report.mode!==SOURCE_ADMISSION_MODE||
  report.status!==SOURCE_ADMISSION_STATUS||
  FALSE_KEYS.some(k=>report[k]!==false)||
  report.sourceFileImportAllowedForOfflineChecksOnly!==true||
  report.manuallyPromotedSourceRecords!==0||report.admittedEvidenceClaims!==0||
  report.networkRequests!==0||report.automatedPublisherRequests!==0||
  report.cloudflareWrites!==0||report.d1Writes!==0||report.modelCalls!==0||
  !Array.isArray(report.registryLineage)||
  report.registryLineage.length>SOURCE_ADMISSION_MAX_CARDS||
  !Array.isArray(report.reportedOriginalFamilies)||
  report.reportedOriginalFamilies.length>SOURCE_ADMISSION_MAX_CARDS||
  !Array.isArray(report.humanFollowUp)||report.humanFollowUp.length>72||
  !Array.isArray(report.blockers)||report.blockers.length>120||
  report.cbpReleaseLineage?.sourceAdmitted!==false||
  report.cbpReleaseLineage?.sourceBytesProvenPublisherOrigin!==false||
  report.qcewLocalLineage?.publisherCaptureAuthenticated!==false||
  report.researchLineage?.verifiedMarketSignals!==0||
  report.researchLineage?.verifiedContradictions!==0||
  report.registryLineage.some(x=>x.sourceUrlCollectionAuthorized!==false||
   x.publisherOwnershipAuthenticated!==false||x.sourceRightsApproved!==false))
  throw new TypeError('Only unapproved offline source-admission reports may be rendered');
 const s=report.summary;
 const lines=[
  '# CHUCK | Offline Source Admission — BLOCKED','',
  '**No original publisher source or market claim independently authenticated.**',
  '**Market:** '+escapeMd(report.research.market),
  '**UTC snapshot:** '+escapeMd(report.asOf),
  '**10K operator cards:** '+s.cards,
  '**Pending source-registry drafts:** '+s.pendingRegistryDrafts,
  '**Operator-declared original families:** '+s.declaredRootFamilies,
  '**Repeated claimed originals:** '+s.repeatedReportedRootFamilies,
  '**Inherited manual research tasks:** '+s.manualResearchTasks,
  '**Admitted evidence claims:** ZERO',
  '**Published market verdict:** NOT ESTABLISHED','',
  '## Registry source references — NOT PERMISSIONS','',
 ];
 for(const item of report.registryLineage)
  lines.push('- '+escapeMd(item.sourceId)+' / '+
   escapeMd(item.declaredHostname)+': PENDING; publisher unverified');
 lines.push('','## Census CBP 2023 archive lineage — NOT AUTHENTICATED','',
  '- Local historical ZIP SHA-256: '+
   escapeMd(report.cbpReleaseLineage.historicallyAcceptedOperatorLocalSha256),
  '- Operator-reported receipt state: '+
   escapeMd(report.cbpReleaseLineage.reportedReceiptStatus),
  '- Operator checksum string comparison: '+
   escapeMd(report.cbpReleaseLineage.claimedChecksumComparison),
  '- Release revision, www2 robots/rights and original bytes: NOT ATTESTED',
  '','## QCEW annual historical files — UNVERIFIED','',
  '- Source-local SHA256: '+report.qcewLocalLineage.localHashes.map(escapeMd).join(', '),
  '- Years: '+report.qcewLocalLineage.referenceYears.join(', ')+
   '; declared NAICS vintage: '+escapeMd(report.qcewLocalLineage.declaredNaicsVintage),
  '- Descriptive source conflicts: '+report.researchLineage.reportedDisagreementCandidates,
  '- Descriptive historical measurement flags: '+report.researchLineage.historicalFlags,
  '','## Manual evidence and source-access blockers','');
 for(const item of report.blockers.slice(0,65))lines.push('- '+escapeMd(item));
 if(report.blockers.length>65)
  lines.push('- '+(report.blockers.length-65)+' further blockers omitted from display.');
 lines.push('','**NO publisher GET, source approval, collector, scheduled task, production D1 write, AI, current demand claim, LYNX connection or Cloudflare deployment.**','');
 return lines.join('\n');
}
