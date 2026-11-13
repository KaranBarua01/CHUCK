import test from 'node:test';
import assert from 'node:assert/strict';
import {runBremerFirstPageOnce} from '../src/features/sagi/firstPageOnce.js';

function fakeDb({existing=0,priorAttempt=false}={}){
 let count=existing,reset=0;
 return {
  db:{batch(){},prepare(sql){return {bind(...params){return {
   async first(){
    if(sql.startsWith('SELECT COUNT(*)'))return {n:count};
    if(sql.startsWith('SELECT last_attempt_at_utc'))return priorAttempt?{last_attempt_at_utc:'2026-11-13 09:00:00'}:null;
    throw Error('unexpected SQL');
   },
   async run(){
    assert.match(sql,/UPDATE sagi_sync_state SET cursor='1'/);
    assert.deepEqual(params,['SAGI_Bremer']);
    reset++;return {success:true};
   }
  }}}}},
  setRows(n){count=n},get reset(){return reset}
 };
}
test('one-shot disabled, no D1 access and no SAGI request',async()=>{
 const result=await runBremerFirstPageOnce({}, {sync:()=>{throw Error('should not call')}});
 assert.deepEqual(result,{status:'disabled'});
});
test('one-shot never re-imports when D1 already has Bremer rows',async()=>{
 const store=fakeDb({existing:2});
 let attempts=0;
 const res=await runBremerFirstPageOnce({
   SAGI_BREMER_ONE_SHOT_ENABLED:'true',CHUCK_DATA_DB:store.db
 },{sync:()=>{attempts++;}});
 assert.deepEqual(res,{status:'already_has_data',stored:2});
 assert.equal(attempts,0);
});
test('one-shot never retries a previous failed attempt every minute',async()=>{
 const store=fakeDb({priorAttempt:true});
 const res=await runBremerFirstPageOnce({
   SAGI_BREMER_ONE_SHOT_ENABLED:'true',CHUCK_DATA_DB:store.db
 },{sync:()=>{throw Error('should not retry')}});
 assert.deepEqual(res,{status:'already_attempted'});
});
test('first page uses precisely 2 calls, verifies D1, resets regular cursor',async()=>{
 const store=fakeDb();
 const env={SAGI_BREMER_ONE_SHOT_ENABLED:'true',SAGI_BREMER_API_KEY:'test-secret-long-enough',CHUCK_DATA_DB:store.db};
 const res=await runBremerFirstPageOnce(env,{sync:async (e,options)=>{
  assert.equal(e,env);
  assert.deepEqual({
   workspace:options.workspace,client:options.client,
   pageSize:options.pageSize,maxPages:options.maxPages,recentPages:options.recentPages
  },{workspace:'SAGI_Bremer',client:'Bremer',pageSize:2,maxPages:1,recentPages:0});
  assert.equal(options.apiKey,env.SAGI_BREMER_API_KEY);
  store.setRows(2);
  return {status:'partial',processed:2};
 }});
 assert.deepEqual(res,{status:'verified',stored:2});
 assert.equal(store.reset,1);
});
test('one-shot fails if D1 did not actually receive both rows',async()=>{
 const store=fakeDb();
 await assert.rejects(runBremerFirstPageOnce({
   SAGI_BREMER_ONE_SHOT_ENABLED:'true',SAGI_BREMER_API_KEY:'test-secret-long-enough',CHUCK_DATA_DB:store.db
 },{sync:async()=>({status:'partial'})}),/SAGI_D1_VERIFY_FAILED/);
});
