import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const results=[];
async function test(name,fn){
  try{ await fn(); results.push({name,ok:true}); console.log(`PASS ${name}`); }
  catch(error){ results.push({name,ok:false,error}); console.error(`FAIL ${name}: ${error?.message||error}`); }
}

let naturalLanguageModule=null;
try{
  naturalLanguageModule = await import('../src/conversation/naturalBusinessLanguage.js');
}catch(error){
  console.error(`SETUP naturalBusinessLanguage import failed: ${error?.message||error}`);
}

await test('natural QBO phrasing canonicalizes without calculating facts', async()=>{
  assert.ok(naturalLanguageModule,'naturalBusinessLanguage module must exist');
  const got=naturalLanguageModule.resolveNaturalBusinessLanguage('Did Equimin get anything last month?');
  assert.equal(got.eligible,true);
  assert.match(got.normalizedText,/QBO/i);
  assert.match(got.normalizedText,/Equimin/i);
  assert.match(got.normalizedText,/last month/i);
});

await test('natural Cancelled phrasing preserves literal Cancelled semantics', async()=>{
  assert.ok(naturalLanguageModule,'naturalBusinessLanguage module must exist');
  const got=naturalLanguageModule.resolveNaturalBusinessLanguage('Were there cancellations this week?');
  assert.equal(got.eligible,true);
  assert.match(got.normalizedText,/cancelled/i);
  assert.doesNotMatch(got.normalizedText,/no show/i);
});

await test('natural no-show wording canonicalizes to No Show', async()=>{
  assert.ok(naturalLanguageModule,'naturalBusinessLanguage module must exist');
  const got=naturalLanguageModule.resolveNaturalBusinessLanguage("Show me the meetings where people didn't show this week");
  assert.equal(got.eligible,true);
  assert.match(got.normalizedText,/No Show/i);
});

await test('ambiguous generic business-free wording does not invent an object', async()=>{
  assert.ok(naturalLanguageModule,'naturalBusinessLanguage module must exist');
  const got=naturalLanguageModule.resolveNaturalBusinessLanguage('How did things go last month?');
  assert.equal(got.eligible,false);
  assert.equal(got.ambiguity,'business_object');
});

await test('side-effect language is never eligible for natural read-only execution', async()=>{
  assert.ok(naturalLanguageModule,'naturalBusinessLanguage module must exist');
  for(const text of [
    'put the QBO update in Slack',
    'approve the cleaner and send the notification',
    'pause cleaner for everyone',
    'upload this old workbook into the database',
    'say hi to Karan'
  ]){
    assert.equal(naturalLanguageModule.isNaturalSideEffectLike(text),true,text);
    assert.equal(naturalLanguageModule.isNaturalReadOnlyBusinessCandidate(text),false,text);
  }
});



const { planBusinessQuestion, looksLikeBusinessQuestion } = await import('../src/ai/planner.js');
const { build3925Context } = await import('./fixture-3.9.25web.mjs');

function plannerSetup(actorId='U0AVDCE4CNB') {
  const setup=build3925Context(undefined,{context:{actorId,userId:actorId}});
  return setup;
}

function businessContext(text,setup){
  return {
    ...setup.baseContext,
    text,
    rawText:text,
    canonicalHumanText:text,
    activeInstruction:text,
    lowerText:String(text).toLowerCase()
  };
}

await test('natural QBO phrase reaches existing qbo_summary plan', async()=>{
  const setup=plannerSetup();
  const text='Did Equimin get anything last month?';
  const context=businessContext(text,setup);
  assert.equal(looksLikeBusinessQuestion(text),true);
  const plan=await planBusinessQuestion(context,setup.snapshot,null);
  assert.equal(plan.intent,'qbo_summary');
  assert.deepEqual(plan.accounts,['Equimin']);
  assert.equal(plan.period.kind,'month');
  assert.equal(plan.conversationMeta.operation,'new_query');
  assert.equal(plan.conversationMeta.source,'natural-language-normalizer');
  assert.equal(plan.question,text);
});

await test('natural cancellations preserve raw Cancelled family', async()=>{
  const setup=plannerSetup();
  const text='Were there cancellations this week?';
  const context=businessContext(text,setup);
  assert.equal(looksLikeBusinessQuestion(text),true);
  const plan=await planBusinessQuestion(context,setup.snapshot,null);
  assert.equal(plan.intent,'meeting_search');
  assert.ok(plan.rawVerdictFamilies.some(x=>/cancel/i.test(x)),JSON.stringify(plan.rawVerdictFamilies));
  assert.ok(plan.statuses.some(x=>/no show/i.test(x)),JSON.stringify(plan.statuses));
  assert.equal(plan.question,text);
});

