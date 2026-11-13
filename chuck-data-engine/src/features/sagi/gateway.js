/** SAGI pilot: private service-bound read API, never exposes keys or individual calls. */
import {fetchSagiCallPage,summarizeSagiCallPage} from './callsClient.js';

const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const respond=(payload,status=200)=>Response.json(payload,{status,headers});
const err=(code,status=503)=>respond({ok:false,reason:code},status);
function validDate(value){
 if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))return false;
 const time=new Date(value+'T00:00:00Z');
 return !Number.isNaN(time.getTime())&&time.toISOString().slice(0,10)===value;
}
const clean=x=>String(x??'').trim().slice(0,150);
export async function readSagiAggregates(env,{from,to}={}){
 if(!validDate(from)||!validDate(to)||to<from||Date.parse(to)-Date.parse(from)>31*86400000)
  throw Error('SAGI_INVALID_DATE');
 if(!env?.CHUCK_DATA_DB?.prepare)throw Error('SAGI_D1_UNAVAILABLE');
 const sql=`SELECT call_date_local AS d, call_hour_local AS h, workspace_label AS w,
 COALESCE(NULLIF(TRIM(sdr_name),''),'Unassigned') AS s,
 COALESCE(NULLIF(TRIM(disposition),''),'Unmarked') AS p,
 COALESCE(client_account,'') AS cl, COUNT(*) AS n
 FROM sagi_call_logs WHERE direction='outbound' AND call_date_local BETWEEN ? AND ?
 GROUP BY call_date_local,call_hour_local,workspace_label,sdr_name,disposition,client_account
 ORDER BY call_date_local,call_hour_local,workspace_label,sdr_name,disposition LIMIT 10001`;
 const query=await env.CHUCK_DATA_DB.prepare(sql).bind(from,to).all();
 const all=Array.isArray(query?.results)?query.results:[];
 const truncated=all.length>10000;
 const rows=all.slice(0,10000).map(r=>({
  d:String(r.d||''),h:Number(r.h),w:clean(r.w),s:clean(r.s)||'Unassigned',
  p:clean(r.p)||'Unmarked',cl:clean(r.cl),n:Number(r.n)||0
 })).filter(r=>validDate(r.d)&&Number.isInteger(r.h)&&r.h>=0&&r.h<=23&&r.w&&r.n>0);
 return {ok:true,schema:'SAGI_CALLING_AGGREGATES/v1',from,to,source:'injcoedb.sagi_call_logs',
  timeZone:'source-reported',truncated,total:rows.reduce((n,r)=>n+r.n,0),rows};
}

/** Temporary read-only 999/500/250/100/50 sorted probe; returns counters only. */
async function readSortedBremerDiagnostic(apiKey,fetchPage){
 for(const size of [999,500,250,100,50]){
  try{
   const get=page=>fetchPage({apiKey,page,pageSize:size,
    sortBy:'call_date',sortOrder:'desc',maxResponseBytes:2097152,timeoutMs:20000});
   const one=await get(1);
   if(one?.page!==1||one.perPage!==size||one.invalidRecords!==0||
    !Array.isArray(one.calls)||one.calls.length!==Math.min(size,one.total))
    throw Error('SAGI_SORT_BAD_RESPONSE');
   if(one.calls.some((c,i,a)=>i>0&&c.callDate>a[i-1].callDate))
    throw Error('SAGI_SORT_NOT_HONORED');
   if(one.total>size){
    const two=await get(2);
    if(two?.page!==2||two.perPage!==size||two.invalidRecords!==0||
      !Array.isArray(two.calls)||two.calls.length!==Math.min(size,Math.max(0,two.total-size)))
     throw Error('SAGI_SORT_BAD_RESPONSE');
    if(two.calls.some((c,i,a)=>i>0&&c.callDate>a[i-1].callDate)||
       two.calls[0]?.callDate>one.calls.at(-1)?.callDate)
     throw Error('SAGI_SORT_NOT_HONORED');
    const ids=[...one.calls,...two.calls].map(x=>x.callId);
    if(new Set(ids).size!==ids.length)throw Error('SAGI_SORT_UNSTABLE_PAGE_BOUNDARY');
   }
   return summarizeSagiCallPage(one,'SAGI_Bremer');
  }catch(e){
   if(['SAGI_RESPONSE_TOO_LARGE','SAGI_HTTP_500','SAGI_HTTP_413'].includes(e?.message))continue;
   throw e;
  }
 }
 throw Error('SAGI_SORT_NO_VALID_PAGE_SIZE');
}

export async function handleSagiRead(request,env,{fetchPage=fetchSagiCallPage}={}){
 const url=new URL(request.url);
 if(!['/v1/sagi/diagnostics','/v1/sagi/aggregates'].includes(url.pathname))return err('NOT_FOUND',404);
 if(request.method!=='GET')return err('METHOD_NOT_ALLOWED',405);
 if(url.pathname==='/v1/sagi/diagnostics'){
  if(url.search)return err('INVALID_QUERY',400);
  const apiKey=env?.SAGI_BREMER_API_KEY;
  if(typeof apiKey!=='string'||apiKey.length<12)return err('SAGI_CREDENTIAL_UNAVAILABLE');
  try{
   const sorted=String(env.SAGI_SORT_DIAGNOSTIC_ENABLED||'')==='true';
   const safe=sorted?await readSortedBremerDiagnostic(apiKey,fetchPage):
    summarizeSagiCallPage(await fetchPage({apiKey,page:1,pageSize:2}),'SAGI_Bremer');
   return respond({...safe,schema:'SAGI_PROBE/v1'});
  }catch(e){
   const message=e instanceof Error?e.message:'';
   const reason=/^SAGI_HTTP_[0-9]{3}$/.test(message)?message:
    ['SAGI_NETWORK_ERROR','SAGI_BAD_JSON','SAGI_BAD_RESPONSE','SAGI_RESPONSE_TOO_LARGE','SAGI_MIXED_WORKSPACE_IDS'].includes(message)?message:'SAGI_PROVIDER_UNAVAILABLE';
   return err(reason);
  }
 }
 if([...url.searchParams.keys()].some(x=>!['from','to'].includes(x)))return err('INVALID_QUERY',400);
 if(url.searchParams.getAll('from').length!==1||url.searchParams.getAll('to').length!==1)return err('INVALID_QUERY',400);
 try{
  return respond(await readSagiAggregates(env,{from:url.searchParams.get('from'),to:url.searchParams.get('to')}));
 }catch(e){
  const reason=e?.message==='SAGI_INVALID_DATE'?'INVALID_DATES':'SAGI_D1_UNAVAILABLE';
  return err(reason,reason==='INVALID_DATES'?400:503);
 }
}
