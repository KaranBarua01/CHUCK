import test from 'node:test';
import assert from 'node:assert/strict';
import {processMeeting} from '../src/intelligence/engine.mjs';
import {buildConnectedGraph} from '../src/connected/graph.mjs';
import {DEFAULT_IDENTITY_REGISTRY} from '../src/connected/registry.mjs';
import {DEFAULT_STRATEGIC_RULEBOOK} from '../src/strategy/rulebook.mjs';
import {SI502_STRATEGIC_RULEBOOK} from '../src/strategy/decision-rules.mjs';
import {buildStrategicAssessments} from '../src/strategy/assessments.mjs';
import clientWorker from '../src/worker.mjs';
import {calculatePriority} from '../src/strategy/priorities.mjs';
import {validateStrategicRulebook} from '../../shared/strategy-contract/v1/rulebook-validator.mjs';
import {validateStrategicAssessments} from '../../shared/strategy-contract/v1/assessment-validator.mjs';

const hex=x=>x.repeat(64);
const reviewed={
 version:'1.0.1',
 entries:[...DEFAULT_IDENTITY_REGISTRY.entries,{
  kind:'organization',key:'fives_group',name:'Fives Group',aliases:['Fives']
 }]
};
const base='*Overview*\n• Fives needs aluminum castings, 400 units per year\n'+
 '• Bremer can manufacture aluminum castings';
const demand=qty=>'*Overview*\n• Fives needs aluminum castings, '+qty+' units per year\n'+
 '• Bremer can manufacture aluminum castings';
const quality='• Fives current supplier has a quality issue for aluminum castings';
const negative='• Bremer cannot manufacture aluminum castings';
function meeting(i,text,title='Bremer <> Fives - Introduction'){
 const rootTs=String(1792512642+i*1000)+'.852499';
 return processMeeting({
  clientId:'bremer',meeting:{id:'cb_si502_'+i,title},
  source:{
   system:'circleback_slack_summary',workspaceId:'T0AGTJJ2562',
   channelId:'C0BMTE5G97D',rootTs,
   sourceHash:i.toString(16).repeat(64),sourceVersion:1,
   fingerprintVersion:'cb-source-v2-stable-block-ids',
   units:[
    {unitId:rootTs,version:1,contentHash:hex('a'),userId:'U0B4Q20EP71',
     text:'<https://circleback.ai/meetings/test|*'+title+'*>'},
    {unitId:String(1792512643+i*1000)+'.952499',threadTs:rootTs,
     version:1,contentHash:hex('c'),userId:'U0B4Q20EP71',text}
   ]
  }
 },{processedAt:'2026-10-22T00:00:00Z'});
}
const graph=(documents,registry)=>buildConnectedGraph(
 Array.isArray(documents)?documents:[meeting(1,documents)],
 registry?{registry}:undefined);
