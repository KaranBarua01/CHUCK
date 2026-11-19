// /ops-meeting-update pilot: date-scoped, selected meeting, separate
// prospect/client attendance, Ops rating and immutable audit. Test D1 only.
import {openSlackModal,postSlackMessage,postSlackEphemeral} from '../../integrations/slack/client.js';
import {getOrgPerson} from '../../data/db/organization/store.js';
import {qboOpsInvocationAllowed,isAuthorizedOpsPerson,qboIsTestOrigin} from './commandAccess.js';
import {isChuckSuperAdmin} from '../../admin/permissions.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';
import {todayKeyInZone,parseDateKey} from '../../core/dateTime.js';
import {getDelivery,claimDelivery,completeDelivery} from './approvalStore.js';
import {escapeSlack} from './approvalViews.js';
import {isASeriesRid} from './rid.js';
import {isAnyMeetingId,isLegacyQfrMeetingId} from './meetingCatalog.js';
import {
  OPS_PICK_CALLBACK,OPS_OUTCOME_CALLBACK,buildOpsMeetingLoadingView,
  buildOpsMeetingPicker,parseOpsMeetingPick,buildOpsMeetingOutcomeView,
  parseOpsMeetingOutcome,validateOpsMeetingOutcome,buildOpsLegacyInfoView
} from './opsMeetingUpdateViews.js';
import {
  loadOpsMeeting,listOpsMeetingsByDate,ctMeetingDate,
  readOpsOutcomeAttempt,saveOpsMeetingOutcome
} from './opsMeetingOutcomeStore.js';
import {legacyOutcomeLedgerEnabled,readLegacyOutcomeAttempt,saveLegacyMeetingOutcome} from './meetingOutcomeLedger.js';
import {
  OPS_PICK_ACTIONS,OPS_FOLLOWUP_PLAN_CALLBACK,OPS_FOLLOWUP_DONE_CALLBACK,
  buildOpsFollowupPlanView,parseOpsFollowupPlan,validateOpsFollowupPlan,
  buildOpsFollowupDoneView,parseOpsFollowupDone,validateOpsFollowupDone,
  buildOpsMeetingHistoryView
} from './opsFollowupViews.js';
import {
  listPendingMeetingFollowups,readMeetingOpsTimeline,
  planMeetingFollowup,completeMeetingFollowup
} from './meetingOpsStage.js';

const clean=v=>String(v??'').trim();
const TTL=3600;
const stateKey=token=>'chuck:ops-meeting-update:v1:'+token;
export const OPS_MEETING_UPDATE_COMMAND='/ops-meeting-update';
export const isOpsMeetingUpdateCommand=command=>clean(command).toLowerCase()===OPS_MEETING_UPDATE_COMMAND;
export const opsMeetingUpdateEnabled=env=>
  String(env?.CHUCK_OPS_MEETING_UPDATE_ENABLED||'').toLowerCase()==='true';
// Follow-up pilot is intentionally limited to the existing configured tester
// and channel while PM/APM business rules are being finalized. This additional
// gate does not narrow existing outcome reporting or slash command access.
export const opsFollowupPilotAllowed=(env,actor,channel)=>
  String(env?.CHUCK_OPS_FOLLOWUP_PILOT_ENABLED||'').toLowerCase()==='true'&&
  Boolean(clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID))&&
  clean(actor)===clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID)&&
  Boolean(clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID))&&
  clean(channel)===clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID);

// The first rollout is deliberately a TEST pilot, not an undocumented grant
// to every Slack user. Production PM/APM authorization comes at cutover.
export function opsMeetingPilotAllowed(env,actor,channel){
  if(!opsMeetingUpdateEnabled(env))return false;
  if(qboOpsInvocationAllowed(env,channel))return true;
  const user=clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_TESTER_ID);
  const where=clean(env?.CHUCK_OPS_MEETING_UPDATE_PILOT_CHANNEL_ID);
  return Boolean(user&&where&&user===clean(actor)&&where===clean(channel));
}
export const opsLiveRoleAllowed=async(env,user,channel)=>{
  if(qboIsTestOrigin(env,channel))return true; // existing isolated pilot
  const person=await getOrgPerson(env,user).catch(()=>null);
  return isAuthorizedOpsPerson(person)||
    (Number(person?.active)===1&&isChuckSuperAdmin(env,user));
};
const errors=(field,message)=>({handled:true,responseBody:{
  response_action:'errors',errors:{[field]:message}
}});
const viewUpdate=(view)=>({handled:true,responseBody:{response_action:'update',view}});
const complete=()=>({handled:true,responseBody:{response_action:'clear'}});
const sessionOk=(state,payload,env)=>Boolean(state&&
  state.userId===clean(payload?.user?.id)&&
  (!state.teamId||!payload?.team?.id||state.teamId===payload.team.id)&&
  opsMeetingPilotAllowed(env,state.userId,state.channelId)&&
  Date.now()-state.createdAt<TTL*1000);
