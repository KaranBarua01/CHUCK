import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {QBO_COLUMNS} from '../src/data/qfr/sync/d1Sync.js';
import {savePendingQboTwoTables} from '../src/features/qbo-intake/twoTableIntakeStore.js';
import {getQboIntake,decideQboMeeting} from '../src/features/qbo-intake/twoTableApprovalStore.js';
import {distributeQboRecording,distributeApprovedOpsRecording,routeQboIntake} from '../src/features/qbo-intake/approvalWorkflow.js';
import {
 earliestDueUtc,loadTwoTableJourney,planTwoTableFollowup,
 recordTwoTableEvent,changeTwoTableFollowup,claimTwoTableReminder,
 completeTwoTableReminder,listDueTwoTableReminders
} from '../src/features/qbo-intake/twoTableJourneyStore.js';

function fakeEnv(){
 const data={
   response_id:'Q-TEST',qbo_type:'Meeting',approval_status:'APPROVED',version:1,
   journey_events_json:'[]',scheduled_actions_json:'[]',
   next_scheduled_action_due_at_utc:null
 };
 const env={CHUCK_DATA_DB:{
   prepare(sql){return {
     params:[],
     bind(...args){this.params=args;return this},
     async first(){
       if(sql.includes('FROM qbo_activity WHERE response_id=?'))
         return this.params[0]==='Q-TEST'?{...data}:null;
       return null;
     },
     async all(){
       if(sql.includes('FROM qbo_activity a JOIN qbo_records q'))
         return {results:[{...data,account:'Example',company_name:'Example LLC',
           prospect_name:'Customer'}]};
       return {results:[]};
     },
     async run(){
       if(!sql.startsWith('UPDATE qbo_activity SET scheduled_actions_json='))
         throw Error('Unexpected SQL: '+sql);
       const [tasks,events,due,at,id,version]=this.params;
       if(id!==data.response_id||data.version!==version)return{meta:{changes:0}};
       data.scheduled_actions_json=tasks;
       data.journey_events_json=events;
       data.next_scheduled_action_due_at_utc=due;
       data.version++;
       return{meta:{changes:1}};
     }
   }}
 }};
 return {env,data};
}
const base={
 task_id:'sdr-sop:Q-TEST:H2',meeting_id:'Q-TEST',
 assigned_member_id:'U_SDR',due_at_utc:'2026-11-24T13:00:00Z',
 followup_stage:'H2',task_status:'PLANNED',reminder_status:'QUEUED'
};

test('Tasks and events live on one QBO Meeting journey row, no third table',async()=>{
 const {env,data}=fakeEnv();
 const created=await planTwoTableFollowup(env,base);
 assert.equal(created.ok,true);
 assert.equal(created.already,false);
 assert.equal(data.version,2);
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T13:00:00.000Z');
 assert.equal(JSON.parse(data.scheduled_actions_json).length,1);
 const dupe=await planTwoTableFollowup(env,base);
 assert.equal(dupe.already,true);
 assert.equal(JSON.parse(data.scheduled_actions_json).length,1);
 const event=await recordTwoTableEvent(env,'Q-TEST',{
   event_id:'EV-1',event_type:'APPROVED',actor_member_id:'U_ATL',
   happened_at_utc:'2026-11-23T09:30:00Z'
 });
 assert.equal(event.ok,true);
 assert.equal((await recordTwoTableEvent(env,'Q-TEST',{
   event_id:'EV-1',event_type:'APPROVED'})).already,true);
 const row=await loadTwoTableJourney(env,'Q-TEST');
 assert.equal(row.events.length,1);
 assert.equal(row.tasks[0].data.task_id,base.task_id);
});

