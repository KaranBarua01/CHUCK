import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
        if(pathname==='/infra/claim' && method==='POST'){
          const duplicate=store.has(name);
          if(!duplicate) store.set(name,{claimed:true});
          return Response.json({claimed:!duplicate,duplicate});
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
  const ids=Array.from({length:total},(_,i)=>String(i+1));
  return {
    kind:'qbo-summary',title:'QBO summary — August 2026',summary:`${total} QBOs: 169 Meetings, 10 NDAs, 25 RFQs.`,
    recordIds:ids,rows:[],basis:{dateBasisLabel:'QBO achievement / Booked Date',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}},
    metadata:{total,meeting:169,nda:10,rfq:25,basePopulationCount:total,eligibleRecordCount:total,returnedRecordCount:total,displayedRecordCount:0,retainedEvidenceCount:total,validation:{ok:true,status:'PASS'}}
  };
}

await test('formatters present human percentages counts and resolved periods', async()=>{
  const {formatPercent,formatCount,formatResolvedPeriod,formatMetricValue}=await import('../src/presentation/formatters.js');
  assert.equal(formatPercent(1),'100%');
  assert.equal(formatPercent(0.75),'75%');
  assert.equal(formatPercent(0.667),'66.7%');
  assert.equal(formatCount(1,'NDA','NDAs'),'1 NDA');
  assert.equal(formatCount(2,'NDA','NDAs'),'2 NDAs');
  assert.equal(formatResolvedPeriod({startDate:'2026-08-01',endDate:'2026-08-31',label:'last month'}),'August 2026');
  assert.equal(formatMetricValue('show_rate',0.75),'75%');
});

await test('quality response adds deterministic QBO composition and pace conversationally', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result=qboResult();
  const plan={intent:'qbo_summary',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:[],people:[],qboTypes:[]};
  const out=buildQualityResponse({baseText:'*204 QBOs* in August 2026.\n169 Meetings · 10 NDAs · 25 RFQs',result,plan});
  assert.match(out.text,/82\.8%/);
  assert.match(out.text,/6\.6 QBOs per calendar day/i);
  assert.ok(out.actionDescriptors.length>=3);
});

await test('QBO pace uses elapsed days for an in-progress period and natural singular wording', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={kind:'qbo-summary',recordIds:['1'],metadata:{total:1,meeting:1,nda:0,rfq:0}};
  const plan={intent:'qbo_summary',period:{kind:'month',label:'September 2026',startDate:'2026-09-01',endDate:'2026-09-30'}};
  const out=buildQualityResponse({baseText:'*1 QBO* in September 2026.',result,plan,now:'2026-09-17T12:00:00Z'});
  assert.match(out.text,/100% of the 1 QBO\./);
  assert.doesNotMatch(out.text,/the 1 QBOs/i);
  assert.match(out.text,/per calendar day so far/i);
  assert.match(out.text,/0\.1 QBOs? per calendar day so far/i);
});

await test('show-rate statistic is phrased conversationally', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={kind:'universal-analysis',rows:[{group:'9:00 AM CT',metrics:{show_rate:0.75,show_count:3,no_show_count:1,outcome_eligible:18}}],metadata:{groupBy:'slot',metrics:['show_rate']}};
  const out=buildQualityResponse({baseText:'9:00 AM CT — Show Rate: 75%',result,plan:{intent:'universal_analysis'}});
  assert.match(out.text,/9:00 AM CT has a 75% recorded show rate/i);
});


await test('show-rate credibility keeps sample size and low-coverage caveat', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={kind:'universal-analysis',title:'Slot — August 2026',rows:[{group:'9:00 AM CT',metrics:{show_rate:0.75,show_count:3,no_show_count:1,outcome_eligible:18}}],metadata:{groupBy:'slot',metrics:['show_rate']}};
  const plan={intent:'universal_analysis',analysis:{groupBy:'slot',metrics:['show_rate']},period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const out=buildQualityResponse({baseText:'9:00 AM CT — Show Rate: recorded 75.0% (n=4; coverage=22.2% of 18 eligible)',result,plan});
  assert.match(out.text,/3 Shows from 4 recorded outcomes/i);
  assert.match(out.text,/4 of 18 eligible meetings/i);
  assert.match(out.text,/coverage is limited/i);
});

