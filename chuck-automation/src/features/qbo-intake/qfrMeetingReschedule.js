// Company-wide numeric QFR Meeting rescheduling in the existing two QBO tables.
// CHUCK owns the post-intake operational schedule; the QFR workbook remains
// the historical source. Both actual QFR refresh implementations preserve
// workflow_last_reschedule_json schedule overrides and capture source drift.
import {calculateQboMeetingTime} from './meetingTime.js';
import {isLegacyQfrMeetingId,loadApprovedLegacyMeeting} from './meetingCatalog.js';
import {loadTwoTableJourney} from './twoTableJourneyStore.js';
import {qboD1PrimaryEnabled} from '../../data/db/qbo/meetingFinder.js';
import {isClientNoShowAttempt} from './meetingOutcomeRule.js';

const clean=x=>String(x??'').trim();
const count=x=>Number(x?.meta?.changes??x?.changes??0);
const lower=x=>clean(x).toLowerCase();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export async function applyQfrMeetingReschedule(env,row,actor,form,viewId,requestIdOverride='',expectedVersion=null){
 const id=clean(row?.response_id);
 if(!isLegacyQfrMeetingId(id)||!clean(actor)||!clean(viewId))
  return {ok:false,message:'Invalid QFR Meeting or reschedule request'};
 const latest=await loadApprovedLegacyMeeting(env,id);
 if(!latest)return {ok:false,message:'Approved QFR Meeting not found'};
 const {permission,isCompletedShow}=await import('./reschedule.js');
 const perm=await permission(env,actor,latest);
 if(!perm.allowed)return {ok:false,message:'You are not authorized to reschedule this QFR Meeting'};
 const journey=await loadTwoTableJourney(env,id);
 if(!journey||journey.approval_status!=='APPROVED')
  return {ok:false,message:'Approved Meeting Journey missing'};
 const currentAttempt=['qfr',clean(latest.actual_date),clean(latest.meeting_time),clean(latest.time_zone)].join('|');
 // A 'Show (needs rescheduling)' (prospect present, client absent on this attempt) may be rescheduled.
 if(isCompletedShow(latest)&&!isClientNoShowAttempt(journey,currentAttempt))return {ok:false,message:'Completed Show Meetings cannot be rescheduled'};
 if(requestIdOverride&&journey.events.some(x=>x?.data?.request_id===requestIdOverride&&
    x?.data?.event_type==='RESCHEDULED'))
  return {ok:true,already:true,requestId:requestIdOverride,row:latest,schedule:null,identity:null};
 if(expectedVersion!==null&&journey.version!==expectedVersion)
  return {ok:false,message:'Meeting changed. Reload before rescheduling'};
 let before;
 try{before=calculateQboMeetingTime(latest.actual_date,latest.meeting_time,latest.time_zone)}
 catch{return {ok:false,message:'Current QFR meeting date/time is invalid. Correct the QFR source before rescheduling'};}
 // A PM No-Show can be rescheduled; a completed Show may not. QFR PM outcomes
 // are recorded in qbo_activity, not necessarily copied to the master.
 const attempt=['qfr',clean(latest.actual_date),clean(latest.meeting_time),clean(latest.time_zone)].join('|');
 if(journey.pm_attempt_key===attempt&&Number(journey.pm_prospect_showed)===1&&
    Number(journey.pm_client_showed)===1)
  return {ok:false,message:'Completed Show Meetings cannot be rescheduled'};
 const next=form?.converted;
 if(!next?.utc_iso||!next?.source_date||!next?.source_time||
    !next?.source_timezone||!next?.meeting_datetime_ct||!next?.meeting_datetime_ist)
  return {ok:false,message:'Verified new meeting date, time and time zone are required'};
 // QFR prospect identity stays source-owned; changing it through a schedule
 // action would bypass the existing ATL/TL identity approval system.
 if(clean(form?.prospectName)!==clean(latest.prospect_name)||
    lower(form?.prospectEmail)!==lower(latest.prospect_email))
  return {ok:false,message:'For QFR Meetings, retain the original prospect name and email. Identity corrections must be made in the official QFR process'};
 if(requestIdOverride&&!uuid.test(requestIdOverride))
  return {ok:false,message:'Invalid rescheduling request ID'};
 const requestId=requestIdOverride||crypto.randomUUID();
 if(journey.events.some(x=>x?.data?.request_id===requestId&&x?.data?.event_type==='RESCHEDULED'))
  return {ok:true,already:true,requestId,row:latest,schedule:null,identity:null};
 const scheduleChanged=before.utc_iso!==next.utc_iso||
  clean(latest.actual_date)!==next.source_date||
  clean(latest.time_zone)!==next.source_timezone;
 if(!scheduleChanged)return {ok:false,message:'No change in meeting schedule'};
 const at=new Date(Math.max(Date.now(),(Date.parse(latest.updated_at)||0)+1)).toISOString();
 const old={date:latest.actual_date,time:latest.meeting_time,timezone:latest.time_zone,
  ct:before.meeting_datetime_ct,ist:before.meeting_datetime_ist,
  status:latest.canonical_status,verdict:latest.verdict,
  is_no_show:latest.is_no_show,is_cancelled:latest.is_cancelled};
 const newSchedule={date:next.source_date,time:next.source_time,
  timezone:next.source_timezone,ct:next.meeting_datetime_ct,ist:next.meeting_datetime_ist};
 const ev={event_id:'rs-schedule:'+requestId,event_type:'RESCHEDULED',
  source:'QFR_OPERATIONAL_RESCHEDULE',source_system:'QFR',
  request_id:requestId,happened_at_utc:at,actor_member_id:actor,
  old_meeting_utc:before.utc_iso,old,new:newSchedule,
  identity_change_pending:false,qfr_refresh_run_id:latest.refresh_run_id,
  workbook_sync_required:!qboD1PrimaryEnabled(env)};
 const changed=await env.CHUCK_DATA_DB.prepare(
  "UPDATE qbo_records SET actual_date=?,meeting_time=?,time_zone=?,"+
  "meeting_datetime_ct=?,meeting_datetime_ist=?,slot_ct=?,"+
  "canonical_status='Rescheduled',is_rescheduled=1,is_show=0,is_no_show=0,"+
  "is_cancelled=0,is_confirmed=0,verdict=NULL,event='Rescheduled',"+
  "lead_days=CASE WHEN booked_date IS NOT NULL THEN "+
  "CAST(julianday(?) - julianday(booked_date) AS INTEGER) ELSE lead_days END,"+
  "workflow_last_reschedule_json=?,updated_at=? "+
  "WHERE id=? AND qbo='Meeting' AND record_type='Meeting' "+
  "AND COALESCE(refresh_run_id,'')<>'CHUCK_SLACK' "+
  "AND is_approved=1 AND approved='Yes' AND updated_at=? "+
  "AND actual_date=? AND meeting_time=? AND time_zone=? "+
  "AND ((COALESCE(is_show,0)=0 AND "+
  "LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','showed','attended','completed')) "+
  "OR EXISTS(SELECT 1 FROM qbo_activity c WHERE c.response_id=qbo_records.id AND c.qbo_type='Meeting' "+
  "AND c.pm_attempt_key=? AND c.pm_prospect_showed=1 AND c.pm_client_showed=0)) "+
  "AND EXISTS(SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id "+
  "AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND a.version=? "+
  "AND NOT (COALESCE(a.pm_attempt_key,'')=? AND COALESCE(a.pm_prospect_showed,0)=1 AND COALESCE(a.pm_client_showed,0)=1))"
 ).bind(next.source_date,next.source_time,next.source_timezone,next.meeting_datetime_ct,
  next.meeting_datetime_ist,next.slot_ct,next.source_date,JSON.stringify(ev),at,
  id,latest.updated_at,latest.actual_date,latest.meeting_time,latest.time_zone,
  attempt,journey.version,attempt).run();
 // D1 counts trigger side-effects as well as the guarded single master row.
 if(count(changed)<1)return {ok:false,message:'Meeting changed concurrently. Reopen and retry'};
 // The QFR rescheduling trigger atomically projects the old/new schedule to
 // qbo_activity, archives PM results and invalidates obsolete reminders.
 return {ok:true,row:await loadApprovedLegacyMeeting(env,id),requestId,
  schedule:{old,new:newSchedule},identity:null,sourceConfirmed:true,
  workbookSyncRequired:!qboD1PrimaryEnabled(env)};
}
