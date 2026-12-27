// Buttons on meeting outcome reminders. Update Outcome opens the /ops-meeting-update form;
// Notify AM uses the existing meeting assignment service. Button values are only a hint:
// the meeting, attempt, person and permission are all re-read before anything opens or saves.
import {openSlackModal,pushSlackModal,postSlackEphemeral} from '../../integrations/slack/client.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';
import {isChuckSuperAdmin} from '../../admin/permissions.js';
import {isAuthorizedOpsPerson} from './commandAccess.js';
import {assignPmMeeting,deliverPending,PM_REASSIGNERS} from './pmMeetingAssignment.js';
import {opsMeetingUpdateEnabled,opsMeetingPilotAllowed,opsLiveRoleAllowed,openOutcomeFormForMeeting,updateSlackView} from './opsMeetingUpdate.js';
import {buildOpsOutcomeLoadingView} from './opsMeetingUpdateViews.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {SLACK_MEMBER,outcomeReminderSettings} from './outcomeReminderRules.js';
import {loadMeeting,loadOwnership} from './outcomeReminderStore.js';
import {describeMeeting,listCutoff,pendingForDate,requestOutcomeReminderRefresh,uuidFrom} from './outcomeReminders.js';
import {OUTCOME_UPDATE_ACTION,OUTCOME_NOTIFY_ACTION,OUTCOME_VIEW_ACTION,OUTCOME_PAGE_ACTION,OUTCOME_ASSIGN_CALLBACK,
  parseButtonValue,buildInfoModal,buildPendingModal,buildAssignModal,parseAssignModal,buildAssignmentDm,
  assignmentConfirmation} from './outcomeReminderViews.js';

const clean=v=>String(v??'').trim();
const TTL=3600;
const stateKey=token=>'chuck:outcome-assign:v1:'+token;
const ALREADY='✅ This meeting outcome has already been updated.';
const RESCHEDULED='ℹ️ This meeting has been rescheduled. The previous reminder is no longer active.';
const CLOSED='ℹ️ This meeting no longer needs an outcome.';
const NO_ASSIGN='🔒 You do not have permission to assign this meeting.';
const NO_UPDATE='🔒 You do not have permission to update this meeting outcome.';
const UNAVAILABLE='This meeting could not be opened. Please try again, or use /ops-meeting-update.';

// Slack waits three seconds for the acknowledgement, so this work must not delay it.
const run=(ctx,promise,label)=>{
  const work=promise.catch(error=>console.warn('Outcome reminder '+label+' failed',clean(error?.message).slice(0,140)));
  if(!ctx?.waitUntil)return work;
  ctx.waitUntil(work);
};
/** Baruch and Pedro (the existing reassignment authority) and the CHUCK Super Admin. */
export const mayAssignFromSlack=(env,actor)=>PM_REASSIGNERS.has(clean(actor))||isChuckSuperAdmin(env,actor);
const mayView=(env,actor,channel)=>opsMeetingPilotAllowed(env,actor,channel);

/** Why this button can no longer act, or '' while the same attempt is still pending. */
function staleReason(item,ref){
  if(item.ref!==ref)return RESCHEDULED;
  if(item.state==='PENDING')return '';
  return ['COMPLETED','CANCELLED','DECLINED'].includes(item.state)?ALREADY:CLOSED;
}
async function current(env,responseId){
  const row=await loadMeeting(env,responseId);
  return row?describeMeeting(env,row,await loadOwnership(env)):null;
}
// Open something at once: a Slack trigger lasts three seconds, longer than D1 may take.
async function openLoading(env,payload,view){
  const open=payload.view?pushSlackModal:openSlackModal;
  const opened=await open(env.SLACK_BOT_TOKEN,clean(payload.trigger_id),view);
  const id=clean(opened?.view?.id);
  if(!id)throw Error('Slack did not return a modal ID');
  return id;
}

async function updateOutcome(env,payload,ctx,{actor,channel,teamId,target}){
  const token=crypto.randomUUID(),viewId=await openLoading(env,payload,buildOpsOutcomeLoadingView(token));
  await run(ctx,(async()=>{
    const show=view=>updateSlackView(env,viewId,view);
    try{
      if(!await opsLiveRoleAllowed(env,actor,channel))return await show(buildInfoModal('Meeting outcome',NO_UPDATE));
      const item=await current(env,target.responseId);
      if(!item)return await show(buildInfoModal('Meeting outcome',UNAVAILABLE));
      const stale=staleReason(item,target.ref);
      if(stale){
        await show(buildInfoModal('Meeting outcome',stale));
        return await requestOutcomeReminderRefresh(env,item.row.response_id);
      }
      const form=await openOutcomeFormForMeeting(env,token,{actor,channel,teamId,responseId:item.row.response_id});
      await show(form||buildInfoModal('Meeting outcome',UNAVAILABLE));
    }catch(error){
      await show(buildInfoModal('Meeting outcome',UNAVAILABLE)).catch(()=>{});
      throw error;
    }
  })(),'form');
}