test('DNP can be followed by a new reminder, but CONFIRMED stops planning for that schedule',async()=>{
 const {env,data}=fakeEnv();
 const key='2026-12-09T16:30:00.000Z';
 const update=(id,outcome)=>({origin:'CHUCK_RUNTIME',data:{
  task_id:id,meeting_id:'Q-TEST',task_status:'COMPLETED',call_result:outcome,
  schedule_key:key,completed_at_utc:'2026-12-01T12:00:00.000Z',
  due_at_utc:'2026-12-01T12:00:00.000Z'
 }});
 data.scheduled_actions_json=JSON.stringify([update('sdr-update:1','NO_ANSWER')]);
 const first=await planTwoTableFollowup(env,{...base,task_id:'next-after-dnp',schedule_key:key});
 assert.equal(first.ok,true);
 assert.equal(first.already,false);
 assert.equal(JSON.parse(data.scheduled_actions_json).length,2);
 data.scheduled_actions_json=JSON.stringify([
  ...JSON.parse(data.scheduled_actions_json),update('sdr-update:2','CONFIRMED')
 ]);
 const versionBefore=data.version;
 const attempted=await planTwoTableFollowup(env,{...base,task_id:'blocked-after-confirmed',schedule_key:key});
 assert.equal(attempted.ok,true);
 assert.equal(attempted.already,true);
 assert.equal(attempted.terminal,true);
 assert.equal(attempted.reason,'MEETING_CONFIRMED');
 assert.equal(data.version,versionBefore,'terminal planning does not mutate Journey');
 assert.ok(!JSON.parse(data.scheduled_actions_json).some(x=>x.data.task_id==='blocked-after-confirmed'));
 const newSchedule=await planTwoTableFollowup(env,{
  ...base,task_id:'new-schedule',schedule_key:'2026-12-11T16:30:00.000Z'
 });
 assert.equal(newSchedule.already,false,'rescheduled meeting is independently eligible');
});

test('Claims, retry guards and sent receipt are optimistic on one journey row',async()=>{
 const {env,data}=fakeEnv();
 await planTwoTableFollowup(env,base);
 let result=await claimTwoTableReminder(env,'Q-TEST',base.task_id,'2026-11-24T13:01:00Z');
 assert.equal(result.found,true);
 assert.equal(result.task.reminder_status,'CLAIMED');
 assert.equal(result.task.reminder_attempts,1);
 result=await claimTwoTableReminder(env,'Q-TEST',base.task_id,'2026-11-24T13:03:00Z');
 assert.equal(result.already,true);
 assert.equal(JSON.parse(data.scheduled_actions_json)[0].data.reminder_attempts,1);
 result=await completeTwoTableReminder(env,'Q-TEST',base.task_id,{sent:true,at:'2026-11-24T13:05:00Z'});
 assert.equal(result.task.reminder_status,'SENT');
 assert.equal(data.next_scheduled_action_due_at_utc,null);
 const due=await listDueTwoTableReminders(env,'2026-11-24T13:10:00Z');
 assert.equal(due.length,0);
});

test('Multiple scheduled tasks retain independently addressable due times',async()=>{
 const {env,data}=fakeEnv();
 await planTwoTableFollowup(env,base);
 await planTwoTableFollowup(env,{...base,task_id:'CALLBACK-2',
   due_at_utc:'2026-11-24T12:00:00Z',followup_stage:'CALLBACK'});
 const due=await listDueTwoTableReminders(env,'2026-11-24T13:10:00Z');
 assert.deepEqual(due.map(x=>x.task.task_id),['CALLBACK-2','sdr-sop:Q-TEST:H2']);
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T12:00:00.000Z');
 await changeTwoTableFollowup(env,'Q-TEST','CALLBACK-2',()=>({task_status:'SKIPPED'}));
 assert.equal(data.next_scheduled_action_due_at_utc,'2026-11-24T13:00:00.000Z');
 assert.equal(earliestDueUtc(JSON.parse(data.scheduled_actions_json)),
   '2026-11-24T13:00:00.000Z');
});


