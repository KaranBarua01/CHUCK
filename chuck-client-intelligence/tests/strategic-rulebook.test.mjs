import test from 'node:test';
import assert from 'node:assert/strict';
import {processMeeting} from '../src/intelligence/engine.mjs';
import {buildConnectedGraph} from '../src/connected/graph.mjs';
import {DEFAULT_STRATEGIC_RULEBOOK} from '../src/strategy/rulebook.mjs';
import {evaluateStrategicRulebook} from '../src/strategy/evaluator.mjs';
import {TRUE,FALSE,UNKNOWN,andTruth,orTruth,notTruth,evaluateCondition} from '../src/strategy/conditions.mjs';
import {validateStrategicRulebook} from '../../shared/strategy-contract/v1/rulebook-validator.mjs';
import {validateStrategicEvaluation} from '../../shared/strategy-contract/v1/evaluation-validator.mjs';

const hex=x=>x.repeat(64);
function meeting(i,body){
 const rootTs=String(1792512642+i*1000)+'.852499';
 const title='Bremer <> Fives - Introduction';
 return processMeeting({
  clientId:'bremer',meeting:{id:'cb_strategic_'+i,title},
  source:{
   system:'circleback_slack_summary',workspaceId:'T0AGTJJ2562',
   channelId:'C0BMTE5G97D',rootTs,
   sourceHash:i.toString(16).repeat(64),sourceVersion:1,
   fingerprintVersion:'cb-source-v2-stable-block-ids',
   units:[
    {unitId:rootTs,version:1,contentHash:hex('a'),userId:'U0B4Q20EP71',
     text:'<https://circleback.ai/meetings/test|*'+title+'*>'},
    {unitId:String(1792512643+i*1000)+'.952499',threadTs:rootTs,
     version:1,contentHash:hex('c'),userId:'U0B4Q20EP71',text:body}
   ]
  }
 },{processedAt:'2026-10-22T00:00:00Z'});
}
const base='*Overview*\n• Fives needs aluminum castings, 400 units per year\n'+
 '• Bremer can manufacture aluminum castings';
const graph=body=>buildConnectedGraph([meeting(1,body)]);
function book(when,blockers=[],version='1.0.0'){
 return {
  schema:'CHUCK_STRATEGIC_RULEBOOK/v1',version,client_id:'bremer',status:'reviewed',
  rules:[{
   id:'test_rule',version,category:'qualification',scope:'business_case',
   purpose:'Synthetic verified rule test',result_code:'review_candidate',
   when,blockers,indicators:[],unresolved:[]
  }]
 };
}
const comparison=(operator,expected,unit='units/year')=>({
 claim:{predicate:'annual_quantity',subject:'buyer',operator,expected,unit}
});
const first=(evaluation,id='supplier_capability_screen')=>evaluation.results.find(x=>x.rule_id===id);
const context=(g)=>{
 const c=g.nodes.find(x=>x.kind==='business_case');
 const find=predicate=>g.edges.filter(e=>e.from===c.id&&e.predicate===predicate).map(e=>e.to);
 return {caseId:c.id,recordId:c.record_id,roles:{
  case:c.id,buyer:find('case_involves_buyer')[0],
  supplier:find('case_involves_supplier')[0],
  product:find('case_includes_product')[0]
 }};
};

