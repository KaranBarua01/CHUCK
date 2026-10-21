/**
 * CI-402: explicit, source-grounded graph relationships.
 *
 * Never infer supply/demand or product fitness from shared meeting attendance.
 * Strong predicates only follow directly source-reported, active observations
 * and one unambiguous product case with matching buyer/supplier attribution.
 */
import {addEdge,sourceSupport} from './linker.mjs';
import {normalizeIdentityName} from './registry.mjs';

const active=o=>o.assertion_kind==='source_reported'&&o.lifecycle==='current'&&
 o.review_status!=='rejected'&&['explicit','approximate','conditional'].includes(o.modality);
const direct=o=>active(o)&&!['conditional','hypothetical','uncertain'].includes(o.modality);
function exactSameLineEntity(doc,o,kind,name){
 if(typeof name!=='string')return null;
 const matches=doc.entities.filter(e=>e.kind===kind&&normalizeIdentityName(e.name)===normalizeIdentityName(name)&&
  doc.segments.some(s=>s.observation_ids?.includes(o.id)&&s.entity_ids?.includes(e.id)));
 return matches.length===1?matches[0]:null;
}
async function caseEdges(ctx,edges,c){
 const {doc,ref,meeting}=ctx;
 const caseId=ref('business_case',c.id);
 const origin=sourceSupport(doc,'business_case',c.id,c.evidence_ids);
 await addEdge(edges,{from:meeting,to:caseId,predicate:'meeting_discusses_case',origin});
 if(c.buyer_entity_id)await addEdge(edges,{
  from:caseId,to:ref('entity',c.buyer_entity_id),predicate:'case_involves_buyer',origin});
 if(c.supplier_entity_id)await addEdge(edges,{
  from:caseId,to:ref('entity',c.supplier_entity_id),predicate:'case_involves_supplier',origin});
 for(const productId of c.product_entity_ids)
  await addEdge(edges,{from:caseId,to:ref('entity',productId),
   predicate:'case_includes_product',origin});
}
async function claimLinks(ctx,edges,o,caseItem){
 const {doc,ref}=ctx;
 const origin=sourceSupport(doc,'observation',o.id,o.evidence_ids);
 if(!origin)return;
 if(!active(o))return;
 const c=caseItem;
 const caseId=ref('business_case',c.id);
 const product=c.product_entity_ids.length===1?ref('entity',c.product_entity_ids[0]):null;
 const buyer=c.buyer_entity_id?ref('entity',c.buyer_entity_id):null;
 const supplier=c.supplier_entity_id?ref('entity',c.supplier_entity_id):null;
 const subj=ref(o.subject.kind,o.subject.id);
 const def=(from,to,predicate,opts={})=>addEdge(edges,{
  from,to,predicate,assertion_kind:o.assertion_kind,modality:o.modality,polarity:o.polarity,origin,...opts
 });
 // Each commercial inference is conditioned on the explicit subject and
 // supported one-product case, never on an unrelated mention in the meeting.
 if(product&&buyer&&subj===buyer&&direct(o)){
  if(o.predicate==='buyer_requirement'&&o.polarity!=='negative')
   await def(buyer,product,'reported_buyer_requirement');
  if(o.predicate==='low_or_no_demand'&&o.polarity==='negative')
   await def(buyer,product,'reported_low_or_no_demand');
 }
 if(product&&supplier&&subj===supplier){
  if(o.predicate==='manufacturing_capability'&&o.polarity==='positive')
   await def(supplier,product,'reported_manufacturing_capability');
  if(o.predicate==='manufacturing_limitation'&&o.polarity==='negative')
   await def(supplier,product,'reported_manufacturing_limitation');
 }
 if(buyer&&(subj===buyer||subj===caseId)){
  if(o.predicate==='reported_quality_problem')
   await def(buyer,caseId,'reported_supplier_quality_problem');
  if(o.predicate==='reported_technical_issue')
   await def(buyer,caseId,'reported_technical_issue');
  if(o.predicate==='order_size_constraint')
   await def(buyer,caseId,'reported_order_size_constraint');
 }
 if(supplier&&(subj===supplier||subj===caseId)&&o.predicate==='commercial_negative_fit'&&
    o.polarity==='negative')
  await def(supplier,caseId,'reported_negative_commercial_fit');

 if(!product)return;
 const productSourceId=c.product_entity_ids[0];
 const attr=o.attributes||{};
 // Process/material links require the matched source line's entity IDs;
 // a global word match elsewhere in the document is not sufficient.
 const materials=[];
 if(o.predicate==='material_specification'&&o.value.kind==='text')materials.push(o.value.value);
 if(['buyer_requirement','manufacturing_capability','manufacturing_limitation','material_specification'].includes(o.predicate)){
  if(attr.material?.kind==='text')materials.push(attr.material.value);
  if(attr.material?.kind==='list')materials.push(...attr.material.value);
 }
 for(const name of new Set(materials)){
  const material=exactSameLineEntity(doc,o,'material',name);
  if(material&&['material_specification','buyer_requirement'].includes(o.predicate)&&
    (subj===buyer||subj===caseId))
   await def(ref('entity',productSourceId),ref('entity',material.id),'reported_product_material');
 }
 if(['buyer_requirement','manufacturing_capability'].includes(o.predicate)&&
  attr.manufacturing_process?.kind==='list'){
  for(const name of new Set(attr.manufacturing_process.value)){
   const process=exactSameLineEntity(doc,o,'manufacturing_process',name);
   if(process&&(subj===buyer||subj===supplier||subj===caseId))
    await def(ref('entity',productSourceId),ref('entity',process.id),
     o.predicate==='buyer_requirement'?'reported_required_process':'reported_capability_process');
  }
 }
}
/** Add supported structure and source relations; non-evidenced items do not create edges. */
export async function addDocumentRelationships(ctx,edges){
 const {doc,ref,meeting}=ctx;
 let omitted=0;
 for(const c of doc.business_cases){
  if(!c.evidence_ids.length)omitted++;
  await caseEdges(ctx,edges,c);
 }
 for(const a of doc.actions){
  const origin=sourceSupport(doc,'action',a.id,a.evidence_ids);
  if(!origin){omitted++;continue;}
  if(a.business_case_id)await addEdge(edges,{from:ref('action',a.id),
   to:ref('business_case',a.business_case_id),predicate:'action_for_case',origin});
  if(a.owner_entity_id)await addEdge(edges,{from:ref('action',a.id),
   to:ref('entity',a.owner_entity_id),predicate:'action_assigned_to',origin});
 }
 for(const o of doc.observations){
  if(!o.evidence_ids.length){omitted++;continue;}
  const origin=sourceSupport(doc,'observation',o.id,o.evidence_ids);
  await addEdge(edges,{from:ref(o.subject.kind,o.subject.id),to:ref('observation',o.id),
   predicate:'has_observation',origin});
  for(const c of doc.business_cases.filter(c=>c.observation_ids.includes(o.id)))
   await claimLinks(ctx,edges,o,c);
 }
 for(const r of doc.relationships){
  const origin=sourceSupport(doc,'relationship',r.id,r.evidence_ids);
  if(!origin){omitted++;continue;}
  await addEdge(edges,{
   from:ref(r.from.kind,r.from.id),to:ref(r.to.kind,r.to.id),
   predicate:r.predicate,assertion_kind:r.assertion_kind,modality:r.modality,origin
  });
 }
 return omitted;
}
