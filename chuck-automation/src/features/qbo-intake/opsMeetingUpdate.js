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
import {deliverMeetingUpdate} from './meetingUpdateNotices.js';
import {modalFailureView,modalTiming} from './meetingModalSafety.js';
const canonical=env=>typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true';
import {qboNotificationTarget} from './notificationRouting.js';
import {dailyOpsThreadsEnabled,dailyOpsRootOrFallback,opsBusinessDate} from '../../infrastructure/dailyOpsThreads.js';
import {isChuckMeetingRid} from './rid.js';
import {isAnyMeetingId,isLegacyQfrMeetingId,isLegacyMeetingRow} from './meetingCatalog.js';
import {integerResponseIdsEnabled} from './integerRid.js';
import {
  OPS_PICK_CALLBACK,OPS_OUTCOME_CALLBACK,buildOpsMeetingLoadingView,
  buildOpsMeetingPicker,parseOpsMeetingPick,buildOpsMeetingOutcomeView,
  parseOpsMeetingOutcome,validateOpsMeetingOutcome,buildOpsLegacyInfoView
} from './opsMeetingUpdateViews.js';
import {
  loadOpsMeeting,listOpsMeetingsByDate,ctMeetingDate,
  readOpsOutcomeAttempt,saveOpsMeetingOutcome
} from './opsMeetingOutcomeStore.js';
import {cancelMeeting,cancellationEnabled,closedMeetingDisposition} from './meetingCancellation.js';
import {loadTwoTableJourney} from './twoTableJourneyStore.js';
import {legacyOutcomeLedgerEnabled,readLegacyOutcomeAttempt,saveLegacyMeetingOutcome} from './meetingOutcomeLedger.js';
import {meetingAttendanceLabel} from './meetingOutcomeRule.js';
import {prepareSdrFollowupReschedule} from './reschedule.js';

