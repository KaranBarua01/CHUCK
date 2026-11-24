import {prepareBridgeMasterBatch,processBridgeMasterBatch} from './engine.js';
import {createCoeDataJob,getCoeDataJob,reserveCoeWriteBudget,reserveCoeReadBudget,updateCoeDataJob} from '../data/jobStore.js';
import {sendCoeDataJobAuditDm} from '../data/auditDm.js';

// Cloudflare schedules are UTC. 22:30 UTC is 04:00 IST the following day.
export const BRIDGE_MASTER_DAILY_CRON='30 22 * * *';
const COMMAND='BRIDGE_TO_COE_MASTER';
const ACTOR='SYSTEM:BRIDGE_MASTER_DAILY';
const CURSOR='bridge_to_coe_master:daily_cursor';
const TARGET='bridge_to_coe_master:daily_target';
const MANUAL='bridge_to_coe_master';
const TERMINAL=new Set(['COMPLETED','FAILED','DEFERRED','CANCELLED']);
const enabled=env=>String(env?.BRIDGE_MASTER_DAILY_ENABLED||'')==='true';
export function bridgeDailyJobId(time){
  const t=Number(time);
  if(!Number.isFinite(t)||t<=0)throw Error('Invalid Bridge scheduled time');
  return '#COE_Bridge_Daily_'+new Date(t+330*60000).toISOString().slice(0,10);
}
function message(time){
  return {type:'BRIDGE_MASTER_DAILY',scheduledTime:Number(time),metadata:{jobId:bridgeDailyJobId(time)}};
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
    if(!target||cursor>=target){cursor=0;target=n((await db.prepare('SELECT COALESCE(MAX(rowid),0) AS n FROM bridge_contacts').first())?.n);}
    const now=new Date().toISOString();
    await db.batch([setState(db,CURSOR,cursor,now),setState(db,TARGET,target,now),db.prepare("UPDATE coe_data_jobs SET status='PROCESSING' WHERE job_id=? AND status='AUTHORIZED'").bind(jobId)]);
    job=await getCoeDataJob(env,jobId);
  }
  if(job.status!=='PROCESSING')return {status:job.status};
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
