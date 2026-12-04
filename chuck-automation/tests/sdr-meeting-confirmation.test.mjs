import test from 'node:test';
import assert from 'node:assert/strict';
import {addCalendarDays,calendarDayGap,advanceStageForDay,nextAutomaticSdrFollowup,planApprovedSdrFollowup,validateSdrUpdate,validateSdrCallbackChoice,buildSdrFollowupEntry,nextSdrCallbackSubmissionView,FOLLOWUP_RESULTS} from '../src/features/qbo-intake/sdrMeetingConfirmation.js';

test('4+ day gap follows two-day and conditional one-day schedule',()=>{
  assert.equal(calendarDayGap('2026-11-15','2026-11-20'),5);
  assert.equal(advanceStageForDay('2026-11-15','2026-11-20','2026-11-18'),'D2');
  assert.equal(advanceStageForDay('2026-11-15','2026-11-20','2026-11-19'),'D1');
  assert.equal(advanceStageForDay('2026-11-15','2026-11-20','2026-11-19',true),'');
  assert.equal(advanceStageForDay('2026-11-01','2026-11-20','2026-11-18'),'D2');
});
test('0-3 day gap uses one-day call only',()=>{
  assert.equal(advanceStageForDay('2026-11-18','2026-11-20','2026-11-18'),'');
  assert.equal(advanceStageForDay('2026-11-18','2026-11-20','2026-11-19'),'D1');
});
test('date math crosses months and leap years',()=>{
  assert.equal(addCalendarDays('2028-03-01',-2),'2028-02-28');
  assert.equal(addCalendarDays('2026-11-20',-2),'2026-11-18');
  assert.equal(calendarDayGap('2026-11-15','2026-11-20'),5);
  assert.equal(advanceStageForDay('2026-11-22','2026-11-20','2026-11-18'),'');
});
test('dropdown is explicit and notes length constrained',()=>{
  assert.deepEqual(FOLLOWUP_RESULTS.map(x=>x[0]),[
    'CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED','RESCHEDULE_REQUESTED','DECLINED','CANCELLED','OTHER']);
  assert.deepEqual(validateSdrUpdate('NO_ANSWER','Could not reach prospect.'),{});
  assert.ok(validateSdrUpdate('not-a-status','').call_result);
  assert.ok(validateSdrUpdate('CONFIRMED','x'.repeat(2001)).notes);
});

test('Approval auto-selects upcoming D1 SDR SOP task from the real Meeting time, no ATL input',()=>{
  const row={id:'261123-1',booked_date:'2026-11-23',actual_date:'2026-11-25',
    meeting_time:'2:30 PM',time_zone:'America/New_York'};
  const next=nextAutomaticSdrFollowup(row,Date.parse('2026-11-23T14:34:25Z'));
  assert.deepEqual(next,{stage:'D1',dueAtUtc:'2026-11-24T14:30:00.000Z',
    scheduleKey:'2026-11-25T19:30:00.000Z'});
  assert.equal(nextAutomaticSdrFollowup(row,Date.parse('2026-11-24T14:34:00Z')).stage,'H2');
  assert.equal(nextAutomaticSdrFollowup(row,Date.parse('2026-11-25T18:00:00Z')).stage,'H1');
  assert.equal(nextAutomaticSdrFollowup(row,Date.parse('2026-11-25T19:30:00Z')),null);
});
test('Long-lead Meeting auto-selects D2 and never schedules a past reminder',()=>{
  const row={id:'261116-1',booked_date:'2026-11-16',actual_date:'2026-11-20',
    meeting_time:'10:00 AM',time_zone:'America/Chicago'};
  const plan=nextAutomaticSdrFollowup(row,Date.parse('2026-11-17T12:00:00Z'));
  assert.equal(plan.stage,'D2');
  assert.equal(plan.dueAtUtc,'2026-11-18T14:30:00.000Z');
  assert.equal(nextAutomaticSdrFollowup(row,Date.parse('2026-11-22T14:00:00Z')),null);
});
test('Meeting without a verified schedule never fabricates an automatic SDR task',()=>{
  assert.throws(()=>nextAutomaticSdrFollowup({
    booked_date:'2026-11-23',actual_date:'2026-11-25',meeting_time:'',
    time_zone:'America/New_York'
  },Date.parse('2026-11-23T13:00:00Z')),/time/i);
});

