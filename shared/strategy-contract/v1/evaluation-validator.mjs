/**
 * SI-501: strict output contract for deterministic tri-valued assessments.
 * These are rule-evaluation records, NOT commercial recommendations.
 */
import schema from './evaluation.schema.json' with {type:'json'};
export const STRATEGIC_EVALUATION_SCHEMA='CHUCK_STRATEGIC_EVALUATION/v1';
const plain=o=>o!==null&&typeof o==='object'&&!Array.isArray(o);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const patternCache=new Map();
function walk(spec,value,path,errors){
 if(errors.length>=60)return;
 if(Object.hasOwn(spec,'const')&&value!==spec.const)errors.push(path+': invalid constant');
 if(spec.enum&&!spec.enum.includes(value))errors.push(path+': invalid enum value');
 if(spec.type){
  const ok=spec.type==='object'?plain(value):spec.type==='array'?Array.isArray(value):
   spec.type==='integer'?Number.isSafeInteger(value):
   spec.type==='number'?typeof value==='number'&&Number.isFinite(value):
   spec.type==='null'?value===null:typeof value===spec.type;
  if(!ok){errors.push(path+': invalid type');return;}
 }
 if(typeof value==='string'){
  if(spec.minLength!==undefined&&value.length<spec.minLength)
   errors.push(path+': below minLength');
  if(spec.maxLength!==undefined&&value.length>spec.maxLength)
   errors.push(path+': above maxLength');
  if(spec.pattern){
   if(!patternCache.has(spec.pattern))patternCache.set(spec.pattern,new RegExp(spec.pattern));
   if(!patternCache.get(spec.pattern).test(value))
    errors.push(path+': format invalid');
  }
 }
 if(typeof value==='number'&&spec.minimum!==undefined&&value<spec.minimum)
  errors.push(path+': below minimum');
 if(Array.isArray(value)){
  if(spec.minItems!==undefined&&value.length<spec.minItems)
   errors.push(path+': not enough elements');
  if(spec.maxItems!==undefined&&value.length>spec.maxItems)
   errors.push(path+': too many elements');
  if(spec.uniqueItems&&new Set(value.map(v=>JSON.stringify(v))).size!==value.length)
   errors.push(path+': duplicates');
  value.forEach((item,index)=>walk(spec.items,item,path+'['+index+']',errors));
 }
 if(plain(value)){
  for(const key of spec.required||[])
   if(!own(value,key))errors.push(path+'.'+key+': missing');
  for(const [key,item] of Object.entries(value)){
   if(spec.properties?.[key])walk(spec.properties[key],item,path+'.'+key,errors);
   else if(spec.additionalProperties===false)errors.push(path+'.'+key+': unexpected');
  }
 }
}
const outcomeOf=r=>{
 if(r.trigger.truth==='false')return 'not_triggered';
 if(r.trigger.truth==='unknown')return 'insufficient_evidence';
 if(r.blockers.some(b=>b.trace.truth==='true'))return 'blocked';
 if(r.blockers.some(b=>b.trace.truth==='unknown'))return 'awaiting_blocker_clearance';
 return 'candidate_for_review';
};
export function validateStrategicEvaluation(doc){
 const errors=[];
 walk(schema,doc,'$',errors);
 if(errors.length)return {ok:false,errors};
 const keys=new Set();
 for(const r of doc.results){
  const key=r.case_id+':'+r.rule_id;
  if(keys.has(key))errors.push('results: duplicate case/rule pair');
  keys.add(key);
  if(r.outcome!==outcomeOf(r))errors.push('results.'+key+': inconsistent outcome');
  const union=new Set([
   ...r.trigger.references,
   ...r.blockers.flatMap(x=>x.trace.references),
   ...r.indicators.flatMap(x=>x.trace.references)
  ]);
  if(union.size!==r.basis_ids.length||
   r.basis_ids.some(id=>!union.has(id)))
   errors.push('results.'+key+': missing/extraneous provenance reference');
  if(new Set(r.blockers.map(x=>x.id)).size!==r.blockers.length)
   errors.push('results.'+key+': duplicate blockers');
  if(new Set(r.indicators.map(x=>x.id)).size!==r.indicators.length)
   errors.push('results.'+key+': duplicate indicators');
  if(new Set(r.review_ids).size!==r.review_ids.length)
   errors.push('results.'+key+': duplicate review pointers');
 }
 if(doc.processing.evaluated_rules!==doc.results.length)
  errors.push('processing.evaluated_rules: count mismatch');
 if(doc.processing.evaluated_cases!==
    new Set(doc.results.map(r=>r.case_id)).size)
  errors.push('processing.evaluated_cases: count mismatch');
 if(doc.processing.review_required!==(
  doc.graph.processing_status==='review_required'||
  doc.results.some(r=>r.outcome!=='not_triggered')))
  errors.push('processing.review_required: wrong value');
 return {ok:errors.length===0,errors};
}
export function assertStrategicEvaluation(doc){
 const result=validateStrategicEvaluation(doc);
 if(!result.ok)throw Error('STRATEGIC_EVALUATION_INVALID: '+result.errors.join('; '));
 return doc;
}
