/**
 * CI-402 contract + semantic invariants. No third-party dependencies.
 * Validates an evidence-linked graph before any future persistence/export.
 */
import schema from './graph.schema.json' with {type:'json'};
export const CONNECTED_GRAPH_SCHEMA='CHUCK_CONNECTED_GRAPH/v1';
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const rxCache=new Map();
function check(spec,value,path,errors){
 if(spec.oneOf){
  const n=spec.oneOf.filter(s=>{const e=[];check(s,value,path,e);return e.length===0;}).length;
  if(n!==1)errors.push(path+': unsupported union value');
  return;
 }
 if(own(spec,'const')&&value!==spec.const)errors.push(path+': unexpected constant');
 if(spec.enum&&!spec.enum.includes(value))errors.push(path+': unsupported value');
 if(spec.type){
  const valid=spec.type==='object'?obj(value):spec.type==='array'?Array.isArray(value):
   spec.type==='integer'?Number.isSafeInteger(value):spec.type==='number'?typeof value==='number'&&Number.isFinite(value):
   spec.type==='null'?value===null:typeof value===spec.type;
  if(!valid){errors.push(path+': invalid type');return;}
 }
 if(typeof value==='string'){
  if(spec.minLength!==undefined&&value.length<spec.minLength)errors.push(path+': too short');
  if(spec.maxLength!==undefined&&value.length>spec.maxLength)errors.push(path+': too long');
  if(spec.pattern){
   if(!rxCache.has(spec.pattern))rxCache.set(spec.pattern,new RegExp(spec.pattern));
   if(!rxCache.get(spec.pattern).test(value))errors.push(path+': invalid format');
  }
 }
 if(typeof value==='number'&&spec.minimum!==undefined&&value<spec.minimum)
  errors.push(path+': below minimum');
 if(Array.isArray(value)){
  if(spec.minItems!==undefined&&value.length<spec.minItems)errors.push(path+': too few elements');
  if(spec.maxItems!==undefined&&value.length>spec.maxItems)errors.push(path+': too many elements');
  value.forEach((v,i)=>check(spec.items,v,path+'['+i+']',errors));
 }
 if(obj(value)){
  if(spec.maxProperties!==undefined&&Object.keys(value).length>spec.maxProperties)
   errors.push(path+': too many properties');
  for(const k of spec.required||[])if(!own(value,k))errors.push(path+'.'+k+': missing');
  for(const [k,v] of Object.entries(value)){
   if(own(spec.properties||{},k))check(spec.properties[k],v,path+'.'+k,errors);
   else if(spec.additionalProperties===false)errors.push(path+'.'+k+': unknown');
   else if(obj(spec.additionalProperties))check(spec.additionalProperties,v,path+'.'+k,errors);
  }
 }
}
export function validateConnectedGraph(graph){
 const errors=[];
 check(schema,graph,'$',errors);
 if(errors.length)return {ok:false,errors};
 const err=(where,message)=>errors.push(where+': '+message);
 const refs=new Map(),sources=new Map();
 for(const s of graph.sources){
  if(sources.has(s.record_id))err('sources','duplicate source record ID');
  sources.set(s.record_id,s);
 }
 for(const n of graph.nodes){
  if(refs.has(n.id))err('nodes','duplicate graph ID');
  refs.set(n.id,{type:'node',item:n});
  if(n.kind==='entity'){
   if(n.record_id!==null||!['cid_','pid_'].some(x=>n.id.startsWith(x))||
    !n.entity_kind||!n.resolution||!own(n,'canonical_key'))
    err('nodes.'+n.id,'malformed canonical entity');
   if(n.resolution==='resolved'&&(n.canonical_key===null||!n.id.startsWith('cid_')))
    err('nodes.'+n.id,'unreviewed identity shown as resolved');
   if(n.resolution==='provisional'&&(n.canonical_key!==null||!n.id.startsWith('pid_')))
    err('nodes.'+n.id,'provisional identity incorrectly promoted');
  }else if(n.record_id===null||!sources.has(n.record_id)||!n.id.startsWith('node_'))
   err('nodes.'+n.id,'missing origin or incorrect node ID');
 }
 for(const c of graph.claims){
  if(refs.has(c.id))err('claims','duplicate graph ID');
  refs.set(c.id,{type:'claim',item:c});
 }
 for(const edge of graph.edges){
  if(refs.has(edge.id))err('edges','duplicate graph ID');
  refs.set(edge.id,{type:'edge',item:edge});
 }
 for(const rv of graph.reviews){
  if(refs.has(rv.id))err('reviews','duplicate graph ID');
  refs.set(rv.id,{type:'review',item:rv});
 }
 function checkEvidence(provenance,path){
  const s=sources.get(provenance.record_id);
  if(!s||s.source_hash!==provenance.source_hash||
    s.source_version!==provenance.source_version)
   err(path,'source hash/version not present in graph input manifest');
  const seen=new Set();
  for(const ev of provenance.evidence){
   if(ev.start_offset>=ev.end_offset)err(path,'empty/reversed evidence span');
   const key=[ev.unit_id,ev.unit_version,ev.evidence_id].join(':');
   if(seen.has(key))err(path,'duplicate source evidence locator');
   seen.add(key);
  }
 }
 function supports(item,path){
  const seen=new Set();
  for(const p of item.support){
   checkEvidence(p,path);
   const key=[p.record_id,p.source_version,p.ref_kind,p.ref_id].join(':');
   if(seen.has(key))err(path,'duplicate support reference');
   seen.add(key);
  }
 }
 const canonicalEntities=new Set(graph.nodes.filter(n=>n.kind==='entity'&&n.resolution==='provisional').map(n=>n.id));
 const identityReviewIds=new Set();
 for(const r of graph.identity_reviews){
  if(identityReviewIds.has(r.id)||refs.has(r.id))err('identity_reviews','duplicate identity review ID');
  identityReviewIds.add(r.id);
  if(new Set(r.entity_ids).size!==r.entity_ids.length||
     r.entity_ids.some(id=>!canonicalEntities.has(id)))
   err('identity_reviews.'+r.id,'nonprovisional or unknown identity candidate');
 }
 for(const c of graph.claims){
  const subject=refs.get(c.subject_id);
  if(!subject||!['node','claim'].includes(subject.type))
   err('claims.'+c.id,'unknown subject');
  if(c.case_ids.length!==new Set(c.case_ids).size)
   err('claims.'+c.id,'duplicate business cases');
  for(const id of c.case_ids)
   if(refs.get(id)?.item.kind!=='business_case')
    err('claims.'+c.id,'invalid business case ref');
  supports(c,'claims.'+c.id);
 }
 for(const edge of graph.edges){
  for(const side of ['from','to']){
   const target=refs.get(edge[side]);
   if(!target||!['node','claim'].includes(target.type))
    err('edges.'+edge.id,'invalid '+side+' reference');
  }
  supports(edge,'edges.'+edge.id);
 }
 for(const rv of graph.reviews){
  const left=refs.get(rv.left_claim_id),right=refs.get(rv.right_claim_id);
  if(left?.type!=='claim'||right?.type!=='claim'||rv.left_claim_id===rv.right_claim_id)
   err('reviews.'+rv.id,'unknown or duplicate comparison claims');
  if(refs.get(rv.subject_id)?.item.kind!=='entity'||
     refs.get(rv.product_id)?.item.kind!=='entity'||
     !rv.product_id.startsWith('cid_'))
   err('reviews.'+rv.id,'unreviewed/unknown comparison identity');
  if(left?.item.subject_id!==rv.subject_id||right?.item.subject_id!==rv.subject_id||
     left?.item.predicate!==rv.predicate||right?.item.predicate!==rv.predicate)
   err('reviews.'+rv.id,'comparison claims incompatible');
  if(left?.item.support[0]?.record_id===right?.item.support[0]?.record_id)
   err('reviews.'+rv.id,'same-source comparison incorrectly treated as cross-meeting');
 }
 const p=graph.processing.coverage;
 const counts={
  source_documents:graph.sources.length,
  entity_nodes:graph.nodes.filter(n=>n.kind==='entity').length,
  business_cases:graph.nodes.filter(n=>n.kind==='business_case').length,
  action_nodes:graph.nodes.filter(n=>n.kind==='action').length,
  claims:graph.claims.length,edges:graph.edges.length,
  review_candidates:graph.reviews.length,
  identity_review_candidates:graph.identity_reviews.length,
  unclassified_segments:graph.sources.reduce((s,x)=>s+x.unclassified_segments,0)
 };
 for(const [k,n] of Object.entries(counts))if(p[k]!==n)
  err('processing.coverage.'+k,'wrong count');
 const expected=(p.unclassified_segments||p.omitted_unproven_claims||p.review_candidates||p.identity_review_candidates)
  ?'review_required':'validated';
 if(graph.processing.status!==expected)err('processing.status','invalid review status');
 return {ok:errors.length===0,errors};
}
export function assertConnectedGraph(graph){
 const result=validateConnectedGraph(graph);
 if(!result.ok)throw Error('CONNECTED_GRAPH_INVALID: '+result.errors.join('; '));
 return graph;
}
