// Chuck Part 2 Build 04 — disabled transport preflight and fixture response simulation.
// No live fetch, network API, D1 writes, scheduled handler or activation switch.
// A clean preview is NOT authorization to contact any domain.
import {previewSourceFetchPlan} from './sourceReviewDecisions.js';
import {inspectOfflineNetworkDestination} from './offlineNetworkPolicy.js';
import {normalizeOfflineRssFixture,RSS_FIXTURE_LIMITS} from './rssFixtureReader.js';

export const OFFLINE_TRANSPORT_LIMITS=Object.freeze({
  perSourceDailyMaximum:5,
  allSourcesDailyMaximum:15,
  maxBytes:65536,
  maxChunks:64,
  maxSimulatedDurationMs:4000,
  retries:0,
  redirects:0,
});
const DAY=/^\d{4}-\d{2}-\d{2}$/;
function strictTime(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
    return null;
  const d=Date.parse(value);
  return Number.isFinite(d)&&new Date(d).toISOString().slice(0,19)===value.slice(0,19)?d:null;
}
function inspectLedger(ledger,now,maxPages,intervalSeconds){
  const issues=[];
  const nowMs=strictTime(now);
  if(nowMs===null)issues.push('invalid_clock');
  const day=typeof now==='string'?now.slice(0,10):'';
  if(!ledger||typeof ledger!=='object'||Array.isArray(ledger) ||
     !DAY.test(ledger.dayUtc??'') || ledger.dayUtc!==day ||
     !Number.isInteger(ledger.sourceAttemptsToday)||ledger.sourceAttemptsToday<0||
     !Number.isInteger(ledger.allSourcesAttemptsToday)||ledger.allSourcesAttemptsToday<0||
     ledger.allSourcesAttemptsToday<ledger.sourceAttemptsToday)
    issues.push('missing_or_invalid_usage_snapshot');
  else{
    if(ledger.sourceAttemptsToday>=maxPages ||
       ledger.sourceAttemptsToday>=OFFLINE_TRANSPORT_LIMITS.perSourceDailyMaximum ||
       ledger.allSourcesAttemptsToday>=OFFLINE_TRANSPORT_LIMITS.allSourcesDailyMaximum)
      issues.push('request_budget_exhausted');
  }
  if(ledger?.lastAttemptAt!==null){
    const last=strictTime(ledger?.lastAttemptAt);
    if(last===null||nowMs===null||last>nowMs||
       nowMs-last<intervalSeconds*1000)
      issues.push('minimum_spacing_not_met');
  }
  return issues;
}
/**
 * Preview based on *trusted, locally supplied* source/policy/usage rows,
 * plus fabricated DNS answers. Actual DNS is not resolved or pinned.
 * The planned source remains disabled even if a reviewer approved it.
 */
