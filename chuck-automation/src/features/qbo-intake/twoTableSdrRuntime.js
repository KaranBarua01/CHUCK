// SDR confirmations, callbacks, notification queue and team updates using
// ONLY qbo_records and qbo_activity as D1 business tables.
// The existing modal and role checks remain in sdrMeetingConfirmation.js.
// All five displayed SDR attempt slots remain stable; full event history
// and scheduled tasks are arrays in the corresponding Meeting Journey.
import {calculateQboMeetingTime} from './meetingTime.js';
import {cancellationEnabled,cancellationBlock,cancellationEvidence,cancelPlannedMeetingTasks,cancellationMasterStatements} from './meetingCancellation.js';
import {formatCompactSdrUpdate} from './compactSdrUpdate.js';
import {compareSdrViktor,syncMode} from './viktorSyncContract.js';
import {mergeDiscrepancy,pmFinished} from './viktorDiscrepancyState.js';
import {deliverMisDiscrepancy} from './viktorDiscrepancy.js';
import {openSlackDM,postSlackMessage} from '../../integrations/slack/client.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {planTwoTableFollowup,recordTwoTableEvent,loadTwoTableJourney,
 changeTwoTableFollowup,claimTwoTableReminder,completeTwoTableReminder,
 listDueTwoTableReminders,earliestDueUtc} from './twoTableJourneyStore.js';
const clean=v=>String(v??'').trim();
const iso=()=>new Date().toISOString();
const affected=r=>Number(r?.meta?.changes??r?.changes??0);
const db=env=>{const d=env?.CHUCK_DATA_DB;if(!d?.prepare)throw Error('D1 missing');return d;};
const schedule=r=>{
 const t=calculateQboMeetingTime(r.actual_date,r.meeting_time,r.time_zone);
 return {key:t.utc_iso,epoch:t.epoch_ms,ct:t.meeting_datetime_ct,ist:t.meeting_datetime_ist};
};
const active="q.qbo='Meeting' AND q.is_approved=1 AND COALESCE(q.is_cancelled,0)=0 "+
 "AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('show','no show','cancelled','canceled','declined') "+
 "AND LOWER(TRIM(COALESCE(q.canonical_status,''))) NOT IN ('show','no show','cancelled','canceled','declined')";
