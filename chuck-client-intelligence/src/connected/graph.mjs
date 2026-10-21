/**
 * CI-402: evidence-linked, no-AI cross-meeting knowledge graph.
 * Stateless pure processing; Storage, authorization and job orchestration
 * remain Data Engine responsibilities in CI-403.
 */
import {resolveMeetingIdentities} from './identity.mjs';
import {DEFAULT_IDENTITY_REGISTRY} from './registry.mjs';
import {validateConnectedIdentities} from '../../../shared/connected-contract/v1/index.mjs';
import {assertConnectedGraph} from '../../../shared/connected-contract/v1/graph-validator.mjs';
import {GRAPH_VERSION,sha256,linkDocument,sourceSupport,sortById} from './linker.mjs';
import {addDocumentRelationships} from './relationships.mjs';
import {detectPotentialConflicts} from './conflicts.mjs';
const fail=x=>{throw new Error('CONNECTED_GRAPH_'+x);};
const clone=value=>JSON.parse(JSON.stringify(value));
export async function buildConnectedGraph(documents,options={}){
 const clientId=options.clientId??'bremer',registry=options.registry??DEFAULT_IDENTITY_REGISTRY;
 const identity=await resolveMeetingIdentities(documents,{registry,clientId});
 const check=validateConnectedIdentities(identity);
 if(!check.ok)fail('INVALID_IDENTITY_CONTRACT');
 if(options.identities!==undefined){
  if(!validateConnectedIdentities(options.identities).ok||
   JSON.stringify(options.identities)!==JSON.stringify(identity))
   fail('STALE_OR_MISMATCHED_IDENTITIES');
 }
 const orderedDocs=[...documents].sort((a,b)=>a.source.record_id.localeCompare(b.source.record_id));
 if(orderedDocs.some(d=>d.scope.policy_version!==identity.scope.policy_version))
  fail('MIXED_SOURCE_POLICIES');
 const nodes=[...identity.entities].map(e=>({
  id:e.id,kind:'entity',label:e.name,record_id:null,
  entity_kind:e.kind,resolution:e.resolution,canonical_key:e.canonical_key
 }));
 const claims=[],edgeMap=new Map(),caseProfiles=new Map();
 let omitted=0;
 for(const doc of orderedDocs){
  const ctx=await linkDocument(doc,identity);
  nodes.push({id:ctx.meeting,kind:'meeting',label:doc.context.title,
   record_id:doc.source.record_id});
  for(const c of doc.business_cases){
   const caseId=ctx.ref('business_case',c.id);
   nodes.push({id:caseId,kind:'business_case',label:c.title,
    record_id:doc.source.record_id});
   caseProfiles.set(caseId,{
    buyer:c.buyer_entity_id?ctx.ref('entity',c.buyer_entity_id):null,
    supplier:c.supplier_entity_id?ctx.ref('entity',c.supplier_entity_id):null,
    products:c.product_entity_ids.map(id=>ctx.ref('entity',id)).sort()
   });
  }
  for(const a of doc.actions)
   nodes.push({id:ctx.ref('action',a.id),kind:'action',label:a.description,
    record_id:doc.source.record_id});
  for(const s of doc.signals)
   nodes.push({id:ctx.ref('signal',s.id),kind:'signal',label:s.label,
    record_id:doc.source.record_id});
  for(const o of doc.observations){
   const support=sourceSupport(doc,'observation',o.id,o.evidence_ids);
   if(!support)continue; // Unproven claim must not enter the queryable graph.
   const case_ids=doc.business_cases.filter(c=>c.observation_ids.includes(o.id))
    .map(c=>ctx.ref('business_case',c.id)).sort();
   claims.push({
    id:ctx.ref('observation',o.id),subject_id:ctx.ref(o.subject.kind,o.subject.id),
    case_ids,predicate:o.predicate,value:clone(o.value),attributes:clone(o.attributes),
    assertion_kind:o.assertion_kind,modality:o.modality,polarity:o.polarity,
    verification:o.verification,lifecycle:o.lifecycle,review_status:o.review_status,
    ...(o.temporal?{temporal:clone(o.temporal)}:{}),support:[support]
   });
  }
  omitted+=await addDocumentRelationships(ctx,edgeMap);
 }
 const edges=sortById([...edgeMap.values()]);
 sortById(nodes);sortById(claims);
 const reviews=await detectPotentialConflicts(claims,caseProfiles,clientId);
 const unclassified=identity.processing.coverage.unclassified_segments;
 const graph={
  schema:'CHUCK_CONNECTED_GRAPH/v1',contract_version:GRAPH_VERSION,
  scope:clone(identity.scope),
  identity:{
   schema:identity.schema,contract_version:identity.contract_version,
   registry_version:identity.registry.version,registry_hash:identity.registry.content_hash,
   snapshot_hash:await sha256(JSON.stringify(identity))
  },
  sources:clone(identity.sources),nodes,claims,edges,reviews,
  identity_reviews:clone(identity.reviews),
  processing:{
   method:'deterministic',ruleset_version:GRAPH_VERSION,
   status:reviews.length||identity.reviews.length||unclassified||omitted?'review_required':'validated',
   coverage:{
    source_documents:orderedDocs.length,
    entity_nodes:identity.entities.length,
    business_cases:nodes.filter(n=>n.kind==='business_case').length,
    action_nodes:nodes.filter(n=>n.kind==='action').length,
    claims:claims.length,edges:edges.length,
    review_candidates:reviews.length,
    identity_review_candidates:identity.reviews.length,
    unclassified_segments:unclassified,
    omitted_unproven_claims:omitted
   }
  }
 };
 assertConnectedGraph(graph);
 return graph;
}
