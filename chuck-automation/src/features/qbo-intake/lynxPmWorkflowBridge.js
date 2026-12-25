/**
 * Private LYNX PM adapter. This routes authenticated LYNX PM actions into the
 * SAME CHUCK workflow functions used by /ops-meeting-update and /qbo-reschedule.
 * No public Slack impersonation, no QFR workbook mutation, no alternate audit.
 */
import {getOrgPerson} from '../../data/db/organization/store.js';
import {assignPmMeeting,validatePmAssignment} from './pmMeetingAssignment.js';
import {isAuthorizedOpsPerson,isAuthorizedSdrPerson} from './commandAccess.js';
import {loadOpsMeeting,readOpsOutcomeAttempt,saveOpsMeetingOutcome} from './opsMeetingOutcomeStore.js';
import {legacyOutcomeLedgerEnabled,readLegacyOutcomeAttempt,saveLegacyMeetingOutcome} from './meetingOutcomeLedger.js';
import {postLegacyOutcomeNotification,postOpsOutcomeReply} from './opsMeetingUpdate.js';
import {loadTwoTableRescheduleMeeting,applyTwoTableReschedule} from './twoTableReschedule.js';
import {calculateQboMeetingTime,normalizeQboClock,qboMeetingDateIssue} from './meetingTime.js';
import {notifyChanges,requestIdentityApproval,permission} from './reschedule.js';
import {isLegacyQfrMeetingId,isLegacyMeetingRow,loadApprovedLegacyMeeting} from './meetingCatalog.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {applyQfrMeetingReschedule} from './qfrMeetingReschedule.js';
import {isChuckMeetingRid} from './rid.js';
import {handleStorySdrFollowup} from './lynxSdrFollowupBridge.js';
import {handleAtlQboBridge} from './atlQboBridge.js';
import {cancelMeeting} from './meetingCancellation.js';
import {meetingAttendanceOutcome,meetingAttendanceVerdict} from './meetingOutcomeRule.js';

const clean=x=>String(x??'').trim();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const member=/^[UW][A-Z0-9]{8,16}$/;
const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const answer=(status,data)=>Response.json({ok:status===200,...data},{status,headers:noStore});
function equalSecret(expected,provided){
 if(typeof expected!=='string'||expected.length<32||typeof provided!=='string')return false;
 const a=new TextEncoder().encode(expected),b=new TextEncoder().encode(provided);
 let different=a.length^b.length;
 for(let i=0;i<Math.max(a.length,b.length);i++)different|=(a[i]||0)^(b[i]||0);
 return different===0;
}
const exactly=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&
 Object.keys(object).length===keys.length&&
 Object.keys(object).every(k=>keys.includes(k));
