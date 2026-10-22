/**
 * CI-403: deterministic fold of independently validated, disjoint graph shards.
 * This permits resumable graph building across multiple Cloudflare requests.
 * Never merges client scopes or reinterprets source claims.
 */
import {assertConnectedGraph} from '../../../shared/connected-contract/v1/graph-validator.mjs';
import {sha256,sortById,attachSupport,graphId} from './linker.mjs';
import {normalizeIdentityName} from './registry.mjs';
import {detectPotentialConflicts} from './conflicts.mjs';
const fail=code=>{throw Error('CONNECTED_MERGE_'+code);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const clone=o=>structuredClone(o);
function unionNodes(graphs){
 const map=new Map();
 for(const g of graphs)for(const n of g.nodes){
  if(map.has(n.id)&&!same(map.get(n.id),n))fail('INCONSISTENT_SHARED_IDENTITY');
  map.set(n.id,clone(n));
 }
 return sortById([...map.values()]);
}
function unionEdges(graphs){
 const map=new Map();
 for(const g of graphs)for(const e of g.edges){
  if(!map.has(e.id))map.set(e.id,{...clone(e),support:[]});
  const item=map.get(e.id);
  for(const field of ['from','to','predicate','assertion_kind','modality','polarity'])
   if(item[field]!==e[field])fail('EDGE_ID_COLLISION');
  for(const origin of e.support)attachSupport(item,clone(origin));
 }
 return sortById([...map.values()]);
}
async function identityReviews(nodes,clientId){
 const groups=new Map();
 for(const n of nodes.filter(n=>n.kind==='entity'&&n.resolution==='provisional')){
  const key=n.entity_kind+':'+normalizeIdentityName(n.label);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(n.id);
 }
 const reviews=[];
 for(const ids of groups.values()){
  const list=[...new Set(ids)].sort();
  if(list.length<2)continue;
  reviews.push({id:'rev_'+(await sha256(clientId+':'+list.join('|'))).slice(0,40),
   kind:'possible_duplicate',reason:'same_normalized_unreviewed_name',
   entity_ids:list,status:'pending'});
 }
 return sortById(reviews);
}
function caseProfiles(edges,nodes){
 const map=new Map(nodes.filter(n=>n.kind==='business_case')
  .map(n=>[n.id,{buyer:null,supplier:null,products:[]}]));
 for(const e of edges){
  const c=map.get(e.from);
  if(!c||!e.support.length)continue;
  if(e.predicate==='case_involves_buyer')c.buyer=e.to;
  if(e.predicate==='case_involves_supplier')c.supplier=e.to;
  if(e.predicate==='case_includes_product'&&!c.products.includes(e.to))c.products.push(e.to);
 }
 for(const c of map.values())c.products.sort();
 return map;
}
export async function mergeConnectedGraphs(inputs){
 if(!Array.isArray(inputs)||inputs.length!==2)fail('EXPECTED_TWO_SHARDS');
 const graphs=inputs.map(g=>assertConnectedGraph(g));
 const [first,second]=graphs;
 if(first.scope.client_id!=='bremer'||second.scope.client_id!=='bremer'||
  !same(first.scope,second.scope)||first.contract_version!==second.contract_version||
  first.identity.registry_hash!==second.identity.registry_hash||
  first.identity.registry_version!==second.identity.registry_version||
  first.processing.ruleset_version!==second.processing.ruleset_version)
  fail('INCOMPATIBLE_SCOPE_OR_RULESET');
 const sourceMap=new Map();
 for(const g of graphs)for(const s of g.sources){
  if(sourceMap.has(s.record_id))fail('OVERLAPPING_SOURCE');
  sourceMap.set(s.record_id,clone(s));
 }
 const sources=[...sourceMap.values()].sort((a,b)=>a.record_id.localeCompare(b.record_id));
 const nodes=unionNodes(graphs),edges=unionEdges(graphs);
 const claims=sortById(graphs.flatMap(g=>g.claims.map(clone)));
 if(new Set(claims.map(c=>c.id)).size!==claims.length)fail('DUPLICATE_CLAIM');
 const reviews=await detectPotentialConflicts(claims,caseProfiles(edges,nodes),'bremer');
 const identity_reviews=await identityReviews(nodes,'bremer');
 const unclassified=sources.reduce((n,s)=>n+s.unclassified_segments,0);
 const omitted=graphs.reduce((n,g)=>n+g.processing.coverage.omitted_unproven_claims,0);
 const result={
  schema:'CHUCK_CONNECTED_GRAPH/v1',contract_version:first.contract_version,
  scope:clone(first.scope),
  identity:{...clone(first.identity),snapshot_hash:await sha256(
    JSON.stringify(graphs.map(g=>g.identity.snapshot_hash).sort()))},
  sources,nodes,claims,edges,reviews,identity_reviews,
  processing:{method:'deterministic',ruleset_version:first.processing.ruleset_version,
   status:reviews.length||identity_reviews.length||unclassified||omitted?
    'review_required':'validated',
   coverage:{
    source_documents:sources.length,
    entity_nodes:nodes.filter(n=>n.kind==='entity').length,
    business_cases:nodes.filter(n=>n.kind==='business_case').length,
    action_nodes:nodes.filter(n=>n.kind==='action').length,
    claims:claims.length,edges:edges.length,
    review_candidates:reviews.length,identity_review_candidates:identity_reviews.length,
    unclassified_segments:unclassified,omitted_unproven_claims:omitted
   }}
 };
 return assertConnectedGraph(result);
}
