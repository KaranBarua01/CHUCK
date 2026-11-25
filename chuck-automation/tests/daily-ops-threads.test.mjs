import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyOpsTitle,opsBusinessDate,dailyOpsThreadsEnabled,ensureDailyOpsRoots,getDailyOpsRoot} from '../src/infrastructure/dailyOpsThreads.js';
const channel='C0BHCU4DH4L',date='2026-11-24';
const env={CHUCK_QBO_OPS_CHANNEL_ID:channel,CHUCK_OPS_DAILY_THREADS_ENABLED:'true'};
const fixture=()=>{
 const m=new Map(),posts=[];
 return {posts,storage:{get:async k=>m.get(k),put:async(k,v)=>m.set(k,v),delete:async k=>m.delete(k)},
 post:async(token,ch,text,opts)=>{posts.push({ch,text,opts});return {ts:'1795510000.'+String(posts.length).padStart(6,'0')};}};
};
test('date cutover preserves all earlier routing',async()=>{
 const gated={...env,CHUCK_OPS_DAILY_THREADS_START_CT:'2026-11-25'};
 assert.equal(dailyOpsThreadsEnabled(gated,channel,date),false);
 assert.equal(dailyOpsThreadsEnabled(gated,channel,'2026-11-25'),true);
 assert.equal(await getDailyOpsRoot(gated,channel,'approved',date),'');
});
test('CT business date and searchable tags',()=>{
 assert.equal(opsBusinessDate('2026-11-25T02:00:00Z'),date);
 assert.match(dailyOpsTitle('approved',date),/APPROVED MEETINGS — 24 NOV 2026\* #261124$/);
 assert.throws(()=>dailyOpsTitle('invalid',date));
 assert.throws(()=>dailyOpsTitle('sod','2026-02-30'));
});
test('three ordered durable roots; repeat requests do not post duplicates',async()=>{
 const f=fixture(),run=()=>ensureDailyOpsRoots(f.storage,env,channel,date,f.post,async()=>{});
 const roots=await run();assert.deepEqual(Object.keys(roots),['sod','approved','outcomes']);
 assert.deepEqual(await run(),roots);assert.equal(f.posts.length,3);
 assert.equal(new Set(f.posts.map(x=>x.opts.clientMsgId)).size,3);
 assert.ok(f.posts.every(x=>x.ch===channel&&x.text.endsWith('#261124')));
});
test('disabled and non-OPS destinations retain existing routing',async()=>{
 assert.equal(dailyOpsThreadsEnabled({...env,CHUCK_OPS_DAILY_THREADS_ENABLED:'false'},channel,date),false);
 assert.equal(dailyOpsThreadsEnabled(env,'C0BH0D13GQK'),false);
 assert.equal(await getDailyOpsRoot({},channel,'approved',date),'');
 assert.equal(await getDailyOpsRoot(env,'C0BH0D13GQK','approved',date),'');
});
test('ambiguous posting failure does not duplicate the root',async()=>{
 const f=fixture();let calls=0;
 const post=async()=>{calls++;throw Error('unknown delivery result');};
 await assert.rejects(ensureDailyOpsRoots(f.storage,env,channel,date,post,async()=>{}));
 await assert.rejects(ensureDailyOpsRoots(f.storage,env,channel,date,post,async()=>{}),/reconciliation/);
 assert.equal(calls,1);
});
test('daily lookup selects the right category and date',async()=>{
 const f=fixture();const roots=await ensureDailyOpsRoots(f.storage,env,channel,date,f.post,async()=>{});
 const bound={...env,CONVERSATION_STATE:{getByName(name){assert.equal(name,'chuck:ops-daily:v1:'+channel+':'+date);return {fetch:async(url,opts)=>{assert.deepEqual(JSON.parse(opts.body),{channel,date});return new Response(JSON.stringify({roots}));}};}}};
 for(const k of Object.keys(roots))assert.equal(await getDailyOpsRoot(bound,channel,k,date),roots[k]);
});
