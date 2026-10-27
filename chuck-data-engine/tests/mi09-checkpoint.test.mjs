import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {admitWorkspaceWork,acquireWorkspaceLease,createWorkspaceJob,readWorkspaceJobStatus,recordWorkspaceCheckpoint,releaseWorkspaceLease} from '../src/features/intelligence/workspaceCheckpoints.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes';
const scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'rights-2026-10-26-01',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_SOURCE_CAPTURE_ENABLED:'true'});
const work=(digit='1')=>({
  schema:'CHUCK_MI09_WORK/v1',scope,sourceDomain:'internal',sourceId:'src_'+digit.repeat(40),
  expectedSourceHash:'2'.repeat(64),sourceVersion:1,operation:'capture',
  parserExtractorVersion:'circleback-parser-1',rulebookVersion:null,
  permissionPolicyRevision:'rights-2026-10-26-01',originatingApprovedRequestId:'req_'+digit.repeat(40)
});
const clock=(minute=0)=>new Date(`2026-10-26T12:${String(minute).padStart(2,'0')}:00.000Z`);
async function admitted(e,item=work(),expectedRevision=0){
  const admission=await admitWorkspaceWork(e,actor,{work:item,expectedRevision,changedRevisions:1},{now:clock(expectedRevision)});
  return {item,admission,created:await createWorkspaceJob(e,actor,{work:item,admission})};
}
const checkpoint=(created,overrides={})=>({
  scope,jobId:created.jobId,expectedRevision:created.revision,idempotencyKey:'checkpoint-001',
  state:'running',progress:{changedMeetingRevisions:1,externalFetches:0,retryCount:0},...overrides
});

test('admitted job manifest is create-once and projects only safe status fields',async()=>{
  const e=env(),bundle=await admitted(e);
  assert.deepEqual(await createWorkspaceJob(e,actor,{work:bundle.item,admission:bundle.admission}),bundle.created);
  const status=await readWorkspaceJobStatus(e,actor,{scope,jobId:bundle.created.jobId});
  assert.deepEqual(Object.keys(status).sort(),[
    'createdAt','jobId','ok','operation','progress','revision','revisionHash','schema','scopeKey',
    'sourceVersion','state','status','updatedAt','workId'
  ]);
  assert.equal(status.state,'admitted');assert.equal(status.revision,1);
  assert.equal(JSON.stringify(status).includes('sourceId'),false);
  assert.equal(JSON.stringify(status).includes('approvedRequest'),false);
  const manifest=await (await e.CHUCK_CB_ARCHIVE.get(`workspace/v1/operations/${bundle.created.jobId}/manifest.json`)).json();
  assert.equal(manifest.sourceId,bundle.item.sourceId);assert.equal(manifest.expectedSourceHash,bundle.item.expectedSourceHash);
  assert.equal(manifest.parserExtractorVersion,bundle.item.parserExtractorVersion);assert.equal(manifest.permissionPolicyRevision,bundle.item.permissionPolicyRevision);
  assert.equal(manifest.admissionRef.quotaKey,bundle.admission.quotaKey);
});

test('checkpoint history is immutable, exact-retryable, and rejects stale revisions',async()=>{
  const e=env(),{created}=await admitted(e),input=checkpoint(created);
  const first=await recordWorkspaceCheckpoint(e,actor,input,{now:clock(2)});
  assert.deepEqual(await recordWorkspaceCheckpoint(e,actor,input,{now:clock(9)}),first);
  assert.equal((await readWorkspaceJobStatus(e,actor,{scope,jobId:created.jobId})).revision,2);
  await assert.rejects(recordWorkspaceCheckpoint(e,actor,{...input,idempotencyKey:'checkpoint-002',state:'paused'},{now:clock(3)}),/STALE_REVISION/);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/history/')).length,2);
});

test('interrupted head publication is invisible and exact retry publishes one checkpoint',async()=>{
  const e=env(),{created}=await admitted(e),input=checkpoint(created);
  let failed=false;e.CHUCK_CB_ARCHIVE.fail=key=>key.endsWith('/manifest.json')&&!failed&&(failed=true);
  await assert.rejects(recordWorkspaceCheckpoint(e,actor,input,{now:clock(2)}),/INJECTED_R2_FAILURE/);
  e.CHUCK_CB_ARCHIVE.fail=null;
  assert.equal((await readWorkspaceJobStatus(e,actor,{scope,jobId:created.jobId})).revision,1);
  const receipt=await recordWorkspaceCheckpoint(e,actor,input,{now:clock(8)});
  assert.equal(receipt.revision,2);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/history/')).length,2);
});

