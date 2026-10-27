import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {admitWorkspaceWork,createWorkspaceJob,inspectWorkspaceJobExecution,recordWorkspaceCheckpoint} from '../src/features/intelligence/workspaceCheckpoints.js';
import {createManualExecution,readManualExecution,recordManualExecution} from '../src/features/intelligence/workspaceManualLedger.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes';
const scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'mi-03-v1',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_EXTRACTION_ENABLED:'true'});
const work=()=>({schema:'CHUCK_MI09_WORK/v1',scope,sourceDomain:'internal',sourceId:'cb_'+'1'.repeat(40),expectedSourceHash:'2'.repeat(64),sourceVersion:7,operation:'extract',parserExtractorVersion:'ci-deterministic-1.0.0',rulebookVersion:null,permissionPolicyRevision:'mi-03-v1',originatingApprovedRequestId:'req_'+'3'.repeat(40)});
const at=minute=>new Date(`2026-10-26T12:${String(minute).padStart(2,'0')}:00.000Z`);
const usage=(overrides={})=>({r2Reads:0,r2Writes:0,d1RowsRead:0,d1RowsWritten:0,cpuMilliseconds:0,...overrides});
const output={schema:'CHUCK_MI09_PROCESSOR_RECEIPT/v1',status:'processed',sourceId:'cb_'+'1'.repeat(40),sourceHash:'2'.repeat(64),sourceVersion:7,rulesetVersion:'1.0.0',coverage:{source_line_count:8,accounted_line_count:8,classified_line_count:5,unclassified_line_count:1,structural_line_count:2}};

async function setup(){
  const e=env(),item=work(),admission=await admitWorkspaceWork(e,actor,{work:item,expectedRevision:0,changedRevisions:1},{now:at(0)});
  const job=await createWorkspaceJob(e,actor,{work:item,admission});
  const manual=await createManualExecution(e,actor,{scope,jobId:job.jobId,idempotencyKey:'manual-create-001'},{now:at(1)});
  return {e,item,job,manual};
}
async function jobCheckpoint(e,job,state,expectedRevision,key,progress={changedMeetingRevisions:0,externalFetches:0,retryCount:0}){
  return recordWorkspaceCheckpoint(e,actor,{scope,jobId:job.jobId,expectedRevision,idempotencyKey:key,state,progress},{now:at(expectedRevision+2)});
}
async function transition(e,job,expectedRevision,idempotencyKey,phase,attempt,checkpoint,overrides={}){
  const checkpointRef={revision:checkpoint.revision,revisionHash:checkpoint.revisionHash,state:checkpoint.state};
  return recordManualExecution(e,actor,{scope,jobId:job.jobId,expectedRevision,idempotencyKey,phase,attempt,
    reasonCode:null,nextAction:phase==='completed'?'none':phase==='output_committed'?'retry_exact_command':'advance',retryAt:null,checkpoint:checkpointRef,output:phase==='output_committed'||phase==='completed'?output:null,usage:usage(),...overrides},{now:at(10+expectedRevision)});
}

test('MI09B manual ledger creates once and returns a safe verified ready status',async()=>{
  const {e,job,manual}=await setup();
  assert.deepEqual(await createManualExecution(e,actor,{scope,jobId:job.jobId,idempotencyKey:'manual-create-001'},{now:at(9)}),manual);
  const status=await readManualExecution(e,actor,{scope,jobId:job.jobId});
  assert.equal(status.phase,'ready');assert.equal(status.attempt,0);assert.equal(status.checkpoint.state,'admitted');
  assert.equal(status.processorRulebookVersion,'1.0.0');assert.equal(status.parserExtractorVersion,'ci-deterministic-1.0.0');
  assert.equal(JSON.stringify(status).includes(actor.userId),false);
  assert.equal(JSON.stringify(status).includes('commits'),false);
  assert.equal(JSON.stringify(status).includes('historyKey'),false);
});

test('MI09B success transitions preserve checkpoint correspondence and only safe output',async()=>{
  const {e,job}=await setup();
  const running=await jobCheckpoint(e,job,'running',1,'job-running-001');
  const manualRunning=await transition(e,job,1,'manual-running-001','running',1,running,{usage:usage({r2Reads:2,d1RowsRead:2,cpuMilliseconds:4})});
  const committed=await transition(e,job,manualRunning.revision,'manual-output-001','output_committed',1,running,{usage:usage({r2Reads:4,r2Writes:2,d1RowsRead:3,cpuMilliseconds:8})});
  const succeeded=await jobCheckpoint(e,job,'succeeded',running.revision,'job-success-001',{changedMeetingRevisions:1,externalFetches:0,retryCount:0});
  await transition(e,job,committed.revision,'manual-complete-001','completed',1,succeeded,{usage:usage({r2Reads:4,r2Writes:2,d1RowsRead:3,cpuMilliseconds:8})});
  const status=await readManualExecution(e,actor,{scope,jobId:job.jobId});
  assert.equal(status.phase,'completed');assert.equal(status.checkpoint.state,'succeeded');
  assert.deepEqual(status.output,output);
  const encoded=JSON.stringify(status);assert.equal(encoded.includes('processedKey'),false);assert.equal(encoded.includes('runKey'),false);
});

