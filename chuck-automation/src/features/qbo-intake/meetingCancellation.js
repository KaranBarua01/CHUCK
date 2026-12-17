// Shared D1-primary cancellation. Callers authenticate the acting role and
// selected meeting; this service independently guards its current revision.
import {calculateQboMeetingTime} from './meetingTime.js';
import {responseIdForStorage} from './integerRid.js';
const clean=x=>String(x??'').trim();
const norm=x=>clean(x).toLowerCase();
// Protect the fields this mutation writes, while retaining unrelated corrections
// such as an approved call-recording replacement. Recheck inside the atomic batch.
const cancellationOverrideFields="('canonical_status','verdict','event','is_cancelled','is_confirmed','is_show','is_no_show','updated_at')";
export const cancellationEnabled=env=>env?.CHUCK_QBO_DB_PRIMARY_ENABLED==='true'&&env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true';
export function closedMeetingDisposition(row){
 if(Number(row?.is_cancelled)===1||[row?.verdict,row?.canonical_status].some(v=>['cancelled','canceled'].includes(norm(v))))return 'Cancelled';
 if([row?.verdict,row?.canonical_status].some(v=>norm(v)==='declined'))return 'Declined';
 return '';
}
export function cancellationBlock(row){
 if(!row)return 'meeting-not-found';
 const closed=closedMeetingDisposition(row);
 if(closed)return closed==='Declined'?'already-declined':'already-cancelled';
 if(row.pm_update_date_utc||Number(row.is_show)===1||Number(row.is_no_show)===1||
  ['show','no show','showed','attended','completed'].includes(norm(row.canonical_status))||
  !['','rescheduled'].includes(norm(row.verdict)))return 'recorded-outcome-preserved';
 return '';
}
export function cancelPlannedMeetingTasks(tasks,at,eventId){
 return tasks.map(entry=>entry?.data?.task_status==='PLANNED'?{...entry,data:{...entry.data,task_status:'CANCELLED',updated_at_utc:at,cancelled_by_event_id:eventId}}:entry);
}
export function cancellationEvidence(row,{actor,source,requestId,at,slot,sourceRef='',observedAt=at,disposition='Cancelled'}){
 const id=String(row.id??row.response_id);
 const declined=disposition==='Declined';
 return {event_id:(declined?'meeting-decline:v1:':'meeting-cancel:v1:')+id+':'+requestId,event_type:declined?'MEETING_DECLINED':'MEETING_CANCELLED',
  response_id:id,request_id:requestId,source,source_system:source==='VIKTOR'?'VIKTOR':'CHUCK',
  actor_member_id:actor,happened_at_utc:observedAt,recorded_at_utc:at,
  schedule_key:slot,status:disposition.toUpperCase(),verdict:disposition,
  meeting:{date:row.actual_date,time:row.meeting_time,timezone:row.time_zone},
  ...(sourceRef?{source_ref:sourceRef}:{})};
}
// Run after guarded activity mutation in the SAME atomic D1 batch. Existing
// audit CHECK(guard=1) aborts the entire batch when either CAS misses.
export function cancellationMasterStatements(db,row,evidence,nextVersion,at){
 const id=String(row.id??row.response_id),before={canonical_status:row.canonical_status,
  verdict:row.verdict,event:row.event,is_show:row.is_show,is_no_show:row.is_no_show,
  is_cancelled:row.is_cancelled,is_confirmed:row.is_confirmed,updated_at:row.updated_at};
 const disposition=evidence.verdict==='Declined'?'Declined':'Cancelled',cancelled=disposition==='Cancelled'?1:0;
 const after={canonical_status:disposition,verdict:disposition,event:disposition,
  is_show:0,is_no_show:0,is_cancelled:cancelled,is_confirmed:0,updated_at:at};
 const master=db.prepare("UPDATE qbo_records SET canonical_status=?,verdict=?,event=?,is_cancelled=?,is_confirmed=0,is_show=0,is_no_show=0,updated_at=? "+
  "WHERE id=? AND qbo='Meeting' AND record_type='Meeting' AND is_approved=1 AND changes()=1 "+
  "AND updated_at IS ? AND actual_date=? AND meeting_time=? AND time_zone=? "+
  "AND COALESCE(is_cancelled,0)=0 AND COALESCE(is_show,0)=0 AND COALESCE(is_no_show,0)=0 "+
  "AND LOWER(TRIM(COALESCE(verdict,''))) IN ('','rescheduled') "+
  "AND LOWER(TRIM(COALESCE(canonical_status,''))) NOT IN ('show','no show','showed','attended','completed','cancelled','canceled','declined') "+
  "AND EXISTS(SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND a.version=? AND a.pm_update_date_utc IS NULL AND EXISTS(SELECT 1 FROM json_each(a.journey_events_json) j WHERE json_extract(j.value,'$.data.event_id')=?)) "+
  "AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives ar WHERE ar.record_id=qbo_records.id AND ar.restored_at IS NULL) "+
  "AND NOT EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=qbo_records.id AND o.active=1 AND o.field_name IN "+cancellationOverrideFields+")")
 .bind(disposition,disposition,disposition,cancelled,at,id,row.updated_at,row.actual_date,row.meeting_time,row.time_zone,nextVersion,evidence.event_id);
 const audit=db.prepare("INSERT INTO qbo_admin_action_audit(event_id,request_id,record_id,action,actor_member_id,reason,before_json,after_json,recorded_at,guard) VALUES(?,?,?,'edit',?,?,?,?,?,changes())")
 .bind(evidence.event_id,evidence.event_id,id,evidence.actor_member_id,'Explicit meeting '+disposition.toLowerCase()+' via '+evidence.source+(evidence.source_ref?'; evidence '+evidence.source_ref:''),JSON.stringify(before),JSON.stringify(after),at);
 return [master,audit];
}
export async function cancelMeeting(env,{id,actor,source,requestId,expectedVersion,expectedUpdatedAt,expectedSlot,sourceRef='',observedAt,disposition='Cancelled'}){
 if(!cancellationEnabled(env))return {ok:false,reason:'D1-primary-cancellation-disabled'};
 id=responseIdForStorage(env,id);
 if(!id||!clean(actor)||!clean(requestId)||String(requestId).length>220||
    !['Cancelled','Declined'].includes(disposition)||(disposition==='Declined'&&source!=='VIKTOR')||
    !['SLACK_PM','LYNX_PM','VIKTOR'].includes(source)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1||
    typeof expectedUpdatedAt!=='string'||!expectedUpdatedAt)return {ok:false,reason:'invalid-request'};
 const db=env.CHUCK_DATA_DB;
 const row=await db.prepare("SELECT q.*,a.version,a.pm_update_date_utc,a.journey_events_json,a.scheduled_actions_json,"+
  "EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=q.id AND o.active=1 AND o.field_name IN "+cancellationOverrideFields+") AS cancellation_protected "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' LIMIT 1").bind(id).first();
 if(!row)return {ok:false,reason:'approved-meeting-not-found'};
 const slot=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone).utc_iso;
 const events=JSON.parse(row.journey_events_json||'[]');
 const at=new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1)).toISOString();
 const evidence=cancellationEvidence(row,{actor,source,requestId,at,slot,sourceRef,observedAt:observedAt||at,disposition});
 const prior=events.find(x=>x?.data?.event_id===evidence.event_id)?.data;
 if(prior)return prior.actor_member_id===actor&&prior.source===source&&prior.schedule_key===slot&&closedMeetingDisposition(row)===disposition?
  {ok:true,already:true,verdict:disposition,eventId:evidence.event_id}:{ok:false,reason:'event-replay-conflict'};
 if(row.updated_at!==expectedUpdatedAt||Number(row.version)!==expectedVersion||(expectedSlot&&slot!==expectedSlot))return {ok:false,reason:'meeting-changed'};
 const blocked=cancellationBlock(row);
 if(blocked)return closedMeetingDisposition(row)===disposition?{ok:true,already:true,verdict:disposition,eventId:evidence.event_id}:{ok:false,reason:blocked};
 if(Number(row.cancellation_protected)===1)return {ok:false,reason:'protected-cancellation-fields'};
 if(source==='VIKTOR'&&(!expectedSlot||!sourceRef||!observedAt||
  events.some(x=>x?.data?.event_type==='RESCHEDULED'&&String(x.data.happened_at_utc)>observedAt)))return {ok:false,reason:'unverified-or-newer-reschedule'};
 const tasks=cancelPlannedMeetingTasks(JSON.parse(row.scheduled_actions_json||'[]'),at,evidence.event_id);
 events.push({origin:'CHUCK_RUNTIME',data:evidence});
 const activity=db.prepare("UPDATE qbo_activity SET journey_events_json=?,scheduled_actions_json=?,next_scheduled_action_due_at_utc=NULL,next_sdr_followup_task_id=NULL,next_sdr_followup_due_at_utc=NULL,next_sdr_followup_status=NULL,next_sdr_followup_owner_member_id=NULL,updated_at_utc=?,version=version+1 "+
  "WHERE response_id=? AND version=? AND qbo_type='Meeting' AND approval_status='APPROVED' AND pm_update_date_utc IS NULL "+
  "AND EXISTS(SELECT 1 FROM qbo_records q WHERE q.id=qbo_activity.response_id AND q.updated_at IS ? AND q.actual_date=? AND q.meeting_time=? AND q.time_zone=? AND q.is_approved=1 AND COALESCE(q.is_cancelled,0)=0)")
 .bind(JSON.stringify(events),JSON.stringify(tasks),at,id,expectedVersion,row.updated_at,row.actual_date,row.meeting_time,row.time_zone);
 try{
  const result=await db.batch([activity,...cancellationMasterStatements(db,row,evidence,expectedVersion+1,at)]);
  if(!result.every(x=>Number(x?.meta?.changes??x?.changes??0)===1))return {ok:false,reason:'cancellation-not-confirmed'};
 }catch{return {ok:false,reason:'conflict-protected-or-database-failure'};}
 return {ok:true,already:false,verdict:disposition,eventId:evidence.event_id,
  audit:{recorded_by:actor,recorded_at_utc:at,happened_at_utc:at,source}};
}
