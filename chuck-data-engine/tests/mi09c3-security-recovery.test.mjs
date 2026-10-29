import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {createConnectedRefresh,transitionConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';
import {queueConnectedRefreshAdvance,executeConnectedRefreshDispatch,pauseConnectedRefreshDispatch,dispatchDueConnectedRefreshes} from '../src/features/intelligence/workspaceConnectedDispatch.js';
import dataWorker from '../src/data-engine-worker.js';

const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}],policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]};
const meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'1'.repeat(40),revision:8,revisionHash:'2'.repeat(64)},sources:[{sourceId:'cb_'+'3'.repeat(40),sourceHash:'4'.repeat(64),sourceVersion:2,jobId:'job_'+'5'.repeat(40),workId:'6'.repeat(64),jobRevision:4,executionRevision:2}],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};
export function policy(userId=actor.userId){return JSON.stringify({schema:'CHUCK_MI09C3_DISPATCH_POLICY/v1',revision:'mi09c3-pilot-001',approvedBy:'U_'+'b'.repeat(32),approvedAt:'2026-10-28T00:00:00.000Z',expiresAt:'2027-01-01T00:00:00.000Z',actors:[{userId,scopeKey:'client_private:bremer',permissions:['source.review','assessment.run','dispatch.approve','dispatch.execute','dispatch.control']}]});}
async function fixture(){const env={CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-security-recovery-signing-secret-0000000',MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',MI09C_DISPATCH_POLICY_JSON:policy(),CHUCK_REQUEST_PIPELINE:{send:async()=>{}}},refresh=await createConnectedRefresh(env,actor,{meta,idempotencyKey:'security-recovery-start'});return {env,command:{refreshId:refresh.refreshId,expectedRevision:1,idempotencyKey:'security-recovery-command'}};}

test('MI09C3 absent current operational policy rejects dispatch before any queue send',async()=>{const f=await fixture();delete f.env.MI09C_DISPATCH_POLICY_JSON;await assert.rejects(queueConnectedRefreshAdvance(f.env,actor,f.command),/POLICY|AUTHORIZ/)});
test('MI09C3 queued authorizer revocation prevents engine invocation',async()=>{const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command);f.env.MI09C_DISPATCH_POLICY_JSON=policy('U_'+'c'.repeat(32));let called=0;const result=await executeConnectedRefreshDispatch(f.env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{advance:async()=>{called++;return {status:'replayed',revision:1,phase:'extraction_committed'}}});assert.equal(called,0);assert.equal(result.status,'quarantined');assert.equal(result.lastErrorCode,'rights_revoked')});
test('MI09C3 ticket head failure recovers stable immutable preparation without history conflict',async()=>{const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command);let failed=false;f.env.CHUCK_CB_ARCHIVE.beforePut=async(key,_body,opt)=>{if(!failed&&key.includes('connected-refresh-dispatch/')&&key.endsWith('/head.json')&&opt.onlyIf?.etagMatches){failed=true;throw Error('INJECTED_HEAD_FAILURE')}};const input={dispatchId:ticket.dispatchId,deliveryAttempt:1};await assert.rejects(executeConnectedRefreshDispatch(f.env,input,{now:new Date('2026-10-29T00:00:00.000Z')}),/INJECTED_HEAD_FAILURE/);await assert.doesNotReject(executeConnectedRefreshDispatch(f.env,{...input,deliveryAttempt:2},{now:new Date('2026-10-29T00:00:01.000Z')}))});
test('MI09C3 pause requires exact revision and a command idempotency key',async()=>{const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command);await assert.rejects(pauseConnectedRefreshDispatch(f.env,actor,{dispatchId:ticket.dispatchId,reasonCode:'operator_request'}),/INVALID/)});

