import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  assessOfflineFedPublisherDossier,inspectLocalOnlyD1Fixture,
  planOfflineOneRequestPilot,
} from '../shared/pilotReadinessEvidence.js';
import {reportOfflinePilotReleaseBlockers} from '../shared/offlineReleaseChecklist.js';

const load=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const candidate=load('../config/first-real-source-candidate.v1.json');
const dossier=load('../config/federal-reserve-review-dossier.v1.json');
const localConfig=load('./fixtures/wrangler.pilot-local.jsonc');
const realConfig=load('../chph2-mi-collector/wrangler.jsonc');
const asOfUtc='2026-10-10';
const review=(c=candidate,d=dossier,asOf=asOfUtc)=>
  assessOfflineFedPublisherDossier(c,d,{asOfUtc:asOf});

test('three official public references are recorded without claiming crawler permission',()=>{
  const out=review();
  assert.equal(out.mode,'offline_public_reference_assessment');
  assert.equal(out.documentedPublicPages,3);
  assert.equal(out.sourceId,'source_fed_board_press');
  assert.deepEqual(out.invalidEvidence,[]);
  assert.equal(out.openControlCount,8);
  assert.equal(out.status,'pending_blocked');
  assert.equal(out.robotsVerified,false);
  assert.equal(out.feedBytesValidated,false);
  assert.equal(out.independentHumanApproval,false);
  assert.equal(out.publisherAccessApproved,false);
  assert.equal(out.canActivate,false);
  assert.equal(out.canDeploy,false);
  assert.equal(out.canFetchNow,false);
  assert.equal(out.networkRequests,0);
  assert.equal(out.remoteD1Writes,0);
  assert.ok(Object.isFrozen(out.openControls));
});

test('real-source dossier keeps robots/feed bytes unverified and permission pending',()=>{
  assert.equal(dossier.observations.length,5);
  assert.equal(dossier.observations[0].url,'https://www.federalreserve.gov/feeds/feeds.htm');
  assert.equal(dossier.observations[1].finding,
    'board_content_generally_public_domain_with_exceptions');
  assert.equal(dossier.observations[3].verification,'unverified');
  assert.equal(dossier.observations[4].verification,'unverified');
  assert.equal(dossier.publisherAutomatedAccessPermission,'not_verified');
  assert.equal(dossier.robotsReviewStatus,'not_verified');
  assert.equal(dossier.feedBodyCompatibility,'not_validated');
  assert.equal(dossier.independentHumanReviewer,null);
  assert.equal(dossier.humanApprovalRecorded,false);
  assert.equal(candidate.collectionEnabled,false);
  assert.equal(candidate.readyForLiveRequest,false);
  assert.equal(candidate.claimedPublisherApproval,false);
});

test('forged robots permission, human approval or third-party rights claims fail closed',()=>{
  const mutations=[
    {robotsReviewStatus:'verified'},
    {publisherAutomatedAccessPermission:'approved'},
    {thirdPartyContentRights:'unrestricted'},
    {feedBodyCompatibility:'validated'},
    {independentHumanReviewer:'somebody'},
    {humanApprovalRecorded:true},
    {releaseApprovalRecorded:true},
    {collectorEnabled:true},
    {researchMethod:'publisher_license_document'},
    {schemaVersion:2},
  ];
  for(const changed of mutations){
    const out=review(candidate,{...dossier,...changed});
    assert.ok(out.invalidEvidence.includes('untrusted_or_overstated_dossier'),JSON.stringify(changed));
    assert.equal(out.canActivate,false);
    assert.equal(out.canDeploy,false);
    assert.equal(out.documentedPublicPages,0);
  }
});

test('swapped URLs, altered observations, absent robots, and unverified official pages invalidate dossier',()=>{
  const mutations=[
    {observations:dossier.observations.slice(0,4)},
    {observations:[...dossier.observations].reverse()},
    {observations:dossier.observations.map((o,i)=>i===0?{...o,url:'https://fake.example.org/feeds'}:o)},
    {observations:dossier.observations.map((o,i)=>i===3?{...o,verification:'approved'}:o)},
    {observations:dossier.observations.map((o,i)=>i===4?{...o,verification:'public_page_observed'}:o)},
    {observations:dossier.observations.map((o,i)=>i===2?{...o,hidden:true}:o)},
    {feedUrl:'https://other.example.org/feed'},
    {publisher:'Unknown newspaper'},
  ];
  for(const changed of mutations){
    const out=review(candidate,{...dossier,...changed});
    assert.ok(out.invalidEvidence.length>0,JSON.stringify(changed));
    assert.equal(out.canFetchNow,false);
  }
});

test('stale, future or malformed source research dates do not satisfy a valid dossier',()=>{
  for(const [date,asOf] of [
    ['2026-10-10','2026-11-02'],
    ['2026-10-11','2026-10-10'],
    ['2026-02-30','2026-10-10'],
    ['yesterday','2026-10-10'],
    ['2026-10-10','not-a-date'],
  ]){
    const out=review(candidate,{...dossier,researchCheckedDate:date},asOf);
    assert.ok(out.invalidEvidence.includes('missing_future_or_stale_research_date'));
    assert.equal(out.status,'pending_blocked');
  }
});

