import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {previewWorkspaceManualRefresh,startWorkspaceManualRefresh} from '../src/features/intelligence/workspaceManualRefresh.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes';
const scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const other={userId:'U_'+'b'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const source={meetingId:'cb_'+'1'.repeat(40),sourceHash:'2'.repeat(64),sourceVersion:7,wouldReuseOutput:false};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'mi-03-v1',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const at=value=>new Date(value);
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_EXTRACTION_ENABLED:'true'});
const options=now=>({now,resolveSource:async(_env,input)=>{
  assert.equal(input.meetingId,source.meetingId);assert.equal(input.expectedSourceHash,source.sourceHash);assert.equal(input.sourceVersion,source.sourceVersion);
  return structuredClone(source);
}});
const previewInput=()=>({meetingId:source.meetingId,expectedSourceHash:source.sourceHash,sourceVersion:source.sourceVersion});

test('MI09B preview is read-only, exact, independently gated and signs a ten-minute actor-bound receipt',async()=>{
  const e=env(),before=[...e.CHUCK_CB_ARCHIVE.objects.keys()],now=at('2026-10-26T23:55:00.000Z');
  const result=await previewWorkspaceManualRefresh(e,actor,previewInput(),options(now));
  assert.equal(result.status,'ready');assert.equal(result.source.meetingId,source.meetingId);
  assert.equal(result.receipt.actorId,actor.userId);assert.equal(result.receipt.quotaRevision,0);
  assert.equal(Date.parse(result.receipt.expiresAt)-Date.parse(result.receipt.issuedAt),600000);
  assert.deepEqual([...e.CHUCK_CB_ARCHIVE.objects.keys()],before);
  await assert.rejects(previewWorkspaceManualRefresh({...e,MI_EXTRACTION_ENABLED:'false'},actor,previewInput(),options(now)),/MI09_ADMISSION_DISABLED/);
  await assert.rejects(previewWorkspaceManualRefresh({...e,CHUCK_INTEL_ENABLED:'true'},actor,previewInput(),options(now)),/MI09B_COLLECTION_MUST_BE_DISABLED/);
  await assert.rejects(previewWorkspaceManualRefresh({...e,CHUCK_CB_EVIDENCE_ENABLED:'true'},actor,previewInput(),options(now)),/MI09B_COLLECTION_MUST_BE_DISABLED/);
  await assert.rejects(previewWorkspaceManualRefresh(e,actor,{...previewInput(),extra:true},options(now)),/INVALID_MI09B_PREVIEW/);
});

test('MI09B start refuses direct, forged, cross-actor, expired and first-time post-midnight requests',async()=>{
  const now=at('2026-10-26T23:55:00.000Z'),e=env(),preview=await previewWorkspaceManualRefresh(e,actor,previewInput(),options(now));
  await assert.rejects(startWorkspaceManualRefresh(e,actor,{previewReceipt:null,idempotencyKey:'manual-start-001'},options(now)),/INVALID_MI09B_START/);
  await assert.rejects(startWorkspaceManualRefresh(e,actor,{previewReceipt:{...preview.receipt,sourceVersion:8},idempotencyKey:'manual-start-001'},options(now)),/INVALID_MI09B_PREVIEW_RECEIPT/);
  await assert.rejects(startWorkspaceManualRefresh(e,other,{previewReceipt:preview.receipt,idempotencyKey:'manual-start-001'},options(now)),/MI09B_PREVIEW_ACTOR_MISMATCH/);
  await assert.rejects(startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:'manual-start-001'},options(at('2026-10-27T00:01:00.000Z'))),/MI09B_PREVIEW_(EXPIRED|UTC_DAY_STALE)/);
});

test('MI09B start derives request identity, creates one job/manual ledger and charges quota once',async()=>{
  const now=at('2026-10-26T12:00:00.000Z'),e=env(),preview=await previewWorkspaceManualRefresh(e,actor,previewInput(),options(now));
  const input={previewReceipt:preview.receipt,idempotencyKey:'manual-start-001'};
  const first=await startWorkspaceManualRefresh(e,actor,input,options(now));
  const second=await startWorkspaceManualRefresh(e,actor,input,options(at('2026-10-26T12:02:00.000Z')));
  assert.deepEqual(second,first);assert.match(first.jobId,/^job_[a-f0-9]{40}$/);assert.match(first.approvedRequestId,/^req_[a-f0-9]{40}$/);
  assert.equal(first.phase,'ready');assert.equal(first.jobRevision,1);assert.equal(first.executionRevision,1);
  const quota=[...e.CHUCK_CB_ARCHIVE.objects.values()].map(item=>item.value).find(value=>value.schema==='CHUCK_MI09_QUOTA_HEAD/v1');
  assert.equal(quota.used,1);assert.equal(quota.allocations.length,1);
  assert.equal(JSON.stringify(first).includes('actorId'),false);assert.equal(JSON.stringify(first).includes('quotaKey'),false);
});

test('MI09B admitted crash retry recovers after UTC rollover using the original audit day',async()=>{
  const now=at('2026-10-26T23:55:00.000Z'),e=env(),preview=await previewWorkspaceManualRefresh(e,actor,previewInput(),options(now));
  let once=true;e.CHUCK_CB_ARCHIVE.fail=key=>{if(key.endsWith('/head.json')&&key.includes('/operations/')&&once){once=false;return true;}return false;};
  await assert.rejects(startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:'manual-start-crash'},options(now)),/INJECTED_R2_FAILURE/);
  e.CHUCK_CB_ARCHIVE.fail=null;
  const recovered=await startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:'manual-start-crash'},options(at('2026-10-27T08:00:00.000Z')));
  assert.equal(recovered.phase,'ready');assert.equal(recovered.admissionUtcDay,'2026-10-26');
});

test('MI09B preview/start never invokes queue, Slack, collection or public fetch',async()=>{
  const e={...env(),CHUCK_MI_QUEUE:{send(){throw Error('QUEUE_CALLED');}},SLACK:{fetch(){throw Error('SLACK_CALLED');}}};
  const oldFetch=globalThis.fetch;globalThis.fetch=()=>{throw Error('PUBLIC_FETCH_CALLED');};
  try{
    const preview=await previewWorkspaceManualRefresh(e,actor,previewInput(),options(at('2026-10-26T12:00:00.000Z')));
    await startWorkspaceManualRefresh(e,actor,{previewReceipt:preview.receipt,idempotencyKey:'manual-start-no-io'},options(at('2026-10-26T12:01:00.000Z')));
  }finally{globalThis.fetch=oldFetch;}
});
