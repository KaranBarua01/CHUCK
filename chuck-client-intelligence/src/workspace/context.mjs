import {keys,text,validId,HASH,validScope,unique,fail} from './common.mjs';
import {validateQuantity} from './unit-context.mjs';

export const REQUIREMENT_KINDS=Object.freeze(['process','material','application','geometry','tolerance','certification','quantity','equipment','sourcing']);
export function validSourceSelector(s){return keys(s,['domain','scope','recordId','revision','contentHash'])&&['internal','external'].includes(s.domain)&&validScope(s.scope)&&validId(s.recordId)&&Number.isSafeInteger(s.revision)&&s.revision>0&&HASH.test(s.contentHash);}
export function validClaimSelector(s){return keys(s,['source','observationId'])&&validSourceSelector(s.source)&&validId(s.observationId);}
export function validateContext(c){
 try{return inspectContext(c);}catch{return {ok:false,errors:['context: malformed nested value']};}
}
function inspectContext(c){
 const errors=[];const add=s=>errors.push('context: '+s);
 if(!keys(c,['components','claims','aliases'])||!Array.isArray(c.components)||!Array.isArray(c.claims)||!Array.isArray(c.aliases))return {ok:false,errors:['context: invalid fields']};
 if(c.components.length>5||c.claims.length>40||c.aliases.length>10)add('bounded limits');
 const components=new Set(),requirements=new Set(),selectors=[];
 const evidence=e=>{if(e===null)return true;if(!validClaimSelector(e))return false;selectors.push(e.source);return true;};
 for(const x of c.components){
  if(!keys(x,['componentId','name','entityId','role','roleEvidence','requirements'])||!validId(x.componentId)||!validId(x.entityId)||!text(x.name)||!['buyer','reference','supplier','unknown'].includes(x.role)||!evidence(x.roleEvidence)||!Array.isArray(x.requirements)||x.requirements.length>20){add('component');continue;}
  if(components.has(x.componentId))add('duplicate component');components.add(x.componentId);
  for(const r of x.requirements){
   if(!keys(r,['requirementId','kind','name','mandatory','evidence','value'])||!validId(r.requirementId)||!REQUIREMENT_KINDS.includes(r.kind)||!text(r.name)||typeof r.mandatory!=='boolean'||!evidence(r.evidence)||r.value!==null&&!validateQuantity(r.value).ok)add('requirement');
   if(requirements.has(x.componentId+':'+r.requirementId))add('duplicate requirement');requirements.add(x.componentId+':'+r.requirementId);
   if(r.value!==null&&r.value?.componentRef!==x.componentId)add('quantity component mismatch');
  }
 }
 for(const x of c.claims){
  if(!keys(x,['source','observationId','componentId','dimension','basis','stance','quantity'])||!validSourceSelector(x.source)||!validId(x.observationId)||!components.has(x.componentId)||!['demand','accessibility','context'].includes(x.dimension)||!['direct_requirement','procurement_condition','market_context'].includes(x.basis)||!['supports','contradicts','context'].includes(x.stance)||x.quantity!==null&&!validateQuantity(x.quantity).ok)add('claim assignment');
  if(x.quantity!==null&&x.quantity?.componentRef!==x.componentId)add('quantity component mismatch');selectors.push(x.source);
 }
 for(const a of c.aliases){if(!keys(a,['fromEntityId','toEntityId','evidence'])||!validId(a.fromEntityId)||!validId(a.toEntityId)||a.fromEntityId===a.toEntityId||!validClaimSelector(a.evidence))add('alias');else selectors.push(a.evidence.source);}
 if(errors.length===0&&unique(selectors).length>5)add('source limit');
 return {ok:errors.length===0,errors};
}
export function assertContext(c){if(!validateContext(c).ok)fail('CONTEXT_CONTRACT');return c;}
