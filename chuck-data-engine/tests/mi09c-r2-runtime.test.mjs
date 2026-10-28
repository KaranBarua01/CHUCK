import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {discoverSelectiveSources} from '../src/features/intelligence/workspaceChangeDiscovery.js';
import {advanceSelectiveBatch,reconcileSelectiveBatch,startSelectiveBatch} from '../src/features/intelligence/workspaceSelectiveBatch.js';
import {readWorkspaceLeaseStatus} from '../src/features/intelligence/workspaceCheckpoints.js';
import {advanceWorkspaceManualRefresh,readWorkspaceManualRefreshStatus} from '../src/features/intelligence/workspaceManualRefresh.js';

const actor={userId:'U_'+'d'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const scope={visibility:'client_private',clientId:'bremer'};
const now=new Date('2026-10-26T12:00:00.000Z');
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',
 permissionPolicyRevision:'mi-03-v1',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,
 externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,
 fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,
 activation:{sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false},
 approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const row=n=>({id:'cb_'+n.toString(16).padStart(40,'0'),thread_hash:(n+20).toString(16).padStart(64,'0'),source_version:7,
 client_id:'bremer',channel_id:'C0BMTE5G97D',completeness:'complete'});
const processed=input=>({ok:true,status:'processed',meetingId:input.meetingId,clientId:'bremer',sourceVersion:7,
 sourceHash:input.expectedHash,rulesetVersion:'1.0.0',processedKey:'intelligence/v1/bremer/'+input.meetingId+'/intelligence.json',
 runKey:'intelligence/v1/bremer/'+input.meetingId+'/runs/fictional-runtime.json',coverage:{source_line_count:4,
 accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}});

function runtimeOptions(rows,overrides={}){return {now,listRows:async(after,limit)=>rows.filter(x=>x.id>after).slice(0,limit),
 resolveSource:async(_env,pin)=>({meetingId:pin.meetingId,sourceHash:pin.expectedSourceHash,sourceVersion:pin.sourceVersion,wouldReuseOutput:false}),
 processSource:async(_env,input)=>processed(input),...overrides};}
function mfOptions(){const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('mi09c fixture')}}",
 compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});options.telemetry={enabled:false};return options;}
async function setup(){const mf=new Miniflare(mfOptions()),bucket=await mf.getR2Bucket('CHUCK_CB_ARCHIVE');return {mf,bucket,env:{
 CHUCK_CB_ARCHIVE:bucket,CHUCK_LYNX_WRITE_TOKEN:'fictional-mi09c-runtime-signing-secret-000000000',
 CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_EXTRACTION_ENABLED:'true',MI09C_SELECTIVE_BATCH_ENABLED:'true'}};}
async function start(env,rows,key){const options=runtimeOptions(rows),preview=await discoverSelectiveSources(env,actor,
 {expectedDiscoveryRevision:null,limit:5,cursor:null},options);const batch=await startSelectiveBatch(env,actor,
 {previewToken:preview.receipt,selectedSources:preview.candidates,idempotencyKey:key},options);return {batch,options};}
const command=(batch,key)=>({batchId:batch.batchId,expectedBatchRevision:batch.revision,
 expectedActiveJobRevision:batch.items[batch.cursor]?.jobRevision??null,idempotencyKey:key});
function wrapped(bucket,fail){return {get:(...args)=>bucket.get(...args),head:(...args)=>bucket.head(...args),
 list:(...args)=>bucket.list(...args),delete:(...args)=>bucket.delete(...args),put:async(key,body,options)=>{
  if(await fail(key,String(body),options))throw Error('INJECTED_RUNTIME_CRASH');return bucket.put(key,body,options);
 }};}
