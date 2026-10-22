/**
 * SI-501: pure strategic rule evaluator. Does NOT generate recommendations,
 * commercial decisions, rankings or business actions. Future SI-502 consumes
 * these validated, explainable rule results.
 */
import {assertConnectedGraph} from '../../../shared/connected-contract/v1/graph-validator.mjs';
import {assertStrategicRulebook} from '../../../shared/strategy-contract/v1/rulebook-validator.mjs';
import {assertStrategicEvaluation} from '../../../shared/strategy-contract/v1/evaluation-validator.mjs';
import {sha256} from '../connected/linker.mjs';
import {DEFAULT_STRATEGIC_RULEBOOK} from './rulebook.mjs';
import {evaluateCondition} from './conditions.mjs';
export const STRATEGIC_ENGINE_VERSION='1.0.0';
const fail=code=>{throw Error('STRATEGIC_RULES_'+code);};
const unique=items=>[...new Set(items)].sort();
function roleContext(graph,caseNode){
 const lookup=role=>unique(graph.edges
  .filter(e=>e.from===caseNode.id&&e.predicate===role&&
   e.support.some(s=>s.record_id===caseNode.record_id)).map(e=>e.to));
 const buyer=lookup('case_involves_buyer'),
  supplier=lookup('case_involves_supplier'),
  product=lookup('case_includes_product');
 return {caseId:caseNode.id,recordId:caseNode.record_id,roles:{
  case:caseNode.id,
  buyer:buyer.length===1?buyer[0]:null,
  supplier:supplier.length===1?supplier[0]:null,
  product:product.length===1?product[0]:null
 }};
}
function referencedReviews(graph,ctx,refs){
 const found=[];
 for(const r of graph.reviews)
  if(refs.includes(r.left_claim_id)||refs.includes(r.right_claim_id))
   found.push(r.id);
 for(const r of graph.identity_reviews)
  if([ctx.roles.buyer,ctx.roles.supplier,ctx.roles.product]
   .some(id=>id&&r.entity_ids.includes(id)))found.push(r.id);
 return unique(found);
}
function ruleOutcome(trigger,blockers){
 if(trigger.truth==='false')return 'not_triggered';
 if(trigger.truth==='unknown')return 'insufficient_evidence';
 if(blockers.some(b=>b.trace.truth==='true'))return 'blocked';
 if(blockers.some(b=>b.trace.truth==='unknown'))return 'awaiting_blocker_clearance';
 return 'candidate_for_review';
}
function applyRule(rule,ctx,graph){
 const trigger=evaluateCondition(rule.when,ctx,graph);
 const blockers=rule.blockers.map(b=>({id:b.id,trace:evaluateCondition(b.when,ctx,graph)}));
 const indicators=rule.indicators.map(b=>({id:b.id,trace:evaluateCondition(b.when,ctx,graph)}));
 const basis_ids=unique([
  ...trigger.references,
  ...blockers.flatMap(x=>x.trace.references),
  ...indicators.flatMap(x=>x.trace.references)
 ]);
 return {
  case_id:ctx.caseId,rule_id:rule.id,rule_version:rule.version,
  category:rule.category,result_code:rule.result_code,
  trigger,blockers,indicators,unresolved:rule.unresolved.map(x=>({...x})),
  outcome:ruleOutcome(trigger,blockers),basis_ids,
  review_ids:referencedReviews(graph,ctx,basis_ids)
 };
}
/**
 * @param graph validated CHUCK_CONNECTED_GRAPH/v1; caller is responsible for
 *               checking R2/D1 source authorization before using the graph.
 * @param options.rulebook trusted code-controlled rulebook; NEVER accept
 *                          arbitrary network request/meeting-supplied JSON.
 */
export async function evaluateStrategicRulebook(graph,options={}){
 assertConnectedGraph(graph);
 if(graph.scope.client_id!=='bremer'||graph.scope.visibility!=='client_private')
  fail('CLIENT_NOT_AUTHORIZED');
 const book=options.rulebook??DEFAULT_STRATEGIC_RULEBOOK;
 assertStrategicRulebook(book);
 if(book.client_id!==graph.scope.client_id)fail('CROSS_CLIENT_RULEBOOK');
 const cases=graph.nodes.filter(n=>n.kind==='business_case')
  .sort((a,b)=>a.id.localeCompare(b.id));
 const rules=[...book.rules].sort((a,b)=>a.id.localeCompare(b.id));
 const results=[];
 for(const item of cases){
  const ctx=roleContext(graph,item);
  for(const rule of rules)results.push(applyRule(rule,ctx,graph));
 }
 const evaluation={
  schema:'CHUCK_STRATEGIC_EVALUATION/v1',
  contract_version:STRATEGIC_ENGINE_VERSION,
  scope:{...graph.scope},
  graph:{
   schema:graph.schema,version:graph.contract_version,
   hash:await sha256(JSON.stringify(graph)),
   identity_hash:graph.identity.snapshot_hash,
   processing_status:graph.processing.status,
   sources:graph.sources.map(x=>({
    record_id:x.record_id,source_hash:x.source_hash,
    source_version:x.source_version
   }))
  },
  rulebook:{
   schema:book.schema,version:book.version,
   hash:await sha256(JSON.stringify(book))
  },
  results,
  processing:{
   method:'deterministic',ruleset_version:STRATEGIC_ENGINE_VERSION,
   evaluated_cases:cases.length,evaluated_rules:results.length,
   review_required:graph.processing.status==='review_required'||
    results.some(r=>r.outcome!=='not_triggered')
  }
 };
 // Never return a partial or invalid evaluation.
 return assertStrategicEvaluation(evaluation);
}
