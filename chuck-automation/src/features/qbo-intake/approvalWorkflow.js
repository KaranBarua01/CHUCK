// CHUCK QBO routing and review engine. Only CHUCK intake tables are changed;
// QFR, OS and Vik/Pedro ownership are deliberately not touched.
import {getOrgPerson,getSdrMapping} from '../../data/db/organization/store.js';
import {qboRecordingFilename} from './recordingNaming.js';
import {isQboIntakeRid,isChuckMeetingRid,qboIdLabel} from './rid.js';
import {loadSlackRecordingInfo,streamRecordingToSlack,streamRecordingToR2} from './recordingTransport.js';
import {
  openSlackModal,postSlackMessage,postSlackEphemeral,updateSlackMessage,
  openSlackDM,getSlackUserProfile
} from '../../integrations/slack/client.js';
import {
  QBO_APPROVE_ACTION,QBO_REJECT_ACTION,QBO_RATE_ACTION,
  QBO_DECISION_CALLBACK,QBO_RATE_CALLBACK,
  QBO_DECISION_PENDING_ACTION,QBO_DECISION_PENDING_CALLBACK,QBO_SDR_UPDATE_ACTION,QBO_SDR_UPDATE_CALLBACK,
  QBO_NOTE_MAX_WORDS,wordCount,
  buildQboCard,buildQboReviewModal,parseQboReviewModal,escapeSlack,clientInvitationLabel,
  buildDecisionPendingModal,parseDecisionPendingModal,buildDecisionPendingMessage,
  buildSdrUpdateModal,parseSdrUpdateModal,buildSdrUpdateMessage,buildDecisionPendingReminder
} from './approvalViews.js';
import {
  getQboIntake,getQboRating,rateQboMeeting,decideQboMeeting,
  getDelivery,claimDelivery,completeDelivery,checkpointDelivery,reconcileDelivery,
  requestDecisionPending,recordSdrUpdate,getDecisionPendingHistory
} from './approvalStore.js';

import {qboIntakeOriginAllowed} from './commandAccess.js';

import {qboNotificationTarget} from './notificationRouting.js';
import {planApprovedSdrFollowup} from './sdrMeetingConfirmation.js';
import {isChuckSuperAdmin,CHUCK_ADMIN_ROLE} from '../../admin/permissions.js';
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
  qboIntakeOriginAllowed(env,row.source_channel_id)&&
  isQboIntakeRid(row.response_id));
const logError=(action,error)=>console.warn('CHUCK QBO '+action+' failed',
  clean(error?.message||error).slice(0,180));
