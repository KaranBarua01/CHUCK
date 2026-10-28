import test from 'node:test';import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {actor,other,env,now,row,options as discoveryOptions} from './support/mi09c-fixtures.mjs';
import {discoverSelectiveSources} from '../src/features/intelligence/workspaceChangeDiscovery.js';
import {startSelectiveBatch,advanceSelectiveBatch,pauseSelectiveBatch,resumeSelectiveBatch,readSelectiveBatchStatus,reconcileSelectiveBatch} from '../src/features/intelligence/workspaceSelectiveBatch.js';
import {readWorkspaceLeaseStatus} from '../src/features/intelligence/workspaceCheckpoints.js';
import {advanceWorkspaceManualRefresh,readWorkspaceManualRefreshStatus} from '../src/features/intelligence/workspaceManualRefresh.js';

const scope={visibility:'client_private',clientId:'bremer'};
const result=(input)=>({ok:true,status:'processed',meetingId:input.meetingId,clientId:'bremer',sourceVersion:7,sourceHash:input.expectedHash,rulesetVersion:'1.0.0',processedKey:'intelligence/v1/bremer/'+input.meetingId+'/intelligence.json',runKey:'intelligence/v1/bremer/'+input.meetingId+'/runs/fictional.json',coverage:{source_line_count:4,accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}});
const opts=(rows,overrides={})=>({...discoveryOptions(rows),processSource:async(_env,p)=>result(p),...overrides});
const req={expectedDiscoveryRevision:null,limit:5,cursor:null};
async function ready(e,rows=[row(1),row(2)],key='batch-start-test-001',overrides={}){
 const options=opts(rows,overrides),p=await discoverSelectiveSources(e,actor,req,options);
 return {p,options,started:await startSelectiveBatch(e,actor,{previewToken:p.receipt,selectedSources:p.candidates,idempotencyKey:key},options)};
}
const advance=(b,key='batch-next-001')=>({batchId:b.batchId,expectedBatchRevision:b.revision,expectedActiveJobRevision:b.items?.[b.cursor]?.jobRevision??null,idempotencyKey:key});
const quota=e=>[...e.CHUCK_CB_ARCHIVE.objects.values()].map(x=>x.value).find(v=>v.schema==='CHUCK_MI09_QUOTA_HEAD/v1');
async function fenceBeforeLease(e,options,started,key){
 let injected=true;
 e.CHUCK_CB_ARCHIVE.beforePut=async (path,body)=>{
  if(injected&&path.includes('/leases/')&&path.endsWith('/head.json')&&String(body).includes('"action":"acquire"')){
   injected=false;throw Error('INJECTED_PRE_LEASE_CRASH');
  }
 };
 const command=advance(started,key);
 await assert.rejects(advanceSelectiveBatch(e,actor,command,options),/INJECTED_PRE_LEASE_CRASH/);
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 return {command,fenced:await advanceSelectiveBatch(e,actor,command,{...options,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}})};
}

test('start binds signed source selection and creates no admission until advance',async()=>{
 const e=env(),{p,options,started}=await ready(e);
 assert.equal(started.phase,'ready');assert.equal(started.total,2);assert.equal(quota(e),undefined);
 const replay=await startSelectiveBatch(e,actor,{previewToken:p.receipt,selectedSources:p.candidates,idempotencyKey:'batch-start-test-001'},{...options,now:new Date('2026-10-27T03:00:00.000Z')});
 assert.deepEqual(replay,started);
 await assert.rejects(startSelectiveBatch(e,other,{previewToken:p.receipt,selectedSources:p.candidates,idempotencyKey:'batch-start-other-001'},options),/MI09C_PREVIEW_ACTOR_MISMATCH/);
 await assert.rejects(startSelectiveBatch(e,actor,{previewToken:p.receipt,selectedSources:[p.candidates[1],p.candidates[0]],idempotencyKey:'batch-start-other-001'},options),/INVALID_MI09C_SELECTION/);
});

