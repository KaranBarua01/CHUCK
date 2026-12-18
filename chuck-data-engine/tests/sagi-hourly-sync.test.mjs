import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SAGI_WORKSPACES,workspaceSecretName} from '../src/features/sagi/workspaceConfig.js';
import {SAGI_HOURLY_CRON,runScheduledSagi,syncAllSagiWorkspaces} from '../src/features/sagi/hourlySync.js';

function makeDb(){
 const state=new Map(), calls=new Map(), statements=[];
 const db={
  prepare(sql){statements.push(sql);
   return {bind(...values){return {
    _record:{sql,values},
    async first(){return state.get(values[0])||null;},
    async run(){
     if(sql.startsWith('INSERT OR IGNORE INTO sagi_sync_state')){
      if(!state.has(values[0]))state.set(values[0],{cursor:'1',status:'never',calls_synced_total:0});
     }else if(sql.startsWith('UPDATE sagi_sync_state')){
      const s=state.get(values[0]);
      if(s.status==='running'&&s.locked) return {meta:{changes:0}};
      s.status='running';s.locked=true;
     }else if(sql.startsWith('INSERT INTO sagi_sync_state')){
      const s=state.get(values[0])||{};
      Object.assign(s,{cursor:values[1],status:values[2],calls_synced_total:values[4],last_error_code:values[5]});
      // A bounded run ends when the next invocation acquires the fresh lease.
      s.locked=false;state.set(values[0],s);
     }
     return {meta:{changes:1},success:true};
    }
   }}};
  },
  async batch(all){
   for(const row of all){
    const v=row._record.values;
    calls.set(v[0]+':'+v[1],{workspace:v[0],id:v[1],client:v[2],utc:v[4],direction:v[8],disposition:v[9]});
   }
   return all.map(()=>({success:true}));
  }
 };
 return {db,state,calls,statements};
}
function envFor(db){
 const env={CHUCK_DATA_DB:db,SAGI_SYNC_ENABLED:'true'};
 SAGI_WORKSPACES.forEach((w,i)=>{
  env[workspaceSecretName(w.label)]='FAKE_SAGI_WORKSPACE_SECRET_'+String(i).padStart(2,'0');
 });
 return env;
}
const src=(id,disp='No Answer')=>({
 callId:String(id),workspaceId:'42203',callDate:'2026-11-12',callTime:'19:45:00',
 sdrName:'SDR Example',direction:'outbound',disposition:disp,status:'completed',durationSeconds:42
});

