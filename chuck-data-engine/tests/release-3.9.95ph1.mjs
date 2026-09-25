import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

let followUpContract=null;
try{
  followUpContract=await import('../src/conversation/followUpContract.js');
}catch(error){
  console.error(`SETUP followUpContract import failed: ${error?.message||error}`);
}

function state(overrides={}){
  return {
    activePlan:{intent:'qbo_summary',accounts:[],people:[],period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['101','102']},
    lastResponse:'2 QBOs',
    responseBase:'2 QBOs',
    referenceFrame:{responseIds:['101','102']},
    ...overrides
  };
}

await test('follow-up contract classifies entity pivot', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  const got=followUpContract.classifyFollowUp('what about Equimin?',state());
  assert.equal(got.family,'scope_pivot');
  assert.equal(got.patchKind,'entity');
  assert.equal(got.compatible,true);
});

await test('follow-up contract classifies period pivot', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  const got=followUpContract.classifyFollowUp('and July?',state());
  assert.equal(got.family,'scope_pivot');
  assert.equal(got.patchKind,'period');
  assert.equal(got.compatible,true);
});

await test('follow-up contract classifies presentation transforms', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  const cases=[
    ['only the problems','problems_only'],
    ['only positives','positives_only'],
    ['more detail','deeper'],
    ['just numbers','numbers_only'],
    ['give me the management version','management']
  ];
  for(const [text,mode] of cases){
    const got=followUpContract.classifyFollowUp(text,state());
    assert.equal(got.family,'presentation',text);
    assert.equal(got.mode,mode,text);
    assert.equal(got.compatible,true,text);
  }
});

await test('follow-up contract classifies evidence and answer-lineage commands', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  assert.deepEqual(
    followUpContract.classifyFollowUp('which exact records?',state()).family,
    'evidence'
  );
  assert.equal(followUpContract.classifyFollowUp('why?',state()).family,'explanation');
  assert.equal(followUpContract.classifyFollowUp('audit this answer',state()).family,'audit');
  assert.equal(followUpContract.classifyFollowUp('machine payload',state()).family,'audit');
});

await test('self-contained business question is classified as standalone new query', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  const got=followUpContract.classifyFollowUp('How many QBOs did Equimin achieve in July 2026?',state());
  assert.equal(got.family,'standalone');
  assert.equal(got.compatible,true);
});

await test('presentation transform is incompatible without a response base', async()=>{
  assert.ok(followUpContract,'followUpContract module must exist');
  const got=followUpContract.classifyFollowUp('only the problems',state({lastResponse:'',responseBase:''}));
  assert.equal(got.family,'presentation');
  assert.equal(got.compatible,false);
  assert.match(got.reason,/previous answer|response/i);
});



const { interpretConversationTurn } = await import('../src/conversation/engine.js');

function plan(overrides={}){
  return {
    intent:'qbo_summary',
    accounts:['Phillips Precision'],
    people:[],
    period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},
    dateBasis:'achievement',
    qboTypes:['Meeting'],
    statuses:[],
    group_by:[],
    ...overrides
  };
}

const snapshot={accounts:['Equimin','Phillips Precision','Lethbridge'],people:[],personAliases:{}};

await test('entity pivot changes only entity dimension and preserves prior period/type scope', async()=>{
  const active=plan();
  const out=interpretConversationTurn({
    text:'what about Equimin?',rawText:'what about Equimin?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101']}}
  });
  assert.equal(out?.operation,'transform_active');
  assert.equal(out?.partial?.followUpEntityText,'equimin');
  assert.deepEqual(out?.partial?.accounts,[]);
  assert.deepEqual(out?.partial?.period,active.period);
  assert.deepEqual(out?.partial?.qboTypes,['Meeting']);
});

await test('period pivot changes only period input and preserves entity/type scope', async()=>{
  const active=plan({accounts:['Equimin']});
  const out=interpretConversationTurn({
    text:'and July?',rawText:'and July?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101']}}
  });
  assert.equal(out?.operation,'transform_active');
  assert.match(String(out?.partial?.followUpDateText||''),/July/i);
  assert.deepEqual(out?.partial?.accounts,['Equimin']);
  assert.deepEqual(out?.partial?.qboTypes,['Meeting']);
});

