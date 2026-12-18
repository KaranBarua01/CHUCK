/**
 * Feature-gated SAGI -> existing injcoedb call-log ingestion.
 * Only whitelisted call fields, no raw contacts, secrets, recordings or transcripts.
 * SAGI source call_date and call_time are UTC (confirmed by operator).
 */
import {fetchSagiCallPage,SAGI_PROVIDER_MAX_OFFSET} from './callsClient.js';
import {SAGI_CALL_PROVIDER_FIELD_NAMES} from './storage/schema.js';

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
/** SAGI-003 values in SAGI_CALL_PROVIDER_FIELD_NAMES order. A provider user_id of 0 means "no agent". */
export const providerFieldValues=call=>[
 call.userId&&call.userId!=='0'?call.userId:null,
 call.workspaceId||null,
 call.superagiNumber??null,
 call.superagiNumberName??null,
 call.costIncurred??null,
 call.contactNumber??null,
 call.contactEmail??null,
 call.contactName??null,
 call.callNotes??null,
 call.callRecordingUrl??null
];
/** Only an explicit 'true' enables writes to the SAGI-003 columns (migration must be applied first). */
export const sagiCallFieldsEnabled=env=>String(env?.SAGI_CALL_FIELDS_ENABLED||'')==='true';
/** Oldest call date history walks keep (YYYY-MM-DD); missing or invalid means no cutoff. */
export function sagiHistorySince(env){
 const text=String(env?.SAGI_BACKFILL_SINCE??'').trim();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
 const d=new Date(text+'T00:00:00Z');
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===text?text:null;
}
export const SAGI_BACKFILL_SINCE_REACHED='SAGI_BACKFILL_SINCE_REACHED';
const bindRow=(statement,r,call,withFields)=>statement.bind(
 r.workspace,r.id,r.client,r.sd,r.utc,r.day,r.hour,r.zone,
 r.direction,r.disp,r.status,r.duration,...(withFields?providerFieldValues(call):[]));