async function notifyAm(env,payload,ctx,{actor,channel,teamId,target}){
  const settings=outcomeReminderSettings(env);
  if(!mayAssignFromSlack(env,actor))return run(ctx,tell(env,payload,channel,actor,NO_ASSIGN),'denial');
  if(!settings.notifyAm)return run(ctx,tell(env,payload,channel,actor,'Notify AM is switched off. Assign the AM in LYNX.'),'denial');
  const viewId=await openLoading(env,payload,buildInfoModal('Assign Meeting','Loading this meeting...'));
  await run(ctx,(async()=>{
    const show=view=>updateSlackView(env,viewId,view);
    try{
      const ownership=await loadOwnership(env);
      if(!isAuthorizedOpsPerson(ownership.people.get(actor)))return await show(buildInfoModal('Assign Meeting',NO_ASSIGN));
      const item=await current(env,target.responseId);
      if(!item)return await show(buildInfoModal('Assign Meeting',UNAVAILABLE));
      const stale=staleReason(item,target.ref);
      if(stale||item.owner.assigned){
        await show(buildInfoModal('Assign Meeting',stale||'✅ Already assigned to '+item.owner.name+'.'));
        return await requestOutcomeReminderRefresh(env,item.row.response_id);
      }
      const options=assignableAms(ownership.people);
      if(!options.length)return await show(buildInfoModal('Assign Meeting','No active AM with a Slack account is available.'));
      const token=crypto.randomUUID();
      if(!await writeRuntimeValue(env,stateKey(token),{actor,channel,teamId,createdAt:Date.now(),...target},TTL))throw Error('Session storage unavailable');
      await show(buildAssignModal(token,item.row,options));
    }catch(error){
      await show(buildInfoModal('Assign Meeting',UNAVAILABLE)).catch(()=>{});
      throw error;
    }
  })(),'assignment form');
}
/** The same people the LYNX assignment picker offers: active PMs of the AM team. */
export const assignableAms=people=>[...people.values()]
  .filter(p=>isAuthorizedOpsPerson(p)&&p.role==='PM'&&SLACK_MEMBER.test(clean(p.member_id)))
  .sort((a,b)=>clean(a.name).localeCompare(clean(b.name)));

async function tell(env,payload,channel,actor,text){
  // Inside a modal there is no channel to whisper in, so show it on top of the modal.
  if(payload.view&&payload.type==='block_actions')return openLoading(env,payload,buildInfoModal('Meeting reminder',text));
  return postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,actor,text);
}
async function submitAssignment(payload,env,ctx){
  const fail=message=>({handled:true,responseBody:{response_action:'errors',errors:{assigned_am:message}}});
  const replace=message=>({handled:true,responseBody:{response_action:'update',view:buildInfoModal('Assign Meeting',message)}});
  const actor=clean(payload.user?.id),state=await readRuntimeValue(env,stateKey(clean(payload.view?.private_metadata))).catch(()=>null);
  if(!state||state.actor!==actor||Date.now()-state.createdAt>TTL*1000||
    state.teamId&&payload.team?.id&&state.teamId!==payload.team.id)return fail('This form expired. Click Notify AM again.');
  if(!mayAssignFromSlack(env,actor))return replace(NO_ASSIGN);
  if(!outcomeReminderSettings(env).notifyAm)return replace('Notify AM is switched off. Assign the AM in LYNX.');
  const assignee=parseAssignModal(payload);
  if(!assignee)return fail('Select an AM.');
  const [ownership,item]=await Promise.all([loadOwnership(env),current(env,state.responseId)]);
  const person=ownership.people.get(assignee);
  if(!assignableAms(ownership.people).some(p=>p.member_id===assignee))return fail('This person can no longer be assigned. Choose another AM.');
  if(!item)return replace(UNAVAILABLE);
  const requestId=uuidFrom(await hex('notify-am:v1:'+clean(payload.view?.id)));
  const stale=staleReason(item,state.ref);
  // A retry of this same submission may find its own assignment already saved.
  const mine=clean(item.row.assigned_pm_member_id)===assignee;
  if(stale||item.owner.assigned&&!mine){
    run(ctx,requestOutcomeReminderRefresh(env,item.row.response_id),'refresh');
    return replace(stale||'✅ Already assigned to '+item.owner.name+'.');
  }
  // The version just read still has to match inside the save, so a concurrent outcome,
  // reschedule or assignment makes this fail instead of overwriting it.
  const saved=await assignPmMeeting(env,{id:item.row.response_id,actor,requestId,expectedVersion:Number(item.row.activity_version),
    expectedUpdatedAt:clean(item.row.updated_at),assignedPmMemberId:assignee},{source:'SLACK_NOTIFY_AM',deliver:false})
    .catch(error=>{console.warn('Notify AM save failed',clean(error?.message).slice(0,120));return null;});
  if(!saved?.body?.ok)return fail(saved?.status===409?'This meeting just changed. Click Notify AM again.':
    saved?.status===403?'You do not have permission to assign this meeting.':'The assignment was not saved. Please try again.');
  run(ctx,(async()=>{
    const sent=saved.body.notification==='UNCHANGED'?{status:'SENT'}:await deliverPending(env,requestId);
    await postSlackEphemeral(env.SLACK_BOT_TOKEN,state.channel,actor,assignmentConfirmation(item.row,person.name)+
      (sent.status==='SENT'?'':'\n⚠️ The Slack message to '+person.name.split(' ')[0]+' has not been delivered yet. CHUCK will retry.'));
  })(),'assignment notification');
  return {handled:true,responseBody:{response_action:'clear'}};
}
async function hex(text){
  const b=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)));
  return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
}

