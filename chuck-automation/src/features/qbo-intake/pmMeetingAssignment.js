/**
 * CHUCK-authoritative meeting owner assignment. LYNX does authentication;
 * this adapter independently rechecks the approved assigner's identity + PM eligibility.
 * A changed assignment atomically updates the Journey and enqueues its DM.
 */
import {openSlackDM,postSlackMessage} from '../../integrations/slack/client.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {findOwnSlackMessages} from './meetingUpdateNotices.js';

// All active PMs can initially assign; only these active PMs may replace an owner.
export const PM_REASSIGNERS=new Set(['U0BFWF3T0H5','U0B07Q1JREX']);
const clean=value=>String(value??'').trim();
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const RESPONSE=/^(?:[1-9][0-9]{0,14}|A[1-9][0-9]*|[0-9]{6}-[1-9][0-9]*)$/;
const KEYS=['id','actor','requestId','expectedVersion','expectedUpdatedAt','assignedPmMemberId'];
export function validatePmAssignment(v){
 return !!v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===KEYS.length&&KEYS.every(k=>Object.hasOwn(v,k))&&
  RESPONSE.test(clean(v.id))&&MEMBER.test(clean(v.actor))&&
  MEMBER.test(clean(v.assignedPmMemberId))&&UUID.test(clean(v.requestId))&&
  Number.isSafeInteger(v.expectedVersion)&&v.expectedVersion>=1&&
  typeof v.expectedUpdatedAt==='string'&&v.expectedUpdatedAt.length>0&&v.expectedUpdatedAt.length<80;
}
export function formatPmAssignmentDm({account,company,prospect,id}){
 const safe=v=>clean(v).replace(/[<>&]/g,' ').slice(0,160)||'Not recorded';
 return '*New Meeting Assigned*\n'+
  'You have been assigned responsibility for a meeting.\n'+
  '*Client:* '+safe(account)+'\n'+
  '*Company:* '+safe(company)+'\n'+
  '*Prospect:* '+safe(prospect)+'\n'+
  '*Response ID:* '+safe(id)+'\n'+
  'Review this meeting in LYNX /PM.';
}
const fail=(status,error)=>({status,body:{ok:false,error}});
const success=(data)=>({status:200,body:{ok:true,...data}});
const dbOf=env=>env.CHUCK_DATA_DB;
const time=()=>new Date().toISOString();

