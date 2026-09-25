import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

async function createOrgMappingD1(){
  const {DatabaseSync}=await import('node:sqlite');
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
      sdr_name TEXT,
      sdr_email TEXT,
      atl_member_id TEXT,
      atl_name TEXT,
      atl_email TEXT,
      tl_member_id TEXT,
      tl_name TEXT,
      tl_email TEXT,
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
      ('UTL','Pranil','pranil@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL','Karan P','karan.p@insidejobsales.com','SDR','ATL','UTL',1),
      ('USDR','Sunil','sunil@insidejobsales.com','SDR','SDR','UATL',1),
      ('USDR2','Arul','arul@insidejobsales.com','SDR','SDR','UATL',1),
      ('UTL2','TL Two','tl2@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL2','ATL Two','atl2@insidejobsales.com','SDR','ATL','UTL2',1),
      ('UCOETL','Prajwal',NULL,'COE','COE_TL',NULL,1),
      ('UCOEATL','COE ATL',NULL,'COE','COE_ATL','UCOETL',1),
      ('UCOE','COE One',NULL,'COE','COE','UCOEATL',1),
      ('UCOE2','COE Two',NULL,'COE','COE','UCOEATL',1),
      ('UPM','PM One',NULL,'APM','PM',NULL,1),
      ('UAPM','APM One',NULL,'APM','APM','UPM',1),
      ('UPM2','PM Two',NULL,'APM','PM',NULL,1),
      ('UAPM2','APM Two',NULL,'APM','APM','UPM2',1),
      ('UINACTIVEAPM','Inactive APM',NULL,'APM','APM','UPM',0);
    INSERT INTO account_team_mapping VALUES
      ('Acro','UCOE','USDR','UAPM','UPM',NULL,NULL,1),
      ('Beta','UCOE2','USDR2','UAPM2','UPM2',NULL,NULL,1);
    INSERT INTO sdr_reporting_mapping VALUES
      ('USDR','Sunil','sunil@insidejobsales.com','UATL','Karan P','karan.p@insidejobsales.com','UTL','Pranil','pranil@insidejobsales.com',1,NULL),
      ('USDR2','Arul','arul@insidejobsales.com','UATL','Karan P','karan.p@insidejobsales.com','UTL','Pranil','pranil@insidejobsales.com',1,NULL);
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

function createRuntimeEnv(){
  const store=new Map();
  return {
    CONVERSATION_STATE:{getByName(name){return {async fetch(url,init={}){
      const method=String(init.method||'GET').toUpperCase();
      const path=new URL(url).pathname;
      if(path!=='/infra/value') return Response.json({error:'unsupported'},{status:405});
      if(method==='GET') return store.has(name)?Response.json({value:store.get(name)}):Response.json({error:'missing'},{status:404});
      if(method==='PUT'){store.set(name,JSON.parse(String(init.body||'{}')).value);return Response.json({ok:true});}
      if(method==='DELETE'){store.delete(name);return Response.json({ok:true});}
      return Response.json({error:'unsupported'},{status:405});
    }};}},
    __runtimeStore:store
  };
}

function contextFor(env,text,posts,{channelId='DADMIN',userId='UADMIN',profiles={}}={}){
  return {
    env,text,rawText:text,channelId,channelType:channelId.startsWith('D')?'im':'channel',userId,actorId:userId,
    conversationKey:`${channelId}:root:${userId}`,
    __testGetSlackUserProfile:async(_token,id)=>profiles[id]||{memberId:id,name:`Member ${id}`,email:''},
    __testPostSlackMessage:async(_token,_channel,message,options={})=>{posts.push({text:String(message),options});return {ok:true,ts:String(posts.length)};}
  };
}

await test('organization role metadata keeps the three families distinct',async()=>{
  const {normalizeOrgRole,teamForRole,requiredManagerRole,accountFieldForRole}=await import('../src/features/mapping-admin/organization.js');
  assert.equal(normalizeOrgRole('coe atl'),'COE_ATL');
  assert.equal(normalizeOrgRole('COE_TL'),'COE_TL');
  assert.equal(teamForRole('ATL'),'SDR');
  assert.equal(teamForRole('COE_ATL'),'COE');
  assert.equal(teamForRole('PM'),'APM');
  assert.equal(requiredManagerRole('SDR'),'ATL');
  assert.equal(requiredManagerRole('ATL'),'TL');
  assert.equal(requiredManagerRole('COE'),'COE_ATL');
  assert.equal(requiredManagerRole('COE_ATL'),'COE_TL');
  assert.equal(requiredManagerRole('APM'),'PM');
  assert.equal(requiredManagerRole('TL'),'');
  assert.equal(accountFieldForRole('SDR'),'sdr_member_id');
  assert.equal(accountFieldForRole('COE'),'coe_member_id');
  assert.equal(accountFieldForRole('APM'),'apm_member_id');
  assert.equal(accountFieldForRole('PM'),'pm_member_id');
  assert.equal(accountFieldForRole('ATL'),'');
});

await test('manager validation rejects wrong family wrong role self and inactive manager',async()=>{
  const {validateManagerPair}=await import('../src/features/mapping-admin/organization.js');
  const sdr={member_id:'USDR',team:'SDR',role:'SDR',active:1};
  assert.deepEqual(validateManagerPair(sdr,{member_id:'UATL',team:'SDR',role:'ATL',active:1}),{ok:true,reason:''});
  assert.match(validateManagerPair(sdr,{member_id:'UCOE',team:'COE',role:'COE_ATL',active:1}).reason,/ATL|SDR/i);
  assert.match(validateManagerPair(sdr,{member_id:'UTL',team:'SDR',role:'TL',active:1}).reason,/ATL/i);
  assert.match(validateManagerPair(sdr,{member_id:'USDR',team:'SDR',role:'ATL',active:1}).reason,/itself|self/i);
  assert.match(validateManagerPair(sdr,{member_id:'UATL',team:'SDR',role:'ATL',active:0}).reason,/inactive/i);
});


await test('org repository lists active COE ATL TL roles without Slack profile data',async()=>{
  const {listOrgPeople,getOrgPerson}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  const coe=await listOrgPeople(env,{team:'COE',activeOnly:true});
  assert.ok(coe.some(x=>x.role==='COE_ATL'));
  assert.equal((await getOrgPerson(env,'UCOEATL')).role,'COE_ATL');
});

await test('account owner validation rejects hierarchy role inactive owner and wrong family',async()=>{
  const {validateAccountOwnerRole}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  assert.equal((await validateAccountOwnerRole(env,'sdr_member_id','USDR')).ok,true);
  assert.match((await validateAccountOwnerRole(env,'sdr_member_id','UATL')).reason,/SDR/i);
  assert.match((await validateAccountOwnerRole(env,'coe_member_id','UAPM')).reason,/COE/i);
  assert.match((await validateAccountOwnerRole(env,'apm_member_id','UINACTIVEAPM')).reason,/inactive/i);
});

await test('dependency lookup finds account ownership and active subordinates',async()=>{
  const {getPersonDependencies}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  const deps=await getPersonDependencies(env,'UATL');
  assert.deepEqual(deps.subordinates.map(x=>x.member_id).sort(),['USDR','USDR2']);
});

await test('mapping conflicts reports invalid account owner and compatibility drift',async()=>{
  const {findOrgConflicts}=await import('../src/features/mapping-admin/store.js');
  const db=await createOrgMappingD1();
  db._sql.exec("UPDATE account_team_mapping SET sdr_member_id='UATL' WHERE account='Acro'; UPDATE sdr_reporting_mapping SET tl_member_id='UOLDTL' WHERE sdr_member_id='USDR';");
  const conflicts=await findOrgConflicts({CHUCK_DATA_DB:db});
  assert.ok(conflicts.some(x=>x.code==='ACCOUNT_OWNER_ROLE'));
  assert.ok(conflicts.some(x=>x.code==='SDR_COMPATIBILITY_DRIFT'));
});


await test('adding SDR writes org_people plus compatibility row in one authenticated mutation',async()=>{
  const {applyOrganizationMutation,getOrgPerson,getSdrMapping}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  const out=await applyOrganizationMutation(env,{change_id:'C-ADD-SDR',entity_type:'person',entity_key:'UNEW',action:'add',after:{member_id:'UNEW',name:'New SDR',email:'new@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL',active:1}},{changedByMemberId:'UADMIN'});
  assert.equal(out.status,'inserted');
  assert.equal((await getOrgPerson(env,'UNEW')).manager_member_id,'UATL');
  assert.equal((await getSdrMapping(env,'UNEW')).tl_member_id,'UTL');
});

await test('manager change updates org_people and all affected SDR compatibility rows',async()=>{
  const {applyOrganizationMutation,getSdrMapping}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  await applyOrganizationMutation(env,{change_id:'C-ATL-TL',entity_type:'person',entity_key:'UATL',action:'manager-change',after:{manager_member_id:'UTL2'}},{changedByMemberId:'UADMIN'});
  assert.equal((await getSdrMapping(env,'USDR')).tl_member_id,'UTL2');
});

await test('promotion replaces role and blocks when account ownership would dangle',async()=>{
  const {applyOrganizationMutation}=await import('../src/features/mapping-admin/store.js');
  const env={CHUCK_DATA_DB:await createOrgMappingD1()};
  await assert.rejects(()=>applyOrganizationMutation(env,{change_id:'C-PROMOTE',entity_type:'person',entity_key:'USDR',action:'promote',after:{team:'SDR',role:'ATL',manager_member_id:'UTL'}},{changedByMemberId:'UADMIN'}),/account|owner|dependenc/i);
});

await test('person mutation rejects stale before snapshot after concurrent organization change',async()=>{
  const {applyOrganizationMutation}=await import('../src/features/mapping-admin/store.js');
  const db=await createOrgMappingD1();
  const env={CHUCK_DATA_DB:db};
  const before={member_id:'USDR',name:'Sunil',email:'sunil@insidejobsales.com',team:'SDR',role:'SDR',manager_member_id:'UATL',active:1};
  const after={...before,manager_member_id:'UATL2'};
  db._sql.exec("UPDATE org_people SET email='changed@insidejobsales.com' WHERE member_id='USDR'");
  await assert.rejects(()=>applyOrganizationMutation(env,{
    change_id:'C-STALE-PERSON',entity_type:'person',entity_key:'USDR',action:'manager-change',before,after
  },{changedByMemberId:'UADMIN'}),/changed before authentication|start the command again/i);
  const row=db._sql.prepare("SELECT email,manager_member_id FROM org_people WHERE member_id='USDR'").get();
  assert.equal(row.email,'changed@insidejobsales.com');
  assert.equal(row.manager_member_id,'UATL');
});

await test('compound owner update is atomic and creates one audit row',async()=>{
  const {applyOrganizationMutation}=await import('../src/features/mapping-admin/store.js');
  const db=await createOrgMappingD1();
  const env={CHUCK_DATA_DB:db};
  const out=await applyOrganizationMutation(env,{change_id:'C-OWNERS',entity_type:'account',entity_key:'Acro',action:'owners-update',before:{coe_member_id:'UCOE',sdr_member_id:'USDR',apm_member_id:'UAPM',pm_member_id:'UPM'},after:{coe_member_id:'UCOE2',sdr_member_id:'USDR2',apm_member_id:'UAPM2',pm_member_id:'UPM2'}},{changedByMemberId:'UADMIN'});
  assert.equal(out.status,'updated');
  const audit=db._sql.prepare("SELECT COUNT(*) AS n FROM mapping_audit_log WHERE change_id='C-OWNERS'").get();
  assert.equal(Number(audit.n),1);
});

await test('compound owner batch rollback leaves account unchanged on write failure',async()=>{
  const {applyOrganizationMutation}=await import('../src/features/mapping-admin/store.js');
  const db=await createOrgMappingD1();
  const before=db._sql.prepare("SELECT coe_member_id,sdr_member_id,apm_member_id,pm_member_id FROM account_team_mapping WHERE account='Acro'").get();
  db.batch=async statements=>{
    db._sql.exec('BEGIN');
    try{
      await statements[0].run();
      throw new Error('forced batch failure');
    }catch(error){
      db._sql.exec('ROLLBACK');
      throw error;
    }
  };
  await assert.rejects(()=>applyOrganizationMutation({CHUCK_DATA_DB:db},{
    change_id:'C-ROLLBACK',entity_type:'account',entity_key:'Acro',action:'owners-update',
    before,
    after:{coe_member_id:'UCOE2',sdr_member_id:'USDR2',apm_member_id:'UAPM2',pm_member_id:'UPM2'}
  },{changedByMemberId:'UADMIN'}),/forced batch failure/);
  const after=db._sql.prepare("SELECT coe_member_id,sdr_member_id,apm_member_id,pm_member_id FROM account_team_mapping WHERE account='Acro'").get();
  assert.deepEqual(after,before);
});


await test('mapping admin parser recognizes organization command families without ambiguity',async()=>{
  const {parseMappingAdminCommand}=await import('../src/features/mapping-admin/commands.js');
  const cases=[
    ['show Acro mapping',{kind:'account-show',value:'Acro'}],
    ['who handles Acro',{kind:'account-show',value:'Acro'}],
    ['show <@USDR> mapping',{kind:'person-show',value:'<@USDR>'}],
    ['show COE ATL team',{kind:'team-show',role:'COE_ATL'}],
    ['show PM team',{kind:'team-show',role:'PM'}],
    ['mapping conflicts',{kind:'conflicts'}],
    ['mapping history Acro',{kind:'history',value:'Acro'}],
    ['mapping history <@USDR>',{kind:'history',value:'<@USDR>'}],
    ['add COE ATL <@U1>',{kind:'person-add',role:'COE_ATL',value:'<@U1>'}],
    ['add COE_ATL <@U1>',{kind:'person-add',role:'COE_ATL',value:'<@U1>'}],
    ['remove PM <@U1>',{kind:'person-remove',role:'PM',value:'<@U1>'}],
    ['activate COE ATL <@U1>',{kind:'person-activate',role:'COE_ATL',value:'<@U1>'}],
    ['deactivate PM <@U1>',{kind:'person-deactivate',role:'PM',value:'<@U1>'}],
    ['promote <@U1> to COE TL',{kind:'person-promote',role:'COE_TL',value:'<@U1>'}],
    ['change SDR <@USDR> ATL to <@UATL>',{kind:'hierarchy-change',subjectRole:'SDR',managerRole:'ATL',subject:'<@USDR>',value:'<@UATL>'}],
    ['change COE ATL <@UATL> TL to <@UTL>',{kind:'hierarchy-change',subjectRole:'COE_ATL',managerRole:'COE_TL',subject:'<@UATL>',value:'<@UTL>'}],
    ['change Acro SDR to <@USDR2>',{kind:'account-direct-change',account:'Acro',role:'SDR',value:'<@USDR2>'}],
    ['change Acro owners',{kind:'account-owners-start',account:'Acro'}],
    ['done',{kind:'flow-done'}]
  ];
  for(const [input,expected] of cases) assert.deepEqual(parseMappingAdminCommand(input),expected,input);
  assert.equal(parseMappingAdminCommand('add SDR <@USDR>').kind,'sdr-add');
  assert.equal(parseMappingAdminCommand('change COE to <@U1>').kind,'account-field-change');
  assert.equal(parseMappingAdminCommand('change ATL to <@U1>').kind,'sdr-reporting-change');
});


await test('show member mapping and team views read org_people',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'show <@UCOEATL> mapping',posts));
  assert.match(posts.at(-1).text,/COE_ATL|COE ATL/i);
  assert.match(posts.at(-1).text,/UCOETL/);
  await feature.run(contextFor(env,'show COE ATL team',posts));
  assert.match(posts.at(-1).text,/UCOEATL/);
  assert.doesNotMatch(posts.at(-1).text,/USDR/);
});

