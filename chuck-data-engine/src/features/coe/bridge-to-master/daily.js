import {prepareBridgeMasterBatch,processBridgeMasterBatch,bridgePendingOnly} from './engine.js';
import {normalizeContactEmail} from '../data/contactIdentity.js';
import {createCoeDataJob,getCoeDataJob,reserveCoeWriteBudget,reserveCoeReadBudget,updateCoeDataJob} from '../data/jobStore.js';
import {sendCoeDataJobAuditDm} from '../data/auditDm.js';

// Cloudflare schedules are UTC. 22:30 UTC is 04:00 IST the following day.
export const BRIDGE_MASTER_DAILY_CRON='30 22 * * *';
const COMMAND='BRIDGE_TO_COE_MASTER';
const ACTOR='SYSTEM:BRIDGE_MASTER_DAILY';
const CURSOR='bridge_to_coe_master:daily_cursor';
const TARGET='bridge_to_coe_master:daily_target';
const MANUAL='bridge_to_coe_master';
const PHASE='bridge_to_coe_master:pending_phase';
const NA_CURSOR='bridge_to_coe_master:na_cursor';
const NA_TARGET='bridge_to_coe_master:na_target';
const NA_PAGE=1000;
const NA_TABLES={1:'Email_NA_DB',2:'Contact_NA_DB'};
const TERMINAL=new Set(['COMPLETED','FAILED','DEFERRED','CANCELLED']);
const enabled=env=>String(env?.BRIDGE_MASTER_DAILY_ENABLED||'')==='true';
export function bridgeDailyJobId(time){
  const t=Number(time);
  if(!Number.isFinite(t)||t<=0)throw Error('Invalid Bridge scheduled time');
  return '#COE_Bridge_Daily_'+new Date(t+330*60000).toISOString().slice(0,10);
}
function message(time){
  return {type:'BRIDGE_MASTER_DAILY',scheduledTime:Number(time),coeDataJobId:bridgeDailyJobId(time),metadata:{jobId:bridgeDailyJobId(time)}};
}
export async function scheduleBridgeMasterDaily(event,env){
  if(!enabled(env)||event?.cron!==BRIDGE_MASTER_DAILY_CRON)return {status:'disabled'};
  const next=message(event.scheduledTime);
  await env.COE_CLEANER_PIPELINE.send(next);
  return {status:'queued',jobId:next.metadata.jobId};
}
const state=(db,key)=>db.prepare('SELECT last_bridge_rowid FROM coe_bridge_master_sync_state WHERE state_key=?').bind(key).first();
const setState=(db,key,value,now)=>db.prepare('INSERT INTO coe_bridge_master_sync_state(state_key,last_bridge_rowid,updated_at) VALUES(?,?,?) ON CONFLICT(state_key) DO UPDATE SET last_bridge_rowid=excluded.last_bridge_rowid,updated_at=excluded.updated_at').bind(key,value,now);
const advanceManual=(db,value,now)=>db.prepare('INSERT INTO coe_bridge_master_sync_state(state_key,last_bridge_rowid,updated_at) VALUES(?,?,?) ON CONFLICT(state_key) DO UPDATE SET last_bridge_rowid=MAX(last_bridge_rowid,excluded.last_bridge_rowid),updated_at=excluded.updated_at').bind(MANUAL,value,now);
const n=v=>Number(v||0);
async function report(env,job){
  console.log('BRIDGE_MASTER_DAILY',JSON.stringify({jobId:job.job_id,status:job.status,rows:job.total_rows,inserted:job.inserted_rows,updated:job.updated_rows,skipped:job.skipped_rows,batches:job.completed_batches,error:job.error_message||''}));
  // Never impersonate an employee. Only send an audit DM if an existing audit
  // recipient has been configured, otherwise job history and logs are the audit.
  if(env.COE_DATA_AUDIT_USER_ID)await sendCoeDataJobAuditDm(env,job).catch(()=>{});
}
export async function handleBridgeMasterDailyMessage(msg,env){
  if(!enabled(env))return {status:'disabled'};
  const jobId=bridgeDailyJobId(msg.scheduledTime),db=env.COE_CLEANER_DB;
  if(msg.metadata?.jobId!==jobId)throw Object.assign(Error('Invalid scheduled Bridge job identity'),{permanent:true});
  let job=await getCoeDataJob(env,jobId);
  if(job&&TERMINAL.has(job.status))return {status:job.status,duplicate:true};
  // The same existing queue serializes manual approval, Cleaner import,
  // Outreach and scheduled batches. Never run alongside another Bridge job.
  const active=await db.prepare("SELECT job_id FROM coe_data_jobs WHERE command=? AND status IN ('AUTHORIZED','PROCESSING') AND job_id<>? LIMIT 1").bind(COMMAND,jobId).first();
  if(active){
    // Bounded postponement rather than overlapping a manually approved job.
    if(Date.now()-Number(msg.scheduledTime)<12*3600000)await env.COE_CLEANER_PIPELINE.send(msg,{delaySeconds:120});
    else console.warn('BRIDGE_MASTER_DAILY busy; next scheduled run will retry');
    return {status:'busy'};
  }
  if(!job||job.status==='AUTHORIZED'){
    // Existing job store and immutable identity link retain the system actor.
    job=await createCoeDataJob(env,{job_id:jobId,command:COMMAND,requester_slack_id:ACTOR,source_file:'SYSTEM_CRON_04_00_IST',status:'AUTHORIZED'});
    let cursor=n((await state(db,CURSOR))?.last_bridge_rowid),target=n((await state(db,TARGET))?.last_bridge_rowid);
    // Resume an interrupted/deferred sweep; otherwise capture one bounded
    // source snapshot. Older Bridge rows can change in place, so a fresh
    // sweep must include them as well as new row IDs.
    const pendingMode=bridgePendingOnly(env);
    if(pendingMode||!target||cursor>=target){cursor=0;target=n((await db.prepare('SELECT COALESCE(MAX(rowid),0) AS n FROM bridge_contacts').first())?.n);}
    const now=new Date().toISOString();
    const initial=[setState(db,CURSOR,cursor,now),setState(db,TARGET,target,now)];
    if(pendingMode){
      const naTarget=n((await env.CHUCK_DATA_DB.prepare('SELECT COALESCE(MAX(id),0) AS n FROM Email_NA_DB').first())?.n);
      initial.push(setState(db,PHASE,1,now),setState(db,NA_CURSOR,0,now),setState(db,NA_TARGET,naTarget,now));
    }
    initial.push(db.prepare("UPDATE coe_data_jobs SET status='PROCESSING' WHERE job_id=? AND status='AUTHORIZED'").bind(jobId));
    await db.batch(initial);
    job=await getCoeDataJob(env,jobId);
  }
  if(job.status!=='PROCESSING')return {status:job.status};
  if(bridgePendingOnly(env)){
    const phase=n((await state(db,PHASE))?.last_bridge_rowid);
    if(phase===1||phase===2)return scanPendingOutreach(msg,env,job,phase);
  }
  const cursor=n((await state(db,CURSOR))?.last_bridge_rowid),target=n((await state(db,TARGET))?.last_bridge_rowid);
  // No cumulative source-row cap: every message processes a safe page and
  // queues the next page until the snapshot is drained or a cost guard stops it.
  const plan=await prepareBridgeMasterBatch(env,{afterRowId:cursor,maxRowId:target},{limit:1000});
  const writes=n(job.estimated_write_units)+plan.estimatedWrites;
  const reads=n(job.estimated_read_units)+plan.estimatedReads;
  const budgetDate=new Date(job.created_at);
  const [wb,rb]=await Promise.all([
    reserveCoeWriteBudget(env,{jobId,estimatedWrites:writes,now:budgetDate}),
    reserveCoeReadBudget(env,{jobId,estimatedReads:reads,now:budgetDate})
  ]);
  if(!wb.allowed||!rb.allowed){
    const done=await updateCoeDataJob(env,jobId,{status:'DEFERRED',completed_at:new Date().toISOString(),error_message:'Estimated '+(!wb.allowed?'write':'read')+' budget reached; saved daily cursor will resume next run.'});
    await report(env,done);return {status:'DEFERRED',cursor,target};
  }
  // Same prepared snapshot: do not repeat Master/NA lookup as a preview.
  const result=await processBridgeMasterBatch(env,{afterRowId:cursor,maxRowId:target},{prepared:plan,fastRemaining:true});
  const finished=!result.remaining,next=finished?target:result.lastRowId,now=new Date().toISOString();
  const batches=result.processedRows?1:0;
  // Commit audit counters and cursor together. On queue redelivery read this
  // durable cursor rather than replaying the offset carried in a message.
  await db.batch([
    setState(db,CURSOR,next,now),
    advanceManual(db,result.lastRowId,now),
    db.prepare("UPDATE coe_data_jobs SET total_rows=total_rows+?,matched_rows=matched_rows+?,inserted_rows=inserted_rows+?,updated_rows=updated_rows+?,skipped_rows=skipped_rows+?,estimated_write_units=?,estimated_read_units=?,completed_batches=completed_batches+?,total_batches=total_batches+?,status=?,completed_at=?,error_message='' WHERE job_id=? AND status='PROCESSING'").bind(result.processedRows,result.updatedRows+result.skippedRows,result.insertedRows,result.updatedRows,result.skippedRows,writes,reads,batches,batches,finished?'COMPLETED':'PROCESSING',finished?now:'',jobId)
  ]);
  if(!finished){await env.COE_CLEANER_PIPELINE.send(msg);return {status:'PROCESSING',cursor:next,target};}
  await report(env,await getCoeDataJob(env,jobId));
  return {status:'COMPLETED',cursor:next,target};
}


