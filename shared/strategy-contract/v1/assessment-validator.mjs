/**
 * SI-502: strict JSON shape and semantic safeguards on all strategy output.
 * The source graph and rulebook must be independently authenticated by the
 * trusted Data Engine before this report can be considered current.
 */
import schema from './assessment.schema.json' with {type:'json'};
export const STRATEGIC_ASSESSMENTS_SCHEMA='CHUCK_STRATEGIC_ASSESSMENTS/v1';
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const patterns=new Map();
function walk(spec,value,path,errors){
 if(errors.length>=60)return;
 if(spec.oneOf){
  const count=spec.oneOf.filter(s=>{const nested=[];walk(s,value,path,nested);return nested.length===0;}).length;
  if(count!==1)errors.push(path+': invalid nullable/union field');
  return;
 }
 if(has(spec,'const')&&value!==spec.const)errors.push(path+': constant mismatch');
 if(spec.enum&&!spec.enum.includes(value))errors.push(path+': invalid enum');
 if(spec.type){
  const ok=spec.type==='object'?object(value):spec.type==='array'?Array.isArray(value):
   spec.type==='integer'?Number.isSafeInteger(value):spec.type==='number'?
    typeof value==='number'&&Number.isFinite(value):
   spec.type==='null'?value===null:typeof value===spec.type;
  if(!ok){errors.push(path+': invalid type');return;}
 }
 if(typeof value==='string'){
  if(spec.minLength!==undefined&&value.length<spec.minLength)errors.push(path+': too short');
  if(spec.maxLength!==undefined&&value.length>spec.maxLength)errors.push(path+': too long');
  if(spec.pattern){
   if(!patterns.has(spec.pattern))patterns.set(spec.pattern,new RegExp(spec.pattern));
   if(!patterns.get(spec.pattern).test(value))errors.push(path+': invalid pattern');
  }
 }
 if(typeof value==='number'){
  if(spec.minimum!==undefined&&value<spec.minimum)errors.push(path+': too low');
  if(spec.maximum!==undefined&&value>spec.maximum)errors.push(path+': too high');
 }
 if(Array.isArray(value)){
  if(spec.minItems!==undefined&&value.length<spec.minItems)errors.push(path+': missing items');
  if(spec.maxItems!==undefined&&value.length>spec.maxItems)errors.push(path+': excess items');
  if(spec.uniqueItems&&new Set(value.map(x=>JSON.stringify(x))).size!==value.length)
   errors.push(path+': duplicate items');
  value.forEach((x,i)=>walk(spec.items,x,path+'['+i+']',errors));
 }
 if(object(value)){
  for(const k of spec.required||[])if(!has(value,k))errors.push(path+'.'+k+': required');
  for(const [key,val] of Object.entries(value)){
   if(has(spec.properties||{},key))walk(spec.properties[key],val,path+'.'+key,errors);
   else if(spec.additionalProperties===false)errors.push(path+'.'+key+': unknown');
  }
 }
}
const BASE={risk:60,dependency:50,opportunity:45,qualification:35};
const STATUS={blocked:15,candidate_for_review:10,awaiting_blocker_clearance:5,
 mixed_evidence_review:-5,insufficient_evidence:-20};
const WARN={unreviewed_identity:-15,pending_source_review:-10,
 cross_meeting_conflict:-10,incomplete_extraction:-5,
 topic_not_confirmed_deal:-5,mixed_screening_outcomes:-5};
