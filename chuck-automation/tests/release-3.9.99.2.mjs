import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

async function createD1(){
  const {DatabaseSync}=await import('node:sqlite');
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE org_people (
      member_id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT,team TEXT NOT NULL,role TEXT NOT NULL,
      manager_member_id TEXT,active INTEGER NOT NULL DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,updated_by_member_id TEXT
    );
    CREATE TABLE account_team_mapping (
      account TEXT PRIMARY KEY NOT NULL,coe_member_id TEXT,sdr_member_id TEXT,apm_member_id TEXT,pm_member_id TEXT,
      updated_at TEXT,updated_by_member_id TEXT,active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE sdr_reporting_mapping (
      sdr_member_id TEXT PRIMARY KEY NOT NULL,sdr_name TEXT,sdr_email TEXT,atl_member_id TEXT,atl_name TEXT,
      atl_email TEXT,tl_member_id TEXT,tl_name TEXT,tl_email TEXT,active INTEGER NOT NULL DEFAULT 1,updated_at TEXT
    );
    CREATE TABLE mapping_audit_log (
      change_id TEXT PRIMARY KEY,entity_type TEXT NOT NULL,entity_key TEXT NOT NULL,action TEXT NOT NULL,
      field_name TEXT,old_value TEXT,new_value TEXT,changed_by_member_id TEXT NOT NULL,changed_at TEXT NOT NULL
    );
    INSERT INTO org_people(member_id,name,email,team,role,manager_member_id,active) VALUES
      ('UCOE','COE One',NULL,'COE','COE',NULL,1),
      ('UCOE2','COE Two',NULL,'COE','COE',NULL,1),
      ('USDR','SDR One','sdr@insidejobsales.com','SDR','SDR',NULL,1),
      ('UAPM','APM One',NULL,'APM','APM','UPM',1),
      ('UPM','PM One',NULL,'APM','PM',NULL,1);
    INSERT INTO account_team_mapping VALUES
      ('Swiss / Swiss Technologies','UCOE','USDR','UAPM','UPM',NULL,NULL,1);
  `);
  function wrap(stmt,params=[]){return{
    bind(...next){return wrap(stmt,next);},
    async run(){const out=stmt.run(...params);return{success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)}};},
    async all(){return{success:true,results:stmt.all(...params),meta:{}};},
    async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
    async raw(){return stmt.all(...params).map(row=>Object.values(row));}
  };}
  return {prepare(q){return wrap(sql.prepare(q));},async batch(stmts){const out=[];for(const s of stmts)out.push(await s.run());return out;},_sql:sql};
}

function runtimeEnv(db){
  const store=new Map();
  return {
    CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x',
    CONVERSATION_STATE:{getByName(name){return{async fetch(url,init={}){
      const method=String(init.method||'GET').toUpperCase();const path=new URL(url).pathname;
      if(path!=='/infra/value') return Response.json({error:'unsupported'},{status:405});
      if(method==='GET') return store.has(name)?Response.json({value:store.get(name)}):Response.json({error:'missing'},{status:404});
      if(method==='PUT'){store.set(name,JSON.parse(String(init.body||'{}')).value);return Response.json({ok:true});}
      if(method==='DELETE'){store.delete(name);return Response.json({ok:true});}
      return Response.json({error:'unsupported'},{status:405});
    }};}},__runtimeStore:store
  };
}

function ctx(env,text,posts=[]){
  return {env,text,rawText:text,lowerText:text.toLowerCase(),channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',conversationKey:'DADMIN:root:UADMIN',
    __testGetSlackUserProfile:async(_token,id)=>({memberId:id,name:`Member ${id}`,email:''}),
    __testPostSlackMessage:async(_token,_channel,message,options={})=>{posts.push({text:String(message),options});return{ok:true,ts:String(posts.length)};}};
}

await test('natural account-owner commands parse into Mapping Admin instead of analytics',async()=>{
  const {parseMappingAdminCommand}=await import('../src/features/admin/mapping/commands.js');
  assert.deepEqual(parseMappingAdminCommand('Change Account owner of Swiss'),{kind:'account-owners-start',account:'Swiss'});
  assert.deepEqual(parseMappingAdminCommand('Change owner of Swiss'),{kind:'account-owners-start',account:'Swiss'});
  assert.deepEqual(parseMappingAdminCommand('Change COE of Swiss Technologies'),{kind:'account-owner-role-start',account:'Swiss Technologies',role:'COE'});
  assert.deepEqual(parseMappingAdminCommand('Change Swiss Technologies COE'),{kind:'account-owner-role-start',account:'Swiss Technologies',role:'COE'});
  assert.deepEqual(parseMappingAdminCommand('Assign COE for Swiss Technologies'),{kind:'account-owner-role-start',account:'Swiss Technologies',role:'COE'});
});

await test('admin mutation gate reserves mapping writes from Jarvis',async()=>{
  const {isAdminMutationIntent}=await import('../src/conversation/routing/adminMutationGate.js');
  const jarvis=(await import('../src/features/shared/jarvis.js')).default;
  for(const text of ['Change Account owner of Swiss','Change COE of Swiss Technologies','Assign APM for Acro','promote <@U1> to ATL']){
    assert.equal(isAdminMutationIntent(text),true,text);
    assert.equal(await jarvis.match({text,env:{}}),false,`Jarvis must not claim: ${text}`);
  }
  assert.equal(isAdminMutationIntent('show rate this month'),false);
  assert.equal(isAdminMutationIntent('change in QBOs by COE this month'),false);
});

await test('natural owner command resolves a unique account alias and starts canonical owner edit',async()=>{
  const feature=(await import('../src/features/admin/mappingAdmin.js')).default;
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env=runtimeEnv(await createD1()); const posts=[];
  await feature.run(ctx(env,'Change Account owner of Swiss',posts));
  const state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state?.mode,'account-owners-edit');
  assert.equal(state?.account,'Swiss / Swiss Technologies');
  assert.match(posts.at(-1).text,/Swiss \/ Swiss Technologies owners/i);
});

await test('natural role-specific owner command asks for mention then produces authenticated mutation',async()=>{
  const feature=(await import('../src/features/admin/mappingAdmin.js')).default;
  const {getMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env=runtimeEnv(await createD1()); const posts=[];
  await feature.run(ctx(env,'Change COE of Swiss Technologies',posts));
  let state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state?.mode,'account-owner-role-select');
  assert.equal(state?.account,'Swiss / Swiss Technologies');
  assert.equal(state?.role,'COE');
  assert.match(posts.at(-1).text,/send the new COE as a Slack mention/i);
  await feature.run(ctx(env,'<@UCOE2>',posts));
  state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state,null);
  const button=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(button,'Authenticate & Apply button should be present');
  const pending=await getPendingMappingMutation(env,button.value,'UADMIN');
  assert.equal(pending.mutation.entity_key,'Swiss / Swiss Technologies');
  assert.equal(pending.mutation.action,'owners-update');
  assert.equal(pending.mutation.before.coe_member_id,'UCOE');
  assert.equal(pending.mutation.after.coe_member_id,'UCOE2');
});

await test('full router sends natural account mutation to Mapping Admin before Jarvis',async()=>{
  const {routeIntent}=await import('../src/conversation/routing/intentRouter.js');
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env=runtimeEnv(await createD1()); const posts=[];
  const context=ctx(env,'Change COE of Swiss Technologies',posts);
  const handled=await routeIntent(context);
  assert.equal(handled,true);
  assert.equal(context.selectedRoute,'mapping-admin');
  const state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state?.mode,'account-owner-role-select');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.99.2 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
