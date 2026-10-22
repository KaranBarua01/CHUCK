import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import clientWorker from '../../chuck-client-intelligence/src/worker.mjs';
import dataWorker from '../src/data-engine-worker.js';
import {runStrategicPilot} from '../../chuck-automation/src/features/intelligence/circlebackCollector.js';
import {listBremerStrategicAssessments,readBremerStrategicAssessment} from '../src/features/intelligence/lynxRead.js';
import {collectBremerEvidence,removeBremerArchive} from '../src/features/intelligence/evidenceArchive.js';
import {startConnectedJob,advanceConnectedJob,CONNECTED_PREFIX} from '../src/features/intelligence/connectedIntelligence.js';
import {startStrategyJob,advanceStrategyJob,strategyJobStatus,readStrategyMemory,
 strategyHistory,readReviewLedger,recordReviewDecision,STRATEGY_PREFIX}
 from '../src/features/intelligence/strategyMemory.js';

const sql=readFileSync(new URL('../migrations/inj-cb-001-evidence-archive.sql',import.meta.url),'utf8');
const workspaceId='T0AGTJJ2562',channelId='C0BMTE5G97D';
const bridgeToken='x'.repeat(64),adminToken='a'.repeat(64);
function fixture(i){
 const rootTs=String(1792077475+i*1000)+'.664159',
  replyTs=String(1792077475+i*1000)+'.790929';
 const identity={workspaceId,channelId,rootTs};
 return {identity,root:{ts:rootTs,user:'U0B4Q20EP71',
  text:'*<https://circleback.ai/meetings/test|*Bremer <> Fives - Introduction*>*'},
  reply:{ts:replyTs,thread_ts:rootTs,user:'U0B4Q20EP71',bot_id:'B0B5ZPWUCBS',
   text:'*Overview*\n• Fives requires aluminum castings, '+(400+i)+' units per year\n'+
    '• Bremer can manufacture aluminum castings'}};
}
function setup(n=2){
 const db=new DatabaseSync(':memory:');db.exec(sql);
 const fixtures=Array.from({length:n},(_,i)=>fixture(i+1));
 const objects=new Map(),failWrites=new Set();
 const bucket={
  async put(key,body){
   if(failWrites.has(key)){failWrites.delete(key);throw Error('R2_WRITE_FAILED');}
   objects.set(key,String(body));return {etag:'mock'};
  },
  async get(key){
   const value=objects.get(key);
   return value===undefined?null:{
    json:async()=>JSON.parse(value),text:async()=>value
   };
  },
  async head(key){return objects.has(key)?{key}:null;},
  async list({prefix,limit=1000}){
   const keys=[...objects.keys()].filter(k=>k.startsWith(prefix)).sort();
   return {objects:keys.slice(0,limit).map(key=>({key})),
    truncated:keys.length>limit};
  },
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])objects.delete(key);}
 };
 const d1={
  prepare(query){return {bind(...params){return{
   first:async()=>db.prepare(query).get(...params),
   all:async()=>({results:db.prepare(query).all(...params)}),
   run:async()=>db.prepare(query).run(...params)
  };}};},
  async batch(stmts){db.exec('BEGIN');
   try{for(const x of stmts)await x.run();db.exec('COMMIT');}
   catch(e){db.exec('ROLLBACK');throw e;}
  }
 };
 const env={
  CHUCK_INTEL_DB:d1,CHUCK_CB_ARCHIVE:bucket,
  CHUCK_CLIENT_INTELLIGENCE:{fetch:req=>clientWorker.fetch(req)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ENABLED:'true',
  CHUCK_CB_EVIDENCE_ENABLED:'true',
  CHUCK_INTEL_PROCESS_ENABLED:'false',
  CHUCK_STRATEGY_PILOT_ENABLED:'false',
  SLACK_BOT_TOKEN:'mock'
 };
 const collector=async url=>{
  const ts=new URL(url).searchParams.get('ts');
  const f=fixtures.find(x=>x.identity.rootTs===ts);
  if(!f)throw Error('BAD_FIXTURE_TS');
  return Response.json({ok:true,messages:[f.root,f.reply],has_more:false,
   response_metadata:{next_cursor:''}});
 };
 const automation={
  DATA_ENGINE:{fetch:req=>dataWorker.fetch(req,env)},
  CHUCK_INTEL_BRIDGE_TOKEN:bridgeToken,
  CHUCK_INTEL_ADMIN_TOKEN:adminToken,
  CHUCK_STRATEGY_PILOT_ENABLED:'false',
  CHUCK_INTEL_ENABLED:'false',
  CHUCK_CB_EVIDENCE_ENABLED:'false',
  CHUCK_INTEL_PROCESS_ENABLED:'false'
 };
 return {db,objects,failWrites,bucket,env,automation,fixtures,collector};
}
async function archive(s){
 const sources=[];
 for(const f of s.fixtures){
  const result=await collectBremerEvidence(s.env,f.identity,{fetchImpl:s.collector});
  const row=s.db.prepare('SELECT id,thread_hash FROM intel_cb_meetings WHERE id=?')
   .get(result.meetingId);
  sources.push({meetingId:row.id,expectedHash:row.thread_hash});
 }
 s.env.CHUCK_INTEL_ENABLED='false';
 s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
 return sources;
}
async function connected(s,sources){
 const job=await startConnectedJob(s.env,{sources});
 for(let n=0;n<50;n++){
  const step=await advanceConnectedJob(s.env,{jobId:job.jobId});
  if(step.status==='published'||step.status==='unchanged')
   return {...step,jobId:job.jobId};
 }
 throw Error('CONNECTED_FIXTURE_TIMEOUT');
}
async function ready(n=2,{selected}={}){
 const s=setup(n),sources=await archive(s);
 const cg=await connected(s,selected??sources);
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='true';
 s.automation.CHUCK_STRATEGY_PILOT_ENABLED='true';
 return {...s,sources,graph:cg};
}
async function finish(s){
 const job=await startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash});
 for(let n=0;n<10;n++){
  const step=await advanceStrategyJob(s.env,{jobId:job.jobId});
  if(step.status==='published'||step.status==='unchanged')
   return {...step,jobId:job.jobId};
 }
 throw Error('STRATEGY_FIXTURE_TIMEOUT');
}
const strategyKeys=s=>[...s.objects.keys()].filter(k=>k.startsWith(STRATEGY_PREFIX));
const getCurrent=s=>JSON.parse(s.objects.get(STRATEGY_PREFIX+'current.json'));
const runBody=s=>JSON.parse(s.objects.get(getCurrent(s).reportKey));
const api=(s,route,body,secret=bridgeToken)=>dataWorker.fetch(new Request(
 'https://chuck-data-engine/v1/intelligence/circleback/strategy-'+route,{
  method:'POST',headers:{'content-type':'application/json',
   'x-chuck-intel-secret':secret},body:JSON.stringify(body)
 }),s.env);
