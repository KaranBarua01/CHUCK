/**
 * SI-502 trusted additions to the SI-501 rulebook. This is a NEW
 * deterministic configuration version; v1.0.0 remains unchanged.
 * Do not load remote/user/meeting-provided rulebooks.
 */
import {DEFAULT_STRATEGIC_RULEBOOK} from './rulebook.mjs';
import {assertStrategicRulebook} from '../../../shared/strategy-contract/v1/rulebook-validator.mjs';

const spec=(id,category,result_code,purpose,when,unresolved=[],blockers=[])=>({
 id,version:'1.0.0',category,scope:'business_case',result_code,purpose,
 when,blockers,indicators:[],unresolved
});
const exists=(predicate,subject,polarity)=>({
 claim:{predicate,subject,operator:'exists',...(polarity?{polarity}:{})}
});
const extra=[
 spec('reported_buyer_demand','opportunity','reported_demand_qualification',
  'Screen explicitly reported buyer demand as an unqualified lead, not a supplier match.',
  exists('buyer_requirement','buyer'),[
   {code:'buyer_identity',description:'Verify the buyer organization and purchasing authority'},
   {code:'requirement_scope',description:'Validate current demand, specifications and quantities'},
   {code:'supplier_fit',description:'Check supplier technical suitability independently'}
  ]),
 spec('reported_manufacturing_constraint','risk','manufacturing_constraint_review',
  'Flag an explicit supplier manufacturing limitation without inferring a failed order.',
  exists('manufacturing_limitation','supplier','negative'),[
   {code:'technical_scope',description:'Verify exact manufacturing limitation for this product'},
   {code:'alternative_capability',description:'Review permitted alternative manufacturing options'}
  ]),
 spec('reported_commercial_constraint','risk','commercial_constraint_review',
  'Flag reported inability to satisfy pricing or commercial conditions.',
  {any:[exists('commercial_negative_fit','supplier','negative'),
   exists('commercial_negative_fit','case','negative')]},[
   {code:'commercial_impact',description:'Verify cost basis, scope and current commercial status'}
  ]),
 spec('reported_order_size_constraint','risk','order_size_review',
  'Flag explicitly reported constraints on storage or order quantities.',
  {any:[exists('order_size_constraint','buyer'),exists('order_size_constraint','case')]},[
   {code:'order_limits',description:'Verify order size, inventory limits and delivery assumptions'}
  ]),
 spec('nda_before_drawings_dependency','dependency','nda_documentation_review',
  'Flag a reported NDA-before-drawings prerequisite; do not assume an NDA was signed.',
  {any:[exists('nda_before_drawings','buyer'),exists('nda_before_drawings','case')]},[
   {code:'nda_status',description:'Confirm whether an NDA exists and is authorized'},
   {code:'drawings_release',description:'Confirm drawings-sharing approval and current requirements'}
  ])
];
const full={
 ...DEFAULT_STRATEGIC_RULEBOOK,
 version:'1.1.0',
 rules:[...DEFAULT_STRATEGIC_RULEBOOK.rules.map(x=>{
  const rule=structuredClone(x);
  if(rule.id==='buyer_quality_issue_signal'){
   rule.version='1.1.0';
   // The Layer 2 extractor legitimately assigns some product-specific
   // source reports to a business case rather than the named buyer.
   rule.when={any:[
    exists('reported_quality_problem','buyer'),
    exists('reported_quality_problem','case')
   ]};
  }
  return rule;
 }),...extra]
};
function freezeTree(x){
 if(x&&typeof x==='object'){
  for(const value of Object.values(x))freezeTree(value);
  Object.freeze(x);
 }
 return x;
}
export const SI502_STRATEGIC_RULEBOOK=freezeTree(assertStrategicRulebook(full));
