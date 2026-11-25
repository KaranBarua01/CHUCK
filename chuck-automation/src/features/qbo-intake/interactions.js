import { openSlackModal, postSlackEphemeral } from '../../integrations/slack/client.js';
import { listAccountMappings, getAccountMapping, getSdrMapping, getOrgPerson } from '../../data/db/organization/store.js';
import { readRuntimeValue,writeRuntimeValue } from '../../infrastructure/durableRuntimeState.js';
import { QBO_INTAKE_CALLBACK,QBO_PICK_CALLBACK,QBO_BACK_ACTION,QBO_MORE_ACTION,QBO_INTAKE_TTL_SECONDS,buildQboIntakeView,buildQboIntakeDetailView,buildQboIntakeLoadingView,parseQboSelection,validateQboSelection,parseQboIntakeValues,validateQboIntakeValues } from './modalView.js';
import { savePendingQboIntake } from './store.js';
import {routeQboIntake,resolveAtlChannel} from './approvalWorkflow.js';
import {qboIntakeOriginAllowed,qboProductionSourceAllowed,isAuthorizedSdrPerson} from './commandAccess.js';

const clean=v=>String(v??'').trim();
const stateKey=token=>'qbo-intake:v1:'+token;
export const qboIntakeEnabled=env=>String(env?.CHUCK_QBO_INTAKE_ENABLED||'').toLowerCase()==='true';
export const qboIntakeChannelAllowed=(env,channelId)=>Boolean(
  qboIntakeEnabled(env)&&qboIntakeOriginAllowed(env,channelId)
);
const slackApi=async(env,method,payload)=>{
  const response=await fetch('https://slack.com/api/'+method,{
    method:'POST',headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN,'Content-Type':'application/json'},
    body:JSON.stringify(payload)
  });
  const data=await response.json();
  if(!response.ok||!data.ok)throw new Error('Slack '+method+' failed: '+clean(data.error).slice(0,80));
  return data;
};
// Pilot-only identity: does NOT mutate org_people or sdr_reporting_mapping.
// This enables one COE ATL to validate the QBO modal without orphaning COE reports.
async function scopedQboTestMapping(env,userId,channelId){
  if(!qboIntakeChannelAllowed(env,channelId)||
     clean(env?.CHUCK_QBO_PILOT_TESTER_ID)!==clean(userId)||
     !clean(env?.CHUCK_QBO_PILOT_TESTER_ID))return null;
  const atlId=clean(env?.CHUCK_QBO_PILOT_ATL_ID);
  const tlId=clean(env?.CHUCK_QBO_PILOT_TL_ID);
  if(!atlId||!tlId)return null;
  const [tester,atl,tl]=await Promise.all([
    getOrgPerson(env,userId),getOrgPerson(env,atlId),getOrgPerson(env,tlId)
  ]);
  if(!tester||tester.active!==1||tester.role!=='COE_ATL'||
     !atl||atl.active!==1||atl.role!=='ATL'||
     !tl||tl.active!==1||tl.role!=='TL'||atl.manager_member_id!==tl.member_id)
    throw new Error('Pilot user or reporting chain is no longer active or valid.');
  return {sdr_member_id:userId,sdr_name:tester.name,sdr_email:tester.email,
    atl_member_id:atl.member_id,atl_name:atl.name,atl_email:atl.email,
    tl_member_id:tl.member_id,tl_name:tl.name,tl_email:tl.email,active:1};
}
export async function loadAuthorizedQboFormData(env,userId,channelId=''){
  const [existing,accounts]=await Promise.all([
    getSdrMapping(env,userId),
    listAccountMappings(env,{activeOnly:true})
  ]);
  const sdr=existing?.active===1 ? existing :
    await scopedQboTestMapping(env,userId,channelId);
  if(!sdr||sdr.active!==1||!sdr.atl_member_id||!sdr.tl_member_id)
    throw new Error('Active SDR to ATL to TL mapping is required.');
  if(qboProductionSourceAllowed(env,channelId)){
    const [person,atl,tl]=await Promise.all([
      getOrgPerson(env,userId),getOrgPerson(env,sdr.atl_member_id),getOrgPerson(env,sdr.tl_member_id)
    ]);
    if(!isAuthorizedSdrPerson(person)||
       atl?.active!==1||atl.role!=='ATL'||atl.team!=='SDR'||
       tl?.active!==1||tl.role!=='TL'||tl.team!=='SDR'||
       !resolveAtlChannel(env,sdr.atl_member_id))
      throw new Error('Your active SDR role, reporting chain, or ATL channel is not configured.');
  }
  const options=[...new Set(accounts.filter(row=>row.active===1).map(row=>clean(row.account)).filter(Boolean))];
  options.sort((a,b)=>a.localeCompare(b));
  if(options.length===0||options.length>100)throw new Error('Active-client list missing or exceeds Slack modal limit.');
  return {sdr,accounts:options};
}
export async function openQboIntakeSlashCommand(params,env,ctx){
  if(!qboIntakeEnabled(env))return {ok:false,error:'QBO intake is not enabled.'};
  const userId=clean(params.get('user_id')),teamId=clean(params.get('team_id')),
    channelId=clean(params.get('channel_id')),triggerId=clean(params.get('trigger_id'));
  if(!userId||!channelId||!triggerId)return {ok:false,error:'Missing signed Slack request identity.'};
  if(!qboIntakeChannelAllowed(env,channelId))
    return {ok:false,error:'Open /qbo-form in your CHUCK DM or an authorized SDR team channel.'};
  const token=crypto.randomUUID();
  const session={userId,teamId,channelId,createdAt:Date.now(),ready:false};
  if(!await writeRuntimeValue(env,stateKey(token),session,QBO_INTAKE_TTL_SECONDS))
    return {ok:false,error:'CHUCK session storage unavailable.'};
  const opened=await openSlackModal(env.SLACK_BOT_TOKEN,triggerId,buildQboIntakeLoadingView(token));
  const viewId=clean(opened?.view?.id);
  if(!viewId)return {ok:false,error:'Slack did not open the QBO modal.'};
  ctx?.waitUntil?.(prepareQboIntakeModal(env,token,viewId).catch(error=>{
    console.warn('QBO modal preparation failed',clean(error?.message).slice(0,120));
  }));
  return {ok:true};
}
async function prepareQboIntakeModal(env,token,viewId) {
  const session=await readRuntimeValue(env,stateKey(token));
  if(!session)return;
  try{
    const data=await loadAuthorizedQboFormData(env,session.userId,session.channelId);
    await writeRuntimeValue(env,stateKey(token),{...session,ready:true,stage:'select',accounts:data.accounts},QBO_INTAKE_TTL_SECONDS);
    await slackApi(env,'views.update',{view_id:viewId,view:buildQboIntakeView(token,data.accounts)});
  }catch(error){
    await slackApi(env,'views.update',{view_id:viewId,
      view:buildQboIntakeLoadingView(token,'QBO intake unavailable: '+clean(error?.message).slice(0,160))});
  }
}
const formError=(field,message)=>({response_action:'errors',errors:{[field]:message}});
const saveSession=(env,token,session)=>writeRuntimeValue(
  env,stateKey(token),session,QBO_INTAKE_TTL_SECONDS
);
const collectDraft=(session,payload)=>{
  const state=payload?.view?.state?.values||{};
  const parsed=parseQboIntakeValues(state);
  const next={...(session?.draft||{})};
  // Slack omits hidden blocks from view state; do not erase cached optional answers.
  for(const blockId of Object.keys(state)){
    const name=blockId==='call_recording'?'call_recording_file_id':blockId;
    if(Object.prototype.hasOwnProperty.call(parsed,name))next[name]=parsed[name];
  }
  return next;
};
const commonDraft=draft=>Object.fromEntries(
  ['company_name','prospect_name','prospect_email','job_title',
   'phone_number','booked_date','source']
   .filter(key=>Object.prototype.hasOwnProperty.call(draft||{},key))
   .map(key=>[key,draft[key]])
);
const isAuthorizedSession=(payload,session,env)=>Boolean(
  qboIntakeChannelAllowed(env,session?.channelId)&&session?.ready&&
  clean(payload?.user?.id)===session.userId&&
  Date.now()-session.createdAt<=QBO_INTAKE_TTL_SECONDS*1000&&
  (!session.teamId||!payload?.team?.id||session.teamId===payload.team.id)
);