test('UTC cron is exactly eight hourly slots from 18:00 through next-day 01:00 IST',()=>{
 assert.equal(SAGI_HOURLY_CRON,'30 12-19 * * *');
 const wr=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(wr,/"0 4 \* \* \*"/);
 assert.match(wr,/"30 12-19 \* \* \*"/);
 assert.match(wr,/"SAGI_SYNC_ENABLED": "true"/);
 const slots=Array.from({length:8},(_,i)=>(12+i)*60+30+330)
  .map(minutes=>String(Math.floor(minutes/60)%24).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0'));
 assert.deepEqual(slots,['18:00','19:00','20:00','21:00','22:00','23:00','00:00','01:00']);
});
test('other cron never reads credentials or runs 33-workspace ingestion',async()=>{
 const bad={SAGI_SYNC_ENABLED:'true'};
 assert.deepEqual(await runScheduledSagi({cron:'0 4 * * *'},bad),{status:'ignored'});
 assert.equal((await runScheduledSagi({cron:SAGI_HOURLY_CRON},{SAGI_SYNC_ENABLED:'false'})).status,'disabled');
});
test('all 33 workspace credentials are used, source time stays UTC, unmapped clients remain null',async()=>{
 const f=makeDb(),env=envFor(f.db),accessed=[];
 const result=await runScheduledSagi({cron:SAGI_HOURLY_CRON},env,{concurrency:3,fetchPage:async ({apiKey,page,pageSize})=>{
  accessed.push(apiKey);
  assert.equal(page,1); assert.equal(pageSize,50);
  return {page,perPage:50,total:1,calls:[src('1')]};
 }});
 assert.equal(SAGI_WORKSPACES.length,45);
 assert.equal(result.status,'completed');assert.equal(result.attempted,SAGI_WORKSPACES.length);
 assert.equal(result.success,SAGI_WORKSPACES.length);assert.equal(f.calls.size,SAGI_WORKSPACES.length);assert.equal(new Set(accessed).size,SAGI_WORKSPACES.length);
 assert.equal(f.calls.get('SAGI_Bremer:1').client,'Bremer');
 for(const name of ['Sagi_Pacrim','Sagi_Tennesse','SAGI_precisioner'])assert.equal(f.calls.get(name+':1').client,null);
 assert.equal(f.calls.get('Sagi_Cmdt:1').utc,'2026-11-12T19:45:00.000Z');
 assert.equal(f.state.get('Sagi_Cmdt').cursor,'1');
 assert(!JSON.stringify(result).includes('FAKE_SAGI_WORKSPACE_SECRET'));
});
test('hourly retries update disposition without duplicating call IDs',async()=>{
 const f=makeDb(),env=envFor(f.db);let disposition='Unmarked';
 const fetchPage=async({page})=>({page,perPage:50,total:1,calls:[src('1',disposition)]});
 await syncAllSagiWorkspaces(env,{fetchPage});
 disposition='Connected';
 await syncAllSagiWorkspaces(env,{fetchPage});
 assert.equal(f.calls.size,SAGI_WORKSPACES.length);
 assert.equal(f.calls.get('SAGI_Bremer:1').disposition,'Connected');
});
test('provider 429 halts future workspace batches, without exposing raw credentials',async()=>{
 const f=makeDb(),env=envFor(f.db),accessed=[];
 const res=await syncAllSagiWorkspaces(env,{concurrency:3,fetchPage:async({apiKey})=>{
  accessed.push(apiKey);
  if(apiKey===env[workspaceSecretName(SAGI_WORKSPACES[0].label)])throw Error('SAGI_HTTP_429');
  return {page:1,perPage:50,total:0,calls:[]};
 }});
 assert.equal(res.status,'rate_limited');assert.equal(res.attempted,3);
 assert.equal(accessed.length,3);
 assert.equal(res.results[0].code,'SAGI_HTTP_429');
});
test('one workspace can fail without preventing other 32 from refreshing',async()=>{
 const f=makeDb(),env=envFor(f.db);
 const res=await syncAllSagiWorkspaces(env,{concurrency:3,fetchPage:async({apiKey})=>{
  if(apiKey===env[workspaceSecretName(SAGI_WORKSPACES[5].label)])throw Error('SAGI_HTTP_503');
  return {page:1,perPage:50,total:0,calls:[]};
 }});
 assert.equal(res.status,'partial_failure');assert.equal(res.attempted,SAGI_WORKSPACES.length);
 assert.equal(res.failed,1);assert.equal(res.success,SAGI_WORKSPACES.length-1);
});
test('only the requested recent pages and next independent history page are fetched',async()=>{
 const f=makeDb(),env=envFor(f.db),visited=[];
 const res=await syncAllSagiWorkspaces(env,{concurrency:3,pageSize:2,maxPages:3,fetchPage:async({apiKey,page,pageSize})=>{
  if(apiKey!==env[workspaceSecretName(SAGI_WORKSPACES[0].label)])return {page,perPage:pageSize,total:0,calls:[]};
  visited.push(page);
  return {page,perPage:2,total:10,calls:[src(String(page*10+1)),src(String(page*10+2))]};
 }});
 assert.equal(res.status,'completed');
 assert.deepEqual(visited,[1,2,3]);
 assert.equal(f.state.get('SAGI_Bremer').cursor,'4');
 visited.length=0;
 await syncAllSagiWorkspaces(env,{concurrency:3,pageSize:2,maxPages:3,fetchPage:async({apiKey,page,pageSize})=>{
  if(apiKey!==env[workspaceSecretName(SAGI_WORKSPACES[0].label)])return {page,perPage:pageSize,total:0,calls:[]};
  visited.push(page);
  return {page,perPage:2,total:10,calls:[src(String(page*10+1)),src(String(page*10+2))]};
 }});
 assert.deepEqual(visited,[1,2,4]);
});
