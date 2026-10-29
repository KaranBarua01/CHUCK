/** Step 9C-1 controller: one manually approved archived source per explicit advancement. */
import {sha256} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {SCOPE,POLICY_REVISION,requireSelectiveGate,verifyBatchPreview} from './workspaceChangeDiscovery.js';
import {createBatch,deriveBatchId,readBatch,readPrivateBatch,transitionBatch,readBatchCommand} from './workspaceBatchLedger.js';
import {readWorkspaceQuotaPreview,readWorkspaceLeaseStatus} from './workspaceCheckpoints.js';
import {guardApprovedWorkTarget} from './workspaceApprovedReservation.js';
import {previewWorkspaceManualRefresh,startWorkspaceManualRefresh,advanceWorkspaceManualRefresh,
 readWorkspaceManualRefreshStatus,resumeWorkspaceManualRefresh} from './workspaceManualRefresh.js';

const BATCH=/^batch_[a-f0-9]{40}$/;
const IDEM=/^[A-Za-z0-9][A-Za-z0-9_-]{4,64}$/;
const NOW=()=>new Date();
const actorGate=(env,actor)=>{const id=requireGrant(actor,SCOPE,'source.review');requireSelectiveGate(env);return id;};

export async function startSelectiveBatch(env,actor,input={},options={}){
 if(!plain(input)||!exact(input,['previewToken','selectedSources','idempotencyKey'])||!plain(input.previewToken)||
  !Array.isArray(input.selectedSources)||!IDEM.test(input.idempotencyKey))throw Error('INVALID_MI09C_BATCH_START');
 const actorId=actorGate(env,actor),now=options.now??NOW(),batchId=await deriveBatchId(actorId,input.idempotencyKey);
 const requestFingerprint=await sha256({schema:'MI09C_BATCH_SELECTION/v1',receipt:input.previewToken,selectedSources:input.selectedSources});
 const previous=await readPrivateBatch(env,actor,{batchId});
 if(previous){if(previous.meta.requestFingerprint!==requestFingerprint)throw Error('IDEMPOTENCY_CONFLICT');
  return readBatch(env,actor,{batchId});}
 const receipt=await verifyBatchPreview(env,actor,input.previewToken,input.selectedSources,{now});
 const quota=await readWorkspaceQuotaPreview(env,actor,{scope:SCOPE,operation:'extract',permissionPolicyRevision:POLICY_REVISION},{now});
 if(quota.utcDay!==receipt.quotaUtcDay||quota.revision!==receipt.quotaRevision||quota.policyVersion!==receipt.quotaPolicyVersion)throw Error('MI09C_PREVIEW_QUOTA_STALE');
 if(quota.remaining<input.selectedSources.length)throw Error('DAILY_QUOTA_EXHAUSTED');
 for(const item of input.selectedSources){
  const preview=await previewWorkspaceManualRefresh(env,actor,{meetingId:item.sourceId,expectedSourceHash:item.sourceHash,sourceVersion:item.sourceVersion},options);
  if(preview.wouldReuseOutput)throw Error('MI09C_ALREADY_PROCESSED');
 }
 return createBatch(env,actor,{preview:receipt,selectedSources:input.selectedSources,idempotencyKey:input.idempotencyKey,requestFingerprint},{now});
}