await test('very small show-rate samples are explicitly caveated', async()=>{
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const result={kind:'universal-analysis',rows:[{group:'3:00 PM CT',metrics:{show_rate:1,show_count:1,no_show_count:0,outcome_eligible:3}}],metadata:{groupBy:'slot',metrics:['show_rate']}};
  const plan={intent:'universal_analysis',analysis:{groupBy:'slot',metrics:['show_rate']},period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const out=buildQualityResponse({baseText:'3:00 PM CT — Show Rate: 100%',result,plan});
  assert.match(out.text,/very small sample/i);
});

await test('zero-result language names absent status and scope', async()=>{
  const {buildZeroResultText}=await import('../src/presentation/responseQuality.js');
  const result={kind:'meeting-search',recordIds:[],rows:[],summary:'0 meetings; None.'};
  const plan={intent:'meeting_search',statuses:['Cancelled'],period:{label:'this week',startDate:'2026-09-13',endDate:'2026-09-19'}};
  assert.equal(buildZeroResultText(result,plan),'No Cancelled meetings found this week.');
});

await test('action policy uses two buttons plus More menu and read-only kinds only', async()=>{
  const {actionDescriptorsForResult}=await import('../src/presentation/responseQuality.js');
  const actions=actionDescriptorsForResult(qboResult(),{intent:'qbo_summary',period:{label:'August 2026'}});
  assert.equal(actions[0].kind,'more_detail');
  assert.equal(actions[1].kind,'exact_records');
  assert.ok(actions.some(x=>x.menuOnly===true));
  assert.ok(actions.every(x=>x.readOnly===true));
  assert.ok(actions.every(x=>!/post|cleaner|db|delete|admin|upload|write/i.test(x.kind)));
});

await test('P0 action descriptors advertise only proven existing follow-up grammar', async()=>{
  const {actionDescriptorsForResult}=await import('../src/presentation/responseQuality.js');
  const qbo=actionDescriptorsForResult(qboResult(),{intent:'qbo_summary',period:{label:'August 2026'}});
  assert.deepEqual(qbo.map(x=>x.instruction),['more detail','which exact records?','break that down by account','now by SDR','why this answer?']);

  const rating=actionDescriptorsForResult({kind:'rating-insight',recordIds:['1']},{intent:'rating_insight'});
  assert.deepEqual(rating.map(x=>x.instruction),['break that down by account','which exact records?','why this answer?']);

  const signal=actionDescriptorsForResult({kind:'meeting-signal-search',recordIds:['1']},{intent:'meeting_signal_search'});
  assert.deepEqual(signal.map(x=>x.instruction),['which exact records?','only positives','only concerns','more detail']);

  const slot=actionDescriptorsForResult({kind:'slot-search',recordIds:[]},{intent:'slot_search'});
  assert.deepEqual(slot.map(x=>x.instruction),['more detail','why this answer?']);
});


await test('opaque action tokens store no business payload and enforce requester channel expiry', async()=>{
  const {createResponseActionToken,loadResponseActionToken,validateResponseAction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const context={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',threadTs:'',messageTs:'100.1'};
  const envelope={answerId:'ans_397',workspaceId:'T397',channelId:'D397',requesterId:'U397',planSnapshot:{intent:'qbo_summary'},resultSnapshot:{kind:'qbo-summary'}};
  const descriptor={kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true};
  const stored=await createResponseActionToken(context,envelope,descriptor,3600);
  assert.match(stored.actionToken,/^[A-Za-z0-9_-]+$/);
  assert.ok(stored.actionToken.length<=120);
  assert.doesNotMatch(stored.actionToken,/Equimin|qbo/i);
  const loaded=await loadResponseActionToken(env,stored.actionToken);
  assert.equal(loaded.answerId,'ans_397');
  assert.equal(loaded.instruction,'more detail');
  assert.equal(validateResponseAction(loaded,{workspaceId:'T397',channelId:'D397',userId:'U397'}).ok,true);
  assert.equal(validateResponseAction(loaded,{workspaceId:'T397',channelId:'D397',userId:'OTHER'}).ok,false);
  assert.equal(validateResponseAction({...loaded,expiresAt:Date.now()-1},{workspaceId:'T397',channelId:'D397',userId:'U397'}).ok,false);
});

await test('Block Kit exposes two visible buttons plus More select with opaque values', async()=>{
  const {buildAnswerActionBlocks}=await import('../src/integrations/slack/responseActions.js');
  const {actionDescriptorsForResult}=await import('../src/presentation/responseQuality.js');
  const env=createRuntimeEnv();
  const context={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',threadTs:'',messageTs:'100.1'};
  const envelope={answerId:'ans_397_blocks',workspaceId:'T397',channelId:'D397',requesterId:'U397'};
  const blocks=await buildAnswerActionBlocks(context,envelope,actionDescriptorsForResult(qboResult(),{intent:'qbo_summary'}));
  assert.equal(blocks.length,1);
  const elements=blocks[0].elements;
  assert.equal(elements.filter(x=>x.type==='button').length,2);
  assert.equal(elements.filter(x=>x.type==='static_select').length,1);
  for(const element of elements){
    if(element.type==='button') assert.doesNotMatch(element.value,/more detail|exact records|qbo/i);
    if(element.type==='static_select') for(const option of element.options) assert.doesNotMatch(option.value,/compare|account|SDR|qbo/i);
  }
});

await test('evidence pagination returns stable 20-record pages for 204 ids', async()=>{
  const {pageEvidenceIds,EVIDENCE_PAGE_SIZE}=await import('../src/intelligence/evidencePagination.js');
  const ids=Array.from({length:204},(_,i)=>String(i+1));
  assert.equal(EVIDENCE_PAGE_SIZE,20);
  const page1=pageEvidenceIds(ids,0);
  assert.deepEqual(page1.ids,ids.slice(0,20));
  assert.equal(page1.start,1); assert.equal(page1.end,20); assert.equal(page1.total,204); assert.equal(page1.hasNext,true); assert.equal(page1.hasPrevious,false);
  const page2=pageEvidenceIds(ids,20);
  assert.deepEqual(page2.ids,ids.slice(20,40));
  assert.equal(page2.start,21); assert.equal(page2.end,40); assert.equal(page2.hasPrevious,true);
});

await test('compact drill-down AnswerEnvelope does not persist 204 raw record objects', async()=>{
  const {prepareAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const context={teamId:'T397',channelId:'D397',userId:'U397',requestId:'REQ397',messageTs:'200.1'};
  const ids=Array.from({length:204},(_,i)=>String(i+1));
  const rows=ids.map(id=>({id,responseId:id,account:`Account ${id}`,company:`Company ${id}`,callSummary:'x'.repeat(5000)}));
  const result={kind:'record-drilldown',title:'Records behind: QBO summary — August 2026',summary:'204 QBOs',recordIds:ids,rows,metadata:{basePopulationCount:204,eligibleRecordCount:204,returnedRecordCount:204,displayedRecordCount:20,retainedEvidenceCount:204,validation:{ok:true,status:'PASS'}}};
  const plan={intent:'drilldown_last',dateBasis:'achievement',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const envelope=prepareAnswerEnvelope(context,{plan,result,response:'204 records matched · showing 1–20.',validation:{ok:true,status:'PASS'}});
  const serialized=JSON.stringify(envelope);
  assert.ok(Buffer.byteLength(serialized,'utf8')<64*1024,`envelope too large: ${Buffer.byteLength(serialized,'utf8')}`);
  assert.equal(envelope.evidenceResponseIds.length,204);
  assert.ok((envelope.resultSnapshot?.rows||[]).length<=20);
  assert.doesNotMatch(serialized,/'callSummary":"x{100}/);
});

await test('Response ID compact summary hides machine/contact detail while keeping operational fields', async()=>{
  const {buildCompactResponseIdSummary}=await import('../src/presentation/responseQuality.js');
  const payload={identity:{response_id:'405'},account:{client_account:'Orion',company:'Cook Compression'},prospect:{name:'Siria',job_title:'Purchasing Supervisor',email:'secret@example.com',phone:'+1 555 555 1212'},ownership:{sdr:{name:'Sunil Gupta'},resolution_source:{coe:'canonical_record'}},meeting:{actual_date:'2026-09-18',meeting_time:'11:00 AM',time_zone:'America/Chicago',operational_status:'Pending'},qualification:{signal:'High',sdr_rating:'3'},evidence:{call_summary:'The prospect discussed pricing and coating requirements and agreed to a meeting.'}};
  const text=buildCompactResponseIdSummary(payload);
  assert.match(text,/Response ID 405/);
  assert.match(text,/Cook Compression/);
  assert.match(text,/Sunil Gupta/);
  assert.match(text,/Pending/);
  assert.match(text,/High/);
  assert.doesNotMatch(text,/secret@example\.com|555 555 1212|canonical_record|resolution_source/i);
});


await test('stored grouped result expansion never leaks decimal show-rate representation', async()=>{
  const {renderStoredBusinessExpansion}=await import('../src/intelligence/resultContext.js');
  const text=renderStoredBusinessExpansion({lastResult:{title:'Slot analysis',fullResultRows:[{group:{slot:'9:00 AM CT'},group_label:'9:00 AM CT',metrics:{show_rate:{value:0.75,sample:4,eligiblePopulation:18}}}]}});
  assert.match(text,/Show Rate: 75%/);
  assert.doesNotMatch(text,/Show Rate: 0\.75/);
});

await test('Jarvis posts P0 action blocks on a validated QBO answer', async()=>{
  const {default:jarvis}=await import('../src/features/jarvis.js');
  const env=createRuntimeEnv();
  const records=[{id:'1',responseId:'1',qboEligible:true,qboType:'Meeting',qboAchievementDate:'2026-08-05',qboExecutionDate:'2026-08-06',bookedDate:'2026-08-05',actualDate:'2026-08-06',account:'Equimin',sdrName:'Sunil Gupta',company:'Company 1',ownership:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'},sdr:{name:'Sunil Gupta'}}}];
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'3.9.96.5',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),checkedAt:Date.now(),eTag:'test',accounts:['Equimin'],accountAliases:{equimin:'Equimin'},people:[{sdrName:'Sunil Gupta'}],personAliases:{sunil:'Sunil Gupta'},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{equimin:{coe:{owner:'Abhishek Shah'},apm:{owner:'Steve'}}}},counts:{meetingRows:1,approvedMeetingQbos:1,ndaQbos:0,rfqQbos:0,totalEligibleQbos:1,callSummaries:0}};
  const posts=[];
  const context={text:'How many QBOs did Equimin achieve in August 2026?',rawText:'How many QBOs did Equimin achieve in August 2026?',canonicalHumanText:'How many QBOs did Equimin achieve in August 2026?',activeInstruction:'How many QBOs did Equimin achieve in August 2026?',requestId:'REQ-P0-JARVIS',eventId:'EV-P0-JARVIS',messageTs:'300.1',channelId:'D397J',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'reply-p0',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`p0.${posts.length}`};}};
  await jarvis.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/QBO/i);
  const p0Blocks=posts[0].options.blocks||[];
  assert.ok(p0Blocks.some(x=>x.type==='section' && /QBO/i.test(String(x?.text?.text||''))),'visible answer text must live inside Slack blocks');
  const p0Actions=p0Blocks.find(x=>x.type==='actions');
  assert.ok(p0Actions);
  assert.equal(p0Actions.elements.filter(x=>x.type==='button').length,2);
  assert.equal(p0Actions.elements.filter(x=>x.type==='static_select').length,1);
});

await test('ordinary Response ID lookup is compact while explicit full record remains explicit', async()=>{
  const feature=(await import('../src/features/responseId.js')).default;
  const record={id:'405',responseId:'405',qboType:'Meeting',kind:'Meeting',qboEligible:true,account:'Orion',company:'Cook Compression',sdrName:'Sunil Gupta',prospectName:'Siria',jobTitle:'Purchasing Supervisor',prospectEmail:'secret@example.com',phoneNumber:'+1 555 555 1212',bookedDate:'2026-09-10',actualDate:'2026-09-18',meetingMinutes:660,sourceTimeZone:'America/Chicago',approved:'Yes',sdrRating:3,callSummary:'The prospect discussed pricing and coating requirements and agreed to a meeting.',ownership:{sdr:{name:'Sunil Gupta'},coe:{owner:'Vindhya'},apm:{owner:'Benson'}},canonical:{schema_version:'test',identity:{response_id:'405',qbo_type:'Meeting',source_sheet:'QBO Form',source_ref:'QBO Form · Response ID 405'},account:{client_account:'Orion',prospect_company:'Cook Compression'},ownership:{sdr:{name:'Sunil Gupta'},coe:{name:'Vindhya'},apm:{name:'Benson'},current_tl:{name:'Pranil P'},recorded_tl:{name:'Aditya H'},atl:{name:'Karan P'},resolution_source:{coe:'canonical_record'}},meeting:{booked_date:'2026-09-10',actual_date:'2026-09-18',time_minutes:660,timezone:'America/Chicago',canonical_outcome:'UNRESOLVED',operational_status:'Pending'},qualification:{sdr_rating:3},evidence:{call_summary:'The prospect discussed pricing and coating requirements and agreed to a meeting.'},lineage:{qbo_eligible:true,qbo_achievement_date:'2026-09-10',qbo_execution_date:'2026-09-18'}}};
  const env=createRuntimeEnv();
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:[record],meetings:[record],qbos:[record],nonMeetingQbos:[],accounts:['Orion'],people:[{sdrName:'Sunil Gupta'}],organization:{},counts:{}};
  const posts=[];
  const context={text:'Response ID 405',requestId:'REQ-RID-P0',eventId:'EV-RID-P0',messageTs:'400.1',channelId:'D397RID',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'rid-p0',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`rid.${posts.length}`};}};
  await feature.run(context);
  assert.equal(posts.length,1,'compact lookup should be one human message');
  assert.match(posts[0].text,/Response ID 405/);
  assert.match(posts[0].text,/Cook Compression/);
  assert.doesNotMatch(posts[0].text,/secret@example\.com|555 555 1212|Ownership Resolution Source|Machine payload/i);
  assert.ok(posts[0].options.blocks?.length,'compact lookup should expose follow-up controls');
});

