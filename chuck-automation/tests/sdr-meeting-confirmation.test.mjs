import test from 'node:test';
import assert from 'node:assert/strict';
import {addCalendarDays,calendarDayGap,advanceStageForDay,validateSdrUpdate,FOLLOWUP_RESULTS} from '../src/features/qbo-intake/sdrMeetingConfirmation.js';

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
