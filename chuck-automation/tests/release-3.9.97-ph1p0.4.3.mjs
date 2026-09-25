import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function createRuntimeEnv(){
  const store=new Map();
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
        if(pathname==='/infra/claim' && method==='POST') return Response.json({duplicate:false,claimedAt:Date.now()});
        if(pathname==='/infra/timeline') return method==='POST' ? Response.json({ok:true}) : Response.json({error:'missing'},{status:404});
        if(pathname==='/infra/learning') return method==='GET' ? Response.json({registry:null}) : Response.json({ok:true});
        return Response.json({error:'unsupported',pathname,method},{status:405});
      }};
    }
  };
  const kvStore=new Map();
  const kv={
    async put(key,value,options){ kvStore.set(key,{value:String(value),options}); },
    async get(key,options){ const item=kvStore.get(key); if(!item) return null; return options?.type==='json' ? JSON.parse(item.value) : item.value; },
    async delete(key){ kvStore.delete(key); }
  };
  return {CONVERSATION_STATE:namespace,CHUCK_CACHE:kv,SLACK_BOT_TOKEN:'xoxb-test',__store:store,__kvStore:kvStore};
}

await test('show all family is result expansion while exact records remain record drilldown',async()=>{
  const {classifyTurnType,TURN_TYPES}=await import('../src/core/turnType.js');
  for(const phrase of ['show all','show everything','full list','complete list']){
    assert.equal(classifyTurnType(phrase),TURN_TYPES.RESULT_EXPANSION,phrase);
  }
  for(const phrase of ['which exact records?','show exact records','give me evidence']){
    assert.equal(classifyTurnType(phrase),TURN_TYPES.RECORD_DRILLDOWN,phrase);
  }
});

await test('follow-up compatibility never classifies show all as evidence',async()=>{
  const {classifyFollowUp,FOLLOW_UP_FAMILIES}=await import('../src/conversation/followUpContract.js');
  const state={lastResult:{resultId:'slot-result-aug'},activePlan:{intent:'universal_analysis'},lastResponse:'Slot summary'};
  const expansion=classifyFollowUp('show all',state);
  assert.notEqual(expansion.family,FOLLOW_UP_FAMILIES.EVIDENCE);
  const evidence=classifyFollowUp('which exact records?',state);
  assert.equal(evidence.family,FOLLOW_UP_FAMILIES.EVIDENCE);
});

await test('result-followup owns grouped show all even when full grouped rows are missing',async()=>{
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const env=createRuntimeEnv();
  const base={text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',channelId:'D-P043-OWN',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'943.1',requestId:'REQ-P043-BASE',logicalResponseId:'LR-P043-BASE',env};
  const plan={intent:'universal_analysis',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'execution',analysis:{metrics:['show_rate'],groupBy:'slot',sortMetric:'show_rate',sortDirection:'desc'}};
  const lastResult={kind:'universal-analysis',title:'Slot — August 2026',resultId:'slot-result-aug',resultShape:'AGGREGATE_GROUPED',recordIds:['163','198'],fullResultRows:[],businessMetadata:{groupBy:'slot',metrics:['show_rate'],totalMatchedGroups:19}};
  await saveConversationMemory(base,{previousMemory:{},activePlan:plan,lastResult,lastResponse:'Slot summary',responseBase:'Slot summary'});
  const follow={...base,text:'show all',rawText:'show all',messageTs:'943.2',requestId:'REQ-P043-SHOWALL',logicalResponseId:'LR-P043-SHOWALL'};
  assert.equal(await resultFollowup.match(follow),true);
});

await test('grouped result state is expandable without stored rows and replay plan changes completeness only',async()=>{
  const {isExpandableAnalyticalResult,hasStoredGroupedRows,buildGroupedExpansionReplayPlan}=await import('../src/intelligence/resultContext.js');
  const memory={
    activePlan:{
      intent:'universal_analysis',
      period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},
      dateBasis:'execution',
      accounts:['Equimin'],
      people:['Sunil Gupta'],
      analysis:{metrics:['show_rate'],groupBy:'slot',sortMetric:'show_rate',sortDirection:'desc',limit:10,limitExplicit:false,completeList:false},
      conversationMeta:{operation:'new_query',source:'planner'}
    },
    lastResult:{
      kind:'universal-analysis',title:'Slot — August 2026',resultId:'slot-result-aug',resultShape:'AGGREGATE_GROUPED',
      recordIds:['163','198'],fullResultRows:[],businessMetadata:{groupBy:'slot',metrics:['show_rate'],totalMatchedGroups:19}
    }
  };
  const before=structuredClone(memory.activePlan);
  assert.equal(isExpandableAnalyticalResult(memory),true);
  assert.equal(hasStoredGroupedRows(memory),false);
  const replay=buildGroupedExpansionReplayPlan(memory);
  assert.ok(replay);
  assert.equal(replay.intent,'universal_analysis');
  assert.equal(replay.period.label,'August 2026');
  assert.equal(replay.dateBasis,'execution');
  assert.deepEqual(replay.accounts,['Equimin']);
  assert.deepEqual(replay.people,['Sunil Gupta']);
  assert.deepEqual(replay.analysis.metrics,['show_rate']);
  assert.equal(replay.analysis.groupBy,'slot');
  assert.equal(replay.analysis.sortMetric,'show_rate');
  assert.equal(replay.analysis.sortDirection,'desc');
  assert.equal(replay.analysis.completeList,true);
  assert.equal(replay.analysis.limitExplicit,false);
  assert.equal(replay.conversationMeta.operation,'result_expansion_replay');
  assert.equal(replay.conversationMeta.source,'result-followup');
  assert.equal(replay.base_result_id,'slot-result-aug');
  assert.deepEqual(memory.activePlan,before,'replay builder must not mutate retained plan');
});

