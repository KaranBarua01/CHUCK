import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverSelectiveSources, verifyBatchPreview} from '../src/features/intelligence/workspaceChangeDiscovery.js';

import {actor,other,env,now,row,options} from './support/mi09c-fixtures.mjs';
const req={expectedDiscoveryRevision:null,limit:5,cursor:null};

test('discovery reads approved archived revisions, omits unchanged and performs no storage writes',async()=>{
 const e=env(),rows=[row(4),row(2),row(1),row(3,{completeness:'partial'})],result=await discoverSelectiveSources(e,actor,req,options(rows,new Set([row(2).id])));
 assert.equal(result.status,'ready'); assert.deepEqual(result.candidates.map(x=>x.sourceId),[row(1).id,row(4).id]);
 assert.equal(result.quota.remaining,25); assert.equal(result.candidateCount,2);assert.equal(result.receipt.actorId,actor.userId);
 assert.equal(e.CHUCK_CB_ARCHIVE.objects.size,0);assert.equal(JSON.stringify(result).includes('title'),false);
});

test('discovery defaults off and refuses arbitrary client scope, extra fields and limit >5',async()=>{
 const e=env(),opt=options([row(1)]);
 await assert.rejects(discoverSelectiveSources({...e,MI09C_SELECTIVE_BATCH_ENABLED:undefined},actor,req,opt),/MI09C_BATCH_DISABLED/);
 await assert.rejects(discoverSelectiveSources(e,actor,{...req,limit:6},opt),/INVALID_MI09C_DISCOVERY/);
 await assert.rejects(discoverSelectiveSources(e,actor,{...req,clientId:'other'},opt),/INVALID_MI09C_DISCOVERY/);
 await assert.rejects(discoverSelectiveSources({...e,CHUCK_INTEL_ENABLED:'true'},actor,req,opt),/COLLECTION_MUST_BE_DISABLED/);
});

test('discovery paging is bounded, tamper-resistant, actor-bound, and expiry bound',async()=>{
 const e=env(),opt=options(Array.from({length:14},(_,i)=>row(i+1))),first=await discoverSelectiveSources(e,actor,{...req,limit:1},opt);
 assert.ok(first.nextCursor);assert.equal(first.candidates.length,1);
 const second=await discoverSelectiveSources(e,actor,{expectedDiscoveryRevision:first.discoveryRevision,limit:1,cursor:first.nextCursor},opt);
 assert.equal(second.candidates.length,1);assert.notEqual(second.candidates[0].sourceId,first.candidates[0].sourceId);
 await assert.rejects(discoverSelectiveSources(e,other,{expectedDiscoveryRevision:first.discoveryRevision,limit:1,cursor:first.nextCursor},opt),/CURSOR_ACTOR_MISMATCH/);
 await assert.rejects(discoverSelectiveSources(e,actor,{expectedDiscoveryRevision:first.discoveryRevision,limit:1,cursor:first.nextCursor.slice(0,-2)+'XX'},opt),/INVALID_MI09C_CURSOR/);
 await assert.rejects(discoverSelectiveSources(e,actor,{expectedDiscoveryRevision:first.discoveryRevision,limit:1,cursor:first.nextCursor},{...opt,now:new Date('2026-10-26T12:11:00.000Z')}),/MI09C_CURSOR_EXPIRED/);
});

test('signed preview rejects forged, expired, reordered, duplicate and cross actor selections',async()=>{
 const e=env(),p=await discoverSelectiveSources(e,actor,req,options([row(1),row(2),row(3)]));
 const chosen=p.candidates.slice(0,2);const verified=await verifyBatchPreview(e,actor,p.receipt,chosen,{now});assert.equal(verified.discoveryRevision,p.discoveryRevision);
 await assert.rejects(verifyBatchPreview(e,other,p.receipt,chosen,{now}),/MI09C_PREVIEW_ACTOR_MISMATCH/);
 await assert.rejects(verifyBatchPreview(e,actor,{...p.receipt,quotaRemaining:24},chosen,{now}),/INVALID_MI09C_PREVIEW/);
 await assert.rejects(verifyBatchPreview(e,actor,p.receipt,[...chosen].reverse(),{now}),/INVALID_MI09C_SELECTION/);
 await assert.rejects(verifyBatchPreview(e,actor,p.receipt,[chosen[0],chosen[0]],{now}),/INVALID_MI09C_SELECTION/);
 await assert.rejects(verifyBatchPreview(e,actor,p.receipt,chosen,{now:new Date('2026-10-26T12:10:01.000Z')}),/MI09C_PREVIEW_EXPIRED/);
});
