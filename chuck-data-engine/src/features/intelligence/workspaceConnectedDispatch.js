/** Signed queue dispatch for one explicitly approved connected-refresh checkpoint. */
import {sha256,canonicalJson} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {requireAssessmentGrant} from './assessmentWorkspace.js';
import {advanceConnectedRefresh,reconcileConnectedRefreshCommand} from './workspaceConnectedRefresh.js';
import {authorizeDispatch,guardDispatchStorage} from './workspaceDispatchAuthorization.js';
import {CONNECTED_SCOPE,readConnectedRefreshPrivate,readConnectedRefreshCommand} from './workspaceConnectedRefreshLedger.js';

const ROOT='workspace/v1/operations/connected-refresh-dispatch/client_private/bremer/';
const REFRESH=/^refresh_[a-f0-9]{40}$/,DISPATCH=/^dispatch_[a-f0-9]{40}$/,KEY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/,ACTOR=/^U_[a-f0-9]{32}$/,HASH=/^[a-f0-9]{64}$/;
const MAX_ATTEMPTS=4,LEASE_MS=10*60_000,TERMINAL=new Set(['completed','paused','quarantined']);
const META_KEYS=['actorId','refreshId','expectedRevision','idempotencyKey','policyHash','policyRevision','expiresAt'];
const STATE_KEYS=['status','attempts','retryAt','leaseUntil','lastErrorCode','resultRevision','resultPhase'];
const HEAD_KEYS=['schema','dispatchId','meta','state','revision','revisionHash','createdAt','updatedAt'];
const EVENT_KEYS=['schema','dispatchId','meta','state','revision','previousHash','recordedAt','revisionHash'];

