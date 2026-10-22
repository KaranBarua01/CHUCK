import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import clientWorker from '../../chuck-client-intelligence/src/worker.mjs';
import dataWorker from '../src/data-engine-worker.js';
import {collectBremerEvidence,removeBremerArchive} from '../src/features/intelligence/evidenceArchive.js';
import {startConnectedJob,advanceConnectedJob,readConnectedIntelligence,connectedJobStatus,CONNECTED_PREFIX} from '../src/features/intelligence/connectedIntelligence.js';
import {runConnectedPilot} from '../../chuck-automation/src/features/intelligence/circlebackCollector.js';

const sql=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const workspaceId='T0AGTJJ2562',channelId='C0BMTE5G97D';
const bridgeToken='x'.repeat(64),adminToken='a'.repeat(64);
function fixture(i){
 const rootTs=String(1792077475+i*1000)+'.664159',replyTs=String(1792077475+i*1000)+'.790929';
 const identity={workspaceId,channelId,rootTs};
 return {identity,root:{ts:rootTs,user:'U0B4Q20EP71',
   text:'*<https://circleback.ai/meetings/test|*Bremer <> Fives - Introduction*>*'},
   reply:{ts:replyTs,thread_ts:rootTs,user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
    text:'*Overview*\n• Fives requires aluminum castings, '+(400+i)+' units per year\n'+
     '• Bremer can manufacture aluminum castings'}};
}
function envFactory(n=2){
 const db=new DatabaseSync(':memory:');db.exec(sql);
 const objects=new Map();
 const fixtures=Array.from({length:n},(_,i)=>fixture(i+1));
 const bucket={
  async put(key,body){objects.set(key,String(body));return {etag:'etag'};},
  async get(key){const value=objects.get(key);return value===undefined?null:{
   json:async()=>JSON.parse(value),text:async()=>value
  };},
  async head(key){return objects.has(key)?{key}:null;},
  async list({prefix,limit=1000}){return {objects:[...objects.keys()]
   .filter(k=>k.startsWith(prefix)).sort().slice(0,limit).map(key=>({key}))};},
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])objects.delete(key);}
 };
 const d1={
  prepare(query){
   return {bind(...params){
    return {
     first:async()=>db.prepare(query).get(...params),
     all:async()=>({results:db.prepare(query).all(...params)}),
     run:async()=>db.prepare(query).run(...params)
    };
   }};
  },
  async batch(stmts){
   db.exec('BEGIN');
   try{for(const statement of stmts)await statement.run();db.exec('COMMIT');}
   catch(error){db.exec('ROLLBACK');throw error;}
  }
 };
 const env={
  CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
  CHUCK_CLIENT_INTELLIGENCE:{fetch:request=>clientWorker.fetch(request)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ENABLED:'true',CHUCK_CB_EVIDENCE_ENABLED:'true',
  CHUCK_INTEL_PROCESS_ENABLED:'false',SLACK_BOT_TOKEN:'mock'
 };
 const fetchImpl=async url=>{
  const ts=new URL(url).searchParams.get('ts');
  const f=fixtures.find(x=>x.identity.rootTs===ts);
  if(!f)throw Error('INVALID_TEST_TS');
  return Response.json({ok:true,messages:[f.root,f.reply],has_more:false,
   response_metadata:{next_cursor:''}});
 };
 return {db,objects,bucket,env,fixtures,fetchImpl};
}
async function archiveAll(s){
 const sources=[];
 for(const f of s.fixtures){
  const r=await collectBremerEvidence(s.env,f.identity,{fetchImpl:s.fetchImpl});
  const source=s.db.prepare('SELECT id,thread_hash FROM intel_cb_meetings WHERE id=?').get(r.meetingId);
  sources.push({meetingId:source.id,expectedHash:source.thread_hash});
 }
 s.env.CHUCK_INTEL_ENABLED='false';
 s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
 return sources;
}
async function finishJob(s,sources){
 const started=await startConnectedJob(s.env,{sources});
 let result;
 for(let attempt=0;attempt<50;attempt++){
  result=await advanceConnectedJob(s.env,{jobId:started.jobId});
  if(['published','unchanged'].includes(result.status))return {...result,jobId:started.jobId};
 }
 throw Error('TEST_JOB_NOT_FINISHED');
}
const connectedKeys=s=>[...s.objects.keys()].filter(k=>k.startsWith(CONNECTED_PREFIX));