await test('mapping conflicts renders deterministic conflict list without mutation buttons',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const db=await createOrgMappingD1();
  db._sql.exec("UPDATE account_team_mapping SET sdr_member_id='UATL' WHERE account='Acro'");
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'mapping conflicts',posts));
  assert.match(posts.at(-1).text,/Acro/i);
  assert.match(posts.at(-1).text,/SDR/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
});

await test('mapping history member reads person and legacy SDR audit rows',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const db=await createOrgMappingD1();
  db._sql.exec(`
    INSERT INTO mapping_audit_log VALUES ('H1','person','USDR','promote','role','SDR','ATL','UADMIN','2026-09-19T10:00:00Z');
    INSERT INTO mapping_audit_log VALUES ('H2','sdr','USDR','update','sdr_email','a@x.com','b@x.com','UADMIN','2026-09-18T10:00:00Z');
  `);
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'mapping history <@USDR>',posts));
  assert.match(posts.at(-1).text,/promote/i);
  assert.match(posts.at(-1).text,/sdr_email/i);
});

await test('add SDR resolves existing ATL and TL from D1 even when Slack exposes no manager email',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  const profiles={UNEW:{memberId:'UNEW',name:'New SDR',email:'new.sdr@insidejobsales.com'},UATL:{memberId:'UATL',name:'Karan P',email:''}};
  await feature.run(contextFor(env,'add SDR <@UNEW>',posts,{profiles}));
  assert.match(posts.at(-1).text,/ATL/i);
  await feature.run(contextFor(env,'<@UATL>',posts,{profiles}));
  assert.doesNotMatch(posts.at(-1).text,/does not expose an email/i);
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth,'existing D1 ATL should complete the add proposal');
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.after.manager_member_id,'UATL');
  assert.equal(pending.mutation.after.role,'SDR');
});

