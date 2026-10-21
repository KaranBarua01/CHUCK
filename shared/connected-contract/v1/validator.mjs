import schema from './identity.schema.json' with {type:'json'};
export const CONNECTED_IDENTITY_SCHEMA='CHUCK_CONNECTED_IDENTITIES/v1';
const obj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
const reCache=new Map();
function check(spec,value,path,errors){
 if(spec.oneOf){const n=spec.oneOf.filter(s=>{const e=[];check(s,value,path,e);return !e.length;}).length;
  if(n!==1)errors.push(path+': invalid union');return;}
 if(own(spec,'const')&&spec.const!==value)errors.push(path+': const mismatch');
 if(spec.enum&&!spec.enum.includes(value))errors.push(path+': unsupported value');
 if(spec.type){
  const ok=spec.type==='object'?obj(value):spec.type==='array'?Array.isArray(value):
   spec.type==='integer'?Number.isSafeInteger(value):spec.type==='null'?value===null:typeof value===spec.type;
  if(!ok){errors.push(path+': invalid type');return;}
 }
 if(typeof value==='string'){
  if(spec.minLength!==undefined&&value.length<spec.minLength)errors.push(path+': too short');
  if(spec.maxLength!==undefined&&value.length>spec.maxLength)errors.push(path+': too long');
  if(spec.pattern){if(!reCache.has(spec.pattern))reCache.set(spec.pattern,new RegExp(spec.pattern));
   if(!reCache.get(spec.pattern).test(value))errors.push(path+': invalid format');}
 }
 if(typeof value==='number'&&spec.minimum!==undefined&&value<spec.minimum)errors.push(path+': below minimum');
 if(Array.isArray(value)){
  if(spec.minItems!==undefined&&value.length<spec.minItems)errors.push(path+': too few');
  if(spec.maxItems!==undefined&&value.length>spec.maxItems)errors.push(path+': too many');
  value.forEach((v,i)=>check(spec.items,v,path+'['+i+']',errors));
 }
 if(obj(value)){
  for(const k of spec.required||[])if(!own(value,k))errors.push(path+'.'+k+': missing');
  for(const [k,v] of Object.entries(value)){
   if(spec.properties?.[k])check(spec.properties[k],v,path+'.'+k,errors);
   else if(spec.additionalProperties===false)errors.push(path+'.'+k+': unknown');
  }
 }
}
export function validateConnectedIdentities(doc){
 const errors=[];
 check(schema,doc,'$',errors);
 if(errors.length)return {ok:false,errors};
 const seen=new Set(),bySource=new Map(doc.sources.map(s=>[s.record_id,s]));
 if(bySource.size!==doc.sources.length)errors.push('sources: duplicate record');
 for(const e of doc.entities){
  if(seen.has(e.id))errors.push('entities: duplicate canonical ID');
  seen.add(e.id);
  if(e.resolution==='resolved'&&(e.basis!=='reviewed_registry'||!e.canonical_key||!e.id.startsWith('cid_')))
   errors.push('entities: unreviewed resolved record');
  if(e.resolution==='provisional'&&(e.basis!=='source_scoped'||e.canonical_key!==null||!e.id.startsWith('pid_')))
   errors.push('entities: invalid provisional record');
  if(e.resolution==='provisional'&&e.references.length!==1)errors.push('entities: provisional must be source scoped');
  const refs=new Set();
  for(const r of e.references){
   const s=bySource.get(r.record_id);
   if(!s||s.source_hash!==r.source_hash||s.source_version!==r.source_version)
    errors.push('entities: reference source mismatch');
   const key=r.record_id+':'+r.local_entity_id;
   if(refs.has(key))errors.push('entities: duplicate local reference');
   refs.add(key);
  }
 }
 const allReviews=new Set();
 for(const r of doc.reviews){
  if(allReviews.has(r.id))errors.push('reviews: duplicate ID');
  allReviews.add(r.id);
  if(new Set(r.entity_ids).size!==r.entity_ids.length||
    r.entity_ids.some(id=>!seen.has(id)||!doc.entities.find(e=>e.id===id&&e.resolution==='provisional')))
   errors.push('reviews: unknown or nonprovisional entity');
 }
 const c=doc.processing.coverage;
 const counts={
  source_documents:doc.sources.length,source_entities:doc.entities.reduce((n,e)=>n+e.references.length,0),
  linked_references:doc.entities.reduce((n,e)=>n+e.references.length,0),
  resolved_entities:doc.entities.filter(e=>e.resolution==='resolved').length,
  provisional_entities:doc.entities.filter(e=>e.resolution==='provisional').length,
  review_candidates:doc.reviews.length,
  unclassified_segments:doc.sources.reduce((n,s)=>n+s.unclassified_segments,0)
 };
 for(const [k,v] of Object.entries(counts))if(c[k]!==v)errors.push('processing.coverage.'+k+': mismatch');
 if(doc.processing.status!==(doc.reviews.length||counts.unclassified_segments?'review_required':'validated'))
  errors.push('processing.status: mismatch');
 return {ok:errors.length===0,errors};
}
export function assertConnectedIdentities(doc){
 const result=validateConnectedIdentities(doc);
 if(!result.ok)throw Error('IDENTITY_CONTRACT_INVALID: '+result.errors.join('; '));
 return doc;
}
