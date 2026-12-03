// Exact, private pilot recovery. Retry only the NDA that was saved but whose
// ATL card failed with Slack channel_not_found before CHUCK joined the channel.
// Called by the existing 4x/day cron; no new schedules or webhook paths.
import {getQboIntake,getDelivery} from './approvalStore.js';
import {routeQboIntake} from './approvalWorkflow.js';

export const NDA_RECOVERY_RESPONSE_ID='CHQ-b2291f04-d88b-4ca3-be75-146407f2cc4e';
export async function recoverFailedPilotNda(env,{route=routeQboIntake}={}){
  if(String(env?.CHUCK_QBO_REVIEW_ENABLED).toLowerCase()!=='true')
    return {status:'disabled'};
  const row=await getQboIntake(env,NDA_RECOVERY_RESPONSE_ID);
  if(!row||row.qbo_type!=='NDA'||row.approval_status!=='APPROVED'||
     row.sdr_member_id!=='U0AVDCE4CNB'||
     row.atl_member_id!=='U0B0T2WAKDF'||
     row.source_channel_id!==String(env?.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID||''))
    return {status:'not-eligible'};
  const delivery=await getDelivery(env,row,'ATL_CARD');
  if(delivery.record?.status==='SENT')
    return {status:'already-sent'};
  if(!['FAILED','RETRY_PENDING'].includes(delivery.record?.status)||
     delivery.record?.error!=='Slack chat.postMessage failed: channel_not_found')
    return {status:'not-failed-with-expected-error'};
  const result=await route(env,NDA_RECOVERY_RESPONSE_ID);
  return {status:result.ok?'retry-sent':'retry-failed',
    ...(result.ok?{}:{reason:String(result?.results?.[0]?.value?.reason||result?.reason||'unknown').slice(0,120)})};
}