/** Persist a validated, complete provider page in small D1 batches. */
export async function upsertSagiBackfillPage(db,{workspace,client=null,calls,batchSize=50,withFields=false}={}){
 if(!db?.batch||!db?.prepare||!Array.isArray(calls)||
    !Number.isInteger(batchSize)||batchSize<1||batchSize>50)
  fail('SAGI_INVALID_BACKFILL_WRITE');
 const rows=calls.map(call=>({r:normalize(call,{zone:'UTC',workspace,client}),call}));
 const sql=withFields?UPSERT_WITH_FIELDS:UPSERT;
 for(let i=0;i<rows.length;i+=batchSize){
  await db.batch(rows.slice(i,i+batchSize).map(({r,call})=>bindRow(db.prepare(sql),r,call,withFields)));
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
const CORE_COLUMNS=`workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,
 call_hour_local,call_timezone,direction,disposition,call_status,duration_seconds,
 source_updated_at_utc,ingested_at_utc,last_seen_at_utc`;
const FIELD_LIST=SAGI_CALL_PROVIDER_FIELD_NAMES.join(',');
const FIELD_PLACEHOLDERS=SAGI_CALL_PROVIDER_FIELD_NAMES.map(()=>'?').join(',');
// The hourly sync refreshes the provider fields when SAGI sends a value, and
// never replaces a stored value with an absent one.
export const UPSERT_WITH_FIELDS=`INSERT INTO sagi_call_logs
(${CORE_COLUMNS},${FIELD_LIST})
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,${FIELD_PLACEHOLDERS})
ON CONFLICT(workspace_label,sagi_call_id) DO UPDATE SET
client_account=COALESCE(excluded.client_account,sagi_call_logs.client_account),sdr_name=excluded.sdr_name,
started_at_utc=excluded.started_at_utc,call_date_local=excluded.call_date_local,
call_hour_local=excluded.call_hour_local,call_timezone=excluded.call_timezone,
direction=excluded.direction,disposition=excluded.disposition,
call_status=excluded.call_status,duration_seconds=excluded.duration_seconds,
last_seen_at_utc=CURRENT_TIMESTAMP,
${SAGI_CALL_PROVIDER_FIELD_NAMES.map(c=>`${c}=COALESCE(excluded.${c},sagi_call_logs.${c})`).join(',\n')}`;
// Historical backfill: insert missing calls; on existing calls fill only the
// provider fields that are still NULL. Core columns and keys are never changed.
export const FILL_ONLY_WITH_FIELDS=`INSERT INTO sagi_call_logs
(${CORE_COLUMNS},${FIELD_LIST})
VALUES (?,?,?,?,?,?,?,?,?,?,?,?,NULL,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,${FIELD_PLACEHOLDERS})
ON CONFLICT(workspace_label,sagi_call_id) DO UPDATE SET
${SAGI_CALL_PROVIDER_FIELD_NAMES.map(c=>`${c}=COALESCE(sagi_call_logs.${c},excluded.${c})`).join(',\n')}`;
export function fillOnlyStatement(db,{workspace,client=null,call}){
 return bindRow(db.prepare(FILL_ONLY_WITH_FIELDS),normalize(call,{zone:'UTC',workspace,client}),call,true);
}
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


/** How many of a page's call IDs are already stored. Null when the D1 handle cannot answer. */
async function storedOverlap(db,workspace,calls){
 if(!calls.length)return 0;
 const statement=db.prepare(
  `SELECT COUNT(*) AS n FROM sagi_call_logs WHERE workspace_label=? AND sagi_call_id IN (${calls.map(()=>'?').join(',')})`
 ).bind(workspace,...calls.map(c=>c.callId));
 if(typeof statement.first!=='function')return null;
 const row=await statement.first();
 return Number.isFinite(Number(row?.n))?Number(row.n):null;
}

/**
 * Refresh a single configured SAGI workspace.
 *
 * Recent refresh: once the history walk has started, every run reads the
 * newest pages and keeps paging back until a page contains a call that is
 * already stored (up to maxRecentPages), so busy hours with more than
 * recentPages*pageSize new calls are not skipped. Newest-first ordering means
 * calls arriving mid-run only shift rows (harmless duplicates), so a growing
 * provider total is tolerated here.
 *
 * History walk: then advances an independent deeper-history page cursor, but
 * never requests offsets at or past SAGI_PROVIDER_MAX_OFFSET, which the
 * provider rejects. Once the cursor reaches that limit the run records success.
 *
 * No external caller controls URLs. No unverified workspace is assigned a client.
 */
export async function syncSagiWorkspace(env,{
 workspace, client=null, apiKey, fetchPage=fetchSagiCallPage,
 maxPages=PAGES_PER_RUN, pageSize=PAGE_SIZE, recentPages=2, maxRecentPages=6
}={}){
 if(!workspace||typeof workspace!=='string'||workspace.length>100)
  fail('SAGI_WORKSPACE_INVALID');
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 if(!Number.isSafeInteger(maxPages)||maxPages<1||maxPages>5||
    !Number.isSafeInteger(pageSize)||pageSize<1||pageSize>50||
    !Number.isSafeInteger(recentPages)||recentPages<0||recentPages>=maxPages||
    !Number.isSafeInteger(maxRecentPages)||maxRecentPages<recentPages||maxRecentPages>10)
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
 let pagesProcessed=0,seenWorkspaceId=null,refreshGap=false;
 const withFields=sagiCallFieldsEnabled(env),since=sagiHistorySince(env);
 // With a cutoff, a history walk that reaches older calls is finished: park the
 // cursor past the provider offset limit so later runs only refresh recent pages.
 const historyDoneCursor=Math.floor(SAGI_PROVIDER_MAX_OFFSET/pageSize)+1;
 const reachedSince=calls=>since!==null&&calls.some(c=>c.callDate<since);
 const store=async calls=>{
  const rows=calls.filter(call=>since===null||call.callDate>=since)
   .map(call=>({r:normalize(call,{zone,workspace,client}),call}));
  // The batch either commits the page or throws; never advance a failed page.
  if(rows.length)await db.batch(rows.map(({r,call})=>
   bindRow(db.prepare(withFields?UPSERT_WITH_FIELDS:UPSERT),r,call,withFields)));
  return rows.length;
 };
 const sameWorkspace=calls=>{
  for(const call of calls){
   if(seenWorkspaceId!==null&&call.workspaceId!==seenWorkspaceId)fail('SAGI_MIXED_WORKSPACE_IDS');
   seenWorkspaceId=call.workspaceId;
  }
 };
 // If an earlier run progressed into history, refresh the top pages first;
 // they never consume the historical checkpoint.
 const refreshing=recentPages>0&&cursor>recentPages;
 const refreshed=refreshing?recentPages:0;
 const candidates=Array.from({length:maxPages-refreshed},(_,i)=>cursor+i)
  .filter(p=>(p-1)*pageSize<SAGI_PROVIDER_MAX_OFFSET);
 let reportedTotal=null;
 try{
  if(refreshing){
   let lastTotal=null;
   for(let pageNumber=1;pageNumber<=maxRecentPages;pageNumber++){
    const response=await fetchPage({apiKey,page:pageNumber,pageSize});
    verifyPage(response,pageNumber);
    if(response.perPage!==pageSize)fail('SAGI_PAGINATION_CHANGED');
    if(lastTotal!==null&&response.total<lastTotal)fail('SAGI_PAGINATION_CHANGED');
    lastTotal=response.total;
    const expected=Math.min(pageSize,Math.max(0,response.total-(pageNumber-1)*pageSize));
    if(response.calls.length!==expected)fail('SAGI_INCOMPLETE_PAGE');
    sameWorkspace(response.calls);
    const overlap=pageNumber>=recentPages?await storedOverlap(db,workspace,response.calls):0;
    count+=await store(response.calls);
    pagesProcessed++;
    if(response.calls.length<pageSize)break;
    if(pageNumber>=recentPages&&(overlap===null||overlap>0))break;
    if(pageNumber===maxRecentPages)refreshGap=true;
   }
  }
  if(!candidates.length){
   // History walk has reached the provider's offset limit; recent refresh is the whole job.
   await writeState(db,workspace,String(cursor),'success',count,nowIso());
   return {status:'success',workspace,pages:pagesProcessed,processed:count,historyCapped:true,refreshGap};
  }
  for(const pageNumber of candidates){
   const response=await fetchPage({apiKey,page:pageNumber,pageSize});
   verifyPage(response,pageNumber);
   if(response.perPage!==pageSize)fail('SAGI_PAGINATION_CHANGED');
   if(reportedTotal===null)reportedTotal=response.total;
   // Source pages can shift as calls arrive; do not silently accept page gaps.
   if(response.total!==reportedTotal)fail('SAGI_PAGINATION_CHANGED');
   const expected=Math.min(pageSize,Math.max(0,response.total-(pageNumber-1)*pageSize));
   if(response.calls.length!==expected)fail('SAGI_INCOMPLETE_PAGE');
   sameWorkspace(response.calls);
   const stored=await store(response.calls);
   pagesProcessed++;
   count+=stored;
   const finished=(pageNumber+1)*pageSize>=response.total+pageSize;
   // A top-page refresh is not evidence that the historical walk completed.
   if(pageNumber>=cursor){
    cursor=pageNumber+1;
    if(pageNumber*pageSize>=response.total){
     await writeState(db,workspace,'1','success',count,nowIso());
     return {status:'success',workspace,pages:pagesProcessed,processed:count};
    }
    if(reachedSince(response.calls)){
     await writeState(db,workspace,String(historyDoneCursor),'success',count,nowIso());
     return {status:'success',workspace,pages:pagesProcessed,processed:count,historyCapped:true,refreshGap};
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
