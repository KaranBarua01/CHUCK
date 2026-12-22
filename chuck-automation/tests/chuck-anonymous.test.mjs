import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createAdminHistoryRepository,SUPER_ADMIN_ONLY_AUDIT_SOURCES} from '../../shared/data-access/adminEventRepository.mjs';
import {readFileSync} from 'node:fs';
import {ANON_CALLBACK,buildAnonymousModal,parseAnonymousSubmission,validateAnonymousSubmission,
  openAnonymousCommand,handleAnonymousInteraction,isAnonymousCommand} from '../src/features/admin/anonymousMessage.js';

const KARAN='U0AVDCE4CNB',HUMAYUN='U0BGWJ4LFBM',OTHER='U0ABCDEFGHI';
const envBase={CHUCK_SUPERADMIN_USER_IDS:KARAN,SLACK_BOT_TOKEN:'xoxb-test'};
function d1(){
  const sql=new DatabaseSync(':memory:');
  sql.exec("CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY,slack_member_id TEXT);CREATE TABLE org_people(member_id TEXT PRIMARY KEY,active INTEGER);"+
    "INSERT INTO user_registry VALUES(1005,'"+KARAN+"'),(1029,'"+HUMAYUN+"'),(42,'"+OTHER+"');INSERT INTO org_people VALUES('"+KARAN+"',1),('"+HUMAYUN+"',1),('"+OTHER+"',1);"+
    // Live injcoedb definition and guards of admin_event_log_v1 (22 Dec 2026).
    "CREATE TABLE admin_event_log_v1 (event_id TEXT PRIMARY KEY NOT NULL,request_id TEXT NOT NULL,event_sequence INTEGER NOT NULL DEFAULT 0 CHECK(event_sequence BETWEEN 0 AND 99),"+
    "actor_user_id INTEGER NOT NULL REFERENCES user_registry(user_id),actor_member_id TEXT NOT NULL,entity_type TEXT NOT NULL CHECK(entity_type IN ('person','account','permission')),"+
    "entity_key TEXT NOT NULL,action TEXT NOT NULL,source_system TEXT NOT NULL,before_json TEXT CHECK(before_json IS NULL OR (json_valid(before_json) AND json_type(before_json)='object')),"+
    "after_json TEXT NOT NULL CHECK(json_valid(after_json) AND json_type(after_json)='object'),context_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(context_json) AND json_type(context_json)='object'),"+
    "reason TEXT NOT NULL CHECK(length(reason) BETWEEN 12 AND 500),recorded_at_utc TEXT NOT NULL,schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version=1),guard INTEGER NOT NULL CHECK(guard=1),UNIQUE(request_id,event_sequence));"+
    "CREATE TRIGGER trg_admin_event_insert_identity_guard BEFORE INSERT ON admin_event_log_v1 BEGIN SELECT RAISE(ABORT,'Admin actor must be a current registered active employee') WHERE NOT EXISTS (SELECT 1 FROM user_registry u JOIN org_people p ON p.member_id=u.slack_member_id AND p.active=1 WHERE u.user_id=NEW.actor_user_id AND u.slack_member_id=NEW.actor_member_id); END;"+
    "CREATE TRIGGER trg_admin_event_no_update BEFORE UPDATE ON admin_event_log_v1 BEGIN SELECT RAISE(ABORT,'Admin event history is append-only'); END;");
  const wrap=(q,a=[])=>({bind:(...b)=>wrap(q,b),async first(){return sql.prepare(q).get(...a)??null},async run(){return {meta:{changes:Number(sql.prepare(q).run(...a).changes)}}},async all(){return {results:sql.prepare(q).all(...a)}}});
  return {sql,db:{prepare:q=>wrap(q)},rows:()=>sql.prepare('SELECT * FROM admin_event_log_v1 ORDER BY event_sequence').all()};
}
function slack(responses={}){
  const calls=[];
  const fetcher=async(url,init)=>{const method=url.split('/').pop(),body=JSON.parse(init.body);calls.push({method,body,auth:init.headers.Authorization});
    const r=responses[method]??({'users.info':{ok:true,user:{deleted:false,is_bot:false}},'conversations.info':{ok:true,channel:{is_archived:false,is_private:false,is_member:true}},
      'conversations.open':{ok:true,channel:{id:'D0DMKARAN1'}},'chat.postMessage':{ok:true,channel:body.channel,ts:'1797.0001'}})[method];
    return {json:async()=>typeof r==='function'?r(body):r};};
  return {calls,fetcher};
}
const submission=(actor,{user='',channel='',text='CHUCK anonymous test, please ignore'}={})=>({type:'view_submission',user:{id:actor},view:{callback_id:ANON_CALLBACK,state:{values:{
  anon_user:{anon_user:{selected_user:user||null}},anon_channel:{anon_channel:{selected_conversation:channel||null}},anon_message:{anon_message:{value:text}}}}}});

