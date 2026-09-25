import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { classifyTurnType, TURN_TYPES } from '../src/core/turnType.js';
import { transformLastResponse } from '../src/conversation/responseIntelligence.js';
import { doesMessageContinueCleaner } from '../src/features/coeCleaner.js';
import { parseLearningInstruction, validateSafeAlias } from '../src/learning/registry.js';
import { handleSayHiCommand } from '../src/personality/sayHi.js';
import whyThisAnswer, { buildEnvelopeAuditPayload } from '../src/features/whyThisAnswer.js';
import { prepareAnswerEnvelope, storeAnswerEnvelope } from '../src/memory/answerEnvelope.js';

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`)}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error.message}`)}
}

function baseTransformMemory(){
  const source=[
    '• RFQ volume increased from 2 to 5.',
    '• No Show rate increased from 8% to 14%.',
    '• Cancelled meetings increased from 2 to 4.',
    '• Accepted opportunities remained strong.'
  ].join('\n');
  return {lastResponse:source,responseBase:source,lastTurnKind:'business'};
}

await test('only the problems is not swallowed by meta/no-action turn classification', async()=>{
  assert.equal(classifyTurnType('only the problems'), TURN_TYPES.CONVERSATION);
});

await test('only positives is not swallowed by meta/no-action turn classification', async()=>{
  assert.equal(classifyTurnType('only positives'), TURN_TYPES.CONVERSATION);
});

await test('positive fallback excludes negative No Show and Cancelled lines', async()=>{
  const text=await transformLastResponse({request:{mode:'positives_only'},memory:baseTransformMemory(),env:{}});
  assert.match(text,/RFQ volume increased/i);
  assert.match(text,/Accepted opportunities remained strong/i);
  assert.doesNotMatch(text,/No Show rate increased/i);
  assert.doesNotMatch(text,/Cancelled meetings/i);
});

await test('problem fallback keeps worsening No Show and Cancelled lines', async()=>{
  const text=await transformLastResponse({request:{mode:'problems_only'},memory:baseTransformMemory(),env:{}});
  assert.match(text,/No Show rate increased/i);
  assert.match(text,/Cancelled meetings/i);
  assert.doesNotMatch(text,/Accepted opportunities remained strong/i);
});

await test('Client List continues Cleaner in every active stage', async()=>{
  for(const stage of ['waiting_for_raw','waiting_for_mapping','waiting_for_run_settings','processing','review_pending','notification_pending','review_committing','database_pending']){
    assert.equal(doesMessageContinueCleaner({text:'Client List',event:{files:[]}}, {mode:'coe_cleaner',stage}), true, stage);
  }
});

