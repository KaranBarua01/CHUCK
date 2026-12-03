// Bounded, dependency-aware recovery of approved Meeting Ops handoffs.
// All state remains in qbo_records.workflow_delivery_json. No new QBO,
// decision, reporting, calendar or intelligence event is produced.
import {getMappingDb} from '../../data/db/organization/store.js';
import {getQboIntake,getDelivery,reconcileDelivery} from './approvalStore.js';
import {qboReviewEnabled,getQboDecisionEvent,postApprovedOps,distributeApprovedOpsRecording} from './approvalWorkflow.js';
import {qboIntakeOriginAllowed} from './commandAccess.js';
import {qboNotificationTarget} from './notificationRouting.js';
import {openSlackDM,postSlackMessage} from '../../integrations/slack/client.js';
import {CHUCK_SUPERADMIN_SLACK_MEMBER_ID,isChuckSuperAdmin} from '../../admin/permissions.js';
import {isQboIntakeRid} from './rid.js';

const key='OPS_RECONCILIATION',clean=v=>String(v??'').trim();
const iso=(ms=Date.now())=>new Date(ms).toISOString();
const validTs=x=>/^\d{10,}\.\d{6}$/.test(clean(x));
const validChannel=x=>/^C[A-Z0-9]{8,}$/.test(clean(x));
const validFile=x=>/^F[A-Za-z0-9_-]{4,}$/.test(clean(x));
const activeClaim=(r,now)=>r?.status==='CLAIMED'&&now-Date.parse(r.at||'')<300000;
const retry=(reason,delay=300)=>({status:'retryable',reason,retryAfterSeconds:delay});
const safeReason=x=>/^[a-z0-9-]{1,100}$/.test(clean(x))?clean(x):'delivery-unconfirmed';
const json=v=>{try{const x=typeof v==='string'?JSON.parse(v):v;return x&&typeof x==='object'&&!Array.isArray(x)?x:{}}catch{return{}}};

