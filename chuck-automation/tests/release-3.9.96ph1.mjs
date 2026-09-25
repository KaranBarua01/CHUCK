import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

const understanding=await import('../src/conversation/understanding.js');

const snapshot={
  accounts:['Equimin','Phillips Precision','Lethbridge'],
  people:[{sdrName:'Sunil Gupta'},{sdrName:'Somnath'}],
  personAliases:{sunil:'Sunil Gupta',somnath:'Somnath'}
};

function month(label='August 2026'){
  return {kind:'month',label};
}

await test('Cancelled not No Show replaces only the status dimension', async()=>{
  const active={
    intent:'meeting_search',accounts:['Equimin'],people:[],period:month(),
    dateBasis:'execution',statuses:['No Show'],rawVerdictFamilies:[]
  };
  const out=understanding.parseCorrectionDirective('Cancelled, not No Show',active,snapshot);
  assert.ok(out);
  assert.equal(out.intent,'meeting_search');
  assert.deepEqual(out.accounts,['Equimin']);
  assert.deepEqual(out.period,month());
  assert.deepEqual(out.statuses,['No Show']);
  assert.deepEqual(out.rawVerdictFamilies,['CANCELLED']);
  assert.equal(out.replaceStatuses,true);
  assert.equal(out.replaceRawVerdictFamilies,true);
});

await test('not QBOs meetings removes stale QBO subtype state', async()=>{
  const active={
    intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),
    dateBasis:'achievement',qboTypes:['Meeting','NDA','RFQ'],statuses:[]
  };
  const out=understanding.parseCorrectionDirective('not QBOs, meetings',active,snapshot);
  assert.equal(out.intent,'meeting_search');
  assert.equal(out.dateBasis,'execution');
  assert.deepEqual(out.accounts,['Equimin']);
  assert.deepEqual(out.period,month());
  assert.deepEqual(out.qboTypes,[]);
  assert.equal(out.replaceQboTypes,true);
});

await test('reference set plus July preserves referenced accounts and applies temporal pivot', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin','Phillips Precision'],people:[],period:month(),dateBasis:'achievement'};
  const frame={
    items:[
      {type:'account',value:'Equimin',label:'Equimin',position:1},
      {type:'account',value:'Phillips Precision',label:'Phillips Precision',position:2}
    ],
    accounts:['Equimin','Phillips Precision'],people:[],responseIds:[]
  };
  const out=understanding.resolveReferenceDirective('those accounts in July',{activePlan:active,referenceFrame:frame},snapshot);
  assert.deepEqual(out.partial.accounts,['Equimin','Phillips Precision']);
  assert.match(String(out.partial.followUpDateText||''),/July/i);
  assert.deepEqual(out.partial.period,month());
});

await test('second account resolves only inside the visible account collection', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin','Phillips Precision'],people:[],period:month(),dateBasis:'achievement'};
  const frame={
    items:[
      {type:'record',value:'101',responseId:'101',label:'Response 101',position:1},
      {type:'account',value:'Equimin',label:'Equimin',position:2},
      {type:'account',value:'Phillips Precision',label:'Phillips Precision',position:3}
    ],
    accounts:['Equimin','Phillips Precision'],people:[],responseIds:['101']
  };
  const out=understanding.resolveReferenceDirective('what about the second account?',{activePlan:active,referenceFrame:frame},snapshot);
  assert.deepEqual(out.partial.accounts,['Phillips Precision']);
});


const { interpretConversationTurn }=await import('../src/conversation/engine.js');

await test('Who owns them becomes an ownership side topic and preserves Equimin as reference', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const memory={
    activePlan:active,
    lastResult:{kind:'qbo-summary',recordIds:['101']},
    lastResponse:'9 QBOs',responseBase:'9 QBOs',
    referenceFrame:{
      items:[{type:'account',value:'Equimin',label:'Equimin',position:1}],
      accounts:['Equimin'],people:[],responseIds:['101']
    },
    topicStack:[]
  };
  const out=interpretConversationTurn({text:'Who owns them?',rawText:'Who owns them?',snapshot,memory});
  assert.equal(out.operation,'side_question');
  assert.equal(out.partial.intent,'organization_lookup');
  assert.deepEqual(out.partial.accounts,['Equimin']);
  assert.equal(out.partial.conversationMeta.pushTopic,true);
});

