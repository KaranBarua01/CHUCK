import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {actor,env as batchEnv,row,options as discoveryOptions} from './support/mi09c-fixtures.mjs';
import {dispatchPolicy} from './support/mi09c3-policy.mjs';
import {previewWorkspaceManualRefresh,startWorkspaceManualRefresh,advanceWorkspaceManualRefresh,readWorkspaceManualRefreshStatus} from '../src/features/intelligence/workspaceManualRefresh.js';
import {discoverSelectiveSources} from '../src/features/intelligence/workspaceChangeDiscovery.js';
import {startSelectiveBatch,advanceSelectiveBatch,readSelectiveBatchStatus} from '../src/features/intelligence/workspaceSelectiveBatch.js';
import {queueApprovedWorkDispatch,executeApprovedWorkDispatch,readApprovedWorkDispatchStatus,controlApprovedWorkDispatch,reconcileApprovedWorkDispatch} from '../src/features/intelligence/workspaceApprovedDispatch.js';
import dataWorker from '../src/data-engine-worker.js';

const now=new Date('2026-10-29T12:00:00.000Z');
const source={meetingId:'cb_'+'1'.repeat(40),sourceHash:'2'.repeat(64),sourceVersion:7,wouldReuseOutput:false};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const workload={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'mi-03-v1',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const policy=()=>dispatchPolicy(actor.userId).replace('2026-10-28T00:00:00.000Z','2026-10-26T00:00:00.000Z');
const manualOptions=(overrides={})=>({now,resolveSource:async()=>structuredClone(source),processSource:async(_env,input)=>({
 ok:true,status:'processed',meetingId:source.meetingId,clientId:'bremer',sourceVersion:source.sourceVersion,sourceHash:source.sourceHash,
 rulesetVersion:'1.0.0',processedKey:`intelligence/v1/bremer/${source.meetingId}/intelligence.json`,runKey:`intelligence/v1/bremer/${source.meetingId}/runs/fictional.json`,coverage:{source_line_count:4,accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}
}),...overrides});
function manualEnv(){
 const queue=[];
 return {queue,env:{CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-secret-for-approved-dispatch-tests-0000000000',
  CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(workload),MI_EXTRACTION_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',
  MI09C_DISPATCH_POLICY_JSON:policy(),CHUCK_REQUEST_PIPELINE:{send:async value=>queue.push(structuredClone(value))}}};
}
async function startedManual(env,key='dispatch-manual-start-001'){
 const options=manualOptions(),preview=await previewWorkspaceManualRefresh(env,actor,{meetingId:source.meetingId,expectedSourceHash:source.sourceHash,sourceVersion:source.sourceVersion},options);
 return startWorkspaceManualRefresh(env,actor,{previewReceipt:preview.receipt,idempotencyKey:key},options);
}
function batchOptions(rows){
 return {...discoveryOptions(rows),now,processSource:async(_env,input)=>({
  ok:true,status:'processed',meetingId:input.meetingId,clientId:'bremer',sourceVersion:7,sourceHash:input.expectedHash,
  rulesetVersion:'1.0.0',processedKey:`intelligence/v1/bremer/${input.meetingId}/intelligence.json`,runKey:`intelligence/v1/bremer/${input.meetingId}/runs/fictional.json`,coverage:{source_line_count:4,accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}
 })};
}

test('manual dispatch queues one opaque command and exact redelivery executes only once',async()=>{
 const {env,queue}=manualEnv(),started=await startedManual(env),input={target:'manual_refresh',jobId:started.jobId,
  expectedJobRevision:started.jobRevision,expectedExecutionRevision:started.executionRevision,idempotencyKey:'dispatch-manual-once-001'};
 const queued=await queueApprovedWorkDispatch(env,actor,input,{now});
 assert.equal(queued.status,'queued');assert.equal(queued.attempts,0);assert.equal(queue.length,1);
 assert.deepEqual(Object.keys(queue[0]).sort(),['dispatchId','requestId','schema','type']);
 assert.equal(queue[0].type,'MI09_APPROVED_WORK_DISPATCH');assert.equal(JSON.stringify(queue[0]).includes('source'),false);
 await assert.rejects(queueApprovedWorkDispatch(env,actor,{...input,expectedJobRevision:2},{now}),/IDEMPOTENCY_CONFLICT/);
 let calls=0;
 const options=manualOptions({processSource:async()=>{calls++;return (await manualOptions()).processSource(env,{})}});
 const done=await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:1},options);
 assert.equal(done.status,'completed');assert.equal(done.targetPhase,'completed');assert.equal(done.attempts,1);assert.equal(calls,1);
 const replay=await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:2},options);
 assert.equal(replay.status,'completed');assert.equal(calls,1);
 const current=await readWorkspaceManualRefreshStatus(env,actor,{jobId:started.jobId},manualOptions());
 assert.equal(current.phase,'completed');assert.equal(current.lease.status,'inactive');
});