await test('active Cleaner source no longer imports Bridge preparation', async()=>{
  const cleaner=await readFile(new URL('../src/features/coeCleaner.js',import.meta.url),'utf8');
  assert.doesNotMatch(cleaner,/(?:from\s+[\"']\.\/coe-cleaner\/bridge\.js[\"']|import\(\s*[\"']\.\/coe-cleaner\/bridge\.js[\"']\s*\))/);
  const prep=await readFile(new URL('../src/features/coe-cleaner/preparation.js',import.meta.url),'utf8');
  assert.doesNotMatch(prep,/(?:from\s+[\"'][^\"']*bridge[^\"']*[\"']|import\(\s*[\"'][^\"']*bridge[^\"']*[\"']\s*\)|\bwrkbook_info\b)/i);
  assert.match(prep,/getTruthSnapshot|resolveCleanerQfrScope/);
});

await test('learning sanitizer strips Slack mentions and @Chuck before parsing/storing', async()=>{
  const {sanitizeLearningText}=await import('../src/learning/textSanitizer.js');
  assert.equal(sanitizeLearningText('  qboz <@U012ABC> @Chuck  ',160),'qboz');
  assert.equal(sanitizeLearningText('No Show @Chuck',220),'No Show');
  const instruction=parseLearningInstruction('learn: qboz -> qbo summary @Chuck');
  assert.equal(instruction?.replacement,'qbo summary');
});

await test('Cancelled and No Show remain protected from active alias semantics', async()=>{
  const instruction=parseLearningInstruction('learn: Cancelled -> No Show @Chuck');
  assert.equal(instruction?.pattern,'Cancelled');
  assert.equal(instruction?.replacement,'No Show');
  assert.equal(validateSafeAlias(instruction.pattern,instruction.replacement).kind,'entity-candidate');
});

function sayHiEvent(text){return {text,user:'UREQUESTER',channel:'DREQUESTER'};}

await test('say hi @person uses the same deterministic DM action as say hi to @person', async()=>{
  const previousFetch=globalThis.fetch;
  const posted=[];
  globalThis.fetch=async(url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.endsWith('/conversations.open')) return Response.json({ok:true,channel:{id:'DRECIPIENT'}});
    if(href.endsWith('/chat.postMessage')){posted.push(body);return Response.json({ok:true,ts:String(posted.length)});}
    throw new Error(`Unexpected fetch ${href}`);
  };
  try{
    assert.equal(await handleSayHiCommand(sayHiEvent('say hi <@U123ABC>'),{SLACK_BOT_TOKEN:'xoxb-test'}),true);
  }finally{globalThis.fetch=previousFetch}
  assert.equal(posted.filter(x=>x.channel==='DRECIPIENT').length,1);
  assert.match(posted.find(x=>x.channel==='DRECIPIENT')?.text||'',/Chuck says hi/i);
});

await test('say-hi failure reports safe Slack error code when available', async()=>{
  const previousFetch=globalThis.fetch;
  const posted=[];
  globalThis.fetch=async(url,init={})=>{
    const href=String(url); let body={}; try{body=JSON.parse(String(init.body||'{}'))}catch{}
    if(href.endsWith('/conversations.open')) return Response.json({ok:false,error:'missing_scope'});
    if(href.endsWith('/chat.postMessage')){posted.push(body);return Response.json({ok:true,ts:'2'});}
    throw new Error(`Unexpected fetch ${href}`);
  };
  try{await handleSayHiCommand(sayHiEvent('say hi <@U123ABC>'),{SLACK_BOT_TOKEN:'xoxb-test'});}finally{globalThis.fetch=previousFetch}
  const confirmation=posted.find(x=>x.channel==='DREQUESTER')?.text||'';
  assert.match(confirmation,/missing_scope/i);
  assert.doesNotMatch(confirmation,/Bearer|xoxb-/i);
});

async function seededAnswerContext(command){
  const context={
    text:command,channelId:'D393',userId:'U393',actorId:'U393',teamId:'T393',messageTs:'393.1',requestId:'REQ393',logicalResponseId:'LR393',env:{SLACK_BOT_TOKEN:'xoxb-test'}
  };
  const plan={intent:'qbo_summary',dateBasis:'Booked Date',semanticContract:{ok:true},queryPlan:{plan_id:'plan393',intent:'qbo_summary',scope:{period:{date_field:'booked_date'}}}};
  const result={kind:'analysis',summary:'3 QBOs',recordIds:['1','2','3'],metadata:{returnedRecordCount:3,eligibleRecordCount:3,basePopulationCount:3,displayedRecordCount:3,retainedEvidenceCount:3,validation:{ok:true,status:'PASS'},canonical_record_validation:{ok:true},provenance:{sources:['QFR Truth Layer']}}};
  const envelope=prepareAnswerEnvelope(context,{plan,result,response:'3 QBOs',validation:{ok:true,status:'PASS'}});
  await storeAnswerEnvelope(context,envelope);
  context.previousAnswerId=envelope.answerId;
  const posts=[];
  context.__testPostSlackMessage=async(_token,channel,text,options={})=>{posts.push({channel,text,options});return {ok:true,ts:`393.${posts.length+10}`};};
  return {context,envelope,posts};
}

await test('human machine-payload request is blocked from raw JSON in approved safety successor', async()=>{
  const {context,posts}=await seededAnswerContext('machine payload');
  context.presentationMode='HUMAN_DEFAULT'; context.audience={actor_type:'HUMAN',trusted_agent:false}; context.trustedAgent=false; context.isTrustedBot=false;
  await whyThisAnswer.run(context);
  assert.equal(posts.length,1,`expected one safe human post, got ${posts.length}`);
  assert.match(posts[0].text,/trusted agent|human-readable audit/i);
  assert.doesNotMatch(posts[0].text,/schema_version|chuck-answer-audit/i);
});

await test('machine payload without a current answer returns deterministic no-payload message', async()=>{
  const posts=[];
  const context={text:'machine payload',channelId:'D393NONE',userId:'U393',actorId:'U393',teamId:'T393',messageTs:'393.9',requestId:'REQ393NONE',env:{SLACK_BOT_TOKEN:'x'},__testPostSlackMessage:async(_t,c,text)=>{posts.push({c,text});return {ok:true,ts:'393.99'}}};
  await whyThisAnswer.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/no machine payload|no prior business answer/i);
  assert.doesNotMatch(posts[0].text,/\*Audit/i);
});

await test('human audit this answer remains concise and does not thread machine detail', async()=>{
  const {context,posts}=await seededAnswerContext('audit this answer');
  context.presentationMode='HUMAN_DETAILED'; context.audience={actor_type:'HUMAN',trusted_agent:false}; context.trustedAgent=false; context.isTrustedBot=false;
  await whyThisAnswer.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0].text,/\*Audit — current answer\*/i);
  assert.doesNotMatch(posts[0].text,/Machine payload|schema_version/i);
});

await test('3.9.93ph1 release behavior remains valid in approved successor', async()=>{
  const config=await import('../src/config.js');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.93ph1','3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.93ph1','3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(pkg.version));
  assert.equal(config.PHASE_1_STATUS,'COMPLETE');
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.93ph1 focused regression: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exit(1);
