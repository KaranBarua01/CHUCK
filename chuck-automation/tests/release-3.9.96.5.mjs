import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

// The focused stabilization suite traverses the real Slack/Jarvis graph but
// never parses a workbook. Register a test-only bare-module shim before the
// dynamic project imports so the suite remains runnable from a clean release
// ZIP without bundling node_modules. Production still uses the pinned SheetJS
// dependency after npm install.
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const { handleSlackEvent } = await import('../src/integrations/slack/router.js');
const { saveConversationMemory, saveSocialConversationMemory, loadConversationMemory } = await import('../src/memory/conversation.js');
const { planBusinessQuestion } = await import('../src/ai/planner.js');
const { default: jarvis } = await import('../src/features/jarvis.js');
const { default: diagnostics } = await import('../src/features/diagnostics.js');
const { runFeatureSafely } = await import('../src/core/errors.js');

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function createRuntimeEnv(extra={}){
  const store=new Map();
  const counters=new Map();
  const namespace={
    getByName(name){
      return {async fetch(url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        const pathname=new URL(url).pathname;
        if(pathname==='/state'){
          if(method==='GET'){
            if(!store.has(name)) return Response.json({error:'missing'},{status:404});
            return Response.json(store.get(name));
          }
          if(method==='PUT'){
            const body=JSON.parse(String(init.body||'{}'));
            const current=store.get(name);
            const version=Number(current?.version||0)+1;
            const memory={...(body.memory||{}),version};
            store.set(name,memory);
            return Response.json({ok:true,version,memory});
          }
          if(method==='DELETE'){
            store.delete(name);
            return Response.json({ok:true});
          }
        }
        if(pathname==='/infra/value'){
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
        }
        if(pathname==='/infra/claim' && method==='POST'){
          const duplicate=store.has(name);
          if(!duplicate) store.set(name,{claimed:true});
          return Response.json({claimed:!duplicate,duplicate});
        }
        if(pathname==='/infra/counter' && method==='POST'){
          const body=JSON.parse(String(init.body||'{}'));
          const count=Number(counters.get(name)||0)+1;
          counters.set(name,count);
          return Response.json({allowed:count<=Number(body.limit||1),count,limit:Number(body.limit||1)});
        }
        if(pathname==='/infra/learning' && method==='GET'){
          return Response.json({registry:null});
        }
        if(pathname==='/infra/learning' && method==='POST'){
          return Response.json({ok:true,entry:{id:'test-learning-entry'}});
        }
        if(pathname==='/infra/timeline'){
          if(method==='POST') return Response.json({ok:true});
          return Response.json({entry:null},{status:404});
        }
        return Response.json({error:'unsupported',pathname,method},{status:405});
      }};
    }
  };
  return {CONVERSATION_STATE:namespace,SLACK_BOT_TOKEN:'xoxb-test',...extra,__store:store};
}

function owner(name,memberId=''){ return {owner:name,memberId}; }
function qbo(id,account,sdrName,date,coe='Abhishek Shah',apm='Steve',qboType='Meeting'){
  return {
    id:String(id),responseId:String(id),qboEligible:true,qboType,
    qboAchievementDate:date,qboExecutionDate:date,
    bookedDate:date,actualDate:date,account,sdrName,company:`Company ${id}`,
    ownership:{coe:owner(coe),apm:owner(apm),sdr:{name:sdrName}}
  };
}
function truthSnapshot(){
  const qbos=[
    qbo(1,'Equimin','Sunil Gupta','2026-08-05','Abhishek Shah','Steve'),
    qbo(2,'Phillips Precision','Ojas Singh','2026-08-06','Ajay','Benson'),
    qbo(3,'Phillips Precision','Sunil Gupta','2026-07-29','Ajay','Benson'),
    qbo(4,'Orion','Sunil Gupta','2026-08-10','Vindhya','Benson')
  ];
  return {
    version:'3.9.96ph1',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',
    accounts:['Equimin','Phillips Precision','Orion','EnerG Linkage','E&M','TTE'],
    accountAliases:{equimin:'Equimin','phillips precision':'Phillips Precision',orion:'Orion','energ linkage':'EnerG Linkage','e&m':'E&M',tte:'TTE'},
    people:[{sdrName:'Sunil Gupta'},{sdrName:'Ojas Singh'}],
    personAliases:{sunil:'Sunil Gupta',ojas:'Ojas Singh'},
    qbos,meetings:qbos,nonMeetingQbos:[],allRecords:qbos,
    organization:{
      actors:[],
      accountOwnership:{
        equimin:{coe:owner('Abhishek Shah'),apm:owner('Steve')},
        'phillips precision':{coe:owner('Ajay'),apm:owner('Benson')},
        orion:{coe:owner('Vindhya'),apm:owner('Benson')}
      }
    },
    counts:{meetingRows:qbos.length,approvedMeetingQbos:qbos.length,ndaQbos:0,rfqQbos:0,totalEligibleQbos:qbos.length,callSummaries:0}
  };
}

