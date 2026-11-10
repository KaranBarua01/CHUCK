import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isMeetingLookupShape, parseMeetingDate, resolveMeetingLookup,
  requestedMeetingDetail, meetingOptionLine, meetingTimeLabel, formatMeetingIdentityCard,
  parseDelimitedMeetingPair, parseHyphenMeetingPair
} from '../src/features/shared/meetingFinderCore.js';
import { readMeetingsForDate, readKnownClientNames } from '../src/data/db/qbo/meetingFinder.js';
import meetingFinder from '../src/features/shared/meetingFinder.js';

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

test('client <> prospect reaches Meeting Finder with a Slack mention or shorthand', () => {
  for (const text of [
    '@Chuck Corey <> Aviat',
    '<@U0BQ8FXEX0E> Corey <> Aviat',
    'Corey<>Aviat',
    'Find Corey <> Aviat meeting',
    'Corey <> Aviat on 2026-11-03',
    'Corey &lt;&gt; Aviat today'
  ]) {
    assert.equal(isMeetingLookupShape(text),true,text);
    assert.deepEqual(parseDelimitedMeetingPair(text),{clientQuery:'corey',prospectQuery:'aviat'},text);
  }
  assert.deepEqual(parseDelimitedMeetingPair('Corey <>'),{clientQuery:'corey',prospectQuery:''});
  assert.equal(parseDelimitedMeetingPair('Corey <> Aviat <> another'),null);
  assert.equal(isMeetingLookupShape('How many Corey <> Aviat meetings?'),false);
  assert.equal(parseMeetingDate('@Chuck Corey <> Aviat',now).date,'2026-11-06');
  assert.equal(parseMeetingDate('Corey <> Aviat on 2026-11-03',now).date,'2026-11-03');
  assert.equal(parseMeetingDate('Corey <> Aviat last month',now).understood,false);
});

test('directional pair uses today-scoped client and prospect, not reverse roles', () => {
  const today = [
    {id:'710',account:'Corey Associates',company_name:'Aviat Networks',prospect_name:'Mario Martinez'},
    {id:'711',account:'Aviat Networks',company_name:'Corey Associates',prospect_name:'Chris James'},
    {id:'712',account:'Corey Associates',company_name:'Different Prospect',prospect_name:'Aviat Smith'},
    {id:'713',account:'Corey Associates',company_name:'Another Company',prospect_name:'Aviat Jones'},
    {id:'714',account:'Focal Point',company_name:'Aviat Networks',prospect_name:'Paul Smith'}
  ];
  const forward=resolveMeetingLookup('@Chuck Corey <> Aviat',today,['Corey Associates','Aviat Networks']);
  assert.deepEqual(forward.accountNames,['Corey Associates']);
  assert.equal(forward.prospectQuery,'aviat');
  assert.deepEqual(forward.matches.map(x=>x.id),['710']);
  assert.equal(forward.pairRequested,true);
  const reverse=resolveMeetingLookup('Aviat <> Corey',today,['Corey Associates','Aviat Networks']);
  assert.deepEqual(reverse.matches.map(x=>x.id),['711']);
  assert.deepEqual(resolveMeetingLookup('Corey Associates <> Aviat Networks',today).matches.map(x=>x.id),['710']);
  assert.deepEqual(resolveMeetingLookup('Corey <> Aviat Smith',today).matches.map(x=>x.id),['712']);
});

test('ambiguous client abbreviations never choose an arbitrary account', () => {
  const rows=[
    {id:'201',account:'Corey Associates',company_name:'Aviat Networks'},
    {id:'202',account:'Corey Metals',company_name:'Aviat Dynamics'}
  ];
  const ambiguous=resolveMeetingLookup('Corey <> Aviat',rows);
  assert.deepEqual(ambiguous.accountNames,[]);
  assert.deepEqual(ambiguous.matches,[]);
  assert.deepEqual(ambiguous.ambiguousClientNames,['Corey Associates','Corey Metals']);
  assert.deepEqual(resolveMeetingLookup('Corey Associates <> Aviat',rows).matches.map(x=>x.id),['201']);
  const exact=resolveMeetingLookup('Corey <> Aviat',rows,['Corey']);
  assert.deepEqual(exact.accountNames,['Corey']);
  assert.deepEqual(exact.matches,[]);
});

test('one abbreviated prospect with multiple verified meetings returns choices',()=>{
  const rows=[
    {id:'51',account:'Corey Associates',company_name:'Aviat Networks'},
    {id:'52',account:'Corey Associates',company_name:'Aviat Aviation'},
    {id:'53',account:'Corey Associates',company_name:'Aviator Aerospace'},
    {id:'54',account:'Aviat Networks',company_name:'Other Prospect'}
  ];
  const found=resolveMeetingLookup('Corey <> Aviat',rows);
  assert.deepEqual(found.matches.map(x=>x.id),['51','52']);
  assert.deepEqual(resolveMeetingLookup('Corey <> Missing',rows).matches,[]);
  assert.deepEqual(resolveMeetingLookup('Corey <> Aviat',[],['Corey Associates']).matches,[]);
});

