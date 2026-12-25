import test from 'node:test';
import assert from 'node:assert/strict';
import {qboMeetingDateIssue,QBO_MAX_MEETING_DAYS_AHEAD} from '../src/features/qbo-intake/meetingTime.js';
import {validateQboIntakeValues} from '../src/features/qbo-intake/modalView.js';

const now=Date.parse('2026-12-25T18:00:00Z'); // 25 Dec 2026, 12:00 PM CT
test('new meeting dates: wrong future years, implausible past and before-booking are refused',()=>{
  assert.equal(QBO_MAX_MEETING_DAYS_AHEAD,183);
  // The three wrong-year entries found in the audit would be refused at entry.
  for(const [date,booked] of [['2027-12-18','2026-12-04'],['2028-12-05','2026-12-04'],['2027-11-03','2026-11-26']])
    assert.match(qboMeetingDateIssue(date,{bookedDate:booked,now}),/more than 6 months ahead/,date);
  assert.equal(qboMeetingDateIssue('2027-06-26',{now}),'','183 days ahead is still allowed');
  assert.match(qboMeetingDateIssue('2027-06-27',{now}),/6 months ahead/);
  assert.equal(qboMeetingDateIssue('2026-12-30',{bookedDate:'2026-12-22',now}),'');
  assert.equal(qboMeetingDateIssue('2026-12-22',{bookedDate:'2026-12-22',now}),'','same day as booking is fine');
  assert.match(qboMeetingDateIssue('2026-12-21',{bookedDate:'2026-12-22',now}),/before the QBO booked date/);
  assert.equal(qboMeetingDateIssue('2026-11-10',{now}),'','a past meeting being recorded late is allowed');
  assert.match(qboMeetingDateIssue('2023-12-31',{now}),/too far in the past/);
  assert.equal(qboMeetingDateIssue('',{now}),'','format errors are reported by the existing checks');
});
test('the Slack QBO form shows the date problem on the meeting date field',()=>{
  const day=n=>{const d=new Date();d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
  const base={qbo_type:'Meeting',account:'Bremer',company_name:'Acme',prospect_name:'Pat',prospect_email:'pat@example.com',
    booked_date:day(0),source:'Call',call_summary:'Discussed parts',actual_date:day(7),meeting_time:'10:00 AM',time_zone:'America/Chicago',sdr_rating:null};
  assert.deepEqual(validateQboIntakeValues(base,['Bremer']),{});
  assert.match(validateQboIntakeValues({...base,actual_date:day(400)},['Bremer']).actual_date,/6 months ahead/);
  assert.match(validateQboIntakeValues({...base,actual_date:day(-3)},['Bremer']).actual_date,/before the QBO booked date/);
  assert.deepEqual(validateQboIntakeValues({...base,qbo_type:'NDA',actual_date:day(400)},['Bremer']),{},'NDA and RFQ have no meeting date');
});