test('advance executes exactly one pinned Step9B source per click; exact replay is read only',async()=>{
 const e=env(),{options,started}=await ready(e);let runs=0;
 const o={...options,processSource:async(_e,p)=>{runs++;return result(p)}};
 const command=advance(started,'advance-source-one-001'),one=await advanceSelectiveBatch(e,actor,command,o);
 assert.equal(one.phase,'ready');assert.equal(one.cursor,1);assert.equal(one.items[0].phase,'completed');assert.equal(runs,1);assert.equal(quota(e).used,1);
 const replay=await advanceSelectiveBatch(e,actor,command,{...o,processSource:async()=>{throw Error('DUPLICATE_PROCESSOR_CALL')}});
 assert.equal(replay.cursor,1);assert.equal(runs,1);assert.equal(quota(e).used,1);
 const two=await advanceSelectiveBatch(e,actor,advance(one,'advance-source-two-001'),o);
 assert.equal(two.phase,'completed');assert.equal(two.cursor,2);assert.equal(quota(e).used,2);assert.equal(runs,2);
 const historical=await advanceSelectiveBatch(e,actor,command,o);
 assert.equal(historical.status,'replayed');assert.equal(historical.cursor,1);
 await assert.rejects(advanceSelectiveBatch(e,actor,{...command,expectedBatchRevision:99},o),/IDEMPOTENCY_CONFLICT/);

 assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'inactive');
 assert(!JSON.stringify(two).includes('processedKey'));assert(!JSON.stringify(two).includes('signature'));assert(!JSON.stringify(two).includes('actorId'));
});

test('crash after signed intent and quota/job admission recovers once using pinned Step9B receipt',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let injected=false,processed=0;
 e.CHUCK_CB_ARCHIVE.beforePut=async (key,body)=>{
  if(!injected&&key.includes('/batches/')&&key.endsWith('/head.json')&&String(body).includes('"phase":"started"')){
   injected=true;throw Error('INJECTED_POST_ADMISSION_CRASH');
  }
 };
 const command=advance(started,'advance-crash-stage-001'),o={...options,processSource:async(_e,p)=>{processed++;return result(p)}};
 await assert.rejects(advanceSelectiveBatch(e,actor,command,o),/INJECTED_POST_ADMISSION_CRASH/);
 assert.equal(quota(e).used,1);e.CHUCK_CB_ARCHIVE.beforePut=null;
 const done=await advanceSelectiveBatch(e,actor,command,{...o,now:new Date('2026-10-27T03:00:00.000Z')});
 assert.equal(done.phase,'completed');assert.equal(done.cursor,1);assert.equal(processed,1);assert.equal(quota(e).used,1);
});

test('crash after Step9B terminal checkpoint and lease release recovers batch projection without reprocessing',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let injected=false,processed=0;
 e.CHUCK_CB_ARCHIVE.beforePut=async (key,body)=>{
  if(!injected&&key.includes('/batches/')&&key.endsWith('/head.json')&&String(body).includes('"phase":"completed"')){
   injected=true;throw Error('INJECTED_POST_OUTPUT_CRASH');
  }
 };
 const command=advance(started,'advance-crash-output-001'),o={...options,processSource:async(_e,p)=>{processed++;return result(p)}};
 await assert.rejects(advanceSelectiveBatch(e,actor,command,o),/INJECTED_POST_OUTPUT_CRASH/);
 assert.equal(processed,1);assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'inactive');
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 const done=await advanceSelectiveBatch(e,actor,command,{...o,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
 assert.equal(done.phase,'completed');assert.equal(done.cursor,1);assert.equal(quota(e).used,1);
});

test('crash after batch execution claim but before Step9B lease is fenced for explicit operator recovery',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let injected=true,processed=0;
 e.CHUCK_CB_ARCHIVE.beforePut=async (key,body)=>{
  if(injected&&key.includes('/leases/')&&key.endsWith('/head.json')&&String(body).includes('"action":"acquire"')){
   injected=false;throw Error('INJECTED_PRE_LEASE_CRASH');
  }
 };
 const command=advance(started,'advance-crash-before-lease'),run={...options,processSource:async(_e,p)=>{processed++;return result(p)}};
 await assert.rejects(advanceSelectiveBatch(e,actor,command,run),/INJECTED_PRE_LEASE_CRASH/);
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'inactive');
 const fenced=await advanceSelectiveBatch(e,actor,command,{...run,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
 assert.equal(fenced.phase,'blocked');assert.equal(fenced.cursor,0);
 assert.equal(fenced.items[0].phase,'needs_operator');assert.equal(fenced.items[0].reasonCode,'operator_review');
 assert.equal(processed,0);assert.equal(quota(e).used,1);
});