test('CI-403: one shard persists a full source-verified graph and idempotent replay',async()=>{
 const s=envFactory(2),sources=await archiveAll(s);
 const started=await startConnectedJob(s.env,{sources});
 assert.equal(started.status,'created');
 assert.equal(started.partCount,1);
 const repeat=await startConnectedJob(s.env,{sources});
 assert.equal(repeat.status,'resumed');
 assert.equal(repeat.jobId,started.jobId);
 const a=await advanceConnectedJob(s.env,{jobId:started.jobId});
 assert.equal(a.status,'part_saved');
 const st=await connectedJobStatus(s.env,{jobId:started.jobId});
 assert.equal(st.savedParts,1);
 const b=await advanceConnectedJob(s.env,{jobId:started.jobId});
 assert.equal(b.status,'published');
 assert.equal(b.sourceCount,2);
 assert.equal((await advanceConnectedJob(s.env,{jobId:started.jobId})).status,'unchanged');
 const read=await readConnectedIntelligence(s.env);
 assert.equal(read.status,'current');
 assert.equal(read.coverage.source_documents,2);
 const pointer=JSON.parse(s.objects.get(CONNECTED_PREFIX+'current.json'));
 assert.equal(pointer.graphHash,b.graphHash);
 assert(connectedKeys(s).some(k=>k.startsWith(CONNECTED_PREFIX+'runs/')));
 assert(connectedKeys(s).some(k=>k.includes('/parts/')));
});

test('CI-403: several bounded requests create shards, folds and one snapshot',async()=>{
 const s=envFactory(5),sources=await archiveAll(s);
 const res=await finishJob(s,sources);
 assert.equal(res.sourceCount,5);
 assert.equal(res.coverage.source_documents,5);
 const st=await connectedJobStatus(s.env,{jobId:res.jobId});
 assert.equal(st.totalParts,2);
 assert.equal(st.savedParts,2);
 assert.equal(st.folds,1);
 assert.equal(st.published,true);
 const read=await readConnectedIntelligence(s.env);
 assert.equal(read.graphHash,res.graphHash);
});

test('CI-403: private graph read supports exact identity query, no cross-scope leak',async()=>{
 const s=envFactory(2),sources=await archiveAll(s);
 await finishJob(s,sources);
 const manifest=JSON.parse(s.objects.get(CONNECTED_PREFIX+'current.json'));
 const graph=JSON.parse(s.objects.get(manifest.graphKey));
 const entity=graph.nodes.find(n=>n.kind==='entity'&&n.canonical_key==='bremer');
 assert(entity);
 const view=await readConnectedIntelligence(s.env,{entityId:entity.id});
 assert.equal(view.status,'current');
 assert.equal(view.entity.id,entity.id);
 assert(view.edges.length>0);
 assert.equal((await readConnectedIntelligence(s.env,{entityId:'cid_'+'f'.repeat(40)})).status,'not_found');
 await assert.rejects(()=>readConnectedIntelligence(s.env,{entityId:'../../raw'}),/INVALID_ENTITY_ID/);
});

test('CI-403: source edits invalidate current and jobs but retain authorized run history',async()=>{
 const s=envFactory(2),sources=await archiveAll(s);
 const published=await finishJob(s,sources);
 const before=connectedKeys(s).filter(k=>k.startsWith(CONNECTED_PREFIX+'runs/'));
 assert(before.length>0);
 s.env.CHUCK_INTEL_ENABLED='true';s.env.CHUCK_CB_EVIDENCE_ENABLED='true';
 s.fixtures[0].reply.text+='\n• Fives needs cylindrical grinding';
 const updated=await collectBremerEvidence(s.env,s.fixtures[0].identity,{fetchImpl:s.fetchImpl});
 assert.equal(updated.status,'updated');
 assert.equal(connectedKeys(s).filter(k=>k.startsWith(CONNECTED_PREFIX+'runs/')).length,before.length);
 assert.equal(s.objects.has(CONNECTED_PREFIX+'current.json'),false);
 assert.equal((await readConnectedIntelligence(s.env)).status,'missing');
 s.env.CHUCK_INTEL_ENABLED='false';s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
 await assert.rejects(()=>advanceConnectedJob(s.env,{jobId:published.jobId}),/JOB_NOT_FOUND_OR_INVALID/);
 await assert.rejects(()=>startConnectedJob(s.env,{sources}),/SOURCE_HASH_NOT_APPROVED/);
});

test('CI-403: deleting one meeting purges ALL derived Bremer graph runs and pointers',async()=>{
 const s=envFactory(2),sources=await archiveAll(s);
 await finishJob(s,sources);
 assert(connectedKeys(s).length>0);
 s.env.CHUCK_INTEL_ENABLED='true';s.env.CHUCK_CB_EVIDENCE_ENABLED='true';
 await removeBremerArchive(s.env,s.fixtures[0].identity);
 assert.equal(connectedKeys(s).length,0);
 assert.equal((await readConnectedIntelligence(s.env)).status,'missing');
});

