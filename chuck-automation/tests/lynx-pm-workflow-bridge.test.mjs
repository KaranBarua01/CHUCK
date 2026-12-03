import test from 'node:test';
import assert from 'node:assert/strict';
import {validPmBridgeInput,handleLynxPmWorkflow} from '../src/features/qbo-intake/lynxPmWorkflowBridge.js';

const common={id:'261125-2',actor:'U0C0FJBDRGC',
 requestId:'12345678-1234-4123-8123-123456789abc',
 expectedVersion:4,expectedUpdatedAt:'2026-11-26T10:00:00Z'};
const outcome={...common,prospectShowed:false,clientShowed:true,rating:null,notes:'Prospect absent'};
const schedule={...common,newDate:'2026-12-02',newClock:'2:30',
 newAmpm:'PM',newZone:'America/New_York',
 prospectName:'Existing prospect',prospectEmail:'prospect@example.org'};
const auth='x'.repeat(64);
const request=(path,body,token=auth,method='POST')=>new Request('https://chuck-automation.internal'+path,{
 method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},
 ...(method==='POST'?{body:JSON.stringify(body)}:{})
});
test('accept only exact original Ops outcome and reschedule form shapes',()=>{
 assert.equal(validPmBridgeInput(outcome,'outcome'),true);
 assert.equal(validPmBridgeInput(schedule,'reschedule'),true);
 assert.equal(validPmBridgeInput({...outcome,admin:true},'outcome'),false);
 assert.equal(validPmBridgeInput({...schedule,id:'1171'},'reschedule'),true);
 assert.equal(validPmBridgeInput({...schedule,id:'A7'},'reschedule'),true);
 assert.equal(validPmBridgeInput({...outcome,requestId:'not-uuid'},'outcome'),false);
 assert.equal(validPmBridgeInput({...outcome,actor:'U1'},'outcome'),false);
 assert.equal(validPmBridgeInput({...schedule,newDate:7},'reschedule'),true,
  'Field-shape validation is followed by semantic validation.');
});
test('PM bridge denies untrusted inputs before touching D1 or Slack',async()=>{
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 const blocked=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',outcome,'incorrect'),env);
 assert.equal(blocked.status,403);
 assert.equal((await blocked.json()).ok,false);
 const missing=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',{...outcome,id:'RFQ'},auth),env);
 assert.equal(missing.status,400);
 const extra=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',{...outcome,unexpected:'value'},auth),env);
 assert.equal(extra.status,400);
 const closed=await handleLynxPmWorkflow(request('/internal/lynx-pm/outcome',outcome),{
  ...env,CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'false'});
 assert.equal(closed.status,404);
 const other=await handleLynxPmWorkflow(request('/internal/lynx-pm/admin',outcome),env);
 assert.equal(other.status,404);
});
test('PM adapter exports originally used CHUCK workflow functions',async()=>{
 const outcomeStore=await import('../src/features/qbo-intake/opsMeetingOutcomeStore.js');
 const slackOutcome=await import('../src/features/qbo-intake/opsMeetingUpdate.js');
 const nativeReschedule=await import('../src/features/qbo-intake/twoTableReschedule.js');
 const slackReschedule=await import('../src/features/qbo-intake/reschedule.js');
 assert.equal(typeof outcomeStore.saveOpsMeetingOutcome,'function');
 assert.equal(typeof slackOutcome.postOpsOutcomeReply,'function');
 assert.equal(typeof slackOutcome.postLegacyOutcomeNotification,'function');
 assert.equal(typeof nativeReschedule.applyTwoTableReschedule,'function');
 assert.equal(typeof slackReschedule.notifyChanges,'function');
 assert.equal(typeof slackReschedule.requestIdentityApproval,'function');
});

test('Story SDR route has a separate exact action shape and fails closed before storage writes',async()=>{
 assert.equal(validPmBridgeInput(schedule,'sdr-reschedule'),true);
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 const path='/internal/lynx-pm/sdr-reschedule';
 assert.equal((await handleLynxPmWorkflow(request(path,schedule,'wrong'),env)).status,403);
 assert.equal((await handleLynxPmWorkflow(request(path,{...schedule,role:'PM'}),env)).status,400);
 assert.equal((await handleLynxPmWorkflow(request(path,outcome),env)).status,400);
 assert.equal((await handleLynxPmWorkflow(request(path,schedule),env)).status,403);
 // The new endpoint must not grant SDR access to the original PM endpoints.
 assert.equal((await handleLynxPmWorkflow(request('/internal/lynx-pm/reschedule',schedule),env)).status,403);
});