test('strict two-table intake preserves link AND original Slack audio; actual distribution archives and posts only to authorized threads',async t=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE qbo_records("+QBO_COLUMNS.map(c=>c+(c==='id'?' TEXT PRIMARY KEY':' TEXT')).join(',')+",workflow_submission_id TEXT UNIQUE,workflow_submission_key TEXT UNIQUE,workflow_source_channel_id TEXT,workflow_slack_team_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,workflow_nonmeeting_events_json TEXT,workflow_delivery_json TEXT NOT NULL DEFAULT '{}',workflow_last_decision_json TEXT); CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,created_at_utc TEXT,stage1_sdr_booking TEXT,stage1_sdr_scheduling TEXT,stage1_reporting TEXT,journey_events_json TEXT DEFAULT '[]',updated_at_utc TEXT,version INTEGER DEFAULT 1); CREATE TRIGGER test_journey AFTER INSERT ON qbo_records WHEN NEW.qbo='Meeting' BEGIN INSERT INTO qbo_activity(response_id,qbo_type,approval_status,created_at_utc) VALUES(NEW.id,'Meeting','PENDING',NEW.updated_at); END;");
 sql.exec(readFileSync(new URL('../migrations/qbo-recording-file-reference-20261125.sql',import.meta.url),'utf8'));
 // Existing production admin archive, not a new operational QBO table.
 sql.exec("CREATE TABLE qbo_admin_archives(record_id TEXT PRIMARY KEY,snapshot_json TEXT NOT NULL,restored_at TEXT)");
 const db={
  prepare(q){return {bind(...args){
   return {
    async first(){return sql.prepare(q).get(...args)||null},
    async all(){return {results:sql.prepare(q).all(...args)}},
    async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
   }
  }}},
  async batch(stmts){sql.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}
 };
 const source='C0TEST00001',approval='C0APPROVAL1',ops='C0OPSHAND01',atl='C0ATL000001',fileId='F0TESTAUDIO123',link='https://recordings.example.invalid/meeting';
 const objects=new Map(),completions=[],uploads=[],posts=[],fileLookups=[];
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:source,
  CHUCK_QBO_REVIEW_ENABLED:'true',CHUCK_QBO_R2_ARCHIVE_ENABLED:'true',SLACK_BOT_TOKEN:'synthetic-test-token',
  CHUCK_QBO_APPROVAL_CHANNEL_ID:approval,CHUCK_QBO_OPS_CHANNEL_ID:ops,CHUCK_QBO_ATL_CHANNELS_JSON:JSON.stringify({U_TEST_ATL:atl}),
  CHUCK_QBO_RECORDINGS:{
   async head(key){return objects.get(key)||null},
   async put(key,body,opts){
    assert.deepEqual([...new Uint8Array(await new Response(body).arrayBuffer())],[1,2,3,4]);
    assert.equal(opts.customMetadata.source_slack_file_id,fileId);
    const obj={size:4,etag:'synthetic-etag',customMetadata:opts.customMetadata};objects.set(key,obj);return obj;
   }
  }
 };
 t.mock.method(globalThis,'fetch',async(url,init={})=>{
  const endpoint=String(url);
  if(endpoint.includes('/files.info?file=')){
   const id=new URL(endpoint).searchParams.get('file');fileLookups.push(id);assert.equal(id,fileId);
   return Response.json({ok:true,file:{id,size:4,name:'call.wav',mimetype:'audio/wav',url_private_download:'https://files.slack.com/private/test-recording'}});
  }
  if(endpoint==='https://files.slack.com/private/test-recording')return new Response(new Uint8Array([1,2,3,4]),{headers:{'content-length':'4'}});
  if(endpoint.endsWith('/files.getUploadURLExternal')){
   const filename=new URLSearchParams(init.body).get('filename');uploads.push(filename);
   return Response.json({ok:true,file_id:'F0OUTPUT'+uploads.length,upload_url:'https://files.slack.com/upload/test-'+uploads.length});
  }
  if(endpoint.startsWith('https://files.slack.com/upload/')){
   assert.deepEqual([...new Uint8Array(await new Response(init.body).arrayBuffer())],[1,2,3,4]);return new Response('ok');
  }
  if(endpoint.endsWith('/files.completeUploadExternal')){
   const body=JSON.parse(init.body);completions.push(body);return Response.json({ok:true,files:[{id:body.files[0].id}]});
  }
  if(endpoint.endsWith('/chat.postMessage')){posts.push(JSON.parse(init.body));return Response.json({ok:true,ts:'1795443000.000003'})}
  throw Error('Unexpected synthetic fetch '+endpoint);
 });
 const input={userId:'U_TEST_SDR',teamId:'T_SYNTHETIC',channelId:source,viewId:'test-both',
  values:{qbo_type:'Meeting',booked_date:'2026-11-25',actual_date:'2026-12-02',meeting_time:'11:00 AM',time_zone:'America/New_York',account:'Example',
   call_summary:'Synthetic test',call_recording_file_id:fileId,call_recording_url:link},
  mapping:{atl_member_id:'U_TEST_ATL',tl_member_id:'U_TEST_TL',atl_name:'Example ATL',tl_name:'Example TL',sdr_email:'synthetic@example.invalid'}};
 const created=await savePendingQboTwoTables(env,input);
 const rid=created.response_id;
 assert.equal(rid,'261125-1');
 const stored=sql.prepare('SELECT call_recording,call_recording_file_id FROM qbo_records WHERE id=?').get(rid);
 assert.equal(stored.call_recording,link);assert.equal(stored.call_recording_file_id,fileId);
 let read=await getQboIntake(env,rid);
 assert.equal(read.call_recording_url,link);assert.equal(read.call_recording_file_id,fileId);
 assert.equal((await savePendingQboTwoTables(env,input)).duplicate,true);
 // Existing authorized card receipts, no mock production destinations.
 const seed=(id,approved=false)=>sql.prepare('UPDATE qbo_records SET approved=?,workflow_delivery_json=? WHERE id=?').run(approved?'Yes':null,JSON.stringify({
  ATL_CARD:{status:'SENT',channel_id:atl,ts:'1795443000.000001'},
  APPROVAL_CARD:{status:'SENT',channel_id:approval,ts:'1795443000.000002'},
  OPS_HANDOFF:{status:'SENT',channel_id:ops,ts:'1795443000.000003'}
 }),id);
 seed(rid);
 assert.equal((await distributeApprovedOpsRecording(env,rid)).status,'not-eligible');
 const result=await distributeQboRecording(env,rid);
 assert.equal(result.status,'delivered',JSON.stringify(result));
 assert.equal(result.r2_status,'delivered');
 const key='Recordings/QBO_'+rid+'.wav';
 assert.ok(objects.has(key));
 assert.deepEqual(completions.map(c=>[c.channel_id,c.thread_ts]),[[approval,'1795443000.000002']]);
 assert.match(completions[0].initial_comment,/Provided recording URL:/);
 assert.equal(completions[0].files[0].title,'QBO_'+rid+'.wav');
 const receipts=()=>JSON.parse(sql.prepare('SELECT workflow_delivery_json FROM qbo_records WHERE id=?').get(rid).workflow_delivery_json);
 assert.equal(receipts().APPROVAL_RECORDING_FILE.status,'SENT');
 assert.equal(receipts().R2_RECORDING.status,'SENT');
 sql.prepare("UPDATE qbo_records SET approved='Yes' WHERE id=?").run(rid);
 const handoff=await distributeApprovedOpsRecording(env,rid);
 assert.equal(handoff.status,'delivered',JSON.stringify(handoff));
 assert.deepEqual(completions.map(c=>[c.channel_id,c.thread_ts]),[[approval,'1795443000.000002'],[ops,'1795443000.000003']]);
 assert.equal(receipts().OPS_RECORDING_FILE.status,'SENT');
 assert.equal(posts.length,0);
 await distributeQboRecording(env,rid);await distributeApprovedOpsRecording(env,rid);
 assert.equal(completions.length,2);assert.equal(objects.size,1);
 // URL changes do not erase the independently stored original attachment.
 sql.prepare('UPDATE qbo_records SET call_recording=? WHERE id=?').run('https://recordings.example.invalid/updated',rid);
 assert.equal((await getQboIntake(env,rid)).call_recording_file_id,fileId);
 // Existing file-only rows remain readable without guessing or migration
 // writes to historical records. New URL-only and empty rows stay honest.
 const fileOnly=await savePendingQboTwoTables(env,{...input,viewId:'test-file',values:{...input.values,call_recording_url:''}});
 read=await getQboIntake(env,fileOnly.response_id);
 assert.equal(read.call_recording_file_id,fileId);assert.equal(read.call_recording_url,null);
 sql.prepare('UPDATE qbo_records SET call_recording_file_id=NULL WHERE id=?').run(fileOnly.response_id);
 assert.equal((await getQboIntake(env,fileOnly.response_id)).call_recording_file_id,fileId);
 const urlOnly=await savePendingQboTwoTables(env,{...input,viewId:'test-url',values:{...input.values,call_recording_file_id:''}});
 seed(urlOnly.response_id,true);
 const beforeUploads=uploads.length,beforeLookups=fileLookups.length;
 assert.equal((await distributeQboRecording(env,urlOnly.response_id)).status,'delivered');
 assert.equal((await distributeApprovedOpsRecording(env,urlOnly.response_id)).status,'delivered');
 assert.equal(uploads.length,beforeUploads);assert.equal(fileLookups.length,beforeLookups);
 assert.equal(posts.length,2);assert.ok(posts.every(p=>p.text.includes('No audio file was attached')&&p.text.includes('Provided recording URL')));
 const empty=await savePendingQboTwoTables(env,{...input,viewId:'test-empty',values:{...input.values,call_recording_file_id:'',call_recording_url:''}});
 assert.equal((await getQboIntake(env,empty.response_id)).call_recording_file_id,null);
 await assert.rejects(()=>savePendingQboTwoTables(env,{...input,viewId:'invalid-file',values:{...input.values,call_recording_file_id:'https://example.invalid/audio'}}),/Invalid Slack recording file reference/);
 // Reserve an archived date's last ID and block a replay of its old modal.
 sql.prepare('INSERT INTO qbo_admin_archives(record_id,snapshot_json) VALUES(?,?)').run('261123-1',JSON.stringify({workflow_submission_key:'archived-modal'}));
 sql.prepare('INSERT INTO qbo_admin_archives(record_id,snapshot_json) VALUES(?,?)').run('A9',JSON.stringify({workflow_submission_key:'archived-nda'}));
 await assert.rejects(()=>savePendingQboTwoTables(env,{...input,viewId:'archived-modal',values:{...input.values,booked_date:'2026-11-23'}}),/was archived/);
 const later=await savePendingQboTwoTables(env,{...input,viewId:'new-backdated-modal',values:{...input.values,booked_date:'2026-11-23'}});
 assert.equal(later.response_id,'261123-2');
 await assert.rejects(()=>savePendingQboTwoTables(env,{...input,viewId:'archived-nda',values:{...input.values,qbo_type:'NDA'}}),/was archived/);
 const nda=await savePendingQboTwoTables(env,{...input,viewId:'new-nda-modal',values:{...input.values,qbo_type:'NDA'}});
 assert.equal(nda.response_id,'261125-5');
 assert.equal((await savePendingQboTwoTables(env,{...input,viewId:'new-rfq-modal',values:{...input.values,qbo_type:'RFQ'}})).response_id,'261125-6');
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name LIKE 'qbo_%' AND name<>'qbo_admin_archives'").get().n,2);
 sql.close();
});


