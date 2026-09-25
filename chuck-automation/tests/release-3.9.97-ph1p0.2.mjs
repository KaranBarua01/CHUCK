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

function qboResult(total=204){
  return {
    kind:'qbo-summary',
    title:'QBO summary — August 2026',
    summary:`${total} QBOs`,
    recordIds:Array.from({length:total},(_,i)=>String(i+1)),
    rows:[],
    basis:{period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}},
    metadata:{total,meeting:169,nda:10,rfq:25,basePopulationCount:total,eligibleRecordCount:total,returnedRecordCount:total,displayedRecordCount:0,retainedEvidenceCount:total,validation:{ok:true,status:'PASS'}}
  };
}

function blockText(blocks=[]){
  return blocks
    .filter(block=>block?.type==='section')
    .map(block=>String(block?.text?.text||''))
    .join('\n');
}

await test('P0 QBO statistics include complete composition, not only Meeting share', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const out=buildQualityResponse({
    baseText:'*204 QBOs* in August 2026.\n169 Meetings · 10 NDAs · 25 RFQs',
    result:qboResult(),
    plan:{intent:'qbo_summary',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}},
    now:'2026-09-17T12:00:00Z'
  });
  assert.match(out.text,/Meetings.*82\.8%/i);
  assert.match(out.text,/NDAs?.*4\.9%/i);
  assert.match(out.text,/RFQs?.*12\.3%/i);
});

await test('P0 ratings include SDR-vs-TL gap when both valid samples exist', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={
    kind:'rating-insight',recordIds:Array.from({length:25},(_,i)=>String(i+1)),rows:[],
    facts:['Approved Meeting QBOs in scope: 25','SDR-rated calls: 25','Average SDR Rating: 3.04','TL-rated calls: 21','Average TL Rating: 2.67']
  };
  const out=buildQualityResponse({baseText:'Sunil Gupta — August 2026 ratings',result,plan:{intent:'rating_insight'}});
  assert.match(out.text,/gap/i);
  assert.match(out.text,/0\.37/);
});

await test('P0 signal statistics include High Medium Low mix and positive-vs-negative evidence counts', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const rows=[
    {callSignals:{level:'High',positiveSignals:[{key:'a'},{key:'b'}],negativeSignals:[]}},
    {callSignals:{level:'Medium',positiveSignals:[{key:'c'}],negativeSignals:[{key:'n1'}]}},
    {callSignals:{level:'Low',positiveSignals:[],negativeSignals:[{key:'n2'},{key:'n3'}]}}
  ];
  const result={kind:'meeting-signal-search',recordIds:['1','2','3'],rows,metadata:{levels:{High:1,Medium:1,Low:1}}};
  const out=buildQualityResponse({baseText:'3 signal-based meetings matched in September 2026.',result,plan:{intent:'meeting_signal_search'}});
  assert.match(out.text,/High.*1/i);
  assert.match(out.text,/Medium.*1/i);
  assert.match(out.text,/(?:Low.*1|1.*Low)/i);
  assert.match(out.text,/3 positive/i);
  assert.match(out.text,/3 negative/i);
});

await test('P0 QBO comparison adds safe deterministic delta language', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={
    kind:'qbo-comparison',recordIds:['1'],rows:[],
    basis:{period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},comparisonPeriod:{label:'July 2026',startDate:'2026-07-01',endDate:'2026-07-31'}},
    metadata:{comparisonDimension:'period',totalChange:{current:20,previous:15,delta:5},currentPace:0.65,previousPace:0.48}
  };
  const out=buildQualityResponse({baseText:'*QBO comparison*\nAugust 2026: 20\nJuly 2026: 15',result,plan:{intent:'qbo_compare'}});
  assert.match(out.text,/5 more QBOs|\+5 QBOs|net change.*5/i);
  assert.match(out.text,/33\.3%/i);
});

