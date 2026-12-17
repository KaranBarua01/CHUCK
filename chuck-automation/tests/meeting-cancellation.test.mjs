import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {cancelMeeting} from '../src/features/qbo-intake/meetingCancellation.js';
import {handleLynxPmWorkflow} from '../src/features/qbo-intake/lynxPmWorkflowBridge.js';

const actor='U000000001',at='2026-12-01T00:00:00.000Z';
const input={id:'261201001',actor,source:'LYNX_PM',requestId:'12345678-1234-4123-8123-123456789abc',expectedVersion:1,expectedUpdatedAt:at};
function fixture(t){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 sql.exec(`
  CREATE TABLE qbo_records(id INTEGER PRIMARY KEY,qbo TEXT,record_type TEXT,is_approved INTEGER,
   actual_date TEXT,meeting_time TEXT,time_zone TEXT,canonical_status TEXT,verdict TEXT,event TEXT,
   is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_confirmed INTEGER,updated_at TEXT,
   call_recording TEXT,refresh_run_id TEXT,workflow_source_channel_id TEXT,workflow_submission_id TEXT,
   workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,account TEXT,
   company_name TEXT,prospect_name TEXT,prospect_email TEXT,booked_date TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT);
  CREATE TABLE qbo_activity(response_id INTEGER PRIMARY KEY,qbo_type TEXT,approval_status TEXT,version INTEGER,
   pm_update_date_utc TEXT,journey_events_json TEXT,scheduled_actions_json TEXT,next_scheduled_action_due_at_utc TEXT,
   next_sdr_followup_task_id TEXT,next_sdr_followup_due_at_utc TEXT,next_sdr_followup_status TEXT,
   next_sdr_followup_owner_member_id TEXT,updated_at_utc TEXT);
  CREATE TABLE qbo_admin_archives(record_id INTEGER,restored_at TEXT);
  CREATE TABLE qbo_admin_field_overrides(record_id INTEGER,field_name TEXT,value_json TEXT,active INTEGER);
  CREATE TABLE qbo_admin_action_audit(event_id TEXT PRIMARY KEY,request_id TEXT UNIQUE,record_id INTEGER,
   action TEXT,actor_member_id TEXT,reason TEXT,before_json TEXT,after_json TEXT,recorded_at TEXT,guard INTEGER CHECK(guard=1));
  CREATE TABLE org_people(member_id TEXT,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,
   active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);
 `);
 sql.prepare(`INSERT INTO qbo_records(id,qbo,record_type,is_approved,actual_date,meeting_time,time_zone,
  canonical_status,is_show,is_no_show,is_cancelled,is_confirmed,updated_at,call_recording,refresh_run_id,workflow_source_channel_id)
  VALUES(261201001,'Meeting','Meeting',1,'2027-01-01','10:00 AM','America/New_York','Approved',0,0,0,1,?,'F_RECORDING','CHUCK_SLACK','C_PRODUCTION')`).run(at);
 const events=JSON.stringify([{origin:'CHUCK_RUNTIME',data:{event_id:'original',event_type:'APPROVED'}}]);
 const tasks=JSON.stringify([{data:{task_id:'planned',task_status:'PLANNED'}},{data:{task_id:'done',task_status:'COMPLETED'}}]);
 sql.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version,journey_events_json,scheduled_actions_json) VALUES(261201001,'Meeting','APPROVED',1,?,?)").run(events,tasks);
 sql.prepare("INSERT INTO org_people(member_id,name,email,team,role,active) VALUES(?,'PM fixture','pm@example.test','APM','PM',1)").run(actor);
 const db={prepare(text){const statement=sql.prepare(text);return {bind(...args){return {
  async first(){return statement.get(...args)||null},statement,args
 }}}},async batch(statements){
  sql.exec('BEGIN');
  try{const result=statements.map(x=>({meta:{changes:Number(x.statement.run(...x.args).changes)}}));sql.exec('COMMIT');return result}
  catch(error){sql.exec('ROLLBACK');throw error}
 }};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_DB_PRIMARY_ENABLED:'true',CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_INTEGER_RESPONSE_IDS_ENABLED:'true'};
 const override=(field,active=1)=>sql.prepare('INSERT INTO qbo_admin_field_overrides VALUES(261201001,?,?,?)').run(field,JSON.stringify(field==='call_recording'?'F_RECORDING':'Approved'),active);
 const snapshot=()=>({master:sql.prepare('SELECT * FROM qbo_records').get(),activity:sql.prepare('SELECT * FROM qbo_activity').get(),audit:sql.prepare('SELECT * FROM qbo_admin_action_audit').all()});
 return {sql,db,env,override,snapshot};
}

