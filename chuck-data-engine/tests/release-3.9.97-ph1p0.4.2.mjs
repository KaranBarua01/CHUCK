import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

function signalRow(){
  const row={id:'301',responseId:'301',account:'Acro',company:'Nance International',sdrName:'Ojas Singh'};
  for(let i=0;i<95;i+=1) row[`wide_field_${String(i).padStart(2,'0')}`]=`value-${i}`;
  row.callSignals={
    level:'Low',score:1,
    positiveSignals:[{key:'materialSpecified',label:'Material specified'}],
    negativeSignals:[{key:'noCurrentRequirement',label:'No current requirement'}],
    signals:[
      {key:'materialSpecified',label:'Material specified'},
      {key:'noCurrentRequirement',label:'No current requirement'}
    ]
  };
  return row;
}

await test('pipeline compaction preserves grouped-result identity required by typed show all',async()=>{
  const {compactPipelineResult}=await import('../src/infrastructure/requestPipeline.js');
  const compact=compactPipelineResult({
    kind:'universal-analysis',title:'Slot analysis — Show Rate (August 2026)',
    resultId:'result-slot-aug',resultShape:'AGGREGATE_GROUPED',baseResultId:'result-slot-aug',
    recordIds:['163','198'],rows:[],
    fullResultRows:[
      {group:{slot:'3:00 PM CT'},group_label:'3:00 PM CT',metrics:{show_rate:{value:1,sample:1,eligiblePopulation:3}}},
      {group:{slot:'9:00 AM CT'},group_label:'9:00 AM CT',metrics:{show_rate:{value:0.75,sample:4,eligiblePopulation:18}}}
    ]
  });
  assert.equal(compact.resultId,'result-slot-aug');
  assert.equal(compact.resultShape,'AGGREGATE_GROUPED');
  assert.equal(compact.baseResultId,'result-slot-aug');
  assert.equal(compact.fullResultRows.length,2);
});

await test('typed show all re-enters stored grouped-result expansion after staged compaction',async()=>{
  const {compactPipelineResult}=await import('../src/infrastructure/requestPipeline.js');
  const {saveConversationMemory}=await import('../src/memory/conversation.js');
  const resultFollowup=(await import('../src/features/resultFollowup.js')).default;
  const env={SLACK_BOT_TOKEN:'xoxb-test'};
  const seed={text:'show rate by slot August 2026',rawText:'show rate by slot August 2026',channelId:'D-P042-SHOWALL',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',messageTs:'942.20',env};
  const plan={intent:'universal_analysis',period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},analysis:{metrics:['show_rate'],groupBy:'slot'}};
  const compact=compactPipelineResult({
    kind:'universal-analysis',title:'Slot — August 2026',recordIds:['163','70'],
    metadata:{result_id:'slot-result-aug',result_shape:'AGGREGATE_GROUPED',groupBy:'slot',metrics:['show_rate']},
    fullResultRows:[
      {group:{slot:'3:00 PM CT'},group_label:'3:00 PM CT',metrics:{show_rate:{value:1,sample:1,eligiblePopulation:3}},response_ids:['163']},
      {group:{slot:'9:00 AM CT'},group_label:'9:00 AM CT',metrics:{show_rate:{value:0.75,sample:4,eligiblePopulation:18}},response_ids:['70']}
    ]
  });
  await saveConversationMemory(seed,{previousMemory:{},activePlan:plan,lastResult:compact,lastResponse:'Slot summary',responseBase:'Slot summary'});
  const posts=[];
  const follow={...seed,text:'show all',rawText:'show all',messageTs:'942.21',requestId:'REQ-P042-SHOWALL',eventId:'',logicalResponseId:'LR-P042-SHOWALL',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'942.22'};}};
  assert.equal(await resultFollowup.match(follow),true,'show all must be claimed by stored-result expansion before Jarvis drilldown');
  await resultFollowup.run(follow);
  assert.equal(posts.length,1);
  assert.match(posts[0],/3:00 PM CT.*Show Rate: 100%.*n=1.*coverage=33.3%/is);
  assert.match(posts[0],/9:00 AM CT.*Show Rate: 75%.*n=4.*coverage=22.2%/is);
  assert.doesNotMatch(posts[0],/Records behind|Response ID 163/i);
});

await test('signal P0 statistics survive queue compaction even for wide QFR rows',async()=>{
  const {compactPipelineResult}=await import('../src/infrastructure/requestPipeline.js');
  const {buildQualityResponse}=await import('../src/presentation/responseQuality.js');
  const compact=compactPipelineResult({
    kind:'call-insight',title:'Call-summary intelligence — September 2026',
    rows:[signalRow()],recordIds:['301'],metadata:{high:[],medium:[]}
  });
  const out=buildQualityResponse({baseText:'Call-summary intelligence — September 2026',result:compact,plan:{intent:'call_insight'}});
  assert.match(out.text,/Signal mix:\s*0 High · 0 Medium · 1 Low/i);
  assert.match(out.text,/Evidence mix:\s*1 positive signal tag · 1 negative signal tag/i);
});

await test('call-insight controls expose evidence/positive filtering but never a human Audit button',async()=>{
  const {actionDescriptorsForResult}=await import('../src/presentation/responseQuality.js');
  const descriptors=actionDescriptorsForResult({kind:'call-insight'},{intent:'call_insight'});
  assert.ok(descriptors.some(x=>x.kind==='evidence'));
  assert.ok(descriptors.some(x=>x.kind==='only_positives'));
  assert.ok(!descriptors.some(x=>x.kind==='audit'));
});