await test('natural no-show sentence uses existing canonical No Show path', async()=>{
  const setup=plannerSetup();
  const text="Show me the meetings where people didn't show this week";
  const plan=await planBusinessQuestion(businessContext(text,setup),setup.snapshot,null);
  assert.equal(plan.intent,'meeting_search');
  assert.ok(plan.statuses.some(x=>/no show/i.test(x)),JSON.stringify(plan.statuses));
  assert.equal(plan.question,text);
});

await test('natural actor-relative performance preserves the existing canonical actor-scoped route', async()=>{
  const setup=plannerSetup();
  const text='How did my accounts perform this month?';
  const canonical='How are my accounts doing this month?';
  const canonicalPlan=await planBusinessQuestion(businessContext(canonical,setup),setup.snapshot,null);
  const plan=await planBusinessQuestion(businessContext(text,setup),setup.snapshot,null);
  assert.equal(plan.intent,canonicalPlan.intent);
  assert.equal(plan.actorScope.kind,canonicalPlan.actorScope.kind);
  assert.deepEqual(new Set(plan.accounts),new Set(canonicalPlan.accounts));
  assert.notEqual(plan.actorScope.kind,'none');
  assert.ok(plan.accounts.length>0,'actor-relative account scope should resolve accounts');
  assert.equal(plan.conversationMeta.source,'natural-language-normalizer');
  assert.equal(plan.question,text);
});

await test('ambiguous natural period question asks for business object instead of fabricating a brief', async()=>{
  const setup=plannerSetup();
  const text='How did things go last month?';
  const plan=await planBusinessQuestion(businessContext(text,setup),setup.snapshot,null);
  assert.equal(plan.intent,'unknown');
  assert.equal(plan.clarification?.field,'businessObject');
  assert.match(String(plan.clarification?.message||''),/QBOs|meetings|ratings|accounts/i);
});

await test('existing exact QBO query retains canonical plan semantics', async()=>{
  const setup=plannerSetup();
  const text='How many QBOs did Equimin achieve in August 2026?';
  const plan=await planBusinessQuestion(businessContext(text,setup),setup.snapshot,null);
  assert.equal(plan.intent,'qbo_summary');
  assert.deepEqual(plan.accounts,['Equimin']);
  assert.equal(plan.dateBasis,'achievement');
  assert.equal(plan.period.startDate,'2026-08-01');
  assert.equal(plan.period.endDate,'2026-08-31');
  assert.equal(plan.question,text);
});



let naturalExamplesModule=null;
try{
  naturalExamplesModule=await import('../src/conversation/naturalBusinessExamples.js');
}catch(error){
  console.error(`SETUP naturalBusinessExamples import failed: ${error?.message||error}`);
}

await test('semantic example catalog is compact and covers core Part-1 intents', async()=>{
  assert.ok(naturalExamplesModule,'naturalBusinessExamples module must exist');
  const list=naturalExamplesModule.NATURAL_BUSINESS_EXAMPLES;
  assert.ok(Array.isArray(list));
  assert.ok(list.length>=12,`expected >=12 examples, got ${list.length}`);
  assert.ok(list.length<=40,`expected <=40 examples, got ${list.length}`);
  const intents=new Set(list.map(x=>x.intent));
  for(const intent of ['qbo_summary','meeting_search','rating_insight','account_insight']){
    assert.ok(intents.has(intent),intent);
  }
  assert.ok(list.every(x=>x.readOnly===true));
});

await test('production semantic examples do not embed the full permutation matrix', async()=>{
  assert.ok(naturalExamplesModule,'naturalBusinessExamples module must exist');
  const source=await readFile(new URL('../src/conversation/naturalBusinessExamples.js',import.meta.url),'utf8');
  assert.doesNotMatch(source,/241674|621 follow-up|140 chains|CHAIN 00/i);
  const prompt=naturalExamplesModule.naturalBusinessExamplePrompt();
  assert.ok(prompt.length<12000,`prompt too large: ${prompt.length}`);
});