await test('adding non-SDR roles never prompts for email',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  for(const item of [
    {command:'add ATL <@UNEWATL>',member:'UNEWATL',manager:'UTL',managerPrompt:/TL/i},
    {command:'add TL <@UNEWTL>',member:'UNEWTL',manager:'',managerPrompt:null},
    {command:'add COE ATL <@UNEWCOEATL>',member:'UNEWCOEATL',manager:'UCOETL',managerPrompt:/COE[_ ]?TL/i},
    {command:'add PM <@UNEWPM>',member:'UNEWPM',manager:'',managerPrompt:null}
  ]){
    const db=await createOrgMappingD1();
    const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
    const posts=[];
    const profiles={[item.member]:{memberId:item.member,name:item.member,email:''}};
    await feature.run(contextFor(env,item.command,posts,{profiles}));
    assert.doesNotMatch(posts.at(-1).text,/work email|email address/i,item.command);
    if(item.manager){
      assert.match(posts.at(-1).text,item.managerPrompt,item.command);
      await feature.run(contextFor(env,`<@${item.manager}>`,posts,{profiles}));
    }
    const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
    assert.ok(auth,`${item.command} must reach authenticated proposal without email prompt`);
  }
});


await test('remove blocks active manager and leaf-owner dependencies before authentication',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'remove ATL <@UATL>',posts));
  assert.match(posts.at(-1).text,/USDR|Sunil/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'remove SDR <@USDR>',posts));
  assert.match(posts.at(-1).text,/Acro/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
});

