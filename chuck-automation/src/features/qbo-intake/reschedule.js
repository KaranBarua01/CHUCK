// Audited rescheduling of CHUCK-created A-series Meeting QBOs only.
// Production meeting state is read and updated directly in official qbo_records.
// Schedule changes and identity changes are independent transactions/decisions.
import {getOrgPerson,getSdrMapping} from '../../data/db/organization/store.js';
import {isChuckSuperAdmin,CHUCK_ADMIN_ROLE} from '../../admin/permissions.js';
import {openSlackModal,postSlackMessage,postSlackEphemeral} from '../../integrations/slack/client.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';
import {getQboIntake,getDelivery,claimDelivery,completeDelivery} from './approvalStore.js';
import {isChuckMeetingRid} from './rid.js';
import {isLegacyQfrMeetingId,isAnyMeetingId,isLegacyMeetingRow,loadApprovedLegacyMeeting,listApprovedProductionMeetings} from './meetingCatalog.js';
import {integerResponseIdsEnabled,responseIdForStorage} from './integerRid.js';
import {applyQfrMeetingReschedule} from './qfrMeetingReschedule.js';
import {qboCompanyRolloutEnabled,qboIsTestOrigin,qboProductionSourceAllowed,qboOpsInvocationAllowed,isAuthorizedSdrPerson} from './commandAccess.js';
import {deliverMeetingUpdate,meetingNoticeIdentity} from './meetingUpdateNotices.js';
import {modalFailureView,modalTiming} from './meetingModalSafety.js';
import {loadTwoTableRescheduleMeeting,applyTwoTableReschedule,decideTwoTableIdentity} from './twoTableReschedule.js';
const strict=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';
import {canonicalMeetingEnabled,canonicalMeetingColumns,hydrateCanonicalMeeting,
  canonicalMeetingSourceId,CANONICAL_OWNERSHIP_SQL} from './canonicalMeeting.js';
import {escapeSlack} from './approvalViews.js';
import {calculateQboMeetingTime,normalizeQboClock,QBO_TIME_ZONES,formatQboConvertedMeeting} from './meetingTime.js';
import {todayKeyInZone} from '../../core/dateTime.js';
import {RS_PICK,RS_EDIT,RS_IDENTITY_APPROVE,RS_IDENTITY_REJECT,
  buildRescheduleLoadingView,buildReschedulePicker,parseReschedulePicker,
  buildRescheduleEditor,parseRescheduleEditor,identityReviewBlocks,
  buildLegacyRescheduleInfoView} from './rescheduleViews.js';
import {isClientNoShowAttempt} from './meetingOutcomeRule.js';

const TTL=7200;
const key=token=>'qbo-reschedule:v1:'+token;
const txt=value=>String(value??'').trim();
const err=(id,message)=>({handled:true,responseBody:{response_action:'errors',errors:{[id]:message}}});
const db=env=>{
  if(!env?.CHUCK_DATA_DB?.prepare||!env?.CHUCK_DATA_DB?.batch)throw Error('CHUCK D1 unavailable');
  return env.CHUCK_DATA_DB;
};
const rows=async(statement)=>{
  const result=await statement.all();
  return Array.isArray(result?.results)?result.results:[];
};
const parseJson=value=>{try{return JSON.parse(value||'{}')}catch{return{}}};
const enabled=env=>String(env?.CHUCK_QBO_RESCHEDULE_ENABLED||'').toLowerCase()==='true';
export const isRescheduleSlashCommand=command=>['/qbo-reschedule','/reschedule'].includes(txt(command).toLowerCase());
// Restrict the initially enabled command to the existing pilot tester and
// QBO test channel. Remove both pilot bindings only after production signoff.
export function reschedulePilotAllowed(env,actor,channel){
  if(qboProductionSourceAllowed(env,channel))return true;
  const expectedUser=txt(env?.CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID);
  const expectedChannel=txt(env?.CHUCK_QBO_RESCHEDULE_PILOT_CHANNEL_ID);
  if(!expectedUser&&!expectedChannel)return !qboCompanyRolloutEnabled(env);
  return Boolean(expectedUser&&expectedChannel&&actor===expectedUser&&channel===expectedChannel);
}
// The outcome form is used in the Ops channel, where /qbo-reschedule itself is not offered.
// Only a session the outcome form created may continue there; the actor's role is still checked.
const rescheduleOriginAllowed=(env,actor,channel,fromOpsForm)=>
  reschedulePilotAllowed(env,actor,channel)||fromOpsForm===true&&qboOpsInvocationAllowed(env,channel);