test('the deployed feature router accepts explicit company-pair messages',async()=>{
  assert.equal(await meetingFinder.match({text:'<@U0BQ8FXEX0E> Corey <> Aviat'}),true);
  assert.equal(await meetingFinder.match({text:'@Chuck Corey <> Aviat'}),true);
  assert.equal(await meetingFinder.match({text:'Corey <> Aviat on 2026-11-03'}),true);
  assert.equal(await meetingFinder.match({text:'How many meetings for Corey this month?'}),false);
});


test('Corey / Tisch real-world Slack wording resolves Response ID 950 without AI', () => {
  const todayRows = [{
    id:'950',account:'Corey Associates',company_name:'TISCH Environmental',
    prospect_name:'Ben Lockwood',actual_date:'2026-11-10'
  }];
  const clients = ['Corey Associates','Focal Point'];
  for (const phrase of [
    '@Chuck Corey - Tisch Environmental - Response ID',
    '<@U0BQ8FXEX0E> Corey Tisch Environmental',
    '<@U0BQ8FXEX0E|Chuck> Corey Tisch Environmental',
    '@Chuck Corey Tisch Environmental',
    'Corey - Tisch Environmental',
    'corey - tisch environmental',
    'Corey Tisch Environmental',
    'Corey Associates <> TISCH Environmental',
    'Find corey tisch environmental meeting on 2026-11-10'
  ]) {
    const result = resolveMeetingLookup(phrase,todayRows,clients);
    assert.deepEqual(result.matches.map(row => row.id),['950'],phrase);
    assert.deepEqual(result.accountNames,['Corey Associates'],phrase);
    assert.equal(isMeetingLookupShape(phrase),true,phrase);
  }
  // Normalization is case-insensitive even when front-door routing requires
  // meeting wording for uncapitalized messages.
  assert.deepEqual(resolveMeetingLookup('corey tisch environmental',todayRows,clients).matches.map(row=>row.id),['950']);
});

test('abbreviation is ambiguous if directory contains multiple Corey clients',()=>{
  const todayRows=[{id:'950',account:'Corey Associates',company_name:'TISCH Environmental'}];
  const clients=['Corey Associates','Corey Manufacturing'];
  const result=resolveMeetingLookup('Corey Tisch Environmental',todayRows,clients);
  assert.deepEqual(result.matches,[]);
  assert.deepEqual(result.ambiguousClientNames,clients);
  const dash=resolveMeetingLookup('Corey - Tisch Environmental',todayRows,clients);
  assert.deepEqual(dash.matches,[]);
  assert.deepEqual(dash.ambiguousClientNames,clients);
  assert.equal(result.needsDirectory,true);
  // Exact full name must take precedence over every abbreviation.
  assert.deepEqual(resolveMeetingLookup('Corey Associates Tisch Environmental',todayRows,clients).matches.map(x=>x.id),['950']);
});

test('fuzzy prefix never invents a meeting or returns a different client',()=>{
  const rows=[
    {id:'950',account:'Corey Associates',company_name:'TISCH Environmental'},
    {id:'951',account:'Focal Point',company_name:'Tischler Tools'}
  ];
  assert.deepEqual(resolveMeetingLookup('Corey Tisch',rows).matches.map(row=>row.id),['950']);
  assert.deepEqual(resolveMeetingLookup('Corey Missing Company',rows).matches,[]);
  assert.deepEqual(resolveMeetingLookup('Corey <> Tischler',rows).matches,[]);
  assert.equal(resolveMeetingLookup('Corey Missing Company',rows).needsDirectory,true);
});


test('spaced dash is a directional meeting pair without splitting company hyphens',()=>{
  assert.deepEqual(parseHyphenMeetingPair('Corey - Tisch Environmental'),
    {clientQuery:'corey',prospectQuery:'tisch environmental'});
  assert.deepEqual(parseHyphenMeetingPair('<@U0BQ8FXEX0E|Chuck> Corey - Tisch Environmental'),
    {clientQuery:'corey',prospectQuery:'tisch environmental'});
  assert.equal(parseHyphenMeetingPair('Corey - Tisch - more'),null);
  assert.equal(parseHyphenMeetingPair('Corey-Tisch Environmental'),null);
  assert.equal(parseHyphenMeetingPair('TISCH-ENV'),null);
  assert.equal(isMeetingLookupShape('corey - tisch environmental'),true);
});
