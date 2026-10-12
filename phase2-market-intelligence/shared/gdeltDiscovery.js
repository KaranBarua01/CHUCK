// GDELT DOC 2.0 ARTICLE INDEX discovery adapter, metadata only.
// Does not fetch source publishers or verify article claims.
// Provider API docs: https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
// GDELT Cloud (separate service) is NOT used by this module.
import {createHash} from 'node:crypto';
import {validateResearchRequest} from './contracts.js';

export const GDELT_DOC_ENDPOINT='https://api.gdeltproject.org/api/v2/doc/doc';
export const GDELT_DISCOVERY_CAPS=Object.freeze({
 maxApiRequests:1,maxReturnedCards:8,maxProviderResponseBytes:98304,
 maxProviderArticles:40,maxSources:10,maxLookbackDays:90,
 maxTimeoutMs:15000,maxLocalRequestsPerUtcDay:2,
});
const CLOCK=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SEARCH=/^[\p{L}\p{N}][\p{L}\p{N} &'.,/-]{1,118}$/u;
const SECRET=/^(token|access_token|api_key|apikey|secret|password|key|auth|authorization)$/i;
function utc(s){
 if(typeof s!=='string'||!CLOCK.test(s))throw new TypeError('Strict UTC discovery clock required');
 const n=Date.parse(s);
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==s.slice(0,19))
  throw new TypeError('Invalid UTC discovery clock');
 return n;
}
function subject(s){
 if(typeof s!=='string'||s!==s.trim()||!SEARCH.test(s)||s.includes('//'))
  throw new TypeError('Unsafe discovery market or region');
 return s;
}
function safeUrl(raw){
 if(typeof raw!=='string'||raw.length>2048||/[()<>\[\]\s]/.test(raw))
  return null;
 try{
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.toString()!==raw||u.username||u.password||
   u.port||u.hash||!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(u.hostname)||
   ['.local','.internal','.localhost','.onion','.test','.invalid'].some(s=>u.hostname.endsWith(s))||
   /^\d+(?:\.\d+){3}$/.test(u.hostname)||
   [...u.searchParams.keys()].some(k=>SECRET.test(k)))return null;
  return u;
 }catch{return null;}
}
function indexedTime(s){
 if(typeof s!=='string'||!/^\d{8}T\d{6}Z$/.test(s))return null;
 const iso=s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6,8)+'T'+
  s.slice(9,11)+':'+s.slice(11,13)+':'+s.slice(13,15)+'Z';
 try{return new Date(utc(iso)).toISOString().replace('.000Z','Z');}
 catch{return null;}
}
function validTitle(title){
 return typeof title==='string'&&title===title.trim()&&
  title.length>=3&&title.length<=240&&!/[\u0000-\u001f\u007f<>]/.test(title);
}
export function planGdeltDiscovery(research,{asOf,termFocus=null}={}){
 const request=validateResearchRequest(research);
 const clock=utc(asOf);
 const market=subject(request.market),region=subject(request.region);
 let focus='';
 if(termFocus!==null){
  if(typeof termFocus!=='string'||termFocus.length>72||!SEARCH.test(termFocus)||
   /["()]/.test(termFocus))throw new TypeError('Unsafe reviewed term focus');
  focus=termFocus;
 }
 const windowDays=Math.min(request.lookbackDays,GDELT_DISCOVERY_CAPS.maxLookbackDays);
 const query='"'+market+'" "'+region+'"'+(focus?' "'+focus+'"':'');
 if(query.length>300)throw new TypeError('Search query exceeds provider cap');
 const u=new URL(GDELT_DOC_ENDPOINT);
 u.searchParams.set('query',query);
 u.searchParams.set('mode','artlist');
 u.searchParams.set('format','json');
 u.searchParams.set('sort','datedesc');
 u.searchParams.set('maxrecords',String(GDELT_DISCOVERY_CAPS.maxReturnedCards));
 u.searchParams.set('timespan',windowDays+'d');
 const plan=Object.freeze({
  mode:'gdelt_public_article_index_plan',provider:'GDELT DOC 2.0',
  requestUrl:u.toString(),query,
  asOf,lookbackDays:windowDays,
  requestedMarket:market,requestedRegion:region,
  research:Object.freeze(request),
  focusTerm:focus||null,
  requestedCards:GDELT_DISCOVERY_CAPS.maxReturnedCards,
  publisherFetches:0,executed:false,remoteD1Writes:0,
  crawlerApproved:false,rightsVerified:false,
 });
 if(!Number.isFinite(clock))throw new TypeError('Invalid clock');
 return plan;
}
function validPlan(plan){
 if(!plan||plan.mode!=='gdelt_public_article_index_plan'||
   plan.executed!==false||plan.publisherFetches!==0||
   plan.remoteD1Writes!==0||plan.crawlerApproved!==false||
   plan.rightsVerified!==false)throw new TypeError('Only index-only search plans allowed');
 const recreated=planGdeltDiscovery(plan.research,{asOf:plan.asOf,termFocus:plan.focusTerm});
 if(recreated.requestUrl!==plan.requestUrl)throw new TypeError('Provider URL was changed');
 return recreated;
}
export function normalizeGdeltArticleIndex(payload,plan){
 const p=validPlan(plan);
 if(!payload||typeof payload!=='object'||Array.isArray(payload))
  throw new TypeError('Invalid GDELT JSON response');
 if(Object.hasOwn(payload,'error')||Object.hasOwn(payload,'errors'))
  throw new TypeError('GDELT index returned a provider error');
 const rows=payload.articles??[];
 if(!Array.isArray(rows)||rows.length>GDELT_DISCOVERY_CAPS.maxProviderArticles)
  throw new TypeError('Unbounded GDELT results');
 const asOf=utc(p.asOf);
 const cutoff=asOf-p.lookbackDays*86400000;
 const cards=[],seen=new Set(),sourceHosts=new Set();
 let rejected=0;
 for(const row of rows){
  if(cards.length===GDELT_DISCOVERY_CAPS.maxReturnedCards)break;
  if(!row||typeof row!=='object'||Array.isArray(row)){rejected++;continue;}
  const url=safeUrl(row.url),title=row.title;
  const indexedAt=indexedTime(row.seendate);
  if(!url||!validTitle(title)||seen.has(url.toString())||
   (indexedAt!==null&&(utc(indexedAt)>asOf+300000||utc(indexedAt)<cutoff))){
   rejected++;continue;
  }
  if(!sourceHosts.has(url.hostname)&&sourceHosts.size>=p.research.maxSources){
   rejected++;continue;
  }
  sourceHosts.add(url.hostname);
  seen.add(url.toString());
  const id=createHash('sha256').update(url.hostname).digest('hex').slice(0,16);
  cards.push(Object.freeze({
   sourceId:'source_discovery_'+id,
   publisher:url.hostname,
   url:url.toString(),title,
   publishedAt:null, // GDELT seendate is an INDEX timestamp, not publication.
   capturedAt:p.asOf,
   signalType:p.research.signalTypes[0], // Search lens only; NOT a claim classification.
   polarity:'context_only',note:null,
  }));
 }
 return Object.freeze({
  mode:'gdelt_indexed_metadata_unverified',
  provider:'GDELT DOC 2.0',sourceFetched:false,
  providerRequestCompleted:true,
  query:p.query,asOf:p.asOf,
  returnedCount:rows.length,acceptedCount:cards.length,rejectedCount:rejected,
  publisherDomains:sourceHosts.size,
  cards:Object.freeze(cards),
  indexedDateIsNotPublicationDate:true,
  publisherRightsVerified:false,claimsVerified:false,
  publicationEligible:false,
  remoteD1Writes:0,modelCalls:0,publisherRequests:0,
 });
}
