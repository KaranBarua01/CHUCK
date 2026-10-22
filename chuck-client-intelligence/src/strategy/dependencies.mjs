/**
 * SI-502: derive only declared rulebook questions, source-reported blockers,
 * and explicit review dependencies. No inference about actual legal,
 * financial, technical or procurement status.
 */
const uniq=a=>[...new Set(a)].sort();
export function deriveDependencies(ruleResults,profiles,warnings){
 const map=new Map();
 const add=(code,description,state,caseId)=>{
  const key=code+':'+state;
  if(!map.has(key))map.set(key,{code,description,state,case_ids:[]});
  const obj=map.get(key);
  if(obj.description!==description)throw Error('STRATEGIC_DEPENDENCY_INCONSISTENT_TEMPLATE');
  if(caseId&&!obj.case_ids.includes(caseId))obj.case_ids.push(caseId);
 };
 for(const r of ruleResults){
  for(const q of r.unresolved)
   add(q.code,q.description,'requires_verification',r.case_id);
  for(const b of r.blockers){
   if(b.trace.truth==='true')
    add(b.id,'Verify the reported blocker and its applicability to the documented case.',
     'reported_blocker',r.case_id);
   if(b.trace.truth==='unknown')
    add(b.id,'Determine whether the unresolved hard blocker applies before proceeding.',
     'blocker_not_cleared',r.case_id);
  }
 }
 for(const p of profiles)if(p.resolution!=='reviewed')
  add('review_entity_identity',
   'Confirm buyer, supplier and product identities before combining records or asserting a verified match.',
   'requires_verification',p.case_id);
 if(warnings.includes('cross_meeting_conflict')||
  warnings.includes('mixed_screening_outcomes'))
  for(const p of profiles)add('reconcile_reported_facts',
   'Reconcile contradictory or inconsistent statements against the original meetings.',
   'requires_verification',p.case_id);
 if(warnings.includes('incomplete_extraction'))
  for(const p of profiles)add('review_unclassified_source',
   'Review unclassified original meeting evidence before relying on this assessment.',
   'requires_verification',p.case_id);
 return [...map.values()].map(x=>({...x,case_ids:uniq(x.case_ids)}))
  .sort((a,b)=>a.code.localeCompare(b.code)||a.state.localeCompare(b.state));
}
