// Chuck Phase 2 Build 06B.2: explicit OFFLINE release-blocker report.
// This function cannot authorize a live pilot, even if user-supplied fields
// claim approval. Only a separate future trusted release process can.
import {assessRealSourceCandidate} from './offlinePilotQuota.js';

const FIXED_SOURCE='source_fed_board_press';
const FIXED_URL='https://www.federalreserve.gov/feeds/press_all.xml';
const REQUIRED_CONTROLS=Object.freeze([
  ['publisher_access','Confirm automated use and third-party rights with a human reviewer'],
  ['robots_real','Retrieve and independently review actual publisher robots.txt'],
  ['feed_real','Validate the actual publisher RSS content type, body and linked domains'],
  ['egress','Implement and review Cloudflare-compatible fixed-origin SSRF and DNS protection'],
  ['xml','Replace the narrow fixture-only XML parser with a reviewed production parser'],
  ['quota','Test atomic quota reservation and concurrent requests against isolated real D1'],
  ['billing','Verify account usage monitoring and an independently operable stop switch'],
  ['deployment','Obtain explicit operator deployment and single-request pilot approval'],
]);

export function reportOfflinePilotReleaseBlockers(candidate,{robotsFixtureResult}={}){
  const candidateReport=assessRealSourceCandidate(candidate);
  const blockers=[...candidateReport.blockers];
  if(!candidate||candidate.candidateId!==FIXED_SOURCE||
     candidate.endpointUrl!==FIXED_URL || candidate.method!=='rss')
    blockers.push('candidate_not_the_fixed_reviewed_target');
  const limits=candidate?.proposedLimits;
  if(!limits||limits.requestsPerSourcePerDay!==2||
     limits.requestsGloballyPerDay!==3||
     limits.minimumIntervalSeconds<3600||
     limits.maxResponseBytes!==65536||
     limits.maxRedirects!==0||limits.retries!==0)
    blockers.push('pilot_limits_changed_without_review');
  if(robotsFixtureResult?.pathVerdict==='disallowed')
    blockers.push('offline_robots_fixture_prohibits_target');
  else if(robotsFixtureResult?.pathVerdict==='allowed_in_fixture_only')
    blockers.push('offline_robots_does_not_verify_publisher_policy');
  else blockers.push('robots_rules_unknown');
  // These remain open until separately authenticated, independently
  // reviewed evidence and safe live outbound architecture actually exist.
  const controls=REQUIRED_CONTROLS.map(([code,need])=>
    Object.freeze({code,requirement:need,state:'open'}));
  return Object.freeze({
    status:'blocked_source_only',
    sourceId:candidateReport.sourceId,
    openControls:Object.freeze(controls),
    blockers:Object.freeze([...new Set(blockers),'separate_live_release_approval_missing']),
    pendingCount:controls.length,
    canApprovePublisher:false,
    canDeploy:false,canCollectNow:false,
    cloudflareWrites:0,networkRequests:0,
  });
}