test('Approved Slack Meeting stages one idempotent SDR SOP reminder without ATL input',async()=>{
  const row={id:'261123-1',refresh_run_id:'CHUCK_SLACK',booked_date:'2026-11-23',
    actual_date:'2026-11-25',meeting_time:'2:30 PM',
    time_zone:'America/New_York',sdr_member_id:'U_SDR_TEST'};
  const tasks=new Map();
  const db={
    prepare(sql){
      let args=[];
      return {
        bind(...values){args=values;return this},
        async first(){
          if(sql.includes('SELECT q.*'))return row;
          if(sql.includes('FROM org_people'))return {
            member_id:'U_SDR_TEST',team:'SDR',role:'SDR',active:1};
          throw Error('Unexpected mock read: '+sql);
        },
        async run(){
          if(sql.startsWith('INSERT OR IGNORE INTO chuck_meeting_ops_followups')){
            const id=args[0];
            if(tasks.has(id))return {meta:{changes:0}};
            tasks.set(id,{due:args[3],stage:args[6],sdr:args[2]});
            // A real D1 AFTER trigger increases this changes count.
            return {meta:{changes:2}};
          }
          if(sql.startsWith('INSERT OR IGNORE INTO chuck_meeting_ops_stage')||
             sql.startsWith('INSERT OR IGNORE INTO chuck_meeting_ops_events'))
            return {meta:{changes:1}};
          if(sql.startsWith('UPDATE chuck_meeting_ops_followups'))return {meta:{changes:0}};
          throw Error('Unexpected mock write: '+sql);
        }
      };
    },
    async batch(statements){
      return Promise.all(statements.map(x=>x.run()));
    }
  };
  const env={CHUCK_DATA_DB:db,CHUCK_SDR_CONFIRMATION_ENABLED:'true',
    CHUCK_SDR_REMINDERS_ENABLED:'true'};
  const time=new Date('2026-11-23T14:34:25Z');
  const first=await planApprovedSdrFollowup(env,'261123-1',time);
  const second=await planApprovedSdrFollowup(env,'261123-1',time);
  assert.equal(first.planned,true);
  assert.equal(first.stage,'D1');
  assert.equal(first.dueAtUtc,'2026-11-24T14:30:00.000Z');
  assert.equal(second.planned,false);
  assert.equal(tasks.size,1,'Cron or retry must not produce a second task');
  assert.equal(tasks.values().next().value.due,'2026-11-24T14:30:00.000Z');
  const unavailable=await planApprovedSdrFollowup(
    {...env,CHUCK_SDR_REMINDERS_ENABLED:'false'},'261123-1',time);
  assert.equal(unavailable.reason,'SDR_SOP_DISABLED');
});

test('Callback quick choices are relative to selection time and cannot cross Meeting',()=>{
 const now=Date.parse('2026-11-23T14:00:00.000Z');
 const meeting=Date.parse('2026-11-23T18:00:00.000Z');
 for(const [option,minutes] of [['30',30],['60',60],['120',120]]){
  const r=validateSdrCallbackChoice('CALLBACK_REQUESTED',option,'','',meeting,now);
  assert.deepEqual(r,{dueAtUtc:new Date(now+minutes*60000).toISOString(),error:null});
 }
 assert.match(validateSdrCallbackChoice('CALLBACK_REQUESTED','120','','',now+60*60000,now).error,/Reschedule/);
 assert.match(validateSdrCallbackChoice('CALLBACK_REQUESTED','','','',meeting,now).error,/Choose/);
 assert.deepEqual(validateSdrCallbackChoice('NO_ANSWER','','','',meeting,now),{dueAtUtc:null,error:null});
 const custom=validateSdrCallbackChoice('CALLBACK_REQUESTED','CUSTOM','2026-11-23','20:30',meeting,now);
 assert.equal(custom.dueAtUtc,'2026-11-23T15:00:00.000Z','custom date/time must be IST');
 assert.match(validateSdrCallbackChoice('CALLBACK_REQUESTED','CUSTOM','2026-11-23','23:59',meeting,now).error,/before the meeting/);
});