await test('all normal human P0 action surfaces hide Audit machine-output controls',async()=>{
  const {actionDescriptorsForResult}=await import('../src/presentation/responseQuality.js');
  const samples=[
    [{kind:'qbo-summary'},{intent:'qbo_summary'}],
    [{kind:'rating-insight'},{intent:'rating_insight'}],
    [{kind:'slot-search'},{intent:'slot_search'}],
    [{kind:'compact-response-id',recordIds:['405']},{intent:'response_id_summary'}],
    [{kind:'universal-analysis'},{intent:'universal_analysis'}]
  ];
  for(const [result,plan] of samples){
    const descriptors=actionDescriptorsForResult(result,plan);
    assert.ok(!descriptors.some(x=>x.kind==='audit'),`${result.kind} exposed Audit`);
  }
});

async function seededHumanAudit(command){
  const {prepareAnswerEnvelope,storeAnswerEnvelope}=await import('../src/memory/answerEnvelope.js');
  const {AUDIENCE_MODES}=await import('../src/presentation/audience.js');
  const context={
    text:command,channelId:`D-P042-${command.replace(/\W+/g,'-')}`,userId:'U-HUMAN',actorId:'U-HUMAN',teamId:'T1',
    messageTs:'942.1',requestId:`REQ-P042-${command}`,logicalResponseId:`LR-P042-${command}`,
    presentationMode:AUDIENCE_MODES.HUMAN_DEFAULT,audience:{actor_type:'HUMAN',trusted_agent:false},trustedAgent:false,isTrustedBot:false,
    env:{SLACK_BOT_TOKEN:'xoxb-test'}
  };
  const plan={intent:'qbo_summary',dateBasis:'achievement',semanticContract:{ok:true},period:{label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'}};
  const result={kind:'qbo-summary',title:'QBO summary — August 2026',recordIds:['1'],rows:[{id:'1',responseId:'1'}],metadata:{basePopulationCount:1,eligibleRecordCount:1,returnedRecordCount:1,displayedRecordCount:1,retainedEvidenceCount:1,validation:{ok:true,status:'PASS'},canonical_record_validation:{ok:true}}};
  const envelope=prepareAnswerEnvelope(context,{plan,result,response:'1 QBO in August 2026',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(context,envelope);
  context.previousAnswerId=envelope.answerId;
  const posts=[];
  context.__testPostSlackMessage=async(_token,_channel,text,options={})=>{posts.push({text:String(text),options});return {ok:true,ts:`942.${10+posts.length}`};};
  return {context,posts};
}

await test('human audit command returns one concise human audit and no threaded machine JSON',async()=>{
  const whyThisAnswer=(await import('../src/features/whyThisAnswer.js')).default;
  const {context,posts}=await seededHumanAudit('audit this answer');
  await whyThisAnswer.run(context);
  assert.equal(posts.length,1,`human audit emitted ${posts.length} Slack messages`);
  assert.match(posts[0].text,/Audit — current answer/i);
  assert.doesNotMatch(posts[0].text,/Machine payload|chuck-answer-audit-v2|schema_version/i);
});

await test('human machine-payload command cannot emit raw JSON',async()=>{
  const whyThisAnswer=(await import('../src/features/whyThisAnswer.js')).default;
  const {context,posts}=await seededHumanAudit('machine payload');
  await whyThisAnswer.run(context);
  assert.equal(posts.length,1);
  assert.doesNotMatch(posts[0].text,/^\s*\{|schema_version|chuck-answer-audit-v2/i);
  assert.match(posts[0].text,/trusted agent|not available|audit/i);
});

await test('trusted agent audit retains machine payload capability',async()=>{
  const whyThisAnswer=(await import('../src/features/whyThisAnswer.js')).default;
  const {AUDIENCE_MODES}=await import('../src/presentation/audience.js');
  const {context,posts}=await seededHumanAudit('audit this answer');
  context.isTrustedBot=true; context.trustedAgent=true; context.audience={actor_type:'TRUSTED_AGENT',trusted_agent:true}; context.presentationMode=AUDIENCE_MODES.AGENT_MACHINE;
  await whyThisAnswer.run(context);
  assert.ok(posts.length>=2);
  assert.match(posts[0].text,/Audit — current answer/i);
  assert.match(posts.slice(1).map(x=>x.text).join('\n'),/Machine payload|chuck-machine-chunk-v1|schema_version/i);
});

await test('human audit wording never promotes a human to AGENT_MACHINE presentation mode',async()=>{
  const {resolvePresentationMode,AUDIENCE_MODES}=await import('../src/presentation/audience.js');
  const human={actor_type:'HUMAN',trusted_agent:false};
  assert.notEqual(resolvePresentationMode('audit this answer',human),AUDIENCE_MODES.AGENT_MACHINE);
  assert.notEqual(resolvePresentationMode('machine payload',human),AUDIENCE_MODES.AGENT_MACHINE);
});

await test('3.9.97-ph1p0.4.2 behavior and CPU queue config remain valid in approved p0.4.3 successor',async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const fs=await import('node:fs');
  const pkg=JSON.parse(fs.readFileSync(new URL('../package.json',import.meta.url),'utf8'));
  const lock=JSON.parse(fs.readFileSync(new URL('../package-lock.json',import.meta.url),'utf8'));
  const wrangler=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.ok(['3.9.97-ph1p0.4.2','3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.4.2','3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.ok(['3.9.97-ph1p0.4.2','3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5', '3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(lock.version));
  assert.equal(pkg.scripts.test,`npm run test:${pkg.version}`);
  assert.equal(pkg.scripts.check,`npm run check:${pkg.version}`);
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_REQUEST_PIPELINE"/);
  assert.match(wrangler,/"queue"\s*:\s*"chuck-request-pipeline"/);
  assert.doesNotMatch(wrangler,/"cpu_ms"\s*:/);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.4.2 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
