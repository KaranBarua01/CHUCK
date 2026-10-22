/**
 * SI-501: default TRUSTED, reviewed Bremer rulebook.
 * Rulebooks are loaded from code-controlled configuration ONLY; never accept
 * rules from request bodies, meeting text or user-supplied JSON.
 * Findings here are preliminary tri-valued screenings, not recommendations.
 */
import {assertStrategicRulebook} from '../../../shared/strategy-contract/v1/rulebook-validator.mjs';

const rulebook={
 schema:'CHUCK_STRATEGIC_RULEBOOK/v1',
 version:'1.0.0',
 client_id:'bremer',
 status:'reviewed',
 rules:[
  {
   id:'supplier_capability_screen',
   version:'1.0.0',
   category:'qualification',
   scope:'business_case',
   purpose:'Identify source-reported buyer requirements and same-case supplier capability without claiming a verified supplier fit.',
   result_code:'supplier_qualification_review',
   when:{all:[
    {claim:{predicate:'buyer_requirement',subject:'buyer',operator:'exists',polarity:'positive'}},
    {claim:{predicate:'manufacturing_capability',subject:'supplier',operator:'exists',polarity:'positive'}},
    {edge:{predicate:'case_includes_product',from:'case',to:'product'}}
   ]},
   blockers:[
    {id:'explicit_manufacturing_limitation',when:{
     claim:{predicate:'manufacturing_limitation',subject:'supplier',operator:'exists',polarity:'negative'}
    }}
   ],
   indicators:[
    {id:'reported_buyer_supplier_problem',when:{
     claim:{predicate:'reported_quality_problem',subject:'buyer',operator:'exists'}
    }}
   ],
   unresolved:[
    {code:'specifications',description:'Verify exact technical and dimensional requirements'},
    {code:'capacity',description:'Verify production capacity, availability and qualification'},
    {code:'pricing',description:'Verify price, commercial terms and lead time'}
   ]
  },
  {
   id:'buyer_quality_issue_signal',
   version:'1.0.0',
   category:'risk',
   scope:'business_case',
   purpose:'Flag an explicitly reported buyer quality problem for human review.',
   result_code:'reported_quality_issue_review',
   when:{claim:{predicate:'reported_quality_problem',subject:'buyer',operator:'exists'}},
   blockers:[],
   indicators:[],
   unresolved:[
    {code:'cause',description:'Confirm cause, affected products and current state'},
    {code:'impact',description:'Confirm whether disruption or financial impact occurred'}
   ]
  }
 ]
};
function deeplyFreeze(v){
 if(v&&typeof v==='object'){
  Object.values(v).forEach(deeplyFreeze);
  Object.freeze(v);
 }
 return v;
}
export const DEFAULT_STRATEGIC_RULEBOOK=deeplyFreeze(assertStrategicRulebook(rulebook));
