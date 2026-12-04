// SDR Meeting Confirmations: SOP-based reminders and manual Inform Team updates.
// QBO/QFR canonical schedules are read-only; all follow-ups remain in OPS staging.
import {openSlackModal,openSlackDM,postSlackMessage} from '../../integrations/slack/client.js';
import {getOrgPerson} from '../../data/db/organization/store.js';
import {isAuthorizedSdrPerson,qboProductionSourceAllowed} from './commandAccess.js';
import {isAnyMeetingId} from './meetingCatalog.js';
import {calculateQboMeetingTime,formatQboConvertedMeeting} from './meetingTime.js';
import {readRuntimeValue,writeRuntimeValue} from '../../infrastructure/durableRuntimeState.js';
import {escapeSlack} from './approvalViews.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {currentOpsCtDate} from './meetingOpsStage.js';
import {loadTwoTableJourney,changeTwoTableFollowup} from './twoTableJourneyStore.js';
import {prepareSdrFollowupReschedule} from './reschedule.js';
import {ownTwoTableSdrMeeting,listTwoTableSdrMeetings,saveTwoTableSdrUpdate,
 planTwoTableReminder,fetchTwoTableActiveMeetings,deliverTwoTableReminder,
 dispatchTwoTableReminders,dispatchTwoTableTeamUpdates,currentSdrTasks} from './twoTableSdrRuntime.js';
const useStrict=env=>clean(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED).toLowerCase()==='true';

