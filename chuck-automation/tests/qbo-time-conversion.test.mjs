import assert from 'node:assert/strict';
import test from 'node:test';
import {calculateQboMeetingTime,normalizeQboClock,formatQboConvertedMeeting} from '../src/features/qbo-intake/meetingTime.js';
import {buildQboIntakeDetailView,parseQboIntakeValues,validateQboIntakeValues} from '../src/features/qbo-intake/modalView.js';

test('12h inputs are explicit while legacy 24h values remain readable',()=>{
 assert.equal(normalizeQboClock('2:30','PM'),'2:30 PM');
 assert.equal(normalizeQboClock('09:00'),'9:00 AM');
 assert.equal(normalizeQboClock('12:00','AM'),'12:00 AM');
 assert.throws(()=>normalizeQboClock('14:30','PM'));
 const form=buildQboIntakeDetailView('t',{account:'Bremer',qbo_type:'Meeting'});
 assert.equal(form.blocks.find(x=>x.block_id==='meeting_time').element.type,'plain_text_input');
 assert.ok(form.blocks.find(x=>x.block_id==='meeting_ampm'));
 const parsed=parseQboIntakeValues({
  meeting_time:{meeting_time:{value:'2:30'}},meeting_ampm:{meeting_ampm:{selected_option:{value:'PM'}}}
 });
 assert.equal(parsed.meeting_time,'2:30 PM');
});
test('CT and IST use meeting-date offsets and cross-midnight date',()=>{
 const winter=calculateQboMeetingTime('2026-11-20','3:00 PM','America/New_York');
 assert.equal(winter.meeting_datetime_ct,'2026-11-20T14:00:00');
 assert.equal(winter.meeting_datetime_ist,'2026-11-21T01:30:00');
 const summer=calculateQboMeetingTime('2026-06-20','3:00 PM','America/New_York');
 assert.equal(summer.meeting_datetime_ct,'2026-06-20T14:00:00');
 assert.equal(summer.meeting_datetime_ist,'2026-06-21T00:30:00');
 const night=calculateQboMeetingTime('2026-11-20','12:30 AM','America/New_York');
 assert.equal(night.meeting_datetime_ct,'2026-11-19T23:30:00');
 assert.equal(formatQboConvertedMeeting(night.meeting_datetime_ct,'CT'),'2026-11-19 11:30 PM CT');
});
test('DST gaps and ambiguous hours fail closed',()=>{
 assert.throws(()=>calculateQboMeetingTime('2026-03-08','2:30 AM','America/New_York'),/does not exist/);
 assert.throws(()=>calculateQboMeetingTime('2026-11-01','1:30 AM','America/New_York'),/occurs twice/);
 assert.ok(calculateQboMeetingTime('2026-11-01','3:00 AM','America/New_York'));
});
