import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {createConnectedRefresh,transitionConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';
import {queueConnectedRefreshAdvance,executeConnectedRefreshDispatch,readConnectedRefreshDispatchStatus,pauseConnectedRefreshDispatch,resumeConnectedRefreshDispatch,reconcileConnectedRefreshDispatch,dispatchDueConnectedRefreshes} from '../src/features/intelligence/workspaceConnectedDispatch.js';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';
import dataWorker from '../src/data-engine-worker.js';

import {dispatchPolicy} from './support/mi09c3-policy.mjs';

const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}],policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]};
const meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'1'.repeat(40),revision:8,revisionHash:'2'.repeat(64)},sources:[{sourceId:'cb_'+'3'.repeat(40),sourceHash:'4'.repeat(64),sourceVersion:2,jobId:'job_'+'5'.repeat(40),workId:'6'.repeat(64),jobRevision:4,executionRevision:2}],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};

async function fixture(){
 const queue=[],env={CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-mi09c3-dispatch-signing-secret-000000000',MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',MI09C_DISPATCH_POLICY_JSON:dispatchPolicy(),CHUCK_REQUEST_PIPELINE:{send:async message=>queue.push(structuredClone(message))}};
 const refresh=await createConnectedRefresh(env,actor,{meta,idempotencyKey:'dispatch-refresh-001'});
 return {env,queue,refresh};
}
const command=(refreshId,key='approved-dispatch-001')=>({refreshId,expectedRevision:1,idempotencyKey:key});

test('MI09C dispatch is dark by default and creates only an opaque queue reference',async()=>{
 const f=await fixture();delete f.env.MI09C_QUEUE_DISPATCH_ENABLED;
 await assert.rejects(queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId)),/DISPATCH_DISABLED/);
 assert.equal(f.queue.length,0);
 f.env.MI09C_QUEUE_DISPATCH_ENABLED='true';
 const queued=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));
 assert.equal(queued.status,'queued');assert.equal(queued.attempts,0);assert.equal(f.queue.length,1);
 assert.deepEqual(Object.keys(f.queue[0]).sort(),['dispatchId','requestId','schema','type']);
 assert.equal(f.queue[0].schema,'chuck-request-pipeline-v1');assert.equal(f.queue[0].type,'MI09C_CONNECTED_REFRESH_DISPATCH');
 assert.equal(f.queue[0].requestId,queued.dispatchId);assert.equal(JSON.stringify(f.queue[0]).includes('source'),false);
 const repeated=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));
 assert.equal(repeated.dispatchId,queued.dispatchId);assert.equal(f.queue.length,2);
});

test('MI09C dispatch redelivery is idempotent and status exposes the committed checkpoint',async()=>{
 const f=await fixture(),queued=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));let calls=0;
 const options={advance:async(_env,_actor,input)=>{calls++;assert.deepEqual(input,command(f.refresh.refreshId));return transitionConnectedRefresh(_env,_actor,{...input,state:{phase:'graph_intent',graphJobId:'cg_'+'c'.repeat(40),graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'}})}};
 const first=await executeConnectedRefreshDispatch(f.env,{dispatchId:queued.dispatchId,deliveryAttempt:1},options);
 assert.equal(first.status,'completed');assert.equal(first.attempts,1);
 const replay=await executeConnectedRefreshDispatch(f.env,{dispatchId:queued.dispatchId,deliveryAttempt:2},options);
 assert.equal(replay.status,'completed');assert.equal(calls,1);
 const current=await readConnectedRefreshDispatchStatus(f.env,actor,{refreshId:f.refresh.refreshId});
 assert.equal(current.dispatchId,queued.dispatchId);assert.equal(current.resultPhase,'graph_intent');
});

test('MI09C missing signed ticket is reported as an unknown outcome, never success',async()=>{
 const f=await fixture(),queued=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));
 await f.env.CHUCK_CB_ARCHIVE.delete('workspace/v1/operations/connected-refresh-dispatch/client_private/bremer/items/'+queued.dispatchId+'/head.json');
 const status=await readConnectedRefreshDispatchStatus(f.env,actor,{refreshId:f.refresh.refreshId});
 assert.equal(status.status,'outcome_unknown');assert.equal(status.lastErrorCode,'dispatch_record_missing');
 assert.equal(status.expectedRevision,null);assert.equal(status.createdAt,null);assert.equal(status.updatedAt,null);
});

test('MI09C dispatch retries transient failures at most four times then quarantines',async()=>{
 const f=await fixture(),queued=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));let calls=0,now=new Date('2026-10-29T00:00:00.000Z');
 const options={advance:async()=>{calls++;throw Error('PRIVATE_ENGINE_HTTP_ERROR')}};
 for(let attempt=1;attempt<=3;attempt++){
  await assert.rejects(executeConnectedRefreshDispatch(f.env,{dispatchId:queued.dispatchId,deliveryAttempt:attempt},{...options,now}),/MI09C_DISPATCH_RETRY/);
  const status=await readConnectedRefreshDispatchStatus(f.env,actor,{refreshId:f.refresh.refreshId});
  assert.equal(status.attempts,attempt);now=new Date(Date.parse(status.retryAt)+1);
 }
 const last=await executeConnectedRefreshDispatch(f.env,{dispatchId:queued.dispatchId,deliveryAttempt:4},{...options,now});
 assert.equal(last.status,'quarantined');assert.equal(last.attempts,4);assert.equal(last.lastErrorCode,'retry_exhausted');assert.equal(calls,4);
});

