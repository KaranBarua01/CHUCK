// Phase 2 Part 2 v0.2.0: source approval staging and planning only.
// No fetch(), Queue, Cron, API route or live database migration is enabled.
// All review fields must eventually come from trusted D1 records, never
// arbitrary HTTP headers or browser-supplied approval claims.
import {validateSourceCandidate, canScheduleSource} from './sourceRegistry.js';
import {sourceEligibleForUrl} from './security.js';

export const SOURCE_PILOT_LIMITS=Object.freeze({
  maxPagesPerDay:5,
  minIntervalSeconds:3600,
  maxResponseBytes:262144,
  redirectLimit:0,
});
const ACTOR='phase2-operator';
const KEYWORDS=/^(?:token|access_token|api_key|apikey|key|auth|authorization|secret|password)$/i;

function validEndpoint(hostname, value) {
  if(typeof value!=='string' || value.length>2048 || !value.startsWith('https://')) return false;
  if(!sourceEligibleForUrl({
    enabled:1,review_status:'approved',approved_by:'review_only',reviewed_at:'review_only',hostname,
  },value)) return false;
  try{
    const u=new URL(value);
    if(u.hash || u.toString()!==value || [...u.searchParams.keys()].some(k=>KEYWORDS.test(k))) return false;
    if(/%2f|%5c|%2e|%00/i.test(u.pathname) || u.pathname.includes('\\')) return false;
    return true;
  }catch{return false;}
}
function parseUtc(value){
  if(typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) return null;
  const t=Date.parse(value);
  if(!Number.isFinite(t) || new Date(t).toISOString().slice(0,19)!==value.slice(0,19)) return null;
  return t;
}
function parseMethods(text) {
  try {
    const methods=JSON.parse(text);
    if(!Array.isArray(methods) || methods.length>3 || !methods.every(x=>['rss','public_api','public_html'].includes(x))) return [];
    return methods;
  }catch{return [];}
}
function validReference(value){
  if(typeof value!=='string' || value.length>2048) return false;
  try {
    const u=new URL(value);
    return u.protocol==='https:' && !u.username && !u.password && !u.hash && !u.port &&
      ![...u.searchParams.keys()].some(k=>KEYWORDS.test(k));
  }catch {return false;}
}

/** Returns a disabled review draft; never interprets "public" as approved. */
export function prepareSourceReviewDraft(candidate,{endpointUrl,method}={}) {
  const source=validateSourceCandidate(candidate);
  if(!source.allowedMethods.includes(method) ||
     !validEndpoint(source.hostname,endpointUrl) ||
     (source.seedUrl!==null && source.seedUrl!==endpointUrl)) {
    throw new TypeError('Source endpoint must exactly match an approved-format HTTPS URL and declared method');
  }
  const review=Object.freeze({
    source_id:source.id,review_status:'pending',
    endpoint_url:endpointUrl,method,
    max_pages_per_day:0,min_interval_seconds:SOURCE_PILOT_LIMITS.minIntervalSeconds,
    max_response_bytes:65536,redirect_limit:0,
  });
  return Object.freeze({source,review,collectionEnabled:false,executable:false});
}

/**
 * Local/trusted-only DB adapter. It cannot approve sources and is not wired
 * to any external API. D1 batch atomically creates draft + event or rolls back.
 */
export async function stageSourceReviewDraft(db,draft,{actorId=ACTOR}={}) {
  if(actorId!==ACTOR)throw new TypeError('Untrusted approval actor');
  if(!db || typeof db.prepare!=='function' || typeof db.batch!=='function')
    throw new TypeError('A D1 database binding is required');
  const {source,review}=draft??{};
  if(!source || !review)throw new TypeError('Review draft missing');
  // Re-validate every field; do not trust an object with an approval status.
  const pending=prepareSourceReviewDraft({
    id:source.id,organization:source.organization,hostname:source.hostname,
    sourceClass:source.sourceClass,allowedMethods:source.allowedMethods,seedUrl:source.seedUrl,
  },{endpointUrl:review.endpoint_url,method:review.method});
  if(source.enabled!==false || source.reviewStatus!=='pending' ||
     review.review_status!=='pending' || review.source_id!==source.id ||
     review.max_pages_per_day!==0 || review.redirect_limit!==0)
    throw new TypeError('Draft cannot claim active or approved status');

  const eventId='source_event_'+crypto.randomUUID().replaceAll('-','');
  await db.batch([
    db.prepare(
      'INSERT INTO chmi_sources (source_id,organization,hostname,source_class,allowed_methods_json,seed_url,enabled,review_status,max_pages_per_day,crawl_min_interval_s) '+
      "VALUES (?,?,?,?,?,?,0,'pending',0,3600)"
    ).bind(pending.source.id,pending.source.organization,pending.source.hostname,
      pending.source.sourceClass,JSON.stringify(pending.source.allowedMethods),pending.source.seedUrl),
    db.prepare(
      'INSERT INTO chmi_source_review_policies (source_id,review_status,endpoint_url,method,max_pages_per_day,min_interval_seconds,max_response_bytes,redirect_limit) '+
      "VALUES (?,'pending',?,?,0,3600,65536,0)"
    ).bind(pending.source.id,pending.review.endpoint_url,pending.review.method),
    db.prepare(
      "INSERT INTO chmi_source_review_events (event_id,source_id,actor_id,action,reason) VALUES (?,?,?,'drafted','Awaiting individual rights, terms and robots reviews')"
    ).bind(eventId,pending.source.id,actorId),
  ]);
  return Object.freeze({sourceId:pending.source.id,reviewStatus:'pending',
    collectionEnabled:false,executable:false});
}

