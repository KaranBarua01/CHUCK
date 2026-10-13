// Chuck Build 09B: read-only comparison of two operator-provided Bing RSS snapshots.
// Feeds, query labels and capture times are OPERATOR SUPPLIED, not authenticated.
// Never fetch URLs, mutate budget files, approve publishers, or infer market facts.
import {createHash} from 'node:crypto';
import {validateResearchRequest} from './contracts.js';
import {planBingNewsDiscovery,normalizeBingNewsRss,BING_NEWS_LIMITS}
 from './bingNewsDiscovery.js';
import {buildOfflineSourceReview} from './offlineSourceReview.js';

export const COMPARISON_MODE='chmi-offline-bing-comparison-v1';
const UTC=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
function clock(value){
 if(typeof value!=='string'||!UTC.test(value))
  throw new TypeError('Strict UTC as-of time required');
 const n=Date.parse(value);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid UTC capture time');
 return n;
}
function snapshot(research,{bytes,asOf,searchLens}){
 clock(asOf);
 if(!(bytes instanceof Uint8Array)||bytes.length<1||
    bytes.length>BING_NEWS_LIMITS.maxFeedBytes)
  throw new TypeError('Invalid or oversized local RSS snapshot bytes');
 const plan=planBingNewsDiscovery(research,{asOf,searchLens});
 const result=normalizeBingNewsRss(bytes,plan);
 const review=buildOfflineSourceReview({
  research,asOf,cards:result.cards,provider:'bing',
 });
 const stats=result.feedDateDiagnostics;
 if(result.acceptedCount+result.rejectedCount!==result.returnedCount||
   result.acceptedCount!==review.summary.indexedLinks)
  throw new TypeError('Inconsistent replay/review accounting');
 return Object.freeze({
  operatorDeclaredLens:searchLens??'broad_legacy',
  operatorDeclaredQuery:plan.query,
  captureAtUtc:asOf,
  sha256:createHash('sha256').update(bytes).digest('hex'),
  feedItems:result.returnedCount,
  dateWithinWindow:stats.withinWindow,
  dateBeforeLookback:stats.beforeLookback,
  dateAfterCapture:stats.afterCapture,
  dateUndatedOrUnparsed:stats.undatedOrUnparseable,
  earliestFeedTime:stats.oldestFeedTimestampUtc,
  latestFeedTime:stats.newestFeedTimestampUtc,
  retainedCandidateUrls:result.acceptedCount,
  rejectedCount:result.rejectedCount,
  rejectionReasons:Object.freeze({...result.rejectionReasons}),
  possibleListingUrls:review.summary.possibleListingPages,
  candidateDomains:review.summary.uniqueDomains,
  verifiedPublisherDates:0,
  verifiedArticleRelevance:0,
  independentlyVerifiedClaims:0,
  approvedPublisherSources:0,
  sourcePagesFetched:0,
 });
}
export function compareOfflineBingSnapshots({research,baseline,focused}={}){
 const checked=validateResearchRequest(research);
 if(!baseline||typeof baseline!=='object'||Array.isArray(baseline)||
  !focused||typeof focused!=='object'||Array.isArray(focused))
  throw new TypeError('Two bounded local feed snapshots are required');
 if(baseline.searchLens!==null||
  typeof focused.searchLens!=='string')
  throw new TypeError('Comparison expects one legacy broad and one selected lens');
 const a=snapshot(checked,baseline);
 const b=snapshot(checked,focused);
 const skewDays=Math.abs(clock(a.captureAtUtc)-clock(b.captureAtUtc))/86400000;
 const diagnosticCodes=[];
 if(a.dateBeforeLookback||b.dateBeforeLookback)
  diagnosticCodes.push('provider_returned_out_of_window_feed_dates');
 if(!a.dateWithinWindow&&!b.dateWithinWindow)
  diagnosticCodes.push('no_in_window_feed_timestamps');
 if(!a.retainedCandidateUrls&&!b.retainedCandidateUrls)
  diagnosticCodes.push('no_retained_candidate_urls');
 if(a.possibleListingUrls||b.possibleListingUrls)
  diagnosticCodes.push('candidate_looks_like_directory_or_listing');
 if(skewDays>1)
  diagnosticCodes.push('different_capture_days_reduce_comparability');
 if(a.sha256===b.sha256)
  diagnosticCodes.push('identical_feed_bytes_not_independent_search_proof');
 // These are only descriptive observations about the two particular feeds.
 const statements=[
  'Counts describe two local RSS snapshots, not general Bing search performance.',
  'A feed entry inside lookback is not proof that the publisher article is recent.',
  'Query identity, lens and capture time are operator-declared, not signed by the RSS files.',
  'A domain count does not prove reporting independence, publication rights or factual accuracy.',
  'Neither source relevance nor geographic relevance has been verified.',
 ];
 return Object.freeze({
  mode:COMPARISON_MODE,market:checked.market,region:checked.region,
  question:checked.question,lookbackDays:checked.lookbackDays,
  baseline:a,focused:b,diagnosticCodes:Object.freeze(diagnosticCodes),
  interpretationLimits:Object.freeze(statements),
  operatorFollowUps:Object.freeze([
   'Review saved candidate URLs manually before treating any listing page as news.',
   'Prefer a separately approved publisher-first source plan with known publication dates and access conditions.',
   'If another Bing experiment is justified, review one previewed query and verify the new UTC request allowance first.',
   'Keep the existing 30-day freshness filter and do not retry exhausted provider requests.',
  ]),
  searchProviderEffectivenessEstablished:false,
  publishable:false,decisionReady:false,marketDirectionEstablished:false,
  noPublisherContentRead:true,networkRequests:0,localWrites:0,
  bingQuotaReservations:0,cloudflareWrites:0,modelCalls:0,
 });
}
const escaped=s=>String(s).replace(/\\/g,'\\\\').replace(/[\x60*_[\]()|]/g,'\\$&')
 .replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function renderOfflineBingComparison(packet){
 if(!packet||packet.mode!==COMPARISON_MODE||
  packet.publishable!==false||packet.decisionReady!==false||
  packet.searchProviderEffectivenessEstablished!==false||
  packet.networkRequests!==0||packet.localWrites!==0||
  packet.bingQuotaReservations!==0||packet.cloudflareWrites!==0||
  packet.modelCalls!==0)
  throw new TypeError('Only a blocked, read-only comparison can be rendered');
 const a=packet.baseline,b=packet.focused;
 if(!a||!b)throw new TypeError('Both comparison snapshots are required');
 const lines=[
  '# CHUCK | Offline Bing RSS Query Quality Comparison — UNVERIFIED','',
  '**Market:** '+escaped(packet.market),
  '**Region:** '+escaped(packet.region),
  '**Question:** '+escaped(packet.question),
  '**Lookback:** '+packet.lookbackDays+' days (on provider feed timestamps only)',
  '**Baseline lens:** '+a.operatorDeclaredLens,
  '**Focused lens:** '+b.operatorDeclaredLens,
  '**Capture timestamps:** '+a.captureAtUtc+' / '+b.captureAtUtc,
  '**Status:** NOT READY for market conclusions or publisher article access','',
  '## Saved-feed comparison (index metadata only)','',
  '| Measure | Broad baseline | Focused '+b.operatorDeclaredLens+' |',
  '| --- | ---: | ---: |',
 ];
 const rows=[
  ['Feed entries','feedItems'],
  ['Inside lookback (feed date)','dateWithinWindow'],
  ['Older than lookback (feed date)','dateBeforeLookback'],
  ['Future feed dates','dateAfterCapture'],
  ['Undated/unparseable feed dates','dateUndatedOrUnparsed'],
  ['Retained URL candidates','retainedCandidateUrls'],
  ['Rejected feed entries','rejectedCount'],
  ['Potential listing-page URLs (weak hint)','possibleListingUrls'],
  ['Distinct candidate domains (NOT independent sources)','candidateDomains'],
  ['Verified publisher dates','verifiedPublisherDates'],
  ['Independently verified market claims','independentlyVerifiedClaims'],
 ];
 for(const [label,key] of rows)
  lines.push('| '+label+' | '+a[key]+' | '+b[key]+' |');
 lines.push('','## Provider timestamp ranges','',
  '- Baseline: '+(a.earliestFeedTime??'unknown')+' to '+(a.latestFeedTime??'unknown'),
  '- Focused: '+(b.earliestFeedTime??'unknown')+' to '+(b.latestFeedTime??'unknown'),
  '','## Operator-declared query context (NOT authenticated by XML)','',
  '- Baseline: '+escaped(a.operatorDeclaredQuery),
  '- Focused: '+escaped(b.operatorDeclaredQuery),
  '','## Diagnostics','');
 if(!packet.diagnosticCodes.length)lines.push('- No listed pattern diagnosed; factual review remains necessary.');
 for(const code of packet.diagnosticCodes)lines.push('- '+code.replaceAll('_',' '));
 lines.push('','## Interpretation limits','');
 for(const item of packet.interpretationLimits)lines.push('- '+item);
 lines.push('','## Recommended next offline work','');
 for(const item of packet.operatorFollowUps)lines.push('- '+item);
 lines.push('',
  '**Safety:** 0 HTTP requests; 0 file writes; 0 Bing quota reservations; 0 Cloudflare writes; 0 AI calls. No source review approval, factual thesis or provider-query performance claim.','');
 return lines.join('\n');
}
