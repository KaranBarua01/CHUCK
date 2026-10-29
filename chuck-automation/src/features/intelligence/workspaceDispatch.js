import {readBoundedJson} from '../../../../shared/mi09-dispatch-contract/v1/bounded-json.mjs';
const DISPATCH=/^dispatch_[a-f0-9]{40}$/;
const RESULT_STATUSES=new Set(['queued','running','retry_wait','paused','quarantined','completed','outcome_unknown','delivery_unknown','not_found']);
const APPROVED_RESULT_STATUSES=new Set(['queued','running','retry_wait','paused','quarantined','completed','outcome_unknown','not_found']);

export async function relayConnectedRefreshDispatch(dispatchId,env,options={}){
  if(!DISPATCH.test(String(dispatchId||'')))throw Error('INVALID_MI09C_DISPATCH_REFERENCE');
  if(typeof env?.DATA_ENGINE?.fetch!=='function')throw retryable('MI09C_DATA_ENGINE_UNAVAILABLE',60);
  const secret=String(env.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if(secret.length<32)throw retryable('MI09C_DISPATCH_AUTH_UNAVAILABLE',60);
  let response;
  try{
    response=await env.DATA_ENGINE.fetch(new Request('https://chuck-data-engine.internal/v1/internal/mi09/connected-refresh-dispatch',{
      method:'POST',redirect:'error',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},
      body:JSON.stringify({dispatchId,deliveryAttempt:Math.max(1,Number(options.queueAttempt)||1)})
    }));
  }catch{throw retryable('MI09C_DATA_ENGINE_UNAVAILABLE',60);}
  let result;try{result=await readBoundedJson(response,8192);}catch{throw retryable('MI09C_DISPATCH_RESPONSE_INVALID',60);}
  if(!response.ok&&result?.code==='retry')throw retryable('MI09C_DISPATCH_RETRY',result.retryAfterSeconds);
  if(!response.ok)throw retryable('MI09C_DISPATCH_UPSTREAM_UNAVAILABLE',60);
  if(!result||result.ok!==true||result.schema!=='CHUCK_MI09C2_DISPATCH_STATUS/v1'||!RESULT_STATUSES.has(result.status)||result.dispatchId!==dispatchId)throw retryable('MI09C_DISPATCH_RESPONSE_INVALID',60);
  return {status:result.status,dispatchId};
}
export async function relayApprovedWorkDispatch(dispatchId,env,options={}){
  if(!DISPATCH.test(String(dispatchId||'')))throw Error('INVALID_MI09_DISPATCH_REFERENCE');
  if(typeof env?.DATA_ENGINE?.fetch!=='function')throw Error('MI09C_DATA_ENGINE_UNAVAILABLE');
  const secret=String(env.CHUCK_INTEL_BRIDGE_TOKEN||'');
  if(secret.length<32)throw Error('MI09C_DISPATCH_AUTH_UNAVAILABLE');
  let response;
  try{
    response=await env.DATA_ENGINE.fetch(new Request('https://chuck-data-engine.internal/v1/internal/mi09/approved-work-dispatch',{
      method:'POST',redirect:'error',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},
      body:JSON.stringify({dispatchId,deliveryAttempt:Math.max(1,Number(options.queueAttempt)||1)})
    }));
  }catch{throw retryable('MI09C_DATA_ENGINE_UNAVAILABLE',60);}
  let result;try{result=await readBoundedJson(response,8192);}catch{throw retryable('MI09C_DISPATCH_RESPONSE_INVALID',60);}
  if(!response.ok&&result?.code==='retry')throw retryable('MI09C_DISPATCH_RETRY',result.retryAfterSeconds);
  if(!response.ok)throw retryable('MI09C_DISPATCH_UPSTREAM_UNAVAILABLE',60);
  if(!result||result.ok!==true||result.schema!=='CHUCK_MI09_APPROVED_DISPATCH_STATUS/v1'||
    !APPROVED_RESULT_STATUSES.has(result.status)||result.dispatchId!==dispatchId)throw retryable('MI09C_DISPATCH_RESPONSE_INVALID',60);
  return {status:result.status,dispatchId};
}

function retryable(message,retryAfterSeconds){
  const error=Error(message);error.retryAfterSeconds=Math.min(3600,Math.max(1,Math.ceil(Number(retryAfterSeconds)||60)));return error;
}