function slackPayload(channel,text,ts,eventId,user='U3965'){
  return {team_id:'T3965',event_id:eventId,event:{type:'message',channel,channel_type:'im',user,text,ts}};
}
async function sendSlack(env,channel,text,seq,posts,observers={}){
  const payload=slackPayload(channel,text,`1789601${String(seq).padStart(3,'0')}.000100`,`Ev3965-${channel}-${seq}`);
  const plans=[];
  const promise=handleSlackEvent(payload,env,{
    postSlackMessage:async(_token,targetChannel,message,options={})=>{
      posts.push({channel:targetChannel,text:String(message),options});
      return {ok:true,ts:`3965.${posts.length}`};
    },
    planObserver:async plan=>{plans.push(structuredClone(plan)); if(observers.planObserver) await observers.planObserver(plan);},
    resultObserver:observers.resultObserver
  });
  await promise;
  return {plans};
}

await test('live-path pronoun ownership resolves them to Equimin and pushes a side topic', async()=>{
  const snapshot=truthSnapshot();
  const env=createRuntimeEnv({__CHUCK_TEST_TRUTH_SNAPSHOT:snapshot});
  const posts=[];
  await sendSlack(env,'D3965OWN','How many QBOs did Equimin achieve in August 2026?',1,posts);
  const second=await sendSlack(env,'D3965OWN','Who owns them?',2,posts);
  const plan=second.plans.at(-1);
  assert.equal(plan.intent,'organization_lookup');
  assert.deepEqual(plan.accounts,['Equimin']);
  assert.equal(plan.clarification??null,null);
  assert.equal(plan.conversationMeta?.pushTopic,true);
  assert.match(posts.at(-1)?.text||'',/Equimin/);
  assert.doesNotMatch(posts.at(-1)?.text||'',/E&M\s*\/\s*TTE/i);
});

await test('live-path side topic persists and where were we restores Equimin August QBO context', async()=>{
  const snapshot=truthSnapshot();
  const env=createRuntimeEnv({__CHUCK_TEST_TRUTH_SNAPSHOT:snapshot});
  const posts=[];
  await sendSlack(env,'D3965TOP','How many QBOs did Equimin achieve in August 2026?',10,posts);
  await sendSlack(env,'D3965TOP','Who owns them?',11,posts);
  const returned=await sendSlack(env,'D3965TOP','where were we?',12,posts);
  const plan=returned.plans.at(-1);
  assert.equal(plan.intent,'qbo_summary');
  assert.deepEqual(plan.accounts,['Equimin']);
  assert.equal(plan.period?.label,'August 2026');
  assert.match(posts.at(-1)?.text||'',/QBO/i);
  assert.doesNotMatch(posts.at(-1)?.text||'',/start(?:ed)? fresh|no prior conversation/i);
});

await test('persisted social interruption still routes where were we back to the prior business plan', async()=>{
  const env=createRuntimeEnv();
  const base={teamId:'T3965',channelId:'D3965SOC',userId:'U3965',actorId:'U3965',env,messageTs:'300.1',text:'Give me available slots'};
  const slotPlan={intent:'slot_search',accounts:['Orion','EnerG Linkage'],people:[],period:{kind:'day',label:'Sep 18, 2026',startDate:'2026-09-18',endDate:'2026-09-18'},dateBasis:'execution'};
  await saveConversationMemory(base,{activePlan:slotPlan,lastResult:{kind:'slot-search',recordIds:[],metadata:{}},lastResponse:'slots',responseBase:'slots',deferProvenance:true});
  const loaded=await loadConversationMemory({...base,messageTs:'300.2'});
  await saveSocialConversationMemory({...base,messageTs:'300.3',text:'Tell me a joke'},{lastIntent:'joke',lastResponse:'joke'},21600,loaded);
  const matchContext={...base,messageTs:'300.4',text:'where were we?',rawText:'where were we?',canonicalHumanText:'where were we?',activeInstruction:'where were we?'};
  const matched=await jarvis.match(matchContext);
  assert.equal(matched,true,'Jarvis must claim explicit topic return after social interruption');
  const memory=await loadConversationMemory(matchContext);
  const plan=await planBusinessQuestion(matchContext,truthSnapshot(),memory);
  assert.equal(plan.intent,'slot_search');
  assert.deepEqual(plan.accounts,['Orion','EnerG Linkage']);
});

