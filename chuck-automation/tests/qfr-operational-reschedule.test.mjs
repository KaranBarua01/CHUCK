import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {applyQfrMeetingReschedule} from '../src/features/qbo-intake/qfrMeetingReschedule.js';
import {QFR_OPERATIONAL_OVERRIDE_SQL,QFR_OPERATIONAL_SCHEDULE_FIELDS} from '../src/data/qfr/sync/d1Sync.js';

const form={
 converted:{utc_iso:'2026-12-09T16:30:00.000Z',source_date:'2026-12-09',
  source_time:'11:30 AM',source_timezone:'America/Chicago',
  meeting_datetime_ct:'2026-12-09T10:30:00',
  meeting_datetime_ist:'2026-12-09T22:00:00',slot_ct:'10:30 AM'},
 prospectName:'Original prospect',prospectEmail:'person@example.test'
};
const actor='U0C0FJBDRGC',id='1038',requestId='12345678-1234-4123-8123-123456789abc';
function fixture({approved=true,shown=false,clientAbsent=false,masterShow=false,revision=1,masterTime='11:30 AM',changeCount=1}={}){
 const state={
  master:{response_id:id,id,qbo:'Meeting',record_type:'Meeting',refresh_run_id:'SCHEDULE_202611260930',
   account:'First Metals',company_name:'Lift Products Inc.',prospect_name:'Original prospect',
   prospect_email:'person@example.test',sdr_email:'sdr@example.test',booked_date:'2026-11-20',
   actual_date:'2026-12-02',meeting_time:masterTime,time_zone:'America/Chicago',
   meeting_datetime_ct:'2026-12-02T11:30:00',
   meeting_datetime_ist:'2026-12-02T23:00:00',canonical_status:'Approved',
   is_show:masterShow?1:0,is_no_show:0,is_cancelled:0,verdict:masterShow?'Show':null,
   updated_at:'2026-11-26T08:00:00Z',is_approved:approved?1:0,
   approved:approved?'Yes':'No'},
  activity:{response_id:id,qbo_type:'Meeting',version:revision,
   approval_status:approved?'APPROVED':'PENDING',journey_events_json:'[]',scheduled_actions_json:'[]',
   pm_outcome_history:'[]',pm_prospect_showed:shown?1:null,
   pm_client_showed:shown?(clientAbsent?0:1):null,pm_attempt_key:shown?'qfr|2026-12-02|11:30 AM|America/Chicago':null},
  writes:[],reads:[]
 };
 const db={prepare(sql){const stmt={sql,args:[],bind(...a){this.args=a;return this},
  async first(){state.reads.push(this);
   if(sql.includes('FROM qbo_activity a JOIN qbo_records q'))return approved?{...state.master,legacy:true,origin:'QFR'}:null;
   if(sql.includes('FROM qbo_activity WHERE response_id='))return state.activity;
   if(sql.includes('FROM org_people')||sql.includes('FROM v_canonical_org_people_current'))
    return {member_id:actor,role:'PM',team:'APM',active:1,email:'pm@example.test'};
   if(sql.includes('FROM sdr_reporting_mapping')||sql.includes('FROM v_canonical_sdr_reporting_current'))
    return null;
   throw Error('Unexpected read: '+sql);
  },
  async run(){state.writes.push(this);
   if(!sql.startsWith('UPDATE qbo_records SET actual_date='))throw Error('Unexpected write: '+sql);
   return {meta:{changes:changeCount}};
  }};
  return stmt
 }};
 return {env:{CHUCK_DATA_DB:db},state};
}
test('numeric QFR PM reschedule performs a single guarded master write with audit payload',async()=>{
 const {env,state}=fixture();
 const out=await applyQfrMeetingReschedule(env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1);
 assert.equal(out.ok,true);
 assert.equal(out.sourceConfirmed,true);
 assert.equal(out.workbookSyncRequired,true);
 assert.equal(out.schedule.old.date,'2026-12-02');
 assert.equal(out.schedule.new.date,'2026-12-09');
 assert.equal(state.writes.length,1);
 const write=state.writes[0];
 assert.match(write.sql,/workflow_last_reschedule_json/);
 assert.match(write.sql,/a\.version=\?/);
 assert.match(write.sql,/COALESCE\(a\.pm_attempt_key,''\)=\?/);
 assert.match(write.sql,/COALESCE\(a\.pm_prospect_showed,0\)=1/);
 assert.match(write.sql,/COALESCE\(a\.pm_client_showed,0\)=1/);
 assert.match(write.sql,/COALESCE\(refresh_run_id,''\)<>'CHUCK_SLACK'/);
 const event=JSON.parse(write.args.find(a=>typeof a==='string'&&a.startsWith('{"event_id"')));
 assert.equal(event.event_type,'RESCHEDULED');
 assert.equal(event.source,'QFR_OPERATIONAL_RESCHEDULE');
 assert.equal(event.request_id,requestId);
 assert.equal(event.old.date,'2026-12-02');
});
test('numeric QFR rescheduling rejects completed Shows, pending approval, stale revisions and identity edits',async()=>{
 const shown=fixture({shown:true});
 const s=await applyQfrMeetingReschedule(shown.env,{response_id:id},actor,form,'LYNX-VIEW',requestId);
 assert.equal(s.ok,false);
 assert.equal(shown.state.writes.length,0);
 const pending=fixture({approved:false});
 const p=await applyQfrMeetingReschedule(pending.env,{response_id:id},actor,form,'LYNX-VIEW',requestId);
 assert.equal(p.ok,false);
 const stale=fixture();
 const x=await applyQfrMeetingReschedule(stale.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,99);
 assert.equal(x.ok,false);
 const identity=fixture();
 const y=await applyQfrMeetingReschedule(identity.env,{response_id:id},actor,
  {...form,prospectEmail:'changed@example.test'},'LYNX-VIEW',requestId,1);
 assert.equal(y.ok,false);
});
test('both QFR importers preserve runtime schedules; workbook source remains independently visible',()=>{
 const dataSource=readFileSync(new URL('../../chuck-data-engine/src/data/qfr/sync/d1Sync.js',import.meta.url),'utf8');
 const workerSource=readFileSync(new URL('../src/data/qfr/sync/d1Sync.js',import.meta.url),'utf8');
 for(const source of [dataSource,workerSource]){
  assert.match(source,/workflow_qfr_source_schedule_json=CASE WHEN/);
  assert.match(source,/QFR_OPERATIONAL_OVERRIDE_SQL/);
  assert.match(source,/actual_date/);
  assert.match(source,/meeting_datetime_ct/);
  assert.match(source,/qbo_records\.workflow_last_reschedule_json/);
  assert.match(source,/qbo_records\.id NOT GLOB/);
 }
 assert.match(QFR_OPERATIONAL_OVERRIDE_SQL,/event_type/);
 assert.ok(QFR_OPERATIONAL_SCHEDULE_FIELDS.has('meeting_datetime_ct'));
 assert.ok(QFR_OPERATIONAL_SCHEDULE_FIELDS.has('actual_date'));
 assert.ok(QFR_OPERATIONAL_SCHEDULE_FIELDS.has('verdict'));
 assert.ok(!QFR_OPERATIONAL_SCHEDULE_FIELDS.has('approved'));
});
test('migration projects QFR history and ignores operational updates in QFR observation trigger',()=>{
 const migration=readFileSync(new URL('../migrations/qfr-operational-rescheduling-20261126.sql',import.meta.url),'utf8');
 assert.match(migration,/CREATE TRIGGER trg_qbo_twotable_qfr_reschedule/);
 assert.match(migration,/NEW\.workflow_last_reschedule_json IS NOT OLD\.workflow_last_reschedule_json/);
 assert.match(migration,/NEW\.workflow_last_reschedule_json IS OLD\.workflow_last_reschedule_json/);
 assert.match(migration,/pm_outcome_history/);
 assert.match(migration,/scheduled_actions_json/);
 assert.match(migration,/workflow_qfr_source_schedule_json/);
});

