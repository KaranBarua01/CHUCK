import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SAGI_WORKSPACES,workspaceSecretName} from '../src/features/sagi/workspaceConfig.js';
import {backfillOneWorkspace,runSagiBackfillBatch,SAGI_BACKFILL_STATE_SCHEMA} from '../src/features/sagi/backfill.js';
import {runScheduledSagi,SAGI_HOURLY_CRON} from '../src/features/sagi/hourlySync.js';

function fakeDb(){
 const backfill=new Map(),syncState=new Map(),calls=new Map();
 const db={prepare(sql){
  const action=async(v,kind)=>{
   if(sql.startsWith('CREATE TABLE'))return {success:true,meta:{changes:0}};
   if(sql.startsWith('INSERT OR IGNORE INTO sagi_backfill_state')){
    if(!backfill.has(v[0]))backfill.set(v[0],{workspace_label:v[0],phase:'pending',page_size:999,next_page:1,rows_fetched:0});
   }else if(sql.startsWith('UPDATE sagi_backfill_state SET phase=\'running\'')){
    const s=backfill.get(v[0]);if(s.phase==='running')return {meta:{changes:0}};
    s.phase='running';
   }else if(sql.startsWith('UPDATE sagi_backfill_state SET phase=?,page_size=?')){
    const s=backfill.get(v[8]);
    Object.assign(s,{phase:v[0],page_size:v[1],next_page:v[2],source_total:v[3],
     rows_fetched:v[4],provider_workspace_id:v[5],oldest_call_date:v[6],
     completed_at_utc:v[7]});
   }else if(sql.startsWith('UPDATE sagi_backfill_state SET phase=\'pending\'')){
    const s=backfill.get(v[1]);Object.assign(s,{phase:'pending',page_size:v[0],
     next_page:1,oldest_call_date:null,last_error_code:'SAGI_PAGE_SIZE_FALLBACK'});
   }else if(sql.startsWith('UPDATE sagi_backfill_state SET phase=?,last_error_code=?')){
    const s=backfill.get(v[2]);s.phase=v[0];s.last_error_code=v[1];
   }else if(sql.startsWith('INSERT OR IGNORE INTO sagi_sync_state')){
    if(!syncState.has(v[0]))syncState.set(v[0],{status:'never'});
   }else if(sql.startsWith('UPDATE sagi_sync_state SET status=\'running\'')){
    syncState.get(v[0]).status='running';
   }else if(sql.startsWith('INSERT INTO sagi_sync_state')){
    syncState.set(v[0],{cursor:v[1],status:v[2],calls_synced_total:v[4]});
   }else throw Error('unexpected sql: '+sql.slice(0,70));
   return {success:true,meta:{changes:1}};
  };
  return {
   run:()=>action([],'run'),
   all:async()=>{
    const groups=new Map();
    for(const s of backfill.values())groups.set(s.phase,(groups.get(s.phase)||0)+1);
    return {results:[...groups].map(([phase,n])=>({phase,n}))};
   },
   bind(...values){return {
    _record:{sql,values},
    first:async()=>{
     if(sql.startsWith('SELECT * FROM sagi_backfill_state'))return backfill.get(values[0])?{...backfill.get(values[0])}:null;
     if(sql.startsWith('SELECT cursor,calls_synced_total'))return syncState.get(values[0])||null;
     throw Error('unexpected SELECT');
    },
    run:()=>action(values,'run')
   }}
  };
 },
 async batch(statements){
  for(const s of statements){
   const v=s._record.values;
   if(!s._record.sql.includes('INSERT INTO sagi_call_logs'))throw Error('not an upsert');
   calls.set(v[0]+':'+v[1],{workspace:v[0],client:v[2],id:v[1],date:v[5],direction:v[8]});
  }
  return statements.map(()=>({success:true}));
 }};
 return {db,backfill,syncState,calls};
}
function config(db){
 const env={CHUCK_DATA_DB:db,SAGI_BACKFILL_ENABLED:'true',SAGI_SYNC_ENABLED:'true'};
 SAGI_WORKSPACES.forEach((w,i)=>env[workspaceSecretName(w.label)]='FAKE_KEY_'+String(i).padStart(2,'0')+'_LONG_UNIQUE');
 return env;
}
const call=(id,day='2026-11-12')=>({
 callId:String(id),workspaceId:'42203',callDate:day,callTime:'12:30:00',
 sdrName:'Test SDR',direction:'outbound',disposition:'Unmarked',
 status:'completed',durationSeconds:11
});
test('backfill gate stays off by default and never touches D1',async()=>{
 const r=await runSagiBackfillBatch({});
 assert.equal(r.status,'disabled');
 const conf=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(conf,/"SAGI_BACKFILL_ENABLED": "false"/);
 assert.match(conf,/"30 12-19 \* \* \*"/);
});
test('one sorted provider page writes Bremer metadata and completes on exhaustion',async()=>{
 const f=fakeDb(),env=config(f.db);
 let called=0;
 const r=await backfillOneWorkspace(env,{
  workspace:'SAGI_Bremer',apiKey:env.SAGI_BREMER_API_KEY||'fake-bremer-long-key',
  client:'Bremer',fetchPage:async args=>{
   called++;assert.equal(args.page,1);assert.equal(args.pageSize,999);
   assert.equal(args.sortBy,'call_date');assert.equal(args.sortOrder,'desc');
   assert.equal(args.maxResponseBytes,2097152);
   return {page:1,perPage:999,total:2,calls:[call(1),call(2)]};
  }
 });
 assert.equal(called,1);
 assert.equal(r.status,'complete');
 assert.equal(f.calls.size,2);
 assert.equal(f.backfill.get('SAGI_Bremer').next_page,2);
 assert.equal(f.backfill.get('SAGI_Bremer').phase,'complete');
 const repeat=await backfillOneWorkspace(env,{
  workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',
  fetchPage:async()=>{throw Error('should not fetch again')}
 });
 assert.equal(repeat.status,'complete');
});
test('oversized 999 page falls back to 500, restarts page 1 and resumes',async()=>{
 const f=fakeDb(),env=config(f.db);let calls=0;
 const fetchPage=async args=>{
  calls++;
  if(args.pageSize===999)throw Error('SAGI_RESPONSE_TOO_LARGE');
  assert.equal(args.pageSize,500);assert.equal(args.page,1);
  return {page:1,perPage:500,total:1,calls:[call(1)]};
 };
 const first=await backfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',fetchPage});
 assert.equal(first.status,'resized');assert.equal(first.pageSize,500);
 assert.equal(f.backfill.get('SAGI_Bremer').next_page,1);
 const second=await backfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',fetchPage});
 assert.equal(second.status,'complete');assert.equal(f.calls.size,1);assert.equal(calls,2);
});
test('sort not honored, no D1 calls written and checkpoint remains at page 1',async()=>{
 const f=fakeDb(),env=config(f.db);
 const r=await backfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',
  fetchPage:async()=>({page:1,perPage:999,total:2,calls:[call(1,'2026-11-11'),call(2,'2026-11-12')]})});
 assert.equal(r.status,'error');assert.equal(r.code,'SAGI_SORT_NOT_HONORED');
 assert.equal(f.calls.size,0);assert.equal(f.backfill.get('SAGI_Bremer').next_page,1);
});
test('HTTP 429 does not advance history page and is recorded safely',async()=>{
 const f=fakeDb(),env=config(f.db);
 const r=await backfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',
  fetchPage:async()=>{throw Error('SAGI_HTTP_429')}});
 assert.equal(r.status,'rate_limited');assert.equal(f.backfill.get('SAGI_Bremer').next_page,1);
});
test('thirty 999-record pages are a cap, not required when the provider ends earlier',async()=>{
 const f=fakeDb(),env=config(f.db);
 f.backfill.set('SAGI_Bremer',{workspace_label:'SAGI_Bremer',phase:'pending',
  page_size:999,next_page:30,rows_fetched:29*999,
  oldest_call_date:'2026-11-12',provider_workspace_id:'42203'});
 const calls=Array.from({length:999},(_,i)=>call(i+1));
 const r=await backfillOneWorkspace(env,{workspace:'SAGI_Bremer',apiKey:'fake-bremer-long-key',
  fetchPage:async args=>{
   assert.equal(args.page,30);assert.equal(args.pageSize,999);
   return {page:30,perPage:999,total:40000,calls};
  }});
 assert.equal(r.status,'capped');
 assert.equal(f.backfill.get('SAGI_Bremer').phase,'capped');
 assert.equal(f.calls.size,999);
});
test('33 independent workspaces complete then hourly mode resumes',async()=>{
 const f=fakeDb(),env=config(f.db);let backfillCalls=0;
 const fetchPage=async args=>{
  if(args.sortBy==='call_date'){
   backfillCalls++;
   return {page:args.page,perPage:args.pageSize,total:1,calls:[call(1)]};
  }
  return {page:args.page,perPage:args.pageSize,total:1,calls:[call(1)]};
 };
 const report=await runSagiBackfillBatch(env,{fetchPage});
 assert.equal(report.status,'ready_for_incremental');
 assert.equal(report.completed,33);
 assert.equal(report.fullyExhausted,33);
 assert.equal(backfillCalls,33);assert.equal(f.calls.size,33);
 const switched=await runScheduledSagi({cron:SAGI_HOURLY_CRON},env,{fetchPage});
 assert.equal(switched.status,'completed');
 assert.equal(switched.attempted,33);
 assert.equal(f.calls.size,33);
 assert(!JSON.stringify(report).includes('FAKE_KEY'));
});

test('completed clients keep hourly recent updates even if another account fails backfill',async()=>{
 const f=fakeDb(),env=config(f.db);
 let failureKeys=0,recentCalls=0;
 const broken=env[workspaceSecretName(SAGI_WORKSPACES[0].label)];
 const fetchPage=async args=>{
  if(args.pageSize===999){
   if(args.apiKey===broken){failureKeys++;throw Error('SAGI_HTTP_503')}
   return {page:1,perPage:999,total:1,calls:[call(1)]};
  }
  assert.equal(args.pageSize,50);recentCalls++;
  return {page:1,perPage:50,total:1,calls:[call(1)]};
 };
 const r=await runScheduledSagi({cron:SAGI_HOURLY_CRON},env,{fetchPage});
 assert.equal(r.status,'backfilling');
 assert.equal(r.completed,32);
 assert.equal(r.incrementalAttempted,32);
 assert.equal(recentCalls,32);
 assert.equal(failureKeys,1);
 assert.equal(f.calls.size,32);
});