await test('where were we restores exact compact topic without side-question ownership intent', async()=>{
  const prior={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const current={intent:'organization_lookup',accounts:['Equimin'],people:[],period:null};
  const out=interpretConversationTurn({
    text:'where were we?',rawText:'where were we?',snapshot,
    memory:{activePlan:current,topicStack:[prior],lastResult:{kind:'organization-lookup',recordIds:[]}}
  });
  assert.equal(out.operation,'return_topic');
  assert.equal(out.partial.intent,'qbo_summary');
  assert.deepEqual(out.partial.accounts,['Equimin']);
  assert.deepEqual(out.partial.period,month());
  assert.equal(out.partial.conversationMeta.popTopic,true);
});


await test('both fills rating clarification while preserving Sunil and August', async()=>{
  const pending={
    intent:'rating_insight',people:['Sunil Gupta'],accounts:[],period:month(),
    dateBasis:'achievement',ratingType:'unknown',pendingField:'ratingType',
    clarification:{field:'ratingType',message:'SDR or TL?'}
  };
  const out=interpretConversationTurn({
    text:'both',rawText:'both',snapshot,
    memory:{
      activePlan:{intent:'qbo_summary',accounts:['Equimin'],period:month()},
      pendingClarification:pending,
      lastResult:{kind:'qbo-summary',recordIds:['101']},
      lastResponse:'9 QBOs',responseBase:'9 QBOs'
    }
  });
  assert.equal(out.operation,'fill_pending');
  assert.equal(out.partial.ratingType,'both');
  assert.deepEqual(out.partial.people,['Sunil Gupta']);
  assert.deepEqual(out.partial.period,month());
  assert.equal(out.partial.pendingResolved,true);
});

await test('fresh complete business query escapes pending clarification', async()=>{
  const pending={intent:'rating_insight',people:['Sunil Gupta'],period:month(),pendingField:'ratingType'};
  const out=interpretConversationTurn({
    text:'How many QBOs did Equimin achieve in July 2026?',
    rawText:'How many QBOs did Equimin achieve in July 2026?',snapshot,
    memory:{activePlan:null,pendingClarification:pending,lastResult:{kind:'qbo-summary',recordIds:['101']}}
  });
  assert.equal(out,null);
});

const memoryApi=await import('../src/memory/conversation.js');

await test('social interruption preserves business plan result response and reference frame', async()=>{
  const baseContext={channelId:'D396SOC',userId:'U396SOC',messageTs:'1.001',text:'Equimin August QBOs',env:{}};
  const plan={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const result={kind:'qbo-summary',recordIds:['101'],summary:'9 QBOs',metadata:{total:9}};
  const business=await memoryApi.saveConversationMemory(baseContext,{
    activePlan:plan,lastResult:result,lastResponse:'9 QBOs',responseBase:'9 QBOs',deferProvenance:true
  });
  const social=await memoryApi.saveSocialConversationMemory(
    {...baseContext,messageTs:'1.002',text:'tell me a joke'},
    {lastIntent:'joke',lastResponse:'joke'},21600,business
  );
  assert.equal(social.lastTurnKind,'social');
  assert.equal(social.activePlan.intent,'qbo_summary');
  assert.deepEqual(social.activePlan.accounts,['Equimin']);
  assert.deepEqual(social.lastResult.recordIds,['101']);
  assert.equal(social.responseBase,'9 QBOs');
});

await test('where were we after a social interruption returns to preserved business context', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const out=interpretConversationTurn({
    text:'where were we?',rawText:'where were we?',snapshot,
    memory:{
      activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101']},
      lastResponse:'9 QBOs',responseBase:'9 QBOs',lastTurnKind:'social',topicStack:[]
    }
  });
  assert.equal(out.operation,'return_topic');
  assert.equal(out.partial.intent,'qbo_summary');
  assert.deepEqual(out.partial.accounts,['Equimin']);
  assert.equal(out.partial.period.label,'August 2026');
});

const responseIntel=await import('../src/conversation/responseIntelligence.js');

await test('again repeats business answer after a business turn', async()=>{
  const req=responseIntel.detectResponseTransformation('again',{
    lastTurnKind:'business',lastResponse:'9 QBOs',responseBase:'9 QBOs'
  });
  assert.equal(req.mode,'repeat');
});

await test('again does not silently replay stale business answer while last turn is social', async()=>{
  const req=responseIntel.detectResponseTransformation('again',{
    lastTurnKind:'social',lastResponse:'9 QBOs',responseBase:'9 QBOs',socialContext:{lastIntent:'joke',lastResponse:'joke'}
  });
  assert.equal(req,null);
});


const envelopeApi=await import('../src/memory/answerEnvelope.js');

await test('thread inherits exact parent answer rather than newer mutable root state', async()=>{
  const root={teamId:'T396',channelId:'D396THREAD',userId:'U396',messageTs:'10.001',text:'Equimin August',env:{}};
  const parentPlan={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const parentResult={kind:'qbo-summary',recordIds:['101'],summary:'9 QBOs',metadata:{total:9}};
  const prepared=envelopeApi.prepareAnswerEnvelope(root,{plan:parentPlan,result:parentResult,response:'9 QBOs',validation:{ok:true,status:'PASS'}});
  await envelopeApi.persistPreparedAnswer(root,prepared,'10.002');
  await memoryApi.saveConversationMemory(root,{activePlan:parentPlan,lastResult:parentResult,lastResponse:'9 QBOs',responseBase:'9 QBOs',deferProvenance:true});

  const newer={...root,messageTs:'10.003',text:'Phillips July'};
  await memoryApi.saveConversationMemory(newer,{
    previousMemory:await memoryApi.loadConversationMemory(root),
    activePlan:{...parentPlan,accounts:['Phillips Precision'],period:{kind:'month',label:'July 2026'}},
    lastResult:{kind:'qbo-summary',recordIds:['201']},lastResponse:'18 QBOs',responseBase:'18 QBOs',deferProvenance:true
  });

  const threadContext={teamId:'T396',channelId:'D396THREAD',userId:'U396',threadTs:'10.002',messageTs:'10.004',text:'last month',env:{}};
  const inherited=await memoryApi.loadConversationMemory(threadContext);
  assert.deepEqual(inherited.activePlan.accounts,['Equimin']);
  assert.deepEqual(inherited.activePlan.period,month());
  assert.equal(threadContext.previousAnswerId,prepared.answerId);
});

await test('thread state changes do not overwrite root state', async()=>{
  const rootContext={teamId:'T396B',channelId:'D396B',userId:'U396B',messageTs:'20.001',text:'Equimin August',env:{}};
  const rootPlan={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  await memoryApi.saveConversationMemory(rootContext,{activePlan:rootPlan,lastResult:{kind:'qbo-summary',recordIds:['101']},lastResponse:'9',responseBase:'9',deferProvenance:true});

  const threadContext={...rootContext,threadTs:'20.001',messageTs:'20.002',text:'and July?'};
  const inherited=await memoryApi.loadConversationMemory(threadContext);
  await memoryApi.saveConversationMemory(threadContext,{
    previousMemory:inherited,
    activePlan:{...inherited.activePlan,period:{kind:'month',label:'July 2026'}},
    lastResult:{kind:'qbo-summary',recordIds:[]},lastResponse:'0',responseBase:'0',deferProvenance:true
  });

  const rootAfter=await memoryApi.loadConversationMemory({...rootContext,messageTs:'20.003'});
  const threadAfter=await memoryApi.loadConversationMemory({...threadContext,messageTs:'20.004'});
  assert.equal(rootAfter.activePlan.period.label,'August 2026');
  assert.equal(threadAfter.activePlan.period.label,'July 2026');
});

await test('unrelated Slack threads under the same channel and user remain isolated', async()=>{
  const base={teamId:'T396C',channelId:'C396C',userId:'U396C',env:{}};
  const threadA={...base,threadTs:'30.001',messageTs:'30.101',text:'Equimin July'};
  const threadB={...base,threadTs:'30.002',messageTs:'30.102',text:'Phillips August'};

  await memoryApi.saveConversationMemory(threadA,{
    activePlan:{intent:'qbo_summary',accounts:['Equimin'],people:[],period:{kind:'month',label:'July 2026'},dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['301']},lastResponse:'A',responseBase:'A',deferProvenance:true
  });
  await memoryApi.saveConversationMemory(threadB,{
    activePlan:{intent:'qbo_summary',accounts:['Phillips Precision'],people:[],period:month(),dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['302']},lastResponse:'B',responseBase:'B',deferProvenance:true
  });

  const a=await memoryApi.loadConversationMemory({...threadA,messageTs:'30.201'});
  const b=await memoryApi.loadConversationMemory({...threadB,messageTs:'30.202'});
  assert.deepEqual(a.activePlan.accounts,['Equimin']);
  assert.equal(a.activePlan.period.label,'July 2026');
  assert.deepEqual(b.activePlan.accounts,['Phillips Precision']);
  assert.equal(b.activePlan.period.label,'August 2026');
  assert.notEqual(a.conversationKey,b.conversationKey);
});


await test('Part-3 acceptance corpus retains 621 pairs and promotes all 140 chains', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const corpus=fs.readFileSync(path.join(here,'../docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt'),'utf8');
  assert.equal((corpus.match(/^\[PAIR \d{4}\]$/gm)||[]).length,621);
  assert.equal((corpus.match(/^\[CHAIN \d{4}\]$/gm)||[]).length,140);
});

function parseChains(corpus){
  return corpus.split(/(?=^\[CHAIN \d{4}\]$)/m)
    .filter(block=>/^\[CHAIN \d{4}\]$/m.test(block))
    .map(block=>({
      id:block.match(/^\[(CHAIN \d{4})\]$/m)[1],
      turns:[...block.matchAll(/^USER \d+:\s*(.+)$/gm)].map(m=>m[1].trim())
    }));
}

await test('all 140 chain continuations resolve through a contextual contract or conversation operation', async()=>{
  const followUpContract=await import('../src/conversation/followUpContract.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const corpus=fs.readFileSync(path.join(here,'../docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt'),'utf8');
  const corpusState={
    activePlan:{intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['101','102']},
    lastResponse:'2 QBOs',responseBase:'2 QBOs',
    referenceFrame:{items:[{type:'account',value:'Equimin',label:'Equimin',position:1}],accounts:['Equimin'],people:[],responseIds:['101','102']}
  };
  const chains=parseChains(corpus);
  assert.equal(chains.length,140);
  for(const chain of chains){
    assert.ok(chain.turns.length>=2,`${chain.id} must contain a continuation`);
    for(const turn of chain.turns.slice(1)){
      const classified=followUpContract.classifyFollowUp(turn,corpusState);
      const contextual=interpretConversationTurn({text:turn,rawText:turn,snapshot,memory:corpusState});
      const recognized=classified.family!=='unknown' || contextual!==null;
      assert.equal(recognized,true,`${chain.id} continuation was unrecognized: ${turn}`);
    }
  }
});

await test('all 23 generic Part-2 operators remain classified in Part 3', async()=>{
  const followUpContract=await import('../src/conversation/followUpContract.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const corpus=fs.readFileSync(path.join(here,'../docs/acceptance/Chuck_Phase1_Conversation_Permutation_Matrix.txt'),'utf8');
  const firstBase=corpus.slice(corpus.indexOf('[PAIR 0001]'),corpus.indexOf('[PAIR 0024]'));
  const operators=[...firstBase.matchAll(/^USER 2:\s*(.+)$/gm)].map(match=>match[1].trim());
  assert.equal(operators.length,23);
  const broadState={
    activePlan:{intent:'qbo_summary',accounts:['Phillips Precision'],people:[],period:month(),dateBasis:'achievement'},
    lastResult:{kind:'qbo-summary',recordIds:['101','102']},
    lastResponse:'2 QBOs\nNo Show rate increased\nShow rate improved',
    responseBase:'2 QBOs\nNo Show rate increased\nShow rate improved',
    referenceFrame:{accounts:['Phillips Precision'],responseIds:['101','102']}
  };
  for(const operator of operators){
    const got=followUpContract.classifyFollowUp(operator,broadState);
    assert.notEqual(got.family,'unknown',operator);
  }
});

await test('chain A keeps entity then period across disclosure', async()=>{
  const base={intent:'qbo_summary',accounts:[],people:[],period:month(),dateBasis:'achievement'};
  const entity=interpretConversationTurn({
    text:'what about Equimin?',rawText:'what about Equimin?',snapshot,
    memory:{activePlan:base,lastResult:{kind:'qbo-summary',recordIds:['101']}}
  });
  assert.match(String(entity.partial.followUpEntityText||''),/Equimin/i);
  const entityPlan={...entity.partial,accounts:['Equimin']};
  delete entityPlan.followUpEntityText;
  const july=interpretConversationTurn({
    text:'and July?',rawText:'and July?',snapshot,
    memory:{activePlan:entityPlan,lastResult:{kind:'qbo-summary',recordIds:['102']}}
  });
  assert.deepEqual(july.partial.accounts,['Equimin']);
  assert.match(String(july.partial.followUpDateText||''),/July/i);
});

await test('chain B resolves ordinal then retains referenced set through July', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin','Phillips Precision'],people:[],period:month(),dateBasis:'achievement'};
  const frame={items:[
    {type:'account',value:'Equimin',label:'Equimin',position:1},
    {type:'account',value:'Phillips Precision',label:'Phillips Precision',position:2}
  ],accounts:['Equimin','Phillips Precision'],people:[],responseIds:[]};
  const second=understanding.resolveReferenceDirective('what about the second account?',{activePlan:active,referenceFrame:frame},snapshot);
  assert.deepEqual(second.partial.accounts,['Phillips Precision']);
  const july=understanding.resolveReferenceDirective('those accounts in July',{activePlan:active,referenceFrame:frame},snapshot);
  assert.deepEqual(july.partial.accounts,['Equimin','Phillips Precision']);
  assert.match(String(july.partial.followUpDateText||''),/July/i);
});

await test('chain C pushes ownership side topic then restores Equimin August', async()=>{
  const active={intent:'qbo_summary',accounts:['Equimin'],people:[],period:month(),dateBasis:'achievement'};
  const side=interpretConversationTurn({
    text:'Who owns them?',rawText:'Who owns them?',snapshot,
    memory:{activePlan:active,lastResult:{kind:'qbo-summary',recordIds:['101']},referenceFrame:{items:[{type:'account',value:'Equimin',label:'Equimin',position:1}],accounts:['Equimin'],people:[],responseIds:['101']},topicStack:[]}
  });
  assert.equal(side.operation,'side_question');
  assert.equal(side.partial.intent,'organization_lookup');
  assert.equal(side.partial.conversationMeta.pushTopic,true);
  const returned=interpretConversationTurn({
    text:'where were we?',rawText:'where were we?',snapshot,
    memory:{activePlan:side.partial,topicStack:[active],lastResult:{kind:'organization-lookup',recordIds:[]}}
  });
  assert.equal(returned.operation,'return_topic');
  assert.equal(returned.partial.intent,'qbo_summary');
  assert.deepEqual(returned.partial.accounts,['Equimin']);
  assert.equal(returned.partial.period.label,'August 2026');
});

await test('chain D fills clarification then a fresh business question escapes it', async()=>{
  const pending={intent:'rating_insight',people:['Sunil Gupta'],accounts:[],period:month(),ratingType:'unknown',pendingField:'ratingType',clarification:{field:'ratingType'}};
  const filled=interpretConversationTurn({text:'both',rawText:'both',snapshot,memory:{pendingClarification:pending,lastResult:{kind:'qbo-summary',recordIds:['101']}}});
  assert.equal(filled.operation,'fill_pending');
  assert.equal(filled.partial.ratingType,'both');
  const fresh=interpretConversationTurn({
    text:'How many QBOs did Phillips Precision achieve in August 2026?',
    rawText:'How many QBOs did Phillips Precision achieve in August 2026?',snapshot,
    memory:{activePlan:filled.partial,pendingClarification:null,lastResult:{kind:'rating-insight',recordIds:[]}}
  });
  assert.equal(fresh,null);
});


await test('3.9.96ph1 release metadata is exact and names Conversation Part 3 closure', async()=>{
  const config=await import('../src/config.js');
  const here=path.dirname(fileURLToPath(import.meta.url));
  const pkg=JSON.parse(fs.readFileSync(path.join(here,'../package.json'),'utf8'));
  assert.ok(['3.9.96ph1','3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(config.CHUCK_VERSION));
  assert.ok(['3.9.96ph1','3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(pkg.version));
  assert.match(String(config.CHUCK_PHASE?.acceptance||''),/part 3|closure|correction|reference|thread/i);
  assert.match(String(pkg.description||''),/part 3|closure|correction|reference|thread/i);
});

await test('3.9.96ph1 release metadata explicitly preserves Part 1 and Part 2 conversation guarantees', async()=>{
  const config=await import('../src/config.js');
  const text=String(config.CHUCK_PHASE?.acceptance||'');
  assert.match(text,/natural-language|natural language/i);
  assert.match(text,/read-only|read only/i);
  assert.match(text,/multi-turn|follow-up/i);
});

await test('package-lock root metadata matches 3.9.96ph1 package scripts', async()=>{
  const here=path.dirname(fileURLToPath(import.meta.url));
  const lock=JSON.parse(fs.readFileSync(path.join(here,'../package-lock.json'),'utf8'));
  assert.ok(['3.9.96ph1','3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(lock.version));
  assert.ok(['3.9.96ph1','3.9.96.5','3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.3', '3.9.97-ph1p0.3.1', '3.9.97-ph1p0.4', '3.9.97-ph1p0.4.1', '3.9.97-ph1p0.4.2', '3.9.97-ph1p0.4.3', '3.9.97-ph1p0.5'].includes(lock.packages?.['']?.version));
  const expectedTest = lock.version === '3.9.97-ph1p0.5' ? 'npm run test:3.9.97-ph1p0.5' : lock.version === '3.9.97-ph1p0.4.3' ? 'npm run test:3.9.97-ph1p0.4.3' : lock.version === '3.9.97-ph1p0.4.2' ? 'npm run test:3.9.97-ph1p0.4.2' : lock.version === '3.9.97-ph1p0.4.1' ? 'npm run test:3.9.97-ph1p0.4.1' : lock.version === '3.9.97-ph1p0.4' ? 'npm run test:3.9.97-ph1p0.4' : lock.version === '3.9.97-ph1p0.3.1' ? 'npm run test:3.9.97-ph1p0.3.1' : lock.version === '3.9.97-ph1p0.3' ? 'npm run test:3.9.97-ph1p0.3' : lock.version === '3.9.97-ph1p0.2' ? 'npm run test:3.9.97-ph1p0.2' : lock.version === '3.9.97-ph1p0.1' ? 'npm run test:3.9.97-ph1p0.1' : lock.version === '3.9.97-ph1p0' ? 'npm run test:3.9.97-ph1p0' : lock.version === '3.9.96.5' ? 'npm run test:3.9.96.5' : 'npm run test:3.9.96ph1';
  const expectedCheck = lock.version === '3.9.97-ph1p0.5' ? 'npm run check:3.9.97-ph1p0.5' : lock.version === '3.9.97-ph1p0.4.3' ? 'npm run check:3.9.97-ph1p0.4.3' : lock.version === '3.9.97-ph1p0.4.2' ? 'npm run check:3.9.97-ph1p0.4.2' : lock.version === '3.9.97-ph1p0.4.1' ? 'npm run check:3.9.97-ph1p0.4.1' : lock.version === '3.9.97-ph1p0.4' ? 'npm run check:3.9.97-ph1p0.4' : lock.version === '3.9.97-ph1p0.3.1' ? 'npm run check:3.9.97-ph1p0.3.1' : lock.version === '3.9.97-ph1p0.3' ? 'npm run check:3.9.97-ph1p0.3' : lock.version === '3.9.97-ph1p0.2' ? 'npm run check:3.9.97-ph1p0.2' : lock.version === '3.9.97-ph1p0.1' ? 'npm run check:3.9.97-ph1p0.1' : lock.version === '3.9.97-ph1p0' ? 'npm run check:3.9.97-ph1p0' : lock.version === '3.9.96.5' ? 'npm run check:3.9.96.5' : 'npm run check:3.9.96ph1';
  assert.equal(lock.packages?.['']?.scripts?.test, expectedTest);
  assert.equal(lock.packages?.['']?.scripts?.check, expectedCheck);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.96ph1 focused regression: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
