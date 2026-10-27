import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {
  buildWorkspaceQueuePayload,
  deriveWorkspaceJobId,
  deriveWorkspaceWorkId,
  validateWorkspaceQueuePayload,
  validateWorkspaceWork
} from '../src/features/intelligence/workspaceJobManifest.js';
import {admitWorkspaceWork} from '../src/features/intelligence/workspaceCheckpoints.js';

const token='fictional-signing-secret-that-is-longer-than-thirty-two-bytes';
const clientScope={visibility:'client_private',clientId:'bremer'};
const companyScope={visibility:'company_internal'};
const actor={userId:'U_'+'a'.repeat(32),grants:[
  {scopeKey:'client_private:bremer',permissions:['source.review']},
  {scopeKey:'company_internal',permissions:['source.review']}
]};
const activation={sourceCapture:false,extraction:false,connected:false,caseAssessment:false,externalRefresh:false,scheduledDispatch:false};
const policy=(targetScope=clientScope)=>({schema:'CHUCK_MI_WORKLOAD_POLICY/v1',enabled:true,scope:targetScope.visibility==='company_internal'?'company_internal':'client_private:bremer',policyVersion:'mi09-pilot-001',permissionPolicyRevision:'rights-2026-10-26-01',maxActiveJobs:1,changedMeetingRevisionsPerCheckpoint:4,approvedMeetingRevisionsPerUtcDay:25,externalFetchesPerUtcDay:10,externalMinIntervalSeconds:86400,maxRetriesAfterFirstFailure:3,fetchDecompressedBytesMax:1048576,fetchTimeoutMilliseconds:10000,fetchRedirectsMax:3,warnAtFraction:0.8,pauseAtFraction:1,activation,approvedBy:actor.userId,approvedAt:'2026-10-26T00:00:00.000Z'});
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token,CHUCK_MI_WORKLOAD_POLICY_JSON:JSON.stringify(policy()),MI_SOURCE_CAPTURE_ENABLED:'true'});
const work=(overrides={})=>({
  schema:'CHUCK_MI09_WORK/v1',
  scope:clientScope,
  sourceDomain:'internal',
  sourceId:'src_'+'1'.repeat(40),
  expectedSourceHash:'2'.repeat(64),
  sourceVersion:1,
  operation:'capture',
  parserExtractorVersion:'circleback-parser-1',
  rulebookVersion:null,
  permissionPolicyRevision:'rights-2026-10-26-01',
  originatingApprovedRequestId:'req_'+'3'.repeat(40),
  ...overrides
});
const now=day=>new Date(`${day}T12:00:00.000Z`);

test('work identity is strict, canonical, and includes every approval fact',async()=>{
  const a=work(),b={...a,scope:{clientId:'bremer',visibility:'client_private'}};
  assert.deepEqual(validateWorkspaceWork(a),a);
  assert.equal(await deriveWorkspaceWorkId(a),await deriveWorkspaceWorkId(b));
  assert.notEqual(await deriveWorkspaceWorkId(a),await deriveWorkspaceWorkId({...a,permissionPolicyRevision:'rights-2026-10-26-02'}));
  assert.notEqual(await deriveWorkspaceWorkId(a),await deriveWorkspaceWorkId({...a,originatingApprovedRequestId:'req_'+'4'.repeat(40)}));
  assert.throws(()=>validateWorkspaceWork({...a,sourceUrl:'https://private.invalid'}),/INVALID_MI09_WORK/);
  assert.throws(()=>validateWorkspaceWork({...a,sourceId:'../../secret'}),/INVALID_MI09_WORK/);
});

test('queue contract contains identifiers and hashes only',async()=>{
  const item=work(),workId=await deriveWorkspaceWorkId(item),jobId=await deriveWorkspaceJobId(item);
  const payload=buildWorkspaceQueuePayload(item,{workId,jobId});
  assert.deepEqual(validateWorkspaceQueuePayload(payload),payload);
  assert.deepEqual(Object.keys(payload).sort(),[
    'approvedRequestId','expectedSourceHash','jobId','operation','permissionPolicyRevision',
    'schema','scopeKey','sourceVersion','workId'
  ]);
  assert.throws(()=>validateWorkspaceQueuePayload({...payload,rawContent:'private client text'}),/INVALID_MI09_QUEUE_PAYLOAD/);
});

test('exact retry repairs and returns one quota allocation',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  const first=await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  const second=await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  assert.deepEqual(second,first);
  assert.equal(first.revision,1);
  assert.equal(first.used,1);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/quotas/')).length,1);
});

test('exact retry on another UTC day returns the original allocation without new quota',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  const first=await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  const retry=await admitWorkspaceWork(e,actor,input,{now:now('2026-10-27')});
  assert.deepEqual(retry,first);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/quotas/')).length,1);
});

test('concurrent exact calls crossing UTC midnight share one create-once claim and allocation',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  let arrivals=0,release;const ready=new Promise(resolve=>{release=resolve});
  e.CHUCK_CB_ARCHIVE.beforePut=async key=>{
    if(!key.endsWith('/claim.json'))return;
    arrivals++;if(arrivals===2)release();await ready;
  };
  const [first,second]=await Promise.all([
    admitWorkspaceWork(e,actor,input,{now:new Date('2026-10-26T23:59:59.999Z')}),
    admitWorkspaceWork(e,actor,input,{now:new Date('2026-10-27T00:00:00.001Z')})
  ]);
  assert.deepEqual(second,first);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.endsWith('/claim.json')).length,1);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/quotas/')).length,1);
});