async function slackRead(env,method,params={}){
  const res=await fetch('https://slack.com/api/'+method+'?'+new URLSearchParams(params),{
    headers:{Authorization:'Bearer '+env.SLACK_BOT_TOKEN},signal:AbortSignal.timeout(15000)
  });
  const data=await res.json();
  if(!res.ok||!data.ok){
    const e=Error('Slack verification unavailable');
    e.retryAfterSeconds=Math.max(300,Number(res.headers.get('Retry-After'))||0);
    throw e;
  }
  return data;
}
export function opsMessageMatches(message,actor,responseId){
  // Match CHUCK's own top-level card, not a human quote, Viktor comment,
  // another QBO, or a thread reply. auth.test supplies the current bot ID.
  if(!actor||!validTs(message?.ts)||message.thread_ts&&message.thread_ts!==message.ts)return false;
  if(!((actor.user_id&&message.user===actor.user_id)||(actor.bot_id&&message.bot_id===actor.bot_id)))return false;
  const text=clean(message.text),lines=text.split('\n').map(x=>x.trim());
  return lines[0]==='*Approved Meeting — Ops Handoff*'&&
    lines.some(x=>x==='*Response ID:* '+responseId||x==='*CHUCK ID:* '+responseId);
}
async function findExistingOpsCard(env,row,prior,destination){
  const start=Date.parse(prior.first_attempt_at||prior.at||'');
  if(!Number.isFinite(start)||!validChannel(destination))return null;
  const actor=await slackRead(env,'auth.test');
  if(!actor.user_id&&!actor.bot_id)return null;
  // A bounded window around the original intent. If results are truncated,
  // absence/uniqueness cannot be established. Never use absence as a reason
  // to republish an ambiguous send.
  const end=Date.parse(prior.at||'');
  if(!Number.isFinite(end)||end-start>86400000)return null;
  const query={channel:destination,oldest:String(Math.max(0,start/1000-60)),
    latest:String(Math.min(Date.now()/1000,end/1000+600)),inclusive:'true',limit:'100'};
  const found=new Map();let cursor='';
  for(let page=0;page<3;page++){
    const data=await slackRead(env,'conversations.history',{...query,...(cursor?{cursor}:{})});
    if(!Array.isArray(data.messages))return null;
    for(const m of data.messages)if(opsMessageMatches(m,actor,row.response_id))found.set(m.ts,m);
    cursor=clean(data.response_metadata?.next_cursor);
    if(!cursor&&!data.has_more)return found.size===1?[...found.values()][0]:null;
    if(!cursor)return null;
  }
  return null;
}
function authorizedDestination(env,channel){
  return validChannel(channel)&&[qboNotificationTarget(env,'ops'),clean(env.CHUCK_QBO_OPS_CHANNEL_ID)].includes(channel);
}
function definiteFailed(prior){
  return !prior||prior.status==='PENDING'||prior.status==='RETRY_PENDING'||
    prior.status==='FAILED'&&/^Slack chat\.postMessage failed: (channel_not_found|not_in_channel|invalid_auth|missing_scope|ratelimited|rate_limited|invalid_arguments)$/.test(clean(prior.error));
}
export function verifiedFileShare(file,prior,channel,thread){
  if(!validFile(prior?.upload_file_id)||file?.id!==prior.upload_file_id||
    Number(file.size)!==Number(prior.size)||!Number.isSafeInteger(Number(prior.size))||
    prior.destination!==channel||prior.thread_ts!==thread)return null;
  const shares=[...(file.shares?.private?.[channel]||[]),...(file.shares?.public?.[channel]||[])];
  const matching=shares.filter(s=>s.thread_ts===thread&&validTs(s.ts));
  return matching.length===1?matching[0].ts:null;
}
export function manualRecordingMatches(manual,row,parent,revision){
  return manual?.status==='MANUAL_ATTACHED'&&validFile(manual.file_id)&&
    manual.expected_source_file_id===clean(row.call_recording_file_id)&&
    clean(manual.revision_request_id)===revision&&manual.channel_id===parent.channel_id&&
    manual.thread_ts===parent.ts&&validTs(manual.attachment_ts);
}
const revisionFor=async(env,row)=>{
  const marker=(await getDelivery(env,row,'ATL_RECORDING_REVISION')).record;
  if(!marker?.request_id)return '';
  if(!/^[0-9a-f]{32}$/.test(marker.request_id)||clean(marker.source_file_id)!==clean(row.call_recording_file_id))throw Error('Recording revision inconsistent');
  return marker.request_id;
};

