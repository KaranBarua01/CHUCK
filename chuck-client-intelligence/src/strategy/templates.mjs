/**
 * SI-502 human-review-only phrasebook. Never interpolate source text into
 * recommendations or fabricate forecast, contract, capacity or buyer intent.
 */
export const TEMPLATE_VERSION='1.0.0';
const TEXT=Object.freeze({
 supplier_qualification_review:{
  title:'Supplier capability requires qualification',
  summary:'Source-reported buyer requirements and supplier capability occur in the same documented product case; technical suitability and purchasing intent remain unverified.',
  action:{code:'verify_technical_qualification',text:'Review the original specifications, supplier capabilities, quantity assumptions and purchasing authority before proposing a commercial discussion.'}
 },
 reported_demand_qualification:{
  title:'Reported buyer demand needs verification',
  summary:'A buyer requirement was reported. Supplier suitability, current demand and purchase commitment have not been established.',
  action:{code:'verify_buyer_demand',text:'Confirm the original buyer requirement, product specification, current volume and buying authority.'}
 },
 reported_quality_issue_review:{
  title:'Reported supplier quality concern',
  summary:'The source describes a potential quality problem. Its cause, current status and impact are not independently verified.',
  action:{code:'investigate_reported_quality',text:'Review original issue details with an authorized owner and confirm affected products and impact.'}
 },
 manufacturing_constraint_review:{
  title:'Reported manufacturing limitation',
  summary:'A source-reported manufacturing limitation may restrict a particular product or process; do not infer general supplier ineligibility.',
  action:{code:'verify_manufacturing_limitation',text:'Confirm the applicable product, machine/process capabilities and the precise limitation.'}
 },
 commercial_constraint_review:{
  title:'Reported commercial constraint',
  summary:'The source indicates a potential pricing or commercial-fit constraint requiring verification.',
  action:{code:'verify_commercial_constraints',text:'Confirm the current cost basis, pricing assumptions, quoted scope and commercial terms.'}
 },
 order_size_review:{
  title:'Reported order-size constraint',
  summary:'A potential inventory, warehousing or order-size limit was reported, not validated as a final commercial restriction.',
  action:{code:'verify_order_constraints',text:'Confirm actual storage capacity, lot sizes and permitted delivery arrangements.'}
 },
 nda_documentation_review:{
  title:'Reported NDA prerequisite',
  summary:'The source states that an NDA may be required before sharing drawings. It does not establish signature, approval or legal sufficiency.',
  action:{code:'confirm_nda_approval',text:'Verify whether the required NDA is approved and whether drawings may be shared.'}
 }
});
const GENERIC=Object.freeze({
 opportunity:{title:'Potential commercial signal under review',summary:'A trusted rule found source-linked signals; a qualified commercial opportunity has not been confirmed.',
  action:{code:'review_opportunity_evidence',text:'Review the cited evidence and verify the underlying need before proceeding.'}},
 risk:{title:'Potential reported risk under review',summary:'Source-linked observations require further investigation before a risk conclusion can be confirmed.',
  action:{code:'review_risk_evidence',text:'Review the cited observations and determine the actual impact.'}},
 dependency:{title:'Potential operational dependency under review',summary:'The documented prerequisite requires clarification before taking the next step.',
  action:{code:'clarify_dependency',text:'Verify the prerequisite and its current status.'}},
 qualification:{title:'Qualification remains unresolved',summary:'A screening rule found evidence that requires further verification.',
  action:{code:'verify_qualification_evidence',text:'Verify facts, assumptions and missing requirements before taking action.'}}
});
const PAUSED=Object.freeze({
 blocked:{code:'review_reported_blocker',text:'Verify the reported blocker and determine whether the case can proceed safely.'},
 insufficient_evidence:{code:'collect_missing_evidence',text:'Collect the missing source evidence before drawing a commercial conclusion.'},
 mixed_evidence_review:{code:'reconcile_case_evidence',text:'Reconcile the different case observations and review each original source before proceeding.'}
});
export function selectTemplate(result_code,category,status){
 const base=Object.hasOwn(TEXT,result_code)?TEXT[result_code]:GENERIC[category];
 if(!base)throw Error('STRATEGIC_TEMPLATE_UNKNOWN_CATEGORY');
 const action=Object.hasOwn(PAUSED,status)?PAUSED[status]:base.action;
 return {title:base.title,summary:base.summary,
  next_action:{...action,requires_approval:true}};
}
