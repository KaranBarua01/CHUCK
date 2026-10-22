/**
 * MI-02: versioned workspace envelopes, strict JSON Schema subset and
 * semantic invariants. Pure validation only: never fetches, writes or
 * authenticates a browser request. Existing CI/SI contracts are untouched.
 *
 * JSON Schemas are authoritative for shape, enums and field allowlists;
 * semantics enforce evidence, lifecycle and deny-by-default constraints.
 */
import caseSchema from './case.schema.json' with {type:'json'};
import eventSchema from './event.schema.json' with {type:'json'};
import sourceSchema from './source.schema.json' with {type:'json'};
import capabilitySchema from './capability.schema.json' with {type:'json'};
import assessmentSchema from './assessment.schema.json' with {type:'json'};
import policySchema from './policy.schema.json' with {type:'json'};

export const WORKSPACE_CONTRACT_VERSION='v1';
export const WORKSPACE_SCHEMAS=Object.freeze({
 case:caseSchema,event:eventSchema,source:sourceSchema,
 capability:capabilitySchema,assessment:assessmentSchema,policy:policySchema
});
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const unique=(items)=>new Set(items.map(x=>JSON.stringify(x))).size===items.length;
const keyRef=r=>[r?.domain,r?.recordId,r?.revision,r?.contentHash].join(':');
const evidenceKey=r=>keyRef(r.recordRef)+':'+r.unitId+':'+r.unitVersion+':'+r.evidenceId+':'+r.startOffset+':'+r.endOffset;
const pathErr=(errors,path,message)=>errors.push(path+': '+message);
const validTimestamp=value=>{
 const parsed=Date.parse(value);
 if(!Number.isFinite(parsed))return false;
 const [year,month,day]=value.slice(0,10).split('-').map(Number);
 if(!year||!month||!day)return false;
 const check=new Date(Date.UTC(year,month-1,day));
 return check.toISOString().slice(0,10)===value.slice(0,10);
};

