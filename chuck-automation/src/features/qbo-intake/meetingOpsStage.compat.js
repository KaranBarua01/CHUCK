// Historical non-strict test fixture; not reachable from canonical production Worker.
// CHUCK Meeting OPS staging service (internal only).
// Operational updates and follow-up activities do NOT modify QFR/Excel or qbo_records.
// Canonical outcomes remain in existing QBO and outcome-ledger workflows.
import {
 listTwoTableUpcomingOps,listTwoTableOverdueFollowups,readTwoTableOpsTimeline,
 recordTwoTableOpsEvent,updateTwoTableOpsStage,planTwoTableOpsFollowup,
 completeTwoTableOpsFollowup
} from './twoTableOpsStage.js';
const useStrict=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';
const trim=x=>String(x??'').trim();
const requireString=(value,name)=>{const x=trim(value);if(!x)throw new Error(name+' required');return x;};
const dbOf=env=>{
  const db=env?.CHUCK_DATA_DB;
  if(!db?.prepare||!db?.batch)throw new Error('CHUCK_DATA_DB D1 binding required');
  return db;
};
const changes=row=>Number(row?.meta?.changes??row?.changes??0);
const iso=()=>new Date().toISOString();
const validDate=x=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(x))throw new Error('Expected YYYY-MM-DD CT date');
  const d=new Date(x+'T12:00:00.000Z');
  if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==x)throw new Error('Invalid CT date');
  return d;
};
export function upcomingOpsCtWindow(startCtDate,days=7){
  const d=validDate(startCtDate);
  if(!Number.isInteger(days)||days<1||days>31)throw new Error('Invalid date window');
  const end=new Date(d.getTime()+(days-1)*86400000);
  return {start:startCtDate,end:end.toISOString().slice(0,10)};
}
export function currentOpsCtDate(date=new Date()){
  const p=new Intl.DateTimeFormat('en-US',{
    timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(date);
  const get=t=>p.find(x=>x.type===t)?.value;
  return get('year')+'-'+get('month')+'-'+get('day');
}
export async function listUpcomingMeetingOps(env,{
  startCtDate=currentOpsCtDate(),days=7,limit=100,approvedOnly=true
}={}){
  const db=dbOf(env),w=upcomingOpsCtWindow(startCtDate,days);
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return listTwoTableUpcomingOps(env,{startCtDate,days,limit,approvedOnly});
  const cap=Math.min(250,Math.max(1,Math.trunc(limit)||100));
  const approved=approvedOnly?' AND is_approved=1 ':'';
  const out=await db.prepare(
    'SELECT * FROM chuck_meeting_ops_current '+
    'WHERE meeting_day_ct BETWEEN ? AND ?'+approved+
    ' ORDER BY meeting_day_ct,meeting_datetime_ct,meeting_id LIMIT ?'
  ).bind(w.start,w.end,cap).all();
  return out?.results||[];
}
export async function listOverdueMeetingFollowups(env,{
  asOfUtc=iso(),limit=100
}={}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return listTwoTableOverdueFollowups(env,{asOfUtc,limit});
  const db=dbOf(env);
  const out=await db.prepare(
    'SELECT f.*,q.account,q.company_name,q.actual_date,q.meeting_datetime_ct '+
    'FROM chuck_meeting_ops_followups f LEFT JOIN qbo_records q ON q.id=f.meeting_id '+
    "WHERE f.task_status='PLANNED' AND f.due_at_utc<? "+
    'ORDER BY f.due_at_utc,f.task_id LIMIT ?'
  ).bind(asOfUtc,Math.min(250,Math.max(1,Math.trunc(limit)||100))).all();
  return out?.results||[];
}
export async function readMeetingOpsTimeline(env,meetingId,{limit=100}={}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return readTwoTableOpsTimeline(env,meetingId,{limit});
  const db=dbOf(env),id=requireString(meetingId,'meetingId');
  const out=await db.prepare(
    'SELECT * FROM chuck_meeting_ops_timeline WHERE meeting_id=? '+
    'ORDER BY happened_at_utc DESC,event_id DESC LIMIT ?'
  ).bind(id,Math.min(250,Math.max(1,Math.trunc(limit)||100))).all();
  return out?.results||[];
}
async function sourceMeeting(db,meetingId){
  const id=requireString(meetingId,'meetingId');
  const row=await db.prepare(
    "SELECT id,refresh_run_id,updated_at,actual_date,meeting_datetime_ct "+
    "FROM qbo_records WHERE id=? AND qbo='Meeting' LIMIT 1"
  ).bind(id).first();
  if(!row)throw new Error('Canonical Meeting record not found');
  return {...row,sourceSystem:row.refresh_run_id==='CHUCK_SLACK'?'CHUCK':'QFR'};
}
function initialize(db,row,at){
  return db.prepare('INSERT OR IGNORE INTO chuck_meeting_ops_stage '+
    '(meeting_id,source_system,source_seen_updated_at_utc,created_at_utc,updated_at_utc) '+
    'VALUES (?,?,?,?,?)'
  ).bind(row.id,row.sourceSystem,row.updated_at,at,at);
}
const eventInsertSql=
  'INSERT INTO chuck_meeting_ops_events ('+
  'event_id,meeting_id,source_system,event_type,event_status,actor_member_id,'+
  'source_name,source_event_id,related_task_id,old_value_json,new_value_json,'+
  'previous_meeting_date_ct,new_meeting_date_ct,happened_at_utc,idempotency_key,notes) '+
  'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)';
const eventValues=o=>[
  o.eventId,o.meetingId,o.sourceSystem,o.eventType,o.eventStatus||'OBSERVED',
  o.actorId||'',o.sourceName||'CHUCK_OPS',o.sourceEventId||null,
  o.taskId||null,JSON.stringify(o.before||{}),JSON.stringify(o.after||{}),
  o.previousDateCt||null,o.newDateCt||null,o.at,o.actionId,o.notes||''
];
async function priorAction(db,actionId){
  return db.prepare('SELECT event_id FROM chuck_meeting_ops_events '+
    'WHERE idempotency_key=? LIMIT 1').bind(actionId).first();
}
async function applyBatch(db,statements){
  return db.batch(statements);
}
function checkAction(o){
  const actionId=requireString(o.actionId,'actionId');
  const meetingId=requireString(o.meetingId,'meetingId');
  const actorId=requireString(o.actorId,'actorId');
  if(actionId.length>150||meetingId.length>64||actorId.length>120)
    throw new Error('Identifier too long');
  return {actionId,meetingId,actorId};
}
// Store an OPS event without claiming a change to the authoritative meeting.
// Use PROPOSED for any not-yet-reconciled source-owned schedule/outcome request.
export async function recordMeetingOpsEvent(env,options){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return recordTwoTableOpsEvent(env,options);
  const db=dbOf(env),o=checkAction(options);
  const earlier=await priorAction(db,o.actionId);
  if(earlier)return {ok:true,already:true,eventId:earlier.event_id};
  const source=await sourceMeeting(db,o.meetingId),at=iso();
  const eventId='ops:'+o.actionId;
  const event={
    ...options,...o,eventId,at,sourceSystem:source.sourceSystem,
    eventType:requireString(options.eventType,'eventType'),
    eventStatus:options.eventStatus||'OBSERVED'
  };
  if(!['OBSERVED','PROPOSED','VERIFIED','REJECTED'].includes(event.eventStatus))
    throw new Error('Invalid event status');
  if(source.sourceSystem==='QFR'&&
     ['RESCHEDULED','OUTCOME_RECORDED','OUTCOME_CORRECTED'].includes(event.eventType)&&
     event.eventStatus==='VERIFIED'&&!event.sourceEventId)
    throw new Error('QFR verification requires an authoritative source event');
  const result=await applyBatch(db,[
    initialize(db,source,at),db.prepare(eventInsertSql).bind(...eventValues(event))
  ]);
  if(changes(result[1])!==1)throw new Error('OPS event insertion failed');
  return {ok:true,already:false,eventId};
}
const writable=new Set([
  'ops_owner_member_id','workflow_status','confirmation_status',
  'outcome_review_status','proposed_outcome','last_contact_at_utc',
  'next_action','next_action_due_at_utc','notes'
]);
// Staging-only state change plus immutable before/after event in one D1 batch.
export async function updateMeetingOpsStage(env,{
  meetingId,actorId,actionId,patch,eventType='OPS_STATE_UPDATED'
}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return updateTwoTableOpsStage(env,{meetingId,actorId,actionId,patch,eventType});
  const db=dbOf(env),o=checkAction({meetingId,actorId,actionId});
  const earlier=await priorAction(db,o.actionId);
  if(earlier)return {ok:true,already:true,eventId:earlier.event_id};
  const entries=Object.entries(patch||{});
  if(!entries.length||entries.some(([k])=>!writable.has(k)))
    throw new Error('Empty or disallowed OPS stage patch');
  if(patch.outcome_review_status==='VERIFIED')
    throw new Error('Verified outcomes require source-aware outcome approval');
  const source=await sourceMeeting(db,o.meetingId);
  const previous=await db.prepare('SELECT * FROM chuck_meeting_ops_stage WHERE meeting_id=?')
    .bind(o.meetingId).first();
  if(previous&&previous.source_system!==source.sourceSystem)
    throw new Error('OPS source ownership changed; reconcile before updating');
  const at=iso(),version=Number(previous?.version||1);
  const updateSql='UPDATE chuck_meeting_ops_stage SET '+
    entries.map(([k])=>k+'=?').join(',')+
    ',updated_at_utc=?,source_seen_updated_at_utc=?,version=version+1 '+
    'WHERE meeting_id=? AND version=?';
  const eventId='ops:'+o.actionId;
  const oldValues=Object.fromEntries(entries.map(([k])=>[k,previous?.[k]??null]));
  const event={
    ...o,eventId,eventType,eventStatus:'OBSERVED',at,
    sourceSystem:source.sourceSystem,sourceName:'CHUCK_OPS',
    before:oldValues,after:Object.fromEntries(entries)
  };
  // The conditional audit INSERT has no row if the guarded UPDATE lost a race.
  const auditSql=eventInsertSql.replace('VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    'SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS ('+
    'SELECT 1 FROM chuck_meeting_ops_stage WHERE meeting_id=? AND version=? AND updated_at_utc=?)');
  const result=await applyBatch(db,[
    initialize(db,source,at),
    db.prepare(updateSql).bind(...entries.map(([,v])=>v),at,source.updated_at,
      o.meetingId,version),
    db.prepare(auditSql).bind(...eventValues(event),o.meetingId,version+1,at)
  ]);
  if(changes(result[1])!==1||changes(result[2])!==1)
    return {ok:false,reason:'concurrent-update'};
  return {ok:true,already:false,eventId,version:version+1};
}
export async function planMeetingFollowup(env,{
  meetingId,actorId,actionId,dueAtUtc,assignedMemberId='',
  contactTarget='PROSPECT',contactMethod='CALL',notes=''
}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return planTwoTableOpsFollowup(env,{meetingId,actorId,actionId,
    dueAtUtc,assignedMemberId,contactTarget,contactMethod,notes});
  const db=dbOf(env),o=checkAction({meetingId,actorId,actionId});
  if(!Number.isFinite(Date.parse(dueAtUtc)))throw new Error('Invalid follow-up date');
  const earlier=await priorAction(db,o.actionId);
  if(earlier)return {ok:true,already:true,eventId:earlier.event_id,
    taskId:'followup:'+o.actionId};
  const source=await sourceMeeting(db,o.meetingId),at=iso(),
    taskId='followup:'+o.actionId,eventId='ops:'+o.actionId;
  const row={
    ...o,eventId,eventType:'FOLLOWUP_PLANNED',eventStatus:'OBSERVED',at,
    sourceSystem:source.sourceSystem,sourceName:'CHUCK_OPS',taskId,
    after:{dueAtUtc,assignedMemberId,contactTarget,contactMethod,notes}
  };
  const result=await applyBatch(db,[
    initialize(db,source,at),
    db.prepare('INSERT INTO chuck_meeting_ops_followups ('+
      'task_id,meeting_id,contact_target,contact_method,assigned_member_id,'+
      'due_at_utc,task_status,notes,created_at_utc,updated_at_utc) '+
      "VALUES (?,?,?,?,?,?,'PLANNED',?,?,?)"
    ).bind(taskId,o.meetingId,contactTarget,contactMethod,assignedMemberId,
      dueAtUtc,notes,at,at),
    db.prepare(eventInsertSql).bind(...eventValues(row))
  ]);
  if(changes(result[1])!==1||changes(result[2])!==1)
    throw new Error('Follow-up creation failed');
  return {ok:true,already:false,eventId,taskId};
}
export async function completeMeetingFollowup(env,{
  meetingId,actorId,actionId,taskId,callResult,notes=''
}){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || useStrict(env)))return completeTwoTableOpsFollowup(env,{meetingId,actorId,actionId,taskId,callResult,notes});
  const db=dbOf(env),o=checkAction({meetingId,actorId,actionId});
  const t=requireString(taskId,'taskId');
  const earlier=await priorAction(db,o.actionId);
  if(earlier)return {ok:true,already:true,eventId:earlier.event_id};
  const task=await db.prepare(
    'SELECT * FROM chuck_meeting_ops_followups WHERE task_id=? AND meeting_id=?'
  ).bind(t,o.meetingId).first();
  if(!task)throw new Error('Follow-up task does not exist');
  if(task.task_status!=='PLANNED')return {ok:false,reason:'not-pending'};
  const source=await sourceMeeting(db,o.meetingId),at=iso(),
    eventId='ops:'+o.actionId;
  const event={
    ...o,eventId,eventType:'FOLLOWUP_COMPLETED',eventStatus:'OBSERVED',
    at,sourceSystem:source.sourceSystem,sourceName:'CHUCK_OPS',taskId:t,
    before:{status:task.task_status,dueAtUtc:task.due_at_utc},
    after:{status:'COMPLETED',callResult,notes}
  };
  const auditedSql=eventInsertSql.replace('VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    'SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS ('+
    'SELECT 1 FROM chuck_meeting_ops_followups WHERE task_id=? AND meeting_id=? '+
    'AND task_status=\'COMPLETED\' AND completed_at_utc=?)');
  const result=await applyBatch(db,[
    db.prepare('UPDATE chuck_meeting_ops_followups SET '+
      "task_status='COMPLETED',call_result=?,completed_at_utc=?,"+
      "completed_by_member_id=?,notes=?,updated_at_utc=? "+
      "WHERE task_id=? AND meeting_id=? AND task_status='PLANNED'"
    ).bind(callResult,at,o.actorId,notes,at,t,o.meetingId),
    db.prepare(auditedSql).bind(...eventValues(event),t,o.meetingId,at)
  ]);
  if(changes(result[0])!==1||changes(result[1])!==1)
    return {ok:false,reason:'concurrent-update'};
  return {ok:true,already:false,eventId,taskId:t};
}
