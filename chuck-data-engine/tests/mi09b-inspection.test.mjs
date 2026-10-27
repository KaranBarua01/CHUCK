import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {
  acquireWorkspaceLease,admitWorkspaceWork,createWorkspaceJob,
  inspectWorkspaceAdmissionRecovery,inspectWorkspaceJobExecution,
  readWorkspaceLeaseStatus,readWorkspaceQuotaPreview
} from '../src/features/intelligence/workspaceCheckpoints.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes';
const scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'rights-2026-10-26-01',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_SOURCE_CAPTURE_ENABLED:'true'});
const work=()=>({schema:'CHUCK_MI09_WORK/v1',scope,sourceDomain:'internal',sourceId:'src_'+'1'.repeat(40),expectedSourceHash:'2'.repeat(64),sourceVersion:7,operation:'capture',parserExtractorVersion:'circleback-parser-1',rulebookVersion:null,permissionPolicyRevision:'rights-2026-10-26-01',originatingApprovedRequestId:'req_'+'3'.repeat(40)});
const instant=new Date('2026-10-26T12:00:00.000Z');
const recoveryInput=()=>({work:work(),expectedRevision:0,changedRevisions:1});
async function bundle(e){
  const item=work(),admission=await admitWorkspaceWork(e,actor,{work:item,expectedRevision:0,changedRevisions:1},{now:instant});
  const job=await createWorkspaceJob(e,actor,{work:item,admission});return {item,admission,job};
}

test('MI09B quota preview verifies policy and reads zero/current usage without writes',async()=>{
  const e=env(),input={scope,operation:'capture',permissionPolicyRevision:'rights-2026-10-26-01'};
  assert.deepEqual(await readWorkspaceQuotaPreview(e,actor,input,{now:instant}),{
    schema:'CHUCK_MI09_QUOTA_PREVIEW/v1',scopeKey:'client_private:bremer',operation:'capture',
    utcDay:'2026-10-26',revision:0,used:0,limit:25,remaining:25,policyVersion:'mi09-pilot-001'
  });
  await admitWorkspaceWork(e,actor,recoveryInput(),{now:instant});
  const before=[...e.CHUCK_CB_ARCHIVE.objects.keys()];
  const current=await readWorkspaceQuotaPreview(e,actor,input,{now:instant});
  assert.equal(current.revision,1);assert.equal(current.used,1);assert.equal(current.remaining,24);
  assert.deepEqual([...e.CHUCK_CB_ARCHIVE.objects.keys()],before);
});

test('MI09B admission inspection distinguishes none, signed claim and committed receipt without mutation',async()=>{
  const e=env(),input=recoveryInput();
  assert.equal((await inspectWorkspaceAdmissionRecovery(e,actor,input)).status,'none');
  e.CHUCK_CB_ARCHIVE.fail=key=>key.includes('/quotas/');
  await assert.rejects(admitWorkspaceWork(e,actor,input,{now:instant}),/INJECTED_R2_FAILURE/);
  e.CHUCK_CB_ARCHIVE.fail=null;
  const claimedKeys=[...e.CHUCK_CB_ARCHIVE.objects.keys()];
  const claimed=await inspectWorkspaceAdmissionRecovery(e,actor,input);
  assert.equal(claimed.status,'claimed');assert.equal(claimed.utcDay,'2026-10-26');
  assert.deepEqual([...e.CHUCK_CB_ARCHIVE.objects.keys()],claimedKeys);
  const admission=await admitWorkspaceWork(e,actor,input,{now:new Date('2026-10-27T00:01:00.000Z')});
  const committedKeys=[...e.CHUCK_CB_ARCHIVE.objects.keys()];
  const committed=await inspectWorkspaceAdmissionRecovery(e,actor,input);
  assert.equal(committed.status,'admitted');assert.deepEqual(committed.receipt,admission);
  assert.deepEqual([...e.CHUCK_CB_ARCHIVE.objects.keys()],committedKeys);
});

test('MI09B job context and lease status verify full histories but omit actor and commits',async()=>{
  const e=env(),{item,job}=await bundle(e);
  const context=await inspectWorkspaceJobExecution(e,actor,{scope,jobId:job.jobId});
  assert.equal(context.sourceId,item.sourceId);assert.equal(context.expectedSourceHash,item.expectedSourceHash);
  assert.equal(context.approvedRequestId,item.originatingApprovedRequestId);assert.equal(context.state,'admitted');
  assert.equal(JSON.stringify(context).includes('commits'),false);assert.equal(JSON.stringify(context).includes(actor.userId),false);
  assert.deepEqual(await readWorkspaceLeaseStatus(e,actor,{scope}),{
    schema:'CHUCK_MI09_LEASE_STATUS/v1',scopeKey:'client_private:bremer',revision:0,revisionHash:null,status:'inactive',active:null
  });
  const acquired=await acquireWorkspaceLease(e,actor,{scope,jobId:job.jobId,workId:job.workId,expectedRevision:0,idempotencyKey:'inspection-lease-001'},{now:instant});
  const lease=await readWorkspaceLeaseStatus(e,actor,{scope});
  assert.equal(lease.status,'active');assert.equal(lease.revision,acquired.revision);
  assert.deepEqual(lease.active,{jobId:job.jobId,workId:job.workId,acquiredAt:instant.toISOString()});
  assert.equal(JSON.stringify(lease).includes(actor.userId),false);
});

test('MI09B inspections enforce grants and fail closed on quota, job and lease tampering',async()=>{
  const denied={userId:'U_'+'b'.repeat(32),grants:[]},e=env(),input={scope,operation:'capture',permissionPolicyRevision:'rights-2026-10-26-01'};
  await assert.rejects(readWorkspaceQuotaPreview(e,denied,input,{now:instant}),/SCOPE_PERMISSION_DENIED/);
  const {job}=await bundle(e);
  const quota=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/quotas/'));
  e.CHUCK_CB_ARCHIVE.objects.get(quota).value.used=2;
  await assert.rejects(readWorkspaceQuotaPreview(e,actor,input,{now:instant}),/MI09_INTEGRITY_FAILURE/);
  const fresh=env(),created=await bundle(fresh);
  const jobHistory=[...fresh.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes(`/operations/${created.job.jobId}/history/`));
  fresh.CHUCK_CB_ARCHIVE.objects.get(jobHistory).value.state='failed';
  await assert.rejects(inspectWorkspaceJobExecution(fresh,actor,{scope,jobId:created.job.jobId}),/MI09_INTEGRITY_FAILURE/);
  const leased=env(),withLease=await bundle(leased);
  await acquireWorkspaceLease(leased,actor,{scope,jobId:withLease.job.jobId,workId:withLease.job.workId,expectedRevision:0,idempotencyKey:'tamper-lease-001'},{now:instant});
  const leaseHistory=[...leased.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/leases/client_private/bremer/history/'));
  leased.CHUCK_CB_ARCHIVE.objects.get(leaseHistory).value.action='release';
  await assert.rejects(readWorkspaceLeaseStatus(leased,actor,{scope}),/MI09_INTEGRITY_FAILURE/);
});