test('cancellation preserves an unrelated recording override and ignores inactive status overrides',async t=>{
 const f=fixture(t);f.override('call_recording');f.override('verdict',0);
 const before=f.snapshot(),overrides=f.sql.prepare('SELECT * FROM qbo_admin_field_overrides').all();
 const result=await cancelMeeting(f.env,input);
 assert.equal(result.ok,true,JSON.stringify(result));
 const after=f.snapshot();
 assert.equal(after.master.canonical_status,'Cancelled');assert.equal(after.master.is_cancelled,1);
 assert.equal(after.master.call_recording,'F_RECORDING');assert.equal(after.master.actual_date,'2027-01-01');
 assert.deepEqual(f.sql.prepare('SELECT * FROM qbo_admin_field_overrides').all(),overrides);
 assert.equal(after.activity.version,2);
 const events=JSON.parse(after.activity.journey_events_json);
 assert.deepEqual(events.slice(0,-1),JSON.parse(before.activity.journey_events_json));
 assert.equal(events.at(-1).data.event_type,'MEETING_CANCELLED');
 assert.deepEqual(JSON.parse(after.activity.scheduled_actions_json).map(x=>x.data.task_status),['CANCELLED','COMPLETED']);
 assert.equal(after.audit.length,1);assert.equal(after.audit[0].actor_member_id,actor);
 assert.equal((await cancelMeeting(f.env,input)).already,true);
 assert.deepEqual(f.snapshot(),after);
});

test('cancellation refuses protected fields it writes without changing the meeting or reminders',async t=>{
 for(const field of ['canonical_status','verdict','event','is_cancelled','is_confirmed','is_show','is_no_show','updated_at']){
  await t.test(field,async t=>{
   const f=fixture(t);f.override(field);const before=f.snapshot();
   const result=await cancelMeeting(f.env,input);
   assert.equal(result.reason,'protected-cancellation-fields');assert.equal(result.ok,false);
   assert.deepEqual(f.snapshot(),before);
  });
 }
});

test('a protected override added after reading the meeting rolls back the entire cancellation',async t=>{
 const f=fixture(t),batch=f.db.batch,before=f.snapshot();
 f.db.batch=async statements=>{f.override('verdict');return batch(statements)};
 assert.equal((await cancelMeeting(f.env,input)).ok,false);
 assert.deepEqual(f.snapshot(),before);
 assert.equal(f.sql.prepare('SELECT count(*) AS n FROM qbo_admin_field_overrides').get().n,1);
});

test('LYNX explains a protected cancellation instead of reporting a generic database failure',async t=>{
 const f=fixture(t);f.override('verdict');
 const token='x'.repeat(64),{source,...body}=input;
 const response=await handleLynxPmWorkflow(new Request('https://chuck-automation.internal/internal/lynx-pm/cancel',{
  method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)
 }),{...f.env,CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:token,CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C_PILOT'});
 assert.equal(response.status,409);
 const result=await response.json();
 assert.match(result.error,/protected correction/i);assert.match(result.error,/administrator/i);
 assert.doesNotMatch(result.error,/database-failure/);
});