function check(spec,value,path,errors,schema,depth=0){
 if(errors.length>=100)return;
 if(depth>40){pathErr(errors,path,'schema nesting limit');return;}
 if(spec.$ref){
  if(!spec.$ref.startsWith('#/$defs/')){
   pathErr(errors,path,'unsupported schema reference');return;
  }
  const target=schema.$defs[spec.$ref.slice('#/$defs/'.length)];
  if(!target){pathErr(errors,path,'unknown schema reference');return;}
  check(target,value,path,errors,schema,depth+1);return;
 }
 if(spec.oneOf){
  const hits=spec.oneOf.filter(candidate=>{
   const failures=[];check(candidate,value,path,failures,schema,depth+1);
   return failures.length===0;
  }).length;
  if(hits!==1)pathErr(errors,path,'invalid union or scope');
  return;
 }
 if(own(spec,'const')&&!equal(spec.const,value))pathErr(errors,path,'invalid constant');
 if(spec.enum&&!spec.enum.includes(value))pathErr(errors,path,'unsupported enum');
 if(spec.type){
  const ok=spec.type==='object'?object(value):spec.type==='array'?Array.isArray(value):
   spec.type==='null'?value===null:spec.type==='integer'?Number.isSafeInteger(value):
   spec.type==='number'?typeof value==='number'&&Number.isFinite(value):typeof value===spec.type;
  if(!ok){pathErr(errors,path,'invalid type');return;}
 }
 if(typeof value==='string'){
  if(spec.minLength!==undefined&&value.length<spec.minLength)pathErr(errors,path,'too short');
  if(spec.maxLength!==undefined&&value.length>spec.maxLength)pathErr(errors,path,'too long');
  if(spec.pattern&&!new RegExp(spec.pattern).test(value))pathErr(errors,path,'invalid format');
  if(/\.(?:occurredAt|recordedAt|updatedAt|createdAt|publishedAt|collectedAt)$/.test(path)&&
    !validTimestamp(value))pathErr(errors,path,'invalid date-time');
 }
 if(typeof value==='number'){
  if(spec.minimum!==undefined&&value<spec.minimum)pathErr(errors,path,'below minimum');
  if(spec.maximum!==undefined&&value>spec.maximum)pathErr(errors,path,'above maximum');
 }
 if(Array.isArray(value)){
  if(spec.minItems!==undefined&&value.length<spec.minItems)pathErr(errors,path,'too few items');
  if(spec.maxItems!==undefined&&value.length>spec.maxItems)pathErr(errors,path,'too many items');
  if(spec.uniqueItems&&!unique(value))pathErr(errors,path,'duplicate array members');
  if(spec.items)value.forEach((v,i)=>check(spec.items,v,path+'['+i+']',errors,schema,depth+1));
 }
 if(object(value)){
  for(const key of spec.required||[])if(!own(value,key))pathErr(errors,path+'.'+key,'required');
  for(const [key,entry] of Object.entries(value)){
   if(own(spec.properties||{},key))check(spec.properties[key],entry,path+'.'+key,errors,schema,depth+1);
   else if(spec.additionalProperties===false)pathErr(errors,path+'.'+key,'unknown field');
  }
 }
}
function validate(schema,value,semantics){
 const errors=[];
 check(schema,value,'$',errors,schema);
 if(errors.length===0)semantics?.(value,errors);
 return {ok:errors.length===0,errors};
}
function inspectEvidence(evidenceRefs,errors,where){
 const seen=new Set();
 evidenceRefs.forEach((e,i)=>{
  const p=where+'['+i+']';
  if(e.startOffset>=e.endOffset)pathErr(errors,p,'invalid evidence span');
  if(!['internal','external'].includes(e.recordRef.domain))
   pathErr(errors,p,'evidence source must be internal or external');
  const key=evidenceKey(e);
  if(seen.has(key))pathErr(errors,p,'duplicate evidence span');
  seen.add(key);
 });
}
function inspectDimension(dimension,errors,where){
 inspectEvidence(dimension.evidenceRefs,errors,where+'.evidenceRefs');
 if(dimension.state!=='unknown'&&dimension.evidenceRefs.length===0)
  pathErr(errors,where,'requires evidence');
 if(dimension.state==='mixed'&&dimension.evidenceRefs.length<2)
  pathErr(errors,where,'mixed requires competing evidence');
}
function validateCaseSemantics(c,errors){
 const roles=new Set();
 c.companyRoles.forEach((r,i)=>{
  const id=r.entityId+':'+r.role;
  if(roles.has(id))pathErr(errors,'companyRoles['+i+']','duplicate contextual company role');
  roles.add(id);
 });
 const evidence=c.evidenceRefs.map(x=>x.evidence);
 inspectEvidence(evidence,errors,'evidenceRefs');
 if(new Set(c.observationRefs.map(x=>keyRef(x.recordRef))).size!==c.observationRefs.length)
  pathErr(errors,'observationRefs','duplicate observation in case');
 const caseEvidence=new Map(c.evidenceRefs.map(x=>[evidenceKey(x.evidence),x.stance]));
 for(const [name,dimension] of [['demand',c.demand],['fit',c.fit],['accessibility',c.accessibility]]){
  inspectDimension(dimension,errors,name);
  const stances=dimension.evidenceRefs.map(e=>{
   const k=evidenceKey(e);
   if(!caseEvidence.has(k))pathErr(errors,name,'dimension evidence not linked to case');
   return caseEvidence.get(k);
  });
  if(dimension.state==='supported'&&stances.some(s=>s!=='supports'))
   pathErr(errors,name,'positive dimension requires supporting evidence');
  if(dimension.state==='contradicted'&&stances.some(s=>s!=='contradicts'))
   pathErr(errors,name,'negative dimension requires contradictory evidence');
  if(dimension.state==='mixed'&&(!stances.includes('supports')||!stances.includes('contradicts')))
   pathErr(errors,name,'mixed dimension requires both stances');
 }
 c.blockers.forEach((b,i)=>inspectEvidence(b.evidenceRefs,errors,'blockers['+i+'].evidenceRefs'));
 const history=c.history.map(x=>x.revision);
 if(history[0]!==1||history.at(-1)!==c.revision||
   history.some((v,i)=>i>0&&v!==history[i-1]+1)||
   history.some(v=>v>c.revision))
  pathErr(errors,'history','history revision sequence must exactly track current revision');
 if(new Set(c.eventRefs.map(keyRef)).size!==c.eventRefs.length)
  pathErr(errors,'eventRefs','duplicate linked event');
}
export function validateCase(value){return validate(caseSchema,value,validateCaseSemantics);}

