import {validateCase} from '../../../shared/workspace-contract/v1/index.mjs';
import {assertContract,HASH,validDate,clone,key,sorted,unique,hashValue,fail} from './common.mjs';
import {assertContext} from './context.mjs';
import {normalizeSources,originalEvidence} from './source-adapters.mjs';
import {adaptCapability} from './capability-adapter.mjs';
import {RULEBOOK,RULEBOOK_HASH} from './case-rulebook.mjs';
import {sha256} from '../connected/linker.mjs';

export async function buildCaseGraph(input){
 const {caseSnapshot,sources,context,permissionFingerprint,createdAt}=input;
 assertContract(validateCase,caseSnapshot?.record,'CASE');
 if(!HASH.test(caseSnapshot.contentHash)||!HASH.test(permissionFingerprint)||!validDate(createdAt)||!createdAt.includes('T'))fail('ASSESSMENT_PINS');
 assertContext(context);
 // External units are plain excerpts; internal hashes also include original
 // source metadata and are checked against CI unit pins and by the archive
 // resolver. Never substitute a text digest for that archival fingerprint.
 for(const source of sources||[])if(source.domain==='external')for(const u of source.units||[])if(await sha256(u.text)!==u.contentHash)fail('EXTERNAL_UNIT_BYTES');
 const normalized=normalizeSources(sources);
 const canonicalContext={components:sorted(context.components.map(c=>({...clone(c),requirements:sorted(c.requirements)}))),claims:sorted(context.claims),aliases:sorted(context.aliases)};
 const capability=adaptCapability(input.capability,normalized,createdAt),claims=[];
 for(const assignment of canonicalContext.claims){
  const observation=normalized.resolve(assignment);const identity={...assignment,source:observation.source};
  claims.push({...clone(assignment),...observation,componentId:assignment.componentId,dimension:assignment.dimension,basis:assignment.basis,stance:assignment.stance,quantity:clone(assignment.quantity),claimId:'wcl_'+(await hashValue(identity)).slice(0,40)});
 }
 const aliases=canonicalContext.aliases.map(a=>({...clone(a),observation:normalized.resolve(a.evidence)}));
 const components=canonicalContext.components.map(c=>({...clone(c),roleObservation:c.roleEvidence===null?null:normalized.resolve(c.roleEvidence),requirements:c.requirements.map(r=>({...clone(r),observation:r.evidence===null?null:normalized.resolve(r.evidence)}))}));
 const profileHash=capability?await hashValue(capability.profile):null,manifestHash=capability?await hashValue(capability.manifest):null;
 const caseRef={domain:'workspace',recordId:caseSnapshot.record.caseId,revision:caseSnapshot.record.revision,contentHash:caseSnapshot.contentHash};
 const capabilityRef=capability?{domain:'workspace',recordId:capability.profile.profileId,revision:capability.profile.revision,contentHash:input.capability.contentHash??profileHash}:null;
 const pins={caseRef,sourceRefs:normalized.sourceRefs,capabilityRef,capabilityProfileHash:profileHash,capabilityManifestHash:manifestHash,contextHash:await hashValue(canonicalContext),identityHash:await hashValue(canonicalContext.aliases),permissionFingerprint,rulebookVersion:RULEBOOK.version,rulebookHash:RULEBOOK_HASH};
 const entityIds=unique([...components.map(c=>c.entityId),...aliases.flatMap(a=>[a.fromEntityId,a.toEntityId]),...(capability?[capability.profile.entityId]:[])]);
 const nodes=[{id:'case:'+caseRef.recordId,kind:'CaseRevision',ref:caseRef,scope:clone(caseSnapshot.record.scope)},...entityIds.map(entityId=>({id:'entity:'+entityId,kind:'Entity',entityId,scope:clone(caseSnapshot.record.scope)})),...normalized.sources.map(s=>({id:'source:'+s.sourceRef.recordId,kind:'SourceRevision',ref:s.sourceRef,scope:s.scope,units:s.units,originGroupId:s.originGroupId,provenance:s.provenance})),...unique(normalized.sources.map(s=>s.originGroupId).filter(Boolean)).map(originGroupId=>({id:'origin:'+originGroupId,kind:'OriginalOrigin',originGroupId})),...components.map(c=>({id:'component:'+c.componentId,kind:'Component',componentId:c.componentId,name:c.name,entityId:c.entityId,role:c.role,roleEvidence:c.roleObservation,requirements:c.requirements,scope:clone(caseSnapshot.record.scope)})),...components.flatMap(c=>c.requirements.map(r=>({id:'requirement:'+c.componentId+':'+r.requirementId,kind:'Requirement',componentId:c.componentId,requirement:clone(r)}))),...claims.map(c=>({id:c.claimId,kind:'Observation',claim:c})),...(capability?[{id:'capability:'+capability.profile.profileId,kind:'CapabilityProfile',ref:capabilityRef,profileHash,manifestHash,scope:capability.profile.scope,claims:capability.claims}]:[]),...RULEBOOK.rules.map(r=>({id:r.id,kind:'Rule',rulebookVersion:RULEBOOK.version}))];
 const edges=[];const edge=(kind,from,to,evidenceRefs=[])=>edges.push({kind,from,to,caseRef,scope:clone(caseSnapshot.record.scope),evidenceRefs:unique(evidenceRefs)});
 for(const c of components){edge('CASE_HAS_COMPONENT','case:'+caseRef.recordId,'component:'+c.componentId);edge('ENTITY_HAS_CASE_ROLE','entity:'+c.entityId,'component:'+c.componentId,c.roleObservation?.evidence.map(originalEvidence)||[]);for(const r of c.requirements)edge('COMPONENT_REQUIRES_CAPABILITY','component:'+c.componentId,'requirement:'+c.componentId+':'+r.requirementId,r.observation?.evidence.map(originalEvidence)||[]);}
 for(const c of claims){edge('OBSERVATION_FROM_SOURCE',c.claimId,'source:'+c.source.recordId,c.evidence.map(originalEvidence));edge(c.stance==='supports'?'OBSERVATION_SUPPORTS_CASE':c.stance==='contradicts'?'OBSERVATION_CONTRADICTS_CASE':'OBSERVATION_CONTEXT_FOR_CASE',c.claimId,'component:'+c.componentId,c.evidence.map(originalEvidence));}
 for(const r of RULEBOOK.rules)edge('ASSESSMENT_APPLIES_RULE','case:'+caseRef.recordId,r.id);
 for(const s of normalized.sources)if(s.originGroupId)edge('SOURCE_REPUBLISHED_FROM_ORIGIN','source:'+s.sourceRef.recordId,'origin:'+s.originGroupId);
 for(const a of aliases)edge('ENTITY_EXPLICIT_REVIEWED_ALIAS','entity:'+a.fromEntityId,'entity:'+a.toEntityId,a.observation.evidence.map(originalEvidence));
 if(capability)for(const c of capability.claims)for(const e of c.evidenceRefs)edge(c.state==='unsupported'?'CAPABILITY_LIMITED_BY_EVIDENCE':'CAPABILITY_SUPPORTED_BY_EVIDENCE','capability:'+capability.profile.profileId,'source:'+e.recordRef.recordId,[e]);
 const body={schema:'CHUCK_CASE_GRAPH/mi-08/v1',pins,nodes:sorted(nodes),edges:sorted(edges),aliases};
 const graphHash=await hashValue(body);return {graph:{...body,graphId:'wgr_'+graphHash.slice(0,40),graphHash},normalized,components,claims:sorted(claims),capability};
}