export function previewOfflineCollection({
  sourceRow,policyRow,ledger,now,dnsAnswers,requestedRequests=1,
}={}){
  const underlying=previewSourceFetchPlan(sourceRow,policyRow,{now,requestedRequests});
  const network=inspectOfflineNetworkDestination({
    targetUrl:policyRow?.endpoint_url,
    approvedUrl:sourceRow?.seed_url,
    hostname:sourceRow?.hostname,
    dnsAnswers,
  });
  const reasons=[
    ...underlying.blockers.filter(x=>x!=='collector_not_activated'),
    ...network.blockers,
  ];
  if(policyRow?.method!=='rss')reasons.push('rss_only_for_fixture_transport');
  const maxPages=policyRow?.max_pages_per_day;
  if(!Number.isInteger(maxPages)||maxPages<1||
     maxPages>OFFLINE_TRANSPORT_LIMITS.perSourceDailyMaximum)
    reasons.push('invalid_per_source_limit');
  const interval=policyRow?.min_interval_seconds;
  if(!Number.isInteger(interval)||interval<3600)
    reasons.push('invalid_request_spacing');
  const bytes=policyRow?.max_response_bytes;
  if(!Number.isInteger(bytes)||bytes<1024 ||
     bytes>OFFLINE_TRANSPORT_LIMITS.maxBytes)
    reasons.push('response_budget_exceeds_offline_reader');
  if(!Number.isInteger(requestedRequests)||requestedRequests!==1)
    reasons.push('one_request_per_manual_preview_only');
  reasons.push(...inspectLedger(ledger,now,maxPages,interval));
  const unique=[...new Set(reasons)];
  return Object.freeze({
    mode:'disabled_collection_preflight',
    sourceId:sourceRow?.source_id??null,
    hypotheticalReady:unique.length===0,
    reviewedEndpoint:unique.length===0?policyRow.endpoint_url:null,
    allowedMethod:unique.length===0?'rss':null,
    maxResponseBytes:unique.length===0?bytes:0,
    maxSimulatedDurationMs:OFFLINE_TRANSPORT_LIMITS.maxSimulatedDurationMs,
    wouldUseRequest:unique.length===0?1:0,
    blockers:Object.freeze([...unique,'collector_remains_disabled','dns_not_verified_or_pinned']),
    dnsSimulationOnly:true,liveDnsVerified:false,connectionPinned:false,
    networkRequests:0,cloudflareWrites:0,executable:false,
    collectionEnabled:false,
  });
}
/**
 * Offline transport fixture: events are provided in advance as
 * [{chunk:Uint8Array,elapsedMs:number}, ...]. Each event's elapsedMs
 * models a timer; this method never opens sockets, calls a resolver,
 * reserves a real quota slot or creates an external Response.
 */
export async function simulateOfflineCollection({
  sourceRow,policyRow,ledger,now,dnsAnswers,response,
}={}){
  const plan=previewOfflineCollection({
    sourceRow,policyRow,ledger,now,dnsAnswers,requestedRequests:1,
  });
  if(!plan.hypotheticalReady)
    throw new TypeError('Blocked offline source preflight: '+plan.blockers.join(','));
  if(!response||typeof response!=='object'||Array.isArray(response)||
     response.status!==200||!response.headers||
     typeof response.headers!=='object'||Array.isArray(response.headers)||
     !Array.isArray(response.events)||response.events.length<1||
     response.events.length>OFFLINE_TRANSPORT_LIMITS.maxChunks)
    throw new TypeError('Only a finite offline 200 fixture response is supported');
  let total=0,lastElapsed=0;
  const chunks=[];
  for(const event of response.events){
    if(!event||!(event.chunk instanceof Uint8Array)||
       !Number.isFinite(event.elapsedMs)||event.elapsedMs<lastElapsed||
       event.elapsedMs<0||event.elapsedMs>OFFLINE_TRANSPORT_LIMITS.maxSimulatedDurationMs)
      throw new TypeError('Offline fixture timeout or invalid byte chunk');
    total+=event.chunk.byteLength;
    if(total>plan.maxResponseBytes || total>RSS_FIXTURE_LIMITS.maxResponseBytes)
      throw new TypeError('Offline fixture exceeded the response byte limit');
    chunks.push(event.chunk);
    lastElapsed=event.elapsedMs;
  }
  if(total===0)throw new TypeError('Empty simulated response');
  // The RSS fixture parser also checks declared length, content type,
  // compressed/redirected responses, safe source links and XML structure.
  const normalized=await normalizeOfflineRssFixture({
    chunks,status:response.status,headers:response.headers,
    sourceId:sourceRow.source_id,publisher:sourceRow.organization,
    hostname:sourceRow.hostname,feedUrl:policyRow.endpoint_url,
    capturedAt:now,
  });
  return Object.freeze({
    mode:'offline_transport_simulation',
    sourceId:sourceRow.source_id,
    elapsedMs:lastElapsed,
    bytesRead:total,
    normalized,
    hypotheticalRequestCount:1,
    networkRequests:0,cloudflareWrites:0,
    retries:0,redirects:0,
    executable:false,collectionEnabled:false,analysisEnabled:false,
  });
}