const operator=async(s,route,body)=>{
 const result=await runStrategicPilot(s.automation,route,body);
 return new Response(JSON.stringify(result.body),{status:result.httpStatus,
  headers:{'content-type':'application/json'}});
};

test('SI-503: default OFF rejects start/read even when source graph is archived',async()=>{
 const s=setup(1),sources=await archive(s);
 await connected(s,sources);
 await assert.rejects(()=>startStrategyJob(s.env,{expectedGraphHash:'a'.repeat(64)}),
  /MANUAL_PILOT_DISABLED/);
 assert.equal((await api(s,'read',{})).status,503);
});
test('SI-503: complete two-stage R2 processing, read and exact replay',async()=>{
 const s=await ready(2);
 const start=await startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash});
 assert.equal(start.status,'created');
 assert.equal(start.sourceCount,2);
 assert.equal((await startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash})).status,'resumed');
 const first=await advanceStrategyJob(s.env,{jobId:start.jobId});
 assert.equal(first.status,'assessment_saved');
 assert(first.assessmentCount>0);
 assert.equal((await strategyJobStatus(s.env,{jobId:start.jobId})).assessmentSaved,true);
 assert.equal(s.objects.has(STRATEGY_PREFIX+'current.json'),false);
 const second=await advanceStrategyJob(s.env,{jobId:start.jobId});
 assert.equal(second.status,'published');
 assert.match(second.reportHash,/^[0-9a-f]{64}$/);
 assert.equal((await advanceStrategyJob(s.env,{jobId:start.jobId})).status,'unchanged');
 const meta=await readStrategyMemory(s.env);
 assert.equal(meta.status,'current');
 assert.equal(meta.reportHash,second.reportHash);
 assert.equal(meta.assessmentCount,first.assessmentCount);
 assert.equal(meta.rulebookVersion,'1.1.0');
 assert(meta.items.every(x=>x.approval==='pending_human_review'));
 assert(strategyKeys(s).some(x=>x.startsWith(STRATEGY_PREFIX+'runs/')));
 assert(strategyKeys(s).some(x=>x.startsWith(STRATEGY_PREFIX+'history/')));
 assert(strategyKeys(s).some(x=>x.startsWith(STRATEGY_PREFIX+'jobs/')));
});
test('SI-503: single assessment reads and cited graph evidence stay private',async()=>{
 const s=await ready(1);await finish(s);
 const items=(await readStrategyMemory(s.env)).items;
 assert(items.length>0);
 const id=items[0].id;
 const r=await readStrategyMemory(s.env,{assessmentId:id});
 assert.equal(r.status,'current');assert.equal(r.assessment.id,id);
 assert(r.assessment.evidence.locators.length>0);
 assert(r.assessment.next_action.requires_approval);
 assert.equal(r.review.status,'pending_human_review');
 assert.equal((await readStrategyMemory(s.env,{assessmentId:'asm_'+'f'.repeat(40)})).status,'not_found');
 await assert.rejects(()=>readStrategyMemory(s.env,{assessmentId:'../../private'}),/INVALID_ASSESSMENT_ID/);
});
test('SI-503: historical snapshot entry is scope-restricted and versioned',async()=>{
 const s=await ready(1),published=await finish(s);
 const history=await strategyHistory(s.env);
 assert.equal(history.status,'current');
 assert.equal(history.entries.length,1);
 assert.equal(history.entries[0].jobId,published.jobId);
 assert.equal(history.entries[0].reportHash,published.reportHash);
 assert.equal((await strategyHistory(s.env,{limit:1})).entries.length,1);
 await assert.rejects(()=>strategyHistory(s.env,{limit:500}),/INVALID_HISTORY_LIMIT/);
});
test('SI-503: operator cannot pass caller-authored rulebook or foreign sources',async()=>{
 const s=await ready(1);
 await assert.rejects(()=>startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash,
  policy:{status:'reviewed'}}),/INVALID_OPERATOR_ARGUMENTS/);
 await assert.rejects(()=>startStrategyJob(s.env,{expectedGraphHash:'a'.repeat(64)}),/STALE_GRAPH_HASH/);
 await assert.rejects(()=>advanceStrategyJob(s.env,{jobId:'../../../source'}),/INVALID_JOB_ID/);
 const g=JSON.parse(s.objects.get(CONNECTED_PREFIX+'current.json'));
 const actual=JSON.parse(s.objects.get(g.graphKey));
 const denied=await clientWorker.fetch(new Request('https://chuck-client-intelligence/internal/v1/strategy/assess',{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({graph:actual,rulebook:{rules:[]},override:true})
 }));
 assert.equal(denied.status,200);
 const reported=(await denied.json()).assessments;
 assert.equal(reported.rulebook.version,'1.1.0');
 assert.equal(reported.scope.client_id,'bremer');
});
test('SI-503: incorrect bridge token denied, valid manual bridge works',async()=>{
 const s=await ready(1);
 assert.equal((await api(s,'start',{expectedGraphHash:s.graph.graphHash},'bad')).status,403);
 const opened=await operator(s,'start',{expectedGraphHash:s.graph.graphHash});
 assert.equal(opened.status,200);
 const data=await opened.json();
 assert.equal(data.status,'created');
 assert(!JSON.stringify(data).includes('Fives'));
 assert.equal((await operator(s,'status',{jobId:data.jobId})).status,200);
});
test('SI-503: read-only endpoint cannot mutate; editing flags block process + review',async()=>{
 const s=await ready(1);
 s.env.CHUCK_CB_EVIDENCE_ENABLED='true';
 await assert.rejects(()=>startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash}),
  /MANUAL_PILOT_REQUIRES_ALL_INGESTION_OFF/);
 assert.equal((await api(s,'start',{expectedGraphHash:s.graph.graphHash})).status,409);
 s.automation.CHUCK_INTEL_PROCESS_ENABLED='true';
 await assert.rejects(()=>operator(s,'start',{expectedGraphHash:s.graph.graphHash}),
  /STRATEGY_BRIDGE_REQUIRES_INGESTION_OFF/);
});
test('SI-503: review decisions are append-only, limited to followup approval, and audited',async()=>{
 const s=await ready(1),published=await finish(s);
 const a=(await readStrategyMemory(s.env)).items[0];
 const accepted=await recordReviewDecision(s.env,{
  assessmentId:a.id,expectedReportHash:published.reportHash,
  decision:'approve_followup',reasonCode:'human_verified',
  note:'Follow up after internal evidence review'
 });
 assert.equal(accepted.status,'recorded');
 assert.equal(accepted.approvalScope,'followup_only');
 const second=await recordReviewDecision(s.env,{
  assessmentId:a.id,expectedReportHash:published.reportHash,
  decision:'request_evidence',reasonCode:'needs_information',
  note:'Confirm the current quantities'
 });
 assert.notEqual(second.eventHash,accepted.eventHash);
 const history=await readReviewLedger(s.env,{assessmentId:a.id});
 assert.equal(history.review.eventCount,2);
 assert(history.review.events.every(x=>x.actor==='authorized_admin_token'));
 assert.deepEqual(history.review.events.map(x=>x.decision).sort(),
  ['approve_followup','request_evidence']);
 assert.equal(runBody(s).assessments.find(x=>x.id===a.id).approval,'pending_human_review');
 assert(!JSON.stringify(runBody(s)).includes('approve_followup'));
});
test('SI-503: wrong report, unknown assessment, unsupported decision and extras fail',async()=>{
 const s=await ready(1);await finish(s);
 const item=(await readStrategyMemory(s.env)).items[0];
 const input={
  assessmentId:item.id,expectedReportHash:getCurrent(s).reportHash,
  decision:'approve_followup',reasonCode:'human_verified',note:''
 };
 for(const changes of [
  {expectedReportHash:'f'.repeat(64)},
  {assessmentId:'asm_'+'f'.repeat(40)},
  {decision:'approve_purchase_order'},
  {reasonCode:'executive_approval_granted'},
  {note:'X'.repeat(501)},
  {rulebook:{rules:[]}}
 ]){
  await assert.rejects(()=>recordReviewDecision(s.env,{...input,...changes}),
   /STRATEGIC_MEMORY_/);
 }
 assert.equal((await readReviewLedger(s.env,{assessmentId:item.id})).review.eventCount,0);
});
test('SI-503: tampering an immutable review event makes its ledger unreadable',async()=>{
 const s=await ready(1);await finish(s);
 const item=(await readStrategyMemory(s.env)).items[0],hash=getCurrent(s).reportHash;
 const r=await recordReviewDecision(s.env,{assessmentId:item.id,expectedReportHash:hash,
  decision:'request_evidence',reasonCode:'source_disputed',note:'Review source'});
 const key=STRATEGY_PREFIX+'reviews/'+hash+'/'+item.id+'/'+r.eventHash+'.json';
 const event=JSON.parse(s.objects.get(key));event.note='Forged approval';
 s.objects.set(key,JSON.stringify(event));
 await assert.rejects(()=>readReviewLedger(s.env,{assessmentId:item.id}),
  /TAMPERED_REVIEW_EVENT/);
});
test('SI-503: tampering R2 result hash or checkpoint fails closed before serving',async()=>{
 const s=await ready(1);await finish(s);
 const ptr=getCurrent(s),raw=s.objects.get(ptr.reportKey);
 s.objects.set(ptr.reportKey,raw.replace('reported','forged'));
 await assert.rejects(()=>readStrategyMemory(s.env),/STRATEGY_RUN_TAMPERED/);
 s.objects.set(ptr.reportKey,raw);
 const job=JSON.parse(s.objects.get(STRATEGY_PREFIX+'jobs/'+ptr.jobId+'/manifest.json'));
 job.policy.rulebookHash='f'.repeat(64);
 s.objects.set(STRATEGY_PREFIX+'jobs/'+ptr.jobId+'/manifest.json',JSON.stringify(job));
 await assert.rejects(()=>readStrategyMemory(s.env),/POLICY_CHANGED_RESTART_REQUIRED/);
});
test('SI-503: failed current pointer promotion is retryable without recomputing report',async()=>{
 const s=await ready(1),job=await startStrategyJob(s.env,{expectedGraphHash:s.graph.graphHash});
 assert.equal((await advanceStrategyJob(s.env,{jobId:job.jobId})).status,'assessment_saved');
 const before=strategyKeys(s).filter(x=>x.startsWith(STRATEGY_PREFIX+'runs/'));
 s.failWrites.add(STRATEGY_PREFIX+'current.json');
 await assert.rejects(()=>advanceStrategyJob(s.env,{jobId:job.jobId}),/R2_WRITE_FAILED/);
 assert.equal(s.objects.has(STRATEGY_PREFIX+'current.json'),false);
 assert.equal((await advanceStrategyJob(s.env,{jobId:job.jobId})).status,'published');
 assert.deepEqual(strategyKeys(s).filter(x=>x.startsWith(STRATEGY_PREFIX+'runs/')),before);
});
test('SI-503: source edit invalidates active strategy but retains immutable history',async()=>{
 const s=await ready(1),publish=await finish(s);
 const oldRuns=strategyKeys(s).filter(x=>x.startsWith(STRATEGY_PREFIX+'runs/'));
 assert(oldRuns.length>0);
 s.env.CHUCK_INTEL_ENABLED='true';s.env.CHUCK_CB_EVIDENCE_ENABLED='true';
 s.fixtures[0].reply.text+='\n• Fives needs cylindrical grinding';
 const changed=await collectBremerEvidence(s.env,s.fixtures[0].identity,{fetchImpl:s.collector});
 assert.equal(changed.status,'updated');
 assert.equal(s.objects.has(STRATEGY_PREFIX+'current.json'),false);
 assert.equal(s.objects.has(STRATEGY_PREFIX+'manifest.json'),false);
 assert.deepEqual(strategyKeys(s).filter(x=>x.startsWith(STRATEGY_PREFIX+'runs/')),oldRuns);
 s.env.CHUCK_INTEL_ENABLED='false';s.env.CHUCK_CB_EVIDENCE_ENABLED='false';
 assert.equal((await readStrategyMemory(s.env)).status,'missing');
 await assert.rejects(()=>advanceStrategyJob(s.env,{jobId:publish.jobId}),
  /JOB_NOT_FOUND_OR_INVALID/);
});
test('SI-503: a newly published graph invalidates older strategic current pointer',async()=>{
 // Build graph for ONE pre-archived meeting first, then extend without edits.
 const x=setup(2),sources=await archive(x),one=await connected(x,[sources[0]]);
 x.graph=one;x.env.CHUCK_STRATEGY_PILOT_ENABLED='true';
 await finish(x);
 assert(x.objects.has(STRATEGY_PREFIX+'current.json'));
 const other=await connected(x,sources);
 assert.notEqual(other.graphHash,one.graphHash);
 assert.equal(x.objects.has(STRATEGY_PREFIX+'current.json'),false);
 assert.equal((await readStrategyMemory(x.env)).status,'missing');
});
test('SI-503: source deletion purges ALL historical assessments, reviews and pointers',async()=>{
 const s=await ready(1),p=await finish(s);
 const item=(await readStrategyMemory(s.env)).items[0];
 await recordReviewDecision(s.env,{assessmentId:item.id,
  expectedReportHash:p.reportHash,decision:'reject_followup',
  reasonCode:'not_applicable',note:'Outdated'});
 assert(strategyKeys(s).some(x=>x.includes('/reviews/')));
 s.env.CHUCK_INTEL_ENABLED='true';s.env.CHUCK_CB_EVIDENCE_ENABLED='true';
 await removeBremerArchive(s.env,s.fixtures[0].identity);
 assert.deepEqual(strategyKeys(s),[]);
 assert.equal((await readStrategyMemory(s.env)).status,'missing');
});
test('SI-503: stale D1 or missing raw R2 evidence blocks strategy read',async()=>{
 const s=await ready(1);await finish(s);
 const source=s.db.prepare('SELECT id FROM intel_cb_meetings').get();
 s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?')
  .run('incomplete',source.id);
 await assert.rejects(()=>readStrategyMemory(s.env),/SOURCE_NOT_AUTHORIZED_OR_MISSING/);
 s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?')
  .run('complete',source.id);
 const k=[...s.objects.keys()].find(x=>x.startsWith('circleback/')&&
  x.includes('/'+s.fixtures[0].reply.ts+'/'));
 assert(k);s.objects.delete(k);
 await assert.rejects(()=>readStrategyMemory(s.env),/ARCHIVED_OBJECT_MISSING/);
});
test('SI-503: public Client Worker cannot expose private strategic R2 memory',async()=>{
 const response=await clientWorker.fetch(new Request(
  'https://chuck-client-intelligence/public/strategy', {method:'GET'}));
 assert.equal(response.status,404);
 const s=await ready(1),job=await startStrategyJob(s.env,{
  expectedGraphHash:s.graph.graphHash
 });
 assert.equal((await advanceStrategyJob(s.env,{jobId:job.jobId})).status,'assessment_saved');
 assert(!strategyKeys(s).some(x=>x.endsWith('/public/strategy')));
});
test('SI-503: deterministic no-LLM processing does not invoke public fetch',async()=>{
 const s=await ready(1),old=globalThis.fetch;
 try{
  globalThis.fetch=()=>{throw Error('PUBLIC_NETWORK_DISALLOWED');};
  const result=await finish(s);
  assert.equal(result.status,'published');
 }finally{globalThis.fetch=old;}
 assert.equal(s.env.CHUCK_INTEL_PROCESS_ENABLED,'false');
});