export async function recoverApprovedOpsQbo(env,responseId,{now=Date.now()}={}){
  if(!qboReviewEnabled(env)||!isQboIntakeRid(responseId))return {status:'not-eligible'};
  const row=await getQboIntake(env,responseId);
  if(!row||row.qbo_type!=='Meeting'||row.approval_status!=='APPROVED'||
      !qboIntakeOriginAllowed(env,row.source_channel_id))return {status:'not-eligible'};
  const event=await getQboDecisionEvent(env,row);
  if(event?.audit?.decision!=='APPROVED'||!Number.isInteger(Number(event.audit.rating))||Number(event.audit.rating)<1||Number(event.audit.rating)>5)return retry('decision-evidence-unavailable');
  const destination=qboNotificationTarget(env,'ops');
  let parent=(await getDelivery(env,row,'OPS_HANDOFF')).record;
  if(!parent||parent.status!=='SENT'||!validTs(parent.ts)){
    if(activeClaim(parent,now))return retry('active-handoff-lease',310);
    if(definiteFailed(parent)){
      const result=await postApprovedOps(env,row,event.audit,{queueRecording:false});
      if(!result.ok)return retry('handoff-receipt-unconfirmed');
    }else{
      if(parent.status==='NEEDS_REVIEW')return retry('handoff-needs-review');
      const target=parent.destination||parent.channel_id||destination;
      if(!authorizedDestination(env,target))return retry('handoff-destination-unverified');
      let message;
      try{message=await findExistingOpsCard(env,row,parent,target)}catch(error){return retry('slack-history-unavailable',error.retryAfterSeconds)}
      if(!message)return retry('handoff-not-uniquely-verified');
      const saved=await reconcileDelivery(env,row,'OPS_HANDOFF',parent,{...parent,status:'SENT',
        at:iso(now),channel_id:target,ts:message.ts,reconciled_at:iso(now),evidence:'VERIFIED_CHUCK_MESSAGE'});
      if(!saved.ok)return retry('handoff-receipt-changed');
    }
    parent=(await getDelivery(env,row,'OPS_HANDOFF')).record;
  }
  if(parent?.status!=='SENT'||!validTs(parent.ts)||!authorizedDestination(env,parent.channel_id))
    return retry('handoff-unconfirmed');
  const revision=await revisionFor(env,row),suffix=revision?'_'+revision:'';
  const manual=(await getDelivery(env,row,'OPS_MANUAL_RECORDING')).record;
  if(manualRecordingMatches(manual,row,parent,revision))return {status:'manual-attached',file_id:manual.file_id};
  const fileKey='OPS_RECORDING_FILE'+suffix,receipt=(await getDelivery(env,row,fileKey)).record;
  if(row.call_recording_file_id||receipt?.status==='SENT'){
    if(receipt?.status==='SENT'){
      if(validFile(receipt.file_id)&&receipt.channel_id===parent.channel_id&&
        (!receipt.thread_ts||receipt.thread_ts===parent.ts)&&
        (!row.call_recording_file_id||!receipt.source_file_id||receipt.source_file_id===row.call_recording_file_id))
        return {status:'delivered',file_id:receipt.file_id,already:true};
      return retry('recording-receipt-inconsistent');
    }
    if(activeClaim(receipt,now))return retry('active-recording-lease',310);
    if(receipt?.upload_file_id&&receipt.kind==='file'){
      if(receipt.source_file_id!==row.call_recording_file_id)return retry('recording-source-changed');
      let data;
      try{data=await slackRead(env,'files.info',{file:receipt.upload_file_id})}catch(error){return retry('file-verification-unavailable',error.retryAfterSeconds)}
      const ts=verifiedFileShare(data.file,receipt,parent.channel_id,parent.ts);
      if(!ts)return retry('file-share-not-verified');
      const saved=await reconcileDelivery(env,row,fileKey,receipt,{...receipt,status:'SENT',at:iso(now),
        file_id:receipt.upload_file_id,channel_id:parent.channel_id,thread_ts:parent.ts,ts,
        reconciled_at:iso(now),evidence:'VERIFIED_SLACK_FILE_SHARE'});
      return saved.ok?{status:'delivered',file_id:receipt.upload_file_id,reconciled:true}:retry('recording-receipt-changed');
    }
    const restart=receipt?.kind==='file'&&receipt.status==='CLAIMED'&&!receipt.upload_file_id;
    if(receipt&&!definiteFailed(receipt)&&!restart)return retry('legacy-recording-share-unverified');
  }
  // A source file is not considered delivered merely because a URL fallback
  // succeeded. The existing distribution routine enforces the current revision.
  return distributeApprovedOpsRecording(env,responseId);
}