test('accepted NDA/RFQ duplicate the exact ATL card as a standalone Ops post with durable per-destination recovery',async t=>{
 const sql=new DatabaseSync(':memory:');
 sql.exec("CREATE TABLE qbo_records("+QBO_COLUMNS.map(c=>c+(c==='id'?' TEXT PRIMARY KEY':' TEXT')).join(',')+",workflow_submission_id TEXT UNIQUE,workflow_submission_key TEXT UNIQUE,workflow_source_channel_id TEXT,workflow_slack_team_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,workflow_nonmeeting_events_json TEXT,workflow_delivery_json TEXT NOT NULL DEFAULT '{}',workflow_last_decision_json TEXT); CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,created_at_utc TEXT,stage1_sdr_booking TEXT,stage1_sdr_scheduling TEXT,stage1_reporting TEXT,journey_events_json TEXT DEFAULT '[]',updated_at_utc TEXT,version INTEGER DEFAULT 1); CREATE TRIGGER test_journey AFTER INSERT ON qbo_records WHEN NEW.qbo='Meeting' BEGIN INSERT INTO qbo_activity(response_id,qbo_type,approval_status,created_at_utc) VALUES(NEW.id,'Meeting','PENDING',NEW.updated_at); END;");
 sql.exec(readFileSync(new URL('../migrations/qbo-recording-file-reference-20261125.sql',import.meta.url),'utf8'));
 // Existing production admin archive, not a new operational QBO table.
 sql.exec("CREATE TABLE qbo_admin_archives(record_id TEXT PRIMARY KEY,snapshot_json TEXT NOT NULL,restored_at TEXT)");
 const db={
  prepare(q){return {bind(...args){
   return {
    async first(){return sql.prepare(q).get(...args)||null},
    async all(){return {results:sql.prepare(q).all(...args)}},
    async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
   }
  }}},
  async batch(stmts){sql.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());sql.exec('COMMIT');return result}catch(e){sql.exec('ROLLBACK');throw e}}
 };
 const atl='C0ATL000001',ops='C0OPSHAND01',approval='C0APPROVAL1',kudos='C0KUDOS0001',bridge='C0BRIDGE001';
 const posts=[],attempts=[],jobs=[];
 let failOps=false;
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
  CHUCK_QBO_REVIEW_ENABLED:'true',SLACK_BOT_TOKEN:'synthetic-test-token',
  CHUCK_QBO_APPROVAL_CHANNEL_ID:approval,CHUCK_QBO_OPS_CHANNEL_ID:ops,CHUCK_QBO_KUDOS_CHANNEL_ID:kudos,
  CHUCK_QBO_ATL_CHANNELS_JSON:JSON.stringify({U123456789:atl}),
  CHUCK_OPS_DAILY_THREADS_ENABLED:'true',CHUCK_OPS_DAILY_THREADS_START_CT:'2026-01-01',
  CHUCK_REQUEST_PIPELINE:{async send(job){jobs.push(job)}}};
 t.mock.method(globalThis,'fetch',async(url,init={})=>{
  assert.ok(String(url).endsWith('/chat.postMessage'),'No recording or parent creation API should run');
  const data=JSON.parse(init.body);
  attempts.push(data);
  if(failOps&&data.channel===ops)return Response.json({ok:false,error:'channel_not_found'});
  posts.push(data);return Response.json({ok:true,ts:'1795443000.'+String(posts.length).padStart(6,'0')});
 });
 const input={userId:'U987654321',teamId:'T_SYNTHETIC',channelId:atl,
  values:{booked_date:'2026-11-25',actual_date:'2026-12-02',meeting_time:'11:00 AM',time_zone:'America/New_York',account:'Example Client',
   company_name:'Example Manufacturing',prospect_name:'Example Prospect',source:'Call',call_summary:'Test commercial details'},
  mapping:{atl_member_id:'U123456789',tl_member_id:'U234567890',atl_name:'Example ATL',tl_name:'Example TL',sdr_email:'synthetic@example.invalid'}};
 const make=async(type,viewId)=>savePendingQboTwoTables(env,{...input,viewId,values:{...input.values,qbo_type:type}});
 const receipts=id=>JSON.parse(sql.prepare('SELECT workflow_delivery_json FROM qbo_records WHERE id=?').get(id).workflow_delivery_json);
 const assertMirror=id=>{
  const messages=posts.filter(x=>x.text.includes(id)&&[atl,ops].includes(x.channel));
  assert.equal(messages.length,2);
  const left=messages.find(x=>x.channel===atl),right=messages.find(x=>x.channel===ops);
  assert.equal(left.text,right.text);assert.deepEqual(left.blocks,right.blocks);
  assert.ok(right.text.includes('QBO — Recorded'));assert.ok(!right.thread_ts);
  assert.ok(right.blocks.every(b=>b.type!=='actions'));
  assert.notEqual(left.client_msg_id,right.client_msg_id);
  assert.equal(receipts(id).ATL_CARD.status,'SENT');assert.equal(receipts(id).OPS_HANDOFF.status,'SENT');
  assert.equal(receipts(id).OPS_HANDOFF.channel_id,ops);
  assert.ok(!receipts(id).OPS_HANDOFF.thread_ts);
 };
 const nda=await make('NDA','new-nda');
 assert.equal(nda.response_id,'261125-1');
 assert.equal((await getQboIntake(env,nda.response_id)).approval_status,'APPROVED');
 let result=await routeQboIntake(env,nda.response_id);
 assert.equal(result.results.length,2);assert.ok(result.results.every(x=>x.value?.ok));
 assertMirror(nda.response_id);
 const count=posts.length;
 await routeQboIntake(env,nda.response_id);
 assert.equal(posts.length,count);
 const rfq=await make('RFQ','new-rfq');
 assert.equal(rfq.response_id,'261125-2');
 failOps=true;
 result=await routeQboIntake(env,rfq.response_id);
 assert.equal(result.results.length,2);assert.equal(result.results.filter(x=>x.value?.ok).length,1);
 assert.equal(receipts(rfq.response_id).ATL_CARD.status,'SENT');
 assert.equal(receipts(rfq.response_id).OPS_HANDOFF.status,'RETRY_PENDING');
 const failed=attempts.find(x=>x.channel===ops&&x.text.includes(rfq.response_id));
 failOps=false;
 await routeQboIntake(env,rfq.response_id);
 assertMirror(rfq.response_id);
 assert.equal(posts.find(x=>x.channel===ops&&x.text.includes(rfq.response_id)).client_msg_id,failed.client_msg_id);
 const after=posts.length;
 await routeQboIntake(env,rfq.response_id);assert.equal(posts.length,after);
 // Pending/rejected non-Meeting records never gain an Ops delivery.
 const rejected=await make('NDA','rejected-nda');
 sql.prepare("UPDATE qbo_records SET approved='No' WHERE id=?").run(rejected.response_id);
 await routeQboIntake(env,rejected.response_id);
 assert.equal(receipts(rejected.response_id).OPS_HANDOFF,undefined);
 // A redirect still obeys the existing authorized outbound route.
 env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID=bridge;env.CHUCK_QBO_OPS_TO_BRIDGE_ENABLED='true';
 const redirected=await make('RFQ','bridge-rfq');
 await routeQboIntake(env,redirected.response_id);
 assert.equal(receipts(redirected.response_id).OPS_HANDOFF.channel_id,bridge);
 assert.equal(posts.filter(x=>x.channel===ops&&x.text.includes(redirected.response_id)).length,0);
 // If both configured destinations coincide, do not post the same card twice.
 env.CHUCK_QBO_NOTIFICATION_BRIDGE_CHANNEL_ID=atl;
 const same=await make('NDA','same-channel');
 await routeQboIntake(env,same.response_id);
 assert.equal(posts.filter(x=>x.channel===atl&&x.text.includes(same.response_id)).length,1);
 env.CHUCK_QBO_OPS_TO_BRIDGE_ENABLED='false';
 const meeting=await make('Meeting','new-meeting');
 result=await routeQboIntake(env,meeting.response_id);
 assert.equal(result.results.length,2);
 assert.equal(receipts(meeting.response_id).OPS_HANDOFF,undefined);
 assert.equal(receipts(meeting.response_id).APPROVAL_CARD.status,'SENT');
 assert.equal(posts.filter(x=>x.channel===ops&&x.text.includes(meeting.response_id)).length,0);
 assert.equal(jobs.length,1);assert.equal(jobs[0].type,'QBO_RECORDING_DISTRIBUTE');
 assert.equal(posts.filter(x=>x.thread_ts).length,0);
 assert.equal(sql.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name LIKE 'qbo_%' AND name<>'qbo_admin_archives'").get().n,2);
 sql.close();
});

