/**
 * Feature-gated SAGI -> existing injcoedb call-log ingestion.
 * Only whitelisted call fields, no raw contacts, secrets, recordings or transcripts.
 * The source clock's IANA timezone must be explicitly verified/configured.
 */
import {fetchSagiCallPage} from './callsClient.js';

const PAGES_PER_RUN=12;
const PAGE_SIZE=500;
const nowIso=()=>new Date().toISOString();
const fail=code=>{throw Error(code)};
const validZone=zone=>{
 if(typeof zone!=='string'||zone.length>90||!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)*$/.test(zone))fail('SAGI_TIMEZONE_UNVERIFIED');
 try{new Intl.DateTimeFormat('en-US',{timeZone:zone}).format(new Date());}catch{fail('SAGI_TIMEZONE_UNVERIFIED')}
 return zone;
};
const formatters=new Map();
const clockParts=(instant,zone)=>{
 let f=formatters.get(zone);
 if(!f){f=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});formatters.set(zone,f)}
 const p=Object.fromEntries(f.formatToParts(new Date(instant)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
 return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute+':'+p.second;
};
/** Reject nonexistent and duplicated DST wall times: either is unsafe to convert silently. */
export function sourceClockToUtc(day,time,zone){
 validZone(zone);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(time))fail('SAGI_INVALID_SOURCE_CLOCK');
 const wall=day+' '+time.slice(0,8),naive=Date.parse(day+'T'+time.slice(0,8)+'Z');
 if(!Number.isFinite(naive))fail('SAGI_INVALID_SOURCE_CLOCK');
 const candidates=new Set();
 // Sample offsets around the target day; validates both sides of DST
 // transitions without a 113-step timezone scan for every call.
 for(const sample of [naive-86400000,naive,naive+86400000]){
  const local=clockParts(sample,zone);
  const offset=Date.parse(local.replace(' ','T')+'Z')-sample;
  const t=naive-offset;
  if(Number.isFinite(t)&&clockParts(t,zone)===wall)candidates.add(t);
 }
 if(candidates.size!==1)fail('SAGI_AMBIGUOUS_SOURCE_CLOCK');
 return new Date([...candidates][0]).toISOString();
}
const normalize=(call,{zone,workspace,client})=>{
 const started=sourceClockToUtc(call.callDate,call.callTime,zone);
 return {workspace,id:call.callId,client,sd:call.sdrName||'Unassigned',
  utc:started,day:call.callDate,hour:Number(call.callTime.slice(0,2)),zone,
  direction:call.direction,disp:call.disposition||'Unmarked',status:call.status,
  duration:call.durationSeconds};
};
const UPSERT=`INSERT INTO sagi_call_logs
(workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,
 call_hour_local,call_timezone,direction,disposition,call_status,duration_seconds,
 source_updated_at_utc,ingested_at_utc,last_seen_at_utc)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT(workspace_label,sagi_call_id) DO UPDATE SET
client_account=excluded.client_account,sdr_name=excluded.sdr_name,
started_at_utc=excluded.started_at_utc,call_date_local=excluded.call_date_local,
call_hour_local=excluded.call_hour_local,call_timezone=excluded.call_timezone,
direction=excluded.direction,disposition=excluded.disposition,
call_status=excluded.call_status,duration_seconds=excluded.duration_seconds,
last_seen_at_utc=CURRENT_TIMESTAMP`;
const STATE=`INSERT INTO sagi_sync_state
(workspace_label,cursor,status,last_attempt_at_utc,last_success_at_utc,
 calls_synced_total,updated_at_utc,last_error_code)
VALUES(?,?,?,CURRENT_TIMESTAMP,?, ?,CURRENT_TIMESTAMP,?)
ON CONFLICT(workspace_label) DO UPDATE SET cursor=excluded.cursor,status=excluded.status,
last_attempt_at_utc=excluded.last_attempt_at_utc,
last_success_at_utc=COALESCE(excluded.last_success_at_utc,sagi_sync_state.last_success_at_utc),
calls_synced_total=excluded.calls_synced_total,updated_at_utc=CURRENT_TIMESTAMP,
last_error_code=excluded.last_error_code`;
const writeState=async(db,workspace,cursor,status,count,success=null,err=null)=>
 db.prepare(STATE).bind(workspace,cursor,status,success,count,err).run();
