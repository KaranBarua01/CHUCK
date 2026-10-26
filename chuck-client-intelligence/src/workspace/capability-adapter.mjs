import {validateCapability} from '../../../shared/workspace-contract/v1/index.mjs';
import {REQUIREMENT_KINDS} from './context.mjs';
import {assertContract,clone,fail,validDate,HASH,key,equal} from './common.mjs';
import {validateQuantity,compareQuantities} from './unit-context.mjs';
import {originalEvidence} from './source-adapters.mjs';

/** A date-only attestation remains valid through that UTC calendar date. */
export function capabilityExpiry(validUntil){
 if(validUntil===null||!validDate(validUntil))return null;
 return Date.parse(validUntil.length===10?validUntil+'T23:59:59.999Z':validUntil);
}

export function adaptCapability(capability,normalized,createdAt){
 if(capability===null)return null;
 if(!capability||!capability.profile||!capability.manifest)fail('CAPABILITY_MANIFEST');
 const {profile,manifest}=capability;assertContract(validateCapability,profile,'CAPABILITY');
 if(manifest.schema!=='CHUCK_CAPABILITY_MANIFEST/mi-08/v1'||!Array.isArray(manifest.claims)||manifest.claims.length!==profile.claims.length)fail('CAPABILITY_MANIFEST');
 if(capability.contentHash!==undefined&&!HASH.test(capability.contentHash))fail('CAPABILITY_PIN');
 const sourceEvidence=new Set(normalized.sources.flatMap(s=>s.observations.flatMap(o=>o.evidence.map(e=>key(originalEvidence(e))))));
 const seen=new Set();const claims=profile.claims.map((c,i)=>{
  const m=manifest.claims[i];
  if(!m||typeof m.claimId!=='string'||seen.has(m.claimId)||!REQUIREMENT_KINDS.includes(m.kind)||m.name!==c.name||(['process','material','application'].includes(m.kind)?m.kind:'limit')!==c.dimension||m.state!==undefined&&m.state!==c.state||m.value!==null&&!validateQuantity(m.value).ok||m.validUntil!==null&&!validDate(m.validUntil))fail('CAPABILITY_CLAIM_MANIFEST');seen.add(m.claimId);
  if(c.evidenceRefs.some(e=>!sourceEvidence.has(key(e))))fail('CAPABILITY_EVIDENCE_PIN');
  const independent=typeof manifest.submittedBy==='string'&&typeof manifest.reviewedBy==='string'&&manifest.submittedBy!==manifest.reviewedBy&&validDate(manifest.reviewedAt)&&Date.parse(manifest.reviewedAt)<=Date.parse(createdAt)&&m.verifiedBy===manifest.reviewedBy&&validDate(m.verifiedAt)&&Date.parse(m.verifiedAt)<=Date.parse(createdAt);
  const current=m.validUntil===null||capabilityExpiry(m.validUntil)>=Date.parse(createdAt);
  return {...clone(m),state:c.state,verificationStatus:c.verificationStatus,evidenceRefs:clone(c.evidenceRefs),usable:profile.reviewStatus==='approved'&&c.verificationStatus==='verified'&&independent&&current};
 });
 return {profile:clone(profile),manifest:clone(manifest),claims};
}
export function assessRequirement(r,capability,requirementObservation){
 const empty={requirementId:r.requirementId,kind:r.kind,name:r.name,mandatory:r.mandatory,state:'unknown',reason:'Capability proof requires independent human attestation.',evidenceRefs:[],capabilityClaimIds:[]};
 if(!requirementObservation||!requirementObservation.direct||requirementObservation.polarity==='negative'||requirementObservation.verification==='disputed')return {...empty,reason:'Requirement is an unresolved research question, without an undisputed direct source assertion.'};
 const matches=capability?.claims.filter(c=>c.kind===r.kind&&c.name===r.name&&c.usable)||[];
 if(!matches.length)return empty;
 const comparable=c=>r.value===null?c.value===null:compareQuantities(r.value,c.value)==='equal';
 const negative=matches.filter(c=>c.state==='unsupported'&&comparable(c));
 if(negative.length)return {...empty,state:'contradicted',reason:'Independently attested capability explicitly excludes this requirement.',evidenceRefs:negative.flatMap(c=>c.evidenceRefs),capabilityClaimIds:negative.map(c=>c.claimId)};
 const positive=matches.filter(c=>c.state==='supported'&&comparable(c));
 if(positive.length)return {...empty,state:'supported',reason:'Exact typed requirement matches independently attested capability.',evidenceRefs:positive.flatMap(c=>c.evidenceRefs),capabilityClaimIds:positive.map(c=>c.claimId)};
 return {...empty,reason:matches.some(c=>c.state==='conditional')?'Capability is conditional; human verification is required.':'Quantity, unit or context comparison is unavailable; no conversion was applied.'};
}