test('explicit reconcile reaches a running execution claim and fences it without invoking the processor',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let injected=true,processed=0;
 e.CHUCK_CB_ARCHIVE.beforePut=async (key,body)=>{
  if(injected&&key.includes('/leases/')&&key.endsWith('/head.json')&&String(body).includes('"action":"acquire"')){
   injected=false;throw Error('INJECTED_PRE_LEASE_CRASH');
  }
 };
 await assert.rejects(advanceSelectiveBatch(e,actor,advance(started,'advance-running-reconcile'),
  {...options,processSource:async(_e,p)=>{processed++;return result(p)}}),/INJECTED_PRE_LEASE_CRASH/);
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 const running=await readSelectiveBatchStatus(e,actor,{batchId:started.batchId});
 assert.equal(running.phase,'running');assert.equal(running.items[0].phase,'executing');
 const reconciled=await reconcileSelectiveBatch(e,actor,{batchId:running.batchId,
  expectedBatchRevision:running.revision,idempotencyKey:'reconcile-running-claim'},
  {...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(reconciled.phase,'blocked');assert.equal(reconciled.items[0].phase,'needs_operator');
 assert.equal(reconciled.items[0].reasonCode,'operator_review');assert.equal(processed,0);assert.equal(quota(e).used,1);
});

test('operator reconcile records a nonterminal Step9B job without processing and exact replay is idempotent',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]),{fenced}=await fenceBeforeLease(e,options,started,'fence-nonterminal-job');
 const command={batchId:fenced.batchId,expectedBatchRevision:fenced.revision,idempotencyKey:'reconcile-nonterminal-job'};
 const reconciled=await reconcileSelectiveBatch(e,actor,command,{...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(reconciled.phase,'blocked');assert.equal(reconciled.items[0].phase,'needs_operator');
 assert.equal(reconciled.items[0].reasonCode,'operator_review');assert.equal(reconciled.revision,fenced.revision+1);
 const replay=await reconcileSelectiveBatch(e,actor,command,{...options,processSource:async()=>{throw Error('MUST_NOT_PROCESS')}});
 assert.equal(replay.revision,reconciled.revision);assert.equal(quota(e).used,1);
 await assert.rejects(reconcileSelectiveBatch(e,actor,{...command,expectedBatchRevision:command.expectedBatchRevision+1},options),/IDEMPOTENCY_CONFLICT/);
});

test('operator reconcile cannot reclaim an active Step9B lease',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]),{fenced}=await fenceBeforeLease(e,options,started,'fence-active-lease');
 const item=fenced.items[0];let release,entered;const gate=new Promise(ok=>release=ok),didEnter=new Promise(ok=>entered=ok);
 const manual=advanceWorkspaceManualRefresh(e,actor,{jobId:item.jobId,expectedJobRevision:item.jobRevision,
  expectedExecutionRevision:item.executionRevision,idempotencyKey:'manual-active-lease-check'},
  {...options,processSource:async(_e,p)=>{entered();await gate;return result(p)}});
 await didEnter;
 await assert.rejects(reconcileSelectiveBatch(e,actor,{batchId:fenced.batchId,expectedBatchRevision:fenced.revision,
  idempotencyKey:'reconcile-active-lease'},options),/MI09C_ACTIVE_LEASE/);
 release();await manual;
});

test('operator reconcile completes only a durable Step9B suffix and never re-enters the processor',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]),{fenced}=await fenceBeforeLease(e,options,started,'fence-durable-suffix');
 const item=fenced.items[0];let injected=true,runs=0;
 e.CHUCK_CB_ARCHIVE.beforePut=async (path,body)=>{
  if(injected&&path.startsWith('workspace/v1/operations/job_')&&path.endsWith('/manifest.json')&&String(body).includes('"state":"succeeded"')){
   injected=false;throw Error('INJECTED_DURABLE_SUFFIX_CRASH');
  }
 };
 await assert.rejects(advanceWorkspaceManualRefresh(e,actor,{jobId:item.jobId,expectedJobRevision:item.jobRevision,
  expectedExecutionRevision:item.executionRevision,idempotencyKey:'manual-create-durable-suffix'},
  {...options,processSource:async(_e,p)=>{runs++;return result(p)}}),/INJECTED_DURABLE_SUFFIX_CRASH/);
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 const observed=await readWorkspaceManualRefreshStatus(e,actor,{jobId:item.jobId},options);
 assert.equal(observed.phase,'output_committed');assert.equal(observed.lease.status,'inactive');assert.equal(runs,1);
 const command={batchId:fenced.batchId,expectedBatchRevision:fenced.revision,idempotencyKey:'reconcile-durable-suffix'};
 const completed=await reconcileSelectiveBatch(e,actor,command,{...options,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
 assert.equal(completed.phase,'completed');assert.equal(completed.cursor,1);assert.equal(completed.items[0].phase,'completed');assert.equal(runs,1);
 const replay=await reconcileSelectiveBatch(e,actor,command,{...options,processSource:async()=>{throw Error('MUST_NOT_REPROCESS')}});
 assert.equal(replay.revision,completed.revision);assert.equal(runs,1);assert.equal(quota(e).used,1);
});

