// Internal Meeting OPS staging moved onto the canonical Meeting Journey.
// No qbo_intake_events, chuck_meeting_ops_events, chuck_meeting_ops_followups
// or chuck_meeting_ops_stage tables are accessed in strict two-table mode.
import {loadTwoTableJourney,mutateTwoTableJourney,earliestDueUtc} from './twoTableJourneyStore.js';
const clean=v=>String(v??'').trim();
const iso=()=>new Date().toISOString();
const db=env=>{
 const d=env?.CHUCK_DATA_DB;
 if(!d?.prepare)throw Error('D1 binding missing');return d;
};
const affected=x=>Number(x?.meta?.changes??x?.changes??0);
const sourceSystem=row=>row?.refresh_run_id==='CHUCK_SLACK'?'CHUCK':'QFR';
const allowedPatch=new Set(['ops_owner_member_id','workflow_status','confirmation_status',
 'outcome_review_status','proposed_outcome','last_contact_at_utc','next_action',
 'next_action_due_at_utc','notes']);
const validDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(clean(v));
const pars=v=>{try{const a=JSON.parse(v||'{}');return a&&typeof a==='object'?a:{}}catch{return{}}};
const wrap=(data)=>({origin:'CHUCK_RUNTIME',data});
async function readMaster(env,meetingId){
 const row=await db(env).prepare(
  "SELECT q.id,q.refresh_run_id,q.updated_at,q.actual_date,q.meeting_datetime_ct "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "WHERE q.id=? AND q.qbo='Meeting' AND a.qbo_type='Meeting' LIMIT 1"
 ).bind(clean(meetingId)).first();
 if(!row)throw Error('Canonical Meeting record not found');
 return row;
}
const ident=(options)=>{
 const actionId=clean(options?.actionId),meetingId=clean(options?.meetingId),
  actorId=clean(options?.actorId);
 if(!actionId||!meetingId||!actorId||actionId.length>150||
   meetingId.length>64||actorId.length>120)
   throw Error('Valid actionId, meetingId and actorId required');
 return {actionId,meetingId,actorId};
};
export async function listTwoTableUpcomingOps(env,{startCtDate,days=7,limit=100,approvedOnly=true}={}){
 if(!validDate(startCtDate)||!Number.isInteger(days)||days<1||days>31)
  throw Error('Invalid CT date window');
 const d=new Date(startCtDate+'T12:00:00Z');
 d.setUTCDate(d.getUTCDate()+days-1);
 const maxDate=d.toISOString().slice(0,10);
 const r=await db(env).prepare(
  "SELECT q.id AS meeting_id,q.id AS response_id,q.account,q.company_name,"+
  "q.prospect_name,q.actual_date AS meeting_day_ct,q.meeting_datetime_ct,"+
  "q.canonical_status,q.is_approved,a.approval_status,a.ops_stage_json "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "WHERE q.qbo='Meeting' AND a.qbo_type='Meeting' "+
  "AND q.actual_date BETWEEN ? AND ? "+
  (approvedOnly?"AND q.is_approved=1 AND a.approval_status='APPROVED' ":"")+
  "ORDER BY q.actual_date,q.meeting_datetime_ct,q.id LIMIT ?"
 ).bind(startCtDate,maxDate,Math.min(250,Math.max(1,Number(limit)||100))).all();
 return (r?.results||[]).map(row=>({...row,...pars(row.ops_stage_json)}));
}
export async function listTwoTableOverdueFollowups(env,{asOfUtc=iso(),limit=100}={}){
 const r=await db(env).prepare(
  "SELECT q.account,q.company_name,q.actual_date,q.meeting_datetime_ct,"+
  "a.response_id AS meeting_id,j.value AS raw_task "+
  "FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id "+
  "JOIN json_each(a.scheduled_actions_json) j "+
  "WHERE a.qbo_type='Meeting' AND "+
  "json_extract(j.value,'$.data.task_status')='PLANNED' AND "+
  "json_extract(j.value,'$.data.due_at_utc')<? "+
  "ORDER BY json_extract(j.value,'$.data.due_at_utc') LIMIT ?"
 ).bind(asOfUtc,Math.min(250,Math.max(1,Number(limit)||100))).all();
 return (r?.results||[]).map(v=>({...v,...pars(v.raw_task).data}));
}
export async function readTwoTableOpsTimeline(env,meetingId,{limit=100}={}){
 const journey=await loadTwoTableJourney(env,meetingId);
 if(!journey)return [];
 const n=Math.min(250,Math.max(1,Number(limit)||100));
 return journey.events.map(x=>({...(x.data||{}),source_name:x.origin,
  meeting_id:meetingId,happened_at_utc:
    x.data?.happened_at_utc||x.data?.happened_at||x.data?.recorded_at_utc||null}))
  .sort((a,b)=>String(b.happened_at_utc).localeCompare(String(a.happened_at_utc)))
  .slice(0,n);
}
export async function recordTwoTableOpsEvent(env,options){
 const o=ident(options),master=await readMaster(env,o.meetingId);
 const source=sourceSystem(master),status=options.eventStatus||'OBSERVED';
 if(!['OBSERVED','PROPOSED','VERIFIED','REJECTED'].includes(status))
  throw Error('Invalid evidence status');
 if(source==='QFR'&&['RESCHEDULED','OUTCOME_RECORDED','OUTCOME_CORRECTED']
  .includes(options.eventType)&&status==='VERIFIED'&&!options.sourceEventId)
  throw Error('QFR verification requires source evidence');
 const id='ops:'+o.actionId;
 const result=await mutateTwoTableJourney(env,o.meetingId,({events})=>{
  if(events.some(x=>x?.data?.event_id===id))
   return {changed:false,eventId:id};
  events.push(wrap({
   event_id:id,event_type:clean(options.eventType),
   event_status:status,source_system:source,source_name:options.sourceName||'CHUCK_OPS',
   actor_member_id:o.actorId,meeting_id:o.meetingId,
   source_event_id:options.sourceEventId||null,
   related_task_id:options.taskId||null,
   old_value_json:options.before||{},new_value_json:options.after||{},
   previous_meeting_date_ct:options.previousDateCt||null,
   new_meeting_date_ct:options.newDateCt||null,
   happened_at_utc:iso(),idempotency_key:o.actionId,notes:options.notes||''
  }));
  return {eventId:id};
 });
 return {...result,already:Boolean(result.already),eventId:id};
}
export async function updateTwoTableOpsStage(env,{meetingId,actorId,actionId,patch,eventType='OPS_STATE_UPDATED'}){
 const o=ident({meetingId,actorId,actionId});
 const entries=Object.entries(patch||{});
 if(!entries.length||entries.some(([k])=>!allowedPatch.has(k)))
  throw Error('Invalid OPS state patch');
 if(patch?.outcome_review_status==='VERIFIED')
  throw Error('Verified outcomes require source-aware PM outcome');
 const master=await readMaster(env,o.meetingId);
 const eventId='ops:'+o.actionId;
 for(let a=0;a<5;a++){
  const j=await loadTwoTableJourney(env,o.meetingId);
  if(!j)return {ok:false,reason:'meeting-missing'};
  if(j.events.some(x=>x?.data?.event_id===eventId))
   return {ok:true,already:true,eventId};
  const stage=pars(j.ops_stage_json||'{}');
  const prior=Object.fromEntries(entries.map(([key])=>[key,stage[key]??null]));
  const next={...stage,...patch,meeting_id:o.meetingId,
   source_system:sourceSystem(master),source_seen_updated_at_utc:master.updated_at,
   updated_at_utc:iso()};
  const ev=wrap({event_id:eventId,event_type:eventType,event_status:'OBSERVED',
   meeting_id:o.meetingId,actor_member_id:o.actorId,
   source_system:sourceSystem(master),happened_at_utc:next.updated_at_utc,
   old_value_json:prior,new_value_json:patch,idempotency_key:o.actionId});
  const out=await db(env).prepare(
   "UPDATE qbo_activity SET ops_stage_json=?,journey_events_json=?,"+
   "updated_at_utc=?,version=version+1 "+
   "WHERE response_id=? AND qbo_type='Meeting' AND version=?"
  ).bind(JSON.stringify(next),JSON.stringify([...j.events,ev]),next.updated_at_utc,
   o.meetingId,j.version).run();
  if(affected(out)===1)return {ok:true,already:false,eventId,version:j.version+1};
 }
 return {ok:false,reason:'concurrent-update'};
}
export async function planTwoTableOpsFollowup(env,{meetingId,actorId,actionId,dueAtUtc,
 assignedMemberId='',contactTarget='PROSPECT',contactMethod='CALL',notes=''}){
 const o=ident({meetingId,actorId,actionId});
 if(!Number.isFinite(Date.parse(dueAtUtc)))throw Error('Invalid follow-up deadline');
 const master=await readMaster(env,o.meetingId),id='ops:'+o.actionId,
  taskId='followup:'+o.actionId,at=iso();
 const result=await mutateTwoTableJourney(env,o.meetingId,({tasks,events})=>{
  if(tasks.some(x=>x?.data?.task_id===taskId)||
    events.some(x=>x?.data?.event_id===id))
   return {changed:false,eventId:id,taskId};
  tasks.push(wrap({task_id:taskId,meeting_id:o.meetingId,
   contact_target:contactTarget,contact_method:contactMethod,
   assigned_member_id:assignedMemberId||null,due_at_utc:dueAtUtc,
   task_status:'PLANNED',notes,followup_stage:'MANUAL',schedule_key:'',
   reminder_status:'NONE',reminder_attempts:0,team_message_status:'NONE',
   created_at_utc:at,updated_at_utc:at}));
  events.push(wrap({event_id:id,event_type:'FOLLOWUP_PLANNED',
   event_status:'OBSERVED',source_system:sourceSystem(master),
   meeting_id:o.meetingId,actor_member_id:o.actorId,happened_at_utc:at,
   related_task_id:taskId,idempotency_key:o.actionId,
   new_value_json:{dueAtUtc,assignedMemberId,contactTarget,contactMethod,notes}}));
  return {eventId:id,taskId};
 });
 return {...result,eventId:id,taskId};
}
export async function completeTwoTableOpsFollowup(env,{meetingId,actorId,actionId,taskId,callResult,notes=''}){
 const o=ident({meetingId,actorId,actionId}),id='ops:'+o.actionId;
 const master=await readMaster(env,o.meetingId);
 const allowed=new Set(['CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED',
  'RESCHEDULE_REQUESTED','DECLINED','INFORMATION_SHARED','OTHER']);
 if(!allowed.has(callResult))throw Error('Invalid follow-up result');
 for(let attempt=0;attempt<5;attempt++){
  const j=await loadTwoTableJourney(env,o.meetingId);
  if(!j)return {ok:false,reason:'meeting-not-found'};
  if(j.events.some(x=>x?.data?.event_id===id))
   return {ok:true,already:true,eventId:id};
  const t=j.tasks.find(x=>x?.data?.task_id===taskId)?.data;
  if(!t||t.task_status!=='PLANNED')
   return {ok:false,reason:'not-pending'};
  const count=Number(j.sdr_followup_count)||0;
  if(count>=5)return {ok:false,reason:'five-attempt-limit'};
  const now=iso();
  const tasks=j.tasks.map(x=>structuredClone(x));
  const target=tasks.find(x=>x?.data?.task_id===taskId);
  Object.assign(target.data,{task_status:'COMPLETED',call_result:callResult,
   completed_at_utc:now,completed_by_member_id:o.actorId,updated_at_utc:now,
   notes:clean(notes).slice(0,2000)});
  const events=[...j.events,wrap({
   event_id:id,event_type:'FOLLOWUP_COMPLETED',meeting_id:o.meetingId,
   actor_member_id:o.actorId,source_system:sourceSystem(master),
   happened_at_utc:now,related_task_id:taskId,idempotency_key:o.actionId,
   old_value_json:{task_status:'PLANNED',due_at_utc:t.due_at_utc},
   new_value_json:{task_status:'COMPLETED',call_result:callResult,notes}
  })];
  const cols=Array.from({length:5},(_,n)=>'sdr_followup_'+(n+1)+
   '=CASE WHEN sdr_followup_count='+n+' THEN ? ELSE sdr_followup_'+(n+1)+' END').join(',');
  const entry=JSON.stringify({date:now,outcome:callResult,notes,
   actor_member_id:o.actorId,task_id:taskId,due_at_utc:t.due_at_utc});
  const u=await db(env).prepare(
   'UPDATE qbo_activity SET scheduled_actions_json=?,journey_events_json=?,'+
   'next_scheduled_action_due_at_utc=?,'+cols+','+
   'sdr_followup_count=sdr_followup_count+1,updated_at_utc=?,version=version+1 '+
   "WHERE response_id=? AND qbo_type='Meeting' AND version=? AND sdr_followup_count<5"
  ).bind(JSON.stringify(tasks),JSON.stringify(events),earliestDueUtc(tasks),
   ...Array(5).fill(entry),now,o.meetingId,j.version).run();
  if(affected(u)===1)return {ok:true,already:false,eventId:id,taskId};
 }
 return {ok:false,reason:'concurrent-update'};
}
