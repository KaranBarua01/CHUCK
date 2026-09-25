import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try { await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch (error) { results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function createRuntimeEnv(){
  const store=new Map();
  const namespace={
    getByName(name){
      return {async fetch(url,init={}){
        const method=String(init.method||'GET').toUpperCase();
        const pathname=new URL(url).pathname;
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
          if(method==='DELETE'){ store.delete(name); return Response.json({ok:true}); }
        }
        if(pathname==='/infra/claim' && method==='POST'){
          const duplicate=store.has(name);
          if(!duplicate) store.set(name,{claimed:true});
          return Response.json({claimed:!duplicate,duplicate});
        }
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
        if(pathname==='/infra/timeline'){
          if(method==='POST') return Response.json({ok:true});
          return Response.json({entry:null},{status:404});
        }
        if(pathname==='/infra/learning' && method==='GET') return Response.json({registry:null});
        if(pathname==='/infra/learning' && method==='POST') return Response.json({ok:true,entry:{id:'x'}});
        return Response.json({error:'unsupported',pathname,method},{status:405});
      }};
    }
  };
  return {CONVERSATION_STATE:namespace,SLACK_BOT_TOKEN:'xoxb-test',__store:store};
}

await test('Cancelled correction zero-result wording names the raw Cancelled subset, not canonical No Show', async()=>{
  const {buildZeroResultText}=await import('../src/presentation/responseQuality.js');
  const result={kind:'meeting-search',recordIds:[],rows:[],summary:'0 meetings; None.'};
  const plan={intent:'meeting_search',statuses:['No Show'],rawVerdictFamilies:['CANCELLED'],period:{label:'this week',startDate:'2026-09-13',endDate:'2026-09-19'}};
  assert.equal(buildZeroResultText(result,plan),'No Cancelled meetings found this week.');
});

await test('live call-insight receives complete High Medium Low and positive-negative statistics', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const rows=[
    {callSignals:{level:'Medium',positiveSignals:[{key:'a'},{key:'b'}],negativeSignals:[]}},
    {callSignals:{level:'Medium',positiveSignals:[{key:'c'}],negativeSignals:[{key:'n1'}]}},
    {callSignals:{level:'Low',positiveSignals:[],negativeSignals:[{key:'n2'}]}}
  ];
  const result={kind:'call-insight',recordIds:['1','2','3'],rows,metadata:{high:[],medium:rows.slice(0,2)}};
  const out=buildQualityResponse({baseText:'Call-summary intelligence — September 2026\nInformation requested appeared in 1 call summaries.',result,plan:{intent:'call_insight'}});
  assert.match(out.text,/Signal mix:\s*0 High · 2 Medium · 1 Low/i);
  assert.match(out.text,/Evidence mix:\s*3 positive signal tags? · 2 negative signal tags?/i);
  assert.match(out.text,/1 call summary\b/i);
  assert.doesNotMatch(out.text,/1 call summaries/i);
});

await test('Jarvis stores the final P0 quality answer as immutable responseBase for later transforms', async()=>{
  const {default:jarvis}=await import('../src/features/jarvis.js');
  const {loadConversationMemory}=await import('../src/memory/conversation.js');
  const env=createRuntimeEnv();
  const records=[{id:'1',responseId:'1',qboEligible:true,qboType:'Meeting',qboAchievementDate:'2026-08-05',qboExecutionDate:'2026-08-06',bookedDate:'2026-08-05',actualDate:'2026-08-06',account:'Equimin',sdrName:'Sunil Gupta',company:'Company 1',ownership:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'},sdr:{name:'Sunil Gupta'}}}];
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',accounts:['Equimin'],accountAliases:{equimin:'Equimin'},people:[{sdrName:'Sunil Gupta'}],personAliases:{sunil:'Sunil Gupta'},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{equimin:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'}}}},counts:{meetingRows:1,approvedMeetingQbos:1,ndaQbos:0,rfqQbos:0,totalEligibleQbos:1,callSummaries:0}};
  const posts=[];
  const context={text:'How many QBOs did Equimin achieve in August 2026?',rawText:'How many QBOs did Equimin achieve in August 2026?',canonicalHumanText:'How many QBOs did Equimin achieve in August 2026?',activeInstruction:'How many QBOs did Equimin achieve in August 2026?',requestId:'REQ-P03-BASE',eventId:'EV-P03-BASE',messageTs:'800.1',channelId:'D397P03',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'reply-p03',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`p03.${posts.length}`};}};
  await jarvis.run(context);
  const memory=await loadConversationMemory(context);
  assert.match(posts[0].text,/Meetings made up/i);
  assert.match(memory.responseBase,/Meetings made up/i);
  assert.match(memory.lastResponse,/Meetings made up/i);
});