export function rescheduleRecordOriginAllowed(env,record,originChannel){
  if(isLegacyMeetingRow(env,record))
    return qboCompanyRolloutEnabled(env)&&!qboIsTestOrigin(env,originChannel)&&
      record?.origin==='QFR';
  return qboIsTestOrigin(env,originChannel)
    ?qboIsTestOrigin(env,record?.source_channel_id)
    :qboProductionSourceAllowed(env,record?.source_channel_id);
}
const dated=()=>new Date().toISOString();
const stampAfter=value=>new Date(Math.max(Date.now(),(Date.parse(value)||0)+1)).toISOString();
const normalized=v=>txt(v).toLowerCase();
const isEmail=value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const at=zone=>QBO_TIME_ZONES[zone]||zone;
const validSession=(session,payload,env)=>Boolean(session&&
  rescheduleOriginAllowed(env,session.userId,session.channelId,session.fromOpsForm)&&
  session.userId===txt(payload?.user?.id)&&
  Date.now()-session.createdAt<TTL*1000&&
  (!session.teamId||!payload?.team?.id||session.teamId===payload.team.id));

export function isCompletedShow(record){
  if(isClientNoShowAttempt(record))return false;
  return Number(record?.is_show||0)===1 ||
    /^(show|showed|attended|completed)$/i.test(txt(record?.verdict))||
    /^(show|showed|attended|completed)$/i.test(txt(record?.canonical_status));
}
export async function permission(env,actorId,row=null){
  const [person,map]=await Promise.all([
    getOrgPerson(env,actorId).catch(()=>null),
    getSdrMapping(env,actorId).catch(()=>null)
  ]);
  const admin=Number(person?.active)===1&&isChuckSuperAdmin(env,actorId);
  const manager=admin||(person?.active===1&&person.team==='SDR'&&['ATL','TL'].includes(person.role))||
    (person?.active===1&&person?.team==='APM'&&['PM','APM'].includes(person?.role));
  const pilotOwner=Boolean(row&&txt(row.sdr_member_id)===actorId&&
    actorId===txt(env?.CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID)&&
    person?.active===1&&person.role==='COE_ATL');
  const nativeMine=Boolean(row&&txt(row.sdr_member_id)===actorId&&
    (pilotOwner||(isAuthorizedSdrPerson(person)&&map?.active===1&&
      txt(map.sdr_member_id)===actorId)));
  const legacyMine=Boolean(row?.legacy&&txt(row.sdr_email)&&txt(person?.email)&&
    normalized(row.sdr_email)===normalized(person.email)&&
    isAuthorizedSdrPerson(person)&&map?.active===1&&
    txt(map.sdr_member_id)===actorId);
  const mine=nativeMine||legacyMine;
  return {allowed:manager||mine,manager,role:admin?CHUCK_ADMIN_ROLE:manager?person.role:mine?'SDR':'',mine};
}
export async function loadRescheduleMeeting(env,id){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).loadRescheduleMeeting(env,id);
 if(integerResponseIdsEnabled(env)){
  id=responseIdForStorage(env,id);
  if(!id)return null;
  const native=await loadTwoTableRescheduleMeeting(env,id);
  if(native)return native;
  if(!qboCompanyRolloutEnabled(env))return null;
  return loadApprovedLegacyMeeting(env,id);
 }
 if(isLegacyQfrMeetingId(id)){
  if(!qboCompanyRolloutEnabled(env))return null;
  return loadApprovedLegacyMeeting(env,id);
 }
 if(!isChuckMeetingRid(id))return null;
 return loadTwoTableRescheduleMeeting(env,id);
}
const meeting=loadRescheduleMeeting;
// A loaded, approved canonical row already contains master disposition and
// source ownership. The save path reloads it and applies version/schedule CAS.
async function eligible(env,userId,row,originChannel){
  if(!row||!rescheduleRecordOriginAllowed(env,row,originChannel))return false;
  let mark=null,key=null;
  if(row.legacy){
    mark=await db(env).prepare("SELECT pm_attempt_key,pm_prospect_showed,pm_client_showed FROM qbo_activity WHERE response_id=? AND qbo_type='Meeting'")
      .bind(row.response_id).first();
    key=['qfr',txt(row.actual_date),txt(row.meeting_time),txt(row.time_zone)].join('|');
  }
  // A 'Show (needs rescheduling)' (prospect present, client absent) may be rescheduled; a real Show may not.
  const needsRescheduling=row.legacy?isClientNoShowAttempt(mark,key):isClientNoShowAttempt(row);
  if(isCompletedShow(row)&&!needsRescheduling)return false;
  const perm=await permission(env,userId,row);
  if(!perm.allowed)return false;
  if(row.legacy&&mark?.pm_attempt_key===key&&Number(mark.pm_prospect_showed)===1&&Number(mark.pm_client_showed)===1)return false;
  return true;
}
async function pickerAccess(env,actor,channel){
  const [person,map]=await Promise.all([getOrgPerson(env,actor).catch(()=>null),getSdrMapping(env,actor).catch(()=>null)]);
  const manager=Number(person?.active)===1&&(isChuckSuperAdmin(env,actor)||
    (person.team==='SDR'&&['ATL','TL'].includes(person.role))||
    (person.team==='APM'&&['PM','APM'].includes(person.role)));
  const pilot=qboIsTestOrigin(env,channel)&&actor===txt(env.CHUCK_QBO_RESCHEDULE_PILOT_TESTER_ID)&&Number(person?.active)===1&&person.role==='COE_ATL';
  return {manager,allowed:manager||(isAuthorizedSdrPerson(person)&&Number(map?.active)===1&&txt(map?.sdr_member_id)===actor)||pilot};
}
async function listForDate(env,userId,date,originChannel='',access=null){
 const p=access||await pickerAccess(env,userId,originChannel);
 if(!p.allowed)throw Error('Meeting reschedule access is no longer active');
 if(qboIsTestOrigin(env,originChannel)){
  // A pilot modal must never display production meetings, even for an admin.
  const result=await db(env).prepare("SELECT q.id response_id,q.account,q.company_name,q.prospect_name,'CHUCK' origin FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.refresh_run_id='CHUCK_SLACK' AND q.workflow_source_channel_id=? AND q.qbo='Meeting' AND q.is_approved=1 AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' AND coalesce(q.is_show,0)=0 AND substr(coalesce(nullif(q.meeting_datetime_ct,''),q.actual_date),1,10)=?"+(p.manager?'':" AND q.workflow_sdr_member_id=?")+" ORDER BY q.meeting_datetime_ct,q.id LIMIT 96").bind(originChannel,date,...(p.manager?[]:[userId])).all();
  return (result.results||[]).map(row=>({...row,response_id:String(row.response_id)}));
 }
 return listApprovedProductionMeetings(env,date,{limit:96,reschedulable:true,manager:p.manager,actorId:userId});
}
const accountsFor=meetings=>[...new Set(meetings.map(row=>txt(row.account)).filter(v=>v&&v.length<=150))]
  .sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'})).slice(0,100);
