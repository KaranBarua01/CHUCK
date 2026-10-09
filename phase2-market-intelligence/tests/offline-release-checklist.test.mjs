import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reportOfflinePilotReleaseBlockers} from '../shared/offlineReleaseChecklist.js';
import {inspectOfflineRobotsFixture} from '../shared/offlineRobotsReview.js';
const candidate=JSON.parse(readFileSync(new URL('../config/first-real-source-candidate.v1.json',import.meta.url),'utf8'));
const robots=candidate.robotsUrl,feed=candidate.endpointUrl;
const fakeVerdict=txt=>inspectOfflineRobotsFixture({
  robotsUrl:robots,feedUrl:feed,responseUrl:robots,
  status:200,redirected:false,contentType:'text/plain',
  bodyBytes:new TextEncoder().encode(txt),
});
test('actual first-source release report lists eight unmet gates and never approves the real feed',()=>{
 const result=reportOfflinePilotReleaseBlockers(candidate);
 assert.equal(result.status,'blocked_source_only');
 assert.equal(result.sourceId,'source_fed_board_press');
 assert.equal(result.pendingCount,8);
 assert.equal(result.openControls.length,8);
 assert.equal(result.canDeploy,false);
 assert.equal(result.canCollectNow,false);
 assert.equal(result.canApprovePublisher,false);
 assert.equal(result.networkRequests,0);
 assert.equal(result.cloudflareWrites,0);
 assert.ok(result.blockers.includes('robots_rules_unknown'));
 assert.ok(result.blockers.includes('safe_egress_not_implemented'));
 assert.ok(result.blockers.includes('explicit_live_pilot_authorization_required'));
 assert.ok(Object.isFrozen(result.openControls));
 assert.ok(Object.isFrozen(result.blockers));
});
test('a simulated robots allow is not evidence of permission for Chuck to collect',()=>{
 const fake=fakeVerdict('User-agent: *\nAllow: /feeds/\n');
 assert.equal(fake.pathVerdict,'allowed_in_fixture_only');
 const output=reportOfflinePilotReleaseBlockers(candidate,{robotsFixtureResult:fake});
 assert.equal(output.canDeploy,false);
 assert.equal(output.canCollectNow,false);
 assert.ok(output.blockers.includes('offline_robots_does_not_verify_publisher_policy'));
});
test('a synthetic Disallow becomes an additional explicit release blocker',()=>{
 const disallow=fakeVerdict('User-agent: *\nDisallow: /feeds/\n');
 const result=reportOfflinePilotReleaseBlockers(candidate,{robotsFixtureResult:disallow});
 assert.ok(result.blockers.includes('offline_robots_fixture_prohibits_target'));
 assert.equal(result.canCollectNow,false);
});
test('relaxed quotas, changed publisher or false enabled/approved claim cannot authorize production',()=>{
 for(const changed of [
  {candidateId:'source_external'},
  {endpointUrl:'https://www.federalreserve.gov/other.xml'},
  {trialApprovalStatus:'approved',claimedPublisherApproval:true},
  {sourceRegistryEnabled:true,collectionEnabled:true,readyForLiveRequest:true},
  {proposedLimits:{...candidate.proposedLimits,requestsPerSourcePerDay:50}},
  {proposedLimits:{...candidate.proposedLimits,maxRedirects:1}},
  {proposedLimits:{...candidate.proposedLimits,minimumIntervalSeconds:60}},
  {proposedLimits:null},
 ]){
  const output=reportOfflinePilotReleaseBlockers({...candidate,...changed},
    {robotsFixtureResult:{pathVerdict:'allowed_in_fixture_only',independentlyVerified:true}});
  assert.equal(output.canDeploy,false,JSON.stringify(changed));
  assert.equal(output.canCollectNow,false,JSON.stringify(changed));
  assert.equal(output.pendingCount,8);
 }
});
test('release review helper is not wired to Cloudflare Workers or D1 and cannot issue network requests',()=>{
 const code=readFileSync(new URL('../shared/offlineReleaseChecklist.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 assert.doesNotMatch(code,/\bfetch\s*\(/);
 assert.doesNotMatch(code,/\bMI_DB\.prepare\(/);
 assert.doesNotMatch(code,/\b(queue|scheduled)\s*\(/);
 assert.ok(collector.includes('status: 404'));
});