await test('safe remove creates a deactivate mutation and never deletes org evidence',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  db._sql.exec("INSERT INTO org_people(member_id,name,team,role,active) VALUES('UFREETL','Free TL','SDR','TL',1)");
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'remove TL <@UFREETL>',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.action,'deactivate');
  assert.equal(pending.mutation.after.active,0);
});

await test('same-family promotions block dangling account ownership and cross-family promotion becomes transfer',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  db._sql.exec("INSERT INTO org_people(member_id,name,team,role,manager_member_id,active) VALUES('UFREECOE','Free COE','COE','COE','UCOEATL',1)");
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'promote <@USDR> to ATL',posts));
  assert.match(posts.at(-1).text,/Acro|owner|dependenc/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'promote <@UCOE> to COE ATL',posts));
  assert.match(posts.at(-1).text,/Acro|owner|dependenc/i);
  await feature.run(contextFor(env,'promote <@UFREECOE> to ATL',posts));
  assert.match(posts.at(-1).text,/TL/i);
  await feature.run(contextFor(env,'<@UTL>',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.action,'transfer');
  assert.equal(pending.mutation.before.team,'COE');
  assert.equal(pending.mutation.after.team,'SDR');
  assert.equal(pending.mutation.after.role,'ATL');
});

await test('hierarchy change commands validate exact manager role and build manager-change mutations',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const cases=[
    {command:'change SDR <@USDR> ATL to <@UATL2>',subject:'USDR',manager:'UATL2'},
    {command:'change ATL <@UATL> TL to <@UTL2>',subject:'UATL',manager:'UTL2'},
    {command:'change COE <@UCOE> ATL to <@UCOEATL2>',subject:'UCOE',manager:'UCOEATL2'},
    {command:'change COE ATL <@UCOEATL> TL to <@UCOETL2>',subject:'UCOEATL',manager:'UCOETL2'},
    {command:'change APM <@UAPM> PM to <@UPM2>',subject:'UAPM',manager:'UPM2'}
  ];
  for(const item of cases){
    const db=await createOrgMappingD1();
    db._sql.exec(`
      INSERT OR IGNORE INTO org_people(member_id,name,team,role,active) VALUES('UCOETL2','COE TL Two','COE','COE_TL',1);
      INSERT OR IGNORE INTO org_people(member_id,name,team,role,manager_member_id,active) VALUES('UCOEATL2','COE ATL Two','COE','COE_ATL','UCOETL2',1);
    `);
    const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
    const posts=[];
    await feature.run(contextFor(env,item.command,posts));
    const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
    assert.ok(auth,item.command);
    const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
    assert.equal(pending.mutation.action,'manager-change');
    assert.equal(pending.mutation.entity_key,item.subject);
    assert.equal(pending.mutation.after.manager_member_id,item.manager);
  }
});

