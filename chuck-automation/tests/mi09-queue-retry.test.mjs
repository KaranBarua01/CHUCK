import test from 'node:test';
import assert from 'node:assert/strict';
import {handleRequestPipelineMessage,handleRequestPipelineQueue} from '../src/infrastructure/requestPipeline.js';
import {relayConnectedRefreshDispatch} from '../src/features/intelligence/workspaceDispatch.js';

const dispatchId='dispatch_'+'a'.repeat(40),schema='chuck-request-pipeline-v1';
const envelope={schema,type:'MI09C_CONNECTED_REFRESH_DISPATCH',requestId:dispatchId,dispatchId};

test('MI09C dispatch messages relay only an opaque reference and queue attempt',async()=>{
 let observed;
 const result=await handleRequestPipelineMessage(envelope,{},{},{relayConnectedRefreshDispatch:async(...args)=>{observed=args;return {status:'completed',dispatchId}}},{queueAttempt:3});
 assert.deepEqual(result,{status:'completed',dispatchId});
 assert.deepEqual(observed,[dispatchId,{}, {queueAttempt:3}]);
});

test('MI09C dispatch queue contract rejects private or extra message fields',async()=>{
 let calls=0;
 await assert.rejects(handleRequestPipelineMessage({...envelope,sourceText:'private'},{},{},{relayConnectedRefreshDispatch:async()=>{calls++}}),/INVALID_MI09C_DISPATCH_MESSAGE/);
 assert.equal(calls,0);
});

test('MI09C dispatch failures honor bounded server retry delays',async()=>{
 let retry;
 await handleRequestPipelineQueue({messages:[{body:envelope,attempts:2,retry:options=>{retry=options}}]}, {}, null,{
  relayConnectedRefreshDispatch:async()=>{const error=Error('MI09C_DISPATCH_RETRY');error.retryAfterSeconds=301;throw error;}
 });
 assert.deepEqual(retry,{delaySeconds:301});
});

test('MI09C Automation relay uses the existing Data Engine service binding and opaque body',async()=>{
 let request;
 const env={CHUCK_INTEL_BRIDGE_TOKEN:'fictional-mi09c-bridge-secret-'.padEnd(48,'x'),DATA_ENGINE:{fetch:async value=>{request=value;return Response.json({ok:true,schema:'CHUCK_MI09C2_DISPATCH_STATUS/v1',status:'completed',dispatchId})}}};
 const result=await relayConnectedRefreshDispatch(dispatchId,env,{queueAttempt:2});
 assert.deepEqual(result,{status:'completed',dispatchId});
 assert.equal(request.url,'https://chuck-data-engine.internal/v1/internal/mi09/connected-refresh-dispatch');
 assert.deepEqual(await request.json(),{dispatchId,deliveryAttempt:2});
 assert.equal(request.headers.get('x-chuck-intel-secret'),env.CHUCK_INTEL_BRIDGE_TOKEN);
});
