import test from 'node:test';
import assert from 'node:assert/strict';
import {processMeeting} from '../src/intelligence/engine.mjs';
import {resolveMeetingIdentities} from '../src/connected/identity.mjs';
import {DEFAULT_IDENTITY_REGISTRY} from '../src/connected/registry.mjs';
import {buildConnectedGraph} from '../src/connected/graph.mjs';
import {mergeConnectedGraphs} from '../src/connected/merge.mjs';
import clientWorker from '../src/worker.mjs';
import {validateConnectedGraph} from '../../shared/connected-contract/v1/graph-validator.mjs';

const hex=x=>x.repeat(64);
const defaultRegistry=DEFAULT_IDENTITY_REGISTRY;
const reviewed={
 version:'1.0.1',
 entries:[...defaultRegistry.entries,
  {kind:'organization',key:'fives_group',name:'Fives Group',aliases:['Fives']}]
};
function meeting(i,body,buyer='Fives',supplier='Bremer'){
 const ts=String(1792512642+i*1000)+'.852499';
 const title=supplier+' <> '+buyer+' - Introduction';
 return processMeeting({
  clientId:'bremer',
  meeting:{id:'cb_graph_meeting_'+i,title},
  source:{
   system:'circleback_slack_summary',workspaceId:'T0AGTJJ2562',
   channelId:'C0BMTE5G97D',rootTs:ts,
   sourceHash:i.toString(16).repeat(64),sourceVersion:1,
   fingerprintVersion:'cb-source-v2-stable-block-ids',
   units:[
    {unitId:ts,version:1,contentHash:hex('b'),userId:'U0B4Q20EP71',
     text:'<https://circleback.ai/meetings/test|*'+title+'*>'},
    {unitId:String(1792512643+i*1000)+'.952499',threadTs:ts,
     version:1,contentHash:hex('c'),userId:'U0B4Q20EP71',
     text:body}
   ]
  }
 },{processedAt:'2026-10-22T00:00:00Z'});
}
const requirement=(n,product='aluminum castings')=>
 '*Overview*\n• Fives needs '+product+', '+n+' units per year\n'+
 '• Bremer can manufacture aluminum castings';
const build=(docs,opts={})=>buildConnectedGraph(docs,{registry:reviewed,...opts});
const edge=(g,pred)=>g.edges.filter(e=>e.predicate===pred);
const claim=(g,pred)=>g.claims.filter(x=>x.predicate===pred);

test('CI-402: graph contract, typed nodes, evidence and stable source hashes',async()=>{
 const doc=meeting(1,requirement(400));
 const graph=await build([doc]);
 const v=validateConnectedGraph(graph);
 assert.equal(v.ok,true,v.errors.join('\n'));
 assert.equal(graph.schema,'CHUCK_CONNECTED_GRAPH/v1');
 assert.equal(graph.processing.coverage.source_documents,1);
 assert(graph.nodes.some(n=>n.kind==='meeting'));
 assert(graph.nodes.some(n=>n.kind==='business_case'));
 assert(graph.nodes.some(n=>n.kind==='entity'));
 assert(claim(graph,'buyer_requirement').length);
 assert(edge(graph,'meeting_discusses_case').length);
 for(const e of graph.edges)for(const support of e.support){
  assert.equal(support.source_hash,doc.source.source_hash);
  assert(support.evidence.every(x=>x.unit_hash&&x.end_offset>x.start_offset));
 }
});

test('CI-402: reviewed cross-meeting buyer needs deduplicate edges but preserve every origin',async()=>{
 const docs=[meeting(1,requirement(400)),meeting(2,requirement(400))];
 const g=await build(docs);
 const buyerReq=edge(g,'reported_buyer_requirement');
 assert.equal(buyerReq.length,1);
 assert.equal(buyerReq[0].support.length,2);
 assert.deepEqual(buyerReq[0].support.map(x=>x.record_id),
  ['cb_graph_meeting_1','cb_graph_meeting_2']);
 assert.equal(claim(g,'buyer_requirement').length,2);
 assert.equal(g.reviews.length,0);
 assert.deepEqual(g,await build([...docs].reverse()));
});

test('CI-402: unreviewed duplicate names never create cross-meeting canonical links',async()=>{
 const docs=[meeting(1,requirement(400)),meeting(2,requirement(400))];
 const g=await buildConnectedGraph(docs);
 const buyerReq=edge(g,'reported_buyer_requirement');
 assert.equal(buyerReq.length,2);
 assert(buyerReq.every(x=>x.support.length===1));
 assert(g.nodes.filter(x=>x.kind==='entity'&&x.label==='Fives').every(x=>x.resolution==='provisional'));
 assert.equal(g.processing.status,'review_required');
 assert(g.identity_reviews.length>0);
 assert(g.identity_reviews.every(r=>r.status==='pending'));
});