await test('wrong manager self reference corrupted cycle and activation role mismatch are rejected',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {findOrgConflicts}=await import('../src/features/mapping-admin/store.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'change SDR <@USDR> ATL to <@UTL>',posts));
  assert.match(posts.at(-1).text,/ATL/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'change ATL <@UATL> TL to <@UATL>',posts));
  assert.match(posts.at(-1).text,/itself|self|TL/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'activate ATL <@USDR>',posts));
  assert.match(posts.at(-1).text,/SDR|role/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  db._sql.exec("UPDATE org_people SET manager_member_id='USDR' WHERE member_id='UATL'; UPDATE org_people SET manager_member_id='UATL' WHERE member_id='USDR'");
  const conflicts=await findOrgConflicts({CHUCK_DATA_DB:db});
  assert.ok(conflicts.some(x=>x.code==='ORG_MANAGER_CYCLE'));
});


await test('legacy selected SDR ATL and TL changes propose authoritative manager mutations',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  for(const item of [
    {command:'change ATL to <@UATL2>',subject:'USDR',manager:'UATL2'},
    {command:'change TL to <@UTL2>',subject:'UATL',manager:'UTL2'}
  ]){
    const db=await createOrgMappingD1();
    const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
    const posts=[];
    await setMappingAdminState(env,'UADMIN',{mode:'sdr-selected',sdr_member_id:'USDR'},'DADMIN:root:UADMIN');
    await feature.run(contextFor(env,item.command,posts));
    const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
    assert.ok(auth,item.command);
    const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
    assert.equal(pending.mutation.entity_type,'person');
    assert.equal(pending.mutation.action,'manager-change');
    assert.equal(pending.mutation.entity_key,item.subject);
    assert.equal(pending.mutation.after.manager_member_id,item.manager);
  }
});