function verifyPage(page,requested){
 if(!page||page.page!==requested||!Number.isSafeInteger(page.total)||page.total<0||!Array.isArray(page.calls)||
 !Number.isSafeInteger(page.perPage)||page.perPage<1||page.calls.length>PAGE_SIZE)fail('SAGI_INVALID_PAGINATION');
 const ids=new Set();
 for(const call of page.calls){
  if(!call.callId||!call.workspaceId||ids.has(call.callId))fail('SAGI_INVALID_CALL_ID');
  ids.add(call.callId);
 }
 if(new Set(page.calls.map(x=>x.workspaceId)).size>1)fail('SAGI_MIXED_WORKSPACE_IDS');
}

/**
 * One bounded Bremer cycle. A persisted page checkpoint resumes interrupted
 * backfills. On completion reset cursor to page 1 for disposition correction.
 * No success recorded for an incomplete cycle; repeated calls are idempotent.
 */
export async function syncBremerSagi(env,{fetchPage=fetchSagiCallPage,maxPages=PAGES_PER_RUN,pageSize=PAGE_SIZE}={}){
 if(String(env?.SAGI_BREMER_SYNC_ENABLED||'')!=='true')return {status:'disabled'};
 const db=env?.CHUCK_DATA_DB,apiKey=env?.SAGI_BREMER_API_KEY;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 if(typeof apiKey!=='string'||apiKey.length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 // SAGI source call_date / call_time are UTC, confirmed by the owner.
 const zone='UTC';
 if(!Number.isInteger(maxPages)||maxPages<1||maxPages>20||!Number.isInteger(pageSize)||pageSize<1||pageSize>500)fail('SAGI_INVALID_LIMIT');
 const workspace='SAGI_Bremer',client='Bremer';
 const prior=await db.prepare('SELECT cursor,calls_synced_total FROM sagi_sync_state WHERE workspace_label=?').bind(workspace).first();
 let pageNumber=Number(prior?.cursor||1),count=Number(prior?.calls_synced_total||0);
 // The counter belongs to the current reconciliation cycle, not all-time retries.
 if(pageNumber===1)count=0;
 if(!Number.isSafeInteger(pageNumber)||pageNumber<1||pageNumber>100000)fail('SAGI_INVALID_CURSOR');
 await writeState(db,workspace,String(pageNumber),'running',count);
 try{
  for(let i=0;i<maxPages;i++){
   const response=await fetchPage({apiKey,page:pageNumber,pageSize});
   verifyPage(response,pageNumber);
   const records=response.calls.map(c=>normalize(c,{zone,workspace,client}));
   // A failed batch must not advance the checkpoint.
   if(records.length)await db.batch(records.map(r=>db.prepare(UPSERT).bind(
    r.workspace,r.id,r.client,r.sd,r.utc,r.day,r.hour,r.zone,r.direction,r.disp,r.status,r.duration)));
   count+=records.length;
   // Empty pages before the reported end are a protocol error, not success.
   if(!response.calls.length && response.total>0 && (pageNumber-1)*response.perPage<response.total)fail('SAGI_INCOMPLETE_PAGE');
   const complete=(pageNumber*response.perPage>=response.total)||response.total===0;
   if(complete){
    await writeState(db,workspace,'1','success',count,nowIso());
    return {status:'success',workspace,pages:i+1,stored:count};
   }
   pageNumber++;
   await writeState(db,workspace,String(pageNumber),'running',count);
  }
  return {status:'partial',workspace,nextPage:pageNumber,stored:count};
 }catch(e){
  const code=e instanceof Error&&/^SAGI_[A-Z0-9_]+$/.test(e.message)?e.message:'SAGI_SYNC_ERROR';
  await writeState(db,workspace,String(pageNumber),code==='SAGI_HTTP_429'?'rate_limited':'error',count,null,code);
  throw Error(code);
 }
}