test('modal: one person or one channel, multi-line message, no sender fields',()=>{
  const m=buildAnonymousModal();
  assert.equal(m.callback_id,ANON_CALLBACK);
  assert.deepEqual(m.blocks.filter(b=>b.type==='input').map(b=>[b.block_id,b.element.type]),[['anon_user','users_select'],['anon_channel','conversations_select'],['anon_message','plain_text_input']]);
  assert.deepEqual(m.blocks.find(b=>b.block_id==='anon_channel').element.filter.include,['public','private']);
  assert.equal(m.blocks.find(b=>b.block_id==='anon_message').element.multiline,true);
  assert.equal(isAnonymousCommand('/chuck-anonymous'),true);assert.equal(isAnonymousCommand('/qbo-form'),false);
  assert.deepEqual(validateAnonymousSubmission({user:'',channel:'',text:'x'}),{anon_user:'Choose a person or a channel.'});
  assert.ok(validateAnonymousSubmission({user:'U0AAAAAAA1',channel:'C0AAAAAAA1',text:'x'}).anon_channel);
  assert.ok(validateAnonymousSubmission({user:'U0AAAAAAA1',channel:'',text:''}).anon_message);
  assert.deepEqual(parseAnonymousSubmission(submission(KARAN,{channel:'C0AAAAAAA1',text:'  hi  '})),{user:'',channel:'C0AAAAAAA1',text:'hi'});
});

test('command: only the two Super Admins get the modal; everyone else an ephemeral not-available',async()=>{
  let opened=0;const openModal=async()=>{opened++;return {view:{id:'V1'}}};
  const p=u=>new URLSearchParams({command:'/chuck-anonymous',user_id:u,trigger_id:'T1'});
  assert.deepEqual(await openAnonymousCommand(p(OTHER),envBase,{openModal}),{ok:false,error:'This command is not available.'});
  assert.equal(opened,0);
  assert.deepEqual(await openAnonymousCommand(p(KARAN),envBase,{openModal}),{ok:true});
  assert.deepEqual(await openAnonymousCommand(p(HUMAYUN),envBase,{openModal}),{ok:true});
  assert.deepEqual(await openAnonymousCommand(p(KARAN),{...envBase,CHUCK_SUPERADMIN_USER_IDS:''},{openModal}),{ok:false,error:'This command is not available.'});
  assert.equal(opened,2);
});

test('submit to a person: audited first, posted as CHUCK in their DM with only the text, outcome audited',async()=>{
  const {db,rows}=d1(),s=slack();
  const r=await handleAnonymousInteraction(submission(KARAN,{user:'U0TARGET01'}),{...envBase,CHUCK_DATA_DB:db},{fetcher:s.fetcher,uuid:()=>'abc',now:()=>new Date('2026-12-22T12:40:00Z')});
  assert.equal(r.responseBody.response_action,'update');
  const post=s.calls.find(c=>c.method==='chat.postMessage');
  assert.deepEqual(post.body,{channel:'D0DMKARAN1',text:'CHUCK anonymous test, please ignore'});
  assert.deepEqual(s.calls.map(c=>c.method),['users.info','conversations.open','chat.postMessage']);
  assert.ok(s.calls.every(c=>!JSON.stringify(c.body).includes(KARAN)));
  const [a,b]=rows();
  assert.equal(a.action,'chuck.anonymous_message.send');assert.equal(a.entity_type,'permission');assert.equal(a.entity_key,'slack:U0TARGET01');
  assert.equal(a.actor_member_id,KARAN);assert.equal(a.actor_user_id,1005);assert.equal(a.source_system,'CHUCK_ANONYMOUS');
  assert.equal(JSON.parse(a.context_json).message_text,'CHUCK anonymous test, please ignore');
  assert.equal(JSON.parse(a.after_json).message_text,undefined);assert.equal(JSON.parse(a.after_json).status,'ATTEMPT');
  assert.equal(b.action,'chuck.anonymous_message.delivered');assert.deepEqual([JSON.parse(b.after_json).channel,JSON.parse(b.after_json).ts],['D0DMKARAN1','1797.0001']);
  assert.equal(b.context_json,'{}');
});

test('submit to a channel posts there; Slack refusals show a clear modal error and are audited as failed',async()=>{
  const ok=d1(),s=slack();
  assert.equal((await handleAnonymousInteraction(submission(HUMAYUN,{channel:'C0CHANNEL1'}),{...envBase,CHUCK_DATA_DB:ok.db},{fetcher:s.fetcher})).responseBody.response_action,'update');
  assert.deepEqual(s.calls.find(c=>c.method==='chat.postMessage').body,{channel:'C0CHANNEL1',text:'CHUCK anonymous test, please ignore'});
  const f=d1(),refused=slack({'chat.postMessage':{ok:false,error:'not_in_channel'}});
  const r=await handleAnonymousInteraction(submission(KARAN,{channel:'C0CHANNEL2'}),{...envBase,CHUCK_DATA_DB:f.db},{fetcher:refused.fetcher});
  assert.equal(r.responseBody.response_action,'errors');assert.match(r.responseBody.errors.anon_channel,/not a member/);
  assert.deepEqual(f.rows().map(x=>x.action),['chuck.anonymous_message.send','chuck.anonymous_message.failed']);
});

