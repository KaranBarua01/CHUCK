import test from 'node:test';
import assert from 'node:assert/strict';
import {serveLynxWorkspace} from '../src/features/intelligence/workspaceGateway.js';
import {admitWorkspaceWork,createWorkspaceJob} from '../src/features/intelligence/workspaceCheckpoints.js';
import {R2Mock} from './support/workspace-r2.mjs';

const subject='U_'+'a'.repeat(32),readToken='r'.repeat(48),writeToken='w'.repeat(48),scope={visibility:'client_private',clientId:'bremer'};
const actor={userId:subject,grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy={schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'rights-2026-10-26-01',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:subject,approvedAt:'2026-10-26T00:00:00.000Z'};
const work={schema:'CHUCK_MI09_WORK/v1',scope,sourceDomain:'internal',sourceId:'src_'+'1'.repeat(40),expectedSourceHash:'2'.repeat(64),sourceVersion:1,
 operation:'capture',parserExtractorVersion:'circleback-parser-1',rulebookVersion:null,permissionPolicyRevision:'rights-2026-10-26-01',originatingApprovedRequestId:'req_'+'3'.repeat(40)};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:writeToken,CHUCK_LYNX_READ_TOKEN:readToken,CHUCK_LYNX_READ_ENABLED:'true',CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy),MI_SOURCE_CAPTURE_ENABLED:'true'});
const req=(body,token=readToken)=>new Request('https://chuck-data-engine.internal/v1/lynx/bremer/workspace/job-status',{method:'POST',headers:{
 'content-type':'application/json','x-chuck-lynx-read-token':token,'x-mi-actor-subject':subject,'x-mi-actor-role':'reader'},body:JSON.stringify(body)});

test('MI09A workspace gateway returns only the authenticated job status projection',async()=>{
 const e=env(),admission=await admitWorkspaceWork(e,actor,{work,expectedRevision:0,changedRevisions:1}),created=await createWorkspaceJob(e,actor,{work,admission});
 const response=await serveLynxWorkspace(req({jobId:created.jobId}),e);
 assert.equal(response.status,200);const body=await response.json();
 assert.equal(body.ok,true);assert.equal(body.status,'current');assert.equal(body.jobId,created.jobId);
 assert.equal(JSON.stringify(body).includes('sourceId'),false);
 assert.equal(JSON.stringify(body).includes('approvedRequest'),false);
});

test('MI09A workspace gateway is exact, read-only, and fails closed before storage',async()=>{
 const e=env();let reads=0;const get=e.CHUCK_CB_ARCHIVE.get.bind(e.CHUCK_CB_ARCHIVE);e.CHUCK_CB_ARCHIVE.get=async key=>{reads++;return get(key)};
 assert.equal((await serveLynxWorkspace(req({jobId:'../../private'}),e)).status,400);
 assert.equal((await serveLynxWorkspace(req({jobId:'job_'+'1'.repeat(40),rawContent:'private'}),e)).status,400);
 assert.equal((await serveLynxWorkspace(req({jobId:'job_'+'1'.repeat(40)},'wrong-token-that-is-long-enough-xxxxxxxx'),e)).status,404);
 assert.equal((await serveLynxWorkspace(new Request('https://chuck-data-engine.internal/v1/lynx/bremer/workspace/job-status',{method:'PUT'}),e)).status,405);
 assert.equal(reads,0);
});

