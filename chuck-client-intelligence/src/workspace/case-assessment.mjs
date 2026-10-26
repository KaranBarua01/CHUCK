import {validateAssessment} from '../../../shared/workspace-contract/v1/index.mjs';
import {buildCaseGraph} from './case-graph.mjs';
import {assessRequirement} from './capability-adapter.mjs';
import {originalEvidence} from './source-adapters.mjs';
import {independentOrigins} from './origin-independence.mjs';
import {RULEBOOK,RULEBOOK_HASH} from './case-rulebook.mjs';
import {proposedAction} from './templates.mjs';
import {compareQuantities} from './unit-context.mjs';
import {clone,key,unique,sorted,freeze,assertContract,ID,fail} from './common.mjs';

const unknown=()=>({state:'unknown',evidenceRefs:[]});
function dimension(positive,negative){
 const pos=unique(positive),neg=unique(negative);
 return {state:pos.length&&neg.length?'mixed':neg.length?'contradicted':pos.length?'supported':'unknown',evidenceRefs:unique([...pos,...neg])};
}
function roleIsBuyer(c){return c.role==='buyer'&&c.roleObservation?.direct&&c.roleObservation.polarity!=='negative'&&c.roleObservation.verification!=='disputed';}
const relevantClaims=(c,claims,name)=>claims.filter(x=>x.componentId===c.componentId&&x.dimension===name&&x.basis===(name==='demand'?'direct_requirement':'procurement_condition')&&x.direct&&x.verification!=='disputed');
function quantitiesUnresolved(c,claims,name){
 const relevant=relevantClaims(c,claims,name),pos=relevant.filter(x=>x.stance==='supports'&&x.polarity!=='negative'&&x.quantity!==null),neg=relevant.filter(x=>(x.stance==='contradicts'||x.polarity==='negative')&&x.quantity!==null);
 return pos.some(p=>neg.some(n=>compareQuantities(p.quantity,n.quantity)==='unavailable'));
}
function classifiedDimension(c,claims,dimensionName){
 if(!roleIsBuyer(c))return unknown();
 if(quantitiesUnresolved(c,claims,dimensionName))return unknown();
 const relevant=relevantClaims(c,claims,dimensionName);
 return dimension(relevant.filter(x=>x.stance==='supports'&&x.polarity!=='negative').flatMap(x=>x.evidence.map(originalEvidence)),relevant.filter(x=>x.stance==='contradicts'||x.polarity==='negative'&&x.stance==='supports').flatMap(x=>x.evidence.map(originalEvidence)));
}
function aggregate(dims,{unknownPreventsPositive=false}={}){
 const pos=dims.filter(d=>d.state==='supported'||d.state==='mixed').flatMap(d=>d.evidenceRefs.filter(e=>d.state!=='mixed'||d.positiveKeys?.has(key(e))));
 const neg=dims.filter(d=>d.state==='contradicted'||d.state==='mixed').flatMap(d=>d.evidenceRefs.filter(e=>d.state!=='mixed'||d.negativeKeys?.has(key(e))));
 if(unknownPreventsPositive&&dims.some(d=>d.state==='unknown')&&!neg.length)return unknown();
 return dimension(pos,neg);
}
function stancesFor(d,positive,negative){return {...d,positiveKeys:new Set(d.evidenceRefs.filter(e=>positive.has(key(e))).map(key)),negativeKeys:new Set(d.evidenceRefs.filter(e=>negative.has(key(e))).map(key))};}
function pairSets(components,claims){
 const positive=new Set(),negative=new Set();
 for(const c of components){
  for(const dim of ['demand','accessibility'])for(const x of claims.filter(x=>x.componentId===c.componentId&&x.dimension===dim&&roleIsBuyer(c)&&x.basis===(dim==='demand'?'direct_requirement':'procurement_condition')&&x.direct&&x.verification!=='disputed')){
   const target=x.stance==='contradicts'||x.stance==='supports'&&x.polarity==='negative'?negative:x.stance==='supports'?positive:null;
   if(target)for(const e of x.evidence)target.add(key(originalEvidence(e)));
  }
 }
 return {positive,negative};
}