test('SDR Inform Team shows callback durations only after Callback Requested, reschedule opens editor',()=>{
 const row={id:'261123-1',account:'ACME',prospect_name:'Example',company_name:'Demo',
  actual_date:'2026-11-25',meeting_time:'2:30 PM',time_zone:'America/New_York'};
 const base=buildSdrFollowupEntry('token',row);
 assert.equal(base.blocks.filter(x=>x.block_id?.startsWith('callback_')).length,0);
 assert.equal(base.blocks.find(x=>x.block_id==='call_result').dispatch_action,undefined,
   'We intentionally use the submit action as the callback wizard step');
 assert.equal(base.blocks.find(x=>x.block_id==='notes').dispatch_action,undefined,
   'Text notes should not dispatch each keystroke');
 const callback=buildSdrFollowupEntry('token',row,'D1',{status:'CALLBACK_REQUESTED'});
 const quick=callback.blocks.find(x=>x.block_id==='callback_choice');
 assert.equal(quick.dispatch_action,undefined,
   'Custom date/time is revealed by another submit, not a background request');
 assert.deepEqual(quick.element.options.map(x=>x.value),['30','60','120','CUSTOM']);
 assert.equal(callback.blocks.some(x=>x.block_id==='callback_date'),false);
 assert.equal(callback.blocks.some(x=>x.block_id==='callback_time'),false);
 const custom=buildSdrFollowupEntry('token',row,'D1',{status:'CALLBACK_REQUESTED',callbackChoice:'CUSTOM'});
 assert.ok(custom.blocks.some(x=>x.block_id==='callback_date'));
 assert.ok(custom.blocks.some(x=>x.block_id==='callback_time'));
 const requested=buildSdrFollowupEntry('token',row,'D1',{status:'RESCHEDULE_REQUESTED'});
 assert.equal(requested.submit.text,'Reschedule meeting');
 assert.equal(requested.blocks.some(x=>x.block_id==='callback_date'),false);
 assert.match(requested.blocks[0].text.text,/IST/);
});

test('Send update transitions to callback timing choices without creating a task',()=>{
 const row={id:'261123-1',account:'ACME',prospect_name:'Example',company_name:'Demo',
  actual_date:'2026-11-25',meeting_time:'2:30 PM',time_zone:'America/New_York'};
 const token='test-session';
 const first=nextSdrCallbackSubmissionView(token,row,'MANUAL',
   {status:'CALLBACK_REQUESTED',notes:'Prospect asked to call later.'});
 assert.equal(first.callback_id,'chuck_sdr_confirm_update_v1');
 assert.equal(first.private_metadata,token,'same authorized session must be preserved');
 assert.equal(first.submit.text,'Send update');
 assert.equal(first.blocks.find(x=>x.block_id==='call_result').element.initial_option.value,
   'CALLBACK_REQUESTED');
 assert.equal(first.blocks.find(x=>x.block_id==='notes').element.initial_value,
   'Prospect asked to call later.');
 const choices=first.blocks.find(x=>x.block_id==='callback_choice');
 assert.deepEqual(choices.element.options.map(x=>x.value),['30','60','120','CUSTOM']);
 assert.equal(first.blocks.some(x=>x.block_id==='callback_date'),false);
 assert.equal(first.blocks.some(x=>x.block_id==='callback_time'),false);
 for(const offset of ['30','60','120']){
   const result=nextSdrCallbackSubmissionView(token,row,'MANUAL',
     {status:'CALLBACK_REQUESTED',callbackChoice:offset});
   assert.equal(result,null,offset+' should proceed to callback validation and save');
 }
 const custom=nextSdrCallbackSubmissionView(token,row,'MANUAL',
   {status:'CALLBACK_REQUESTED',callbackChoice:'CUSTOM',notes:'Client wants a time.'});
 assert.equal(custom.submit.text,'Schedule callback');
 assert.equal(custom.blocks.find(x=>x.block_id==='callback_choice').element.initial_option.value,'CUSTOM');
 assert.ok(custom.blocks.some(x=>x.block_id==='callback_date'));
 assert.ok(custom.blocks.some(x=>x.block_id==='callback_time'));
 assert.equal(nextSdrCallbackSubmissionView(token,row,'MANUAL',
   {status:'CALLBACK_REQUESTED',callbackChoice:'CUSTOM',
    callbackDate:'2026-11-24',callbackTime:'12:30'}),null,
   'Custom callback with complete time proceeds to validated save');
 assert.equal(nextSdrCallbackSubmissionView(token,row,'MANUAL',
   {status:'RESCHEDULE_REQUESTED'}),null,'Rescheduling flow is unaffected');
 assert.equal(nextSdrCallbackSubmissionView(token,row,'MANUAL',
   {status:'CONFIRMED'}),null,'Other results continue without an extra submit');
});