const reader=async(env,id)=>getOrgPerson(env,id);
// Restricted approval and Ops audiences show the SDR's human-readable name,
// never the raw Slack member ID. Resolve the existing D1 identity first, then
// the compatibility mapping, then Slack's profile for pilot-only submitters.
export async function sdrDisplayName(env,row){
  const memberId=clean(row?.sdr_member_id);
  if(!memberId)return 'Unavailable';
  const validName=name=>{
    const value=clean(name);
    return value&&!/^U[A-Z0-9]{8,}$/i.test(value)?value:'';
  };
  try{
    const person=await getOrgPerson(env,memberId);
    const name=validName(person?.name);
    if(name)return name;
  }catch{}
  try{
    const mapping=await getSdrMapping(env,memberId);
    const name=validName(mapping?.sdr_name);
    if(name)return name;
  }catch{}
  if(/^U[A-Z0-9]{8,}$/.test(memberId)&&env?.SLACK_BOT_TOKEN){
    try{
      const profile=await getSlackUserProfile(env.SLACK_BOT_TOKEN,memberId);
      const name=validName(profile?.name);
      if(name)return name;
    }catch(error){logError('SDR display-name lookup',error);}
  }
  return 'Unavailable';
}
export async function reviewPermission(env,actorId,row,action){
  if(!row||row.qbo_type!=='Meeting')return false;
  const person=await reader(env,actorId);
  if(!person||person.active!==1)return false;
  // An administrator can review other people's requests but never their own.
  // This is separate from the original SDR/ATL/TL organizational role.
  if(isChuckSuperAdmin(env,actorId))
    return clean(row.sdr_member_id)!==clean(actorId);
  if(person.team!=='SDR')return false;
  // Pooled manager review: any ACTIVE SDR ATL or TL may rate, approve, or reject.
  return person.role==='ATL'||person.role==='TL';
}
const uuidFor=async(row,kind)=>{
  const data=new TextEncoder().encode(row.submission_id+'|'+kind);
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',data));
  hash[6]=(hash[6]&15)|64;hash[8]=(hash[8]&63)|128;
  const hex=Array.from(hash.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
};
const validTs=v=>/^\d{10,}\.\d{6}$/.test(clean(v));
const validFile=v=>/^F[A-Za-z0-9_-]{4,}$/.test(clean(v));
const definiteSlackRejection=error=>['channel_not_found','not_in_channel','invalid_auth','missing_scope','ratelimited','rate_limited','invalid_arguments','no_permission','is_archived','msg_too_long'].includes(error?.slackError)||error?.status===429;
// An external side effect and its receipt are separate operations. A
// successful Slack response must NEVER be treated as a failed send merely
// because a D1 acknowledgement was lost.
async function confirmReceipt(env,row,key,claim,receipt){
  for(let n=0;n<3;n++){
    try{
      const saved=await completeDelivery(env,claim.id,{...receipt,leaseId:claim.leaseId});
      // Non-production compatibility fixtures use the retired legacy store.
      if(saved?.ok===true||!claim.leaseId&&saved===undefined)return true;
      const current=(await getDelivery(env,row,key)).record;
      if(current?.status==='SENT'&&current.channel_id===(receipt.channelId||'')&&
         (receipt.ts?current.ts===receipt.ts:receipt.extra?.file_id?current.file_id===receipt.extra.file_id:receipt.extra?.object_key?current.object_key===receipt.extra.object_key:false))return true;
      if(current?.lease_id!==claim.leaseId)return false;
    }catch(error){logError('receipt '+key,error)}
  }
  return false;
}
async function sendOnce(env,row,key,destination,publish,{kind='message',threadTs='',sourceFileId='',verifySource=null}={}){
  if(!validChannel(destination))return {ok:false,reason:'destination-not-configured'};
  const clientMsgId=await uuidFor(row,key);
  const claim=await claimDelivery(env,row,key,{destination,clientMsgId,kind,threadTs,sourceFileId});
  if(!claim.claimed){
    if(claim.done){
      if(kind==='file'?!validFile(claim.record?.file_id):!validTs(claim.record?.ts))
        return {ok:false,reason:'receipt-incomplete'};
      return {ok:true,already:true,channelId:claim.record?.channel_id,ts:claim.record?.ts};
    }
    return {ok:false,reason:claim.reason||'claimed-by-another-attempt'};
  }
  let value,checkpointed=false;
  try{
    value=await publish({clientMsgId,checkpoint:async data=>{
      if(!claim.leaseId)return; // Legacy fixtures only.
      // Source replacement or archival must not publish a stale attachment.
      const latest=await getQboIntake(env,row.response_id);
      if(!latest||latest.submission_id!==row.submission_id||
         (verifySource?!await verifySource(latest):latest.call_recording_file_id!==sourceFileId)||
         (key.startsWith('OPS_RECORDING')&&latest.approval_status!=='APPROVED'))
        throw Error('Recording changed before share');
      const saved=await checkpointDelivery(env,claim.id,claim.leaseId,data);
      if(!saved.ok)throw Error('Recording share checkpoint not confirmed');
      checkpointed=true;
    }});
  }catch(error){
    const uncertain=kind==='file'?checkpointed:!definiteSlackRejection(error);
    await completeDelivery(env,claim.id,{ok:false,leaseId:claim.leaseId,uncertain,
      retryAfter:Math.max(uncertain||error?.status===429?60:0,Number(error?.retryAfter||0)),error:clean(error?.message||error)}).catch(e=>logError('audit',e));
    logError('delivery '+key,error);
    return {ok:false,reason:uncertain?'reconcile-required':clean(error?.message||error).slice(0,110)};
  }
  const ts=clean(value?.ts||value?.file?.shares?.private?.[destination]?.[0]?.ts);
  if((value?.channel&&value.channel!==destination)||
     (kind==='file'?!validFile(value?.extra?.file_id):!validTs(ts))){
    await completeDelivery(env,claim.id,{ok:false,leaseId:claim.leaseId,uncertain:true,error:'Slack returned an incomplete delivery receipt'}).catch(e=>logError('audit',e));
    return {ok:false,reason:'receipt-incomplete'};
  }
  if(!await confirmReceipt(env,row,key,claim,{ok:true,channelId:destination,ts,extra:value?.extra||{}})){
    logError('receipt '+key,Error('External send succeeded but receipt not confirmed'));
    return {ok:false,reason:'receipt-unconfirmed'};
  }
  return {ok:true,ts,channelId:destination};
}
async function cardOnce(env,row,key,destination,approval=false){
  const card=buildQboCard(row,{approval,decision:row.approval_status,
    ...(approval?{sdrDisplayName:await sdrDisplayName(env,row)}:{})});
  return sendOnce(env,row,key,destination,
    ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,destination,card.text,
      {blocks:card.blocks,clientMsgId}));
}
const getCard=async(env,row,key)=>{
  const item=await getDelivery(env,row,key);
  return item.record?.status==='SENT'&&item.record?.channel_id&&item.record?.ts
    ?{channelId:item.record.channel_id,ts:item.record.ts,threadTs:item.record.thread_ts||''}:null;
};
// QBO recording work executes on the existing Queue, not inside Slack's
// short modal-response lifetime. The Queue payload contains only the QBO ID.
async function enqueueRecording(env,row,type){
  const body={schema:'chuck-request-pipeline-v1',type,
    requestId:'qbo-recording:'+row.submission_id+':'+type,responseId:row.response_id};
  if(env?.CHUCK_REQUEST_PIPELINE?.send){
    try{await env.CHUCK_REQUEST_PIPELINE.send(body);return {status:'queued'}}
    catch(error){logError('recording enqueue',error);return {status:'retryable',reason:'queue-send-failed'}}
  }
  // In local/test runtimes without Queue bindings, run synchronously.
  return type==='QBO_RECORDING_OPS'
    ?distributeApprovedOpsRecording(env,row.response_id)
    :distributeQboRecording(env,row.response_id);
}
function safeSlackLink(raw){
  try{const u=new URL(raw);
    return u.protocol==='https:'&&(u.hostname==='slack.com'||u.hostname.endsWith('.slack.com'))
      ?u.href:'';
  }catch{return ''}
}
function safeExternalLink(raw){
  try{const u=new URL(raw);
    return ['https:','http:'].includes(u.protocol)&&!/[<>|]/.test(raw)?u.href:'';
  }catch{return ''}
}
// A PM decision is pending but the Meeting QBO is already approved.
// Pedro and Viktor receive this inside the Ops card thread, not a new post.
export function opsPmInvitationNote(env,audit={}){
  if(audit.client_invited!=='PM_WILL_DECIDE')return '';
  const ids=[env?.CHUCK_QBO_PEDRO_MEMBER_ID,env?.CHUCK_QBO_VIKTOR_MEMBER_ID]
    .map(clean).filter(id=>/^U[A-Z0-9]{8,}$/.test(id));
  const attention=[...new Set(ids)].map(id=>'<@'+id+'>').join(' ');
  return [
    '*QBO Status:* Approved',
    '*Client Invited:* No — awaiting PM decision',
    "*Action Required:* Pedro\u2019s team to determine whether the client should be included in the calendar invitation.",
    ...(attention?['*Attention:* '+attention]:[]),
    '_QBO approval is complete; this request does not delay registration or send a calendar invitation._'
  ].join('\n');
}
function replyText(row,shared=null,source=null,{ops=false,pmNote='',revised=false}={}){
  const name=shared?.filename||qboRecordingFilename(row.response_id,source?.name||'');
  const lines=['*Meeting recording — '+escapeSlack(row.response_id)+'*',
    '*Recording reference:* '+escapeSlack(name)];
  const permalink=safeSlackLink(shared?.permalink||'');
  if(permalink)lines.push('*Shared Slack file:* <'+permalink+'|Open '+escapeSlack(name)+'>');
  else if(row.call_recording_file_id)
    lines.push('_Uploaded file is being shared to authorized channels; access is not yet confirmed._');
  const url=safeExternalLink(String(row.call_recording_url||''));
  if(url)lines.push('*Provided recording URL:* <'+url+'|Open recording link>');
  if(!row.call_recording_file_id)lines.push(url?'_Only an external recording link was supplied. No audio file was attached; the external service may require sign-in._':'_No recording was supplied._');
  if(revised)lines.push('_Current revised recording. Earlier attachments remain historical evidence._');
  if(ops&&permalink)lines.push('_Shared to this authorized Ops thread after approval._');
  if(ops&&pmNote)lines.push(pmNote);
  return lines.join('\n');
}
async function recordingReply(env,row,card,key,shared=null,source=null,opts={}){
  if(!card?.channelId||!card?.ts)return {ok:false,reason:'missing-card'};
  const text=replyText(row,shared,source,opts);
  const prior=await getDelivery(env,row,key);
  // Repair a previous fallback reply after the file is successfully shared.
  if(prior.record?.status==='SENT'){
    if(prior.record.recording_file_id===(shared?.file_id||''))return {ok:true,already:true};
    await updateSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,prior.record.ts,text);
    if(typeof CHUCK_QBO_CANONICAL_BUILD!=='undefined'||String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED)==='true'){
      const result=await reconcileDelivery(env,row,key,prior.record,{...prior.record,recording_file_id:shared?.file_id||'',at:new Date().toISOString()});
      if(!result.ok)return {ok:false,reason:'receipt-changed'};
    }else await completeDelivery(env,prior.id,{ok:true,channelId:card.channelId,ts:prior.record.ts,extra:{recording_file_id:shared?.file_id||''}});
    return {ok:true,repaired:true};
  }
  return sendOnce(env,row,key,card.channelId,({clientMsgId})=>
    postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,text,
      {threadTs:card.threadTs||card.ts,clientMsgId}).then(out=>({
        ...out,extra:{recording_file_id:shared?.file_id||''}
      })),{threadTs:card.threadTs||card.ts});
}
// Post the Slack audio attachment inside its parent Meeting-card thread. Unlike a
// multi-channel file share, this does not create a separate channel-level post.
// A separate Slack file copy per authorized channel is intentional: it gives
// each private audience direct access without public links or cross-channel ACLs.
function recordingUploadComment(row,source,{pmNote='',revised=false}={}){
  const name=qboRecordingFilename(row.response_id,source?.name||'');
  const lines=['*Meeting recording — '+escapeSlack(row.response_id)+'*',
    '*Recording reference:* '+escapeSlack(name)];
  const url=safeExternalLink(String(row.call_recording_url||''));
  if(url)lines.push('*Provided recording URL:* <'+url+'|Open recording link>');
  if(revised)lines.push('_Current revised recording. Earlier attachments remain historical evidence._');
  if(pmNote)lines.push(pmNote);
  return lines.join('\n');
}
// Only the exact private R2 archive for this submission/source is eligible
// as a fallback. No public object URL or arbitrary external fetch.
async function recordingSource(env,row){
 const archive=(await getDelivery(env,row,'R2_RECORDING')).record,bucket=env.CHUCK_QBO_RECORDINGS;
 const eligible=archive?.status==='SENT'&&archive.source_file_id===row.call_recording_file_id&&bucket?.get&&bucket?.head&&typeof archive.object_key==='string';
 const openArchive=eligible?async()=>{
   const item=await bucket.get(archive.object_key);
   if(!item?.body||item.size!==Number(archive.size)||item.customMetadata?.source_slack_file_id!==row.call_recording_file_id||
      item.customMetadata?.submission_id!==row.submission_id||archive.etag&&item.etag!==archive.etag)
     throw Error('Private recording archive provenance mismatch');
   return item.body;
 }:undefined;
 try{return {file:await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,row.call_recording_file_id),openArchive}}
 catch(error){
   if(!openArchive)throw error;
   const h=await bucket.head(archive.object_key);
   if(!h||h.size!==Number(archive.size)||h.customMetadata?.source_slack_file_id!==row.call_recording_file_id||
      h.customMetadata?.submission_id!==row.submission_id||archive.etag&&h.etag!==archive.etag)throw error;
   return {file:{id:row.call_recording_file_id,size:h.size,name:archive.filename,mimetype:h.httpMetadata?.contentType},openArchive};
 }
}
async function deliverRecordingToCard(env,row,card,fileKey,fallbackKey,{ops=false,pmNote='',revised=false}={}){
  if(!card?.channelId||!card?.ts)
    return {status:'retryable',reason:'meeting-card-unavailable'};
  let issue='',fileId='';
  if(row.call_recording_file_id){
    try{
      const previous=await getDelivery(env,row,fileKey);
      if(previous.record?.status==='SENT'&&previous.record.file_id){
        if(previous.record.channel_id!==card.channelId||previous.record.thread_ts&&previous.record.thread_ts!==(card.threadTs||card.ts)||previous.record.source_file_id&&previous.record.source_file_id!==row.call_recording_file_id)throw Error('Existing recording receipt is inconsistent');
        fileId=previous.record.file_id;
      }else{
        const {file:source,openArchive}=await recordingSource(env,row);
        const result=await sendOnce(env,row,fileKey,card.channelId,async({checkpoint})=>{
          const upload=await streamRecordingToSlack(env.SLACK_BOT_TOKEN,source,{
            filename:qboRecordingFilename(row.response_id,source.name||''),
            channels:[card.channelId],threadTs:card.threadTs||card.ts,
            initialComment:recordingUploadComment(row,source,{pmNote,revised}),beforeComplete:checkpoint,openArchive
          });
          return {extra:{...upload,source_file_id:row.call_recording_file_id,thread_ts:card.threadTs||card.ts}};
        },{kind:'file',threadTs:card.threadTs||card.ts,sourceFileId:row.call_recording_file_id});
        if(!result.ok)throw Error('Recording thread upload failed: '+String(result.reason||'unknown'));
        const delivered=await getDelivery(env,row,fileKey);
        fileId=clean(delivered.record?.file_id);
        if(!fileId)throw Error('Slack recording thread upload returned no file ID');
      }
    }catch(error){
      issue=clean(error?.message||error).slice(0,160);
      logError('thread recording '+fileKey,error);
    }
    // The file's initial_comment already carries the QBO identity and the
    // optional recording URL. Do not post a second reference-only reply.
    if(fileId)return {status:'delivered',file_id:fileId,channel_id:card.channelId};
  }
  // Link-only submissions retain the existing thread reference. If uploading
  // failed, keep a visible fallback and a retryable result for queue handling.
  if(issue||safeExternalLink(String(row.call_recording_url||''))||pmNote){
    const reply=await recordingReply(env,row,card,fallbackKey,null,null,{ops,pmNote,revised});
    if(!reply.ok)return {status:'retryable',reason:issue||reply.reason||'thread-reply-failed'};
    return issue?{status:'retryable',reason:issue}:{status:'delivered',file_id:null};
  }
  return {status:'delivered',file_id:null,skipped:'no-recording'};
}
// Independent from Slack delivery. No R2 request is made until the operator
// provisions a private R2 bucket and explicitly enables the archive flag.
async function archiveQboRecording(env,row){
  if(String(env?.CHUCK_QBO_R2_ARCHIVE_ENABLED||'').toLowerCase()!=='true')
    return {status:'disabled'};
  // Historical CHQ records remain accessible but are not automatically archived.
  if(!isChuckMeetingRid(row.response_id))return {status:'skipped',reason:'historical-CHQ-id'};
  if(!row.call_recording_file_id)return {status:'skipped',reason:'no-slack-source-file'};
  const bucket=env?.CHUCK_QBO_RECORDINGS;
  if(!bucket?.head||!bucket?.put)
    return {status:'retryable',reason:'private-R2-binding-missing'};
  const key='R2_RECORDING';
  let claim=null;
  try{
    const existing=await getDelivery(env,row,key);
    if(existing.record?.status==='SENT'&&existing.record.object_key){
      const object=await bucket.head(existing.record.object_key);
      if(!object)return {status:'retryable',reason:'archived-R2-object-missing'};
      return {status:'delivered',object_key:existing.record.object_key,already:true};
    }
    claim=await claimDelivery(env,row,key,{kind:'archive',sourceFileId:row.call_recording_file_id});
    if(!claim.claimed)
      return {status:'retryable',reason:'R2-archive-in-progress-or-unverified'};
    const file=await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,row.call_recording_file_id);
    const result=await streamRecordingToR2(env.SLACK_BOT_TOKEN,file,bucket,{
      responseId:row.response_id,submissionId:row.submission_id,
      prefix:env?.CHUCK_QBO_R2_PREFIX||'Recordings/'
    });
    if(!await confirmReceipt(env,row,key,claim,{ok:true,extra:{
      object_key:result.object_key,filename:result.filename,size:result.size,
      etag:result.etag,source_file_id:file.id
    }}))return {status:'retryable',reason:'R2-receipt-unconfirmed'};
    return {status:'delivered',object_key:result.object_key,already:result.existing};
  }catch(error){
    const message=clean(error?.message||error).slice(0,160);
    logError('R2 archive',error);
    if(claim?.claimed)
      await completeDelivery(env,claim.id,{ok:false,leaseId:claim.leaseId,error:message}).catch(err=>logError('R2 archive audit',err));
    return {status:'retryable',reason:message};
  }
}
async function recordingRevision(env,row){
 const item=await getDelivery(env,row,'ATL_RECORDING_REVISION');
 const id=clean(item.record?.request_id);
 if(/^[0-9a-f]{32}$/.test(id)&&clean(item.record?.source_file_id)!==clean(row.call_recording_file_id))throw new Error('Recording revision changed; reload current QBO before delivery');
 return /^[0-9a-f]{32}$/.test(id)?'_'+id:'';
}
export async function distributeQboRecording(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting')return {status:'not-eligible'};
  const approval=await getCard(env,row,'APPROVAL_CARD');
  if(!approval)return {status:'retryable',reason:'approval-card-unavailable'};
  // ATL receives the QBO card and rating button only. The Slack source upload
  // remains private; copies go to approval now and Ops only after approval.
  const rev=await recordingRevision(env,row);
  const [slack,r2]=await Promise.all([
    deliverRecordingToCard(env,row,approval,'APPROVAL_RECORDING_FILE'+rev,'APPROVAL_RECORDING'+rev,{revised:!!rev}),
    archiveQboRecording(env,row)
  ]);
  if(slack.status!=='delivered'||r2.status==='retryable')
    return {status:'retryable',reason:slack.status!=='delivered'?
      (slack.reason||'approval-recording-failed'):r2.reason};
  return {status:'delivered',file_ids:slack.file_id?[slack.file_id]:[],
    channels:[approval.channelId],r2_status:r2.status};
}
export async function distributeApprovedOpsRecording(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting'||row.approval_status!=='APPROVED')
    return {status:'not-eligible'};
  const ops=await getCard(env,row,'OPS_HANDOFF');
  if(!ops)return {status:'retryable',reason:'ops-handoff-unavailable'};
  const event=await getQboDecisionEvent(env,row);
  // A queued recording delivery derives any PM note from the original
  // persisted decision audit. Legacy records without one retain old behavior.
  const rev=await recordingRevision(env,row);
  const manual=(await getDelivery(env,row,'OPS_MANUAL_RECORDING')).record;
  // Explicit operator-provided evidence, not a claim that CHUCK uploaded it.
  // A new source/revision does not inherit an old manual acknowledgement.
  if(manual?.status==='MANUAL_ATTACHED'&&validFile(manual.file_id)&&manual.expected_source_file_id===clean(row.call_recording_file_id)&&
     clean(manual.revision_request_id)===rev.slice(1)&&manual.channel_id===ops.channelId&&manual.thread_ts===ops.ts&&validTs(manual.attachment_ts))
    return {status:'manual-attached',file_id:manual.file_id};
  return deliverRecordingToCard(env,row,ops,'OPS_RECORDING_FILE'+rev,'OPS_RECORDING_REF'+rev,{
    ops:true,revised:!!rev,pmNote:opsPmInvitationNote(env,event?.audit||{})
  });
}
export async function routeQboIntake(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row))return {ok:false,reason:'not-eligible'};
  const atlChannel=resolveAtlChannel(env,row.atl_member_id);
  const approvalChannel=channel(env,'CHUCK_QBO_APPROVAL_CHANNEL_ID');
  // NDA/RFQ are accepted atomically at intake, with no Meeting review.
  // Mirror their exact ATL card into the configured private Ops destination.
  // Use the existing per-QBO Ops outbox receipt; no daily parent or new card
  // format, no approval controls, and no recording/invitation side effects.
  const acceptedNonMeeting=['NDA','RFQ'].includes(row.qbo_type)&&row.approval_status==='APPROVED';
  const opsChannel=acceptedNonMeeting?qboNotificationTarget(env,'ops'):'';
  const destinations=[
    {key:'ATL_CARD',where:atlChannel,approval:false},
    ...(row.qbo_type==='Meeting'?[{key:'APPROVAL_CARD',where:approvalChannel,approval:true}]:[]),
    ...(acceptedNonMeeting&&opsChannel!==atlChannel?[{key:'OPS_HANDOFF',where:opsChannel,approval:false}]:[])
  ];
  const results=await Promise.allSettled(destinations.map(d=>
    cardOnce(env,row,d.key,d.where,d.approval)));
  if(row.qbo_type==='Meeting'){
    // Existing Cloudflare Queue executes large streaming transfer independently.
    const queued=await enqueueRecording(env,row,'QBO_RECORDING_DISTRIBUTE');
    if(queued?.status==='retryable')logError('recording distribution',queued.reason);
  }else{
    await postQboKudos(env,row); // No kudos channel configured => no action.
  }
  return {ok:results.some(x=>x.status==='fulfilled'&&x.value?.ok),results};
}
const reviewSummary=(row,actor,decision,data={},sdrName='',mentionSdr=true)=>{
  const lines=['*Meeting '+(decision==='APPROVED'?'Approved':'Rejected')+'*',
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id),
    '*Reviewed by:* <@'+actor+'>',
    '*SDR:* '+(mentionSdr?'<@'+row.sdr_member_id+'>':
      escapeSlack(sdrName||row.sdr_member_id||'Unavailable')),
    '*Decision:* '+decision];
  lines.push('*Reviewer role:* '+escapeSlack(data.reviewer_role||'Unknown'));
  if(decision==='APPROVED'){
    lines.push('*TL Rating:* '+data.rating+'/5');
    if(data.client_invited)
      lines.push('*Client Invited:* '+escapeSlack(clientInvitationLabel(data.client_invited)));
    if(data.sdr_followup_due_at_utc)
      lines.push('*Next SDR follow-up (IST):* '+new Date(data.sdr_followup_due_at_utc)
        .toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}));
  }else lines.push('*Reason:* '+escapeSlack(data.reason||'Not provided'));
  lines.push('*OS update:* Awaiting Vik confirmation');
  return lines.join('\n');
};
async function updateDecisionCards(env,row,audit={}){
  const keys=['ATL_CARD','APPROVAL_CARD'];
  const plainSdr=await sdrDisplayName(env,row);
  await Promise.allSettled(keys.map(async(key)=>{
    const ref=await getCard(env,row,key);
    if(!ref)return;
    const card=buildQboCard(row,{approval:key==='APPROVAL_CARD',decision:row.approval_status,
      clientInvited:audit.client_invited||'',
      ...(key==='APPROVAL_CARD'?{sdrDisplayName:plainSdr}:{})});
    await updateSlackMessage(env.SLACK_BOT_TOKEN,ref.channelId,ref.ts,card.text,{blocks:card.blocks});
  }));
}
async function postDecisionReplies(env,row,actor,decision,audit){
  const plainSdr=await sdrDisplayName(env,row);
  await Promise.allSettled(['ATL_CARD','APPROVAL_CARD'].map(async(key)=>{
    const card=await getCard(env,row,key);
    if(!card)return;
    return sendOnce(env,row,key+'_DECISION',card.channelId,
      ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,
        reviewSummary(row,actor,decision,audit,plainSdr,key==='ATL_CARD'),
         {threadTs:card.ts,clientMsgId}),{threadTs:card.ts});
  }));
}
async function notifyRejectedSdr(env,row,audit){
  const dmKey='SDR_REJECTION';
  const claim=await claimDelivery(env,row,dmKey);
  if(!claim.claimed)return;
  try{
    const dest=await openSlackDM(env.SLACK_BOT_TOKEN,row.sdr_member_id);
    const text='*Meeting QBO Rejected*\n'+qboIdLabel(row.response_id)+': '+escapeSlack(row.response_id)+
      '\nReason: '+escapeSlack(audit.reason)+'\nPlease review and correct the submission.';
    const posted=await postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,
      {clientMsgId:await uuidFor(row,dmKey)});
    if(!await confirmReceipt(env,row,dmKey,claim,{ok:true,channelId:dest,ts:posted.ts}))logError('rejection DM',Error('receipt-unconfirmed'));
  }catch(error){
    await completeDelivery(env,claim.id,{ok:false,leaseId:claim.leaseId,uncertain:!definiteSlackRejection(error),error:clean(error?.message||error)});
    logError('rejection DM',error);
  }
}
export async function postApprovedOps(env,row,audit,{queueRecording=true}={}){
  const dest=qboNotificationTarget(env,'ops');
  if(!dest)return {ok:false,reason:'not-configured'};
  const card=buildQboCard(row,{decision:'APPROVED',mentionSdr:false,
    clientInvited:audit.client_invited||'',sdrDisplayName:await sdrDisplayName(env,row)});
  const text='*Approved Meeting — Ops Handoff*\n'+card.text+
    '\n*TL Rating:* '+audit.rating+'/5'+
    '\n*OS and official QFR ID:* Awaiting Vik confirmation';
  const result=await sendOnce(env,row,'OPS_HANDOFF',dest,async({clientMsgId})=>{
    // Every approved meeting is a standalone Ops card. Recording replies
    // use this card's own timestamp; daily SOD/EOD report threads are untouched.
    return postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,{clientMsgId});
  });
  if(result.ok&&queueRecording){
    const queued=await enqueueRecording(env,row,'QBO_RECORDING_OPS');
    if(queued?.status==='retryable')logError('Ops recording distribution',queued.reason);
  }
  return result;
}
export async function postQboKudos(env,row){
  if(row.approval_status!=='APPROVED')return {ok:false,reason:'not-approved'};
  const dest=channel(env,'CHUCK_QBO_KUDOS_CHANNEL_ID');
  if(!dest)return {ok:false,reason:'kudos-channel-not-configured'};
  const text='*QBO Achieved — '+escapeSlack(row.qbo_type)+'*\n'+
    'Congratulations <@'+row.sdr_member_id+'>!\n'+
    '*Client:* '+escapeSlack(row.account)+'\n'+
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id)+'\n'+
    '_OS logging is tracked separately; no external confirmation is implied._';
  return sendOnce(env,row,'KUDOS',dest,({clientMsgId})=>
    postSlackMessage(env.SLACK_BOT_TOKEN,dest,text,{clientMsgId}));
}
// PM Will Decide is an unresolved invitation decision. Notify the existing
// private meeting-confirmations channel once per QBO; never send an invite.
export async function notifyQboPendingClientInvitation(env,row,audit={}){
  if(!permitRow(env,row)||row.qbo_type!=='Meeting'||
     row.approval_status!=='APPROVED'||audit.client_invited!=='PM_WILL_DECIDE')
    return {ok:false,reason:'not-pending-pm-decision'};
  const destination=qboNotificationTarget(env,'confirmations');
  if(!destination){
    logError('PM client invitation alert',new Error('meeting-confirmations channel is not configured'));
    return {ok:false,reason:'confirmation-channel-not-configured'};
  }
  const text=[
    '<!channel> *Client Calendar Invitation — Confirmation Required*',
    '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id),
    '*Client:* '+escapeSlack(row.account),
    '*Company:* '+escapeSlack(row.company_name),
    '*Prospect:* '+escapeSlack(row.prospect_name),
    '*Meeting date:* '+escapeSlack(row.actual_date),
    '*Meeting time:* '+escapeSlack(row.meeting_time+' '+(row.time_zone||'')),
    '*QBO Status:* Approved',
    '*Client Invited:* No — awaiting PM decision',
    "*Action required:* Pedro\u2019s team to determine whether the client should be included in the calendar invitation.",
    '_CHUCK has not sent or modified a calendar invitation._'
  ].join('\n');
  const result=await sendOnce(env,row,'PM_CLIENT_INVITATION_CONFIRMATION',destination,
    ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,destination,text,{clientMsgId}));
  if(!result.ok)logError('PM client invitation alert',new Error(result.reason||'delivery incomplete'));
  return result;
}
export async function getQboDecisionEvent(env,row){
 if(typeof CHUCK_QBO_CANONICAL_BUILD==='undefined'&&
  String(env?.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED||'').toLowerCase()!=='true'){
  const legacy=await import('./approvalWorkflowDecision.compat.js');
  return legacy.readLegacyDecision(env,row);
 }
 const saved=await env.CHUCK_DATA_DB.prepare(
  "SELECT workflow_last_decision_json FROM qbo_records "+
  "WHERE id=? AND workflow_submission_id=? AND refresh_run_id='CHUCK_SLACK' LIMIT 1"
 ).bind(row.response_id,row.submission_id).first();
 if(!saved?.workflow_last_decision_json)return null;
 try{
  const audit=JSON.parse(saved.workflow_last_decision_json);
  return {actor:audit.actor_member_id,audit};
 }catch{return null;}
}
// Approved production meetings dispatch a single durable Ops job. The
// approval transaction already made incomplete work visible in the sparse
// index, so a lost enqueue or terminated request is recoverable without
// scanning history. Preserve the explicit pilot and local compatibility path.
async function dispatchApprovedOps(env,row,audit){
  if(env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED==='true'&&env.CHUCK_REQUEST_PIPELINE?.send&&
     row.source_channel_id!==clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID)){
    try{
      const recovery=await import('./qboOpsDeliveryRecovery.js');
      return await recovery.enqueueOpsRecoveryForQbo(env,row.response_id);
    }catch(error){logError('Ops event dispatch',error);return {status:'retryable',reason:'ops-event-dispatch-failed'}}
  }
  return postApprovedOps(env,row,audit);
}
export async function finalizeQboDecisionNotifications(env,responseId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting'||
     !['APPROVED','REJECTED'].includes(row.approval_status))return;
  const event=await getQboDecisionEvent(env,row);
  if(!event)return;
  const opsDelivery=row.approval_status==='APPROVED'
    ?dispatchApprovedOps(env,row,event.audit).catch(error=>{logError('Ops approval dispatch',error);return {status:'retryable'}}):null;
  await updateDecisionCards(env,row,event.audit);
  await Promise.allSettled([
    row.approval_status==='APPROVED'
      ?planApprovedSdrFollowup(env,row.response_id).catch(error=>{
        logError('automatic SDR follow-up planning',error);
        return {planned:false};
      }):Promise.resolve(),
    postDecisionReplies(env,row,event.actor,row.approval_status,event.audit),
    opsDelivery||notifyRejectedSdr(env,row,event.audit),
    row.approval_status==='APPROVED'?postQboKudos(env,row):Promise.resolve(),
    row.approval_status==='APPROVED'&&event.audit.client_invited==='PM_WILL_DECIDE'
      ?notifyQboPendingClientInvitation(env,row,event.audit):Promise.resolve()
  ]);
}
async function postRatingReplies(env,row,actor,rating,role){
  await Promise.allSettled(['ATL_CARD','APPROVAL_CARD'].map(async(key)=>{
    const card=await getCard(env,row,key);
    if(!card)return;
    return sendOnce(env,row,key+'_RATING_'+actor+'_'+rating,card.channelId,
      ({clientMsgId})=>postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,
        '*Meeting Rated*\n*By:* <@'+actor+'> ('+role+')\n*TL Rating:* '+rating+'/5\n'+
        '*'+qboIdLabel(row.response_id)+':* '+escapeSlack(row.response_id),{threadTs:card.ts,clientMsgId}));
  }));
}
async function feedback(env,payload,message){
  const ch=clean(payload?.channel?.id),actor=clean(payload?.user?.id);
  if(!validChannel(ch)||!actor)return;
  try{await postSlackEphemeral(env.SLACK_BOT_TOKEN,ch,actor,message)}
  catch(error){logError('ephemeral feedback',error)}
}
export async function handleQboReviewInteraction(payload,env,ctx){
  const pending=await handleDecisionPendingInteraction(payload,env,ctx);
  if(pending.handled)return pending;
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
        'An active ATL/TL or CHUCK admin can review other people\'s Meeting submissions.'));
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
  const err=(message,field=ratingError)=>({handled:true,responseBody:{response_action:'errors',
    errors:{[field]:message}}});
  const row=await getQboIntake(env,parsed.response_id);
  if(!permitRow(env,row)||row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
    return err('Meeting has already been processed or is unavailable.');
  if(!await reviewPermission(env,actor,row,parsed.action))
    return err('Not authorized to perform this review.');
  if(parsed.action==='RATED'||parsed.action==='APPROVED'){
    if(!Number.isInteger(parsed.rating)||parsed.rating<1||parsed.rating>5)
      return err('Select a rating from 1 to 5.');
  }
  if(parsed.action==='APPROVED'&&!['YES','NO','PM_WILL_DECIDE'].includes(parsed.clientInvited))
    return err('Select Yes, No, or PM Will Decide.','client_invited');
  if(parsed.action==='REJECTED'&&!parsed.reason)
    return err('Enter a reason for rejection.');
  if(parsed.action==='REJECTED'&&wordCount(parsed.reason)>QBO_NOTE_MAX_WORDS)
    return err('Keep the reason to '+QBO_NOTE_MAX_WORDS+' words or fewer.');
  if(parsed.action==='RATED'){
    const who=await getOrgPerson(env,actor);
    const actorRole=isChuckSuperAdmin(env,actor)?CHUCK_ADMIN_ROLE:who.role;
    const rated=await rateQboMeeting(env,{row,actorId:actor,actorRole,
      rating:parsed.rating,viewId:clean(payload?.view?.id)});
    if(!rated.applied)return err('This rating could not be saved; Meeting may be processed.');
    if(ctx?.waitUntil)ctx.waitUntil(postRatingReplies(env,row,actor,parsed.rating,actorRole));
    return {handled:true,responseBody:{response_action:'clear'}};
  }
  const previous=await getQboRating(env,row.submission_id);
  const ratedBy=previous?.rating===parsed.rating?previous.actor_member_id:actor;
  const manager=await getOrgPerson(env,actor);
  const actorRole=isChuckSuperAdmin(env,actor)?CHUCK_ADMIN_ROLE:manager.role;
  // Ignore legacy follow-up input from already-open Slack modals. No ATL
  // deadline is authoritative; a verified Meeting SOP schedule is generated
  // after the approval commits, and normal Cron remains the fallback.
  const decided=await decideQboMeeting(env,{row,actorId:actor,actorRole,
    decision:parsed.action,rating:parsed.rating,reason:parsed.reason,ratedBy,
    clientInvited:parsed.clientInvited});
  if(!decided.applied)return err('Another TL has already decided this Meeting.');
  if(ctx?.waitUntil)ctx.waitUntil(finalizeQboDecisionNotifications(env,row.response_id));
  return {handled:true,responseBody:{response_action:'clear'}};
}

