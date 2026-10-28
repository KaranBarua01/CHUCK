import test from 'node:test';
import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {
 createConnectedRefresh,transitionConnectedRefresh,readConnectedRefresh,
 readConnectedRefreshCommand
} from '../src/features/intelligence/workspaceConnectedRefreshLedger.js';

const actor={userId:'U_'+'a'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const other={userId:'U_'+'b'.repeat(32),grants:[{scopeKey:'client_private:bremer',permissions:['read','source.review']}]};
const env=()=>({CHUCK_CB_ARCHIVE:new R2Mock(),CHUCK_LYNX_WRITE_TOKEN:'fictional-mi09c2-signing-secret-that-is-long-enough'});
const source={sourceId:'cb_'+'1'.repeat(40),sourceHash:'2'.repeat(64),sourceVersion:4,jobId:'job_'+'3'.repeat(40),workId:'4'.repeat(64),jobRevision:7,executionRevision:3};
const meta={scope:{visibility:'client_private',clientId:'bremer'},batch:{batchId:'batch_'+'5'.repeat(40),revision:9,revisionHash:'6'.repeat(64)},sources:[source],previousGraphHash:null,rulebook:{version:'workspace-case-rules/v1',hash:'7'.repeat(64)}};
const initial={phase:'extraction_committed',graphJobId:null,graphCheckpoint:0,graphHash:null,affectedCases:[],selectedCases:[],caseCursor:0,assessmentJobs:[],publicationRefs:[],processingStatus:'review_required',verificationStatus:'unverified',reviewStatus:'pending'};

test('MI09C2 ledger writes signed immutable history and exact retries are stable',async()=>{
 const e=env(),input={meta,idempotencyKey:'refresh-create-001'};
 const first=await createConnectedRefresh(e,actor,input,{now:new Date('2026-10-29T02:04:00.000Z')});
 assert.equal(first.phase,'extraction_committed');
 assert.match(first.refreshId,/^refresh_[a-f0-9]{40}$/);
 assert.deepEqual(await createConnectedRefresh(e,actor,input,{now:new Date('2030-01-01T00:00:00.000Z')}),first);
 const next={...initial,phase:'graph_intent',graphJobId:'cg_'+'8'.repeat(40)};
 const command={refreshId:first.refreshId,expectedRevision:1,idempotencyKey:'graph-intent-001',state:next};
 const advanced=await transitionConnectedRefresh(e,actor,command,{now:new Date('2026-10-29T02:05:00.000Z')});
 assert.equal(advanced.revision,2);assert.equal(advanced.phase,'graph_intent');
 assert.deepEqual(await transitionConnectedRefresh(e,actor,command),advanced);
 assert.deepEqual(await readConnectedRefreshCommand(e,actor,{refreshId:first.refreshId,idempotencyKey:'graph-intent-001'}),{...advanced,status:'replayed'});
 const history=[...e.CHUCK_CB_ARCHIVE.objects.keys()].filter(k=>k.includes('/connected-refresh/')&&k.includes('/history/'));
 assert.equal(history.length,2);
});

test('MI09C2 ledger rejects unauthorized actors, stale revisions and idempotency conflicts',async()=>{
 const e=env();
 await assert.rejects(createConnectedRefresh(e,{...actor,grants:[]},{meta,idempotencyKey:'refresh-denied'}),/PERMISSION/);
 const created=await createConnectedRefresh(e,actor,{meta,idempotencyKey:'refresh-create-002'});
 await assert.rejects(readConnectedRefresh(e,other,{refreshId:created.refreshId}),/ACTOR_MISMATCH/);
 const state={...initial,phase:'graph_intent',graphJobId:'cg_'+'9'.repeat(40)};
 await assert.rejects(transitionConnectedRefresh(e,actor,{refreshId:created.refreshId,expectedRevision:2,idempotencyKey:'stale-command',state}),/STALE_REVISION/);
 await transitionConnectedRefresh(e,actor,{refreshId:created.refreshId,expectedRevision:1,idempotencyKey:'same-command',state});
 await assert.rejects(transitionConnectedRefresh(e,actor,{refreshId:created.refreshId,expectedRevision:1,idempotencyKey:'same-command',state:{...state,graphCheckpoint:1}}),/IDEMPOTENCY_CONFLICT/);
});

test('MI09C2 ledger detects signed-head and immutable-history tampering',async()=>{
 for(const target of ['head','history']){
  const e=env(),created=await createConnectedRefresh(e,actor,{meta,idempotencyKey:'tamper-'+target});
  const key=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(k=>k.includes('/connected-refresh/')&&k.includes('/'+created.refreshId+'/')&&(target==='head'?k.endsWith('/head.json'):k.includes('/history/000001-')));
  const item=e.CHUCK_CB_ARCHIVE.objects.get(key);item.value.state.phase='completed';item.body=JSON.stringify(item.value);
  await assert.rejects(readConnectedRefresh(e,actor,{refreshId:created.refreshId}),/INTEGRITY/);
 }
});

test('MI09C2 ledger conditional head race never loses a committed command',async()=>{
 const e=env(),created=await createConnectedRefresh(e,actor,{meta,idempotencyKey:'refresh-race'}),state={...initial,phase:'graph_intent',graphJobId:'cg_'+'a'.repeat(40)};
 let raced=false;e.CHUCK_CB_ARCHIVE.beforePut=async key=>{if(!raced&&key.endsWith('/head.json')){raced=true;const item=e.CHUCK_CB_ARCHIVE.objects.get(key);item.etag='raced-etag';}};
 await assert.rejects(transitionConnectedRefresh(e,actor,{refreshId:created.refreshId,expectedRevision:1,idempotencyKey:'race-command',state}),/STALE_REVISION/);
 assert.equal((await readConnectedRefresh(e,actor,{refreshId:created.refreshId})).revision,1);
});
