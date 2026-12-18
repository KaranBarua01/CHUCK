/**
 * Resumable, newest-first historical SAGI backfill with a 15-page x 500-record cap
 * per workspace. Never read or store raw prospect contact data.
 *
 * A separate D1 state keeps backfill page-size/checkpoint independent from the
 * established hourly sagi_sync_state. Requests are bounded to one provider page
 * per workspace per hourly run. Failed 500/250/100 pages can downshift.
 * On downshift restart at page 1 so changed offsets never skip calls.
 */
import {SAGI_WORKSPACES,loadAvailableSagiWorkspaceKeys} from './workspaceConfig.js';
import {fetchSagiCallPage} from './callsClient.js';
import {upsertSagiBackfillPage,sagiCallFieldsEnabled,sagiHistorySince,SAGI_BACKFILL_SINCE_REACHED} from './ingest.js';

export const SAGI_BACKFILL_PAGE_LIMIT=15;
export const SAGI_BACKFILL_DEFAULT_PAGE_SIZE=500;
const SIZES=Object.freeze([500,250,100,50]);
const fail=code=>{throw Error(code)};
const now=()=>new Date().toISOString();
const safeError=e=>{
 const code=e instanceof Error?e.message:'';
 return /^SAGI_(?:[A-Z_]+|HTTP_[0-9]{3})$/.test(code)?code:'SAGI_BACKFILL_ERROR';
};
export const SAGI_BACKFILL_STATE_SCHEMA=[
 "CREATE TABLE IF NOT EXISTS sagi_backfill_state (",
 "workspace_label TEXT PRIMARY KEY NOT NULL,",
 "phase TEXT NOT NULL DEFAULT 'pending' CHECK(phase IN ('pending','running','complete','capped','error','rate_limited')),",
 "page_size INTEGER NOT NULL DEFAULT 500 CHECK(page_size IN (500,250,100,50)),",
 "next_page INTEGER NOT NULL DEFAULT 1 CHECK(next_page>=1),",
 "source_total INTEGER,",
 "rows_fetched INTEGER NOT NULL DEFAULT 0,",
 "provider_workspace_id TEXT,",
 "oldest_call_date TEXT,",
 "last_attempt_at_utc TEXT,",
 "completed_at_utc TEXT,",
 "last_error_code TEXT,",
 "updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP",
 ") WITHOUT ROWID"
].join(' ');
const completePhases=new Set(['complete','capped']);
const backfillIsComplete=state=>completePhases.has(state?.phase);
const fallbackSize=size=>{
 const next=SIZES.indexOf(size)+1;
 return next<SIZES.length?SIZES[next]:null;
};
function validateBackfillPage(result,pageNumber,pageSize,prior){
 if(!result||result.page!==pageNumber||result.perPage!==pageSize||
 !Number.isSafeInteger(result.total)||result.total<0||!Array.isArray(result.calls)||
 (result.invalidRecords??0)!==0)fail('SAGI_BACKFILL_BAD_PAGE');
 const expected=Math.min(pageSize,Math.max(0,result.total-(pageNumber-1)*pageSize));
 if(result.calls.length!==expected)fail('SAGI_BACKFILL_INCOMPLETE_PAGE');
 const ids=new Set(),workspaces=new Set();
 // Order is checked within the page only. Calls placed between hourly runs push
 // older rows down, so a page may start with already-stored rows dated after the
 // previous checkpoint; re-reading them is harmless (idempotent upsert, no gap).
 let previousDay=null,oldestDate=null;
 for(const call of result.calls){
  if(!call?.callId||!call?.workspaceId||!/^\d{4}-\d{2}-\d{2}$/.test(call.callDate)||
    ids.has(call.callId))fail('SAGI_BACKFILL_BAD_CALL');
  if(previousDay!==null&&call.callDate>previousDay)fail('SAGI_SORT_NOT_HONORED');
  oldestDate=call.callDate;
  previousDay=call.callDate;
  ids.add(call.callId);workspaces.add(call.workspaceId);
 }
 if(workspaces.size>1||
   (workspaces.size===1&&prior?.provider_workspace_id&&
    !workspaces.has(prior.provider_workspace_id)))
  fail('SAGI_BACKFILL_WORKSPACE_MISMATCH');
 return {oldestDate,workspaceId:result.calls[0]?.workspaceId||prior?.provider_workspace_id||null};
}
export async function backfillOneWorkspace(env,{
 workspace,apiKey,client=null,fetchPage=fetchSagiCallPage
}={}){
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 if(!SAGI_WORKSPACES.some(w=>w.label===workspace))fail('SAGI_WORKSPACE_INVALID');
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 await db.prepare('INSERT OR IGNORE INTO sagi_backfill_state (workspace_label) VALUES (?)')
  .bind(workspace).run();
 let state=await db.prepare('SELECT * FROM sagi_backfill_state WHERE workspace_label=?')
  .bind(workspace).first();
 if(backfillIsComplete(state))return {workspace,status:state.phase};
 const lock=await db.prepare(
  "UPDATE sagi_backfill_state SET phase='running',last_attempt_at_utc=CURRENT_TIMESTAMP,updated_at_utc=CURRENT_TIMESTAMP "+
  "WHERE workspace_label=? AND (phase!='running' OR last_attempt_at_utc IS NULL OR datetime(last_attempt_at_utc)<datetime('now','-20 minutes'))"
 ).bind(workspace).run();
 if(lock?.meta?.changes===0)return {workspace,status:'locked'};
 // Migrate any unfinished run created by the previous 999-per-page release.
 // Page numbers change meaning when page_size changes, so restart the walk
 // at page 1. Existing rows remain untouched, protected by the composite PK.
 if(Number(state?.page_size)===999){
  await db.prepare(
   "UPDATE sagi_backfill_state SET page_size=500,next_page=1,rows_fetched=0,"+
   "oldest_call_date=NULL,source_total=NULL,"+
   "last_error_code='SAGI_PAGE_SIZE_RECONFIGURED',updated_at_utc=CURRENT_TIMESTAMP "+
   "WHERE workspace_label=?"
  ).bind(workspace).run();
  state={...state,page_size:500,next_page:1,rows_fetched:0,
   oldest_call_date:null,source_total:null};
 }
 const size=Number(state?.page_size??SAGI_BACKFILL_DEFAULT_PAGE_SIZE);
 const page=Number(state?.next_page??1);
 if(!SIZES.includes(size)||!Number.isSafeInteger(page)||page<1||page>100000)
  fail('SAGI_BACKFILL_CURSOR_INVALID');
 // Enforce the 15-request cap even for a legacy checkpoint that was already
 // past it, without requesting page 16 or higher.
 if(page>SAGI_BACKFILL_PAGE_LIMIT){
  await db.prepare(
   "UPDATE sagi_backfill_state SET phase='capped',"+
   "completed_at_utc=COALESCE(completed_at_utc,CURRENT_TIMESTAMP),"+
   "last_error_code=NULL,updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
  ).bind(workspace).run();
  return {workspace,status:'capped',pageSize:size};
 }
 const since=sagiHistorySince(env);
 if(since!==null&&state?.oldest_call_date&&state.oldest_call_date<since){
  await db.prepare(
   "UPDATE sagi_backfill_state SET phase='complete',"+
   "completed_at_utc=COALESCE(completed_at_utc,CURRENT_TIMESTAMP),"+
   "last_error_code=?,updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
  ).bind(SAGI_BACKFILL_SINCE_REACHED,workspace).run();
  return {workspace,status:'complete',code:SAGI_BACKFILL_SINCE_REACHED};
 }
 try{
  const result=await fetchPage({apiKey,page,pageSize:size,sortBy:'call_date',
   sortOrder:'desc',maxResponseBytes:2097152,timeoutMs:20000});
  const checks=validateBackfillPage(result,page,size,state);
  const kept=since===null?result.calls:result.calls.filter(c=>c.callDate>=since);
  const count=await upsertSagiBackfillPage(db,{workspace,client,calls:kept,
   withFields:sagiCallFieldsEnabled(env)});
  const fetched=Number(state?.rows_fetched||0)+count;
  const exhausted=page*size>=result.total;
  const sinceReached=kept.length<result.calls.length;
  // Cap means 15 provider pages, even when a fallback uses 250/100/50.
  const reachedCap=page>=SAGI_BACKFILL_PAGE_LIMIT;
  const phase=exhausted||sinceReached?'complete':reachedCap?'capped':'pending';
  const finish=completePhases.has(phase)?now():null;
  await db.prepare(
   "UPDATE sagi_backfill_state SET phase=?,page_size=?,next_page=?,source_total=?,"+
   "rows_fetched=?,provider_workspace_id=COALESCE(?,provider_workspace_id),"+
   "oldest_call_date=COALESCE(?,oldest_call_date),completed_at_utc=?,"+
   "last_error_code=?,updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
  ).bind(phase,size,page+1,result.total,fetched,checks.workspaceId,checks.oldestDate,finish,
   sinceReached&&!exhausted?SAGI_BACKFILL_SINCE_REACHED:null,workspace).run();
  return {workspace,status:phase,page,pageSize:size,seen:count,
   sourceTotal:result.total,processed:fetched};
 }catch(e){
  const code=safeError(e);
  const newSize=['SAGI_RESPONSE_TOO_LARGE','SAGI_HTTP_500','SAGI_HTTP_413'].includes(code)
   ?fallbackSize(size):null;
  if(newSize){
   await db.prepare(
    "UPDATE sagi_backfill_state SET phase='pending',page_size=?,next_page=1,"+
    "oldest_call_date=NULL,last_error_code='SAGI_PAGE_SIZE_FALLBACK',"+
    "updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
   ).bind(newSize,workspace).run();
   return {workspace,status:'resized',pageSize:newSize};
  }
  await db.prepare(
   "UPDATE sagi_backfill_state SET phase=?,last_error_code=?,updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
  ).bind(code==='SAGI_HTTP_429'?'rate_limited':'error',code,workspace).run();
  return {workspace,status:code==='SAGI_HTTP_429'?'rate_limited':'error',code};
 }
}
/**
 * One bounded backfill page per workspace per scheduled run, max 2 concurrent.
 * Each completed/capped workspace resumes its existing hourly refresh
 * while the remaining workspaces continue their historical backfills.
 */
