// Historical non-strict QBO reschedule behavior; excluded from production canonical compilation.
// Audited rescheduling of CHUCK-created A-series Meeting QBOs only.
// Production meeting state is read and updated directly in official qbo_records.
// Schedule changes and identity changes are independent transactions/decisions.
import {getOrgPerson,getSdrMapping} from '../../data/db/organization/store.js';
import {isChuckSuperAdmin,CHUCK_ADMIN_ROLE} from '../../admin/permissions.js';
import {openSlackModal,postSlackMessage,postSlackEphemeral} from '../../integrations/slack/client.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';
import {getQboIntake,getDelivery,claimDelivery,completeDelivery} from './approvalStore.js';
import {isChuckMeetingRid} from './rid.js';
import {isLegacyQfrMeetingId,loadApprovedLegacyMeeting,listApprovedProductionMeetings} from './meetingCatalog.js';
import {qboCompanyRolloutEnabled,qboIsTestOrigin,qboProductionSourceAllowed,isAuthorizedSdrPerson} from './commandAccess.js';
import {readQboProductionMirror} from './qboProductionWriter.js';
import {loadTwoTableRescheduleMeeting,applyTwoTableReschedule,decideTwoTableIdentity} from './twoTableReschedule.js';
const strict=env=>String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()==='true';
import {qboProductionUpsertStatement} from './qboProductionWriter.js';
import {canonicalMeetingEnabled,canonicalMeetingColumns,hydrateCanonicalMeeting,
  canonicalMeetingSourceId,CANONICAL_OWNERSHIP_SQL} from './canonicalMeeting.js';
import {escapeSlack} from './approvalViews.js';
import {calculateQboMeetingTime,normalizeQboClock,QBO_TIME_ZONES,formatQboConvertedMeeting} from './meetingTime.js';
import {todayKeyInZone} from '../../core/dateTime.js';
import {RS_PICK,RS_EDIT,RS_IDENTITY_APPROVE,RS_IDENTITY_REJECT,
  buildRescheduleLoadingView,buildReschedulePicker,parseReschedulePicker,
  buildRescheduleEditor,parseRescheduleEditor,identityReviewBlocks,
  buildLegacyRescheduleInfoView} from './rescheduleViews.js';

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
export function rescheduleRecordOriginAllowed(env,record,originChannel){
  if(isLegacyQfrMeetingId(record?.response_id))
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
  reschedulePilotAllowed(env,session.userId,session.channelId)&&
  session.userId===txt(payload?.user?.id)&&
  Date.now()-session.createdAt<TTL*1000&&
  (!session.teamId||!payload?.team?.id||session.teamId===payload.team.id));