test('CI-402: castings capability is never inferred for steel pipes',async()=>{
 const doc=meeting(1,
  '*Overview*\n• Fives needs round steel mounting pipes\n'+
  '• Bremer can manufacture aluminum castings\n'+
  '• Bremer cannot manufacture round steel mounting pipes');
 const g=await build([doc]);
 const demands=edge(g,'reported_buyer_requirement');
 const capabilities=edge(g,'reported_manufacturing_capability');
 const limits=edge(g,'reported_manufacturing_limitation');
 assert.equal(demands.length,1);
 assert.equal(capabilities.length,1);
 assert.equal(limits.length,1);
 assert.notEqual(demands[0].to,capabilities[0].to);
 assert.equal(demands[0].to,limits[0].to);
});

test('CI-402: one customer can have distinct positive and negative product assessments',async()=>{
 const doc=meeting(1,
  '*Overview*\n• Fives needs aluminum castings\n'+
  '• Bremer can manufacture aluminum castings\n'+
  '• Bremer cannot manufacture round steel mounting pipes\n'+
  '• Fives needs round steel mounting pipes');
 const g=await build([doc]);
 assert.equal(edge(g,'reported_manufacturing_capability').length,1);
 assert.equal(edge(g,'reported_manufacturing_limitation').length,1);
 assert.notEqual(edge(g,'reported_manufacturing_capability')[0].to,
  edge(g,'reported_manufacturing_limitation')[0].to);
});

test('CI-402: explicit incompatible numeric metrics become review candidates, never resolved truth',async()=>{
 const g=await build([meeting(1,requirement(400)),meeting(2,requirement(500))]);
 assert.equal(g.reviews.length,1);
 assert.equal(g.reviews[0].reason,'different_explicit_values');
 assert.equal(g.reviews[0].status,'pending');
 assert.equal(g.processing.status,'review_required');
 assert.equal(claim(g,'annual_quantity').length,2);
 assert.equal(g.reviews[0].left_claim_id!==g.reviews[0].right_claim_id,true);
});

test('CI-402: approximate or conditional quantities are not treated as contradictions',async()=>{
 const g=await build([
  meeting(1,requirement(400).replace('400 units','approximately 400 units')),
  meeting(2,requirement(500))
 ]);
 assert.equal(g.reviews.length,0);
});

test('CI-402: different product specifications do not cross-match',async()=>{
 const g=await build([
  meeting(1,requirement(400,'aluminum castings')),
  meeting(2,requirement(500,'round steel mounting pipes'))
 ]);
 assert.equal(g.reviews.length,0);
});

test('CI-402: separate as-of dates prevent false conflict',async()=>{
 const a=meeting(1,requirement(400)),b=meeting(2,requirement(500));
 for(const [d,date] of [[a,'2026-01-01'],[b,'2026-06-01']]){
  const obs=d.observations.find(x=>x.predicate==='annual_quantity');
  assert(obs);
  obs.temporal={as_of:date};
 }
 const g=await build([a,b]);
 assert.equal(g.reviews.length,0);
});

test('CI-402: unlinked source assertions stay excluded and cause review',async()=>{
 const d=meeting(1,requirement(400));
 const o=d.observations.find(x=>x.predicate==='buyer_requirement');
 assert(o);
 // The Layer 2 contract permits a derived claim with no direct evidence;
 // graph must refuse to turn it into a source-grounded fact.
 o.evidence_ids=[];
 o.assertion_kind='interpretation';
 o.verification='unverified';
 const g=await build([d]);
 assert(g.processing.coverage.omitted_unproven_claims>=1);
 assert.equal(g.processing.status,'review_required');
 assert(!g.claims.some(c=>c.predicate==='buyer_requirement'));
 assert.equal(edge(g,'reported_buyer_requirement').length,0);
});

test('CI-402: source-scoped case/action nodes retain exact meeting refs',async()=>{
 const doc=meeting(1,
  '*Aluminum castings*\n• Fives needs aluminum castings\n'+
  '*Action Items*\n• Send aluminum castings drawings to Bremer');
 const g=await build([doc]);
 assert(edge(g,'meeting_discusses_case').length>=1);
 assert(g.nodes.some(n=>n.kind==='action'));
 assert(edge(g,'action_for_case').length>=1);
 assert(edge(g,'action_for_case')[0].support.every(x=>x.ref_kind==='action'));
});

test('CI-402: source relationship edges retain relationship evidence',async()=>{
 const doc=meeting(1,
  '*Aluminum castings*\n• Fives needs aluminum castings\n'+
  '• Fives needs NDA before aluminum castings drawings');
 const g=await build([doc]);
 assert(doc.relationships.length>0);
 assert(edge(g,'requires_nda_before_drawings').length>=1);
 assert(edge(g,'requires_nda_before_drawings')[0].support.some(x=>x.ref_kind==='relationship'));
});

