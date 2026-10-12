// Local-only one-request public GDELT DOC 2.0 metadata transport.
// No redirects, retries, publisher requests, Cloudflare bindings or LLM.
import {GDELT_DOC_ENDPOINT,GDELT_DISCOVERY_CAPS} from '../shared/gdeltDiscovery.js';

export const GDELT_OPERATOR_CONFIRM='I_APPROVE_ONE_GDELT_PUBLIC_SEARCH';
export async function requestOnePublicGdeltIndex(plan,{
 confirmation,request=fetch,timeoutMs=15000,
}={}){
 if(confirmation!==GDELT_OPERATOR_CONFIRM)
  throw new TypeError('Live GDELT query requires explicit one-request confirmation');
 if(!plan||plan.mode!=='gdelt_public_article_index_plan'||
  plan.executed!==false||plan.publisherFetches!==0||
  plan.rightsVerified!==false||plan.crawlerApproved!==false)
  throw new TypeError('Expected a restricted GDELT index-only plan');
 const url=new URL(plan.requestUrl);
 const base=new URL(GDELT_DOC_ENDPOINT);
 if(url.origin!==base.origin||url.pathname!==base.pathname||
   url.username||url.password||url.port||url.hash||
   url.searchParams.size!==6||
   url.searchParams.get('mode')!=='artlist'||
   url.searchParams.get('format')!=='json'||
   url.searchParams.get('maxrecords')!==String(GDELT_DISCOVERY_CAPS.maxReturnedCards)||
   url.searchParams.get('sort')!=='datedesc'||
   !/^(?:[1-9]|[1-8]\d|90)d$/.test(url.searchParams.get('timespan')??'')||
   url.searchParams.get('query')!==plan.query||
   typeof plan.query!=='string'||plan.query.length>300||
   !Number.isInteger(timeoutMs)||timeoutMs<500||timeoutMs>GDELT_DISCOVERY_CAPS.maxTimeoutMs)
  throw new TypeError('Unsafe live search endpoint or query options');
 // Exactly one GET. Node's fetch uses redirect:'error' to reject 3xx.
 const response=await request(url.toString(),{
  method:'GET',redirect:'error',cache:'no-store',
  headers:{accept:'application/json'},
  signal:AbortSignal.timeout(timeoutMs),
 });
 if(!response||!Number.isInteger(response.status)||response.status!==200||response.redirected===true){
  const status=Number.isInteger(response?.status)?response.status:null;
  if(status!==null&&status>=100&&status<=599)
   throw new TypeError('GDELT API returned HTTP '+status+
    (status===429?' rate limit':' instead of HTTP 200'));
  throw new TypeError('GDELT public API did not complete with HTTP 200');
 }
 const mime=(response.headers.get('content-type')??'').toLowerCase().split(';')[0].trim();
 if(!['application/json','text/json','text/plain'].includes(mime))
  throw new TypeError('Public search API returned non-JSON content type');
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||
   Number(declared)>GDELT_DISCOVERY_CAPS.maxProviderResponseBytes))
  throw new TypeError('Public search API response exceeds byte limit');
 if(!response.body||typeof response.body.getReader!=='function')
  throw new TypeError('Bounded public search response stream required');
 const reader=response.body.getReader();
 const chunks=[];let total=0;
 try{
  while(true){
   const {done,value}=await reader.read();
   if(done)break;
   if(!(value instanceof Uint8Array))
    throw new TypeError('Invalid public search response bytes');
   total+=value.byteLength;
   if(total>GDELT_DISCOVERY_CAPS.maxProviderResponseBytes)
    throw new TypeError('Public search API response exceeds byte limit');
   chunks.push(value);
  }
 }catch(error){
  try{await reader.cancel();}catch{}
  throw error;
 }finally{reader.releaseLock();}
 const all=new Uint8Array(total);let off=0;
 for(const chunk of chunks){all.set(chunk,off);off+=chunk.byteLength;}
 let parsed;
 try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(all));}
 catch{throw new TypeError('Invalid public search API JSON');}
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))
  throw new TypeError('Unexpected public search API response');
 return Object.freeze({json:parsed,bytesRead:total,
  remoteRequests:1,publisherRequests:0,d1Writes:0,modelCalls:0});
}
