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
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:token});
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
  const company=await admitWorkspaceWork(e,actor,{work:work({scope:companyScope,originatingApprovedRequestId:'req_'+'4'.repeat(40)}),expectedRevision:0,changedRevisions:1},{now:now('2026-10-26')});
  const tomorrow=await admitWorkspaceWork(e,actor,{work:work({originatingApprovedRequestId:'req_'+'5'.repeat(40)}),expectedRevision:0,changedRevisions:1},{now:now('2026-10-27')});
  assert.equal(client.revision,1);assert.equal(company.revision,1);assert.equal(tomorrow.revision,1);
  assert.notEqual(client.quotaKey,company.quotaKey);assert.notEqual(client.quotaKey,tomorrow.quotaKey);
});

test('stale revisions, unauthorized actors, unavailable storage, and corrupt heads fail closed',async()=>{
  const e=env(),input={work:work(),expectedRevision:0,changedRevisions:1};
  await admitWorkspaceWork(e,actor,input,{now:now('2026-10-26')});
  await assert.rejects(admitWorkspaceWork(e,actor,{...input,work:work({originatingApprovedRequestId:'req_'+'4'.repeat(40)})},{now:now('2026-10-26')}),/STALE_REVISION/);
  await assert.rejects(admitWorkspaceWork(e,{userId:'U_'+'b'.repeat(32),grants:[]},input,{now:now('2026-10-27')}),/SCOPE_PERMISSION_DENIED/);
  await assert.rejects(admitWorkspaceWork({CHUCK_LYNX_WRITE_TOKEN:token},actor,input,{now:now('2026-10-27')}),/WORKSPACE_BUCKET_UNAVAILABLE/);
  const quota=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(key=>key.includes('/quotas/'));
  const stored=e.CHUCK_CB_ARCHIVE.objects.get(quota);stored.value.used=99;stored.body=JSON.stringify(stored.value);
  await assert.rejects(admitWorkspaceWork(e,actor,{...input,expectedRevision:1,work:work({originatingApprovedRequestId:'req_'+'5'.repeat(40)})},{now:now('2026-10-26')}),/MI09_INTEGRITY_FAILURE/);
});

