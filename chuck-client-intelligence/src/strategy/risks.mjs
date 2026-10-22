/**
 * SI-502: combine per-meeting tri-valued screening outcomes without claiming
 * a single verified opportunity. Any mixed results require human review.
 */
export function summarizeOutcomes(results){
 const states=[...new Set(results.map(r=>r.outcome))].sort();
 if(states.length===0)throw Error('STRATEGIC_EMPTY_RESULTS');
 if(states.length>1)return 'mixed_evidence_review';
 return states[0];
}
export function relatedCaseReviews(graph,profiles){
 const caseIds=new Set(profiles.map(p=>p.case_id));
 const byId=new Map(graph.claims.map(c=>[c.id,c]));
 const reviews=[];
 for(const review of graph.reviews){
  const involved=profiles.some(p=>p.product_id===review.product_id&&
   (p.buyer_id===review.subject_id||p.supplier_id===review.subject_id));
  if(!involved)continue;
  const left=byId.get(review.left_claim_id),right=byId.get(review.right_claim_id);
  if([left,right].some(c=>c?.case_ids.some(id=>caseIds.has(id))))
   reviews.push(review.id);
 }
 return [...new Set(reviews)].sort();
}
export function reviewWarnings(graph,profiles,results,reviewIdsInput=[]){
 const warnings=new Set(),reviewIds=new Set([
  ...results.flatMap(r=>r.review_ids),...reviewIdsInput
 ]);
 if(profiles.length>1)warnings.add('topic_not_confirmed_deal');
 if(profiles.some(x=>x.resolution!=='reviewed'))warnings.add('unreviewed_identity');
 if(graph.processing.coverage.unclassified_segments||
    graph.processing.coverage.omitted_unproven_claims)
  warnings.add('incomplete_extraction');
 if([...reviewIds].some(x=>x.startsWith('review_')))
  warnings.add('cross_meeting_conflict');
 if(reviewIds.size)warnings.add('pending_source_review');
 if(new Set(results.map(r=>r.outcome)).size>1)
  warnings.add('mixed_screening_outcomes');
 return [...warnings].sort();
}