await test('More detail keeps resolved month and normalized singular nouns from the P0 response contract', async()=>{
  const {transformLastResponse}=await import('../src/conversation/responseIntelligence.js');
  const source='Ojas Singh had *6 QBOs* in August 2026.\n5 Meetings · 1 NDA · 0 RFQs';
  const memory={
    responseBase:source,lastResponse:source,
    activePlan:{intent:'qbo_summary',people:['Ojas Singh'],period:{kind:'month',label:'last month',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['1'],basis:{period:{kind:'month',label:'last month',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'achievement'},scope:{people:['Ojas Singh']},businessMetadata:{total:6,meeting:5,nda:1,rfq:0,byType:[{name:'Meeting',count:5},{name:'NDA',count:1}]}}
  };
  const out=await transformLastResponse({request:{mode:'deeper'},memory,env:{},snapshot:null});
  assert.match(out,/Period:\s*August 2026/i);
  assert.doesNotMatch(out,/Period:\s*last month/i);
  assert.doesNotMatch(out,/1 NDAs/i);
});

await test('show-all grouped show-rate expansion retains sample size and coverage credibility', async()=>{
  const {renderStoredBusinessExpansion}=await import('../src/intelligence/resultContext.js');
  const text=renderStoredBusinessExpansion({lastResult:{title:'Slot analysis — Show Rate (August 2026)',fullResultRows:[{group:{slot:'9:00 AM CT'},group_label:'9:00 AM CT',metrics:{show_rate:{value:0.75,sample:4,eligiblePopulation:18}}}]}});
  assert.match(text,/Show Rate:\s*75%/i);
  assert.match(text,/n=4/i);
  assert.match(text,/coverage=22\.2% of 18 eligible/i);
});

await test('typed next 20 is recognized and advances retained evidence from records 1-20 to 21-40', async()=>{
  const {default:resultFollowup}=await import('../src/features/resultFollowup.js');
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const env=createRuntimeEnv();
  const records=Array.from({length:45},(_,i)=>({id:String(i+1),responseId:String(i+1),qboEligible:true,qboType:'Meeting',bookedDate:'2026-08-01',actualDate:'2026-08-02',qboAchievementDate:'2026-08-01',qboExecutionDate:'2026-08-02',account:`A${i+1}`,company:`Company ${i+1}`,sdrName:'Sunil Gupta'}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),accounts:[],accountAliases:{},people:[],personAliases:{},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{}},counts:{meetingRows:45,approvedMeetingQbos:45,ndaQbos:0,rfqQbos:0,totalEligibleQbos:45,callSummaries:0}};
  const base={env,teamId:'T397',channelId:'D397PAGE',userId:'U397',actorId:'U397',requestId:'REQ-P03-SEED',eventId:'EV-P03-SEED',messageTs:'810.1',text:'which exact records?'};
  await saveConversationMemory(base,{previousMemory:{},activePlan:{intent:'qbo_summary',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'achievement'},lastResult:{kind:'qbo-summary',title:'QBO summary — August 2026',recordIds:records.map(r=>r.id),rows:records,metadata:{total:45,meeting:45,nda:0,rfq:0}},lastResponse:'*Records behind: QBO summary — August 2026*\n45 records matched · showing 1–20.',responseBase:'45 QBOs in August 2026.',responseMode:'record-drilldown'});
  const posts=[];
  const context={...base,text:'next 20',rawText:'next 20',canonicalHumanText:'next 20',activeInstruction:'next 20',requestId:'REQ-P03-NEXT',eventId:'EV-P03-NEXT',messageTs:'810.2',logicalResponseId:'reply-p03-next',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`next.${posts.length}`};}};
  assert.equal(await resultFollowup.match(context),true);
  await resultFollowup.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/showing 21–40/i);
  assert.match(posts[0].text,/Response ID 21/i);
  assert.match(posts[0].text,/Response ID 40/i);
  assert.doesNotMatch(posts[0].text,/Response ID 1\b/);
});