test('activating or replacing source candidate cannot transform the dossier into authorization',()=>{
  for(const changed of [
    {candidateId:'source_other'},
    {endpointUrl:'https://evil.example.org/redirect'},
    {trialApprovalStatus:'approved'},
    {robotsReviewStatus:'verified'},
    {machineAccessReviewStatus:'approved'},
    {feedResponseReviewStatus:'validated'},
    {sourceRegistryEnabled:true},
    {collectionEnabled:true},
    {readyForLiveRequest:true},
    {claimedPublisherApproval:true},
  ]){
    const out=review({...candidate,...changed});
    assert.ok(out.invalidEvidence.includes('unexpected_candidate_or_approval_claim'));
    assert.equal(out.canActivate,false);
  }
});

test('one-request plan is hardcoded and inert; never forwards client headers or credentials',()=>{
  const p=planOfflineOneRequestPilot(candidate,dossier,{asOfUtc});
  assert.equal(p.mode,'offline_single_request_design_only');
  assert.equal(p.targetUrl,'https://www.federalreserve.gov/feeds/press_all.xml');
  assert.equal(p.fixedHostname,'www.federalreserve.gov');
  assert.equal(p.method,'GET');
  assert.deepEqual(Object.keys(p.requestHeaders),['Accept']);
  assert.equal(p.followsRedirects,false);
  assert.equal(p.forwardsIncomingHeaders,false);
  assert.equal(p.forwardsCredentials,false);
  assert.equal(p.forwardsCookies,false);
  assert.equal(p.acceptsUserSuppliedUrl,false);
  assert.equal(p.usesDnsFixtureAsPermission,false);
  assert.equal(p.requiresSeparateTrustedEgressReview,true);
  assert.equal(p.requiresActualNetworkAbortSignal,true);
  assert.equal(p.maxRetries,0);
  assert.equal(p.maxRedirects,0);
  assert.equal(p.maxRequestsIfSeparatelyAuthorized,1);
  assert.equal(p.totalDeadlineMilliseconds,4000);
  assert.equal(p.responseBytesMaximum,65536);
  assert.equal(p.contents,'rss_metadata_only');
  assert.equal(p.state,'NOT_AUTHORIZED');
  assert.equal(p.executable,false);
  assert.equal(p.canCollectNow,false);
  assert.equal(p.networkRequestsNow,0);
  assert.equal(p.remoteD1Writes,0);
  assert.ok(Object.isFrozen(p));
  assert.ok(Object.isFrozen(p.blockers));
  assert.ok(p.blockers.includes('explicit_one_request_trial_authorization_missing'));
});

test('malicious replacement of the candidate URL or dossier makes preview target null',()=>{
  const modified=[
    [candidate,{...dossier,feedUrl:'https://evil.example.org/feed'}],
    [{...candidate,endpointUrl:'https://www.federalreserve.gov/feeds/other.xml'},dossier],
    [candidate,{...dossier,robotsReviewStatus:'verified'}],
  ];
  for(const [c,d] of modified){
    const out=planOfflineOneRequestPilot(c,d,{asOfUtc});
    assert.equal(out.targetUrl,null);
    assert.equal(out.fixedHostname,null);
    assert.equal(out.canCollectNow,false);
  }
});

test('Wrangler local fixture uses a dummy database ID and cannot match production D1',()=>{
  const result=inspectLocalOnlyD1Fixture(localConfig);
  assert.equal(result.configMatchesIsolatedFixture,true);
  assert.equal(result.databaseName,'chmi-pilot-fixture-local');
  assert.equal(result.canUseRemoteDatabase,false);
  assert.equal(result.remoteD1Tested,false);
  assert.equal(result.productionD1Tested,false);
  assert.equal(result.canApplyMigrationsToProduction,false);
  assert.equal(result.remoteD1Writes,0);
  assert.equal(localConfig.d1_databases[0].database_id,
    '00000000-0000-4000-8000-000000000006');
  assert.notEqual(localConfig.d1_databases[0].database_id,
    realConfig.d1_databases[0].database_id);
  assert.equal(inspectLocalOnlyD1Fixture(realConfig).configMatchesIsolatedFixture,false);
  for(const changed of [
    {d1_databases:realConfig.d1_databases},
    {d1_databases:[{...localConfig.d1_databases[0],remote:true}]},
    {workers_dev:true},
    {vars:{PHASE2_CRAWLER_ENABLED:'true'}},
  ]){
    assert.equal(inspectLocalOnlyD1Fixture({...localConfig,...changed})
      .configMatchesIsolatedFixture,false);
  }
});

test('separate release checklist remains blocked with legitimate public-page research',()=>{
  const result=reportOfflinePilotReleaseBlockers(candidate);
  assert.equal(result.pendingCount,8);
  assert.equal(result.canCollectNow,false);
  assert.equal(result.canDeploy,false);
  assert.equal(result.canApprovePublisher,false);
  assert.equal(result.cloudflareWrites,0);
});

test('build adds no remote D1 execution or live Worker entrypoint',()=>{
  const code=readFileSync(new URL('../shared/pilotReadinessEvidence.js',import.meta.url),'utf8');
  const worker=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
  const wf=readFileSync(new URL('../../.github/workflows/phase2-collection-validate.yml',import.meta.url),'utf8');
  assert.doesNotMatch(code,/\bfetch\s*\(/);
  assert.doesNotMatch(code,/\bdb\.batch\s*\(|\bdb\.prepare\s*\(/);
  assert.doesNotMatch(code,/\bscheduled\s*\(/);
  assert.doesNotMatch(worker,/pilotReadinessEvidence/);
  assert.match(worker,/async fetch\(\)\s*\{/);
  assert.match(worker,/status: 404/);
  assert.ok(worker.includes('status: 404'));
  assert.ok(wf.includes('--local'));
  assert.ok(!wf.includes('--remote'));
});