export async function advanceSelectiveBatch(env,actor,input={},options={}){
 validateAdvance(input);actorGate(env,actor);
 let head=await readPrivateBatch(env,actor,{batchId:input.batchId});if(!head)throw Error('MI09C_BATCH_NOT_FOUND');
 const fingerprint=await sha256({schema:'MI09C_BATCH_ADVANCE_INPUT/v1',...input});
 const matching=head.state.items.find(x=>x.attemptKey===input.idempotencyKey);
 if(matching){
  if(matching.attemptFingerprint!==fingerprint)throw Error('IDEMPOTENCY_CONFLICT');
  const receipt=await readBatchCommand(env,actor,{batchId:input.batchId,idempotencyKey:deriveSubkey(input.idempotencyKey,'result')});
  if(receipt)return receipt;
 }
 if(head.state.phase==='completed')return readBatch(env,actor,{batchId:head.batchId});
 env=await guardApprovedWorkTarget(env,actor,'selective_batch',input.batchId,options);
 if(head.state.phase==='paused')throw Error('MI09C_BATCH_PAUSED');
 if(head.state.phase==='blocked')throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 let state=head.state,item=state.items[state.cursor];
 if(!item)throw Error('MI09C_BATCH_CURSOR_INVALID');
 if(state.phase==='ready'){
  if(head.revision!==input.expectedBatchRevision||(item.jobRevision??null)!==input.expectedActiveJobRevision)throw Error('STALE_REVISION');
  const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});if(lease.status!=='inactive')throw Error('ACTIVE_JOB_LIMIT_REACHED');
  if(item.phase!=='pending'&&!(item.phase==='started'&&item.attemptKey===null))throw Error('MI09C_BATCH_NEEDS_OPERATOR');
  let changed;
  if(item.phase==='pending'){
   const preview=await previewWorkspaceManualRefresh(env,actor,{meetingId:item.sourceId,expectedSourceHash:item.sourceHash,sourceVersion:item.sourceVersion},options);
   if(preview.wouldReuseOutput)throw Error('MI09C_ALREADY_PROCESSED');
   changed={...item,phase:'intent',sourcePreview:preview.receipt,attemptKey:input.idempotencyKey,attemptFingerprint:fingerprint};
  }else changed={...item,phase:'started',attemptKey:input.idempotencyKey,attemptFingerprint:fingerprint};
  await transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
   idempotencyKey:deriveSubkey(input.idempotencyKey,'intent'),phase:'running',cursor:state.cursor,items:replace(state.items,state.cursor,changed)},options);
  head=await readPrivateBatch(env,actor,{batchId:input.batchId});state=head.state;item=state.items[state.cursor];
 }else if(state.phase==='running'){
  if(item.attemptKey!==input.idempotencyKey)throw Error('STALE_REVISION');
 }else throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 if(item.phase==='intent'){
  const start=await startWorkspaceManualRefresh(env,actor,{previewReceipt:item.sourcePreview,
    idempotencyKey:stableStepKey(input.batchId,state.cursor,'start')},options);
  if(start.sourceId!==item.sourceId||start.sourceHash!==item.sourceHash||start.sourceVersion!==item.sourceVersion)throw Error('MI09C_BATCH_SOURCE_MISMATCH');
  const started={...item,phase:'started',jobId:start.jobId,workId:start.workId,jobRevision:start.jobRevision,executionRevision:start.executionRevision};
  await transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
   idempotencyKey:deriveSubkey(input.idempotencyKey,'started'),phase:'running',cursor:state.cursor,items:replace(state.items,state.cursor,started)},options);
  head=await readPrivateBatch(env,actor,{batchId:head.batchId});state=head.state;item=state.items[state.cursor];
 }
 if(!['started','executing'].includes(item.phase))throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 let claimWon=false;
 if(item.phase==='started'){
  // A signed CAS ownership transition is required before invoking the 9B processor.
  // A duplicate exact request may recover a later terminal receipt, but it may not
  // enter the processor concurrently with the original invocation.
  const claimed=await transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
   idempotencyKey:deriveSubkey(input.idempotencyKey,'execute-claim'),phase:'running',cursor:state.cursor,
   items:replace(state.items,state.cursor,{...item,phase:'executing'})},{...options,claim:true});
  claimWon=claimed.claimWon===true;
  head=await readPrivateBatch(env,actor,{batchId:head.batchId});state=head.state;item=state.items[state.cursor];
 }
 if(item.phase!=='executing')throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 const executionKey=await stableAdvanceKey(input.batchId,state.cursor,input.idempotencyKey);
 let execution;
 if(claimWon){
  const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  if(lease.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
  // The existing 9B command owns execution, lease fencing, retry limits and source rechecks.
  execution=await advanceWorkspaceManualRefresh(env,actor,{jobId:item.jobId,
   expectedJobRevision:item.jobRevision,expectedExecutionRevision:item.executionRevision,idempotencyKey:executionKey},options);
 }else{
  const observed=await readWorkspaceManualRefreshStatus(env,actor,{jobId:item.jobId},options);
  if(observed.lease.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
  if(['completed','paused','stale','needs_operator','quarantined'].includes(observed.phase))execution=observed;
  else if(['output_committed','failure_committed','pause_pending'].includes(observed.phase)){
   // Suffix-only recovery does not invoke a second processor.
   execution=await advanceWorkspaceManualRefresh(env,actor,{jobId:item.jobId,
    expectedJobRevision:item.jobRevision,expectedExecutionRevision:item.executionRevision,idempotencyKey:executionKey},options);
  }else if(observed.phase==='ready'){
   // The outer claim is durable but Step 9B never acquired its lease. Re-entering
   // the processor cannot prove exclusive ownership, so fence for an explicit
   // operator decision instead of retrying automatically.
   return transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
    idempotencyKey:deriveSubkey(input.idempotencyKey,'fenced'),phase:'blocked',cursor:state.cursor,
    items:replace(state.items,state.cursor,{...item,phase:'needs_operator',jobRevision:observed.job.revision,
     executionRevision:observed.executionRevision,reasonCode:'operator_review'})},options);
  }else throw Error('MI09C_BATCH_IN_PROGRESS');
 }
 if(execution.lease?.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 if(!['completed','paused','stale','needs_operator','quarantined'].includes(execution.phase))throw Error('MI09C_BATCH_OUTPUT_UNRESOLVED');
 const phase=execution.phase;
 const changed={...item,phase,jobRevision:execution.job.revision,executionRevision:execution.executionRevision,
  reasonCode:typeof execution.reasonCode==='string'?execution.reasonCode:null};
 const cursor=state.cursor+(phase==='completed'?1:0),overall=phase==='completed'?(cursor===state.items.length?'completed':'ready'):
  phase==='paused'?'paused':'blocked';
 return transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
  idempotencyKey:deriveSubkey(input.idempotencyKey,'result'),phase:overall,cursor,items:replace(state.items,state.cursor,changed)},options);
}
export async function pauseSelectiveBatch(env,actor,input={},options={}){
 validateCommand(input,'PAUSE');actorGate(env,actor);
 const h=await readPrivateBatch(env,actor,{batchId:input.batchId});if(!h)throw Error('MI09C_BATCH_NOT_FOUND');
 if(h.state.phase==='paused')return readBatch(env,actor,{batchId:h.batchId});
 if(h.state.phase!=='ready')throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 if(h.revision!==input.expectedBatchRevision)throw Error('STALE_REVISION');
 if((await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE})).status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 return transitionBatch(env,actor,{batchId:h.batchId,expectedRevision:h.revision,idempotencyKey:input.idempotencyKey,
  phase:'paused',cursor:h.state.cursor,items:h.state.items},options);
}
export async function resumeSelectiveBatch(env,actor,input={},options={}){
 validateCommand(input,'RESUME');actorGate(env,actor);
 const h=await readPrivateBatch(env,actor,{batchId:input.batchId});if(!h)throw Error('MI09C_BATCH_NOT_FOUND');
 if(h.state.phase!=='paused')throw Error('MI09C_BATCH_NOT_PAUSED');
 if(h.revision!==input.expectedBatchRevision)throw Error('STALE_REVISION');
 if((await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE})).status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 const item=h.state.items[h.state.cursor];let items=h.state.items;
 if(item.phase==='paused'){
  const status=await readWorkspaceManualRefreshStatus(env,actor,{jobId:item.jobId},options);
  if(status.lease.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
  let resumed=status;
  if(status.phase==='paused')resumed=await resumeWorkspaceManualRefresh(env,actor,{jobId:item.jobId,
    expectedJobRevision:status.job.revision,expectedExecutionRevision:status.executionRevision,
    idempotencyKey:await stableAdvanceKey(h.batchId,h.state.cursor,input.idempotencyKey+'-resume')},options);
  else if(status.phase!=='ready')throw Error('MI09C_PAUSED_SOURCE_REQUIRES_MANUAL_RECOVERY');
  if(resumed.phase!=='ready'||resumed.lease.status!=='inactive')throw Error('MI09C_PAUSED_SOURCE_REQUIRES_MANUAL_RECOVERY');
  const updated={...item,phase:'started',jobRevision:resumed.job.revision,executionRevision:resumed.executionRevision,
    attemptKey:null,attemptFingerprint:null,reasonCode:null};
  items=replace(items,h.state.cursor,updated);
 }
 return transitionBatch(env,actor,{batchId:h.batchId,expectedRevision:h.revision,idempotencyKey:input.idempotencyKey,
  phase:'ready',cursor:h.state.cursor,items},options);
}
/**
 * Explicit operator reconciliation for a batch fenced after an ambiguous
 * processor hand-off. This may finish a durable Step 9B suffix, but it never
 * acquires a lease or starts source processing.
 */
