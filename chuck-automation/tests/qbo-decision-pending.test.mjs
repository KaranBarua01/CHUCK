import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {QBO_COLUMNS} from '../src/data/qfr/sync/d1Sync.js';
import {savePendingQboTwoTables} from '../src/features/qbo-intake/twoTableIntakeStore.js';
import {getQboIntake,decideQboMeeting} from '../src/features/qbo-intake/twoTableApprovalStore.js';
import {handleQboReviewInteraction,sendDecisionPendingReminders} from '../src/features/qbo-intake/approvalWorkflow.js';
import {handleRequestPipelineMessage} from '../src/infrastructure/requestPipeline.js';
import {
  QBO_DECISION_PENDING_ACTION,QBO_DECISION_PENDING_CALLBACK,QBO_SDR_UPDATE_ACTION,
  QBO_SDR_UPDATE_CALLBACK,QBO_DECISION_CALLBACK,QBO_REJECT_ACTION,buildQboCard,buildQboReviewModal
} from '../src/features/qbo-intake/approvalViews.js';
import {qboRecordingFilename} from '../src/features/qbo-intake/recordingNaming.js';

const SOURCE='C0TEST00001',APPROVAL='C0APPROVAL1',ATL='C0ATL000001',OPS='C0OPSHAND01';
const ATL_TS='1795443000.000001',APPROVAL_TS='1795443000.000002';
const SDR='U0SDR000001',REVIEWER='U0ATL000001',OTHER_SDR='U0SDR000002';
const words=n=>Array.from({length:n},(_,i)=>'w'+i).join(' ');