await test('grouped expansion replay stores exact plan and queues BUSINESS_ANALYZE directly',async()=>{
  const {enqueueBusinessReplay}=await import('../src/infrastructure/requestPipeline.js');
  const {readRuntimeValue}=await import('../src/infrastructure/durableRuntimeState.js');
  const env=createRuntimeEnv();
  const sent=[];
  env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const context={
    env,requestId:'REQ-P043-REPLAY',eventId:'EV-P043-REPLAY',logicalResponseId:'LR-P043-REPLAY',
    teamId:'T1',channelId:'D-P043-REPLAY',channelType:'im',userId:'U1',actorId:'U1',messageTs:'943.3',
    text:'show all',rawText:'show all'
  };
  const plan={
    intent:'universal_analysis',question:'show rate by slot August 2026',
    period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'execution',
    analysis:{metrics:['show_rate'],groupBy:'slot',sortMetric:'show_rate',sortDirection:'desc',completeList:true,limitExplicit:false},
    conversationMeta:{operation:'result_expansion_replay',source:'result-followup'},base_result_id:'slot-result-aug'
  };
  const out=await enqueueBusinessReplay(context,plan);
  assert.equal(out.queued,true);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'BUSINESS_ANALYZE');
  assert.equal(sent[0].requestId,'REQ-P043-REPLAY');
  const stored=await readRuntimeValue(env,'request-pipeline:REQ-P043-REPLAY:plan');
  assert.ok(stored,'replay plan must be persisted before ANALYZE is queued');
  assert.equal(stored.intent,'universal_analysis');
  assert.equal(stored.period.label,'August 2026');
  assert.equal(stored.analysis.groupBy,'slot');
  assert.deepEqual(stored.analysis.metrics,['show_rate']);
  assert.equal(stored.analysis.completeList,true);
  assert.equal(stored.base_result_id,'slot-result-aug');
});

await test('show all with missing grouped rows defers to exact-plan replay and posts no evidence inline',async()=>{
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const env=createRuntimeEnv();
  const sent=[]; env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const posts=[];
  const base={text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',channelId:'D-P043-RUN',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'943.4',requestId:'REQ-P043-BASE2',logicalResponseId:'LR-P043-BASE2',env};
  const plan={intent:'universal_analysis',question:'show rate by slot August 2026',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'execution',analysis:{metrics:['show_rate'],groupBy:'slot',sortMetric:'show_rate',sortDirection:'desc',completeList:false,limitExplicit:false}};
  const lastResult={kind:'universal-analysis',title:'Slot — August 2026',resultId:'slot-result-aug',resultShape:'AGGREGATE_GROUPED',recordIds:['163','198'],fullResultRows:[],businessMetadata:{groupBy:'slot',metrics:['show_rate'],totalMatchedGroups:19}};
  await saveConversationMemory(base,{previousMemory:{},activePlan:plan,lastResult,lastResponse:'Slot summary',responseBase:'Slot summary'});
  const follow={...base,text:'show all',rawText:'show all',messageTs:'943.5',requestId:'REQ-P043-RUN',logicalResponseId:'LR-P043-RUN',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'943.6'};}};
  assert.equal(await resultFollowup.match(follow),true);
  const out=await resultFollowup.run(follow);
  assert.equal(posts.length,0,'replay recovery must not emit inline evidence or placeholder output');
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'BUSINESS_ANALYZE');
  assert.equal(follow.__responseDeferred,true);
  assert.equal(follow.__deferredRequestId,'REQ-P043-RUN');
  assert.equal(out?.deferred,true);
  const {readRuntimeValue}=await import('../src/infrastructure/durableRuntimeState.js');
  const replay=await readRuntimeValue(env,'request-pipeline:REQ-P043-RUN:plan');
  assert.equal(replay.analysis.completeList,true);
  assert.equal(replay.base_result_id,'slot-result-aug');
});

