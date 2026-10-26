import {freeze} from './common.mjs';

/** Registered engineering draft. Persistent use still needs the owner's exact hash approval. */
export const RULEBOOK=freeze({schema:'CHUCK_CASE_RULEBOOK/mi-08/v1',version:'workspace-case-rules/v1',engineVersion:'mi-08.1.0',rules:[
 {id:'WCR-001_SOURCE_CURRENT_AND_AUTHORIZED',meaning:'Only exact server-resolved current approved source revisions and permitted spans are inputs; authorization is separately enforced on each server operation.'},
 {id:'WCR-010_ORIGIN_GROUP_INDEPENDENCE',meaning:'Mirrors share one original origin. Unknown origins add no independent corroboration. Opposing claims remain visible.'},
 {id:'WCR-020_DEMAND_SUPPORT_REQUIRES_DIRECT_EVIDENCE',meaning:'Demand requires reviewed direct-requirement classification, an evidence-backed contextual buyer role, and a direct original observation. Market context and reference roles do not prove demand.'},
 {id:'WCR-030_NEGATIVE_CAPABILITY_CONTRADICTS_FIT',meaning:'An exact requirement matching independently attested unsupported capability contradicts component fit. Components retain separate conclusions.'},
 {id:'WCR-031_UNKNOWN_HARD_REQUIREMENT_PREVENTS_POSITIVE_FIT',meaning:'Every mandatory requirement must have direct source proof and independently attested, current exact capability support; unknown or conditional proof cannot clear a hard requirement.'},
 {id:'WCR-040_ACCESS_REQUIRES_PROCUREMENT_EVIDENCE',meaning:'Accessibility requires evidence-backed buyer role and direct reviewed procurement-condition evidence. Size, location and market context do not establish access.'},
 {id:'WCR-050_BLOCKER_CANNOT_BE_OVERRIDDEN_BY_SCORE',meaning:'Known mandatory negatives and explicit procurement contradictions stay active; unknown hard requirements stay unresolved. No weighted score exists.'},
 {id:'WCR-060_HUMAN_REVIEW_ALWAYS_REQUIRED',meaning:'Assessments remain unverified and pending human review; fixed next actions never execute outreach or verify business outcomes.'},
 {id:'WCR-070_SOURCE_REVISION_INVALIDATES_CURRENT_RESULT',meaning:'Case, source, capability, context, identity, permission and rulebook pins identify the reviewed computation; the server must revalidate all dependencies before publication and every current/history read.'},
 {id:'WCR-080_TYPED_CONTEXT_ONLY',meaning:'Typed exact values compare only with equal units, periods, geography, application and component. Approximate/ranged/unknown values remain qualified; no locale parsing or conversions.'}
]});
export const RULEBOOK_HASH='aecf2b8b3a3f1c1442cda8d1a842d8e32a6bc300335d439ed01699806f3626db';
