/**
 * SAGI-01: first-page read-only call-list connection for CHUCK Data Engine.
 * No logging, persistence, caller-controlled URL, or browser access.
 * SAGI-003 keeps the owner-approved provider fields (caller ID, cost, prospect
 * contact, notes, recording link). user_email is always discarded. None of
 * these values may be logged or returned by summarizeSagiCallPage.
 */
const ENDPOINT = 'https://sales.superagi.com/api/external/calls/list';
const MAX_RESPONSE_BYTES = 262144;
const SAFE_DIRECTIONS = new Set(['outbound','inbound']);
/** Inferred: offset requests at or past 10,000 fail (page 201 x 50). Never request them. */
export const SAGI_PROVIDER_MAX_OFFSET = 10000;

function fail(code){ throw new Error(code); }
function asPositiveInteger(value,maximum,code){
  if(!Number.isSafeInteger(value)||value<=0||value>maximum)fail(code);
  return value;
}
function asId(value){
  const id=String(value??'').trim();
  return /^[1-9][0-9]{0,19}$/.test(id)?id:null;
}
function dateOk(value){
  if(typeof value!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value))return false;
  const d=new Date(value+'T00:00:00Z');
  return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;
}
function timeOk(value){
  if(typeof value!=='string')return false;
  const hit=value.match(/^([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,6})?$/);
  return Boolean(hit&&Number(hit[1])<=23&&Number(hit[2])<=59&&Number(hit[3])<=59);
}
const optionalText=(value,max)=>{
  if(value===null||value===undefined||typeof value==='object')return null;
  const text=String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'').trim();
  return text?text.slice(0,max):null;
};
const phoneText=value=>{
  const text=optionalText(value,40);
  return text&&/^[+0-9 ().\-]{4,40}$/.test(text)&&/[0-9]{4}/.test(text.replace(/[^0-9]/g,''))?text:null;
};
const emailText=value=>{
  const text=optionalText(value,254);
  return text&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)?text.toLowerCase():null;
};
const httpsUrl=value=>{
  const text=optionalText(value,2048);
  if(!text)return null;
  try{const url=new URL(text);return url.protocol==='https:'?url.toString():null}catch{return null}
};
const nonNegativeAmount=value=>{
  if(value===null||value===undefined||value==='')return null;
  const amount=Number(value);
  return Number.isFinite(amount)&&amount>=0&&amount<1e6?amount:null;
};
function cleanCall(record){
  if(!record||typeof record!=='object'||Array.isArray(record))return null;
  const callId=asId(record.id),workspaceId=asId(record.workspace_id);
  if(!callId||!workspaceId||!dateOk(record.call_date)||!timeOk(record.call_time))return null;
  const direction=String(record.call_direction||'').trim().toLowerCase();
  const userId=record.user_id==null?'0':String(record.user_id);
  const duration=Number(record.call_duration);
  return {
    callId,workspaceId,userId:/^[0-9]{1,20}$/.test(userId)?userId:'0',
    sdrName:String(record.user_name||'').trim().slice(0,150)||'Unassigned',
    callDate:record.call_date,callTime:record.call_time,
    direction:SAFE_DIRECTIONS.has(direction)?direction:'unknown',
    disposition:String(record.call_disposition||'').trim().slice(0,150)||'Unmarked',
    status:String(record.call_status||'').trim().slice(0,150)||null,
    durationSeconds:Number.isSafeInteger(duration)&&duration>=0?duration:null,
    superagiNumber:phoneText(record.superagi_number),
    superagiNumberName:optionalText(record.superagi_number_name,150),
    costIncurred:nonNegativeAmount(record.cost_incurred),
    contactNumber:phoneText(record.contact_number),
    contactEmail:emailText(record.contact_email),
    contactName:optionalText(record.contact_name,200),
    callNotes:optionalText(record.call_notes,8000),
    callRecordingUrl:httpsUrl(record.call_recording)
  };
}
async function readBoundedJson(response,maxResponseBytes=MAX_RESPONSE_BYTES){
  const claimed=Number(response.headers.get('content-length')||0);
  if(claimed>maxResponseBytes)fail('SAGI_RESPONSE_TOO_LARGE');
  if(!response.body)fail('SAGI_BAD_RESPONSE');
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let total=0,raw='';
  while(true){
    let next;
    try{next=await reader.read()}catch{fail('SAGI_READ_ERROR')}
    if(next.done)break;
    total+=next.value.byteLength;
    if(total>maxResponseBytes){await reader.cancel().catch(()=>{});fail('SAGI_RESPONSE_TOO_LARGE')}
    raw+=decoder.decode(next.value,{stream:true});
  }
  raw+=decoder.decode();
  try{return JSON.parse(raw)}catch{fail('SAGI_BAD_JSON')}
}