async function slackUpdate(env,viewId,view,hash=''){
  const resp=await fetch('https://slack.com/api/views.update',{
    method:'POST',
    headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({view_id:viewId,view,...(hash?{hash}:{})})
  });
  const j=await resp.json();
  if(!resp.ok||!j?.ok)throw Error('Slack view update failed: '+txt(j?.error).slice(0,90));
}
function later(ctx,promise){
  if(ctx?.waitUntil)ctx.waitUntil(promise.catch(error=>
    console.warn('CHUCK reschedule postcommit delivery failed',txt(error?.message).slice(0,140))));
  else promise.catch(error=>console.warn('CHUCK reschedule delivery failed',txt(error?.message).slice(0,140)));
}
export async function openRescheduleSlashCommand(params,env,ctx){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).openRescheduleSlashCommand(params,env,ctx);
  if(!enabled(env))return {ok:false,error:'Meeting rescheduling is not enabled yet.'};
  if(!isRescheduleSlashCommand(params.get('command')))
    return {ok:false,error:'Unknown rescheduling command.'};
  const actor=txt(params.get('user_id')),teamId=txt(params.get('team_id'));
  const channelId=txt(params.get('channel_id')),trigger=txt(params.get('trigger_id'));
  if(!actor||!channelId||!trigger)return {ok:false,error:'Invalid Slack request identity.'};
  if(!reschedulePilotAllowed(env,actor,channelId))
    return {ok:false,error:qboCompanyRolloutEnabled(env)
      ?'Open /qbo-reschedule in your CHUCK DM or an authorized SDR team channel.'
      :'Rescheduling is currently limited to the authorized QBO pilot user in the QBO test channel.'};
  const started=Date.now(),token=crypto.randomUUID();
  const date=todayKeyInZone('America/Chicago');
  const session={userId:actor,channelId,teamId,createdAt:started,stage:'pick',date,client:'',accounts:[]};
  // Open a blank, close-only modal before any role/meeting/session round trips.
  // No protected data is shown until the server has verified the actor.
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,trigger,buildRescheduleLoadingView(token));
  const viewId=txt(opened?.view?.id);
  if(!viewId)return {ok:false,error:'Slack did not return a modal ID.'};
  modalTiming('reschedule','open',started);
  const load=async()=>{
    let authorized=false,stored=false;
    try{
      const access=await pickerAccess(env,actor,channelId);
      if(!access.allowed){await slackUpdate(env,viewId,modalFailureView(RS_PICK,token,'Reschedule meeting','An active authorized role is required.'));return;}
      authorized=true;
      const meetings=await listForDate(env,actor,date,channelId,access);
      const accounts=accountsFor(meetings);
      stored=await writeRuntimeValue(env,key(token),{...session,accounts},TTL);
      if(!stored)throw Error('Session storage unavailable');
      try{await slackUpdate(env,viewId,buildReschedulePicker(token,date,[],'',accounts));}
      catch(error){await slackUpdate(env,viewId,buildReschedulePicker(token,date,[],'Meeting list unavailable. Use manual Response ID lookup.'));}
      modalTiming('reschedule','picker_ready',started);
    }catch(error){
      console.warn('Reschedule picker load failed',txt(error?.message).slice(0,120));
      if(authorized&&!stored)stored=await writeRuntimeValue(env,key(token),session,TTL).catch(()=>false);
      await slackUpdate(env,viewId,authorized&&stored?buildReschedulePicker(token,date,[],'Meeting lookup unavailable. Use manual lookup or reopen the command.'):
        modalFailureView(RS_PICK,token,'Reschedule meeting','Unable to load this session. Close and reopen the command.')).catch(()=>{});
    }
  };
  if(ctx?.waitUntil)later(ctx,load());else await load();
  return {ok:true};
}
async function selection(env,actor,pick,originChannel){
  let id=pick.responseId;
  if(pick.manualId||pick.manualEmail){
    if(!pick.manualId||!pick.manualEmail)return {error:'Enter both Response ID and the current prospect email.'};
    id=pick.manualId;
  }
  if(!id)return {error:'Select an existing meeting or enter a Response ID and email.'};
  const row=await meeting(env,id);
  if(!row)return {error:'That approved meeting could not be found.'};
  // Check authorization before exposing whether a manual prospect email matches.
  if(!await eligible(env,actor,row,originChannel))return {error:'Meeting unavailable, completed, or not authorized.'};
  if(pick.manualId&&normalized(pick.manualEmail)!==normalized(row.prospect_email))
    return {error:'Response ID and prospect email do not match.'};
  // Validate the selected row directly, not by reloading the entire day's list.
  // Slack notification availability must never block a valid meeting edit.
  if(!pick.manualId&&pick.date&&pick.client&&(txt(row.meeting_datetime_ct||row.actual_date).slice(0,10)!==pick.date||normalized(row.account)!==normalized(pick.client)))
    return {error:'Meeting no longer matches the selected client/date.'};
  return {row};
}
// Invoked from a verified SDR follow-up modal; reuse the exact authorized
// Meeting editor rather than asking for a second Response ID/search.
export async function prepareSdrFollowupReschedule(env,{actor,channel,team,meetingId,fromOpsForm=false}){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).prepareSdrFollowupReschedule(env,{actor,channel,team,meetingId});
 if(!enabled(env))return {ok:false,message:'Meeting rescheduling is currently disabled.'};
 if(!rescheduleOriginAllowed(env,actor,channel,fromOpsForm))
  return {ok:false,message:'This Slack location is not authorized for Meeting rescheduling.'};
 if(!isAnyMeetingId(meetingId))
  return {ok:false,message:'Unsupported Meeting Response ID.'};
 const selected=await selection(env,actor,{responseId:meetingId},channel);
 if(!selected.row)return {ok:false,message:selected.error||'The Meeting is unavailable for direct rescheduling.'};
 const token=crypto.randomUUID();
 const session={userId:actor,channelId:channel,teamId:team||'',
   createdAt:Date.now(),stage:'edit',date:todayKeyInZone('America/Chicago'),
   responseId:meetingId,directSdrFlow:true,...(fromOpsForm?{fromOpsForm:true}:{})};
 if(!await writeRuntimeValue(env,key(token),session,TTL))
  return {ok:false,message:'Could not open rescheduling session.'};
 return {ok:true,view:buildRescheduleEditor(token,selected.row)};
}
// Date and client changes are block_actions: acknowledge immediately, then
// update the existing Slack modal with views.update and its optimistic hash.
// The selected-meeting action_id changes across filters to clear stale choices.
async function refreshPicker(env,payload,token,session){
  if(session.stage!=='pick')return;
  const action=payload.actions?.[0]||{};
  const picked=parseReschedulePicker(payload);
  const date=action.action_id==='search_date'?
    txt(action.selected_date||picked.date):txt(picked.date||session.date);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return;
  // A single authorized query supplies both client and meeting selectors.
  const started=Date.now(),viewId=txt(payload.view?.id),hash=txt(payload.view?.hash);
  try{
    const all=await listForDate(env,session.userId,date,session.channelId);
    const accounts=accountsFor(all);
    const candidate=action.action_id==='client_account'?
      txt(action.selected_option?.value):txt(picked.client||session.client);
    const client=accounts.includes(candidate)?candidate:'';
    const meetings=client?all.filter(row=>normalized(row.account)===normalized(client)):[];
    const current=await readRuntimeValue(env,key(token)).catch(()=>null);
    if(!current||!validSession(current,payload,env)||current.stage!=='pick')return;
    await slackUpdate(env,viewId,buildReschedulePicker(token,date,meetings,'',accounts,client),hash);
    await writeRuntimeValue(env,key(token),{...current,date,client,accounts},TTL);
    modalTiming('reschedule','filter_ready',started);
  }catch(error){
    // A stale Slack hash must not replace a newer user's selection.
    if(/hash_conflict|invalid_hash|not_found/.test(txt(error?.message)))return;
    console.warn('Reschedule filter failed',txt(error?.message).slice(0,120));
    if(/access is no longer active/.test(txt(error?.message)))await slackUpdate(env,viewId,modalFailureView(RS_PICK,token,'Reschedule meeting','Your reschedule permission is no longer active.'),hash).catch(()=>{});
    else await slackUpdate(env,viewId,buildReschedulePicker(token,date,[],'Unable to load the list. Use manual Response ID and email lookup.'),hash).catch(()=>{});
  }
}
const rejected=payload=>{const a=payload?.actions?.[0];return a&&a.action_id===RS_IDENTITY_REJECT;};
async function feedback(env,payload,message){
  const channel=txt(payload?.channel?.id),user=txt(payload?.user?.id);
  if(channel&&user)await postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,user,message);
}
export async function handleRescheduleInteraction(payload,env,ctx){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).handleRescheduleInteraction(payload,env,ctx);
  const action=payload?.type==='block_actions'?payload?.actions?.find(
    a=>[RS_IDENTITY_APPROVE,RS_IDENTITY_REJECT].includes(a.action_id)):null;
  const callback=payload?.view?.callback_id;
  const isPick=payload?.type==='view_submission'&&callback===RS_PICK;
  const isEdit=payload?.type==='view_submission'&&callback===RS_EDIT;
  const filterAction=payload?.type==='block_actions'&&callback===RS_PICK&&
    ['search_date','client_account'].includes(payload.actions?.[0]?.action_id);
  if(!action&&!filterAction&&!isPick&&!isEdit)return {handled:false};
  if(!enabled(env))return isEdit||isPick?err('search_date','Rescheduling is disabled.'):
    {handled:true,responseBody:{}};
  const actor=txt(payload?.user?.id);
  if(action){
    // Approvals must originate from CHUCK's actual QBO approval message.
    const actionChannel=txt(payload?.channel?.id||payload?.container?.channel_id);
    if(!actionChannel||actionChannel!==txt(env?.CHUCK_QBO_APPROVAL_CHANNEL_ID))
      return {handled:true,responseBody:{}};
    const pair=txt(action.value).split('|');
    const msg=await decideIdentity(env,pair[0],pair[1],actor,!rejected(payload))
      .catch(error=>({ok:false,message:txt(error?.message||'Review failed')}));
    later(ctx,feedback(env,payload,msg.ok?msg.message||'Review recorded.':msg.message||'Review unavailable.'));
    if(msg.ok&&msg.notify)later(ctx,notifyChanges(env,msg.row,msg.notify));
    return {handled:true,responseBody:{}};
  }
  const token=txt(payload?.view?.private_metadata);
  const session=await readRuntimeValue(env,key(token)).catch(()=>null);
  if(!validSession(session,payload,env))
    return filterAction?{handled:true,responseBody:{}}:
      err(isPick?'search_date':'actual_date','Session expired or unauthorized. Reopen /qbo-reschedule.');
  if(filterAction){
    if(session.stage!=='pick')return {handled:true,responseBody:{}};
    later(ctx,refreshPicker(env,payload,token,session));
    return {handled:true,responseBody:{}};
  }
  if(isPick){
    const picked=parseReschedulePicker(payload);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(picked.date))return err('search_date','Select a valid meeting date.');
    if(!picked.manualId){
      if(picked.date!==session.date)
        return err('search_date','The meeting list is updating for this date. Select a client after it refreshes.');
      if(!picked.client||!session.accounts?.includes(picked.client))
        return err('client_account','Choose an active client.');
      if(!picked.responseId)
        return err('selected_meeting','Choose a meeting for the selected client and date.');
    }
    const detailsStarted=Date.now();
    const chosen=await selection(env,actor,picked,session.channelId);
    if(chosen.error)return err(picked.manualId?'manual_response_id':'selected_meeting',chosen.error);
    const next={...session,stage:'edit',responseId:chosen.row.response_id};
    if(!await writeRuntimeValue(env,key(token),next,TTL))
      return err(picked.manualId?'manual_response_id':'selected_meeting','Session could not advance.');
    modalTiming('reschedule','details_ready',detailsStarted);
    return {handled:true,responseBody:{response_action:'update',
      view:buildRescheduleEditor(token,chosen.row)}};
  }
  if(session.stage!=='edit'||!isAnyMeetingId(session.responseId))
    return err('actual_date','Session state invalid. Reopen /qbo-reschedule.');
  const form=parseRescheduleEditor(payload);
  if(!form.ampm)return err('meeting_ampm','Select AM or PM.');
  let converted;
  try{
    converted=calculateQboMeetingTime(form.date,normalizeQboClock(form.clock,form.ampm),form.zone);
  }catch(error){return err('meeting_time',txt(error?.message).slice(0,120));}
  if(!form.prospectName||form.prospectName.length>250)return err('prospect_name','Enter a prospect name under 250 characters.');
  if(!isEmail(form.prospectEmail)||form.prospectEmail.length>254)return err('prospect_email','Enter a valid prospect email.');
  const current=await meeting(env,session.responseId);
  if(!await eligible(env,actor,current,session.channelId))return err('actual_date','Meeting is no longer available or you are not authorized.');
  const result=await applyReschedule(env,current,actor,{...form,converted},txt(payload?.view?.id))
    .catch(error=>({ok:false,message:txt(error?.message)}));
  if(!result.ok)return err('actual_date',result.message||'Reschedule could not be saved.');
  if(result.schedule){
    later(ctx,notifyChanges(env,result.row,{id:result.requestId,
      type:'schedule',old:result.schedule.old,new:result.schedule.new,actor}));
    // Future reminders are derived anew from the revised Meeting instant.
    // The reminder send guard also skips any old schedule-key tasks.
    later(ctx,(async()=>{
      const {planApprovedSdrFollowup}=await import('./sdrMeetingConfirmation.js');
      return planApprovedSdrFollowup(env,result.row.response_id);
    })());
  }
  if(result.identity)later(ctx,requestIdentityApproval(env,result.row,result.requestId,result.identity,actor));
  return {handled:true,responseBody:{response_action:'clear'}};
}
// Canonical reschedule and separately reviewed identity decisions.
export async function applyReschedule(env,row,actor,form,viewId){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).applyReschedule(env,row,actor,form,viewId);
 return isLegacyMeetingRow(env,row)?
   applyQfrMeetingReschedule(env,row,actor,form,viewId):
   applyTwoTableReschedule(env,row,actor,form,viewId);
}
export async function decideIdentity(env,responseId,requestId,actor,approve){
 if((typeof CHUCK_QBO_CANONICAL_BUILD==='undefined' && String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'))return (await import('./reschedule.compat.js')).decideIdentity(env,responseId,requestId,actor,approve);
 return decideTwoTableIdentity(env,responseId,requestId,actor,approve);
}
function linkTo(card){
  const channel=txt(card?.channel_id),stamp=txt(card?.ts);
  return /^C[A-Z0-9]+$/.test(channel)&&/^\d{9,13}\.\d{1,9}$/.test(stamp)
    ?'https://app.slack.com/archives/'+channel+'/p'+stamp.replace('.',''):'';
}
export function rescheduleNotificationText(row,change,opsUrl=''){
  const lines=['*Meeting Update — '+escapeSlack(row.response_id)+'*',
    '*Client:* '+escapeSlack(row.account),
    '*Company:* '+escapeSlack(row.company_name),
    '*Changed by:* <@'+change.actor+'>'];
  if(change.type==='schedule'){
    lines.push('*Change:* Rescheduled',
      '*Previous meeting:* '+escapeSlack(change.old.date+' '+change.old.time+' '+at(change.old.timezone)),
      '*New meeting:* '+escapeSlack(change.new.date+' '+change.new.time+' '+at(change.new.timezone)),
      '*New PM time:* '+escapeSlack(formatQboConvertedMeeting(change.new.ct,'CT')),
      '*New India time:* '+escapeSlack(formatQboConvertedMeeting(change.new.ist,'IST')));
    if(change.old.verdict||change.old.status)lines.push(
      '*Prior attempt:* '+escapeSlack(change.old.verdict||change.old.status)+' (preserved in audit history)');
  }else{
    lines.push('*Change:* Prospect identity update',
      '*Name:* '+escapeSlack(change.old.name)+' → '+escapeSlack(change.new.name),
      '*Email:* '+escapeSlack(change.old.email)+' → '+escapeSlack(change.new.email),
      '*ATL/TL approval:* <@'+change.approver+'>');
  }
  if(opsUrl)lines.push('*Original Ops meeting card:* <'+opsUrl+'|Open original card>');
  lines.push('*Original Response ID:* '+escapeSlack(row.response_id)+' (unchanged)',
    '*QBO achievement:* Unchanged');
  return lines.join('\n');
}
async function sendOnce(env,row,deliveryKey,channel,text,options={}){
  const canonical=typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||strict(env);
  const id=canonical?await meetingNoticeIdentity(row.response_id,deliveryKey):null;
  const key=canonical?'RS_DELIVERY_'+id.key.slice('OPS_NOTICE_'.length):deliveryKey;
  const claim=await claimDelivery(env,row,key,canonical?{kind:'message',destination:channel,clientMsgId:id.clientMsgId,...(options.threadTs?{threadTs:options.threadTs}:{})}:{});
  if(!claim.claimed)return {ok:claim.done};
  try{
    const result=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,{...options,...(canonical?{clientMsgId:id.clientMsgId}:{})});
    const complete=await completeDelivery(env,claim.id,{ok:true,channelId:channel,ts:result.ts||'',leaseId:claim.leaseId});
    if(canonical&&!complete?.ok)console.warn('Reschedule message receipt unconfirmed',row.response_id);
    return {ok:canonical?!!complete?.ok:true};
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:txt(error?.message),leaseId:claim.leaseId,uncertain:!error?.slackError&&error?.status!==429,retryAfter:error?.retryAfter});
    return {ok:false};
  }
}
export async function notifyChanges(env,row,change){
  if(!row)return;
  if(typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||strict(env))return deliverMeetingUpdate(env,row.response_id,(change.type==='schedule'?'rs-schedule:':'rs-decision:')+change.id);
  if(isLegacyMeetingRow(env,row)){
    const channel=txt(env?.CHUCK_QBO_OPS_CHANNEL_ID);
    if(!/^C[A-Z0-9]+$/.test(channel))throw Error('Ops channel not configured for legacy rescheduling');
    const text=rescheduleNotificationText(row,change)+
      '\n*Source:* Legacy QFR. CHUCK controls the operational date; the workbook is not automatically edited. Review calendar invitations and QFR source consistency.';
    return postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,{clientMsgId:change.id});
  }
  const [atl,ops]=await Promise.all([getDelivery(env,row,'ATL_CARD'),getDelivery(env,row,'OPS_HANDOFF')]);
  if(atl.record?.status!=='SENT'||ops.record?.status!=='SENT')return;
  const opsUrl=linkTo(ops.record);
  if(!opsUrl)return;
  const text=rescheduleNotificationText(row,change);
  const opsText=rescheduleNotificationText(row,change,opsUrl)+
    '\n*Ops action:* Review the existing meeting invitation and operational calendar; CHUCK has not changed any calendar event.';
  await Promise.all([
    sendOnce(env,row,'RS_ATL_'+change.type+'_'+change.id,atl.record.channel_id,text,
      {threadTs:atl.record.ts}),
    sendOnce(env,row,'RS_OPS_'+change.type+'_'+change.id,ops.record.channel_id,opsText)
  ]);
}
export async function requestIdentityApproval(env,row,requestId,change,actor){
  const channel=txt(env?.CHUCK_QBO_APPROVAL_CHANNEL_ID);
  if(!channel)throw Error('QBO approval channel missing');
  const text=['*Prospect Identity Change — Approval Required*',
    '*Response ID:* '+escapeSlack(row.response_id),
    '*Client:* '+escapeSlack(row.account),
    '*Company:* '+escapeSlack(row.company_name),
    '*Requested by:* <@'+actor+'>',
    '*Name:* '+escapeSlack(change.old_name)+' → '+escapeSlack(change.new_name),
    '*Email:* '+escapeSlack(change.old_email)+' → '+escapeSlack(change.new_email),
    '_Schedule changes have already been applied independently, if any. Only this identity correction awaits approval._'].join('\n');
  return sendOnce(env,row,'RS_APPROVAL_'+requestId,channel,text,
    {blocks:[{type:'section',text:{type:'mrkdwn',text:text.slice(0,2900)}},
      ...identityReviewBlocks(row.response_id,requestId)]});
}
