/**
 * SAGI-003 provider-field backfill. Prepared for the owner; it does nothing
 * unless SAGI_FIELDS_BACKFILL_ENABLED=true, and it writes only in 'write' mode.
 *
 * Per configured workspace, with that workspace's own key, it re-reads
 * calls/list pages and:
 *  - inserts calls missing from D1 (with the provider fields);
 *  - on stored calls, fills provider fields that are still NULL;
 *  - never changes workspace_label, sagi_call_id or any stored value.
 *
 * workspace_label is always the configured label, never a provider value. A
 * page whose provider workspace ID differs from the one first recorded for that
 * label stops the walk (protects against a key mapped to the wrong workspace).
 *
 * The provider appears to reject offsets at or beyond 10,000 (hourly sync fails
 * at page 201 x 50; two workspaces hold exactly 10,000 rows). calls/list has no
 * documented cursor or date filter, so each pass stops before that offset.
 * The optional ascending pass reaches the oldest positions only after the
 * probe shows ascending sort is honoured.
 *
 * Progress lives in sagi_backfill_state under 'fields-v1:<pass>:<label>'.
 * Reports contain counts, booleans and labels only, never call values or keys.
 */
import {SAGI_WORKSPACES,loadAvailableSagiWorkspaceKeys} from './workspaceConfig.js';
import {fetchSagiCallPage,SAGI_PROVIDER_MAX_OFFSET} from './callsClient.js';
import {fillOnlyStatement,providerFieldValues,sagiCallFieldsEnabled} from './ingest.js';
import {SAGI_CALL_PROVIDER_FIELD_NAMES} from './storage/schema.js';

export {SAGI_PROVIDER_MAX_OFFSET};
export const SAGI_FIELDS_PAGE_SIZE=500;
export const SAGI_FIELDS_KEY_PREFIX='fields-v1:';
export const SAGI_FIELDS_MODES=Object.freeze(['dry-run','probe','page-probe','write']);
const intVar=(value,fallback,min,max)=>{
 const n=Number(value);
 return value!==undefined&&value!==''&&Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
};
/** Tick budget from vars; invalid or missing values keep the conservative defaults. */
export function fieldsBackfillTuning(env){
 return {
  maxWorkspaces:intVar(env?.SAGI_FIELDS_BACKFILL_WORKSPACES_PER_TICK,2,1,6),
  pagesPerWorkspace:intVar(env?.SAGI_FIELDS_BACKFILL_PAGES_PER_WORKSPACE,1,1,5),
  minDelayMs:intVar(env?.SAGI_FIELDS_BACKFILL_DELAY_MS,1500,250,10000),
  maxOffset:intVar(env?.SAGI_FIELDS_BACKFILL_MAX_OFFSET,SAGI_PROVIDER_MAX_OFFSET,1000,200000),
  budgetMs:intVar(env?.SAGI_FIELDS_BACKFILL_TICK_BUDGET_MS,90000,10000,100000),
  since:sinceVar(env?.SAGI_FIELDS_BACKFILL_SINCE)
 };
}
export const SAGI_FIELDS_SINCE_REACHED='SAGI_FIELDS_SINCE_REACHED';
function sinceVar(value){
 const text=String(value??'').trim();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(text))return null;
 const parsed=Date.parse(text+'T00:00:00Z');
 return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===text?text:null;
}
/**
 * Whether a pass is finished for the current cutoff. A pass stopped by the
 * cutoff keeps its page; lowering or removing SAGI_FIELDS_BACKFILL_SINCE
 * makes it resumable from there.
 */