test('QFR D1 trigger-inclusive change count accepts success but rejects zero',async()=>{
 for(const [changeCount,ok] of [[3,true],[0,false]]){
  const f=fixture({changeCount});
  const out=await applyQfrMeetingReschedule(f.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1);
  assert.equal(out.ok,ok);
  assert.equal(f.state.writes.length,1);
 }
});
test('captured QFR reschedule SQL executes for NULL PM outcome and protects completed Show',async()=>{
 const f=fixture();
 assert.equal((await applyQfrMeetingReschedule(f.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1)).ok,true);
 const write=f.state.writes[0];
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,record_type TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,slot_ct TEXT,canonical_status TEXT,is_rescheduled INTEGER,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_confirmed INTEGER,verdict TEXT,event TEXT,lead_days INTEGER,booked_date TEXT,workflow_last_reschedule_json TEXT,updated_at TEXT,refresh_run_id TEXT,is_approved INTEGER,approved TEXT);"+
   "CREATE TABLE qbo_activity(response_id TEXT,qbo_type TEXT,approval_status TEXT,version INTEGER,pm_attempt_key TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER);"+
   "CREATE TRIGGER project_qfr_schedule AFTER UPDATE ON qbo_records BEGIN UPDATE qbo_activity SET version=version+1 WHERE response_id=NEW.id; END;");
  const m=f.state.master;
  const reset=()=>{
   db.exec('DELETE FROM qbo_records;DELETE FROM qbo_activity;');
   db.prepare("INSERT INTO qbo_records(id,qbo,record_type,actual_date,meeting_time,time_zone,updated_at,refresh_run_id,is_approved,approved,is_show,booked_date) VALUES (?,'Meeting','Meeting',?,?,?,?,?,1,'Yes',0,?)").run(id,m.actual_date,m.meeting_time,m.time_zone,m.updated_at,m.refresh_run_id,m.booked_date);
   db.prepare("INSERT INTO qbo_activity VALUES (?,'Meeting','APPROVED',1,NULL,NULL,NULL)").run(id);
  };
  reset();
  assert.equal(Number(db.prepare(write.sql).run(...write.args).changes),1);
  assert.equal(db.prepare('SELECT actual_date FROM qbo_records').get().actual_date,form.converted.source_date);
  assert.equal(db.prepare('SELECT version FROM qbo_activity').get().version,2);
  reset();
  const attempt=write.args.at(-1);
  db.prepare('UPDATE qbo_activity SET pm_attempt_key=?,pm_prospect_showed=1,pm_client_showed=1').run(attempt);
  assert.equal(Number(db.prepare(write.sql).run(...write.args).changes),0);
  assert.equal(db.prepare('SELECT actual_date FROM qbo_records').get().actual_date,m.actual_date);
 }finally{db.close();}
});

