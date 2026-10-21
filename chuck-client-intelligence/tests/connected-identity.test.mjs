import test from 'node:test';
import assert from 'node:assert/strict';
import {processMeeting} from '../src/intelligence/engine.mjs';
import {resolveMeetingIdentities} from '../src/connected/identity.mjs';
import {DEFAULT_IDENTITY_REGISTRY} from '../src/connected/registry.mjs';
import {validateConnectedIdentities} from '../../shared/connected-contract/v1/index.mjs';
const hex=c=>c.repeat(64);
function meeting(id,ts,title,details,client='bremer'){
 const source={
  system:'circleback_slack_summary',workspaceId:'T0AGTJJ2562',
  channelId:'C0BMTE5G97D',rootTs:ts,sourceHash:hex(id==='a'?'a':'b'),
  sourceVersion:1,fingerprintVersion:'cb-source-v2-stable-block-ids',
  units:[
   {unitId:ts,version:1,contentHash:hex('c'),userId:'U0B4Q20EP71',
    text:'<https://circleback.ai/meetings/example|*'+title+'*>'},
   {unitId:(BigInt(ts.split('.')[0])+1n).toString()+'.200001',threadTs:ts,
    version:1,contentHash:hex('d'),userId:'U1234567890',text:details}
  ]
 };
 return processMeeting({clientId:client,meeting:{id:'cb_'+id,title},source},
  {processedAt:'2026-10-22T00:00:00Z'});
}
const a=()=>meeting('a','1792512642.852499','Bremer <> Fives - Introduction',
 '*Overview*\n• Fives needs cylindrical grinding\n• Bremer can manufacture aluminum castings');
const b=()=>meeting('b','1792612642.852499','Bremer <> Fives - Introduction',
 '*Overview*\n• Fives needs aluminum castings\n• Bremer can manufacture aluminum castings');
test('CI-401: valid v1 identity output from valid Layer 2 records',async()=>{
 const out=await resolveMeetingIdentities([a()]);
 const status=validateConnectedIdentities(out);
 assert.equal(status.ok,true,status.errors.join('\n'));
 assert.equal(out.schema,'CHUCK_CONNECTED_IDENTITIES/v1');
 assert.equal(out.scope.client_id,'bremer');
 assert.equal(out.processing.coverage.source_documents,1);
 assert(out.entities.some(e=>e.kind==='organization'&&e.name==='Bremer'&&e.resolution==='resolved'));
});
test('CI-401: only reviewed aliases converge between meetings',async()=>{
 const out=await resolveMeetingIdentities([b(),a()]);
 const bremer=out.entities.filter(e=>e.kind==='organization'&&e.canonical_key==='bremer');
 assert.equal(bremer.length,1);
 assert.equal(bremer[0].references.length,2);
 const fives=out.entities.filter(e=>e.kind==='organization'&&e.name==='Fives');
 assert.equal(fives.length,2);
 assert(fives.every(e=>e.resolution==='provisional'));
 assert(out.reviews.some(r=>r.entity_ids.length===2));
 assert.equal(out.processing.status,'review_required');
 const again=await resolveMeetingIdentities([a(),b()]);
 assert.deepEqual(out,again);
});
test('CI-401: reviewed new alias can merge pending entities, including buyer organizations',async()=>{
 const registry={
  version:'1.0.1',
  entries:[...DEFAULT_IDENTITY_REGISTRY.entries,
   {kind:'organization',key:'fives_group',name:'Fives Group',aliases:['Fives']}]
 };
 const out=await resolveMeetingIdentities([a(),b()],{registry});
 const fives=out.entities.filter(e=>e.canonical_key==='fives_group');
 assert.equal(fives.length,1);
 assert.equal(fives[0].references.length,2);
 assert.equal(out.reviews.length,0);
 assert.equal(validateConnectedIdentities(out).ok,true);
});
test('CI-401: different unreviewed companies are never merged by name similarity',async()=>{
 const c=meeting('b','1792612642.852499','Bremer <> Fives Group - Introduction','• Fives Group needs castings');
 const out=await resolveMeetingIdentities([a(),c]);
 const orgs=out.entities.filter(e=>e.kind==='organization'&&e.resolution==='provisional');
 assert.equal(orgs.length,2);
 assert.equal(out.reviews.length,0);
});
test('CI-401: source-scoped person records stay isolated across meetings',async()=>{
 const x=meeting('a','1792512642.852499','Bremer <> Fives - Introduction',
  '*Action Items*\n<@U0BFWF3T0H5>: *Reschedule the intro call with Corey*');
 const y=meeting('b','1792612642.852499','Bremer <> Fives - Introduction',
  '*Action Items*\n<@U0BFWF3T0H5>: *Reschedule the intro call with Corey*');
 const out=await resolveMeetingIdentities([x,y]);
 assert.equal(out.entities.filter(e=>e.kind==='person').length,2);
});
test('CI-401: invalid Layer 2, cross-client and duplicate records fail closed',async()=>{
 const x=a();
 await assert.rejects(()=>resolveMeetingIdentities([{...x,scope:{...x.scope,client_id:'acro'}}]),/CROSS_CLIENT_SOURCE/);
 await assert.rejects(()=>resolveMeetingIdentities([x,x]),/DUPLICATE_SOURCE_RECORD/);
 await assert.rejects(()=>resolveMeetingIdentities([{...x,observations:[{id:'bad'}]}]),/INVALID_SOURCE_DOCUMENT/);
 await assert.rejects(()=>resolveMeetingIdentities([x],{clientId:'acro'}),/CLIENT_NOT_APPROVED/);
});
test('CI-401: ambiguous reviewed aliases are rejected, no silent ownership',async()=>{
 const registry={version:'1.0.1',entries:[
  {kind:'organization',key:'org_one',name:'One',aliases:['Shared Co']},
  {kind:'organization',key:'org_two',name:'Two',aliases:['Shared Co']}
 ]};
 await assert.rejects(()=>resolveMeetingIdentities([a()],{registry}),/AMBIGUOUS_REVIEWED_ALIAS/);
});
test('CI-401: all source hashes, provenance and evidence IDs remain attached',async()=>{
 const x=a(),out=await resolveMeetingIdentities([x]);
 for(const entity of out.entities)for(const ref of entity.references){
  assert.equal(ref.source_hash,x.source.source_hash);
  assert.equal(ref.source_version,x.source.source_version);
  assert.equal(ref.record_id,x.source.record_id);
  assert(x.entities.some(e=>e.id===ref.local_entity_id));
  assert(ref.observation_ids.every(id=>x.observations.some(o=>o.id===id)));
  assert(ref.evidence_ids.every(id=>x.evidence.some(e=>e.id===id)));
 }
 const tampered=structuredClone(out);
 tampered.entities[0].references[0].source_hash=hex('f');
 assert.equal(validateConnectedIdentities(tampered).ok,false);
});
test('CI-401: no network calls or LLM required',async()=>{
 const prev=globalThis.fetch;
 try{globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  assert.equal((await resolveMeetingIdentities([a()])).schema,'CHUCK_CONNECTED_IDENTITIES/v1');
 }finally{globalThis.fetch=prev;}
});
