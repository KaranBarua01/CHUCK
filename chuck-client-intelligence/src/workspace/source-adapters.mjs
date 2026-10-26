import {validateExternalSource} from '../../../shared/workspace-contract/v1/index.mjs';
import {validateIntelligence} from '../../../shared/intelligence-contract/v1/index.mjs';
import {assertContract,clone,equal,fail,HASH,validScope,key,unique} from './common.mjs';

export const sourceRef=s=>s.domain==='external'?{domain:'external',recordId:s.record.sourceId,revision:s.record.revision,contentHash:s.record.sourceHash}:{domain:'internal',recordId:s.record.source.record_id,revision:s.record.source.source_version,contentHash:s.record.source.source_hash};
export const selectorKey=s=>key({domain:s.domain,recordId:s.recordId,revision:s.revision,contentHash:s.contentHash,scope:s.scope});
function checkEvidence(ref,s,units){
 if(!equal(ref.recordRef,sourceRef(s)))fail('SOURCE_PIN_MISMATCH');
 const unit=units.get(ref.unitId);
 if(!unit||ref.unitVersion!==unit.unitVersion||ref.startOffset<0||ref.startOffset>=ref.endOffset||ref.endOffset>unit.text.length)fail('EVIDENCE_SPAN');
 return {...clone(ref),quote:unit.text.slice(ref.startOffset,ref.endOffset)};
}
export function adaptExternalSource(s){
 assertContract(validateExternalSource,s.record,'EXTERNAL_SOURCE');
 if(!equal(s.scope,s.record.scope)||s.record.reviewStatus!=='approved'||s.record.rights.reuseStatus!=='permitted')fail('SOURCE_NOT_REUSABLE');
 const units=checkUnits(s);return s.record.observations.map(o=>({
  observationId:o.observationId,source:sourceRef(s),scope:clone(s.scope),proposition:o.claim,
  assertionKind:o.assertionKind,modality:o.modality,polarity:o.polarity,verification:o.verificationStatus,
  direct:o.assertionKind==='reported'&&o.modality==='confirmed',
  evidence:o.evidenceRefs.map(e=>checkEvidence(e,s,units)),originGroupId:s.originGroupId??null
 }));
}
function checkUnits(s){
 if(!Array.isArray(s.units)||s.units.length>1000)fail('SOURCE_UNITS');const units=new Map();
 for(const u of s.units){if(!u||typeof u.unitId!=='string'||typeof u.text!=='string'||u.text.length>1000000||!Number.isSafeInteger(u.unitVersion)||u.unitVersion<1||!HASH.test(u.contentHash)||units.has(u.unitId))fail('SOURCE_UNITS');units.set(u.unitId,u);}
 return units;
}
export function adaptInternalSource(s){
 assertContract(validateIntelligence,s.record,'INTERNAL_SOURCE');
 if(s.scope.visibility!=='client_private'||s.scope.clientId!==s.record.scope.client_id||s.record.scope.visibility!=='client_private')fail('INTERNAL_SCOPE');
 const units=checkUnits(s);for(const pin of s.record.source.units){const u=units.get(pin.unit_id);if(!u||u.unitVersion!==pin.version||u.contentHash!==pin.content_hash||u.text.length!==pin.text_length)fail('INTERNAL_UNIT_PIN');}
 const evidence=new Map(s.record.evidence.map(e=>[e.id,{recordRef:sourceRef(s),unitId:e.unit_id,unitVersion:e.unit_version,evidenceId:e.id,startOffset:e.start_offset,endOffset:e.end_offset,lineNumber:e.line_number}]));
 return s.record.observations.map(o=>({
  observationId:o.id,source:sourceRef(s),scope:clone(s.scope),proposition:{predicate:o.predicate,value:clone(o.value)},
  assertionKind:o.assertion_kind,modality:o.modality,polarity:o.polarity,verification:o.verification,
  direct:o.assertion_kind==='source_reported'&&['explicit','approximate'].includes(o.modality)&&o.lifecycle==='current',
  evidence:o.evidence_ids.map(id=>{const e=evidence.get(id);if(!e)fail('INTERNAL_EVIDENCE');const {lineNumber,...ref}=e;return {...checkEvidence(ref,s,units),lineNumber};}),originGroupId:s.originGroupId??null
 }));
}
export function normalizeSources(sources){
 if(!Array.isArray(sources)||sources.length>5)fail('SOURCE_LIMIT');const map=new Map(),refs=[];
 for(const s of sources){
  if(!s||!['internal','external'].includes(s.domain)||!validScope(s.scope)||s.availability!=='current'||s.reviewStatus!=='approved'||s.originGroupId!==null&&s.originGroupId!==undefined&&(typeof s.originGroupId!=='string'||s.originGroupId.length>180))fail('SOURCE_UNAVAILABLE');
  const ref=sourceRef(s),sk=selectorKey({...ref,scope:s.scope});if(map.has(sk)||refs.some(x=>x.recordId===ref.recordId))fail('DUPLICATE_SOURCE');
  const observations=s.domain==='external'?adaptExternalSource(s):adaptInternalSource(s);
  map.set(sk,{sourceRef:ref,scope:clone(s.scope),observations,units:s.units.map(u=>({unitId:u.unitId,unitVersion:u.unitVersion,contentHash:u.contentHash})),originGroupId:s.originGroupId??null,provenance:s.domain==='external'?{publishedAt:s.record.publishedAt,collectedAt:s.record.collectedAt,lineage:clone(s.record.lineage),rights:clone(s.record.rights)}:{system:s.record.source.system,locator:clone(s.record.source.locator)}});refs.push(ref);
 }
 return {sources:[...map.values()].sort((a,b)=>key(a.sourceRef)<key(b.sourceRef)?-1:1),sourceRefs:unique(refs),resolve(selector){
  const src=map.get(selectorKey(selector.source)),o=src?.observations.find(x=>x.observationId===selector.observationId);if(!o||!o.evidence.length)fail('UNRESOLVED_OBSERVATION');return clone(o);
 }};
}
export function originalEvidence(e){const {quote,lineNumber,...original}=e;return original;}
