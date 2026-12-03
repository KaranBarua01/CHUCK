import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSyncRecord,isViktorSyncEvent,readSyncEnvelope,compareSdrViktor,readCompactSync} from '../src/features/qbo-intake/viktorSyncContract.js';
import {reduceViktorEvidence,handleViktorSyncEvent} from '../src/features/qbo-intake/viktorSyncReceiver.js';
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

// Exact compact format agreed with Viktor: tag plus one footer, live by default.
const compactFooter='chuck: rid=1038 evt=0611ce8861ae type=declined meeting=2026-12-02T17:30Z src=email ref=msg-1 party=prospect';
const compactSlack={type:'message',subtype:'bot_message',bot_id:'B0BVAHNA1C7',channel:env.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID,ts:'1796318077.324919',thread_ts:'1796219116.038869',text:'*A meeting was declined | #1038* <@U0BQ8FXEX0E|Chuck>\n\x60'+compactFooter+'\x60'};
const message=footer=>({...compactSlack,text:'*Viktor update* <@U0BQ8FXEX0E>\n'+footer});
test('Viktor compact footer normalizes minute UTC and defaults to live',()=>{
 assert.equal(isViktorSyncEvent(compactSlack,env),true);
 const parsed=readCompactSync(compactSlack);
 assert.equal(parsed.mode,'live');
 assert.deepEqual(parsed.record,{response_id:1038,event_id:'0611ce8861ae',category:'INVITATION',status:'DECLINED',party:'PROSPECT',meeting_at_utc:slot,observed_at_utc:'2026-12-03T17:14:37.324Z',observation_basis:'SLACK_REPORTED',source:'EMAIL',source_ref:'msg-1',summary:'Invitation declined'});
 const live=readCompactSync(message(compactFooter+' mode=live obs=2026-12-02T13:00Z'));
 assert.equal(live.mode,'live');assert.equal(live.record.observed_at_utc,'2026-12-02T13:00:00.000Z');
 assert.deepEqual(readCompactSync({...message(compactFooter+' mode=live obs=2026-12-02T13:00Z'),ts:'1796318078.555555'}),live);
 assert.equal(readCompactSync(message(compactFooter+' mode=live')).mode,'live');
});
test('compact types distinguish acceptance, decline and actual communication; no attendance or canonical changes',()=>{
 for(const [type,category,status] of [['accepted','INVITATION','ACCEPTED'],['sent','COMMUNICATION','SENT'],['followup_skipped','COMMUNICATION','SKIPPED'],['prospect_replied','COMMUNICATION','REPLY_RECEIVED']]){
  const r=readCompactSync(message(compactFooter.replace('type=declined','type='+type)));
  assert.equal(r.record.category,category);assert.equal(r.record.status,status);
 }
 for(const type of ['confirmed','cancelled','rescheduled','show','no_show','drafted'])assert.equal(readCompactSync(message(compactFooter.replace('type=declined','type='+type))),null);
});
test('compact marker consumes only trusted explicitly tagged sender; malformed and quoted samples fail closed',()=>{
 for(const v of [{...compactSlack,bot_id:'B_OTHER'},{...compactSlack,user:'U_OTHER'},{...compactSlack,channel:'C_OTHER'},{...compactSlack,text:compactFooter}])assert.equal(isViktorSyncEvent(v,env),false);
 for(const bad of [
  compactFooter+' rid=1039',compactFooter+' status=DECLINED',compactFooter+' mode=off',compactFooter+' obs=not-a-time',
  compactFooter.replace('rid=1038','rid=01038'),compactFooter.replace('rid=1038','rid=9007199254740992'),
  compactFooter.replace('meeting=2026-12-02T17:30Z','meeting=2026-02-30T17:30Z'),
  compactFooter.replace('meeting=2026-12-02T17:30Z','meeting=2026-12-02T11:30-06:00'),
  compactFooter.replace('ref=msg-1','ref=<email id>'),compactFooter.replace('ref=msg-1','ref=unknown'),
  compactFooter.replace(' party=prospect',''),compactFooter.replace('src=email','src=human'),
  compactFooter+'\n'+compactFooter,compactFooter+'\nTrailing prose', '> '+compactFooter
 ])assert.equal(readCompactSync(message(bad)),null,bad);
 assert.equal(readCompactSync({...compactSlack,metadata:slack.metadata}),null);
});
test('compact test copy checks matching D1 attempt and acknowledges without writes, discrepancy notification or AI',async t=>{
 const replies=[],queries=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(url,'https://slack.com/api/chat.postMessage');
  replies.push(JSON.parse(opts.body));return new Response(JSON.stringify({ok:true,ts:'1796318080.000001'}));
 });
 const db={prepare(sql){queries.push(sql);assert.match(sql,/^SELECT /);return {bind(...args){assert.deepEqual(args,[1038]);return {first:async()=>({...row,id:1038,version:1})}}}}};
 const runtime={...env,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_VIKTOR_CANONICAL_WRITES_ENABLED:'true',CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'synthetic-token'};
 const dry=message(compactFooter+' mode=test');
 assert.equal(await handleViktorSyncEvent(dry,runtime),true);
 assert.equal(queries.length,1);assert.equal(replies.length,1);assert.equal(replies[0].thread_ts,compactSlack.thread_ts);
 assert.match(replies[0].text,/Viktor TEST PASS \| #1038/);assert.match(replies[0].text,/No meeting records changed/);
 assert.match(replies[0].client_msg_id,/^[0-9a-f-]{36}$/);
 assert.equal(await handleViktorSyncEvent(message('> '+compactFooter),runtime),true);
 assert.equal(queries.length,1);assert.equal(replies.length,1);
 assert.equal(await handleViktorSyncEvent(message(compactFooter+' obs=invalid'),runtime),true);
 assert.equal(queries.length,1);assert.equal(replies.length,2);assert.match(replies[1].text,/TEST REJECTED/);
 assert.equal(await handleViktorSyncEvent(message(compactFooter.replace('17:30Z','18:30Z')),runtime),true);
 assert.equal(queries.length,2);assert.match(replies[2].text,/attempt-mismatch/);
});
test('compact explicit live with stable observation uses CAS evidence write, not canonical master update',async t=>{
 const replies=[],writes=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{replies.push(JSON.parse(opts.body));return new Response(JSON.stringify({ok:true,ts:'1796318080.000001'}))});
 let stored={...row,id:1038,version:1,updated_at:'2026-12-02T12:00:00.000Z'};
 const db={prepare(sql){return {bind(...args){return {
  first:async()=>stored,
  run:async()=>{assert.match(sql,/^UPDATE qbo_activity SET /);writes.push({sql,args});stored={...stored,journey_events_json:args[0],calendar_state_json:args[3],invitation_state_json:args[4],version:2};return {meta:{changes:1}}}
 }}}}};
 const runtime={...env,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_VIKTOR_CANONICAL_WRITES_ENABLED:'true',CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'synthetic-token'};
 const live=message(compactFooter+' obs=2026-12-02T13:00Z');
 assert.equal(await handleViktorSyncEvent(live,runtime),true);
 assert.equal(writes.length,1);assert.equal(replies.length,0);
 assert.equal(await handleViktorSyncEvent({...live,ts:'1796318079.324919'},runtime),true);
 assert.equal(writes.length,1);assert.equal(replies.length,0);
});