await test('show all keeps historical drilldown behavior before p0.4.3 but never enters drilldown in p0.4.3', async()=>{
  const active=plan({accounts:['Equimin']});
  const out=interpretConversationTurn({
    text:'show all',rawText:'show all',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101','102']},lastResponse:'2 QBOs',responseBase:'2 QBOs'}
  });
  const {CHUCK_VERSION}=await import('../src/config.js');
  if(['3.9.97-ph1p0.4.3','3.9.97-ph1p0.5'].includes(CHUCK_VERSION)){
    assert.notEqual(out?.operation,'drilldown_last');
    assert.notEqual(out?.partial?.intent,'drilldown_last');
  }else{
    assert.equal(out?.operation,'drilldown_last');
    assert.equal(out?.partial?.intent,'drilldown_last');
  }
});

await test('incompatible analytical follow-up asks for clarification instead of broadening an ownership lookup', async()=>{
  const active=plan({intent:'organization_lookup',accounts:['Lethbridge'],qboTypes:[],period:null});
  const out=interpretConversationTurn({
    text:'rank them by QBOs',rawText:'rank them by QBOs',snapshot,
    memory:{activePlan:active,lastResult:{kind:'organization-lookup',recordIds:[]},lastResponse:'Lethbridge owner',responseBase:'Lethbridge owner'}
  });
  assert.equal(out?.operation,'transform_active');
  assert.equal(out?.partial?.intent,'organization_lookup');
  assert.match(String(out?.partial?.clarification?.message||''),/doesn.t fit|restate|which .*rank|analytical/i);
  assert.deepEqual(out?.partial?.accounts,['Lethbridge']);
});

await test('compatible analytical follow-up keeps prior scope and becomes universal analysis instead of pronoun-only reference resolution', async()=>{
  const active=plan({intent:'qbo_summary',accounts:['Equimin'],qboTypes:[]});
  const out=interpretConversationTurn({
    text:'rank them by QBOs',rawText:'rank them by QBOs',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101','102']},lastResponse:'2 QBOs',responseBase:'2 QBOs',referenceFrame:{accounts:['Equimin']}}
  });
  assert.equal(out?.operation,'transform_active');
  assert.equal(out?.partial?.intent,'universal_analysis');
  assert.equal(out?.partial?.followUpAnalysisText,'rank them by QBOs');
  assert.deepEqual(out?.partial?.accounts,['Equimin']);
  assert.equal(out?.source,'analysis-transform');
});

await test('early analytical grammar also fails closed on incompatible ownership results', async()=>{
  const active=plan({intent:'organization_lookup',accounts:['Lethbridge'],qboTypes:[],period:null});
  const out=interpretConversationTurn({
    text:'now by SDR',rawText:'now by SDR',snapshot,
    memory:{activePlan:active,lastResult:{kind:'organization-lookup',recordIds:[]},lastResponse:'Lethbridge owner',responseBase:'Lethbridge owner'}
  });
  assert.equal(out?.operation,'transform_active');
  assert.equal(out?.partial?.intent,'organization_lookup');
  assert.match(String(out?.partial?.clarification?.message||''),/doesn.t fit|restate|analytical/i);
});

await test('contextual analytical follow-up remains compatible with existing ad-hoc analytical results', async()=>{
  const active=plan({intent:'ad_hoc_analysis',accounts:['Equimin'],qboTypes:[],queryPlan:{plan_id:'adhoc-395',group_by:['account'],metrics:[{id:'qbo_total'}]}});
  const out=interpretConversationTurn({
    text:'now by SDR',rawText:'now by SDR',snapshot,
    memory:{activePlan:active,lastResult:{kind:'ad-hoc-analysis',recordIds:['101','102']},lastResponse:'Equimin — 2',responseBase:'Equimin — 2'}
  });
  assert.equal(out?.operation,'transform_active');
  assert.equal(out?.partial?.intent,'universal_analysis');
  assert.equal(out?.source,'analysis-transform');
});

await test('self-contained business query still bypasses contextual transformation', async()=>{
  const active=plan({accounts:['Phillips Precision']});
  const out=interpretConversationTurn({
    text:'How many QBOs did Equimin achieve in July 2026?',
    rawText:'How many QBOs did Equimin achieve in July 2026?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101']}}
  });
  assert.equal(out,null);
});


const { transformLastResponse } = await import('../src/conversation/responseIntelligence.js');

