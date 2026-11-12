// CHUCK QBO routing and review engine. Only CHUCK intake tables are changed;
// QFR, OS and Vik/Pedro ownership are deliberately not touched.
import {getOrgPerson} from '../../data/db/organization/store.js';
import {qboRecordingFilename} from './recordingNaming.js';
import {
  openSlackModal,postSlackMessage,postSlackEphemeral,updateSlackMessage,
  downloadSlackFile,uploadSlackFile,openSlackDM
} from '../../integrations/slack/client.js';
import {
  QBO_APPROVE_ACTION,QBO_REJECT_ACTION,QBO_RATE_ACTION,
  QBO_DECISION_CALLBACK,QBO_RATE_CALLBACK,
  buildQboCard,buildQboReviewModal,parseQboReviewModal,escapeSlack
} from './approvalViews.js';
import {
  getQboIntake,getQboRating,rateQboMeeting,decideQboMeeting,
  getDelivery,claimDelivery,completeDelivery
} from './approvalStore.js';

const clean=v=>String(v??'').trim();
const validChannel=id=>/^C[A-Z0-9]{8,}$/.test(clean(id));
export const qboReviewEnabled=env=>String(env?.CHUCK_QBO_REVIEW_ENABLED||'').toLowerCase()==='true';
export function resolveAtlChannel(env,atlId){
  let map={};
  try{map=JSON.parse(String(env?.CHUCK_QBO_ATL_CHANNELS_JSON||'{}'))}catch{}
  const id=clean(map?.[clean(atlId)]);
  return validChannel(id)?id:'';
}
const channel=(env,key)=>validChannel(env?.[key])?clean(env[key]):'';
const permitRow=(env,row)=>Boolean(qboReviewEnabled(env)&&row &&
  row.source_channel_id===clean(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID)&&
  row.response_id?.startsWith('CHQ-'));
const logError=(action,error)=>console.warn('CHUCK QBO '+action+' failed',
  clean(error?.message||error).slice(0,180));