function setup(t){
  const sql=new DatabaseSync(':memory:');
  sql.exec("CREATE TABLE qbo_records("+QBO_COLUMNS.map(c=>c+(c==='id'?' TEXT PRIMARY KEY':'')).join(',')+
    ",workflow_submission_id TEXT UNIQUE,workflow_submission_key TEXT UNIQUE,workflow_source_channel_id TEXT,"+
    "workflow_slack_team_id TEXT,workflow_sdr_member_id TEXT,workflow_atl_member_id TEXT,workflow_tl_member_id TEXT,"+
    "workflow_nonmeeting_events_json TEXT,workflow_delivery_json TEXT NOT NULL DEFAULT '{}',workflow_last_decision_json TEXT);"+
    "CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,"+
    "approval_status TEXT CHECK(approval_status IN ('UNVERIFIED','PENDING','APPROVED','REJECTED')),"+
    "created_at_utc TEXT,stage1_sdr_booking TEXT,stage1_sdr_scheduling TEXT,stage1_reporting TEXT,"+
    "journey_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(journey_events_json)),"+
    "scheduled_actions_json TEXT NOT NULL DEFAULT '[]',next_scheduled_action_due_at_utc TEXT,"+
    "pm_outcome_history TEXT DEFAULT '[]',pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_rating INTEGER,"+
    "pm_notes TEXT,pm_update_date_utc TEXT,pm_attempt_key TEXT,pm_actor_member_id TEXT,pm_latest_event_id TEXT,"+
    "sdr_followup_count INTEGER DEFAULT 0,sdr_followup_1 TEXT,sdr_followup_2 TEXT,sdr_followup_3 TEXT,"+
    "sdr_followup_4 TEXT,sdr_followup_5 TEXT,ops_stage_json TEXT DEFAULT '{}',updated_at_utc TEXT,version INTEGER DEFAULT 1);"+
    "CREATE TRIGGER test_journey AFTER INSERT ON qbo_records WHEN NEW.qbo='Meeting' BEGIN "+
    "INSERT INTO qbo_activity(response_id,qbo_type,approval_status,created_at_utc) VALUES(NEW.id,'Meeting','PENDING',NEW.updated_at); END;"+
    "CREATE TRIGGER test_decision AFTER UPDATE OF approved ON qbo_records WHEN OLD.approved IS NULL AND NEW.approved IN ('Yes','No') BEGIN "+
    "UPDATE qbo_activity SET approval_status=CASE WHEN NEW.approved='Yes' THEN 'APPROVED' ELSE 'REJECTED' END WHERE response_id=NEW.id; END;"+
    "CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,team TEXT,role TEXT,manager_member_id TEXT,"+
    "active INTEGER,created_at TEXT,updated_at TEXT,updated_by_member_id TEXT);"+
    "CREATE TABLE qbo_admin_archives(record_id TEXT PRIMARY KEY,snapshot_json TEXT NOT NULL,restored_at TEXT);");
  sql.exec(readFileSync(new URL('../migrations/qbo-recording-file-reference-20261125.sql',import.meta.url),'utf8'));
  const person=sql.prepare("INSERT INTO org_people(member_id,name,team,role,active) VALUES(?,?,?,?,1)");
  person.run(SDR,'Synthetic SDR','SDR','SDR');person.run(OTHER_SDR,'Other SDR','SDR','SDR');
  person.run(REVIEWER,'Synthetic ATL','SDR','ATL');
  const db={
    prepare(q){return {bind(...args){return {
      async first(){return sql.prepare(q).get(...args)||null},
      async all(){return {results:sql.prepare(q).all(...args)}},
      async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
    }}}},
    async batch(stmts){sql.exec('BEGIN');try{const r=[];for(const s of stmts)r.push(await s.run());sql.exec('COMMIT');return r}catch(e){sql.exec('ROLLBACK');throw e}}
  };
  const objects=new Map(),jobs=[],slack={posts:[],modals:[],uploads:[],completions:[],dms:0};
  const env={CHUCK_DATA_DB:db,CHUCK_QBO_STRICT_TWO_TABLES_ENABLED:'true',CHUCK_QBO_INTAKE_TEST_CHANNEL_ID:SOURCE,
    CHUCK_QBO_REVIEW_ENABLED:'true',CHUCK_QBO_R2_ARCHIVE_ENABLED:'true',SLACK_BOT_TOKEN:'synthetic-test-token',
    CHUCK_QBO_APPROVAL_CHANNEL_ID:APPROVAL,CHUCK_QBO_OPS_CHANNEL_ID:OPS,
    CHUCK_QBO_ATL_CHANNELS_JSON:JSON.stringify({[REVIEWER]:ATL}),
    CHUCK_REQUEST_PIPELINE:{async send(job){jobs.push(job)}},
    CHUCK_QBO_RECORDINGS:{
      async head(key){return objects.get(key)||null},
      async put(key,body,opts){await new Response(body).arrayBuffer();
        const o={size:4,etag:'etag-'+key,customMetadata:opts.customMetadata};objects.set(key,o);return o}
    }};
  t.mock.method(globalThis,'fetch',async(url,init={})=>{
    const endpoint=String(url);
    const body=()=>JSON.parse(init.body);
    if(endpoint.endsWith('/views.open')){slack.modals.push(body().view);return Response.json({ok:true})}
    if(endpoint.endsWith('/conversations.open')){slack.dms++;return Response.json({ok:true,channel:{id:'D0SDRDM0001'}})}
    if(endpoint.endsWith('/chat.postMessage')){const m=body();slack.posts.push(m);
      return Response.json({ok:true,channel:m.channel,ts:'1795443100.'+String(slack.posts.length).padStart(6,'0')})}
    if(endpoint.endsWith('/chat.postEphemeral'))return Response.json({ok:true});
    if(endpoint.includes('/files.info?file=')){const id=new URL(endpoint).searchParams.get('file');
      return Response.json({ok:true,file:{id,size:4,name:'followup.m4a',mimetype:'audio/mp4',
        url_private_download:'https://files.slack.com/private/'+id}})}
    if(endpoint.startsWith('https://files.slack.com/private/'))return new Response(new Uint8Array([1,2,3,4]),{headers:{'content-length':'4'}});
    if(endpoint.endsWith('/files.getUploadURLExternal')){const filename=new URLSearchParams(init.body).get('filename');
      slack.uploads.push(filename);return Response.json({ok:true,file_id:'F0OUT'+slack.uploads.length+'XYZ',upload_url:'https://files.slack.com/upload/'+slack.uploads.length})}
    if(endpoint.startsWith('https://files.slack.com/upload/')){await new Response(init.body).arrayBuffer();return new Response('ok')}
    if(endpoint.endsWith('/files.completeUploadExternal')){const b=body();slack.completions.push(b);return Response.json({ok:true,files:[{id:b.files[0].id}]})}
    throw Error('Unexpected synthetic fetch '+endpoint);
  });
  return {sql,env,jobs,slack,objects};
}
async function createMeeting(env,sql,viewId='dp-meeting'){
  const created=await savePendingQboTwoTables(env,{userId:SDR,teamId:'T_SYNTHETIC',channelId:SOURCE,viewId,
    values:{qbo_type:'Meeting',booked_date:'2026-12-22',actual_date:'2026-12-29',meeting_time:'11:00 AM',
      time_zone:'America/New_York',account:'Example Client',company_name:'Example Mfg',prospect_name:'Pat',
      call_summary:'Thin summary',call_recording_file_id:'F0ORIGINAL01'},
    mapping:{atl_member_id:REVIEWER,tl_member_id:'U0TL0000001',atl_name:'Synthetic ATL',tl_name:'Synthetic TL',sdr_email:'sdr@example.invalid'}});
  sql.prepare('UPDATE qbo_records SET workflow_delivery_json=? WHERE id=?').run(JSON.stringify({
    ATL_CARD:{status:'SENT',channel_id:ATL,ts:ATL_TS},APPROVAL_CARD:{status:'SENT',channel_id:APPROVAL,ts:APPROVAL_TS}
  }),created.response_id);
  return created.response_id;
}
const click=(user,action_id,value,channel=APPROVAL)=>({type:'block_actions',user:{id:user},trigger_id:'1.trigger',
  channel:{id:channel},actions:[{action_id,value}]});