const clean=v=>String(v??'').trim();
const TTL=3600;
const stateKey=token=>'chuck:ops-meeting-update:v1:'+token;
export const OPS_MEETING_UPDATE_COMMAND='/ops-meeting-update';
export const isOpsMeetingUpdateCommand=command=>clean(command).toLowerCase()===OPS_MEETING_UPDATE_COMMAND;
export const opsMeetingUpdateEnabled=env=>
  String(env?.CHUCK_OPS_MEETING_UPDATE_ENABLED||'').toLowerCase()==='true';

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
export async function updateSlackView(env,viewId,view){
  const response=await fetch('https://slack.com/api/views.update',{
    method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,
      'Content-Type':'application/json'},
    body:JSON.stringify({view_id:viewId,view})
  });
  const answer=await response.json().catch(()=>({}));
  if(!response.ok||!answer.ok)throw Error('Slack views.update failed: '+clean(answer.error||response.status));
}
async function loadPicker(env,token,date,message='',originChannel=''){
  const meetings=await listOpsMeetingsByDate(env,date,originChannel);
  return buildOpsMeetingPicker(token,date,meetings,message);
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
  if(!canonical(env)&&!await opsLiveRoleAllowed(env,actor,channel))
    return {ok:false,error:'An active PM/APM organization role is required for meeting outcomes.'};
  const date=todayKeyInZone('America/Chicago'),token=crypto.randomUUID();
  const state={userId:actor,channelId:channel,teamId,createdAt:Date.now(),
    date,stage:'pick'};
  if(!canonical(env)&&!await writeRuntimeValue(env,stateKey(token),state,TTL))
    return {ok:false,error:'Could not create the Ops meeting update session.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,trigger,buildOpsMeetingLoadingView(token));
  const id=clean(opened?.view?.id);
  if(!id)return {ok:false,error:'Slack did not return a modal ID.'};
  modalTiming('ops','open',state.createdAt);
  const load=async()=>{
    let authorized=!canonical(env),stored=!canonical(env);
    try{
      if(canonical(env)){
        authorized=await opsLiveRoleAllowed(env,actor,channel);
        if(!authorized){await updateSlackView(env,id,modalFailureView(OPS_PICK_CALLBACK,token,'Ops meeting update','An active PM/APM organization role is required.'));return;}
        const [view,ok]=await Promise.all([loadPicker(env,token,date,'',channel),writeRuntimeValue(env,stateKey(token),state,TTL)]);
        stored=ok;
        if(!stored)throw Error('Session storage unavailable');
        await updateSlackView(env,id,view);
      }else await updateSlackView(env,id,await loadPicker(env,token,date,'',channel));
      modalTiming('ops','picker_ready',state.createdAt);
    }catch(error){
      console.warn('Ops meeting picker load failed',clean(error?.message).slice(0,120));
      if(authorized&&!stored)stored=await writeRuntimeValue(env,stateKey(token),state,TTL).catch(()=>false);
      await updateSlackView(env,id,authorized&&stored?buildOpsMeetingPicker(token,date,[],'Meeting list unavailable. Enter the Response ID directly.'):
        modalFailureView(OPS_PICK_CALLBACK,token,'Ops meeting update','Unable to load this session. Close and reopen the command.')).catch(()=>{});
    }
  };
  if(ctx?.waitUntil)defer(ctx,load(),'lookup');
  else await load();
  return {ok:true};
}

export function formatOpsOutcomeReply(row,audit,verdict,isTest=false){
  if(verdict==='Cancelled')return [isTest?'*TEST — Meeting Cancelled*':'*Meeting Cancelled*','*Client:* '+escapeSlack(row.account),'*Response ID:* '+escapeSlack(row.response_id),'*OEM / Prospect:* '+escapeSlack(row.company_name)+' / '+escapeSlack(row.prospect_name),'*Meeting date:* '+escapeSlack(row.actual_date),'*Recorded by:* <@'+audit.recorded_by+'>','*Original QBO achievement:* Unchanged'].join('\n');
  const lines=[isTest?'*TEST — Ops Meeting Outcome Recorded*':'*Ops Meeting Outcome Recorded*',
    '*Client:* '+escapeSlack(row.account),
    '*Response ID:* '+escapeSlack(row.response_id),
    '*OEM / Prospect:* '+escapeSlack(row.company_name)+' / '+escapeSlack(row.prospect_name),
    '*Meeting date:* '+escapeSlack(row.actual_date),
    '*Prospect showed?* '+(audit.prospect_showed?'Yes':'No'),
    '*Client showed?* '+(audit.client_showed?'Yes':'No'),
    '*Rating (1–10):* '+(audit.rating===null?'Not provided':audit.rating+'/10'),
    '*Outcome:* '+escapeSlack(['Show','No Show'].includes(verdict)?meetingAttendanceLabel(audit.prospect_showed,audit.client_showed):verdict),
    '*Recorded by:* <@'+audit.recorded_by+'>',
    '*Original QBO achievement:* Unchanged'];
  if(audit.previous)lines.push('_This submission corrects the earlier outcome for the same meeting attempt._');
  if(audit.notes)lines.push('*Notes:*\n'+escapeSlack(audit.notes).slice(0,1900));
  return lines.join('\n');
}
const outcomeDate=audit=>{
  const at=audit?.happened_at_utc||audit?.recorded_at_utc;
  return opsBusinessDate(at&&Number.isFinite(Date.parse(at))?at:new Date());
};
export async function postOpsOutcomeReply(env,row,result){
  if(!result.ok||result.already||!result.audit)return;
  if(canonical(env))return deliverMeetingUpdate(env,row.response_id,result.eventId);
  const ops=await getDelivery(env,row,'OPS_HANDOFF');
  const isTest=qboIsTestOrigin(env,row?.source_channel_id);
  const dailyChannel=qboNotificationTarget(env,'ops');
  const useDaily=!isTest&&dailyOpsThreadsEnabled(env,dailyChannel,outcomeDate(result.audit));
  const hasOld=ops?.record?.status==='SENT'&&ops.record.channel_id&&ops.record.ts;
  if(!useDaily&&!hasOld)return;
  const channel=useDaily?dailyChannel:ops.record.channel_id;
  const key='OPS_OUTCOME_'+result.eventId;
  const claim=await claimDelivery(env,row,key);
  if(!claim.claimed)return;
  try{
    const threadTs=useDaily?await dailyOpsRootOrFallback(env,channel,'outcomes',outcomeDate(result.audit)):
      (ops.record.thread_ts||ops.record.ts);
    const response=await postSlackMessage(env.SLACK_BOT_TOKEN,
      channel,formatOpsOutcomeReply(row,result.audit,result.verdict,isTest),
      {threadTs,clientMsgId:await outcomeMessageId(result.eventId)});
    await completeDelivery(env,claim.id,{ok:true,channelId:channel,
      ts:response.ts||'',extra:threadTs?{thread_ts:threadTs}:{}});
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:clean(error?.message)}).catch(()=>{});
    throw error;
  }
}
// QFR/numeric IDs have no CHUCK OPS_HANDOFF thread. Announce their recorded
// outcome in the configured OPS channel without touching workbook-owned QBOs.
// Stable client_msg_id and the ledger's view-ID idempotency guard protect
// Slack retries from generating separate announcements.
async function outcomeMessageId(eventId){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('ops-qfr-notify:v1:'+eventId)));
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const h=Array.from(bytes.slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20,32);
}
export async function postLegacyOutcomeNotification(env,row,result){
  if(!result?.ok||result.already||!result.audit||!isLegacyMeetingRow(env,row))
    return {sent:false,reason:'not-a-new-qfr-outcome'};
  if(canonical(env))return deliverMeetingUpdate(env,row.response_id,result.eventId);
  const channel=qboNotificationTarget(env,'ops');
  if(!channel)throw Error('Missing configured CHUCK_QBO_OPS_CHANNEL_ID');
  const message=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,
    formatOpsOutcomeReply(row,result.audit,result.verdict),
    {clientMsgId:await outcomeMessageId(result.eventId),
      threadTs:await dailyOpsRootOrFallback(env,channel,'outcomes',outcomeDate(result.audit))});
  return {sent:true,channel,ts:clean(message?.ts)};
}
async function outcomeConfirmation(env,user,channel,id,verdict){
  if(channel&&user)
    await postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,user,
      'Meeting outcome saved for '+id+' — '+verdict+'. Response ID unchanged.');
}
// The one outcome form, for a meeting already loaded and authorized. Null if the session
// could not be stored.
async function outcomeFormFor(env,token,state,row){
  const legacy=isLegacyMeetingRow(env,row);
  if(legacy&&!legacyOutcomeLedgerEnabled(env))return buildOpsLegacyInfoView(token,row);
  const [attempt,cancelJourney]=await Promise.all([
    legacy?readLegacyOutcomeAttempt(env,row):readOpsOutcomeAttempt(env,row),
    cancellationEnabled(env)&&row.activity_version==null?loadTwoTableJourney(env,row.response_id).catch(()=>null):Promise.resolve(null)
  ]);
  const next={...state,stage:'outcome',responseId:row.response_id,cancelVersion:row.activity_version??cancelJourney?.version,
    intakeVersion:row.updated_at,trackerVersion:row.tracker_updated_at,
    attemptKey:attempt.attemptKey,priorEventId:attempt.prior?.event_id||''};
  if(!await writeRuntimeValue(env,stateKey(token),next,TTL))return null;
  return buildOpsMeetingOutcomeView(token,row,attempt.prior,attempt.history||[]);
}
/** Entry point for reminder buttons: the same form, session and submit handler as
 * /ops-meeting-update, with the meeting already chosen. */