export async function reconcileSelectiveBatch(env,actor,input={},options={}){
 validateCommand(input,'RECONCILE');actorGate(env,actor);
 const replay=await readBatchCommand(env,actor,{batchId:input.batchId,idempotencyKey:input.idempotencyKey});
 if(replay){if(replay.revision!==input.expectedBatchRevision+1)throw Error('IDEMPOTENCY_CONFLICT');return replay;}
 const head=await readPrivateBatch(env,actor,{batchId:input.batchId});if(!head)throw Error('MI09C_BATCH_NOT_FOUND');
 if(head.revision!==input.expectedBatchRevision)throw Error('STALE_REVISION');
 const state=head.state,item=state.items[state.cursor];
 const blocked=head.state.phase==='blocked'&&item?.phase==='needs_operator';
 const unobservedClaim=head.state.phase==='running'&&item?.phase==='executing';
 if(!blocked&&!unobservedClaim)throw Error('MI09C_BATCH_NOT_BLOCKED');
 if(!item?.jobId||!item.attemptKey)throw Error('MI09C_BATCH_NEEDS_OPERATOR');
 const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});if(lease.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 let observed=await readWorkspaceManualRefreshStatus(env,actor,{jobId:item.jobId},options);
 if(observed.jobId!==item.jobId||observed.workId!==item.workId||observed.sourceId!==item.sourceId||
  observed.sourceHash!==item.sourceHash||observed.sourceVersion!==item.sourceVersion)throw Error('MI09C_BATCH_SOURCE_MISMATCH');
 if(observed.lease.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 if(['output_committed','failure_committed','pause_pending'].includes(observed.phase)){
  // Step 9B skips processor work for these states and commits only its durable suffix.
  observed=await advanceWorkspaceManualRefresh(env,actor,{jobId:item.jobId,
   expectedJobRevision:observed.job.revision,expectedExecutionRevision:observed.executionRevision,
   idempotencyKey:await stableAdvanceKey(head.batchId,state.cursor,item.attemptKey)},options);
 }
 if(observed.lease?.status!=='inactive')throw Error('MI09C_ACTIVE_LEASE');
 if(observed.phase==='completed'){
  const changed={...item,phase:'completed',jobRevision:observed.job.revision,
   executionRevision:observed.executionRevision,reasonCode:null};
  const cursor=state.cursor+1,phase=cursor===state.items.length?'completed':'ready';
  return transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
   idempotencyKey:input.idempotencyKey,phase,cursor,items:replace(state.items,state.cursor,changed)},options);
 }
 // Ready/running/paused/failure terminal states require the existing manual
 // Step 9B controls. Record this explicit observation without processing.
 const reason=observed.phase==='stale'?'source_stale':
  ['permanent_failure','retry_exhausted'].includes(observed.reasonCode)?observed.reasonCode:'operator_review';
 const changed={...item,phase:'needs_operator',jobRevision:observed.job.revision,
  executionRevision:observed.executionRevision,reasonCode:reason};
 return transitionBatch(env,actor,{batchId:head.batchId,expectedRevision:head.revision,
  idempotencyKey:input.idempotencyKey,phase:'blocked',cursor:state.cursor,
  items:replace(state.items,state.cursor,changed)},options);
}
export async function readSelectiveBatchStatus(env,actor,input={}){return readBatch(env,actor,input);}
/** Prove a historical command result without entering its processor. */
export async function readSelectiveBatchAdvanceReceipt(env,actor,input={},receiptKey=deriveSubkey(input.idempotencyKey,'result')){
 validateAdvance(input);actorGate(env,actor);
 const head=await readPrivateBatch(env,actor,{batchId:input.batchId});if(!head)throw Error('MI09C_BATCH_NOT_FOUND');
 const matching=head.state.items.find(item=>item.attemptKey===input.idempotencyKey);
 if(!matching)return null;
 if(matching.attemptFingerprint!==await sha256({schema:'MI09C_BATCH_ADVANCE_INPUT/v1',...input}))throw Error('IDEMPOTENCY_CONFLICT');
 return readBatchCommand(env,actor,{batchId:input.batchId,idempotencyKey:receiptKey});
}
function stableStepKey(id,index,type){return 'mi09c1-'+type+'-'+id.slice(6)+'-'+String(index);}
async function stableAdvanceKey(id,index,command){return 'mi09c1-a-'+id.slice(6)+'-'+String(index)+'-'+(await sha256(command)).slice(0,20);}
function deriveSubkey(key,phase){return 'mi09c1-'+phase+'-'+key;}
function replace(items,index,value){return items.map((x,i)=>i===index?value:x);}
function validateAdvance(x){if(!plain(x)||!exact(x,['batchId','expectedBatchRevision','expectedActiveJobRevision','idempotencyKey'])||
 !BATCH.test(x.batchId)||!integer(x.expectedBatchRevision,1,100)||!(x.expectedActiveJobRevision===null||integer(x.expectedActiveJobRevision,1,100))||!IDEM.test(x.idempotencyKey))throw Error('INVALID_MI09C_BATCH_ADVANCE');}
function validateCommand(x,name){if(!plain(x)||!exact(x,['batchId','expectedBatchRevision','idempotencyKey'])||!BATCH.test(x.batchId)||!integer(x.expectedBatchRevision,1,100)||!IDEM.test(x.idempotencyKey))throw Error('INVALID_MI09C_BATCH_'+name);}
function integer(x,min,max){return Number.isSafeInteger(x)&&x>=min&&x<=max;}
function plain(x){return x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;}
function exact(x,keys){const a=Object.keys(x).sort(),b=[...keys].sort();return a.length===b.length&&a.every((v,i)=>v===b[i]);}