await test('show all retained-row fast path renders groups directly without replay',async()=>{
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const env=createRuntimeEnv();
  const sent=[]; env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const posts=[];
  const base={text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',channelId:'D-P043-FAST',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'943.7',requestId:'REQ-P043-FASTBASE',logicalResponseId:'LR-P043-FASTBASE',env};
  const plan={intent:'universal_analysis',question:'show rate by slot August 2026',period:{label:'August 2026'},analysis:{metrics:['show_rate'],groupBy:'slot'}};
  const lastResult={kind:'universal-analysis',title:'Slot — August 2026',resultId:'slot-result-fast',resultShape:'AGGREGATE_GROUPED',recordIds:['163','70'],fullResultRows:[
    {group:{slot:'3:00 PM CT'},group_label:'3:00 PM CT',metrics:{show_rate:{value:1,sample:1,eligiblePopulation:3}},response_ids:['163']},
    {group:{slot:'9:00 AM CT'},group_label:'9:00 AM CT',metrics:{show_rate:{value:0.75,sample:4,eligiblePopulation:18}},response_ids:['70']}
  ]};
  await saveConversationMemory(base,{previousMemory:{},activePlan:plan,lastResult,lastResponse:'Slot summary',responseBase:'Slot summary'});
  const follow={...base,text:'show all',rawText:'show all',messageTs:'943.8',requestId:'REQ-P043-FAST',logicalResponseId:'LR-P043-FAST',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'943.9'};}};
  assert.equal(await resultFollowup.match(follow),true);
  await resultFollowup.run(follow);
  assert.equal(sent.length,0,'retained rows must not enqueue heavy replay');
  assert.equal(posts.length,1);
  assert.match(posts[0],/3:00 PM CT.*Show Rate: 100%.*n=1.*coverage=33.3%/is);
  assert.match(posts[0],/9:00 AM CT.*Show Rate: 75%.*n=4.*coverage=22.2%/is);
  assert.doesNotMatch(posts[0],/Records behind|Response ID|Medium signal|Commodity specified/i);
});

await test('show all on a non-grouped prior result is claimed and fails safely instead of exposing records',async()=>{
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const env=createRuntimeEnv();
  const posts=[];
  const base={text:'How many QBOs in August 2026?',rawText:'How many QBOs in August 2026?',channelId:'D-P043-SAFE',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'943.10',requestId:'REQ-P043-SAFEBASE',logicalResponseId:'LR-P043-SAFEBASE',env};
  await saveConversationMemory(base,{previousMemory:{},activePlan:{intent:'qbo_summary',period:{label:'August 2026'}},lastResult:{kind:'qbo-summary',title:'QBO summary',resultId:'qbo-aug',resultShape:'AGGREGATE',recordIds:['1','2']},lastResponse:'2 QBOs',responseBase:'2 QBOs'});
  const follow={...base,text:'show all',rawText:'show all',messageTs:'943.11',requestId:'REQ-P043-SAFE',logicalResponseId:'LR-P043-SAFE',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'943.12'};}};
  assert.equal(await resultFollowup.match(follow),true);
  await resultFollowup.run(follow);
  assert.equal(posts.length,1);
  assert.match(posts[0],/don't have a complete grouped result to expand/i);
  assert.doesNotMatch(posts[0],/Response ID|Records behind/i);
});

