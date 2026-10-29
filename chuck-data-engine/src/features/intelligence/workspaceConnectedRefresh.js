/** MI09C-2 explicit connected refresh and bounded case reassessment orchestration. */
import {RULEBOOK,RULEBOOK_HASH} from '../../../../chuck-client-intelligence/src/workspace/index.mjs';
import {sha256,canonicalJson} from './workspaceJobManifest.js';
import {readPrivateBatch} from './workspaceBatchLedger.js';
import {startConnectedJob,advanceConnectedJob,connectedJobStatus,loadAuthorizedConnectedGraph} from './connectedIntelligence.js';
import {assessmentOperation,requireAssessmentGrant} from './assessmentWorkspace.js';
import {discoverInvalidatedCases} from './workspaceDependencyInvalidation.js';
import {startCaseReassessment,advanceCaseReassessment,readCaseReassessment} from './workspaceCaseReassessment.js';
import {createConnectedRefresh,transitionConnectedRefresh,readConnectedRefresh,readConnectedRefreshPrivate,readConnectedRefreshCommand,acquireConnectedRefreshCommandLease,releaseConnectedRefreshCommandLease,releaseCommittedConnectedRefreshCommandLease,readPreparedConnectedRefreshCommand,prepareConnectedRefreshCommand,CONNECTED_SCOPE} from './workspaceConnectedRefreshLedger.js';

const HASH=/^[a-f0-9]{64}$/,BATCH=/^batch_[a-f0-9]{40}$/,REFRESH=/^refresh_[a-f0-9]{40}$/,CASE=/^case_[a-f0-9]{40}$/,KEY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join('|')===[...keys].sort().join('|');

