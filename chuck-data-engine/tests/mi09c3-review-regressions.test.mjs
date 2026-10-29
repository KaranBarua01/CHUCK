// Read-only review probes against fictional storage; product checkouts are not edited.
import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {createConnectedRefresh,transitionConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';
import {startConnectedRefresh,advanceConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefresh.js';
import {queueConnectedRefreshAdvance,executeConnectedRefreshDispatch,dispatchDueConnectedRefreshes} from '../src/features/intelligence/workspaceConnectedDispatch.js';
import {handleRequestPipelineQueue} from '../../chuck-automation/src/infrastructure/requestPipeline.js';
import {dispatchPolicy} from './support/mi09c3-policy.mjs';

const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}],policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]};
const meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'1'.repeat(40),revision:8,revisionHash:'2'.repeat(64)},sources:[{sourceId:'cb_'+'3'.repeat(40),sourceHash:'4'.repeat(64),sourceVersion:2,jobId:'job_'+'5'.repeat(40),workId:'6'.repeat(64),jobRevision:4,executionRevision:2}],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};
function env(){return {CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-review-secret-not-production-000000000000',MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',MI09C_DISPATCH_POLICY_JSON:dispatchPolicy(),CHUCK_REQUEST_PIPELINE:{send:async()=>{}}};}
async function fixture(){const e=env(),refresh=await createConnectedRefresh(e,actor,{meta,idempotencyKey:'review-refresh-start'}),command={refreshId:refresh.refreshId,expectedRevision:1,idempotencyKey:'review-dispatch-command'},ticket=await queueConnectedRefreshAdvance(e,actor,command);return {e,refresh,command,ticket};}

test('review: published graph suffix recovers without an undeclared-variable exception',async()=>{
 const e=env(),source={...meta.sources[0],phase:'completed'},batch={batchId:meta.batch.batchId,actorId:actor.userId,revision:8,revisionHash:meta.batch.revisionHash,state:{phase:'completed',cursor:1,items:[source]}},progress={savedParts:0,folds:0,published:false},jobId='cg_'+'c'.repeat(40);
 const options={readBatch:async()=>batch,loadGraph:async()=>progress.published?{pointer:{jobId,graphHash:'d'.repeat(64)}}:null,startGraph:async()=>({jobId}),graphStatus:async()=>({...progress,jobId}),advanceGraph:async()=>{throw Error('MUST_NOT_RECOMPUTE')}};
 let current=await startConnectedRefresh(e,actor,{batchId:batch.batchId,idempotencyKey:'review-graph-start'},options);
 current=await advanceConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'review-graph-intent'},options);
 progress.savedParts=1;progress.published=true;
 await assert.doesNotReject(advanceConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:current.revision,idempotencyKey:'review-graph-recover'},options));
});

test('review: retry after dispatch history creation and failed head publication recovers',async()=>{
 const {e,ticket}=await fixture();let failed=false;
 e.CHUCK_CB_ARCHIVE.beforePut=async(key,_body,options)=>{if(!failed&&key.includes('connected-refresh-dispatch/')&&key.endsWith('/head.json')&&options.onlyIf?.etagMatches){failed=true;throw Error('INJECTED_REVIEW_HEAD_FAILURE')}};
 const delivery={dispatchId:ticket.dispatchId,deliveryAttempt:1},advance=async()=>({status:'replayed',revision:1,phase:'extraction_committed'});
 await assert.rejects(executeConnectedRefreshDispatch(e,delivery,{advance,now:new Date('2026-10-29T00:00:00.000Z')}),/INJECTED_REVIEW_HEAD_FAILURE/);
 await assert.doesNotReject(executeConnectedRefreshDispatch(e,{...delivery,deliveryAttempt:2},{advance,now:new Date('2026-10-29T00:00:01.000Z')}));
});