export const SDR_CONFIRM_COMMAND='/sdr-meeting-confirmation';
export const SDR_PICK_CALLBACK='chuck_sdr_confirm_pick_v1';
export const SDR_UPDATE_CALLBACK='chuck_sdr_confirm_update_v1';
export const SDR_INFORM_BUTTON='chuck_sdr_confirm_inform_team_v1';
export const SDR_RESCHEDULE_BUTTON='chuck_sdr_confirm_reschedule_v1';
const ADVANCE_CRON='30 14 * * *'; // 20:00 Asia/Kolkata
const CHECK_CRON='*/5 * * * *'; // one-hour reminders and durable retry
const TTL_SECONDS=1800;
const clean=value=>String(value??'').trim();
const iso=()=>new Date().toISOString();
const database=env=>{if(!env?.CHUCK_DATA_DB?.prepare||!env.CHUCK_DATA_DB?.batch)throw Error('D1 unavailable');return env.CHUCK_DATA_DB;};
const stateKey=token=>'chuck:sdr-confirmation:v1:'+token;
const enabled=env=>clean(env?.CHUCK_SDR_CONFIRMATION_ENABLED).toLowerCase()==='true';
const automate=env=>enabled(env)&&clean(env?.CHUCK_SDR_REMINDERS_ENABLED).toLowerCase()==='true';
const pt=text=>({type:'plain_text',text:clean(text).slice(0,150)});
const section=text=>({type:'section',text:{type:'mrkdwn',text:clean(text).slice(0,2900)}});
const input=(id,label,element,optional=false)=>({type:'input',block_id:id,label:pt(label),element:{...element,action_id:id},optional});
const errors=(field,message)=>({handled:true,responseBody:{response_action:'errors',errors:{[field]:message}}});
const update=view=>({handled:true,responseBody:{response_action:'update',view}});
const complete=()=>({handled:true,responseBody:{response_action:'clear'}});
const scope=async(env,actor,channel)=>Boolean(enabled(env)&&qboProductionSourceAllowed(env,channel)&&isAuthorizedSdrPerson(await getOrgPerson(env,actor).catch(()=>null)));
const dayKey=(now,zone='Asia/Kolkata')=>{
  const p=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const get=k=>p.find(x=>x.type===k)?.value||'';
  return get('year')+'-'+get('month')+'-'+get('day');
};
export function addCalendarDays(day,days){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(clean(day)))throw Error('Invalid date');
  const time=Date.parse(day+'T12:00:00.000Z');
  if(!Number.isFinite(time))throw Error('Invalid date');
  return new Date(time+days*86400000).toISOString().slice(0,10);
}
export function calendarDayGap(booked,meeting){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(clean(booked))||!/^\d{4}-\d{2}-\d{2}$/.test(clean(meeting)))return null;
  const a=Date.parse(booked+'T12:00:00Z'),b=Date.parse(meeting+'T12:00:00Z');
  if(!Number.isFinite(a)||!Number.isFinite(b))return null;
  return Math.round((b-a)/86400000);
}
export function advanceStageForDay(booked,meeting,today,confirmed=false){
  if(confirmed)return '';
  const gap=calendarDayGap(booked,meeting);
  if(gap===null||gap<0)return '';
  if(gap>=4&&addCalendarDays(meeting,-2)===today)return 'D2';
  if(addCalendarDays(meeting,-1)===today)return 'D1';
  return '';
}
export const FOLLOWUP_RESULTS=Object.freeze([
  ['CONFIRMED','Confirmed'],['NO_ANSWER','DNP / No Answer'],
  ['CALLBACK_REQUESTED','Callback Requested'],
  ['RESCHEDULE_REQUESTED','Reschedule Requested'],
  ['DECLINED','Declined / Cannot Attend'],['CANCELLED','Meeting cancelled (confirmed)'],['OTHER','Other']
]);
export function validateSdrUpdate(status,notes){
  const issues={};
  if(!FOLLOWUP_RESULTS.some(([v])=>v===status))issues.call_result='Select the follow-up result.';
  if(clean(notes).length>2000)issues.notes='Keep the update under 2000 characters.';
  if(status==='OTHER'&&!clean(notes))issues.notes='Explain the outcome and what should happen next.';
  return issues;
}
export const SDR_CALLBACK_CHOICES=Object.freeze([
 ['30','30 minutes from now'],
 ['60','1 hour from now'],
 ['120','2 hours from now'],
 ['CUSTOM','Choose date & time (IST)']
]);
// Routine D2/D1/H2/H1 are always anchored to the verified Meeting instant.
// The callback is a separate SDR-selected task, never an ATL-provided time.
export function validateSdrCallbackChoice(status,choice,date,time,meetingEpochMs,nowMs=Date.now()){
 if(status!=='CALLBACK_REQUESTED')return {dueAtUtc:null,error:null};
 const selected=clean(choice);
 if(selected==='CUSTOM')return validateSdrCallbackSchedule(status,date,time,meetingEpochMs,nowMs);
 if(!['30','60','120'].includes(selected))
  return {dueAtUtc:null,error:'Choose 30 minutes, 1 hour, 2 hours or Custom.'};
 const due=Number(nowMs)+Number(selected)*60000;
 if(!Number.isFinite(due)||!Number.isFinite(meetingEpochMs)||due>=meetingEpochMs)
  return {dueAtUtc:null,error:'Callback would be at or after the Meeting. Reschedule the Meeting instead.'};
 return {dueAtUtc:new Date(due).toISOString(),error:null};
}
// Callback is a user-entered IST instant, never inferred from meeting time.
export function validateSdrCallbackSchedule(status,date,time,meetingEpochMs,nowMs=Date.now()){
  const d=clean(date),t=clean(time);
  if(status!=='CALLBACK_REQUESTED'){
    if(d||t)return {dueAtUtc:null,error:'Callback fields require Callback Requested.'};
    return {dueAtUtc:null,error:null};
  }
  if(!d||!t)return {dueAtUtc:null,error:'Select both callback date and time in IST.'};
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(t))
    return {dueAtUtc:null,error:'Enter a valid callback date and time in IST.'};
  const dateObj=new Date(d+'T00:00:00.000Z');
  if(!Number.isFinite(dateObj.getTime())||dateObj.toISOString().slice(0,10)!==d)
    return {dueAtUtc:null,error:'The callback calendar date is invalid.'};
  const epoch=Date.parse(d+'T'+t+':00+05:30');
  if(!Number.isFinite(epoch)||epoch<=nowMs)
    return {dueAtUtc:null,error:'Callback must be in the future (IST).'};
  if(!Number.isFinite(meetingEpochMs)||epoch>=meetingEpochMs)
    return {dueAtUtc:null,error:'Callback must be before the meeting; request a meeting reschedule instead.'};
  return {dueAtUtc:new Date(epoch).toISOString(),error:null};
}
export function reminderAllowed(stage,latestStatus=''){
  if(stage==='CALLBACK')return latestStatus==='CALLBACK_REQUESTED';
  if(['D2','D1','H2','H1','ATL_APPROVAL'].includes(stage))
    return !latestStatus||latestStatus==='NO_ANSWER';
  return false;
}
function source(row){return row.refresh_run_id==='CHUCK_SLACK'?'CHUCK':'QFR';}
function schedule(row){
  const time=calculateQboMeetingTime(row.actual_date,row.meeting_time,row.time_zone);
  return {key:time.utc_iso,epoch:time.epoch_ms,ct:time.meeting_datetime_ct,ist:time.meeting_datetime_ist};
}