test('CI-402: tampered provenance and endpoints fail schema validation',async()=>{
 const g=await build([meeting(1,requirement(400))]);
 const tampered=structuredClone(g);
 tampered.edges[0].support[0].source_hash=hex('f');
 assert.equal(validateConnectedGraph(tampered).ok,false);
 const badEndpoint=structuredClone(g);
 badEndpoint.edges[0].to='cid_'+hex('a').slice(0,40);
 assert.equal(validateConnectedGraph(badEndpoint).ok,false);
});

test('CI-402: stale identity snapshots, scope violations and duplicate records fail closed',async()=>{
 const d=meeting(1,requirement(400));
 const identity=await resolveMeetingIdentities([d],{registry:reviewed});
 await assert.rejects(()=>build([meeting(2,requirement(400))],{identities:identity}),/STALE_OR_MISMATCHED_IDENTITIES/);
 await assert.rejects(()=>build([d,d]),/DUPLICATE_SOURCE_RECORD/);
 const tampered=structuredClone(d);
 tampered.scope.client_id='other';
 await assert.rejects(()=>build([tampered]),/CROSS_CLIENT_SOURCE/);
});

test('CI-402: engine is deterministic and does not call outbound HTTP or an LLM',async()=>{
 const previous=globalThis.fetch;
 try{
  globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  const g=await build([meeting(1,requirement(400))]);
  assert.equal(g.schema,'CHUCK_CONNECTED_GRAPH/v1');
 }finally{globalThis.fetch=previous;}
});


test('CI-403: independent shards fold into one graph preserving source evidence',async()=>{
 const a=await build([meeting(1,requirement(400))]);
 const b=await build([meeting(2,requirement(400))]);
 const merged=await mergeConnectedGraphs([a,b]);
 assert.equal(validateConnectedGraph(merged).ok,true);
 assert.equal(merged.sources.length,2);
 assert.equal(edge(merged,'reported_buyer_requirement').length,1);
 assert.equal(edge(merged,'reported_buyer_requirement')[0].support.length,2);
 assert.equal(merged.processing.coverage.source_documents,2);
 assert.deepEqual(merged,await mergeConnectedGraphs([b,a]));
});

test('CI-403: cross-shard conflicts and identity review are recomputed',async()=>{
 const a=await build([meeting(1,requirement(400))]);
 const b=await build([meeting(2,requirement(500))]);
 const merged=await mergeConnectedGraphs([a,b]);
 assert.equal(merged.reviews.length,1);
 assert.equal(merged.reviews[0].reason,'different_explicit_values');
 const c=await buildConnectedGraph([meeting(1,requirement(400))]);
 const d=await buildConnectedGraph([meeting(2,requirement(500))]);
 const unreviewed=await mergeConnectedGraphs([c,d]);
 assert.equal(unreviewed.reviews.length,0);
 assert.equal(unreviewed.identity_reviews.length,1);
 assert.equal(unreviewed.processing.status,'review_required');
});

test('CI-403: duplicate sources, mismatched registry and tampered input fail closed',async()=>{
 const a=await build([meeting(1,requirement(400))]);
 const b=await build([meeting(2,requirement(500))]);
 await assert.rejects(()=>mergeConnectedGraphs([a,a]),/OVERLAPPING_SOURCE/);
 const modified=structuredClone(b);modified.identity.registry_hash='f'.repeat(64);
 await assert.rejects(()=>mergeConnectedGraphs([a,modified]),/INCOMPATIBLE_SCOPE_OR_RULESET/);
 const bad=structuredClone(b);bad.edges[0].to='cid_'+'a'.repeat(40);
 await assert.rejects(()=>mergeConnectedGraphs([a,bad]),/CONNECTED_GRAPH_INVALID/);
});

test('CI-403: private Worker accepts validated graph and merge, rejects public paths',async()=>{
 const a=meeting(1,requirement(400)),b=meeting(2,requirement(500));
 const post=(path,body)=>clientWorker.fetch(new Request('https://chuck-client-intelligence'+path,{
  method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)
 }));
 const first=await post('/internal/v1/connected/graph',{documents:[a]});
 assert.equal(first.status,200);
 const second=await post('/internal/v1/connected/graph',{documents:[b]});
 assert.equal(second.status,200);
 const merged=await post('/internal/v1/connected/merge',{
  graphs:[(await first.json()).graph,(await second.json()).graph]
 });
 assert.equal(merged.status,200);
 assert.equal((await merged.json()).graph.sources.length,2);
 assert.equal((await post('/internal/v1/connected/graph',{documents:[]})).status,422);
 assert.equal((await clientWorker.fetch(new Request('https://chuck-client-intelligence/public/graph'))).status,404);
});
