import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {actor,env as fixtureEnv,row,options as fixtureOptions} from './support/mi09c-fixtures.mjs';
import {dispatchPolicy} from './support/mi09c3-policy.mjs';
import {discoverSelectiveSources} from '../src/features/intelligence/workspaceChangeDiscovery.js';
import {startSelectiveBatch,advanceSelectiveBatch,readSelectiveBatchStatus} from '../src/features/intelligence/workspaceSelectiveBatch.js';
import {queueApprovedWorkDispatch,executeApprovedWorkDispatch,readApprovedWorkDispatchStatus,reconcileApprovedWorkDispatch} from '../src/features/intelligence/workspaceApprovedDispatch.js';

test('MI09C3 actual R2 enforces reserved ownership and recovers a durable batch item without reexecution',async()=>{
 const config=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('fictional approved dispatch fixture')}}",
  compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});config.telemetry={enabled:false};
 const mf=new Miniflare(config);
 try{
  const bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),env=fixtureEnv(),counts={get:0,head:0,list:0,put:0,delete:0};let lost=false,fail=false,calls=0;
  const archive={};for(const method of Object.keys(counts))archive[method]=async(...args)=>{
   counts[method]++;
   if(method==='put'&&fail&&args[0].includes('/approved-work-dispatch/')&&args[0].endsWith('/head.json')&&
    (lost||JSON.parse(String(args[1])).state.status==='completed')){lost=true;throw Error('INJECTED_RUNTIME_TICKET_LOSS')}
   return bucket[method](...args);
  };
  env.CHUCK_CB_ARCHIVE=archive;env.MI09C_QUEUE_DISPATCH_ENABLED='true';env.MI09C_DISPATCH_POLICY_JSON=dispatchPolicy(actor.userId);
  env.CHUCK_REQUEST_PIPELINE={send:async()=>{}};
  const now=new Date('2026-10-29T12:00:00.000Z'),options={...fixtureOptions([row(1),row(2)]),now,
   processSource:async(_env,input)=>{calls++;return {ok:true,status:'processed',meetingId:input.meetingId,clientId:'bremer',sourceVersion:7,
    sourceHash:input.expectedHash,rulesetVersion:'1.0.0',processedKey:`intelligence/v1/bremer/${input.meetingId}/intelligence.json`,
    runKey:`intelligence/v1/bremer/${input.meetingId}/runs/fictional-runtime.json`,coverage:{source_line_count:4,accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}}}
  };
  const preview=await discoverSelectiveSources(env,actor,{expectedDiscoveryRevision:null,limit:5,cursor:null},options);
  const batch=await startSelectiveBatch(env,actor,{previewToken:preview.receipt,selectedSources:preview.candidates,idempotencyKey:'runtime-approved-batch'},options);
  const input={batchId:batch.batchId,expectedBatchRevision:batch.revision,expectedActiveJobRevision:null,idempotencyKey:'runtime-approved-first'};
  const ticket=await queueApprovedWorkDispatch(env,actor,{target:'selective_batch',...input},{now});
  await assert.rejects(advanceSelectiveBatch(env,actor,{...input,idempotencyKey:'runtime-competing-direct'},options),/MI09_DISPATCH_IN_PROGRESS/);
  assert.equal(calls,0);fail=true;
  await assert.rejects(executeApprovedWorkDispatch(env,{dispatchId:ticket.dispatchId,deliveryAttempt:1},options),/INJECTED_RUNTIME_TICKET_LOSS/);
  fail=false;assert.equal(calls,1);
  const unknown=await readApprovedWorkDispatchStatus(env,actor,{dispatchId:ticket.dispatchId});assert.equal(unknown.status,'outcome_unknown');
  const repaired=await reconcileApprovedWorkDispatch(env,actor,{dispatchId:ticket.dispatchId,expectedRevision:unknown.revision,idempotencyKey:'runtime-approved-reconcile'},
   {...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
  assert.equal(repaired.status,'completed');assert.equal(repaired.targetCursor,1);assert.equal(calls,1);
  const current=await readSelectiveBatchStatus(env,actor,{batchId:batch.batchId});
  const next=await queueApprovedWorkDispatch(env,actor,{target:'selective_batch',batchId:batch.batchId,expectedBatchRevision:current.revision,
   expectedActiveJobRevision:null,idempotencyKey:'runtime-approved-second'},{now});
  assert.equal((await executeApprovedWorkDispatch(env,{dispatchId:next.dispatchId,deliveryAttempt:1},options)).targetPhase,'completed');
  assert.equal(calls,2);console.log(JSON.stringify({r2Operations:counts,processorCalls:calls,productionResourcesTouched:0}));
 }finally{await mf.dispose();}
});
