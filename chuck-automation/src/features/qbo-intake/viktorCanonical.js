// Narrow adapter to the existing master-status/reschedule trigger contract.
// Evidence must have been saved first; independently gated, no human actor spoof.
import {calculateQboMeetingTime, QBO_TIME_ZONES} from './meetingTime.js';
import {compareSdrViktor,syncMode} from './viktorSyncContract.js';
import {pmFinished} from './viktorDiscrepancyState.js';
import {cancelMeeting,closedMeetingDisposition} from './meetingCancellation.js';
const changed=x=>Number(x?.meta?.changes??x?.changes??0);
export function convertVerifiedNewSlot(utc,zone){
 if(!Object.hasOwn(QBO_TIME_ZONES,zone)||!Number.isFinite(Date.parse(utc)))return null;
 const p={};
 for(const x of new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utc)))if(x.type!=='literal')p[x.type]=x.value;
 try{
  const r=calculateQboMeetingTime(p.year+'-'+p.month+'-'+p.day,p.hour+':'+p.minute,zone);
  return r.utc_iso===utc?r:null;
 }catch{return null}
}
export function canApplyCanonical(row,event,events){
 if((pmFinished(row)&&!(closedMeetingDisposition(row)==='Declined'&&event.status==='RESCHEDULED'&&!row.pm_update_date_utc&&Number(row.is_show)!==1&&Number(row.is_no_show)!==1))||event.category!=='MEETING'||!['CANCELLED','RESCHEDULED'].includes(event.status)||event.source!=='CALENDAR'||event.calendar_verified!==true||!event.calendar_event_id)return false;
 const attempt=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone).utc_iso;
 if(attempt!==event.meeting_at_utc||compareSdrViktor(events,attempt))return false;
 const relevant=events.map(x=>x?.data).filter(e=>e?.event_type==='VIKTOR_MEETING_UPDATE'&&e.schedule_key===attempt);
 // Any later/equal-time competing meeting fact blocks automatic writes.
 if(relevant.some(e=>e.external_event_id!==event.event_id&&e.category==='MEETING'&&e.happened_at_utc>=event.observed_at_utc))return false;
 const corrected=new Set(relevant.filter(e=>e.category==='VERIFICATION'&&['CORRECTED','RESOLVED'].includes(e.status)).map(e=>e.correction_event_id));
 if(corrected.has(event.event_id)||relevant.some(e=>e.category==='VERIFICATION'&&['CONFLICT','UNVERIFIED'].includes(e.status)&&!corrected.has(e.external_event_id)))return false;
 return relevant.some(e=>e.external_event_id===event.event_id);
}
// A validated compact decline concerns the original booked prospect, not an
// additional attendee. The stored identity and exact current attempt must
// agree; newer acceptance, reschedule, confirmation or correction blocks it.
export function verifiedProspectDecline(row,event,identity,events){
 if(!identity||identity.legacy||identity.actor!==identity.prospect||event.category!=='INVITATION'||event.status!=='DECLINED'||event.party!=='PROSPECT'||!['EMAIL','CALENDAR'].includes(event.source)||event.observation_basis||!event.source_ref)return false;
 if(pmFinished(row)||closedMeetingDisposition(row))return false;
 const attempt=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone).utc_iso;
 if(attempt!==event.meeting_at_utc||compareSdrViktor(events,attempt))return false;
 const observed=Date.parse(event.observed_at_utc);
 if(!Number.isFinite(observed))return false;
 const e=events.map(x=>x?.data).filter(Boolean);
 const saved=e.find(x=>x.event_type==='VIKTOR_MEETING_UPDATE'&&x.external_event_id===event.event_id&&x.schedule_key===attempt&&x.history_only!==true&&x.viktor_identity?.actor===identity.actor&&x.viktor_identity?.prospect===identity.prospect);
 if(!saved)return false;
 if(e.some(x=>x.event_type==='RESCHEDULED'&&Date.parse(x.happened_at_utc)>observed))return false;
 if(e.some(x=>x.schedule_key===attempt&&((x.event_type==='VIKTOR_MEETING_UPDATE'&&x.correction_event_id===event.event_id&&['CORRECTED','RESOLVED'].includes(x.status))||(x.event_type==='VIKTOR_MEETING_UPDATE'&&x.category==='VERIFICATION'&&['CONFLICT','UNVERIFIED'].includes(x.status)))))return false;
 return !e.some(x=>x.schedule_key===attempt&&x.external_event_id!==event.event_id&&Date.parse(x.happened_at_utc)>=observed&&((x.event_type==='SDR_FOLLOWUP_UPDATE'&&['CONFIRMED','RESCHEDULE_REQUESTED','CANCELLED'].includes(x.status))||(x.event_type==='VIKTOR_MEETING_UPDATE'&&['PROSPECT','BOTH'].includes(x.party)&&['ACCEPTED','CONFIRMED','RESCHEDULE_REQUESTED','RESCHEDULED','CANCELLED'].includes(x.status))));
}
export async function applyVerifiedViktorDecline(env,event,identity,expectedMasterUpdatedAt){
 if(syncMode(env)!=='live'||typeof expectedMasterUpdatedAt!=='string')return {applied:false,reason:'decline-evidence-only'};
 const row=await env.CHUCK_DATA_DB.prepare("SELECT q.*,a.version,a.pm_update_date_utc,a.journey_events_json FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' LIMIT 1").bind(event.response_id).first();
 if(!row||row.updated_at!==expectedMasterUpdatedAt)return {applied:false,reason:'identity-snapshot-changed'};
 if(!verifiedProspectDecline(row,event,identity,JSON.parse(row.journey_events_json||'[]')))return {applied:false,reason:'decline-evidence-only-unverified-or-closed'};
 const result=await cancelMeeting(env,{id:row.id,actor:'U0C0FJBDRGC',source:'VIKTOR',requestId:'viktor-'+event.event_id,expectedVersion:Number(row.version),expectedUpdatedAt:row.updated_at,expectedSlot:event.meeting_at_utc,sourceRef:event.source_ref,observedAt:event.observed_at_utc,disposition:'Declined'});
 return {applied:result.ok&&!result.already,reason:result.ok?'declined':result.reason};
}
export async function applyVerifiedViktorCanonical(env,event,{sameEventMove=false,verifiedCancellation=false,expectedMasterUpdatedAt=undefined}={}){
 // A compact move is explicitly verified by the authenticated Viktor
 // calendar watcher. This internal path enables RESCHEDULED only; the
 // independently gated rich JSON cancellation path stays disabled.
 const compactMove=sameEventMove&&event?.status==='RESCHEDULED'&&event.source==='CALENDAR'&&event.calendar_verified===true&&event.calendar_event_id===event.source_ref;
 const compactCancel=verifiedCancellation&&event?.status==='CANCELLED'&&event.party==='BOTH'&&event.source==='CALENDAR'&&event.calendar_verified===true&&event.calendar_event_id===event.source_ref&&!event.observation_basis&&typeof expectedMasterUpdatedAt==='string';
 if(verifiedCancellation&&(!compactCancel||env.CHUCK_VIKTOR_VERIFIED_CANCELLATIONS_ENABLED!=='true'))return {applied:false,reason:'cancellation-evidence-only'};
 if(syncMode(env)!=='live'||(!compactMove&&!compactCancel&&env.CHUCK_VIKTOR_CANONICAL_WRITES_ENABLED!=='true')||event?.category!=='MEETING'||!['CANCELLED','RESCHEDULED'].includes(event.status))return {applied:false,reason:'disabled-or-evidence-only'};
 const db=env.CHUCK_DATA_DB;
 for(let n=0;n<4;n++){
  const row=await db.prepare("SELECT q.*,a.version,a.pm_update_date_utc,a.journey_events_json FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' LIMIT 1").bind(event.response_id).first();
  if(!row)return {applied:false,reason:'meeting-not-found'};
  // A v2 identity check is bound to the exact master revision that was read.
  if(expectedMasterUpdatedAt!==undefined&&row.updated_at!==expectedMasterUpdatedAt)return {applied:false,reason:'identity-snapshot-changed'};
  const events=JSON.parse(row.journey_events_json||'[]');
  if(compactMove){
   const current=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone).utc_iso;
   if(current===event.new_meeting_at_utc)return {applied:false,reason:'already-rescheduled'};
   if(Number(row.is_cancelled)===1||/^(cancelled|canceled)$/i.test(String(row.verdict||row.canonical_status||'')))return {applied:false,reason:'human-cancellation-preserved'};
   // A repeated stable ID must never execute twice, even if a later
   // human edit has brought the slot back to the old start.
   if(events.some(x=>x?.data?.event_id==='mis-reschedule:'+event.event_id))return {applied:false,reason:'already-rescheduled'};
   const newerHumanMove=events.some(x=>['RESCHEDULED','MEETING_DECLINED'].includes(x?.data?.event_type)&&String(x.data.happened_at_utc)>=event.observed_at_utc);
   if(newerHumanMove)return {applied:false,reason:'newer-reschedule-preserved'};
  }
  let allowed=false;try{allowed=canApplyCanonical(row,event,events)}catch{}
  if(!allowed)return {applied:false,reason:'unverified-stale-conflicting-or-pm-outcome'};
  const before=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone);
  const at=new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1)).toISOString();
  const guard=" WHERE id=? AND qbo='Meeting' AND record_type='Meeting' AND is_approved=1 AND updated_at IS ? AND actual_date=? AND meeting_time=? AND time_zone=? AND COALESCE(is_show,0)=0 AND COALESCE(is_no_show,0)=0 AND LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','no show','completed') AND EXISTS(SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND a.version=? AND a.pm_update_date_utc IS NULL) AND NOT EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=qbo_records.id AND o.active=1)";
  const args=[row.id,row.updated_at,row.actual_date,row.meeting_time,row.time_zone,row.version];
  let stmt;
  if(event.status==='CANCELLED'){
   if(Number(row.is_cancelled)===1)return {applied:false,reason:'already-cancelled'};
   const laterAcceptance=events.some(x=>x?.data?.event_type==='VIKTOR_MEETING_UPDATE'&&x.data.schedule_key===before.utc_iso&&x.data.category==='INVITATION'&&x.data.status==='ACCEPTED'&&String(x.data.happened_at_utc)>=event.observed_at_utc);
   if(laterAcceptance)return {applied:false,reason:'newer-acceptance-preserved'};
   const result=await cancelMeeting(env,{id:row.id,actor:'U0C0FJBDRGC',source:'VIKTOR',requestId:'viktor-'+event.event_id,expectedVersion:Number(row.version),expectedUpdatedAt:row.updated_at,expectedSlot:before.utc_iso,sourceRef:event.source_ref,observedAt:event.observed_at_utc});
   return {applied:result.ok&&!result.already,reason:result.ok?(result.already?'already-cancelled':'CANCELLED'):result.reason};
  }else{
   const next=convertVerifiedNewSlot(event.new_meeting_at_utc,row.time_zone);
   if(!next||next.utc_iso===before.utc_iso)return {applied:false,reason:'invalid-new-slot'};
   const old={date:row.actual_date,time:row.meeting_time,timezone:row.time_zone,ct:before.meeting_datetime_ct,ist:before.meeting_datetime_ist,status:row.canonical_status,verdict:row.verdict,is_no_show:row.is_no_show,is_cancelled:row.is_cancelled};
   const nextSchedule={date:next.source_date,time:next.source_time,timezone:next.source_timezone,ct:next.meeting_datetime_ct,ist:next.meeting_datetime_ist};
   const audit={event_id:'mis-reschedule:'+event.event_id,event_type:'RESCHEDULED',source:'VIKTOR_CALENDAR',source_system:'VIKTOR',actor_member_id:'U0C0FJBDRGC',request_id:'mis:'+event.event_id,happened_at_utc:at,old_meeting_utc:before.utc_iso,old,new:nextSchedule,identity_change_pending:false,source_ref:event.source_ref,workbook_sync_required:false};
   // Existing CHUCK and QFR triggers project this audited master write to
   // reschedule history and invalidate only the old attempt's reminders.
   stmt=db.prepare("UPDATE qbo_records SET actual_date=?,meeting_time=?,time_zone=?,meeting_datetime_ct=?,meeting_datetime_ist=?,slot_ct=?,canonical_status='Rescheduled',is_rescheduled=1,is_show=0,is_no_show=0,is_cancelled=0,is_confirmed=0,invite_accepted=NULL,verdict=NULL,event='Rescheduled',lead_days=CASE WHEN booked_date IS NOT NULL THEN CAST(julianday(?) - julianday(booked_date) AS INTEGER) ELSE lead_days END,workflow_last_reschedule_json=?,updated_at=?"+guard).bind(next.source_date,next.source_time,next.source_timezone,next.meeting_datetime_ct,next.meeting_datetime_ist,next.slot_ct,next.source_date,JSON.stringify(audit),at,...args);
  }
  if(changed(await stmt.run())>0)return {applied:true,reason:event.status};
 }
 return {applied:false,reason:'canonical-guard-rejected'};
}