test('batch dispatch advances only the explicitly pinned source and is policy-authorized without assessment.run',async()=>{
 const env=batchEnv(),queue=[];env.MI09C_QUEUE_DISPATCH_ENABLED='true';env.MI09C_DISPATCH_POLICY_JSON=policy();
 env.CHUCK_REQUEST_PIPELINE={send:async value=>queue.push(structuredClone(value))};
 const rows=[row(1)],options=batchOptions(rows),preview=await discoverSelectiveSources(env,actor,{expectedDiscoveryRevision:null,limit:5,cursor:null},options);
 const batch=await startSelectiveBatch(env,actor,{previewToken:preview.receipt,selectedSources:preview.candidates,idempotencyKey:'dispatch-batch-start-001'},options);
 const command={target:'selective_batch',batchId:batch.batchId,expectedBatchRevision:batch.revision,
  expectedActiveJobRevision:null,idempotencyKey:'dispatch-batch-one-001'};
 const queued=await queueApprovedWorkDispatch(env,actor,command,{now});
 assert.equal(queued.status,'queued');assert.equal(queue.length,1);
 const done=await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:1},options);
 assert.equal(done.status,'completed');assert.equal(done.targetCursor,1);assert.equal(done.targetPhase,'completed');
 assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:2},options)).status,'completed');
 const current=await readSelectiveBatchStatus(env,actor,{batchId:batch.batchId});
 assert.equal(current.cursor,1);assert.equal(current.phase,'completed');
});

test('dispatch reservation prevents concurrent commands for the same target revision',async()=>{
 const {env}=manualEnv(),started=await startedManual(env),base={target:'manual_refresh',jobId:started.jobId,
  expectedJobRevision:started.jobRevision,expectedExecutionRevision:started.executionRevision};
 await queueApprovedWorkDispatch(env,actor,{...base,idempotencyKey:'dispatch-manual-first-001'},{now});
 await assert.rejects(queueApprovedWorkDispatch(env,actor,{...base,idempotencyKey:'dispatch-manual-second-001'},{now}),/MI09_DISPATCH_IN_PROGRESS/);
});

test('operator pause and resume are signed, idempotent and do not process on pause',async()=>{
 const {env,queue}=manualEnv(),started=await startedManual(env),queued=await queueApprovedWorkDispatch(env,actor,{
  target:'manual_refresh',jobId:started.jobId,expectedJobRevision:started.jobRevision,
  expectedExecutionRevision:started.executionRevision,idempotencyKey:'dispatch-manual-control-001'
 },{now});
 const pauseInput={dispatchId:queued.dispatchId,expectedRevision:queued.revision,idempotencyKey:'pause-approved-001'};
 const paused=await controlApprovedWorkDispatch(env,actor,pauseInput,'pause',{now});
 assert.equal(paused.status,'paused');
 assert.deepEqual(await controlApprovedWorkDispatch(env,actor,pauseInput,'pause',{now}),paused);
 assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:1})).status,'paused');
 const resumed=await controlApprovedWorkDispatch(env,actor,{dispatchId:queued.dispatchId,expectedRevision:paused.revision,idempotencyKey:'resume-approved-001'},'resume',{now});
 assert.equal(resumed.status,'queued');assert.equal(queue.length,2);
 assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:2},manualOptions())).targetPhase,'completed');
});