export async function deliverPending(env,requestId){
 const db=dbOf(env);
 const job=await db.prepare('SELECT request_id,response_id,assigned_pm_member_id,actor_member_id,status,updated_at_utc,attempts,last_error,created_at_utc FROM pm_assignment_dm_outbox WHERE request_id=? LIMIT 1')
  .bind(requestId).first();
 if(!job)return {status:'UNKNOWN'};
 if(job.status==='SENT')return {status:'SENT'};
 if(Number(job.attempts||0)>=5)return {status:'FAILED_FINAL'};
 // An interrupted send may be retried after 2 minutes, using the same
 // client_msg_id; never dispatch concurrently with another active sender.
 const now=time(),expired=new Date(Date.now()-120000).toISOString();
 const claim=await db.prepare("UPDATE pm_assignment_dm_outbox SET status='SENDING', attempts=attempts+1, updated_at_utc=? "+
  "WHERE request_id=? AND (status IN ('PENDING','FAILED') OR (status='SENDING' AND updated_at_utc<?))")
  .bind(now,requestId,expired).run();
 if(Number(claim.meta?.changes)!==1)return {status:'PENDING'};
 const row=await db.prepare("SELECT q.id,q.account,q.company_name,q.prospect_name,a.assigned_pm_member_id "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id AND a.qbo_type='Meeting' "+
  "WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' LIMIT 1")
  .bind(job.response_id).first();
 // Assignments made with Notify AM carry the outcome button; others keep the original DM.
 const fromReminder=await db.prepare("SELECT 1 yes FROM qbo_activity a,json_each(a.journey_events_json) e WHERE a.response_id=? "+
  "AND json_extract(e.value,'$.data.event_id')=? AND json_extract(e.value,'$.data.source')='SLACK_NOTIFY_AM' LIMIT 1")
  .bind(job.response_id,'pm-assign:'+requestId).first();
 // If reassigned again, the earlier notification is obsolete. Mark it
 // completed without sending misleading ownership information.
 if(!row||clean(row.assigned_pm_member_id)!==clean(job.assigned_pm_member_id)){
  await db.prepare("UPDATE pm_assignment_dm_outbox SET status='SENT',last_error='Superseded',updated_at_utc=?,sent_at_utc=? WHERE request_id=?")
   .bind(time(),time(),requestId).run();
  return {status:'SUPERSEDED'};
 }
 try{
  const channel=await openSlackDM(env.SLACK_BOT_TOKEN,job.assigned_pm_member_id);
  let posted;
  if(fromReminder){
   const {assignmentDm}=await import('./outcomeReminderInteractions.js');
   const dm=await assignmentDm(env,job);
   // An earlier attempt with an unknown result is looked up before anything is sent again.
   const earlier=Number(job.attempts||0)>0?await findOwnSlackMessages(env,{destination:channel,first_attempt_at:job.created_at_utc,at:now},
    m=>Array.isArray(m.blocks)&&m.blocks.some(b=>b.block_id===dm.blocks[0].block_id)):[];
   if(!earlier)throw Error('Earlier notification could not be verified');
   posted=earlier[0]||await postSlackMessage(env.SLACK_BOT_TOKEN,channel,dm.text,{blocks:dm.blocks,clientMsgId:requestId});
  }else posted=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,formatPmAssignmentDm({
   id:row.id,account:row.account,company:row.company_name,prospect:row.prospect_name
  }),{clientMsgId:requestId});
  await db.prepare("UPDATE pm_assignment_dm_outbox SET status='SENT',slack_channel_id=?,slack_message_ts=?,last_error=NULL,updated_at_utc=?,sent_at_utc=? WHERE request_id=? AND status='SENDING'")
   .bind(channel,clean(posted.ts),time(),time(),requestId).run();
  return {status:'SENT'};
 }catch(error){
  await db.prepare("UPDATE pm_assignment_dm_outbox SET status='FAILED',last_error=?,updated_at_utc=? WHERE request_id=? AND status='SENDING'")
   .bind(clean(error?.slackError||error?.message||'Delivery failure').slice(0,120),time(),requestId).run();
  return {status:'FAILED'};
 }
}
const refreshReminders=(env,id)=>import('./outcomeReminders.js').then(m=>m.requestOutcomeReminderRefresh(env,id))
 .catch(error=>console.warn('Outcome reminder refresh not queued',String(id),clean(error?.message).slice(0,100)));
/** `source` marks assignments made from a Slack reminder. With `deliver:false` the caller
 * sends the queued DM itself, after acknowledging Slack; the cron still covers a crash. */
