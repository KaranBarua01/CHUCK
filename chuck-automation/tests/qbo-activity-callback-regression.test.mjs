import test from 'node:test';
import assert from 'node:assert/strict';
import {
 validateSdrCallbackSchedule,reminderAllowed
} from '../src/features/qbo-intake/sdrMeetingConfirmation.js';
import {
 listApprovedProductionMeetings,loadApprovedLegacyMeeting
} from '../src/features/qbo-intake/meetingCatalog.js';

test('Callback Requested requires explicit valid future IST time before the meeting',()=>{
 const now=Date.parse('2026-11-23T09:00:00Z');
 const meeting=Date.parse('2026-11-30T16:00:00Z');
 assert.deepEqual(validateSdrCallbackSchedule('NO_ANSWER','','',meeting,now),
   {dueAtUtc:null,error:null});
 assert.match(validateSdrCallbackSchedule('CALLBACK_REQUESTED','','',meeting,now).error,/both/);
 assert.match(validateSdrCallbackSchedule('CALLBACK_REQUESTED','2026-11-24','',meeting,now).error,/both/);
 assert.match(validateSdrCallbackSchedule('CALLBACK_REQUESTED','2026-02-30','20:00',meeting,now).error,/invalid/i);
 assert.match(validateSdrCallbackSchedule('NO_ANSWER','2026-11-24','20:00',meeting,now).error,/Callback Requested/);
 assert.match(validateSdrCallbackSchedule('CALLBACK_REQUESTED','2026-12-01','20:00',meeting,now).error,/before the meeting/);
 assert.deepEqual(validateSdrCallbackSchedule('CALLBACK_REQUESTED','2026-11-24','20:00',meeting,now),
   {dueAtUtc:'2026-11-24T14:30:00.000Z',error:null});
});

test('Meeting-day H2/H1 notify only if no update or most recent actual result was DNP',()=>{
 for(const stage of ['H2','H1']){
   assert.equal(reminderAllowed(stage,''),true);
   assert.equal(reminderAllowed(stage,'NO_ANSWER'),true);
   for(const outcome of ['CONFIRMED','CALLBACK_REQUESTED','RESCHEDULE_REQUESTED','DECLINED','OTHER'])
     assert.equal(reminderAllowed(stage,outcome),false,outcome);
 }
 assert.equal(reminderAllowed('CALLBACK','CALLBACK_REQUESTED'),true);
 assert.equal(reminderAllowed('CALLBACK','NO_ANSWER'),false);
 assert.equal(reminderAllowed('D1','CONFIRMED'),false);
 assert.equal(reminderAllowed('D2','NO_ANSWER'),true);
 assert.equal(reminderAllowed('UNRECOGNIZED',''),false);
});

test('PM production picker and direct QFR lookup are anchored on approved qbo_activity',async()=>{
 const queries=[];
 const db={prepare(sql){
   queries.push(sql);
   return {bind(){return this;},async all(){return {results:[{
     response_id:'1103',account:'Client',company_name:'Company',prospect_name:'Name',
     actual_date:'2026-11-24',meeting_datetime_ct:'2026-11-24T10:00:00',origin:'QFR'
   }]};},async first(){return {
     id:'1103',account:'Client',record_type:'Meeting',qbo:'Meeting',is_approved:1,
     actual_date:'2026-11-24',meeting_datetime_ct:'2026-11-24T10:00:00'
   };}};}};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0TESTVALID123'};
 const listed=await listApprovedProductionMeetings(env,'2026-11-24');
 assert.deepEqual(listed.map(x=>x.response_id),['1103']);
 const individual=await loadApprovedLegacyMeeting(env,'1103');
 assert.equal(individual.legacy,true);
 assert.equal(queries.length,2);
 for(const query of queries){
   assert.match(query,/qbo_activity a JOIN qbo_records q ON q\.id=a\.response_id/);
   assert.match(query,/a\.qbo_type='Meeting'/);
   assert.match(query,/a\.approval_status='APPROVED'/);
 }
});
