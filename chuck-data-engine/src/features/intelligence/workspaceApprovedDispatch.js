import {sha256,canonicalJson} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {SCOPE} from './workspaceChangeDiscovery.js';
import {authorizeWorkDispatch,guardStorage} from './workspaceDispatchAuthorization.js';
import {advanceWorkspaceManualRefresh,readWorkspaceManualRefreshStatus} from './workspaceManualRefresh.js';
import {advanceSelectiveBatch,readSelectiveBatchStatus,reconcileSelectiveBatch,readSelectiveBatchAdvanceReceipt} from './workspaceSelectiveBatch.js';
import {APPROVED_DISPATCH_ROOT as ROOT,signApprovedDispatch as sign,approvedDispatchOptions} from './workspaceApprovedReservation.js';
import {readManualExecutionReceipt} from './workspaceManualLedger.js';

const ACTOR=/^U_[a-f0-9]{32}$/,HASH=/^[a-f0-9]{64}$/,JOB=/^job_[a-f0-9]{40}$/,BATCH=/^batch_[a-f0-9]{40}$/;
const DISPATCH=/^dispatch_[a-f0-9]{40}$/,KEY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const MAX_ATTEMPTS=4,TERMINAL=new Set(['completed','paused','quarantined','outcome_unknown']);
const META_KEYS=['actorId','target','targetId','command','policyHash','policyRevision','expiresAt'];
const COMMAND_KEYS=['idempotencyKey','expectedJobRevision','expectedExecutionRevision','expectedBatchRevision','expectedActiveJobRevision'];
const STATE_KEYS=['status','attempts','retryAt','lastErrorCode','targetPhase','targetRevision','targetCursor'];
const HEAD_KEYS=['schema','dispatchId','meta','state','revision','revisionHash','history','createdAt','updatedAt'];
const EVENT_KEYS=['schema','dispatchId','meta','state','revision','previousHash','control','recordedAt','revisionHash'];
const nowIso=value=>instant(value??new Date()).toISOString();
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const exact=(value,keys)=>plain(value)&&Object.keys(value).sort().join('|')===[...keys].sort().join('|');
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const validIso=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const instant=value=>{const parsed=value instanceof Date?new Date(value.getTime()):new Date(value);if(!Number.isFinite(parsed.getTime()))throw Error('INVALID_MI09_TIME');return parsed;};
const identity=(meta)=>({actorId:meta.actorId,target:meta.target,targetId:meta.targetId,command:meta.command});

