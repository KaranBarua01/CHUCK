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
    INSERT INTO org_people(member_id,name,email,team,role,manager_member_id,active) VALUES
      ('UTL9','TL Nine','tl9@insidejobsales.com','SDR','TL',NULL,1),
      ('UATL9','ATL Nine','atl9@insidejobsales.com','SDR','ATL','UTL9',1);
  `);
  function wrap(stmt,params=[]){
    return {
      bind(...next){return wrap(stmt,next);},
      async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
      async all(){return {success:true,results:stmt.all(...params),meta:{}};},
      async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0)}};}
    };
  }
  return {prepare(query){return wrap(sql.prepare(query));},_sql:sql};
}

const {build3925Context}=await import('./fixture-3.9.25web.mjs');
const {planBusinessQuestion}=await import('../src/ai/planner.js');
const setup=build3925Context();
function businessContext(text,overrides={}){
  return {...setup.baseContext,text,rawText:text,canonicalHumanText:text,activeInstruction:text,lowerText:String(text).toLowerCase(),...overrides};
}

await test('plain show rate this month compiles to bounded universal show-rate analysis',async()=>{
  const plan=await planBusinessQuestion(businessContext('show rate this month'),setup.snapshot,null);
  assert.equal(plan.intent,'universal_analysis');
  assert.deepEqual(plan.analysis?.metrics,['show_rate']);
  assert.equal(plan.analysis?.groupBy,'');
  assert.equal(plan.clarification,null);
  assert.equal(plan.semanticContract?.ok,true);
});

await test('RFQ correction preserves active account and month without semantic-contract failure',async()=>{
  const active={
    intent:'universal_analysis',fromMemory:true,question:'Acro QBOs in September 2026',accounts:['Acro'],people:[],
    period:{kind:'month',label:'September 2026',startDate:'2026-09-01',endDate:'2026-09-30'},
    dateBasis:'achievement',qboTypes:[],statuses:[],rawVerdictFamilies:[],detail:'summary',
    analysis:{metrics:['qbo_total','meeting_qbo','nda','rfq'],groupBy:'account',sortMetric:'qbo_total',sortDirection:'desc',limit:10,limitExplicit:false,completeList:false,ownerFilters:{coe:[],apm:[],tl:[],atl:[]}}
  };
  const memory={activePlan:active,lastPlan:active,lastResult:{kind:'universal-analysis',recordIds:[]},lastResponse:'Acro — QBOs: 3',responseBase:'Acro — QBOs: 3'};
  const plan=await planBusinessQuestion(businessContext('actually only RFQs'),setup.snapshot,memory);
  assert.equal(plan.intent,'universal_analysis');
  assert.deepEqual(plan.accounts,['Acro']);
  assert.equal(plan.period.startDate,'2026-09-01');
  assert.deepEqual(plan.qboTypes,['RFQ']);
  assert.ok(plan.analysis?.metrics?.includes('rfq'),JSON.stringify(plan.analysis));
  assert.equal(plan.clarification,null);
  assert.equal(plan.semanticContract?.ok,true,JSON.stringify(plan.semanticContract));
});

await test('organization role deictic follow-up keeps the active account',async()=>{
  const {resolveReferenceDirective}=await import('../src/conversation/understanding.js');
  const active={intent:'organization_lookup',accounts:['Acro'],people:[],period:null,question:'who handles Acro?'};
  const out=resolveReferenceDirective('who is that COE?',{activePlan:active,referenceFrame:null},setup.snapshot);
  assert.ok(out,'role-deictic follow-up must resolve from active organization context');
  assert.equal(out.partial.intent,'organization_lookup');
  assert.deepEqual(out.partial.accounts,['Acro']);
});

await test('organization lookup renders Slack IDs as mentions instead of raw IDs',async()=>{
  const {runOrganizationLookup}=await import('../src/brains/analysis/organization.js');
  const snapshot={
    organization:{accountOwnership:{acro:{coe:{owner:'UCOE123',memberId:'UCOE123'},apm:{owner:'UAPM123',memberId:'UAPM123'}}},actors:[],roleMembers:{}},
    qbos:[],allRecords:[],people:[]
  };
  const out=runOrganizationLookup(snapshot,{intent:'organization_lookup',question:'who handles Acro?',accounts:['Acro'],people:[]});
  assert.match(out.summary,/<@UCOE123>/);
  assert.match(out.summary,/<@UAPM123>/);
  assert.doesNotMatch(out.summary,/COE owner: UCOE123\b/);
});

await test('shorter response keeps one compact credibility warning instead of repeating all caveats',async()=>{
  const {transformLastResponse}=await import('../src/conversation/responseIntelligence.js');
  const source=[
    '1:15 PM CT — Show Rate: recorded 100.0% (n=1; coverage=100.0% of 1 eligible)',
    '10:30 AM CT — Show Rate: recorded 100.0% (n=2; coverage=100.0% of 2 eligible)',
    '11:30 AM CT — Show Rate: recorded 100.0% (n=1; coverage=50.0% of 2 eligible)',
    '1:15 PM CT has a 100% recorded show rate — 1 Show from 1 recorded outcome. 1 of 1 eligible meetings have a final outcome. This is a very small sample, so treat the percentage cautiously.',
    '10:30 AM CT has a 100% recorded show rate — 2 Shows from 2 recorded outcomes. 2 of 2 eligible meetings have a final outcome. This is a very small sample, so treat the percentage cautiously.',
    '11:30 AM CT has a 100% recorded show rate — 1 Show from 1 recorded outcome. 1 of 2 eligible meetings have a final outcome, so coverage is limited. This is a very small sample, so treat the percentage cautiously.'
  ].join('\n');
  const out=await transformLastResponse({request:{mode:'shorter'},memory:{responseBase:source,lastResponse:source},env:{CHUCK_AI_ENABLED:'false'}});
  assert.ok(out.length < source.length*0.65,`expected materially shorter output, got ${out.length}/${source.length}`);
  const cautionCount=(out.match(/small sample|coverage is limited|coverage varies/gi)||[]).length;
  assert.ok(cautionCount<=2,`expected compact caveat, got ${cautionCount}: ${out}`);
  assert.match(out,/sample|coverage/i);
});

await test('self diagnostics never force-refresh the large QFR truth snapshot',async()=>{
  const diagnostics=await import('../src/diagnostics/engine.js');
  assert.equal(typeof diagnostics.diagnosticTruthReadOptions,'function','diagnosticTruthReadOptions must be exported');
  assert.equal(diagnostics.diagnosticTruthReadOptions('fast').forceRefresh,false);
  assert.equal(diagnostics.diagnosticTruthReadOptions('medium').forceRefresh,false);
  assert.equal(diagnostics.diagnosticTruthReadOptions('detailed').forceRefresh,false);
});

await test('natural how-do-we-add-SDR wording routes to Admin Help',async()=>{
  const help=(await import('../src/features/help.js')).default;
  const posts=[];
  const context={text:'how do we add SDR ?',rawText:'how do we add SDR ?',isTrustedBot:false,env:{SLACK_BOT_TOKEN:'x'},channelId:'DHELP',channelType:'im',userId:'U1',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'1'};}};
  assert.equal(help.match(context),true);
  await help.run(context);
  assert.match(posts.at(-1),/ADMIN COMMANDS/i);
  assert.match(posts.at(-1),/add SDR @member/i);
});

await test('add SDR accepts an explicitly supplied work email when Slack profile email is hidden',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env={...runtimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  const context={env,text:'add SDR <@USDRX|Sohom> sohom.g@insidejobsales.com',rawText:'add SDR <@USDRX|Sohom> sohom.g@insidejobsales.com',channelId:'DADMIN',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testGetSlackUserProfile:async()=>({memberId:'USDRX',name:'Sohom',email:''}),__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:'1'};}};
  await feature.run(context);
  const state=await getMappingAdminState(env,'UADMIN','DADMIN:root:UADMIN');
  assert.equal(state?.mode,'person-add-manager');
  assert.equal(state?.draft?.email,'sohom.g@insidejobsales.com');
  assert.match(posts.at(-1).text,/sohom\.g@insidejobsales\.com/i);
});

await test('add SDR with hidden Slack email enters an email continuation instead of dead-ending',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getMappingAdminState}=await import('../src/features/mapping-admin/state.js');
  const env={...runtimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const posts=[];
  const base={env,channelId:'DADMIN2',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testGetSlackUserProfile:async()=>({memberId:'USDRX',name:'Sohom',email:''}),__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:String(posts.length)};}};
  await feature.run({...base,text:'add SDR <@USDRX|Sohom>',rawText:'add SDR <@USDRX|Sohom>'});
  let state=await getMappingAdminState(env,'UADMIN','DADMIN2:root:UADMIN');
  assert.equal(state?.mode,'sdr-add-email');
  assert.match(posts.at(-1).text,/email/i);

  await feature.run({...base,text:'what do you mean ?',rawText:'what do you mean ?'});
  state=await getMappingAdminState(env,'UADMIN','DADMIN2:root:UADMIN');
  assert.equal(state?.mode,'sdr-add-email');
  assert.match(posts.at(-1).text,/Slack.*email|work email|email address/i);

  await feature.run({...base,text:'sohom.g@insidejobsales.com',rawText:'sohom.g@insidejobsales.com'});
  state=await getMappingAdminState(env,'UADMIN','DADMIN2:root:UADMIN');
  assert.equal(state?.mode,'person-add-manager');
  assert.equal(state?.draft?.email,'sohom.g@insidejobsales.com');
  assert.match(posts.at(-1).text,/ATL/i);
});

await test('hidden-email add SDR continuation resolves authoritative ATL and reaches authenticated insert',async()=>{
  const feature=(await import('../src/features/mappingAdmin.js')).default;
  const {getMappingAdminState,getPendingMappingMutation}=await import('../src/features/mapping-admin/state.js');
  const env={...runtimeEnv(),CHUCK_DATA_DB:await createMappingD1(),CHUCK_ADMIN_USER_IDS:'UADMIN',SLACK_BOT_TOKEN:'x'};
  const profiles={USDRX:{memberId:'USDRX',name:'Sohom',email:''}};
  const posts=[];
  const base={env,channelId:'DADMIN3',channelType:'im',userId:'UADMIN',actorId:'UADMIN',__testGetSlackUserProfile:async(_t,id)=>profiles[id]||{memberId:id,name:id,email:''},__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:String(posts.length)};}};

  await feature.run({...base,text:'add SDR <@USDRX|Sohom>',rawText:'add SDR <@USDRX|Sohom>'});
  assert.equal((await getMappingAdminState(env,'UADMIN','DADMIN3:root:UADMIN'))?.mode,'sdr-add-email');

  await feature.run({...base,text:'sohom.g@insidejobsales.com',rawText:'sohom.g@insidejobsales.com'});
  const state=await getMappingAdminState(env,'UADMIN','DADMIN3:root:UADMIN');
  assert.equal(state?.mode,'person-add-manager');
  assert.match(posts.at(-1).text,/ATL/i);

  await feature.run({...base,text:'<@UATL9|ATL Nine>',rawText:'<@UATL9|ATL Nine>'});
  const auth=posts.at(-1).options.blocks?.flatMap(b=>b.elements||[]).find(x=>x.action_id==='mapping_admin_auth_apply');
  assert.ok(auth,'authoritative ATL selection must require authentication');
  const pending=await getPendingMappingMutation(env,auth.value,'UADMIN');
  assert.equal(pending?.mutation?.entity_type,'person');
  assert.equal(pending?.mutation?.action,'add');
  assert.equal(pending?.mutation?.after?.email,'sohom.g@insidejobsales.com');
  assert.equal(pending?.mutation?.after?.manager_member_id,'UATL9');
  assert.equal(pending?.mutation?.after?.role,'SDR');
});

await test('Unknown SDR and blank-or-unmapped SDR are deterministic sentinels, not person names',async()=>{
  for(const text of ['Unknown SDR QBOs this month','qbos where SDR is blank or may be not in our mapping','Unknown SDR — QBOs: 2 Explain these records']){
    const plan=await planBusinessQuestion(businessContext(text),setup.snapshot,null);
    assert.equal(plan.clarification,null,`${text}: ${JSON.stringify(plan.clarification)}`);
    assert.ok(plan.people?.includes('Unknown SDR'),`${text}: ${JSON.stringify(plan.people)}`);
    const sentinel=(plan.requiredConstraints||[]).find(x=>x.canonical_value==='Unknown SDR');
    assert.ok(sentinel,`${text}: missing Unknown SDR sentinel constraint`);
    assert.equal(sentinel.resolution_status,'SENTINEL');
  }
});

await test('Unknown SDR scope matches blank SDR records and excludes named SDR records',async()=>{
  const {matchesEntities}=await import('../src/brains/analysis/helpers.js');
  const plan={people:['Unknown SDR'],accounts:[]};
  assert.equal(matchesEntities({sdrName:''},plan),true);
  assert.equal(matchesEntities({sdrName:null},plan),true);
  assert.equal(matchesEntities({sdrName:'Sunil Gupta'},plan),false);
});

await test('D1 scope compiles Unknown SDR as a blank-SDR sentinel instead of a literal person',async()=>{
  const {compileSqlScope}=await import('../src/features/qbo-d1/operationalReader.js');
  const scope=compileSqlScope({people:['Unknown SDR'],period:{kind:'month',startDate:'2026-09-01',endDate:'2026-09-30'},dateBasis:'achievement'});
  assert.equal(scope.unknownSdr,true);
  assert.deepEqual(scope.people,[]);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.98.25 focused RED/GREEN suite: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
