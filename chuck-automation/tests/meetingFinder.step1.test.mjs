import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup,
  requestedMeetingDetail, meetingOptionLine, meetingTimeLabel, formatMeetingIdentityCard
} from '../src/features/shared/meetingFinderCore.js';
import { readMeetingsForDate, readKnownClientNames } from '../src/data/db/qbo/meetingFinder.js';

const rows = [
  {id:'889',account:'Focal Point',company_name:'Kelvin Manufacturing',prospect_name:'Kelvin Ross',actual_date:'2026-11-06',meeting_datetime_ct:'2026-11-06T14:30:00',canonical_status:'Scheduled'},
  {id:'900',account:'Focal Point',company_name:'Kelvin Manufacturing',prospect_name:'Kelvin Ross',actual_date:'2026-11-06',meeting_datetime_ct:'2026-11-06T16:30:00'},
  {id:'901',account:'Corey',company_name:'Acme',prospect_name:'Jane Doe',actual_date:'2026-11-06'},
  {id:'902',account:'Corey Associates',company_name:'Acme',prospect_name:'Sam Doe',actual_date:'2026-11-06'}
];
const now = Date.parse('2026-11-06T12:00:00Z');

test('today is computed in America/Chicago, not server UTC', () => {
  assert.equal(parseMeetingDate('Focal Point Kelvin', Date.parse('2026-11-06T03:00:00Z')).date, '2026-11-05');
  assert.equal(parseMeetingDate('Focal Point Kelvin', now).date, '2026-11-06');
  assert.equal(parseMeetingDate('yesterday', now).date, '2026-11-05');
  assert.equal(parseMeetingDate('tomorrow', now).date, '2026-11-07');
});

test('explicit dates and weekdays are deterministic and invalid dates fail closed', () => {
  assert.equal(parseMeetingDate('on 2026-11-04',now).date,'2026-11-04');
  assert.equal(parseMeetingDate('on 11/04/2026',now).date,'2026-11-04');
  assert.equal(parseMeetingDate('Nov 4, 2026',now).date,'2026-11-04');
  assert.equal(parseMeetingDate('last Friday',now).date,'2026-10-30');
  assert.equal(parseMeetingDate('next Friday',now).date,'2026-11-13');
  assert.equal(parseMeetingDate('2026-02-30',now).understood,false);
  assert.equal(parseMeetingDate('some time last month',now).understood,false);
});

test('naked client and prospect identify candidates, not a guessed ID', () => {
  const r=resolveMeetingLookup('Focal Point Kelvin', rows);
  assert.deepEqual(r.accountNames,['Focal Point']);
  assert.equal(r.prospectQuery,'kelvin');
  assert.deepEqual(r.matches.map(x=>x.id),['889','900']);
});

test('select a unique prospect by contact or company', () => {
  const a=resolveMeetingLookup('Focal Point Ross',rows);
  assert.deepEqual(a.matches.map(x=>x.id),['889','900']);
  const b=resolveMeetingLookup('Corey Jane',rows);
  assert.deepEqual(b.matches.map(x=>x.id),['901']);
});

test('client identity remains exact when one name prefixes another', () => {
  assert.deepEqual(resolveMeetingLookup('Corey Acme',rows).accountNames,['Corey']);
  assert.deepEqual(resolveMeetingLookup('Corey Associates Acme',rows).accountNames,['Corey Associates']);
  assert.deepEqual(resolveMeetingLookup('Corey Associates Acme',rows).matches.map(x=>x.id),['902']);
});

test('known client absent from today is recognized without choosing an older booking', () => {
  const r=resolveMeetingLookup('Focal Point Kelvin', [], ['Focal Point']);
  assert.deepEqual(r.accountNames,['Focal Point']);
  assert.equal(r.matches.length,0);
});

test('names without client can use contact matching only when request is explicit', () => {
  assert.deepEqual(resolveMeetingLookup('find meeting with Jane',rows).matches.map(x=>x.id),['901']);
  assert.equal(isMeetingLookupShape('find meeting with Jane'),true);
  assert.equal(isMeetingLookupShape('Jane'),false);
  assert.equal(isMeetingLookupShape('Good morning Pedro'),false);
  assert.equal(isMeetingLookupShape('How many meetings for Focal Point this month?'),false);
  assert.equal(isMeetingLookupShape('meeting status check Focal Point'),false);
});

test('optional details and CT time are labeled accurately', () => {
  assert.equal(requestedMeetingDetail('call summary for Focal Point Kelvin'),'summary');
  assert.equal(requestedMeetingDetail('recording for Focal Point Kelvin'),'recording');
  assert.equal(requestedMeetingDetail('full card for Focal Point Kelvin'),'full');
  assert.match(meetingOptionLine(rows[0]),/\[889\]/);
  assert.equal(meetingTimeLabel(rows[0]),'2:30 PM CT');
  assert.match(meetingTimeLabel({meeting_time:'3:00 PM',time_zone:'America/New_York'}),/America\/New_York/);
});

test('invalid date and missing D1 binding fail closed',async()=>{
  await assert.rejects(readMeetingsForDate({},'2026-11-6'),/Invalid meeting date/);
  await assert.rejects(readMeetingsForDate({},'2026-11-06'),/binding/);
});

test('client directory does not use stale records without the D1 binding',async()=>{
  await assert.rejects(readKnownClientNames({}),/binding/);
});

test('client-scoped meetings today retains requested account',()=>{
  assert.equal(isMeetingLookupShape('meetings today for Focal Point'),true);
  assert.equal(isMeetingLookupShape("show me today's meetings for Focal Point"),true);
  assert.equal(isMeetingLookupShape('meetings today'),false);
  assert.deepEqual(resolveMeetingLookup('meetings today for Focal Point',rows).matches.map(row=>row.id),['889','900']);
});

test('explicit relative date and possessive speech retain correct entity',()=>{
  assert.equal(isMeetingLookupShape('Focal Point Kelvin yesterday'),true);
  const found=resolveMeetingLookup("Kelvin's meeting for Focal Point today",rows);
  assert.deepEqual(found.matches.map(x=>x.id),['889','900']);
});
test('short-form client + prospect meeting request routes to verified finder',()=>{
  assert.equal(isMeetingLookupShape('Find EVCO Orthofix meeting on 2026-11-11'),true);
  assert.equal(isMeetingLookupShape('Find Corey Associates Gimbal Innovations meeting on 2026-11-16'),true);
  assert.equal(isMeetingLookupShape('How many meetings for EVCO on 2026-11-11'),false);
});

test('initial meeting card contains only bold Response ID and two company names',()=>{
  const actual=formatMeetingIdentityCard(rows[0]);
  assert.equal(actual,'*Response ID: 889*\\nCompany Name: Focal Point\\nProspect Company: Kelvin Manufacturing'.replace(/\\n/g,'\n'));
  assert.doesNotMatch(actual,/Contact:|Meeting date:|Time:|Status:|QFR-to-D1 refreshed:/i);
});