test('same-line Chuck mention and actual calendar move match Viktor final payload',()=>{
 const f='chuck: rid=1140 evt=move-1 type=rescheduled meeting=2026-12-02T15:00Z new=2026-12-23T15:00Z obs=2026-12-03T13:00Z src=calendar ref=cal-id party=prospect';
 const msg={...compactSlack,text:'Calendar update: this meeting moved\n<@U0BQ8FXEX0E|Chuck> \x60'+f+'\x60'};
 assert.equal(isViktorSyncEvent(msg,env),true);
 const x=readCompactSync(msg);assert.equal(x.mode,'live');assert.equal(x.record.calendar_verified,true);assert.equal(x.record.calendar_event_id,'cal-id');assert.equal(x.record.new_meeting_at_utc,'2026-12-23T15:00:00.000Z');
 for(const bad of [f.replace('src=calendar','src=email'),f.replace(' new=2026-12-23T15:00Z',''),f.replace('2026-12-23T15:00Z','2026-12-02T15:00Z'),f.replace('type=rescheduled','type=accepted')])assert.equal(readCompactSync(message(bad)),null);
 assert.equal(readCompactSync({...msg,text:'> '+msg.text.replace('\n','\n> ')}),null);
 assert.equal(readCompactSync(message(compactFooter.replace('ref=msg-1','ref=&lt;id@example.test&gt;'))).record.source_ref,'id@example.test');
});
test('fallback observation time is explicitly a report time and retries are idempotent',()=>{
 const a=readCompactSync(compactSlack).record;
 const b=readCompactSync({...compactSlack,ts:'1796318079.324919'}).record;
 const x=reduceViktorEvidence(row,a,{compact:true});
 assert.equal(x.changed,true);
 const stored={...row,journey_events_json:JSON.stringify(x.events)};
 assert.equal(reduceViktorEvidence(stored,b,{compact:true}).reason,'duplicate');
 assert.equal(reduceViktorEvidence(stored,{...b,status:'ACCEPTED'},{compact:true}).reason,'event-id-conflict');
});
test('Dyna-like move already recorded by human is historical evidence only; no current snapshot overwrite',()=>{
 const moved={...row,actual_date:'2026-12-23',meeting_time:'9:00 AM',journey_events_json:JSON.stringify([{origin:'CHUCK_RUNTIME',data:{event_type:'RESCHEDULED',old_meeting_utc:'2026-12-02T15:00:00.000Z',new:{date:'2026-12-23',time:'9:00 AM',timezone:'America/Chicago'}}}])};
 const event=readCompactSync(message('chuck: rid=1140 evt=move-1 type=rescheduled meeting=2026-12-02T15:00Z new=2026-12-23T15:00Z src=calendar ref=cal-id party=prospect')).record;
 const x=reduceViktorEvidence(moved,event,{compact:true});
 assert.equal(x.reason,'already-rescheduled');assert.equal(x.historyOnly,true);assert.equal(x.events.length,2);assert.equal(x.calendar,undefined);
 assert.equal(reduceViktorEvidence(moved,{...event,new_meeting_at_utc:'2026-12-24T15:00:00.000Z'},{compact:true}).ok,false);
 const reply=reduceViktorEvidence(moved,{...event,event_id:'reply-1',category:'COMMUNICATION',status:'REPLY_RECEIVED'},{compact:true});
 assert.equal(reply.reason,'historical-evidence');assert.equal(reply.historyOnly,true);
 const accepted=reduceViktorEvidence(row,{...e,status:'ACCEPTED',meeting_at_utc:'2026-12-23T15:00:00.000Z'},{compact:true});
 assert.equal(accepted.reason,'accepted-other-slot');assert.equal(accepted.historyOnly,true);
});