const EVENT_CODES=Object.freeze({
 decision:new Set(['advance','disqualify','defer','close','reopen']),
 action:new Set(['contacted','research_requested','followup_scheduled','quotation_sent']),
 outcome:new Set(['reply_received','no_response','requirements_confirmed','qualified','order_placed','lost'])
});
function validateEventSemantics(e,errors){
 if(!EVENT_CODES[e.category].has(e.code))
  pathErr(errors,'category/code','incompatible category/code');
 if(e.caseRef.domain!=='workspace')pathErr(errors,'caseRef','case must be a workspace reference');
 if(e.assessmentRefs.some(r=>r.domain!=='workspace'))
  pathErr(errors,'assessmentRefs','assessment must be a workspace reference');
 inspectEvidence(e.evidenceRefs,errors,'evidenceRefs');
 const sourceManifest=new Map(e.sourceRefs.map(r=>[r.recordId,r]));
 if(e.sourceRefs.some(r=>r.domain==='workspace')||sourceManifest.size!==e.sourceRefs.length)
  pathErr(errors,'sourceRefs','source references must be original and unique');
 e.evidenceRefs.forEach((ev,i)=>{
  if(!equal(sourceManifest.get(ev.recordRef.recordId),ev.recordRef))
   pathErr(errors,'evidenceRefs['+i+']','not pinned to event source revision/hash');
 });
 if(e.verificationStatus==='verified'&&e.evidenceRefs.length===0)
  pathErr(errors,'verificationStatus','verified event requires evidence');
 if(new Date(e.occurredAt).getTime()>new Date(e.recordedAt).getTime())
  pathErr(errors,'recordedAt','cannot precede occurredAt');
}
export function validateEvent(value){return validate(eventSchema,value,validateEventSemantics);}

function validateSourceSemantics(s,errors){
 if(s.contentRef.domain!=='external'||s.contentRef.recordId!==s.sourceId||
    s.contentRef.revision!==s.revision||s.contentRef.contentHash!==s.sourceHash)
  pathErr(errors,'contentRef','source revision/hash must match original content');
 const obsIds=new Set();
 for(const [i,o] of s.observations.entries()){
  if(obsIds.has(o.observationId))pathErr(errors,'observations['+i+']','duplicate observation ID');
  obsIds.add(o.observationId);
  inspectEvidence(o.evidenceRefs,errors,'observations['+i+'].evidenceRefs');
  if(o.evidenceRefs.some(e=>e.recordRef.domain!=='external'||e.recordRef.recordId!==s.sourceId||
     e.recordRef.revision!==s.revision||e.recordRef.contentHash!==s.sourceHash))
   pathErr(errors,'observations['+i+']','source revision/hash does not match observation evidence');
  if(o.caseRefs.some(r=>r.domain!=='workspace'))
   pathErr(errors,'observations['+i+'].caseRefs','case must be a workspace reference');
  if(new Set(o.caseRefs.map(keyRef)).size!==o.caseRefs.length)
   pathErr(errors,'observations['+i+'].caseRefs','duplicate case reference');
 }
 if(s.publishedAt&&new Date(s.publishedAt).getTime()>new Date(s.collectedAt).getTime())
  pathErr(errors,'publishedAt','published date later than collection');
}
export function validateExternalSource(value){return validate(sourceSchema,value,validateSourceSemantics);}