export async function assignPmMeeting(env,input,{source='',deliver=true}={}){
 if(integerResponseIdsEnabled(env))input={...input,id:responseIdForStorage(env,input?.id)};
 if(!validatePmAssignment(input))return fail(400,'Invalid PM assignment request.');
 const db=dbOf(env);
 if(!db?.prepare||!db.batch)return fail(503,'CHUCK assignment database unavailable.');
 // Initial assignment is role-based; the live directory is authoritative.
 const actor=await db.prepare("SELECT member_id FROM org_people WHERE member_id=? AND active=1 AND role='PM' AND team='APM' LIMIT 1")
  .bind(input.actor).first();
 if(!actor)return fail(403,'Verified active PM identity required.');
 const assignee=await db.prepare("SELECT member_id,name FROM org_people WHERE member_id=? AND active=1 AND role='PM' AND team='APM' LIMIT 1")
  .bind(input.assignedPmMemberId).first();
 if(!assignee)return fail(422,'Choose an active PM employee; APMs are not eligible.');
 const prior=await db.prepare('SELECT response_id,assigned_pm_member_id,actor_member_id,status FROM pm_assignment_dm_outbox WHERE request_id=? LIMIT 1')
  .bind(input.requestId).first();
 if(prior){
  if(clean(prior.response_id)!==clean(input.id)||prior.assigned_pm_member_id!==input.assignedPmMemberId||prior.actor_member_id!==input.actor)
   return fail(409,'Request ID already belongs to a different assignment.');
  const notification=deliver?await deliverPending(env,input.requestId):{status:'QUEUED'};
  return success({saved:true,already:true,assignedPmMemberId:input.assignedPmMemberId,
   assignedPmName:assignee.name,notification:notification.status});
 }
 const row=await db.prepare("SELECT q.id,q.updated_at,q.refresh_run_id,q.workflow_source_channel_id,"+
  "a.version,a.assigned_pm_member_id FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id AND a.qbo_type='Meeting' "+
  "WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' LIMIT 1")
  .bind(input.id).first();
 if(!row)return fail(404,'Meeting not found.');
 if(row.refresh_run_id==='CHUCK_SLACK'&&
  (!row.workflow_source_channel_id||row.workflow_source_channel_id===env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||
   row.workflow_source_channel_id===env.LYNX_PM_TEST_CHANNEL_ID))
  return fail(403,'Test meetings cannot be assigned in production.');
 if(clean(row.assigned_pm_member_id)===input.assignedPmMemberId)
  return success({saved:true,already:true,assignedPmMemberId:input.assignedPmMemberId,
   assignedPmName:assignee.name,notification:'UNCHANGED'});
 // Enforce reassignment against the server's current owner, not a browser flag.
 // The version + old-owner CAS below also prevents a racing initial assignment.
 if(clean(row.assigned_pm_member_id)&&!PM_REASSIGNERS.has(input.actor))
  return fail(403,'Only Baruch and Pedro can reassign an existing meeting PM.');
 if(Number(row.version)!==input.expectedVersion||clean(row.updated_at)!==input.expectedUpdatedAt)
  return fail(409,'Meeting changed. Refresh before assigning a PM.');
 const now=time(),event={origin:source?'CHUCK_RUNTIME':'LYNX_PM',data:{event_id:'pm-assign:'+input.requestId,
  event_type:'PM_ASSIGNED',happened_at_utc:now,actor_member_id:input.actor,...(source?{source}:{}),
  response_id:input.id,old:{assigned_pm_member_id:clean(row.assigned_pm_member_id)||null},
  new:{assigned_pm_member_id:input.assignedPmMemberId}}};
 const update=db.prepare("UPDATE qbo_activity SET assigned_pm_member_id=?,version=version+1,updated_at_utc=?,"+
  "journey_events_json=json_insert(COALESCE(NULLIF(journey_events_json,''),'[]'),'$[#]',json(?)) "+
  "WHERE response_id=? AND qbo_type='Meeting' AND version=? "+
  "AND COALESCE(assigned_pm_member_id,'')=? "+
  "AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id "+
  "AND q.qbo='Meeting' AND q.record_type='Meeting' AND q.updated_at=?)")
  .bind(input.assignedPmMemberId,now,JSON.stringify(event),input.id,input.expectedVersion,
   clean(row.assigned_pm_member_id),input.expectedUpdatedAt);
 const outbox=db.prepare("INSERT INTO pm_assignment_dm_outbox "+
  "(request_id,response_id,assigned_pm_member_id,actor_member_id,status,created_at_utc,updated_at_utc) "+
  "SELECT ?,?,?,?,'PENDING',?,? WHERE EXISTS(SELECT 1 FROM qbo_activity "+
  "WHERE response_id=? AND qbo_type='Meeting' AND version=? AND assigned_pm_member_id=? "+
  "AND EXISTS(SELECT 1 FROM json_each(journey_events_json) e WHERE json_extract(e.value,'$.data.event_id')=?))")
  .bind(input.requestId,input.id,input.assignedPmMemberId,input.actor,now,now,
   input.id,input.expectedVersion+1,input.assignedPmMemberId,'pm-assign:'+input.requestId);
 const results=await db.batch([update,outbox]);
 if(Number(results[0]?.meta?.changes)!==1)return fail(409,'Assignment changed concurrently. Refresh and retry.');
 if(Number(results[1]?.meta?.changes)!==1)return fail(503,'Assignment notification record not created; check the saved record.');
 await refreshReminders(env,input.id);
 const notification=deliver?await deliverPending(env,input.requestId):{status:'QUEUED'};
 return success({saved:true,already:false,assignedPmMemberId:input.assignedPmMemberId,
  assignedPmName:assignee.name,notification:notification.status});
}

/** Existing five-minute CHUCK cron safely drains bounded pending notices. */
export async function recoverPmAssignmentNotices(env){
 const db=dbOf(env);
 if(!db?.prepare)return {checked:0};
 const old=new Date(Date.now()-120000).toISOString();
 const r=await db.prepare("SELECT request_id FROM pm_assignment_dm_outbox WHERE "+
  "(status IN ('PENDING','FAILED') OR (status='SENDING' AND updated_at_utc<?)) "+
  "AND attempts<5 ORDER BY created_at_utc ASC LIMIT 5").bind(old).all();
 let sent=0,failed=0;
 for(const row of r.results||[]){
  const result=await deliverPending(env,row.request_id);
  if(result.status==='SENT')sent++;
  if(result.status==='FAILED')failed++;
 }
 return {checked:(r.results||[]).length,sent,failed};
}
