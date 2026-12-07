import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSyncRecord,isViktorSyncEvent,readSyncEnvelope,compareSdrViktor,readCompactSync} from '../src/features/qbo-intake/viktorSyncContract.js';
import {reduceViktorEvidence,handleViktorSyncEvent} from '../src/features/qbo-intake/viktorSyncReceiver.js';
import {formatCompactSdrUpdate} from '../src/features/qbo-intake/compactSdrUpdate.js';
import {decideViktorIdentity,inboxPayload} from '../src/features/qbo-intake/viktorSyncIdentity.js';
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


const v2Identity=' client="First Metals & Tool" prospect=person@example.com actor=colleague@example.com match=single';
const v2Footer=compactFooter+' obs=2026-12-02T13:00Z'+v2Identity;
test('v2 quoted client, actor, match method and unknown/candidate RIDs parse strictly',()=>{
 const a=readCompactSync(message(v2Footer));
 assert.equal(a.record.response_id,1038);
 assert.deepEqual(a.identity,{client:'First Metals & Tool',prospect:'person@example.com',actor:'colleague@example.com',match:'single'});
 assert.equal(readCompactSync(message(v2Footer.replace('&','&amp;'))).identity.client,'First Metals & Tool');
 const none=v2Footer.replace('rid=1038','rid=none').replace('match=single','match=none');
 assert.equal(readCompactSync(message(none)).record.response_id,null);
 const ambiguous=v2Footer.replace('rid=1038','rid=? candidates=1080,1038').replace('match=single','match=ambiguous');
 assert.deepEqual(readCompactSync(message(ambiguous)).identity.candidates,[1038,1080]);
 for(const bad of [v2Footer.replace('match=single','match=unknown'),v2Footer.replace('client="First Metals & Tool"','client=FirstMetals'),v2Footer.replace(' actor=colleague@example.com',''),v2Footer+' candidates=1038,1080',none.replace('match=none','match=single'),ambiguous.replace('1080,1038','1038,1038'),ambiguous.replace('1080,1038','1038'),ambiguous.replace('1080,1038','1080,9007199254740992'),v2Footer+' client="Other"']){
  assert.equal(readCompactSync(message(bad)),null,bad);
 }
 assert.equal(readCompactSync(message(compactFooter+' match=date_mismatch')).identity.legacy,true);
 assert.equal(readCompactSync(message(compactFooter+' match=party_mismatch')).identity.legacy,true);
});
const v2Candidate={...row,id:1038,client_id:17,account:'First Metals & Tool',prospect_email:'person@example.com',is_approved:1,approval_status:'APPROVED',qbo_type:'Meeting',version:1,updated_at:'2026-12-02T12:00:00.000Z'};
test('v2 validates the claimed RID, never guesses, and disambiguates with independent schedule evidence',()=>{
 const {record,identity}=readCompactSync(message(v2Footer));
 const alt={...v2Candidate,id:1080,actual_date:'2026-12-03'};
 const same={...alt,actual_date:v2Candidate.actual_date};
 assert.equal(decideViktorIdentity([v2Candidate],record,identity).ok,true);
 assert.equal(decideViktorIdentity([alt],record,identity).ok,false);
 assert.equal(decideViktorIdentity([v2Candidate,alt],record,identity).reason,'verified-unique-attempt');
 assert.equal(decideViktorIdentity([v2Candidate,same],record,identity).ok,false);
 assert.equal(decideViktorIdentity([v2Candidate,{...same,client_id:18}],record,identity).reason,'ambiguous-client');
 assert.equal(decideViktorIdentity([v2Candidate,{...same,is_approved:0,approval_status:'PENDING'}],record,identity).ok,true);
 assert.equal(decideViktorIdentity([{...v2Candidate,is_approved:0}],record,identity).ok,false);
 assert.equal(decideViktorIdentity([v2Candidate],{...record,response_id:null},{...identity,match:'none'}).reason,'sender-unmatched');
 assert.equal(decideViktorIdentity([v2Candidate,alt],{...record,meeting_at_utc:'2026-12-04T17:30:00.000Z'},identity).ok,false);
});
test('v2 verified identity on another slot is retained without changing current RSVP or authorizing a move',()=>{
 const {record,identity}=readCompactSync(message(v2Footer));
 const later={...record,meeting_at_utc:'2026-12-04T17:30:00.000Z'};
 const r=reduceViktorEvidence(v2Candidate,later,{compact:true,identity});
 assert.equal(r.historyOnly,true);
 assert.equal(r.reason,'verified-identity-other-slot');
 assert.equal(r.events[0].data.viktor_identity.actor,'colleague@example.com');
 assert.equal(r.calendar,undefined);
 assert.equal(r.events[0].data.history_only,true);
 const stored={...v2Candidate,journey_events_json:JSON.stringify(r.events)};
 assert.equal(reduceViktorEvidence(stored,later,{compact:true,identity}).historyOnly,true);
});
test('v2 durable receiver stores missing or conflicting identity without QBO writes, rejects event-id changes, acknowledges retries',async t=>{
 const replies=[],inbox=new Map(),writes=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{replies.push(JSON.parse(opts.body));return new Response(JSON.stringify({ok:true,ts:'1796318080.000001'}))});
 const db={prepare(sql){return {bind(...args){return {
  first:async()=>{if(sql.startsWith('SELECT')&&sql.includes('FROM viktor_sync_inbox'))return inbox.get(args[0]);throw Error('Unexpected read '+sql)},
  all:async()=>({results:[]}),
  run:async()=>{
   writes.push(sql);
   if(sql.startsWith('INSERT INTO viktor_sync_inbox')){
    if(!inbox.has(args[0]))inbox.set(args[0],{payload_json:args[1],status:'pending',reason:'awaiting-validation',applied:0});
    return {meta:{changes:1}};
   }
   if(sql.startsWith('UPDATE viktor_sync_inbox')){
    const v=inbox.get(args[4]);Object.assign(v,{status:args[0],reason:args[1],applied:args[2]});return {meta:{changes:1}};
   }
   throw Error('Unexpected write '+sql);
  }
 }}}}};
 const runtime={...env,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'synthetic-token'};
 const none=message(v2Footer.replace('rid=1038','rid=none').replace('match=single','match=none'));
 assert.equal(await handleViktorSyncEvent(none,runtime),true);
 assert.equal(inbox.get('0611ce8861ae').status,'unresolved');
 assert.match(replies[0].text,/UNRESOLVED.*sender-unmatched.*Retained for review/);
 assert.equal(await handleViktorSyncEvent(none,runtime),true);
 assert.equal(replies.length,2);
 assert.equal(await handleViktorSyncEvent(message(v2Footer),runtime),true);
 assert.match(replies[2].text,/REJECTED.*event-id-conflict/);
 assert.ok(writes.every(sql=>/^(INSERT INTO|UPDATE) viktor_sync_inbox/.test(sql)));
 const before=writes.length;
 await handleViktorSyncEvent(message(v2Footer+' mode=test'),runtime);
 assert.equal(writes.length,before);
 assert.match(replies.at(-1).text,/TEST REJECTED/);
});
test('v2 receiver verifies DB identity, stores verified evidence with actor and acknowledges durable success',async t=>{
 const replies=[],inbox=new Map(),writes=[];
 t.mock.method(globalThis,'fetch',async(url,opts)=>{replies.push(JSON.parse(opts.body));return new Response(JSON.stringify({ok:true,ts:'1796318080.000001'}))});
 let stored={...v2Candidate};
 const db={prepare(sql){return {bind(...args){return {
  first:async()=>sql.includes('FROM viktor_sync_inbox')?inbox.get(args[0]):stored,
  all:async()=>{
   assert.match(sql,/LOWER\(TRIM\(q.prospect_email\)\)=\?/);
   assert.equal(args[0],'person@example.com');
   assert.equal(args[1],'first metals & tool');
   return {results:[stored]};
  },
  run:async()=>{
   if(sql.startsWith('INSERT INTO viktor_sync_inbox')){
    if(!inbox.has(args[0]))inbox.set(args[0],{payload_json:args[1],status:'pending',reason:'awaiting-validation',applied:0});
   }else if(sql.startsWith('UPDATE viktor_sync_inbox')){
    Object.assign(inbox.get(args[4]),{status:args[0],reason:args[1],applied:args[2]});
   }else{
    assert.match(sql,/^UPDATE qbo_activity SET /);writes.push(sql);
    stored={...stored,journey_events_json:args[0],version:stored.version+1};
   }
   return {meta:{changes:1}};
  }
 }}}}};
 const runtime={...env,CHUCK_VIKTOR_SYNC_MODE:'live',CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'synthetic-token'};
 const live=message(v2Footer.replace('17:30Z','18:30Z'));
 assert.equal(await handleViktorSyncEvent(live,runtime),true);
 assert.equal(writes.length,1);assert.ok(!writes[0].includes('invitation_state_json='));
 assert.equal(inbox.get('0611ce8861ae').status,'stored');
 assert.equal(JSON.parse(stored.journey_events_json)[0].data.viktor_identity.actor,'colleague@example.com');
 assert.match(replies[0].text,/PASS.*verified-identity-other-slot/);
 await handleViktorSyncEvent(live,runtime);
 assert.equal(writes.length,1);assert.equal(replies.length,2);
});
test('v2 inbox stable event key ignores only inferred publication time',()=>{
 const a=readCompactSync(message(v2Footer.replace(' obs=2026-12-02T13:00Z','')));
 const b=readCompactSync({...message(v2Footer.replace(' obs=2026-12-02T13:00Z','')),ts:'1796318078.324919'});
 assert.equal(inboxPayload(a.record,a.identity),inboxPayload(b.record,b.identity));
 assert.notEqual(inboxPayload(a.record,a.identity),inboxPayload(a.record,{...a.identity,actor:'other@example.com'}));
});