test('one-active-job lease uses CAS, supports exact retry, and rejects stale release',async()=>{
  const e=env(),first=await admitted(e,work('1'),0),second=await admitted(e,work('3'),1);
  const leaseInput=bundle=>({scope,jobId:bundle.created.jobId,workId:bundle.created.workId,expectedRevision:0,idempotencyKey:'lease-'+bundle.created.jobId.slice(-8)});
  const inputs=[leaseInput(first),leaseInput(second)],results=await Promise.allSettled(inputs.map(input=>acquireWorkspaceLease(e,actor,input,{now:clock(4)})));
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  const winner=results.findIndex(result=>result.status==='fulfilled'),lease=results[winner].value;
  assert.deepEqual(await acquireWorkspaceLease(e,actor,inputs[winner],{now:clock(7)}),lease);
  await assert.rejects(releaseWorkspaceLease(e,actor,{scope,jobId:lease.jobId,expectedRevision:0,idempotencyKey:'release-stale'},{now:clock(8)}),/STALE_REVISION/);
  const released=await releaseWorkspaceLease(e,actor,{scope,jobId:lease.jobId,expectedRevision:lease.revision,idempotencyKey:'release-valid'},{now:clock(8)});
  assert.equal(released.active,false);
});

test('scope authorization, terminal transitions, and signed-head integrity fail closed',async()=>{
  const e=env(),{created}=await admitted(e),input=checkpoint(created);
  const running=await recordWorkspaceCheckpoint(e,actor,input,{now:clock(2)});
  const done=await recordWorkspaceCheckpoint(e,actor,{...input,expectedRevision:running.revision,idempotencyKey:'checkpoint-done',state:'succeeded'},{now:clock(3)});
  await assert.rejects(recordWorkspaceCheckpoint(e,actor,{...input,expectedRevision:done.revision,idempotencyKey:'after-terminal',state:'running'},{now:clock(3)}),/INVALID_MI09_TRANSITION/);
  await assert.rejects(readWorkspaceJobStatus(e,{userId:'U_'+'b'.repeat(32),grants:[]},{scope,jobId:created.jobId}),/SCOPE_PERMISSION_DENIED/);
  const path=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.endsWith('/manifest.json'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(path);stored.value.state='running';stored.body=JSON.stringify(stored.value);
  await assert.rejects(readWorkspaceJobStatus(e,actor,{scope,jobId:created.jobId}),/MI09_INTEGRITY_FAILURE/);
});

test('status verifies the complete immutable checkpoint chain, not only the latest object',async()=>{
  const e=env(),{created}=await admitted(e),input=checkpoint(created);
  await recordWorkspaceCheckpoint(e,actor,input,{now:clock(2)});
  const firstHistory=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/history/000001-'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(firstHistory);stored.value.state='failed';stored.body=JSON.stringify(stored.value);
  await assert.rejects(readWorkspaceJobStatus(e,actor,{scope,jobId:created.jobId}),/MI09_INTEGRITY_FAILURE/);
});

test('checkpoint progress is monotonic, bounded by its admission, and limited per checkpoint',async()=>{
  const e=env(),{created}=await admitted(e),input=checkpoint(created),running=await recordWorkspaceCheckpoint(e,actor,input,{now:clock(2)});
  await assert.rejects(recordWorkspaceCheckpoint(e,actor,{...input,expectedRevision:running.revision,idempotencyKey:'progress-backward',state:'paused',progress:{changedMeetingRevisions:0,externalFetches:0,retryCount:0}}),/INVALID_MI09_PROGRESS/);
  await assert.rejects(recordWorkspaceCheckpoint(e,actor,{...input,expectedRevision:running.revision,idempotencyKey:'progress-over-admission',state:'paused',progress:{changedMeetingRevisions:5,externalFetches:0,retryCount:0}}),/INVALID_MI09_PROGRESS/);
});

test('lease verification covers every immutable lease event',async()=>{
  const e=env(),bundle=await admitted(e),lease=await acquireWorkspaceLease(e,actor,{scope,jobId:bundle.created.jobId,workId:bundle.created.workId,expectedRevision:0,idempotencyKey:'lease-history-1'},{now:clock(4)});
  await releaseWorkspaceLease(e,actor,{scope,jobId:bundle.created.jobId,expectedRevision:lease.revision,idempotencyKey:'lease-history-2'},{now:clock(5)});
  const first=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/leases/client_private/bremer/history/000001-'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(first);stored.value.action='release';stored.body=JSON.stringify(stored.value);
  await assert.rejects(acquireWorkspaceLease(e,actor,{scope,jobId:bundle.created.jobId,workId:bundle.created.workId,expectedRevision:2,idempotencyKey:'lease-history-3'},{now:clock(6)}),/MI09_INTEGRITY_FAILURE/);
});