/**
 * Fetch exactly one SAGI calls/list page. Only whitelisted fields are retained.
 * The provider timezone is unverified: do not guess it from call_date/call_time.
 */
export async function fetchSagiCallPage({apiKey,page=1,pageSize=2,fetchImpl=fetch,timeoutMs=10000,
  sortBy=null,sortOrder=null,maxResponseBytes=MAX_RESPONSE_BYTES,dateWindow=null}={}){
  if(typeof apiKey!=='string'||apiKey.trim().length<12||/[\r\n]/.test(apiKey))fail('SAGI_API_KEY_MISSING');
  asPositiveInteger(page,100000,'SAGI_INVALID_PAGE');
  asPositiveInteger(pageSize,1000,'SAGI_INVALID_PAGE_SIZE');
  asPositiveInteger(timeoutMs,30000,'SAGI_INVALID_TIMEOUT');
  asPositiveInteger(maxResponseBytes,2097152,'SAGI_INVALID_RESPONSE_LIMIT');
  if((sortBy!==null||sortOrder!==null)&&(sortBy!=='call_date'||!['desc','asc'].includes(sortOrder)))fail('SAGI_INVALID_SORT');
  // Undocumented on calls/list: only used by the read-only capability probe.
  const isoUtc=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  if(dateWindow!==null&&(typeof dateWindow!=='object'||!isoUtc.test(String(dateWindow.from))||
    !isoUtc.test(String(dateWindow.to))||dateWindow.from>=dateWindow.to))fail('SAGI_INVALID_DATE_WINDOW');
  const url=new URL(ENDPOINT);
  url.searchParams.set('page',String(page));
  url.searchParams.set('page_size',String(pageSize));
  if(sortBy==='call_date'){
    url.searchParams.set('sort_by','call_date');
    url.searchParams.set('sort_order',sortOrder);
  }
  if(dateWindow){
    url.searchParams.set('from_datetime',dateWindow.from);
    url.searchParams.set('to_datetime',dateWindow.to);
  }
  let response;
  try{
    response=await fetchImpl(url.toString(),{
      method:'GET',headers:{'X-API-KEY':apiKey,'Accept':'application/json'},
      redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(timeoutMs)
    });
  }catch{fail('SAGI_NETWORK_ERROR')}
  if(!response||!Number.isInteger(response.status))fail('SAGI_BAD_RESPONSE');
  if(response.status!==200)fail('SAGI_HTTP_'+String(response.status));
  const body=await readBoundedJson(response,maxResponseBytes);
  if(!body||typeof body!=='object'||Array.isArray(body)||!Array.isArray(body.data)||
     !Number.isSafeInteger(body.total)||body.total<0||
     !Number.isSafeInteger(body.page)||body.page!==page||
     !Number.isSafeInteger(body.per_page)||body.per_page<1||body.per_page>1000)
    fail('SAGI_BAD_RESPONSE');
  if(body.data.length>pageSize)fail('SAGI_BAD_RESPONSE');
  const calls=[];
  let invalidRecords=0;
  for(const item of body.data){
    const call=cleanCall(item);
    if(call)calls.push(call);else invalidRecords++;
  }
  if(new Set(calls.map(x=>x.workspaceId)).size>1)fail('SAGI_MIXED_WORKSPACE_IDS');
  return {page,perPage:body.per_page,requestedPageSize:pageSize,total:body.total,calls,invalidRecords};
}

/** Log-safe diagnostic: no raw rows, API key, SDR names, IDs or contacts. */
export function summarizeSagiCallPage(page,workspaceLabel){
  if(!page||!Array.isArray(page.calls))fail('SAGI_BAD_PAGE');
  const outbound=page.calls.filter(x=>x.direction==='outbound').length;
  return {
    ok:true,workspace:workspaceLabel,page:page.page,
    requestedPageSize:page.requestedPageSize,callsOnPage:page.calls.length,
    providerTotal:page.total,outboundOnPage:outbound,
    inboundOnPage:page.calls.filter(x=>x.direction==='inbound').length,
    unmarkedOnPage:page.calls.filter(x=>x.disposition==='Unmarked').length,
    invalidOnPage:page.invalidRecords,
    distinctWorkspaceIdsOnPage:new Set(page.calls.map(x=>x.workspaceId)).size,
    timeZone:'unverified'
  };
}