test('canonical immediate QFR planner resolves unique SDR and schedules future SOP stages only',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 const member='U_SYNTHETIC_SDR',meeting='1154';
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,record_type TEXT,refresh_run_id TEXT,workflow_sdr_member_id TEXT,email TEXT,booked_date TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT,is_approved INTEGER,is_cancelled INTEGER,verdict TEXT);"+
   "CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);"+
   "CREATE VIEW v_canonical_org_people_current AS SELECT * FROM org_people;"+
   "CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,version INTEGER,journey_events_json TEXT,scheduled_actions_json TEXT,next_scheduled_action_due_at_utc TEXT,updated_at_utc TEXT,pm_outcome_history TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_rating INTEGER,pm_notes TEXT,pm_update_date_utc TEXT,pm_attempt_key TEXT,pm_actor_member_id TEXT,pm_latest_event_id TEXT,sdr_followup_count INTEGER,sdr_followup_1 TEXT,sdr_followup_2 TEXT,sdr_followup_3 TEXT,sdr_followup_4 TEXT,sdr_followup_5 TEXT,ops_stage_json TEXT);");
  db.prepare("INSERT INTO org_people(member_id,name,email,team,role,active) VALUES (?,'Synthetic SDR','sdr@example.test','SDR','SDR',1)").run(member);
  db.prepare("INSERT INTO qbo_records VALUES (?,'Meeting','Meeting','QFR',NULL,' SDR@EXAMPLE.TEST ','2026-11-26','2026-11-30','2:00 PM','America/New_York',1,0,NULL)").run(meeting);
  db.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version,journey_events_json,scheduled_actions_json,pm_outcome_history) VALUES (?,'Meeting','APPROVED',1,'[]','[]','[]')").run(meeting);
  const adapter={prepare(sql){let args=[];return {
   bind(...values){args=values;return this},
   async first(){return db.prepare(sql).get(...args)||null},
   async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}}}
  }},batch(){throw Error('Not expected')}};
  const env={CHUCK_DATA_DB:adapter,CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_CANONICAL_OPS_READS_ENABLED:'true',CHUCK_SDR_CONFIRMATION_ENABLED:'true',CHUCK_SDR_REMINDERS_ENABLED:'true'};
  const now=new Date('2026-11-30T16:00:00Z');
  const result=await planApprovedSdrFollowup(env,meeting,now);
  assert.equal(result.planned,true);
  assert.deepEqual(result.stages.map(x=>[x.stage,x.dueAtUtc]),[['H2','2026-11-30T17:00:00.000Z'],['H1','2026-11-30T18:00:00.000Z']]);
  const read=()=>db.prepare('SELECT * FROM qbo_activity').get();
  const tasks=()=>JSON.parse(read().scheduled_actions_json).map(x=>x.data);
  assert.equal(tasks().length,2);
  assert.ok(tasks().every(t=>t.assigned_member_id===member));
  assert.equal(read().next_scheduled_action_due_at_utc,'2026-11-30T17:00:00.000Z');
  assert.equal((await planApprovedSdrFollowup(env,meeting,now)).planned,false);
  assert.equal(tasks().length,2);
  const before=read().version;
  assert.equal((await planApprovedSdrFollowup(env,meeting,new Date('2026-11-30T19:00:00Z'))).reason,'NO_FUTURE_SOP_REMINDER');
  assert.equal((await planApprovedSdrFollowup({...env,CHUCK_SDR_REMINDERS_ENABLED:'false'},meeting,now)).reason,'SDR_SOP_DISABLED');
  db.prepare("INSERT INTO org_people(member_id,name,email,team,role,active) VALUES ('U_OTHER_SDR','Duplicate','sdr@example.test','SDR','SDR',1)").run();
  assert.equal((await planApprovedSdrFollowup(env,meeting,now)).reason,'APPROVED_SDR_NOT_FOUND');
  db.exec("UPDATE org_people SET active=0");
  assert.equal((await planApprovedSdrFollowup(env,meeting,now)).reason,'APPROVED_SDR_NOT_FOUND');
  assert.equal(read().version,before);
  db.prepare("UPDATE org_people SET active=1 WHERE member_id=?").run(member);
  db.prepare("UPDATE qbo_records SET refresh_run_id='CHUCK_SLACK',workflow_sdr_member_id=?,email='unmapped@example.test'").run(member);
  db.exec("UPDATE qbo_activity SET scheduled_actions_json='[]',journey_events_json='[]'");
  const slack=await planApprovedSdrFollowup({...env,CHUCK_CANONICAL_OPS_READS_ENABLED:'false'},meeting,now);
  assert.equal(slack.planned,true);
  assert.deepEqual(slack.stages.map(x=>x.stage),['H2','H1']);
  assert.ok(tasks().every(t=>t.assigned_member_id===member));
  // Existing same-schedule confirmation guard remains authoritative.
  const confirmed=tasks()[0];
  confirmed.task_status='COMPLETED';confirmed.call_result='CONFIRMED';
  db.prepare('UPDATE qbo_activity SET scheduled_actions_json=?').run(JSON.stringify([{origin:'CHUCK_RUNTIME',data:confirmed}]));
  assert.equal((await planApprovedSdrFollowup(env,meeting,now)).planned,false);
  assert.equal(tasks().length,1);
 }finally{db.close();}
});
