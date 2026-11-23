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