test('MI09C dispatch pause, resume, and reconciliation are explicit and preserve receipts',async()=>{
 const f=await fixture(),queued=await queueConnectedRefreshAdvance(f.env,actor,command(f.refresh.refreshId));
 const paused=await pauseConnectedRefreshDispatch(f.env,actor,{dispatchId:queued.dispatchId,expectedRevision:queued.revision,idempotencyKey:'pause-dispatch-001',reasonCode:'safety_review'});
 assert.equal(paused.status,'paused');
 const ignored=await executeConnectedRefreshDispatch(f.env,{dispatchId:queued.dispatchId,deliveryAttempt:1},{advance:async()=>{throw Error('MUST_NOT_RUN')}});
 assert.equal(ignored.status,'paused');
 const resumed=await resumeConnectedRefreshDispatch(f.env,actor,{dispatchId:queued.dispatchId,expectedRevision:paused.revision,idempotencyKey:'resume-dispatch-001'});
 assert.equal(resumed.status,'queued');assert.equal(f.queue.length,2);
 const replayed=await reconcileConnectedRefreshDispatch(f.env,actor,{dispatchId:queued.dispatchId,expectedRevision:resumed.revision,idempotencyKey:'reconcile-dispatch-001'},{advance:async()=>{throw Error('MUST_NOT_RUN')}});
 assert.equal(replayed.status,'queued');
});

test('MI09C scheduled retry remains off unless its separate gate is enabled',async()=>{
 const f=await fixture();f.env.MI_SCHEDULED_DISPATCH_ENABLED='false';
 assert.deepEqual(await dispatchDueConnectedRefreshes(f.env),{dispatched:0,reason:'scheduled_dispatch_disabled'});
 assert.equal(f.queue.length,0);
});

test('MI09C LYNX gateway gates dispatch and returns only the approved dispatch status',async()=>{
 const f=await fixture(),writeToken=f.env.CHUCK_LYNX_WRITE_TOKEN;
 f.env.CHUCK_LYNX_WRITE_ENABLED='true';f.env.CHUCK_LYNX_READ_TOKEN='fictional-mi09c3-read-capability-000000000000';
 const input=command(f.refresh.refreshId),request=()=>new Request('https://chuck.internal/v1/lynx/bremer/workspace/connected-dispatch',{
  method:'POST',headers:{'content-type':'application/json','x-chuck-lynx-write-token':writeToken,
   'x-mi-actor-subject':actor.userId,'x-mi-actor-role':'reviewer'},body:JSON.stringify(input)
 });
 delete f.env.MI09C_QUEUE_DISPATCH_ENABLED;
 const disabled=await serveLynxWorkspace(request(),f.env);assert.equal(disabled.status,503);assert.equal(f.queue.length,0);
 f.env.MI09C_QUEUE_DISPATCH_ENABLED='true';
 const response=await serveLynxWorkspace(request(),f.env);assert.equal(response.status,200);
 const body=await response.json();assert.equal(body.dispatch.status,'queued');assert.equal(body.dispatch.attempts,0);
 assert.deepEqual(Object.keys(body.dispatch).sort(),['revision','revisionHash','attempts','createdAt','dispatchId','expectedRevision','lastErrorCode','maxAttempts','ok','resultPhase','resultRevision','retryAt','refreshId','schema','status','updatedAt'].sort());
 assert.equal(f.queue.length,1);assert.equal(JSON.stringify(body).includes('sourceHash'),false);
});

test('MI09C internal relay endpoint requires its service secret and validates opaque delivery',async()=>{
 const dispatchId='dispatch_'+'a'.repeat(40),secret='fictional-mi09c3-internal-secret-000000000';
 const env={CHUCK_INTEL_BRIDGE_TOKEN:secret,CHUCK_CB_ARCHIVE:new R2Mock()};
 const request=({headers={},body={dispatchId,deliveryAttempt:1}}={})=>new Request('https://chuck.internal/v1/internal/mi09/connected-refresh-dispatch',{
  method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)
 });
 assert.equal((await dataWorker.fetch(request({headers:{'x-chuck-intel-secret':'wrong'}}),env)).status,403);
 const invalid=await dataWorker.fetch(request({headers:{'x-chuck-intel-secret':secret},body:{dispatchId:'not-an-id',deliveryAttempt:1}}),env);
 assert.equal(invalid.status,400);
 const accepted=await dataWorker.fetch(request({headers:{'x-chuck-intel-secret':secret}}),env);
 assert.equal(accepted.status,200);assert.deepEqual(await accepted.json(),{ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status:'not_found',dispatchId});
});

test('MI09C scheduled handler scans only when both independent dispatch gates are enabled',async()=>{
 let listCalls=0;const bucket=new R2Mock(),list=bucket.list.bind(bucket);bucket.list=async options=>{listCalls++;return list(options)};
 const env={MI_SCHEDULED_DISPATCH_ENABLED:'false',MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',CHUCK_CB_ARCHIVE:bucket,CHUCK_LYNX_WRITE_TOKEN:'fictional-scheduler-signing-secret-000000000000'};
 await dataWorker.scheduled({},env);assert.equal(listCalls,0);
 env.MI_SCHEDULED_DISPATCH_ENABLED='true';await dataWorker.scheduled({},env);assert.equal(listCalls,1);
 env.MI09C_QUEUE_DISPATCH_ENABLED='false';await dataWorker.scheduled({},env);assert.equal(listCalls,1);
});