/** Pure deterministic computation. Trusted storage/auth adapters revalidate its pins. */
export async function buildWorkspaceAssessment(input){
 if(!ID.test(input?.assessmentId)||!Number.isSafeInteger(input?.revision)||input.revision<1)fail('ASSESSMENT_ID');
 const built=await buildCaseGraph(input),{graph,components,claims,capability}=built;
 const {positive,negative}=pairSets(components,claims),blockers=[],unknowns=[];
 const details=components.map(c=>{
  const requirements=c.requirements.map(r=>assessRequirement(r,capability,r.observation));
  for(const r of requirements){
   for(const e of r.evidenceRefs)(r.state==='contradicted'?negative:positive).add(key(e));
   if(r.state==='unknown')unknowns.push(c.componentId+': verify '+r.kind+' '+r.name+'.');
   if(r.mandatory&&r.state!=='supported')blockers.push({componentId:c.componentId,requirementId:r.requirementId,kind:r.kind,name:r.name,state:r.state==='contradicted'?'active':'unresolved',severity:'mandatory',ownerId:input.caseSnapshot.record.ownerId,evidenceRefs:clone(r.evidenceRefs),ruleId:r.state==='contradicted'?'WCR-030_NEGATIVE_CAPABILITY_CONTRADICTS_FIT':'WCR-031_UNKNOWN_HARD_REQUIREMENT_PREVENTS_POSITIVE_FIT'});
  }
  const mandatory=requirements.filter(r=>r.mandatory),hardNegative=mandatory.filter(r=>r.state==='contradicted');
  let fit=unknown();
  if(hardNegative.length)fit=dimension([],hardNegative.flatMap(r=>r.evidenceRefs));
  else if(mandatory.some(r=>r.state==='unknown'))fit=unknown();
  else if(requirements.length){const negatives=requirements.filter(r=>r.state==='contradicted').flatMap(r=>r.evidenceRefs),positives=requirements.filter(r=>r.state==='supported').flatMap(r=>r.evidenceRefs);fit=dimension(positives,negatives);}
  const demand=classifiedDimension(c,claims,'demand'),accessibility=classifiedDimension(c,claims,'accessibility');
  for(const name of ['demand','accessibility'])if(quantitiesUnresolved(c,claims,name))unknowns.push(c.componentId+': reconcile quantity context, unit, qualifier and period before comparing opposing '+name+' observations.');
  if(accessibility.state==='contradicted'||accessibility.state==='mixed')blockers.push({componentId:c.componentId,requirementId:null,kind:'accessibility',name:'Procurement access condition',state:'active',severity:'mandatory',ownerId:input.caseSnapshot.record.ownerId,evidenceRefs:accessibility.evidenceRefs.filter(e=>negative.has(key(e))),ruleId:'WCR-040_ACCESS_REQUIRES_PROCUREMENT_EVIDENCE'});
  if(!roleIsBuyer(c))unknowns.push(c.componentId+': contextual buyer relationship is not established.');
  if(demand.state==='unknown')unknowns.push(c.componentId+': direct demand evidence is unresolved.');
  if(fit.state==='unknown'&&!requirements.length)unknowns.push(c.componentId+': component requirements and capability proof are unresolved.');
  if(accessibility.state==='unknown')unknowns.push(c.componentId+': procurement route and accessibility are unresolved.');
  return {componentId:c.componentId,name:c.name,entityId:c.entityId,role:c.role,dimensions:{demand,fit,accessibility},requirements};
 });
 // V1 forbids one identical span in both evidence arrays. Keep the complete
 // graph, flag the ambiguity and withhold any affected dimension conclusion.
 const conflicts=new Set([...positive].filter(k=>negative.has(k)));
 if(conflicts.size)unknowns.push('The same original span has conflicting reviewed classifications; reconcile them before relying on affected dimensions.');
 const allEvidence=unique([...claims.flatMap(c=>c.evidence.map(originalEvidence)),...details.flatMap(c=>c.requirements.flatMap(r=>r.evidenceRefs))]);
 const evidence={supports:allEvidence.filter(e=>positive.has(key(e))&&!conflicts.has(key(e))),contradicts:allEvidence.filter(e=>negative.has(key(e))&&!conflicts.has(key(e)))};
 for(const c of details)for(const name of ['demand','fit','accessibility'])if(c.dimensions[name].evidenceRefs.some(e=>conflicts.has(key(e))))c.dimensions[name]=unknown();
 const dimensions=Object.fromEntries(['demand','fit','accessibility'].map(name=>[name,aggregate(details.map(c=>stancesFor(c.dimensions[name],positive,negative)),{unknownPreventsPositive:name==='fit'})]));
 if(!components.length)unknowns.push('Case components, source classifications and requirements require human review.');
 const originClaims=claims.filter(c=>c.dimension==='demand'&&c.basis==='direct_requirement'&&components.some(x=>x.componentId===c.componentId&&roleIsBuyer(x))&&c.direct&&c.verification!=='disputed'&&c.stance!=='context');
 const origins=independentOrigins(originClaims);
 if(origins.unknownCount)unknowns.push('Original publication lineage is unresolved for some selected evidence.');
 const blockerSummaries=unique(blockers.map(b=>b.componentId+': '+b.state+' '+b.kind+' '+b.name));
 // At most 100 requirement blockers plus one procurement blocker per component;
 // group into five bounded component summaries without losing graph details.
 const assessmentBlockers=blockerSummaries.length<=100?blockerSummaries:unique(components.map(c=>c.componentId+': '+blockers.filter(b=>b.componentId===c.componentId).map(b=>b.state+' '+b.kind).join('; ')));
 const assessment={schema:'CHUCK_CASE_ASSESSMENT/v1',assessmentId:input.assessmentId,revision:input.revision,scope:clone(input.caseSnapshot.record.scope),caseRefs:[clone(graph.pins.caseRef)],sourceRefs:clone(graph.pins.sourceRefs),capabilityRefs:graph.pins.capabilityRef?[clone(graph.pins.capabilityRef)]:[],engine:{method:'deterministic',version:RULEBOOK.engineVersion},rulebookVersion:RULEBOOK.version,dimensions,evidence,blockers:assessmentBlockers,unknowns:unique(unknowns).slice(0,100),priority:blockers.some(b=>b.state==='active')?'review_first':dimensions.demand.state==='unknown'&&dimensions.fit.state==='unknown'&&dimensions.accessibility.state==='unknown'?'low_information':'review',proposedAction:proposedAction(dimensions,blockers),verificationStatus:'unverified',processingStatus:'review_required',reviewStatus:'pending',createdAt:input.createdAt};
 assertContract(validateAssessment,assessment,'ASSESSMENT_OUTPUT');
 const explanation={schema:'CHUCK_CASE_EXPLANATION/mi-08/v1',graphId:graph.graphId,graphHash:graph.graphHash,pins:clone(graph.pins),rulebookVersion:RULEBOOK.version,rulebookHash:RULEBOOK_HASH,appliedRuleIds:RULEBOOK.rules.map(r=>r.id),components:sorted(details),blockers:sorted(blockers),unknowns:unique(unknowns),origins,aliases:clone(graph.aliases),evidence:{internal:claims.filter(c=>c.source.domain==='internal'),external:claims.filter(c=>c.source.domain==='external')},capability:capability?{profile:clone(capability.profile),manifest:clone(capability.manifest)}:null,narrative:'Demand, technical fit and procurement access are separate evidence-based findings. An authorized human must review the pinned originals and unresolved requirements.',humanReviewRequired:true};
 return freeze({graph,assessment,explanation});
}