export async function handleQboIntakeImmediateInteraction(payload,env,ctx) {
  const callback=payload?.view?.callback_id;
  const isPicking=payload?.type==='view_submission'&&callback===QBO_PICK_CALLBACK;
  const isSaving=payload?.type==='view_submission'&&callback===QBO_INTAKE_CALLBACK;
  const isBack=payload?.type==='block_actions'&&callback===QBO_INTAKE_CALLBACK&&
    payload?.actions?.some(action=>action.action_id===QBO_BACK_ACTION);
  const isMore=payload?.type==='block_actions'&&callback===QBO_INTAKE_CALLBACK&&
    payload?.actions?.some(action=>action.action_id===QBO_MORE_ACTION);
  if(!isPicking&&!isSaving&&!isBack&&!isMore)return {handled:false};

  const token=clean(payload?.view?.private_metadata);
  const session=token?await readRuntimeValue(env,stateKey(token)):null;
  const errorField=isPicking?'account':'company_name';
  if(!qboIntakeEnabled(env)||!isAuthorizedSession(payload,session,env))
    return {handled:true,responseBody:(isBack||isMore)?{}:formError(errorField,'QBO session expired or is not authorized. Reopen /qbo-form.')};

  if(isBack){
    if(session.stage!=='detail'||!session.choice)return {handled:true,responseBody:{}};
    const draft=collectDraft(session,payload);
    // Preserve shared fields on type changes; file uploads should be rechecked in Slack.
    const next={...session,stage:'select',draft,choice:null,previousChoice:session.choice};
    if(!await saveSession(env,token,next))return {handled:true,responseBody:{}};
    try{
      await slackApi(env,'views.update',{
        view_id:clean(payload?.view?.id),
        view:buildQboIntakeView(token,session.accounts,session.choice)
      });
    }catch(error){
      console.warn('QBO back navigation failed',clean(error?.message).slice(0,120));
    }
    return {handled:true,responseBody:{}};
  }

  if(isMore){
    if(session.stage!=='detail'||session.choice?.qbo_type!=='Meeting')
      return {handled:true,responseBody:{}};
    const next={...session,draft:collectDraft(session,payload),showOptional:!session.showOptional};
    if(!await saveSession(env,token,next))return {handled:true,responseBody:{}};
    try{
      await slackApi(env,'views.update',{view_id:clean(payload?.view?.id),
        view:buildQboIntakeDetailView(token,session.choice,next.draft,
          {showOptional:next.showOptional})});
    }catch(error){
      console.warn('QBO optional details update failed',clean(error?.message).slice(0,120));
    }
    return {handled:true,responseBody:{}};
  }

  if(isPicking){
    if(session.stage!=='select')
      return {handled:true,responseBody:formError('account','This QBO step has changed. Reopen /qbo-form.')};
    const choice=parseQboSelection(payload?.view?.state?.values);
    const errors=validateQboSelection(choice,session.accounts||[]);
    if(Object.keys(errors).length)
      return {handled:true,responseBody:{response_action:'errors',errors}};
    const sameType=session.previousChoice?.qbo_type===choice.qbo_type;
    const draft=sameType?session.draft||{}:commonDraft(session.draft);
    const newSession={...session,stage:'detail',choice,draft,
      showOptional:sameType?Boolean(session.showOptional):false};
    if(!await saveSession(env,token,newSession))
      return {handled:true,responseBody:formError('qbo_type','QBO session could not advance. Retry.')};
    const detail=buildQboIntakeDetailView(token,choice,draft,
      {showOptional:newSession.showOptional});
    return {handled:true,responseBody:{response_action:'update',view:detail}};
  }

  if(session.stage!=='detail'||!session.choice)
    return {handled:true,responseBody:formError('company_name','This QBO step has changed. Reopen /qbo-form.')};

  const values={...parseQboIntakeValues({}),...collectDraft(session,payload),...session.choice};
  const errors=validateQboIntakeValues(values,session.accounts||[]);
  if(Object.keys(errors).length){
    // Account/type selectors only exist on step one. Return there if those expire.
    if(errors.account||errors.qbo_type){
      await saveSession(env,token,{...session,stage:'select',previousChoice:session.choice,choice:null});
      return {handled:true,responseBody:{response_action:'update',
        view:buildQboIntakeView(token,session.accounts,session.choice,
          'Account or QBO type changed. Please select again.')}};
    }
    return {handled:true,responseBody:{response_action:'errors',errors}};
  }
  let live;
  try{
    live=await loadAuthorizedQboFormData(env,session.userId,session.channelId);
    const account=await getAccountMapping(env,values.account);
    if(!account||account.active!==1||!live.accounts.includes(values.account))
      return {handled:true,responseBody:formError('company_name',
        'This client is no longer active. Go back and choose another client.')};
  }catch{
    return {handled:true,responseBody:formError('company_name',
      'Account or reporting mappings could not be verified. Retry submission.')};
  }
  try{
    const saved=await savePendingQboIntake(env,{
      userId:session.userId,teamId:session.teamId,channelId:session.channelId,
      viewId:clean(payload?.view?.id),values,mapping:live.sdr
    });
    // D1 is authoritative. Slack fan-out is separate, idempotent and non-blocking.
    // No QFR, OS or Vik/Pedro logging writes happen here.
    const receipt=values.qbo_type==='Meeting'
      ? 'Meeting *'+saved.response_id+'* saved. TL approval required.'
      : '*'+values.qbo_type+'* *'+saved.response_id+'* saved. No approval required; OS awaiting Vik confirmation.';
    const notify=postSlackEphemeral(env.SLACK_BOT_TOKEN,session.channelId,session.userId,
      receipt).catch(error=>console.warn('QBO intake receipt failed',clean(error?.message).slice(0,100)));
    const nonMeeting=['NDA','RFQ'].includes(values.qbo_type);
    // Reuse the existing recovery consumer when either non-Meeting card
    // fails; the persisted per-destination receipt suppresses repeat sends.
    const retryNonMeeting=async()=>{
      if(!nonMeeting||!env?.CHUCK_REQUEST_PIPELINE?.send)return;
      try{
        await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',
          type:'QBO_INTAKE_REDELIVER',requestId:'qbo-intake-redeliver:'+saved.response_id,
          responseId:saved.response_id});
      }catch(error){console.warn('QBO routing recovery enqueue failed',clean(error?.message).slice(0,100));}
    };
    const delivery=routeQboIntake(env,saved.response_id)
      .then(async result=>{
        const partial=nonMeeting&&(!Array.isArray(result?.results)||!result.results.length||
          result.results.some(entry=>entry.status!=='fulfilled'||!entry.value?.ok));
        if(!result?.ok||partial){
          console.warn('QBO initial routing incomplete',saved.response_id,
            clean(result?.reason||'Slack destination failed').slice(0,100));
          await retryNonMeeting();
        }
        return result;
      })
      .catch(async error=>{
        console.warn('QBO initial routing failed',clean(error?.message).slice(0,150));
        await retryNonMeeting();
      });
    if(ctx?.waitUntil)ctx.waitUntil(Promise.allSettled([notify,delivery]));
    else await Promise.allSettled([notify,delivery]);
    return {handled:true,responseBody:{response_action:'clear'}};
  }catch(error){
    console.warn('QBO intake persistence failed',clean(error?.message).slice(0,120));
    return {handled:true,responseBody:formError('company_name',
      'QBO intake could not be saved. Please retry; no QFR data was changed.')};
  }
}