function defer(ctx,promise,label){
  const work=promise.catch(error=>
    console.warn('Ops meeting update '+label+' failed',clean(error?.message||error).slice(0,150)));
  if(ctx?.waitUntil)ctx.waitUntil(work);
}
async function updateSlackView(env,viewId,view){
  const response=await fetch('https://slack.com/api/views.update',{
    method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,
      'Content-Type':'application/json'},
    body:JSON.stringify({view_id:viewId,view})
  });
  const answer=await response.json().catch(()=>({}));
  if(!response.ok||!answer.ok)throw Error('Slack views.update failed: '+clean(answer.error||response.status));
}
async function loadPicker(env,token,date,message='',originChannel='',actor='',action='OUTCOME'){
  const meetings=await listOpsMeetingsByDate(env,date,originChannel);
  return buildOpsMeetingPicker(token,date,meetings,message,{
    followupsEnabled:opsFollowupPilotAllowed(env,actor,originChannel),action
  });
}
export async function openOpsMeetingUpdateCommand(params,env,ctx){
  if(!isOpsMeetingUpdateCommand(params.get('command')))
    return {ok:false,error:'Unknown Ops meeting update command.'};
  if(!opsMeetingUpdateEnabled(env))
    return {ok:false,error:'Ops meeting update is not enabled.'};
  const actor=clean(params.get('user_id')),channel=clean(params.get('channel_id'));
  const teamId=clean(params.get('team_id')),trigger=clean(params.get('trigger_id'));
  if(!actor||!channel||!trigger)return {ok:false,error:'Invalid Slack command identity.'};
  if(!opsMeetingPilotAllowed(env,actor,channel))
    return {ok:false,error:'Open /ops-meeting-update in your CHUCK DM or #ops-meetings.'};
  if(!await opsLiveRoleAllowed(env,actor,channel))
    return {ok:false,error:'An active PM/APM organization role is required for meeting outcomes.'};
  const date=todayKeyInZone('America/Chicago'),token=crypto.randomUUID();
  const state={userId:actor,channelId:channel,teamId,createdAt:Date.now(),
    date,stage:'pick'};
  if(!await writeRuntimeValue(env,stateKey(token),state,TTL))
    return {ok:false,error:'Could not create the Ops meeting update session.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,trigger,buildOpsMeetingLoadingView(token));
  const id=clean(opened?.view?.id);
  if(!id)return {ok:false,error:'Slack did not return a modal ID.'};
  const load=async()=>{
    let view;
    try{view=await loadPicker(env,token,date,'',channel,actor)}
    catch{view=buildOpsMeetingPicker(token,date,[],
      'Meeting lookup unavailable. Retry shortly.',{
        followupsEnabled:opsFollowupPilotAllowed(env,actor,channel)
      });}
    await updateSlackView(env,id,view);
  };
  if(ctx?.waitUntil)defer(ctx,load(),'lookup');
  else await load();
  return {ok:true};
}

export function formatOpsOutcomeReply(row,audit,verdict,isTest=false){
  const lines=[isTest?'*TEST — Ops Meeting Outcome Recorded*':'*Ops Meeting Outcome Recorded*',
    '*Client:* '+escapeSlack(row.account),
    '*Response ID:* '+escapeSlack(row.response_id),
    '*OEM / Prospect:* '+escapeSlack(row.company_name)+' / '+escapeSlack(row.prospect_name),
    '*Meeting date:* '+escapeSlack(row.actual_date),
    '*Prospect showed?* '+(audit.prospect_showed?'Yes':'No'),
    '*Client showed?* '+(audit.client_showed?'Yes':'No'),
    '*Rating (1–10):* '+(audit.rating===null?'Not provided':audit.rating+'/10'),
    '*Outcome:* '+escapeSlack(verdict),
    '*Recorded by:* <@'+audit.recorded_by+'>',
    '*Original QBO achievement:* Unchanged'];
  if(audit.previous)lines.push('_This submission corrects the earlier outcome for the same meeting attempt._');
  if(audit.notes)lines.push('*Notes:*\n'+escapeSlack(audit.notes).slice(0,1900));
  return lines.join('\n');
}
async function postOpsOutcomeReply(env,row,result){
  if(!result.ok||result.already||!result.audit)return;
  const ops=await getDelivery(env,row,'OPS_HANDOFF');
  if(ops?.record?.status!=='SENT'||!ops.record.channel_id||!ops.record.ts)return;
  const key='OPS_OUTCOME_'+result.eventId;
  const claim=await claimDelivery(env,row,key);
  if(!claim.claimed)return;
  try{
    const response=await postSlackMessage(env.SLACK_BOT_TOKEN,
      ops.record.channel_id,formatOpsOutcomeReply(row,result.audit,result.verdict,qboIsTestOrigin(env,row?.source_channel_id)),
      {threadTs:ops.record.ts});
    await completeDelivery(env,claim.id,{ok:true,channelId:ops.record.channel_id,
      ts:response.ts||''});
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:clean(error?.message)}).catch(()=>{});
    throw error;
  }
}
async function outcomeConfirmation(env,user,channel,id,verdict){
  if(channel&&user)
    await postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,user,
      'Meeting outcome saved for '+id+' — '+verdict+'. Response ID unchanged.');
}
export async function handleOpsMeetingUpdateInteraction(payload,env,ctx){
  const kind=payload?.type,callback=payload?.view?.callback_id;
  const isPicker=kind==='view_submission'&&callback===OPS_PICK_CALLBACK;
  const isOutcome=kind==='view_submission'&&callback===OPS_OUTCOME_CALLBACK;
  const isPlan=kind==='view_submission'&&callback===OPS_FOLLOWUP_PLAN_CALLBACK;
  const isDone=kind==='view_submission'&&callback===OPS_FOLLOWUP_DONE_CALLBACK;
  if(!isPicker&&!isOutcome&&!isPlan&&!isDone)return {handled:false};
  const field=isPicker?'lookup_date':isPlan?'followup_due':
    isDone?'followup_task':'prospect_showed';
  if(!opsMeetingUpdateEnabled(env))return errors(field,'Ops meeting updates are disabled.');
  const token=clean(payload?.view?.private_metadata);
  const state=await readRuntimeValue(env,stateKey(token)).catch(()=>null);
  if(!sessionOk(state,payload,env))
    return errors(field,'This session expired or is not authorized. Reopen /ops-meeting-update.');
  const actor=state.userId;
  if(!await opsLiveRoleAllowed(env,actor,state.channelId))
    return errors(field,'Your PM/APM meeting-outcome permission is no longer active.');
  if((isPlan||isDone)&&!opsFollowupPilotAllowed(env,actor,state.channelId))
    return errors(field,'Follow-ups are currently limited to the authorized pilot.');
  if(isPicker){
    if(state.stage!=='pick')return errors('lookup_date','This selection is no longer active.');
    const chosen=parseOpsMeetingPick(payload);
    if(!parseDateKey(chosen.date))return errors('lookup_date','Choose a valid calendar date.');
    if(chosen.date!==state.date&&!chosen.manualId){
      const view=await loadPicker(env,token,chosen.date,
        'Now showing meetings on the selected CT date.',state.channelId,
        actor,chosen.action).catch(()=>
          buildOpsMeetingPicker(token,chosen.date,[],'Meeting lookup failed.',{
            followupsEnabled:opsFollowupPilotAllowed(env,actor,state.channelId),
            action:chosen.action
          }));
      if(!await writeRuntimeValue(env,stateKey(token),{...state,date:chosen.date},TTL))
        return errors('lookup_date','Could not update your meeting search.');
      return viewUpdate(view);
    }
    const id=chosen.manualId||chosen.responseId;
    const chosenField=chosen.manualId?'manual_response_id':'selected_meeting';
    if(!isAnyMeetingId(id))
      return errors(id?chosenField:'lookup_date',
        'Choose an approved meeting or enter its Response ID.');
    const row=await loadOpsMeeting(env,id,state.channelId).catch(()=>null);
    if(!row||(!chosen.manualId&&ctMeetingDate(row)!==state.date))
      return errors(chosenField,'The meeting is unavailable or its scheduled day changed.');
    const legacy=isLegacyQfrMeetingId(id);
    const action=chosen.action||OPS_PICK_ACTIONS.OUTCOME;
    if(!Object.values(OPS_PICK_ACTIONS).includes(action))
      return errors('lookup_date','Unknown meeting action.');
    if(action!==OPS_PICK_ACTIONS.OUTCOME){
      if(!opsFollowupPilotAllowed(env,actor,state.channelId))
        return errors('lookup_date','This OPS action is limited to the pilot.');
      if(action===OPS_PICK_ACTIONS.HISTORY){
        const history=await readMeetingOpsTimeline(env,id,{limit:25}).catch(()=>[]);
        return viewUpdate(buildOpsMeetingHistoryView(token,row,history));
      }
      const isPlanAction=action===OPS_PICK_ACTIONS.PLAN;
      const pending=isPlanAction?[]:await listPendingMeetingFollowups(env,id,{limit:80});
      const next={...state,stage:isPlanAction?'followup-plan':'followup-done',
        responseId:row.response_id,meetingDayCt:ctMeetingDate(row)};
      if(!await writeRuntimeValue(env,stateKey(token),next,TTL))
        return errors('lookup_date','Could not open this follow-up action.');
      return viewUpdate(isPlanAction?buildOpsFollowupPlanView(token,row):
        buildOpsFollowupDoneView(token,row,pending));
    }
    if(legacy&&!legacyOutcomeLedgerEnabled(env))
      return viewUpdate(buildOpsLegacyInfoView(token,row));
    const attempt=legacy?await readLegacyOutcomeAttempt(env,row):await readOpsOutcomeAttempt(env,row);
    const next={...state,stage:'outcome',responseId:row.response_id,
      intakeVersion:row.updated_at,trackerVersion:row.tracker_updated_at,
      attemptKey:attempt.attemptKey};
    if(!await writeRuntimeValue(env,stateKey(token),next,TTL))
      return errors('lookup_date','Could not open the selected meeting.');
    return viewUpdate(buildOpsMeetingOutcomeView(token,row,attempt.prior,attempt.history||[]));
  }
  if(isPlan||isDone){
    if(state.stage!==(isPlan?'followup-plan':'followup-done')||
        !isAnyMeetingId(state.responseId))
      return errors(field,'Meeting selection is invalid. Start again.');
    const row=await loadOpsMeeting(env,state.responseId,state.channelId).catch(()=>null);
    if(!row||ctMeetingDate(row)!==state.meetingDayCt)
      return errors(field,'The meeting schedule changed. Reopen /ops-meeting-update.');
    const viewId=clean(payload?.view?.id);
    if(!viewId)return errors(field,'Slack submission ID missing; reopen the form.');
    const form=isPlan?parseOpsFollowupPlan(payload):parseOpsFollowupDone(payload);
    const issues=isPlan?validateOpsFollowupPlan(form):validateOpsFollowupDone(form);
    if(Object.keys(issues).length)
      return {handled:true,responseBody:{response_action:'errors',errors:issues}};
    const actionId='slack-ops-'+(isPlan?'plan':'done')+':'+viewId;
    const args={meetingId:row.response_id,actorId:actor,actionId,
      ...(isPlan?{
        dueAtUtc:form.dueAtUtc,assignedMemberId:actor,
        contactTarget:form.contactTarget,contactMethod:form.contactMethod,
        notes:form.notes
      }:{taskId:form.taskId,callResult:form.callResult,notes:form.notes})};
    const result=await (isPlan?planMeetingFollowup:completeMeetingFollowup)(env,args)
      .catch(error=>{
        console.warn('Ops follow-up save failed',clean(error?.message||error).slice(0,130));
        return {ok:false,reason:'database-failure'};
      });
    if(!result.ok)
      return errors(field,'Could not save follow-up ('+clean(result.reason||'conflict')+
        '). Reopen the form and retry.');
    if(!result.already){
      const message=isPlan?'Follow-up scheduled for '+form.dueAtUtc:
        'Follow-up recorded: '+form.callResult;
      defer(ctx,outcomeConfirmation(env,actor,state.channelId,row.response_id,message),
        'follow-up confirmation');
    }
    return complete();
  }
  if(state.stage!=='outcome'||(!isASeriesRid(state.responseId)&&
      !(isLegacyQfrMeetingId(state.responseId)&&legacyOutcomeLedgerEnabled(env))))
    return errors('prospect_showed','This meeting selection is invalid. Start again.');
  const form=parseOpsMeetingOutcome(payload);
  const issues=validateOpsMeetingOutcome(form);
  if(Object.keys(issues).length)return {handled:true,responseBody:{
    response_action:'errors',errors:issues}};
  const row=await loadOpsMeeting(env,state.responseId,state.channelId).catch(()=>null);
  if(!row||row.updated_at!==state.intakeVersion||
      row.tracker_updated_at!==state.trackerVersion)
    return errors('prospect_showed',
      'Meeting details or outcome changed since you opened this form. Reopen /ops-meeting-update.');
  const legacy=isLegacyQfrMeetingId(state.responseId);
  const save=legacy?saveLegacyMeetingOutcome:saveOpsMeetingOutcome;
  const result=await save(env,{row,actor,
    viewId:clean(payload?.view?.id),attemptKey:state.attemptKey,form,originChannel:state.channelId}).catch(error=>{
      console.warn('Ops meeting outcome save failed',clean(error?.message).slice(0,130));
      return {ok:false,reason:'database-failure'};
    });
  if(!result.ok)return errors('prospect_showed',
    'The outcome could not be saved ('+String(result.reason||'conflict')+
    '). Reopen /ops-meeting-update and retry.');
  if(!result.already){
    if(!legacy)defer(ctx,postOpsOutcomeReply(env,row,result),'ops-card reply');
    defer(ctx,outcomeConfirmation(env,actor,state.channelId,row.response_id,result.verdict),
      'requester confirmation');
  }
  return complete();
}
