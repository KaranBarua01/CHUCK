/**
 * SAGI-01 connectivity sampler. It never stores calls or returns raw records.
 * One fixed GET page (two calls max) for each of the 33 configured workspaces.
 * Process sequentially in small batches to keep API rate and Worker time bounded.
 */
import {SAGI_WORKSPACES,loadSagiWorkspaceKeys,loadSagiWorkspaceKeysFromEnv} from './workspaceConfig.js';
import {fetchSagiCallPage,summarizeSagiCallPage} from './callsClient.js';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function safeError(error){
 const code=error instanceof Error?error.message:'';
 if(code==='SAGI_HTTP_429')return {status:'rate_limited',errorCode:code};
 if(/^SAGI_HTTP_(401|403|404|408|500|502|503|504)$/.test(code))
  return {status:'error',errorCode:code};
 if(['SAGI_NETWORK_ERROR','SAGI_BAD_JSON','SAGI_BAD_RESPONSE',
   'SAGI_RESPONSE_TOO_LARGE','SAGI_READ_ERROR'].includes(code))
  return {status:'error',errorCode:code};
 return {status:'error',errorCode:'SAGI_PROBE_FAILED'};
}

/** Validates synchronously, then probes a bounded slice. Never exposes credentials. */
export function probeSagiWorkspaces({secretJson,env,offset=0,batchSize=5,fetchPage=fetchSagiCallPage,pauseMs=250}={}){
 if(!Number.isInteger(offset)||offset<0||offset>=SAGI_WORKSPACES.length)
  throw new Error('SAGI_INVALID_OFFSET');
 if(!Number.isInteger(batchSize)||batchSize<1||batchSize>SAGI_WORKSPACES.length)
  throw new Error('SAGI_INVALID_BATCH_SIZE');
 if(!Number.isInteger(pauseMs)||pauseMs<0||pauseMs>5000)
  throw new Error('SAGI_INVALID_PAUSE');
 if(typeof fetchPage!=='function')throw new Error('SAGI_INVALID_FETCH');
 const keys=env?loadSagiWorkspaceKeysFromEnv(env):loadSagiWorkspaceKeys(secretJson);
 const targets=SAGI_WORKSPACES.slice(offset,offset+batchSize);
 return (async()=>{
  const results=[];
  let rateLimited=false,successful=0;
  for(let i=0;i<targets.length;i++){
   const label=targets[i].label;
   if(i>0&&pauseMs)await wait(pauseMs);
   try{
    const page=await fetchPage({apiKey:keys.get(label),page:1,pageSize:2});
    const safe=summarizeSagiCallPage(page,label);
    if(safe.distinctWorkspaceIdsOnPage>1){
     results.push({workspace:label,status:'error',errorCode:'SAGI_MIXED_WORKSPACES'});
     continue;
    }
    results.push({workspace:label,status:'connected',
     providerTotal:safe.providerTotal,callsOnPage:safe.callsOnPage,
     outboundOnPage:safe.outboundOnPage,inboundOnPage:safe.inboundOnPage,
     unmarkedOnPage:safe.unmarkedOnPage,invalidOnPage:safe.invalidOnPage,
     timeZone:safe.timeZone});
    successful++;
   }catch(err){
    const safe=safeError(err);
    results.push({workspace:label,...safe});
    if(safe.status==='rate_limited'){rateLimited=true;break;}
   }
  }
  const nextOffset=rateLimited?offset+results.length-1:offset+results.length;
  return {success:!rateLimited&&successful===results.length,
   schema:'SAGI_CONNECTION_AUDIT/v1',totalWorkspaces:SAGI_WORKSPACES.length,
   offset,nextOffset,finished:nextOffset===SAGI_WORKSPACES.length,
   tested:results.length,ok:successful,failed:results.length-successful,
   rateLimited,results};
 })();
}