function validateCapabilitySemantics(p,errors){
 const names=new Set();
 p.claims.forEach((c,i)=>{
  const k=c.dimension+':'+c.name.toLowerCase();
  if(names.has(k))pathErr(errors,'claims['+i+']','duplicate capability claim');
  names.add(k);
  inspectEvidence(c.evidenceRefs,errors,'claims['+i+'].evidenceRefs');
  if(c.state!=='unknown'&&c.evidenceRefs.length===0)
   pathErr(errors,'claims['+i+']',c.state+' claim requires evidence');
  if(c.verificationStatus==='verified'&&c.evidenceRefs.length===0)
   pathErr(errors,'claims['+i+']','verified capability requires evidence');
 });
}
export function validateCapability(value){return validate(capabilitySchema,value,validateCapabilitySemantics);}

function validateAssessmentSemantics(a,errors){
 for(const key of ['caseRefs','sourceRefs','capabilityRefs']){
  if(new Set(a[key].map(keyRef)).size!==a[key].length)
   pathErr(errors,key,'duplicate reference');
 }
 if(a.caseRefs.some(r=>r.domain!=='workspace')||a.capabilityRefs.some(r=>r.domain!=='workspace'))
  pathErr(errors,'recordRefs','workspace case/capability reference required');
 if(a.sourceRefs.some(r=>r.domain==='workspace'))
  pathErr(errors,'sourceRefs','original sources must be internal or external');
 const sources=new Map(a.sourceRefs.map(r=>[r.recordId,r]));
 if(sources.size!==a.sourceRefs.length)pathErr(errors,'sourceRefs','source ID duplicated at different revision');
 const spans=[...a.evidence.supports,...a.evidence.contradicts];
 inspectEvidence(spans,errors,'evidence');
 for(const [i,e] of spans.entries()){
  const source=sources.get(e.recordRef.recordId);
  if(!source||!equal(source,e.recordRef))
   pathErr(errors,'evidence['+i+']','not pinned to source revision/hash');
 }
 const positives=new Set(a.evidence.supports.map(evidenceKey));
 const negatives=new Set(a.evidence.contradicts.map(evidenceKey));
 for(const name of ['demand','fit','accessibility']){
  const dimension=a.dimensions[name];
  inspectDimension(dimension,errors,'dimensions.'+name);
  const labels=dimension.evidenceRefs.map(e=>{
   const k=evidenceKey(e);
   if(!positives.has(k)&&!negatives.has(k))
    pathErr(errors,'dimensions.'+name,'dimension evidence not in assessment');
   if(positives.has(k))return 'supports';
   if(negatives.has(k))return 'contradicts';
   return 'unknown';
  });
  if(dimension.state==='supported'&&labels.some(x=>x!=='supports'))
   pathErr(errors,'dimensions.'+name,'positive dimension requires supporting evidence');
  if(dimension.state==='contradicted'&&labels.some(x=>x!=='contradicts'))
   pathErr(errors,'dimensions.'+name,'negative dimension requires contradictory evidence');
  if(dimension.state==='mixed'&&(!labels.includes('supports')||!labels.includes('contradicts')))
   pathErr(errors,'dimensions.'+name,'mixed dimension requires both stances');
  if(dimension.state==='mixed'&&(a.evidence.supports.length===0||a.evidence.contradicts.length===0))
   pathErr(errors,'dimensions.'+name,'mixed requires both supporting and contradictory evidence');
 }
}
export function validateAssessment(value){return validate(assessmentSchema,value,validateAssessmentSemantics);}