await test('Workers AI semantic classifier receives compact natural-language examples without changing its schema contract', async()=>{
  assert.ok(naturalExamplesModule,'naturalBusinessExamples module must exist');
  const { classifySemanticTurnWithAI }=await import('../src/conversation/engine.js');
  const setup=plannerSetup();
  let captured=null;
  const env={AI:{run:async(model,payload)=>{
    captured={model,payload};
    return {response:JSON.stringify({
      operation:'new_query',
      intent:'qbo_summary',
      entityText:'Equimin',
      periodText:'last month',
      ratingType:'',
      detail:'summary',
      annotateRescheduleHistory:false,
      requirePositiveAndNegative:false,
      questionFunction:'count',
      confidence:0.93
    })};
  }}};
  const out=await classifySemanticTurnWithAI({
    text:'Did Equimin get anything last month?',
    rawText:'Did Equimin get anything last month?',
    snapshot:setup.snapshot,
    memory:null,
    env,
    model:'@cf/test-model'
  });
  assert.equal(out.source,'workers-ai-semantic');
  assert.equal(out.operation,'new_query');
  assert.equal(out.partial.intent,'qbo_summary');
  assert.equal(out.partial.followUpEntityText,'Equimin');
  assert.equal(out.partial.followUpDateText,'last month');
  const system=String(captured?.payload?.messages?.[0]?.content||'');
  assert.match(system,/READ_ONLY_NATURAL_LANGUAGE_EXAMPLES/);
  assert.match(system,/Did Equimin get anything last month/i);
  assert.doesNotMatch(system,/CHAIN 00|621 follow-up|140 chains/i);
  assert.equal(captured.payload.response_format.type,'json_schema');
});



await test('matrix-derived natural single-turn corpus maps to existing read-only business intents', async()=>{
  const setup=plannerSetup();
  const cases=[
    ['Did Equimin get anything last month?','qbo_summary'],
    ['Did Equimin land anything in August 2026?','qbo_summary'],
    ['What did Equimin achieve in QBOs last month?','qbo_summary'],
    ['How many QBOs did Equimin get in August 2026?','qbo_summary'],
    ['Did Equimin have any RFQs in August 2026?','qbo_summary'],
    ['Did Equimin sign any NDAs in August 2026?','qbo_summary'],
    ['Were there cancellations this week?','meeting_search'],
    ['Any cancellations today?','meeting_search'],
    ['Which meetings got cancelled today?','meeting_search'],
    ["Show meetings where the prospect didn't show this week",'meeting_search'],
    ['Any meetings where people never showed up yesterday?','meeting_search'],
    ['Which meetings were rescheduled this week?','meeting_search'],
    ['How were Ojas TL ratings last month?','rating_insight'],
    ["What was Ojas's TL score in August 2026?",'rating_insight'],
    ['How were Ojas SDR ratings in August 2026?','rating_insight'],
    ['Which accounts had the highest TL ratings in August 2026?','universal_analysis'],
    ['How did my accounts perform this month?','universal_analysis'],
    ['Which COE owners had the most QBOs in August 2026?','universal_analysis'],
    ['Rank accounts by QBOs in August 2026','universal_analysis'],
    ['Which SDR had the most meetings in August 2026?','universal_analysis'],
    ['What is going on with Equimin this month?','account_insight'],
    ['How is Ojas doing this month?','sdr_insight'],
    ['Any promising calls for Equimin this month?','call_insight'],
    ['Which calls look promising for Equimin?','call_insight'],
    ['Which meetings mention pricing this week?','meeting_signal_search'],
    ['Which meetings mention drawings this month?','meeting_signal_search'],
    ['What slots are open tomorrow?','slot_search'],
    ['Is there availability for Equimin tomorrow?','slot_search'],
    ['Who owns Lethbridge?','organization_lookup'],
    ['Who handles Equimin?','organization_lookup'],
    ['When was Equimin last RFQ?','temporal_lookup'],
    ['When did Equimin last get an RFQ?','temporal_lookup'],
    ['Anything important yesterday?','period_brief'],
    ['What happened yesterday?','period_brief'],
    ['Are there duplicate Response IDs?','data_quality'],
    ['Is the QFR data clean?','data_quality'],
    ['What is the show rate by account in August 2026?','universal_analysis'],
    ['What meetings are happening tomorrow?','meeting_search']
  ];
  const failures=[];
  for(const [text,expected] of cases){
    const matched=looksLikeBusinessQuestion(text);
    const plan=matched ? await planBusinessQuestion(businessContext(text,setup),setup.snapshot,null) : null;
    if(!matched || plan?.intent!==expected){
      failures.push({text,expected,matched,actual:plan?.intent||''});
    }
  }
  assert.deepEqual(failures,[]);
});

await test('natural read-only layer never claims write admin Cleaner DB or social side-effect paraphrases', async()=>{
  const sideEffects=[
    'post the QBO update for today',
    'put the QBO update in Slack',
    'approve this Cleaner result',
    'send the Cleaner notification',
    'DB_Upsert this workbook',
    'pause Cleaner for everyone',
    'upload this old workbook into the database',
    'say hi to Karan'
  ];
  for(const text of sideEffects){
    assert.equal(naturalLanguageModule.isNaturalReadOnlyBusinessCandidate(text),false,text);
    assert.equal(looksLikeBusinessQuestion(text),false,`Jarvis must not claim side effect: ${text}`);
  }
  for(const text of ['learning aliases','Help 7','Chuck detailed test']){
    assert.equal(naturalLanguageModule.isNaturalReadOnlyBusinessCandidate(text),false,text);
    assert.equal(looksLikeBusinessQuestion(text),false,text);
  }
});

