import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {previewWorkspaceManualRefresh,startWorkspaceManualRefresh,advanceWorkspaceManualRefresh,pauseWorkspaceManualRefresh,resumeWorkspaceManualRefresh,readWorkspaceManualRefreshStatus} from '../src/features/intelligence/workspaceManualRefresh.js';
import {readWorkspaceLeaseStatus} from '../src/features/intelligence/workspaceCheckpoints.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes',scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const source={meetingId:'cb_'+'1'.repeat(40),sourceHash:'2'.repeat(64),sourceVersion:7,wouldReuseOutput:false};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'mi-03-v1',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const now=new Date('2026-10-26T12:00:00.000Z');
const result={ok:true,status:'processed',meetingId:source.meetingId,clientId:'bremer',sourceVersion:source.sourceVersion,sourceHash:source.sourceHash,rulesetVersion:'1.0.0',processedKey:'intelligence/v1/bremer/'+source.meetingId+'/intelligence.json',runKey:'intelligence/v1/bremer/'+source.meetingId+'/runs/'+source.sourceHash+'-v7-rules-1.0.0.json',coverage:{source_line_count:4,accounted_line_count:4,classified_line_count:2,unclassified_line_count:1,structural_line_count:1}};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_EXTRACTION_ENABLED:'true'});
const options=(overrides={})=>({now,resolveSource:async()=>structuredClone(source),processSource:async()=>structuredClone(result),...overrides});
async function started(e,key='manual-start-001'){
  const preview=await previewWorkspaceManualRefresh(e,actor,{meetingId:source.meetingId,expectedSourceHash:source.sourceHash,sourceVersion:source.sourceVersion},options());
  return startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:key},options());
}
const advanceInput=(start,key='advance-command-001')=>({jobId:start.jobId,expectedJobRevision:start.jobRevision,expectedExecutionRevision:start.executionRevision,idempotencyKey:key});

test('MI09B advance holds one lease, projects safe output and commits success only after release',async()=>{
  const e=env(),start=await started(e);let processed=0;
  const done=await advanceWorkspaceManualRefresh(e,actor,advanceInput(start),options({processSource:async()=>{processed++;return structuredClone(result);}}));
  assert.equal(done.phase,'completed');assert.equal(done.job.state,'succeeded');assert.equal(done.lease.status,'inactive');assert.equal(processed,1);
  assert.equal(JSON.stringify(done).includes('processedKey'),false);assert.equal(JSON.stringify(done).includes('actorId'),false);
  assert.equal(done.output.sourceHash,source.sourceHash);
  const replay=await advanceWorkspaceManualRefresh(e,actor,advanceInput(start),options({processSource:async()=>{throw Error('SHOULD_NOT_RUN');}}));
  assert.equal(replay.phase,'completed');
});

test('MI09B owner pause and resume require exact revisions and never process automatically',async()=>{
  const e=env(),start=await started(e,'manual-start-pause');
  await assert.rejects(pauseWorkspaceManualRefresh(e,actor,{jobId:start.jobId,expectedJobRevision:99,expectedExecutionRevision:1,idempotencyKey:'pause-command-001'},options()),/STALE_REVISION/);
  const paused=await pauseWorkspaceManualRefresh(e,actor,{jobId:start.jobId,expectedJobRevision:1,expectedExecutionRevision:1,idempotencyKey:'pause-command-001'},options());
  assert.equal(paused.phase,'paused');assert.equal(paused.job.state,'paused');
  const resumed=await resumeWorkspaceManualRefresh(e,actor,{jobId:start.jobId,expectedJobRevision:paused.job.revision,expectedExecutionRevision:paused.executionRevision,idempotencyKey:'resume-command-001'},options());
  assert.equal(resumed.phase,'ready');assert.equal(resumed.job.state,'running');
});

test('MI09B source change fails closed, releases lease and yields sanitized stale status',async()=>{
  const e=env(),start=await started(e,'manual-start-stale');let checks=0;
  const stale=await advanceWorkspaceManualRefresh(e,actor,advanceInput(start,'advance-stale-001'),options({resolveSource:async()=>{checks++;if(checks>1)throw Error('CB_INTELLIGENCE_SOURCE_CHANGED_DURING_PROCESSING');return structuredClone(source);}}));
  assert.equal(stale.phase,'stale');assert.equal(stale.job.state,'failed');assert.equal(stale.lease.status,'inactive');assert.equal(stale.reasonCode,'source_stale');
  const status=await readWorkspaceManualRefreshStatus(e,actor,{jobId:start.jobId});
  assert.equal(status.phase,'stale');assert.equal(JSON.stringify(status).includes('workspace/v1/'),false);
});

test('MI09B refuses a second job while a lease is active and never force-reclaims it',async()=>{
  const e=env(),one=await started(e,'manual-start-lease-one'),two=await started(e,'manual-start-lease-two');
  let release;const gate=new Promise(resolve=>{release=resolve;});
  const first=advanceWorkspaceManualRefresh(e,actor,advanceInput(one,'advance-held-001'),options({processSource:async()=>{await gate;return structuredClone(result);}}));
  for(let attempt=0;attempt<100&&(await readWorkspaceLeaseStatus(e,actor,{scope})).status!=='active';attempt++)await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal((await readWorkspaceLeaseStatus(e,actor,{scope})).status,'active');
  await assert.rejects(advanceWorkspaceManualRefresh(e,actor,advanceInput(two,'advance-other-001'),options()),/ACTIVE_JOB_LIMIT_REACHED/);
  release();await first;
});