const reader=async(env,id)=>getOrgPerson(env,id);
export async function reviewPermission(env,actorId,row,action){
  if(!row||row.qbo_type!=='Meeting')return false;
  const person=await reader(env,actorId);
  if(!person||person.active!==1||person.team!=='SDR')return false;
  // Pooled manager review: any ACTIVE SDR ATL or TL may rate, approve, or reject.
  // Never rely on the original ATL/TL assignment for authorization.
  return person.role==='ATL'||person.role==='TL';
}
const uuidFor=async(row,kind)=>{
  const data=new TextEncoder().encode(row.submission_id+'|'+kind);
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  hash[6]=(hash[6]&15)|64;hash[8]=(hash[8]&63)|128;
  const hex=Array.from(hash.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
};
async function sendOnce(env,row,key,destination,publish){
  if(!validChannel(destination))return {ok:false,reason:'destination-not-configured'};
  const claim=await claimDelivery(env,row,key);
  if(!claim.claimed){
    if(claim.done)return {ok:true,already:true,channelId:claim.record?.channel_id,ts:claim.record?.ts};
    return {ok:false,reason:'claimed-by-another-attempt'};
  }
  try{
    const value=await publish({clientMsgId:await uuidFor(row,key)});
    const ts=clean(value?.ts||value?.file?.shares?.private?.[destination]?.[0]?.ts);
    await completeDelivery(env,claim.id,{ok:true,channelId:destination,ts,
      extra:value?.extra||{}});
    return {ok:true,ts,channelId:destination};
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:clean(error?.message||error)}).catch(e=>logError('audit',e));
    logError('delivery '+key,error);
    return {ok:false,reason:clean(error?.message||error).slice(0,110)};
  }
}
async function cardOnce(env,row,key,destination,approval=false){
  const card=buildQboCard(row,{approval,decision:row.approval_status});
  return sendOnce(env,row,key,destination,
    ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,destination,card.text,
      {blocks:card.blocks,clientMsgId}));
}
const getCard=async(env,row,key)=>{
  const item=await getDelivery(env,row,key);
  return item.record?.status==='SENT'&&item.record?.channel_id&&item.record?.ts
    ?{channelId:item.record.channel_id,ts:item.record.ts}:null;
};
async function slackFileInfo(env,fileId){
  if(!clean(fileId)||!env?.SLACK_BOT_TOKEN)return null;
  const res=await fetch('https://slack.com/api/files.info?file='+encodeURIComponent(fileId),
    {headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN}});
  const payload=await res.json();
  if(!res.ok||!payload?.ok||!payload.file)return null;
  return payload.file;
}
async function recordingOnce(env,row,card,key,file=null){
  if(!card?.channelId||!card?.ts)return;
  const permalink=clean(file?.permalink);
  const canonicalName=qboRecordingFilename(row.response_id,file?.name||'');
  const lines=['*Meeting recording — '+escapeSlack(row.response_id)+'*',
    '*Recording reference:* '+escapeSlack(canonicalName)];
  if(row.call_recording_url)lines.push('*Recording URL:* <'+row.call_recording_url+'|Open recording link>');
  if(row.call_recording_file_id){
    lines.push(permalink?'*Uploaded Slack file:* <'+permalink+'|Open original file>':
      '*Uploaded Slack file ID:* '+escapeSlack(row.call_recording_file_id)+' (file access not yet verified)');
  }
  if(!row.call_recording_file_id&&!row.call_recording_url)lines.push('No recording was supplied.');
  await sendOnce(env,row,key,card.channelId,({clientMsgId})=>
    postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,lines.join('\n'),
      {threadTs:card.ts,clientMsgId}));
  // When feasible, attach a copy of the uploaded file directly to this thread.
  // Enforce a strict memory/bandwidth limit: the Slack input itself allows 100MB.
  if(row.call_recording_file_id&&file&&Number(file.size)>0&&Number(file.size)<=12000000){
    await sendOnce(env,row,key+'_FILE',card.channelId,async()=>{
      const downloaded=await downloadSlackFile(env.SLACK_BOT_TOKEN,{...file,id:row.call_recording_file_id});
      // Preserve the recording extension, but identify the actual uploaded
      // Slack copy by CHUCK's response ID rather than the SDR's local filename.
      const renamed=qboRecordingFilename(row.response_id,downloaded.fileName||file.name||'');
      const uploaded=await uploadSlackFile(env.SLACK_BOT_TOKEN,card.channelId,
        downloaded.fileData,renamed,downloaded.contentType,renamed,{threadTs:card.ts});
      return {ts:clean(uploaded?.files?.[0]?.shares?.private?.[card.channelId]?.[0]?.ts),
        extra:{uploaded_file_id:uploaded?.uploaded_file_id||''}};
    });
  }
}
export async function routeQboIntake(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row))return {ok:false,reason:'not-eligible'};
  const atlChannel=resolveAtlChannel(env,row.atl_member_id);
  const approvalChannel=channel(env,'CHUCK_QBO_APPROVAL_CHANNEL_ID');
  const destinations=[
    {key:'ATL_CARD',where:atlChannel,approval:false},
    ...(row.qbo_type==='Meeting'?[{key:'APPROVAL_CARD',where:approvalChannel,approval:true}]:[])
  ];
  const results=await Promise.allSettled(destinations.map(d=>
    cardOnce(env,row,d.key,d.where,d.approval)));
  if(row.qbo_type==='Meeting'){
    const info=row.call_recording_file_id?await slackFileInfo(env,row.call_recording_file_id)
      .catch(error=>{logError('file metadata',error);return null}):null;
    const cards=await Promise.all(['ATL_CARD','APPROVAL_CARD'].map(key=>getCard(env,row,key)));
    await Promise.allSettled([
      recordingOnce(env,row,cards[0],'ATL_RECORDING',info),
      recordingOnce(env,row,cards[1],'APPROVAL_RECORDING',info)
    ]);
  }else{
    await postQboKudos(env,row); // No kudos channel configured => no action.
  }
  return {ok:results.some(x=>x.status==='fulfilled'&&x.value?.ok),results};
}
const reviewSummary=(row,actor,decision,data={})=>{
  const lines=['*Meeting '+(decision==='APPROVED'?'Approved':'Rejected')+'*',
    '*CHUCK ID:* '+escapeSlack(row.response_id),
    '*Reviewed by:* <@'+actor+'>',
    '*SDR:* <@'+row.sdr_member_id+'>',
    '*Decision:* '+decision];
  lines.push('*Reviewer role:* '+escapeSlack(data.reviewer_role||'Unknown'));
  if(decision==='APPROVED')lines.push('*TL Rating:* '+data.rating+'/5');
  else lines.push('*Reason:* '+escapeSlack(data.reason||'Not provided'));
  lines.push('*OS update:* Awaiting Vik confirmation');
  return lines.join('\n');
};
async function updateDecisionCards(env,row){
  const keys=['ATL_CARD','APPROVAL_CARD'];
  await Promise.allSettled(keys.map(async(key)=>{
    const ref=await getCard(env,row,key);
    if(!ref)return;
    const card=buildQboCard(row,{approval:key==='APPROVAL_CARD',decision:row.approval_status});
    await updateSlackMessage(env.SLACK_BOT_TOKEN,ref.channelId,ref.ts,card.text,{blocks:card.blocks});
  }));
}
async function postDecisionReplies(env,row,actor,decision,audit){
  await Promise.allSettled(['ATL_CARD','APPROVAL_CARD'].map(async(key)=>{
    const card=await getCard(env,row,key);
    if(!card)return;
    return sendOnce(env,row,key+'_DECISION',card.channelId,
      ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,
        reviewSummary(row,actor,decision,audit),{threadTs:card.ts,clientMsgId}));
  }));
}
async function notifyRejectedSdr(env,row,audit){
  const dmKey='SDR_REJECTION';
  const claim=await claimDelivery(env,row,dmKey);
  if(!claim.claimed)return;
  try{
    const dest=await openSlackDM(env.SLACK_BOT_TOKEN,row.sdr_member_id);
    const text='*Meeting QBO Rejected*\nCHUCK ID: '+escapeSlack(row.response_id)+
      '\nReason: '+escapeSlack(audit.reason)+'\nPlease review and correct the submission.';
    const posted=await postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,
      {clientMsgId:await uuidFor(row,dmKey)});
    await completeDelivery(env,claim.id,{ok:true,channelId:dest,ts:posted.ts});
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,error:clean(error?.message||error)});
    logError('rejection DM',error);
  }
}
async function postApprovedOps(env,row,audit){
  const dest=channel(env,'CHUCK_QBO_OPS_CHANNEL_ID');
  if(!dest)return {ok:false,reason:'not-configured'};
  const approvalRef=await getCard(env,row,'APPROVAL_CARD');
  const card=buildQboCard(row,{decision:'APPROVED'});
  const approvalUrl=approvalRef?.ts?
    'https://app.slack.com/archives/'+approvalRef.channelId+'/p'+approvalRef.ts.replace('.',''):'';
  const text='*Approved Meeting — Ops Handoff*\n'+card.text+
    '\n*TL Rating:* '+audit.rating+'/5'+
    (approvalUrl?'\n*Approval record:* '+approvalUrl:'')+
    '\n*OS and official QFR ID:* Awaiting Vik confirmation';
  return sendOnce(env,row,'OPS_HANDOFF',dest,({clientMsgId})=>
    postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,{clientMsgId}));
}
export async function postQboKudos(env,row){
  if(row.approval_status!=='APPROVED')return {ok:false,reason:'not-approved'};
  const dest=channel(env,'CHUCK_QBO_KUDOS_CHANNEL_ID');
  if(!dest)return {ok:false,reason:'kudos-channel-not-configured'};
  const text='*QBO Achieved — '+escapeSlack(row.qbo_type)+'*\n'+
    'Congratulations <@'+row.sdr_member_id+'>!\n'+
    '*Client:* '+escapeSlack(row.account)+'\n'+
    '*CHUCK ID:* '+escapeSlack(row.response_id)+'\n'+
    '_OS logging is tracked separately; no external confirmation is implied._';
  return sendOnce(env,row,'KUDOS',dest,({clientMsgId})=>
    postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,{clientMsgId}));
}
export async function finalizeQboDecisionNotifications(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting'||
     !['APPROVED','REJECTED'].includes(row.approval_status))return;
  const event=await (async()=>{
    const db=env.CHUCK_DATA_DB;
    const e=await db.prepare(
      "SELECT actor_member_id,details_json FROM qbo_intake_events "+
      "WHERE event_id=? LIMIT 1"
    ).bind('qbo-decision-v1:'+row.submission_id).first();
    if(!e)return null;
    try{return {actor:e.actor_member_id,audit:JSON.parse(e.details_json||'{}')}}catch{return null}
  })();
  if(!event)return;
  await updateDecisionCards(env,row);
  await Promise.allSettled([
    postDecisionReplies(env,row,event.actor,row.approval_status,event.audit),
    row.approval_status==='APPROVED'?postApprovedOps(env,row,event.audit):
      notifyRejectedSdr(env,row,event.audit),
    row.approval_status==='APPROVED'?postQboKudos(env,row):Promise.resolve()
  ]);
}
async function postRatingReplies(env,row,actor,rating,role){
  await Promise.allSettled(['ATL_CARD','APPROVAL_CARD'].map(async(key)=>{
    const card=await getCard(env,row,key);
    if(!card)return;
    return sendOnce(env,row,key+'_RATING_'+actor+'_'+rating,card.channelId,
      ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,
        '*Meeting Rated*\n*By:* <@'+actor+'> ('+role+')\n*TL Rating:* '+rating+'/5\n'+
        '*CHUCK ID:* '+escapeSlack(row.response_id),{threadTs:card.ts,clientMsgId}));
  }));
}
async function feedback(env,payload,message){
  const ch=clean(payload?.channel?.id),actor=clean(payload?.user?.id);
  if(!validChannel(ch)||!actor)return;
  try{await postSlackEphemeral(env.SLACK_BOT_TOKEN,ch,actor,message)}
  catch(error){logError('ephemeral feedback',error)}
}
export async function handleQboReviewInteraction(payload,env,ctx){
  const kind=payload?.type;
  const callback=payload?.view?.callback_id;
  const isModal=kind==='view_submission'&&
    (callback===QBO_DECISION_CALLBACK||callback===QBO_RATE_CALLBACK);
  const action=kind==='block_actions'&&payload?.actions?.find(item=>
    [QBO_APPROVE_ACTION,QBO_REJECT_ACTION,QBO_RATE_ACTION].includes(item.action_id));
  if(!action&&!isModal)return {handled:false};
  const actor=clean(payload?.user?.id);
  if(!qboReviewEnabled(env))return {handled:true,responseBody:isModal?
    {response_action:'errors',errors:{[callback===QBO_RATE_CALLBACK?'rating':'reason']:'Review is disabled.'}}:{}};
  if(action){
    const responseId=clean(action.value);
    const decision=action.action_id===QBO_APPROVE_ACTION?'APPROVED':
      action.action_id===QBO_REJECT_ACTION?'REJECTED':'RATED';
    const row=await getQboIntake(env,responseId);
    if(!permitRow(env,row)||row.qbo_type!=='Meeting'||row.approval_status!=='PENDING'){
      if(ctx?.waitUntil)ctx.waitUntil(feedback(env,payload,'This Meeting is already processed or unavailable.'));
      return {handled:true,responseBody:{}};
    }
    if(!await reviewPermission(env,actor,row,decision)){
      if(ctx?.waitUntil)ctx.waitUntil(feedback(env,payload,
        'Any active SDR ATL or TL can approve, reject, or rate this Meeting.'));
      return {handled:true,responseBody:{}};
    }
    try{
      const rated=await getQboRating(env,row.submission_id);
      const view=buildQboReviewModal(row,decision,rated?.rating);
      await openSlackModal(env.SLACK_BOT_TOKEN,clean(payload?.trigger_id),view);
    }catch(error){logError('open review modal',error)}
    return {handled:true,responseBody:{}};
  }

  const parsed=parseQboReviewModal(payload);
  if((callback===QBO_RATE_CALLBACK)!==(parsed.action==='RATED')||
     !['RATED','APPROVED','REJECTED'].includes(parsed.action))
    return {handled:true,responseBody:{response_action:'clear'}};
  const ratingError=parsed.action==='REJECTED'?'reason':'rating';
  const err=message=>({handled:true,responseBody:{response_action:'errors',
    errors:{[ratingError]:message}}});
  const row=await getQboIntake(env,parsed.response_id);
  if(!permitRow(env,row)||row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
    return err('Meeting has already been processed or is unavailable.');
  if(!await reviewPermission(env,actor,row,parsed.action))
    return err('Not authorized to perform this review.');
  if(parsed.action==='RATED'||parsed.action==='APPROVED'){
    if(!Number.isInteger(parsed.rating)||parsed.rating<1||parsed.rating>5)
      return err('Select a rating from 1 to 5.');
  }else if(parsed.action==='REJECTED'&&!parsed.reason)
    return err('Enter a reason for rejection.');
  if(parsed.action==='RATED'){
    const who=await getOrgPerson(env,actor);
    const rated=await rateQboMeeting(env,{row,actorId:actor,actorRole:who.role,
      rating:parsed.rating,viewId:clean(payload?.view?.id)});
    if(!rated.applied)return err('This rating could not be saved; Meeting may be processed.');
    if(ctx?.waitUntil)ctx.waitUntil(postRatingReplies(env,row,actor,parsed.rating,who.role));
    return {handled:true,responseBody:{response_action:'clear'}};
  }
  const previous=await getQboRating(env,row.submission_id);
  const ratedBy=previous?.rating===parsed.rating?previous.actor_member_id:actor;
  const manager=await getOrgPerson(env,actor);
  const decided=await decideQboMeeting(env,{row,actorId:actor,actorRole:manager.role,
    decision:parsed.action,rating:parsed.rating,reason:parsed.reason,ratedBy});
  if(!decided.applied)return err('Another TL has already decided this Meeting.');
  if(ctx?.waitUntil)ctx.waitUntil(finalizeQboDecisionNotifications(env,row.response_id));
  return {handled:true,responseBody:{response_action:'clear'}};
}