test('competing batch advance commands cannot double admit one source',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);
 const results=await Promise.allSettled([
  advanceSelectiveBatch(e,actor,advance(started,'advance-one-racer'),options),
  advanceSelectiveBatch(e,actor,advance(started,'advance-two-racer'),options)
 ]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(quota(e).used,1);
});

test('pause and resume preserve earlier completed receipts without automatic extraction',async()=>{
 const e=env(),{options,started}=await ready(e);
 const first=await advanceSelectiveBatch(e,actor,advance(started,'advance-for-pause'),options);
 const paused=await pauseSelectiveBatch(e,actor,{batchId:first.batchId,expectedBatchRevision:first.revision,idempotencyKey:'pause-batch-001'},options);
 assert.equal(paused.phase,'paused');assert.equal(paused.cursor,1);
 await assert.rejects(advanceSelectiveBatch(e,actor,advance(paused,'advance-when-paused'),options),/MI09C_BATCH_PAUSED/);
 const resumed=await resumeSelectiveBatch(e,actor,{batchId:paused.batchId,expectedBatchRevision:paused.revision,idempotencyKey:'resume-batch-001'},options);
 assert.equal(resumed.phase,'ready');assert.equal(resumed.items[0].phase,'completed');assert.equal(quota(e).used,1);
 const done=await advanceSelectiveBatch(e,actor,advance(resumed,'advance-after-resume'),options);
 assert.equal(done.phase,'completed');assert.equal(quota(e).used,2);
});

test('source changes before admission or after processor run do not create false success',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let checks=0;
 const stale={...options,resolveSource:async(_e,p)=>{checks++;if(checks>2)throw Error('MI09B_SOURCE_NOT_CURRENT');return {meetingId:p.meetingId,sourceHash:p.expectedSourceHash,sourceVersion:p.sourceVersion,wouldReuseOutput:false}}};
 const value=await advanceSelectiveBatch(e,actor,advance(started,'advance-stale-001'),stale);
 assert.notEqual(value.phase,'completed');assert.equal(value.items[0].phase,'stale');assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'inactive');
});

test('five sources require five separate manual advances; no queue, Slack or public network',async()=>{
 const e={...env(),CHUCK_MI_QUEUE:{send(){throw Error('QUEUE_CALLED')}},SLACK:{fetch(){throw Error('SLACK_CALLED')}}};
 const rows=Array.from({length:5},(_,i)=>row(i+1)),{options,started}=await ready(e,rows);let b=started;
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('PUBLIC_FETCH_CALLED')};
 try{for(let i=0;i<5;i++){b=await advanceSelectiveBatch(e,actor,advance(b,'advance-five-'+i),options);assert.equal(b.cursor,i+1)}assert.equal(b.phase,'completed');assert.equal(quota(e).used,5);}finally{globalThis.fetch=original;}
});

test('24/25 daily quota allows one more batch admission and rejects competing additional source',async()=>{
 const e=env();const {previewWorkspaceManualRefresh,startWorkspaceManualRefresh}=await import('../src/features/intelligence/workspaceManualRefresh.js');
 // Each older Step9B admission is real, via its signed quota head and immutable claim, not a direct mock counter.
 for(let n=50;n<74;n++){
  const p={meetingId:row(n).id,expectedSourceHash:row(n).thread_hash,sourceVersion:7};
  const o=opts([row(n)]),preview=await previewWorkspaceManualRefresh(e,actor,p,o);
  await startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:'precharge-mi09c-'+n},o);
 }
 assert.equal(quota(e).used,24);
 const one=await ready(e,[row(1)],'batch-admission-one'),two=await ready(e,[row(2)],'batch-admission-two');
 assert.equal(quota(e).used,24);
 const a=await advanceSelectiveBatch(e,actor,advance(one.started,'last-slot-one'),one.options);
 assert.equal(a.phase,'completed');assert.equal(quota(e).used,25);
 await assert.rejects(advanceSelectiveBatch(e,actor,advance(two.started,'over-limit-two'),two.options),/MI09B_PREVIEW_QUOTA_STALE|DAILY_QUOTA_EXHAUSTED/);
 assert.equal(quota(e).used,25);
});