await test('presentation transforms always re-root on immutable responseBase across a chain', async()=>{
  const responseBase=[
    'Strong QBO growth',
    'Show rate improved',
    'RFQ accepted',
    'NDA accepted',
    'High signal meeting',
    'No Show rate increased'
  ].join('\n');
  const baseMemory={
    activePlan:plan({accounts:['Equimin']}),
    lastResult:{kind:'qbo-summary',recordIds:['101','102']},
    lastResponse:responseBase,
    responseBase
  };
  const summary=await transformLastResponse({request:{mode:'summary'},memory:baseMemory,env:{}});
  assert.doesNotMatch(summary,/No Show rate increased/);
  const problems=await transformLastResponse({
    request:{mode:'problems_only'},
    memory:{...baseMemory,lastResponse:summary},
    env:{}
  });
  assert.match(problems,/No Show rate increased/);
});

await test('more detail uses retained deterministic record lineage and deduplicates Response IDs', async()=>{
  const response=await transformLastResponse({
    request:{mode:'deeper'},
    memory:{
      activePlan:plan({accounts:['Equimin']}),
      responseBase:'2 QBOs',
      lastResponse:'2 QBOs',
      lastResult:{kind:'qbo-summary',recordIds:['101','101','102'],metadata:{total:2}}
    },
    env:{},
    snapshot:null
  });
  assert.match(response,/Retained evidence: 2 Response IDs/);
  assert.match(response,/101, 102/);
});

await test('why follow-up targets the previous answer and preserves original business intent and scope', async()=>{
  const active=plan({intent:'qbo_summary',accounts:['Equimin']});
  const out=interpretConversationTurn({
    text:'why?',rawText:'why?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101','102']},lastResponse:'2 QBOs',responseBase:'2 QBOs'}
  });
  assert.equal(out?.operation,'explain_last');
  assert.equal(out?.partial?.intent,'explain_last');
  assert.equal(out?.partial?.originalIntent,'qbo_summary');
  assert.deepEqual(out?.partial?.accounts,['Equimin']);
});

await test('exact-record follow-up targets retained last-result lineage without changing base scope', async()=>{
  const active=plan({intent:'qbo_summary',accounts:['Equimin']});
  const out=interpretConversationTurn({
    text:'which exact records?',rawText:'which exact records?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101','102']},lastResponse:'2 QBOs',responseBase:'2 QBOs'}
  });
  assert.equal(out?.operation,'drilldown_last');
  assert.equal(out?.partial?.intent,'drilldown_last');
  assert.equal(out?.partial?.originalIntent,'qbo_summary');
  assert.deepEqual(out?.partial?.accounts,['Equimin']);
});


const { saveConversationMemory } = await import('../src/memory/conversation.js');

await test('conversation state stays bounded while preserving semantic follow-up fields', async()=>{
  const huge='x'.repeat(220000);
  const oversizedPlan={
    intent:'ad_hoc_analysis',
    accounts:['Equimin'],
    people:[],
    period:{kind:'month',label:'August 2026',startDate:'2026-08-01',endDate:'2026-08-31'},
    dateBasis:'achievement',
    requestContract:{
      request_id:'req-395',
      raw_text:huge,
      entities:{accounts:['Equimin'],people:[],response_ids:[],companies:[]},
      filters:[{field:'account',operator:'eq',value:'Equimin',required:true}],
      semantic_contract:{version:'3.9.11',constraints:Array.from({length:400},(_,i)=>({id:`c${i}`,raw_text:huge}))}
    },
    semanticContract:{version:'3.9.11',ok:true,constraints:Array.from({length:400},(_,i)=>({id:`c${i}`,raw_text:huge}))},
    queryPlan:{
      schema_version:'chuck-query-plan-v1',plan_id:'plan-395',intent:'ad_hoc_analysis',objective:'Rank accounts by QBOs',question:huge,
      scope:{period:{kind:'month',start:'2026-08-01',end:'2026-08-31',label:'August 2026',date_field:'booked_date'},filters:[{field:'account',operator:'eq',value:'Equimin'}]},
      group_by:['account'],metrics:[{id:'qbo_total',operation:'count'}],planner:{source:'deterministic',confidence:1}
    },
    intelligenceMeta:{plan_id:'plan-395',analysis_id:'analysis-395',trace:huge}
  };
  const oversizedResult={
    kind:'ad-hoc-analysis',title:'Ranked accounts',summary:'Equimin — 2',recordIds:['101','102'],
    fullResultRows:[{group:{account:'Equimin'},group_label:'Equimin',metrics:{qbo_total:2},record_count:2,response_ids:['101','102'],record:{blob:huge,email:'sensitive@example.com'}}],
    analysisRows:[{group:{account:'Equimin'},group_label:'Equimin',metrics:{qbo_total:2},record_count:2,response_ids:['101','102'],blob:huge}],
    metadata:{result_id:'result-395',result_shape:'RANKING',total:2}
  };
  const context={channelId:'D395BOUND',userId:'U395BOUND',messageTs:'1.395',text:'rank them by QBOs',env:{}};
  const saved=await saveConversationMemory(context,{activePlan:oversizedPlan,lastResult:oversizedResult,lastResponse:'Equimin — 2',responseBase:'Equimin — 2',deferProvenance:true});
  const bytes=Buffer.byteLength(JSON.stringify(saved));
  assert.ok(bytes < 131072,`conversation state should stay below 128 KiB, got ${bytes} bytes`);
  assert.equal(saved.activePlan.intent,'ad_hoc_analysis');
  assert.deepEqual(saved.activePlan.accounts,['Equimin']);
  assert.equal(saved.activePlan.queryPlan.plan_id,'plan-395');
  assert.equal(saved.activePlan.requestContract.request_id,'req-395');
  assert.deepEqual(saved.activePlan.requestContract.entities.accounts,['Equimin']);
  assert.equal(saved.lastResult.resultId,'result-395');
  assert.deepEqual(saved.lastResult.recordIds,['101','102']);
  assert.equal(saved.lastResult.fullResultRows[0].record,undefined);
  assert.deepEqual(saved.lastResult.fullResultRows[0].response_ids,['101','102']);
});


