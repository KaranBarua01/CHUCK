/**
 * CI-403: private, resumable, source-authorized Connected Intelligence in R2.
 * Manual Bremer-only pilot: no new database, queue, public route or AI.
 * All operator input is limited to previously archived, hash-pinned meetings.
 */
import {intelDb,sha256} from './store.js';
import {assembleArchivedBremerInput,processArchivedBremerIntelligence} from './processedIntelligence.js';
import {validateIntelligence} from '../../../../shared/intelligence-contract/v1/index.mjs';
import {validateConnectedGraph} from '../../../../shared/connected-contract/v1/graph-validator.mjs';
import {GRAPH_VERSION} from '../../../../chuck-client-intelligence/src/connected/linker.mjs';
import {DEFAULT_IDENTITY_REGISTRY} from '../../../../chuck-client-intelligence/src/connected/registry.mjs';
import {DEFAULT_REGISTRY} from '../../../../chuck-client-intelligence/src/intelligence/registry.mjs';

export const CONNECTED_PREFIX='intelligence/connected/v1/bremer/';
const HEX=/^[0-9a-f]{64}$/;
const MEETING=/^cb_[0-9a-f]{40}$/;
const JOB=/^cg_[0-9a-f]{40}$/;
const MAX_MEETINGS=50;
const SHARD_SIZE=4;
const MAX_REQUEST_BYTES=2_400_000;
const SOURCE_TABLE='intel_cb_meetings';
const fail=reason=>{throw Error('CONNECTED_PERSIST_'+reason);};
const rulebook=async()=>({
 graphVersion:GRAPH_VERSION,
 identityVersion:DEFAULT_IDENTITY_REGISTRY.version,
 identityHash:await sha256(JSON.stringify(DEFAULT_IDENTITY_REGISTRY)),
 detailedVersion:DEFAULT_REGISTRY.version
});
const bucket=env=>{
 const b=env?.CHUCK_CB_ARCHIVE;
 if(!b?.get||!b?.put||!b?.head||!b?.list||!b?.delete)fail('R2_UNAVAILABLE');
 return b;
};
const keyFor=(id,suffix)=>CONNECTED_PREFIX+'jobs/'+id+'/'+suffix;
const runKey=hash=>CONNECTED_PREFIX+'runs/'+hash+'.json';
const manifestKey=id=>keyFor(id,'manifest.json');
const currentKey=CONNECTED_PREFIX+'current.json';
const policyKey=CONNECTED_PREFIX+'manifest.json';
const header={httpMetadata:{contentType:'application/json'}};
function validateSource(raw){
 if(!raw||typeof raw!=='object'||!MEETING.test(String(raw.meetingId||''))||
  !HEX.test(String(raw.expectedHash||'')))fail('INVALID_SOURCE_SELECTION');
 return {meetingId:raw.meetingId,expectedHash:raw.expectedHash};
}
function flagsOff(env){
 if(String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||
    String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')
  fail('PILOT_REQUIRES_INGESTION_DISABLED');
}
async function rowFor(env,id){
 const db=intelDb(env);
 const row=await db.prepare(
  'SELECT id,workspace_id,channel_id,root_ts,client_id,thread_hash,source_version,completeness FROM '+SOURCE_TABLE+' WHERE id=?'
 ).bind(id).first();
 if(!row||row.id!==id||row.client_id!=='bremer'||
  row.channel_id!=='C0BMTE5G97D'||row.completeness!=='complete'||
  !/^T[A-Z0-9]+$/.test(String(row.workspace_id||''))||
  !/^\d{9,13}\.\d{1,9}$/.test(String(row.root_ts||''))||
  !HEX.test(String(row.thread_hash||''))||
  !Number.isSafeInteger(row.source_version)||row.source_version<1)
  fail('SOURCE_NOT_AUTHORIZED_OR_MISSING');
 return row;
}
async function assertCurrentSources(env,sources){
 for(const source of sources){
  const row=await rowFor(env,source.meetingId);
  if(row.thread_hash!==source.expectedHash||row.source_version!==source.sourceVersion)
   fail('SOURCE_CHANGED_RESTART_REQUIRED');
 }
}
async function putJson(b,key,data){
 await b.put(key,JSON.stringify(data),header);
}
async function getJson(b,key){
 const obj=await b.get(key);
 if(!obj)return null;
 try{return await obj.json();}catch{fail('INVALID_R2_JSON');}
}
async function verifyJob(b,jobId){
 if(!JOB.test(String(jobId||'')))fail('INVALID_JOB_ID');
 const manifest=await getJson(b,manifestKey(jobId));
 if(manifest?.schema!=='CHUCK_CONNECTED_JOB/v1'||manifest.clientId!=='bremer'||
  manifest.jobId!==jobId||!Array.isArray(manifest.sources)||
  !manifest.sources.length||manifest.sources.length>MAX_MEETINGS||
  manifest.sources.some(s=>!MEETING.test(String(s?.meetingId||''))||
   !HEX.test(String(s?.expectedHash||''))||
   !Number.isSafeInteger(s?.sourceVersion)||s.sourceVersion<1))
  fail('JOB_NOT_FOUND_OR_INVALID');
 const keys=manifest.sources.map(s=>s.meetingId);
 if(new Set(keys).size!==keys.length||keys.some((k,i)=>i&&k<keys[i-1]))
  fail('JOB_MANIFEST_ORDER_INVALID');
 if(JSON.stringify(manifest.rulebook)!==JSON.stringify(await rulebook()))
  fail('RULESET_CHANGED_RESTART_REQUIRED');
 const digest=await sha256(JSON.stringify({sources:manifest.sources,rulebook:manifest.rulebook}));
 if(jobId!=='cg_'+digest.slice(0,40))fail('JOB_MANIFEST_TAMPERED');
 return manifest;
}
async function readVerifiedDetailed(env,source){
 const row=await rowFor(env,source.meetingId);
 if(row.thread_hash!==source.expectedHash||row.source_version!==source.sourceVersion)
  fail('SOURCE_CHANGED_RESTART_REQUIRED');
 // Verify archive against exact current D1 rows and message fingerprints.
 // Automatic Slack fetch is NEVER used.
 await assembleArchivedBremerInput(env,{
  workspaceId:row.workspace_id,channelId:row.channel_id,rootTs:row.root_ts,
  expectedHash:source.expectedHash
 });
 // Explicit operator-approved, hash-pinned detailed processing. Unchanged
 // runs are reused and all output scopes/versions validated by that module.
 const processed=await processArchivedBremerIntelligence(env,{
  workspaceId:row.workspace_id,channelId:row.channel_id,rootTs:row.root_ts,
  expectedHash:source.expectedHash
 });
 const doc=await getJson(bucket(env),processed.processedKey);
 const valid=validateIntelligence(doc);
 if(!valid.ok||doc.scope.client_id!=='bremer'||doc.scope.visibility!=='client_private'||
  doc.source.record_id!==row.id||doc.source.source_hash!==row.thread_hash||
  doc.source.source_version!==row.source_version)
  fail('DETAILED_OUTPUT_INVALID');
 await assertCurrentSources(env,[source]);
 return doc;
}
function expectedGraphs(graph,sources){
 const v=validateConnectedGraph(graph);
 if(!v.ok||graph.scope.client_id!=='bremer'||graph.scope.visibility!=='client_private'||
  graph.processing.method!=='deterministic'||graph.sources.length!==sources.length)
  fail('GRAPH_VALIDATION_FAILED');
 const index=new Map(graph.sources.map(x=>[x.record_id,x]));
 for(const s of sources){
  const found=index.get(s.meetingId);
  if(!found||found.source_hash!==s.expectedHash||
   found.source_version!==s.sourceVersion)fail('GRAPH_SOURCE_MANIFEST_MISMATCH');
 }
 return graph;
}
async function invokeClient(env,path,data,sources){
 const service=env?.CHUCK_CLIENT_INTELLIGENCE;
 if(!service?.fetch)fail('PRIVATE_ENGINE_MISSING');
 const body=JSON.stringify(data);
 if(new TextEncoder().encode(body).length>MAX_REQUEST_BYTES)
  fail('PRIVATE_ENGINE_INPUT_TOO_LARGE_SPLIT_SELECTION');
 const result=await service.fetch(new Request(
  'https://chuck-client-intelligence/internal/v1/connected/'+path,
  {method:'POST',headers:{'content-type':'application/json'},body}));
 if(!result?.ok)fail('PRIVATE_ENGINE_HTTP_ERROR');
 let payload;
 try{payload=await result.json();}catch{fail('PRIVATE_ENGINE_RESPONSE_INVALID');}
 if(payload?.ok!==true||!payload.graph)fail('PRIVATE_ENGINE_REJECTED');
 return expectedGraphs(payload.graph,sources);
}
async function saveGraph(b,graph){
 const encoded=JSON.stringify(graph),hash=await sha256(encoded),key=runKey(hash);
 // Content address prevents duplicate history objects and supports replay.
 if(!await b.head(key))await b.put(key,encoded,header);
 return {key,hash};
}
async function verifiedGraph(b,ref,sources){
 if(!ref||!HEX.test(String(ref.hash||''))||ref.key!==runKey(ref.hash))
  fail('BAD_GRAPH_REFERENCE');
 const obj=await b.get(ref.key);
 if(!obj)fail('MISSING_GRAPH_RUN');
 const content=await obj.text();
 if(await sha256(content)!==ref.hash)fail('GRAPH_RUN_HASH_MISMATCH');
 let graph;
 try{graph=JSON.parse(content);}catch{fail('GRAPH_RUN_INVALID_JSON');}
 return expectedGraphs(graph,sources);
}
async function partAt(b,id,index){
 return getJson(b,keyFor(id,'parts/'+index+'.json'));
}
function planParts(sources){
 const parts=[];
 for(let index=0;index<sources.length;index+=SHARD_SIZE)
  parts.push(sources.slice(index,index+SHARD_SIZE));
 return parts;
}
function partSources(parts,index){
 return parts.slice(0,index+1).flat();
}
async function checkedPart(b,id,index,sources){
 const ref=await partAt(b,id,index);
 if(!ref)return null;
 return {ref,graph:await verifiedGraph(b,ref,sources)};
}
async function checkedFold(b,id,index,sources){
 const ref=await getJson(b,keyFor(id,'fold/'+index+'.json'));
 if(!ref)return null;
 return {ref,graph:await verifiedGraph(b,ref,sources)};
}
export async function startConnectedJob(env,input){
 flagsOff(env);
 const raw=input?.sources;
 if(!Array.isArray(raw)||!raw.length||raw.length>MAX_MEETINGS)
  fail('INVALID_SOURCE_COUNT');
 const items=raw.map(validateSource).sort((a,b)=>a.meetingId.localeCompare(b.meetingId));
 if(new Set(items.map(s=>s.meetingId)).size!==items.length)fail('DUPLICATE_SOURCE');
 const sources=[];
 for(const s of items){
  const row=await rowFor(env,s.meetingId);
  if(row.thread_hash!==s.expectedHash)fail('SOURCE_HASH_NOT_APPROVED');
  sources.push({...s,sourceVersion:row.source_version});
 }
 // No authorization of a broader source inventory: ONLY selected meetings.
 const selectedRulebook=await rulebook();
 const digest=await sha256(JSON.stringify({sources,rulebook:selectedRulebook}));
 const jobId='cg_'+digest.slice(0,40),b=bucket(env),key=manifestKey(jobId);
 const existing=await getJson(b,key);
 if(existing){
  await verifyJob(b,jobId);
  await assertCurrentSources(env,sources);
  return {ok:true,status:'resumed',jobId,sourceCount:sources.length,
   partCount:planParts(sources).length};
 }
 await assertCurrentSources(env,sources);
 await putJson(b,key,{schema:'CHUCK_CONNECTED_JOB/v1',jobId,clientId:'bremer',
  sources,rulebook:selectedRulebook,contractVersion:'1.0.0'});
 return {ok:true,status:'created',jobId,sourceCount:sources.length,
  partCount:planParts(sources).length};
}
export async function advanceConnectedJob(env,input){
 flagsOff(env);
 const job=await verifyJob(bucket(env),input?.jobId);
 const b=bucket(env),parts=planParts(job.sources);
 await assertCurrentSources(env,job.sources);
 // A separate request per shard. Store only hash-pinned references in
 // checkpoints; no entire meeting body in queues, checkpoints or D1.
 for(let i=0;i<parts.length;i++){
  if(await checkedPart(b,job.jobId,i,parts[i]))continue;
  const docs=[];
  for(const s of parts[i])docs.push(await readVerifiedDetailed(env,s));
  await assertCurrentSources(env,job.sources);
  const graph=await invokeClient(env,'graph',{documents:docs},parts[i]);
  await assertCurrentSources(env,job.sources);
  const ref=await saveGraph(b,graph);
  await assertCurrentSources(env,job.sources);
  await putJson(b,keyFor(job.jobId,'parts/'+i+'.json'),ref);
  return {ok:true,status:'part_saved',jobId:job.jobId,
   completedParts:i+1,totalParts:parts.length,next:'advance'};
 }
 // Fold two private graph snapshots at a time. Each merge re-evaluates
 // cross-shard identity review and quantitative discrepancy candidates.
 for(let i=1;i<parts.length;i++){
  const covered=partSources(parts,i);
  if(await checkedFold(b,job.jobId,i,covered))continue;
  const before=i===1
   ?(await checkedPart(b,job.jobId,0,parts[0])).graph
   :(await checkedFold(b,job.jobId,i-1,partSources(parts,i-1))).graph;
  const after=(await checkedPart(b,job.jobId,i,parts[i])).graph;
  const graph=await invokeClient(env,'merge',{graphs:[before,after]},covered);
  await assertCurrentSources(env,job.sources);
  const ref=await saveGraph(b,graph);
  await assertCurrentSources(env,job.sources);
  await putJson(b,keyFor(job.jobId,'fold/'+i+'.json'),ref);
  return {ok:true,status:'fold_saved',jobId:job.jobId,
   mergedParts:i+1,totalParts:parts.length,next:'advance'};
 }
 const final=parts.length===1
  ?await checkedPart(b,job.jobId,0,parts[0])
  :await checkedFold(b,job.jobId,parts.length-1,job.sources);
 if(!final)fail('FINAL_GRAPH_MISSING');
 await assertCurrentSources(env,job.sources);
 const current=await getJson(b,currentKey);
 if(current?.graphHash===final.ref.hash&&current.jobId===job.jobId){
  await assertCurrentSources(env,job.sources);
  return {ok:true,status:'unchanged',jobId:job.jobId,graphHash:final.ref.hash,
   sourceCount:job.sources.length,coverage:final.graph.processing.coverage};
 }
 const pointer={schema:'CHUCK_CONNECTED_CURRENT/v1',clientId:'bremer',
  jobId:job.jobId,graphKey:final.ref.key,graphHash:final.ref.hash,
  sources:job.sources,rulesetVersion:final.graph.processing.ruleset_version,
  registryVersion:final.graph.identity.registry_version};
 await assertCurrentSources(env,job.sources);
 await putJson(b,policyKey,pointer);
 await assertCurrentSources(env,job.sources);
 // Last write is current pointer. Readers ALWAYS recheck current D1 sources.
 // New canonical graph supersedes any previous strategy assessment.
 // Clear live pointers before committing the new graph; historical records
 // remain private audit artifacts subject to later source revocation.
 if(current?.graphHash!==final.ref.hash){
  const strategy='intelligence/strategy/v1/bremer/';
  await b.delete([strategy+'current.json',strategy+'manifest.json']);
  for(let page=0;page<30;page++){
   const found=await b.list({prefix:strategy+'jobs/',limit:1000});
   const keys=(found.objects||[]).map(x=>x.key);
   if(!keys.length)break;
   await b.delete(keys);
   if(page===29)fail('STRATEGY_JOB_INVALIDATION_INCOMPLETE');
  }
 }
 await putJson(b,currentKey,pointer);
 return {ok:true,status:'published',jobId:job.jobId,graphHash:final.ref.hash,
  sourceCount:job.sources.length,coverage:final.graph.processing.coverage};
}
async function readCurrent(env){
 const b=bucket(env),pointer=await getJson(b,currentKey);
 if(!pointer)return null;
 if(pointer.schema!=='CHUCK_CONNECTED_CURRENT/v1'||pointer.clientId!=='bremer'||
  !JOB.test(String(pointer.jobId||''))||!HEX.test(String(pointer.graphHash||''))||
  pointer.graphKey!==runKey(pointer.graphHash)||!Array.isArray(pointer.sources))
  fail('CURRENT_POINTER_INVALID');
 const job=await verifyJob(b,pointer.jobId);
 if(JSON.stringify(pointer.sources)!==JSON.stringify(job.sources))
  fail('CURRENT_POINTER_MANIFEST_MISMATCH');
 await assertCurrentSources(env,job.sources);
 // Verify source evidence is still present and authorized, not merely its
 // stale D1 index. Original archive remains source of truth.
 for(const item of job.sources){
  const row=await rowFor(env,item.meetingId);
  await assembleArchivedBremerInput(env,{
   workspaceId:row.workspace_id,channelId:row.channel_id,
   rootTs:row.root_ts,expectedHash:item.expectedHash
  });
 }
 const graph=await verifiedGraph(b,{key:pointer.graphKey,hash:pointer.graphHash},job.sources);
 await assertCurrentSources(env,job.sources);
 return {pointer,graph};
}
// SI-503: expose VERIFIED, current graph only to trusted Data Engine code.
 // No raw graph is added to the operator HTTP read endpoint.
export async function loadAuthorizedConnectedGraph(env){
 return readCurrent(env);
}
export async function readConnectedIntelligence(env,input={}){
 const selected=await readCurrent(env);
 if(!selected)return {ok:true,status:'missing'};
 const {pointer,graph}=selected;
 if(!input?.entityId)return {ok:true,status:'current',jobId:pointer.jobId,
  graphHash:pointer.graphHash,sourceCount:pointer.sources.length,
  coverage:graph.processing.coverage,processingStatus:graph.processing.status};
 const entityId=String(input.entityId);
 if(!/^(cid|pid)_[a-f0-9]{40}$/.test(entityId))fail('INVALID_ENTITY_ID');
 const entity=graph.nodes.find(n=>n.id===entityId&&n.kind==='entity');
 if(!entity)return {ok:true,status:'not_found',entityId};
 const edges=graph.edges.filter(e=>e.from===entityId||e.to===entityId).slice(0,100);
 const ids=new Set([entityId,...edges.flatMap(e=>[e.from,e.to])]);
 const claims=graph.claims.filter(c=>c.subject_id===entityId).slice(0,100);
 const relatedNodes=graph.nodes.filter(n=>ids.has(n.id)).slice(0,125);
 return {ok:true,status:'current',jobId:pointer.jobId,graphHash:pointer.graphHash,
  entity,relatedNodes,edges,claims,truncated:edges.length>=100||claims.length>=100};
}
export async function connectedJobStatus(env,input={}){
 const job=await verifyJob(bucket(env),input.jobId);
 await assertCurrentSources(env,job.sources);
 const b=bucket(env),parts=planParts(job.sources);
 let savedParts=0,folds=0;
 for(let i=0;i<parts.length;i++)if(await checkedPart(b,job.jobId,i,parts[i]))
  savedParts++;
 for(let i=1;i<parts.length;i++)if(await checkedFold(b,job.jobId,i,partSources(parts,i)))
  folds++;
 const pointer=await getJson(b,currentKey);
 return {ok:true,jobId:job.jobId,savedParts,totalParts:parts.length,
  folds,requiredFolds:Math.max(0,parts.length-1),
  published:pointer?.jobId===job.jobId};
}
export async function purgeConnectedIntelligence(env){
 const b=bucket(env);
 // Source authorization revocation invalidates the WHOLE Bremer graph:
 // no partial graph may keep deleted meeting-derived relationships.
 let total=0;
 for(let i=0;i<200;i++){
  const page=await b.list({prefix:CONNECTED_PREFIX,limit:1000});
  const keys=(page.objects||[]).map(x=>x.key);
  if(!keys.length)return total;
  await b.delete(keys);
  total+=keys.length;
 }
 fail('CONNECTED_PURGE_INCOMPLETE');
}
