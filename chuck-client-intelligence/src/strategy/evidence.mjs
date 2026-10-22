/**
 * SI-502: resolve rule-evaluation IDs to original immutable R2 evidence
 * locators through the validated Connected Graph. An edge can include
 * multiple meetings; only selected source-case records are attached here.
 */
const unique=items=>[...new Set(items)].sort();
export function collectAssessmentEvidence(graph,results,profiles,extraReviewIds=[]){
 const records=new Set(profiles.map(x=>x.record_id));
 const reference_ids=unique(results.flatMap(r=>r.basis_ids));
 const claimById=new Map(graph.claims.map(c=>[c.id,c]));
 const edgeById=new Map(graph.edges.map(e=>[e.id,e]));
 const reviewed=unique([...results.flatMap(r=>r.review_ids),...extraReviewIds]);
 const conflictClaims=new Set();
 for(const id of reviewed){
  const check=graph.reviews.find(r=>r.id===id);
  if(check){conflictClaims.add(check.left_claim_id);conflictClaims.add(check.right_claim_id);}
 }
 const everyRef=unique([...reference_ids,...conflictClaims]);
 const locators=new Map();
 for(const id of everyRef){
  const item=claimById.get(id)||edgeById.get(id);
  if(!item)continue;
  for(const p of item.support){
   if(!records.has(p.record_id))continue;
   for(const e of p.evidence){
    const row={
     record_id:p.record_id,
     source_hash:p.source_hash,source_version:p.source_version,
     ref_kind:p.ref_kind,ref_id:p.ref_id,
     evidence_id:e.evidence_id,unit_id:e.unit_id,
     unit_version:e.unit_version,unit_hash:e.unit_hash,
     line_number:e.line_number,start_offset:e.start_offset,end_offset:e.end_offset
    };
    const key=[row.record_id,row.source_hash,row.source_version,
     row.ref_kind,row.ref_id,row.evidence_id,row.unit_id,row.unit_version,
     row.start_offset,row.end_offset].join('|');
    locators.set(key,row);
   }
  }
 }
 return {
  reference_ids:everyRef,
  source_record_ids:unique([...locators.values()].map(r=>r.record_id)),
  locators:[...locators.values()].sort((a,b)=>
   a.record_id.localeCompare(b.record_id)||
   a.unit_id.localeCompare(b.unit_id)||
   a.start_offset-b.start_offset||
   a.ref_kind.localeCompare(b.ref_kind)||
   a.ref_id.localeCompare(b.ref_id))
 };
}