/**
 * Read-only planning preview from two TRUSTED hydrated D1 rows.
 * "readyForManualReview" is NOT permission to execute HTTP requests.
 * The actual network collector does not exist in this release.
 */
export function previewSourceCollection(sourceRow,policyRow,{url,method,now='2026-10-09T00:00:00Z'}={}) {
  const reasons=[];
  if(!sourceRow || !policyRow ||
    sourceRow.source_id!==policyRow.source_id) reasons.push('no_matching_review_record');
  if(policyRow?.review_status!=='approved' ||
     sourceRow?.enabled!==1 || sourceRow?.review_status!=='approved')reasons.push('not_approved_and_enabled');
  if(typeof url!=='string' || url!==policyRow?.endpoint_url ||
    method!==policyRow?.method ||
    !validEndpoint(sourceRow?.hostname,url))reasons.push('endpoint_or_method_not_exactly_approved');
  if(!sourceRow || !parseMethods(sourceRow.allowed_methods_json).includes(method))
    reasons.push('method_missing_from_source_registry');

  const approvedAt=parseUtc(policyRow?.reviewed_at);
  const expires=parseUtc(policyRow?.review_expires_at);
  const current=parseUtc(now);
  if(approvedAt===null || expires===null || current===null ||
    current<approvedAt || current>=expires)reasons.push('review_expired_or_invalid');
  for(const key of ['terms','robots','rights']){
    if(!validReference(policyRow?.[key+'_reference_url']) ||
      parseUtc(policyRow?.[key+'_reviewed_at'])===null)
      reasons.push(key+'_review_missing');
  }
  if(!['open_data_license','publisher_terms_allow','explicit_written_permission'].includes(policyRow?.rights_basis))
    reasons.push('no_positive_rights_basis');
  if(typeof policyRow?.reviewed_by!=='string' || policyRow.reviewed_by.trim().length<3 ||
     !sourceRow?.approved_by || !sourceRow?.reviewed_at)
    reasons.push('missing_trusted_reviewer');

  const budget=Number(policyRow?.max_pages_per_day);
  if(!Number.isInteger(budget) || budget<1 || budget>SOURCE_PILOT_LIMITS.maxPagesPerDay ||
     !Number.isInteger(sourceRow?.max_pages_per_day) ||
     sourceRow.max_pages_per_day<1 || sourceRow.max_pages_per_day>SOURCE_PILOT_LIMITS.maxPagesPerDay)
    reasons.push('source_budget_not_approved');
  if(!Number.isInteger(policyRow?.min_interval_seconds) ||
     policyRow.min_interval_seconds<SOURCE_PILOT_LIMITS.minIntervalSeconds ||
     !Number.isInteger(sourceRow?.crawl_min_interval_s) ||
     sourceRow.crawl_min_interval_s<SOURCE_PILOT_LIMITS.minIntervalSeconds)
    reasons.push('minimum_spacing_not_met');
  if(!Number.isInteger(policyRow?.max_response_bytes) ||
     policyRow.max_response_bytes<1024 ||
     policyRow.max_response_bytes>SOURCE_PILOT_LIMITS.maxResponseBytes ||
     policyRow?.redirect_limit!==0)
    reasons.push('unsafe_response_or_redirect_policy');

  const adapter={
    id:sourceRow?.source_id,organization:sourceRow?.organization,
    hostname:sourceRow?.hostname,enabled:sourceRow?.enabled,
    reviewStatus:sourceRow?.review_status,approvedBy:sourceRow?.approved_by,
    reviewedAt:sourceRow?.reviewed_at,
    allowedMethods:parseMethods(sourceRow?.allowed_methods_json),
    termsReviewedAt:policyRow?.terms_reviewed_at,
    robotsReviewedAt:policyRow?.robots_reviewed_at,
    copyrightReviewedAt:policyRow?.rights_reviewed_at,
    maxPagesPerDay:sourceRow?.max_pages_per_day,
    crawlMinIntervalSeconds:sourceRow?.crawl_min_interval_s,
  };
  if(!canScheduleSource(adapter,url,method)) reasons.push('foundation_source_gate_rejected');
  return Object.freeze({
    sourceId:sourceRow?.source_id??null,
    readyForManualReview:reasons.length===0,
    reasons:Object.freeze(reasons),
    executable:false,networkRequests:0,
    // Explicitly refuses fetching even when all review checks pass.
    collectionEnabled:false,
  });
}