export function fieldsPassDone(state,since=null){
 if(!state)return false;
 if(state.phase==='capped')return true;
 if(state.phase!=='complete')return false;
 if(state.last_error_code!==SAGI_FIELDS_SINCE_REACHED)return true;
 return Boolean(since&&state.oldest_call_date&&state.oldest_call_date<since);
}
const SIZES=Object.freeze([500,250,100,50]);
const PASSES=Object.freeze(['desc','asc']);
const COOLDOWN_MS=Object.freeze({error:10*60*1000,rate_limited:30*60*1000,running:20*60*1000});
const ID_CHUNK=90;
const fail=code=>{throw Error(code)};
const safeError=e=>{
 const code=e instanceof Error?e.message:'';
 return /^SAGI_(?:[A-Z_]+|HTTP_[0-9]{3})$/.test(code)?code:'SAGI_FIELDS_BACKFILL_ERROR';
};
const sleepFor=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const toEpoch=stamp=>{
 if(!stamp||typeof stamp!=='string')return 0;
 const parsed=Date.parse(stamp.includes('T')?stamp:stamp.replace(' ','T')+'Z');
 return Number.isFinite(parsed)?parsed:0;
};
export const fieldsStateKey=(pass,label)=>{
 if(!PASSES.includes(pass)||!SAGI_WORKSPACES.some(w=>w.label===label))fail('SAGI_FIELDS_KEY_INVALID');
 return SAGI_FIELDS_KEY_PREFIX+pass+':'+label;
};
export const maxPagesFor=(size,maxOffset=SAGI_PROVIDER_MAX_OFFSET)=>Math.floor(maxOffset/size);

export async function sagiCallFieldColumnsPresent(db){
 const result=await db.prepare("SELECT name FROM pragma_table_info('sagi_call_logs')").all();
 const names=new Set((result?.results||[]).map(r=>r.name));
 return SAGI_CALL_PROVIDER_FIELD_NAMES.every(name=>names.has(name));
}

function validatePage(result,{page,size,pass,priorWorkspaceId}){
 if(!result||result.page!==page||result.perPage!==size||
    !Number.isSafeInteger(result.total)||result.total<0||!Array.isArray(result.calls)||
    (result.invalidRecords??0)!==0)fail('SAGI_FIELDS_BAD_PAGE');
 const expected=Math.min(size,Math.max(0,result.total-(page-1)*size));
 if(result.calls.length!==expected)fail('SAGI_FIELDS_INCOMPLETE_PAGE');
 const ids=new Set(),workspaceIds=new Set();
 let previous=null;
 for(const call of result.calls){
  if(!call?.callId||!call?.workspaceId||ids.has(call.callId))fail('SAGI_FIELDS_BAD_CALL');
  const stamp=call.callDate+'T'+call.callTime;
  if(previous!==null&&(pass==='desc'?stamp>previous:stamp<previous))fail('SAGI_SORT_NOT_HONORED');
  previous=stamp;ids.add(call.callId);workspaceIds.add(call.workspaceId);
 }
 if(workspaceIds.size>1)fail('SAGI_MIXED_WORKSPACE_IDS');
 const workspaceId=result.calls[0]?.workspaceId||null;
 if(workspaceId&&priorWorkspaceId&&workspaceId!==priorWorkspaceId)fail('SAGI_FIELDS_WORKSPACE_MISMATCH');
 const edge=result.calls.length?result.calls[result.calls.length-1].callDate:null;
 return {workspaceId,edge};
}

/** Per page: how many calls are new, would gain provider fields, or are already filled. */
async function classifyPage(db,{workspace,calls,columnsPresent}){
 const existing=new Map();
 for(let i=0;i<calls.length;i+=ID_CHUNK){
  const ids=calls.slice(i,i+ID_CHUNK).map(c=>c.callId);
  const flags=columnsPresent?SAGI_CALL_PROVIDER_FIELD_NAMES.map((c,j)=>`(${c} IS NULL) AS n${j}`).join(','):'1 AS all_null';
  const rows=await db.prepare(
   `SELECT sagi_call_id,${flags} FROM sagi_call_logs WHERE workspace_label=? AND sagi_call_id IN (${ids.map(()=>'?').join(',')})`
  ).bind(workspace,...ids).all();
  for(const row of rows?.results||[])existing.set(String(row.sagi_call_id),row);
 }
 let inserts=0,fills=0,unchanged=0;
 for(const call of calls){
  const row=existing.get(call.callId);
  if(!row){inserts++;continue;}
  const incoming=providerFieldValues(call);
  const gains=incoming.some((value,j)=>value!==null&&(columnsPresent?Number(row['n'+j])===1:true));
  if(gains)fills++;else unchanged++;
 }
 return {inserts,fills,unchanged};
}

