/** Trusted private service adapter. Existing CHUCK engine is the only writer. */
import {getOrgPerson,getSdrMapping} from '../../data/db/organization/store.js';
import {isAuthorizedSdrPerson,qboIsTestOrigin,qboCompanyRolloutEnabled} from './commandAccess.js';
import {resolveAtlFollowupOwner,ownTwoTableSdrMeeting,currentSdrTasks,latestDueSdrTask,saveTwoTableSdrUpdate,dispatchTwoTableTeamUpdates} from './twoTableSdrRuntime.js';
import {loadTwoTableJourney} from './twoTableJourneyStore.js';
import {calculateQboMeetingTime} from './meetingTime.js';
import {validateSdrUpdate,validateSdrCallbackChoice} from './sdrMeetingConfirmation.js';
const clean=v=>String(v??'').trim();
const reply=(status,body)=>({status,body:{ok:status===200,...body}});
const bad=(status,error)=>reply(status,{error});
const keys=['id','actor','requestId','expectedVersion','expectedUpdatedAt','pendingTaskId','status','notes','callbackChoice','callbackDate','callbackTime'];
export function validStorySdrFollowup(x,detail=false){
 const k=detail?['id','actor']:keys;
 return !!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(v=>Object.hasOwn(x,v))&&typeof x.id==='string'&&/^[1-9]\d{0,14}$/.test(x.id)&&typeof x.actor==='string'&&/^[UW][A-Z0-9]{8,16}$/.test(x.actor)&&
 (detail||(typeof x.requestId==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x.requestId)&&Number.isSafeInteger(x.expectedVersion)&&x.expectedVersion>0&&typeof x.expectedUpdatedAt==='string'&&x.expectedUpdatedAt.length>0&&x.expectedUpdatedAt.length<80&&typeof x.pendingTaskId==='string'&&x.pendingTaskId.length>0&&x.pendingTaskId.length<=250&&typeof x.status==='string'&&typeof x.notes==='string'&&x.notes.length<=2000&&['callbackChoice','callbackDate','callbackTime'].every(v=>typeof x[v]==='string'&&x[v].length<=32)));
}
export async function handleStorySdrFollowup(env,x,detail,ctx){
 if(!validStorySdrFollowup(x,detail))return bad(400,'Invalid follow-up request');
 if(env.CHUCK_SDR_CONFIRMATION_ENABLED!=='true'||env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED!=='true'||!qboCompanyRolloutEnabled(env))return bad(403,'SDR confirmation is not enabled');
 const person=await getOrgPerson(env,x.actor).catch(()=>null);
 let taskOwner=x.actor,delegation=null;
 if(isAuthorizedSdrPerson(person)){
  const map=await getSdrMapping(env,x.actor).catch(()=>null);
  if(Number(map?.active)!==1||clean(map?.sdr_member_id)!==x.actor)return bad(403,'Active SDR reporting identity required');
 }else if(Number(person?.active)===1&&clean(person?.role)==='ATL'&&clean(person?.team)==='SDR'){
  taskOwner=await resolveAtlFollowupOwner(env,x.id,x.actor);
  if(!taskOwner)return bad(404,'Meeting has no verified active SDR follow-up owner');
  const owner=await getOrgPerson(env,taskOwner).catch(()=>null);
  if(!isAuthorizedSdrPerson(owner))return bad(404,'Active SDR owner unavailable');
  delegation={ownerName:clean(owner.name)||'Assigned SDR'};
 }else return bad(403,'Active SDR or verified SDR ATL required');
 const row=await ownTwoTableSdrMeeting(env,x.id,taskOwner);
 if(!row||clean(row.account).toLowerCase()==='test manufacturing'||clean(row.company_name).toLowerCase()==='test'||qboIsTestOrigin(env,row.workflow_source_channel_id)||row.refresh_run_id==='CHUCK_SLACK'&&!row.workflow_source_channel_id)return bad(404,'Active approved meeting unavailable');
 const slot=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone),j=await loadTwoTableJourney(env,row.id);
 if(!j)return bad(404,'Meeting journey unavailable');
 const active=slot.epoch_ms>Date.now()&&j.approval_status==='APPROVED';
 const pending=active?latestDueSdrTask(j,taskOwner,slot.utc_iso):null,tasks=currentSdrTasks(j,taskOwner,slot.utc_iso);
 if(detail)return reply(200,{...(delegation?{delegation:{...delegation,phone:clean(row.phone_number)}}:{}),followup:{version:Number(j.version),masterUpdatedAt:clean(row.updated_at),count:Number(j.sdr_followup_count||0),pending:pending?{id:pending.task_id,stage:pending.followup_stage,due:pending.due_at_utc}:null,planned:tasks.map(t=>({id:t.task_id,stage:t.followup_stage,due:t.due_at_utc,reminder:t.reminder_status||'NONE'})),reason:!active?'Meeting is no longer upcoming':Number(j.sdr_followup_count||0)>=5?'Five recorded updates reached. Escalate to ATL/TL.':pending?'':'No due, actionable follow-up for the current schedule.'}});
 const previous=j.tasks.find(v=>v?.data?.task_id==='sdr-update:lynx-story-'+x.requestId&&v.data.completed_by_member_id===x.actor&&v.data.assigned_member_id===taskOwner);
 if(previous)return reply(200,{saved:true,already:true,rescheduleRequested:previous.data.call_result==='RESCHEDULE_REQUESTED'});
 if(!active||!pending||pending.task_id!==x.pendingTaskId||Number(j.version)!==x.expectedVersion||clean(row.updated_at)!==x.expectedUpdatedAt)return bad(409,'Meeting or pending follow-up changed. Refresh before updating.');
 const issues=validateSdrUpdate(x.status,x.notes);
 if(Object.keys(issues).length)return bad(400,Object.values(issues)[0]);
 if(x.status!=='CALLBACK_REQUESTED'&&(x.callbackChoice||x.callbackDate||x.callbackTime))return bad(400,'Callback fields require Callback Requested.');
 if(x.status==='CALLBACK_REQUESTED'&&x.callbackChoice!=='CUSTOM'&&(x.callbackDate||x.callbackTime))return bad(400,'Custom date/time requires Custom callback.');
 const callback=validateSdrCallbackChoice(x.status,x.callbackChoice,x.callbackDate,x.callbackTime,slot.epoch_ms);
 if(callback.error)return bad(400,callback.error);
 if(x.status==='CALLBACK_REQUESTED'&&Number(j.sdr_followup_count||0)>=4)return bad(409,'Final update slot: escalate to ATL/TL rather than scheduling a callback.');
 const result=await saveTwoTableSdrUpdate(env,{actor:x.actor,taskOwner,stage:pending.followup_stage,scheduleKey:slot.utc_iso,storyPendingTaskId:pending.task_id,expectedVersion:x.expectedVersion,expectedUpdatedAt:x.expectedUpdatedAt},row,x.status,x.notes,'lynx-story-'+x.requestId,callback.dueAtUtc);
 if(!result.ok)return bad(409,Object.values(result.issues||{})[0]||'Follow-up changed. Refresh.');
 if(!result.already){const job=dispatchTwoTableTeamUpdates(env,result.taskId).catch(()=>{});if(ctx?.waitUntil)ctx.waitUntil(job);else await job;}
 return reply(200,{saved:true,already:!!result.already,rescheduleRequested:x.status==='RESCHEDULE_REQUESTED',callbackDueAtUtc:callback.dueAtUtc});
}