test('SI-501: bundled rulebook is reviewed, versioned, strict and immutable',()=>{
 assert.equal(validateStrategicRulebook(DEFAULT_STRATEGIC_RULEBOOK).ok,true);
 assert.equal(DEFAULT_STRATEGIC_RULEBOOK.client_id,'bremer');
 assert.equal(Object.isFrozen(DEFAULT_STRATEGIC_RULEBOOK),true);
 assert.equal(Object.isFrozen(DEFAULT_STRATEGIC_RULEBOOK.rules[0].when),true);
 assert(DEFAULT_STRATEGIC_RULEBOOK.rules.some(x=>x.blockers.length>0));
});
test('SI-501: default screening captures direct source evidence but cannot confirm supplier fit',async()=>{
 const g=await graph(base),evaluated=await evaluateStrategicRulebook(g);
 const validation=validateStrategicEvaluation(evaluated);
 assert.equal(validation.ok,true,validation.errors.join('\n'));
 assert.equal(evaluated.schema,'CHUCK_STRATEGIC_EVALUATION/v1');
 const r=first(evaluated);
 assert(r);
 assert.equal(r.trigger.truth,TRUE);
 assert.equal(r.outcome,'awaiting_blocker_clearance');
 assert.equal(r.blockers[0].trace.truth,UNKNOWN);
 assert(r.basis_ids.length>=3);
 assert(r.basis_ids.every(id=>g.nodes.some(n=>n.id===id)||
  g.claims.some(c=>c.id===id)||g.edges.some(e=>e.id===id)));
 assert.equal(r.unresolved.find(x=>x.code==='capacity').code,'capacity');
 assert.equal(evaluated.processing.review_required,true);
});
test('SI-501: explicit technical limitation blocks candidate even alongside reported capability',async()=>{
 const g=await graph(base+'\n• Bremer cannot manufacture aluminum castings');
 const r=first(await evaluateStrategicRulebook(g));
 assert.equal(r.trigger.truth,TRUE);
 assert.equal(r.blockers[0].trace.truth,TRUE);
 assert.equal(r.outcome,'blocked');
 assert(r.blockers[0].trace.references.some(id=>g.claims.some(c=>c.id===id)));
});
test('SI-501: missing requirement or capability is UNKNOWN, not false or positive',async()=>{
 const g=await graph('*Overview*\n• Fives needs aluminum castings');
 const r=first(await evaluateStrategicRulebook(g));
 assert.equal(r.trigger.truth,UNKNOWN);
 assert.equal(r.outcome,'insufficient_evidence');
 assert.equal(r.blockers[0].trace.truth,UNKNOWN);
});
test('SI-501: numeric comparisons enforce exact units and explicit provenance',async()=>{
 const g=await graph(base);
 const under=await evaluateStrategicRulebook(g,{rulebook:book(comparison('gte',500))});
 const above=await evaluateStrategicRulebook(g,{rulebook:book(comparison('gte',200))});
 assert.equal(under.results[0].trigger.truth,FALSE);
 assert.equal(under.results[0].outcome,'not_triggered');
 assert.equal(above.results[0].trigger.truth,TRUE);
 assert.equal(above.results[0].outcome,'candidate_for_review');
 const mismatch=await evaluateStrategicRulebook(g,{rulebook:book(comparison('gte',200,'items/month'))});
 assert.equal(mismatch.results[0].trigger.truth,UNKNOWN);
 assert.equal(mismatch.results[0].trigger.reason,'incompatible_or_untyped_value');
});
test('SI-501: between, in, equality and negation obey three-valued semantics',async()=>{
 const g=await graph(base);
 for(const [condition,expected] of [
  [comparison('between',{min:350,max:450}),TRUE],
  [comparison('between',{min:500,max:800}),FALSE],
  [comparison('in',[100,400,900]),TRUE],
  [comparison('in',[100,900]),FALSE],
  [comparison('eq',400),TRUE],
  [comparison('ne',400),FALSE]
 ]){
  const r=(await evaluateStrategicRulebook(g,{rulebook:book(condition)})).results[0];
  assert.equal(r.trigger.truth,expected,JSON.stringify(condition));
 }
 assert.equal(andTruth([TRUE,UNKNOWN]),UNKNOWN);
 assert.equal(andTruth([FALSE,UNKNOWN]),FALSE);
 assert.equal(orTruth([FALSE,UNKNOWN]),UNKNOWN);
 assert.equal(orTruth([TRUE,UNKNOWN]),TRUE);
 assert.equal(notTruth(UNKNOWN),UNKNOWN);
 assert.equal(notTruth(TRUE),FALSE);
});
test('SI-501: unreviewed identities explicitly fail reviewed-identity tests',async()=>{
 const g=await graph(base);
 const buyer=(await evaluateStrategicRulebook(g,{
  rulebook:book({identity:{role:'buyer',resolution:'resolved'}})
 })).results[0];
 const supplier=(await evaluateStrategicRulebook(g,{
  rulebook:book({identity:{role:'supplier',resolution:'resolved'}})
 })).results[0];
 assert.equal(buyer.trigger.truth,FALSE);
 assert.equal(supplier.trigger.truth,TRUE);
 assert.equal(buyer.outcome,'not_triggered');
});
test('SI-501: missing graph records do not become true from NOT or ALL/ANY',async()=>{
 const g=await graph(base);
 const absent={claim:{predicate:'definitely_nonexistent',subject:'buyer',operator:'exists'}};
 const r=await evaluateStrategicRulebook(g,{rulebook:book({not:absent})});
 assert.equal(r.results[0].trigger.truth,UNKNOWN);
 const combo=await evaluateStrategicRulebook(g,{rulebook:book({all:[
  {claim:{predicate:'buyer_requirement',subject:'buyer',operator:'exists'}},
  absent
 ]})});
 assert.equal(combo.results[0].trigger.truth,UNKNOWN);
});
test('SI-501: a neutral claim is not explicit negative counter-evidence',async()=>{
 const g=await graph(base);
 const check={claim:{predicate:'buyer_requirement',subject:'buyer',
  operator:'exists',polarity:'positive'}};
 const out=(await evaluateStrategicRulebook(g,{rulebook:book(check)})).results[0];
 assert.equal(out.trigger.truth,UNKNOWN);
 assert.equal(out.trigger.reason,'neutral_or_no_qualifying_evidence');
 const explicitlyNegative=structuredClone(g);
 const actual=explicitlyNegative.claims.find(c=>c.predicate==='buyer_requirement');
 assert(actual);
 actual.polarity='negative';
 const against=(await evaluateStrategicRulebook(explicitlyNegative,{rulebook:book(check)})).results[0];
 assert.equal(against.trigger.truth,FALSE);
 assert.equal(against.trigger.reason,'explicit_counter_evidence');
});

