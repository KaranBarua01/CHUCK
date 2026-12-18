import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SAGI_WORKSPACES,workspaceSecretName} from '../src/features/sagi/workspaceConfig.js';
import {
 SAGI_FAST_BACKFILL_CRON,SAGI_FAST_BACKFILL_EXPIRY_UTC,
 chooseFastBackfillTargets,runFastSagiBackfill
} from '../src/features/sagi/fastBackfill.js';

const time=Date.parse('2026-11-13T12:00:00Z');
function fakeDb(states=[]){
 let queries=0;
 const db={batch(){},prepare(sql){
  return {
   async run(){queries++;assert(sql.includes('CREATE TABLE IF NOT EXISTS sagi_backfill_state'));return {success:true}},
   async all(){queries++;assert.match(sql,/SELECT workspace_label,phase,last_attempt_at_utc/);
    return {results:states}}
  };
 }};
 return {db,queries:()=>queries};
}
function envWithKeys(db){
 const env={SAGI_FAST_BACKFILL_ENABLED:'true',SAGI_BACKFILL_ENABLED:'true',CHUCK_DATA_DB:db};
 for(let i=0;i<SAGI_WORKSPACES.length;i++)
  env[workspaceSecretName(SAGI_WORKSPACES[i].label)]='FAKE_SAGI_KEY_UNIQUE_'+i;
 return env;
}
test('accelerated trigger is time boxed, and original hourly schedule remains',()=>{
 assert.equal(SAGI_FAST_BACKFILL_CRON,'*/2 * * * *');
 assert.equal(SAGI_FAST_BACKFILL_EXPIRY_UTC,'2026-11-14T06:00:00.000Z');
 const c=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(c,/"SAGI_FAST_BACKFILL_ENABLED": "true"/);
 for(const cron of ['0 4 * * *','30 12-19 * * *','*/2 * * * *'])
  assert(c.includes('"'+cron+'"'));
});
test('disabled and expired invocations do not contact D1',async()=>{
 assert.deepEqual(await runFastSagiBackfill({}, {nowMs:time}),{status:'disabled'});
 assert.deepEqual(await runFastSagiBackfill({
  SAGI_FAST_BACKFILL_ENABLED:'true',SAGI_BACKFILL_ENABLED:'true'
 },{nowMs:Date.parse('2026-11-14T06:01:00Z')}),{status:'expired'});
});
test('selection prefers never synced, skips completed, and applies running/error/429 cooldowns',()=>{
 const names=SAGI_WORKSPACES.map(x=>x.label);
 const states=[
  {workspace_label:names[0],phase:'complete',last_attempt_at_utc:'2026-11-13 11:00:00'},
  {workspace_label:names[1],phase:'running',last_attempt_at_utc:'2026-11-13 11:55:00'},
  {workspace_label:names[2],phase:'error',last_attempt_at_utc:'2026-11-13 11:55:00'},
  {workspace_label:names[3],phase:'rate_limited',last_attempt_at_utc:'2026-11-13 11:45:00'},
  {workspace_label:names[4],phase:'pending',last_attempt_at_utc:'2026-11-13 11:59:00'}
 ];
 const selected=chooseFastBackfillTargets(states,time,{maxWorkspaces:12});
 assert.equal(selected.length,12);
 assert.equal(selected[0].label,names[5]);
 assert(!selected.some(x=>names.slice(0,4).includes(x.label)));
 assert(!selected.some(x=>x.label===names[4])); // oldest/unseen first
});
test('initial tick processes 12 of 33 distinct workspaces without exposing keys',async()=>{
 const f=fakeDb(),env=envWithKeys(f.db),calls=[];
 const report=await runFastSagiBackfill(env,{
  nowMs:time,
  runOne:async(_env,args)=>{
   calls.push(args);
   assert.equal(_env,env);assert.equal(args.client,args.workspace==='SAGI_Bremer'?'Bremer':null);
   assert.equal(args.apiKey,env[workspaceSecretName(args.workspace)]);
   return {workspace:args.workspace,status:'pending',seen:500};
  }
 });
 assert.equal(report.status,'progress');
 assert.equal(report.attempted,12);
 assert.equal(report.stored,6000);
 assert.equal(f.queries(),2);
 assert.equal(new Set(calls.map(x=>x.workspace)).size,12);
 assert.equal(calls[0].workspace,'SAGI_Bremer');
 assert(!JSON.stringify(report).includes('FAKE_SAGI_KEY_UNIQUE'));
});
test('already finished 33 workspaces make no extra provider request',async()=>{
 const rows=SAGI_WORKSPACES.map(x=>({workspace_label:x.label,phase:'complete'}));
 const f=fakeDb(rows),env=envWithKeys(f.db);
 const report=await runFastSagiBackfill(env,{
  nowMs:time,runOne:()=>{throw Error('should not fetch')}
 });
 assert.deepEqual(report,{status:'complete',attempted:0,completed:SAGI_WORKSPACES.length});
});
test('HTTP 429 stops after the current bounded batch',async()=>{
 const f=fakeDb(),env=envWithKeys(f.db),calls=[];
 const report=await runFastSagiBackfill(env,{nowMs:time,
  runOne:async(_env,{workspace})=>{
   calls.push(workspace);
   return {workspace,status:workspace===SAGI_WORKSPACES[0].label?'rate_limited':'pending',
    code:workspace===SAGI_WORKSPACES[0].label?'SAGI_HTTP_429':undefined};
  }
 });
 assert.equal(report.status,'rate_limited');
 assert.equal(report.attempted,2);
 assert.equal(calls.length,2);
});
test('partial source failure does not prevent other workspaces during the same tick',async()=>{
 const f=fakeDb(),env=envWithKeys(f.db);
 const report=await runFastSagiBackfill(env,{nowMs:time,
  runOne:async(_env,{workspace})=>{
   if(workspace===SAGI_WORKSPACES[0].label)throw Error('SAGI_HTTP_503');
   return {workspace,status:'complete',seen:1};
  }
 });
 assert.equal(report.status,'partial_failure');
 assert.equal(report.failed,1);
 assert.equal(report.attempted,12);
 assert.equal(report.completed,11);
});