await test('P0 formatting normalizes resolved relative periods and singular business nouns', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={kind:'qbo-summary',recordIds:['1'],rows:[],metadata:{total:1,meeting:1,nda:1,rfq:1}};
  const plan={intent:'qbo_summary',period:{kind:'month',label:'last month',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const out=buildQualityResponse({baseText:'Ojas Singh had *1 QBOs* in last month.\n1 Meetings · 1 NDAs · 1 RFQs',result,plan,now:'2026-09-17T12:00:00Z'});
  assert.match(out.text,/August 2026/);
  assert.doesNotMatch(out.text,/\blast month\b/i);
  assert.match(out.text,/1 QBO\b/);
  assert.match(out.text,/1 Meeting\b/);
  assert.match(out.text,/1 NDA\b/);
  assert.match(out.text,/1 RFQ\b/);
  assert.doesNotMatch(out.text,/1 QBOs|1 Meetings|1 NDAs|1 RFQs/);
});

await test('Jarvis P0 message renders visible answer sections together with controls', async()=>{
  const {default:jarvis}=await import('../src/features/jarvis.js');
  const env=createRuntimeEnv();
  const records=[{id:'1',responseId:'1',qboEligible:true,qboType:'Meeting',qboAchievementDate:'2026-08-05',qboExecutionDate:'2026-08-06',bookedDate:'2026-08-05',actualDate:'2026-08-06',account:'Equimin',sdrName:'Sunil Gupta',company:'Company 1',ownership:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'},sdr:{name:'Sunil Gupta'}}}];
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'3.9.96.5',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',accounts:['Equimin'],accountAliases:{equimin:'Equimin'},people:[{sdrName:'Sunil Gupta'}],personAliases:{sunil:'Sunil Gupta'},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{equimin:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'}}}},counts:{meetingRows:1,approvedMeetingQbos:1,ndaQbos:0,rfqQbos:0,totalEligibleQbos:1,callSummaries:0}};
  const posts=[];
  const context={text:'How many QBOs did Equimin achieve in August 2026?',rawText:'How many QBOs did Equimin achieve in August 2026?',canonicalHumanText:'How many QBOs did Equimin achieve in August 2026?',activeInstruction:'How many QBOs did Equimin achieve in August 2026?',requestId:'REQ-P02-JARVIS',eventId:'EV-P02-JARVIS',messageTs:'700.1',channelId:'D397J',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'reply-p02',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`p02.${posts.length}`};}};
  await jarvis.run(context);
  assert.equal(posts.length,1);
  const blocks=posts[0].options.blocks||[];
  assert.equal(blocks.at(-1)?.type,'actions');
  assert.ok(blocks.some(block=>block.type==='section'),'P0 message must include at least one visible section block');
  assert.match(blockText(blocks),/QBO/i);
  assert.match(blockText(blocks),/Equimin|1 QBO/i);
});

await test('Response ID P0 message renders compact summary and controls in the same Block Kit message', async()=>{
  const feature=(await import('../src/features/responseId.js')).default;
  const record={id:'405',responseId:'405',qboType:'Meeting',kind:'Meeting',qboEligible:true,account:'Orion',company:'Cook Compression',sdrName:'Sunil Gupta',prospectName:'Siria',jobTitle:'Purchasing Supervisor',prospectEmail:'secret@example.com',phoneNumber:'+1 555 555 1212',bookedDate:'2026-09-10',actualDate:'2026-09-18',meetingMinutes:660,sourceTimeZone:'America/Chicago',approved:'Yes',sdrRating:3,callSummary:'The prospect discussed pricing and coating requirements and agreed to a meeting.',ownership:{sdr:{name:'Sunil Gupta'},coe:{owner:'Vindhya'},apm:{owner:'Benson'}},canonical:{schema_version:'test',identity:{response_id:'405',qbo_type:'Meeting',source_sheet:'QBO Form',source_ref:'QBO Form · Response ID 405'},account:{client_account:'Orion',prospect_company:'Cook Compression'},ownership:{sdr:{name:'Sunil Gupta'},coe:{name:'Vindhya'},apm:{name:'Benson'},current_tl:{name:'Pranil P'},recorded_tl:{name:'Aditya H'},atl:{name:'Karan P'},resolution_source:{coe:'canonical_record'}},meeting:{booked_date:'2026-09-10',actual_date:'2026-09-18',time_minutes:660,timezone:'America/Chicago',canonical_outcome:'UNRESOLVED',operational_status:'Pending'},qualification:{signal:'High',sdr_rating:3},evidence:{call_summary:'The prospect discussed pricing and coating requirements and agreed to a meeting.'},lineage:{qbo_eligible:true,qbo_achievement_date:'2026-09-10',qbo_execution_date:'2026-09-18'}}};
  const env=createRuntimeEnv();
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:[record],meetings:[record],qbos:[record],nonMeetingQbos:[],accounts:['Orion'],people:[{sdrName:'Sunil Gupta'}],organization:{},counts:{}};
  const posts=[];
  const context={text:'Response ID 405',requestId:'REQ-RID-P02',eventId:'EV-RID-P02',messageTs:'701.1',channelId:'D397RID',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'rid-p02',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`rid.${posts.length}`};}};
  await feature.run(context);
  assert.equal(posts.length,1);
  const blocks=posts[0].options.blocks||[];
  assert.equal(blocks.at(-1)?.type,'actions');
  assert.match(blockText(blocks),/Response ID 405/);
  assert.match(blockText(blocks),/Cook Compression/);
  assert.match(blockText(blocks),/Pending/);
});