export async function queueConnectedRefreshAdvance(env,actor,input={},options={}){
 enabled(env);const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review');requireAssessmentGrant(actor,CONNECTED_SCOPE,'assessment.run');
 if(!plain(input)||!exact(input,['refreshId','expectedRevision','idempotencyKey'])||!REFRESH.test(String(input.refreshId))||!integer(input.expectedRevision,1,40)||!KEY.test(String(input.idempotencyKey)))throw Error('INVALID_MI09C_DISPATCH');
 const identity={actorId,refreshId:input.refreshId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey},dispatchId='dispatch_'+(await sha256(['mi09c3-dispatch',actorId,input.idempotencyKey])).slice(0,40),bucket=archive(env);
 const approval=await authorizeDispatch(env,actorId,'dispatch.approve',{now:options.now});
 let saved=await repairTicket(env,dispatchId,options);
 if(saved){if(Object.keys(identity).some(k=>saved.head.meta[k]!==identity[k]))throw Error('IDEMPOTENCY_CONFLICT');await authorizeDispatch(env,actorId,'dispatch.approve',{now:options.now,pin:saved.head.meta});if(saved.head.state.status==='queued')await sendDispatch(env,dispatchId);return projectTicket(saved.head);}
 const refresh=await readConnectedRefreshPrivate(env,actor,{refreshId:input.refreshId});
 if(!refresh||refresh.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 if(refresh.state.phase==='completed'||refresh.state.phase==='case_batch_ready'&&refresh.state.affectedCases.length>0)throw Error('MI09C_DISPATCH_NOT_ADVANCEABLE');
 const meta={...identity,policyHash:approval.policyHash,policyRevision:approval.policyRevision,expiresAt:approval.expiresAt};
 await reserveRefreshDispatch(env,bucket,meta,dispatchId,options.now);
 saved=await repairTicket(env,dispatchId,options);
 if(!saved){
  const initial={status:'queued',attempts:0,retryAt:null,leaseUntil:null,lastErrorCode:null,resultRevision:null,resultPhase:null};
  saved=await writeTicket(env,{dispatchId,meta,state:initial,previous:null,now:options.now});
 }
 if(Object.keys(identity).some(key=>saved.head.meta[key]!==identity[key])||saved.head.meta.policyHash!==approval.policyHash)throw Error('MI09C_DISPATCH_CONFLICT');
 if(saved.head.state.status==='queued')await sendDispatch(env,dispatchId);
 return projectTicket(saved.head);
}

export async function executeConnectedRefreshDispatch(env,input={},options={}){
 if(!plain(input)||!exact(input,['dispatchId','deliveryAttempt'])||!DISPATCH.test(String(input.dispatchId))||!integer(input.deliveryAttempt,1,7))throw Error('INVALID_MI09C_DISPATCH_DELIVERY');
 const bucket=archive(env);let loaded=await repairTicket(env,input.dispatchId,options);if(!loaded)return {ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status:'not_found',dispatchId:input.dispatchId};
 let head=loaded.head;
 if(TERMINAL.has(head.state.status))return projectTicket(head);
 // A durable running claim is ambiguous, regardless of elapsed time. Never steal it.
 if(head.state.status==='running')return projectTicket(head);
 if(!enabledForExecution(env)){
  if(head.state.status==='running')return retryResult(head,60);
  return projectTicket((await updateTicket(env,loaded,{...head.state,status:'paused',retryAt:null,leaseUntil:null,lastErrorCode:'dispatch_disabled'},options.now)).head);
 }
 const now=instant(options.now??new Date());
 let approval;try{approval=await authorizeDispatch(env,head.meta.actorId,'dispatch.execute',{now,pin:head.meta});}catch{return projectTicket((await updateTicket(env,loaded,{...head.state,status:'quarantined',retryAt:null,leaseUntil:null,lastErrorCode:'rights_revoked'},now)).head);}
 if(head.state.status==='running'&&Date.parse(head.state.leaseUntil)>now.getTime())return retryResult(head,Math.ceil((Date.parse(head.state.leaseUntil)-now.getTime())/1000));
 if(head.state.status==='retry_wait'&&head.state.retryAt&&Date.parse(head.state.retryAt)>now.getTime())return retryResult(head,Math.ceil((Date.parse(head.state.retryAt)-now.getTime())/1000));
 if(head.state.attempts>=MAX_ATTEMPTS)return projectTicket((await updateTicket(env,loaded,{...head.state,status:'quarantined',retryAt:null,leaseUntil:null,lastErrorCode:'retry_exhausted'},now)).head);
 const attempts=head.state.attempts+1,claim={...head.state,status:'running',attempts,retryAt:null,leaseUntil:new Date(now.getTime()+LEASE_MS).toISOString()};
 loaded=await updateTicket(env,loaded,claim,now);head=loaded.head;
 const actor=approval.actor,assertAuthorized=()=>authorizeDispatch(env,head.meta.actorId,'dispatch.execute',{now:options.now,pin:head.meta});
 try{
  const result=await (options.advance??advanceConnectedRefresh)(guardDispatchStorage(env,assertAuthorized),actor,{refreshId:head.meta.refreshId,expectedRevision:head.meta.expectedRevision,idempotencyKey:head.meta.idempotencyKey},{now,assertAuthorized});
  await assertAuthorized();
  const status=await readConnectedRefreshPrivate(env,actor,{refreshId:head.meta.refreshId});
  if(!status||!['current','replayed'].includes(result?.status)||result.revision!==head.meta.expectedRevision+1||status.revision<result.revision)throw Error('MI09C_DISPATCH_RESULT_UNVERIFIED');
  const done={...head.state,status:'completed',retryAt:null,leaseUntil:null,lastErrorCode:null,resultRevision:result.revision??status.revision,resultPhase:result.phase??status.state.phase};
  return projectTicket((await updateTicket(env,loaded,done,now)).head);
 }catch(error){
  const receipt=await readConnectedRefreshCommand(env,actor,{refreshId:head.meta.refreshId,idempotencyKey:head.meta.idempotencyKey});
  if(receipt&&receipt.revision!==head.meta.expectedRevision+1)error=Error('INVALID_MI09C_DISPATCH_RECEIPT');
  else if(receipt){
   await assertAuthorized();
   const done={...head.state,status:'completed',retryAt:null,leaseUntil:null,lastErrorCode:null,resultRevision:receipt.revision,resultPhase:receipt.phase};
   return projectTicket((await updateTicket(env,loaded,done,now)).head);
  }
  const failure=classifyFailure(error),nextState=failure.transient&&attempts<MAX_ATTEMPTS
   ?retryState(head.state,attempts,input.dispatchId,now,error)
   :{...head.state,status:'quarantined',retryAt:null,leaseUntil:null,lastErrorCode:failure.transient?'retry_exhausted':failure.code};
  const updated=(await updateTicket(env,loaded,nextState,now)).head;
  if(updated.state.status==='retry_wait'){
   const delay=Math.max(1,Math.ceil((Date.parse(updated.state.retryAt)-now.getTime())/1000)),retry=Error('MI09C_DISPATCH_RETRY');retry.retryAfterSeconds=delay;throw retry;
  }
  return projectTicket(updated);
 }
}

export async function readConnectedRefreshDispatchStatus(env,actor,input={}){
 if(!plain(input)||!exact(input,['refreshId'])||!REFRESH.test(String(input.refreshId)))throw Error('INVALID_MI09C_DISPATCH_READ');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review'),index=await readIndex(env,input.refreshId);if(!index)return null;
 const ticket=await loadTicket(env,index.dispatchId); if(!ticket)return {ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status:'outcome_unknown',dispatchId:index.dispatchId,refreshId:input.refreshId,expectedRevision:null,attempts:0,maxAttempts:MAX_ATTEMPTS,retryAt:null,lastErrorCode:'dispatch_record_missing',resultRevision:null,resultPhase:null,createdAt:null,updatedAt:null};
 if(ticket.head.meta.actorId!==actorId)throw Error('MI09C_REFRESH_ACTOR_MISMATCH');
 return projectTicket(ticket.head);
}

export async function pauseConnectedRefreshDispatch(env,actor,input={},options={}){
 return mutateDispatch(env,actor,input,['dispatchId','reasonCode'],async(head)=>{
  if(!['operator_request','safety_review','source_review'].includes(input.reasonCode))throw Error('INVALID_MI09C_DISPATCH');
  if(!['queued','retry_wait'].includes(head.state.status))throw Error('MI09C_DISPATCH_NOT_PAUSABLE');
  return {...head.state,status:'paused',retryAt:null,leaseUntil:null,lastErrorCode:input.reasonCode};
 },{...options,operation:'pause'});
}

export async function resumeConnectedRefreshDispatch(env,actor,input={},options={}){
 const result=await mutateDispatch(env,actor,input,['dispatchId'],async(head)=>{
  if(head.state.status!=='paused')throw Error('MI09C_DISPATCH_NOT_PAUSED');
  if(head.state.attempts>=MAX_ATTEMPTS)throw Error('MI09C_DISPATCH_QUARANTINED');
  return {...head.state,status:'queued',retryAt:null,leaseUntil:null,lastErrorCode:null};
 },{...options,operation:'resume'});
 if(result.status==='queued')await sendDispatch(env,result.dispatchId);
 return result;
}

export async function reconcileConnectedRefreshDispatch(env,actor,input={},options={}){
 const result=await mutateDispatch(env,actor,input,['dispatchId'],async(head)=>{
  let receipt=await readConnectedRefreshCommand(env,actor,{refreshId:head.meta.refreshId,idempotencyKey:head.meta.idempotencyKey});
  if(!receipt){try{receipt=await reconcileConnectedRefreshCommand(env,actor,{refreshId:head.meta.refreshId,expectedRevision:head.meta.expectedRevision,idempotencyKey:head.meta.idempotencyKey},{...options,assertAuthorized:()=>authorizeDispatch(env,actor.userId,'dispatch.execute',{now:options.now,pin:head.meta})});}catch(error){if(!/DURABLE_COMMAND_UNAVAILABLE/.test(String(error?.message)))throw error;}}
  if(receipt){if(receipt.revision!==head.meta.expectedRevision+1)throw Error('INVALID_MI09C_DISPATCH_RECEIPT');return {...head.state,status:'completed',retryAt:null,leaseUntil:null,lastErrorCode:null,resultRevision:receipt.revision,resultPhase:receipt.phase};}
  if(head.state.status==='running')return {...head.state,lastErrorCode:'operator_required'};
  if(['queued','retry_wait'].includes(head.state.status)&&head.state.attempts<MAX_ATTEMPTS)return {...head.state,status:'queued',retryAt:null,leaseUntil:null,lastErrorCode:null};
  return structuredClone(head.state);
 },{...options,operation:'reconcile'});
 if(result.status==='queued')await sendDispatch(env,result.dispatchId);return result;
}

export async function dispatchDueConnectedRefreshes(env,options={}){
 if(env?.MI_SCHEDULED_DISPATCH_ENABLED!=='true'||!enabledForExecution(env))return {dispatched:0,reason:'scheduled_dispatch_disabled'};
 const bucket=archive(env);if(typeof bucket.list!=='function')throw Error('MI09C_DISPATCH_STORAGE_UNAVAILABLE');
 const cursorPath=ROOT+'scan-cursor.json',savedCursor=await readSigned(env,cursorPath);let cursor=savedCursor?.cursor,candidates=0;
 for(let pageNo=0;pageNo<100;pageNo++){
 // One object per page preserves the exact cursor when the four-head budget ends.
 const page=await bucket.list({prefix:ROOT+'items/',limit:1,...(cursor?{cursor}:{})});
 for(const item of page.objects??[]){
  if(!item.key.endsWith('/head.json'))continue;
  const id=item.key.slice((ROOT+'items/').length).split('/')[0];if(!DISPATCH.test(id))continue;
  const loaded=await repairTicket(env,id,options);if(!loaded)continue;candidates++;
  const {state}=loaded.head,now=instant(options.now??new Date());
  if(['queued','retry_wait'].includes(state.status)&&state.attempts<MAX_ATTEMPTS&&(!state.retryAt||Date.parse(state.retryAt)<=now.getTime())){
   let allowed=false;try{await authorizeDispatch(env,loaded.head.meta.actorId,'dispatch.execute',{now,pin:loaded.head.meta});allowed=true;}catch{}
   if(allowed){await sendDispatch(env,id);await writeSignedCursor(env,cursorPath,page.truncated?page.cursor:null);return {dispatched:1,dispatchId:id};}
  }
  if(candidates>=4)break;
 }
 cursor=page.truncated?page.cursor:null;if(!cursor||candidates>=4)break;
 }
 await writeSignedCursor(env,cursorPath,cursor??null);return {dispatched:0,reason:cursor?'scan_continues':'no_due_dispatch'};
}

async function writeSignedCursor(env,path,cursor){const bucket=archive(env),old=await readObject(bucket,path),body={cursor};if(old)await readSigned(env,path);const result=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:'*'}});if(!result)throw Error('MI09C_DISPATCH_STALE');}

