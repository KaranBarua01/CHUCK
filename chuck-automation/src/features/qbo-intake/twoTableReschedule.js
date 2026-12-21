// CHUCK-owned Meeting reschedule and prospect identity review.
 // Only qbo_records (master) + qbo_activity (Meeting journey) are written.
 // Numeric QFR meetings remain workbook-owned and non-mutable here.
import {getOrgPerson,getSdrMapping} from '../../data/db/organization/store.js';
import {isChuckSuperAdmin} from '../../admin/permissions.js';
import {isAuthorizedSdrPerson} from './commandAccess.js';
import {calculateQboMeetingTime} from './meetingTime.js';
import {isChuckMeetingRid} from './rid.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {loadTwoTableJourney,mutateTwoTableJourney} from './twoTableJourneyStore.js';
import {isClientNoShowAttempt} from './meetingOutcomeRule.js';
const clean=x=>String(x??'').trim();
const lower=x=>clean(x).toLowerCase();
const isoAfter=x=>new Date(Math.max(Date.now(),Date.parse(x||'')+1||0)).toISOString();
const changes=x=>Number(x?.meta?.changes??x?.changes??0);
const db=env=>{
 const d=env?.CHUCK_DATA_DB;
 if(!d?.prepare)throw Error('CHUCK DATA DB unavailable');return d;
};
export async function loadTwoTableRescheduleMeeting(env,id){
 id=responseIdForStorage(env,id);
 if(!id||(!integerResponseIdsEnabled(env)&&!isChuckMeetingRid(id)))return null;
 const found=await db(env).prepare(
  "SELECT q.id AS response_id,q.workflow_submission_id AS submission_id,"+
  "q.workflow_source_channel_id AS source_channel_id,"+
  "q.workflow_sdr_member_id AS sdr_member_id,"+
  "q.account,q.company_name,q.prospect_name,q.prospect_email,"+
  "q.actual_date,q.meeting_time,q.time_zone,q.meeting_datetime_ct,"+
  "q.meeting_datetime_ist,q.canonical_status,q.verdict,"+
  "q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,q.updated_at,"+
  "q.updated_at AS canonical_updated_at,q.refresh_run_id,"+
  "a.pm_prospect_showed,a.pm_client_showed,a.pm_attempt_key "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "WHERE q.id=? AND q.qbo='Meeting' AND q.record_type='Meeting' "+
  "AND q.refresh_run_id='CHUCK_SLACK' AND q.is_approved=1 "+
  "AND q.approved='Yes' AND a.qbo_type='Meeting' "+
  "AND a.approval_status='APPROVED' AND q.workflow_submission_id IS NOT NULL LIMIT 1"
 ).bind(clean(id)).first();
 return found?{...found,response_id:String(found.response_id),origin:'CHUCK'}:null;
}
const eventData=x=>{
 const d=x?.data||{};
 if(x?.origin==='qbo_intake_events'){
  let detail={};
  try{detail=JSON.parse(d.details_json||'{}')}catch{}
  return {event_id:d.event_id,event_type:d.event_type,
   actor_member_id:d.actor_member_id,happened_at_utc:d.happened_at,...detail};
 }
 return d;
};
function pendingRequest(events){
 const list=events.map(eventData), decisions=new Set(list.filter(e=>
  e.event_type==='RESCHEDULE_IDENTITY_APPROVED'||
  e.event_type==='RESCHEDULE_IDENTITY_REJECTED').map(e=>clean(e.request_id||
   (e.event_id||'').replace(/^rs-decision:/,''))));
 return list.filter(x=>
  (x.event_type==='RESCHEDULE_IDENTITY_REQUEST'||
   (x.event_type==='RESCHEDULED'&&x.identity_change_pending===true))&&
  !decisions.has(clean(x.request_id)) )
  .sort((a,b)=>String(b.happened_at_utc).localeCompare(String(a.happened_at_utc)))[0]||null;
}
const owned=async(env,actor,row,{reviewer=false}={})=>{
 const [person,map]=await Promise.all([
  getOrgPerson(env,actor).catch(()=>null),
  getSdrMapping(env,actor).catch(()=>null)
 ]);
 const pm=Number(person?.active)===1&&person?.team==='APM'&&['PM','APM'].includes(person?.role);
 const manager=Number(person?.active)===1&&(
  isChuckSuperAdmin(env,actor)||
  person.team==='SDR'&&['ATL','TL'].includes(person.role));
 const assigned=clean(row?.sdr_member_id)===clean(actor);
 const pilot=assigned&&clean(env?.CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID)===clean(actor)&&
  person?.active===1&&person?.role==='COE_ATL';
 const sdr=assigned&&(pilot||(isAuthorizedSdrPerson(person)&&map?.active===1));
 return reviewer?manager:manager||sdr||pm;
};
export async function applyTwoTableReschedule(env,row,actor,form,viewId,requestIdOverride=''){
 if(!(integerResponseIdsEnabled(env)?responseIdForStorage(env,row?.response_id):isChuckMeetingRid(row?.response_id))||!clean(actor)||!clean(viewId))
  return {ok:false,message:'Invalid Meeting or Slack request'};
 const latest=await loadTwoTableRescheduleMeeting(env,row.response_id);
 if(!latest||!await owned(env,actor,latest))
  return {ok:false,message:'Meeting is not approved or actor is unauthorized'};
 if((Number(latest.is_show)===1||/^(show|showed|attended|completed)$/i.test(clean(latest.verdict)))&&!isClientNoShowAttempt(latest))
  return {ok:false,message:'Completed Show Meetings cannot be rescheduled'};
 const before=calculateQboMeetingTime(latest.actual_date,latest.meeting_time,latest.time_zone);
 const next=form?.converted;
 if(!next?.utc_iso||!next?.source_date||!next?.source_time||!next?.source_timezone)
  return {ok:false,message:'New verified Meeting schedule is required'};
 // LYNX request IDs are stable across retries; Slack retains random request IDs.
 if(requestIdOverride){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestIdOverride))
   return {ok:false,message:'Invalid request ID'};
  const prior=await loadTwoTableJourney(env,row.response_id);
  if(prior?.events.some(e=>e?.data?.request_id===requestIdOverride&&
     ['RESCHEDULED','RESCHEDULE_IDENTITY_REQUEST'].includes(e?.data?.event_type)))
   return {ok:true,already:true,requestId:requestIdOverride,row:latest,schedule:null,identity:null};
 }
 const scheduleChanged=before.utc_iso!==next.utc_iso||
  latest.actual_date!==next.source_date||latest.time_zone!==next.source_timezone;
 const identityChanged=clean(latest.prospect_name)!==clean(form.prospectName)||
  lower(latest.prospect_email)!==lower(form.prospectEmail);
 if(!scheduleChanged&&!identityChanged)return {ok:false,message:'No Meeting changes entered'};
 if(identityChanged&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(form.prospectEmail)))
  return {ok:false,message:'New prospect email invalid'};
 const journey=await loadTwoTableJourney(env,row.response_id);
 if(!journey)return {ok:false,message:'Meeting Journey missing'};
 if(identityChanged&&pendingRequest(journey.events))
  return {ok:false,message:'A previous prospect identity request is still awaiting review'};
 const requestId=requestIdOverride||crypto.randomUUID(),at=isoAfter(latest.updated_at);
 const old={date:latest.actual_date,time:latest.meeting_time,timezone:latest.time_zone,
  ct:before.meeting_datetime_ct,ist:before.meeting_datetime_ist,status:latest.canonical_status,
  verdict:latest.verdict,is_no_show:latest.is_no_show,is_cancelled:latest.is_cancelled};
 const nextMeeting={date:next.source_date,time:next.source_time,timezone:next.source_timezone,
  ct:next.meeting_datetime_ct,ist:next.meeting_datetime_ist};
 const identity=identityChanged?{
  old_name:latest.prospect_name,old_email:latest.prospect_email,
  new_name:form.prospectName,new_email:form.prospectEmail
 }:null;
 if(scheduleChanged){
  const ev={event_id:'rs-schedule:'+requestId,event_type:'RESCHEDULED',
   request_id:requestId,happened_at_utc:at,actor_member_id:actor,
   old_meeting_utc:before.utc_iso,old,new:nextMeeting,
   identity_change_pending:identityChanged,
   ...(identity?{identity,requested_by:actor}:{})};
  const update=await db(env).prepare(
   "UPDATE qbo_records SET actual_date=?,meeting_time=?,time_zone=?,"+
   "meeting_datetime_ct=?,meeting_datetime_ist=?,slot_ct=?,"+
   "canonical_status='Rescheduled',is_rescheduled=1,is_show=0,is_no_show=0,"+
   "is_cancelled=0,is_confirmed=0,verdict=NULL,workflow_last_reschedule_json=?,updated_at=? "+
   "WHERE id=? AND refresh_run_id='CHUCK_SLACK' AND qbo='Meeting' "+
   "AND is_approved=1 AND approved='Yes' AND updated_at=? "+
   "AND actual_date=? AND meeting_time=? AND time_zone=? "+
   "AND ((COALESCE(is_show,0)=0 AND "+
   "LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','showed','attended','completed')) "+
   "OR EXISTS (SELECT 1 FROM qbo_activity c WHERE c.response_id=qbo_records.id "+
   "AND c.pm_prospect_showed=1 AND c.pm_client_showed=0)) "+
   "AND EXISTS (SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id "+
   "AND a.approval_status='APPROVED' AND a.version=?)"
  ).bind(next.source_date,next.source_time,next.source_timezone,
    next.meeting_datetime_ct,next.meeting_datetime_ist,next.slot_ct,
    JSON.stringify(ev),at,latest.response_id,latest.updated_at,
    latest.actual_date,latest.meeting_time,latest.time_zone,journey.version).run();
  // The master reschedule trigger also updates the Meeting Journey.
  if(changes(update)<1)
   return {ok:false,message:'Concurrent Meeting change. Reopen and retry.'};
 }else if(identityChanged){
  const ev={event_id:'rs-request:'+requestId,event_type:'RESCHEDULE_IDENTITY_REQUEST',
   request_id:requestId,actor_member_id:actor,requested_by:actor,
   happened_at_utc:at,...identity};
  const out=await mutateTwoTableJourney(env,latest.response_id,({events})=>{
   if(pendingRequest(events))return {changed:false,reason:'pending-identity'};
   events.push({origin:'CHUCK_RUNTIME',data:ev});
   return {eventId:ev.event_id};
  });
  if(!out.ok||out.reason==='pending-identity')
   return {ok:false,message:'Identity request could not be recorded'};
 }
 return {ok:true,row:await loadTwoTableRescheduleMeeting(env,latest.response_id),
  requestId,schedule:scheduleChanged?{old,new:nextMeeting}:null,identity};
}
export async function decideTwoTableIdentity(env,responseId,requestId,actor,approve){
 responseId=responseIdForStorage(env,responseId);
 if(!(integerResponseIdsEnabled(env)?responseId:isChuckMeetingRid(responseId))||!/^[-0-9a-f]{36}$/i.test(clean(requestId)))
  return {ok:false,message:'Invalid identity request'};
 const row=await loadTwoTableRescheduleMeeting(env,responseId);
 if(!row||!await owned(env,actor,row,{reviewer:true}))
  return {ok:false,message:'Only an authorized active ATL/TL or CHUCK administrator may review'};
 if(Number(row.is_show)===1)return {ok:false,message:'Show Meetings cannot be edited'};
 const journey=await loadTwoTableJourney(env,responseId);
 if(!journey)return {ok:false,message:'Meeting Journey unavailable'};
 const list=journey.events.map(eventData);
 const request=list.find(e=>e.request_id===requestId&&
  (e.event_type==='RESCHEDULE_IDENTITY_REQUEST'||
   (e.event_type==='RESCHEDULED'&&e.identity_change_pending===true)));
 if(!request)return {ok:false,message:'No identity change request'};
 const data=request.identity||request;
 const requester=clean(request.requested_by||request.actor_member_id);
 if(requester===actor)return {ok:false,message:'Requester cannot approve their own identity change'};
 if(list.some(x=>x.event_id==='rs-decision:'+requestId))
  return {ok:false,message:'Identity decision already recorded'};
 if(clean(row.prospect_name)!==clean(data.old_name)||
  lower(row.prospect_email)!==lower(data.old_email))
  return {ok:false,message:'Prospect identity changed; reopen review'};
 const at=isoAfter(row.updated_at);
 const decision={event_id:'rs-decision:'+requestId,
  event_type:approve?'RESCHEDULE_IDENTITY_APPROVED':'RESCHEDULE_IDENTITY_REJECTED',
  request_id:requestId,actor_member_id:actor,happened_at_utc:at,
  requested_by:requester,old_name:data.old_name,old_email:data.old_email,
  new_name:data.new_name,new_email:data.new_email};
 if(!approve){
  const result=await mutateTwoTableJourney(env,responseId,({events})=>{
   const eventsData=events.map(eventData);
   if(eventsData.some(e=>e.event_id===decision.event_id))
    return {changed:false,reason:'already-decided'};
   const saved=eventsData.find(e=>e.request_id===requestId&&
    (e.event_type==='RESCHEDULE_IDENTITY_REQUEST'||
     (e.event_type==='RESCHEDULED'&&e.identity_change_pending===true)));
   if(!saved)return {changed:false,reason:'missing-request'};
   events.push({origin:'CHUCK_RUNTIME',data:decision});
   return {eventId:decision.event_id};
  });
  return {ok:result.ok&&!result.already,
   message:result.ok&&!result.already?
    'Prospect identity change rejected. Original preserved.':'Identity decision was not recorded'};
 }
 const result=await db(env).prepare(
  "UPDATE qbo_records SET prospect_name=?,prospect_email=?,"+
  "workflow_last_identity_json=?,updated_at=? "+
  "WHERE id=? AND refresh_run_id='CHUCK_SLACK' AND qbo='Meeting' "+
  "AND is_approved=1 AND approved='Yes' AND updated_at=? "+
  "AND prospect_name=? AND LOWER(prospect_email)=LOWER(?) "+
  "AND COALESCE(is_show,0)=0 AND "+
  "LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','showed','attended','completed') "+
  "AND EXISTS (SELECT 1 FROM qbo_activity a WHERE a.response_id=qbo_records.id "+
  "AND a.version=? AND a.approval_status='APPROVED' AND "+
  "EXISTS (SELECT 1 FROM json_each(a.journey_events_json) e "+
  "WHERE json_extract(e.value,'$.data.request_id')=? AND "+
  "json_extract(e.value,'$.data.event_type') IN ('RESCHEDULE_IDENTITY_REQUEST','RESCHEDULED')) "+
  "AND NOT EXISTS (SELECT 1 FROM json_each(a.journey_events_json) e "+
  "WHERE json_extract(e.value,'$.data.event_id')=?))"
 ).bind(data.new_name,data.new_email,JSON.stringify(decision),at,
  responseId,row.updated_at,row.prospect_name,row.prospect_email,
  journey.version,requestId,decision.event_id).run();
 // The master identity-correction trigger also updates the Journey.
 if(changes(result)<1)return {ok:false,message:'Concurrent review; retry or reopen'};
 return {ok:true,message:'Prospect identity corrected and recorded.',
  row:await loadTwoTableRescheduleMeeting(env,responseId),
  notify:{id:requestId,type:'identity',
   old:{name:data.old_name,email:data.old_email},
   new:{name:data.new_name,email:data.new_email},
   actor:requester,approver:actor}};
}
