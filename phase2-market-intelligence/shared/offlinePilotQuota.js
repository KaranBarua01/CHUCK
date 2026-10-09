// Chuck Part 2 Build 06A: PURE SQL planning for local pilot-quota tests.
// This file NEVER accesses D1, Workers, fetch, DNS, cloud costs or user APIs.
// Proposed Cloudflare-compatible statements are executed only by local
// transactional SQLite test harness after applying 0003 in memory.
export const PILOT_QUOTA_CAPS=Object.freeze({
  allSourcesRequestsPerDay:3,
  perSourceRequestsPerDay:2,
  minWaitSeconds:3600,
  maxBytes:65536,
  redirects:0,
  retries:0,
});
const SOURCE=/^source_[a-z0-9_]{3,48}$/;
const RESERVATION=/^pilot_[a-z0-9]{16,48}$/;
const CLOCK=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
function strictUtc(value){
  if(typeof value!=='string'||!CLOCK.test(value))return false;
  const time=Date.parse(value);
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,19)===value.slice(0,19);
}
const GLOBAL=
  "INSERT INTO chmi_pilot_request_global (day_utc,attempts) VALUES (?,1) "+
  "ON CONFLICT(day_utc) DO UPDATE SET attempts=attempts+1 WHERE attempts < 3";

const GUARD_GLOBAL=
  "INSERT INTO chmi_pilot_request_reservations "+
  "(reservation_id,day_utc,source_id,attempted_at,state,global_guard,source_guard,clock_guard) "+
  "VALUES (?,?,?,?,'staging',changes(),NULL,NULL)";

// Check approved + enabled source and publisher review on EVERY reservation.
// IMPORTANT: the one real candidate has none of these approvals in D1.
// It is not present in D1; only fictional local-test rows may pass.
const RESERVE_SOURCE=
  "INSERT INTO chmi_pilot_request_source "+
  "(day_utc,source_id,attempts,last_attempt_at) "+
  "SELECT ?,s.source_id,1,? "+
  "FROM chmi_sources AS s "+
  "JOIN chmi_source_review_policies AS p ON p.source_id=s.source_id "+
  "WHERE s.source_id=? AND s.enabled=1 AND s.review_status='approved' "+
  "AND p.review_status='approved' AND s.approved_by IS NOT NULL "+
  "AND s.reviewed_at IS NOT NULL AND p.reviewed_by IS NOT NULL "+
  "AND p.reviewed_at IS NOT NULL AND p.review_expires_at>? "+
  "AND p.terms_reviewed_at IS NOT NULL AND p.robots_reviewed_at IS NOT NULL "+
  "AND p.rights_reviewed_at IS NOT NULL AND p.rights_basis IS NOT NULL "+
  "AND p.terms_reference_url IS NOT NULL "+
  "AND p.robots_reference_url IS NOT NULL "+
  "AND p.rights_reference_url IS NOT NULL "+
  "AND p.method='rss' AND p.endpoint_url=s.seed_url "+
  "AND p.redirect_limit=0 "+
  "AND p.max_response_bytes BETWEEN 1024 AND 65536 "+
  "AND p.max_pages_per_day BETWEEN 1 AND 2 "+
  "AND s.max_pages_per_day BETWEEN 1 AND 2 "+
  "AND p.min_interval_seconds>=3600 AND s.crawl_min_interval_s>=3600 "+
  "ON CONFLICT(day_utc,source_id) DO UPDATE SET "+
  "attempts=attempts+1,last_attempt_at=excluded.last_attempt_at "+
  "WHERE attempts<2 AND attempts < ( "+
    "SELECT MIN(s.max_pages_per_day,p.max_pages_per_day) "+
    "FROM chmi_sources AS s JOIN chmi_source_review_policies AS p ON p.source_id=s.source_id "+
    "WHERE s.source_id=excluded.source_id) "+
  "AND (strftime('%s',excluded.last_attempt_at) - strftime('%s',last_attempt_at)) >= ( "+
    "SELECT MAX(3600,s.crawl_min_interval_s,p.min_interval_seconds) "+
    "FROM chmi_sources AS s JOIN chmi_source_review_policies AS p ON p.source_id=s.source_id "+
    "WHERE s.source_id=excluded.source_id)";

const GUARD_SOURCE=
  "UPDATE chmi_pilot_request_reservations "+
  "SET source_guard=changes() "+
  "WHERE reservation_id=? AND state='staging'";