export async function fieldBackfillOneWorkspace(env,{
 workspace,apiKey,pass='desc',dryRun=true,pages=1,columnsPresent=false,
 fetchPage=fetchSagiCallPage,sleep=sleepFor,minDelayMs=1500,nowMs=Date.now(),
 maxOffset=SAGI_PROVIDER_MAX_OFFSET,deadlineMs=Infinity,clock=Date.now,since=null
}={}){
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 const key=fieldsStateKey(pass,workspace);
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 if(!Number.isInteger(pages)||pages<1||pages>5)fail('SAGI_FIELDS_INVALID_LIMIT');
 if(!dryRun&&!columnsPresent)fail('SAGI_FIELDS_COLUMNS_MISSING');
 let state=await db.prepare('SELECT workspace_label,phase,page_size,next_page,source_total,rows_fetched,provider_workspace_id,oldest_call_date,last_attempt_at_utc,last_error_code FROM sagi_backfill_state WHERE workspace_label=?')
  .bind(key).first();
 if(fieldsPassDone(state,since))return {workspace,pass,status:state.last_error_code===SAGI_FIELDS_SINCE_REACHED?'since_reached':state.phase};
 if(state&&COOLDOWN_MS[state.phase]&&nowMs-toEpoch(state.last_attempt_at_utc)<COOLDOWN_MS[state.phase])
  return {workspace,pass,status:'cooldown'};
 if(!dryRun){
  await db.prepare('INSERT OR IGNORE INTO sagi_backfill_state (workspace_label,page_size) VALUES (?,?)')
   .bind(key,SAGI_FIELDS_PAGE_SIZE).run();
  const lease=await db.prepare(
   "UPDATE sagi_backfill_state SET phase='running',last_attempt_at_utc=CURRENT_TIMESTAMP,updated_at_utc=CURRENT_TIMESTAMP "+
   "WHERE workspace_label=? AND (phase NOT IN ('complete','capped') OR (phase='complete' AND last_error_code='SAGI_FIELDS_SINCE_REACHED')) AND (phase!='running' OR last_attempt_at_utc IS NULL OR datetime(last_attempt_at_utc)<datetime('now','-20 minutes'))"
  ).bind(key).run();
  if(lease?.meta?.changes===0)return {workspace,pass,status:'locked'};
 }
 let size=Number(state?.page_size||SAGI_FIELDS_PAGE_SIZE);
 let page=Number(state?.next_page||1);
 if(!SIZES.includes(size)||!Number.isSafeInteger(page)||page<1)fail('SAGI_FIELDS_CURSOR_INVALID');
 let workspaceId=state?.provider_workspace_id||null,edge=state?.oldest_call_date||null;
 let fetched=Number(state?.rows_fetched||0),total=state?.source_total??null;
 const report={workspace,pass,mode:dryRun?'dry-run':'write',pages:0,inserts:0,fills:0,unchanged:0,sourceTotal:null,status:'pending'};
 const save=async(phase,code=null,finished=false)=>{
  if(dryRun)return;
  await db.prepare(
   "UPDATE sagi_backfill_state SET phase=?,page_size=?,next_page=?,source_total=?,rows_fetched=?,"+
   "provider_workspace_id=COALESCE(provider_workspace_id,?),oldest_call_date=?,last_error_code=?,"+
   "completed_at_utc=CASE WHEN ? THEN COALESCE(completed_at_utc,CURRENT_TIMESTAMP) ELSE completed_at_utc END,"+
   "updated_at_utc=CURRENT_TIMESTAMP WHERE workspace_label=?"
  ).bind(phase,size,page,total,fetched,workspaceId,edge,code,finished?1:0,key).run();
 };
 try{
  for(let n=0;n<pages;n++){
   if(page>maxPagesFor(size,maxOffset)){
    report.status='capped';await save('capped','SAGI_PROVIDER_OFFSET_CAP',true);return report;
   }
   if(n>0&&clock()+minDelayMs>=deadlineMs){
    // Tick budget spent: release the lease with progress saved; the next tick resumes here.
    await save('pending');return report;
   }
   if(n>0)await sleep(minDelayMs);
   const result=await fetchPage({apiKey,page,pageSize:size,sortBy:'call_date',sortOrder:pass,
    maxResponseBytes:2097152,timeoutMs:20000});
   const checks=validatePage(result,{page,size,pass,priorWorkspaceId:workspaceId});
   workspaceId=workspaceId||checks.workspaceId;edge=checks.edge||edge;total=result.total;
   report.sourceTotal=result.total;
   const crossing=Boolean(since&&checks.edge&&checks.edge<since);
   const calls=since?result.calls.filter(c=>c.callDate>=since):result.calls;
   const counts=await classifyPage(db,{workspace,calls,columnsPresent});
   report.inserts+=counts.inserts;report.fills+=counts.fills;report.unchanged+=counts.unchanged;
   if(!dryRun&&calls.length){
    for(let i=0;i<calls.length;i+=50){
     await db.batch(calls.slice(i,i+50).map(call=>fillOnlyStatement(db,{
      workspace,client:workspace==='SAGI_Bremer'?'Bremer':null,call})));
    }
   }
   report.pages++;fetched+=calls.length;
   if(crossing){
    // Newest-first: every later page is older than the cutoff. Only calls on or after the
    // cutoff are written, and the checkpoint stays on this page so a lower cutoff re-reads it.
    report.status='since_reached';await save('complete',SAGI_FIELDS_SINCE_REACHED,true);return report;
   }
   page++;
   if((page-1)*size>=result.total){report.status='complete';await save('complete',null,true);return report;}
   if(page>maxPagesFor(size,maxOffset)){report.status='capped';await save('capped','SAGI_PROVIDER_OFFSET_CAP',true);return report;}
   await save('pending');
  }
  return report;
 }catch(e){
  const code=safeError(e);
  if(['SAGI_RESPONSE_TOO_LARGE','SAGI_HTTP_413'].includes(code)&&SIZES.indexOf(size)<SIZES.length-1){
   // A smaller page changes offsets, so restart at page 1; the writes are idempotent.
   size=SIZES[SIZES.indexOf(size)+1];page=1;
   await save('pending','SAGI_PAGE_SIZE_FALLBACK');
   return {...report,status:'resized',pageSize:size};
  }
  const phase=code==='SAGI_HTTP_429'?'rate_limited':'error';
  await save(phase,code);
  return {...report,status:phase,code};
 }
}