/** Refresh existing bot-authored messages from the committed canonical row.
 * No decision, rating, calendar, approval notification or new kudos event.
 * Missing/failed destinations are visible to the caller, not silently accepted.
 */
export async function refreshAtlQboCards(env,responseId,marker){
 const row=await getQboIntake(env,responseId);
 if(!row)return {sync:'LEGACY_REVIEW_REQUIRED',updated:0};
 if(!permitRow(env,row))return {sync:'PENDING',updated:0};
 const event=row.qbo_type==='Meeting'&&row.approval_status!=='PENDING'?await getQboDecisionEvent(env,row):null;
 if(row.qbo_type==='Meeting'&&row.approval_status==='APPROVED'&&!event?.audit)return {sync:'PENDING',updated:0};
 const audit=event?.audit||{},plainSdr=await sdrDisplayName(env,row),rev=await recordingRevision(env,row);
 const note='_Submission corrected in LYNX. Original decision and earlier evidence retained._';
 const destinations=await Promise.all(['ATL_CARD','APPROVAL_CARD','OPS_HANDOFF'].map(async key=>({key,ref:await getCard(env,row,key)})));
 const present=destinations.filter(d=>d.ref);
 if(!present.length)return {sync:'NO_LINKED_MESSAGES',updated:0};
 const results=await Promise.allSettled(present.map(async({key,ref})=>{
  const approval=key==='APPROVAL_CARD',ops=key==='OPS_HANDOFF',meeting=row.qbo_type==='Meeting';
  const card=buildQboCard(row,{approval,decision:row.approval_status,clientInvited:audit.client_invited||'',mentionSdr:!approval&&!(ops&&meeting),sdrDisplayName:plainSdr});
  const currentRecording=rev&&meeting&&(approval||ops)?'\n_Revised recording: use the newest recording in this thread; earlier attachments are historical._':'';
  if(ops&&meeting){
   if(row.approval_status!=='APPROVED')throw Error('Ops card decision mismatch');
   const text='*Approved Meeting — Ops Handoff*\n'+card.text+'\n*TL Rating:* '+audit.rating+'/5\n*OS and official QFR ID:* Awaiting Vik confirmation\n'+note+currentRecording;
   await updateSlackMessage(env.SLACK_BOT_TOKEN,ref.channelId,ref.ts,text);
  }else{
   const blocks=[...card.blocks,{type:'context',elements:[{type:'mrkdwn',text:note+currentRecording}]}];
   await updateSlackMessage(env.SLACK_BOT_TOKEN,ref.channelId,ref.ts,card.text+'\n'+note+currentRecording,{blocks});
  }
  return true;
 }));
 let updated=results.filter(x=>x.status==='fulfilled').length,recordingsOk=true;
 if(rev&&row.qbo_type==='Meeting'){
  const jobs=[];
  if(present.some(d=>d.key==='APPROVAL_CARD'))jobs.push(distributeQboRecording(env,responseId));
  if(row.approval_status==='APPROVED'&&present.some(d=>d.key==='OPS_HANDOFF'))jobs.push(distributeApprovedOpsRecording(env,responseId));
  const outcomes=await Promise.allSettled(jobs);
  recordingsOk=outcomes.every(x=>x.status==='fulfilled'&&x.value?.status==='delivered');
 }
 const latest=await getQboIntake(env,responseId);
 return {sync:updated===present.length&&recordingsOk&&latest?.updated_at===row.updated_at?'SYNCED':'PENDING',updated};
}

