import test from 'node:test';import assert from 'node:assert/strict';
import {R2Mock} from './support/workspace-r2.mjs';
import {createBatch,readBatch,transitionBatch,deriveBatchId} from '../src/features/intelligence/workspaceBatchLedger.js';
import {actor,other,env,now,row} from './support/mi09c-fixtures.mjs';
const pin=n=>({sourceId:row(n).id,sourceHash:row(n).thread_hash,sourceVersion:7});
const preview={discoveryRevision:'f'.repeat(64),quotaUtcDay:'2026-10-26',quotaRevision:0,quotaPolicyVersion:'mi09-pilot-001',quotaRemaining:25};
const input=(key='batch-create-001',sources=[pin(1),pin(2)])=>({preview,selectedSources:sources,idempotencyKey:key,requestFingerprint:'e'.repeat(64)});
const initialItems=sources=>sources.map(s=>({...s,phase:'pending',jobId:null,workId:null,jobRevision:null,executionRevision:null,sourcePreview:null,reasonCode:null,attemptKey:null,attemptFingerprint:null}));
const mutation=(s,key='transition-001')=>({batchId:s.batchId,expectedRevision:s.revision,idempotencyKey:key,phase:s.phase,cursor:s.cursor,items:initialItems([pin(1),pin(2)])});

test('signed creation: actor-scoped, idempotent, no quota writes, safe projection',async()=>{
 const e=env(),first=await createBatch(e,actor,input(),{now}),same=await createBatch(e,actor,input(),{now:new Date('2026-10-27T03:00:00.000Z')});
 assert.deepEqual(same,first);assert.match(first.batchId,/^batch_[a-f0-9]{40}$/);assert.equal(first.phase,'ready');assert.equal(first.total,2);
 assert.equal([...e.CHUCK_CB_ARCHIVE.objects.values()].some(o=>o.value.schema==='CHUCK_MI09_QUOTA_HEAD/v1'),false);
 assert(!JSON.stringify(first).includes('actorId'));assert(!JSON.stringify(first).includes('sourcePreview'));
 await assert.rejects(readBatch(e,other,{batchId:first.batchId}),/MI09C_BATCH_ACTOR_MISMATCH/);
 await assert.rejects(createBatch(e,actor,input('batch-create-001',[pin(2)]),{now}),/IDEMPOTENCY_CONFLICT/);
});

test('CAS concurrent updates allow only one signed commit; stale revision rejects the loser',async()=>{
 const e=env(),created=await createBatch(e,actor,input(),{now});
 const a=mutation(created,'transition-a-001'),b=mutation(created,'transition-b-001');
 a.phase='paused';b.phase='paused';
 const results=await Promise.allSettled([transitionBatch(e,actor,a,{now}),transitionBatch(e,actor,b,{now})]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.match(results.find(x=>x.status==='rejected').reason.message,/STALE_REVISION/);
 const current=await readBatch(e,actor,{batchId:created.batchId});assert.equal(current.revision,2);assert.equal(current.phase,'paused');
});

test('immutable signed history from revision one rejects head and event manipulation',async()=>{
 const e=env(),created=await createBatch(e,actor,input(),{now});
 const next=await transitionBatch(e,actor,{...mutation(created),phase:'paused'},{now});assert.equal(next.revision,2);
 const path=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(x=>x.endsWith('/head.json')&&x.includes('/batches/'));
 const original=structuredClone(e.CHUCK_CB_ARCHIVE.objects.get(path).value);
 e.CHUCK_CB_ARCHIVE.objects.get(path).value.phase='completed';
 await assert.rejects(readBatch(e,actor,{batchId:created.batchId}),/MI09C_BATCH_INTEGRITY_FAILURE/);
 e.CHUCK_CB_ARCHIVE.objects.get(path).value=original;
 const hist=[...e.CHUCK_CB_ARCHIVE.objects.keys()].find(x=>x.includes('/batches/')&&x.includes('/history/000001-'));
 e.CHUCK_CB_ARCHIVE.objects.get(hist).value.state.phase='completed';
 await assert.rejects(readBatch(e,actor,{batchId:created.batchId}),/MI09C_BATCH_INTEGRITY_FAILURE/);
});

test('exact command retry after head-write crash preserves original timestamp and revision',async()=>{
 const e=env();let fail=true;e.CHUCK_CB_ARCHIVE.fail=k=>{if(k.includes('/batches/')&&k.endsWith('/head.json')&&fail){fail=false;return true}return false};
 await assert.rejects(createBatch(e,actor,input('crash-creation-001'),{now}),/INJECTED_R2_FAILURE/);
 e.CHUCK_CB_ARCHIVE.fail=null;
 const recovered=await createBatch(e,actor,input('crash-creation-001'),{now:new Date('2026-10-26T12:12:00.000Z')});
 assert.equal(recovered.revision,1);assert.equal(recovered.createdAt,now.toISOString());
});

test('completed batch with pending item, forged id, or unauthorized command is rejected',async()=>{
 const e=env(),created=await createBatch(e,actor,input(),{now});
 await assert.rejects(transitionBatch(e,actor,{...mutation(created),phase:'completed',cursor:2},{now}),/INVALID_MI09C_BATCH_STATE/);
 await assert.rejects(readBatch(e,actor,{batchId:'../../secret'}),/INVALID_MI09C_BATCH_READ/);
 await assert.rejects(transitionBatch(e,other,{...mutation(created),phase:'paused'},{now}),/MI09C_BATCH_ACTOR_MISMATCH/);
});

test('two simultaneous identical create requests share one signed timestamp and exactly one current batch',async()=>{
 const e=env(),data=input('simultaneous-create'),results=await Promise.allSettled([
  createBatch(e,actor,data,{now}),createBatch(e,actor,data,{now:new Date(now.getTime()+5000)})
 ]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,2);
 assert.deepEqual(results[0].value,results[1].value);
 const saved=await readBatch(e,actor,{batchId:results[0].value.batchId});assert.equal(saved.revision,1);
});