const submitNote=(rid,note,viewId='V_DP_1')=>({type:'view_submission',user:{id:REVIEWER},
  view:{id:viewId,callback_id:QBO_DECISION_PENDING_CALLBACK,private_metadata:JSON.stringify({response_id:rid}),
    state:{values:{note:{note:{value:note}}}}}});
const submitUpdate=(rid,user,details,files,viewId='V_UP_1')=>({type:'view_submission',user:{id:user},
  view:{id:viewId,callback_id:QBO_SDR_UPDATE_CALLBACK,private_metadata:JSON.stringify({response_id:rid}),
    state:{values:{details:{details:{value:details}},recording:{recording:{files}}}}}});
const statusOf=(sql,rid)=>({...sql.prepare("SELECT q.canonical_status,q.approved,a.approval_status FROM qbo_records q JOIN qbo_activity a ON a.response_id=q.id WHERE q.id=?").get(rid)});
const journey=(sql,rid)=>JSON.parse(sql.prepare('SELECT journey_events_json FROM qbo_activity WHERE response_id=?').get(rid).journey_events_json).map(x=>x.data);

test('recording names: original stays QBO_<id>, follow-ups are numbered',()=>{
  assert.equal(qboRecordingFilename('261222-1','call.wav'),'QBO_261222-1.wav');
  assert.equal(qboRecordingFilename('261222-1','call.wav',1),'QBO_261222-1_1.wav');
  assert.equal(qboRecordingFilename('261222-1','',2),'QBO_261222-1_2');
  assert.throws(()=>qboRecordingFilename('261222-1','a.wav',-1));
});

test('approval card adds Decision Pending; ATL card is unchanged; Reject allows 250 words',()=>{
  const row={response_id:'261222-1',qbo_type:'Meeting',sdr_member_id:SDR,account:'A',company_name:'B'};
  const approval=buildQboCard(row,{approval:true});
  assert.deepEqual(approval.blocks[1].elements.map(e=>e.text.text),['Approve','Reject','Decision Pending']);
  assert.equal(buildQboCard(row,{approval:true,decision:'APPROVED'}).blocks.length,1);
  assert.deepEqual(buildQboCard(row).blocks[1].elements.map(e=>e.text.text),['Provide rating']);
  const reject=buildQboReviewModal(row,'REJECTED').blocks.find(b=>b.block_id==='reason');
  assert.ok(reject.element.max_length>=2000);
  assert.match(reject.hint.text,/250 words/);
});

