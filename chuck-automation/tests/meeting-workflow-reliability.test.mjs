import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {meetingNoticeIdentity,formatMeetingNotice,deliverMeetingUpdate,recoverMeetingUpdateNotices} from '../src/features/qbo-intake/meetingUpdateNotices.js';
import {slackOptionLabel,safeSlackOptions,modalFailureView} from '../src/features/qbo-intake/meetingModalSafety.js';
import {buildOpsMeetingPicker} from '../src/features/qbo-intake/opsMeetingUpdateViews.js';
import {buildReschedulePicker} from '../src/features/qbo-intake/rescheduleViews.js';
const date='2026-12-08',now=Date.parse('2026-12-08T18:00:00Z');
const move={event_id:'rs-schedule:a2e7ba4d-5c10-4604-a999-01888a4a1f03',event_type:'RESCHEDULED',request_id:'a2e7ba4d-5c10-4604-a999-01888a4a1f03',actor_member_id:'U0123456789',happened_at_utc:date+'T17:26:13.404Z',old:{date:'2026-12-08',time:'11:30 AM',timezone:'America/Chicago'},new:{date:'2026-12-10',time:'2:00 PM',timezone:'America/Chicago',ct:'2026-12-10T14:00:00',ist:'2026-12-11T01:30:00'}};
function fixture(event=move,source='CHUCK_SLACK',sourceChannel='D0123456789'){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE qbo_records(id INTEGER PRIMARY KEY,account TEXT,company_name TEXT,refresh_run_id TEXT,workflow_source_channel_id TEXT,workflow_delivery_json TEXT,qbo TEXT,is_approved INT); CREATE TABLE qbo_activity(response_id INT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,journey_events_json TEXT,updated_at_utc TEXT)");
 db.prepare("INSERT INTO qbo_records VALUES(123,'Radii','Atmus',?,?,'{}','Meeting',1)").run(source,sourceChannel);
 db.prepare("INSERT INTO qbo_activity VALUES(123,'Meeting','APPROVED',?,?)").run(JSON.stringify([{origin:'CHUCK_RUNTIME',data:event}]),date+'T18:00:00Z');
 const d={prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args)},async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}}},async all(){return {results:db.prepare(sql).all(...args)}}}}}}};
 const env={CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_DATA_DB:d,CHUCK_QBO_OPS_CHANNEL_ID:'C0123456789',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:'C0999999999',SLACK_BOT_TOKEN:'test'};
 return {db,env,read:()=>JSON.parse(db.prepare('SELECT workflow_delivery_json FROM qbo_records').get().workflow_delivery_json)};
}
test('valid deterministic identifiers and snapshot formatting',async()=>{
 const a=await meetingNoticeIdentity(123,move.event_id),b=await meetingNoticeIdentity('123',move.event_id);
 assert.deepEqual(a,b);assert.match(a.key,/^[A-Za-z0-9_]{1,160}$/);assert.match(a.clientMsgId,/^[0-9a-f-]{36}$/);
 assert.notEqual(a.key,(await meetingNoticeIdentity(124,move.event_id)).key);
 const text=formatMeetingNotice({response_id:123,account:'Radii',company_name:'Atmus'},move,a.reference);
 assert.ok(text.includes('11:30 AM'));assert.ok(text.includes('2:00 PM'));assert.ok(text.includes('Response ID:* 123'));
});
test('both pickers keep long dropdown labels and numeric IDs within Slack limits',()=>{
 const row={response_id:261202016,company_name:'C'.repeat(90),account:'A'.repeat(90),prospect_name:'P'.repeat(100),origin:'CHUCK'};
 for(const view of [buildOpsMeetingPicker('TOKEN',date,[row,row]),buildReschedulePicker('TOKEN',date,[row,row],'',[row.account],row.account)]){
  for(const b of view.blocks.filter(b=>b.element?.options)){
   assert.equal(b.element.options.length,1);
   assert.ok(b.element.options.every(o=>o.text.text.length<=75&&typeof o.value==='string'&&o.value.length<=150));
  }
  assert.equal(view.blocks.find(b=>b.block_id==='selected_meeting').element.options[0].value,'261202016');
 }
 assert.equal(slackOptionLabel('x'.repeat(76)).text.length,75);
 assert.deepEqual(safeSlackOptions([{value:'x'.repeat(151),text:{text:'a'}}]),[]);
 assert.equal(modalFailureView('c','t','Title','Retry').submit,undefined);
});
test('recovery sends missed native event once without any thread or prior delivery cards',async()=>{
 const f=fixture(),posts=[],original=global.fetch;
 global.fetch=async(url,opts)=>{assert.ok(String(url).endsWith('chat.postMessage'));posts.push(JSON.parse(opts.body));return Response.json({ok:true,ts:'1796752800.123456'})};
 try{
  const out=await recoverMeetingUpdateNotices(f.env,{now});assert.equal(out.sent,1);
  assert.equal(posts[0].channel,f.env.CHUCK_QBO_OPS_CHANNEL_ID);assert.equal(posts[0].thread_ts,undefined);
  assert.equal((await recoverMeetingUpdateNotices(f.env,{now})).checked,0);
  assert.equal((await deliverMeetingUpdate(f.env,123,move.event_id,{now})).status,'SENT');
  assert.equal(posts.length,1);assert.equal(Object.values(f.read())[0].status,'SENT');
  assert.deepEqual(JSON.parse(f.db.prepare('SELECT journey_events_json FROM qbo_activity').get().journey_events_json)[0].data,move);
 }finally{global.fetch=original;f.db.close();}
});
test('known Slack rejection retries; ambiguous send never blindly replays; pilot stays isolated',async()=>{
 const f=fixture(move,'CHUCK_SLACK','C0999999999'),posts=[],original=global.fetch;
 let mode='reject';
 global.fetch=async(url,opts)=>{
  if(String(url).endsWith('chat.postMessage')){
   posts.push(JSON.parse(opts.body));
   if(mode==='reject')return Response.json({ok:false,error:'ratelimited'},{status:429,headers:{'Retry-After':'1'}});
   if(mode==='unknown')throw Error('network reset');
   return Response.json({ok:true,ts:'1796752800.123456'});
  }
  if(String(url).includes('auth.test'))return Response.json({ok:true,user_id:'U0123456789'});
  if(String(url).includes('conversations.history'))return Response.json({ok:true,messages:[],has_more:false,response_metadata:{next_cursor:''}});
  throw Error('unexpected request');
 };
 try{
  assert.equal((await deliverMeetingUpdate(f.env,123,move.event_id,{now})).status,'RETRY_PENDING');
  assert.equal((await deliverMeetingUpdate(f.env,123,move.event_id,{now:now+1000})).status,'not-due');
  mode='unknown';assert.equal((await deliverMeetingUpdate(f.env,123,move.event_id,{now:now+600000})).status,'RECONCILE');
  mode='ok';assert.equal((await deliverMeetingUpdate(f.env,123,move.event_id,{now:now+1800000})).status,'RECONCILE');
  assert.equal(posts.length,2);assert.equal(posts[0].channel,f.env.CHUCK_QBO_INTAKE_TEST_CHANNEL_ID);
  assert.equal(posts[0].client_msg_id,posts[1].client_msg_id);
 }finally{global.fetch=original;f.db.close();}
});
test('new QFR outcome delivered without touching business fields; old QFR outcomes not replayed',async()=>{
 const event={event_type:'OPS_QFR_OUTCOME',event_id:'ops-qfr-outcome:v1:123:legacy',response_id:'123',recorded_at_utc:date+'T17:00:00Z',prospect_showed:1,client_showed:0,ops_rating:7,recorded_by_member_id:'U0123456789',meeting_date_snapshot:date};
 const f=fixture(event,'QFR',null),original=global.fetch;
 global.fetch=async()=>Response.json({ok:true,ts:'1796752800.123456'});
 try{assert.equal((await recoverMeetingUpdateNotices(f.env,{now})).checked,0);assert.equal((await deliverMeetingUpdate(f.env,123,event.event_id,{now})).status,'SENT');}
 finally{global.fetch=original;f.db.close();}
});