await test('typed previous 20 returns from records 21-40 to 1-20', async()=>{
  const {default:resultFollowup}=await import('../src/features/resultFollowup.js');
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const env=createRuntimeEnv();
  const records=Array.from({length:45},(_,i)=>({id:String(i+1),responseId:String(i+1),qboEligible:true,qboType:'Meeting',bookedDate:'2026-08-01',actualDate:'2026-08-02',qboAchievementDate:'2026-08-01',qboExecutionDate:'2026-08-02',account:`A${i+1}`,company:`Company ${i+1}`,sdrName:'Sunil Gupta'}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),accounts:[],accountAliases:{},people:[],personAliases:{},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{}},counts:{meetingRows:45,approvedMeetingQbos:45,ndaQbos:0,rfqQbos:0,totalEligibleQbos:45,callSummaries:0}};
  const base={env,teamId:'T397',channelId:'D397PAGE2',userId:'U397',actorId:'U397',requestId:'REQ-P03-SEED2',eventId:'EV-P03-SEED2',messageTs:'820.1',text:'next 20'};
  await saveConversationMemory(base,{previousMemory:{},activePlan:{intent:'qbo_summary',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'achievement'},lastResult:{kind:'qbo-summary',title:'QBO summary — August 2026',recordIds:records.map(r=>r.id),rows:records,metadata:{total:45,meeting:45,nda:0,rfq:0}},lastResponse:'*Records behind: QBO summary — August 2026*\n45 records matched · showing 21–40.',responseBase:'45 QBOs in August 2026.',responseMode:'record-drilldown'});
  const posts=[];
  const context={...base,text:'previous 20',rawText:'previous 20',canonicalHumanText:'previous 20',activeInstruction:'previous 20',requestId:'REQ-P03-PREV',eventId:'EV-P03-PREV',messageTs:'820.2',logicalResponseId:'reply-p03-prev',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`prev.${posts.length}`};}};
  assert.equal(await resultFollowup.match(context),true);
  await resultFollowup.run(context);
  assert.match(posts[0].text,/showing 1–20/i);
  assert.match(posts[0].text,/Response ID 1\b/i);
  assert.match(posts[0].text,/Response ID 20\b/i);
});

await test('detailed diagnostics declare P0 follow-up coverage for the live failures', async()=>{
  const diagnostics=await import('../src/diagnostics/engine.js');
  assert.equal(typeof diagnostics.phase1P0DiagnosticCoverage,'function');
  const coverage=diagnostics.phase1P0DiagnosticCoverage();
  const ids=coverage.map(item=>item.id);
  for (const id of ['P0-RESP-001','P0-RESP-002','P0-RESP-003','P0-RESP-004','P0-RESP-005']) assert.ok(ids.includes(id),id);
});

await test('3.9.97-ph1p0.3 release behavior remains valid in approved p0.3.1 successor', async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.3','3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.3','3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.3','3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.3 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