test('ambiguous running delivery is reported unknown and requires reconciliation',async()=>{
 const {env}=manualEnv(),started=await startedManual(env),queued=await queueApprovedWorkDispatch(env,actor,{
  target:'manual_refresh',jobId:started.jobId,expectedJobRevision:started.jobRevision,
  expectedExecutionRevision:started.executionRevision,idempotencyKey:'dispatch-manual-unknown-001'
 },{now});
 let release,entered=false,calls=0;const gate=new Promise(resolve=>{release=resolve;});
 const options=manualOptions({processSource:async()=>{calls++;entered=true;await gate;return (await manualOptions()).processSource(env,{})}});
 const executing=executeApprovedWorkDispatch(env,{dispatchId:queued.dispatchId,deliveryAttempt:1},options);
 for(let i=0;i<100&&!entered;i++)await new Promise(resolve=>setTimeout(resolve,1));
 assert.equal(entered,true);
 const observed=await readApprovedWorkDispatchStatus(env,actor,{dispatchId:queued.dispatchId});
 assert.equal(observed.status,'outcome_unknown');
 await assert.rejects(reconcileApprovedWorkDispatch(env,actor,{dispatchId:queued.dispatchId,expectedRevision:observed.revision,idempotencyKey:'reconcile-running-001'},{now}),/MI09_DISPATCH_OUTCOME_UNRESOLVED/);
 assert.equal(calls,1);release();assert.equal((await executing).status,'completed');
});

test('Data Engine internal relay authenticates service binding and returns generic opaque status',async()=>{
 const dispatchId='dispatch_'+'a'.repeat(40),secret='fictional-mi09-bridge-secret-000000000000000000';
 const env={CHUCK_INTEL_BRIDGE_TOKEN:secret,CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-secret-for-approved-dispatch-tests-0000000000'};
 const request=authorization=>new Request('https://chuck.internal/v1/internal/mi09/approved-work-dispatch',{
  method:'POST',headers:{'content-type':'application/json','x-chuck-intel-secret':authorization},
  body:JSON.stringify({dispatchId,deliveryAttempt:1})
 });
 assert.equal((await dataWorker.fetch(request('wrong-secret'),env)).status,403);
 const response=await dataWorker.fetch(request(secret),env),result=await response.json();
 assert.equal(response.status,200);assert.equal(result.schema,'CHUCK_MI09_APPROVED_DISPATCH_STATUS/v1');
 assert.equal(result.status,'not_found');assert.equal(result.dispatchId,dispatchId);
});

test('queued and paused manual reservations deny competing direct advances but permit the approved owner',async()=>{
 const {env}=manualEnv(),started=await startedManual(env),command={jobId:started.jobId,
  expectedJobRevision:started.jobRevision,expectedExecutionRevision:started.executionRevision,idempotencyKey:'reserved-manual-command'};
 const ticket=await queueApprovedWorkDispatch(env,actor,{target:'manual_refresh',...command},{now});
 let calls=0;const options=manualOptions({processSource:async(...args)=>{calls++;return manualOptions().processSource(...args)}});
 await assert.rejects(advanceWorkspaceManualRefresh(env,actor,{...command,idempotencyKey:'competing-direct-command'},options),/MI09_DISPATCH_IN_PROGRESS/);
 const paused=await controlApprovedWorkDispatch(env,actor,{dispatchId:ticket.dispatchId,expectedRevision:ticket.revision,idempotencyKey:'reserved-manual-pause'},'pause',{now});
 await assert.rejects(advanceWorkspaceManualRefresh(env,actor,{...command,idempotencyKey:'competing-paused-command'},options),/MI09_DISPATCH_IN_PROGRESS/);
 assert.equal(calls,0);
 await controlApprovedWorkDispatch(env,actor,{dispatchId:ticket.dispatchId,expectedRevision:paused.revision,idempotencyKey:'reserved-manual-resume'},'resume',{now});
 assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},options)).status,'completed');
 assert.equal(calls,1);
});