await test('legacy selected SDR email change proposes canonical person update',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await setMappingAdminState(env,'UADMIN',{mode:'sdr-selected',sdr_member_id:'USDR'},'DADMIN:root:UADMIN');
  await feature.run(contextFor(env,'change SDR email to sunil.new@insidejobsales.com',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.entity_type,'person');
  assert.equal(pending.mutation.entity_key,'USDR');
  assert.equal(pending.mutation.action,'update');
  assert.equal(pending.mutation.before.email,'sunil@insidejobsales.com');
  assert.equal(pending.mutation.after.email,'sunil.new@insidejobsales.com');
});

await test('legacy selected SDR deactivate obeys canonical dependency guard',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await setMappingAdminState(env,'UADMIN',{mode:'sdr-selected',sdr_member_id:'USDR'},'DADMIN:root:UADMIN');
  await feature.run(contextFor(env,'deactivate SDR',posts));
  assert.match(posts.at(-1).text,/account|dependenc|reassign/i);
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.equal(auth,undefined);
});

await test('legacy selected account owner change rejects hierarchy-role owner before auth',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await setMappingAdminState(env,'UADMIN',{mode:'account-selected',account:'Acro'},'DADMIN:root:UADMIN');
  await feature.run(contextFor(env,'change COE to <@UCOEATL>',posts));
  assert.match(posts.at(-1).text,/COE|role/i);
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.equal(auth,undefined);
});

