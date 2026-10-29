import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {createConnectedRefresh,transitionConnectedRefresh} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';
import {queueConnectedRefreshAdvance,executeConnectedRefreshDispatch,readConnectedRefreshDispatchStatus} from '../src/features/intelligence/workspaceConnectedDispatch.js';
import {relayConnectedRefreshDispatch} from '../../chuck-automation/src/features/intelligence/workspaceDispatch.js';
import dataWorker from '../src/data-engine-worker.js';
import {dispatchPolicy} from './support/mi09c3-policy.mjs';
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}],policyVersion:'mi-08/v1',assessmentGrants:[{scopeKey:'client_private:bremer',permissions:['read','assessment.run']}]};
const meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'1'.repeat(40),revision:8,revisionHash:'2'.repeat(64)},sources:[{sourceId:'cb_'+'3'.repeat(40),sourceHash:'4'.repeat(64),sourceVersion:2,jobId:'job_'+'5'.repeat(40),workId:'6'.repeat(64),jobRevision:4,executionRevision:2}],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};
test('MI09C3 actual workerd R2 concurrent dispatch executes once and real relay replays the durable receipt',async()=>{
 const config=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('fictional-mi09c3')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});config.telemetry={enabled:false};const mf=new Miniflare(config);
 try{
  const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),secret='fictional-runtime-bridge-secret-0000000000000000',env={CHUCK_CB_ARCHIVE:bucket,CHUCK_LYNX_WRITE_TOKEN:'fictional-runtime-signing-secret-000000000000',CHUCK_INTEL_BRIDGE_TOKEN:secret,MI09C_CONNECTED_ENABLED:'true',MI09C_QUEUE_DISPATCH_ENABLED:'true',MI09C_DISPATCH_POLICY_JSON:dispatchPolicy(),CHUCK_REQUEST_PIPELINE:{send:async()=>{}}};
  const refresh=await createConnectedRefresh(env,actor,{meta,idempotencyKey:'runtime-refresh-start'}),command={refreshId:refresh.refreshId,expectedRevision:1,idempotencyKey:'runtime-dispatch-command'},ticket=await queueConnectedRefreshAdvance(env,actor,command);let engineEntries=0;
  const advance=async()=>{engineEntries++;return transitionConnectedRefresh(env,actor,{...command,state:{phase:'graph_intent',graphJobId:'cg_'+'c'.repeat(40),graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'}});};
  const outcomes=await Promise.allSettled([executeConnectedRefreshDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},{advance}),executeConnectedRefreshDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:2},{advance})]);
  assert.equal(engineEntries,1);assert(outcomes.some(r=>r.status==='fulfilled'&&r.value.status==='completed'));
  const result=await relayConnectedRefreshDispatch(ticket.dispatchId,{CHUCK_INTEL_BRIDGE_TOKEN:secret,DATA_ENGINE:{fetch:request=>dataWorker.fetch(request,env)}},{queueAttempt:3});assert.equal(result.status,'completed');assert.equal(engineEntries,1);
  const status=await readConnectedRefreshDispatchStatus(env,actor,{refreshId:refresh.refreshId});assert.equal(status.resultRevision,2);assert.equal(status.attempts,1);
 }finally{await mf.dispose();}
});
