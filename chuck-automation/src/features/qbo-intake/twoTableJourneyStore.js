// Two-QBO-table runtime. Business state lives ONLY in qbo_records and qbo_activity.
// No additional D1 queue/event table is required. Scheduled tasks and an append-only
// evidence stream live as JSON in the single corresponding Meeting Journey row.
// This is the target implementation; legacy tables remain only during cutover.
// Per-Meeting compare-and-swap protects against concurrent SDR updates and cron claims.
import {responseIdForStorage} from './integerRid.js';
const clean = value => String(value ?? '').trim();
const iso = () => new Date().toISOString();
const affected = result => Number(result?.meta?.changes ?? result?.changes ?? 0);
const allowedStatus = new Set(['PLANNED', 'COMPLETED', 'CANCELLED', 'SKIPPED']);
const allowedSend = new Set(['NONE', 'QUEUED', 'CLAIMED', 'SENT', 'FAILED']);
const allowedOutcome = new Set(['CONFIRMED', 'NO_ANSWER', 'CALLBACK_REQUESTED',
  'RESCHEDULE_REQUESTED', 'DECLINED', 'INFORMATION_SHARED', 'OTHER']);
const itemId = entry => clean(entry?.data?.event_id || entry?.data?.task_id);
const parseArray = (input, field) => {
  if (input == null) return [];
  let value;
  try { value = JSON.parse(input); } catch { throw Error('Invalid stored ' + field + ' JSON'); }
  if (!Array.isArray(value)) throw Error(field + ' must be a JSON array');
  return value;
};
const dbOf = env => {
  const db = env?.CHUCK_DATA_DB;
  if (!db?.prepare) throw Error('CHUCK D1 binding missing');
  return db;
};
const task = value => {
  if (!value || typeof value !== 'object' || !clean(value.task_id) ||
      !clean(value.meeting_id) || !clean(value.due_at_utc))
    throw Error('Task requires ID, Meeting Response ID and UTC deadline');
  if (!allowedStatus.has(value.task_status || 'PLANNED') ||
      !allowedSend.has(value.reminder_status || 'NONE'))
    throw Error('Invalid task status');
  const due = Date.parse(value.due_at_utc);
  if (!Number.isFinite(due)) throw Error('Task UTC deadline invalid');
  return {
    task_id: clean(value.task_id), meeting_id: clean(value.meeting_id),
    contact_target: value.contact_target || 'PROSPECT',
    contact_method: value.contact_method || 'CALL',
    assigned_member_id: value.assigned_member_id || null,
    due_at_utc: new Date(due).toISOString(),
    task_status: value.task_status || 'PLANNED',
    call_result: value.call_result || null,
    completed_at_utc: value.completed_at_utc || null,
    completed_by_member_id: value.completed_by_member_id || null,
    notes: clean(value.notes).slice(0,2000),
    created_at_utc: value.created_at_utc || iso(),
    updated_at_utc: value.updated_at_utc || iso(),
    followup_stage: value.followup_stage || 'MANUAL',
    schedule_key: value.schedule_key || '',
    reminder_status: value.reminder_status || 'NONE',
    reminder_attempts: Number(value.reminder_attempts || 0),
    reminder_claimed_at_utc: value.reminder_claimed_at_utc || null,
    reminder_sent_at_utc: value.reminder_sent_at_utc || null,
    team_message_status: value.team_message_status || 'NONE',
    team_message_attempts: Number(value.team_message_attempts || 0),
    team_message_ts: value.team_message_ts || null
  };
};
const wrapTask = value => ({origin:'CHUCK_RUNTIME',data:task(value)});
const allTasks = entries => entries.map(x => x?.data).filter(x => x?.task_id);
export function earliestDueUtc(entries) {
  const due = allTasks(entries).filter(t => t.task_status === 'PLANNED' &&
    ['NONE','QUEUED','FAILED','CLAIMED'].includes(t.reminder_status))
    .map(t => t.due_at_utc).filter(Boolean).sort();
  return due[0] || null;
}
export async function loadTwoTableJourney(env, responseId) {
  const row = await dbOf(env).prepare(
    "SELECT response_id,qbo_type,approval_status,version,journey_events_json,"+
    "scheduled_actions_json,next_scheduled_action_due_at_utc,"+
    "pm_outcome_history,pm_prospect_showed,pm_client_showed,pm_rating,pm_notes,"+
    "pm_update_date_utc,pm_attempt_key,pm_actor_member_id,pm_latest_event_id,"+
    "sdr_followup_count,sdr_followup_1,sdr_followup_2,sdr_followup_3,sdr_followup_4,sdr_followup_5,"+
    "ops_stage_json "+
    "FROM qbo_activity WHERE response_id=? AND qbo_type='Meeting' LIMIT 1"
  ).bind(responseIdForStorage(env,responseId)).first();
  if (!row) return null;
  return {...row,response_id:String(row.response_id),
    events: parseArray(row.journey_events_json,'journey_events_json'),
    tasks: parseArray(row.scheduled_actions_json,'scheduled_actions_json')
  };
}
// Mutator can edit tasks[] and events[] and return arbitrary response properties.
// Writes are serialized per Meeting by qbo_activity.version CAS. Do not use the
// whole document as an unconstrained read-modify-write without this check.
export async function mutateTwoTableJourney(env,responseId,mutator,{attempts=5}={}) {
  if (typeof mutator !== 'function') throw Error('Journey mutator required');
  const db = dbOf(env), id = responseIdForStorage(env,responseId);
  const tries = Math.max(1,Math.min(8,Number(attempts)||5));
  for (let n = 0;n < tries;n++) {
    const row = await loadTwoTableJourney(env,id);
    if (!row) return {ok:false,reason:'meeting-not-found'};
    const tasks = row.tasks.map(x=>structuredClone(x));
    const events = row.events.map(x=>structuredClone(x));
    const result = await mutator({row,tasks,events});
    if (result?.changed === false) return {ok:true,already:true,...result};
    const changed = await db.prepare(
      "UPDATE qbo_activity SET scheduled_actions_json=?,journey_events_json=?,"+
      "next_scheduled_action_due_at_utc=?,updated_at_utc=?,version=version+1 "+
      "WHERE response_id=? AND qbo_type='Meeting' AND version=?"
    ).bind(JSON.stringify(tasks),JSON.stringify(events),earliestDueUtc(tasks),iso(),
      id,row.version).run();
    if (affected(changed)===1) return {ok:true,already:false,...result};
  }
  return {ok:false,reason:'concurrent-update'};
}
export async function planTwoTableFollowup(env,value) {
  const t = task({...value,meeting_id:responseIdForStorage(env,value?.meeting_id)});
  return mutateTwoTableJourney(env,t.meeting_id,({tasks})=>{
    if (tasks.some(x=>itemId(x)===t.task_id || (t.task_id.startsWith('sdr-sop:') && String(x?.data?.task_id||'').startsWith('sdr-sop:') && x.data.schedule_key===t.schedule_key && x.data.followup_stage===t.followup_stage))) return {changed:false,taskId:t.task_id};
    // An earlier DNP/No Answer may require another attempt, but once a
    // prospect confirms, no new reminder is allowed for the same schedule.
    // The guard runs INSIDE the Journey version-CAS, so concurrent updates
    // cannot queue a new reminder after a confirmation has committed.
    // Rescheduling creates a different schedule_key and remains eligible.
    if (t.schedule_key && tasks.some(x=>{
      const completed=x?.data;
      return completed?.task_status==='COMPLETED' &&
        completed?.schedule_key===t.schedule_key &&
        completed?.call_result==='CONFIRMED';
    })) return {changed:false,taskId:t.task_id,terminal:true,reason:'MEETING_CONFIRMED'};
    tasks.push(wrapTask(t));
    return {taskId:t.task_id};
  });
}
export async function recordTwoTableEvent(env,meetingId,event) {
  const id=clean(event?.event_id);
  if (!id) throw Error('Journey event ID required');
  const entry = {origin:'CHUCK_RUNTIME',data:{
    ...event,event_id:id,meeting_id:responseIdForStorage(env,meetingId),
    happened_at_utc:event?.happened_at_utc||iso()
  }};
  return mutateTwoTableJourney(env,meetingId,({events})=>{
    if (events.some(x=>clean(x?.data?.event_id)===id))
      return {changed:false,eventId:id};
    events.push(entry);
    return {eventId:id};
  });
}
export async function recordNonMeetingEvent(env,responseId,event) {
  const db = dbOf(env),id=clean(event?.event_id),rid=responseIdForStorage(env,responseId);
  if (!id||!rid) throw Error('Nonmeeting event ID and QBO Response ID required');
  const json=JSON.stringify({origin:'CHUCK_RUNTIME',data:{...event,event_id:id,
    response_id:rid,happened_at_utc:event?.happened_at_utc||iso()}});
  const result=await db.prepare(
    "UPDATE qbo_records SET workflow_nonmeeting_events_json="+
    "json_insert(workflow_nonmeeting_events_json,'$[#]',json(?)) "+
    "WHERE id=? AND qbo IN ('NDA','RFQ') AND NOT EXISTS ("+
    "SELECT 1 FROM json_each(workflow_nonmeeting_events_json) e "+
    "WHERE json_extract(e.value,'$.data.event_id')=?)"
  ).bind(json,rid,id).run();
  if (affected(result)===1) return {ok:true,eventId:id,already:false};
  const row=await db.prepare(
    "SELECT id FROM qbo_records WHERE id=? AND qbo IN ('NDA','RFQ')"
  ).bind(rid).first();
  return row ? {ok:true,eventId:id,already:true}:{ok:false,reason:'not-nonmeeting'};
}
export async function changeTwoTableFollowup(env,meetingId,taskId,change) {
  const id=clean(taskId);
  if (!id) throw Error('Task ID required');
  return mutateTwoTableJourney(env,meetingId,({tasks})=>{
    const index=tasks.findIndex(x=>itemId(x)===id);
    if (index<0) return {changed:false,found:false};
    const prior=tasks[index].data;
    const update=change(prior);
    if (!update || update.changed===false) return {changed:false,found:true};
    const next=task({...prior,...update,task_id:id,meeting_id:responseIdForStorage(env,meetingId),
      updated_at_utc:iso()});
    tasks[index]={...tasks[index],data:next};
    return {found:true,task:next};
  });
}
export async function claimTwoTableReminder(env,meetingId,taskId,nowUtc=iso()) {
  const nowMs=Date.parse(nowUtc);
  if (!Number.isFinite(nowMs)) throw Error('Invalid claim time');
  const staleMs=nowMs-10*60000;
  return changeTwoTableFollowup(env,meetingId,taskId,prior=>{
    if (prior.task_status!=='PLANNED'||Number(prior.reminder_attempts||0)>=4)
      return {changed:false};
    const allowed=['NONE','QUEUED','FAILED'].includes(prior.reminder_status)||
      prior.reminder_status==='CLAIMED' &&
      Date.parse(prior.reminder_claimed_at_utc||'')<staleMs;
    if (!allowed || Date.parse(prior.due_at_utc)>nowMs+5*60000) return {changed:false};
    return {reminder_status:'CLAIMED',reminder_claimed_at_utc:nowUtc,
      reminder_attempts:Number(prior.reminder_attempts||0)+1};
  });
}
export async function completeTwoTableReminder(env,meetingId,taskId,{sent,at=iso()}={}) {
  return changeTwoTableFollowup(env,meetingId,taskId,prior=>{
    if (prior.reminder_status!=='CLAIMED') return {changed:false};
    return {reminder_status:sent?'SENT':'FAILED',
      reminder_sent_at_utc:sent?at:prior.reminder_sent_at_utc};
  });
}
export async function listDueTwoTableReminders(env,nowUtc=iso(),{limit=100}={}) {
  const n=Math.max(1,Math.min(200,Number(limit)||100));
  const results=await dbOf(env).prepare(
    "SELECT a.response_id,a.scheduled_actions_json,q.account,q.company_name,"+
    "q.prospect_name,q.actual_date,q.meeting_time,q.time_zone "+
    "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
    "WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED' "+
    "AND q.is_approved=1 AND a.next_scheduled_action_due_at_utc<=? "+
    "ORDER BY a.next_scheduled_action_due_at_utc LIMIT ?"
  ).bind(nowUtc,n).all();
  const tasks=[];
  for (const row of results?.results||[]) {
    for (const item of parseArray(row.scheduled_actions_json,'scheduled_actions_json')) {
      const t=item?.data;
      if (t?.task_status==='PLANNED' && ['NONE','QUEUED','FAILED','CLAIMED'].includes(t.reminder_status) &&
          t.due_at_utc<=nowUtc && Number(t.reminder_attempts||0)<4)
        tasks.push({meeting:row,task:t});
    }
  }
  return tasks.sort((a,b)=>a.task.due_at_utc.localeCompare(b.task.due_at_utc))
    .slice(0,n);
}