test('queued and paused selective-batch reservations deny competing direct advancement',async()=>{
 const env=batchEnv();env.MI09C_QUEUE_DISPATCH_ENABLED='true';env.MI09C_DISPATCH_POLICY_JSON=policy();env.CHUCK_REQUEST_PIPELINE={send:async()=>{}};
 const options=batchOptions([row(1)]),preview=await discoverSelectiveSources(env,actor,{expectedDiscoveryRevision:null,limit:5,cursor:null},options);
 const batch=await startSelectiveBatch(env,actor,{previewToken:preview.receipt,selectedSources:preview.candidates,idempotencyKey:'reserved-batch-start'},options);
 const command={batchId:batch.batchId,expectedBatchRevision:batch.revision,expectedActiveJobRevision:null,idempotencyKey:'reserved-batch-command'};
 const ticket=await queueApprovedWorkDispatch(env,actor,{target:'selective_batch',...command},{now});
 await assert.rejects(advanceSelectiveBatch(env,actor,{...command,idempotencyKey:'direct-batch-command'},options),/MI09_DISPATCH_IN_PROGRESS/);
 const paused=await controlApprovedWorkDispatch(env,actor,{dispatchId:ticket.dispatchId,expectedRevision:ticket.revision,idempotencyKey:'reserved-batch-pause'},'pause',{now});
 await assert.rejects(advanceSelectiveBatch(env,actor,{...command,idempotencyKey:'direct-paused-batch'},options),/MI09_DISPATCH_IN_PROGRESS/);
 assert.equal((await readSelectiveBatchStatus(env,actor,{batchId:batch.batchId})).cursor,0);
 assert.equal(paused.status,'paused');
});

test('two-source batch reconciles an exact durable item receipt after outer ticket loss without processing again',async()=>{
 const env=batchEnv();env.MI09C_QUEUE_DISPATCH_ENABLED='true';env.MI09C_DISPATCH_POLICY_JSON=policy();env.CHUCK_REQUEST_PIPELINE={send:async()=>{}};
 const options=batchOptions([row(1),row(2)]),preview=await discoverSelectiveSources(env,actor,{expectedDiscoveryRevision:null,limit:5,cursor:null},options);
 const batch=await startSelectiveBatch(env,actor,{previewToken:preview.receipt,selectedSources:preview.candidates,idempotencyKey:'recover-two-source-start'},options);
 const ticket=await queueApprovedWorkDispatch(env,actor,{target:'selective_batch',batchId:batch.batchId,expectedBatchRevision:batch.revision,
  expectedActiveJobRevision:null,idempotencyKey:'recover-first-item'},{now});
 let calls=0,lost=false;const process=options.processSource;options.processSource=async(...args)=>{calls++;return process(...args)};
 env.CHUCK_CB_ARCHIVE.beforePut=async(key,body)=>{
  if(key.includes('/approved-work-dispatch/')&&key.endsWith('/head.json')&&(lost||JSON.parse(body).state.status==='completed')){
   lost=true;throw Error('INJECTED_OUTER_TICKET_FAILURE');
  }
 };
 await assert.rejects(executeApprovedWorkDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},options),/INJECTED_OUTER_TICKET_FAILURE/);
 env.CHUCK_CB_ARCHIVE.beforePut=null;
 const unknown=await readApprovedWorkDispatchStatus(env,actor,{dispatchId:ticket.dispatchId});assert.equal(unknown.status,'outcome_unknown');
 const control={dispatchId:ticket.dispatchId,expectedRevision:unknown.revision,idempotencyKey:'recover-first-control'};
 const recovered=await reconcileApprovedWorkDispatch(env,actor,control,{...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(recovered.status,'completed');assert.equal(recovered.targetPhase,'ready');assert.equal(recovered.targetCursor,1);assert.equal(calls,1);
 assert.deepEqual(await reconcileApprovedWorkDispatch(env,actor,control,options),recovered);
 const current=await readSelectiveBatchStatus(env,actor,{batchId:batch.batchId});
 const next=await queueApprovedWorkDispatch(env,actor,{target:'selective_batch',batchId:batch.batchId,expectedBatchRevision:current.revision,
  expectedActiveJobRevision:null,idempotencyKey:'recover-second-item'},{now});
 assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:next.dispatchId,deliveryAttempt:1},options)).targetPhase,'completed');
 assert.equal(calls,2);
});