test('direct approval fills missing achievement date from the booked date without changing existing dates or rejected meetings',async()=>{
 const sql=new DatabaseSync(':memory:');
 try{
  sql.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,refresh_run_id TEXT,workflow_submission_id TEXT,booked_date TEXT,actual_date TEXT,approved TEXT,is_approved INTEGER,canonical_status TEXT,achievement_date TEXT,month_key TEXT,week_start TEXT,sdr_rating REAL,tl_rating REAL,client_invited TEXT,rating_gap REAL,workflow_last_decision_json TEXT,updated_at TEXT)");
  const insert=sql.prepare("INSERT INTO qbo_records(id,qbo,refresh_run_id,workflow_submission_id,booked_date,actual_date,approved,is_approved,canonical_status,achievement_date,month_key,week_start,sdr_rating) VALUES(?,'Meeting','CHUCK_SLACK',?,'2026-11-25','2026-12-08',NULL,0,'Pending',?,'2026-11','2026-11-22',5)");
  insert.run('261125-1','approve-missing',null);
  insert.run('261125-2','reject-missing',null);
  insert.run('261125-3','preserve-existing','2026-11-24');
  insert.run('261125-4','approve-empty','');
  const env={CHUCK_DATA_DB:{prepare(q){return {bind(...args){return {async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}}}}}}};
  const row=(response_id,submission_id)=>({response_id,submission_id,qbo_type:'Meeting',approval_status:'PENDING',sdr_member_id:'U_TEST_SDR'});
  const approve={actorId:'U_TEST_ATL',actorRole:'ATL',decision:'APPROVED',rating:4,clientInvited:'YES'};
  assert.equal((await decideQboMeeting(env,{...approve,row:row('261125-1','approve-missing')})).applied,true);
  assert.equal((await decideQboMeeting(env,{actorId:'U_TEST_ATL',actorRole:'ATL',decision:'REJECTED',reason:'Not qualified',row:row('261125-2','reject-missing')})).applied,true);
  assert.equal((await decideQboMeeting(env,{...approve,row:row('261125-3','preserve-existing')})).applied,true);
  assert.equal((await decideQboMeeting(env,{...approve,row:row('261125-4','approve-empty')})).applied,true);
  const result=sql.prepare("SELECT id,approved,is_approved,achievement_date,booked_date,actual_date,month_key,week_start FROM qbo_records ORDER BY id").all();
  assert.deepEqual(result.map(r=>[r.id,r.approved,r.is_approved,r.achievement_date]),[
   ['261125-1','Yes',1,'2026-11-25'],['261125-2','No',0,null],['261125-3','Yes',1,'2026-11-24'],['261125-4','Yes',1,'2026-11-25']
  ]);
  assert.ok(result.every(r=>r.booked_date==='2026-11-25'&&r.actual_date==='2026-12-08'&&r.month_key==='2026-11'&&r.week_start==='2026-11-22'));
 }finally{sql.close()}
});