const owner=(env)=>{
 const people=env?.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'?'v_canonical_org_people_current':'org_people';
 return {people,sql:"((q.refresh_run_id='CHUCK_SLACK' AND q.workflow_sdr_member_id=?) OR "+
 "(COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND EXISTS "+
 "(SELECT 1 FROM "+people+" p WHERE p.member_id=? AND p.team='SDR' AND p.role='SDR' "+
 "AND p.active=1 AND LOWER(TRIM(p.email))=LOWER(TRIM(q.email)) "+
 "AND TRIM(COALESCE(q.email,''))<>'')))"};
};
// Any active SDR ATL may act on a meeting; resolve its actual SDR owner independently.
// The same scalar owner resolver is used for the preflight and the final CAS.
// Conflicting current lines, inactive identities, and ambiguous legacy ownership fail closed.
export function atlFollowupOwnerSql(){
 return "(SELECT CASE WHEN COUNT(DISTINCT op.member_id)=1 THEN MIN(op.member_id) END "+
 "FROM user_registry manager JOIN org_people mp ON mp.member_id=manager.slack_member_id "+
 "JOIN user_reporting_lines r ON r.relation_scope='SDR_ATL' AND r.effective_to_utc IS NULL AND r.evidence_status IS NOT NULL AND r.evidence_status<>'CONFLICT_REVIEW' "+
 "JOIN user_registry leader ON leader.user_id=r.manager_user_id AND leader.operational_active=1 AND leader.primary_role_code='ATL' AND leader.operational_team='SDR' "+
 "JOIN org_people lp ON lp.member_id=leader.slack_member_id AND lp.active=1 AND lp.role='ATL' AND lp.team='SDR' "+
 "JOIN user_registry u ON u.user_id=r.user_id JOIN org_people op ON op.member_id=u.slack_member_id "+
 "JOIN sdr_reporting_mapping m ON m.sdr_member_id=op.member_id AND m.atl_member_id=lp.member_id AND m.active=1 "+
 "JOIN v_canonical_qbo_evidence e ON e.response_id=q.id "+
 "WHERE manager.slack_member_id=? AND manager.operational_active=1 AND manager.primary_role_code='ATL' AND manager.operational_team='SDR' "+
 "AND mp.active=1 AND mp.role='ATL' AND mp.team='SDR' "+
 "AND u.operational_active=1 AND u.primary_role_code='SDR' AND u.operational_team='SDR' AND op.active=1 AND op.role='SDR' AND op.team='SDR' "+
 "AND NOT EXISTS(SELECT 1 FROM user_reporting_lines x WHERE x.user_id=u.user_id AND x.relation_scope='SDR_ATL' AND x.effective_to_utc IS NULL AND (x.manager_user_id IS NULL OR x.manager_user_id<>leader.user_id OR x.evidence_status IS NULL OR x.evidence_status='CONFLICT_REVIEW')) "+
 "AND NOT EXISTS(SELECT 1 FROM sdr_reporting_mapping x WHERE x.sdr_member_id=op.member_id AND x.active=1 AND (x.atl_member_id IS NULL OR x.atl_member_id<>lp.member_id)) "+
 "AND COALESCE(e.sdr_evidence,'') NOT LIKE '%CONFLICT%' AND COALESCE(e.sdr_evidence,'') NOT LIKE '%DUPLICATE%' "+
 "AND (e.historically_recorded_sdr_user_id IS NULL OR e.historically_recorded_sdr_user_id=u.user_id) "+
 "AND ((q.refresh_run_id='CHUCK_SLACK' AND q.workflow_sdr_member_id=op.member_id) OR "+
 "(COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND (COALESCE(q.workflow_sdr_member_id,'')='' OR q.workflow_sdr_member_id=op.member_id) "+
 "AND (e.historically_recorded_sdr_user_id=u.user_id OR e.current_email_candidate_user_id=u.user_id) "+
 "AND TRIM(COALESCE(q.email,''))<>'' AND LOWER(TRIM(q.email))=LOWER(TRIM(op.email)) AND LOWER(TRIM(q.email))=LOWER(TRIM(m.sdr_email)))) "+
 ")";
}
export async function resolveAtlFollowupOwner(env,id,actor){
 const row=await db(env).prepare("SELECT "+atlFollowupOwnerSql()+" AS owner_member_id FROM qbo_records q WHERE q.id=? AND q.record_type='Meeting' AND "+active).bind(clean(actor),clean(id)).first();
 return clean(row?.owner_member_id);
}
export async function ownTwoTableSdrMeeting(env,meetingId,actor){
 const {sql}=owner(env);
 return db(env).prepare(
  "SELECT q.*,q.workflow_sdr_member_id AS booking_sdr "+
  "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND q.id=? AND "+
  active+" AND "+sql+" LIMIT 1"
 ).bind(clean(meetingId),clean(actor),clean(actor)).first();
}
export async function listTwoTableSdrMeetings(env,actor,low,high){
 const {sql}=owner(env);
 const r=await db(env).prepare(
  "SELECT q.id,q.account,q.company_name,q.actual_date,q.meeting_datetime_ct "+
  "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND "+
  active+" AND q.actual_date BETWEEN ? AND ? AND "+sql+
  " ORDER BY q.actual_date,q.meeting_datetime_ct,q.id LIMIT 95"
 ).bind(low,high,actor,actor).all();
 return r?.results||[];
}
const latestContact=(tasks,key)=>{
 const events=tasks.map(x=>x?.data).filter(x=>
  x?.task_status==='COMPLETED'&&x.schedule_key===key&&
  x.call_result&&x.completed_at_utc);
 return events.sort((a,b)=>String(b.completed_at_utc).localeCompare(String(a.completed_at_utc)))[0]||null;
};
const reminderAllowed=(stage,last)=>stage==='CALLBACK'
 ? last==='CALLBACK_REQUESTED'
 : ['D2','D1','H2','H1','ATL_APPROVAL'].includes(stage) &&
   (!last||last==='NO_ANSWER');