await test('conversation memory can be bound to the exact immutable AnswerEnvelope for an action click', async()=>{
  const {loadConversationMemory}=await import('../src/memory/conversation.js');
  const envelope={answerId:'ans-old',planId:'plan-old',intent:'qbo_summary',planSnapshot:{intent:'qbo_summary',dateBasis:'achievement',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:['Equimin'],people:[],statuses:[],qboTypes:[]},resultSnapshot:{kind:'qbo-summary',title:'QBO summary — August 2026',summary:'9 QBOs',recordIds:['148','200'],rows:[]},summary:'9 QBOs in August 2026.',requestMessageTs:'500.1'};
  const context={env:createRuntimeEnv(),teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',threadTs:'',__answerBoundEnvelope:envelope};
  const memory=await loadConversationMemory(context);
  assert.equal(memory.lastAnswerId,'ans-old');
  assert.deepEqual(memory.activePlan.accounts,['Equimin']);
  assert.equal(memory.activePlan.period.label,'August 2026');
  assert.deepEqual(memory.lastResult.recordIds,['148','200']);
});

await test('validated Slack action routes from its exact AnswerEnvelope instead of mutable latest state', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const baseContext={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-A',messageTs:'501.1'};
  const result={...qboResult(9),recordIds:['148','200','160','156','225','174','178','246','275'],metadata:{...qboResult(9).metadata,total:9,meeting:6,nda:1,rfq:2,basePopulationCount:9,eligibleRecordCount:9,returnedRecordCount:9,retainedEvidenceCount:9}};
  const plan={intent:'qbo_summary',dateBasis:'achievement',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:['Equimin'],people:[],statuses:[],qboTypes:[]};
  const envelope=prepareAnswerEnvelope(baseContext,{plan,result,response:'9 QBOs in August 2026.',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(baseContext,envelope);
  const token=await createResponseActionToken(baseContext,envelope,{kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true});
  let routed=null;
  const handled=await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U397'},channel:{id:'D397'},container:{channel_id:'D397',message_ts:'501.2'},action_ts:'501.3',actions:[{action_id:'chuck_response_action',value:token.actionToken}]},env,{runIntent:async context=>{routed=context;return true;},postEphemeral:async()=>({ok:true})});
  assert.equal(handled,true);
  assert.ok(routed,'validated action must reach normal intent routing');
  assert.equal(routed.text,'more detail');
  assert.equal(routed.previousAnswerId,envelope.answerId);
  assert.equal(routed.__answerBoundEnvelope.answerId,envelope.answerId);
  const memory=(await import('../src/memory/conversation.js')).loadConversationMemory;
  const bound=await memory(routed);
  assert.deepEqual(bound.activePlan.accounts,['Equimin']);
  assert.equal(bound.activePlan.period.label,'August 2026');
});

await test('large exact-record follow-up posts only page 1 and binds Next to the original answer', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {default:resultFollowup}=await import('../src/features/resultFollowup.js');
  const {loadResponseActionToken}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const ids=Array.from({length:204},(_,i)=>String(i+1));
  const records=ids.map(id=>({id,responseId:id,qboType:'Meeting',kind:'Meeting',account:`Account ${id}`,company:`Company ${id}`,sdrName:'Sunil Gupta',qboAchievementDate:'2026-08-01',actualDate:'2026-08-02',sourceRef:`QBO Form · Response ID ${id}`}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:records,meetings:records,qbos:records,nonMeetingQbos:[],accounts:[],people:[],organization:{},counts:{}};
  const baseContext={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-DRILL',messageTs:'502.1'};
  const plan={intent:'qbo_summary',dateBasis:'achievement',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:[],people:[],statuses:[],qboTypes:[]};
  const result=qboResult(204);
  const envelope=prepareAnswerEnvelope(baseContext,{plan,result,response:'204 QBOs in August 2026.',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(baseContext,envelope);
  const posts=[];
  const context={...baseContext,text:'which exact records?',eventId:'EV-DRILL',logicalResponseId:'drill-p0',previousAnswerId:envelope.answerId,turnType:'RECORD_DRILLDOWN',__resultFollowupMemory:{activePlan:plan,lastAnswerId:envelope.answerId,lastResult:{resultId:'res-204',resultShape:'AGGREGATE_GROUPED',recordIds:ids,fullResultRows:[{group_label:'August'}]}},__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`drill.${posts.length}`};}};
  await resultFollowup.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/204 records matched .* showing 1[–-]20/i);
  assert.doesNotMatch(posts[0].text,/Response ID 21\b/);
  const pageActions=(posts[0].options.blocks||[]).find(x=>x.type==='actions')?.elements||[];
  const select=pageActions.find(x=>x.type==='button' && /next/i.test(x.text?.text||'')) || pageActions.find(x=>x.type==='static_select');
  assert.ok(select,'page 1 must expose a next-page control');
  const actionToken=select.type==='button'?select.value:select.options.find(o=>/next/i.test(o.text?.text||''))?.value;
  const stored=await loadResponseActionToken(env,actionToken);
  assert.equal(stored.answerId,envelope.answerId);
  assert.equal(stored.actionKind,'page_next');
  assert.equal(stored.params.offset,20);
  assert.equal(JSON.stringify(stored).includes('Company 21'),false);
});


await test('record drill-down matcher accepts compact answer-bound evidence IDs without fullResultRows', async()=>{
  const {default:resultFollowup}=await import('../src/features/resultFollowup.js');
  const envelope={answerId:'ans-compact',planId:'plan-compact',intent:'qbo_summary',planSnapshot:{intent:'qbo_summary',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:['Equimin']},resultSnapshot:{kind:'qbo-summary',title:'QBO summary — August 2026',summary:'9 QBOs',recordIds:['1','2','3'],rows:[]},summary:'9 QBOs'};
  const context={env:createRuntimeEnv(),teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',text:'which exact records?',__answerBoundEnvelope:envelope};
  assert.equal(await resultFollowup.match(context),true);
});

await test('Next-page Slack action renders records 21–40 from the same immutable answer only', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction,loadResponseActionToken}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const ids=Array.from({length:204},(_,i)=>String(i+1));
  const records=ids.map(id=>({id,responseId:id,qboType:'Meeting',account:`Account ${id}`,company:`Company ${id}`,sdrName:'Sunil Gupta',qboAchievementDate:'2026-08-01'}));
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:records,meetings:records,qbos:records,nonMeetingQbos:[],accounts:[],people:[],organization:{},counts:{}};
  const base={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-PAGE',messageTs:'503.1'};
  const plan={intent:'qbo_summary',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const envelope=prepareAnswerEnvelope(base,{plan,result:qboResult(204),response:'204 QBOs',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const next=await createResponseActionToken(base,envelope,{kind:'page_next',label:'Next 20',instruction:'next evidence page',readOnly:true,params:{offset:20,pageSize:20}});
  const posts=[];
  const handled=await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U397'},channel:{id:'D397'},container:{channel_id:'D397',message_ts:'503.2'},action_ts:'503.3',actions:[{action_id:'chuck_response_action',value:next.actionToken}]},env,{postSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`page.${posts.length}`};},postEphemeral:async()=>({ok:true}),runIntent:async()=>{throw new Error('page action must not enter business recalculation');}});
  assert.equal(handled,true);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/204 records matched .* showing 21[–-]40/i);
  assert.match(posts[0].text,/Response ID 21\b/);
  assert.match(posts[0].text,/Response ID 40\b/);
  assert.doesNotMatch(posts[0].text,/Response ID 20\b|Response ID 41\b/);
  const actions=(posts[0].options.blocks||[]).find(x=>x.type==='actions')?.elements||[];
  assert.ok(actions.some(x=>/previous/i.test(x.text?.text||'')));
  assert.ok(actions.some(x=>/next/i.test(x.text?.text||'')));
  for(const button of actions.filter(x=>x.type==='button')){
    const stored=await loadResponseActionToken(env,button.value);
    assert.equal(stored.answerId,envelope.answerId);
  }
});

await test('rejected action is visible to the user and never routed', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const base={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-REJECT',messageTs:'504.1'};
  const envelope=prepareAnswerEnvelope(base,{plan:{intent:'qbo_summary'},result:{kind:'qbo-summary',recordIds:['1'],metadata:{basePopulationCount:1,eligibleRecordCount:1,returnedRecordCount:1,displayedRecordCount:0,validation:{ok:true,status:'PASS'}}},response:'1 QBO',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const token=await createResponseActionToken(base,envelope,{kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true});
  let notice=''; let routed=false;
  await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U-OTHER'},channel:{id:'D397'},container:{channel_id:'D397'},action_ts:'504.3',actions:[{action_id:'chuck_response_action',value:token.actionToken}]},env,{postEphemeral:async text=>{notice=String(text);},runIntent:async()=>{routed=true;}});
  assert.equal(routed,false);
  assert.match(notice,/belongs to the person/i);
});

await test('valid action never fails silently when the normal router no longer matches it', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const env=createRuntimeEnv();
  const base={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-UNMATCHED',messageTs:'504.5'};
  const envelope=prepareAnswerEnvelope(base,{plan:{intent:'qbo_summary'},result:{kind:'qbo-summary',recordIds:['1'],metadata:{basePopulationCount:1,eligibleRecordCount:1,returnedRecordCount:1,displayedRecordCount:0,validation:{ok:true,status:'PASS'}}},response:'1 QBO',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const token=await createResponseActionToken(base,envelope,{kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true});
  let notice='';
  await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U397'},channel:{id:'D397'},container:{channel_id:'D397'},action_ts:'504.6',actions:[{action_id:'chuck_response_action',value:token.actionToken}]},env,{runIntent:async()=>false,postEphemeral:async text=>{notice=String(text);}});
  assert.match(notice,/couldn't complete|no longer available|not available|try again/i);
});


await test('response transformations preserve statistical credibility caveats', async()=>{
  const {preserveCredibilityCaveats}=await import('../src/conversation/responseIntelligence.js');
  const source='3:00 PM CT has a 100% recorded show rate — 1 Show from 1 recorded outcome. Very small sample: treat this cautiously. Only 1 of 3 eligible meetings has a final outcome, so coverage is limited.';
  const transformed='3:00 PM CT has a 100% recorded show rate.';
  const safe=preserveCredibilityCaveats(source,transformed);
  assert.match(safe,/very small sample/i);
  assert.match(safe,/1 of 3 eligible meetings/i);
});



await test('only-positives transformation preserves sample and coverage caveats without AI', async()=>{
  const {transformLastResponse}=await import('../src/conversation/responseIntelligence.js');
  const source='3:00 PM CT has a 100% recorded show rate — 1 Show from 1 recorded outcome.\nThis is a very small sample, so treat the percentage cautiously.\nOnly 1 of 3 eligible meetings has a final outcome, so coverage is limited.';
  const out=await transformLastResponse({request:{mode:'positives_only'},memory:{responseBase:source,lastResponse:source},env:{}});
  assert.match(out,/100%/);
  assert.match(out,/very small sample/i);
  assert.match(out,/1 of 3 eligible meetings/i);
});

await test('More-detail button traverses the normal feature router while preserving the clicked answer scope', async()=>{
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {createResponseActionToken,handleResponseActionInteraction}=await import('../src/integrations/slack/responseActions.js');
  const {routeIntent}=await import('../src/core/intentRouter.js');
  const env=createRuntimeEnv();
  const records=[{id:'148',responseId:'148',qboEligible:true,qboType:'Meeting',qboAchievementDate:'2026-08-13',qboExecutionDate:'2026-08-13',bookedDate:'2026-08-13',actualDate:'2026-08-13',account:'Equimin',sdrName:'Somnath Ramchandra Patil',company:'Altec'}];
  env.__CHUCK_TEST_TRUTH_SNAPSHOT={version:'test',truthVersion:7,cacheSchema:'test',loadedAt:Date.now(),accounts:['Equimin'],accountAliases:{equimin:'Equimin'},people:[{sdrName:'Somnath Ramchandra Patil'}],personAliases:{somnath:'Somnath Ramchandra Patil'},qbos:records,meetings:records,nonMeetingQbos:[],allRecords:records,organization:{actors:[],accountOwnership:{}},counts:{meetingRows:1,approvedMeetingQbos:1,ndaQbos:0,rfqQbos:0,totalEligibleQbos:1,callSummaries:0}};
  const base={env,teamId:'T397',channelId:'D397',userId:'U397',actorId:'U397',requestId:'REQ-ACTUAL',messageTs:'505.1'};
  const plan={intent:'qbo_summary',dateBasis:'achievement',period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},accounts:['Equimin'],people:[],statuses:[],qboTypes:[]};
  const result={kind:'qbo-summary',title:'QBO summary — August 2026',summary:'1 QBO',recordIds:['148'],rows:records,metadata:{total:1,meeting:1,nda:0,rfq:0,basePopulationCount:1,eligibleRecordCount:1,returnedRecordCount:1,displayedRecordCount:0,validation:{ok:true,status:'PASS'}}};
  const envelope=prepareAnswerEnvelope(base,{plan,result,response:'1 QBO in August 2026.',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(base,envelope);
  const token=await createResponseActionToken(base,envelope,{kind:'more_detail',label:'More detail',instruction:'more detail',readOnly:true});
  const posts=[];
  await handleResponseActionInteraction({team:{id:'T397'},user:{id:'U397'},channel:{id:'D397'},container:{channel_id:'D397'},action_ts:'505.3',actions:[{action_id:'chuck_response_action',value:token.actionToken}]},env,{runIntent:routeIntent,postSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`actual.${posts.length}`};},postEphemeral:async()=>({ok:true})});
  assert.ok(posts.length>=1);
  const text=posts.map(x=>x.text).join('\n');
  assert.match(text,/August 2026/i);
  assert.match(text,/1 QBO/i);
});

await test('Slack interaction endpoint includes P0 response actions after existing deterministic handlers', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const app=fs.readFileSync(path.join(here,'../src/app.js'),'utf8');
  const router=fs.readFileSync(path.join(here,'../src/integrations/slack/interactionRouter.js'),'utf8');
  assert.match(app,/handleSlackInteractionPayload|enqueueSlackInteraction/);
  assert.match(router,/handleMeetingStatusInteraction/);
  assert.match(router,/handleCleanerInteraction/);
  assert.match(router,/handleResponseActionInteraction/);
  assert.match(router,/meetingHandler\(payload, env\)[\s\S]{0,300}cleanerHandler\(payload, env\)[\s\S]{0,300}responseHandler\(payload, env/);
});

await test('explicit full record command still uses the existing detailed record flow', async()=>{
  const feature=(await import('../src/features/responseId.js')).default;
  const record={id:'405',responseId:'405',qboType:'Meeting',kind:'Meeting',qboEligible:true,account:'Orion',company:'Cook Compression',sdrName:'Sunil Gupta',prospectName:'Siria',jobTitle:'Purchasing Supervisor',prospectEmail:'secret@example.com',phoneNumber:'+1 555 555 1212',bookedDate:'2026-09-10',actualDate:'2026-09-18',meetingMinutes:660,sourceTimeZone:'America/Chicago',approved:'Yes',sdrRating:3,callSummary:'Pricing discussed.',ownership:{sdr:{name:'Sunil Gupta'},coe:{owner:'Vindhya'},apm:{owner:'Benson'}},canonical:{schema_version:'test',identity:{response_id:'405',qbo_type:'Meeting',source_sheet:'QBO Form',source_ref:'QBO Form · Response ID 405'},account:{client_account:'Orion',prospect_company:'Cook Compression'},prospect:{name:'Siria',email:'secret@example.com',phone:'+1 555 555 1212'},ownership:{sdr:{name:'Sunil Gupta'},coe:{name:'Vindhya'},apm:{name:'Benson'},resolution_source:{coe:'canonical_record'}},meeting:{booked_date:'2026-09-10',actual_date:'2026-09-18',time_minutes:660,timezone:'America/Chicago',operational_status:'Pending'},qualification:{sdr_rating:3},evidence:{call_summary:'Pricing discussed.'},lineage:{qbo_eligible:true}}};
  const env=createRuntimeEnv(); env.__CHUCK_TEST_TRUTH_SNAPSHOT={allRecords:[record],meetings:[record],qbos:[record],nonMeetingQbos:[],accounts:['Orion'],people:[],organization:{},counts:{}};
  const posts=[];
  const context={text:'full record 405',requestId:'REQ-FULL-P0',eventId:'EV-FULL-P0',messageTs:'506.1',channelId:'D397RID',userId:'U397',actorId:'U397',teamId:'T397',env,logicalResponseId:'full-p0',__testPostSlackMessage:async(_token,channel,text,options={})=>{posts.push({channel,text:String(text),options});return {ok:true,ts:`full.${posts.length}`};}};
  await feature.run(context);
  assert.ok(posts.length>=1);
  assert.match(posts.map(x=>x.text).join('\n'),/Full record|Response ID 405/i);
});

await test('3.9.97-ph1p0 release behavior remains valid in approved hotfix successor', async()=>{
  const config=await import('../src/config.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const pkg=JSON.parse(fs.readFileSync(path.join(here,'../package.json'),'utf8'));
  assert.ok(['3.9.97-ph1p0','3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0','3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.match(String(pkg.description||''),/response|quality|interactive|P0/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0 focused P0: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
