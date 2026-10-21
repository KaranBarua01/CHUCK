
import {validateIntelligence} from '../../../shared/intelligence-contract/v1/index.mjs';
import {DEFAULT_IDENTITY_REGISTRY,validateIdentityRegistry,lookupReviewedIdentity,normalizeIdentityName} from './registry.mjs';
export const CONNECTED_IDENTITY_VERSION='1.0.0';
const hash=async value=>{
 const bytes=new TextEncoder().encode(value);
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
};
const ident=async (prefix,value)=>prefix+'_'+(await hash(value)).slice(0,40);
const fail=x=>{throw Error('IDENTITY_'+x);};
function ordered(a){return [...new Set(a)].sort();}
function pointer(doc,e){
 const evIds=new Set(doc.evidence.map(x=>x.id));
 const obs=doc.observations.filter(o=>o.subject?.kind==='entity'&&o.subject.id===e.id);
 const observation_ids=ordered(obs.map(o=>o.id));
 const evidence_ids=ordered(obs.flatMap(o=>o.evidence_ids).filter(x=>evIds.has(x)));
 const origin_paths=ordered([
  ...(doc.context.client_entity_id===e.id?['context.client_entity_id']:[]),
  ...doc.context.related_entity_ids.filter(x=>x===e.id).map(()=> 'context.related_entity_ids'),
  ...doc.segments.filter(s=>s.entity_ids?.includes(e.id)).map(s=>'segments/'+s.unit_id+'/'+s.line_number),
  ...doc.business_cases.flatMap(c=>[
   ...(c.buyer_entity_id===e.id?['business_cases/'+c.id+'/buyer_entity_id']:[]),
   ...(c.supplier_entity_id===e.id?['business_cases/'+c.id+'/supplier_entity_id']:[]),
   ...(c.product_entity_ids.includes(e.id)?['business_cases/'+c.id+'/product_entity_ids']:[])
  ])
 ]);
 return {record_id:doc.source.record_id,source_hash:doc.source.source_hash,
  source_version:doc.source.source_version,local_entity_id:e.id,origin_paths,
  observation_ids,evidence_ids};
}
export async function resolveMeetingIdentities(documents,{registry=DEFAULT_IDENTITY_REGISTRY,clientId='bremer'}={}){
 validateIdentityRegistry(registry);
 if(!Array.isArray(documents)||!documents.length||documents.length>50)fail('INVALID_DOCUMENTS');
 if(clientId!=='bremer')fail('CLIENT_NOT_APPROVED'); // More clients require trusted rollout.
 const docs=[...documents].sort((a,b)=>String(a?.source?.record_id||'').localeCompare(String(b?.source?.record_id||'')));
 const seen=new Set();
 for(const d of docs){
  const v=validateIntelligence(d);
  if(!v.ok)fail('INVALID_SOURCE_DOCUMENT');
  if(d.scope.client_id!==clientId||d.scope.visibility!=='client_private')fail('CROSS_CLIENT_SOURCE');
  if(seen.has(d.source.record_id))fail('DUPLICATE_SOURCE_RECORD');
  seen.add(d.source.record_id);
 }
 const byId=new Map(),maybe=new Map();
 let sourceEntities=0,links=0;
 for(const doc of docs){
  for(const entity of doc.entities){
   sourceEntities++;
   const reviewed=lookupReviewedIdentity(registry,entity.kind,entity.name);
   const key=reviewed ? entity.kind+':'+reviewed.key:
    [doc.source.record_id,entity.kind,entity.id].join(':');
   const id=await ident(reviewed?'cid':'pid',clientId+':'+key);
   const ref=pointer(doc,entity);
   links++;
   if(!byId.has(id))byId.set(id,{
    id,kind:entity.kind,name:reviewed?.name??entity.name,
    resolution:reviewed?'resolved':'provisional',
    basis:reviewed?'reviewed_registry':'source_scoped',
    canonical_key:reviewed?.key??null,
    roles:[],aliases:[],references:[]
   });
   const out=byId.get(id);
   out.roles=ordered([...out.roles,...entity.roles]);
   out.aliases=ordered([...out.aliases,entity.name,...entity.aliases]);
   out.references.push(ref);
   if(!reviewed){
    const name=entity.kind+':'+normalizeIdentityName(entity.name);
    if(!maybe.has(name))maybe.set(name,[]);
    maybe.get(name).push(id);
   }
  }
 }
 const entities=[...byId.values()].sort((a,b)=>a.id.localeCompare(b.id));
 for(const e of entities)e.references.sort((a,b)=>a.record_id.localeCompare(b.record_id)||a.local_entity_id.localeCompare(b.local_entity_id));
 const reviews=[];
 for(const rawIds of maybe.values()){
  const ids=ordered(rawIds);
  if(ids.length>1)reviews.push({id:await ident('rev',clientId+':'+ids.join('|')),
   kind:'possible_duplicate',reason:'same_normalized_unreviewed_name',entity_ids:ids,status:'pending'});
 }
 reviews.sort((a,b)=>a.id.localeCompare(b.id));
 const sources=docs.map(d=>({
  record_id:d.source.record_id,source_hash:d.source.source_hash,
  source_version:d.source.source_version,system:d.source.system,
  extraction_version:d.processing.ruleset_version,
  unclassified_segments:d.processing.coverage.unclassified_line_count
 }));
 return {
  schema:'CHUCK_CONNECTED_IDENTITIES/v1',contract_version:CONNECTED_IDENTITY_VERSION,
  scope:{client_id:clientId,visibility:'client_private',policy_version:docs[0].scope.policy_version},
  registry:{version:registry.version,content_hash:await hash(JSON.stringify(registry))},
  sources,entities,reviews,
  processing:{method:'deterministic',ruleset_version:CONNECTED_IDENTITY_VERSION,
   status:reviews.length||sources.some(s=>s.unclassified_segments)?'review_required':'validated',
   coverage:{source_documents:docs.length,source_entities:sourceEntities,
    linked_references:links,resolved_entities:entities.filter(e=>e.resolution==='resolved').length,
    provisional_entities:entities.filter(e=>e.resolution==='provisional').length,
    review_candidates:reviews.length,
    unclassified_segments:sources.reduce((n,s)=>n+s.unclassified_segments,0)}}
 };
}
