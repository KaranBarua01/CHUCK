/**
 * SI-502 conservative case/topic grouping.
 *
 * Only explicitly reviewed buyer+supplier+product identities, an exactly
 * matching source case label, and an identical rule ID can share a topic.
 * Even then it is a TOPIC GROUP, NOT a confirmed single purchase/deal.
 * Provisional/ambiguous identities stay isolated to their source case IDs.
 */
import {normalizeIdentityName} from '../connected/registry.mjs';
const unique=a=>[...new Set(a)].sort();
const isCanonical=id=>typeof id==='string'&&/^cid_[0-9a-f]{40}$/.test(id);
export function caseProfile(graph,caseId){
 const node=graph.nodes.find(n=>n.kind==='business_case'&&n.id===caseId);
 if(!node)return null;
 const role=predicate=>unique(graph.edges.filter(e=>e.from===caseId&&
  e.predicate===predicate&&e.support.some(s=>s.record_id===node.record_id))
  .map(e=>e.to));
 const buyers=role('case_involves_buyer'),suppliers=role('case_involves_supplier'),
  products=role('case_includes_product');
 const buyer_id=buyers.length===1?buyers[0]:null;
 const supplier_id=suppliers.length===1?suppliers[0]:null;
 const product_id=products.length===1?products[0]:null;
 const reviewed=[buyer_id,supplier_id,product_id].every(isCanonical);
 return {
  case_id:caseId,record_id:node.record_id,
  title:node.label,buyer_id,supplier_id,product_id,
  resolution:reviewed?'reviewed':'source_scoped',
  safe_grouping:reviewed&&normalizeIdentityName(node.label).length>0
 };
}
export function caseTopicKey(profile,ruleId){
 if(!profile)throw Error('STRATEGIC_CASE_NOT_FOUND');
 if(!profile.safe_grouping)return 'source:'+profile.case_id+':'+ruleId;
 const normalized=normalizeIdentityName(profile.title);
 return ['reviewed',profile.buyer_id,profile.supplier_id,profile.product_id,
  normalized,ruleId].join(':');
}
export function isActionableSignal(result){
 if(result.outcome==='not_triggered'||result.trigger.truth==='false')return false;
 if(['opportunity','risk','dependency'].includes(result.category))
  return result.trigger.truth==='true';
 // An incomplete qualification may be displayed as a missing-evidence item,
 // not as an opportunity or inferred fit.
 return result.category==='qualification'&&
  (result.trigger.truth==='true'||result.trigger.truth==='unknown')&&
  result.basis_ids.length>0;
}