const PERMISSIONS=Object.freeze({
 viewer:new Set(['case.read','evidence.read','assessment.read']),
 contributor:new Set(['case.read','evidence.read','assessment.read','case.write','event.record']),
 reviewer:new Set(['case.read','evidence.read','assessment.read','review.record']),
 operator:new Set(['case.read','evidence.read','assessment.read','pilot.run'])
});
function validatePolicySemantics(policy,errors){
 for(const role of Object.keys(PERMISSIONS)){
  for(const operation of policy.rolePermissions[role])
   if(!PERMISSIONS[role].has(operation))
    pathErr(errors,'rolePermissions.'+role,'role cannot grant operation '+operation);
 }
 for(const [i,grant] of policy.grants.entries()){
  if(!unique(grant.scopes))pathErr(errors,'grants['+i+']','duplicate scope');
 }
}
export function validatePolicy(value){return validate(policySchema,value,validatePolicySemantics);}

/**
 * A NON-AUTHENTICATING pure policy check for a trusted server adapter.
 * The server (MI-03) MUST verify JWT subject, scopes, roles and expiry
 * before constructing the actor and resolving dependencyScopes from its
 * authoritative store. NEVER invoke this using browser supplied actor.
 */
export function authorizeWorkspaceRead(policy,verifiedActor,{recordScope,dependencyScopes=[]}={}){
 const policyResult=validatePolicy(policy);
 if(!policyResult.ok)return policyResult;
 const errors=[];
 const actor=verifiedActor;
 if(!object(actor)||actor.verifiedByServer!==true||typeof actor.subjectId!=='string'){
  pathErr(errors,'actor','server-verified actor is required');
  return {ok:false,errors};
 }
 if(actor.policyVersion!==policy.policyVersion){
  pathErr(errors,'actor','policy version mismatch');return {ok:false,errors};
 }
 if(!Array.isArray(actor.roles)||!Array.isArray(actor.permittedScopes)||
   actor.roles.length===0){
  pathErr(errors,'actor','invalid server-verified grants');return {ok:false,errors};
 }
 const grants=policy.grants.filter(g=>g.subjectId===actor.subjectId);
 if(!grants.length||actor.roles.some(role=>!grants.some(g=>g.roles.includes(role)))){
  pathErr(errors,'actor','missing matching principal role grant');
  return {ok:false,errors};
 }
 const maySee=(scope,operation)=>
  actor.permittedScopes.some(s=>equal(s,scope))&&
  actor.roles.some(role=>policy.rolePermissions[role]?.includes(operation)&&
    grants.some(g=>g.roles.includes(role)&&g.scopes.some(s=>equal(s,scope))));
 if(!maySee(recordScope,'case.read'))pathErr(errors,'recordScope','case scope not explicitly permitted');
 if(!Array.isArray(dependencyScopes))pathErr(errors,'dependencyScopes','invalid dependency scope list');
 else dependencyScopes.forEach((scope,i)=>{
  if(!maySee(scope,'evidence.read'))
   pathErr(errors,'dependency['+i+']','dependency scope not explicitly permitted');
 });
 return {ok:errors.length===0,errors};
}

/**
 * Adapts the already-versioned CI-402 source support without changing IDs,
 * source version, content hash, unit version or original text offsets.
 * No transformation turns a statement into an opportunity or approval.
 */
export function adaptConnectedEvidence(support){
 if(!Array.isArray(support))throw Error('WORKSPACE_SUPPORT_NOT_ARRAY');
 const spans=[];
 for(const p of support){
  if(!object(p)||!Array.isArray(p.evidence))throw Error('WORKSPACE_SUPPORT_INVALID');
  for(const e of p.evidence){
   const span={
    recordRef:{domain:'internal',recordId:p.record_id,
      revision:p.source_version,contentHash:p.source_hash},
    unitId:e.unit_id,unitVersion:e.unit_version,evidenceId:e.evidence_id,
    startOffset:e.start_offset,endOffset:e.end_offset,
    origin:{refKind:p.ref_kind,refId:p.ref_id}
   };
   const errors=[];
   check(caseSchema.$defs.evidenceRef,span,'$evidence',errors,caseSchema);
   if(errors.length||span.startOffset>=span.endOffset)
    throw Error('WORKSPACE_SUPPORT_INVALID: '+errors.join('; '));
   spans.push(span);
  }
 }
 return spans;
}