await test('legacy selected account APM change proposes canonical compound owner update',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await setMappingAdminState(env,'UADMIN',{mode:'account-selected',account:'Acro'},'DADMIN:root:UADMIN');
  await feature.run(contextFor(env,'change APM to <@UAPM2>',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.entity_type,'account');
  assert.equal(pending.mutation.action,'owners-update');
  assert.equal(pending.mutation.before.apm_member_id,'UAPM');
  assert.equal(pending.mutation.before.pm_member_id,'UPM');
  assert.equal(pending.mutation.after.apm_member_id,'UAPM2');
  assert.equal(pending.mutation.after.pm_member_id,'UPM2');
});

await test('direct account owner change validates exact leaf role before auth',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'change Acro SDR to <@UATL>',posts));
  assert.match(posts.at(-1).text,/active SDR|role SDR/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'change Acro SDR to <@USDR2>',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.action,'owners-update');
  assert.equal(pending.mutation.before.sdr_member_id,'USDR');
  assert.equal(pending.mutation.after.sdr_member_id,'USDR2');
});

await test('change Acro owners accumulates multiple changes and authenticates once on done',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'change Acro owners',posts));
  await feature.run(contextFor(env,'change COE to <@UCOE2>',posts));
  await feature.run(contextFor(env,'change SDR to <@USDR2>',posts));
  assert.equal(posts.flatMap(x=>x.options.blocks||[]).flatMap(b=>b.elements||[]).filter(x=>x.action_id==='mapping_admin_auth_apply').length,0);
  await feature.run(contextFor(env,'done',posts));
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth);
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending.mutation.action,'owners-update');
  assert.equal(pending.mutation.after.coe_member_id,'UCOE2');
  assert.equal(pending.mutation.after.sdr_member_id,'USDR2');
  assert.equal(pending.mutation.before.coe_member_id,'UCOE');
});

await test('multi-owner edit validates every owner and creates no pending mutation on failure',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'change Acro owners',posts));
  await feature.run(contextFor(env,'change PM to <@UAPM>',posts));
  assert.match(posts.at(-1).text,/PM|role/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
  await feature.run(contextFor(env,'change APM to <@UINACTIVEAPM>',posts));
  assert.match(posts.at(-1).text,/inactive/i);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
});

await test('multi-owner state is isolated between DM and channel for the same admin',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const db=await createOrgMappingD1();
  const env={...createRuntimeEnv(),CHUCK_DATA_DB:db,CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  await feature.run(contextFor(env,'change Acro owners',posts,{channelId:'DADMIN'}));
  assert.equal((await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN'))?.mode,'account-owners-edit');
  await feature.run(contextFor(env,'done',posts,{channelId:'CADMIN'}));
  assert.equal((await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN'))?.mode,'account-owners-edit');
  assert.equal(await getMappingAdminState(env,'UADMIN','CADMIN:root:UADMIN'),null);
  assert.equal((posts.at(-1).options.blocks||[]).length,0);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.98.5 org-admin focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;

export {createOrgMappingD1,createRuntimeEnv,contextFor};
