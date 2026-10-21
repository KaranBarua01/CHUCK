/**
 * CI-402: deterministic, source-linked graph primitives.
 * Pure Worker-safe functions. No R2/D1, network, AI or LLM calls.
 */
export const GRAPH_VERSION='1.0.0';
export async function sha256(value){
 const input=new TextEncoder().encode(value);
 const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',input));
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}
export async function graphId(prefix,parts){
 return prefix+'_'+(await sha256(JSON.stringify(parts))).slice(0,40);
}
export const unique=a=>[...new Set(a)].sort();
export const sortById=a=>a.sort((x,y)=>x.id.localeCompare(y.id));
const reject=x=>{throw new Error('CONNECTED_GRAPH_'+x);};
const evidenceSort=(a,b)=>a.unit_id.localeCompare(b.unit_id)||a.unit_version-b.unit_version||
 a.line_number-b.line_number||a.start_offset-b.start_offset||a.evidence_id.localeCompare(b.evidence_id);
const supportSort=(a,b)=>a.record_id.localeCompare(b.record_id)||
 a.ref_kind.localeCompare(b.ref_kind)||a.ref_id.localeCompare(b.ref_id);
export function sourceSupport(doc,kind,refId,ids){
 const byEvidence=new Map(doc.evidence.map(e=>[e.id,e]));
 const byUnit=new Map(doc.source.units.map(u=>[u.unit_id+':'+u.version,u]));
 const evidence=[];
 for(const id of unique(ids)){
  const e=byEvidence.get(id);
  if(!e)reject('UNKNOWN_EVIDENCE');
  const unit=byUnit.get(e.unit_id+':'+e.unit_version);
  if(!unit)reject('UNRESOLVED_EVIDENCE_UNIT');
  if(e.end_offset>unit.text_length||e.end_offset<=e.start_offset)
   reject('INVALID_EVIDENCE_OFFSETS');
  evidence.push({
   evidence_id:e.id,unit_id:e.unit_id,unit_version:e.unit_version,
   unit_hash:unit.content_hash,line_number:e.line_number,
   start_offset:e.start_offset,end_offset:e.end_offset,
   ...(e.section?{section:e.section}:{})
  });
 }
 if(!evidence.length)return null; // Never manufacture evidence for empty source claims.
 evidence.sort(evidenceSort);
 return {record_id:doc.source.record_id,source_hash:doc.source.source_hash,
  source_version:doc.source.source_version,ref_kind:kind,ref_id:refId,evidence};
}
export function attachSupport(target,origin){
 if(!origin)return;
 const key=s=>s.record_id+':'+s.source_version+':'+s.ref_kind+':'+s.ref_id;
 if(!target.support.some(s=>key(s)===key(origin)))target.support.push(origin);
 target.support.sort(supportSort);
}
/** IDs in a detailed meeting are local: use the approved Step 1 snapshot. */
export async function linkDocument(doc,identities){
 const idByLocalEntity=new Map();
 for(const e of identities.entities)for(const r of e.references)
  if(r.record_id===doc.source.record_id){
   if(r.source_hash!==doc.source.source_hash||r.source_version!==doc.source.source_version)
    reject('STALE_IDENTITY_EVIDENCE');
   if(idByLocalEntity.has(r.local_entity_id))reject('AMBIGUOUS_CANONICAL_ID');
   idByLocalEntity.set(r.local_entity_id,e.id);
  }
 for(const e of doc.entities)if(!idByLocalEntity.has(e.id))reject('UNMAPPED_LOCAL_ENTITY');
 const record=doc.source.record_id,sourceHash=doc.source.source_hash,client=doc.scope.client_id;
 const meeting=await graphId('node',[client,record,sourceHash,'meeting']);
 const caseIds=new Map(),actionIds=new Map(),signalIds=new Map(),claimIds=new Map();
 for(const c of doc.business_cases)
  caseIds.set(c.id,await graphId('node',[client,record,sourceHash,'business_case',c.id]));
 for(const a of doc.actions)
  actionIds.set(a.id,await graphId('node',[client,record,sourceHash,'action',a.id]));
 for(const s of doc.signals)
  signalIds.set(s.id,await graphId('node',[client,record,sourceHash,'signal',s.id]));
 for(const o of doc.observations)
  claimIds.set(o.id,await graphId('claim',[client,record,sourceHash,o.id]));
 const ref=(kind,id)=>{
  const selected=({entity:idByLocalEntity,business_case:caseIds,action:actionIds,
   signal:signalIds,observation:claimIds})[kind]?.get(id);
  if(!selected)reject('UNMAPPED_SOURCE_REFERENCE');
  return selected;
 };
 return {doc,meeting,ref,idByLocalEntity,caseIds,actionIds,signalIds,claimIds};
}
/** Deduplicate identical propositions across records while retaining ALL origins. */
export async function addEdge(edges,{from,to,predicate,assertion_kind='structural',
 modality='explicit',polarity='neutral',origin}){
 if(!origin)return false; // Fail closed when source provided no evidence.
 const key=[from,to,predicate,assertion_kind,modality,polarity];
 const id=await graphId('edge',key);
 if(!edges.has(id))edges.set(id,{id,from,to,predicate,assertion_kind,modality,polarity,support:[]});
 const target=edges.get(id);
 if(target.from!==from||target.to!==to||target.predicate!==predicate||
  target.assertion_kind!==assertion_kind||target.modality!==modality||target.polarity!==polarity)
  reject('EDGE_HASH_COLLISION');
 attachSupport(target,origin);
 return true;
}