export async function queueApprovedWorkDispatch(env,actor,input={},options={}){
 enabled(env);
 if(input?.target==='selective_batch'&&env?.MI09C_SELECTIVE_BATCH_ENABLED!=='true')throw Error('MI09_DISPATCH_TARGET_DISABLED');
 const actorId=requireGrant(actor,SCOPE,'source.review');
 if(!plain(input)||!['manual_refresh','selective_batch'].includes(input.target)||!KEY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09_DISPATCH');
 const target=input.target,targetId=target==='manual_refresh'?input.jobId:input.batchId;
 if(target==='manual_refresh'){
  if(!exact(input,['target','jobId','expectedJobRevision','expectedExecutionRevision','idempotencyKey'])||!JOB.test(String(targetId))||
   !integer(input.expectedJobRevision,1,100)||!integer(input.expectedExecutionRevision,1,100))throw Error('INVALID_MI09_DISPATCH');
 }else if(!exact(input,['target','batchId','expectedBatchRevision','expectedActiveJobRevision','idempotencyKey'])||!BATCH.test(String(targetId))||
  !integer(input.expectedBatchRevision,1,100)||!(input.expectedActiveJobRevision===null||integer(input.expectedActiveJobRevision,1,100)))throw Error('INVALID_MI09_DISPATCH');
 const approval=await authorizeWorkDispatch(env,actorId,'dispatch.approve',{now:options.now});
 const command=target==='manual_refresh'
  ?{idempotencyKey:input.idempotencyKey,expectedJobRevision:input.expectedJobRevision,expectedExecutionRevision:input.expectedExecutionRevision,expectedBatchRevision:null,expectedActiveJobRevision:null}
  :{idempotencyKey:input.idempotencyKey,expectedJobRevision:null,expectedExecutionRevision:null,expectedBatchRevision:input.expectedBatchRevision,expectedActiveJobRevision:input.expectedActiveJobRevision};
 const meta={actorId,target,targetId,command,policyHash:approval.policyHash,policyRevision:approval.policyRevision,expiresAt:approval.expiresAt};
 const dispatchId='dispatch_'+(await sha256(['mi09-approved-dispatch/v1',actorId,target,input.idempotencyKey])).slice(0,40);
 let loaded=await repairTicket(env,dispatchId,options);
 if(loaded){
  if(canonicalJson(identity(loaded.head.meta))!==canonicalJson(identity(meta))||canonicalJson(loaded.head.meta.command)!==canonicalJson(command))throw Error('IDEMPOTENCY_CONFLICT');
  await authorizeWorkDispatch(env,actorId,'dispatch.approve',{now:options.now,pin:loaded.head.meta});
  if(loaded.head.state.status==='queued')await sendDispatch(env,dispatchId);
  return project(loaded.head);
 }
 await assertTargetCurrent(env,approval.actor,meta,options);
 const reserved=await reserveTarget(env,meta,dispatchId,options.now);
 if(reserved!==dispatchId)throw Error('MI09_DISPATCH_IN_PROGRESS');
 const initial={status:'queued',attempts:0,retryAt:null,lastErrorCode:null,targetPhase:null,targetRevision:null,targetCursor:null};
 loaded=await repairTicket(env,dispatchId,options);
 if(!loaded)loaded=await writeTicket(env,{dispatchId,meta,state:initial,previous:null,now:options.now});
 await sendDispatch(env,dispatchId);
 return project(loaded.head);
}

export async function executeApprovedWorkDispatch(env,input={},options={}){
 if(!plain(input)||!exact(input,['dispatchId','deliveryAttempt'])||!DISPATCH.test(String(input.dispatchId))||!integer(input.deliveryAttempt,1,1_000_000))throw Error('INVALID_MI09_DISPATCH_DELIVERY');
 let loaded=await repairTicket(env,input.dispatchId,options);if(!loaded)return {ok:true,schema:'CHUCK_MI09_APPROVED_DISPATCH_STATUS/v1',status:'not_found',dispatchId:input.dispatchId};
 let head=loaded.head;if(TERMINAL.has(head.state.status))return project(head);
 if(head.state.status==='running')return {...project(head),status:'outcome_unknown'};
 const now=instant(options.now??new Date());
 if(!enabledForExecution(env)||head.meta.target==='selective_batch'&&env?.MI09C_SELECTIVE_BATCH_ENABLED!=='true'){
  if(head.state.status!=='paused')loaded=await updateTicket(env,loaded,{...head.state,status:'paused',retryAt:null,lastErrorCode:'dispatch_disabled'},now);
  return project(loaded.head);
 }
 let approval;
 try{approval=await authorizeWorkDispatch(env,head.meta.actorId,'dispatch.execute',{now,pin:head.meta});}
 catch{loaded=await updateTicket(env,loaded,{...head.state,status:'quarantined',retryAt:null,lastErrorCode:'rights_revoked'},now);return project(loaded.head);}
 if(head.state.status==='retry_wait'&&head.state.retryAt&&Date.parse(head.state.retryAt)>now.getTime())return retryResult(head);
 if(head.state.attempts>=MAX_ATTEMPTS){
  loaded=await updateTicket(env,loaded,{...head.state,status:'quarantined',retryAt:null,lastErrorCode:'retry_exhausted'},now);return project(loaded.head);
 }
 const attempts=head.state.attempts+1;
 loaded=await updateTicket(env,loaded,{...head.state,status:'running',attempts,retryAt:null,lastErrorCode:null},now);
 head=loaded.head;
 const assertAuthorized=()=>authorizeWorkDispatch(env,head.meta.actorId,'dispatch.execute',{now:options.now,pin:head.meta});
 try{
  await assertAuthorized();
  const guarded=guardStorage(env,assertAuthorized),result=await runCommand(guarded,approval.actor,head.meta,
   approvedDispatchOptions(options,{dispatchId:head.dispatchId,target:head.meta.target,targetId:head.meta.targetId,actorId:head.meta.actorId}));
  await assertAuthorized();
  const target=await readTarget(env,approval.actor,head.meta,options);
  const state={...head.state,status:'completed',retryAt:null,lastErrorCode:null,targetPhase:target.targetPhase,
   targetRevision:target.targetRevision,targetCursor:target.targetCursor};
  if(!result||result.status!=='current'&&result.status!=='replayed')throw Error('MI09_DISPATCH_RESULT_UNVERIFIED');
  loaded=await updateTicket(env,loaded,state,now);return project(loaded.head);
 }catch(error){
  const failure=classifyFailure(error);
  const next=failure.transient&&attempts<MAX_ATTEMPTS
   ?retryState(head.state,attempts,input.dispatchId,now)
   :{...head.state,status:'quarantined',retryAt:null,lastErrorCode:failure.transient?'retry_exhausted':failure.code};
  loaded=await updateTicket(env,loaded,next,now);
  if(next.status==='retry_wait'){const retry=Error('MI09_DISPATCH_RETRY');retry.retryAfterSeconds=Math.max(1,Math.ceil((Date.parse(next.retryAt)-now.getTime())/1000));throw retry;}
  return project(loaded.head);
 }
}

export async function readApprovedWorkDispatchStatus(env,actor,input={}){
 if(!plain(input)||!exact(input,['dispatchId'])||!DISPATCH.test(String(input.dispatchId)))throw Error('INVALID_MI09_DISPATCH');
 const actorId=requireGrant(actor,SCOPE,'source.review'),loaded=await repairTicket(env,input.dispatchId);
 if(!loaded)return {ok:true,schema:'CHUCK_MI09_APPROVED_DISPATCH_STATUS/v1',status:'not_found',dispatchId:input.dispatchId};
 if(loaded.head.meta.actorId!==actorId)throw Error('MI09_DISPATCH_ACTOR_MISMATCH');
 let head=loaded.head;
 if(head.state.status==='running')return {...project(head),status:'outcome_unknown'};
 return project(head);
}

export async function reconcileApprovedWorkDispatch(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['dispatchId','expectedRevision','idempotencyKey'])||!DISPATCH.test(String(input.dispatchId))||
  !integer(input.expectedRevision,1,100)||!KEY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09_DISPATCH');
 const actorId=requireGrant(actor,SCOPE,'source.review');
 const approval=await authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now});
 const loaded=await repairTicket(env,input.dispatchId,options);if(!loaded)throw Error('MI09_DISPATCH_NOT_FOUND');
 const head=loaded.head;if(head.meta.actorId!==actorId)throw Error('MI09_DISPATCH_ACTOR_MISMATCH');
 await authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now,pin:head.meta});
 const keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({operation:'reconcile',dispatchId:input.dispatchId,expectedRevision:input.expectedRevision});
 const previousControl=head.history.find(event=>event.control?.keyHash===keyHash)?.control;
 if(previousControl){if(previousControl.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return project(head);}
 if(head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 if(head.state.status!=='running')return project(head);
 let target,provedResult=false;
 if(head.meta.target==='manual_refresh'){
  let observed=await readTarget(env,approval.actor,head.meta,options);
  if(!['output_committed','failure_committed','pause_pending','completed','paused','stale','needs_operator','quarantined'].includes(observed.targetPhase)||
   observed.leaseStatus!=='inactive')throw Error('MI09_DISPATCH_OUTCOME_UNRESOLVED');
  const running=await readManualExecutionReceipt(env,approval.actor,{scope:SCOPE,jobId:head.meta.targetId,
   idempotencyKey:head.meta.command.idempotencyKey+'-manual-running'});
  if(!running||running.revision!==head.meta.command.expectedExecutionRevision+1||
   running.checkpointRevision!==head.meta.command.expectedJobRevision+1)throw Error('MI09_DISPATCH_OUTCOME_UNRESOLVED');
  if(['output_committed','failure_committed','pause_pending'].includes(observed.targetPhase)){
   const guarded=guardStorage(env,()=>authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now,pin:head.meta}));
   await advanceWorkspaceManualRefresh(guarded,approval.actor,{jobId:head.meta.targetId,
    expectedJobRevision:head.meta.command.expectedJobRevision,expectedExecutionRevision:head.meta.command.expectedExecutionRevision,
    idempotencyKey:head.meta.command.idempotencyKey},approvedDispatchOptions({...options,recoverOnly:true},
     {dispatchId:head.dispatchId,target:head.meta.target,targetId:head.meta.targetId,actorId}));
   observed=await readTarget(env,approval.actor,head.meta,options);
  }
  if(observed.leaseStatus!=='inactive'||!['completed','paused','stale','needs_operator','quarantined'].includes(observed.targetPhase))throw Error('MI09_DISPATCH_OUTCOME_UNRESOLVED');
  target=observed;provedResult=true;
 }else{
  const command={batchId:head.meta.targetId,expectedBatchRevision:head.meta.command.expectedBatchRevision,
   expectedActiveJobRevision:head.meta.command.expectedActiveJobRevision,idempotencyKey:head.meta.command.idempotencyKey};
  const reconcileKey=`${head.dispatchId.slice(9)}-reconcile`;
  let receipt=await readSelectiveBatchAdvanceReceipt(env,approval.actor,command)
   ??await readSelectiveBatchAdvanceReceipt(env,approval.actor,command,reconcileKey);
  if(!receipt){
   const observed=await readTarget(env,approval.actor,head.meta,options);
   if(observed.targetPhase==='running'&&observed.activePhase==='executing'){
    receipt=await reconcileSelectiveBatch(guardStorage(env,()=>authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now,pin:head.meta})),approval.actor,{
     batchId:head.meta.targetId,expectedBatchRevision:observed.targetRevision,idempotencyKey:reconcileKey
    },options);
   }else if(!['completed','paused','blocked'].includes(observed.targetPhase))throw Error('MI09_DISPATCH_OUTCOME_UNRESOLVED');
  }
  if(receipt){
   if(receipt.batchId!==head.meta.targetId||!['ready','completed','paused','blocked'].includes(receipt.phase))throw Error('MI09_DISPATCH_OUTCOME_UNRESOLVED');
   target={targetPhase:receipt.phase,targetRevision:receipt.revision,targetCursor:receipt.cursor};provedResult=true;
  }else target=await readTarget(env,approval.actor,head.meta,options);
 }
 await authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now,pin:head.meta});
 return project((await updateTicket(env,loaded,{...head.state,status:provedResult?'completed':'quarantined',retryAt:null,lastErrorCode:'operator_reconciled',
  targetPhase:target.targetPhase,targetRevision:target.targetRevision,targetCursor:target.targetCursor},options.now,
  {keyHash,requestHash,operation:'reconcile'})).head);
}