test('Decision Pending end to end: request in both threads, SDR Update with numbered recording, then Approve',async t=>{
  const {sql,env,jobs,slack,objects}=setup(t);
  const rid=await createMeeting(env,sql);
  const cardBefore=sql.prepare('SELECT workflow_delivery_json FROM qbo_records WHERE id=?').get(rid).workflow_delivery_json;

  // The submitting SDR cannot use the reviewer button; Update is refused before a request exists.
  await handleQboReviewInteraction(click(SDR,QBO_DECISION_PENDING_ACTION,rid),env);
  assert.equal(slack.modals.length,0);
  await handleQboReviewInteraction(click(SDR,QBO_SDR_UPDATE_ACTION,rid,ATL),env);
  assert.match(slack.modals.at(-1).blocks[0].text.text,/No update has been requested/);

  // Reviewer opens and submits Decision Pending.
  await handleQboReviewInteraction(click(REVIEWER,QBO_DECISION_PENDING_ACTION,rid),env);
  assert.equal(slack.modals.at(-1).callback_id,QBO_DECISION_PENDING_CALLBACK);
  const tooLong=await handleQboReviewInteraction(submitNote(rid,words(251)),env);
  assert.match(tooLong.responseBody.errors.note,/250 words/);
  const sent=await handleQboReviewInteraction(submitNote(rid,'Please add the prospect\'s timeline and budget.'),env);
  assert.equal(sent.responseBody.response_action,'clear');
  assert.deepEqual(statusOf(sql,rid),{canonical_status:'Decision Pending',approved:null,approval_status:'PENDING'});
  const read=await getQboIntake(env,rid);
  assert.equal(read.approval_status,'PENDING');assert.equal(read.decision_pending,true);

  const requestPosts=slack.posts.filter(p=>p.text.startsWith('*Decision Pending'));
  assert.deepEqual(requestPosts.map(p=>[p.channel,p.thread_ts||null]).sort(),
    [[APPROVAL,APPROVAL_TS],[ATL,ATL_TS]].sort());
  assert.equal(slack.dms,0,'Decision Pending never sends direct messages');
  assert.ok(requestPosts.every(p=>p.blocks.at(-1).elements[0].action_id===QBO_SDR_UPDATE_ACTION));
  assert.match(requestPosts.find(p=>p.channel===ATL).text,new RegExp('<@'+SDR+'>'));
  assert.doesNotMatch(requestPosts.find(p=>p.channel===APPROVAL).text,new RegExp('<@'+SDR+'>'));
  // The card itself was not edited.
  const receipts=JSON.parse(sql.prepare('SELECT workflow_delivery_json FROM qbo_records WHERE id=?').get(rid).workflow_delivery_json);
  assert.deepEqual({ATL_CARD:receipts.ATL_CARD,APPROVAL_CARD:receipts.APPROVAL_CARD},JSON.parse(cardBefore));
  // A replayed modal submit does not duplicate the request.
  await handleQboReviewInteraction(submitNote(rid,'Please add the prospect\'s timeline and budget.'),env);
  assert.equal(slack.posts.filter(p=>p.text.startsWith('*Decision Pending')).length,2);
  assert.equal(journey(sql,rid).filter(e=>e.event_type==='DECISION_PENDING').length,1);

  // Only the submitting SDR may Update.
  await handleQboReviewInteraction(click(OTHER_SDR,QBO_SDR_UPDATE_ACTION,rid,ATL),env);
  assert.match(slack.modals.at(-1).blocks[0].text.text,/Only the SDR who submitted/);
  const wrong=await handleQboReviewInteraction(submitUpdate(rid,OTHER_SDR,'x',[]),env);
  assert.match(wrong.responseBody.errors.details,/Only the SDR/);
  await handleQboReviewInteraction(click(SDR,QBO_SDR_UPDATE_ACTION,rid,ATL),env);
  const updateModal=slack.modals.at(-1);
  assert.equal(updateModal.callback_id,QBO_SDR_UPDATE_CALLBACK);
  assert.match(JSON.stringify(updateModal.blocks),/timeline and budget/);
  assert.equal(updateModal.blocks.find(b=>b.block_id==='recording').optional,true);

  // Update 1 with a recording -> QBO_<id>_1 in the approval thread and R2 only.
  const first=await handleQboReviewInteraction(submitUpdate(rid,SDR,'Timeline is Q1, budget approved.',
    [{id:'F0FOLLOWUP01',name:'followup.m4a'}]),env);
  assert.equal(first.responseBody.response_action,'clear');
  const updatePosts=slack.posts.filter(p=>p.text.startsWith('*SDR Update #1'));
  assert.deepEqual(updatePosts.map(p=>[p.channel,p.thread_ts]).sort(),[[APPROVAL,APPROVAL_TS],[ATL,ATL_TS]].sort());
  assert.match(updatePosts.find(p=>p.channel===APPROVAL).text,new RegExp('<@'+REVIEWER+'>'));
  assert.match(updatePosts.find(p=>p.channel===APPROVAL).text,/QBO_261222-\d+_1\.m4a/);
  assert.equal(jobs.length,1);assert.equal(jobs[0].type,'QBO_SDR_UPDATE_RECORDING');assert.equal(jobs[0].updateNo,1);
  const outcome=await handleRequestPipelineMessage(jobs[0],env);
  assert.equal(outcome.status,'delivered',JSON.stringify(outcome));
  assert.deepEqual(slack.uploads,['QBO_'+rid+'_1.m4a']);
  assert.deepEqual(slack.completions.map(c=>[c.channel_id,c.thread_ts]),[[APPROVAL,APPROVAL_TS]]);
  assert.ok(objects.has('Recordings/QBO_'+rid+'_1.m4a'));
  assert.ok(!objects.has('Recordings/QBO_'+rid+'.m4a'),'original archive key untouched');
  await handleRequestPipelineMessage(jobs[0],env);
  assert.equal(slack.uploads.length,1,'redelivery is idempotent');

  // Update 2 without a recording, update 3 with one -> _2 (numbered by recordings, not updates).
  await handleQboReviewInteraction(submitUpdate(rid,SDR,'Also: decision maker is the COO.',[],'V_UP_2'),env);
  await handleQboReviewInteraction(submitUpdate(rid,SDR,'Second call recording.',[{id:'F0FOLLOWUP02',name:'second.wav'}],'V_UP_3'),env);
  assert.equal(jobs.length,2);assert.equal(jobs[1].updateNo,3);
  await handleRequestPipelineMessage(jobs[1],env);
  assert.deepEqual(slack.uploads,['QBO_'+rid+'_1.m4a','QBO_'+rid+'_2.m4a']);
  assert.ok(slack.posts.some(p=>p.text.startsWith('*SDR Update #2')&&p.text.includes('No new recording')));
  assert.equal(statusOf(sql,rid).canonical_status,'Decision Pending');
  const record=sql.prepare('SELECT call_recording_file_id FROM qbo_records WHERE id=?').get(rid);
  assert.equal(record.call_recording_file_id,'F0ORIGINAL01','original recording reference unchanged');

  // Approve still works from Decision Pending; afterwards Update is closed.
  const decided=await decideQboMeeting(env,{row:await getQboIntake(env,rid),actorId:REVIEWER,actorRole:'ATL',
    decision:'APPROVED',rating:4,clientInvited:'YES'});
  assert.equal(decided.applied,true);
  assert.deepEqual(statusOf(sql,rid),{canonical_status:'Approved',approved:'Yes',approval_status:'APPROVED'});
  await handleQboReviewInteraction(click(SDR,QBO_SDR_UPDATE_ACTION,rid,ATL),env);
  assert.match(slack.modals.at(-1).blocks[0].text.text,/already been approved/);
  const late=await handleQboReviewInteraction(submitUpdate(rid,SDR,'late',[],'V_UP_4'),env);
  assert.match(late.responseBody.errors.details,/already been decided/);
  await handleQboReviewInteraction(click(REVIEWER,QBO_DECISION_PENDING_ACTION,rid),env);
  assert.notEqual(slack.modals.at(-1).callback_id,QBO_DECISION_PENDING_CALLBACK);
  const types=journey(sql,rid).map(e=>e.event_type).filter(x=>['DECISION_PENDING','SDR_UPDATE'].includes(x));
  assert.deepEqual(types,['DECISION_PENDING','SDR_UPDATE','SDR_UPDATE','SDR_UPDATE']);
  sql.close();
});

