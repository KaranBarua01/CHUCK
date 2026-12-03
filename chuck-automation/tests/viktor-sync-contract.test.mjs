import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSyncRecord,isViktorSyncEvent,readSyncEnvelope,compareSdrViktor} from '../src/features/qbo-intake/viktorSyncContract.js';
import {reduceViktorEvidence} from '../src/features/qbo-intake/viktorSyncReceiver.js';
import {formatCompactSdrUpdate} from '../src/features/qbo-intake/compactSdrUpdate.js';
import {calculateQboMeetingTime} from '../src/features/qbo-intake/meetingTime.js';
const slot=calculateQboMeetingTime('2026-12-02','11:30 AM','America/Chicago').utc_iso;
const e={response_id:1038,event_id:'cal-1',category:'INVITATION',status:'DECLINED',party:'PROSPECT',meeting_at_utc:slot,observed_at_utc:'2026-12-02T13:00:00.000Z',source:'CALENDAR',source_ref:'event-1',summary:'Prospect declined'};
const env={CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID:'C0C99QFK6TY',CHUCK_SLACK_BOT_USER_ID:'U0BQ8FXEX0E'};
const slack={type:'message',subtype:'bot_message',bot_id:'B0BVAHNA1C7',channel:'C0C99QFK6TY',text:'A meeting was declined | #1038 <@U0BQ8FXEX0E>',metadata:{event_type:'chuck_meeting_sync_v1',event_payload:{schema:'CHUCK_SYNC_V1',events:[e]}}};
test('sender, channel, explicit mention and structured contract are mandatory',()=>{
 assert.equal(isViktorSyncEvent(slack,env),true);
 for(const bad of [{...slack,bot_id:'B_OTHER'},{...slack,user:'U_OTHER'},{...slack,channel:'C_OTHER'},{...slack,text:'No mention'}])assert.equal(isViktorSyncEvent(bad,env),false);
 assert.deepEqual(readSyncEnvelope(slack),[e]);
 assert.equal(readSyncEnvelope({...slack,metadata:{...slack.metadata,event_payload:{schema:'CHUCK_SYNC_V1',events:Array(21).fill(e)}}}),null);
});
test('reject missing/invalid RID, timestamps and unsupported transitions',()=>{
 for(const bad of [{...e,response_id:undefined},{...e,response_id:'1038'},{...e,response_id:0},{...e,response_id:1.5},{...e,observed_at_utc:'2026-12-02'},{...e,status:'SHOW'},{...e,category:'MEETING',status:'RESCHEDULED'},{...e,category:'MEETING',status:'CONFIRMED'},{...e,source:'HUMAN'}])assert.equal(validateSyncRecord(bad),null);
 assert.deepEqual(validateSyncRecord(e),e);
});
const row={actual_date:'2026-12-02',meeting_time:'11:30 AM',time_zone:'America/Chicago',journey_events_json:'[]'};
test('evidence preserves original schedule and deduplicates retry; wrong attempt rejected',()=>{
 const r=reduceViktorEvidence(row,e);
 assert.equal(r.changed,true);assert.equal(r.column,'invitation_state_json');
 assert.equal(r.events[0].data.external_event_id,e.event_id);
 const updated={...row,journey_events_json:JSON.stringify(r.events),invitation_state_json:JSON.stringify(r.state),calendar_state_json:JSON.stringify(r.calendar)};
 assert.equal(reduceViktorEvidence(updated,e).reason,'duplicate');
 assert.equal(reduceViktorEvidence(updated,{...e,summary:'changed'}).reason,'event-id-conflict');
 assert.equal(reduceViktorEvidence(row,{...e,meeting_at_utc:'2026-12-03T17:30:00.000Z'}).reason,'attempt-mismatch');
 assert.equal(reduceViktorEvidence(row,{...e,category:'VERIFICATION',status:'CORRECTED',correction_event_id:'unknown'}).reason,'correction-target-not-found');
});
test('SDR collision is limited to contradictory prospect availability, not DNP or client RSVP',()=>{
 const s=status=>({data:{event_id:'sdr-1',event_type:'SDR_FOLLOWUP_UPDATE',schedule_key:slot,status,happened_at_utc:'2026-12-02T14:00:00.000Z'}});
 const a=reduceViktorEvidence(row,e).events;
 assert.equal(compareSdrViktor([...a,s('CONFIRMED')],slot).status,'OPEN');
 assert.equal(compareSdrViktor([...a,s('DECLINED')],slot),null);
 assert.equal(compareSdrViktor([...a,s('NO_ANSWER')],slot),null);
 assert.equal(compareSdrViktor([...reduceViktorEvidence(row,{...e,party:'CLIENT'}).events,s('CONFIRMED')],slot),null);
});
test('compact update has two lines and no Slack mention',()=>{
 const t=formatCompactSdrUpdate({response_id:1038,account:'First Metals',company_name:'Lift Products',actual_date:'2026-12-02',meeting_time:'11:30 AM',time_zone:'America/Chicago'},{call_result:'NO_ANSWER',followup_stage:'H1',notes:'Voicemail\nleft <@U123>'},'Test SDR');
 assert.equal(t.split('\n').length,2);assert.ok(t.includes('Test SDR'));assert.ok(t.includes('NO ANSWER'));assert.ok(!t.includes('<@'));
});