test('QFR Show (needs rescheduling) can be rescheduled; a real Show and an unrecorded Show verdict cannot',async()=>{
 const cns=fixture({shown:true,clientAbsent:true,masterShow:true});
 const ok=await applyQfrMeetingReschedule(cns.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1);
 assert.equal(ok.ok,true,JSON.stringify(ok));assert.equal(cns.state.writes.length,1)
 const real=fixture({shown:true,masterShow:true});
 assert.equal((await applyQfrMeetingReschedule(real.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1)).ok,false);assert.equal(real.state.writes.length,0)
 const verdictOnly=fixture({masterShow:true});
 assert.equal((await applyQfrMeetingReschedule(verdictOnly.env,{response_id:id},actor,form,'LYNX-VIEW',requestId,1)).ok,false);assert.equal(verdictOnly.state.writes.length,0)
 const write=cns.state.writes[0];
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,record_type TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,slot_ct TEXT,canonical_status TEXT,is_rescheduled INTEGER,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_confirmed INTEGER,verdict TEXT,event TEXT,lead_days INTEGER,booked_date TEXT,workflow_last_reschedule_json TEXT,updated_at TEXT,refresh_run_id TEXT,is_approved INTEGER,approved TEXT);"+
   "CREATE TABLE qbo_activity(response_id TEXT,qbo_type TEXT,approval_status TEXT,version INTEGER,pm_attempt_key TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER);")
  const m=cns.state.master,attempt='qfr|2026-12-02|11:30 AM|America/Chicago'
  const run=client=>{db.exec('DELETE FROM qbo_records;DELETE FROM qbo_activity;')
   db.prepare("INSERT INTO qbo_records(id,qbo,record_type,actual_date,meeting_time,time_zone,updated_at,refresh_run_id,is_approved,approved,is_show,verdict,booked_date) VALUES (?,'Meeting','Meeting',?,?,?,?,?,1,'Yes',1,'Show',?)").run(id,m.actual_date,m.meeting_time,m.time_zone,m.updated_at,m.refresh_run_id,m.booked_date)
   db.prepare("INSERT INTO qbo_activity VALUES (?,'Meeting','APPROVED',1,?,1,?)").run(id,attempt,client)
   return Number(db.prepare(write.sql).run(...write.args).changes)}
  assert.equal(run(0),1)
  assert.equal(run(1),0)
 }finally{db.close();}
})
