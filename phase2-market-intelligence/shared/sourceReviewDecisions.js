// Chuck Part 2 Build 02: trusted offline source review decisions.
// NO public API route, HTTP fetch, Cron, Queue, model call or live D1 migration.
import {canPerform} from './authorization.js';
import {sourceEligibleForUrl} from './security.js';
import {previewSourceCollection, SOURCE_PILOT_LIMITS} from './sourceApproval.js';

const ACTOR='phase2-operator';
const SOURCE=/^source_[a-z0-9_]{3,48}$/;
const ACTIONS=Object.freeze(['approved','rejected','revoked']);
const RIGHTS=Object.freeze([
  'open_data_license','publisher_terms_allow','explicit_written_permission',
]);
const DAY=86400000;
const MAX_APPROVAL_DAYS=30;
const FIELDS=new Set([
  'sourceId','action','reason','attested','reviewedAt','expiresAt',
  'termsReferenceUrl','robotsReferenceUrl','rightsReferenceUrl',
  'termsReviewedAt','robotsReviewedAt','rightsReviewedAt','rightsBasis',
  'maxPagesPerDay','minIntervalSeconds','maxResponseBytes',
]);
const SECRET_QUERY=/(?:^|_)(?:token|secret|password|api_key|access_key|auth|authorization)(?:_|$)/i;

function strictUtc(value) {
  if(typeof value!=='string' ||
     !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
    return null;
  const n=Date.parse(value);
  return Number.isFinite(n) &&
    new Date(n).toISOString().slice(0,19)===value.slice(0,19) ? n : null;
}
function reference(value){
  if(typeof value!=='string'||value.length>2048||value!==value.trim())return false;
  try{
    const u=new URL(value);
    if(u.toString()!==value||u.search||u.hash||u.username||u.password||u.port)return false;
    return sourceEligibleForUrl({
      enabled:1,review_status:'approved',approved_by:'review_validation',
      reviewed_at:'review_validation',hostname:u.hostname,
    },value) && !SECRET_QUERY.test(u.pathname);
  }catch{return false;}
}
function reasonValid(reason){
  return typeof reason==='string' && reason.trim()===reason &&
    reason.length>=20 && reason.length<=500 && !/[\u0000-\u001f\u007f]/.test(reason);
}
function acceptedOperator(principal) {
  return principal?.id===ACTOR && principal?.role==='operator' &&
    principal?.trusted===true && canPerform(principal,'check_db');
}
function assertReviewDecision(input,now) {
  if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).some(key=>!FIELDS.has(key))||
    !SOURCE.test(input.sourceId)||!ACTIONS.includes(input.action)||
    !reasonValid(input.reason)) throw new TypeError('Invalid source review decision');
  const time=strictUtc(input.reviewedAt);
  const present=strictUtc(now);
  if(time===null || present===null || time>present+300000 ||
     time<present-DAY)throw new TypeError('Decision needs a recent, valid UTC review timestamp');
  if(input.action!=='approved')return Object.freeze({...input});
  if(input.attested!==true || !RIGHTS.includes(input.rightsBasis) ||
     !reference(input.termsReferenceUrl) ||
     !reference(input.robotsReferenceUrl) ||
     !reference(input.rightsReferenceUrl))throw new TypeError('Explicit reviewed publisher rights are required');
  for(const field of ['termsReviewedAt','robotsReviewedAt','rightsReviewedAt']){
    const at=strictUtc(input[field]);
    if(at===null || at>time || at<time-30*DAY)throw new TypeError('Review references must be dated and current');
  }
  const expiry=strictUtc(input.expiresAt);
  if(expiry===null || expiry<=time || expiry>time+MAX_APPROVAL_DAYS*DAY)
    throw new TypeError('Approval expires within at most thirty days');
  if(!Number.isInteger(input.maxPagesPerDay)||input.maxPagesPerDay<1||
     input.maxPagesPerDay>SOURCE_PILOT_LIMITS.maxPagesPerDay||
     !Number.isInteger(input.minIntervalSeconds)||
     input.minIntervalSeconds<SOURCE_PILOT_LIMITS.minIntervalSeconds||
     !Number.isInteger(input.maxResponseBytes)||
     input.maxResponseBytes<1024||
     input.maxResponseBytes>SOURCE_PILOT_LIMITS.maxResponseBytes)
    throw new TypeError('Approval requires a bounded collection policy');
  return Object.freeze({...input});
}
function completeRow(row){return Boolean(row&&typeof row.source_id==='string');}

/**
 * Only call from a trusted, authenticated internal operator workflow after
 * actual manual review. The attestation is recorded but cannot prove
 * publisher permission automatically. No API route calls this function.
 * Source stays enabled=0, with max_pages_per_day=0 even when approved.
 * SQLite changes() + review-event CHECK make stale decisions abort the batch.
 */