export function currentSdrTasks(j,actor,key){
 return (j?.tasks||[]).map(x=>x?.data).filter(t=>t&&t.assigned_member_id===actor&&t.schedule_key===key&&t.task_status==='PLANNED'&&t.contact_target==='PROSPECT'&&t.contact_method==='CALL'&&['D2','D1','H2','H1','CALLBACK','ATL_APPROVAL'].includes(t.followup_stage)&&Number.isFinite(Date.parse(t.due_at_utc))).sort((a,b)=>String(a.due_at_utc).localeCompare(String(b.due_at_utc))||String(a.task_id).localeCompare(String(b.task_id)));
}
export function latestDueSdrTask(j,actor,key,now=Date.now()){
 if(Number(j?.sdr_followup_count||0)>=5)return null;
 const latest=latestContact(j?.tasks||[],key);
 return currentSdrTasks(j,actor,key).filter(t=>Date.parse(t.due_at_utc)<=now&&reminderAllowed(t.followup_stage,latest?.call_result||'')).at(-1)||null;
}
const wrap=(data)=>({origin:'CHUCK_RUNTIME',data});
const nextCallback=(tasks)=>tasks.map(x=>x?.data).filter(x=>
 x?.task_status==='PLANNED'&&['CALLBACK','ATL_APPROVAL'].includes(x.followup_stage))
 .sort((a,b)=>String(a.due_at_utc).localeCompare(String(b.due_at_utc)))[0]||null;