// Decision Pending: a reviewer asks the SDR for more information before
// deciding. The Meeting card is never edited for this; the request, the SDR's
// Update and any numbered recording go into the card threads where the
// Approved/Rejected replies land. Approve and Reject stay available.
const CARD_KEYS=['ATL_CARD','APPROVAL_CARD'];
const PIPELINE_SCHEMA='chuck-request-pipeline-v1';
function infoModal(title,message){
  return {type:'modal',title:{type:'plain_text',text:String(title).slice(0,24)},
    close:{type:'plain_text',text:'OK'},
    blocks:[{type:'section',text:{type:'mrkdwn',text:escapeSlack(message)}}]};
}
async function showInfo(env,payload,title,message){
  try{await openSlackModal(env.SLACK_BOT_TOKEN,clean(payload?.trigger_id),infoModal(title,message))}
  catch(error){logError('info modal',error)}
}
const settled=results=>results.every(r=>r.status==='fulfilled'&&r.value?.ok);
export async function postDecisionPendingRequest(env,responseId,eventId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting')return {status:'not-eligible'};
  const {requests}=await getDecisionPendingHistory(env,responseId);
  const request=requests.find(x=>x.event_id===eventId);
  if(!request)return {status:'not-found'};
  const plainSdr=await sdrDisplayName(env,row);
  // Thread messages only (Karan, 23 Dec 2026): no direct messages.
  const results=await Promise.allSettled(CARD_KEYS.map(async key=>{
    const card=await getCard(env,row,key);
    if(!card)return {ok:false,reason:'missing-card'};
    const msg=buildDecisionPendingMessage(row,request,
      key==='APPROVAL_CARD'?{sdrLabel:escapeSlack(plainSdr)}:{});
    return sendOnce(env,row,'DP'+request.round+'_'+key,card.channelId,({clientMsgId})=>
      postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,msg.text,
        {blocks:msg.blocks,threadTs:card.ts,clientMsgId}),{threadTs:card.ts});
  }));
  return {status:settled(results)?'delivered':'partial',results};
}
// Every 2 hours while a Decision Pending query is open (Karan, 23 Dec 2026):
// SDR has not replied -> tag the SDR and the SDR's ATL; SDR replied but no
// decision -> tag only the ATL. Thread messages only. Each 2-hour slot has its
// own delivery key, so repeated cron runs never post the same reminder twice.
export const DECISION_PENDING_REMINDER_MS=2*60*60*1000;
export function decisionPendingReminderDue(history,nowMs){
  const request=history.requests.at(-1);
  if(!request)return null;
  const replies=history.updates.filter(u=>Number(u.round)===Number(request.round));
  const last=replies.at(-1);
  const phase=last?'ATL':'SDR';
  const since=Date.parse(last?last.happened_at_utc:request.happened_at_utc);
  if(!Number.isFinite(since))return null;
  const slot=Math.floor((nowMs-since)/DECISION_PENDING_REMINDER_MS);
  if(slot<1)return null;
  return {phase,slot,round:request.round,request,
    key:'DPR'+request.round+'_'+(last?'A'+last.update_no:'S')+'_'+slot};
}
export async function sendDecisionPendingReminders(env,nowMs=Date.now(),{limit=50}={}){
  if(!qboReviewEnabled(env))return {checked:0,sent:0};
  const list=await env.CHUCK_DATA_DB.prepare(
    "SELECT CAST(id AS TEXT) id FROM qbo_records WHERE qbo='Meeting' AND refresh_run_id='CHUCK_SLACK' "+
    "AND approved IS NULL AND canonical_status='Decision Pending' ORDER BY updated_at LIMIT ?"
  ).bind(limit).all();
  let sent=0,failed=0;
  for(const {id} of list.results||[]){
    try{
      const row=await getQboIntake(env,id);
      if(!permitRow(env,row)||row.qbo_type!=='Meeting'||!row.decision_pending)continue;
      const due=decisionPendingReminderDue(await getDecisionPendingHistory(env,id),nowMs);
      if(!due)continue;
      const atlId=/^U[A-Z0-9]{6,}$/.test(clean(row.atl_member_id))?row.atl_member_id:due.request.actor_member_id;
      const plainSdr=await sdrDisplayName(env,row);
      const hours=due.slot*2;
      const results=await Promise.allSettled(CARD_KEYS.map(async key=>{
        const card=await getCard(env,row,key);
        if(!card)return {ok:false,reason:'missing-card'};
        const text=buildDecisionPendingReminder(row,{phase:due.phase,hours,atlId,
          ...(key==='APPROVAL_CARD'?{sdrLabel:escapeSlack(plainSdr)}:{})});
        return sendOnce(env,row,due.key+'_'+key,card.channelId,({clientMsgId})=>
          postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,text,{threadTs:card.ts,clientMsgId}),
          {threadTs:card.ts});
      }));
      for(const r of results){
        if(r.status==='fulfilled'&&r.value?.ok&&!r.value.already)sent++;
        else if(!(r.status==='fulfilled'&&r.value?.already))failed++;
      }
    }catch(error){failed++;logError('Decision Pending reminder',error)}
  }
  return {checked:(list.results||[]).length,sent,failed};
}
async function enqueueSdrUpdateRecording(env,row,updateNo){
  const body={schema:PIPELINE_SCHEMA,type:'QBO_SDR_UPDATE_RECORDING',
    requestId:'qbo-sdr-update-recording:'+row.submission_id+':'+updateNo,
    responseId:row.response_id,updateNo};
  if(env?.CHUCK_REQUEST_PIPELINE?.send){
    try{await env.CHUCK_REQUEST_PIPELINE.send(body);return {status:'queued'}}
    catch(error){logError('SDR update recording enqueue',error);return {status:'retryable',reason:'queue-send-failed'}}
  }
  return distributeSdrUpdateRecording(env,row.response_id,updateNo);
}
export async function postSdrUpdate(env,responseId,eventId){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting')return {status:'not-eligible'};
  const {requests,updates}=await getDecisionPendingHistory(env,responseId);
  const update=updates.find(x=>x.event_id===eventId);
  if(!update)return {status:'not-found'};
  const asker=requests.find(r=>r.round===update.round)||requests.at(-1);
  const reviewer=/^U[A-Z0-9]{6,}$/.test(clean(asker?.actor_member_id))?'<@'+asker.actor_member_id+'>':'';
  const plainSdr=await sdrDisplayName(env,row);
  const results=await Promise.allSettled(CARD_KEYS.map(async key=>{
    const card=await getCard(env,row,key);
    if(!card)return {ok:false,reason:'missing-card'};
    const approval=key==='APPROVAL_CARD';
    const text=buildSdrUpdateMessage(row,{...update,recording_shared_here:approval},
      approval?{sdrLabel:escapeSlack(plainSdr),reviewerMention:reviewer}:{});
    return sendOnce(env,row,'SDR_UPDATE_'+update.update_no+'_'+key,card.channelId,({clientMsgId})=>
      postSlackMessage(env.SLACK_BOT_TOKEN,card.channelId,text,{threadTs:card.ts,clientMsgId}),
      {threadTs:card.ts});
  }));
  const recording=update.recording_file_id?await enqueueSdrUpdateRecording(env,row,update.update_no):null;
  return {status:settled(results)&&recording?.status!=='retryable'?'delivered':'partial',results,recording};
}
async function archiveSdrUpdateRecording(env,row,update){
  if(String(env?.CHUCK_QBO_R2_ARCHIVE_ENABLED||'').toLowerCase()!=='true')return {status:'disabled'};
  if(!isChuckMeetingRid(row.response_id))return {status:'skipped',reason:'historical-CHQ-id'};
  const bucket=env?.CHUCK_QBO_RECORDINGS;
  if(!bucket?.head||!bucket?.put)return {status:'retryable',reason:'private-R2-binding-missing'};
  const key='SDR_UPDATE_'+update.update_no+'_R2';
  let claim=null;
  try{
    const existing=await getDelivery(env,row,key);
    if(existing.record?.status==='SENT'&&existing.record.object_key)
      return {status:'delivered',object_key:existing.record.object_key,already:true};
    claim=await claimDelivery(env,row,key,{kind:'archive',sourceFileId:update.recording_file_id});
    if(!claim.claimed)return {status:'retryable',reason:'R2-archive-in-progress-or-unverified'};
    const file=await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,update.recording_file_id);
    const result=await streamRecordingToR2(env.SLACK_BOT_TOKEN,file,bucket,{
      responseId:row.response_id,submissionId:row.submission_id,
      prefix:env?.CHUCK_QBO_R2_PREFIX||'Recordings/',sequence:update.recording_seq});
    if(!await confirmReceipt(env,row,key,claim,{ok:true,extra:{object_key:result.object_key,
      filename:result.filename,size:result.size,etag:result.etag,source_file_id:file.id}}))
      return {status:'retryable',reason:'R2-receipt-unconfirmed'};
    return {status:'delivered',object_key:result.object_key};
  }catch(error){
    logError('SDR update R2 archive',error);
    if(claim?.claimed)await completeDelivery(env,claim.id,{ok:false,leaseId:claim.leaseId,
      error:clean(error?.message||error).slice(0,160)}).catch(err=>logError('R2 archive audit',err));
    return {status:'retryable',reason:clean(error?.message||error).slice(0,160)};
  }
}
// Supplementary recordings go only to the private approval thread (and R2),
// like the original recording. Ops receives the original recording only.
export async function distributeSdrUpdateRecording(env,responseId,updateNo){
  const row=await getQboIntake(env,responseId);
  if(!permitRow(env,row)||row.qbo_type!=='Meeting')return {status:'not-eligible'};
  const {updates}=await getDecisionPendingHistory(env,responseId);
  const update=updates.find(x=>Number(x.update_no)===Number(updateNo));
  if(!update?.recording_file_id||!update.recording_seq)return {status:'not-eligible'};
  const approval=await getCard(env,row,'APPROVAL_CARD');
  if(!approval)return {status:'retryable',reason:'approval-card-unavailable'};
  const fileKey='SDR_UPDATE_'+update.update_no+'_RECORDING_FILE';
  let slack;
  const prior=await getDelivery(env,row,fileKey);
  if(prior.record?.status==='SENT'&&validFile(prior.record.file_id))slack={status:'delivered'};
  else try{
    const source=await loadSlackRecordingInfo(env.SLACK_BOT_TOKEN,update.recording_file_id);
    const filename=qboRecordingFilename(row.response_id,source.name||'',update.recording_seq);
    const result=await sendOnce(env,row,fileKey,approval.channelId,async({checkpoint})=>{
      const upload=await streamRecordingToSlack(env.SLACK_BOT_TOKEN,source,{
        filename,channels:[approval.channelId],threadTs:approval.ts,
        initialComment:'*SDR update #'+update.update_no+' recording — '+escapeSlack(row.response_id)+'*\n'+
          '*Recording reference:* '+escapeSlack(filename)+'\n_The original recording is unchanged._',
        beforeComplete:checkpoint});
      return {extra:{...upload,source_file_id:update.recording_file_id,thread_ts:approval.ts}};
    },{kind:'file',threadTs:approval.ts,sourceFileId:update.recording_file_id,
      verifySource:async latest=>latest.submission_id===row.submission_id});
    slack=result.ok?{status:'delivered'}:{status:'retryable',reason:result.reason||'thread-upload-failed'};
  }catch(error){
    logError('SDR update recording',error);
    slack={status:'retryable',reason:clean(error?.message||error).slice(0,160)};
  }
  const r2=await archiveSdrUpdateRecording(env,row,update);
  if(slack.status!=='delivered'||r2.status==='retryable')
    return {status:'retryable',reason:slack.status!=='delivered'?slack.reason:r2.reason};
  return {status:'delivered',r2_status:r2.status};
}
export async function handleDecisionPendingInteraction(payload,env,ctx){
  const kind=payload?.type,callback=payload?.view?.callback_id;
  const action=kind==='block_actions'&&payload?.actions?.find(item=>
    [QBO_DECISION_PENDING_ACTION,QBO_SDR_UPDATE_ACTION].includes(item.action_id));
  const isModal=kind==='view_submission'&&
    [QBO_DECISION_PENDING_CALLBACK,QBO_SDR_UPDATE_CALLBACK].includes(callback);
  if(!action&&!isModal)return {handled:false};
  const actor=clean(payload?.user?.id);
  const field=callback===QBO_SDR_UPDATE_CALLBACK?'details':'note';
  const err=(message,at=field)=>({handled:true,responseBody:{response_action:'errors',errors:{[at]:message}}});
  const defer=async job=>{
    const run=job.catch(error=>{logError('Decision Pending delivery',error);return null});
    if(ctx?.waitUntil)ctx.waitUntil(run);else await run;
  };
  if(!qboReviewEnabled(env))return isModal?err('Review is disabled.'):{handled:true,responseBody:{}};
  if(action?.action_id===QBO_DECISION_PENDING_ACTION){
    const row=await getQboIntake(env,clean(action.value));
    if(!permitRow(env,row)||row.qbo_type!=='Meeting'||row.approval_status!=='PENDING'){
      if(ctx?.waitUntil)ctx.waitUntil(feedback(env,payload,'This Meeting is already processed or unavailable.'));
      return {handled:true,responseBody:{}};
    }
    if(!await reviewPermission(env,actor,row,'DECISION_PENDING')){
      if(ctx?.waitUntil)ctx.waitUntil(feedback(env,payload,
        'An active ATL/TL or CHUCK admin can review other people\'s Meeting submissions.'));
      return {handled:true,responseBody:{}};
    }
    try{await openSlackModal(env.SLACK_BOT_TOKEN,clean(payload?.trigger_id),buildDecisionPendingModal(row))}
    catch(error){logError('open Decision Pending modal',error)}
    return {handled:true,responseBody:{}};
  }
  if(action){
    const row=await getQboIntake(env,clean(action.value));
    if(!permitRow(env,row)||row.qbo_type!=='Meeting')
      await showInfo(env,payload,'Update unavailable','This Meeting is unavailable.');
    else if(row.approval_status!=='PENDING')
      await showInfo(env,payload,'Already decided','This Meeting has already been '+
        (row.approval_status==='APPROVED'?'approved':'rejected')+'. No update is needed.');
    else if(!row.decision_pending)
      await showInfo(env,payload,'No update requested','No update has been requested for this Meeting.');
    else if(actor!==clean(row.sdr_member_id))
      await showInfo(env,payload,'Update unavailable','Only the SDR who submitted this Meeting can update it.');
    else{
      const {requests}=await getDecisionPendingHistory(env,row.response_id);
      try{await openSlackModal(env.SLACK_BOT_TOKEN,clean(payload?.trigger_id),buildSdrUpdateModal(row,requests.at(-1)))}
      catch(error){logError('open SDR update modal',error)}
    }
    return {handled:true,responseBody:{}};
  }
  if(callback===QBO_DECISION_PENDING_CALLBACK){
    const parsed=parseDecisionPendingModal(payload);
    const row=await getQboIntake(env,parsed.response_id);
    if(!permitRow(env,row)||row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
      return err('Meeting has already been processed or is unavailable.');
    if(!await reviewPermission(env,actor,row,'DECISION_PENDING'))
      return err('Not authorized to review this Meeting.');
    if(!parsed.note)return err('Describe what the SDR needs to add.');
    if(wordCount(parsed.note)>QBO_NOTE_MAX_WORDS)
      return err('Keep the note to '+QBO_NOTE_MAX_WORDS+' words or fewer.');
    const who=await getOrgPerson(env,actor);
    const actorRole=isChuckSuperAdmin(env,actor)?CHUCK_ADMIN_ROLE:who?.role;
    let saved;
    try{saved=await requestDecisionPending(env,{row,actorId:actor,actorRole,
      note:parsed.note,viewId:clean(payload?.view?.id)})}
    catch(error){logError('Decision Pending',error);return err('This request could not be saved. Please try again.')}
    if(!saved.applied)return err(saved.reason==='already-decided'
      ?'Meeting has already been decided.':'This request could not be saved. Please try again.');
    await defer(postDecisionPendingRequest(env,row.response_id,saved.event.event_id));
    return {handled:true,responseBody:{response_action:'clear'}};
  }
  const parsed=parseSdrUpdateModal(payload);
  const row=await getQboIntake(env,parsed.response_id);
  if(!permitRow(env,row)||row?.qbo_type!=='Meeting'||row.approval_status!=='PENDING')
    return err('This Meeting has already been decided or is unavailable.');
  if(actor!==clean(row.sdr_member_id))return err('Only the SDR who submitted this Meeting can update it.');
  if(!row.decision_pending)return err('No update has been requested for this Meeting.');
  if(!parsed.details)return err('Add the information the reviewer asked for.');
  if(parsed.recordingInvalid||parsed.recordingFileId&&!/^F[A-Z0-9]{6,127}$/.test(parsed.recordingFileId))
    return err('Attach one recording file.','recording');
  let saved;
  try{saved=await recordSdrUpdate(env,{row,actorId:actor,details:parsed.details,
    recordingFileId:parsed.recordingFileId,recordingName:parsed.recordingName,viewId:clean(payload?.view?.id)})}
  catch(error){logError('SDR update',error);return err('This update could not be saved. Please try again.')}
  if(!saved.applied)return err(saved.reason==='already-decided'
    ?'This Meeting has already been decided.':'This update could not be saved. Please try again.');
  await defer(postSdrUpdate(env,row.response_id,saved.event.event_id));
  return {handled:true,responseBody:{response_action:'clear'}};
}