/**
 * Read-only capability probe: three tiny requests per workspace (5 calls each),
 * reporting only booleans and totals. Nothing is written.
 */
export async function probeSagiPaging(env,{workspace,apiKey,fetchPage=fetchSagiCallPage,sleep=sleepFor,minDelayMs=1500,nowMs=Date.now()}={}){
 if(!SAGI_WORKSPACES.some(w=>w.label===workspace))fail('SAGI_WORKSPACE_INVALID');
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 const stamps=calls=>calls.map(c=>c.callDate+'T'+c.callTime);
 const sorted=(list,dir)=>list.every((s,i)=>i===0||(dir==='asc'?s>=list[i-1]:s<=list[i-1]));
 const out={workspace,sourceTotal:null,descHonored:null,ascHonored:null,dateWindowHonored:null,
  reachableDesc:null,reachableWithAsc:null,unreachableEstimate:null};
 const desc=await fetchPage({apiKey,page:1,pageSize:5,sortBy:'call_date',sortOrder:'desc'});
 out.sourceTotal=desc.total;out.descHonored=sorted(stamps(desc.calls),'desc');
 await sleep(minDelayMs);
 try{
  const asc=await fetchPage({apiKey,page:1,pageSize:5,sortBy:'call_date',sortOrder:'asc'});
  const s=stamps(asc.calls);
  out.ascHonored=asc.total===desc.total&&sorted(s,'asc')&&(!s.length||!desc.calls.length||s[0]<=stamps(desc.calls).at(-1));
 }catch{out.ascHonored=false}
 await sleep(minDelayMs);
 try{
  const day=new Date(nowMs-60*86400000).toISOString().slice(0,10);
  const windowed=await fetchPage({apiKey,page:1,pageSize:5,
   dateWindow:{from:day+'T00:00:00Z',to:day+'T23:59:59Z'}});
  out.dateWindowHonored=windowed.total<desc.total&&windowed.calls.every(c=>c.callDate===day);
 }catch{out.dateWindowHonored=false}
 out.reachableDesc=Math.min(desc.total,SAGI_PROVIDER_MAX_OFFSET);
 out.reachableWithAsc=Math.min(desc.total,SAGI_PROVIDER_MAX_OFFSET*(out.ascHonored?2:1));
 out.unreachableEstimate=out.dateWindowHonored?0:Math.max(0,desc.total-out.reachableWithAsc);
 return out;
}

