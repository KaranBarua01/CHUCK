// Build 07D.2: operator-approved Bing News RSS *index* discovery adapter.
// Pure planning and narrow bounded RSS metadata reading only.
// No HTTP, D1, publisher fetch, fact verification, source approval, or LLM.
import {createHash} from 'node:crypto';
import {planGdeltDiscovery} from './gdeltDiscovery.js';
import {compileBingLensQuery} from './bingNewsSearchLenses.js';
import {inspectOfflineRssStructure} from './offlineRssStructureGuard.js';

export const BING_NEWS_ENDPOINT='https://www.bing.com/news/search';
export const BING_NEWS_LIMITS=Object.freeze({
 maxProviderRequestsPerRun:1,maxLocalRequestsPerUtcDay:2,
 maxFeedBytes:65536,maxFeedItems:20,maxReturnedCards:8,
 maxTimeoutMs:15000,
});
const URL_SECRET=/^(token|access_token|api_key|apikey|secret|password|auth|authorization)$/i;
function validLink(raw){
 if(typeof raw!=='string'||raw.length>2048||/[<>\[\]()\s]/.test(raw))return null;
 let url;
 try{url=new URL(raw);}catch{return null;}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||
  url.toString()!==raw||url.hostname.length>253||
  !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname)||
  ['localhost','local','internal','onion','test','invalid'].some(x=>
   url.hostname===x||url.hostname.endsWith('.'+x))||
  /^\d+(?:\.\d+){3}$/.test(url.hostname)||
  [...url.searchParams.keys()].some(k=>URL_SECRET.test(k)))return null;
 return url;
}
// Bing's RSS index sometimes uses an HTTP *Bing click wrapper* with
// an embedded HTTPS publisher URL. The wrapper is READ AS DATA ONLY.
// Never fetch it, never accept a plain HTTP publisher URL and never
// upgrade a publisher URL's protocol by guessing.
function resolveArticleLink(value){
 const invalid=(reason)=>Object.freeze({article:null,reason});
 if(typeof value!=='string'||value.length>2048||
  /[<>\[\]()\s]/.test(value))return invalid('unsafe_link');
 let candidate;
 try{candidate=new URL(value);}catch{return invalid('unsafe_link');}
 const isBing=['www.bing.com','bing.com'].includes(candidate.hostname);
 const click=isBing&&candidate.pathname.toLowerCase()==='/news/apiclick.aspx';
 if(candidate.protocol==='http:'){
  if(!click)return invalid('non_https_publisher');
  if(candidate.username||candidate.password||candidate.port||
    candidate.hash||candidate.toString()!==value)
   return invalid('unsafe_link');
 }else{
  candidate=validLink(value);
  if(!candidate)return invalid('unsafe_link');
 }
 if(isBing){
  if(!click)return invalid('unsupported_bing_wrapper');
  const targets=candidate.searchParams.getAll('url');
  if(targets.length!==1||targets[0].length===0)
   return invalid('missing_wrapper_target');
  if(targets[0].startsWith('http://'))
   return invalid('non_https_publisher');
  const article=validLink(targets[0]);
  if(!article||['www.bing.com','bing.com'].includes(article.hostname))
   return invalid('unsafe_link');
  return Object.freeze({article,reason:null});
 }
 return Object.freeze({article:candidate,reason:null});
}
function decodeRss(value){
 if(typeof value!=='string'||value.length>8192)return null;
 let source=value.trim();
 if(source.startsWith('<![CDATA[')&&source.endsWith(']]>'))
  source=source.slice(9,-3);
 if(/[<>]/.test(source)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(source))
  return null;
 const named={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
 try{
  source=source.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
   (_,name)=>{
    if(Object.hasOwn(named,name))return named[name];
    const cp=name.startsWith('#x')?parseInt(name.slice(2),16):Number(name.slice(1));
    if(!Number.isInteger(cp)||cp<1||cp>0x10ffff||
     (cp>=0xd800&&cp<=0xdfff)||cp<32)throw new TypeError('Unsafe entity');
    return String.fromCodePoint(cp);
   });
 }catch{return null;}
 if(/[<>]/.test(source)||source.includes('&amp;')||
  /[\u0000-\u001f\u007f]/.test(source))return null;
 return source.replace(/\s+/g,' ').trim();
}
function field(item,name){
 const re=new RegExp('<'+name+'(?:\\s[^<>]{0,80})?>([\\s\\S]*?)<\\/'+name+'\\s*>','i');
 const match=re.exec(item);
 return match?decodeRss(match[1]):null;
}
export function planBingNewsDiscovery(research,{asOf,termFocus=null,searchLens=null}={}){
 // Reuses existing strict market/region/UTC/term safety validation;
 // this does NOT issue a request to GDELT.
 const checked=planGdeltDiscovery(research,{asOf,termFocus});
 if(searchLens!==null&&termFocus!==null)
  throw new TypeError('Use either the reviewed vocabulary term or a search lens, not both');
 const query=searchLens===null?checked.query:
  compileBingLensQuery(checked.research,searchLens).query;
 const endpoint=new URL(BING_NEWS_ENDPOINT);
 endpoint.searchParams.set('q',query);
 endpoint.searchParams.set('format','rss');
 return Object.freeze({
  mode:'bing_news_rss_index_plan',
  provider:'Bing News RSS search feed (unversioned public feed)',
  requestUrl:endpoint.toString(),
  research:checked.research,asOf:checked.asOf,
  query,lookbackDays:checked.lookbackDays,searchLens,
  focusTerm:checked.focusTerm,publisherFetches:0,executed:false,
  crawlerApproved:false,rightsVerified:false,
  remoteD1Writes:0,
 });
}
export function assertBingNewsPlan(plan){
 if(!plan||plan.mode!=='bing_news_rss_index_plan'||
  plan.executed!==false||plan.publisherFetches!==0||
  plan.crawlerApproved!==false||plan.rightsVerified!==false||
  plan.remoteD1Writes!==0)
  throw new TypeError('Only non-crawling Bing RSS index plans permitted');
 const recreated=planBingNewsDiscovery(plan.research,{
  asOf:plan.asOf,termFocus:plan.focusTerm,searchLens:plan.searchLens??null});
 if(plan.requestUrl!==recreated.requestUrl||
  plan.query!==recreated.query||plan.asOf!==recreated.asOf)
  throw new TypeError('Bing RSS request parameters were modified');
 return recreated;
}
export function normalizeBingNewsRss(bytes,plan){
 const p=assertBingNewsPlan(plan);
 if(!(bytes instanceof Uint8Array)||bytes.length<1||
  bytes.length>BING_NEWS_LIMITS.maxFeedBytes)
  throw new TypeError('Invalid or excessive Bing RSS feed bytes');
 const structure=inspectOfflineRssStructure({chunks:[bytes]});
 const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 const opens=(xml.match(/<item(?:\s|>)/gi)??[]).length;
 const closes=(xml.match(/<\/item\s*>/gi)??[]).length;
 const items=[...xml.matchAll(/<item(?:\s[^<>]{0,120})?>([\s\S]*?)<\/item\s*>/gi)];
 if(opens!==closes||items.length!==opens||structure.itemCount!==opens)
  throw new TypeError('Malformed Bing RSS item structure');
 const cards=[],seen=new Set(),domains=new Set();
 const captureMs=Date.parse(p.asOf);
 const cutoff=captureMs-p.lookbackDays*86400000;
 const dateStats={dated:0,undatedOrUnparseable:0,withinWindow:0,
  beforeLookback:0,afterCapture:0,oldestFeedTimestampUtc:null,
  newestFeedTimestampUtc:null};
 let oldest=Infinity,newest=-Infinity;
 const rejectCounts={
  outside_time_window:0,invalid_title:0,unsafe_link:0,
  non_https_publisher:0,unsupported_bing_wrapper:0,
  missing_wrapper_target:0,duplicate_link:0,
  source_domain_limit:0,card_limit:0,
 };
 const reject=(reason)=>{rejectCounts[reason]++;};
 for(const item of items){
  const title=field(item[1],'title'),link=field(item[1],'link');
  const feedDate=field(item[1],'pubDate');
  // RSS time is only an index-feed timestamp; used for exclusion,
  // not recorded as a publisher publication timestamp.
  const indexedAt=typeof feedDate==='string'&&
   /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UT|[+-]\d{4})$/i.test(feedDate)?Date.parse(feedDate):NaN;
  // Report feed dates as *provider observations*, never publisher dates.
  // These counts are computed before URL/title validation, so they explain
  // which items fail the lookback regardless of other source-link problems.
  let staleOrFuture=false;
  if(Number.isFinite(indexedAt)){
   dateStats.dated++;
   oldest=Math.min(oldest,indexedAt);
   newest=Math.max(newest,indexedAt);
   if(indexedAt<cutoff){dateStats.beforeLookback++;staleOrFuture=true;}
   else if(indexedAt>captureMs+300000){dateStats.afterCapture++;staleOrFuture=true;}
   else dateStats.withinWindow++;
  }else dateStats.undatedOrUnparseable++;
  // Date coverage includes every feed entry, including overflow rejected
  // by the output-card limit. Metadata itself remains untrusted.
  if(cards.length>=BING_NEWS_LIMITS.maxReturnedCards){
   reject('card_limit');continue;
  }
  if(staleOrFuture){reject('outside_time_window');continue;}
  if(!title||title.length<3||title.length>240||
   /[\[\]<>]/.test(title)){
   reject('invalid_title');continue;
  }
  const resolved=resolveArticleLink(link);
  if(!resolved.article){reject(resolved.reason);continue;}
  const article=resolved.article;
  if(seen.has(article.toString())){reject('duplicate_link');continue;}
  if(!domains.has(article.hostname)&&domains.size>=p.research.maxSources){
   reject('source_domain_limit');continue;
  }
  domains.add(article.hostname);seen.add(article.toString());
  const sourceHash=createHash('sha256').update(article.hostname).digest('hex').slice(0,16);
  cards.push(Object.freeze({
   sourceId:'source_discovery_'+sourceHash,
   publisher:article.hostname,url:article.toString(),title,
   // News feed pubDate is NOT independently verified publisher publication.
   publishedAt:null,capturedAt:p.asOf,
   signalType:p.searchLens===null?p.research.signalTypes[0]:
    p.searchLens==='counter_evidence'?
     (p.research.signalTypes.includes('risk')?'risk':p.research.signalTypes[0]):
     p.searchLens,
   polarity:'context_only',note:null,
  }));
 }
 const rejected=Object.values(rejectCounts).reduce((total,n)=>total+n,0);
 if(cards.length+rejected!==items.length)
  throw new TypeError('Bing RSS record accounting inconsistency');
 if(dateStats.dated+dateStats.undatedOrUnparseable!==items.length||
    dateStats.withinWindow+dateStats.beforeLookback+
    dateStats.afterCapture!==dateStats.dated)
  throw new TypeError('Bing RSS date accounting inconsistency');
 if(dateStats.dated){
  dateStats.oldestFeedTimestampUtc=new Date(oldest).toISOString();
  dateStats.newestFeedTimestampUtc=new Date(newest).toISOString();
 }
 return Object.freeze({
  mode:'bing_news_rss_metadata_unverified',provider:'Bing News RSS',
  query:p.query,searchLens:p.searchLens,returnedCount:items.length,
  acceptedCount:cards.length,rejectedCount:rejected,
  rejectionReasons:Object.freeze({...rejectCounts}),
  feedDateDiagnostics:Object.freeze({...dateStats}),
  sourceFetched:false,publisherRequests:0,
  rightsVerified:false,claimsVerified:false,
  indexedDateIsNotPublicationDate:true,
  publicationEligible:false,
  cards:Object.freeze(cards),remoteD1Writes:0,modelCalls:0,
 });
}
