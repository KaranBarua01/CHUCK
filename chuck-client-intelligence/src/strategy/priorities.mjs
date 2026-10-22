/**
 * SI-502 deterministic triage priority. The score is a ROUTING ORDER,
 * never a likelihood, forecast, estimated value or calibrated probability.
 */
export const PRIORITY_VERSION='1.0.0';
const BASE=Object.freeze({risk:60,dependency:50,opportunity:45,qualification:35});
const STATUS=Object.freeze({
 blocked:15,candidate_for_review:10,awaiting_blocker_clearance:5,
 mixed_evidence_review:-5,insufficient_evidence:-20
});
const DEDUCTIONS=Object.freeze({
 unreviewed_identity:-15,pending_source_review:-10,
 cross_meeting_conflict:-10,incomplete_extraction:-5,
 topic_not_confirmed_deal:-5,mixed_screening_outcomes:-5
});
export function calculatePriority(category,status,warnings=[]){
 if(!Object.hasOwn(BASE,category)||!Object.hasOwn(STATUS,status))
  throw Error('STRATEGIC_PRIORITY_UNKNOWN_CATEGORY_OR_STATUS');
 if(!Array.isArray(warnings)||warnings.some(x=>!Object.hasOwn(DEDUCTIONS,x))||
  new Set(warnings).size!==warnings.length)
  throw Error('STRATEGIC_PRIORITY_INVALID_WARNINGS');
 const factors=[
  {code:'category_'+category,adjustment:BASE[category]},
  {code:'outcome_'+status,adjustment:STATUS[status]},
  ...[...warnings].sort().map(code=>({code,adjustment:DEDUCTIONS[code]}))
 ];
 const points=Math.max(0,Math.min(100,factors.reduce((n,x)=>n+x.adjustment,0)));
 return {
  version:PRIORITY_VERSION,
  points,tier:points>=70?'review_first':points>=40?'review':'low_information',
  factors
 };
}