export async function openOutcomeFormForMeeting(env,token,{actor,channel,teamId,responseId}){
  const row=await loadOpsMeeting(env,responseId,channel).catch(()=>null);
  if(!row)return null;
  return outcomeFormFor(env,token,{userId:actor,channelId:channel,teamId,createdAt:Date.now(),
    date:ctMeetingDate(row)},row);
}
export async function handleOpsMeetingUpdateInteraction(payload,env,ctx){
  const kind=payload?.type,callback=payload?.view?.callback_id;
  const isPicker=kind==='view_submission'&&callback===OPS_PICK_CALLBACK;
  const isOutcome=kind==='view_submission'&&callback===OPS_OUTCOME_CALLBACK;
  if(!isPicker&&!isOutcome)return {handled:false};
  const field=isPicker?'lookup_date':'prospect_showed';
  if(!opsMeetingUpdateEnabled(env))return errors(field,'Ops meeting updates are disabled.');
  const token=clean(payload?.view?.private_metadata);
  const state=await readRuntimeValue(env,stateKey(token)).catch(()=>null);
  if(!sessionOk(state,payload,env))
    return errors(field,'This session expired or is not authorized. Reopen /ops-meeting-update.');
  const actor=state.userId;
  if(!await opsLiveRoleAllowed(env,actor,state.channelId))
    return errors(field,'Your PM/APM meeting-outcome permission is no longer active.');
  if(isPicker){
    if(state.stage!=='pick')return errors('lookup_date','This selection is no longer active.');
    const chosen=parseOpsMeetingPick(payload);
    if(!parseDateKey(chosen.date))return errors('lookup_date','Choose a valid calendar date.');
    if(chosen.date!==state.date&&!chosen.manualId){
      const view=await loadPicker(env,token,chosen.date,
        'Now showing meetings on the selected CT date.',state.channelId).catch(()=>
          buildOpsMeetingPicker(token,chosen.date,[],'Meeting lookup failed.'));
      if(!await writeRuntimeValue(env,stateKey(token),{...state,date:chosen.date},TTL))
        return errors('lookup_date','Could not update your meeting search.');
      return viewUpdate(view);
    }
    const id=chosen.manualId||chosen.responseId;
    const chosenField=chosen.manualId?'manual_response_id':'selected_meeting';
    if(!isAnyMeetingId(id))
      return errors(id?chosenField:'lookup_date',
        'Choose an approved meeting or enter its Response ID.');
    const started=Date.now();
    const row=await loadOpsMeeting(env,id,state.channelId).catch(()=>null);
    if(!row||(!chosen.manualId&&ctMeetingDate(row)!==state.date))
      return errors(chosenField,'The meeting is unavailable or its scheduled day changed.');
    const view=await outcomeFormFor(env,token,state,row);
    if(!view)return errors('lookup_date','Could not open the selected meeting.');
    modalTiming('ops','details_ready',started);
    return viewUpdate(view);
  }
  if(state.stage!=='outcome'||(integerResponseIdsEnabled(env)?!isAnyMeetingId(state.responseId):(!isChuckMeetingRid(state.responseId)&&
      !(isLegacyQfrMeetingId(state.responseId)&&legacyOutcomeLedgerEnabled(env)))))
    return errors('prospect_showed','This meeting selection is invalid. Start again.');
  const form=parseOpsMeetingOutcome(payload);
  // Reschedule hands off to the existing /qbo-reschedule editor for this meeting: same PM/APM
  // permission, eligibility (no rescheduling a Show with both attendees), validation and writes.
  if(form.reschedule){
    const opened=await prepareSdrFollowupReschedule(env,{actor,channel:state.channelId,fromOpsForm:true,
      team:clean(payload?.team?.id||payload?.user?.team_id),meetingId:state.responseId}).catch(()=>({ok:false,message:'Rescheduling is unavailable. Use /qbo-reschedule.'}));
    if(!opened.ok)return errors('meeting_disposition',opened.message||'This meeting cannot be rescheduled.');
    return viewUpdate(opened.view);
  }
  const issues=form.cancelled?{}:validateOpsMeetingOutcome(form);
  if(Object.keys(issues).length)return {handled:true,responseBody:{
    response_action:'errors',errors:issues}};
  const row=await loadOpsMeeting(env,state.responseId,state.channelId).catch(()=>null);
  if(!row||row.updated_at!==state.intakeVersion||
      row.tracker_updated_at!==state.trackerVersion)
    return errors('prospect_showed',
      'Meeting details or outcome changed since you opened this form. Reopen /ops-meeting-update.');
  if(closedMeetingDisposition(row))return errors('prospect_showed','Meeting is '+closedMeetingDisposition(row)+'. No PM attendance update is required.');
  const legacy=isLegacyMeetingRow(env,row);
  if(legacy&&!legacyOutcomeLedgerEnabled(env))return errors('prospect_showed','Legacy outcome updates are disabled.');
  // A QFR outcome does not touch qbo_records, so the version check above cannot see one
  // saved by someone else while this form was open.
  if(state.priorEventId!==undefined&&!form.cancelled){
    const latest=await (legacy?readLegacyOutcomeAttempt(env,row):readOpsOutcomeAttempt(env,row));
    if(latest.attemptKey!==state.attemptKey)return errors('prospect_showed','This meeting has been rescheduled. Reopen /ops-meeting-update.');
    if((latest.prior?.event_id||'')!==state.priorEventId)
      return errors('prospect_showed','This meeting outcome has already been updated.');
  }
  const save=legacy?saveLegacyMeetingOutcome:saveOpsMeetingOutcome;
  const result=await (form.cancelled?cancelMeeting(env,{id:row.response_id,actor,source:'SLACK_PM',requestId:'slack-'+clean(payload?.view?.id),expectedVersion:state.cancelVersion,expectedUpdatedAt:state.intakeVersion}):save(env,{row,actor,
    viewId:clean(payload?.view?.id),attemptKey:state.attemptKey,form,originChannel:state.channelId})).catch(error=>{
      console.warn('Ops meeting outcome save failed',clean(error?.message).slice(0,130));
      return {ok:false,reason:'database-failure'};
    });
  if(!result.ok)return errors('prospect_showed',
    'The outcome could not be saved ('+String(result.reason||'conflict')+
    '). Reopen /ops-meeting-update and retry.');
  if(!result.already){
    if(legacy)defer(ctx,postLegacyOutcomeNotification(env,row,result),'ops-QFR-channel-notification');
    else defer(ctx,postOpsOutcomeReply(env,row,result),'ops-card reply');
    defer(ctx,outcomeConfirmation(env,actor,state.channelId,row.response_id,result.verdict),
      'requester confirmation');
  }
  return complete();
}