await test('Evidence pagination renders record page text inside blocks together with Previous and Next controls', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const ids=Array.from({length:204},(_,i)=>String(i+1));
  const records=ids.map(id=>({id,responseId:id,qboType:'Meeting',kind:'Meeting',account:`Account ${id}`,company:`Company ${id}`,sdrName:'Sunil Gupta',qboAchievementDate:'2026-08-01',actualDate:'2026-08-02'}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:records,meetings:records,qbos:records,nonMeetingQbos:[],accounts:[],people:[],organization:{},counts:{}};
  const base={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-PAGE-P02',messageTs:'702.1'};
  const envelope=prepareAnswerEnvelope(base,{plan:{intent:'qbo_summary',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}},result:qboResult(204),response:'204 QBOs',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const next=await createResponseActionToken(base,envelope,{kind:'page_next',label:'Next 20',instruction:'next evidence page',readOnly:true,params:{offset:20,pageSize:20}});
  const posts=[];
  await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U397'},channel:{id:'D397'},container:{channel_id:'D397',message_ts:'702.2'},action_ts:'702.3',actions:[{action_id:'chuck_response_action_page_next_1',value:next.actionToken}]},env,{postSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`page.${posts.length}`};},postEphemeral:async()=>({ok:true}),runIntent:async()=>{throw new Error('pagination must not recalculate truth');}});
  assert.equal(posts.length,1);
  const blocks=posts[0].options.blocks||[];
  assert.equal(blocks.at(-1)?.type,'actions');
  const visible=blockText(blocks);
  assert.match(visible,/showing 21[–-]40/i);
  assert.match(visible,/Response ID 21\b/);
  assert.match(visible,/Response ID 40\b/);
  assert.ok(blocks.at(-1).elements.some(x=>/Previous 20/i.test(x?.text?.text||'')));
  assert.ok(blocks.at(-1).elements.some(x=>/Next 20/i.test(x?.text?.text||'')));
});

await test('Long P0 answer body is split into Slack-safe section blocks before the actions block', async()=>{
  const {buildAnswerMessageBlocks}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const context={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397'};
  const envelope={answerId:'ans-long',workspaceId:'T397',channelId:'D397',requesterId:'U397'};
  const descriptors=[{kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true}];
  const text=Array.from({length:80},(_,i)=>`Line ${i+1}: ${'x'.repeat(70)}`).join('\n');
  const blocks=await buildAnswerMessageBlocks(context,envelope,text,descriptors);
  const sections=blocks.filter(x=>x.type==='section');
  assert.ok(sections.length>1,'long answer should split into multiple section blocks');
  assert.ok(sections.every(x=>String(x.text?.text||'').length<=2900));
  assert.equal(blocks.at(-1)?.type,'actions');
  assert.match(blockText(blocks),/Line 1:/);
  assert.match(blockText(blocks),/Line 80:/);
});

await test('3.9.97-ph1p0.2 release behavior remains valid in approved p0.3 successor', async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.2','3.9.97-ph1p0.3','3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.2','3.9.97-ph1p0.3','3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  const suffix=pkg.version;
  assert.equal(pkg.scripts.test,`npm run test:${suffix}`);
  assert.equal(pkg.scripts.check,`npm run check:${suffix}`);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.2 RED/GREEN focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