async function viewPending(env,payload,ctx,{actor,channel,value,paging}){
  const m=/^(\d{4}-\d{2}-\d{2})(?:\|(\d{1,3}))?$/.exec(value);
  if(!m||!mayView(env,actor,channel))return;
  const load=async()=>buildPendingModal(await pendingForDate(env,m[1],{until:Math.min(Date.now(),listCutoff(m[1])+30*60000)}),
    m[1],Number(m[2]||0),{notifyAm:outcomeReminderSettings(env).notifyAm});
  const viewId=paging?clean(payload.view?.id):await openLoading(env,payload,buildInfoModal('Pending outcomes','Loading...'));
  await run(ctx,load().catch(()=>buildInfoModal('Pending outcomes','Pending outcomes are unavailable right now. Please try again.'))
    .then(view=>updateSlackView(env,viewId,view)),'pending list');
}

export async function handleOutcomeReminderInteraction(payload,env,ctx){
  if(payload?.type==='view_submission')
    return payload.view?.callback_id===OUTCOME_ASSIGN_CALLBACK?submitAssignment(payload,env,ctx):{handled:false};
  if(payload?.type!=='block_actions')return {handled:false};
  const action=payload.actions?.find(a=>[OUTCOME_UPDATE_ACTION,OUTCOME_NOTIFY_ACTION,OUTCOME_VIEW_ACTION].includes(a.action_id)||
    clean(a.action_id).startsWith(OUTCOME_PAGE_ACTION));
  if(!action)return {handled:false};
  const done={handled:true,responseBody:{}};
  const actor=clean(payload.user?.id),teamId=clean(payload.team?.id);
  // Reminder modals are opened from Ops messages, so their buttons act in the Ops channel.
  const channel=payload.view?qboNotificationTarget(env,'ops'):clean(payload.channel?.id);
  if(!actor||!opsMeetingUpdateEnabled(env)||!opsMeetingPilotAllowed(env,actor,channel))return done;
  try{
    if(action.action_id===OUTCOME_VIEW_ACTION||clean(action.action_id).startsWith(OUTCOME_PAGE_ACTION)){
      await viewPending(env,payload,ctx,{actor,channel,value:clean(action.value),paging:action.action_id!==OUTCOME_VIEW_ACTION});
      return done;
    }
    const target=parseButtonValue(action.value);
    if(!target)return done;
    const context={actor,channel,teamId,target};
    await (action.action_id===OUTCOME_UPDATE_ACTION?updateOutcome:notifyAm)(env,payload,ctx,context);
  }catch(error){console.warn('Outcome reminder button failed',clean(error?.message).slice(0,140));}
  return done;
}

/** The DM for an assignment made with Notify AM. */
export async function assignmentDm(env,job){
  const item=await current(env,job.response_id);
  if(!item)throw Error('Assigned meeting is unavailable');
  return buildAssignmentDm(item,{assigneeId:job.assigned_pm_member_id,actorId:job.actor_member_id});
}
