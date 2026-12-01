// Canonical Ops Meeting result store, including QFR meeting ownership.
// Historical intake/test-tracker SQL is isolated in a non-production fixture module.
import {isChuckMeetingRid} from './rid.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {isLegacyQfrMeetingId,loadApprovedLegacyMeeting,listApprovedProductionMeetings} from './meetingCatalog.js';
import {qboIsTestOrigin} from './commandAccess.js';
import {qboCompanyRolloutEnabled} from './commandAccess.js';
import {loadTwoTableOpsMeeting,listTwoTableOpsMeetingsByDate,readTwoTableOpsOutcomeAttempt,saveTwoTableOpsMeetingOutcome} from './twoTableChuckPmOutcome.js';
const clean=x=>String(x??'').trim();
const compat=env=>typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true';
export const opsOutcomeVerdict=(prospectShowed,clientShowed)=>prospectShowed===true&&clientShowed===true?'Show':'No Show';
export const ctMeetingDate=row=>clean(row?.meeting_datetime_ct||row?.actual_date).slice(0,10);
export function opsOutcomeAudit(row,actor,value,attemptKey,prior=null){
 const rating=value.rating?Number(value.rating):null;
 return {source:'CHUCK_SLACK_OPS',response_id:row.response_id,attempt_key:attemptKey,
  meeting:{date:row.actual_date,time:row.meeting_time,timezone:row.time_zone,
   ct:row.meeting_datetime_ct||'',ist:row.meeting_datetime_ist||''},
  prospect_showed:value.prospectShowed==='YES',client_showed:value.clientShowed==='YES',
  rating,notes:clean(value.notes),
  previous:prior?{event_id:prior.event_id,prospect_showed:prior.prospect_showed,
   client_showed:prior.client_showed,rating:prior.rating,notes:prior.notes}:null,
  recorded_by:actor};
}
export async function loadOpsMeeting(env,responseId,originChannel=''){
 if(compat(env))return (await import('./opsMeetingOutcomeStore.compat.js')).loadOpsMeeting(env,responseId,originChannel);
 if(integerResponseIdsEnabled(env)){
  const id=responseIdForStorage(env,responseId);
  if(!id)return null;
  const native=await loadTwoTableOpsMeeting(env,id,originChannel);
  if(native)return native;
  if(!qboCompanyRolloutEnabled(env)||qboIsTestOrigin(env,originChannel))return null;
  return loadApprovedLegacyMeeting(env,id);
 }
 if(isLegacyQfrMeetingId(responseId)){
  if(!qboCompanyRolloutEnabled(env)||qboIsTestOrigin(env,originChannel))return null;
  return loadApprovedLegacyMeeting(env,responseId);
 }
 if(!isChuckMeetingRid(responseId))return null;
 return loadTwoTableOpsMeeting(env,responseId,originChannel);
}
export async function listOpsMeetingsByDate(env,date,originChannel=''){
 if(compat(env))return (await import('./opsMeetingOutcomeStore.compat.js')).listOpsMeetingsByDate(env,date,originChannel);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Invalid CT meeting date');
 return qboIsTestOrigin(env,originChannel)?
  listTwoTableOpsMeetingsByDate(env,date,originChannel):
  listApprovedProductionMeetings(env,date,{limit:96});
}
export async function readOpsOutcomeAttempt(env,row){
 if(compat(env))return (await import('./opsMeetingOutcomeStore.compat.js')).readOpsOutcomeAttempt(env,row);
 return readTwoTableOpsOutcomeAttempt(env,row);
}
export async function saveOpsMeetingOutcome(env,options){
 if(compat(env))return (await import('./opsMeetingOutcomeStore.compat.js')).saveOpsMeetingOutcome(env,options);
 return saveTwoTableOpsMeetingOutcome(env,options);
}