export async function pauseConnectedRefreshDispatchById(env,actor,input={},options={}){
 return pauseConnectedRefreshDispatch(env,actor,input,options);
}

async function mutateDispatch(env,actor,input,keys,mutate,options){
 if(!plain(input)||!exact(input,[...keys,'expectedRevision','idempotencyKey'])||!DISPATCH.test(String(input.dispatchId))||!integer(input.expectedRevision,1,99)||!KEY.test(String(input.idempotencyKey)))throw Error('INVALID_MI09C_DISPATCH');
 const actorId=requireGrant(actor,CONNECTED_SCOPE,'source.review');await authorizeDispatch(env,actorId,'dispatch.control',{now:options.now});const loaded=await repairTicket(env,input.dispatchId,options);if(!loaded)throw Error('MI09C_DISPATCH_NOT_FOUND');
 if(loaded.head.meta.actorId!==actorId)throw Error('MI09C_REFRESH_ACTOR_MISMATCH');
 const path=ROOT+'controls/'+input.dispatchId+'/'+await sha256(actorId+':'+input.idempotencyKey)+'.json',requestHash=await sha256({operation:options.operation,input}),pending=await readSigned(env,path);
 if(pending&&pending.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
 if(pending&&loaded.head.revision>input.expectedRevision){const event=(await readObject(archive(env),historyPath(input.dispatchId,input.expectedRevision+1)))?.value;if(event?.recordedAt===pending.recordedAt&&canonicalJson(event.state)===canonicalJson(pending.state))return projectTicket(loaded.head);throw Error('STALE_REVISION');}
 if(loaded.head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 const state=pending?.state??await mutate(loaded.head),record=pending??{requestHash,state,recordedAt:iso(options.now)};
 await storeSignedOnce(env,path,record);return projectTicket((await updateTicket(env,loaded,state,record.recordedAt)).head);
}

function retryState(previous,attempts,dispatchId,now,error){
 const ranges=[[60,120],[300,600],[1800,3600]],range=ranges[Math.min(attempts-1,ranges.length-1)],jitter=parseInt(dispatchId.slice(-6),16)%(range[1]-range[0]+1),requested=Number(error?.retryAfterSeconds)||0,delay=Math.max(range[0]+jitter,Math.min(3600,requested));
 return {...previous,status:'retry_wait',attempts,retryAt:new Date(now.getTime()+delay*1000).toISOString(),leaseUntil:null,lastErrorCode:'transient_failure'};
}

function classifyFailure(error){
 if(error?.mi09NeedsReconcile)return {transient:false,code:'operator_required'};
 const message=String(error?.message??''),transient=error?.name==='TypeError'||/(R2|BUCKET|PRIVATE_ENGINE_HTTP|PRIVATE_ENGINE_MISSING|ACTIVE_LEASE|TIMEOUT|TEMPORARY|UNAVAILABLE|INJECTED)/i.test(message);
 if(transient)return {transient:true,code:'transient_failure'};
 if(/RIGHTS|REVOK|DENIED|SOURCE_NOT_AUTHORIZED/i.test(message))return {transient:false,code:'rights_revoked'};
 if(/STALE|SOURCE_CHANGED|BATCH_NOT_COMPLETED/i.test(message))return {transient:false,code:'source_stale'};
 if(/INVALID|CONTRACT|PUBLICATION_INVALID|INTEGRITY/i.test(message))return {transient:false,code:'invalid_work'};
 return {transient:false,code:'operator_required'};
}

async function reserveRefreshDispatch(env,bucket,meta,dispatchId,now){
 const path=indexPath(meta.refreshId);
 for(let attempt=0;attempt<4;attempt++){
  const previous=await readObject(bucket,path);
  if(previous){
   await verifyIndex(env,previous.value,meta.refreshId);
   if(previous.value.dispatchId===dispatchId)return;
   const prior=await loadTicket(env,previous.value.dispatchId);
   if(!prior||prior.head.state.status!=='completed')throw Error('MI09C_DISPATCH_IN_PROGRESS');
  }
  const body={schema:'CHUCK_MI09C2_DISPATCH_INDEX/v1',refreshId:meta.refreshId,dispatchId,updatedAt:iso(now)};
  const saved=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if(saved)return;
 }
 throw Error('MI09C_DISPATCH_IN_PROGRESS');
}

async function readIndex(env,refreshId){
 const saved=await readObject(archive(env),indexPath(refreshId));if(!saved)return null;
 await verifyIndex(env,saved.value,refreshId);return saved.value;
}

async function verifyIndex(env,value,refreshId){
 const {signature,...body}=value??{};
 if(!plain(body)||!exact(body,['schema','refreshId','dispatchId','updatedAt'])||body.schema!=='CHUCK_MI09C2_DISPATCH_INDEX/v1'||body.refreshId!==refreshId||!DISPATCH.test(body.dispatchId)||!validIso(body.updatedAt)||!HASH.test(signature)||!constantEqual(signature,await sign(env,body)))integrity();
}

async function loadTicket(env,id){
 const bucket=archive(env),saved=await readObject(bucket,headPath(id));if(!saved)return null;
 const {signature,...head}=saved.value??{};
 if(!plain(head)||!exact(head,HEAD_KEYS)||head.schema!=='CHUCK_MI09C2_DISPATCH_HEAD/v1'||head.dispatchId!==id||!validMeta(head.meta)||!validState(head.state)||!integer(head.revision,1,100)||!HASH.test(head.revisionHash)||!validIso(head.createdAt)||!validIso(head.updatedAt)||!HASH.test(signature)||!constantEqual(signature,await sign(env,head)))integrity();
 let previousHash=null,previousState=null;
 for(let revision=1;revision<=head.revision;revision++){
  const eventObject=await readObject(bucket,historyPath(id,revision)),event=eventObject?.value;
  if(!plain(event)||!exact(event,EVENT_KEYS)||event.schema!=='CHUCK_MI09C2_DISPATCH_EVENT/v1'||event.dispatchId!==id||canonicalJson(event.meta)!==canonicalJson(head.meta)||event.revision!==revision||event.previousHash!==previousHash||!validState(event.state)||!validIso(event.recordedAt))integrity();
  const {revisionHash,...eventBody}=event;if(!HASH.test(revisionHash)||await sha256(eventBody)!==revisionHash)integrity();
  previousHash=revisionHash;previousState=event.state;
 }
 if(previousHash!==head.revisionHash||canonicalJson(previousState)!==canonicalJson(head.state))integrity();
 return {head,etag:saved.etag};
}

async function writeTicket(env,{dispatchId,meta,state,previous,now}){
 const bucket=archive(env),revision=(previous?.head.revision??0)+1;if(revision>100)throw Error('MI09C_DISPATCH_CAPACITY');
 const preparationPath=ROOT+'prepared/'+dispatchId+'/'+revision+'.json',pending=await readSigned(env,preparationPath);
 if(pending&&(canonicalJson(pending.head.state)!==canonicalJson(state)||canonicalJson(pending.head.meta)!==canonicalJson(meta)||pending.event.previousHash!==(previous?.head.revisionHash??null)))throw Error('MI09C_DISPATCH_STALE');
 const recordedAt=pending?.head.updatedAt??iso(now),event={schema:'CHUCK_MI09C2_DISPATCH_EVENT/v1',dispatchId,meta,state,revision,previousHash:previous?.head.revisionHash??null,recordedAt},revisionHash=await sha256(event),head={schema:'CHUCK_MI09C2_DISPATCH_HEAD/v1',dispatchId,meta,state,revision,revisionHash,createdAt:previous?.head.createdAt??recordedAt,updatedAt:recordedAt};
 await storeSignedOnce(env,preparationPath,{head,event});
 await storeOnce(bucket,historyPath(dispatchId,revision),{...event,revisionHash},'MI09C_DISPATCH_HISTORY_CONFLICT');
 const saved=await bucket.put(headPath(dispatchId),canonicalJson({...head,signature:await sign(env,head)}),{onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(saved)return {head,etag:saved.etag};
 throw Error('MI09C_DISPATCH_STALE');
}

async function repairTicket(env,id,options={}){
 const old=await loadTicket(env,id),revision=(old?.head.revision??0)+1,pending=await readSigned(env,ROOT+'prepared/'+id+'/'+revision+'.json');if(!pending)return old;
 if(!exact(pending,['head','event'])||pending.head.dispatchId!==id||pending.head.revision!==revision||pending.event.previousHash!==(old?.head.revisionHash??null)||!validMeta(pending.head.meta)||!validState(pending.head.state)||await sha256(pending.event)!==pending.head.revisionHash)integrity();
 await authorizeDispatch(env,pending.head.meta.actorId,'dispatch.execute',{now:options.now,pin:pending.head.meta});
 await writeTicket(env,{dispatchId:id,meta:pending.head.meta,state:pending.head.state,previous:old,now:pending.head.updatedAt});return loadTicket(env,id);
}
async function readSigned(env,path){const saved=await readObject(archive(env),path);if(!saved)return null;const {signature,...body}=saved.value;if(!constantEqual(signature,await sign(env,body)))integrity();return body;}
async function storeSignedOnce(env,path,body){await storeOnce(archive(env),path,{...body,signature:await sign(env,body)},'MI09C_DISPATCH_HISTORY_CONFLICT');}

async function updateTicket(env,previous,state,now){
 if(!validState(state))throw Error('INVALID_MI09C_DISPATCH_STATE');
 return writeTicket(env,{dispatchId:previous.head.dispatchId,meta:previous.head.meta,state,previous,now});
}

function projectTicket(head){
 const {state,meta}=head,status=state.status==='running'?'outcome_unknown':state.status;
 return {ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status,dispatchId:head.dispatchId,refreshId:meta.refreshId,expectedRevision:meta.expectedRevision,revision:head.revision,revisionHash:head.revisionHash,attempts:state.attempts,maxAttempts:MAX_ATTEMPTS,retryAt:state.retryAt,lastErrorCode:state.lastErrorCode,resultRevision:state.resultRevision,resultPhase:state.resultPhase,createdAt:head.createdAt,updatedAt:head.updatedAt};
}

function retryResult(head,seconds){return {ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status:'retry_wait',dispatchId:head.dispatchId,refreshId:head.meta.refreshId,expectedRevision:head.meta.expectedRevision,attempts:head.state.attempts,maxAttempts:MAX_ATTEMPTS,retryAt:head.state.retryAt??new Date(Date.now()+Math.max(1,seconds)*1000).toISOString(),lastErrorCode:head.state.lastErrorCode,resultRevision:null,resultPhase:null,createdAt:head.createdAt,updatedAt:head.updatedAt,retryable:true,retryAfterSeconds:Math.max(1,seconds)};}

function enabled(env){if(env?.MI09C_CONNECTED_ENABLED!=='true'||env?.MI09C_QUEUE_DISPATCH_ENABLED!=='true')throw Error('MI09C_DISPATCH_DISABLED');}
function enabledForExecution(env){return env?.MI09C_CONNECTED_ENABLED==='true'&&env?.MI09C_QUEUE_DISPATCH_ENABLED==='true';}
async function sendDispatch(env,dispatchId){
 if(typeof env?.CHUCK_REQUEST_PIPELINE?.send!=='function')throw Error('MI09C_DISPATCH_QUEUE_UNAVAILABLE');
 await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'MI09C_CONNECTED_REFRESH_DISPATCH',requestId:dispatchId,dispatchId});
}
function archive(env){const bucket=env?.CHUCK_CB_ARCHIVE;if(!bucket?.get||!bucket?.put)throw Error('MI09C_DISPATCH_STORAGE_UNAVAILABLE');return bucket;}
async function sign(env,value){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09C_DISPATCH_SIGNING_UNAVAILABLE');const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(canonicalJson(value)))),x=>x.toString(16).padStart(2,'0')).join('');}
async function storeOnce(bucket,path,value,error){const encoded=canonicalJson(value),saved=await bucket.put(path,encoded,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(saved)return;const current=await readObject(bucket,path);if(!current||canonicalJson(current.value)!==encoded)throw Error(error);}
async function readObject(bucket,path){const object=await bucket.get(path);return object?{value:await object.json(),etag:object.etag}:null;}
function validMeta(meta){return plain(meta)&&exact(meta,META_KEYS)&&ACTOR.test(meta.actorId)&&REFRESH.test(meta.refreshId)&&integer(meta.expectedRevision,1,40)&&KEY.test(meta.idempotencyKey)&&HASH.test(meta.policyHash)&&typeof meta.policyRevision==='string'&&validIso(meta.expiresAt);}
function validState(state){return plain(state)&&exact(state,STATE_KEYS)&&['queued','running','retry_wait','paused','quarantined','completed'].includes(state.status)&&integer(state.attempts,0,MAX_ATTEMPTS)&&(state.retryAt===null||validIso(state.retryAt))&&(state.leaseUntil===null||validIso(state.leaseUntil))&&(state.lastErrorCode===null||['dispatch_disabled','operator_request','safety_review','source_review','transient_failure','retry_exhausted','rights_revoked','source_stale','invalid_work','operator_required'].includes(state.lastErrorCode))&&(state.resultRevision===null||integer(state.resultRevision,1,40))&&(state.resultPhase===null||['extraction_committed','graph_intent','graph_committed','invalidation_committed','case_batch_ready','case_batch_running','assessment_committed','publication_committed','completed'].includes(state.resultPhase));}
function retryResultForTicket(head){return projectTicket(head);}
function exact(value,keys){if(!plain(value))return false;const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function plain(value){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}
function iso(value){const date=instant(value);return date.toISOString();}
function instant(value){const date=value instanceof Date?new Date(value.getTime()):new Date(value??Date.now());if(!Number.isFinite(date.getTime()))throw Error('INVALID_MI09C_DISPATCH_TIME');return date;}
function validIso(value){return typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;}
function integrity(){throw Error('MI09C_DISPATCH_INTEGRITY_FAILURE');}
function constantEqual(left,right){if(typeof left!=='string'||typeof right!=='string')return false;let diff=left.length^right.length;for(let i=0;i<Math.max(left.length,right.length);i++)diff|=(left.charCodeAt(i)||0)^(right.charCodeAt(i)||0);return diff===0;}
const headPath=id=>ROOT+'items/'+id+'/head.json',historyPath=(id,revision)=>ROOT+'items/'+id+'/history/'+String(revision).padStart(6,'0')+'.json',indexPath=refreshId=>ROOT+'index/'+refreshId+'.json';
