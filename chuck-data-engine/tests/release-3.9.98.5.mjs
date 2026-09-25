import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}


async function createMappingD1(){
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
      ('UTL9','TL Nine','tl9@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL9','ATL Nine','atl9@insidejobsales.com','SDR','ATL','UTL9',1);
  `);
  function wrap(stmt,params=[]){
    return {
      bind(...next){return wrap(stmt,next);},
      async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0)}};},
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
      }catch(error){sql.exec('ROLLBACK');throw error;}
    },
    _sql:sql
  };
}

function runtimeEnv(){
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
  return {CONVERSATION_STATE:namespace,__store:store};
}

await test('mapping admin state is scoped by user plus conversation/channel', async()=>{
  const {setMappingAdminState,getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env=runtimeEnv();
  await setMappingAdminState(env,'UADMIN',{mode:'sdr-add-atl'},'D-DM');
  assert.equal((await getMappingAdminState(env,'UADMIN','D-DM'))?.mode,'sdr-add-atl');
  assert.equal(await getMappingAdminState(env,'UADMIN','C-CHANNEL'),null,'DM mapping state must not leak into a channel');
});

await test('DM leading Slack member mention is preserved when Chuck bot user id is unavailable', async()=>{
  const {createSlackContext}=await import('../src/core/context.js');
  const context=createSlackContext({type:'message',channel:'D1',channel_type:'im',user:'UADMIN',text:'<@UATL9|ATL Nine>',ts:'1.0'},{});
  assert.equal(context.text,'<@UATL9|ATL Nine>');
});

await test('mapping admin match does not claim a different conversation with the same admin user', async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {setMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env={...runtimeEnv(),CHUCK_DATA_DB:{},CHUCK_ADMIN_USER_IDS:'UADMIN'};
  await setMappingAdminState(env,'UADMIN',{mode:'sdr-add-atl'},'D-DM');
  const channelContext={env,userId:'UADMIN',actorId:'UADMIN',channelId:'C-CHANNEL',channelType:'channel',conversationKey:'C-CHANNEL:root:UADMIN',text:'break that down by account'};
  assert.equal(await feature.match(channelContext),false);
});

await test('real planner preserves Acro for who is that COE follow-up', async()=>{
  const {build3925Context}=await import('./fixture-3.9.25web.mjs');
  const {planBusinessQuestion}=await import('../src/ai/planner.js');
  const setup=build3925Context();
  const snapshot={...setup.snapshot,accounts:[...(setup.snapshot.accounts||[]),'Acro'],accountAliases:{...(setup.snapshot.accountAliases||{}),acro:'Acro'}};
  const ctx=text=>({...setup.baseContext,text,rawText:text,canonicalHumanText:text,activeInstruction:text,lowerText:text.toLowerCase()});
  const first=await planBusinessQuestion(ctx('who handles Acro?'),snapshot,null);
  assert.equal(first.intent,'organization_lookup');
  assert.deepEqual(first.accounts,['Acro']);
  const memory={activePlan:first,lastPlan:first,lastResult:{kind:'organization-lookup',recordIds:[]},lastResponse:'Acro ownership',responseBase:'Acro ownership'};
  const follow=await planBusinessQuestion(ctx('who is that COE?'),snapshot,memory);
  assert.equal(follow.intent,'organization_lookup');
  assert.deepEqual(follow.accounts,['Acro']);
  assert.equal(follow.clarification,null);
});

await test('operational Slack diagnostics can complete from Phase-1 D1-style snapshot without external deep probes', async()=>{
  const mod=await import('../src/diagnostics/engine.js');
  assert.equal(typeof mod.runOperationalDiagnostics,'function');
  const snapshot={
    cacheSource:'test-d1-operational',
    accounts:['Acro'],people:[{sdrName:'Sunil Gupta',memberId:'USDR'}],allRecords:[],qbos:[],meetings:[],nonMeetingQbos:[],
    counts:{responseIds:1552,meetingRows:1200,approvedMeetingQbos:900,ndaQbos:100,rfqQbos:200,totalEligibleQbos:1200,callSummaries:700},
    organization:{actors:[{memberId:'USDR',roles:['SDR']}],accountOwnership:{acro:{coe:{owner:'HUMAYUN',memberId:'UCOE'},apm:{owner:'Benson',memberId:'UAPM'}}},roleMembers:{SDR:['USDR']},byMemberId:{USDR:{roles:['SDR']}}},
    metadata:{latestRefresh:{run_id:'R1',status:'Success',completed_at:'2026-09-19T10:00:00Z'}}
  };
  const env={...runtimeEnv(),__CHUCK_TEST_TRUTH_SNAPSHOT:snapshot,CHUCK_REQUEST_PIPELINE:{send:async()=>{}}};
  const result=await mod.runOperationalDiagnostics({env,channelId:'C1',channelType:'channel',userId:'U1',actorId:'U1',requestId:'diag-test'},'detailed');
  assert.match(result.reportText,/operational/i);
  assert.ok(result.pass>=1);
  assert.equal(result.fail,0);
  assert.match(result.summary,/COMPLETE|PASS|HEALTHY/i);
});

await test('diagnostic COMPLETE terminal is posted before best-effort report upload', async()=>{
  const feature=(await import('../src/features/diagnostics.js')).default;
  const posts=[];
  const context={
    env:runtimeEnv(),text:'Chuck detailed test',channelId:'C1',channelType:'channel',userId:'U1',actorId:'U1',requestId:'R1',messageTs:'1',
    __testRunDiagnostics:async()=>({reportText:'report',fileName:'report.txt',pass:5,warn:0,fail:0,health:100,verdict:'PASS',businessDataQuality:{status:'PASS',errors:0,warnings:0}}),
    __testSendFile:async()=>{throw new Error('upload unavailable');},
    __testPostSlackMessage:async(_token,_channel,text)=>{posts.push(String(text));return {ok:true,ts:String(posts.length)};}
  };
  await feature.run(context);
  const completeIndex=posts.findIndex(text=>/Test\s+—\s+COMPLETE/i.test(text));
  assert.ok(completeIndex>=0,`expected COMPLETE terminal before upload failure; posts=${JSON.stringify(posts)}`);
});

await test('real DM add-SDR flow preserves mention-only ATL and reaches authenticated canonical insert', async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {createSlackContext}=await import('../src/core/context.js');
  const {getMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...runtimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const profiles={USDRX:{memberId:'USDRX',name:'Sohom',email:''}};
  const posts=[];
  const build=(text,ts)=>{
    const context=createSlackContext({type:'message',channel:'DADMIN5',channel_type:'im',user:'UADMIN',text,ts},env);
    context.conversationKey='DADMIN5:root:UADMIN';
    context.__testGetSlackUserProfile=async(_token,id)=>profiles[id]||{memberId:id,name:id,email:''};
    context.__testPostSlackMessage=async(_t,_c,message,options={})=>{posts.push({text:String(message),options});return {ok:true,ts:String(posts.length)};};
    return context;
  };

  await feature.run(build('add SDR <@USDRX|Sohom>','1'));
  assert.equal((await getMappingAdminState(env,'UADMIN','DADMIN5:root:UADMIN'))?.mode,'sdr-add-email');

  await feature.run(build('sohom.g@insidejobsales.com','2'));
  assert.equal((await getMappingAdminState(env,'UADMIN','DADMIN5:root:UADMIN'))?.mode,'person-add-manager');

  const atlContext=build('<@UATL9|ATL Nine>','3');
  assert.equal(atlContext.text,'<@UATL9|ATL Nine>');
  await feature.run(atlContext);
  assert.equal(await getMappingAdminState(env,'UADMIN','DADMIN5:root:UADMIN'),null);

  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth,'authoritative ATL must complete the add SDR proposal');
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending?.mutation?.entity_type,'person');
  assert.equal(pending?.mutation?.action,'add');
  assert.equal(pending?.mutation?.after?.email,'sohom.g@insidejobsales.com');
  assert.equal(pending?.mutation?.after?.manager_member_id,'UATL9');
  assert.equal(pending?.mutation?.after?.role,'SDR');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.98.5 focused RED/GREEN suite: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