// The cron owns a separate durable dispatch receipt. It can repair a missed
// Queue submission or Worker termination, and does not keep resending healthy
// QBOs. Revision changes reopen an earlier review/complete state.
export const OPS_RECOVERY_SQL=
 "WITH candidates AS (SELECT id,workflow_submission_id,workflow_delivery_json delivery,"+
 "CASE WHEN trim(coalesce(call_recording_file_id,''))<>'' THEN trim(call_recording_file_id) "+
 "WHEN length(trim(call_recording)) BETWEEN 7 AND 128 AND trim(call_recording) GLOB 'F[A-Z0-9]*' AND substr(trim(call_recording),2) NOT GLOB '*[^A-Z0-9]*' THEN trim(call_recording) ELSE '' END source_file,trim(coalesce(call_recording,'')) recording,"+
 "coalesce(json_extract(workflow_delivery_json,'$.ATL_RECORDING_REVISION.request_id'),'') revision "+
 "FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK' AND record_type='Meeting' "+
 "AND qbo='Meeting' AND approved='Yes' AND workflow_submission_id IS NOT NULL "+
 "AND trim(coalesce(workflow_source_channel_id,''))<>'' AND coalesce(workflow_source_channel_id,'')<>? "+
 "AND lower(trim(coalesce(account,'')))<>'test manufacturing' "+
 "AND json_extract(workflow_last_decision_json,'$.decision')='APPROVED'), "+
 "current AS (SELECT *,CASE WHEN length(revision)=32 THEN '_'||revision ELSE '' END suffix,"+
 "source_file||':'||revision fingerprint FROM candidates) "+
 "SELECT id,workflow_submission_id,delivery,fingerprint FROM current WHERE ("+
 "coalesce(json_extract(delivery,'$.OPS_HANDOFF.status'),'')<>'SENT' OR "+
 "coalesce(json_extract(delivery,'$.OPS_HANDOFF.ts'),'')='' OR ("+
 "source_file<>'' AND (coalesce(json_extract(delivery,'$.\"OPS_RECORDING_FILE'||suffix||'\".status'),'')<>'SENT' "+
 "OR coalesce(json_extract(delivery,'$.\"OPS_RECORDING_FILE'||suffix||'\".file_id'),'')='') "+
 "AND NOT (coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.status'),'')='MANUAL_ATTACHED' "+
 "AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.file_id'),'')<>'' AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.attachment_ts'),'')<>'' AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.expected_source_file_id'),'')=source_file "+
 "AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.revision_request_id'),'')=revision "+
 "AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.thread_ts'),'')=coalesce(json_extract(delivery,'$.OPS_HANDOFF.ts'),'') "+
 "AND coalesce(json_extract(delivery,'$.OPS_MANUAL_RECORDING.channel_id'),'')=coalesce(json_extract(delivery,'$.OPS_HANDOFF.channel_id'),''))) OR "+
 "(source_file='' AND (recording LIKE 'https://%' OR recording LIKE 'http://%') AND coalesce(json_extract(delivery,'$.\"OPS_RECORDING_FILE'||suffix||'\".status'),'')<>'SENT' AND coalesce(json_extract(delivery,'$.\"OPS_RECORDING_REF'||suffix||'\".status'),'')<>'SENT')) "+
 "AND (coalesce(json_extract(delivery,'$.OPS_RECONCILIATION.fingerprint'),'')<>fingerprint OR "+
 "(coalesce(json_extract(delivery,'$.OPS_RECONCILIATION.status'),'')<>'NEEDS_REVIEW' "+
 "AND coalesce(json_extract(delivery,'$.OPS_RECONCILIATION.next_attempt_at'),'')<=?)) "+
 "ORDER BY id LIMIT ?";