/**
 * Read-only page-size and offset probe for one workspace: does a 999 page
 * return 999 rows, and is the provider ceiling counted in rows (offset 10,000)
 * or in pages? Reports counts, timings and status codes only; writes nothing.
 */
export async function probeSagiPageLimits(env,{workspace,apiKey,fetchPage=fetchSagiCallPage,sleep=sleepFor,minDelayMs=1500,clock=Date.now}={}){
 if(!SAGI_WORKSPACES.some(w=>w.label===workspace))fail('SAGI_WORKSPACE_INVALID');
 if(typeof apiKey!=='string'||apiKey.trim().length<12)fail('SAGI_CREDENTIAL_UNAVAILABLE');
 const attempts=[
  {name:'size999_page1',page:1,pageSize:999},
  {name:'size500_page1',page:1,pageSize:500},
  {name:'size500_page21_offset10000',page:21,pageSize:500},
  {name:'size999_page11_offset9990',page:11,pageSize:999},
  {name:'size500_page41_offset20000',page:41,pageSize:500}
 ];
 const out={workspace,results:[],rateLimited:false};
 for(const a of attempts){
  if(out.results.length)await sleep(minDelayMs);
  const started=clock();
  try{
   const r=await fetchPage({apiKey,page:a.page,pageSize:a.pageSize,sortBy:'call_date',sortOrder:'desc',
    maxResponseBytes:2097152,timeoutMs:25000});
   out.results.push({name:a.name,ok:true,returned:r.calls.length,perPage:r.perPage,total:r.total,
    oldestDate:r.calls.length?r.calls[r.calls.length-1].callDate:null,ms:clock()-started});
  }catch(e){
   const code=safeError(e);
   out.results.push({name:a.name,ok:false,code,ms:clock()-started});
   if(code==='SAGI_HTTP_429'){out.rateLimited=true;break;}
  }
 }
 return out;
}

/**
 * Scheduled entry point (runs on the existing every-two-minutes cron when enabled).
 * Bounded per tick: a few workspaces, one page each, sequential, with a delay.
 */