test('review: exact queue-command replay after downstream commit returns its original ticket',async()=>{
 const {e,command,ticket}=await fixture();
 const advance=async()=>transitionConnectedRefresh(e,actor,{...command,state:{phase:'graph_intent',graphJobId:'cg_'+'c'.repeat(40),graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'}});
 const result=await executeConnectedRefreshDispatch(e,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{advance});assert.equal(result.status,'completed');
 await assert.doesNotReject(queueConnectedRefreshAdvance(e,actor,command));
});

test('review: unrelated Circleback retry minimum stays at its existing sixty seconds',async()=>{
 let delay;await handleRequestPipelineQueue({messages:[{body:{schema:'chuck-request-pipeline-v1',type:'CIRCLEBACK_CAPTURE',requestId:'fictional-review'},attempts:1,retry:({delaySeconds})=>{delay=delaySeconds}}]}, {}, null,{processCirclebackCapture:async()=>{const error=Error('FICTIONAL_TRANSIENT');error.retryAfterSeconds=5;throw error}});
 assert.equal(delay,60);
});

test('review: due scheduler reaches a valid due ticket after existing historical objects',async()=>{
 const {e,ticket}=await fixture();let now=new Date('2026-10-29T00:00:00.000Z');
 await assert.rejects(executeConnectedRefreshDispatch(e,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{now,advance:async()=>{throw Error('PRIVATE_ENGINE_HTTP_ERROR')}}),/MI09C_DISPATCH_RETRY/);
 // Earlier dispatch histories can legitimately occupy the first listed page.
 for(let i=0;i<100;i++)await e.CHUCK_CB_ARCHIVE.put('workspace/v1/operations/connected-refresh-dispatch/client_private/bremer/items/dispatch_'+('0'.repeat(40))+'/history/'+String(i+1).padStart(6,'0')+'.json','{}');
 e.MI_SCHEDULED_DISPATCH_ENABLED='true';now=new Date('2026-10-29T01:00:00.000Z');
 let result=await dispatchDueConnectedRefreshes(e,{now});if(result.dispatched===0)result=await dispatchDueConnectedRefreshes(e,{now});assert.equal(result.dispatched,1);
});

test('review: expiry alone cannot admit a second engine while the first is still running',async()=>{
 const e=env(),source={...meta.sources[0],phase:'completed'},batch={batchId:meta.batch.batchId,actorId:actor.userId,revision:8,revisionHash:meta.batch.revisionHash,state:{phase:'completed',cursor:1,items:[source]}};
 let entered,release,calls=0;const engineEntered=new Promise(resolve=>{entered=resolve}),engineRelease=new Promise(resolve=>{release=resolve});
 const options={readBatch:async()=>batch,loadGraph:async()=>null,startGraph:async()=>{calls++;if(calls===1){entered();await engineRelease;}return {jobId:'cg_'+'c'.repeat(40)};},now:new Date('2026-10-29T00:00:00.000Z')};
 const current=await startConnectedRefresh(e,actor,{batchId:batch.batchId,idempotencyKey:'review-expiry-start'},options);
 const first=advanceConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'review-active-first'},options);
 // Attach rejection handling before another invocation can advance the head.
 const firstObserved=first.then(value=>({value}),error=>({error}));await engineEntered;
 await assert.rejects(advanceConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'review-active-second'},{...options,now:new Date('2026-10-29T00:02:01.000Z')}),/MI09C_ACTIVE_LEASE/);
 release();await firstObserved;assert.equal(calls,1);
});

test('review: a head advanced before lease acquisition cannot enter the engine from an old snapshot',async()=>{
 const e=env(),batch={batchId:meta.batch.batchId,actorId:actor.userId,revision:8,revisionHash:meta.batch.revisionHash,state:{phase:'completed',cursor:1,items:[{...meta.sources[0],phase:'completed'}]}};let calls=0,changed=false;
 const options={readBatch:async()=>batch,loadGraph:async()=>null,startGraph:async()=>{calls++;return {jobId:'cg_'+'c'.repeat(40)}}},current=await startConnectedRefresh(e,actor,{batchId:batch.batchId,idempotencyKey:'fresh-snapshot-start'},options);
 e.CHUCK_CB_ARCHIVE.beforePut=async key=>{if(!changed&&key.endsWith('scope-command-lease.json')){changed=true;await transitionConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'already-committed-other',state:{phase:'graph_intent',graphJobId:'cg_'+'d'.repeat(40),graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'}})}};
 await assert.rejects(advanceConnectedRefresh(e,actor,{refreshId:current.refreshId,expectedRevision:1,idempotencyKey:'old-snapshot-command'},options),/STALE_REVISION/);assert.equal(calls,0);
});