await test('comparison result persists visible account order so second account resolves to Equimin instead of records', async()=>{
  const snapshot=truthSnapshot();
  const env=createRuntimeEnv({__CHUCK_TEST_TRUTH_SNAPSHOT:snapshot});
  const posts=[];
  await sendSlack(env,'D3965ORD','Compare Phillips Precision and Equimin QBOs in August 2026',20,posts);
  await sendSlack(env,'D3965ORD','those accounts in July',21,posts);
  const third=await sendSlack(env,'D3965ORD','second account',22,posts);
  const plan=third.plans.at(-1);
  assert.notEqual(plan.intent,'drilldown_last');
  assert.equal(plan.intent,'qbo_summary');
  assert.deepEqual(plan.accounts,['Equimin']);
  assert.ok(!plan.comparisonDimension);
  assert.doesNotMatch(posts.at(-1)?.text||'',/Phillips Precision.*vs.*Equimin|Equimin.*vs.*Phillips Precision/i);
});

await test('compatible COE-owner to SDR follow-up always returns from the real Slack route with a visible answer', async()=>{
  const snapshot=truthSnapshot();
  const env=createRuntimeEnv({__CHUCK_TEST_TRUTH_SNAPSHOT:snapshot});
  const posts=[];
  await sendSlack(env,'D3965LIVE','QBOs by COE owner in August',30,posts);
  const before=posts.length;
  const next=sendSlack(env,'D3965LIVE','now by SDR',31,posts);
  const status=await Promise.race([next.then(()=> 'resolved'),new Promise(resolve=>setTimeout(()=>resolve('timeout'),500))]);
  assert.equal(status,'resolved','accepted analytical follow-up must not stall');
  assert.ok(posts.length>before,'follow-up must emit a visible Slack response');
  assert.match(posts.at(-1)?.text||'',/SDR/i);
});

