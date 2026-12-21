// PM outcome and corrections for numeric QFR Meetings, stored entirely
// inside the Meeting's qbo_activity row. Never modify QFR-owned qbo_records.
// CHUCK-created Meetings have their own atomic master-trigger PM handler.
import {isLegacyQfrMeetingId} from './meetingCatalog.js';
import {validateOpsMeetingOutcome} from './opsMeetingUpdateViews.js';
import {loadTwoTableJourney} from './twoTableJourneyStore.js';
import {meetingAttendanceVerdict} from './meetingOutcomeRule.js';
const clean=v=>String(v??'').trim();
export const legacyAttemptKey=row=>{
 const key=['qfr',clean(row?.actual_date),clean(row?.meeting_time),clean(row?.time_zone)].join('|');
 if(key.length<12||key.length>180)throw Error('Invalid QFR meeting attempt key');
 return key;
};
const db=env=>{
 const d=env?.CHUCK_DATA_DB;
 if(!d?.prepare)throw Error('CHUCK D1 unavailable');
 return d;
};
const historic=entry=>{
 const d=entry?.data;
 if(!d)return null;
 if(entry.origin==='meeting_outcome_ledger')return d;
 if(entry.origin==='CHUCK_RUNTIME'&&d.event_type==='OPS_QFR_OUTCOME')return d;
 return null;
};
export async function readTwoTableQfrOutcomeHistory(env,row,{limit=20}={}){
 if(!isLegacyQfrMeetingId(row?.response_id))return [];
 const journey=await loadTwoTableJourney(env,row.response_id);
 if(!journey)return [];
 const key=legacyAttemptKey(row),max=Math.max(1,Math.min(50,Number(limit)||20));
 return journey.events.map(historic).filter(x=>x&&x.source_system==='QFR'&&x.attempt_key===key)
   .sort((a,b)=>String(b.recorded_at_utc).localeCompare(String(a.recorded_at_utc))||
     String(b.event_id).localeCompare(String(a.event_id))).slice(0,max);
}
export async function readTwoTableQfrOutcomeAttempt(env,row){
 const history=await readTwoTableQfrOutcomeHistory(env,row,{limit:50});
 const corrected=new Set(history.map(x=>clean(x.previous_event_id)).filter(Boolean));
 const latest=history.find(x=>!corrected.has(x.event_id))||null;
 return {attemptKey:legacyAttemptKey(row),history,
  prior:latest?{
   event_id:latest.event_id,prospect_showed:Boolean(latest.prospect_showed),
   client_showed:Boolean(latest.client_showed),rating:latest.ops_rating,
   notes:latest.notes,updated_by:latest.recorded_by_member_id,
   updated_at:latest.recorded_at_utc
  }:null};
}
export async function saveTwoTableQfrMeetingOutcome(env,{row,actor,viewId,attemptKey,form}){
 if(!isLegacyQfrMeetingId(row?.response_id)||!clean(actor)||!clean(viewId))
   return {ok:false,reason:'invalid-request'};
 if(Number(row.is_cancelled)===1||/^(cancelled|canceled|declined)$/i.test(String(row.verdict||row.canonical_status||'')))return {ok:false,reason:'meeting-cancelled'};
 if(Object.keys(validateOpsMeetingOutcome(form)).length)
   return {ok:false,reason:'validation'};
 if(attemptKey!==legacyAttemptKey(row))
   return {ok:false,reason:'rescheduled'};
 const eventId='ops-qfr-outcome:v1:'+clean(row.response_id)+':'+clean(viewId);
 const ps=form.prospectShowed==='YES'?1:0,cs=form.clientShowed==='YES'?1:0;
 const rating=clean(form.rating)?Number(form.rating):null,notes=clean(form.notes);
 const verdict=meetingAttendanceVerdict(ps,cs);
 const database=db(env);
 for(let attempt=0;attempt<5;attempt++){
  const j=await loadTwoTableJourney(env,row.response_id);
  if(!j||j.approval_status!=='APPROVED')return {ok:false,reason:'not-approved'};
  if(j.events.some(x=>x?.data?.event_id===eventId))
    return {ok:true,already:true,eventId};
  const sameAttempt=j.events.map(historic).filter(x=>x&&x.source_system==='QFR'&&
    x.attempt_key===attemptKey);
  const corrected=new Set(sameAttempt.map(x=>clean(x.previous_event_id)).filter(Boolean));
  const prior=sameAttempt.filter(x=>!corrected.has(x.event_id))
    .sort((a,b)=>String(b.recorded_at_utc).localeCompare(String(a.recorded_at_utc)))[0]||null;
  const now=new Date().toISOString();
  const outcome={event_id:eventId,response_id:row.response_id,source_system:'QFR',
   event_type:'OPS_QFR_OUTCOME',attempt_key:attemptKey,source_event_id:eventId,
   event_kind:prior?'CORRECTION':'RECORD',
   prospect_showed:ps,client_showed:cs,verdict,ops_rating:rating,notes,
   recorded_by_member_id:actor,recorded_at_utc:now,previous_event_id:prior?.event_id||null,
   meeting_date_snapshot:row.actual_date,meeting_time_snapshot:row.meeting_time,
   time_zone_snapshot:row.time_zone};
  const events=[...j.events,{origin:'CHUCK_RUNTIME',data:outcome}];
  const oldHistory=JSON.parse(j.pm_outcome_history||'[]');
  // A prior PM state for a different attempt must also be retained.
  if(j.pm_latest_event_id)oldHistory.push({
   event_id:j.pm_latest_event_id,attempt_key:j.pm_attempt_key,
   date:j.pm_update_date_utc,prospect_showed:j.pm_prospect_showed,
   client_showed:j.pm_client_showed,rating:j.pm_rating,notes:j.pm_notes,
   actor_member_id:j.pm_actor_member_id
  });
  const result=await database.prepare(
    "UPDATE qbo_activity SET journey_events_json=?,pm_outcome_history=?,"+
    "pm_prospect_showed=?,pm_client_showed=?,pm_rating=?,pm_notes=?,"+
    "pm_update_date_utc=?,pm_attempt_key=?,pm_actor_member_id=?,"+
    "pm_latest_event_id=?,updated_at_utc=?,version=version+1 "+
    "WHERE response_id=? AND qbo_type='Meeting' AND approval_status='APPROVED' "+
    "AND version=? AND EXISTS(SELECT 1 FROM qbo_records q "+
    "WHERE q.id=qbo_activity.response_id AND q.id NOT GLOB '*[^0-9]*' "+
    "AND q.qbo='Meeting' AND q.record_type='Meeting' AND q.is_approved=1 "+
    "AND COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK' AND COALESCE(q.is_cancelled,0)=0 AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('cancelled','canceled','declined') "+
    "AND q.updated_at=? AND COALESCE(q.actual_date,'')=? "+
    "AND COALESCE(q.meeting_time,'')=? AND COALESCE(q.time_zone,'')=?)"
  ).bind(JSON.stringify(events),JSON.stringify(oldHistory),
   ps,cs,rating,notes,now,attemptKey,actor,eventId,now,
   row.response_id,j.version,row.updated_at,clean(row.actual_date),
   clean(row.meeting_time),clean(row.time_zone)).run();
  if(Number(result?.meta?.changes||0)===1)
    return {ok:true,already:false,eventId,verdict,
     audit:{prospect_showed:Boolean(ps),client_showed:Boolean(cs),rating,notes,
      recorded_by:actor,recorded_at_utc:now,previous:prior?{event_id:prior.event_id}:null}};
  const still=await database.prepare(
   "SELECT id FROM qbo_records WHERE id=? AND updated_at=? AND actual_date=? "+
   "AND meeting_time=? AND time_zone=? AND is_approved=1"
  ).bind(row.response_id,row.updated_at,row.actual_date,row.meeting_time,row.time_zone).first();
  if(!still)return {ok:false,reason:'stale-or-not-authorized'};
 }
 return {ok:false,reason:'conflict-or-database-failure'};
}