const common=['id','actor','requestId','expectedVersion','expectedUpdatedAt'];
const outcomeKeys=[...common,'prospectShowed','clientShowed','rating','notes'];
const rescheduleKeys=[...common,'newDate','newClock','newAmpm','newZone','prospectName','prospectEmail'];
export const validPmBridgeInput=(x,mode)=>{
 const keys=mode==='cancel'?common:mode==='outcome'?outcomeKeys:rescheduleKeys;
 return exactly(x,keys)&&(isLegacyQfrMeetingId(x.id)||isChuckMeetingRid(x.id))&&
 member.test(x.actor)&&uuid.test(x.requestId)&&
 Number.isSafeInteger(x.expectedVersion)&&x.expectedVersion>0&&
 typeof x.expectedUpdatedAt==='string'&&x.expectedUpdatedAt.length>0&&x.expectedUpdatedAt.length<80;
};
function notify(ctx,task){
 const result=Promise.resolve().then(task).catch(e=>
  console.warn('LYNX PM postcommit notification failed',clean(e?.message||e).slice(0,170)));
 if(typeof ctx?.waitUntil==='function')ctx.waitUntil(result);
 else return result;
}
export async function handleLynxPmWorkflow(request,env,ctx){
 const url=new URL(request.url),suffix=url.pathname.slice('/internal/lynx-pm/'.length);
 const storySdr=suffix==='sdr-reschedule';
 const atlQbo=['atl-qbo-recording','atl-qbo-replace-recording','atl-qbo-sync'].includes(suffix);
 if(!atlQbo&&!['outcome','reschedule','cancel','assign','sdr-reschedule','sdr-followup-detail','sdr-followup'].includes(suffix))return answer(404,{error:'Unknown PM action'});
 if(request.method!=='POST')return answer(405,{error:'Method not allowed'});
 if(env.CHUCK_LYNX_PM_WORKFLOWS_ENABLED!=='true')return answer(404,{error:'PM integration unavailable'});
 const provided=(request.headers.get('authorization')||'').replace(/^Bearer /,'');
 if(!equalSecret(env.LYNX_ADMIN_BRIDGE_TOKEN,provided))
  return answer(403,{error:'PM integration authentication required'});
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))
  return answer(415,{error:'JSON required'});
 if(atlQbo&&env.CHUCK_LYNX_ATL_QBO_ENABLED!=='true')return answer(404,{error:'ATL QBO integration unavailable'});
 if(Number(request.headers.get('content-length')||0)>4800)
  return answer(413,{error:'Request exceeds size limit'});
 let input;
 try{
  const body=await request.text();
  if(body.length>4800)return answer(413,{error:'Request exceeds size limit'});
  input=JSON.parse(body);
 }catch{return answer(400,{error:'Invalid request JSON'});}
 if(atlQbo){
  try{return await handleAtlQboBridge(env,input,suffix.slice('atl-qbo-'.length),request.headers.get('Range')||'');}
  catch{return answer(503,{error:'ATL QBO service unavailable; verify the current record before retrying'});}
 }
 if(suffix==='sdr-followup-detail'||suffix==='sdr-followup'){
  const result=await handleStorySdrFollowup(env,input,suffix==='sdr-followup-detail',ctx).catch(()=>({status:503,body:{error:'Follow-up service unavailable; reload before retrying.'}}));
  return answer(result.status,result.body);
 }
 if(suffix==='assign'){
  if(!validatePmAssignment(input))return answer(400,{error:'Unexpected or invalid PM assignment fields'});
  const result=await assignPmMeeting(env,input);
  return answer(result.status,result.body);
 }
 if(!validPmBridgeInput(input,suffix))
  return answer(400,{error:'Unexpected or invalid PM action fields'});
 // The browser's role is not trusted. Resolve CHUCK's own organization directory.
 const person=await getOrgPerson(env,input.actor).catch(()=>null);
 // ATL managers already have the native CHUCK reschedule authority. Expose
 // only that operation to verified ATL actors in the LYNX bridge.
 const atlReschedule=suffix==='reschedule'&&Number(person?.active)===1&&person?.team==='SDR'&&person?.role==='ATL';
 if(storySdr?!isAuthorizedSdrPerson(person):!isAuthorizedOpsPerson(person)&&!atlReschedule)
  return answer(403,{error:storySdr?'An active SDR role is required':suffix==='reschedule'?'An active PM/APM or SDR ATL role is required':'An active PM/APM role is required'});
 const integerIds=integerResponseIdsEnabled(env);
 if(integerIds)input.id=responseIdForStorage(env,input.id);
 const oldLegacy=isLegacyQfrMeetingId(input.id);
 const row= suffix==='outcome'||suffix==='cancel'?
  await loadOpsMeeting(env,input.id,'').catch(()=>null):
  integerIds?await (async()=>await loadTwoTableRescheduleMeeting(env,input.id)||await loadApprovedLegacyMeeting(env,input.id))().catch(()=>null):
  oldLegacy?await loadApprovedLegacyMeeting(env,input.id).catch(()=>null):
   await loadTwoTableRescheduleMeeting(env,input.id).catch(()=>null);
 const legacy=isLegacyMeetingRow(env,row);
 if(!row)return answer(404,{error:'Approved production meeting not found'});
 // Story is a separate action, never a broader PM permission. Use the exact
 // SDR ownership and active mapping contract used by /qbo-reschedule.
 if(storySdr&&!(await permission(env,input.actor,row)).mine)
  return answer(403,{error:'Only the verified meeting SDR may reschedule this meeting'});
 if(!legacy&&clean(row.source_channel_id)===clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID))
  return answer(403,{error:'Pilot meetings cannot be edited from production LYNX'});
 const activity=await env.CHUCK_DATA_DB.prepare(
  "SELECT version FROM qbo_activity WHERE response_id=? AND qbo_type='Meeting' AND approval_status='APPROVED' LIMIT 1"
 ).bind(input.id).first();
 if(!activity||Number(activity.version)!==input.expectedVersion||
   clean(row.updated_at)!==input.expectedUpdatedAt)
  return answer(409,{error:'Meeting or outcome changed. Refresh and try again'});
 if(suffix==='cancel'){
  const saved=await cancelMeeting(env,{id:input.id,actor:input.actor,source:'LYNX_PM',requestId:input.requestId,expectedVersion:input.expectedVersion,expectedUpdatedAt:input.expectedUpdatedAt}).catch(()=>({ok:false,reason:'database-failure'}));
  if(!saved.ok)return answer(409,{error:saved.reason==='protected-cancellation-fields'?
   'A protected correction to the meeting status prevents cancellation. Ask an administrator to review it.':
   'Cancellation not saved: '+saved.reason});
  if(!saved.already)notify(ctx,()=>legacy?postLegacyOutcomeNotification(env,row,saved):postOpsOutcomeReply(env,row,saved));
  return answer(200,{saved:true,already:!!saved.already,verdict:'Cancelled',eventId:saved.eventId});
 }
 if(suffix==='outcome'){
  if(!integerIds&&!legacy&&!isChuckMeetingRid(input.id))return answer(422,{error:'Unsupported meeting ID'});
  if(legacy&&!legacyOutcomeLedgerEnabled(env))
   return answer(422,{error:'QFR meeting outcome workflow is disabled'});
  if(typeof input.prospectShowed!=='boolean'||typeof input.clientShowed!=='boolean'||
    typeof input.notes!=='string'||input.notes.length>2000||
    !(input.rating===null||Number.isInteger(input.rating)&&input.rating>=1&&input.rating<=10))
   return answer(400,{error:'Invalid attendance, rating or notes'});
  const form={prospectShowed:input.prospectShowed?'YES':'NO',
   clientShowed:input.clientShowed?'YES':'NO',
   rating:input.rating===null?'':String(input.rating),notes:input.notes.trim()};
  if(input.prospectShowed&&input.rating===null)
   return answer(400,{error:'Rating required when prospect attended'});
  const attempt=legacy?
   await readLegacyOutcomeAttempt(env,row):await readOpsOutcomeAttempt(env,row);
  const write=legacy?saveLegacyMeetingOutcome:saveOpsMeetingOutcome;
  const saved=await write(env,{row,actor:input.actor,viewId:'lynx-pm-'+input.requestId,
   attemptKey:attempt.attemptKey,form,originChannel:''}).catch(e=>({ok:false,reason:clean(e?.message)}));
  if(!saved.ok)return answer(409,{error:'CHUCK Ops outcome workflow rejected update: '+clean(saved.reason).slice(0,100)});
  if(!saved.already){
   notify(ctx,()=>legacy?postLegacyOutcomeNotification(env,row,saved):postOpsOutcomeReply(env,row,saved));
  }
  return answer(200,{saved:true,already:!!saved.already,verdict:saved.verdict||
   meetingAttendanceVerdict(input.prospectShowed,input.clientShowed),
   clientNoShow:meetingAttendanceOutcome(input.prospectShowed,input.clientShowed).clientNoShow,eventId:saved.eventId});
 }
 if(!isChuckMeetingRid(input.id)&&!isLegacyQfrMeetingId(input.id))
  return answer(422,{error:'Unsupported Meeting response ID'});
 if(typeof input.newDate!=='string'||typeof input.newClock!=='string'||
   typeof input.newAmpm!=='string'||typeof input.newZone!=='string'||
   typeof input.prospectName!=='string'||typeof input.prospectEmail!=='string')
  return answer(400,{error:'Complete the original reschedule form'});
 const name=input.prospectName.trim(),email=input.prospectEmail.trim();
 if(name.length<1||name.length>250||email.length>254||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  return answer(400,{error:'Valid prospect name and email are required'});
 let converted;
 try{
  converted=calculateQboMeetingTime(input.newDate,
   normalizeQboClock(input.newClock,input.newAmpm),input.newZone);
 }catch(e){return answer(400,{error:clean(e?.message).slice(0,150)})}
 const dateIssue=qboMeetingDateIssue(input.newDate);
 if(dateIssue)return answer(400,{error:dateIssue});
 const write=legacy?applyQfrMeetingReschedule:applyTwoTableReschedule;
 const result=await write(env,{response_id:input.id},input.actor,
  {converted,prospectName:name,prospectEmail:email},'lynx-pm-'+input.requestId,
  input.requestId,...(legacy?[input.expectedVersion]:[])).catch(e=>({ok:false,message:clean(e?.message)}));
 if(!result.ok)return answer(409,{error:'CHUCK rescheduling workflow rejected update: '+clean(result.message).slice(0,140)});
 if(!result.already){
  if(result.schedule){
   notify(ctx,()=>notifyChanges(env,result.row,{id:result.requestId,type:'schedule',
    old:result.schedule.old,new:result.schedule.new,actor:input.actor}));
   // The existing SDR reminder planner handles both sources in its next
   // scheduled sweep. An immediate CHUCK-owned reminder can be planned now.
   if(!legacy)notify(ctx,async()=>{
    const {planApprovedSdrFollowup}=await import('./sdrMeetingConfirmation.js');
    return planApprovedSdrFollowup(env,result.row.response_id);
   });
  }
  if(result.identity)
   notify(ctx,()=>requestIdentityApproval(env,result.row,result.requestId,result.identity,input.actor));
 }
 return answer(200,{saved:true,already:!!result.already,sourceConfirmed:true,
  newDate:converted.source_date,meetingCt:converted.meeting_datetime_ct,
  identityReviewRequired:!!result.identity,requestId:result.requestId,
  workbookSyncRequired:legacy,
  warning:legacy?'CHUCK operational date updated. The original QFR workbook and external calendar invitation must be reconciled.':
   'Review the external calendar invitation; CHUCK does not edit calendar events.'});
}