await test('existing exact side-effect and control features keep ownership of their canonical commands', async()=>{
  const qboPost=(await import('../src/features/qboPost.js')).default;
  const cleaner=(await import('../src/features/coeCleaner.js')).default;
  const dbUpsert=(await import('../src/features/bridgeUpsert.js')).default;
  const cleanerControl=(await import('../src/features/cleanerControl.js')).default;
  const sayHi=(await import('../src/features/sayHi.js')).default;
  const learning=(await import('../src/features/learning.js')).default;
  const help=(await import('../src/features/help.js')).default;
  assert.equal(qboPost.match({text:'Post QBO Update today',isTrustedBot:false}),true);
  assert.equal(await cleaner.match({text:'COE_Cleaner',env:{},event:{files:[]}}),true);
  assert.equal(await dbUpsert.match({text:'DB_Upsert',env:{}}),true);
  assert.equal(await cleanerControl.match({text:'Pause Cleaning',userId:'U0AVDCE4CNB',env:{}}),true);
  assert.equal(sayHi.match({text:'say hi to Karan'}),true);
  assert.equal(learning.match({text:'show learned aliases'}),true);
  assert.equal(help.match({text:'Help 7'}),true);
});

await test('self-contained natural question starts clean instead of inheriting stale prior filters', async()=>{
  const setup=plannerSetup();
  const baseText='How many QBOs did Equimin achieve in August 2026?';
  const basePlan=await planBusinessQuestion(businessContext(baseText,setup),setup.snapshot,null);
  const memory={activePlan:basePlan,lastPlan:basePlan,lastResult:{kind:'qbo-summary',recordIds:['148']},recentTurns:[]};
  const text='Were there cancellations this week?';
  const plan=await planBusinessQuestion(businessContext(text,setup),setup.snapshot,memory);
  assert.equal(plan.intent,'meeting_search');
  assert.equal(plan.conversationMeta.operation,'new_query');
  assert.equal(plan.conversationMeta.source,'natural-language-normalizer');
  assert.deepEqual(plan.accounts,[]);
  assert.deepEqual(plan.qboTypes,[]);
  assert.ok(plan.rawVerdictFamilies.some(x=>/cancel/i.test(x)));
  assert.equal(plan.period.kind,'week');
  assert.notEqual(plan.period.startDate,'2026-08-01');
});

await test('compact AI examples use intents consistent with deterministic canonical routes for key examples', async()=>{
  const setup=plannerSetup();
  const selected=naturalExamplesModule.NATURAL_BUSINESS_EXAMPLES.filter(x=>[
    'Did Equimin get anything last month?',
    'Were there cancellations this week?',
    "Show me the meetings where people didn't show this week",
    'How were Ojas TL ratings last month?',
    'How did my accounts perform this month?',
    'What is going on with Equimin this month?',
    'Who owns Lethbridge?',
    'Anything important yesterday?'
  ].includes(x.utterance));
  const mismatches=[];
  for(const example of selected){
    const plan=await planBusinessQuestion(businessContext(example.utterance,setup),setup.snapshot,null);
    if(plan.intent!==example.intent) mismatches.push({utterance:example.utterance,expected:example.intent,actual:plan.intent});
  }
  assert.deepEqual(mismatches,[]);
});

await test('high-confidence natural read-only phrase reaches Jarvis instead of being preempted by Intelligence Core', async()=>{
  const intelligenceCore=(await import('../src/features/intelligenceCore.js')).default;
  const jarvis=(await import('../src/features/jarvis.js')).default;
  const text="Show me the meetings where people didn't show this week";
  assert.equal(naturalLanguageModule.isNaturalReadOnlyBusinessCandidate(text),true);
  const context={text,env:{},event:{files:[]}};
  assert.equal(await intelligenceCore.match({...context}),false);
  assert.equal(await jarvis.match({...context}),true);
});

await test('3.9.94ph1 release metadata is exact and names the natural-language read-only layer', async()=>{
  const config=await import('../src/config.js');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.94ph1','3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.94ph1','3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(pkg.version));
  assert.equal(config.PHASE_1_STATUS,'COMPLETE');
  assert.match(String(config.CHUCK_PHASE?.acceptance||''),/natural-language|natural language/i);
  assert.match(String(config.CHUCK_PHASE?.acceptance||''),/read-only|read only/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.94ph1 focused regression: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