function buildShowRateTruth(){
  const records=[];
  const slots=[480,510,540,570,600,630,660];
  let id=1;
  slots.forEach((minutes,index)=>{
    const denominator=index+1;
    for(let i=0;i<denominator;i+=1){
      const show=i===0;
      records.push({
        id:String(id),responseId:String(id++),kind:'Meeting',qboType:'Meeting',approved:'Yes',qboEligible:true,
        bookedDate:`2026-08-${String(2+index).padStart(2,'0')}`,qboAchievementDate:`2026-08-${String(2+index).padStart(2,'0')}`,
        actualDate:`2026-08-${String(3+index).padStart(2,'0')}`,executionDate:`2026-08-${String(3+index).padStart(2,'0')}`,
        meetingMinutes:minutes,sourceTimeZone:'CT',verdict:show?'Show':'No Show',currentStatus:show?'Show':'No Show',
        account:`Account ${index+1}`,company:`Company ${index+1}`,sdrName:'Sunil Gupta'
      });
    }
  });
  return {
    version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',
    accounts:[...new Set(records.map(r=>r.account))],accountAliases:{},people:[{sdrName:'Sunil Gupta'}],personAliases:{sunil:'Sunil Gupta'},
    qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,mappings:{},
    organization:{actors:[],byMemberId:{},accountOwnership:{},roleMembers:{TL:[],ATL:[]}},
    counts:{meetingRows:records.length,approvedMeetingQbos:records.length,ndaQbos:0,rfqQbos:0,totalEligibleQbos:records.length,callSummaries:0}
  };
}