// MI-03: opening LYNX must not require re-enabling the strategic processing pilot.
// The CHUCK LYNX read gate and original source hash checks still apply.
test('MI-03: LYNX reads already-published strategy after manual processing is switched OFF',async()=>{
 const s=await ready(1);await finish(s);
 const published=await readStrategyMemory(s.env);
 assert.equal(published.status,'current');
 assert(published.assessmentCount>0);
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='false';
 await assert.rejects(()=>readStrategyMemory(s.env),/MANUAL_PILOT_DISABLED/);
 s.env.CHUCK_LYNX_READ_ENABLED='true';s.env.CHUCK_LYNX_READ_TOKEN='R'.repeat(50);
 const list=await listBremerStrategicAssessments(s.env);
 assert.equal(list.status,'current');
 assert.equal(list.reportHash,published.reportHash);
 assert.equal(list.assessmentCount,published.assessmentCount);
 const detail=await readBremerStrategicAssessment(s.env,{assessmentId:published.items[0].id});
 assert.equal(detail.status,'current');
 assert.equal(detail.reportHash,published.reportHash);
 assert.equal(detail.assessment.id,published.items[0].id);
 // A viewer still needs the separate enabled read capability and correct token.
 const url='https://chuck-data-engine/v1/lynx/bremer/assessments';
 const fetch=(secret)=>dataWorker.fetch(new Request(url,{method:'POST',
  headers:{'content-type':'application/json','x-chuck-lynx-read-token':secret},body:'{}'
 }),s.env);
 assert.equal((await fetch('wrong')).status,404);
 assert.equal((await fetch('R'.repeat(50))).status,200);
 s.env.CHUCK_LYNX_READ_ENABLED='false';
 assert.equal((await fetch('R'.repeat(50))).status,404);
});

test('MI-03: source revocation still blocks LYNX strategic readers with manual pilot OFF',async()=>{
 const s=await ready(1);await finish(s);
 s.env.CHUCK_STRATEGY_PILOT_ENABLED='false';
 s.env.CHUCK_LYNX_READ_ENABLED='true';s.env.CHUCK_LYNX_READ_TOKEN='R'.repeat(50);
 const source=s.db.prepare('SELECT id FROM intel_cb_meetings').get();
 s.db.prepare('UPDATE intel_cb_meetings SET completeness=? WHERE id=?')
  .run('incomplete',source.id);
 const url='https://chuck-data-engine/v1/lynx/bremer/assessments';
 const response=await dataWorker.fetch(new Request(url,{method:'POST',headers:{
  'content-type':'application/json','x-chuck-lynx-read-token':'R'.repeat(50)
 },body:'{}'}),s.env);
 assert.equal(response.status,503);
 assert(!JSON.stringify(await response.json()).includes('Fives'));
});