test('whole-meeting cancellation requires v2 identity, calendar ref and explicit observation; rollout off',async()=>{
 const {applyVerifiedViktorCanonical}=await import('../src/features/qbo-intake/viktorCanonical.js');
 const footer=v2Footer.replace('type=declined','type=cancelled').replace('src=email','src=calendar').replace('party=prospect','party=both');
 const parsed=readCompactSync(message(footer));
 assert.equal(parsed.record.status,'CANCELLED');
 assert.equal(parsed.record.calendar_verified,true);
 assert.equal(readCompactSync(message(footer.replace('party=both','party=prospect'))),null);
 assert.equal(readCompactSync(message(footer.replace('src=calendar','src=email'))),null);
 assert.equal(readCompactSync(message(footer.replace(' obs=2026-12-02T13:00Z',''))),null);
 assert.equal((await applyVerifiedViktorCanonical({CHUCK_VIKTOR_SYNC_MODE:'live'},parsed.record,{verifiedCancellation:true,expectedMasterUpdatedAt:'rev'})).reason,'cancellation-evidence-only');
});

test('verified original prospect decline differs from cancellation; other actor and later acceptance do not close',async()=>{
 const {verifiedProspectDecline}=await import('../src/features/qbo-intake/viktorCanonical.js');
 const identity={client:'Example',prospect:'person@example.test',actor:'person@example.test',match:'single'};
 const event={response_id:1038,event_id:'decline-verified',category:'INVITATION',status:'DECLINED',party:'PROSPECT',source:'EMAIL',source_ref:'message-1',meeting_at_utc:slot,observed_at_utc:'2026-12-02T13:00:00.000Z'};
 const events=[{data:{event_type:'VIKTOR_MEETING_UPDATE',external_event_id:event.event_id,schedule_key:slot,history_only:false,viktor_identity:identity,happened_at_utc:event.observed_at_utc}}];
 assert.equal(verifiedProspectDecline(row,event,identity,events),true);
 assert.equal(verifiedProspectDecline(row,event,{...identity,actor:'colleague@example.test'},events),false);
 assert.equal(verifiedProspectDecline(row,event,identity,[...events,{data:{event_type:'VIKTOR_MEETING_UPDATE',external_event_id:'newer',category:'INVITATION',status:'ACCEPTED',party:'PROSPECT',schedule_key:slot,happened_at_utc:'2026-12-02T14:00:00.000Z'}}]),false);
 assert.equal(verifiedProspectDecline({...row,verdict:'Cancelled',is_cancelled:1},event,identity,events),false);
 assert.equal(verifiedProspectDecline({...row,pm_update_date_utc:'2026-12-02T18:00:00Z'},event,identity,events),false);
});

