/**
 * SI-502: pure deterministic, human-review-only intelligence assessments.
 * Source snapshots are validated in CI-403 by the trusted Data Engine.
 * This module does not fetch R2/D1, send messages, make decisions or
 * execute untrusted rules. SI-503 will add authorized persistent history.
 */
import {assertConnectedGraph} from '../../../shared/connected-contract/v1/graph-validator.mjs';
import {assertStrategicAssessments} from '../../../shared/strategy-contract/v1/assessment-validator.mjs';
import {evaluateStrategicRulebook} from './evaluator.mjs';
import {SI502_STRATEGIC_RULEBOOK} from './decision-rules.mjs';
import {caseProfile,caseTopicKey,isActionableSignal} from './opportunities.mjs';
import {relatedCaseReviews,reviewWarnings,summarizeOutcomes} from './risks.mjs';
import {deriveDependencies} from './dependencies.mjs';
import {calculatePriority,PRIORITY_VERSION} from './priorities.mjs';
import {selectTemplate,TEMPLATE_VERSION} from './templates.mjs';
import {collectAssessmentEvidence} from './evidence.mjs';
import {sha256} from '../connected/linker.mjs';
export const ASSESSMENT_VERSION='1.0.0';
const unique=a=>[...new Set(a)].sort();
const fail=code=>{throw Error('STRATEGIC_ASSESSMENT_'+code);};
const id=async (prefix,value)=>prefix+'_'+(await sha256(value)).slice(0,40);
function ruleResult(r){
 return {
  case_id:r.case_id,outcome:r.outcome,trigger_truth:r.trigger.truth,
  rule_version:r.rule_version,basis_ids:[...r.basis_ids],
  review_ids:[...r.review_ids],
  blockers:r.blockers.map(b=>({
   id:b.id,truth:b.trace.truth,reason:b.trace.reason,
   reference_ids:[...b.trace.references]
  })),
  indicators:r.indicators.map(b=>({
   id:b.id,truth:b.trace.truth,reason:b.trace.reason,
   reference_ids:[...b.trace.references]
  }))
 };
}
/** Optional override is trusted CODE-controlled only; never forward request JSON. */
export async function buildStrategicAssessments(graph,options={}){
 assertConnectedGraph(graph);
 if(graph.scope.client_id!=='bremer'||graph.scope.visibility!=='client_private')
  fail('CLIENT_NOT_AUTHORIZED');
 const book=options.rulebook??SI502_STRATEGIC_RULEBOOK;
 const evaluation=await evaluateStrategicRulebook(graph,{rulebook:book});
 const byCase=new Map(graph.nodes.filter(n=>n.kind==='business_case')
  .map(n=>[n.id,caseProfile(graph,n.id)]));
 const groups=new Map();
 let suppressedNonActionable=0,omittedUnproven=0;
 for(const r of evaluation.results){
  if(!isActionableSignal(r)){suppressedNonActionable++;continue;}
  const profile=byCase.get(r.case_id);
  if(!profile)fail('EVALUATION_CASE_MISSING');
  // Never associate an unknown case with a stronger case merely because
  // they share a reviewed topic: each member must carry its OWN source.
  if(!collectAssessmentEvidence(graph,[r],[profile]).locators.length){
   omittedUnproven++;continue;
  }
  const key=caseTopicKey(profile,r.rule_id);
  if(!groups.has(key))groups.set(key,{
   rule_id:r.rule_id,result_code:r.result_code,
   rule_version:r.rule_version,category:r.category,profiles:[],results:[]
  });
  const g=groups.get(key);
  if(g.rule_id!==r.rule_id||g.result_code!==r.result_code||
   g.rule_version!==r.rule_version||g.category!==r.category)
   fail('INCONSISTENT_TOPIC');
  g.profiles.push(profile);g.results.push(r);
 }
 const assessments=[];
 for(const [key,group] of [...groups.entries()].sort(([a],[b])=>a.localeCompare(b))){
  const profiles=[...group.profiles].sort((a,b)=>a.case_id.localeCompare(b.case_id));
  const results=[...group.results].sort((a,b)=>a.case_id.localeCompare(b.case_id));
  const relatedReviews=relatedCaseReviews(graph,profiles);
  const evidence=collectAssessmentEvidence(graph,results,profiles,relatedReviews);
  if(!evidence.locators.length)fail('ACTIONABLE_SOURCE_NOT_PRESENT');
  const warnings=reviewWarnings(graph,profiles,results,relatedReviews);
  const status=summarizeOutcomes(results);
  const priority=calculatePriority(group.category,status,warnings);
  const template=selectTemplate(group.result_code,group.category,status);
  const first=profiles[0];
  const case_ids=unique(profiles.map(p=>p.case_id));
  const review_ids=unique([...results.flatMap(r=>r.review_ids),...relatedReviews]);
  const topicKey=caseTopicKey(first,'topic');
  const topic_id=await id('topic',graph.scope.client_id+':'+topicKey);
  const assessment_id=await id('asm',graph.scope.client_id+':'+key);
  assessments.push({
   id:assessment_id,topic_id,kind:group.category,
   result_code:group.result_code,rule_id:group.rule_id,
   rule_version:group.rule_version,
   grouping:profiles.length>1?'reviewed_topic':'source_case',
   case_ids,identity:{
    buyer_id:first.buyer_id,supplier_id:first.supplier_id,
    product_id:first.product_id,resolution:first.resolution
   },
   title:template.title,summary:template.summary,status,
   priority,approval:'pending_human_review',
   rule_results:results.map(ruleResult),
   review_ids,warnings,
   evidence,
   dependencies:deriveDependencies(results,profiles,warnings),
   next_action:template.next_action
  });
 }
 assessments.sort((a,b)=>b.priority.points-a.priority.points||
  a.id.localeCompare(b.id));
 const report={
  schema:'CHUCK_STRATEGIC_ASSESSMENTS/v1',
  contract_version:ASSESSMENT_VERSION,
  scope:{...evaluation.scope},
  graph:{...evaluation.graph},
  rulebook:{...evaluation.rulebook},
  evaluation:{
   schema:evaluation.schema,version:evaluation.contract_version,
   hash:await sha256(JSON.stringify(evaluation)),
   ruleset_version:evaluation.processing.ruleset_version
  },
  policy:{
   template_version:TEMPLATE_VERSION,
   priority_version:PRIORITY_VERSION,
   review_required:true
  },
  assessments,
  processing:{
   method:'deterministic',ruleset_version:ASSESSMENT_VERSION,
   source_cases:byCase.size,
   evaluated_rules:evaluation.results.length,
   assessment_count:assessments.length,
   grouped_source_cases:assessments.reduce((n,a)=>n+Math.max(0,a.case_ids.length-1),0),
   suppressed_non_actionable:suppressedNonActionable,
   omitted_unproven:omittedUnproven
  }
 };
 return assertStrategicAssessments(report);
}