export async function enqueueOpsRecovery(env,{now=Date.now(),limit=8}={}){
  if(!qboReviewEnabled(env)||env.CHUCK_QBO_STRICT_TWO_TABLES_ENABLED!=='true'||!env.CHUCK_REQUEST_PIPELINE?.send)
    return {status:'disabled'};
  const db=getMappingDb(env),selected=await db.prepare(OPS_RECOVERY_SQL).bind(clean(env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID),iso(now),Math.max(1,Math.min(12,Math.trunc(limit)||8))).all();
  let queued=0,failed=0;
  for(const raw of selected.results||[]){
    const row={response_id:String(raw.id),submission_id:raw.workflow_submission_id},prior=json(raw.delivery)[key]||null;
    const dispatchId=crypto.randomUUID(),same=prior?.fingerprint===raw.fingerprint;
    const next={status:'QUEUED',fingerprint:raw.fingerprint,dispatch_id:dispatchId,
      attempt:(same?Number(prior?.attempt||0):0)+1,at:iso(now),next_attempt_at:iso(now+15*60000)};
    if(!(await reconcileDelivery(env,row,key,prior,next)).ok)continue;
    try{
      await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'QBO_OPS_RECONCILE',
        requestId:'qbo-ops-reconcile:'+dispatchId,responseId:row.response_id,dispatchId});
      queued++;
    }catch{
      failed++;
      await reconcileDelivery(env,row,key,next,{...next,status:'RETRY_PENDING',at:iso(now),next_attempt_at:iso(now+60000),reason:'queue-send-unconfirmed'});
    }
  }
  return {status:'checked',queued,failed};
}
async function alertOwner(env,row,reason){
  // Exactly one terminal transition may alert. Existing approved owner only;
  // never route an escalation to a caller-supplied address or disclose audio.
  if(!isChuckSuperAdmin(env,CHUCK_SUPERADMIN_SLACK_MEMBER_ID))return;
  const dest=await openSlackDM(env.SLACK_BOT_TOKEN,CHUCK_SUPERADMIN_SLACK_MEMBER_ID);
  await postSlackMessage(env.SLACK_BOT_TOKEN,dest,
    'CHUCK delivery needs review — QBO '+row.response_id+'. Reason: '+safeReason(reason)+
    '. The approved record is unchanged; no duplicate handoff or audio was sent automatically.');
}
export async function processOpsRecovery(env,responseId,dispatchId,{now=Date.now(),recover=recoverApprovedOpsQbo,alert=alertOwner}={}){
  if(!isQboIntakeRid(responseId)||!/^[0-9a-f-]{36}$/i.test(clean(dispatchId)))return {status:'invalid-job'};
  const row=await getQboIntake(env,responseId);
  if(!row||row.approval_status!=='APPROVED'||row.qbo_type!=='Meeting')return {status:'not-eligible'};
  const prior=(await getDelivery(env,row,key)).record;
  if(prior?.status!=='QUEUED'||prior.dispatch_id!==dispatchId)return {status:'stale-dispatch'};
  const running={...prior,status:'RUNNING',at:iso(now),next_attempt_at:iso(now+15*60000)};
  if(!(await reconcileDelivery(env,row,key,prior,running)).ok)return {status:'claimed-by-other-worker'};
  let result;
  try{result=await recover(env,responseId,{now})}catch{result=retry('recovery-exception')}
  const finished=Date.now(),complete=['delivered','manual-attached','not-eligible'].includes(result?.status);
  const exhausted=!complete&&running.attempt>=6;
  const delay=Math.max(300,Math.min(86400,Number(result?.retryAfterSeconds)||0),Math.min(7200,300*2**Math.max(0,running.attempt-1)));
  const reason=complete?result.status:safeReason(result?.reason);
  const next={...running,status:complete?(result.status==='manual-attached'?'MANUAL_ATTACHED':'COMPLETE'):exhausted?'NEEDS_REVIEW':'RETRY_PENDING',
    reason,at:iso(finished),next_attempt_at:complete||exhausted?null:iso(finished+delay*1000)};
  const saved=await reconcileDelivery(env,row,key,running,next);
  if(!saved.ok)return {status:'state-changed'};
  if(exhausted){
    console.warn(JSON.stringify({event:'qbo_ops_delivery_needs_review',responseId,reason,attempt:running.attempt}));
    try{await alert(env,row,reason)}catch{console.warn('QBO delivery review alert unavailable',responseId)}
  }
  return {status:next.status,reason};
}