import {isViktorDailyRsvp,parseViktorDailyRsvp,matchViktorDailyRsvp,buildViktorDailySnapshot,mergeViktorDailySnapshot,ingestViktorDailyRsvp} from '../src/features/qbo-intake/viktorDailyRsvp.js';
const dailyText="*Today's meetings: who has accepted, Mon 12/7* (2 meetings)\n\n| Time (CT) | Meeting | ATL | Client side | Prospect side |\n| --- | --- | --- | --- | --- |\n| 9:00 AM | Sigma Corporation &lt;&gt; Victaulic | Karan H | :hourglass_flowing_sand: mr1, :white_check_mark: mr1 | :hourglass_flowing_sand: michael.reives |\n| 9:30 AM | IPC Foundry &lt;&gt; Werlatone | Bedavyas | :white_check_mark: cameron | :white_check_mark: sbutler |";
const dailyEvent={type:'message',subtype:'bot_message',bot_id:'B0BVAHNA1C7',channel:env.CHUCK_QBO_MEETING_CONFIRMATIONS_CHANNEL_ID,ts:'1796649459.551229',text:dailyText};
const dailyCandidate={id:696,client_id:2043,account:'Sigma',company_name:'Globe fire Sprinkler Corporation',prospect_email:'michael.reives@victaulic.com',actual_date:'2026-12-07',meeting_time:'10:00 AM',time_zone:'America/New_York',is_approved:1,is_cancelled:0,qbo_type:'Meeting',approval_status:'APPROVED',canonical_status:'Rescheduled',journey_events_json:'[]',invitation_state_json:null,version:1};
const withDailyClock=fn=>{const orig=Date.now;Date.now=()=>Date.parse('2026-12-07T13:30:00Z');try{return fn()}finally{Date.now=orig}};
test('authentic untagged daily report parses exact rows, preserves conflicting participant evidence',()=>{
 const p=withDailyClock(()=>parseViktorDailyRsvp(dailyEvent,env));assert.equal(p.rows.length,2);assert.equal(p.date,'2026-12-07');assert.equal(p.rows[0].slot,'2026-12-07T15:00:00.000Z');assert.equal(p.rows[0].client_rsvp.status,'CONFLICT');assert.deepEqual(p.rows[0].client_rsvp.participants[0].states,['ACCEPTED','NO_RSVP']);assert.equal(p.rows[1].prospect_rsvp.status,'ACCEPTED');assert.equal(isViktorDailyRsvp({...dailyEvent,bot_id:'BOTHER'},env),false);assert.equal(isViktorDailyRsvp({...dailyEvent,channel:'COTHER'},env),false);
 for(const bad of [dailyText.replace('(2 meetings)','(3 meetings)'),dailyText.replace('Mon 12/7','Mon 12/8'),dailyText.replace(':white_check_mark: sbutler','invalid text')])assert.equal(withDailyClock(()=>parseViktorDailyRsvp({...dailyEvent,text:bad},env)),null);
});
test('daily RSVP table block equivalent, including no RSVP and unknown',()=>{
 const body=withDailyClock(()=>parseViktorDailyRsvp({...dailyEvent,text:dailyText.split('\n')[0],blocks:[{type:'table',rows:[['Time (CT)','Meeting','ATL','Client side','Prospect side'],['9:00 AM','Sigma Corporation <> Victaulic','Karan H','our avatar only',':hourglass_flowing_sand: michael.reives'],['9:30 AM','IPC Foundry <> Werlatone','Bedavyas',':white_check_mark: cameron',':white_check_mark: sbutler']].map(row=>row.map(text=>({type:'raw_text',text})))}]},env));assert.equal(body.rows[0].client_rsvp.status,'UNKNOWN');
});
test('daily report requires corroborated exact current slot, rejects unmatched participant and unapproved meeting',()=>{
 const p=withDailyClock(()=>parseViktorDailyRsvp(dailyEvent,env));const r=p.rows[0];
 assert.equal(matchViktorDailyRsvp(r,[dailyCandidate]).ok,true);
 assert.equal(matchViktorDailyRsvp(r,[{...dailyCandidate,prospect_email:'other@victaulic.com'}]).reason,'prospect-not-matched');
 assert.equal(matchViktorDailyRsvp(r,[{...dailyCandidate,is_approved:0,approval_status:'REJECTED'}]).reason,'meeting-not-open-approved');
 assert.equal(matchViktorDailyRsvp(r,[{...dailyCandidate,meeting_time:'11:00 AM'}]).reason,'no-client-slot-match');
 assert.equal(matchViktorDailyRsvp(r,[dailyCandidate,{...dailyCandidate,id:999}]).reason,'ambiguous-prospect');
 assert.equal(matchViktorDailyRsvp(r,[{...dailyCandidate,prospect_email:'michael.reives@unrelated.com'}]).reason,'company-not-corroborated');
});
test('snapshot is evidence only, preserves verified direct events, deduplicates and does not regress latest snapshot',()=>{
 const p=withDailyClock(()=>parseViktorDailyRsvp(dailyEvent,env)),m=matchViktorDailyRsvp(p.rows[0],[dailyCandidate]);
 const s=buildViktorDailySnapshot(p,p.rows[0],m,'2026-12-07T13:35:00Z');
 const direct={status:'ACCEPTED',observed_at_utc:'2026-12-07T13:10:00Z'};
 const merged=mergeViktorDailySnapshot({...dailyCandidate,invitation_state_json:JSON.stringify({schedule_key:s.schedule_key,'invitation:PROSPECT:latest':direct})},s);
 assert.equal(merged.state['invitation:PROSPECT:latest'].status,'ACCEPTED');
 assert.equal(merged.events[0].data.event_type,'VIKTOR_RSVP_SNAPSHOT');assert.equal(merged.events[0].data.observation_basis,'SLACK_REPORTED');
 const next={...dailyCandidate,journey_events_json:JSON.stringify(merged.events),invitation_state_json:JSON.stringify(merged.state)};
 assert.equal(mergeViktorDailySnapshot(next,s).duplicate,true);
 assert.equal(mergeViktorDailySnapshot(next,{...s,event_id:'older',observed_at_utc:'2026-12-07T12:00:00Z'}).state.latest_rsvp_snapshot.event_id,s.event_id);
});
test('daily report dry-run never writes or invokes canonical outcome machinery',async()=>{
 const p=withDailyClock(()=>parseViktorDailyRsvp(dailyEvent,env));
 const db={prepare(){return {bind(){return {all:async()=>({results:[dailyCandidate]})}}}},batch(){throw Error('unexpected write')}};
 const result=await ingestViktorDailyRsvp(db,p,{dryRun:true});assert.equal(result[0].id,696);assert.equal(result[1].reason,'no-client-slot-match');
});