async function fenceBeforeLease(env,bucket,batch,options,key){let injected=false;
 env.CHUCK_CB_ARCHIVE=wrapped(bucket,async path=>{if(!injected&&path.includes('/leases/')&&path.endsWith('/head.json')){injected=true;return true}return false});
 const input=command(batch,key);await assert.rejects(advanceSelectiveBatch(env,actor,input,options),/INJECTED_RUNTIME_CRASH/);
 env.CHUCK_CB_ARCHIVE=bucket;const fenced=await advanceSelectiveBatch(env,actor,input,{...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(fenced.phase,'blocked');assert.equal(fenced.items[0].phase,'needs_operator');return fenced;}

test('MI09C1 actual workerd R2 enforces concurrent batch CAS, stale revisions, immutable history and exact replay',async()=>{
 const {mf,bucket,env}=await setup();
 try{
  const {batch,options}=await start(env,[row(1),row(2)],'runtime-concurrent-batch');
  const inputs=[command(batch,'runtime-racer-one'),command(batch,'runtime-racer-two')];
  const outcomes=await Promise.allSettled(inputs.map(input=>advanceSelectiveBatch(env,actor,input,options)));
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
  const winner=outcomes.findIndex(x=>x.status==='fulfilled'),result=outcomes[winner].value;
  assert.equal(result.cursor,1);assert.equal(result.items[0].phase,'completed');
  const replay=await advanceSelectiveBatch(env,actor,inputs[winner],{...options,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
  assert.equal(replay.cursor,1);
  await assert.rejects(advanceSelectiveBatch(env,actor,{...inputs[winner],expectedBatchRevision:99},options),/IDEMPOTENCY_CONFLICT/);
  await assert.rejects(advanceSelectiveBatch(env,actor,{...command(batch,'runtime-stale-revision'),expectedBatchRevision:batch.revision},options),/STALE_REVISION/);
  const history=await bucket.list({prefix:`workspace/v1/operations/batches/client_private/bremer/${batch.batchId}/history/`});
  assert(history.objects.length>=5,'signed immutable batch revisions were not persisted in actual R2');
 }finally{await mf.dispose();}
});

test('MI09C1 actual workerd R2 fences pre-lease crashes, refuses active reclaim and reconciles only durable suffixes',async()=>{
 const {mf,bucket,env}=await setup();
 try{
  const first=await start(env,[row(3)],'runtime-active-recovery'),fenced=await fenceBeforeLease(env,bucket,first.batch,first.options,'runtime-fence-active');
  const item=fenced.items[0];let release,entered;const gate=new Promise(ok=>release=ok),didEnter=new Promise(ok=>entered=ok);
  const manual=advanceWorkspaceManualRefresh(env,actor,{jobId:item.jobId,expectedJobRevision:item.jobRevision,
   expectedExecutionRevision:item.executionRevision,idempotencyKey:'runtime-manual-active'},
   {...first.options,processSource:async(_env,input)=>{entered();await gate;return processed(input)}});
  await didEnter;assert.equal((await readWorkspaceLeaseStatus(env,actor,{scope})).status,'active');
  await assert.rejects(reconcileSelectiveBatch(env,actor,{batchId:fenced.batchId,expectedBatchRevision:fenced.revision,
   idempotencyKey:'runtime-reconcile-active'},first.options),/MI09C_ACTIVE_LEASE/);
  release();await manual;
  const completed=await reconcileSelectiveBatch(env,actor,{batchId:fenced.batchId,expectedBatchRevision:fenced.revision,
   idempotencyKey:'runtime-reconcile-terminal'},first.options);
  assert.equal(completed.phase,'completed');assert.equal(completed.cursor,1);

  const second=await start(env,[row(4)],'runtime-suffix-recovery'),fencedSuffix=await fenceBeforeLease(env,bucket,second.batch,second.options,'runtime-fence-suffix');
  const suffixItem=fencedSuffix.items[0];let injected=false,runs=0;
  env.CHUCK_CB_ARCHIVE=wrapped(bucket,async(path,body)=>{if(!injected&&path.startsWith('workspace/v1/operations/job_')&&
   path.endsWith('/manifest.json')&&body.includes('"state":"succeeded"')){injected=true;return true}return false});
  await assert.rejects(advanceWorkspaceManualRefresh(env,actor,{jobId:suffixItem.jobId,expectedJobRevision:suffixItem.jobRevision,
   expectedExecutionRevision:suffixItem.executionRevision,idempotencyKey:'runtime-manual-suffix'},
   {...second.options,processSource:async(_env,input)=>{runs++;return processed(input)}}),/INJECTED_RUNTIME_CRASH/);
  env.CHUCK_CB_ARCHIVE=bucket;
  const observed=await readWorkspaceManualRefreshStatus(env,actor,{jobId:suffixItem.jobId},second.options);
  assert.equal(observed.phase,'output_committed');assert.equal(observed.lease.status,'inactive');assert.equal(runs,1);
  const reconcile={batchId:fencedSuffix.batchId,expectedBatchRevision:fencedSuffix.revision,idempotencyKey:'runtime-reconcile-suffix'};
  const suffixDone=await reconcileSelectiveBatch(env,actor,reconcile,{...second.options,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
  assert.equal(suffixDone.phase,'completed');assert.equal(suffixDone.cursor,1);assert.equal(runs,1);
  assert.equal((await reconcileSelectiveBatch(env,actor,reconcile,second.options)).revision,suffixDone.revision);
 }finally{await mf.dispose();}
});