test('manual reconciliation finishes a proven output suffix after lease release without another processor call',async()=>{
 const {env}=manualEnv(),started=await startedManual(env),ticket=await queueApprovedWorkDispatch(env,actor,{
  target:'manual_refresh',jobId:started.jobId,expectedJobRevision:started.jobRevision,
  expectedExecutionRevision:started.executionRevision,idempotencyKey:'manual-suffix-dispatch'
 },{now});
 let crashed=false,calls=0;const options=manualOptions({processSource:async(...args)=>{calls++;return manualOptions().processSource(...args)}});
 env.CHUCK_CB_ARCHIVE.beforePut=async(key,body)=>{
  const value=JSON.parse(body);
  if(value.schema==='CHUCK_MI09_JOB_HEAD/v1'&&value.state==='succeeded')crashed=true;
  if(crashed&&(value.schema==='CHUCK_MI09_JOB_HEAD/v1'||key.includes('/approved-work-dispatch/')))throw Error('INJECTED_AFTER_LEASE_RELEASE');
 };
 await assert.rejects(executeApprovedWorkDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},options),/INJECTED_AFTER_LEASE_RELEASE/);
 env.CHUCK_CB_ARCHIVE.beforePut=null;
 const before=await readWorkspaceManualRefreshStatus(env,actor,{jobId:started.jobId},options);
 assert.equal(before.phase,'output_committed');assert.equal(before.lease.status,'inactive');
 const unknown=await readApprovedWorkDispatchStatus(env,actor,{dispatchId:ticket.dispatchId});assert.equal(unknown.status,'outcome_unknown');
 const recovered=await reconcileApprovedWorkDispatch(env,actor,{dispatchId:ticket.dispatchId,expectedRevision:unknown.revision,idempotencyKey:'manual-suffix-reconcile'},
  {...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(recovered.status,'completed');assert.equal(recovered.targetPhase,'completed');assert.equal(calls,1);
 assert.equal((await readWorkspaceManualRefreshStatus(env,actor,{jobId:started.jobId},options)).phase,'completed');
});

test('manual suffix-only mode refuses ready work before acquiring a lease or entering the processor',async()=>{
 const {env}=manualEnv(),started=await startedManual(env);let calls=0;
 await assert.rejects(advanceWorkspaceManualRefresh(env,actor,{jobId:started.jobId,expectedJobRevision:started.jobRevision,
  expectedExecutionRevision:started.executionRevision,idempotencyKey:'suffix-mode-ready'},manualOptions({recoverOnly:true,processSource:async()=>{calls++;throw Error('MUST_NOT_PROCESS')}})),/MI09B_DURABLE_SUFFIX_UNAVAILABLE/);
 assert.equal(calls,0);assert.equal((await readWorkspaceManualRefreshStatus(env,actor,{jobId:started.jobId},manualOptions())).lease.status,'inactive');
});