test('batch recovers exact Step9B start after quota commit but before job manifest head, without second charge',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let inject=true;
 e.CHUCK_CB_ARCHIVE.beforePut=async key=>{
  if(inject&&key.startsWith('workspace/v1/operations/job_')&&key.endsWith('/manifest.json')){inject=false;throw Error('INJECTED_JOB_HEAD_CRASH')}
 };
 const command=advance(started,'crash-job-manifest');
 await assert.rejects(advanceSelectiveBatch(e,actor,command,options),/INJECTED_JOB_HEAD_CRASH/);
 assert.equal(quota(e).used,1);
 e.CHUCK_CB_ARCHIVE.beforePut=null;
 const done=await advanceSelectiveBatch(e,actor,command,{...options,now:new Date('2026-10-27T03:00:00.000Z')});
 assert.equal(done.phase,'completed');assert.equal(quota(e).used,1);
});

test('transient Step9B pause resumes the same admitted job and succeeds on a new explicit attempt without recharging quota',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let count=0;
 const run={...options,processSource:async(_e,p)=>{count++;if(count===1)throw Error('HTTP_UNAVAILABLE_TEST');return result(p)}};
 const paused=await advanceSelectiveBatch(e,actor,advance(started,'transient-first-attempt'),run);
 assert.equal(paused.phase,'paused');assert.equal(paused.items[0].phase,'paused');assert.equal(paused.cursor,0);assert.equal(quota(e).used,1);
 const resumed=await resumeSelectiveBatch(e,actor,{batchId:paused.batchId,expectedBatchRevision:paused.revision,idempotencyKey:'resume-transient-source'},run);
 assert.equal(resumed.phase,'ready');assert.equal(resumed.cursor,0);assert.equal(resumed.items[0].phase,'started');
 const completed=await advanceSelectiveBatch(e,actor,advance(resumed,'transient-second-attempt'),run);
 assert.equal(completed.phase,'completed');assert.equal(completed.cursor,1);assert.equal(count,2);assert.equal(quota(e).used,1);
 assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'inactive');
});

test('simultaneous identical advance cannot enter Step9B processor twice under the same active lease',async()=>{
 const e=env(),{options,started}=await ready(e,[row(1)]);let release,entered;const gate=new Promise(ok=>release=ok),didEnter=new Promise(ok=>entered=ok);let calls=0;
 const o={...options,processSource:async(_e,p)=>{calls++;entered();await gate;return result(p)}};
 const cmd=advance(started,'simultaneous-same-command'),first=advanceSelectiveBatch(e,actor,cmd,o);
 await didEnter;
 const second=advanceSelectiveBatch(e,actor,cmd,o).then(value=>({status:'fulfilled',value}),reason=>({status:'rejected',reason}));
 await new Promise(resolve=>setTimeout(resolve,15));
 const observed=calls;
 release();const [firstDone,secondDone]=await Promise.all([first,second]);
 assert.equal(observed,1,'a second invocation entered the processor while the first still held its lease');
 assert.equal(secondDone.status,'rejected');
 assert.match(secondDone.reason.message,/MI09C_ACTIVE_LEASE|ACTIVE_JOB_LIMIT_REACHED|MI09C_BATCH_IN_PROGRESS/);
 assert.equal(calls,1);
});

test('MI09C1 input rejects idempotency keys too long for signed Step9B subcommands before batch creation',async()=>{
 const e=env(),options=opts([row(1)]),p=await discoverSelectiveSources(e,actor,req,options);
 await assert.rejects(startSelectiveBatch(e,actor,{previewToken:p.receipt,selectedSources:p.candidates,idempotencyKey:'k'.repeat(100)},options),/INVALID_MI09C_BATCH_START/);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
});
