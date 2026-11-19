import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {
  upcomingOpsCtWindow,currentOpsCtDate,listUpcomingMeetingOps,
  listOverdueMeetingFollowups,readMeetingOpsTimeline,
  recordMeetingOpsEvent,updateMeetingOpsStage,
  listPendingMeetingFollowups,planMeetingFollowup,completeMeetingFollowup
} from '../src/features/qbo-intake/meetingOpsStage.js';

const migration=readFileSync(new URL('../migrations/meeting-ops-staging-20261119.sql',import.meta.url),'utf8');
function fixture(){
  const c=new DatabaseSync(':memory:');
  c.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE qbo_records (
      id TEXT PRIMARY KEY,qbo TEXT NOT NULL,record_type TEXT NOT NULL,
      refresh_run_id TEXT,updated_at TEXT,actual_date TEXT,
      meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,booked_date TEXT,
      account TEXT,company_name TEXT,prospect_name TEXT,time_zone TEXT,
      is_approved INTEGER,verdict TEXT,event TEXT,canonical_status TEXT,
      is_rescheduled INTEGER DEFAULT 0,is_cancelled INTEGER DEFAULT 0,
      is_show INTEGER DEFAULT 0,is_no_show INTEGER DEFAULT 0
    );
    CREATE TABLE qbo_intake_submissions(
      submission_id TEXT PRIMARY KEY,response_id TEXT,qbo_type TEXT
    );
    CREATE TABLE qbo_intake_events(
      event_id TEXT PRIMARY KEY,submission_id TEXT,event_type TEXT,
      actor_member_id TEXT,happened_at TEXT,details_json TEXT
    );
    CREATE TABLE meeting_outcome_ledger(
      event_id TEXT PRIMARY KEY,response_id TEXT,source_event_id TEXT,
      event_kind TEXT,recorded_by_member_id TEXT,recorded_at_utc TEXT,
      verdict TEXT,prospect_showed INTEGER,client_showed INTEGER,ops_rating INTEGER
    );
  `);
  c.exec(migration);
  const add=c.prepare('INSERT INTO qbo_records '+
    '(id,qbo,record_type,refresh_run_id,updated_at,actual_date,meeting_datetime_ct,'+
    'meeting_datetime_ist,booked_date,account,company_name,prospect_name,time_zone,is_approved) '+
    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const at='2026-11-19T00:00:00.000Z';
  const meet=(id,date,src='QFR',approved=1)=>
    add.run(id,'Meeting','Meeting',src==='CHUCK'?'CHUCK_SLACK':'QFR_REFRESH',
      at,date,date+'T10:00:00',date+'T21:30:00','2026-11-15',
      'A Client','A Prospect','Jane','America/Chicago',approved);
  meet('1001','2026-11-19');
  meet('1002','2026-11-25');
  meet('1003','2026-11-26');
  meet('1004','2026-11-20','QFR',0);
  meet('A12','2026-11-21','CHUCK');
  add.run('NDA1','NDA','NonMeeting','QFR_REFRESH',at,'2026-11-19',null,null,
    '2026-11-15','Client','Prospect','Jane','America/Chicago',1);
  const adapter={
    prepare(sql){
      let params=[];
      const out={bind(...vals){params=vals;return this;},
        first(){return c.prepare(sql).get(...params)||null;},
        all(){return {results:c.prepare(sql).all(...params)};},
        run(){const res=c.prepare(sql).run(...params);return {meta:{changes:Number(res.changes)}};}};
      return out;
    },
    async batch(statements){
      c.exec('BEGIN IMMEDIATE');
      try{
        const out=statements.map(x=>x.run());
        c.exec('COMMIT');return out;
      }catch(e){c.exec('ROLLBACK');throw e;}
    }
  };
  return {c,env:{CHUCK_DATA_DB:adapter},meet};
}

test('migration: seven-day window is CT-bounded, not a copied source table',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  assert.deepEqual(upcomingOpsCtWindow('2026-11-19'),{
    start:'2026-11-19',end:'2026-11-25'
  });
  assert.equal(currentOpsCtDate(new Date('2026-11-19T02:00:00Z')),'2026-11-18');
  assert.throws(()=>upcomingOpsCtWindow('2026-02-30'),/Invalid CT date/);
  const got=await listUpcomingMeetingOps(f.env,{startCtDate:'2026-11-19'});
  assert.deepEqual(got.map(x=>x.meeting_id),['1001','A12','1002']);
  assert.equal(got.find(x=>x.meeting_id==='1001').ops_workflow_status,'OPEN');
  assert.equal(f.c.prepare('SELECT COUNT(*) AS n FROM chuck_meeting_ops_stage').get().n,0);
});

test('follow-ups are individually stored, audit-backed and idempotent',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  const args={meetingId:'1001',actorId:'U12345678',
    actionId:'followup-planned-1',dueAtUtc:'2026-11-20T15:00:00.000Z',
    assignedMemberId:'U12345678',contactTarget:'CLIENT',notes:'Call to confirm'};
  const a=await planMeetingFollowup(f.env,args);
  assert.equal(a.ok,true);
  assert.equal(a.taskId,'followup:followup-planned-1');
  assert.equal((await planMeetingFollowup(f.env,args)).already,true);
  assert.equal(f.c.prepare('SELECT COUNT(*) AS n FROM chuck_meeting_ops_followups').get().n,1);
  assert.equal((await listPendingMeetingFollowups(f.env,'1001')).length,1);
  assert.equal((await listOverdueMeetingFollowups(f.env,{
    asOfUtc:'2026-11-21T00:00:00.000Z'
  })).length,1);
  const done=await completeMeetingFollowup(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'followup-done-1',
    taskId:a.taskId,callResult:'NO_ANSWER',notes:'Voicemail left'
  });
  assert.equal(done.ok,true);
  assert.equal((await completeMeetingFollowup(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'followup-done-1',
    taskId:a.taskId,callResult:'NO_ANSWER'
  })).already,true);
  const task=f.c.prepare('SELECT * FROM chuck_meeting_ops_followups WHERE task_id=?')
    .get(a.taskId);
  assert.equal(task.task_status,'COMPLETED');
  assert.equal(task.call_result,'NO_ANSWER');
  assert.equal((await listOverdueMeetingFollowups(f.env,{
    asOfUtc:'2026-11-21T00:00:00.000Z'
  })).length,0);
  const history=await readMeetingOpsTimeline(f.env,'1001');
  assert.deepEqual(new Set(history.map(x=>x.event_type)),
    new Set(['FOLLOWUP_PLANNED','FOLLOWUP_COMPLETED']));
  assert.equal(f.c.prepare('SELECT COUNT(*) AS n FROM qbo_records WHERE id=?')
    .get('1001').n,1);
  assert.throws(()=>f.c.prepare('UPDATE chuck_meeting_ops_events SET event_type=?')
    .run('BAD'),/immutable/);
  assert.throws(()=>f.c.prepare('DELETE FROM chuck_meeting_ops_events')
    .run(),/cannot be deleted/);
});

test('OPS current-state updates preserve before and after without updating QBO',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  const initial=await updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'ops-status-one',
    patch:{workflow_status:'WAITING_ON_CLIENT',
      confirmation_status:'PENDING',next_action:'Call again'}
  });
  assert.equal(initial.ok,true);
  const second=await updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'ops-status-two',
    patch:{confirmation_status:'CONFIRMED',next_action:''}
  });
  assert.equal(second.ok,true);
  assert.equal((await updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'ops-status-two',
    patch:{confirmation_status:'CONFIRMED',next_action:''}
  })).already,true);
  assert.equal(f.c.prepare('SELECT confirmation_status FROM chuck_meeting_ops_stage '+
    'WHERE meeting_id=?').get('1001').confirmation_status,'CONFIRMED');
  const e=f.c.prepare('SELECT old_value_json,new_value_json FROM chuck_meeting_ops_events '+
    "WHERE event_id='ops:ops-status-two'").get();
  assert.equal(JSON.parse(e.old_value_json).confirmation_status,'PENDING');
  assert.equal(JSON.parse(e.new_value_json).confirmation_status,'CONFIRMED');
  assert.equal(f.c.prepare('SELECT actual_date FROM qbo_records WHERE id=?')
    .get('1001').actual_date,'2026-11-19');
  await assert.rejects(()=>updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'ops-bad',
    patch:{actual_date:'2026-11-24'}
  }),/disallowed/);
  await assert.rejects(()=>updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'ops-fake-outcome',
    patch:{outcome_review_status:'VERIFIED'}
  }),/Verified outcomes/);
});

test('reschedule requests are proposals, with previous/new CT dates stored immutably',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await recordMeetingOpsEvent(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'request-rs-1',
    eventType:'RESCHEDULE_REQUESTED',eventStatus:'PROPOSED',
    before:{date:'2026-11-19'},after:{date:'2026-11-23',time:'11:00 AM CT'},
    previousDateCt:'2026-11-19',newDateCt:'2026-11-23'
  });
  const history=await readMeetingOpsTimeline(f.env,'1001');
  assert.equal(history.length,1);
  assert.equal(history[0].event_status,'PROPOSED');
  assert.equal(history[0].previous_meeting_date_ct,'2026-11-19');
  assert.equal(history[0].new_meeting_date_ct,'2026-11-23');
  assert.equal(f.c.prepare('SELECT actual_date FROM qbo_records WHERE id=?')
    .get('1001').actual_date,'2026-11-19');
  await assert.rejects(()=>recordMeetingOpsEvent(f.env,{
    meetingId:'1001',actorId:'U12345678',actionId:'unverified-rs',
    eventType:'RESCHEDULED',eventStatus:'VERIFIED',
    before:{date:'2026-11-19'},after:{date:'2026-11-23'}
  }),/authoritative source event/);
});

test('the unified timeline retains existing CHUCK A-series events',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  f.c.prepare('INSERT INTO qbo_intake_submissions VALUES (?,?,?)')
    .run('submission-a12','A12','Meeting');
  f.c.prepare('INSERT INTO qbo_intake_events VALUES (?,?,?,?,?,?)')
    .run('schedule-a12','submission-a12','RESCHEDULED','U12345678',
      '2026-11-19T15:00:00.000Z',
      JSON.stringify({old:{ct:'2026-11-21T10:00:00'},
        new:{ct:'2026-11-23T10:00:00'}}));
  const history=await readMeetingOpsTimeline(f.env,'A12');
  assert.equal(history.length,1);
  assert.equal(history[0].source_name,'CHUCK_INTAKE');
  assert.equal(history[0].event_type,'RESCHEDULED');
  assert.equal(history[0].previous_meeting_date_ct,'2026-11-21T10:00:00');
});

test('contested OPS stage mutation rolls back rather than leaving an unaudited change',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  await updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U_TEST',actionId:'first-status',
    patch:{confirmation_status:'PENDING'}
  });
  const original=f.env.CHUCK_DATA_DB.batch;
  f.env.CHUCK_DATA_DB.batch=async statements=>{
    f.c.prepare("UPDATE chuck_meeting_ops_stage SET version=version+1 WHERE meeting_id=?")
      .run('1001');
    return original(statements);
  };
  await assert.rejects(()=>updateMeetingOpsStage(f.env,{
    meetingId:'1001',actorId:'U_TEST',actionId:'competing-status',
    patch:{confirmation_status:'CONFIRMED'}
  }),/NOT NULL|constraint/i);
  const row=f.c.prepare('SELECT confirmation_status FROM chuck_meeting_ops_stage WHERE meeting_id=?')
    .get('1001');
  assert.equal(row.confirmation_status,'PENDING');
  assert.equal(f.c.prepare('SELECT COUNT(*) AS n FROM chuck_meeting_ops_events').get().n,1);
});

test('contested follow-up completion is never written without its audit event',async t=>{
  const f=fixture();t.after(()=>f.c.close());
  const created=await planMeetingFollowup(f.env,{
    meetingId:'1001',actorId:'U_TEST',actionId:'task-created',
    dueAtUtc:'2026-11-20T12:00:00.000Z'
  });
  const original=f.env.CHUCK_DATA_DB.batch;
  f.env.CHUCK_DATA_DB.batch=async statements=>{
    f.c.prepare('UPDATE chuck_meeting_ops_followups SET '+
      "task_status='COMPLETED',call_result='OTHER',completed_at_utc=? WHERE task_id=?")
      .run('2026-11-19T12:00:00.000Z',created.taskId);
    return original(statements);
  };
  await assert.rejects(()=>completeMeetingFollowup(f.env,{
    meetingId:'1001',actorId:'U_TEST',actionId:'competing-completion',
    taskId:created.taskId,callResult:'CONFIRMED'
  }),/NOT NULL|constraint/i);
  assert.equal(f.c.prepare('SELECT call_result FROM chuck_meeting_ops_followups WHERE task_id=?')
    .get(created.taskId).call_result,'OTHER');
  assert.equal(f.c.prepare('SELECT COUNT(*) AS n FROM chuck_meeting_ops_events').get().n,1);
});
