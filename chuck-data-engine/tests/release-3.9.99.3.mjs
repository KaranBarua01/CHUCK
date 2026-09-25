import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

function runtimeEnv(){
  const store=new Map();
  return {
    CHUCK_ADMIN_USER_IDS:'UADMIN',CHUCK_ADMIN_PASSWORD:'secret',SLACK_BOT_TOKEN:'x',
    CONVERSATION_STATE:{getByName(name){return{async fetch(url,init={}){
      const method=String(init.method||'GET').toUpperCase(); const path=new URL(url).pathname;
      if(path!=='/infra/value') return Response.json({error:'unsupported'},{status:405});
      if(method==='GET') return store.has(name)?Response.json({value:store.get(name)}):Response.json({error:'missing'},{status:404});
      if(method==='PUT'){store.set(name,JSON.parse(String(init.body||'{}')).value);return Response.json({ok:true});}
      if(method==='DELETE'){store.delete(name);return Response.json({ok:true});}
      return Response.json({error:'unsupported'},{status:405});
    }};}},
    __runtimeStore:store
  };
}


async function createOrgD1(){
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
      ('UTL','TL One',NULL,'SDR','TL',NULL,1),
      ('U0B0T2WAKDF','Karan Phukan',NULL,'SDR','ATL','UTL',1),
      ('UCOE','COE One',NULL,'COE','COE',NULL,1),
      ('UCOE2','COE Two',NULL,'COE','COE',NULL,1),
      ('USDR','SDR Existing','existing@insidejobsales.com','SDR','SDR','U0B0T2WAKDF',1),
      ('UPM','PM One',NULL,'APM','PM',NULL,1),
      ('UAPM','APM One',NULL,'APM','APM','UPM',1);
    INSERT INTO account_team_mapping VALUES ('Swiss / Swiss Technologies','UCOE','USDR','UAPM','UPM',NULL,NULL,1);
  `);
  function wrap(stmt,params=[]){return{
    bind(...next){return wrap(stmt,next);},
    async run(){const out=stmt.run(...params);return{success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)}};},
    async all(){return{success:true,results:stmt.all(...params),meta:{}};},
    async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
    async raw(){return stmt.all(...params).map(row=>Object.values(row));}
  };}
  return {prepare(q){return wrap(sql.prepare(q));},async batch(stmts){const out=[];for(const stmt of stmts)out.push(await stmt.run());return out;},_sql:sql};
}

function personAddMutation(){
  return {
    change_id:'C-ADD-SOHOM',entity_type:'person',entity_key:'U0BU5B1U0RY',action:'add',
    before:{},
    after:{member_id:'U0BU5B1U0RY',name:'Sohom Golder',email:'sohom.g@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'U0B0T2WAKDF',active:1},
    requested_by_member_id:'UADMIN'
  };
}

await test('mapping admin queue preserves complete before and after snapshots',async()=>{
  const {enqueueMappingAdminWrite}=await import('../src/infrastructure/requestPipeline.js');
  const sent=[];
  const env={CHUCK_REQUEST_PIPELINE:{async send(body){sent.push(structuredClone(body));}}};
  await enqueueMappingAdminWrite(env,{requestId:'mapping:C-ADD-SOHOM',pendingId:'P1',channelId:'DADMIN',userId:'UADMIN',mutation:personAddMutation()});
  assert.equal(sent.length,1);
  assert.deepEqual(sent[0].job.mutation.before,{});
  assert.equal(sent[0].job.mutation.after.name,'Sohom Golder');
  assert.equal(sent[0].job.mutation.after.email,'sohom.g@insidejobsales.com');
  assert.equal(sent[0].job.mutation.after.manager_member_id,'U0B0T2WAKDF');
  assert.equal(sent[0].job.pendingId,'P1');
});

await test('invalid person add is rejected before queue send',async()=>{
  const {enqueueMappingAdminWrite}=await import('../src/infrastructure/requestPipeline.js');
  const sent=[];
  const env={CHUCK_REQUEST_PIPELINE:{async send(body){sent.push(body);}}};
  const bad=personAddMutation(); delete bad.after.name;
  await assert.rejects(()=>enqueueMappingAdminWrite(env,{channelId:'DADMIN',userId:'UADMIN',mutation:bad}),/name|required/i);
  assert.equal(sent.length,0);
});

await test('authenticated pending mutation remains until queued D1 write succeeds',async()=>{
  const {createPendingMappingMutation,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {handleMappingAdminImmediateInteraction}=await import('../src/features/mapping-admin/interactions.js');
  const env=runtimeEnv();
  const pending=await createPendingMappingMutation(env,'UADMIN',personAddMutation(),{channelId:'DADMIN'});
  const queued=[];
  const out=await handleMappingAdminImmediateInteraction({
    type:'view_submission',user:{id:'UADMIN'},view:{callback_id:'mapping_admin_auth_modal',private_metadata:JSON.stringify({pendingId:pending.id}),state:{values:{mapping_admin_password:{admin_password:{value:'secret'}}}}}
  },env,{enqueueMappingAdminWrite:async(_env,job)=>{queued.push(structuredClone(job));return{queued:true};}});
  assert.equal(out.responseBody.response_action,'clear');
  assert.equal(queued[0].pendingId,pending.id);
  assert.ok(await getPendingMappingMutation(env,pending.id,'UADMIN'),'pending mutation must survive enqueue until D1 success');
});

await test('successful Mapping Admin write consumes pending mutation only after D1 handler succeeds',async()=>{
  const {createPendingMappingMutation,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {applyMappingAdminWriteJob}=await import('../src/features/mapping-admin/queue.js');
  const env=runtimeEnv();
  const pending=await createPendingMappingMutation(env,'UADMIN',personAddMutation(),{channelId:'DADMIN'});
  const posts=[];
  const result=await applyMappingAdminWriteJob({pendingId:pending.id,channelId:'DADMIN',userId:'UADMIN',mutation:personAddMutation()},env,{
    applyMappingMutation:async()=>({status:'inserted',entity_type:'person',entity_key:'U0BU5B1U0RY',action:'add',change_id:'C-ADD-SOHOM'}),
    writeAuditLog:async()=>true,
    postSlackMessage:async(_token,_channel,text)=>{posts.push(text);return{ok:true};}
  });
  assert.equal(result.status,'inserted');
  assert.equal(await getPendingMappingMutation(env,pending.id,'UADMIN'),null);
  assert.match(posts.join('\n'),/was added/i);
});

await test('permanent Mapping Admin validation error is acknowledged without retry',async()=>{
  const {handleRequestPipelineQueue}=await import('../src/infrastructure/requestPipeline.js');
  let acked=0,retried=0; const notices=[];
  const message={attempts:1,body:{schema:'chuck-request-pipeline-v1',type:'MAPPING_ADMIN_WRITE',requestId:'mapping:bad',job:{channelId:'DADMIN',userId:'UADMIN',mutation:{change_id:'BAD'}}},ack(){acked++;},retry(){retried++;}};
  await handleRequestPipelineQueue({messages:[message]},{SLACK_BOT_TOKEN:'x'},null,{
    applyMappingAdminWriteJob:async()=>{throw new Error('Organization member name is required.');},
    postSlackMessage:async(_token,_channel,text)=>{notices.push(text);return{ok:true};}
  });
  assert.equal(acked,1);
  assert.equal(retried,0);
  assert.match(notices.join('\n'),/not applied|failed/i);
});

await test('transient Mapping Admin infrastructure error still retries',async()=>{
  const {handleRequestPipelineQueue}=await import('../src/infrastructure/requestPipeline.js');
  let acked=0,retried=0;
  const message={attempts:1,body:{schema:'chuck-request-pipeline-v1',type:'MAPPING_ADMIN_WRITE',requestId:'mapping:transient',job:{channelId:'DADMIN',mutation:{change_id:'C'}}},ack(){acked++;},retry(){retried++;}};
  await handleRequestPipelineQueue({messages:[message]},{},null,{applyMappingAdminWriteJob:async()=>{throw new Error('D1 temporarily unavailable');}});
  assert.equal(acked,0);
  assert.equal(retried,1);
});

await test('failed request-pipeline stage never logs complete for the same failed attempt',async()=>{
  const {handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const logs=[]; const original=console.log; console.log=(...args)=>logs.push(args.join(' '));
  try{
    await assert.rejects(()=>handleRequestPipelineMessage({schema:'chuck-request-pipeline-v1',type:'MAPPING_ADMIN_WRITE',requestId:'mapping:log',job:{}},{},null,{applyMappingAdminWriteJob:async()=>{throw new Error('Organization member name is required.');}}));
  } finally { console.log=original; }
  const joined=logs.join('\n');
  assert.match(joined,/"outcome":"error"/);
  assert.doesNotMatch(joined,/"outcome":"complete"/);
});

await test('canonical person and owner mutation families keep before/after through queue serialization',async()=>{
  const {enqueueMappingAdminWrite}=await import('../src/infrastructure/requestPipeline.js');
  const mutations=[
    personAddMutation(),
    {...personAddMutation(),change_id:'C-ACT',action:'activate',before:{member_id:'U1',name:'Person',email:'x@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL',active:0},after:{member_id:'U1',name:'Person',email:'x@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL',active:1},entity_key:'U1'},
    {...personAddMutation(),change_id:'C-PROMOTE',action:'promote',before:{member_id:'U2',name:'Person Two',email:'',team:'SDR',role:'ATL',manager_member_id:'UTL1',active:1},after:{member_id:'U2',name:'Person Two',email:'',team:'SDR',role:'TL',manager_member_id:null,active:1},entity_key:'U2'},
    {...personAddMutation(),change_id:'C-MGR',action:'manager-change',before:{member_id:'U3',name:'Person Three',email:'x@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL1',active:1},after:{member_id:'U3',name:'Person Three',email:'x@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL2',active:1},entity_key:'U3'},
    {change_id:'C-OWN',entity_type:'account',entity_key:'Swiss / Swiss Technologies',action:'owners-update',before:{coe_member_id:'UCOE',sdr_member_id:'USDR',apm_member_id:'UAPM',pm_member_id:'UPM'},after:{coe_member_id:'UCOE2',sdr_member_id:'USDR',apm_member_id:'UAPM',pm_member_id:'UPM'},requested_by_member_id:'UADMIN'}
  ];
  for(const mutation of mutations){
    const sent=[]; const env={CHUCK_REQUEST_PIPELINE:{async send(body){sent.push(structuredClone(body));}}};
    await enqueueMappingAdminWrite(env,{channelId:'DADMIN',userId:'UADMIN',mutation});
    assert.deepEqual(sent[0].job.mutation.before,mutation.before,mutation.change_id);
    assert.deepEqual(sent[0].job.mutation.after,mutation.after,mutation.change_id);
  }
});

await test('full serialized Add SDR queue path writes Sohom to org_people and then clears pending',async()=>{
  const {createPendingMappingMutation,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const {enqueueMappingAdminWrite,handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const db=await createOrgD1(); const env={...runtimeEnv(),CHUCK_DATA_DB:db}; const sent=[];
  env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const mutation=personAddMutation();
  const pending=await createPendingMappingMutation(env,'UADMIN',mutation,{channelId:'DADMIN'});
  await enqueueMappingAdminWrite(env,{pendingId:pending.id,channelId:'DADMIN',userId:'UADMIN',mutation});
  assert.equal(sent.length,1);
  await handleRequestPipelineMessage(sent[0],env,null,{writeAuditLog:async()=>true,postSlackMessage:async()=>({ok:true})});
  const person=await db.prepare('SELECT member_id,name,email,role,manager_member_id FROM org_people WHERE member_id=?').bind('U0BU5B1U0RY').first();
  assert.equal(person.name,'Sohom Golder');
  assert.equal(person.email,'sohom.g@insidejobsales.com');
  assert.equal(person.role,'SDR');
  assert.equal(person.manager_member_id,'U0B0T2WAKDF');
  assert.equal(await getPendingMappingMutation(env,pending.id,'UADMIN'),null);
});

await test('full serialized account-owner queue path changes owner instead of silently no-oping',async()=>{
  const {enqueueMappingAdminWrite,handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const db=await createOrgD1(); const env={...runtimeEnv(),CHUCK_DATA_DB:db}; const sent=[];
  env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const mutation={change_id:'C-OWNER-LIVE',entity_type:'account',entity_key:'Swiss / Swiss Technologies',action:'owners-update',before:{coe_member_id:'UCOE',sdr_member_id:'USDR',apm_member_id:'UAPM',pm_member_id:'UPM'},after:{coe_member_id:'UCOE2',sdr_member_id:'USDR',apm_member_id:'UAPM',pm_member_id:'UPM'},requested_by_member_id:'UADMIN'};
  await enqueueMappingAdminWrite(env,{channelId:'DADMIN',userId:'UADMIN',mutation});
  await handleRequestPipelineMessage(sent[0],env,null,{writeAuditLog:async()=>true,postSlackMessage:async()=>({ok:true})});
  const account=await db.prepare('SELECT coe_member_id FROM account_team_mapping WHERE account=?').bind('Swiss / Swiss Technologies').first();
  assert.equal(account.coe_member_id,'UCOE2');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.99.3 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