await test('acceptance corpus retains the declared 621 pairs and 140 multi-turn chains', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const corpus=fs.readFileSync(path.join(here,'../docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt'),'utf8');
  assert.equal((corpus.match(/^\[PAIR \d{4}\]$/gm)||[]).length,621);
  assert.equal((corpus.match(/^\[CHAIN \d{4}\]$/gm)||[]).length,140);
});

await test('all 23 generic matrix follow-up operators map to a non-unknown Part-2 family', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const corpus=fs.readFileSync(path.join(here,'../docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt'),'utf8');
  const firstBase=corpus.slice(corpus.indexOf('[PAIR 0001]'),corpus.indexOf('[PAIR 0024]'));
  const operators=[...firstBase.matchAll(/^USER 2:\s*(.+)$/gm)].map(match=>match[1].trim());
  assert.equal(operators.length,23);
  const broadState=state({
    activePlan:plan({intent:'qbo_summary',accounts:['Phillips Precision']}),
    lastResult:{kind:'qbo-summary',recordIds:['101','102']},
    lastResponse:'2 QBOs\nNo Show rate increased\nShow rate improved',
    responseBase:'2 QBOs\nNo Show rate increased\nShow rate improved',
    referenceFrame:{accounts:['Phillips Precision'],responseIds:['101','102']}
  });
  for(const operator of operators){
    const got=followUpContract.classifyFollowUp(operator,broadState);
    assert.notEqual(got.family,'unknown',operator);
  }
});

await test('representative Part-2 chain changes entity then period without leaking the old scope', async()=>{
  const august=plan({intent:'qbo_summary',accounts:['Phillips Precision'],qboTypes:[]});
  const entity=interpretConversationTurn({text:'what about Equimin?',rawText:'what about Equimin?',snapshot,memory:{activePlan:august,lastResult:{kind:'qbo-summary',recordIds:['101']}}});
  assert.equal(entity?.partial?.followUpEntityText,'equimin');
  const resolvedEntity={...entity.partial,accounts:['Equimin']};
  delete resolvedEntity.followUpEntityText;
  const july=interpretConversationTurn({text:'and July?',rawText:'and July?',snapshot,memory:{activePlan:resolvedEntity,lastResult:{kind:'qbo-summary',recordIds:['201']}}});
  assert.deepEqual(july?.partial?.accounts,['Equimin']);
  assert.match(String(july?.partial?.followUpDateText||''),/July/i);
  assert.equal(july?.partial?.intent,'qbo_summary');
});

await test('3.9.95ph1 release behavior remains valid in approved successor', async()=>{
  const config=await import('../src/config.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const pkg=JSON.parse(fs.readFileSync(path.join(here,'../package.json'),'utf8'));
  assert.ok(['3.9.95ph1','3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.95ph1','3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(pkg.version));
  assert.match(String(config.CHUCK_PHASE?.acceptance||''),/multi-turn|follow-up|conversation/i);
  assert.match(String(pkg.description||''),/multi-turn|follow-up|conversation/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.95ph1 focused regression: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