test('Story follow-up bridge rejects forged shapes and unavailable workflow',async()=>{
 const {validStorySdrFollowup}=await import('../src/features/qbo-intake/lynxSdrFollowupBridge.js');
 const detail={id:'1171',actor:common.actor};
 const input={...detail,requestId:common.requestId,expectedVersion:4,expectedUpdatedAt:common.expectedUpdatedAt,pendingTaskId:'sdr-sop:test',status:'NO_ANSWER',notes:'DNP',callbackChoice:'',callbackDate:'',callbackTime:''};
 assert.equal(validStorySdrFollowup(detail,true),true);assert.equal(validStorySdrFollowup(input),true);
 assert.equal(validStorySdrFollowup({...input,stage:'H1'}),false);
 assert.equal(validStorySdrFollowup({...input,actor:'U1'}),false);
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 assert.equal((await handleLynxPmWorkflow(request('/internal/lynx-pm/sdr-followup',input,'wrong'),env)).status,403);
 assert.equal((await handleLynxPmWorkflow(request('/internal/lynx-pm/sdr-followup',input),env)).status,403);
 assert.equal((await handleLynxPmWorkflow(request('/internal/lynx-pm/sdr-followup',{...input,stage:'MANUAL'}),env)).status,400);
});
test('latest actionable SDR task excludes future, old schedule, other owner, completed and exhausted',async()=>{
 const {latestDueSdrTask}=await import('../src/features/qbo-intake/twoTableSdrRuntime.js');
 const key='2026-12-10T16:00:00.000Z',actor=common.actor,now=Date.parse('2026-12-10T14:30:00Z');
 const t={assigned_member_id:actor,schedule_key:key,task_status:'PLANNED',contact_target:'PROSPECT',contact_method:'CALL',followup_stage:'H2',due_at_utc:'2026-12-10T14:00:00.000Z'};
 const wrap=data=>({data});
 const j={sdr_followup_count:1,tasks:[wrap({...t,task_id:'earlier',due_at_utc:'2026-12-09T14:00:00.000Z',followup_stage:'D1'}),wrap({...t,task_id:'latest'}),wrap({...t,task_id:'future',due_at_utc:'2026-12-10T15:00:00.000Z',followup_stage:'H1'}),wrap({...t,task_id:'other',assigned_member_id:'UOTHER'}),wrap({...t,task_id:'old',schedule_key:'old'}),wrap({...t,task_id:'completed',task_status:'COMPLETED'})]};
 assert.equal(latestDueSdrTask(j,actor,key,now).task_id,'latest');
 assert.equal(latestDueSdrTask({...j,sdr_followup_count:5},actor,key,now),null);
 j.tasks.push(wrap({...t,task_id:'confirmed',task_status:'COMPLETED',call_result:'CONFIRMED',completed_at_utc:'2026-12-10T14:01:00.000Z'}));
 assert.equal(latestDueSdrTask(j,actor,key,now),null);
});

