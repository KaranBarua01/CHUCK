import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

async function createMappingD1(){
  const { DatabaseSync } = await import('node:sqlite');
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE org_people (
      member_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT,
      team TEXT NOT NULL,
      role TEXT NOT NULL,
      manager_member_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_by_member_id TEXT
    );
    CREATE TABLE account_team_mapping (
      account TEXT PRIMARY KEY NOT NULL,
      coe_member_id TEXT,
      sdr_member_id TEXT,
      apm_member_id TEXT,
      pm_member_id TEXT,
      updated_at TEXT,
      updated_by_member_id TEXT,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE sdr_reporting_mapping (
      sdr_member_id TEXT PRIMARY KEY NOT NULL,
      sdr_name TEXT NOT NULL,
      sdr_email TEXT NOT NULL,
      atl_member_id TEXT NOT NULL,
      atl_name TEXT NOT NULL,
      atl_email TEXT NOT NULL,
      tl_member_id TEXT NOT NULL,
      tl_name TEXT NOT NULL,
      tl_email TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT
    );
    CREATE TABLE mapping_audit_log (
      change_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      action TEXT NOT NULL,
      field_name TEXT,
      old_value TEXT,
      new_value TEXT,
      changed_by_member_id TEXT NOT NULL,
      changed_at TEXT NOT NULL
    );
    INSERT INTO org_people(member_id,name,email,team,role,manager_member_id,active) VALUES
      ('UTL','Aditya H','aditya@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL','Karan P','karan@insidejobsales.com','SDR','ATL','UTL',1),
      ('USDR1','Sunil Gupta','sunil@insidejobsales.com','SDR','SDR','UATL',1),
      ('UTL2','Pranil P','pranil@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL2','Faizan','faizan@insidejobsales.com','SDR','ATL','UTL2',1),
      ('USDR2','Arul','arul@insidejobsales.com','SDR','SDR','UATL2',1),
      ('UTL9','TL Nine','tl9@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL9','ATL Nine','atl9@insidejobsales.com','SDR','ATL','UTL9',1),
      ('UCOE1','COE One',NULL,'COE','COE',NULL,1),
      ('UCOE2','COE Two',NULL,'COE','COE',NULL,1),
      ('UCOE3','COE Three',NULL,'COE','COE',NULL,1),
      ('UPM1','PM One',NULL,'APM','PM',NULL,1),
      ('UAPM1','APM One',NULL,'APM','APM','UPM1',1),
      ('UPM2','PM Two',NULL,'APM','PM',NULL,1),
      ('UAPM2','APM Two',NULL,'APM','APM','UPM2',1),
      ('UAPM3','APM Three',NULL,'APM','APM',NULL,1);
    INSERT INTO sdr_reporting_mapping VALUES
      ('USDR1','Sunil Gupta','sunil@insidejobsales.com','UATL','Karan P','karan@insidejobsales.com','UTL','Aditya H','aditya@insidejobsales.com',1,NULL),
      ('USDR2','Arul','arul@insidejobsales.com','UATL2','Faizan','faizan@insidejobsales.com','UTL2','Pranil P','pranil@insidejobsales.com',1,NULL);
    INSERT INTO account_team_mapping VALUES
      ('Acro','UCOE1','USDR1','UAPM1','UPM1',NULL,NULL,1),
      ('Sri Maalathi','UCOE2','USDR2','UAPM2','UPM2',NULL,NULL,1),
      ('Inactive Client','UCOE3',NULL,'UAPM3',NULL,NULL,NULL,0);
  `);
  function wrap(stmt,params=[]){
    return {
      bind(...next){return wrap(stmt,next);},
      async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)}};},
      async all(){return {success:true,results:stmt.all(...params),meta:{}};},
      async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
      async raw(){return stmt.all(...params).map(row=>Object.values(row));}
    };
  }
  return {
    prepare(query){return wrap(sql.prepare(query));},
    async batch(statements){
      sql.exec('BEGIN');
      try{
        const out=[];
        for(const statement of statements) out.push(await statement.run());
        sql.exec('COMMIT');
        return out;
      }catch(error){
        sql.exec('ROLLBACK');
        throw error;
      }
    },
    _sql:sql
  };
}

await test('mapping repository lists only active accounts in canonical order',async()=>{
  const {listAccountMappings}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createMappingD1()};
  const rows=await listAccountMappings(env,{activeOnly:true});
  assert.deepEqual(rows.map(x=>x.account),['Acro','Sri Maalathi']);
});

await test('mapping repository derives ATL and TL from account SDR mapping',async()=>{
  const {resolveAccountTeamFromD1}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createMappingD1()};
  const team=await resolveAccountTeamFromD1(env,'Sri Maalathi');
  assert.equal(team.account,'Sri Maalathi');
  assert.equal(team.sdr_member_id,'USDR2');
  assert.equal(team.atl_member_id,'UATL2');
  assert.equal(team.tl_member_id,'UTL2');
  assert.equal(team.active,1);
});

await test('mapping health reports missing role counts without loading QFR',async()=>{
  const {getMappingHealth}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createMappingD1()};
  const health=await getMappingHealth(env);
  assert.equal(health.accounts.total,3);
  assert.equal(health.accounts.active,2);
  assert.equal(health.accounts.inactive,1);
  assert.equal(health.accounts.missing_sdr,1);
  assert.equal(health.accounts.missing_pm,1);
  assert.equal(health.sdrs.total,2);
  assert.equal(health.sdrs.missing_atl,0);
  assert.equal(health.sdrs.missing_tl,0);
});

await test('mapping repository fails closed when CHUCK_DATA_DB is absent',async()=>{
  const {listAccountMappings}=await import('../src/features/mapping-admin/store.js');
  await assert.rejects(()=>listAccountMappings({},{}),/CHUCK_DATA_DB D1 binding is not configured/);
});


await test('accounts list prefers CHUCK_DATA_DB active mappings without loading Truth',async()=>{
  const feature=(await import('../src/features/accountList.js')).default;
  const env={CHUCK_DATA_DB:await createMappingD1(),SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const context={
    env,text:'accounts list',rawText:'accounts list',channelId:'D1',channelType:'im',userId:'UADMIN',actorId:'UADMIN',
    __testPostSlackMessage:async(_token,_channel,text)=>{posts.push(String(text));return {ok:true,ts:'1.1'};}
  };
  await feature.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0],/Active InsideJob Accounts — 2/);
  assert.match(posts[0],/1\. Acro/);
  assert.match(posts[0],/2\. Sri Maalathi/);
  assert.doesNotMatch(posts[0],/Inactive Client/);
});


await test('accounts list treats a successful zero-active D1 result as authoritative instead of falling back to QFR',async()=>{
  const feature=(await import('../src/features/accountList.js')).default;
  const db=await createMappingD1();
  db._sql.exec('UPDATE account_team_mapping SET active=0');
  const env={CHUCK_DATA_DB:db,__CHUCK_TEST_TRUTH_SNAPSHOT:{accounts:['Fallback Should Not Appear']},SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const context={env,text:'accounts list',rawText:'accounts list',channelId:'D0',channelType:'im',userId:'U1',actorId:'U1',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'1.15'};}};
  await feature.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0],/no active.*mapped|0 active/i);
  assert.doesNotMatch(posts[0],/Fallback Should Not Appear/);
});

await test('account team prefers D1 join and renders all mapped roles plus status',async()=>{
  const feature=(await import('../src/features/accountTeam.js')).default;
  const env={CHUCK_DATA_DB:await createMappingD1(),SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const context={
    env,text:'account team for Sri Maalathi',rawText:'account team for Sri Maalathi',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',
    __testPostSlackMessage:async(_token,_channel,text)=>{posts.push(String(text));return {ok:true,ts:'1.2'};}
  };
  await feature.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0],/Account team — Sri Maalathi/);
  for(const id of ['UCOE2','USDR2','UATL2','UTL2','UAPM2','UPM2']) assert.match(posts[0],new RegExp(`<@${id}>`));
  assert.match(posts[0],/Status: Active/);
});

await test('accounts list keeps p0.4.3 Truth fallback when mapping D1 read fails',async()=>{
  const feature=(await import('../src/features/accountList.js')).default;
  const env={
    CHUCK_DATA_DB:{prepare(){throw new Error('D1 unavailable');}},
    __CHUCK_TEST_TRUTH_SNAPSHOT:{accounts:['Fallback B','Fallback A']},
    SLACK_BOT_TOKEN:'xoxb-test'
  };
  const posts=[];
  const context={env,text:'accounts list',rawText:'accounts list',channelId:'D2',channelType:'im',userId:'U1',actorId:'U1',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'2.1'};}};
  await feature.run(context);
  assert.match(posts[0],/Fallback A/);
  assert.match(posts[0],/Fallback B/);
});


function createRuntimeEnv(){
  const store=new Map();
  const namespace={
    getByName(name){
      return {async fetch(url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        const path=new URL(url).pathname;
        if(path!=='/infra/value') return Response.json({error:'unsupported'},{status:405});
        if(method==='GET'){
          if(!store.has(name)) return Response.json({error:'missing'},{status:404});
          return Response.json({value:store.get(name)});
        }
        if(method==='PUT'){
          const body=JSON.parse(String(init.body||'{}'));
          store.set(name,body.value);
          return Response.json({ok:true});
        }
        if(method==='DELETE'){
          store.delete(name);
          return Response.json({ok:true});
        }
        return Response.json({error:'unsupported'},{status:405});
      }};
    }
  };
  return {CONVERSATION_STATE:namespace,__runtimeStore:store};
}

await test('mapping admin parser recognizes approved account commands and numeric selection',async()=>{
  const {parseMappingAdminCommand,parseSelectedNumber,extractMentionMemberId}=await import('../src/features/mapping-admin/commands.js');
  assert.equal(parseMappingAdminCommand('update account owner').kind,'account-update-start');
  assert.equal(parseMappingAdminCommand('update account mapping').kind,'account-update-start');
  assert.equal(parseMappingAdminCommand('mapping health').kind,'health');
  assert.equal(parseSelectedNumber('31',51),30);
  assert.equal(parseSelectedNumber('0',51),-1);
  assert.equal(extractMentionMemberId('change APM to <@U123ABC>'),'U123ABC');
});

await test('mapping admin state persists numbered account selection for ten-minute workflow',async()=>{
  const {setMappingAdminState,getMappingAdminState,clearMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env=createRuntimeEnv();
  await setMappingAdminState(env,'UADMIN',{mode:'account-select',options:['Acro','Sri Maalathi']});
  assert.deepEqual((await getMappingAdminState(env,'UADMIN')).options,['Acro','Sri Maalathi']);
  await clearMappingAdminState(env,'UADMIN');
  assert.equal(await getMappingAdminState(env,'UADMIN'),null);
});

await test('update account mapping gives numbered list and numeric reply selects exact account',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const base={env,channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:String(posts.length)};}};
  await feature.run({...base,text:'update account mapping',rawText:'update account mapping'});
  assert.match(posts.at(-1).text,/1\. Acro/);
  assert.match(posts.at(-1).text,/Sri Maalathi/);
  await feature.run({...base,text:'3',rawText:'3'});
  assert.match(posts.at(-1).text,/Sri Maalathi/);
  assert.match(posts.at(-1).text,/<@UCOE2>/);
  assert.match(posts.at(-1).text,/<@UAPM2>/);
});

await test('selected account change uses canonical compound owner mutation and performs zero D1 writes before auth',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  await setMappingAdminState(env,'UADMIN',{mode:'account-selected',account:'Sri Maalathi'},'DADMIN:root:UADMIN');
  const before=await env.CHUCK_DATA_DB.prepare('SELECT apm_member_id FROM account_team_mapping WHERE account=?').bind('Sri Maalathi').first();
  const posts=[];
  const context={env,text:'change APM to <@UAPM1>',rawText:'change APM to <@UAPM1>',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'3.1'};}};
  await feature.run(context);
  const after=await env.CHUCK_DATA_DB.prepare('SELECT apm_member_id FROM account_team_mapping WHERE account=?').bind('Sri Maalathi').first();
  assert.equal(after.apm_member_id,before.apm_member_id,'proposal must not write D1');
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(button,'Authenticate & Apply button missing');
  const pending=await getPendingMappingMutation(env,button.value,'UADMIN');
  assert.equal(pending.mutation.entity_type,'account');
  assert.equal(pending.mutation.entity_key,'Sri Maalathi');
  assert.equal(pending.mutation.action,'owners-update');
  assert.equal(pending.mutation.before.apm_member_id,'UAPM2');
  assert.equal(pending.mutation.before.pm_member_id,'UPM2');
  assert.equal(pending.mutation.after.apm_member_id,'UAPM1');
  assert.equal(pending.mutation.after.pm_member_id,'UPM1');
});



await test('account SDR change fails closed when the selected member has no SDR reporting mapping',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  await setMappingAdminState(env,'UADMIN',{mode:'account-selected',account:'Sri Maalathi'},'DADMIN:root:UADMIN');
  const posts=[];
  const context={env,text:'change SDR to <@UNOTREGISTERED>',rawText:'change SDR to <@UNOTREGISTERED>',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'3.2'};}};
  await feature.run(context);
  assert.match(posts.at(-1).text,/org_people|active SDR|role SDR/i);
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.equal(button,undefined,'unregistered SDR must not reach authentication/write proposal');
});

await test('Slack user profile resolver returns member id name and email from users.info',async()=>{
  const {getSlackUserProfile}=await import('../src/integrations/slack/client.js');
  const original=globalThis.fetch;
  let request=null;
  globalThis.fetch=async(url,init={})=>{
    request={url:String(url),init};
    return Response.json({ok:true,user:{id:'UATL9',name:'karanp',real_name:'Karan P',profile:{display_name:'Karan',real_name:'Karan P',email:'karan.p@insidejobsales.com'}}});
  };
  try{
    const out=await getSlackUserProfile('xoxb-test','UATL9');
    assert.deepEqual(out,{memberId:'UATL9',name:'Karan P',email:'karan.p@insidejobsales.com'});
    assert.match(request.url,/users\.info/);
  }finally{globalThis.fetch=original;}
});

await test('mapping auth button opens Slack modal synchronously with opaque pending id only',async()=>{
  const {createPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {handleMappingAdminImmediateInteraction}=await import('../src/features/mapping-admin/interactions.js');
  const env={...createRuntimeEnv(),CHUCK_ADMIN_USER_IDS:'UADMIN',CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'xoxb-test'};
  const pending=await createPendingMappingMutation(env,'UADMIN',{change_id:'C1',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UOLD',new_value:'UNEW'},{channelId:'DADMIN'});
  let opened=null;
  const result=await handleMappingAdminImmediateInteraction({
    type:'block_actions',trigger_id:'1337.abc',user:{id:'UADMIN'},channel:{id:'DADMIN'},actions:[{action_id:'mapping_admin_auth_apply',value:pending.id}]
  },env,{openSlackModal:async(_token,triggerId,view)=>{opened={triggerId,view};return {ok:true};}});
  assert.equal(result.handled,true);
  assert.equal(opened.triggerId,'1337.abc');
  assert.equal(opened.view.callback_id,'mapping_admin_auth_modal');
  assert.match(opened.view.private_metadata,new RegExp(pending.id));
  assert.doesNotMatch(opened.view.private_metadata,/secret|UOLD|UNEW/);
  const input=opened.view.blocks.find(b=>b.block_id==='mapping_admin_password');
  assert.equal(input.element.action_id,'admin_password');
});

await test('wrong mapping admin modal password returns inline error and queues zero writes',async()=>{
  const {createPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {handleMappingAdminImmediateInteraction}=await import('../src/features/mapping-admin/interactions.js');
  const env={...createRuntimeEnv(),CHUCK_ADMIN_USER_IDS:'UADMIN',CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'xoxb-test'};
  const pending=await createPendingMappingMutation(env,'UADMIN',{change_id:'C2',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UOLD',new_value:'UNEW'},{channelId:'DADMIN'});
  const queued=[];
  const out=await handleMappingAdminImmediateInteraction({
    type:'view_submission',user:{id:'UADMIN'},view:{callback_id:'mapping_admin_auth_modal',private_metadata:JSON.stringify({pendingId:pending.id}),state:{values:{mapping_admin_password:{admin_password:{value:'wrong'}}}}}
  },env,{enqueueMappingAdminWrite:async(_env,job)=>{queued.push(job);}});
  assert.equal(out.handled,true);
  assert.equal(out.responseBody.response_action,'errors');
  assert.match(out.responseBody.errors.mapping_admin_password,/incorrect/i);
  assert.equal(queued.length,0);
});


await test('correct password fails closed and retains pending mutation when mapping write queue is unavailable',async()=>{
  const {createPendingMappingMutation,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {handleMappingAdminImmediateInteraction}=await import('../src/features/mapping-admin/interactions.js');
  const env={...createRuntimeEnv(),CHUCK_ADMIN_USER_IDS:'UADMIN',CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'xoxb-test'};
  const pending=await createPendingMappingMutation(env,'UADMIN',{change_id:'C2B',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UOLD',new_value:'UNEW'},{channelId:'DADMIN'});
  const out=await handleMappingAdminImmediateInteraction({
    type:'view_submission',user:{id:'UADMIN'},view:{callback_id:'mapping_admin_auth_modal',private_metadata:JSON.stringify({pendingId:pending.id}),state:{values:{mapping_admin_password:{admin_password:{value:'secret'}}}}}
  },env,{enqueueMappingAdminWrite:async()=>({queued:false,reason:'binding-missing'})});
  assert.equal(out.handled,true);
  assert.equal(out.responseBody.response_action,'errors');
  assert.match(out.responseBody.errors.mapping_admin_password,/queue|temporarily unavailable|not configured/i);
  assert.ok(await getPendingMappingMutation(env,pending.id,'UADMIN'),'pending mutation must remain retryable');
});

await test('correct mapping admin modal password queues one sanitized mutation and retains pending auth until D1 success',async()=>{
  const {createPendingMappingMutation,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {handleMappingAdminImmediateInteraction}=await import('../src/features/mapping-admin/interactions.js');
  const env={...createRuntimeEnv(),CHUCK_ADMIN_USER_IDS:'UADMIN',CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'xoxb-test'};
  const pending=await createPendingMappingMutation(env,'UADMIN',{change_id:'C3',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UOLD',new_value:'UNEW'},{channelId:'DADMIN'});
  const queued=[];
  const out=await handleMappingAdminImmediateInteraction({
    type:'view_submission',user:{id:'UADMIN'},view:{callback_id:'mapping_admin_auth_modal',private_metadata:JSON.stringify({pendingId:pending.id}),state:{values:{mapping_admin_password:{admin_password:{value:'secret'}}}}}
  },env,{enqueueMappingAdminWrite:async(_env,job)=>{queued.push(structuredClone(job));return {queued:true};}});
  assert.equal(out.handled,true);
  assert.equal(out.responseBody.response_action,'clear');
  assert.equal(queued.length,1);
  assert.equal(queued[0].mutation.change_id,'C3');
  assert.equal(queued[0].channelId,'DADMIN');
  assert.equal(queued[0].userId,'UADMIN');
  assert.doesNotMatch(JSON.stringify(queued),/secret/);
  assert.ok(await getPendingMappingMutation(env,pending.id,'UADMIN'),'pending mutation remains until queued D1 write succeeds');
});


await test('mapping admin queue enqueue emits one sanitized MAPPING_ADMIN_WRITE stage',async()=>{
  const {enqueueMappingAdminWrite}=await import('../src/infrastructure/requestPipeline.js');
  const sent=[];
  const env={CHUCK_REQUEST_PIPELINE:{async send(body){sent.push(structuredClone(body));}}};
  const out=await enqueueMappingAdminWrite(env,{requestId:'mapping:C4',channelId:'DADMIN',userId:'UADMIN',mutation:{change_id:'C4',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UAPM1',new_value:'UAPM9'}});
  assert.equal(out.queued,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'MAPPING_ADMIN_WRITE');
  assert.equal(sent[0].job.mutation.change_id,'C4');
  assert.doesNotMatch(JSON.stringify(sent),/password|secret/i);
});

await test('queued mapping mutation updates D1 and inserts one idempotent audit row',async()=>{
  const {applyMappingAdminWriteJob}=await import('../src/features/mapping-admin/queue.js');
  const db=await createMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[]; const audits=[];
  const job={requestId:'mapping:C5',channelId:'DADMIN',userId:'UADMIN',mutation:{change_id:'C5',entity_type:'account',entity_key:'Acro',action:'update',field_name:'apm_member_id',old_value:'UAPM1',new_value:'UAPM9'}};
  const hooks={postSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true};},writeAuditLog:async(_env,entry)=>{audits.push(structuredClone(entry));}};
  await applyMappingAdminWriteJob(job,env,hooks);
  await applyMappingAdminWriteJob(job,env,hooks);
  const row=await db.prepare('SELECT apm_member_id,updated_by_member_id,updated_at FROM account_team_mapping WHERE account=?').bind('Acro').first();
  assert.equal(row.apm_member_id,'UAPM9');
  assert.equal(row.updated_by_member_id,'UADMIN');
  assert.ok(row.updated_at);
  const count=await db.prepare('SELECT COUNT(*) AS n FROM mapping_audit_log WHERE change_id=?').bind('C5').first('n');
  assert.equal(Number(count),1);
  assert.equal(posts.length,2,'queue retry may re-post in direct unit call; D1 mutation itself must remain idempotent');
  assert.equal(audits.length,2);
  assert.doesNotMatch(JSON.stringify(audits),/password|secret/i);
});


await test('SDR mapping update is idempotent across queue retries',async()=>{
  const {applyMappingMutation}=await import('../src/features/mapping-admin/store.js');
  const db=await createMappingD1();
  const env={CHUCK_DATA_DB:db};
  const mutation={change_id:'C5S',entity_type:'sdr',entity_key:'USDR1',action:'update',field_name:'atl_mapping',patch:{atl_member_id:'UATL9',atl_name:'New ATL',atl_email:'new.atl@insidejobsales.com'},requested_by_member_id:'UADMIN'};
  const first=await applyMappingMutation(env,mutation,{changedByMemberId:'UADMIN'});
  const second=await applyMappingMutation(env,mutation,{changedByMemberId:'UADMIN'});
  assert.equal(first.status,'updated');
  assert.equal(second.status,'idempotent');
  const count=await db.prepare('SELECT COUNT(*) AS n FROM mapping_audit_log WHERE change_id=?').bind('C5S').first('n');
  assert.equal(Number(count),1);
});

await test('request pipeline routes MAPPING_ADMIN_WRITE without entering business PLAN ANALYZE PRESENT',async()=>{
  const {handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const seen=[];
  const out=await handleRequestPipelineMessage({schema:'chuck-request-pipeline-v1',type:'MAPPING_ADMIN_WRITE',requestId:'mapping:C6',job:{mutation:{change_id:'C6'}}},{},null,{applyMappingAdminWriteJob:async(job)=>{seen.push(job);return {status:'updated'};},runJarvisPipelineStage:async()=>{throw new Error('business pipeline must not run');}});
  assert.equal(out.status,'updated');
  assert.equal(seen.length,1);
});


await test('selected SDR ATL change proposes authoritative org_people manager mutation',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  await setMappingAdminState(env,'UADMIN',{mode:'sdr-selected',sdr_member_id:'USDR1'},'DADMIN:root:UADMIN');
  const posts=[];
  const context={
    env,text:'change ATL to <@UATL9>',rawText:'change ATL to <@UATL9>',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',
    __testGetSlackUserProfile:async(_token,id)=>({memberId:id,name:'New ATL',email:'new.atl@insidejobsales.com'}),
    __testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'6.1'};}
  };
  await feature.run(context);
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(button);
  const pending=await getPendingMappingMutation(env,button.value,'UADMIN');
  assert.equal(pending.mutation.entity_type,'person');
  assert.equal(pending.mutation.entity_key,'USDR1');
  assert.equal(pending.mutation.action,'manager-change');
  assert.equal(pending.mutation.after.manager_member_id,'UATL9');
});

await test('add SDR workflow resolves authoritative ATL and derives TL before one authenticated insert',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  const profiles={USDR9:{memberId:'USDR9',name:'New SDR',email:'new.sdr@insidejobsales.com'}};
  const posts=[];
  const base={env,channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testGetSlackUserProfile:async(_t,id)=>profiles[id]||{memberId:id,name:id,email:''},__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:String(posts.length)};}};
  await feature.run({...base,text:'add SDR <@USDR9>',rawText:'add SDR <@USDR9>'});
  assert.match(posts.at(-1).text,/New SDR/);
  assert.match(posts.at(-1).text,/ATL/i);
  await feature.run({...base,text:'<@UATL9>',rawText:'<@UATL9>'});
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(button,'authoritative ATL selection must reach authentication without a second TL prompt');
  const pending=await getPendingMappingMutation(env,button.value,'UADMIN');
  assert.equal(pending.mutation.entity_type,'person');
  assert.equal(pending.mutation.action,'add');
  assert.equal(pending.mutation.after.member_id,'USDR9');
  assert.equal(pending.mutation.after.email,'new.sdr@insidejobsales.com');
  assert.equal(pending.mutation.after.role,'SDR');
  assert.equal(pending.mutation.after.manager_member_id,'UATL9');
});

await test('add SDR pauses safely for explicit email when Slack profile email is unavailable',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const context={env,text:'add SDR <@USDRX>',rawText:'add SDR <@USDRX>',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testGetSlackUserProfile:async(_t,id)=>({memberId:id,name:'No Email',email:''}),__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'6.2'};}};
  await feature.run(context);
  assert.match(posts.at(-1).text,/Slack.*email|work email|email address/i);
  const state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state?.mode,'sdr-add-email');
  assert.equal(state?.draft?.member_id,'USDRX');
  const buttons=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[])||[];
  assert.equal(buttons.length,0);
});

await test('explicit account deactivate proposes authenticated active=0 update',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'xoxb-test'};
  const posts=[];
  const context={env,text:'deactivate account Sri Maalathi',rawText:'deactivate account Sri Maalathi',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'6.3'};}};
  await feature.run(context);
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(button);
  const pending=await getPendingMappingMutation(env,button.value,'UADMIN');
  assert.equal(pending.mutation.field_name,'active');
  assert.equal(pending.mutation.new_value,'0');
});

await test('root status and help expose CHUCK_DATA_DB mapping admin without password syntax',async()=>{
  const {handleRequest}=await import('../src/app.js');
  const {buildCategoryHelp,resolveCategory}=await import('../src/features/help.js');
  const env={CHUCK_DATA_DB:{},SLACK_BOT_TOKEN:'xoxb-test'};
  const response=await handleRequest(new Request('https://example.test/'),env,{waitUntil(){}});
  const body=await response.json();
  assert.equal(body.intelligence.mappingDatabase.binding,'CHUCK_DATA_DB');
  assert.equal(body.intelligence.mappingDatabase.configured,true);
  const help=buildCategoryHelp(resolveCategory('admin'));
  assert.match(help,/admin mapping help/i);
  assert.match(help,/update account mapping/i);
  assert.doesNotMatch(help,/password\s+<password>/i);
});


await test('release metadata pins p0.5 and preserves inherited queue contracts',async()=>{
  const fs=(await import('node:fs')).default;
  const {CHUCK_VERSION,CHUCK_PHASE}=await import('../src/config.js');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  const wrangler=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  const migration=fs.readFileSync(new URL('../migrations/3.9.97-ph1p0.5-mapping-audit.sql',import.meta.url),'utf8');
  assert.ok(['3.9.97-ph1p0.5','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.5','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.5','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.ok(['3.9.97-ph1p0.5','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.packages[''].version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.equal(pkg.scripts['test:3.9.97-ph1p0.5'],'npm run test:3.9.97-ph1p0.4.3 && node tests/release-3.9.97-ph1p0.5.mjs');
  assert.match(String(CHUCK_PHASE.acceptance),/CHUCK_DATA_DB/i);
  assert.match(String(CHUCK_PHASE.acceptance),/mapping/i);
  assert.match(migration,/CREATE TABLE IF NOT EXISTS mapping_audit_log/i);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
  assert.match(wrangler,/"queue"\s*:\s*"chuck-request-pipeline"/);
  assert.doesNotMatch(wrangler,/cpu_ms/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.5 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