export async function saveTwoTableSdrUpdate(env,s,row,status,notes,viewId,callbackDueAtUtc=null){
 const d=db(env),time=iso(),slot=schedule(row);
 const taskOwner=clean(s.taskOwner)||s.actor,delegated=taskOwner!==s.actor;
 if(delegated&&!s.storyPendingTaskId)return {ok:false,issues:{call_result:'Delegation requires a current Story task.'}};
 if(s.scheduleKey!==slot.key)return {ok:false,issues:{call_result:'Meeting schedule changed. Reopen the form.'}};
 const taskId='sdr-update:'+viewId,eventId='ops:'+taskId;
 const due=callbackDueAtUtc?Date.parse(callbackDueAtUtc):0;
 if(status==='CALLBACK_REQUESTED'&&(!due||due<=Date.now()||due>=slot.epoch))
  return {ok:false,issues:{callback_time:'Callback must be in the future and before this Meeting.'}};
 const results=new Set(['CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED','RESCHEDULE_REQUESTED','DECLINED','OTHER','CANCELLED']);
 const cancelling=['CANCELLED','DECLINED'].includes(status);
 if(cancelling&&!cancellationEnabled(env))return {ok:false,issues:{call_result:'Meeting cancellation is unavailable.'}};
 if(!results.has(status))return {ok:false,issues:{call_result:'Invalid SDR result'}};
 for(let attempt=0;attempt<5;attempt++){
  const current=await loadTwoTableJourney(env,row.id);
  if(!current||current.approval_status!=='APPROVED')
   return {ok:false,issues:{call_result:'This Meeting is no longer approved.'}};
  let tasks=current.tasks.map(x=>structuredClone(x));
  const events=current.events.map(x=>structuredClone(x));
  const replay=tasks.find(x=>x?.data?.task_id===taskId)?.data;
  if(replay)return s.storyPendingTaskId&&(replay.completed_by_member_id!==s.actor||replay.assigned_member_id!==taskOwner)
   ?{ok:false,issues:{call_result:'Request already belongs to another updater.'}}
   :{ok:true,already:true,taskId};
  const num=Number(current.sdr_followup_count||0);
  if(s.expectedFollowupCount!==undefined&&num!==s.expectedFollowupCount)
   return {ok:false,issues:{call_result:'A follow-up was already updated. Reopen the meeting.'}};
  if(s.expectedSlackTaskId&&!currentSdrTasks(current,s.actor,slot.key).some(t=>t.task_id===s.expectedSlackTaskId))
   return {ok:false,issues:{call_result:'This reminder is no longer pending. Reopen the meeting.'}};
  const storyPending=s.storyPendingTaskId?latestDueSdrTask(current,taskOwner,slot.key):null;
  if(s.storyPendingTaskId&&(Number(current.version)!==s.expectedVersion||storyPending?.task_id!==s.storyPendingTaskId||slot.epoch<=Date.now()))
   return {ok:false,issues:{call_result:'Meeting or latest pending follow-up changed. Refresh before updating.'}};
  if(num>=5)return {ok:false,issues:{call_result:'Five recorded attempts reached. Escalate to ATL/TL.'}};
  if(num>=4&&status==='CALLBACK_REQUESTED')return {ok:false,issues:{call_result:'Final update slot: escalate to ATL/TL instead of scheduling a callback.'}};
  const done={task_id:taskId,meeting_id:row.id,
   contact_target:'PROSPECT',contact_method:'CALL',
   assigned_member_id:taskOwner,due_at_utc:time,task_status:'COMPLETED',
   call_result:status,completed_at_utc:time,completed_by_member_id:s.actor,
   notes:clean(notes).slice(0,2000),
   created_at_utc:time,updated_at_utc:time,followup_stage:s.stage,
   schedule_key:slot.key,reminder_status:'NONE',reminder_attempts:0,
   team_message_status:'PENDING',team_message_attempts:0};
  tasks.push(wrap(done));
  const event={event_id:eventId,event_type:'SDR_FOLLOWUP_UPDATE',
   meeting_id:row.id,source_system:row.refresh_run_id==='CHUCK_SLACK'?'CHUCK':'QFR',
   actor_member_id:s.actor,happened_at_utc:time,related_task_id:taskId,
   status,notes:clean(notes).slice(0,2000),stage:s.stage,schedule_key:slot.key,
   ...(s.storyPendingTaskId?{source_interface:'LYNX_STORY',planned_task_id:s.storyPendingTaskId}:{}),
   ...(delegated?{delegated_for_member_id:taskOwner}:{}),
   ...(callbackDueAtUtc?{callback_due_at_utc:callbackDueAtUtc,
     callback_timezone:'Asia/Kolkata'}:{})};
  events.push(wrap(event));
  let misCalendar=null;
  if(syncMode(env)==='live'&&events.some(x=>x?.data?.event_type==='VIKTOR_MEETING_UPDATE')){
   const evidence=await d.prepare("SELECT calendar_state_json FROM qbo_activity WHERE response_id=? AND version=? LIMIT 1").bind(row.id,current.version).first();
   if(!evidence)continue;
   misCalendar=JSON.parse(evidence.calendar_state_json||'{}');
   const discrepancy=pmFinished({...row,...current})?null:compareSdrViktor(events,slot.key);
   misCalendar.sdr_discrepancy=mergeDiscrepancy(misCalendar.sdr_discrepancy,discrepancy);
   if(discrepancy&&!events.some(x=>x?.data?.event_id==='mis-conflict:'+discrepancy.key))
    events.push(wrap({...discrepancy,event_id:'mis-conflict:'+discrepancy.key,event_type:'VIKTOR_SDR_DISCREPANCY',source_system:'CHUCK',happened_at_utc:time}));
  }
  for(const x of tasks){
   const t=x?.data;
   if(!t||t.task_status!=='PLANNED'||t.schedule_key!==slot.key)continue;
   const routine=['D2','D1','H2','H1','ATL_APPROVAL'].includes(t.followup_stage);
   if(storyPending&&t.assigned_member_id===taskOwner&&(routine||t.followup_stage==='CALLBACK')&&Date.parse(t.due_at_utc)<=Date.parse(storyPending.due_at_utc)){
    t.task_status='SKIPPED';t.updated_at_utc=time;t.superseded_by_task_id=taskId;continue;
   }
   if(t.followup_stage==='CALLBACK'||(
    ['CONFIRMED','DECLINED','RESCHEDULE_REQUESTED','CALLBACK_REQUESTED','OTHER'].includes(status)&&routine
   )||(routine&&t.followup_stage===s.stage)){
    t.task_status='SKIPPED';t.updated_at_utc=time;
   }
  }
  if(status==='CALLBACK_REQUESTED'&&callbackDueAtUtc){
   tasks.push(wrap({task_id:'sdr-callback:v1:'+viewId,meeting_id:row.id,
    contact_target:'PROSPECT',contact_method:'CALL',assigned_member_id:taskOwner,
    due_at_utc:callbackDueAtUtc,task_status:'PLANNED',
    notes:clean(notes).slice(0,2000),created_at_utc:time,updated_at_utc:time,
    followup_stage:'CALLBACK',schedule_key:slot.key,
    reminder_status:'NONE',reminder_attempts:0,team_message_status:'NONE'}));
  }
  if(num===4){
   events.push(wrap({event_id:'limit:'+taskId,event_type:'SDR_FOLLOWUP_LIMIT_REACHED',
    actor_member_id:'CHUCK_SYSTEM',happened_at_utc:time,related_task_id:taskId}));
   for(const x of tasks)if(x?.data?.task_status==='PLANNED'){
    x.data.task_status='SKIPPED';x.data.updated_at_utc=time;
   }
  }
  const recorded=JSON.stringify({date:time,outcome:status,notes:clean(notes),
   actor_member_id:s.actor,task_id:taskId,due_at_utc:time,...(delegated?{delegated_for_member_id:taskOwner}:{})});
  const at=cancelling?new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1)).toISOString():iso();
  let cancellation=null;
  if(cancelling){
   const blocked=cancellationBlock({...row,...current});
   if(blocked)return {ok:false,issues:{call_result:'Cancellation blocked: '+blocked}};
   cancellation=cancellationEvidence(row,{actor:s.actor,source:'SDR_FOLLOWUP',requestId:taskId,at,slot:slot.key,sourceRef:eventId,disposition:status==='DECLINED'?'Declined':'Cancelled'});
   events.push(wrap(cancellation));tasks=cancelPlannedMeetingTasks(tasks,at,cancellation.event_id);
  }
  const next=nextCallback(tasks);
  const cols=Array.from({length:5},(_,i)=>
   'sdr_followup_'+(i+1)+'=CASE WHEN sdr_followup_count='+i+
   ' THEN ? ELSE sdr_followup_'+(i+1)+' END').join(',');
  const sql="UPDATE qbo_activity SET scheduled_actions_json=?,journey_events_json=?,"+
   "next_scheduled_action_due_at_utc=?,"+cols+
   ",sdr_followup_count=sdr_followup_count+1,"+
   "next_sdr_followup_task_id=?,next_sdr_followup_due_at_utc=?,"+
   "next_sdr_followup_status=?,next_sdr_followup_owner_member_id=?,"+
   "updated_at_utc=?,version=version+1 "+(misCalendar?",calendar_state_json=? ":"")+
   "WHERE response_id=? AND qbo_type='Meeting' AND approval_status='APPROVED' "+
   "AND version=? AND sdr_followup_count<5 "+
   "AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id "+
    "AND q.qbo='Meeting' AND q.is_approved=1 AND COALESCE(q.is_cancelled,0)=0 AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('declined','cancelled','canceled') AND LOWER(TRIM(COALESCE(q.canonical_status,''))) NOT IN ('declined','cancelled','canceled')"+
    " AND q.actual_date=? AND q.meeting_time=? AND q.time_zone=?"+
     (s.storyPendingTaskId?' AND q.updated_at=?':'')+
    (delegated?' AND '+atlFollowupOwnerSql()+'=?':cancelling?' AND '+owner(env).sql:'')+
    ')';
  const prepared=d.prepare(sql).bind(
   JSON.stringify(tasks),JSON.stringify(events),earliestDueUtc(tasks),
   ...Array(5).fill(recorded),next?.task_id||null,next?.due_at_utc||null,
   next?'PENDING':null,next?.assigned_member_id||null,at,...(misCalendar?[JSON.stringify(misCalendar)]:[]),row.id,current.version,row.actual_date,row.meeting_time,row.time_zone,...(s.storyPendingTaskId?[s.expectedUpdatedAt]:[]),...(delegated?[s.actor,taskOwner]:cancelling?[s.actor,s.actor]:[]));
  if(cancelling){
   try{const result=await d.batch([prepared,...cancellationMasterStatements(d,row,cancellation,Number(current.version)+1,at)]);
    if(result.every(x=>affected(x)===1))return {ok:true,already:false,taskId,cancelled:status==='CANCELLED',declined:status==='DECLINED'};
   }catch{}
   return {ok:false,issues:{call_result:'Cancellation blocked by a changed meeting, recorded outcome, protected record or database error. Refresh and retry.'}};
  }
  // The journey is canonical. Project only decisive, current-attempt SDR evidence.
   // Both statements share one atomic D1 batch; a failed journey CAS cannot update the master.
   // A no-op projection (already correct or explicit admin override) is not a failed follow-up.
   const flag=status==='CONFIRMED'?1:status==='RESCHEDULE_REQUESTED'?0:null;
   const changed=flag===null?await prepared.run():(await d.batch([prepared,
    d.prepare("UPDATE qbo_records SET is_confirmed=? WHERE id=? AND qbo='Meeting' AND is_approved=1 AND is_cancelled=0 AND actual_date=? AND meeting_time=? AND time_zone=? AND is_confirmed<>? AND changes()=1 AND NOT EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=qbo_records.id AND o.field_name='is_confirmed' AND o.active=1) AND EXISTS(SELECT 1 FROM qbo_activity a JOIN json_each(a.journey_events_json) j WHERE a.response_id=qbo_records.id AND a.version=? AND a.approval_status='APPROVED' AND json_extract(j.value,'$.data.event_id')=? AND json_extract(j.value,'$.data.schedule_key')=? AND json_extract(j.value,'$.data.status')=?)").bind(flag,row.id,row.actual_date,row.meeting_time,row.time_zone,flag,Number(current.version)+1,eventId,slot.key,status)
   ]))[0];
  if(affected(changed)===1)return {ok:true,already:false,taskId};
 }
 return {ok:false,issues:{call_result:'Concurrent update. Please retry.'}};
}
const reminderId=(row,stage,key)=>'sdr-sop:'+row.id+':'+key.replace(/[^0-9]/g,'')+':'+stage;
export async function planTwoTableReminder(env,row,stage,dueAt,key){
 const taskId=reminderId(row,stage,key),at=iso();
 const scheduled=await planTwoTableFollowup(env,{
  task_id:taskId,meeting_id:row.id,contact_target:'PROSPECT',contact_method:'CALL',
  assigned_member_id:row.sdr_member_id,due_at_utc:dueAt,
  task_status:'PLANNED',created_at_utc:at,updated_at_utc:at,
  followup_stage:stage,schedule_key:key,reminder_status:'NONE',
  team_message_status:'NONE'
 });
 if(scheduled.ok&&!scheduled.already){
  await recordTwoTableEvent(env,row.id,{
   event_id:'ops:'+taskId,event_type:'FOLLOWUP_PLANNED',source_system:row.refresh_run_id==='CHUCK_SLACK'?'CHUCK':'QFR',
   actor_member_id:'CHUCK',related_task_id:taskId,happened_at_utc:at,
   stage,due_at_utc:dueAt,assigned_member_id:row.sdr_member_id,schedule_key:key
  });
 }
 return scheduled.ok&&!scheduled.already;
}
export async function fetchTwoTableActiveMeetings(env,min,max){
 const people=env?.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'
  ?'v_canonical_org_people_current':'org_people';
 const r=await db(env).prepare(
  "SELECT q.*,CASE WHEN q.refresh_run_id='CHUCK_SLACK' "+
  "THEN q.workflow_sdr_member_id ELSE p.member_id END AS sdr_member_id "+
  "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "LEFT JOIN "+people+" p ON COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' "+
  "AND LOWER(TRIM(p.email))=LOWER(TRIM(q.email)) AND p.active=1 "+
  "AND p.team='SDR' AND p.role='SDR' "+
  "LEFT JOIN "+people+" own ON own.member_id=q.workflow_sdr_member_id "+
  "AND own.active=1 AND own.team='SDR' AND own.role='SDR' "+
  "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND "+
  active+" AND q.actual_date BETWEEN ? AND ? "+
  "AND ((q.refresh_run_id='CHUCK_SLACK' AND own.member_id IS NOT NULL) "+
  "OR (COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND p.member_id IS NOT NULL)) "+
  "ORDER BY q.actual_date,q.meeting_datetime_ct,q.id LIMIT 450"
 ).bind(min,max).all();
 return r?.results||[];
}
const esc=v=>clean(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const pt=v=>({type:'plain_text',text:clean(v).slice(0,150)});
const sec=v=>({type:'section',text:{type:'mrkdwn',text:clean(v).slice(0,2900)}});
async function stableUuid(value){
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const h=Array.from(bytes.slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
}
export async function deliverTwoTableReminder(env,task,now,buttonId){
 const row=await db(env).prepare(
  "SELECT q.* FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "WHERE q.id=? AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND "+active+
  " LIMIT 1"
 ).bind(task.meeting_id).first();
 if(!row){await changeTwoTableFollowup(env,task.meeting_id,task.task_id,()=>({task_status:'CANCELLED'}));return false;}
 let slot;
 try{slot=schedule(row)}catch{return false;}
 const j=await loadTwoTableJourney(env,row.id);
 const lateMs=now.getTime()-Date.parse(task.due_at_utc);
 if(['D2','D1','H2','H1'].includes(task.followup_stage)&&lateMs>20*60000){
  await changeTwoTableFollowup(env,task.meeting_id,task.task_id,()=>({task_status:'SKIPPED'}));
  return false; // Never send a misleading 8 PM or meeting-day alert hours late.
 }
 const latest=latestContact(j?.tasks||[],slot.key);
 if(slot.key!==task.schedule_key||slot.epoch<=now.getTime()||
  !reminderAllowed(task.followup_stage,latest?.call_result||'')){
  await changeTwoTableFollowup(env,task.meeting_id,task.task_id,()=>({task_status:'SKIPPED'}));
  return false;
 }
 const claim=await claimTwoTableReminder(env,task.meeting_id,task.task_id,iso());
 if(!claim.found||!claim.task||claim.task.reminder_status!=='CLAIMED'||claim.already)
  return false;
 try{
  if(!task.assigned_member_id)throw Error('Missing assigned SDR');
  const dm=await openSlackDM(env.SLACK_BOT_TOKEN,task.assigned_member_id);
  const kind={D2:'Two-day advance reminder',D1:'One-day advance reminder',
   H2:'Two-hour meeting-day reminder',H1:'One-hour meeting-day reminder',
   CALLBACK:'Scheduled callback',ATL_APPROVAL:'ATL-scheduled follow-up'}[task.followup_stage]||'SDR follow-up';
  const text=['*CHUCK — '+kind+'*',
   '*Meeting:* '+esc(row.id)+' · '+esc(row.account||''),
   '*Company:* '+esc(row.company_name||''),'*Prospect:* '+esc(row.prospect_name||''),
   '*Scheduled:* '+esc(row.actual_date+' '+row.meeting_time+' '+row.time_zone),
   '*Action:* Contact the prospect and inform the team of the result.'].join('\n');
  await postSlackMessage(env.SLACK_BOT_TOKEN,dm,text,{
   clientMsgId:await stableUuid(task.task_id),
   blocks:[sec(text),{type:'actions',elements:[{type:'button',action_id:buttonId,
    text:pt('Inform Team'),style:'primary',
    value:row.id+'|'+task.followup_stage+'|'+slot.key}]}]
  });
  await completeTwoTableReminder(env,task.meeting_id,task.task_id,{sent:true});
  return true;
 }catch(error){
  await completeTwoTableReminder(env,task.meeting_id,task.task_id,{sent:false}).catch(()=>{});
  console.warn('Two-table SDR notification failed',task.task_id,clean(error?.message).slice(0,130));
  return false;
 }
}
export async function dispatchTwoTableReminders(env,now,buttonId){
 const due=await listDueTwoTableReminders(env,now.toISOString(),{limit:100});
 let sent=0;
 for(const {task} of due)
  if(await deliverTwoTableReminder(env,task,now,buttonId))sent++;
 return sent;
}
export async function dispatchTwoTableTeamUpdates(env,taskId=''){
 const d=db(env);
 // JSON search over one Meeting per row; no third delivery/outbox table.
 const r=await d.prepare(
  "SELECT a.response_id,a.scheduled_actions_json,q.account,q.company_name,"+
  "q.prospect_name,q.actual_date,q.meeting_time,q.time_zone "+
  "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "WHERE a.qbo_type='Meeting' AND EXISTS("+
  "SELECT 1 FROM json_each(a.scheduled_actions_json) j "+
  "WHERE json_extract(j.value,'$.data.task_status')='COMPLETED' "+
  "AND json_extract(j.value,'$.data.team_message_status') IN ('PENDING','FAILED','CLAIMED')) "+
  "ORDER BY a.updated_at_utc LIMIT 50"
 ).all();
 let sent=0;
 for(const row of r?.results||[]){
  let values=[];
  try{values=JSON.parse(row.scheduled_actions_json||'[]')}catch{continue}
  for(const entry of values){
   const t=entry?.data;
   if(!t||t.task_status!=='COMPLETED'||(taskId&&t.task_id!==taskId)||
    !['PENDING','FAILED','CLAIMED'].includes(t.team_message_status)||
    Number(t.team_message_attempts||0)>=4)continue;
   const claim=await changeTwoTableFollowup(env,row.response_id,t.task_id,prior=>{
    const due=Date.now()-Date.parse(prior.updated_at_utc||'');
    if(prior.team_message_status==='CLAIMED'&&due<10*60000)return {changed:false};
    return {team_message_status:'CLAIMED',
     team_message_attempts:Number(prior.team_message_attempts||0)+1};
   });
   if(!claim.ok||claim.already||!claim.task)continue;
   try{
    const channel=qboNotificationTarget(env,'confirmations');
    if(!channel)throw Error('Meeting confirmation channel not configured');
    let sdrName='';
    try{
     const person=await d.prepare("SELECT name FROM org_people WHERE member_id=? LIMIT 1").bind(t.completed_by_member_id).first();
     sdrName=clean(person?.name);
    }catch(error){console.warn('SDR display name unavailable');}
    let ownerName='';
    if(t.assigned_member_id&&t.assigned_member_id!==t.completed_by_member_id){
     try{ownerName=clean((await d.prepare("SELECT name FROM org_people WHERE member_id=? LIMIT 1").bind(t.assigned_member_id).first())?.name);}
     catch(error){console.warn('Delegated SDR display name unavailable');}
    }
    const text=formatCompactSdrUpdate(row,t,sdrName,ownerName);
    const posted=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,
      {clientMsgId:await stableUuid(t.task_id)});
    await changeTwoTableFollowup(env,row.response_id,t.task_id,prior=>
      prior.team_message_status==='CLAIMED'
      ?{team_message_status:'SENT',team_message_ts:clean(posted.ts)}:{changed:false});
    sent++;
    if(syncMode(env)==='live')await deliverMisDiscrepancy(env,row.response_id).catch(()=>{});
   }catch(error){
    await changeTwoTableFollowup(env,row.response_id,t.task_id,prior=>
      prior.team_message_status==='CLAIMED'
      ?{team_message_status:'FAILED'}:{changed:false}).catch(()=>{});
    console.warn('Two-table SDR team update failed',t.task_id,clean(error?.message).slice(0,130));
   }
  }
 }
 return sent;
}