export async function runSagiBackfillBatch(env,{
 fetchPage=fetchSagiCallPage,concurrency=2
}={}){
 if(String(env?.SAGI_BACKFILL_ENABLED||'')!=='true')return {status:'disabled'};
 if(!Number.isInteger(concurrency)||concurrency<1||concurrency>3)
  fail('SAGI_INVALID_CONCURRENCY');
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 const {keys}=loadAvailableSagiWorkspaceKeys(env);
 await db.prepare(SAGI_BACKFILL_STATE_SCHEMA).run();
 const rows=SAGI_WORKSPACES.filter(w=>!keys.has(w.label))
  .map(w=>({workspace:w.label,status:'skipped_missing_key'}));
 const runnable=SAGI_WORKSPACES.filter(w=>keys.has(w.label));
 let rateLimited=false;
 for(let i=0;i<runnable.length;i+=concurrency){
  const targets=runnable.slice(i,i+concurrency);
  const results=await Promise.all(targets.map(w=>backfillOneWorkspace(env,{
   workspace:w.label,apiKey:keys.get(w.label),
   client:w.label==='SAGI_Bremer'?'Bremer':null,fetchPage
  }).catch(e=>({workspace:w.label,status:'error',code:safeError(e)}))));
  rows.push(...results);
  if(results.some(x=>x.status==='rate_limited')){rateLimited=true;break;}
 }
 // Rows keyed 'fields-v1:...' belong to the SAGI-003 field backfill, not this walk.
 const counts=await db.prepare("SELECT phase,COUNT(*) AS n FROM sagi_backfill_state WHERE instr(workspace_label,':')=0 GROUP BY phase").all();
 const statuses=new Map((counts?.results||[]).map(x=>[x.phase,Number(x.n)||0]));
 const completed=(statuses.get('complete')||0)+(statuses.get('capped')||0);
 return {
  schema:'SAGI_BACKFILL/v1',
  status:completed===SAGI_WORKSPACES.length?'ready_for_incremental':
   rateLimited?'backfill_rate_limited':'backfilling',
  totalWorkspaces:SAGI_WORKSPACES.length,completed,fullyExhausted:statuses.get('complete')||0,
  capped:statuses.get('capped')||0,
  attempted:rows.length,failed:rows.filter(x=>x.status==='error').length,
  readyWorkspaceLabels:rows.filter(x=>completePhases.has(x.status)).map(x=>x.workspace),
  rateLimited,results:rows
 };
}