export async function decideSourceReview(db,input,{principal,now=new Date().toISOString()}={}) {
  if(!acceptedOperator(principal))throw new TypeError('Trusted operator required');
  if(!db||typeof db.prepare!=='function'||typeof db.batch!=='function')
    throw new TypeError('D1 transactional database required');
  const decision=assertReviewDecision(input,now);
  const [source,policy]=await Promise.all([
    db.prepare('SELECT * FROM chmi_sources WHERE source_id=?').bind(decision.sourceId).first(),
    db.prepare('SELECT * FROM chmi_source_review_policies WHERE source_id=?').bind(decision.sourceId).first(),
  ]);
  if(!completeRow(source)||!completeRow(policy)||source.source_id!==policy.source_id)
    throw new TypeError('Source and policy must both exist');
  const expected=decision.action==='revoked'?'approved':'pending';
  if(policy.review_status!==expected||source.review_status!==expected)
    throw new TypeError('Review decision not allowed from current status');
  if(decision.action==='approved' &&
     (source.enabled!==0 || source.max_pages_per_day!==0 ||
      policy.endpoint_url!==source.seed_url ||
      !['rss','public_api','public_html'].includes(policy.method)))
    throw new TypeError('Cannot approve an unsafe or already active source');

  let updatePolicy,policyArgs;
  if(decision.action==='approved'){
    updatePolicy="UPDATE chmi_source_review_policies SET review_status='approved', "+
      "terms_reference_url=?,robots_reference_url=?,rights_reference_url=?, "+
      "terms_reviewed_at=?,robots_reviewed_at=?,rights_reviewed_at=?, "+
      "rights_basis=?,reviewed_by=?,reviewed_at=?,review_expires_at=?, "+
      "max_pages_per_day=?,min_interval_seconds=?,max_response_bytes=?, "+
      "updated_at=CURRENT_TIMESTAMP WHERE source_id=? AND review_status='pending'";
    policyArgs=[
      decision.termsReferenceUrl,decision.robotsReferenceUrl,decision.rightsReferenceUrl,
      decision.termsReviewedAt,decision.robotsReviewedAt,decision.rightsReviewedAt,
      decision.rightsBasis,ACTOR,decision.reviewedAt,decision.expiresAt,
      decision.maxPagesPerDay,decision.minIntervalSeconds,decision.maxResponseBytes,
      decision.sourceId,
    ];
  }else{
    updatePolicy="UPDATE chmi_source_review_policies "+
      "SET review_status=?,reviewed_by=?,reviewed_at=?,updated_at=CURRENT_TIMESTAMP, "+
      "max_pages_per_day=0 WHERE source_id=? AND review_status=?";
    policyArgs=[decision.action,ACTOR,decision.reviewedAt,decision.sourceId,expected];
  }
  const updateSource="UPDATE chmi_sources "+
    "SET review_status=?,approved_by=?,reviewed_at=?,enabled=0, "+
    "max_pages_per_day=0,crawl_min_interval_s=3600 "+
    "WHERE source_id=? AND review_status=? AND changes()=1";
  const eventId='source_event_'+crypto.randomUUID().replaceAll('-','');
  // The event ACTION CHECK rejects INVALID_STALE_UPDATE and rolls back
  // the transaction if either conditional UPDATE did not change one row.
  await db.batch([
    db.prepare(updatePolicy).bind(...policyArgs),
    db.prepare(updateSource).bind(
      decision.action,ACTOR,decision.reviewedAt,decision.sourceId,expected),
    db.prepare("INSERT INTO chmi_source_review_events "+
      "(event_id,source_id,actor_id,action,reason) "+
      "VALUES (?,?,?,CASE WHEN changes()=1 THEN ? ELSE 'INVALID_STALE_UPDATE' END,?)"
    ).bind(eventId,decision.sourceId,ACTOR,decision.action,decision.reason),
  ]);
  return Object.freeze({
    sourceId:decision.sourceId,reviewStatus:decision.action,
    reviewedBy:ACTOR,collectionEnabled:false,executable:false,
    networkRequests:0,
  });
}

/**
 * Explain a hypothetical collection after a future activation.
 * Zero HTTP requests now. URL comes only from trusted source-policy rows.
 */
export function previewSourceFetchPlan(source,policy,{
  now=new Date().toISOString(),requestedRequests=1,
}={}) {
  const blockers=[];
  const sourceId=source?.source_id??null;
  if(!completeRow(source)||!completeRow(policy)||sourceId!==policy.source_id)
    blockers.push('no_trusted_matching_source_and_review');
  if(source?.enabled!==0)blockers.push('unexpected_active_source');
  if(source?.seed_url!==policy?.endpoint_url)
    blockers.push('approved_endpoint_no_longer_matches_source');
  if(source?.review_status!=='approved'||policy?.review_status!=='approved')
    blockers.push('manual_review_not_approved');
  if(!Number.isInteger(requestedRequests)||requestedRequests<1||
     requestedRequests>SOURCE_PILOT_LIMITS.maxPagesPerDay)
    blockers.push('invalid_requested_budget');

  // Virtual data for a read-only preview. NEVER save or fetch this row.
  const virtual={...source,enabled:1,
    max_pages_per_day:policy?.max_pages_per_day,
    crawl_min_interval_s:policy?.min_interval_seconds};
  const policyResult=previewSourceCollection(virtual,policy,{
    url:policy?.endpoint_url,method:policy?.method,now,
  });
  blockers.push(...policyResult.reasons);
  const eligible=blockers.length===0;
  const cap=eligible?Math.min(requestedRequests,policy.max_pages_per_day):0;
  return Object.freeze({
    sourceId,reviewStatus:policy?.review_status??'missing',
    hypotheticalRequestsAfterSeparateActivation:cap,
    exactEndpoint:eligible?policy.endpoint_url:null,
    method:eligible?policy.method:null,
    perDayLimit:eligible?policy.max_pages_per_day:0,
    minIntervalSeconds:eligible?policy.min_interval_seconds:null,
    maxResponseBytes:eligible?policy.max_response_bytes:0,
    blockers:Object.freeze([...new Set(blockers),'collector_not_activated']),
    networkRequestsNow:0,
    executable:false,collectionEnabled:false,
  });
}