test('SI-501: conditional, hypothetical and unverified claims are not evidence of confirmed facts',async()=>{
 const g=await graph(base);
 const caseId=g.nodes.find(n=>n.kind==='business_case').id;
 const source=g.claims.find(c=>c.predicate==='buyer_requirement'&&c.case_ids.includes(caseId));
 assert(source);
 for(const change of [
  {modality:'conditional'},
  {modality:'hypothetical'},
  {verification:'unverified'},
  {lifecycle:'retracted'},
  {review_status:'rejected'}
 ]){
  const modified=structuredClone(g);
  Object.assign(modified.claims.find(c=>c.id===source.id),change);
  const r=first(await evaluateStrategicRulebook(modified));
  assert.equal(r.trigger.truth,UNKNOWN,JSON.stringify(change));
 }
});
test('SI-501: conflicting explicit source values and conflicting polarities do not become certainty',async()=>{
 const g=await graph(base);
 const ctx=context(g);
 const baseline=await evaluateStrategicRulebook(g,{rulebook:book(comparison('gte',200))});
 assert.equal(baseline.results[0].trigger.truth,TRUE);
 const duplicate=structuredClone(g);
 const quantity=duplicate.claims.find(c=>c.predicate==='annual_quantity'&&c.case_ids.includes(ctx.caseId));
 assert(quantity);
 const other=structuredClone(quantity);
 other.id='claim_'+'a'.repeat(40);
 other.value={kind:'number',value:600,unit:'units/year'};
 duplicate.claims.push(other);
 duplicate.processing.coverage.claims=duplicate.claims.length;
 const r=(await evaluateStrategicRulebook(duplicate,{rulebook:book(comparison('gte',200))})).results[0];
 assert.equal(r.trigger.truth,UNKNOWN);
 assert.equal(r.trigger.reason,'inconsistent_source_values');
});
test('SI-501: graph, scope and rulebook versions are pinned to exact source hashes',async()=>{
 const g=await graph(base),a=await evaluateStrategicRulebook(g);
 const again=await evaluateStrategicRulebook(structuredClone(g));
 assert.deepEqual(a,again);
 assert.equal(a.scope.client_id,'bremer');
 assert.equal(a.graph.sources[0].source_hash,g.sources[0].source_hash);
 assert.equal(a.graph.identity_hash,g.identity.snapshot_hash);
 const changed=structuredClone(DEFAULT_STRATEGIC_RULEBOOK);
 changed.version='1.0.1';
 const b=await evaluateStrategicRulebook(g,{rulebook:changed});
 assert.notEqual(a.rulebook.hash,b.rulebook.hash);
 assert.equal(a.results[0].rule_version,'1.0.0');
});
test('SI-501: rejects unsafe rulebooks, extra fields, executable values and duplicates',async()=>{
 const g=await graph(base);
 for(const bad of [
  {...book({claim:{predicate:'x',subject:'buyer',operator:'exists'}}),client_id:'other'},
  book({eval:'globalThis.fetch()'}),
  book({claim:{predicate:'annual_quantity',subject:'buyer',operator:'gte',expected:5}}),
  book({claim:{predicate:'annual_quantity',subject:'buyer',operator:'in',expected:[1,2]}}),
  book({claim:{predicate:'annual_quantity',subject:'buyer',operator:'between',expected:{min:500,max:10},unit:'units/year'}}),
  book({claim:{predicate:'buyer_requirement',subject:'buyer',operator:'exists',expected:'yes'}})
 ]){
  const checked=validateStrategicRulebook(bad);
  assert.equal(checked.ok,false,JSON.stringify(bad));
  await assert.rejects(()=>evaluateStrategicRulebook(g,{rulebook:bad}),/STRATEGIC_RULEBOOK_INVALID/);
 }
 const duplicate=book({identity:{role:'buyer',resolution:'resolved'}});
 duplicate.rules.push({...structuredClone(duplicate.rules[0])});
 assert.equal(validateStrategicRulebook(duplicate).ok,false);
 const huge=book({not:{not:{not:{not:{not:{not:{not:{not:{not:{
  claim:{predicate:'buyer_requirement',subject:'buyer',operator:'exists'}
 }}}}}}}}}});
 assert.equal(validateStrategicRulebook(huge).ok,false);
});
test('SI-501: output schema rejects tampered outcome, provenance and rule versions',async()=>{
 const e=await evaluateStrategicRulebook(await graph(base));
 const bad=structuredClone(e);
 bad.results[0].outcome='candidate_for_review';
 assert.equal(validateStrategicEvaluation(bad).ok,false);
 const bad2=structuredClone(e);
 const supported=bad2.results.find(x=>x.rule_id==='supplier_capability_screen');
 assert(supported.basis_ids.length>0);
 supported.basis_ids=[];
 assert.equal(validateStrategicEvaluation(bad2).ok,false);
 const bad3=structuredClone(e);
 bad3.processing.evaluated_rules=100;
 assert.equal(validateStrategicEvaluation(bad3).ok,false);
});
test('SI-501: no external network, AI model, R2 or D1 dependency',async()=>{
 const g=await graph(base),old=globalThis.fetch;
 try{
  globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  const r=await evaluateStrategicRulebook(g);
  assert.equal(r.schema,'CHUCK_STRATEGIC_EVALUATION/v1');
 }finally{globalThis.fetch=old;}
});