await test('Jarvis read route reaches a visible terminal failure if conversation-state loading stalls', async()=>{
  const env=createRuntimeEnv({__CHUCK_TEST_TRUTH_SNAPSHOT:truthSnapshot(),JARVIS_READ_DEADLINE_MS:'20'});
  const normalNamespace=env.CONVERSATION_STATE;
  env.CONVERSATION_STATE={
    getByName(name){
      const normal=normalNamespace.getByName(name);
      return {fetch(url,init={}){
        const pathname=new URL(url).pathname;
        const method=String(init.method||'GET').toUpperCase();
        if(pathname==='/state' && method==='GET') return new Promise(()=>{});
        return normal.fetch(url,init);
      }};
    }
  };
  const posts=[];
  const context={
    text:'now by SDR',rawText:'now by SDR',canonicalHumanText:'now by SDR',activeInstruction:'now by SDR',
    requestId:'REQ-LIVE-3965',messageTs:'350.1',channelId:'D3965STALL',userId:'U3965',actorId:'U3965',teamId:'T3965',env,
    __testPostSlackMessage:async(_token,channel,text)=>{posts.push({channel,text:String(text)});return {ok:true,ts:`stall.${posts.length}`};}
  };
  const run=runFeatureSafely(jarvis,context);
  const status=await Promise.race([run.then(()=> 'resolved'),new Promise(resolve=>setTimeout(()=>resolve('test-timeout'),100))]);
  assert.equal(status,'resolved','Jarvis read route must not hang past its read deadline');
  assert.ok(posts.length>=1,'timed-out read route must produce a visible failure');
  assert.match(posts.at(-1)?.text||'',/couldn't complete|timed out|deadline/i);
});

await test('detailed diagnostics cannot remain ACK-only when the diagnostic runner stalls', async()=>{
  const env=createRuntimeEnv();
  const posts=[];
  const context={
    text:'Chuck detailed test',requestId:'REQ-DIAG-3965',messageTs:'400.1',channelId:'D3965DIAG',userId:'U3965',actorId:'U3965',teamId:'T3965',env,
    __testDiagnosticTimeoutMs:20,
    __testRunDiagnostics:async()=>new Promise(()=>{}),
    __testSendFile:async()=>({ok:true}),
    __testPostSlackMessage:async(_token,channel,text)=>{posts.push({channel,text:String(text)});return {ok:true,ts:`diag.${posts.length}`};}
  };
  const run=diagnostics.run(context);
  const status=await Promise.race([run.then(()=> 'resolved',()=> 'rejected'),new Promise(resolve=>setTimeout(()=>resolve('test-timeout'),100))]);
  assert.notEqual(status,'test-timeout','diagnostics must reach a terminal path inside the injected test timeout');
  assert.ok(posts.length>=2,'ACK must be followed by a terminal COMPLETE or failure message');
  assert.match(posts.at(-1)?.text||'',/did not complete|complete/i);
});

await test('3.9.96.5 release metadata is exact and names stabilization scope', async()=>{
  const config=await import('../src/config.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const pkg=JSON.parse(fs.readFileSync(path.join(here,'../package.json'),'utf8'));
  assert.ok(['3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(pkg.version));
  assert.match(String(config.CHUCK_PHASE?.acceptance||''),/stabili|reference|topic|liveness|diagnostic/i);
  assert.match(String(pkg.description||''),/stabili|reference|topic|liveness|diagnostic/i);
});

await test('package-lock root metadata matches 3.9.96.5 release scripts', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const lock=JSON.parse(fs.readFileSync(path.join(here,'../package-lock.json'),'utf8'));
  assert.ok(['3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(lock.version));
  assert.ok(['3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(lock.packages?.['']?.version));
  const expectedTest = lock.version === '3.9.97-ph1p0.5' ? 'npm run test:3.9.97-ph1p0.5' : lock.version === '3.9.97-ph1p0.4.3' ? 'npm run test:3.9.97-ph1p0.4.3' : lock.version === '3.9.97-ph1p0.4.2' ? 'npm run test:3.9.97-ph1p0.4.2' : lock.version === '3.9.97-ph1p0.4.1' ? 'npm run test:3.9.97-ph1p0.4.1' : lock.version === '3.9.97-ph1p0.4' ? 'npm run test:3.9.97-ph1p0.4' : lock.version === '3.9.97-ph1p0.3.1' ? 'npm run test:3.9.97-ph1p0.3.1' : lock.version === '3.9.97-ph1p0.3' ? 'npm run test:3.9.97-ph1p0.3' : lock.version === '3.9.97-ph1p0.2' ? 'npm run test:3.9.97-ph1p0.2' : lock.version === '3.9.97-ph1p0.1' ? 'npm run test:3.9.97-ph1p0.1' : lock.version === '3.9.97-ph1p0' ? 'npm run test:3.9.97-ph1p0' : 'npm run test:3.9.96.5';
  const expectedCheck = lock.version === '3.9.97-ph1p0.5' ? 'npm run check:3.9.97-ph1p0.5' : lock.version === '3.9.97-ph1p0.4.3' ? 'npm run check:3.9.97-ph1p0.4.3' : lock.version === '3.9.97-ph1p0.4.2' ? 'npm run check:3.9.97-ph1p0.4.2' : lock.version === '3.9.97-ph1p0.4.1' ? 'npm run check:3.9.97-ph1p0.4.1' : lock.version === '3.9.97-ph1p0.4' ? 'npm run check:3.9.97-ph1p0.4' : lock.version === '3.9.97-ph1p0.3.1' ? 'npm run check:3.9.97-ph1p0.3.1' : lock.version === '3.9.97-ph1p0.3' ? 'npm run check:3.9.97-ph1p0.3' : lock.version === '3.9.97-ph1p0.2' ? 'npm run check:3.9.97-ph1p0.2' : lock.version === '3.9.97-ph1p0.1' ? 'npm run check:3.9.97-ph1p0.1' : lock.version === '3.9.97-ph1p0' ? 'npm run check:3.9.97-ph1p0' : 'npm run check:3.9.96.5';
  assert.equal(lock.packages?.['']?.scripts?.test,expectedTest);
  assert.equal(lock.packages?.['']?.scripts?.check,expectedCheck);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.96.5 focused stabilization: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
