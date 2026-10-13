// CHUCK Build 10A: pending publisher-first source shortlist using EXISTING
// exact-endpoint source-review controls. No HTTP, D1, AI or source approvals.
import {validateResearchRequest,SIGNAL_TYPES} from './contracts.js';
import {validateSourceCandidate} from './sourceRegistry.js';
import {prepareSourceReviewDraft} from './sourceApproval.js';
import {validateExactHttpsDestination} from './offlineNetworkPolicy.js';

export const PUBLISHER_FIRST_VERSION='chmi-publisher-first-catalog-v1';
export const PUBLISHER_FIRST_MODE='chmi-publisher-first-review-packet-v1';
const CATALOG_KEYS=['version','market','region','candidates'];
const CANDIDATE_KEYS=['signal','researchUse','reviewPriority','source','method'];
const SOURCE_KEYS=['id','organization','hostname','sourceClass','allowedMethods','seedUrl'];
const REVIEW_CHECKLIST=Object.freeze([
 'Confirm this page is the official publisher-owned documentation page',
 'Identify the exact data or release endpoint; the landing page may not be a data feed',
 'Verify publisher terms, public reuse rights and any licensing conditions manually',
 'Review current robots instructions and automated access restrictions',
 'Verify source data definitions, geographic coverage, update cadence and publication timestamps',
 'Locate methodology and original source attribution; record limitations and revisions',
 'Seek independently produced corroboration and meaningful counter-evidence',
 'Never approve collection from this packet; use the trusted source review and release process',
]);
function exact(value,fields,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||
  Object.keys(value).length!==fields.length||
  Object.keys(value).some(k=>!fields.includes(k)))
  throw new TypeError('Invalid '+label+' fields');
}
function line(value,min,max){
 return typeof value==='string'&&value===value.trim()&&
  value.length>=min&&value.length<=max&&
  !/[\u0000-\u001f\u007f<>\x60]/.test(value);
}
function checkedTime(value){
 if(typeof value!=='string'||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value))
  throw new TypeError('Strict UTC research capture timestamp is required');
 const ms=Date.parse(value);
 if(!Number.isFinite(ms)||
   new Date(ms).toISOString().slice(0,19)!==value.slice(0,19))
  throw new TypeError('Invalid research capture timestamp');
 return ms;
}