await test('real staged replay returns complete grouped slots, persists rows, and keeps exact-record pagination separate',async()=>{
  const {saveConversationMemory,loadConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const {handleRequestPipelineMessage}=await import('../src/infrastructure/requestPipeline.js');
  const {runJarvisPipelineStage}=await import('../src/features/jarvis.js');
  const env=createRuntimeEnv();
  env.__CHUCK_TEST_TRUTH_SNAPSHOT=buildShowRateTruth();
  const sent=[]; env.CHUCK_REQUEST_PIPELINE={async send(body){sent.push(structuredClone(body));}};
  const posts=[];
  const base={
    text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',canonicalHumanText:'show rate by slot August 2026',activeInstruction:'show rate by slot August 2026',
    channelId:'D-P043-E2E',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'943.20',requestId:'REQ-P043-E2E-BASE',logicalResponseId:'LR-P043-E2E-BASE',env
  };
  const plan={
    intent:'universal_analysis',question:'show rate by slot August 2026',confidence:1,dateBasis:'execution',displayTimeZone:'America/Chicago',
    period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:[],people:[],statuses:[],
    analysis:{metrics:['show_rate'],groupBy:'slot',sortMetric:'show_rate',sortDirection:'desc',limit:10,limitExplicit:false,completeList:false,originalQuestion:'show rate by slot August 2026'},
    conversationMeta:{operation:'new_query',source:'planner'},requiredConstraints:[]
  };
  const prior={kind:'universal-analysis',title:'Slot — August 2026',resultId:'slot-result-live-shape',resultShape:'AGGREGATE_GROUPED',recordIds:env.__CHUCK_TEST_TRUTH_SNAPSHOT.allRecords.map(r=>r.id),fullResultRows:[],businessMetadata:{groupBy:'slot',metrics:['show_rate'],totalMatchedGroups:7}};
  await saveConversationMemory(base,{previousMemory:{},activePlan:plan,lastResult:prior,lastResponse:'Slot summary',responseBase:'Slot summary'});

  const showAll={...base,text:'show all',rawText:'show all',canonicalHumanText:'show all',activeInstruction:'show all',messageTs:'943.21',requestId:'REQ-P043-E2E',logicalResponseId:'LR-P043-E2E',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`943.${30+posts.length}`};}};
  assert.equal(await resultFollowup.match(showAll),true);
  const deferred=await resultFollowup.run(showAll);
  assert.equal(deferred?.deferred,true);
  assert.equal(posts.length,0);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'BUSINESS_ANALYZE');

  const hooks={
    async runJarvisPipelineStage(stage,context,payload){
      context.__testPostSlackMessage=async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`943.${30+posts.length}`};};
      return runJarvisPipelineStage(stage,context,payload);
    }
  };
  const analyze=sent.shift();
  await handleRequestPipelineMessage(analyze,env,{},hooks);
  assert.equal(sent.length,1);
  assert.equal(sent[0].type,'BUSINESS_PRESENT');
  const present=sent.shift();
  await handleRequestPipelineMessage(present,env,{},hooks);
  assert.equal(posts.length,1);
  const expanded=posts[0].text;
  for(const label of ['8:00 AM CT','8:30 AM CT','9:00 AM CT','9:30 AM CT','10:00 AM CT','10:30 AM CT','11:00 AM CT']) assert.match(expanded,new RegExp(label.replace(':','\\:')));
  assert.match(expanded,/Show Rate: recorded 100\.0% \(n=1; coverage=100\.0% of 1 eligible\)/i);
  assert.match(expanded,/Show Rate: recorded 14\.3% \(n=7; coverage=100\.0% of 7 eligible\)/i);
  assert.doesNotMatch(expanded,/Records behind:|Medium signal|Commodity specified|Response ID\s+\d+/i);

  const memoryAfterReplay=await loadConversationMemory({...base,requestId:'REQ-P043-MEM',messageTs:'943.40'});
  assert.equal(memoryAfterReplay.lastResult.resultShape,'AGGREGATE_GROUPED');
  assert.equal(memoryAfterReplay.lastResult.fullResultRows.length,7);
  assert.equal(memoryAfterReplay.activePlan.analysis.completeList,true);

  const queueCountBeforeFast=sent.length;
  const postsBeforeFast=posts.length;
  const fast={...base,text:'show all',rawText:'show all',messageTs:'943.41',requestId:'REQ-P043-FAST2',logicalResponseId:'LR-P043-FAST2',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`943.${40+posts.length}`};}};
  assert.equal(await resultFollowup.match(fast),true);
  await resultFollowup.run(fast);
  assert.equal(sent.length,queueCountBeforeFast,'second show all must use stored rows without replay');
  assert.equal(posts.length,postsBeforeFast+1);
  assert.match(posts.at(-1).text,/8:00 AM CT.*Show Rate: 100%/is);
  assert.match(posts.at(-1).text,/11:00 AM CT.*Show Rate: 14\.3%/is);
  assert.doesNotMatch(posts.at(-1).text,/Records behind:|Response ID\s+\d+/i);

  const exact={...base,text:'which exact records?',rawText:'which exact records?',messageTs:'943.42',requestId:'REQ-P043-EXACT',logicalResponseId:'LR-P043-EXACT',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`943.${50+posts.length}`};}};
  assert.equal(await resultFollowup.match(exact),true);
  await resultFollowup.run(exact);
  assert.match(posts.at(-1).text,/Records behind:/i);
  assert.match(posts.at(-1).text,/showing 1–20/i);
  assert.match(posts.at(-1).text,/Response ID: 1|Response ID 1/i);

  const next={...base,text:'next 20',rawText:'next 20',messageTs:'943.43',requestId:'REQ-P043-NEXT',logicalResponseId:'LR-P043-NEXT',__testPostSlackMessage:async(_t,_c,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`943.${60+posts.length}`};}};
  assert.equal(await resultFollowup.match(next),true);
  await resultFollowup.run(next);
  assert.match(posts.at(-1).text,/showing 21–28/i);
});

await test('p0.4.3 behavior and CPU queue contract remain valid in p0.5 successor',async()=>{
  const fs=(await import('node:fs')).default;
  const {CHUCK_VERSION}=await import('../src/config.js');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  const wrangler=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.ok(['3.9.97-ph1p0.4.3','3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.4.3','3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.4.3','3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.ok(['3.9.97-ph1p0.4.3','3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.packages[''].version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.equal(pkg.scripts['test:3.9.97-ph1p0.4.3'],'npm run test:3.9.97-ph1p0.4.2 && node tests/release-3.9.97-ph1p0.4.3.mjs');
  assert.equal(pkg.scripts['check:3.9.97-ph1p0.4.3'],'node scripts/check-syntax.mjs && node scripts/check-imports.mjs && node scripts/check-bridge-release-config.mjs && npm run test:3.9.97-ph1p0.4.3');
  assert.match(wrangler,/\"binding\"\s*:\s*\"CHUCK_REQUEST_PIPELINE\"/);
  assert.match(wrangler,/\"queue\"\s*:\s*\"chuck-request-pipeline\"/);
  assert.doesNotMatch(wrangler,/cpu_ms/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.4.3 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