test('Reject reason up to 250 words is accepted and stored in full; 251 words is refused',async t=>{
  const {sql,env}=setup(t);
  const rid=await createMeeting(env,sql,'reject-meeting');
  const submit=(reason,id)=>handleQboReviewInteraction({type:'view_submission',user:{id:REVIEWER},
    view:{id,callback_id:QBO_DECISION_CALLBACK,private_metadata:JSON.stringify({response_id:rid,action:'REJECTED'}),
      state:{values:{reason:{reason:{value:reason}}}}}},env);
  const over=await submit(words(251),'V_R1');
  assert.match(over.responseBody.errors.reason,/250 words/);
  const reason=words(250);
  assert.ok(reason.length>1000);
  const ok=await submit(reason,'V_R2');
  assert.equal(ok.responseBody.response_action,'clear');
  const saved=JSON.parse(sql.prepare('SELECT workflow_last_decision_json FROM qbo_records WHERE id=?').get(rid).workflow_last_decision_json);
  assert.equal(saved.reason,reason);
  assert.equal(statusOf(sql,rid).canonical_status,'Rejected');
  sql.close();
});

test('Decision Pending can be asked again and Reject still decides from Decision Pending',async t=>{
  const {sql,env,slack}=setup(t);
  const rid=await createMeeting(env,sql,'repeat-meeting');
  await handleQboReviewInteraction(submitNote(rid,'Need the timeline.','V_A'),env);
  await handleQboReviewInteraction(submitUpdate(rid,SDR,'Q1.',[],'V_B'),env);
  await handleQboReviewInteraction(submitNote(rid,'Need the budget too.','V_C'),env);
  const rounds=slack.posts.filter(p=>p.text.startsWith('*Decision Pending')&&p.channel===APPROVAL);
  assert.equal(rounds.length,2);assert.match(rounds[1].text,/budget too/);
  const data=journey(sql,rid);
  assert.deepEqual(data.filter(e=>e.event_type==='DECISION_PENDING').map(e=>e.details_json.round),[1,2]);
  await handleQboReviewInteraction(click(REVIEWER,QBO_REJECT_ACTION,rid),env);
  assert.equal(slack.modals.at(-1).callback_id,QBO_DECISION_CALLBACK);
  const decided=await decideQboMeeting(env,{row:await getQboIntake(env,rid),actorId:REVIEWER,actorRole:'ATL',
    decision:'REJECTED',reason:'Not qualified'});
  assert.equal(decided.applied,true);
  assert.deepEqual(statusOf(sql,rid),{canonical_status:'Rejected',approved:'No',approval_status:'REJECTED'});
  sql.close();
});