// Independently check pending NA records by primary-key pages. Only existing
// matching Bridge contacts with processed=1 are dirtied; no full Bridge scan.
// Persist phase and NA cursor to survive redelivery. Unmatched NA is retained.
async function scanPendingOutreach(msg,env,job,phase){
  const db=env.COE_CLEANER_DB,master=env.CHUCK_DATA_DB,jobId=job.job_id;
  const table=NA_TABLES[phase],cursor=n((await state(db,NA_CURSOR))?.last_bridge_rowid),target=n((await state(db,NA_TARGET))?.last_bridge_rowid);
  const out=await master.prepare('SELECT id,"Email Address" AS email FROM '+table+' WHERE id>? AND id<=? ORDER BY id LIMIT ?').bind(cursor,target,NA_PAGE).all();
  const rows=out?.results||[],emails=[...new Set(rows.map(x=>normalizeContactEmail(x.email)).filter(Boolean))];
  const param=JSON.stringify(emails);
  const condition='processed=1 AND LOWER(TRIM(email_id)) IN (SELECT value FROM json_each(?))';
  const matches=emails.length?n((await db.prepare('SELECT COUNT(*) AS n FROM bridge_contacts WHERE '+condition).bind(param).first())?.n):0;
  const writes=n(job.estimated_write_units)+2*matches+4,reads=n(job.estimated_read_units)+rows.length+2*emails.length+2*matches;
  const budgetDate=new Date(job.created_at);
  const [wb,rb]=await Promise.all([reserveCoeWriteBudget(env,{jobId,estimatedWrites:writes,now:budgetDate}),reserveCoeReadBudget(env,{jobId,estimatedReads:reads,now:budgetDate})]);
  if(!wb.allowed||!rb.allowed){
    const done=await updateCoeDataJob(env,jobId,{status:'DEFERRED',completed_at:new Date().toISOString(),error_message:'Estimated '+(!wb.allowed?'write':'read')+' budget reached during pending outreach check; retry next run.'});
    await report(env,done);return {status:'DEFERRED',phase};
  }
  const next=rows.length?n(rows.at(-1).id):target,finished=rows.length<NA_PAGE||next>=target,now=new Date().toISOString();
  const statements=[];
  if(matches)statements.push(db.prepare('UPDATE bridge_contacts SET processed=0 WHERE '+condition).bind(param));
  if(finished){
    const nextTarget=phase===1?n((await master.prepare('SELECT COALESCE(MAX(id),0) AS n FROM Contact_NA_DB').first())?.n):0;
    statements.push(setState(db,PHASE,phase+1,now),setState(db,NA_CURSOR,0,now),setState(db,NA_TARGET,nextTarget,now));
  }else statements.push(setState(db,NA_CURSOR,next,now));
  statements.push(db.prepare("UPDATE coe_data_jobs SET estimated_write_units=?,estimated_read_units=? WHERE job_id=? AND status='PROCESSING'").bind(writes,reads,jobId));
  await db.batch(statements);
  await env.COE_CLEANER_PIPELINE.send(msg);
  return {status:'PROCESSING',phase:finished?phase+1:phase,checkedNA:rows.length,requeued:matches};
}