test('Actual SQLite: current follow-up CAS, retry idempotency and stale Slack update protection',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {saveTwoTableSdrUpdate}=await import('../src/features/qbo-intake/twoTableSdrRuntime.js');
 const {calculateQboMeetingTime}=await import('../src/features/qbo-intake/meetingTime.js');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,is_approved INTEGER,is_cancelled INTEGER,updated_at TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT); CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,version INTEGER,journey_events_json TEXT,scheduled_actions_json TEXT,next_scheduled_action_due_at_utc TEXT,updated_at_utc TEXT,pm_outcome_history TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_rating INTEGER,pm_notes TEXT,pm_update_date_utc TEXT,pm_attempt_key TEXT,pm_actor_member_id TEXT,pm_latest_event_id TEXT,sdr_followup_count INTEGER,sdr_followup_1 TEXT,sdr_followup_2 TEXT,sdr_followup_3 TEXT,sdr_followup_4 TEXT,sdr_followup_5 TEXT,ops_stage_json TEXT,next_sdr_followup_task_id TEXT,next_sdr_followup_due_at_utc TEXT,next_sdr_followup_status TEXT,next_sdr_followup_owner_member_id TEXT);");
  const actor=common.actor,id='1171',today=new Date(Date.now()+3*86400000).toISOString().slice(0,10),at=new Date().toISOString();
  const row={id,actual_date:today,meeting_time:'3:00 PM',time_zone:'America/Chicago',updated_at:at,refresh_run_id:'CHUCK_SLACK'},slot=calculateQboMeetingTime(today,row.meeting_time,row.time_zone);
  const task=(task_id,stage,due)=>({origin:'CHUCK_RUNTIME',data:{task_id,meeting_id:id,assigned_member_id:actor,contact_target:'PROSPECT',contact_method:'CALL',task_status:'PLANNED',followup_stage:stage,schedule_key:slot.utc_iso,due_at_utc:due,reminder_status:'SENT'}});
  const tasks=[task('old','D2',new Date(Date.now()-7200000).toISOString()),task('due','D1',new Date(Date.now()-3600000).toISOString()),task('future','H1',new Date(Date.now()+3600000).toISOString())];
  db.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?)').run(id,'Meeting',1,0,at,today,row.meeting_time,row.time_zone);
  db.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version,journey_events_json,scheduled_actions_json,sdr_followup_count) VALUES(?,'Meeting','APPROVED',1,'[]',?,0)").run(id,JSON.stringify(tasks));
  const env={CHUCK_DATA_DB:{prepare(sql){const s=db.prepare(sql);return {bind(...args){return {async first(){return s.get(...args)||null},async run(){return {meta:{changes:Number(s.run(...args).changes)}}}}}}}}};
  const state={actor,stage:'D1',scheduleKey:slot.utc_iso,storyPendingTaskId:'due',expectedVersion:1,expectedUpdatedAt:at};
  const result=await saveTwoTableSdrUpdate(env,state,row,'NO_ANSWER','DNP','lynx-story-first');
  assert.equal(result.ok,true);assert.equal(result.already,false);
  const after=db.prepare('SELECT * FROM qbo_activity').get();
  assert.equal(after.sdr_followup_count,1);assert.equal(after.version,2);
  const actions=JSON.parse(after.scheduled_actions_json).map(x=>x.data);
  assert.equal(actions.find(x=>x.task_id==='old').task_status,'SKIPPED');assert.equal(actions.find(x=>x.task_id==='due').task_status,'SKIPPED');assert.equal(actions.find(x=>x.task_id==='future').task_status,'PLANNED');
  assert.equal(JSON.parse(after.journey_events_json)[0].data.planned_task_id,'due');
  assert.equal((await saveTwoTableSdrUpdate(env,state,row,'NO_ANSWER','DNP','lynx-story-first')).already,true);
  assert.equal((await saveTwoTableSdrUpdate(env,state,row,'NO_ANSWER','Duplicate','lynx-story-second')).ok,false);
  assert.equal((await saveTwoTableSdrUpdate(env,{actor,stage:'D1',scheduleKey:slot.utc_iso,expectedFollowupCount:0,expectedSlackTaskId:'due'},row,'NO_ANSWER','Duplicate Slack','slack-1')).ok,false);
  assert.equal(db.prepare('SELECT sdr_followup_count FROM qbo_activity').get().sdr_followup_count,1);
 }finally{db.close()}
});


test('ATL recording bridge validates range and replacement type; no arbitrary media fetch',async()=>{
 const {parseAtlAudioRange,parseAtlRecordingReplacement}=await import('../src/features/qbo-intake/atlQboBridge.js');
 assert.deepEqual(parseAtlAudioRange('bytes=0-99',200),{offset:0,length:100,partial:true});
 assert.deepEqual(parseAtlAudioRange('bytes=-20',200),{offset:180,length:20,partial:true});
 assert.equal(parseAtlAudioRange('bytes=200-',200),null);
 assert.equal(parseAtlAudioRange('bytes=0-10,12-20',200),null);
 assert.equal(parseAtlRecordingReplacement('javascript:alert(1)'),null);
 assert.equal(parseAtlRecordingReplacement('https://user:secret@example.org/audio.mp3'),null);
 assert.deepEqual(parseAtlRecordingReplacement('F1234567890'),{fileId:'F1234567890',url:null});
 assert.deepEqual(parseAtlRecordingReplacement('https://example.org/audio.mp3'),{fileId:null,url:'https://example.org/audio.mp3'});
 const env={CHUCK_LYNX_PM_WORKFLOWS_ENABLED:'true',CHUCK_LYNX_ATL_QBO_ENABLED:'true',LYNX_ADMIN_BRIDGE_TOKEN:auth};
 const path='/internal/lynx-pm/atl-qbo-recording';
 assert.equal((await handleLynxPmWorkflow(request(path,{id:'26120201'},'wrong'),env)).status,403);
 assert.equal((await handleLynxPmWorkflow(request(path,{id:'26120201'},auth),{...env,CHUCK_LYNX_ATL_QBO_ENABLED:'false'})).status,404);
 assert.equal((await handleLynxPmWorkflow(request(path,{id:'26120201'},auth),env)).status,400);
});