test('reminders every 2 hours in the threads: SDR + SDR ATL until the SDR replies, then only the ATL, then stop on decision',async t=>{
  const {sql,env,slack}=setup(t);
  const rid=await createMeeting(env,sql,'remind-meeting');
  await handleQboReviewInteraction(submitNote(rid,'Need the timeline.','V_RA'),env);
  const reminders=()=>slack.posts.filter(p=>p.text.startsWith('*Reminder'));
  const asked=Date.parse(journey(sql,rid).find(e=>e.event_type==='DECISION_PENDING').happened_at_utc);
  const H=3600*1000;
  assert.equal((await sendDecisionPendingReminders(env,asked+H)).sent,0,'nothing before 2 hours');
  const first=await sendDecisionPendingReminders(env,asked+2*H+60000);
  assert.equal(first.sent,2);
  let r=reminders();
  assert.deepEqual(r.map(p=>[p.channel,p.thread_ts]).sort(),[[APPROVAL,APPROVAL_TS],[ATL,ATL_TS]].sort());
  const atlThread=r.find(p=>p.channel===ATL).text,approvalThread=r.find(p=>p.channel===APPROVAL).text;
  assert.match(atlThread,new RegExp('<@'+SDR+'>'));assert.match(atlThread,new RegExp('<@'+REVIEWER+'>'));
  assert.doesNotMatch(approvalThread,new RegExp('<@'+SDR+'>'),'approval channel names the SDR without a mention');
  assert.match(approvalThread,new RegExp('<@'+REVIEWER+'>'));
  assert.equal((await sendDecisionPendingReminders(env,asked+3*H)).sent,0,'same 2-hour slot is not repeated');
  assert.equal((await sendDecisionPendingReminders(env,asked+4*H+60000)).sent,2);
  assert.match(reminders().at(-1).text,/4h/);
  // The SDR replies: the next reminders tag only the ATL, counted from the reply.
  await handleQboReviewInteraction(submitUpdate(rid,SDR,'Timeline is Q1.',[],'V_RB'),env);
  const replied=Date.parse(journey(sql,rid).find(e=>e.event_type==='SDR_UPDATE').happened_at_utc);
  const before=reminders().length;
  assert.equal((await sendDecisionPendingReminders(env,replied+H)).sent,0);
  assert.equal((await sendDecisionPendingReminders(env,replied+2*H+60000)).sent,2);
  r=reminders().slice(before);
  assert.ok(r.every(p=>p.text.includes('<@'+REVIEWER+'>')&&!p.text.includes('<@'+SDR+'>')),'only the SDR ATL is tagged');
  assert.equal(slack.dms,0);
  // A decision ends all reminders.
  await decideQboMeeting(env,{row:await getQboIntake(env,rid),actorId:REVIEWER,actorRole:'ATL',decision:'REJECTED',reason:'Not qualified'});
  assert.deepEqual(await sendDecisionPendingReminders(env,replied+10*H),{checked:0,sent:0,failed:0});
  sql.close();
});