// Unlike per-day counters, this source clock crosses midnight UTC.
// Checking only the daily last_attempt_at would permit 2 requests
// a few seconds apart on opposite sides of midnight: NOT ACCEPTABLE.
const RESERVE_SOURCE_CLOCK=
  "INSERT INTO chmi_pilot_source_clock (source_id,last_attempt_at) "+
  "VALUES (?,?) ON CONFLICT(source_id) DO UPDATE SET "+
  "last_attempt_at=excluded.last_attempt_at WHERE "+
  "(strftime('%s',excluded.last_attempt_at)-strftime('%s',last_attempt_at)) >= ( "+
    "SELECT MAX(3600,s.crawl_min_interval_s,p.min_interval_seconds) "+
    "FROM chmi_sources AS s JOIN chmi_source_review_policies AS p "+
    "ON p.source_id=s.source_id WHERE s.source_id=excluded.source_id)";

const GUARD_CLOCK=
  "UPDATE chmi_pilot_request_reservations "+
  "SET clock_guard=changes(),state='reserved' "+
  "WHERE reservation_id=? AND state='staging'";

/**
 * Returns six bound statements. In a D1 batch transaction:
 * 1) Increase global count only when within three/day.
 * 2) Store changes() in a CHECK constraint guard: 0 causes rollback.
 * 3) Increase approved source counter only if rate/rights/caps permit.
 * 4) Guard the daily source increment; 0 causes rollback.
 * 5) Reserve the cross-day source clock only after the minimum wait.
 * 6) Guard clock changes(), finalize; 0 rolls back the WHOLE batch.
 *
 * The reservation_id is a unique request token; replay fails atomically.
 * Never execute this from a Worker until live-review gates are satisfied.
 */
export function planOfflinePilotReservation({sourceId,reservationId,atUtc}={}){
  if(!SOURCE.test(sourceId??'')||!RESERVATION.test(reservationId??'')||
     !strictUtc(atUtc))throw new TypeError('Invalid local pilot reservation identifiers or UTC time');
  const day=atUtc.slice(0,10);
  const statements=[
    {sql:GLOBAL,bindings:[day]},
    {sql:GUARD_GLOBAL,bindings:[reservationId,day,sourceId,atUtc]},
    {sql:RESERVE_SOURCE,bindings:[day,atUtc,sourceId,atUtc]},
    {sql:GUARD_SOURCE,bindings:[reservationId]},
    {sql:RESERVE_SOURCE_CLOCK,bindings:[sourceId,atUtc]},
    {sql:GUARD_CLOCK,bindings:[reservationId]},
  ].map(({sql,bindings})=>Object.freeze({sql,bindings:Object.freeze(bindings)}));
  return Object.freeze({
    mode:'offline_atomic_quota_plan',
    sourceId,reservationId,utcDay:day,
    maxRequestsGlobally:PILOT_QUOTA_CAPS.allSourcesRequestsPerDay,
    maxRequestsPerSource:PILOT_QUOTA_CAPS.perSourceRequestsPerDay,
    statements:Object.freeze(statements),
    networkRequests:0,realDatabaseWrites:0,
    liveReservationAuthorized:false,
    executableNetworkRequest:false,
  });
}

/**
 * Non-authoritative review helper: it can only explain blockers.
 * No record claiming approved from a browser enables a real source.
 */
export function assessRealSourceCandidate(candidate){
  const blockers=[];
  if(!candidate||typeof candidate!=='object'||Array.isArray(candidate)||
     candidate.schemaVersion!==1 || !SOURCE.test(candidate.candidateId??'') ||
     candidate.method!=='rss' || candidate.sourceRegistryEnabled!==false ||
     candidate.collectionEnabled!==false)
    blockers.push('invalid_or_enabled_candidate');
  if(candidate?.trialApprovalStatus!=='pending' ||
     candidate?.claimedPublisherApproval!==false)
    blockers.push('unexpected_claim_of_approval');
  if(candidate?.robotsReviewStatus!=='verified')
    blockers.push('robots_policy_not_verified');
  if(candidate?.feedResponseReviewStatus!=='validated')
    blockers.push('real_feed_response_not_validated');
  if(candidate?.machineAccessReviewStatus!=='approved')
    blockers.push('publisher_automated_access_not_approved');
  if(candidate?.manualIndependentReviewer==='not_assigned' ||
     !candidate?.manualIndependentReviewer)
    blockers.push('no_independent_human_reviewer');
  blockers.push('safe_egress_not_implemented');
  blockers.push('Cloudflare_D1_migration_not_approved_or_applied');
  blockers.push('explicit_live_pilot_authorization_required');
  return Object.freeze({
    sourceId:typeof candidate?.candidateId==='string'?candidate.candidateId:null,
    reviewStatus:'pending',
    blockers:Object.freeze([...new Set(blockers)]),
    canCollectNow:false,
    canActivateWorker:false,
    networkRequests:0,realDatabaseWrites:0,
  });
}