export function compilePublisherFirstReviewPacket({catalog,research,asOf}={}){
 const requested=validateResearchRequest(research);
 checkedTime(asOf);
 exact(catalog,CATALOG_KEYS,'publisher catalog');
 if(catalog.version!==PUBLISHER_FIRST_VERSION||
    !line(catalog.market,3,120)||!line(catalog.region,2,80)||
    catalog.market.toLowerCase()!==requested.market.toLowerCase()||
    catalog.region.toLowerCase()!==requested.region.toLowerCase()||
    !Array.isArray(catalog.candidates)||
    catalog.candidates.length<1||catalog.candidates.length>10)
  throw new TypeError('Catalog must explicitly match the requested market and region');
 const seenIds=new Set(),seenUrls=new Set(),reviewed=[];
 for(const c of catalog.candidates){
  exact(c,CANDIDATE_KEYS,'publisher candidate');
  exact(c.source,SOURCE_KEYS,'publisher source');
  if(!SIGNAL_TYPES.includes(c.signal)||
    !line(c.researchUse,30,320)||
    !line(c.reviewPriority,30,320)||
    c.method!=='public_html'||
    c.source.allowedMethods?.length!==1||
    c.source.allowedMethods[0]!=='public_html'||
    !line(c.source.organization,3,160))
   throw new TypeError('Untrusted source candidate metadata or collection method');
  // Exact host/URL checks are the same existing fail-closed source gates.
  if(!validateExactHttpsDestination(
    c.source.seedUrl,c.source.seedUrl,c.source.hostname))
   throw new TypeError('Unsafe or noncanonical publisher landing page');
  if(seenIds.has(c.source.id)||seenUrls.has(c.source.seedUrl))
   throw new TypeError('Duplicate publisher identity or landing page');
  seenIds.add(c.source.id);seenUrls.add(c.source.seedUrl);
  const source=validateSourceCandidate(c.source);
  const draft=prepareSourceReviewDraft(c.source,{
   endpointUrl:c.source.seedUrl,method:c.method,
  });
  if(source.enabled!==false||source.reviewStatus!=='pending'||
    draft.collectionEnabled!==false||draft.executable!==false||
    draft.review.review_status!=='pending'||
    draft.review.max_pages_per_day!==0)
   throw new TypeError('Publisher candidate must remain disabled and pending');
  if(!requested.signalTypes.includes(c.signal))continue;
  reviewed.push(Object.freeze({
   sourceId:source.id,organization:source.organization,
   hostname:source.hostname,signal:c.signal,sourceClass:source.sourceClass,
   landingPage:source.seedUrl,method:c.method,
   researchUse:c.researchUse,reviewPriority:c.reviewPriority,
   candidateReviewDraft:draft,
   rightsVerified:false,robotsReviewed:false,
   sourcePublicationDateVerified:false,datasetFreshnessVerified:false,
   actualDataEndpointVerified:false,publisherArticleDownloaded:false,
   approvedSource:false,collectorEligible:false,
  }));
 }
 const found=new Set(reviewed.map(x=>x.signal));
 const missing=requested.signalTypes.filter(x=>!found.has(x));
 return Object.freeze({
  mode:PUBLISHER_FIRST_MODE,asOf,market:requested.market,region:requested.region,
  researchQuestion:requested.question,
  requestedSignals:Object.freeze([...requested.signalTypes]),
  catalogScope:'operator-supplied_review-only_candidates',
  reviewItems:Object.freeze(reviewed),
  missingSignals:Object.freeze(missing),
  checklist:REVIEW_CHECKLIST,
  summary:Object.freeze({
   candidateLandingPages:reviewed.length,
   requestedSignalsCovered:requested.signalTypes.length-missing.length,
   requestedSignalsWithoutCandidates:missing.length,
   verifiedPublisherPublicationDates:0,
   approvedCollectionEndpoints:0,
   eligibleAutomatedSources:0,
   independentlyVerifiedClaims:0,
  }),
  status:'MANUAL_SOURCE_REVIEW_REQUIRED',
  collectionEnabled:false,analystEnabled:false,
  productionReady:false,publicationEligible:false,decisionReady:false,
  providerRequests:0,publisherRequests:0,
  cloudflareWrites:0,modelCalls:0,
 });
}
const md=s=>String(s).replace(/\\/g,'\\\\').replace(/[\x60*_|\[\]()]/g,'\\$&')
 .replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function renderPublisherFirstReviewPacket(packet){
 if(!packet||packet.mode!==PUBLISHER_FIRST_MODE||
  packet.status!=='MANUAL_SOURCE_REVIEW_REQUIRED'||
  packet.collectionEnabled!==false||packet.analystEnabled!==false||
  packet.productionReady!==false||packet.publicationEligible!==false||
  packet.decisionReady!==false||packet.providerRequests!==0||
  packet.publisherRequests!==0||packet.cloudflareWrites!==0||
  packet.modelCalls!==0||!Array.isArray(packet.reviewItems))
  throw new TypeError('Only blocked publisher-first review packets may be rendered');
 const s=packet.summary;
 const out=[
  '# CHUCK | Publisher-First Source Candidates — MANUAL REVIEW REQUIRED','',
  '**Market:** '+md(packet.market),
  '**Region:** '+md(packet.region),
  '**Question:** '+md(packet.researchQuestion),
  '**As of UTC:** '+packet.asOf,
  '**Status:** MANUAL SOURCE REVIEW REQUIRED; no source is approved.','',
  '## Candidate review coverage','',
  '- Source landing pages: '+s.candidateLandingPages,
  '- Requested signals with at least one review candidate: '+s.requestedSignalsCovered,
  '- Requested signals without candidates: '+s.requestedSignalsWithoutCandidates,
  '- Verified publisher dates: 0; approved endpoints: 0; verified claims: 0','',
  '## Publisher landing pages (not approved fetch targets)','',
 ];
 if(!packet.reviewItems.length)out.push('No candidates for the requested signals. Add an operator-curated source catalog.','');
 for(const source of packet.reviewItems){
  out.push('### '+md(source.organization),'',
   '- **Source ID:** '+source.sourceId,
   '- **Search angle:** '+source.signal,
   '- **Landing page:** ['+md(source.hostname)+']('+source.landingPage+')',
   '- **Research use:** '+md(source.researchUse),
   '- **Next manual check:** '+md(source.reviewPriority),
   '- **Review status:** pending; max pages/day: 0; rights, robots, freshness and machine endpoint NOT VERIFIED','');
 }
 out.push('## Coverage gaps','');
 if(!packet.missingSignals.length)out.push('No requested signal lacks a candidate, but ALL evidence and source approval gates remain blocked.');
 for(const x of packet.missingSignals)out.push('- '+x+': no source candidate in this catalog');
 out.push('','## Human verification checklist','');
 for(const item of packet.checklist)out.push('- '+md(item));
 out.push('',
  '**Safety:** Catalogue URLs were provided for manual review only. No remote publisher or search-provider requests, AI calls, source approvals, cloud writes, automated collection or factual market conclusions.','');
 return out.join('\n');
}