test('MI09B manual ledger rejects illegal transitions, stale revisions, mismatched checkpoints and idempotency conflicts',async()=>{
  const {e,job}=await setup(),context=await inspectWorkspaceJobExecution(e,actor,{scope,jobId:job.jobId});
  const admitted={revision:context.revision,revisionHash:context.revisionHash,state:context.state};
  await assert.rejects(transition(e,job,1,'illegal-complete','completed',0,{...admitted,state:'succeeded'}),/INVALID_MI09_MANUAL_TRANSITION/);
  await assert.rejects(transition(e,job,2,'stale-revision','running',1,admitted),/STALE_REVISION/);
  await assert.rejects(transition(e,job,1,'bad-usage-001','pause_pending',0,admitted,{reasonCode:'owner_pause',nextAction:'retry_exact_command',usage:usage({r2Reads:-1})}),/INVALID_MI09_MANUAL_USAGE/);
  await assert.rejects(transition(e,job,1,'wrong-checkpoint','pause_pending',0,{...admitted,revisionHash:'f'.repeat(64)},{reasonCode:'owner_pause',nextAction:'retry_exact_command'}),/MI09_CHECKPOINT_MISMATCH/);
  const pending=await transition(e,job,1,'pause-command-001','pause_pending',0,admitted,{reasonCode:'owner_pause',nextAction:'retry_exact_command'});
  assert.deepEqual(await transition(e,job,1,'pause-command-001','pause_pending',0,admitted,{reasonCode:'owner_pause',nextAction:'retry_exact_command'}),pending);
  await assert.rejects(transition(e,job,1,'pause-command-001','pause_pending',0,admitted,{reasonCode:'transient_failure',nextAction:'retry_exact_command',retryAt:'2026-10-26T12:30:00.000Z'}),/IDEMPOTENCY_CONFLICT/);
});

test('MI09B failure intent replays a deterministic suffix to a matching failed checkpoint',async()=>{
  const {e,job}=await setup();
  const running=await jobCheckpoint(e,job,'running',1,'failure-job-running');
  const manualRunning=await transition(e,job,1,'failure-manual-running','running',1,running);
  const intent=await transition(e,job,manualRunning.revision,'failure-intent','failure_committed',1,running,{reasonCode:'permanent_failure',nextAction:'retry_exact_command'});
  const failed=await jobCheckpoint(e,job,'failed',running.revision,'failure-job-terminal');
  const terminal=await transition(e,job,intent.revision,'failure-manual-terminal','needs_operator',1,failed,{reasonCode:'permanent_failure',nextAction:'operator_review'});
  assert.equal(terminal.phase,'needs_operator');
  assert.equal((await readManualExecution(e,actor,{scope,jobId:job.jobId})).checkpoint.state,'failed');
  await assert.rejects(transition(e,job,terminal.revision,'after-terminal','ready',1,failed),/INVALID_MI09_MANUAL_TRANSITION/);
});

test('MI09B interrupted head publication replays once and full-chain tampering fails closed',async()=>{
  const {e,job}=await setup();
  const running=await jobCheckpoint(e,job,'running',1,'replay-job-running');
  let failed=false;e.CHUCK_CB_ARCHIVE.fail=key=>key.endsWith('/manual/head.json')&&!failed&&(failed=true);
  await assert.rejects(transition(e,job,1,'replay-manual-running','running',1,running),/INJECTED_R2_FAILURE/);
  e.CHUCK_CB_ARCHIVE.fail=null;
  const recovered=await transition(e,job,1,'replay-manual-running','running',1,running);
  assert.equal(recovered.revision,2);
  const firstHistory=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/manual/history/000001-'));
  e.CHUCK_CB_ARCHIVE.objects.get(firstHistory).value.phase='completed';
  await assert.rejects(readManualExecution(e,actor,{scope,jobId:job.jobId}),/MI09_MANUAL_INTEGRITY_FAILURE/);
});
