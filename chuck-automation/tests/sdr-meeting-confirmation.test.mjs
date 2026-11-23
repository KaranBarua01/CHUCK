import test from 'node:test';
import assert from 'node:assert/strict';
import {addCalendarDays,calendarDayGap,advanceStageForDay,nextAutomaticSdrFollowup,planApprovedSdrFollowup,validateSdrUpdate,FOLLOWUP_RESULTS} from '../src/features/qbo-intake/sdrMeetingConfirmation.js';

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
    'CONFIRMED','NO_ANSWER','CALLBACK_REQUESTED','RESCHEDULE_REQUESTED','DECLINED','OTHER']);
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
  },Date.parse('2026-11-23T13:00:00Z')),/meeting time/i);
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
            tasks.set(id,{due:args[2],stage:args[5],sdr:args[1]});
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