const sorted=a=>[...a].sort();
const identical=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function expectedPriority(a){
 const factors=[
  {code:'category_'+a.kind,adjustment:BASE[a.kind]},
  {code:'outcome_'+a.status,adjustment:STATUS[a.status]},
  ...sorted(a.warnings).map(code=>({code,adjustment:WARN[code]}))
 ];
 const points=Math.max(0,Math.min(100,factors.reduce((n,x)=>n+x.adjustment,0)));
 return {version:'1.0.0',points,
  tier:points>=70?'review_first':points>=40?'review':'low_information',
  factors};
}
function outcome(results){
 const states=[...new Set(results.map(r=>r.outcome))];
 return states.length===1?states[0]:'mixed_evidence_review';
}
function error(errors,field,message){errors.push(field+': '+message);}
export function validateStrategicAssessments(doc){
 const errors=[];walk(schema,doc,'$',errors);
 if(errors.length)return {ok:false,errors};
 const sourceById=new Map(doc.graph.sources.map(s=>[s.record_id,s]));
 if(sourceById.size!==doc.graph.sources.length)error(errors,'graph.sources','duplicate source');
 const assessmentIds=new Set(),assessmentTopics=new Set();
 let grouped=0,emittedScreenings=0;
 for(const a of doc.assessments){
  const path='assessments.'+a.id;
  if(assessmentIds.has(a.id))error(errors,path,'duplicate assessment ID');
  assessmentIds.add(a.id);
  const topicRule=a.topic_id+':'+a.rule_id;
  if(assessmentTopics.has(topicRule))error(errors,path,'duplicate topic/rule');
  assessmentTopics.add(topicRule);
  if(!identical(a.priority,expectedPriority(a)))
   error(errors,path,'priority not derived from published deterministic factors');
  if(!identical(a.case_ids,sorted(new Set(a.case_ids)))||
   !identical(a.warnings,sorted(new Set(a.warnings)))||
   !identical(a.review_ids,sorted(new Set(a.review_ids))))
   error(errors,path,'unsorted or duplicate identity/warning/review IDs');
  if(a.rule_results.length!==a.case_ids.length||
   !identical(sorted(a.rule_results.map(r=>r.case_id)),a.case_ids))
   error(errors,path,'lost case-level screening provenance');
  emittedScreenings+=a.rule_results.length;
  if(a.rule_results.some(r=>r.rule_version!==a.rule_version||r.trigger_truth==='false'||
   r.outcome==='not_triggered'))
   error(errors,path,'incompatible or non-actionable rule outcome');
  if(outcome(a.rule_results)!==a.status)error(errors,path,'incorrect aggregate status');
  const reviewIds=[...new Set(a.rule_results.flatMap(r=>r.review_ids))].sort();
  if(reviewIds.some(id=>!a.review_ids.includes(id)))
   error(errors,path,'missing rule-level review reference');
  const mixed=new Set(a.rule_results.map(r=>r.outcome)).size>1;
  if(a.warnings.includes('mixed_screening_outcomes')!==mixed)
   error(errors,path,'mixed review warning mismatch');
  const hasReviews=a.review_ids.length>0;
  if(a.warnings.includes('pending_source_review')!==hasReviews)
   error(errors,path,'missing review warning');
  const hasConflicts=a.review_ids.some(id=>id.startsWith('review_'));
  if(a.warnings.includes('cross_meeting_conflict')!==hasConflicts)
   error(errors,path,'missing conflict warning');
  if(a.grouping==='reviewed_topic'){
   if(a.case_ids.length<2||a.identity.resolution!=='reviewed'||
    !['buyer_id','supplier_id','product_id'].every(k=>
      /^cid_[0-9a-f]{40}$/.test(a.identity[k]||''))||
     !a.warnings.includes('topic_not_confirmed_deal'))
    error(errors,path,'unsafe cross-meeting merging');
   grouped+=a.case_ids.length-1;
  }else if(a.case_ids.length!==1||
    a.warnings.includes('topic_not_confirmed_deal'))
   error(errors,path,'source case must not claim topic grouping');
  if(a.warnings.includes('unreviewed_identity')!==(a.identity.resolution==='source_scoped'))
   error(errors,path,'identity uncertainty lost');
  const evidence=a.evidence;
  if(!identical(evidence.reference_ids,sorted(new Set(evidence.reference_ids)))||
   !identical(evidence.source_record_ids,sorted(new Set(evidence.source_record_ids))))
   error(errors,path,'unsorted/duplicate evidence references');
  const references=new Set(evidence.reference_ids);
  for(const r of a.rule_results){
   if(r.basis_ids.some(id=>!references.has(id)))
    error(errors,path,'source-backed rule reference missing');
   if(r.review_ids.some(id=>!a.review_ids.includes(id)))
    error(errors,path,'source review reference missing');
  }
  const sources=new Set(),seenLocators=new Set();
  for(const l of evidence.locators){
   const s=sourceById.get(l.record_id);
   if(!s||s.source_hash!==l.source_hash||s.source_version!==l.source_version)
    error(errors,path,'tampered or unknown source hash/version');
   if(l.start_offset>=l.end_offset)
    error(errors,path,'invalid original source offsets');
   sources.add(l.record_id);
   const id=JSON.stringify(l);
   if(seenLocators.has(id))error(errors,path,'duplicate immutable source locator');
   seenLocators.add(id);
  }
  if(!identical(sorted(sources),evidence.source_record_ids))
   error(errors,path,'source IDs do not match actual evidence');
  for(const d of a.dependencies)
   if(!identical(d.case_ids,sorted(new Set(d.case_ids)))||
    d.case_ids.some(id=>!a.case_ids.includes(id)))
    error(errors,path,'unrelated or duplicate dependency case');
  if(new Set(a.dependencies.map(d=>d.code+':'+d.state)).size!==a.dependencies.length)
   error(errors,path,'duplicated dependency');
 }
 if(doc.processing.assessment_count!==doc.assessments.length)
  error(errors,'processing.assessment_count','incorrect count');
 if(doc.processing.grouped_source_cases!==grouped)
  error(errors,'processing.grouped_source_cases','incorrect topic aggregation');
 if(doc.processing.evaluated_rules!==
   doc.processing.suppressed_non_actionable+doc.processing.omitted_unproven+emittedScreenings)
  error(errors,'processing.evaluated_rules','inconsistent screening count');
 if(doc.processing.source_cases>doc.processing.evaluated_rules&&doc.assessments.length>0)
  error(errors,'processing.source_cases','unsupported case count');
 return {ok:errors.length===0,errors};
}
export function assertStrategicAssessments(doc){
 const checked=validateStrategicAssessments(doc);
 if(!checked.ok)throw Error('STRATEGIC_ASSESSMENT_INVALID: '+checked.errors.join('; '));
 return doc;
}
