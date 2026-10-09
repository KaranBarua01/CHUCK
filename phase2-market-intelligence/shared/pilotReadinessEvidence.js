// Chuck Part 2 Build 06B.3: independent source dossier and OFFLINE pilot planning.
// Pure validation. It never resolves DNS, contacts publishers, runs Wrangler,
// touches remote D1, approves sources, or authorizes a deployed Worker.
const SOURCE_ID='source_fed_board_press';
const FEED='https://www.federalreserve.gov/feeds/press_all.xml';
const PUBLISHER='Board of Governors of the Federal Reserve System';
const PROD_D1_ID='0dd4c6e7-98e7-4427-96b4-6e50ccc66618';
const TEST_D1_ID='00000000-0000-4000-8000-000000000006';
const TEST_D1_NAME='chmi-pilot-fixture-local';
const EXPECTED=Object.freeze([
  ['feed_directory','https://www.federalreserve.gov/feeds/feeds.htm',
    'official_feed_listed','public_page_observed'],
  ['general_reuse','https://www.federalreserve.gov/disclaimer.htm',
    'board_content_generally_public_domain_with_exceptions','public_page_observed'],
  ['site_policy','https://www.federalreserve.gov/website-linking-policies.htm',
    'site_security_and_third_party_rights_require_review','public_page_observed'],
  ['robots','https://www.federalreserve.gov/robots.txt',
    'file_not_accessible_for_verification','unverified'],
  ['feed_bytes',FEED,'xml_bytes_not_inspected','unverified'],
]);
const OPEN=Object.freeze([
  'independent_machine_access_permission_missing',
  'actual_robots_policy_not_reviewed',
  'actual_feed_response_not_inspected',
  'production_egress_protection_not_validated',
  'production_xml_parser_not_validated',
  'nonproduction_remote_d1_concurrency_not_tested',
  'cloudflare_account_spend_stop_not_verified',
  'explicit_one_request_trial_authorization_missing',
]);
const DAY=/^\d{4}-\d{2}-\d{2}$/;
function parsedDay(s){
  if(typeof s!=='string'||!DAY.test(s))return null;
  const n=Date.parse(s+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===s?n:null;
}
function exactObservation(actual,expected){
  return actual && typeof actual==='object' && !Array.isArray(actual) &&
    actual.check===expected[0] && actual.url===expected[1] &&
    actual.finding===expected[2] && actual.verification===expected[3] &&
    Object.keys(actual).length===4;
}
function imm(data){return Object.freeze(data);}

/**
 * A public-page lookup is a research breadcrumb, NOT a rights attestation.
 * Even a caller's claims of "approved" are treated as invalid inputs.
 * Every output remains blocked until an entirely separate future release.
 */
export function assessOfflineFedPublisherDossier(candidate,dossier,{asOfUtc}={}){
  const invalid=[];
  if(!candidate || typeof candidate!=='object' || Array.isArray(candidate) ||
     candidate.candidateId!==SOURCE_ID || candidate.endpointUrl!==FEED ||
     candidate.organization!==PUBLISHER || candidate.method!=='rss' ||
     candidate.robotsReviewStatus!=='not_verified' ||
     candidate.machineAccessReviewStatus!=='not_approved' ||
     candidate.feedResponseReviewStatus!=='not_validated' ||
     candidate.trialApprovalStatus!=='pending' ||
     candidate.sourceRegistryEnabled!==false ||
     candidate.collectionEnabled!==false ||
     candidate.readyForLiveRequest!==false ||
     candidate.claimedPublisherApproval!==false)
    invalid.push('unexpected_candidate_or_approval_claim');
  if(!dossier || typeof dossier!=='object' || Array.isArray(dossier) ||
     dossier.schemaVersion!==1 || dossier.sourceId!==SOURCE_ID ||
     dossier.feedUrl!==FEED || dossier.publisher!==PUBLISHER ||
     dossier.researchMethod!=='public_reference_lookup_only' ||
     dossier.robotsReviewStatus!=='not_verified' ||
     dossier.publisherAutomatedAccessPermission!=='not_verified' ||
     dossier.thirdPartyContentRights!=='not_reviewed' ||
     dossier.feedBodyCompatibility!=='not_validated' ||
     dossier.independentHumanReviewer!==null ||
     dossier.humanApprovalRecorded!==false ||
     dossier.releaseApprovalRecorded!==false ||
     dossier.collectorEnabled!==false)
    invalid.push('untrusted_or_overstated_dossier');
  const then=parsedDay(dossier?.researchCheckedDate);
  const now=parsedDay(asOfUtc);
  if(then===null||now===null||then>now || now-then>14*86400000)
    invalid.push('missing_future_or_stale_research_date');
  if(!Array.isArray(dossier?.observations)||
     dossier.observations.length!==EXPECTED.length||
     !EXPECTED.every(([...v],i)=>exactObservation(dossier.observations[i],v)))
    invalid.push('missing_mismatched_or_unverified_reference');
  // Do not trust research to prove publisher permission, robots, or SSRF.
  return imm({
    mode:'offline_public_reference_assessment',
    sourceId:SOURCE_ID,reviewedDate:then===null?null:dossier.researchCheckedDate,
    documentedPublicPages:invalid.length===0?3:0,
    robotsVerified:false,feedBytesValidated:false,
    independentHumanApproval:false,
    publisherAccessApproved:false,
    status:'pending_blocked',
    invalidEvidence:imm([...new Set(invalid)]),
    openControls:OPEN,
    openControlCount:OPEN.length,
    canActivate:false,canDeploy:false,canFetchNow:false,
    networkRequests:0,remoteD1Writes:0,
  });
}

/** Local-only D1 fixture config; production ID is explicitly prohibited. */
export function inspectLocalOnlyD1Fixture(config){
  const entry=Array.isArray(config?.d1_databases)&&
    config.d1_databases.length===1?config.d1_databases[0]:null;
  const ok=Boolean(config && typeof config==='object' &&
    config.name==='chmi-pilot-fixture-local-only' &&
    config.main==='chph2-mi-collector/src/index.js' &&
    config.workers_dev===false &&
    config.preview_urls===false &&
    config.vars?.PHASE2_CRAWLER_ENABLED==='false' &&
    entry?.binding==='MI_DB' &&
    entry.database_name===TEST_D1_NAME &&
    entry.database_id===TEST_D1_ID &&
    entry.database_id!==PROD_D1_ID &&
    entry.remote!==true);
  return imm({
    mode:'offline_local_d1_fixture_only',
    configMatchesIsolatedFixture:ok,
    databaseName:ok?TEST_D1_NAME:null,
    remoteD1Tested:false,
    productionD1Tested:false,
    canUseRemoteDatabase:false,
    canApplyMigrationsToProduction:false,
    remoteD1Writes:0,
    blockers:imm(ok?['local_sqlite_is_not_real_remote_d1']:
      ['untrusted_local_d1_configuration','local_sqlite_is_not_real_remote_d1']),
  });
}

/**
 * A deliberately inoperable HTTP-request specification used to review a
 * future one-request trial. NOT a RequestInit and not passed to networking.
 * Hardcoded destination; nothing from inbound URL, headers or cookies.
 */
export function planOfflineOneRequestPilot(candidate,dossier,{asOfUtc}={}){
  const assessment=assessOfflineFedPublisherDossier(candidate,dossier,{asOfUtc});
  const valid=assessment.invalidEvidence.length===0;
  return imm({
    mode:'offline_single_request_design_only',
    sourceId:SOURCE_ID,
    targetUrl:valid?FEED:null,
    fixedHostname:valid?'www.federalreserve.gov':null,
    method:'GET',
    requestHeaders:imm({'Accept':'application/rss+xml, application/xml;q=0.9, text/xml;q=0.8'}),
    followsRedirects:false,
    forwardsIncomingHeaders:false,
    forwardsCredentials:false,
    forwardsCookies:false,
    acceptsUserSuppliedUrl:false,
    usesDnsFixtureAsPermission:false,
    requiresSeparateTrustedEgressReview:true,
    requiresActualNetworkAbortSignal:true,
    maxRetries:0,maxRedirects:0,
    maxRequestsIfSeparatelyAuthorized:1,
    totalDeadlineMilliseconds:4000,
    responseBytesMaximum:65536,
    contents:'rss_metadata_only',
    state:'NOT_AUTHORIZED',
    blockers:imm([...assessment.invalidEvidence,...assessment.openControls]),
    networkRequestsNow:0,remoteD1Writes:0,
    executable:false,canCollectNow:false,
  });
}
