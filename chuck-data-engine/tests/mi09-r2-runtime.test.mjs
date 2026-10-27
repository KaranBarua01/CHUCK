import test from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {admitWorkspaceWork,acquireWorkspaceLease,createWorkspaceJob,readWorkspaceJobStatus,recordWorkspaceCheckpoint} from '../src/features/intelligence/workspaceCheckpoints.js';

test('MI09A actual workerd R2 enforces conditional admission, manifest, checkpoint and lease writes',async()=>{
  const options=convertV4MiniflareOptions({modules:true,script:"export default {fetch(){return new Response('fixture')}}",compatibilityDate:'2026-08-17',r2Buckets:['CHUCK_CB_ARCHIVE']});
  options.telemetry={enabled:false};
  const mf=new Miniflare(options);
  try{
    const scope={visibility:'client_private',clientId:'bremer'},actor={userId:'U_'+'f'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
    const work={schema:'CHUCK_MI09_WORK/v1',scope,sourceDomain:'internal',sourceId:'src_'+'1'.repeat(40),expectedSourceHash:'2'.repeat(64),sourceVersion:1,
      operation:'capture',parserExtractorVersion:'circleback-parser-1',rulebookVersion:null,permissionPolicyRevision:'rights-2026-10-26-01',originatingApprovedRequestId:'req_'+'3'.repeat(40)};
    const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
    const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'rights-2026-10-26-01',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'};
    const env={CHUCK_CB_ARCHIVE:await mf.getR2Bucket('CHUCK_CB_ARCHIVE'),CHUCK_LYNX_WRITE_TOKEN:'fictional-signing-secret-that-is-longer-than-thirty-two-bytes',CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_SOURCE_CAPTURE_ENABLED:'true'};
    const input={work,expectedRevision:0,changedRevisions:1},admissions=await Promise.all([admitWorkspaceWork(env,actor,input),admitWorkspaceWork(env,actor,input)]);
    assert.deepEqual(admissions[0],admissions[1]);
    const created=await createWorkspaceJob(env,actor,{work,admission:admissions[0]});
    const checkpoint={scope,jobId:created.jobId,expectedRevision:1,state:'running',progress:{changedMeetingRevisions:1,externalFetches:0,retryCount:0}};
    const outcomes=await Promise.allSettled([
      recordWorkspaceCheckpoint(env,actor,{...checkpoint,idempotencyKey:'runtime-a'}),
      recordWorkspaceCheckpoint(env,actor,{...checkpoint,idempotencyKey:'runtime-b'})
    ]);
    assert.equal(outcomes.filter(result=>result.status==='fulfilled').length,1);
    assert.equal((await readWorkspaceJobStatus(env,actor,{scope,jobId:created.jobId})).revision,2);
    const lease=await acquireWorkspaceLease(env,actor,{scope,jobId:created.jobId,workId:created.workId,expectedRevision:0,idempotencyKey:'runtime-lease'});
    assert.equal(lease.active,true);
  }finally{await mf.dispose();}
});