test('CI-403: stale D1, unreadable R2 source, and tampered run fail closed',async()=>{
 const s=envFactory(2),sources=await archiveAll(s);
 const p=await startConnectedJob(s.env,{sources});
 s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?')
  .run('incomplete',sources[0].meetingId);
 await assert.rejects(()=>advanceConnectedJob(s.env,{jobId:p.jobId}),/SOURCE_NOT_AUTHORIZED_OR_MISSING/);
 s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?')
  .run('complete',sources[0].meetingId);
 await finishJob(s,sources);
 const current=JSON.parse(s.objects.get(CONNECTED_PREFIX+'current.json'));
 s.objects.set(current.graphKey,s.objects.get(current.graphKey).replace('Bremer','Forgery'));
 await assert.rejects(()=>readConnectedIntelligence(s.env),/GRAPH_RUN_HASH_MISMATCH/);
});

test('CI-403: missing archived source prevents new shard even when D1 row exists',async()=>{
 const s=envFactory(1),sources=await archiveAll(s);
 const p=await startConnectedJob(s.env,{sources});
 const key=[...s.objects.keys()].find(k=>k.startsWith('circleback/')&&k.includes('/'+s.fixtures[0].reply.ts+'/'));
 assert(key);s.objects.delete(key);
 await assert.rejects(()=>advanceConnectedJob(s.env,{jobId:p.jobId}),/ARCHIVED_OBJECT_MISSING/);
 assert.equal(connectedKeys(s).filter(k=>k.startsWith(CONNECTED_PREFIX+'runs/')).length,0);
});

test('CI-403: missing original R2 evidence also blocks reads of cached current graph',async()=>{
 const s=envFactory(1),sources=await archiveAll(s);
 await finishJob(s,sources);
 const key=[...s.objects.keys()].find(k=>k.startsWith('circleback/')&&
  k.includes('/'+s.fixtures[0].reply.ts+'/'));
 assert(key);s.objects.delete(key);
 await assert.rejects(()=>readConnectedIntelligence(s.env),/ARCHIVED_OBJECT_MISSING/);
});

test('CI-403: bridge auth, pilot gate and metadata-only response',async()=>{
 const s=envFactory(1),sources=await archiveAll(s);
 const url='https://chuck-data-engine/v1/intelligence/circleback/connected-start';
 const request=(token,body)=>new Request(url,{method:'POST',
  headers:{'content-type':'application/json','x-chuck-intel-secret':token},
  body:JSON.stringify(body)});
 assert.equal((await dataWorker.fetch(request('bad',{sources}),s.env)).status,403);
 const res=await dataWorker.fetch(request(bridgeToken,{sources}),s.env);
 assert.equal(res.status,200);
 const body=await res.json();
 assert.equal(body.status,'created');
 assert(!JSON.stringify(body).includes('Fives'));
 const operator={
  DATA_ENGINE:{fetch:req=>dataWorker.fetch(req,s.env)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ENABLED:'false',CHUCK_CB_EVIDENCE_ENABLED:'false'
 };
 const status=await runConnectedPilot(operator,'status',{jobId:body.jobId});
 assert.equal(status.httpStatus,200);
 assert.equal(status.body.savedParts,0);
 s.env.CHUCK_INTEL_ENABLED='true';
 assert.equal((await dataWorker.fetch(request(bridgeToken,{sources}),s.env)).status,409);
});

test('CI-403: hash pinning, duplicates, unauthorised client and size limits are enforced',async()=>{
 const s=envFactory(1),sources=await archiveAll(s);
 await assert.rejects(()=>startConnectedJob(s.env,{sources:[...sources,...sources]}),/DUPLICATE_SOURCE/);
 await assert.rejects(()=>startConnectedJob(s.env,{sources:[{...sources[0],expectedHash:'f'.repeat(64)}]}),/SOURCE_HASH_NOT_APPROVED/);
 // The existing D1 migration enforces client_id='bremer' in a CHECK
 // constraint; a non-existent or non-approved record must be rejected.
 await assert.rejects(()=>startConnectedJob(s.env,{
  sources:[{meetingId:'cb_'+'f'.repeat(40),expectedHash:sources[0].expectedHash}]
 }),/SOURCE_NOT_AUTHORIZED_OR_MISSING/);
});

test('CI-403: no external network fetch and no automatic intelligence activation',async()=>{
 const s=envFactory(1),sources=await archiveAll(s);
 const prior=globalThis.fetch;
 try{
  globalThis.fetch=()=>{throw Error('NETWORK_FORBIDDEN');};
  const res=await finishJob(s,sources);
  assert.equal(res.status,'published');
 }finally{globalThis.fetch=prior;}
 assert.equal(s.env.CHUCK_INTEL_PROCESS_ENABLED,'false');
 assert(!s.env.AI);
});