const activeMeeting="q.qbo='Meeting' AND q.is_approved=1 AND COALESCE(q.is_cancelled,0)=0 AND LOWER(TRIM(COALESCE(q.verdict,''))) NOT IN ('show','no show','cancelled','canceled') ";
async function ownMeeting(env,meetingId,actor){if(!isAnyMeetingId(meetingId))return null;return ownTwoTableSdrMeeting(env,meetingId,actor);}
async function myMeetings(env,actor){const today=currentOpsCtDate();return listTwoTableSdrMeetings(env,actor,addCalendarDays(today,-2),addCalendarDays(today,60));}
function picker(token,meetings=[],message=''){
  const blocks=[section('*Select a meeting you booked.* Only approved, active meetings assigned to your SDR identity appear here.'),
    ...(message?[section('*'+escapeSlack(message)+'*')]:[])];
  if(meetings.length){
    blocks.push(input('meeting','Your meeting',{
      type:'static_select',placeholder:pt('Select a meeting'),options:meetings.map(row=>({
        value:row.id,text:pt(row.id+' · '+row.actual_date+' · '+clean(row.account||row.company_name).slice(0,45))
      }))
    },true));
  }else blocks.push(section('_No approved upcoming meetings were found for your SDR account._'));
  blocks.push(input('response_id','Response ID (optional direct lookup)',{
    type:'plain_text_input',max_length:18,placeholder:pt('261120-1, A25 or 1071')
  },true));
  return {type:'modal',callback_id:SDR_PICK_CALLBACK,private_metadata:token,
    title:pt('SDR confirmation'),submit:pt('Continue'),close:pt('Cancel'),blocks};
}
function loading(token){
  return {type:'modal',callback_id:SDR_PICK_CALLBACK,private_metadata:token,
    title:pt('SDR confirmation'),close:pt('Close'),blocks:[section('Loading your booked meetings...')]};
}
export function buildSdrFollowupEntry(token,row,stage='MANUAL',form={}){
  const resultOptions=FOLLOWUP_RESULTS.map(([value,label])=>({value,text:pt(label)}));
  const status=clean(form.status),choice=clean(form.callbackChoice);
  const resultInput={type:'static_select',options:resultOptions,placeholder:pt('Select call result')};
  const selectedResult=resultOptions.find(x=>x.value===status);
  if(selectedResult)resultInput.initial_option=selectedResult;
  const blocks=[
    section('*Meeting:* '+escapeSlack(row.id)+'\n*Client:* '+escapeSlack(row.account||'')+
      '\n*Prospect:* '+escapeSlack(row.prospect_name||'')+
      '\n*Company:* '+escapeSlack(row.company_name||'')+
      '\n*Scheduled:* '+escapeSlack(row.actual_date+' '+row.meeting_time+' '+row.time_zone)+
      '\n*Scheduled in IST:* '+escapeSlack(formatQboConvertedMeeting(schedule(row).ist,'IST'))+
      '\n*Follow-up:* '+escapeSlack(stage==='MANUAL'?'Manual SDR update':stage)),
    // Intentionally submit-driven: pressing Send update reveals the callback
    // selector without writing any task. Slack need not dispatch live choices.
    input('call_result','Result',resultInput),
    input('notes','SDR update',{type:'plain_text_input',multiline:true,max_length:2000,
      placeholder:pt('What happened on the call?'),
      ...(clean(form.notes)?{initial_value:clean(form.notes).slice(0,2000)}:{})},true)
  ];
  if(status==='CALLBACK_REQUESTED'){
    const timings=SDR_CALLBACK_CHOICES.map(([value,label])=>({value,text:pt(label)}));
    const select={type:'static_select',options:timings,placeholder:pt('Select callback timing')};
    const selected=timings.find(x=>x.value===choice);
    if(selected)select.initial_option=selected;
    blocks.push(section('_Choose a callback offset from now, or enter a custom IST time. The callback replaces the superseded pending task. It counts toward the existing five recorded updates._'),
      input('callback_choice','Callback reminder',select));
    if(choice==='CUSTOM'){
      blocks.push(input('callback_date','Callback date (IST)',{type:'datepicker',
        placeholder:pt('Choose callback date'),
        ...(form.callbackDate?{initial_date:form.callbackDate}:{})}),
      input('callback_time','Callback time (IST)',{type:'timepicker',
        placeholder:pt('Choose callback time'),
        ...(form.callbackTime?{initial_time:form.callbackTime}:{})}));
    }
  }
  if(status==='CANCELLED')blocks.push(section('_Use only for an explicitly cancelled meeting, not a declined invitation or a reschedule request. This closes the current meeting and stops its pending reminders._'));
  if(status==='RESCHEDULE_REQUESTED')
    blocks.push(section('_Submitting will open the existing Meeting reschedule editor with this QBO selected. No new QBO is created._'));
  if(!status)blocks.push(section('_For Callback Requested, click Send update once to choose a callback time. Nothing is recorded until you confirm the callback._'));
  const submit=status==='RESCHEDULE_REQUESTED'?'Reschedule meeting':
    status==='CALLBACK_REQUESTED'&&choice?'Schedule callback':'Send update';
  return {type:'modal',callback_id:SDR_UPDATE_CALLBACK,private_metadata:token,
    title:pt('Inform Team'),submit:pt(submit),
    close:pt('Cancel'),blocks};
}
const entry=buildSdrFollowupEntry;
// Slack view_submission can atomically replace a modal with response_action
// 'update'. There is no database write until the final submission has a
// valid callback choice (and, for Custom, an IST date and time).
export function nextSdrCallbackSubmissionView(token,row,stage,form={}){
  if(clean(form.status)!=='CALLBACK_REQUESTED')return null;
  const choice=clean(form.callbackChoice);
  if(!choice||(choice==='CUSTOM'&&(!clean(form.callbackDate)||!clean(form.callbackTime))))
    return entry(token,row,stage,form);
  return null;
}
async function updateSlackView(env,viewId,view){
  const r=await fetch('https://slack.com/api/views.update',{
    method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify({view_id:viewId,view})
  });
  const body=await r.json().catch(()=>({}));
  if(!r.ok||!body.ok)throw Error('Slack views.update failed: '+clean(body.error||r.status));
}
function defer(ctx,promise,label){
  const job=promise.catch(e=>console.warn('SDR confirmation '+label+' failed',clean(e?.message||e).slice(0,180)));
  if(ctx?.waitUntil)ctx.waitUntil(job);
}
export async function openSdrConfirmationCommand(params,env,ctx){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true')return (await import('./sdrMeetingConfirmation.compat.js')).openSdrConfirmationCommand(params,env,ctx);
  if(!enabled(env))return {ok:false,error:'SDR confirmation is not enabled.'};
  const actor=clean(params.get('user_id')),channel=clean(params.get('channel_id')),
    trigger=clean(params.get('trigger_id')),team=clean(params.get('team_id'));
  if(!actor||!channel||!trigger||!await scope(env,actor,channel))
    return {ok:false,error:'Only active SDRs can use this command in a CHUCK DM or authorized SDR team channel.'};
  const token=crypto.randomUUID(),state={actor,channel,team,created:Date.now(),step:'PICK'};
  if(!await writeRuntimeValue(env,stateKey(token),state,TTL_SECONDS))
    return {ok:false,error:'SDR confirmation session unavailable.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,trigger,loading(token));
  const viewId=clean(opened?.view?.id);
  if(!viewId)return {ok:false,error:'Unable to open Slack form.'};
  const job=async()=>{
    const meetings=await myMeetings(env,actor);
    await updateSlackView(env,viewId,picker(token,meetings));
  };
  if(ctx?.waitUntil)defer(ctx,job(),'picker');else await job();
  return {ok:true};
}
async function openFromReminder(payload,env){
  const user=clean(payload?.user?.id),action=payload?.actions?.find(a=>a?.action_id===SDR_INFORM_BUTTON),
    trigger=clean(payload?.trigger_id),value=clean(action?.value);
  const [id,stage,key]=value.split('|');
  if(!id||!trigger||!await scope(env,user,clean(payload?.channel?.id)))return {ok:false};
  const row=await ownMeeting(env,id,user);
  if(!row)return {ok:false};
  let current;
  try{current=schedule(row).key}catch{return {ok:false};}
  if(current!==key)return {ok:false};
  const journey=await loadTwoTableJourney(env,id);
  const pending=currentSdrTasks(journey,user,key).filter(t=>t.followup_stage===stage&&['SENT','CLAIMED'].includes(t.reminder_status)).at(-1);
  if(!journey||!pending)return {ok:false};
  const token=crypto.randomUUID();
  const state={actor:user,channel:clean(payload?.channel?.id),team:clean(payload?.team?.id),expectedFollowupCount:Number(journey.sdr_followup_count||0),expectedSlackTaskId:pending.task_id,
    created:Date.now(),step:'UPDATE',meetingId:id,stage:['D1','D2','H2','H1','CALLBACK','ATL_APPROVAL'].includes(stage)?stage:'MANUAL',scheduleKey:key};
  if(!await writeRuntimeValue(env,stateKey(token),state,TTL_SECONDS))return {ok:false};
  await openSlackModal(env.SLACK_BOT_TOKEN,trigger,entry(token,row,state.stage));
  return {ok:true};
}
function sessionValid(s,p,env){
  return Boolean(s&&s.actor===clean(p?.user?.id)&&
    (!s.team||!p?.team?.id||s.team===p.team.id)&&
    Date.now()-s.created<TTL_SECONDS*1000&&enabled(env));
}
function parseUpdate(p){
  const v=p?.view?.state?.values||{};
  return {status:clean(v.call_result?.call_result?.selected_option?.value),
    notes:clean(v.notes?.notes?.value),
    callbackChoice:clean(v.callback_choice?.callback_choice?.selected_option?.value),
    callbackDate:clean(v.callback_date?.callback_date?.selected_date),
    callbackTime:clean(v.callback_time?.callback_time?.selected_time)};
}
async function saveUpdate(env,s,row,status,notes,viewId,callbackDueAtUtc=null){const issue=validateSdrUpdate(status,notes);if(Object.keys(issue).length)return {ok:false,issues:issue};return saveTwoTableSdrUpdate(env,s,row,status,notes,viewId,callbackDueAtUtc);}
const dispatchTeamUpdates=(env,taskId='')=>dispatchTwoTableTeamUpdates(env,taskId);
export async function handleSdrConfirmationInteraction(payload,env,ctx){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true')return (await import('./sdrMeetingConfirmation.compat.js')).handleSdrConfirmationInteraction(payload,env,ctx);
  const action=payload?.actions?.find(a=>a?.action_id===SDR_INFORM_BUTTON);
  if(payload?.type==='block_actions'&&action){
    try{await openFromReminder(payload,env)}catch(e){console.warn('SDR reminder modal failed',clean(e?.message||e).slice(0,140));}
    return {handled:true,responseBody:{}};
  }
  const callback=clean(payload?.view?.callback_id);
  const changing=payload?.type==='block_actions'&&callback===SDR_UPDATE_CALLBACK?
    payload.actions?.find(a=>['call_result','callback_choice'].includes(a.action_id)):null;
  if(changing){
    const token=clean(payload.view.private_metadata);
    const s=await readRuntimeValue(env,stateKey(token)).catch(()=>null);
    if(!sessionValid(s,payload,env)||s.step!=='UPDATE'||!await scope(env,s.actor,s.channel))
      return {handled:true,responseBody:{}};
    const row=await ownMeeting(env,s.meetingId,s.actor);
    if(!row)return {handled:true,responseBody:{}};
    const values=parseUpdate(payload);
    const status=changing.action_id==='call_result'?
      clean(changing.selected_option?.value):values.status;
    const choice=changing.action_id==='callback_choice'?
      clean(changing.selected_option?.value):changing.action_id==='call_result'?'':values.callbackChoice;
    defer(ctx,updateSlackView(env,clean(payload?.view?.id),
      entry(token,row,s.stage,{...values,status,callbackChoice:choice})),'conditional callback form');
    return {handled:true,responseBody:{}};
  }
  if(payload?.type!=='view_submission'||![SDR_PICK_CALLBACK,SDR_UPDATE_CALLBACK].includes(callback))
    return {handled:false};
  const field=callback===SDR_PICK_CALLBACK?'meeting':'call_result';
  const token=clean(payload.view.private_metadata),s=await readRuntimeValue(env,stateKey(token)).catch(()=>null);
  if(!sessionValid(s,payload,env)||!await scope(env,s.actor,s.channel))
    return errors(field,'Session expired or SDR role is no longer authorized. Reopen the command.');
  if(callback===SDR_PICK_CALLBACK){
    if(s.step!=='PICK')return errors('meeting','This selection is no longer active.');
    const v=payload.view.state.values||{};
    const direct=clean(v.response_id?.response_id?.value);
    const id=direct||clean(v.meeting?.meeting?.selected_option?.value);
    const row=await ownMeeting(env,id,s.actor);
    if(!row)return errors('meeting','Select an approved meeting you booked, or enter its Response ID.');
    let slot;
    try{slot=schedule(row)}catch{return errors('meeting','Meeting time requires correction before follow-up reporting.');}
    const journey=await loadTwoTableJourney(env,id);
    if(!journey)return errors('meeting','Meeting journey unavailable.');
    const planned=currentSdrTasks(journey,s.actor,slot.key).filter(x=>x.reminder_status==='SENT').at(-1);
    const stage=['D1','D2','H2','H1','CALLBACK','ATL_APPROVAL'].includes(planned?.followup_stage)?planned.followup_stage:'MANUAL';
    if(!await writeRuntimeValue(env,stateKey(token),{...s,step:'UPDATE',meetingId:id,stage,scheduleKey:slot.key,expectedFollowupCount:Number(journey.sdr_followup_count||0),expectedSlackTaskId:planned?.task_id||null},TTL_SECONDS))
      return errors('meeting','Could not prepare update; retry.');
    return update(entry(token,row,stage));
  }
  if(s.step!=='UPDATE'||!s.meetingId||!Number.isSafeInteger(s.expectedFollowupCount))return errors('call_result','Reopen /sdr-meeting-confirmation to load the current follow-up state.');
  const row=await ownMeeting(env,s.meetingId,s.actor);
  if(!row)return errors('call_result','This meeting is no longer active or assigned to you.');
  const {status,notes,callbackChoice,callbackDate,callbackTime}=parseUpdate(payload);
  let slot;
  try{slot=schedule(row)}catch{return errors('call_result','Meeting time is invalid.');}
  const issues=validateSdrUpdate(status,notes);
  if(Object.keys(issues).length)return {handled:true,responseBody:{response_action:'errors',errors:issues}};
  const nextView=nextSdrCallbackSubmissionView(token,row,s.stage,
    {status,notes,callbackChoice,callbackDate,callbackTime});
  if(nextView)return update(nextView);
  const callbackPlan=validateSdrCallbackChoice(status,callbackChoice,callbackDate,callbackTime,slot.epoch);
  if(callbackPlan.error)return errors(callbackChoice==='CUSTOM'?(callbackDate?'callback_time':'callback_date'):'callback_choice',callbackPlan.error);
  const reschedule=status==='RESCHEDULE_REQUESTED'?
    await prepareSdrFollowupReschedule(env,{actor:s.actor,channel:s.channel,team:s.team,meetingId:row.id}):null;
  if(reschedule&&!reschedule.ok)return errors('call_result',reschedule.message||'Reschedule editor unavailable.');
  const result=await saveUpdate(env,s,row,status,notes,clean(payload.view.id),callbackPlan.dueAtUtc).catch(err=>{
    console.warn('SDR follow-up save failed',clean(err?.message||err).slice(0,160));
    return {ok:false,issues:{call_result:'Unable to save. Please retry.'}};
  });
  if(!result.ok)return {handled:true,responseBody:{response_action:'errors',errors:result.issues}};
  if(!result.already)defer(ctx,dispatchTeamUpdates(env,result.taskId),'team notification');
  if(reschedule?.ok)return update(reschedule.view);
  return complete();
}
const fetchActive=(env,min,max)=>fetchTwoTableActiveMeetings(env,min,max);
const planReminder=(env,row,stage,dueAt,key)=>planTwoTableReminder(env,row,stage,dueAt,key);
export function nextAutomaticSdrFollowup(row,nowMs=Date.now()){
  const current=Number(nowMs);
  if(!Number.isFinite(current))throw Error('Invalid current time');
  const slot=schedule(row),gap=calendarDayGap(row.booked_date,row.actual_date);
  const candidates=[];
  const candidate=(stage,epoch)=>{
    if(Number.isFinite(epoch)&&epoch>current+60000&&epoch<slot.epoch)
      candidates.push({stage,dueAtUtc:new Date(epoch).toISOString(),scheduleKey:slot.key});
  };
  if(gap!==null&&gap>=0){
    if(gap>=4)
      candidate('D2',Date.parse(addCalendarDays(row.actual_date,-2)+'T14:30:00.000Z'));
    candidate('D1',Date.parse(addCalendarDays(row.actual_date,-1)+'T14:30:00.000Z'));
  }
  candidate('H2',slot.epoch-2*3600000);
  candidate('H1',slot.epoch-3600000);
  candidates.sort((a,b)=>a.dueAtUtc.localeCompare(b.dueAtUtc));
  return candidates[0]||null;
}

export async function planApprovedSdrFollowup(env,responseId,now=new Date()){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true')return (await import('./sdrMeetingConfirmation.compat.js')).planApprovedSdrFollowup(env,responseId,now);
 if(!automate(env))return {planned:false,reason:'SDR_SOP_DISABLED'};
 const id=clean(responseId);
 if(!id)return {planned:false,reason:'MISSING_MEETING_ID'};
 // Reconcile Cloudflare production hotfix 2026-11-30. CHUCK-origin
 // meetings retain their verified booking SDR; legacy QFR meetings use
 // a unique active SDR email match. Never guess from ambiguous mappings.
 const people=String(env?.CHUCK_CANONICAL_OPS_READS_ENABLED||'').toLowerCase()==='true'
  ?'v_canonical_org_people_current':'org_people';
 const row=await database(env).prepare(
  "SELECT q.*,CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN q.workflow_sdr_member_id ELSE "+
  "(SELECT MIN(p.member_id) FROM "+people+" p "+
  "WHERE p.active=1 AND p.team='SDR' AND p.role='SDR' "+
  "AND TRIM(COALESCE(q.email,''))<>'' AND LOWER(TRIM(p.email))=LOWER(TRIM(q.email)) "+
  "HAVING COUNT(DISTINCT p.member_id)=1) END AS sdr_member_id "+
  "FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id "+
  "AND a.qbo_type='Meeting' AND a.approval_status='APPROVED' "+
  "WHERE q.id=? AND "+activeMeeting+"LIMIT 1").bind(id).first();
 if(!row?.sdr_member_id)return {planned:false,reason:'APPROVED_SDR_NOT_FOUND'};
 const person=await getOrgPerson(env,row.sdr_member_id).catch(()=>null);
 if(!isAuthorizedSdrPerson(person))return {planned:false,reason:'SDR_NOT_ACTIVE'};
 // Plan each future SOP stage, bounded to D2/D1/H2/H1. Existing
 // deterministic task IDs and Journey CAS prevent duplicate reminders
 // and suppress new reminders after a confirmed call for this schedule.
 const stages=[];
 let cursor=now.getTime();
 for(let step=0;step<4;step++){
  const next=nextAutomaticSdrFollowup(row,cursor);
  if(!next)break;
  const planned=await planReminder(env,row,next.stage,next.dueAtUtc,next.scheduleKey);
  stages.push({...next,planned:Boolean(planned)});
  cursor=Date.parse(next.dueAtUtc)+60001;
 }
 if(!stages.length)return {planned:false,reason:'NO_FUTURE_SOP_REMINDER',stages};
 // Preserve the previous first-stage fields for existing callers.
 return {...stages[0],planned:stages.some(x=>x.planned),stages};
}
async function planAdvance(env,now){
  const today=dayKey(now),rows=await fetchActive(env,addCalendarDays(today,1),addCalendarDays(today,2));
  const due=new Date(dayKey(now)+'T14:30:00Z').toISOString();
  let created=0;
  for(const row of rows){
    try{
      const slot=schedule(row),journey=await loadTwoTableJourney(env,row.id);
      const latest=journey?.tasks?.map(x=>x?.data).filter(t=>t?.task_status==='COMPLETED'&&t.schedule_key===slot.key&&t.call_result&&t.completed_at_utc)
        .sort((a,b)=>String(b.completed_at_utc).localeCompare(String(a.completed_at_utc)))[0];
      const isConfirmed=latest?.call_result==='CONFIRMED';
      const stage=advanceStageForDay(row.booked_date,row.actual_date,today,isConfirmed);
      if(stage&&await planReminder(env,row,stage,due,slot.key))created++;
    }catch(e){console.warn('SDR SOP advanced skipped',row.id,clean(e?.message||e).slice(0,100));}
  }
  return created;
}
async function planHourly(env,now){
  const today=dayKey(now),rows=await fetchActive(env,addCalendarDays(today,-1),addCalendarDays(today,2));
  let created=0;
  for(const row of rows){
    try{
      const slot=schedule(row),diff=slot.epoch-now.getTime();
      // Plan both meeting-day notifications; each is conditional at SEND time.
      for(const [stage,hours] of [['H2',2],['H1',1]]){
        if(diff>hours*3600000||diff<(hours*60-15)*60000)continue;
        if(await planReminder(env,row,stage,new Date(slot.epoch-hours*3600000).toISOString(),slot.key))
          created++;
      }
    }catch(e){console.warn('SDR SOP meeting-day skipped',row.id,clean(e?.message||e).slice(0,100));}
  }
  return created;
}
const deliverReminder=(env,task,now)=>deliverTwoTableReminder(env,task,now,SDR_INFORM_BUTTON);
const activateDirectTasks=async()=>0;
const dispatchReminders=(env,now)=>dispatchTwoTableReminders(env,now,SDR_INFORM_BUTTON);
export async function runSdrConfirmationCron(event,env){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true')return (await import('./sdrMeetingConfirmation.compat.js')).runSdrConfirmationCron(event,env);
  if(!automate(env))return {status:'disabled'};
  const key=clean(event?.cron),now=new Date(Number(event?.scheduledTime)||Date.now());
  if(![ADVANCE_CRON,CHECK_CRON].includes(key))return {status:'not-scheduled'};
  let planned=0;
  if(key===ADVANCE_CRON)planned=await planAdvance(env,now);
  if(key===CHECK_CRON){
    planned=await planHourly(env,now);
    planned+=await activateDirectTasks(env,now);
  }
  const sent=await dispatchReminders(env,new Date());
  await dispatchTeamUpdates(env);
  return {status:'ok',key,planned,sent};
}
