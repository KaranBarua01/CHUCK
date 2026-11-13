/**
 * Feature-gated SAGI -> existing injcoedb call-log ingestion.
 * Only whitelisted call fields, no raw contacts, secrets, recordings or transcripts.
 * SAGI source call_date and call_time are UTC (confirmed by operator).
 */
import {fetchSagiCallPage} from './callsClient.js';

const PAGES_PER_RUN=3;
const PAGE_SIZE=50;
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

/** Persist a validated, complete provider page in small D1 batches. */
export async function upsertSagiBackfillPage(db,{workspace,client=null,calls,batchSize=50}={}){
 if(!db?.batch||!db?.prepare||!Array.isArray(calls)||
    !Number.isInteger(batchSize)||batchSize<1||batchSize>50)
  fail('SAGI_INVALID_BACKFILL_WRITE');
 const rows=calls.map(call=>normalize(call,{zone:'UTC',workspace,client}));
 for(let i=0;i<rows.length;i+=batchSize){
  await db.batch(rows.slice(i,i+batchSize).map(r=>db.prepare(UPSERT).bind(
   r.workspace,r.id,r.client,r.sd,r.utc,r.day,r.hour,r.zone,
   r.direction,r.disp,r.status,r.duration)));
 }
 return rows.length;
}

const UPSERT=`INSERT INTO sagi_call_logs
(workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,
 call_hour_local,call_timezone,direction,disposition,call_status,duration_seconds,
 source_updated_at_utc,ingested_at_utc,last_seen_at_utc)
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
ON CONFLICT(workspace_label,sagi_call_id) DO UPDATE SET
client_account=COALESCE(excluded.client_account,sagi_call_logs.client_account),sdr_name=excluded.sdr_name,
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
 !Number.isSafeInteger(page.perPage)||page.perPage<1||page.calls.length>PAGE_SIZE||
 (page.invalidRecords??0)!==0)fail('SAGI_INVALID_PAGINATION');
 const ids=new Set();
 for(const call of page.calls){
  if(!call.callId||!call.workspaceId||ids.has(call.callId))fail('SAGI_INVALID_CALL_ID');
  ids.add(call.callId);
 }
 if(new Set(page.calls.map(x=>x.workspaceId)).size>1)fail('SAGI_MIXED_WORKSPACE_IDS');
}


/**
 * Refresh a single configured SAGI workspace.
 *
 * Every hourly run re-reads the first two provider pages (recent-disposition
 * reconciliation), then advances an independent deeper-history page cursor.
 * Provider ordering/cursor behavior has not been verified; this is conservative
 * offset-pagination best effort, not a guarantee of complete historical capture.
 *
 * No external caller controls URLs. No unverified workspace is assigned a client.
 * Bounded by 3 pages and 50 records per page by default.
 */
export async function syncSagiWorkspace(env,{
 workspace, client=null, apiKey, fetchPage=fetchSagiCallPage,
 maxPages=PAGES_PER_RUN, pageSize=PAGE_SIZE, recentPages=2
}={}){
 if(!workspace||typeof workspace!=='string'||workspace.length>100)
  fail('SAGI_WORKSPACE_INVALID');
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>5||
    !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>50||
    !Number.isSafeInteger(recentPages)||recentPages<0||recentPages>=maxPages)
  fail('SAGI_INVALID_LIMIT');
 const zone='UTC';
 const prior=await db.prepare(
  'SELECT cursor,calls_synced_total,status,last_attempt_at_utc FROM sagi_sync_state WHERE workspace_label=?'
 ).bind(workspace).first();
 let cursor=Number(prior?.cursor||1);
 if(!Number.isSafeInteger(cursor)||cursor<1||cursor>100000)fail('SAGI_INVALID_CURSOR');
 let count=cursor===1?0:Number(prior?.calls_synced_total||0);
 // Per-workspace D1 lease: concurrent cron invocations cannot both own a cursor.
 await db.prepare('INSERT OR IGNORE INTO sagi_sync_state(workspace_label) VALUES (?)').bind(workspace).run();
 const lease=await db.prepare(
  "UPDATE sagi_sync_state SET status='running',last_attempt_at_utc=CURRENT_TIMESTAMP,updated_at_utc=CURRENT_TIMESTAMP "+
  "WHERE workspace_label=? AND (status!='running' OR last_attempt_at_utc IS NULL OR datetime(last_attempt_at_utc)<datetime('now','-20 minutes'))"
 ).bind(workspace).run();
 if(lease?.meta?.changes===0)return {status:'locked',workspace};
 let pagesProcessed=0,seenWorkspaceId=null;
 // If an earlier run progressed into history, reserve up to two requests
 // for the top pages; do not consume the historical checkpoint for those.
 const refreshPages=recentPages>0&&cursor>recentPages
  ?Array.from({length:recentPages},(_,i)=>i+1):[];
 const candidates=[...refreshPages,...Array.from({length:maxPages-refreshPages.length},(_,i)=>cursor+i)];
 let reportedTotal=null;
 try{
  for(const pageNumber of candidates){
   const response=await fetchPage({apiKey,page:pageNumber,pageSize});
   verifyPage(response,pageNumber);
   if(response.perPage!==pageSize)fail('SAGI_PAGINATION_CHANGED');
   if(reportedTotal===null)reportedTotal=response.total;
   // Source pages can shift as calls arrive; do not silently accept page gaps.
   if(response.total!==reportedTotal)fail('SAGI_PAGINATION_CHANGED');
   const expected=Math.min(pageSize,Math.max(0,response.total-(pageNumber-1)*pageSize));
   if(response.calls.length!==expected)fail('SAGI_INCOMPLETE_PAGE');
   for(const call of response.calls){
    if(seenWorkspaceId!==null&&call.workspaceId!==seenWorkspaceId)
     fail('SAGI_MIXED_WORKSPACE_IDS');
    seenWorkspaceId=call.workspaceId;
   }
   const rows=response.calls.map(call=>normalize(call,{zone,workspace,client}));
   // The batch either commits the page or throws; never advance a failed page.
   if(rows.length)await db.batch(rows.map(r=>db.prepare(UPSERT).bind(
    r.workspace,r.id,r.client,r.sd,r.utc,r.day,r.hour,r.zone,
    r.direction,r.disp,r.status,r.duration)));
   pagesProcessed++;
   count+=rows.length;
   const finished=(pageNumber+1)*pageSize>=response.total+pageSize;
   // A top-page refresh is not evidence that the historical walk completed.
   if(pageNumber>=cursor){
    cursor=pageNumber+1;
    if(pageNumber*pageSize>=response.total){
     await writeState(db,workspace,'1','success',count,nowIso());
     return {status:'success',workspace,pages:pagesProcessed,processed:count};
    }
    await writeState(db,workspace,String(cursor),'running',count);
   }else if(finished && response.total<=recentPages*pageSize){
    await writeState(db,workspace,'1','success',count,nowIso());
    return {status:'success',workspace,pages:pagesProcessed,processed:count};
   }
  }
  return {status:'partial',workspace,nextPage:cursor,pages:pagesProcessed,processed:count};
 }catch(e){
  const code=e instanceof Error&&/^SAGI_[A-Z0-9_]+$/.test(e.message)
   ?e.message:'SAGI_SYNC_ERROR';
  await writeState(db,workspace,String(cursor),
   code==='SAGI_HTTP_429'?'rate_limited':'error',count,null,code);
  throw Error(code);
 }
}

/** Compatibility with the original Bremer pilot; uses the same writer. */
export async function syncBremerSagi(env,options={}){
 if(String(env?.SAGI_BREMER_SYNC_ENABLED||'')!=='true')
  return {status:'disabled'};
 return syncSagiWorkspace(env,{
  workspace:'SAGI_Bremer',client:'Bremer',apiKey:env.SAGI_BREMER_API_KEY,
  maxPages:options.maxPages??PAGES_PER_RUN,pageSize:options.pageSize??PAGE_SIZE,
  recentPages:0,fetchPage:options.fetchPage??fetchSagiCallPage
 });
}