export async function controlApprovedWorkDispatch(env,actor,input={},operation,options={}){
 if(!['pause','resume'].includes(operation)||!plain(input)||!exact(input,['dispatchId','expectedRevision','idempotencyKey'])||
  !DISPATCH.test(String(input.dispatchId))||!integer(input.expectedRevision,1,100)||!KEY.test(String(input.idempotencyKey||'')))
  throw Error('INVALID_MI09_DISPATCH');
 const actorId=requireGrant(actor,SCOPE,'source.review');
 await authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now});
 const loaded=await repairTicket(env,input.dispatchId,options);if(!loaded)throw Error('MI09_DISPATCH_NOT_FOUND');
 const head=loaded.head;if(head.meta.actorId!==actorId)throw Error('MI09_DISPATCH_ACTOR_MISMATCH');
 await authorizeWorkDispatch(env,actorId,'dispatch.control',{now:options.now,pin:head.meta});
 const keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({operation,dispatchId:input.dispatchId,expectedRevision:input.expectedRevision});
 const previousControl=head.history.find(event=>event.control?.keyHash===keyHash)?.control;
 if(previousControl){
  if(previousControl.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');
  if(operation==='resume')await sendDispatch(env,input.dispatchId);
  return project(head);
 }
 if(head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 let state;
 if(operation==='pause'){
  if(!['queued','retry_wait'].includes(head.state.status))throw Error('MI09_DISPATCH_CANNOT_PAUSE');
  state={...head.state,status:'paused',retryAt:null,lastErrorCode:'operator_pause'};
 }else{
  if(head.state.status!=='paused')throw Error('MI09_DISPATCH_NOT_PAUSED');
  state={...head.state,status:'queued',retryAt:null,lastErrorCode:null};
 }
 const control={keyHash,requestHash,operation};
 const updated=await updateTicket(env,loaded,state,options.now,control);
 if(operation==='resume')await sendDispatch(env,input.dispatchId);
 return project(updated.head);
}

async function assertTargetCurrent(env,actor,meta,options){
 const current=await readTarget(env,actor,meta,options);
 if(meta.target==='manual_refresh'){
  if(current.targetPhase!=='ready'||current.targetRevision!==meta.command.expectedExecutionRevision||
   current.jobRevision!==meta.command.expectedJobRevision)throw Error('STALE_REVISION');
 }else if(current.targetPhase!=='ready'||current.targetRevision!==meta.command.expectedBatchRevision||
  current.activeJobRevision!==meta.command.expectedActiveJobRevision)throw Error('STALE_REVISION');
}
async function runCommand(env,actor,meta,options){
 if(meta.target==='manual_refresh')return advanceWorkspaceManualRefresh(env,actor,{
  jobId:meta.targetId,expectedJobRevision:meta.command.expectedJobRevision,
  expectedExecutionRevision:meta.command.expectedExecutionRevision,idempotencyKey:meta.command.idempotencyKey
 },options);
 return advanceSelectiveBatch(env,actor,{batchId:meta.targetId,expectedBatchRevision:meta.command.expectedBatchRevision,
  expectedActiveJobRevision:meta.command.expectedActiveJobRevision,idempotencyKey:meta.command.idempotencyKey},options);
}
async function readTarget(env,actor,meta,options){
 if(meta.target==='manual_refresh'){
  const result=await readWorkspaceManualRefreshStatus(env,actor,{jobId:meta.targetId},options);
  return {targetPhase:typeof result.phase==='string'?result.phase:'unknown',targetRevision:Number.isSafeInteger(result.executionRevision)?result.executionRevision:null,jobRevision:result.job?.revision??null,
   targetCursor:null,leaseStatus:result.lease?.status??'unknown',activeJobRevision:null};
 }
 const result=await readSelectiveBatchStatus(env,actor,{batchId:meta.targetId}),item=result.items?.[result.cursor];
 return {targetPhase:typeof result.phase==='string'?result.phase:'unknown',targetRevision:Number.isSafeInteger(result.revision)?result.revision:null,targetCursor:Number.isSafeInteger(result.cursor)?result.cursor:null,leaseStatus:null,
  jobRevision:null,activeJobRevision:item?.jobRevision??null,activePhase:item?.phase??null};
}
function enabled(env){if(env?.MI09C_QUEUE_DISPATCH_ENABLED!=='true')throw Error('MI09_DISPATCH_DISABLED');}
function enabledForExecution(env){return env?.MI09C_QUEUE_DISPATCH_ENABLED==='true';}
async function sendDispatch(env,id){
 if(typeof env?.CHUCK_REQUEST_PIPELINE?.send!=='function')throw Error('MI09_DISPATCH_QUEUE_UNAVAILABLE');
 await env.CHUCK_REQUEST_PIPELINE.send({schema:'chuck-request-pipeline-v1',type:'MI09_APPROVED_WORK_DISPATCH',requestId:id,dispatchId:id});
}
async function reserveTarget(env,meta,id,now){
 const bucket=archive(env),path=reservationPath(meta),saved=await readObject(bucket,path);
 if(saved){
  const {signature,...body}=saved.value??{};
  if(!validReservation(body,meta)||!HASH.test(String(signature))||!constantEqual(signature,await sign(env,body)))integrity();
  if(body.dispatchId===id)return id;
  const prior=await loadTicket(env,body.dispatchId);
  if(!prior||prior.head.state.status!=='completed')throw Error('MI09_DISPATCH_IN_PROGRESS');
 }
 const body={schema:'CHUCK_MI09_APPROVED_DISPATCH_RESERVATION/v1',target:meta.target,targetId:meta.targetId,dispatchId:id,updatedAt:nowIso(now)};
 const result=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:saved?{etagMatches:saved.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(result)return id;
 const latest=await readObject(bucket,path);
 if(latest?.value?.dispatchId===id)return id;
 throw Error('MI09_DISPATCH_IN_PROGRESS');
}
function validReservation(body,meta){return plain(body)&&exact(body,['schema','target','targetId','dispatchId','updatedAt'])&&
 body.schema==='CHUCK_MI09_APPROVED_DISPATCH_RESERVATION/v1'&&body.target===meta.target&&body.targetId===meta.targetId&&
 DISPATCH.test(String(body.dispatchId))&&validIso(body.updatedAt);}
function retryState(previous,attempts,id,now){
 const seconds=[60,300,1800][Math.min(attempts-1,2)]+parseInt(id.slice(-4),16)%31;
 return {...previous,status:'retry_wait',attempts,retryAt:new Date(now.getTime()+seconds*1000).toISOString(),lastErrorCode:'transient_failure'};
}
function retryResult(head){return {...project(head),status:'retry_wait',retryAt:head.state.retryAt};}
function classifyFailure(error){
 const message=String(error?.message??'');
 if(error?.name==='TypeError'||/(R2|BUCKET|UNAVAILABLE|TEMPORARY|TIMEOUT|ACTIVE_LEASE|INJECTED)/i.test(message))return {transient:true,code:'transient_failure'};
 if(/RIGHTS|REVOK|DENIED|POLICY/i.test(message))return {transient:false,code:'rights_revoked'};
 if(/STALE|SOURCE_CHANGED|SOURCE_NOT_CURRENT|NOT_ADVANCEABLE/i.test(message))return {transient:false,code:'source_stale'};
 if(/INVALID|CONTRACT|INTEGRITY/i.test(message))return {transient:false,code:'invalid_work'};
 return {transient:false,code:'operator_required'};
}
function project(head){
 return {ok:true,schema:'CHUCK_MI09_APPROVED_DISPATCH_STATUS/v1',status:head.state.status,dispatchId:head.dispatchId,
  target:head.meta.target,targetId:head.meta.targetId,revision:head.revision,attempts:head.state.attempts,maxAttempts:MAX_ATTEMPTS,
  retryAt:head.state.retryAt,lastErrorCode:head.state.lastErrorCode,targetPhase:head.state.targetPhase,
  targetRevision:head.state.targetRevision,targetCursor:head.state.targetCursor,updatedAt:head.updatedAt};
}
async function updateTicket(env,loaded,state,now,control=null){
 return writeTicket(env,{dispatchId:loaded.head.dispatchId,meta:loaded.head.meta,state,previous:loaded,now,control});
}
async function writeTicket(env,{dispatchId,meta,state,previous,now,control=null}){
 const bucket=archive(env),revision=(previous?.head.revision??0)+1;
 if(revision>100)throw Error('MI09_DISPATCH_CAPACITY');
 const recordedAt=nowIso(now),event={schema:'CHUCK_MI09_APPROVED_DISPATCH_EVENT/v1',dispatchId,meta,state,revision,
  previousHash:previous?.head.revisionHash??null,control:control?{...control,revision,recordedAt}:null,recordedAt},revisionHash=await sha256(event);
 const head={schema:'CHUCK_MI09_APPROVED_DISPATCH_HEAD/v1',dispatchId,meta,state,revision,revisionHash,
  history:[...(previous?.head.history??[]),{...event,revisionHash}],
  createdAt:previous?.head.createdAt??recordedAt,updatedAt:recordedAt};
 const saved=await bucket.put(headPath(dispatchId),canonicalJson({...head,signature:await sign(env,head)}),{
  onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(saved)return {head,etag:saved.etag};
 const latest=await loadTicket(env,dispatchId);
 if(latest&&latest.head.revision===revision&&latest.head.revisionHash===revisionHash)return latest;
 throw Error('MI09_DISPATCH_STALE');
}
async function repairTicket(env,id){
 return loadTicket(env,id);
}
async function loadTicket(env,id){
 const saved=await readObject(archive(env),headPath(id));if(!saved)return null;
 const {signature,...head}=saved.value??{};
 if(!exact(head,HEAD_KEYS)||head.schema!=='CHUCK_MI09_APPROVED_DISPATCH_HEAD/v1'||head.dispatchId!==id||
  !validMeta(head.meta)||!validState(head.state)||!integer(head.revision,1,100)||!HASH.test(String(head.revisionHash))||
  !Array.isArray(head.history)||head.history.length!==head.revision||!validIso(head.createdAt)||!validIso(head.updatedAt)||
  !HASH.test(String(signature))||!constantEqual(signature,await sign(env,head)))integrity();
 let previousHash=null,previousState=null;
 for(let index=0;index<head.history.length;index++){
  const event=head.history[index],revision=index+1;
  if(!event||!exact(event,EVENT_KEYS)||event.schema!=='CHUCK_MI09_APPROVED_DISPATCH_EVENT/v1'||event.dispatchId!==id||
   canonicalJson(event.meta)!==canonicalJson(head.meta)||event.revision!==revision||event.previousHash!==previousHash||
   !validState(event.state)||!validControl(event.control,revision)||!validIso(event.recordedAt))integrity();
  const {revisionHash,...body}=event;
  if(!HASH.test(String(revisionHash))||await sha256(body)!==revisionHash)integrity();
  previousHash=revisionHash;previousState=event.state;
 }
 if(previousHash!==head.revisionHash||canonicalJson(previousState)!==canonicalJson(head.state))integrity();
 return {head,etag:saved.etag};
}
function validMeta(meta){
 return exact(meta,META_KEYS)&&ACTOR.test(String(meta.actorId))&&['manual_refresh','selective_batch'].includes(meta.target)&&
  (meta.target==='manual_refresh'?JOB.test(String(meta.targetId)):BATCH.test(String(meta.targetId)))&&
  exact(meta.command,COMMAND_KEYS)&&KEY.test(String(meta.command.idempotencyKey))&&
  (meta.target==='manual_refresh'?integer(meta.command.expectedJobRevision,1,100)&&integer(meta.command.expectedExecutionRevision,1,100)&&
    meta.command.expectedBatchRevision===null&&meta.command.expectedActiveJobRevision===null:
    meta.command.expectedJobRevision===null&&meta.command.expectedExecutionRevision===null&&integer(meta.command.expectedBatchRevision,1,100)&&
    (meta.command.expectedActiveJobRevision===null||integer(meta.command.expectedActiveJobRevision,1,100)))&&
  HASH.test(String(meta.policyHash))&&/^[a-z][a-z0-9._-]{2,63}$/.test(String(meta.policyRevision))&&validIso(meta.expiresAt);
}
function validState(state){
 return exact(state,STATE_KEYS)&&['queued','running','retry_wait','paused','quarantined','completed'].includes(state.status)&&
  integer(state.attempts,0,MAX_ATTEMPTS)&&(state.retryAt===null||validIso(state.retryAt))&&
  (state.lastErrorCode===null||['dispatch_disabled','operator_pause','transient_failure','retry_exhausted','rights_revoked','source_stale','invalid_work','operator_required','operator_reconciled'].includes(state.lastErrorCode))&&
  (state.targetPhase===null||typeof state.targetPhase==='string')&&(state.targetRevision===null||integer(state.targetRevision,1,100))&&
  (state.targetCursor===null||integer(state.targetCursor,0,5));
}
function validControl(control,revision){
 return control===null||exact(control,['keyHash','requestHash','operation','revision','recordedAt'])&&
  HASH.test(String(control.keyHash))&&HASH.test(String(control.requestHash))&&['pause','resume','reconcile'].includes(control.operation)&&
  control.revision===revision&&validIso(control.recordedAt);
}
async function storeOnce(bucket,path,value,error){
 const body=canonicalJson(value),saved=await bucket.put(path,body,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
 if(saved)return;
 const actual=await readObject(bucket,path);if(!actual||canonicalJson(actual.value)!==body)throw Error(error);
}
async function readObject(bucket,key){const item=await bucket.get(key);return item?{value:await item.json(),etag:item.etag}:null;}
function archive(env){if(!env?.CHUCK_CB_ARCHIVE?.get||!env?.CHUCK_CB_ARCHIVE?.put)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return env.CHUCK_CB_ARCHIVE;}
function headPath(id){return ROOT+id+'/head.json';}
function reservationPath(meta){return ROOT+'reservations/'+meta.target+'/'+meta.targetId+'.json';}
function constantEqual(left,right){if(typeof left!=='string'||typeof right!=='string')return false;let diff=left.length^right.length;for(let i=0;i<Math.max(left.length,right.length);i++)diff|=left.charCodeAt(i)^right.charCodeAt(i);return diff===0;}
function integrity(){throw Error('MI09_DISPATCH_INTEGRITY_FAILURE');}
