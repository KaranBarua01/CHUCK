/**
 * SI-501: bounded, deterministic three-valued logic over evidence-linked
 * CHUCK_CONNECTED_GRAPH/v1 claims and edges. No code execution, AI or IO.
 */
export const TRUE='true',FALSE='false',UNKNOWN='unknown';
const roles=['case','buyer','supplier','product'];
const has=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const trace=(truth,reason,references=[])=>({
 truth,reason,references:[...new Set(references)].sort()
});
const allRefs=traces=>traces.flatMap(x=>x.references);
export function andTruth(states){
 return states.includes(FALSE)?FALSE:states.includes(UNKNOWN)?UNKNOWN:TRUE;
}
export function orTruth(states){
 return states.includes(TRUE)?TRUE:states.includes(UNKNOWN)?UNKNOWN:FALSE;
}
export function notTruth(state){
 return state===TRUE?FALSE:state===FALSE?TRUE:UNKNOWN;
}
const cmpValues=(a,b,op)=>{
 if(op==='eq')return a===b;
 if(op==='ne')return a!==b;
 if(typeof a!=='number'||typeof b!=='number'||
  !Number.isFinite(a)||!Number.isFinite(b))return null;
 if(op==='gt')return a>b;
 if(op==='gte')return a>=b;
 if(op==='lt')return a<b;
 if(op==='lte')return a<=b;
 return null;
};
function compareTyped(value,test){
 if(!value||typeof value!=='object'||!['number','boolean','text','date'].includes(value.kind))
  return null;
 const actual=value.value;
 if(actual===undefined)return null;
 // Never equate incompatible units or silently drop a measurement unit.
 if(value.kind==='number'){
  if(typeof actual!=='number'||!Number.isFinite(actual)||
   !test.unit||value.unit!==test.unit)return null;
 }else if(test.unit!==undefined)return null;
 if(test.operator==='between'){
  return typeof actual==='number'&&value.kind==='number'
   ?actual>=test.expected.min&&actual<=test.expected.max:null;
 }
 if(test.operator==='in'){
  if(value.kind==='date'||typeof actual==='object')return null;
  if(test.expected.some(x=>typeof x!==typeof actual))return null;
  return test.expected.includes(actual);
 }
 if(['gt','gte','lt','lte'].includes(test.operator)&&value.kind!=='number')return null;
 if(test.operator==='eq'||test.operator==='ne'){
  if(typeof actual!==typeof test.expected)return null;
 }
 if(value.kind==='date'&&!['eq','ne'].includes(test.operator))return null;
 return cmpValues(actual,test.expected,test.operator);
}
function contextRole(ctx,role){
 return roles.includes(role)?ctx.roles[role]??null:null;
}
function edgeAtom(test,ctx,graph){
 const from=contextRole(ctx,test.from),to=contextRole(ctx,test.to);
 if(!from||!to)return trace(UNKNOWN,'missing_or_ambiguous_identity');
 const seen=graph.edges.filter(e=>e.from===from&&e.to===to&&
  e.predicate===test.predicate&&
  (test.polarity===undefined||e.polarity===test.polarity)&&
  e.support.some(x=>x.record_id===ctx.recordId));
 if(!seen.length)return trace(UNKNOWN,'no_supported_edge');
 return trace(TRUE,'explicit_source_edge',seen.map(x=>x.id));
}
function claimAtom(test,ctx,graph){
 const subject=contextRole(ctx,test.subject);
 if(!subject)return trace(UNKNOWN,'missing_or_ambiguous_identity');
 const matching=graph.claims.filter(c=>c.subject_id===subject&&
  c.case_ids.includes(ctx.caseId)&&c.predicate===test.predicate);
 const refs=matching.map(c=>c.id);
 if(!matching.length)return trace(UNKNOWN,'no_matching_claim');
 const usable=matching.filter(c=>c.assertion_kind==='source_reported'&&
  c.lifecycle==='current'&&c.review_status!=='rejected'&&
  c.modality==='explicit'&&
  ['source_reported','reviewed'].includes(c.verification)&&
  c.support.length>0);
 if(!usable.length)return trace(UNKNOWN,'claim_not_explicit_or_unverified',refs);
 const disputed=new Set(graph.reviews.flatMap(r=>[r.left_claim_id,r.right_claim_id]));
 if(usable.some(c=>disputed.has(c.id))||usable.some(c=>c.verification==='disputed'))
  return trace(UNKNOWN,'disputed_claim',refs);
 const preferred=usable.filter(c=>test.polarity===undefined||c.polarity===test.polarity);
 // Neutral does NOT mean opposite; only an explicit positive-vs-negative
 // assertion may count as actual counter-evidence.
 const opposite=usable.filter(c=>test.polarity!==undefined&&
  (test.polarity==='positive'&&c.polarity==='negative'||
   test.polarity==='negative'&&c.polarity==='positive'));
 const neutral=usable.filter(c=>test.polarity!==undefined&&c.polarity==='neutral');
 if(test.operator==='exists'){
  if(preferred.length&&opposite.length)return trace(UNKNOWN,'conflicting_claim_polarities',refs);
  if(preferred.length)return trace(TRUE,'explicit_source_claim',preferred.map(c=>c.id));
  if(opposite.length&&!neutral.length)return trace(FALSE,'explicit_counter_evidence',opposite.map(c=>c.id));
  return trace(UNKNOWN,'neutral_or_no_qualifying_evidence',refs);
 }
 if(!preferred.length)return trace(UNKNOWN,'neutral_or_no_qualifying_evidence',refs);
 if(opposite.length)return trace(UNKNOWN,'conflicting_claim_polarities',refs);
 const values=preferred.map(c=>test.attribute===undefined?c.value:
  has(c.attributes,test.attribute)?c.attributes[test.attribute]:null);
 if(values.some(v=>v===null||v===undefined))
  return trace(UNKNOWN,'missing_attribute',preferred.map(c=>c.id));
 const serial=new Set(values.map(x=>JSON.stringify(x)));
 if(serial.size!==1)return trace(UNKNOWN,'inconsistent_source_values',preferred.map(c=>c.id));
 const verdict=compareTyped(values[0],test);
 if(verdict===null)return trace(UNKNOWN,'incompatible_or_untyped_value',preferred.map(c=>c.id));
 return trace(verdict?TRUE:FALSE,
  verdict?'explicit_comparison_pass':'explicit_comparison_fail',preferred.map(c=>c.id));
}
function identityAtom(test,ctx,graph){
 const id=contextRole(ctx,test.role);
 if(!id)return trace(UNKNOWN,'missing_or_ambiguous_identity');
 const n=graph.nodes.find(n=>n.id===id&&n.kind==='entity');
 if(!n)return trace(UNKNOWN,'missing_identity_node');
 return trace(n.resolution==='resolved'?TRUE:FALSE,
  n.resolution==='resolved'?'reviewed_canonical_identity':'provisional_identity',
  [id]);
}
export function evaluateCondition(node,ctx,graph){
 if(has(node,'all')){
  const children=node.all.map(n=>evaluateCondition(n,ctx,graph));
  return trace(andTruth(children.map(c=>c.truth)),
   'all_conditions',allRefs(children));
 }
 if(has(node,'any')){
  const children=node.any.map(n=>evaluateCondition(n,ctx,graph));
  return trace(orTruth(children.map(c=>c.truth)),
   'any_conditions',allRefs(children));
 }
 if(has(node,'not')){
  const child=evaluateCondition(node.not,ctx,graph);
  return trace(notTruth(child.truth),'negated_condition',child.references);
 }
 if(has(node,'claim'))return claimAtom(node.claim,ctx,graph);
 if(has(node,'edge'))return edgeAtom(node.edge,ctx,graph);
 return identityAtom(node.identity,ctx,graph);
}