test('archived channel, private channel without CHUCK, deactivated person: blocked before any post or audit',async()=>{
  for(const [form,resp,re] of [[{channel:'C0ARCHIVE1'},{'conversations.info':{ok:true,channel:{is_archived:true}}},/archived/],
    [{channel:'G0PRIVATE1'},{'conversations.info':{ok:true,channel:{is_private:true,is_member:false}}},/not a member/],
    [{user:'U0GONE0001'},{'users.info':{ok:true,user:{deleted:true}}},/deactivated/]]){
    const {db,rows}=d1(),s=slack(resp);
    const r=await handleAnonymousInteraction(submission(KARAN,form),{...envBase,CHUCK_DATA_DB:db},{fetcher:s.fetcher});
    assert.equal(r.responseBody.response_action,'errors');assert.match(Object.values(r.responseBody.errors)[0],re);
    assert.equal(s.calls.some(c=>['chat.postMessage','conversations.open'].includes(c.method)),false);assert.equal(rows().length,0);
  }
});

test('non-Super-Admin submit and a failed audit write both send nothing',async()=>{
  const {db,rows}=d1(),s=slack();
  const r=await handleAnonymousInteraction(submission(OTHER,{user:'U0TARGET01'}),{...envBase,CHUCK_DATA_DB:db},{fetcher:s.fetcher});
  assert.equal(r.responseBody.errors.anon_message,'This command is not available.');assert.equal(s.calls.length,0);
  const broken=d1();broken.sql.exec("UPDATE org_people SET active=0 WHERE member_id='"+KARAN+"'");
  const s2=slack();
  const r2=await handleAnonymousInteraction(submission(KARAN,{user:'U0TARGET01'}),{...envBase,CHUCK_DATA_DB:broken.db},{fetcher:s2.fetcher});
  assert.match(r2.responseBody.errors.anon_message,/audit record could not be written/);
  assert.equal(s2.calls.some(c=>c.method==='chat.postMessage'),false);assert.equal(broken.rows().length,0);
  assert.equal(rows().length,0);
});

test('the router accepts /chuck-anonymous and handles its modal before other interactions',()=>{
  const app=readFileSync(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(app,/!isAnonymousCommand\(command\)\) \{/);
  assert.match(app,/isAnonymousCommand\(command\)\s*\? await openAnonymousCommand\(params,env\)/);
  assert.ok(app.indexOf('handleAnonymousInteraction(payload, env)')<app.indexOf('handleCampaignHomeInteraction(payload,env)'));
});

test('shared admin history lists CHUCK_ANONYMOUS events only to Super Admins',async()=>{
  const {sql,db}=d1();
  sql.exec("CREATE TABLE mapping_audit_log(change_id TEXT,entity_type TEXT,entity_key TEXT,action TEXT,field_name TEXT,old_value TEXT,new_value TEXT,changed_by_member_id TEXT,changed_at TEXT);"+
    "CREATE VIEW v_admin_history_unified_v1 AS SELECT event_id,request_id,event_sequence,actor_user_id,actor_member_id,entity_type,entity_key,action,source_system,before_json,after_json,context_json,reason,recorded_at_utc,schema_version FROM admin_event_log_v1 "+
    "UNION ALL SELECT change_id,change_id,0,NULL,changed_by_member_id,entity_type,entity_key,action,'LEGACY_MAPPING',NULL,'{}','{}','Imported legacy mapping history (read-only)',changed_at,1 FROM mapping_audit_log;"+
    "INSERT INTO admin_event_log_v1 VALUES('p:0','p',0,1005,'"+KARAN+"','person','U0X','person.update','LYNX_ADMIN_CONTROL',NULL,'{}','{}','Validated person change','2026-12-22T10:00:00Z',1,1);");
  const s=slack();
  await handleAnonymousInteraction(submission(KARAN,{user:'U0TARGET01'}),{...envBase,CHUCK_DATA_DB:db},{fetcher:s.fetcher});
  assert.deepEqual(SUPER_ADMIN_ONLY_AUDIT_SOURCES,['CHUCK_ANONYMOUS']);
  const admin=createAdminHistoryRepository(db,{authorize:async()=>true});
  assert.deepEqual((await admin.list({principal:{id:OTHER}})).map(r=>r.source_system),['LYNX_ADMIN_CONTROL']);
  const gated=createAdminHistoryRepository(db,{authorize:async()=>true,isSuperAdmin:async p=>p.id===KARAN});
  assert.deepEqual((await gated.list({principal:{id:OTHER}})).map(r=>r.source_system),['LYNX_ADMIN_CONTROL']);
  assert.deepEqual((await gated.list({principal:{id:KARAN}})).map(r=>r.source_system).sort(),['CHUCK_ANONYMOUS','CHUCK_ANONYMOUS','LYNX_ADMIN_CONTROL']);
});