export async function startConnectedRefresh(env,actor,input={},options={}){
 gate(env);authorize(actor);if(!exact(input,['batchId','idempotencyKey'])||!BATCH.test(input.batchId)||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C2_START');
 const deps=dependencies(options),batch=await completeBatch(env,actor,input.batchId,deps),previous=await deps.loadGraph(env),meta={scope:CONNECTED_SCOPE,batch:{batchId:batch.batchId,revision:batch.revision,revisionHash:batch.revisionHash},sources:sourcePins(batch),previousGraphHash:previous?.pointer?.graphHash??null,rulebook:{version:RULEBOOK.version,hash:RULEBOOK_HASH}};
 return createConnectedRefresh(env,actor,{meta,idempotencyKey:input.idempotencyKey});
}

export async function advanceConnectedRefresh(env,actor,input={},options={}){
 gate(env);authorize(actor);command(input);const deps=dependencies(options),replay=await readConnectedRefreshCommand(env,actor,{refreshId:input.refreshId,idempotencyKey:input.idempotencyKey});if(replay){await releaseCommittedConnectedRefreshCommandLease(env,actor,{refreshId:input.refreshId,idempotencyKey:input.idempotencyKey});return replay;}
 const head=await readConnectedRefreshPrivate(env,actor,{refreshId:input.refreshId});if(!head)throw Error('MI09C2_REFRESH_NOT_FOUND');if(head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
 let graphState=head.state;
 const assertCurrent=async()=>{await options.assertAuthorized?.();await assertBatchAnchor(env,actor,head.meta,deps);await assertGraphAnchor(env,graphState,deps);};
 const prepared=await readPreparedConnectedRefreshCommand(env,actor,input);
 if(prepared){graphState=prepared.state;await assertCurrent();const recovered=await transitionConnectedRefresh(env,actor,{...input,state:prepared.state},{assertCurrent,now:prepared.recordedAt});await releaseCommittedConnectedRefreshCommandLease(env,actor,{refreshId:input.refreshId,idempotencyKey:input.idempotencyKey});return recovered;}
 if(options.recoverOnly)throw Error('MI09C2_DURABLE_COMMAND_UNAVAILABLE');
 const lease=await acquireConnectedRefreshCommandLease(env,actor,{refreshId:input.refreshId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey},{now:options.now}),next=structuredClone(head.state),inner=await innerKey(head.refreshId,input.idempotencyKey,head.revision);
 let engineStarted=false,committed=false,preparedDurable=false;
 try{
  const latest=await readConnectedRefreshPrivate(env,actor,{refreshId:input.refreshId});if(!latest||latest.revision!==head.revision||latest.revisionHash!==head.revisionHash)throw Error('STALE_REVISION');
  await assertCurrent();
  if(next.phase==='extraction_committed'){
   engineStarted=true;const started=await deps.startGraph(env,{sources:head.meta.sources.map(s=>({meetingId:s.sourceId,expectedHash:s.sourceHash}))});if(!/^cg_[a-f0-9]{40}$/.test(String(started?.jobId)))throw Error('MI09C2_GRAPH_START_INVALID');next.phase='graph_intent';next.graphJobId=started.jobId;
  }else if(next.phase==='graph_intent'){
   const before=await deps.graphStatus(env,{jobId:next.graphJobId});if(before?.jobId!==next.graphJobId||!Number.isSafeInteger(before.savedParts)||!Number.isSafeInteger(before.folds))throw Error('MI09C2_GRAPH_STATUS_INVALID');
   const beforeCheckpoint=before.savedParts+before.folds;
   if(beforeCheckpoint>next.graphCheckpoint){next.graphCheckpoint=beforeCheckpoint;if(before.published){const graph=await deps.loadGraph(env);if(!graph||graph.pointer?.jobId!==next.graphJobId||!HASH.test(String(graph.pointer?.graphHash)))throw Error('MI09C2_GRAPH_PUBLICATION_INVALID');next.phase='graph_committed';next.graphHash=graph.pointer.graphHash;}}
   else{
    engineStarted=true;const result=await deps.advanceGraph(env,{jobId:next.graphJobId}),after=await deps.graphStatus(env,{jobId:next.graphJobId});if(after?.jobId!==next.graphJobId||!Number.isSafeInteger(after.savedParts)||!Number.isSafeInteger(after.folds))throw Error('MI09C2_GRAPH_STATUS_INVALID');
    next.graphCheckpoint=after.savedParts+after.folds;
    if(['published','unchanged'].includes(result?.status)||after.published){const graph=await deps.loadGraph(env);if(!graph||graph.pointer?.jobId!==next.graphJobId||!/^([a-f0-9]{64})$/.test(String(graph.pointer?.graphHash))||(result?.graphHash&&graph.pointer.graphHash!==result.graphHash)||(after.graphHash&&graph.pointer.graphHash!==after.graphHash))throw Error('MI09C2_GRAPH_PUBLICATION_INVALID');next.phase='graph_committed';next.graphHash=graph.pointer.graphHash;}
    else if(!['part_saved','fold_saved'].includes(result?.status))throw Error('MI09C2_GRAPH_ADVANCE_INVALID');
   }
  }else if(next.phase==='graph_committed'){
   next.affectedCases=await deps.invalidate(env,actor,{scope:CONNECTED_SCOPE,sources:head.meta.sources,graphChanged:next.graphHash!==head.meta.previousGraphHash});next.phase='invalidation_committed';
  }else if(next.phase==='invalidation_committed')next.phase='case_batch_ready';
  else if(next.phase==='case_batch_ready'){
   if(next.affectedCases.length)throw Error('MI09C2_CASE_SELECTION_REQUIRED');next.phase='assessment_committed';
  }else if(next.phase==='case_batch_running'){
   const pin=next.selectedCases[next.caseCursor];if(!pin)throw Error('MI09C2_CASE_CURSOR_INVALID');let job=next.assessmentJobs.find(x=>x.caseId===pin.caseId);
   if(!job){engineStarted=true;job=await deps.startAssessment(env,actor,CONNECTED_SCOPE,pin,inner);next.assessmentJobs.push(job);}
   else{engineStarted=true;const advanced=await deps.advanceAssessment(env,actor,CONNECTED_SCOPE,job,inner);next.assessmentJobs=next.assessmentJobs.map(x=>x.caseId===pin.caseId?advanced:x);job=advanced;if(job.status==='published'){next.caseCursor++;if(next.caseCursor===next.selectedCases.length)next.phase='assessment_committed';}}
  }else if(next.phase==='assessment_committed'){
   const refs=[];for(const pin of next.selectedCases){const job=next.assessmentJobs.find(x=>x.caseId===pin.caseId);if(!job||job.status!=='published')throw Error('MI09C2_ASSESSMENT_INCOMPLETE');const ref=await deps.readAssessment(env,actor,CONNECTED_SCOPE,pin.caseId);if(ref.assessmentId!==job.assessmentId)throw Error('MI09C2_ASSESSMENT_PUBLICATION_INVALID');refs.push(ref);}next.publicationRefs=refs;next.phase='publication_committed';
  }else if(next.phase==='publication_committed'){next.phase='completed';next.processingStatus='processed';}
  else throw Error('MI09C2_REFRESH_COMPLETE');
  graphState=next;await assertCurrent();await prepareConnectedRefreshCommand(env,actor,{...input,state:next},{now:options.now});preparedDurable=true;
  const result=await transitionConnectedRefresh(env,actor,{refreshId:input.refreshId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey,state:next},{assertCurrent,now:options.now});committed=true;return result;
 }catch(error){if(engineStarted&&!preparedDurable&&error&&typeof error==='object')error.mi09NeedsReconcile=true;throw error;}
 finally{if(committed||!engineStarted)await releaseConnectedRefreshCommandLease(env,actor,lease,{now:options.now});}
}

/** Explicit reconciliation can publish a signed prepared result, never enter an engine. */
export function reconcileConnectedRefreshCommand(env,actor,input,options={}){return advanceConnectedRefresh(env,actor,input,{...options,recoverOnly:true});}

export async function selectConnectedRefreshCases(env,actor,input={},options={}){
 gate(env);authorize(actor);if(!exact(input,['refreshId','expectedRevision','caseIds','idempotencyKey'])||!REFRESH.test(input.refreshId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>40||!KEY.test(input.idempotencyKey)||!Array.isArray(input.caseIds)||input.caseIds.length<1||input.caseIds.length>2||new Set(input.caseIds).size!==input.caseIds.length||input.caseIds.some(x=>!CASE.test(x)))throw Error('INVALID_MI09C2_CASE_SELECTION');
 const deps=dependencies(options),replay=await readConnectedRefreshCommand(env,actor,{refreshId:input.refreshId,idempotencyKey:input.idempotencyKey});if(replay)return replay;const head=await readConnectedRefreshPrivate(env,actor,{refreshId:input.refreshId});if(!head||head.revision!==input.expectedRevision)throw Error('STALE_REVISION');if(head.state.phase!=='case_batch_ready')throw Error('INVALID_MI09C2_CASE_SELECTION_PHASE');
 const selected=input.caseIds.map(id=>head.state.affectedCases.find(x=>x.caseId===id));if(selected.some(x=>!x))throw Error('INVALID_MI09C2_CASE_SELECTION');
 for(const pin of selected){const current=await deps.readCase(env,actor,{scope:CONNECTED_SCOPE,caseId:pin.caseId});if(current?.status!=='current'||current.revision!==pin.revision||current.revisionHash!==pin.revisionHash)throw Error('STALE_CASE_REVISION');}
 const next={...structuredClone(head.state),phase:'case_batch_running',selectedCases:selected};const assertCurrent=async()=>{await options.assertAuthorized?.();await assertBatchAnchor(env,actor,head.meta,deps);await assertGraphAnchor(env,head.state,deps);};return transitionConnectedRefresh(env,actor,{refreshId:input.refreshId,expectedRevision:input.expectedRevision,idempotencyKey:input.idempotencyKey,state:next},{assertCurrent});
}

export async function readConnectedRefreshStatus(env,actor,input={},_options={}){gate(env);authorize(actor);return readConnectedRefresh(env,actor,input);}

function dependencies(o){return {readBatch:o.readBatch??readPrivateBatch,startGraph:o.startGraph??startConnectedJob,advanceGraph:o.advanceGraph??advanceConnectedJob,graphStatus:o.graphStatus??connectedJobStatus,loadGraph:o.loadGraph??loadAuthorizedConnectedGraph,invalidate:o.invalidate??discoverInvalidatedCases,readCase:o.readCase??((env,actor,input)=>assessmentOperation('case',env,actor,input)),startAssessment:o.startAssessment??startCaseReassessment,advanceAssessment:o.advanceAssessment??advanceCaseReassessment,readAssessment:o.readAssessment??readCaseReassessment};}
function gate(env){if(env?.MI09C_CONNECTED_ENABLED!=='true')throw Error('MI09C2_CONNECTED_DISABLED');}
function authorize(actor){requireAssessmentGrant(actor,CONNECTED_SCOPE,'assessment.run');}
function command(input){if(!exact(input,['refreshId','expectedRevision','idempotencyKey'])||!REFRESH.test(input.refreshId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||input.expectedRevision>40||!KEY.test(input.idempotencyKey))throw Error('INVALID_MI09C2_COMMAND');}
async function completeBatch(env,actor,id,deps){const batch=await deps.readBatch(env,actor,{batchId:id});if(!batch||batch.batchId!==id||batch.actorId!==actor.userId||batch.state?.phase!=='completed'||batch.state.cursor!==batch.state.items?.length||!batch.state.items?.length||batch.state.items.length>5||batch.state.items.some(x=>x.phase!=='completed'))throw Error('MI09C2_BATCH_NOT_COMPLETED');return batch;}
function sourcePins(batch){return batch.state.items.map(({sourceId,sourceHash,sourceVersion,jobId,workId,jobRevision,executionRevision})=>({sourceId,sourceHash,sourceVersion,jobId,workId,jobRevision,executionRevision})).sort((a,b)=>a.sourceId.localeCompare(b.sourceId));}
async function assertBatchAnchor(env,actor,meta,deps){const current=await completeBatch(env,actor,meta.batch.batchId,deps);if(current.revision!==meta.batch.revision||current.revisionHash!==meta.batch.revisionHash||canonicalJson(sourcePins(current))!==canonicalJson(meta.sources))throw Error('STALE_MI09C2_BATCH');}
async function assertGraphAnchor(env,state,deps){
 if(state.graphHash===null)return;
 const graph=await deps.loadGraph(env);
 if(!HASH.test(String(state.graphHash))||!graph||graph.pointer?.graphHash!==state.graphHash||graph.pointer?.jobId!==state.graphJobId)
  throw Error('STALE_MI09C2_GRAPH');
}
async function innerKey(refreshId,key,revision){return 'mi09c2-'+(await sha256(refreshId+':'+key+':'+revision)).slice(0,48);}