export function isCompletedShow(record){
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
  const manager=admin||(person?.active===1&&person.team==='SDR'&&['ATL','TL'].includes(person.role));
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
  if(isLegacyQfrMeetingId(id)){
    if(!qboCompanyRolloutEnabled(env))return null;
    return loadApprovedLegacyMeeting(env,id);
  }
  if(!isChuckMeetingRid(id))return null;
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return loadTwoTableRescheduleMeeting(env,id);
  const intake=await getQboIntake(env,id);
  if(!intake||intake.qbo_type!=='Meeting'||intake.approval_status!=='APPROVED')return null;
  if(canonicalMeetingEnabled(env,intake.source_channel_id)){
    const record=await db(env).prepare(
      'SELECT i.*, '+canonicalMeetingColumns('q')+' '+
      'FROM qbo_records q JOIN qbo_intake_submissions i ON i.response_id=q.id '+
      'WHERE q.id=? AND '+CANONICAL_OWNERSHIP_SQL+
      " AND i.approval_status='APPROVED' AND i.qbo_type='Meeting' "+
      'AND i.source_channel_id<>? LIMIT 1'
    ).bind(id,canonicalMeetingSourceId(env)).first();
    return hydrateCanonicalMeeting(record);
  }
  return db(env).prepare(
    "SELECT i.*,t.meeting_datetime_ct,t.meeting_datetime_ist,t.canonical_status,"+
    "t.verdict,t.is_show,t.is_no_show,t.is_cancelled,t.is_rescheduled "+
    "FROM qbo_intake_submissions i INNER JOIN qbo_tracker_test t ON t.id=i.response_id "+
    "WHERE i.response_id=? AND i.qbo_type='Meeting' AND i.approval_status='APPROVED' LIMIT 1"
  ).bind(id).first();
}
const meeting=loadRescheduleMeeting;
async function showInProduction(env,id){
  const prod=await db(env).prepare(
    "SELECT is_show,verdict,canonical_status FROM qbo_records WHERE id=? LIMIT 1"
  ).bind(id).first();
  return isCompletedShow(prod);
}
async function eligible(env,userId,row,originChannel){
  if(!row||!rescheduleRecordOriginAllowed(env,row,originChannel))return false;
  const perm=await permission(env,userId,row);
  if(!perm.allowed||isCompletedShow(row)||await showInProduction(env,row.response_id))
    return false;
  if(!qboIsTestOrigin(env,originChannel)&&!row.legacy){
    const mirror=await readQboProductionMirror(env,row.response_id);
    if(mirror?.refresh_run_id!=='CHUCK_SLACK')return false;
  }
  return true;
}
async function listForDate(env,userId,date,originChannel='',client=''){
  const p=await permission(env,userId);
  const manager=p.manager;
  const test=qboIsTestOrigin(env,originChannel);
  const canonical=canonicalMeetingEnabled(env,originChannel);
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env))||canonical){
    return listApprovedProductionMeetings(env,date,{
      limit:96,reschedulable:true,manager,actorId:userId,client
    });
  }
  const join=test?'':" INNER JOIN qbo_records q ON q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK' ";
  const sql="SELECT i.response_id,i.account,i.company_name,i.prospect_name,i.sdr_member_id "+
    "FROM qbo_intake_submissions i INNER JOIN qbo_tracker_test t ON t.id=i.response_id "+join+
    "WHERE i.qbo_type='Meeting' AND i.approval_status='APPROVED' "+
    "AND SUBSTR(COALESCE(NULLIF(t.meeting_datetime_ct,''),i.actual_date),1,10)=? "+
    "AND COALESCE(t.is_show,0)=0 AND "+
    (test?'i.source_channel_id=? ':"i.source_channel_id<>? ")+
    (manager?'':"AND i.sdr_member_id=? ")+
    (client?"AND LOWER(TRIM(i.account))=LOWER(TRIM(?)) ":"")+
    "ORDER BY t.meeting_datetime_ct ASC,i.response_id ASC LIMIT 101";
  const source=txt(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
  const args=[date,source,...(manager?[]:[userId]),...(client?[client]:[])];
  const found=await rows(db(env).prepare(sql).bind(...args));
  // Only managers can list all SDRs. Individual SDRs are still checked against
  // current active mapping when selecting a specific meeting.
  return found;
}
// The client selector represents meetings the requesting employee can actually
// reschedule on the chosen CT date. It is NOT the global client mapping list.
async function clientsWithMeetingsForDate(env,userId,date,originChannel){
  const eligibleMeetings=await listForDate(env,userId,date,originChannel);
  return [...new Set(eligibleMeetings.map(row=>txt(row.account)).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,undefined,{sensitivity:'base'})).slice(0,100);
}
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
  if(!qboIsTestOrigin(env,channelId)){
    const person=await getOrgPerson(env,actor).catch(()=>null);
    const mapping=await getSdrMapping(env,actor).catch(()=>null);
    const manager=(Number(person?.active)===1&&isChuckSuperAdmin(env,actor))||
      (person?.active===1&&person?.team==='SDR'&&['ATL','TL'].includes(person?.role));
    if(!manager&&!(isAuthorizedSdrPerson(person)&&mapping?.active===1))
      return {ok:false,error:'An active SDR, ATL, TL, or CHUCK admin role is required for rescheduling.'};
  }
  const token=crypto.randomUUID();
  const date=todayKeyInZone('America/Chicago');
  const session={userId:actor,channelId,teamId,createdAt:Date.now(),stage:'pick',date,client:'',accounts:[]};
  if(!await writeRuntimeValue(env,key(token),session,TTL))
    return {ok:false,error:'Rescheduling session storage is unavailable.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,trigger,buildRescheduleLoadingView(token));
  const viewId=txt(opened?.view?.id);
  if(viewId)later(ctx,(async()=>{
    try{
      const accounts=await clientsWithMeetingsForDate(env,actor,date,channelId);
      if(!await writeRuntimeValue(env,key(token),{...session,accounts},TTL))
        throw Error('Reschedule session could not load active clients');
      await slackUpdate(env,viewId,buildReschedulePicker(token,date,[],'',accounts));
    }catch(error){
      await slackUpdate(env,viewId,buildReschedulePicker(token,date,[],
        'Meeting lookup unavailable. Retry the command.'));
    }
  })());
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
  // Legacy QFR meetings have no CHUCK-created ATL/Ops handoff cards.
  if(row.legacy)return {row,legacy:true};
  // Both original delivery cards must exist for thread + Ops reference.
  const [atl,ops]=await Promise.all([
    getDelivery(env,row,'ATL_CARD'),getDelivery(env,row,'OPS_HANDOFF')
  ]);
  if(atl.record?.status!=='SENT'||ops.record?.status!=='SENT')
    return {error:'Original ATL/Ops cards are not yet available. Retry after QBO handoff.'};
  return {row};
}
// Invoked from a verified SDR follow-up modal; reuse the exact authorized
// Meeting editor rather than asking for a second Response ID/search.
export async function prepareSdrFollowupReschedule(env,{actor,channel,team,meetingId}){
 if(!enabled(env))return {ok:false,message:'Meeting rescheduling is currently disabled.'};
 if(!reschedulePilotAllowed(env,actor,channel))
  return {ok:false,message:'This Slack location is not authorized for Meeting rescheduling.'};
 if(!isChuckMeetingRid(meetingId))
  return {ok:false,message:'Only CHUCK-owned Meetings can be rescheduled here. Use the official QFR workflow for workbook-owned IDs.'};
 const selected=await selection(env,actor,{responseId:meetingId},channel);
 if(!selected.row||selected.legacy)return {ok:false,message:selected.error||'The Meeting is unavailable for direct rescheduling.'};
 const token=crypto.randomUUID();
 const session={userId:actor,channelId:channel,teamId:team||'',
   createdAt:Date.now(),stage:'edit',date:todayKeyInZone('America/Chicago'),
   responseId:meetingId,directSdrFlow:true};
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
  // Re-query the actor's actual meetings on the new CT date. Never reuse
  // the account roster from a different date or expose other SDRs' clients.
  const accounts=await clientsWithMeetingsForDate(
    env,session.userId,date,session.channelId);
  const candidate=action.action_id==='client_account'?
    txt(action.selected_option?.value):txt(picked.client||session.client);
  const client=accounts.includes(candidate)?candidate:'';
  const meetings=client?await listForDate(
    env,session.userId,date,session.channelId,client):[];
  const current=await readRuntimeValue(env,key(token)).catch(()=>null);
  if(!current||!validSession(current,payload,env)||current.stage!=='pick')return;
  await slackUpdate(env,txt(payload.view?.id),buildReschedulePicker(
    token,date,meetings,'',accounts,client),txt(payload.view?.hash));
  await writeRuntimeValue(env,key(token),{...current,date,client,accounts},TTL);
}
const rejected=payload=>{const a=payload?.actions?.[0];return a&&a.action_id===RS_IDENTITY_REJECT;};
async function feedback(env,payload,message){
  const channel=txt(payload?.channel?.id),user=txt(payload?.user?.id);
  if(channel&&user)await postSlackEphemeral(env.SLACK_BOT_TOKEN,channel,user,message);
}
export async function handleRescheduleInteraction(payload,env,ctx){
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
      const matches=await listForDate(env,actor,picked.date,session.channelId,picked.client)
        .catch(()=>[]);
      if(!picked.responseId||!matches.some(row=>row.response_id===picked.responseId))
        return err('selected_meeting','Choose a meeting for the selected client and date.');
    }
    const chosen=await selection(env,actor,picked,session.channelId);
    if(chosen.error)return err(picked.manualId?'manual_response_id':'selected_meeting',chosen.error);
    const next={...session,stage:'edit',responseId:chosen.row.response_id};
    if(!await writeRuntimeValue(env,key(token),next,TTL))
      return err(picked.manualId?'manual_response_id':'selected_meeting','Session could not advance.');
    return {handled:true,responseBody:{response_action:'update',
      view:chosen.legacy?buildLegacyRescheduleInfoView(token,chosen.row):
        buildRescheduleEditor(token,chosen.row)}};
  }
  if(session.stage!=='edit'||!isChuckMeetingRid(session.responseId))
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
async function pendingIdentity(env,submissionId){
  return db(env).prepare(
    "SELECT r.event_id FROM qbo_intake_events r "+
    "WHERE r.submission_id=? AND r.event_type='RESCHEDULE_IDENTITY_REQUEST' "+
    "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events d WHERE "+
    "d.event_id='rs-decision:'||SUBSTR(r.event_id,LENGTH('rs-request:')+1)) "+
    "ORDER BY r.happened_at DESC LIMIT 1"
  ).bind(submissionId).first();
}
// Production: one optimistic, guarded D1 batch for the canonical schedule,
// intake metadata and immutable audit. A missing canonical write deliberately
// violates qbo_intake_events.submission_id NOT NULL to roll back the batch.
async function applyCanonicalReschedule(env,row,actor,{
  requestId,now,oldSchedule,newSchedule,scheduleChanged,identityChanged,identity
}){
  const database=db(env),testChannel=canonicalMeetingSourceId(env);
  const statements=[];
  if(scheduleChanged){
    statements.push(database.prepare(
      "UPDATE qbo_intake_submissions SET actual_date=?,meeting_time=?,time_zone=?,updated_at=? "+
      "WHERE submission_id=? AND response_id=? AND updated_at=? "+
      "AND approval_status='APPROVED' AND source_channel_id<>?"
    ).bind(newSchedule.date,newSchedule.time,newSchedule.timezone,now,row.submission_id,
      row.response_id,row.updated_at,testChannel));
    statements.push(database.prepare(
      "UPDATE qbo_records AS q SET actual_date=?,meeting_time=?,time_zone=?,meeting_datetime_ct=?,"+
      "meeting_datetime_ist=?,slot_ct=?,canonical_status='Rescheduled',is_rescheduled=1,"+
      "is_show=0,is_no_show=0,is_cancelled=0,verdict=NULL,updated_at=? "+
      "WHERE q.id=? AND "+CANONICAL_OWNERSHIP_SQL+
      " AND updated_at=? AND actual_date=? AND meeting_time=? AND time_zone=? "+
      "AND COALESCE(is_show,0)=0 "+
      "AND LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','showed','attended','completed') "+
      "AND EXISTS (SELECT 1 FROM qbo_intake_submissions i "+
        "WHERE i.response_id=q.id AND i.submission_id=? AND i.updated_at=? "+
        "AND i.approval_status='APPROVED' AND i.source_channel_id<>?)"
    ).bind(newSchedule.date,newSchedule.time,newSchedule.timezone,newSchedule.ct,newSchedule.ist,
      // slot is derived from the prospect wall-clock conversion, never from input text.
      calculateQboMeetingTime(newSchedule.date,newSchedule.time,newSchedule.timezone).slot_ct,
      now,row.response_id,row.canonical_updated_at,
      row.actual_date,row.meeting_time,row.time_zone,
      row.submission_id,now,testChannel));
    statements.push(database.prepare(
      'INSERT INTO qbo_intake_events '+
      '(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) '+
      "VALUES (?,CASE WHEN EXISTS (SELECT 1 FROM qbo_records q "+
      'JOIN qbo_intake_submissions i ON i.response_id=q.id '+
      'WHERE '+CANONICAL_OWNERSHIP_SQL+
      " AND i.submission_id=? AND i.source_channel_id<>? AND i.updated_at=? "+
      "AND q.id=? AND q.updated_at=? AND q.actual_date=? AND q.meeting_time=? "+
      "AND q.time_zone=? AND q.canonical_status='Rescheduled') "+
      "THEN ? ELSE NULL END,'RESCHEDULED',?,?,?)"
    ).bind('rs-schedule:'+requestId,row.submission_id,testChannel,now,row.response_id,
      now,newSchedule.date,newSchedule.time,newSchedule.timezone,row.submission_id,
      actor,now,JSON.stringify({
        request_id:requestId,old:oldSchedule,new:newSchedule,actor,
        identity_change_pending:identityChanged
      })));
  }
  if(identity){
    const canonicalVersion=scheduleChanged?now:row.canonical_updated_at;
    statements.push(database.prepare(
      'INSERT INTO qbo_intake_events '+
      '(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) '+
      "VALUES (?,CASE WHEN EXISTS (SELECT 1 FROM qbo_intake_submissions i "+
      'JOIN qbo_records q ON q.id=i.response_id WHERE '+CANONICAL_OWNERSHIP_SQL+
      " AND i.submission_id=? AND i.source_channel_id<>? "+
      "AND i.approval_status='APPROVED' AND i.updated_at=? "+
      "AND i.prospect_name=? AND LOWER(i.prospect_email)=LOWER(?) "+
      "AND q.prospect_name=? AND LOWER(q.prospect_email)=LOWER(?) "+
      "AND q.updated_at=? "+
      "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events r "+
      "WHERE r.submission_id=i.submission_id AND r.event_type='RESCHEDULE_IDENTITY_REQUEST' "+
      "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events d WHERE d.event_id='rs-decision:'||"+
      "SUBSTR(r.event_id,LENGTH('rs-request:')+1)))) "+
      "THEN ? ELSE NULL END,'RESCHEDULE_IDENTITY_REQUEST',?,?,?)"
    ).bind('rs-request:'+requestId,row.submission_id,testChannel,
      scheduleChanged?now:row.updated_at,identity.old_name,identity.old_email,
      identity.old_name,identity.old_email,canonicalVersion,row.submission_id,actor,now,
      JSON.stringify({request_id:requestId,...identity,requested_by:actor,requested_at:now})));
  }
  const result=await database.batch(statements);
  if(result.some(x=>Number(x?.meta?.changes??x?.changes??0)!==1))
    return {ok:false,message:'A concurrent meeting update prevented the change. Reopen and retry.'};
  return {ok:true,row:await meeting(env,row.response_id),requestId,
    schedule:scheduleChanged?{old:oldSchedule,new:newSchedule}:null,identity};
}
export async function applyReschedule(env,row,actor,form,viewId){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return applyTwoTableReschedule(env,row,actor,form,viewId);
  if(row?.legacy||isLegacyQfrMeetingId(row?.response_id))
    return {ok:false,message:'QFR-owned meetings require workbook-synchronized reschedule processing.'};
  if(!txt(viewId))return {ok:false,message:'Missing Slack view identity.'};
  const before=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone);
  const next=form.converted;
  const scheduleChanged=before.utc_iso!==next.utc_iso||
    row.actual_date!==next.source_date||row.time_zone!==next.source_timezone;
  const identityChanged=txt(row.prospect_name)!==form.prospectName||
    normalized(row.prospect_email)!==normalized(form.prospectEmail);
  if(!scheduleChanged&&!identityChanged)return {ok:false,message:'No meeting changes were entered.'};
  if(identityChanged&&await pendingIdentity(env,row.submission_id))
    return {ok:false,message:'An earlier name/email change is awaiting ATL/TL review.'};
  const canonical=canonicalMeetingEnabled(env,row.source_channel_id);
  const requestId=crypto.randomUUID();
  const now=canonical
    ?new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1,
        (Date.parse(row.canonical_updated_at)||0)+1)).toISOString()
    :stampAfter(row.updated_at);
  const database=db(env);
  const oldSchedule={date:row.actual_date,time:row.meeting_time,timezone:row.time_zone,
    ct:before.meeting_datetime_ct,ist:before.meeting_datetime_ist,
    status:row.canonical_status,verdict:row.verdict,
    is_no_show:row.is_no_show,is_cancelled:row.is_cancelled};
  const newSchedule={date:next.source_date,time:next.source_time,timezone:next.source_timezone,
    ct:next.meeting_datetime_ct,ist:next.meeting_datetime_ist};
  const statements=[];
  if(scheduleChanged){
    statements.push(database.prepare(
      "UPDATE qbo_intake_submissions SET actual_date=?,meeting_time=?,time_zone=?,updated_at=? "+
      "WHERE submission_id=? AND updated_at=? AND approval_status='APPROVED'"
    ).bind(next.source_date,next.source_time,next.source_timezone,now,row.submission_id,row.updated_at));
    statements.push(database.prepare(
      "UPDATE qbo_tracker_test SET actual_date=?,meeting_time=?,time_zone=?,meeting_datetime_ct=?, "+
      "meeting_datetime_ist=?,slot_ct=?,canonical_status='Rescheduled',is_rescheduled=1, "+
      "is_show=0,is_no_show=0,is_cancelled=0,verdict=NULL,updated_at=? WHERE id=? "+
      "AND EXISTS (SELECT 1 FROM qbo_intake_submissions WHERE submission_id=? AND updated_at=?)"
    ).bind(next.source_date,next.source_time,next.source_timezone,next.meeting_datetime_ct,
      next.meeting_datetime_ist,next.slot_ct,now,row.response_id,row.submission_id,now));
    statements.push(database.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "SELECT ?,submission_id,'RESCHEDULED',?,?,? FROM qbo_intake_submissions "+
      "WHERE submission_id=? AND updated_at=?"
    ).bind('rs-schedule:'+requestId,actor,now,JSON.stringify({
      request_id:requestId,old:oldSchedule,new:newSchedule,actor,identity_change_pending:identityChanged
    }),row.submission_id,now));
  }
  const identity=identityChanged?{
    old_name:row.prospect_name,old_email:row.prospect_email,
    new_name:form.prospectName,new_email:form.prospectEmail
  }:null;
  if(canonical)return applyCanonicalReschedule(env,row,actor,{
    requestId,now,oldSchedule,newSchedule,scheduleChanged,identityChanged,identity
  });
  if(identity){
    statements.push(database.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "SELECT ?,submission_id,'RESCHEDULE_IDENTITY_REQUEST',?,?,? "+
      "FROM qbo_intake_submissions WHERE submission_id=? AND approval_status='APPROVED' "+
      "AND prospect_name=? AND LOWER(prospect_email)=LOWER(?) " +
      "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events r WHERE r.submission_id=? " +
      "AND r.event_type='RESCHEDULE_IDENTITY_REQUEST' AND NOT EXISTS " +
      "(SELECT 1 FROM qbo_intake_events d WHERE d.event_id='rs-decision:'||" +
      "SUBSTR(r.event_id,LENGTH('rs-request:')+1)))"
    ).bind('rs-request:'+requestId,actor,now,JSON.stringify({
      request_id:requestId,...identity,requested_by:actor,requested_at:now
    }),row.submission_id,row.prospect_name,row.prospect_email,row.submission_id));
  }
  // A schedule change is mirrored after the existing tracker projection is
  // updated. Pending prospect identity edits must NOT flow into production.
  if(scheduleChanged){
    const official=qboProductionUpsertStatement(env,database,row.submission_id);
    if(official)statements.push(official);
  }
  await database.batch(statements);
  if(scheduleChanged){
    const audit=await database.prepare('SELECT event_id FROM qbo_intake_events WHERE event_id=?')
      .bind('rs-schedule:'+requestId).first();
    if(!audit)return {ok:false,message:'Meeting changed concurrently. Refresh and retry.'};
  }
  if(identity){
    const audit=await database.prepare('SELECT event_id FROM qbo_intake_events WHERE event_id=?')
      .bind('rs-request:'+requestId).first();
    if(!audit)return {ok:false,message:'Prospect identity changed concurrently. Refresh and retry.'};
  }
  return {ok:true,row:await meeting(env,row.response_id),requestId,
    schedule:scheduleChanged?{old:oldSchedule,new:newSchedule}:null,identity};
}
// Approved identity corrections touch the official row directly. Rejecting a
// correction leaves both the original record and the meeting schedule intact.
async function approveCanonicalIdentity(env,row,requestId,actor,req,data,time){
  const database=db(env),testChannel=canonicalMeetingSourceId(env);
  const statements=[
    database.prepare(
      "UPDATE qbo_intake_submissions SET prospect_name=?,prospect_email=?,updated_at=? "+
      "WHERE submission_id=? AND response_id=? AND updated_at=? "+
      "AND prospect_name=? AND LOWER(prospect_email)=LOWER(?) "+
      "AND approval_status='APPROVED' AND source_channel_id<>? "+
      "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events WHERE event_id=?)"
    ).bind(data.new_name,data.new_email,time,row.submission_id,row.response_id,
      row.updated_at,data.old_name,data.old_email,testChannel,'rs-decision:'+requestId),
    database.prepare(
      "UPDATE qbo_records AS q SET prospect_name=?,prospect_email=?,updated_at=? "+
      "WHERE q.id=? AND "+CANONICAL_OWNERSHIP_SQL+
      " AND updated_at=? AND prospect_name=? AND LOWER(prospect_email)=LOWER(?) "+
      "AND COALESCE(is_show,0)=0 "+
      "AND LOWER(TRIM(COALESCE(verdict,''))) NOT IN ('show','showed','attended','completed') "+
      "AND EXISTS (SELECT 1 FROM qbo_intake_submissions i "+
      "WHERE i.response_id=q.id AND i.submission_id=? AND i.updated_at=? "+
      "AND i.prospect_name=? AND LOWER(i.prospect_email)=LOWER(?) AND i.source_channel_id<>?)"
    ).bind(data.new_name,data.new_email,time,row.response_id,
      row.canonical_updated_at,data.old_name,data.old_email,
      row.submission_id,time,data.new_name,data.new_email,testChannel),
    database.prepare(
      'INSERT INTO qbo_intake_events '+
      '(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) '+
      "VALUES (?,CASE WHEN EXISTS (SELECT 1 FROM qbo_intake_submissions i "+
      "JOIN qbo_records q ON q.id=i.response_id WHERE "+CANONICAL_OWNERSHIP_SQL+
      " AND i.submission_id=? AND i.source_channel_id<>? AND i.updated_at=? "+
      "AND q.updated_at=? AND q.prospect_name=? AND LOWER(q.prospect_email)=LOWER(?) "+
      "AND i.prospect_name=? AND LOWER(i.prospect_email)=LOWER(?)) "+
      "THEN ? ELSE NULL END,'RESCHEDULE_IDENTITY_APPROVED',?,?,?)"
    ).bind('rs-decision:'+requestId,row.submission_id,testChannel,time,
      time,data.new_name,data.new_email,data.new_name,data.new_email,
      row.submission_id,actor,time,
      JSON.stringify({request_id:requestId,decision:'APPROVED',
        requested_by:req.actor_member_id,
        old_name:data.old_name,old_email:data.old_email,
        new_name:data.new_name,new_email:data.new_email}))
  ];
  const result=await database.batch(statements);
  if(result.some(r=>Number(r?.meta?.changes??r?.changes??0)!==1))
    return {ok:false,message:'Concurrent identity change prevented approval; reopen the request.'};
  const after=await meeting(env,row.response_id);
  if(after?.prospect_name!==data.new_name||after?.prospect_email!==data.new_email)
    return {ok:false,message:'Identity approval could not be verified in qbo_records.'};
  return {ok:true,message:'Prospect identity change approved in the official QBO record.',
    row:after,
    notify:{id:requestId,type:'identity',old:{name:data.old_name,email:data.old_email},
      new:{name:data.new_name,email:data.new_email},actor:req.actor_member_id,approver:actor}};
}
export async function decideIdentity(env,responseId,requestId,actor,approve){
  if(((typeof CHUCK_QBO_CANONICAL_BUILD !== 'undefined' && CHUCK_QBO_CANONICAL_BUILD) || strict(env)))return decideTwoTableIdentity(env,responseId,requestId,actor,approve);
  if(!isChuckMeetingRid(responseId)||!/^[-0-9a-f]{36}$/i.test(requestId))
    return {ok:false,message:'Invalid identity request.'};
  const reviewer=await permission(env,actor);
  if(!reviewer.manager)return {ok:false,message:'Only an active SDR ATL/TL can review identity changes.'};
  const row=await meeting(env,responseId);
  if(!row)return {ok:false,message:'Original meeting is not available.'};
  const database=db(env);
  const req=await database.prepare(
    "SELECT actor_member_id,details_json FROM qbo_intake_events "+
    "WHERE event_id=? AND submission_id=? AND event_type='RESCHEDULE_IDENTITY_REQUEST'"
  ).bind('rs-request:'+requestId,row.submission_id).first();
  if(!req)return {ok:false,message:'Identity change request not found.'};
  if(req.actor_member_id===actor)return {ok:false,message:'Requester cannot approve their own identity change.'};
  const data=parseJson(req.details_json);
  const prior=await database.prepare(
    'SELECT event_id FROM qbo_intake_events WHERE event_id=?'
  ).bind('rs-decision:'+requestId).first();
  if(prior)return {ok:false,message:'This identity request was already decided.'};
  if(isCompletedShow(row)||await showInProduction(env,responseId))
    return {ok:false,message:'Completed Show meetings cannot be modified.'};
  if(row.prospect_name!==data.old_name||
    normalized(row.prospect_email)!==normalized(data.old_email))
    return {ok:false,message:'Prospect identity has changed since this request. Reopen /reschedule.'};
  const canonical=canonicalMeetingEnabled(env,row.source_channel_id);
  const time=canonical
    ?new Date(Math.max(Date.now(),(Date.parse(row.updated_at)||0)+1,
        (Date.parse(row.canonical_updated_at)||0)+1)).toISOString()
    :stampAfter(row.updated_at);
  if(!approve){
    const rejected=await database.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "VALUES (?,?,'RESCHEDULE_IDENTITY_REJECTED',?,?,?)"
    ).bind('rs-decision:'+requestId,row.submission_id,actor,time,
      JSON.stringify({request_id:requestId,decision:'REJECTED',requested_by:req.actor_member_id,
        old_name:data.old_name,old_email:data.old_email,new_name:data.new_name,new_email:data.new_email}))
      .run();
    return {ok:Number(rejected?.meta?.changes||0)===1,
      message:'Prospect identity change rejected. Existing name/email preserved.'};
  }
  if(canonical)return approveCanonicalIdentity(env,row,requestId,actor,req,data,time);
  const approvedStatements=[
    database.prepare(
      "UPDATE qbo_intake_submissions SET prospect_name=?,prospect_email=?,updated_at=? "+
      "WHERE submission_id=? AND prospect_name=? AND LOWER(prospect_email)=LOWER(?) "+
      "AND NOT EXISTS (SELECT 1 FROM qbo_intake_events WHERE event_id=?)"
    ).bind(data.new_name,data.new_email,time,row.submission_id,data.old_name,data.old_email,'rs-decision:'+requestId),
    database.prepare(
      "UPDATE qbo_tracker_test SET prospect_name=?,prospect_email=?,updated_at=? WHERE id=? "+
      "AND EXISTS (SELECT 1 FROM qbo_intake_submissions WHERE submission_id=? "+
      "AND prospect_name=? AND prospect_email=?)"
    ).bind(data.new_name,data.new_email,time,row.response_id,row.submission_id,data.new_name,data.new_email),
    database.prepare(
      "INSERT OR IGNORE INTO qbo_intake_events "+
      "(event_id,submission_id,event_type,actor_member_id,happened_at,details_json) "+
      "SELECT ?,submission_id,'RESCHEDULE_IDENTITY_APPROVED',?,?,? "+
      "FROM qbo_intake_submissions WHERE submission_id=? AND prospect_name=? AND prospect_email=?"
    ).bind('rs-decision:'+requestId,actor,time,
      JSON.stringify({request_id:requestId,decision:'APPROVED',requested_by:req.actor_member_id,
        old_name:data.old_name,old_email:data.old_email,new_name:data.new_name,new_email:data.new_email}),
      row.submission_id,data.new_name,data.new_email)
  ];
  // Only the ATL/TL approved name/email is propagated; rejected requests
  // never touch qbo_records. Preserve any earlier independent schedule update.
  const official=qboProductionUpsertStatement(env,database,row.submission_id);
  if(official)approvedStatements.push(official);
  await database.batch(approvedStatements);
  const verified=await database.prepare(
    "SELECT event_id FROM qbo_intake_events WHERE event_id=? AND actor_member_id=?"
  ).bind('rs-decision:'+requestId,actor).first();
  if(!verified)return {ok:false,message:'A concurrent edit prevented identity approval.'};
  const approvedEvent=await database.prepare("SELECT event_type FROM qbo_intake_events WHERE event_id=? AND actor_member_id=?")
    .bind('rs-decision:'+requestId,actor).first();
  const after=await meeting(env,responseId);
  if(approvedEvent?.event_type!=='RESCHEDULE_IDENTITY_APPROVED'||
     after?.prospect_name!==data.new_name||after?.prospect_email!==data.new_email)
    return {ok:false,message:'Identity approval was not applied; another decision may have won.'};
  return {ok:true,message:'Prospect identity change approved and recorded.',
    row:await meeting(env,responseId),
    notify:{id:requestId,type:'identity',old:{name:data.old_name,email:data.old_email},
      new:{name:data.new_name,email:data.new_email},actor:req.actor_member_id,approver:actor}};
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
  const claim=await claimDelivery(env,row,deliveryKey);
  if(!claim.claimed)return {ok:claim.done};
  try{
    const result=await postSlackMessage(env.SLACK_BOT_TOKEN,channel,text,options);
    await completeDelivery(env,claim.id,{ok:true,channelId:channel,ts:result.ts||''});
    return {ok:true};
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:txt(error?.message)});
    return {ok:false};
  }
}
async function notifyChanges(env,row,change){
  if(!row)return;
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
async function requestIdentityApproval(env,row,requestId,change,actor){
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