test('production flattened app_mention footer is routed as a verified event, not conversation',async()=>{
 const raw=':calendar: Calendar update: this meeting moved from Wed Dec 2, 9:00 AM CT to **Wed Dec 23, 2026, 9:00 AM CT** (same calendar event). <@U0BQ8FXEX0E> \x60chuck: rid=1140 evt=48e4de9398b4 type=rescheduled meeting=2026-12-02T15:00Z new=2026-12-23T15:00Z obs=2026-12-03T18:07Z src=calendar ref=1tk9a8c9fskogafotbqfh460gi party=prospect\x60';
 const msg={...compactSlack,type:'app_mention',user:'U0C0FJBDRGC',ts:'1796321256.571599',thread_ts:'1796215515.394199',text:raw};
 delete msg.subtype;
 assert.equal(isViktorSyncEvent(msg,env),true);
 const parsed=readCompactSync(msg);
 assert.equal(parsed.record.response_id,1140);assert.equal(parsed.record.event_id,'48e4de9398b4');
 assert.equal(parsed.record.new_meeting_at_utc,'2026-12-23T15:00:00.000Z');
 let writes=0,reads=0,stored={...row,id:1140,actual_date:'2026-12-23',meeting_time:'9:00 AM',version:23,updated_at:'2026-12-02T13:03:43.514Z',journey_events_json:JSON.stringify([{data:{event_type:'RESCHEDULED',old_meeting_utc:'2026-12-02T15:00:00.000Z',new:{date:'2026-12-23',time:'9:00 AM',timezone:'America/Chicago'}}}])};
 const runtime={...env,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_VIKTOR_CANONICAL_WRITES_ENABLED:'false',CHUCK_DATA_DB:{prepare(sql){return {bind(...args){return {first:async()=>{reads++;return stored},run:async()=>{assert.match(sql,/^UPDATE qbo_activity SET /);writes++;stored={...stored,journey_events_json:args[0],version:24};return {meta:{changes:1}}}}}}}}};
 assert.equal(await handleViktorSyncEvent(msg,runtime),true);
 assert.equal(writes,1);assert.ok(reads>=1);
 assert.equal(await handleViktorSyncEvent({...msg,type:'message',subtype:'bot_message'},runtime),true);
 assert.equal(writes,1);
 for(const bad of [
  {...msg,text:'> '+raw},
  {...msg,text:raw+' trailing prose'},
  {...msg,text:raw+' '+raw},
  {...msg,text:raw.replace('<@U0BQ8FXEX0E>','<@U_OTHER>')},
  {...msg,text:raw.replace('\x60chuck:','chuck:')},
 ])assert.equal(readCompactSync(bad),null);
 assert.equal(isViktorSyncEvent({...msg,user:'U_OTHER'},env),false);
 assert.equal(isViktorSyncEvent({...msg,channel:'C_OTHER'},env),false);
});