test('retry tomorrow repairs a quota commit whose receipt publication failed',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};let failed=false;
  e.CHUCK_CB_ARCHIVE.fail=key=>key.endsWith('/receipt.json')&&!failed&&(failed=true);
  await assert.rejects(admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')}),/INJECTED_R2_FAILURE/);
  e.CHUCK_CB_ARCHIVE.fail=null;
  const repaired=await admitWorkspaceWork(e,actor,input,{now:now('2026-10-27')});
  assert.equal(repaired.utcDay,'2026-10-26');
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.includes('/quotas/')).length,1);
  assert.equal([...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(key=>key.endsWith('/receipt.json')).length,1);
});

test('tampered global admission claim fails closed before receipt recovery',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  const claim=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.endsWith('/claim.json'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(claim);stored.value.units=2;stored.body=JSON.stringify(stored.value);
  await assert.rejects(admitWorkspaceWork(e,actor,input,{now:now('2026-10-27')}),/MI09_INTEGRITY_FAILURE/);
});

test('missing policy or operation gate denies admission before any R2 write',async()=>{
  const e=env();delete e.CHUCK_MI_WORKLOAD_POLICY_JSON;
  await assert.rejects(admitWorkspaceWork(e,actor,{work:work(),expectedRevision:0,changedRevisions:1}),/MI09_ADMISSION_DISABLED/);
  assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
  e.CHUCK_MI_WORKLOAD_POLICY_JSON=JSON.stringify(policy());delete e.MI_SOURCE_CAPTURE_ENABLED;
  await assert.rejects(admitWorkspaceWork(e,actor,{work:work(),expectedRevision:0,changedRevisions:1}),/MI09_ADMISSION_DISABLED/);
  assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);
});

test('same approved request with changed facts is an idempotency conflict',async()=>{
  const e=env(),base=work();
  await admitWorkspaceWork(e,actor,{work:base,expectedRevision:0,changedRevisions:1},{now:now('2026-10-26')});
  await assert.rejects(admitWorkspaceWork(e,actor,{work:{...base,sourceVersion:2},expectedRevision:1,changedRevisions:1},{now:now('2026-10-26')}),/IDEMPOTENCY_CONFLICT/);
});

test('CAS permits only one contender to claim the final daily unit',async()=>{
  const e=env();
  for(let index=0;index<24;index++){
    await admitWorkspaceWork(e,actor,{work:work({
      sourceId:'src_'+(index+10).toString(16).padStart(40,'0'),
      originatingApprovedRequestId:'req_'+(index+10).toString(16).padStart(40,'0')
    }),expectedRevision:index,changedRevisions:1},{now:now('2026-10-26')});
  }
  const candidates=[40,41].map(value=>admitWorkspaceWork(e,actor,{work:work({
    sourceId:'src_'+value.toString(16).padStart(40,'0'),
    originatingApprovedRequestId:'req_'+value.toString(16).padStart(40,'0')
  }),expectedRevision:24,changedRevisions:1},{now:now('2026-10-26')}));
  const results=await Promise.allSettled(candidates);
  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  assert.match(String(results.find(result=>result.status==='rejected').reason),/STALE_REVISION|DAILY_QUOTA_EXHAUSTED/);
});

test('quotas are isolated by scope and UTC day',async()=>{
  const e=env(),client=await admitWorkspaceWork(e,actor,{work:work(),expectedRevision:0,changedRevisions:1},{now:now('2026-10-26')});
  e.CHUCK_MI_WORKLOAD_POLICY_JSON=JSON.stringify(policy(companyScope));
  const company=await admitWorkspaceWork(e,actor,{work:work({scope:companyScope,originatingApprovedRequestId:'req_'+'4'.repeat(40)}),expectedRevision:0,changedRevisions:1},{now:now('2026-10-26')});
  e.CHUCK_MI_WORKLOAD_POLICY_JSON=JSON.stringify(policy(clientScope));
  const tomorrow=await admitWorkspaceWork(e,actor,{work:work({originatingApprovedRequestId:'req_'+'5'.repeat(40)}),expectedRevision:0,changedRevisions:1},{now:now('2026-10-27')});
  assert.equal(client.revision,1);assert.equal(company.revision,1);assert.equal(tomorrow.revision,1);
  assert.notEqual(client.quotaKey,company.quotaKey);assert.notEqual(client.quotaKey,tomorrow.quotaKey);
});

test('stale revisions, unauthorized actors, unavailable storage, and corrupt heads fail closed',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  await assert.rejects(admitWorkspaceWork(e,actor,{...input,work:work({originatingApprovedRequestId:'req_'+'4'.repeat(40)})},{now:now('2026-10-26')}),/STALE_REVISION/);
  await assert.rejects(admitWorkspaceWork(e,{userId:'U_'+'b'.repeat(32),grants:[]},input,{now:now('2026-10-27')}),/SCOPE_PERMISSION_DENIED/);
  await assert.rejects(admitWorkspaceWork({...env(),CHUCK_CB_ARCHIVE:undefined},actor,input,{now:now('2026-10-27')}),/WORKSPACE_BUCKET_UNAVAILABLE/);
  const quota=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/quotas/'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(quota);stored.value.used=99;stored.body=JSON.stringify(stored.value);
  await assert.rejects(admitWorkspaceWork(e,actor,{...input,expectedRevision:1,work:work({originatingApprovedRequestId:'req_'+'5'.repeat(40)})},{now:now('2026-10-26')}),/MI09_INTEGRITY_FAILURE/);
});

