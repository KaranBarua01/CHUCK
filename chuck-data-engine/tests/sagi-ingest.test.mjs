import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceClockToUtc,syncBremerSagi} from '../src/features/sagi/ingest.js';

const call=(id,day='2026-11-12')=>({
 callId:String(id),workspaceId:'42203',callDate:day,callTime:'10:30:00',
 sdrName:'Agent A',direction:'outbound',disposition:'No Answer',
 status:'completed',durationSeconds:45
});
function fakeDb(){
 const state={cursor:null,calls_synced_total:0,status:null},saved=new Map(),sql=[];
 const db={
  prepare(statement){sql.push(statement);
   return {bind(...values){return {
    async first(){return state.cursor?{...state}:null},
    async run(){if(statement.includes('INSERT INTO sagi_sync_state')){
     state.cursor=values[1];state.status=values[2];state.calls_synced_total=values[4];
     state.last_error_code=values[5]||null;
    } return {success:true};},
    _record:{statement,values}
   }}};
  },
  async batch(statements){for(const s of statements){const rec=s._record;assert(rec.statement.includes('ON CONFLICT'));saved.set(rec.values[1],rec.values)}return statements.map(()=>({success:true}))}
 };
 return {db,state,saved,sql};
}
test('source time must have verified zone and converts UTC correctly',()=>{
 assert.equal(sourceClockToUtc('2026-11-12','10:30:00','UTC'),'2026-11-12T10:30:00.000Z');
 assert.equal(sourceClockToUtc('2026-11-12','10:30:00','America/Chicago'),'2026-11-12T16:30:00.000Z');
 assert.throws(()=>sourceClockToUtc('2026-11-12','10:30:00','Unverified'),/SAGI_TIMEZONE_UNVERIFIED/);
 assert.throws(()=>sourceClockToUtc('2026-11-01','01:30:00','America/Chicago'),/SAGI_AMBIGUOUS_SOURCE_CLOCK/);
 assert.throws(()=>sourceClockToUtc('2026-03-08','02:30:00','America/Chicago'),/SAGI_AMBIGUOUS_SOURCE_CLOCK/);
});
test('feature disabled: never touches D1 or SAGI',async()=>{
 assert.deepEqual(await syncBremerSagi({}, {fetchPage:async()=>{throw Error('network')}}),{status:'disabled'});
});
test('bounded pagination upserts calls and checkpoint resumes, without duplicates',async()=>{
 const f=fakeDb();
 const env={SAGI_BREMER_SYNC_ENABLED:'true',SAGI_BREMER_API_KEY:'example-key-at-least-12',SAGI_BREMER_TIMEZONE:'UTC',CHUCK_DATA_DB:f.db};
 const requested=[];
 const provider=async({page,pageSize})=>{
  requested.push([page,pageSize]);
  return {page,perPage:2,total:4,calls:page===1?[call(1),call(2)]:[call(3),call(4)]};
 };
 const first=await syncBremerSagi(env,{fetchPage:provider,maxPages:1,pageSize:2});
 assert.equal(first.status,'partial');assert.equal(f.state.cursor,'2');assert.equal(f.saved.size,2);
 const second=await syncBremerSagi(env,{fetchPage:provider,maxPages:1,pageSize:2});
 assert.equal(second.status,'success');assert.equal(f.state.cursor,'1');assert.equal(f.saved.size,4);
 assert.equal(f.saved.get('1')[4],'2026-11-12T10:30:00.000Z');
 assert.deepEqual(requested,[[1,2],[2,2]]);
 assert(!JSON.stringify(f.saved.get('1')).includes('example-key'));
});
test('failed page is not checkpointed and retains already committed records',async()=>{
 const f=fakeDb();
 const env={SAGI_BREMER_SYNC_ENABLED:'true',SAGI_BREMER_API_KEY:'example-key-at-least-12',SAGI_BREMER_TIMEZONE:'UTC',CHUCK_DATA_DB:f.db};
 await assert.rejects(syncBremerSagi(env,{pageSize:2,maxPages:2,fetchPage:async({page})=>{
  if(page===2)throw Error('SAGI_HTTP_429');
  return {page,perPage:2,total:4,calls:[call(1),call(2)]};
 }}),/SAGI_HTTP_429/);
 assert.equal(f.saved.size,2);assert.equal(f.state.cursor,'2');assert.equal(f.state.status,'rate_limited');
});
test('uses confirmed UTC and rejects premature empty pages or mixed workspace IDs',async()=>{
 const f=fakeDb();
 const env={SAGI_BREMER_SYNC_ENABLED:'true',SAGI_BREMER_API_KEY:'example-key-at-least-12',CHUCK_DATA_DB:f.db};
 await assert.rejects(syncBremerSagi(env,{fetchPage:async()=>({page:1,perPage:2,total:12,calls:[]}),pageSize:2,maxPages:1}),/SAGI_INCOMPLETE_PAGE/);
 assert.equal(f.state.cursor,'1');
 await assert.rejects(syncBremerSagi(env,{fetchPage:async()=>({page:1,perPage:2,total:2,calls:[call(1),{...call(2),workspaceId:'999'}]}),pageSize:2,maxPages:1}),/SAGI_MIXED_WORKSPACE_IDS/);
 assert.equal(f.saved.size,0);
});

test('December cutoff stops the hourly history walk and keeps only December calls',async()=>{
 const f=fakeDb();
 const env={SAGI_BREMER_SYNC_ENABLED:'true',SAGI_BREMER_API_KEY:'example-key-at-least-12',CHUCK_DATA_DB:f.db,SAGI_BACKFILL_SINCE:'2026-12-01'};
 const provider=async({page})=>({page,perPage:2,total:10,calls:page===1?[call(1,'2026-12-05'),call(2,'2026-12-01')]:[call(3,'2026-12-01'),call(4,'2026-11-30')]});
 const r=await syncBremerSagi(env,{fetchPage:provider,maxPages:2,pageSize:2});
 assert.equal(r.status,'success');assert.equal(r.historyCapped,true);
 assert.equal(f.state.cursor,String(Math.floor(10000/2)+1));
 assert.deepEqual([...f.saved.keys()].sort(),['1','2','3']);
});
