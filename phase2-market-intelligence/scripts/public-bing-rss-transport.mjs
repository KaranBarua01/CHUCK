// Local-only bounded one-request Bing News RSS feed transport.
// Does not download article pages, follow links, deploy or invoke any LLM.
import {assertBingNewsPlan,BING_NEWS_ENDPOINT,BING_NEWS_LIMITS}
 from '../shared/bingNewsDiscovery.js';

export const BING_NEWS_CONFIRM='I_APPROVE_ONE_BING_NEWS_RSS_SEARCH';
export async function requestOneBingNewsRss(plan,{
 confirmation,request=fetch,timeoutMs=15000,
}={}){
 if(confirmation!==BING_NEWS_CONFIRM)
  throw new TypeError('Explicit Bing News RSS query consent is required');
 const approved=assertBingNewsPlan(plan);
 const url=new URL(approved.requestUrl),base=new URL(BING_NEWS_ENDPOINT);
 if(url.origin!==base.origin||url.pathname!==base.pathname||
  url.username||url.password||url.port||url.hash||
  url.searchParams.size!==2||
  url.searchParams.get('format')!=='rss'||
  url.searchParams.get('q')!==approved.query||
  !Number.isInteger(timeoutMs)||timeoutMs<500||
  timeoutMs>BING_NEWS_LIMITS.maxTimeoutMs)
  throw new TypeError('Unsafe Bing RSS request shape');
 const response=await request(approved.requestUrl,{
  method:'GET',redirect:'error',cache:'no-store',
  headers:{accept:'application/rss+xml, application/xml, text/xml'},
  signal:AbortSignal.timeout(timeoutMs),
 });
 if(!response||response.status!==200||response.redirected===true){
  if(Number.isInteger(response?.status)&&response.status>=100&&response.status<=599)
   throw new TypeError('Bing News RSS returned HTTP '+response.status+
    (response.status===429?' rate limit':' instead of HTTP 200'));
  throw new TypeError('Bing News RSS did not return HTTP 200');
 }
 const mime=(response.headers.get('content-type')??'').toLowerCase().split(';')[0].trim();
 if(!['application/rss+xml','application/xml','text/xml'].includes(mime))
  throw new TypeError('Bing News RSS returned a non-XML content type');
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||
  Number(declared)>BING_NEWS_LIMITS.maxFeedBytes))
  throw new TypeError('Bing RSS response exceeded byte budget');
 if(!response.body||typeof response.body.getReader!=='function')
  throw new TypeError('Bounded Bing RSS response stream required');
 const reader=response.body.getReader();
 const chunks=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!(value instanceof Uint8Array))throw new TypeError('Invalid Bing RSS stream chunk');
   total+=value.byteLength;
   if(total>BING_NEWS_LIMITS.maxFeedBytes)
    throw new TypeError('Bing RSS response exceeded byte budget');
   chunks.push(value);
  }
 }catch(error){
  try{await reader.cancel();}catch{}
  throw error;
 }finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let offset=0;
 for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
 return Object.freeze({
  bytes,bytesRead:total,providerRequests:1,
  publisherRequests:0,remoteD1Writes:0,modelCalls:0,
 });
}