test('Actual SQLite: shared ATL delegation preserves SDR callback ownership, rechecks role and owner at write, and rejects duplicate updates',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {saveTwoTableSdrUpdate,resolveAtlFollowupOwner}=await import('../src/features/qbo-intake/twoTableSdrRuntime.js');
 const {calculateQboMeetingTime}=await import('../src/features/qbo-intake/meetingTime.js');
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,is_approved INTEGER,is_cancelled INTEGER,updated_at TEXT,actual_date TEXT,meeting_time TEXT,time_zone TEXT); CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT,version INTEGER,journey_events_json TEXT,scheduled_actions_json TEXT,next_scheduled_action_due_at_utc TEXT,updated_at_utc TEXT,pm_outcome_history TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_rating INTEGER,pm_notes TEXT,pm_update_date_utc TEXT,pm_attempt_key TEXT,pm_actor_member_id TEXT,pm_latest_event_id TEXT,sdr_followup_count INTEGER,sdr_followup_1 TEXT,sdr_followup_2 TEXT,sdr_followup_3 TEXT,sdr_followup_4 TEXT,sdr_followup_5 TEXT,ops_stage_json TEXT,next_sdr_followup_task_id TEXT,next_sdr_followup_due_at_utc TEXT,next_sdr_followup_status TEXT,next_sdr_followup_owner_member_id TEXT);");
  const actor=common.actor,id='1171',today=new Date(Date.now()+3*86400000).toISOString().slice(0,10),at=new Date().toISOString();
  const row={id,actual_date:today,meeting_time:'3:00 PM',time_zone:'America/Chicago',updated_at:at,refresh_run_id:'CHUCK_SLACK'},slot=calculateQboMeetingTime(today,row.meeting_time,row.time_zone);
  const task=(task_id,stage,due)=>({origin:'CHUCK_RUNTIME',data:{task_id,meeting_id:id,assigned_member_id:actor,contact_target:'PROSPECT',contact_method:'CALL',task_status:'PLANNED',followup_stage:stage,schedule_key:slot.utc_iso,due_at_utc:due,reminder_status:'SENT'}});
  const tasks=[task('old','D2',new Date(Date.now()-7200000).toISOString()),task('due','D1',new Date(Date.now()-3600000).toISOString()),task('future','H1',new Date(Date.now()+3600000).toISOString())];
  db.prepare('INSERT INTO qbo_records VALUES(?,?,?,?,?,?,?,?)').run(id,'Meeting',1,0,at,today,row.meeting_time,row.time_zone);
  db.prepare("INSERT INTO qbo_activity(response_id,qbo_type,approval_status,version,journey_events_json,scheduled_actions_json,sdr_followup_count) VALUES(?,'Meeting','APPROVED',1,'[]',?,0)").run(id,JSON.stringify(tasks));
  const env={CHUCK_DATA_DB:{prepare(sql){const s=db.prepare(sql);return {bind(...args){return {async first(){return s.get(...args)||null},async run(){return {meta:{changes:Number(s.run(...args).changes)}}}}}}}}};
  const state={actor,stage:'D1',scheduleKey:slot.utc_iso,storyPendingTaskId:'due',expectedVersion:1,expectedUpdatedAt:at};
  const atl='UATL0000001',other='UATL0000002';
  db.exec("ALTER TABLE qbo_records ADD COLUMN record_type TEXT; ALTER TABLE qbo_records ADD COLUMN refresh_run_id TEXT; ALTER TABLE qbo_records ADD COLUMN workflow_sdr_member_id TEXT; ALTER TABLE qbo_records ADD COLUMN workflow_atl_member_id TEXT; ALTER TABLE qbo_records ADD COLUMN verdict TEXT; ALTER TABLE qbo_records ADD COLUMN canonical_status TEXT; ALTER TABLE qbo_records ADD COLUMN email TEXT; CREATE TABLE user_registry(user_id INTEGER,slack_member_id TEXT,operational_active INTEGER,primary_role_code TEXT,operational_team TEXT); CREATE TABLE org_people(member_id TEXT,active INTEGER,role TEXT,team TEXT,email TEXT); CREATE TABLE user_reporting_lines(user_id INTEGER,manager_user_id INTEGER,relation_scope TEXT,effective_to_utc TEXT,evidence_status TEXT); CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT,atl_member_id TEXT,active INTEGER,sdr_email TEXT); CREATE TABLE v_canonical_qbo_evidence(response_id TEXT,sdr_evidence TEXT,historically_recorded_sdr_user_id INTEGER,current_email_candidate_user_id INTEGER);");
  db.prepare("UPDATE qbo_records SET record_type='Meeting',refresh_run_id='CHUCK_SLACK',workflow_sdr_member_id=?,workflow_atl_member_id=?,email='sdr@example.test'").run(actor,atl);
  for(const [i,member,role] of [[1,actor,'SDR'],[2,atl,'ATL'],[3,other,'ATL']]){
   db.prepare("INSERT INTO user_registry VALUES(?,?,1,?,'SDR')").run(i,member,role);
   db.prepare("INSERT INTO org_people VALUES(?,1,?,'SDR',?)").run(member,role,i===1?'sdr@example.test':'atl'+i+'@example.test');
  }
  db.exec("INSERT INTO user_reporting_lines VALUES(1,2,'SDR_ATL',NULL,'VERIFIED'); INSERT INTO v_canonical_qbo_evidence VALUES('1171','RECORDED',1,1)");
  db.prepare("INSERT INTO sdr_reporting_mapping VALUES(?,?,1,'sdr@example.test')").run(actor,atl);
  assert.equal(await resolveAtlFollowupOwner(env,id,atl),actor);
  assert.equal(await resolveAtlFollowupOwner(env,id,other),actor);
  assert.equal(await resolveAtlFollowupOwner(env,id,actor),'');
  const delegated={...state,actor:other,taskOwner:actor};
  db.exec("INSERT INTO user_reporting_lines VALUES(1,3,'SDR_ATL',NULL,'CONFLICT_REVIEW')");
  assert.equal(await resolveAtlFollowupOwner(env,id,atl),'');
  assert.equal((await saveTwoTableSdrUpdate(env,delegated,row,'NO_ANSWER','Conflict','blocked')).ok,false);
  db.exec("DELETE FROM user_reporting_lines WHERE manager_user_id=3; UPDATE user_registry SET operational_active=0 WHERE user_id=3");
  assert.equal(await resolveAtlFollowupOwner(env,id,other),'');
  assert.equal((await saveTwoTableSdrUpdate(env,delegated,row,'NO_ANSWER','Inactive','blocked')).ok,false);
  db.exec("UPDATE user_registry SET operational_active=1 WHERE user_id=3");
  assert.equal(db.prepare('SELECT sdr_followup_count FROM qbo_activity').get().sdr_followup_count,0);
  const callback=new Date(Date.now()+1800000).toISOString();
  const result=await saveTwoTableSdrUpdate(env,delegated,row,'CALLBACK_REQUESTED','Called for SDR','lynx-story-atl',callback);
  assert.equal(result.ok,true);
  const after=db.prepare('SELECT * FROM qbo_activity').get(),actions=JSON.parse(after.scheduled_actions_json).map(x=>x.data);
  assert.equal(after.sdr_followup_count,1);assert.equal(after.version,2);
  const done=actions.find(x=>x.task_id==='sdr-update:lynx-story-atl');
  assert.equal(done.assigned_member_id,actor);assert.equal(done.completed_by_member_id,other);
  assert.equal(actions.find(x=>x.task_id==='sdr-callback:v1:lynx-story-atl').assigned_member_id,actor);
  assert.equal(after.next_sdr_followup_owner_member_id,actor);
  assert.equal(JSON.parse(after.journey_events_json)[0].data.delegated_for_member_id,actor);
  assert.equal(JSON.parse(after.sdr_followup_1).actor_member_id,other);
  assert.equal((await saveTwoTableSdrUpdate(env,delegated,row,'CALLBACK_REQUESTED','Called for SDR','lynx-story-atl',callback)).already,true);
  assert.equal((await saveTwoTableSdrUpdate(env,state,row,'NO_ANSWER','SDR race','lynx-story-sdr')).ok,false);
  assert.equal((await saveTwoTableSdrUpdate(env,state,row,'NO_ANSWER','Replay wrong actor','lynx-story-atl')).ok,false);
  assert.equal(db.prepare('SELECT sdr_followup_count FROM qbo_activity').get().sdr_followup_count,1);
  const {formatCompactSdrUpdate}=await import('../src/features/qbo-intake/compactSdrUpdate.js');
  assert.match(formatCompactSdrUpdate({response_id:id,account:'Example',company_name:'Example company'},done,'Manager','Owner'),/ATL Manager on behalf of SDR Owner/);
 }finally{db.close()}
});
