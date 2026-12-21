// CHUCK-authored Meeting PM outcomes: direct qbo_records update with one
// SQLite trigger atomically adding the immutable event and current PM fields
// to qbo_activity. Never reads qbo_tracker_test or intake event tables.
import {validateOpsMeetingOutcome} from './opsMeetingUpdateViews.js';
import {loadTwoTableJourney} from './twoTableJourneyStore.js';
import {qboIsTestOrigin} from './commandAccess.js';
import {isChuckMeetingRid} from './rid.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {meetingAttendanceVerdict} from './meetingOutcomeRule.js';

const clean=v=>String(v??'').trim();
const db=env=>{
 const d=env?.CHUCK_DATA_DB;
 if(!d?.prepare)throw Error('CHUCK D1 required');return d;
};
const isProd=(env,ch)=>!qboIsTestOrigin(env,ch);
export async function loadTwoTableOpsMeeting(env,responseId,originChannel=''){
 responseId=responseIdForStorage(env,responseId);
 if(!responseId||(!integerResponseIdsEnabled(env)&&!isChuckMeetingRid(responseId)))return null;
 const result=await db(env).prepare(
  "SELECT q.id AS response_id,q.workflow_submission_id AS submission_id,"+
  "q.workflow_source_channel_id AS source_channel_id,"+
  "q.workflow_sdr_member_id AS sdr_member_id,q.workflow_atl_member_id AS atl_member_id,"+
  "q.workflow_tl_member_id AS tl_member_id,q.account,q.company_name,"+
  "q.prospect_name,q.prospect_email,q.booked_date,q.actual_date,q.meeting_time,"+
  "q.time_zone,q.meeting_datetime_ct,q.meeting_datetime_ist,q.canonical_status,"+
  "q.verdict,q.is_show,q.is_no_show,q.is_cancelled,q.updated_at,"+
  "q.updated_at AS canonical_updated_at,a.version AS activity_version,"+
  "a.approval_status,a.journey_events_json "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "WHERE q.id=? AND q.refresh_run_id='CHUCK_SLACK' AND q.is_approved=1 "+
  "AND q.qbo='Meeting' AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' "+
  "AND q.workflow_source_channel_id IS NOT NULL LIMIT 1"
 ).bind(clean(responseId)).first();
 if(!result)return null;
 const prod=isProd(env,originChannel),test=qboIsTestOrigin(env,result.source_channel_id);
 return (prod&&!test)||(!prod&&test)?{...result,response_id:String(result.response_id),origin:'CHUCK'}:null;
}
export async function listTwoTableOpsMeetingsByDate(env,date,originChannel=''){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid CT Meeting date');
 const isLive=isProd(env,originChannel);
 const testId=clean(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
 const r=await db(env).prepare(
  "SELECT q.id AS response_id,q.account,q.company_name,q.prospect_name,"+
  "q.actual_date,q.meeting_datetime_ct,q.canonical_status "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "WHERE q.refresh_run_id='CHUCK_SLACK' AND q.qbo='Meeting' AND q.is_approved=1 "+
  "AND a.approval_status='APPROVED' AND a.qbo_type='Meeting' "+
  "AND SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10)=? "+
  (isLive?"AND q.workflow_source_channel_id<>? ":"AND q.workflow_source_channel_id=? ")+
  "ORDER BY q.meeting_datetime_ct ASC,q.id ASC LIMIT 96"
 ).bind(date,testId).all();
 return (r?.results||[]).filter(row=>integerResponseIdsEnabled(env)||isChuckMeetingRid(row.response_id)).map(row=>({...row,response_id:String(row.response_id)}));
}
const parse=value=>{try{const x=JSON.parse(value);return Array.isArray(x)?x:null}catch{return null}};
export async function readTwoTableOpsOutcomeAttempt(env,row,verifiedEvents=null){
 const supplied=verifiedEvents??(typeof row.journey_events_json==='string'?parse(row.journey_events_json):null);
 const events=Array.isArray(supplied)?supplied:(await loadTwoTableJourney(env,row.response_id))?.events;
 if(!Array.isArray(events))return {attemptKey:'original',prior:null};
 const reschedules=events.map(x=>x?.data).filter(x=>
  x?.event_type==='RESCHEDULED').sort((a,b)=>
  String(b.happened_at_utc).localeCompare(String(a.happened_at_utc)));
 const attemptKey=reschedules[0]?.event_id||'original';
 const outcomes=events.map(x=>x?.data).filter(x=>
  x?.event_type==='OPS_MEETING_OUTCOME'&&x?.attempt_key===attemptKey);
 const prior=outcomes.sort((a,b)=>
  String(b.happened_at_utc).localeCompare(String(a.happened_at_utc)))[0]||null;
 return {attemptKey,prior:prior?{
  event_id:prior.event_id,prospect_showed:Boolean(prior.prospect_showed),
  client_showed:Boolean(prior.client_showed),rating:prior.rating,
  notes:prior.notes,updated_by:prior.actor_member_id,updated_at:prior.happened_at_utc
 }:null};
}
export async function saveTwoTableOpsMeetingOutcome(env,{row,actor,viewId,attemptKey,form,originChannel=''}){
 const errs=validateOpsMeetingOutcome(form);
 if(Object.keys(errs).length)return {ok:false,reason:'validation',errors:errs};
 if(!(integerResponseIdsEnabled(env)?responseIdForStorage(env,row?.response_id):isChuckMeetingRid(row?.response_id))||!clean(actor)||!clean(viewId))
  return {ok:false,reason:'invalid-request'};
 const meeting=await loadTwoTableOpsMeeting(env,row.response_id,originChannel);
 if(!meeting)return {ok:false,reason:'not-authorized'};
 if(Number(meeting.is_cancelled)===1||/^(cancelled|canceled|declined)$/i.test(String(meeting.verdict||meeting.canonical_status||'')))return {ok:false,reason:'meeting-cancelled'};
 const eventId='ops-outcome:v1:'+meeting.submission_id+':'+clean(viewId);
 const journey=await loadTwoTableJourney(env,row.response_id);
 if(!journey)return {ok:false,reason:'meeting-not-found'};
 if(journey.events.some(x=>x?.data?.event_id===eventId))
  return {ok:true,already:true,eventId};
 const attempt=await readTwoTableOpsOutcomeAttempt(env,meeting,journey.events);
 if(attempt.attemptKey!==attemptKey)return {ok:false,reason:'rescheduled'};
 const ps=form.prospectShowed==='YES'?1:0,cs=form.clientShowed==='YES'?1:0;
 const rating=clean(form.rating)?Number(form.rating):null,notes=clean(form.notes);
 const verdict=meetingAttendanceVerdict(ps,cs);
 const now=new Date(Math.max(Date.now(),Date.parse(meeting.updated_at||'')+1||0)).toISOString();
 const audit={event_id:eventId,event_type:'OPS_MEETING_OUTCOME',
  happened_at_utc:now,actor_member_id:actor,source:'CHUCK_SLACK_OPS',
  response_id:meeting.response_id,attempt_key:attemptKey,
  prospect_showed:ps,client_showed:cs,rating,notes,
  meeting:{date:meeting.actual_date,time:meeting.meeting_time,timezone:meeting.time_zone,
   ct:meeting.meeting_datetime_ct,ist:meeting.meeting_datetime_ist},
  previous:attempt.prior?{event_id:attempt.prior.event_id,...attempt.prior}:null
 };
 const changed=await db(env).prepare(
  "UPDATE qbo_records SET verdict=?,canonical_status=?,is_show=?,is_no_show=?,"+
  "is_cancelled=0,workflow_last_pm_event_json=?,updated_at=? "+
  "WHERE id=? AND refresh_run_id='CHUCK_SLACK' AND qbo='Meeting' AND is_approved=1 "+
  "AND COALESCE(is_cancelled,0)=0 AND LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('cancelled','canceled','declined') "+
  "AND updated_at=? AND actual_date=? AND meeting_time=? AND time_zone=? "+
  "AND EXISTS (SELECT 1 FROM qbo_activity a "+
   "WHERE a.response_id=qbo_records.id AND a.approval_status='APPROVED' "+
   "AND a.version=? AND NOT EXISTS (SELECT 1 FROM json_each(a.journey_events_json) e "+
   "WHERE json_extract(e.value,'$.data.event_id')=?))"
 ).bind(verdict,verdict,verdict==='Show'?1:0,verdict==='No Show'?1:0,
   JSON.stringify(audit),now,meeting.response_id,meeting.updated_at,
   meeting.actual_date,meeting.meeting_time,meeting.time_zone,
   journey.version,eventId).run();
 // The master update also updates the Journey through a D1 trigger.
 if(Number(changed?.meta?.changes||0)<1)
  return {ok:false,reason:'stale-or-concurrent'};
 return {ok:true,already:false,eventId,audit,verdict};
}