test('MI09C3 exact pause retry returns its accepted control without extra history',async()=>{
 const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command),input={dispatchId:ticket.dispatchId,expectedRevision:ticket.revision,idempotencyKey:'pause-exact-retry',reasonCode:'operator_request'};
 const first=await pauseConnectedRefreshDispatch(f.env,actor,input),size=f.env.CHUCK_CB_ARCHIVE.objects.size,again=await pauseConnectedRefreshDispatch(f.env,actor,input);assert.deepEqual(again,first);assert.equal(f.env.CHUCK_CB_ARCHIVE.objects.size,size);
 await assert.rejects(pauseConnectedRefreshDispatch(f.env,actor,{...input,idempotencyKey:'different-stale-control'}),/STALE_REVISION/);
});
test('MI09C3 internal relay cancels a chunked body at the streaming byte cap',async()=>{
 let cancelled=false;const secret='fictional-stream-boundary-secret-0000000000000',body=new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(2048));},cancel(){cancelled=true}}),request=new Request('https://chuck.internal/v1/internal/mi09/connected-refresh-dispatch',{method:'POST',headers:{'content-type':'application/json','x-chuck-intel-secret':secret},body,duplex:'half'});
 const result=await dataWorker.fetch(request,{CHUCK_INTEL_BRIDGE_TOKEN:secret});assert.equal(result.status,413);assert.equal(cancelled,true);
});
test('MI09C3 failed dispatch does not prevent the preexisting cron cleanup',async()=>{
 let cleanup=0;const db={prepare(){return {bind(){return {}}}},async batch(items){cleanup++;assert.equal(items.length,5);}};
 await assert.rejects(dataWorker.scheduled({}, {MI_SCHEDULED_DISPATCH_ENABLED:'true',MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',CHUCK_INTEL_AUTO_PRUNE_ENABLED:'true',CHUCK_INTEL_ENABLED:'true',CHUCK_INTEL_RETENTION_DAYS:'90',CHUCK_INTEL_DB:db}),/MI09C_SCHEDULE_DISPATCH_UNAVAILABLE/);assert.equal(cleanup,1);
});

test('MI09C3 policy revocation during engine work blocks its downstream current-pointer write',async()=>{
 const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command);
 await executeConnectedRefreshDispatch(f.env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{advance:async executionEnv=>{f.env.MI09C_DISPATCH_POLICY_JSON=policy('U_'+'c'.repeat(32));await executionEnv.CHUCK_CB_ARCHIVE.put('fictional-derived-current.json',JSON.stringify({published:true}));return {status:'current',revision:2,phase:'graph_intent'}}});
 assert.equal(await f.env.CHUCK_CB_ARCHIVE.get('fictional-derived-current.json'),null);
});
test('MI09C3 same actor/key with a changed expected revision is an idempotency conflict',async()=>{
 const f=await fixture(),ticket=await queueConnectedRefreshAdvance(f.env,actor,f.command);
 await executeConnectedRefreshDispatch(f.env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{advance:async()=>transitionConnectedRefresh(f.env,actor,{...f.command,state:{phase:'graph_intent',graphJobId:'cg_'+'c'.repeat(40),graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'}})});
 await assert.rejects(queueConnectedRefreshAdvance(f.env,actor,{...f.command,expectedRevision:2}),/IDEMPOTENCY_CONFLICT/);
});
test('MI09C3 successful scheduled sends rotate fairly across delayed queued tickets',async()=>{
 const f=await fixture(),sent=[];f.env.CHUCK_REQUEST_PIPELINE.send=async m=>sent.push(m.dispatchId);await queueConnectedRefreshAdvance(f.env,actor,f.command);
 const another=await createConnectedRefresh(f.env,actor,{meta,idempotencyKey:'second-fair-refresh'});await queueConnectedRefreshAdvance(f.env,actor,{refreshId:another.refreshId,expectedRevision:1,idempotencyKey:'second-fair-dispatch'});sent.length=0;f.env.MI_SCHEDULED_DISPATCH_ENABLED='true';
 await dispatchDueConnectedRefreshes(f.env);await dispatchDueConnectedRefreshes(f.env);assert.equal(new Set(sent).size,2);
});