export async function runSagiFieldsBackfill(env,{
 fetchPage=fetchSagiCallPage,sleep=sleepFor,nowMs=Date.now(),clock=Date.now,...overrides
}={}){
 if(String(env?.SAGI_FIELDS_BACKFILL_ENABLED||'')!=='true')return {status:'disabled'};
 const {maxWorkspaces,pagesPerWorkspace,minDelayMs,maxOffset,budgetMs,since}={...fieldsBackfillTuning(env),...overrides};
 const deadlineMs=clock()+budgetMs;
 const mode=String(env?.SAGI_FIELDS_BACKFILL_MODE||'dry-run');
 if(!SAGI_FIELDS_MODES.includes(mode))return {status:'blocked',reason:'SAGI_FIELDS_MODE_INVALID'};
 if(!Number.isInteger(maxWorkspaces)||maxWorkspaces<1||maxWorkspaces>6||
    !Number.isInteger(pagesPerWorkspace)||pagesPerWorkspace<1||pagesPerWorkspace>5)
  fail('SAGI_FIELDS_INVALID_LIMIT');
 const db=env?.CHUCK_DATA_DB;
 if(!db?.prepare||!db?.batch)fail('SAGI_D1_UNAVAILABLE');
 const columnsPresent=await sagiCallFieldColumnsPresent(db);
 if(mode==='write'&&(!columnsPresent||!sagiCallFieldsEnabled(env)))
  return {status:'blocked',reason:columnsPresent?'SAGI_CALL_FIELDS_DISABLED':'SAGI_FIELDS_COLUMNS_MISSING'};
 const {keys}=loadAvailableSagiWorkspaceKeys(env);
 const report={schema:'SAGI_FIELDS_BACKFILL/v1',mode,since,columnsPresent,attempted:0,pages:0,
  inserts:0,fills:0,unchanged:0,complete:0,capped:0,failed:0,rateLimited:false,
  skippedMissingKey:SAGI_WORKSPACES.filter(w=>!keys.has(w.label)).map(w=>w.label),results:[]};
 const usable=SAGI_WORKSPACES.filter(w=>keys.has(w.label));
 if(mode==='page-probe'){
  const label=String(env?.SAGI_FIELDS_PROBE_WORKSPACE||'');
  const target=usable.find(w=>w.label===label)||usable[0];
  if(!target)return {...report,status:'blocked',reason:'SAGI_FIELDS_NO_USABLE_WORKSPACE'};
  report.attempted=1;
  try{
   const r=await probeSagiPageLimits(env,{workspace:target.label,apiKey:keys.get(target.label),fetchPage,sleep,minDelayMs,clock});
   report.rateLimited=r.rateLimited;report.results.push(r);
  }catch(e){report.failed=1;report.results.push({workspace:target.label,status:'error',code:safeError(e)});}
  return {...report,status:report.rateLimited?'rate_limited':'page_probed'};
 }
 if(mode==='probe'){
  // No probe state is stored; rotate through workspaces by two-minute tick instead.
  const start=usable.length?Math.floor(nowMs/120000)%usable.length:0;
  const rotation=[...usable.slice(start),...usable.slice(0,start)];
  for(const w of rotation.slice(0,maxWorkspaces)){
   if(report.attempted)await sleep(minDelayMs);
   report.attempted++;
   try{report.results.push(await probeSagiPaging(env,{workspace:w.label,apiKey:keys.get(w.label),fetchPage,sleep,minDelayMs,nowMs}));}
   catch(e){const code=safeError(e);report.failed++;report.results.push({workspace:w.label,status:'error',code});
    if(code==='SAGI_HTTP_429'){report.rateLimited=true;break;}}
  }
  return {...report,status:report.rateLimited?'rate_limited':'probed'};
 }
 const passes=String(env?.SAGI_FIELDS_BACKFILL_ASC||'')==='true'?PASSES:['desc'];
 const stateRows=await db.prepare(
  "SELECT workspace_label,phase,last_attempt_at_utc,last_error_code,oldest_call_date FROM sagi_backfill_state WHERE workspace_label LIKE 'fields-v1:%'"
 ).all();
 const states=new Map((stateRows?.results||[]).map(r=>[r.workspace_label,r]));
 const queue=[];
 for(const pass of passes)for(const w of usable){
  const st=states.get(fieldsStateKey(pass,w.label));
  if(fieldsPassDone(st,since))continue;
  if(pass==='asc'&&states.get(fieldsStateKey('desc',w.label))?.phase!=='capped')continue;
  queue.push({pass,label:w.label,attempted:toEpoch(st?.last_attempt_at_utc)});
 }
 queue.sort((a,b)=>a.attempted-b.attempted);
 for(const target of queue.slice(0,maxWorkspaces)){
  if(report.attempted&&clock()+minDelayMs>=deadlineMs)break;
  if(report.attempted)await sleep(minDelayMs);
  report.attempted++;
  let r;
  try{
   r=await fieldBackfillOneWorkspace(env,{workspace:target.label,apiKey:keys.get(target.label),pass:target.pass,
    dryRun:mode!=='write',pages:pagesPerWorkspace,columnsPresent,fetchPage,sleep,minDelayMs,nowMs,
    maxOffset,deadlineMs,clock,since});
  }catch(e){r={workspace:target.label,pass:target.pass,status:'error',code:safeError(e)};}
  report.pages+=r.pages||0;report.inserts+=r.inserts||0;report.fills+=r.fills||0;report.unchanged+=r.unchanged||0;
  if(r.status==='complete'||r.status==='since_reached')report.complete++;
  if(r.status==='capped')report.capped++;
  if(r.status==='error'||r.status==='rate_limited')report.failed++;
  report.results.push({workspace:r.workspace,pass:r.pass,status:r.status,code:r.code||null,
   pages:r.pages||0,inserts:r.inserts||0,fills:r.fills||0,sourceTotal:r.sourceTotal??null});
  if(r.status==='rate_limited'){report.rateLimited=true;break;}
 }
 report.remaining=Math.max(0,queue.length-report.complete-report.capped);
 return {...report,status:report.rateLimited?'rate_limited':queue.length?'progress':'complete'};
}