const build=async (documents,registry,opts)=>buildStrategicAssessments(await graph(documents,registry),opts);
const of=(report,rule)=>report.assessments.filter(a=>a.rule_id===rule);
const one=(report,rule)=>of(report,rule)[0];
function assertContract(report){
 const valid=validateStrategicAssessments(report);
 assert.equal(valid.ok,true,valid.errors.join('\n'));
}
test('SI-502: reviewed extended policy is separate from unchanged SI-501 default',()=>{
 assert.equal(DEFAULT_STRATEGIC_RULEBOOK.version,'1.0.0');
 assert.equal(SI502_STRATEGIC_RULEBOOK.version,'1.1.0');
 assert.equal(SI502_STRATEGIC_RULEBOOK.rules.length,7);
 assert.equal(validateStrategicRulebook(SI502_STRATEGIC_RULEBOOK).ok,true);
 assert(Object.isFrozen(SI502_STRATEGIC_RULEBOOK.rules[6].when));
});
test('SI-502: reported demand becomes an UNQUALIFIED lead, never a confirmed order',async()=>{
 const out=await build(base);assertContract(out);
 assert.equal(out.schema,'CHUCK_STRATEGIC_ASSESSMENTS/v1');
 const lead=one(out,'reported_buyer_demand');
 assert(lead);
 assert.equal(lead.kind,'opportunity');
 assert.equal(lead.status,'candidate_for_review');
 assert.equal(lead.approval,'pending_human_review');
 assert.equal(lead.next_action.requires_approval,true);
 assert.match(lead.summary,/not been established/);
 assert.equal(lead.identity.resolution,'source_scoped');
 assert(lead.warnings.includes('unreviewed_identity'));
 assert(lead.evidence.locators.length>0);
 assert(lead.evidence.locators.some(l=>l.source_hash===out.graph.sources[0].source_hash));
 assert(!JSON.stringify(out).includes('purchase_order_confirmed'));
});
test('SI-502: supplier qualification remains on HOLD when hard blocker is unknown',async()=>{
 const out=await build(base),r=one(out,'supplier_capability_screen');
 assert(r);assert.equal(r.kind,'qualification');
 assert.equal(r.status,'awaiting_blocker_clearance');
 assert(r.dependencies.some(d=>d.code==='explicit_manufacturing_limitation'&&
  d.state==='blocker_not_cleared'));
 assert.equal(r.next_action.requires_approval,true);
 assert.notEqual(r.status,'candidate_for_review');
});
test('SI-502: reported explicit limitation blocks fit and also creates separate risk',async()=>{
 const out=await build(base+'\n'+negative);
 const qual=one(out,'supplier_capability_screen');
 assert(qual);assert.equal(qual.status,'blocked');
 assert.equal(qual.next_action.code,'review_reported_blocker');
 assert(qual.dependencies.some(d=>d.state==='reported_blocker'));
 const risk=one(out,'reported_manufacturing_constraint');
 assert(risk);assert.equal(risk.kind,'risk');
 assert.equal(risk.status,'candidate_for_review');
 assert(risk.evidence.locators.some(l=>l.ref_kind==='observation'));
 assertContract(out);
});
test('SI-502: source-reported buyer quality issue is a human-review risk, not confirmed harm',async()=>{
 const out=await build(base+'\n'+quality);
 const risk=one(out,'buyer_quality_issue_signal');
 assert(risk);
 assert.equal(risk.kind,'risk');
 assert.match(risk.summary,/not independently verified/);
 assert.equal(risk.next_action.code,'investigate_reported_quality');
 assert(risk.dependencies.some(d=>d.code==='impact'));
 assert.equal(risk.approval,'pending_human_review');
});
test('SI-502: NDA prerequisite creates dependency, NEVER a claim that NDA is signed',async()=>{
 const out=await build(base+'\n• Fives needs NDA before aluminum castings drawings');
 const dep=one(out,'nda_before_drawings_dependency');
 assert(dep);assert.equal(dep.kind,'dependency');
 assert.equal(dep.next_action.code,'confirm_nda_approval');
 assert(dep.dependencies.some(d=>d.code==='nda_status'));
 assert.match(dep.summary,/does not establish signature/);
});
test('SI-502: order-size and pricing issues are distinct, source-linked risk categories',async()=>{
 const out=await build(base+
  '\n• Fives has limited warehouse capacity for aluminum castings'+
  '\n• Bremer is not cost competitive for aluminum castings due to supplier price');
 const order=one(out,'reported_order_size_constraint');
 const pricing=one(out,'reported_commercial_constraint');
 assert(order);assert(pricing);
 assert.equal(order.result_code,'order_size_review');
 assert.equal(pricing.result_code,'commercial_constraint_review');
 assert.notEqual(order.id,pricing.id);
 assert(order.evidence.locators.length>0&&pricing.evidence.locators.length>0);
});
test('SI-502: a product-specific case quality issue is handled without claiming buyer identity',async()=>{
 const out=await build(base+'\n• The current supplier has a defect in aluminum castings');
 const risk=one(out,'buyer_quality_issue_signal');
 assert(risk);
 assert.equal(risk.kind,'risk');
 assert.equal(risk.approval,'pending_human_review');
 assertContract(out);
});
test('SI-502: absent quality problems do not generate risk just because demand exists',async()=>{
 const out=await build(base);
 assert.equal(of(out,'buyer_quality_issue_signal').length,0);
 assert.equal(of(out,'reported_commercial_constraint').length,0);
 assert.equal(of(out,'reported_manufacturing_constraint').length,0);
 assert.equal(of(out,'nda_before_drawings_dependency').length,0);
});
test('SI-502: no explicit buyer requirement means no invented commercial lead',async()=>{
 const out=await build('*Overview*\n• Bremer can manufacture aluminum castings');
 assert.equal(of(out,'reported_buyer_demand').length,0);
 const unresolved=one(out,'supplier_capability_screen');
 assert(unresolved);
 assert.equal(unresolved.kind,'qualification');
 assert.equal(unresolved.status,'insufficient_evidence');
 assertContract(out);
});
test('SI-502: hypothetical buyer intent must not create actionable opportunity',async()=>{
 const out=await build('*Overview*\n• Fives might need aluminum castings'+
  '\n• Bremer can manufacture aluminum castings');
 assert.equal(of(out,'reported_buyer_demand').length,0);
 const unresolved=one(out,'supplier_capability_screen');
 assert(unresolved);
 assert.equal(unresolved.status,'insufficient_evidence');
});
test('SI-502: retracted/rejected evidence must not be revived in opportunity score',async()=>{
 const g=await graph(base);
 for(const change of [{lifecycle:'retracted'},{review_status:'rejected'},
  {verification:'unverified'}]){
  const variant=structuredClone(g);
  const c=variant.claims.find(c=>c.predicate==='buyer_requirement');
  assert(c);Object.assign(c,change);
  const out=await buildStrategicAssessments(variant);
  assert.equal(of(out,'reported_buyer_demand').length,0);
 }
});
test('SI-502: similar unreviewed companies NEVER become one linked opportunity',async()=>{
 const docs=[meeting(1,base),meeting(2,base)];
 const out=await build(docs);
 const leads=of(out,'reported_buyer_demand');
 assert.equal(leads.length,2);
 assert(leads.every(a=>a.grouping==='source_case'&&a.case_ids.length===1));
 assert.notEqual(leads[0].id,leads[1].id);
 assert(leads.every(a=>a.warnings.includes('unreviewed_identity')));
});
test('SI-502: reviewed identical buyer/supplier/product are grouped by TOPIC, not deal',async()=>{
 const docs=[meeting(1,base),meeting(2,base)];
 const out=await build(docs,reviewed);
 const leads=of(out,'reported_buyer_demand');
 assert.equal(leads.length,1);
 assert.equal(leads[0].grouping,'reviewed_topic');
 assert.equal(leads[0].case_ids.length,2);
 assert.equal(leads[0].rule_results.length,2);
 assert.equal(leads[0].evidence.source_record_ids.length,2);
 assert.equal(leads[0].identity.resolution,'reviewed');
 assert(leads[0].warnings.includes('topic_not_confirmed_deal'));
 assert.equal(out.processing.grouped_source_cases>=1,true);
 assertContract(out);
 assert.deepEqual(out,await build([...docs].reverse(),reviewed));
});
test('SI-502: same companies but DIFFERENT product are never combined',async()=>{
 const a=meeting(1,base);
 const b=meeting(2,'*Overview*\n• Fives needs round steel mounting pipes'+
  '\n• Bremer cannot manufacture round steel mounting pipes');
 const out=await build([a,b],reviewed);
 const leads=of(out,'reported_buyer_demand');
 assert.equal(leads.length,2);
 assert(leads.every(x=>x.case_ids.length===1));
 assert.notEqual(leads[0].identity.product_id,leads[1].identity.product_id);
});
test('SI-502: contradictory quantities attach cross-meeting review and BOTH sources',async()=>{
 const docs=[meeting(1,demand(400)),meeting(2,demand(500))];
 const out=await build(docs,reviewed);
 const lead=one(out,'reported_buyer_demand');
 assert(lead);
 assert(lead.review_ids.some(id=>id.startsWith('review_')));
 assert(lead.warnings.includes('cross_meeting_conflict'));
 assert(lead.warnings.includes('pending_source_review'));
 assert.equal(lead.evidence.source_record_ids.length,2);
 assert(lead.evidence.locators.some(l=>l.ref_kind==='observation'));
 assertContract(out);
});
test('SI-502: multiple meetings with inconsistent blocker states remain mixed',async()=>{
 const docs=[meeting(1,base+'\n'+negative),meeting(2,base)];
 const out=await build(docs,reviewed);
 const q=one(out,'supplier_capability_screen');
 assert(q);assert.equal(q.case_ids.length,2);
 assert.equal(q.status,'mixed_evidence_review');
 assert(q.warnings.includes('mixed_screening_outcomes'));
 assert.equal(q.next_action.code,'reconcile_case_evidence');
 assertContract(out);
});
test('SI-502: ranking is auditable routing priority, NOT a probability',async()=>{
 const out=await build(base+'\n'+negative+'\n'+quality);
 assert(out.assessments.length>2);
 for(const a of out.assessments){
  const expected=calculatePriority(a.kind,a.status,a.warnings);
  assert.deepEqual(a.priority,expected);
  assert(Number.isInteger(a.priority.points));
  assert(['review_first','review','low_information'].includes(a.priority.tier));
 }
 assert(out.assessments.every((a,i)=>i===0||
  out.assessments[i-1].priority.points>=a.priority.points));
 const a=await build(demand(400)),b=await build(demand(40000));
 assert.equal(one(a,'reported_buyer_demand').priority.points,
  one(b,'reported_buyer_demand').priority.points);
});
test('SI-502: every evidence locator matches the SHA-pinned original graph source',async()=>{
 const g=await graph(base+'\n'+quality);
 const out=await buildStrategicAssessments(g);
 const manifest=new Map(g.sources.map(s=>[s.record_id,s]));
 for(const a of out.assessments){
  for(const l of a.evidence.locators){
   assert.equal(l.source_hash,manifest.get(l.record_id).source_hash);
   assert.equal(l.source_version,manifest.get(l.record_id).source_version);
   assert(l.unit_hash&&l.end_offset>l.start_offset);
  }
  assert(a.evidence.reference_ids.length>0);
 }
});
test('SI-502: source changes and reviewed policy version change report hashes',async()=>{
 const a=await build(base);
 const b=await build(base+'\n'+quality);
 assert.notEqual(a.graph.hash,b.graph.hash);
 assert.notEqual(a.evaluation.hash,b.evaluation.hash);
 assert.equal(a.rulebook.version,'1.1.0');
 const custom={...structuredClone(SI502_STRATEGIC_RULEBOOK),version:'1.1.1'};
 const c=await build([meeting(1,base)],undefined,{rulebook:custom});
 assert.notEqual(a.rulebook.hash,c.rulebook.hash);
 assert.notEqual(a.evaluation.hash,c.evaluation.hash);
});
test('SI-502: tampered priority, source hashes, approval and outcome fail validation',async()=>{
 const report=await build(base);
 const tamper=callback=>{
  const x=structuredClone(report);
  callback(x);
  assert.equal(validateStrategicAssessments(x).ok,false);
 };
 tamper(x=>{x.assessments[0].priority.points=99;});
 tamper(x=>{x.assessments[0].evidence.locators[0].source_hash=hex('f');});
 tamper(x=>{x.assessments[0].approval='approved';});
 tamper(x=>{x.assessments[0].rule_results[0].outcome='blocked';});
 tamper(x=>{x.processing.assessment_count=100;});
 tamper(x=>{x.assessments[0].next_action.requires_approval=false;});
});
test('SI-502: client data isolation and no arbitrary policy injection',async()=>{
 const g=await graph(base);
 const invalid=structuredClone(g);invalid.scope.client_id='other';
 await assert.rejects(()=>buildStrategicAssessments(invalid),/CLIENT_NOT_AUTHORIZED/);
 const bad={...structuredClone(SI502_STRATEGIC_RULEBOOK),client_id:'other'};
 await assert.rejects(()=>buildStrategicAssessments(g,{rulebook:bad}),/STRATEGIC_RULEBOOK_INVALID/);
});
test('SI-502: pure execution makes no external network call or LLM request',async()=>{
 const g=await graph(base),old=globalThis.fetch;
 try{
  globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  const report=await buildStrategicAssessments(g);
  assertContract(report);
 }finally{globalThis.fetch=old;}
});


test('SI-503: private Client Worker assessment endpoint ignores external policy JSON',async()=>{
 const g=await graph(base);
 const response=await clientWorker.fetch(new Request(
  'https://chuck-client-intelligence/internal/v1/strategy/assess',{
   method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify({graph:g,rulebook:{schema:'EVIL',rules:[]},
    clientId:'other',processing:{method:'ai'}})
  }));
 assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(body.ok,true);
 assert.equal(body.assessments.scope.client_id,'bremer');
 assert.equal(body.assessments.rulebook.version,'1.1.0');
 assert.equal(validateStrategicAssessments(body.assessments).ok,true);
});
test('SI-503: private Client Worker fails closed for invalid graph and public routes',async()=>{
 const response=await clientWorker.fetch(new Request(
  'https://chuck-client-intelligence/internal/v1/strategy/assess',{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({graph:{}})
  }));
 assert.equal(response.status,422);
 const publicRoute=await clientWorker.fetch(new Request(
  'https://chuck-client-intelligence/strategy/assess',{
   method:'POST',headers:{'content-type':'application/json'},body:'{}'
  }));
 assert.equal(publicRoute.status,404);
});
