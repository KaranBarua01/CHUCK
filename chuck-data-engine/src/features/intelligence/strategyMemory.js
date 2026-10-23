/**
 * SI-503 — Private Bremer strategic memory, controlled pilot orchestration.
 *
 * Storage-only Data Engine module: all strategic reasoning runs in the
 * EXISTING private Client Intelligence Worker; all current graph reads are
 * hash/version/evidence authorized by CI-403. No AI, cron, background jobs,
 * public R2 URLs, Slack mutations or D1 schema changes.
 */
import {sha256} from './store.js';
import {loadAuthorizedConnectedGraph} from './connectedIntelligence.js';
import {validateStrategicAssessments} from '../../../../shared/strategy-contract/v1/assessment-validator.mjs';
import {SI502_STRATEGIC_RULEBOOK} from '../../../../chuck-client-intelligence/src/strategy/decision-rules.mjs';
import {ASSESSMENT_VERSION} from '../../../../chuck-client-intelligence/src/strategy/assessments.mjs';
import {STRATEGIC_ENGINE_VERSION} from '../../../../chuck-client-intelligence/src/strategy/evaluator.mjs';
import {PRIORITY_VERSION} from '../../../../chuck-client-intelligence/src/strategy/priorities.mjs';
import {TEMPLATE_VERSION} from '../../../../chuck-client-intelligence/src/strategy/templates.mjs';

export const STRATEGY_PREFIX='intelligence/strategy/v1/bremer/';
const HEX=/^[0-9a-f]{64}$/;
const JOB=/^sj_[0-9a-f]{40}$/;
const ASSESSMENT=/^asm_[0-9a-f]{40}$/;
const MAX_WORKER_BYTES=2_400_000;
const MAX_SNAPSHOT_BYTES=2_400_000;
const MAX_HISTORY_SCAN=75;
const MAX_REVIEW_EVENTS=100;
const HEADER={httpMetadata:{contentType:'application/json'}};
const fail=code=>{throw Error('STRATEGIC_MEMORY_'+code);};
const encode=x=>JSON.stringify(x);
const bkt=env=>{
 const b=env?.CHUCK_CB_ARCHIVE;
 if(!b?.get||!b?.put||!b?.head||!b?.delete||!b?.list)fail('ARCHIVE_UNAVAILABLE');
 return b;
};
const statusFlag=env=>String(env?.CHUCK_STRATEGY_PILOT_ENABLED||'').toLowerCase()==='true';
function requirePilot(env,{mutate=false}={}){
 if(!statusFlag(env))fail('MANUAL_PILOT_DISABLED');
 if(mutate&&(String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||
  String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true'||
  String(env?.CHUCK_INTEL_PROCESS_ENABLED||'').toLowerCase()==='true'))
  fail('MANUAL_PILOT_REQUIRES_ALL_INGESTION_OFF');
}
const currentKey=STRATEGY_PREFIX+'current.json';
const policyKey=STRATEGY_PREFIX+'manifest.json';
const jobRoot=id=>STRATEGY_PREFIX+'jobs/'+id+'/';
const jobKey=id=>jobRoot(id)+'manifest.json';
const partKey=id=>jobRoot(id)+'assessment.json';
const runKey=hash=>STRATEGY_PREFIX+'runs/'+hash+'.json';
const historyKey=id=>STRATEGY_PREFIX+'history/'+id+'.json';
const reviewPrefix=(hash,id)=>STRATEGY_PREFIX+'reviews/'+hash+'/'+id+'/';
const hex=x=>typeof x==='string'&&HEX.test(x);
const validJob=x=>typeof x==='string'&&JOB.test(x);
const validAssessment=x=>typeof x==='string'&&ASSESSMENT.test(x);
const assertKeys=(obj,permitted)=>{
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||
    Object.keys(obj).some(x=>!permitted.includes(x)))fail('INVALID_OPERATOR_ARGUMENTS');
};
async function getJson(b,key){
 const object=await b.get(key);
 if(!object)return null;
 try{return await object.json();}catch{fail('CORRUPT_R2_JSON');}
}
async function putJson(b,key,value){await b.put(key,encode(value),HEADER);}
async function policy(){
 return {
  strategyVersion:ASSESSMENT_VERSION,
  evaluationVersion:STRATEGIC_ENGINE_VERSION,
  rulebookVersion:SI502_STRATEGIC_RULEBOOK.version,
  rulebookHash:await sha256(encode(SI502_STRATEGIC_RULEBOOK)),
  priorityVersion:PRIORITY_VERSION,
  templateVersion:TEMPLATE_VERSION
 };
}
function safeSources(pointer){
 if(!Array.isArray(pointer?.sources)||pointer.sources.length<1||
    pointer.sources.length>50||
    pointer.sources.some(s=>typeof s.meetingId!=='string'||
     !/^cb_[0-9a-f]{40}$/.test(s.meetingId)||!hex(s.expectedHash)||
     !Number.isSafeInteger(s.sourceVersion)||s.sourceVersion<1))
  fail('INVALID_GRAPH_SOURCE_MANIFEST');
 return pointer.sources;
}
async function authorizedGraph(env){
 const source=await loadAuthorizedConnectedGraph(env);
 if(!source)fail('NO_VERIFIED_CONNECTED_GRAPH');
 const {pointer,graph}=source;
 if(!hex(pointer.graphHash)||graph.scope.client_id!=='bremer'||
  graph.scope.visibility!=='client_private'||!/^cg_[0-9a-f]{40}$/.test(pointer.jobId))
  fail('GRAPH_NOT_AUTHORIZED');
 const sources=safeSources(pointer);
 if(sources.length!==graph.sources.length)fail('GRAPH_SOURCE_COUNT_MISMATCH');
 // The connected reader verifies the pinned D1 rows and original archive.
 return {pointer,graph,sources};
}
function same(a,b){return encode(a)===encode(b);}
async function verifyJob(b,id){
 if(!validJob(id))fail('INVALID_JOB_ID');
 const item=await getJson(b,jobKey(id));
 if(item?.schema!=='CHUCK_STRATEGIC_JOB/v1'||item.clientId!=='bremer'||
    item.jobId!==id||!hex(item.graphHash)||!/^cg_[0-9a-f]{40}$/.test(item.graphJobId))
  fail('JOB_NOT_FOUND_OR_INVALID');
 const expected=await policy();
 if(!same(item.policy,expected))fail('POLICY_CHANGED_RESTART_REQUIRED');
 if(!Array.isArray(item.sources)||item.sources.length<1||item.sources.length>50)
  fail('INVALID_JOB_SOURCES');
 const digest=await sha256(encode({
  graphHash:item.graphHash,graphJobId:item.graphJobId,
  sources:item.sources,policy:item.policy
 }));
 if(id!=='sj_'+digest.slice(0,40))fail('JOB_MANIFEST_TAMPERED');
 return item;
}
function assertJobCurrent(job,current){
 if(job.graphHash!==current.pointer.graphHash||
  job.graphJobId!==current.pointer.jobId||
  !same(job.sources,current.sources))
  fail('GRAPH_CHANGED_RESTART_REQUIRED');
}
function verifyAssessmentShape(report,graph,current,expectedPolicy){
 const v=validateStrategicAssessments(report);
 if(!v.ok)fail('INVALID_ASSESSMENT_CONTRACT');
 if(report.scope.client_id!=='bremer'||report.scope.visibility!=='client_private'||
   !same(report.scope,graph.scope)||
   report.graph.hash!==current.pointer.graphHash||
   report.graph.identity_hash!==graph.identity.snapshot_hash||
   report.graph.version!==graph.contract_version||
   report.graph.processing_status!==graph.processing.status||
   report.policy.priority_version!==expectedPolicy.priorityVersion||
   report.policy.template_version!==expectedPolicy.templateVersion||
   report.rulebook.version!==expectedPolicy.rulebookVersion||
   report.rulebook.hash!==expectedPolicy.rulebookHash||
   report.contract_version!==expectedPolicy.strategyVersion||
   report.evaluation.version!==expectedPolicy.evaluationVersion)
  fail('ASSESSMENT_SCOPE_OR_POLICY_MISMATCH');
 const graphSources=graph.sources.map(s=>({
  record_id:s.record_id,source_hash:s.source_hash,source_version:s.source_version
 }));
 if(!same(report.graph.sources,graphSources)||
  !same(report.graph.sources,current.sources.map(s=>({
   record_id:s.meetingId,source_hash:s.expectedHash,source_version:s.sourceVersion
  }))))fail('ASSESSMENT_SOURCES_MISMATCH');
 return report;
}
// This asynchronous validation must run both before writing and after reading.
async function verifiedAssessment(report,graph,current,expectedPolicy){
 verifyAssessmentShape(report,graph,current,expectedPolicy);
 if(report.graph.hash!==await sha256(encode(graph)))
  fail('ASSESSMENT_GRAPH_HASH_MISMATCH');
 return report;
}
async function invokePrivateStrategy(env,graph,current,policyValue){
 const service=env?.CHUCK_CLIENT_INTELLIGENCE;
 if(!service?.fetch)fail('PRIVATE_CLIENT_WORKER_MISSING');
 const body=encode({graph});
 if(new TextEncoder().encode(body).length>MAX_WORKER_BYTES)
  fail('GRAPH_TOO_LARGE_SPLIT_APPROVED_MEETING_SELECTION');
 const response=await service.fetch(new Request(
  'https://chuck-client-intelligence/internal/v1/strategy/assess',{
   method:'POST',headers:{'content-type':'application/json'},body
  }));
 if(!response?.ok)fail('PRIVATE_STRATEGY_WORKER_REJECTED');
 let decoded;
 try{decoded=await response.json();}catch{fail('PRIVATE_STRATEGY_RESPONSE_INVALID');}
 if(decoded?.ok!==true||!decoded.assessments)
  fail('PRIVATE_STRATEGY_RESPONSE_MISSING');
 return verifiedAssessment(decoded.assessments,graph,current,policyValue);
}
async function writeRun(b,report){
 const raw=encode(report),byteCount=new TextEncoder().encode(raw).byteLength;
 if(byteCount>MAX_SNAPSHOT_BYTES)fail('ASSESSMENT_TOO_LARGE_SPLIT_INPUT');
 const hash=await sha256(raw),key=runKey(hash);
 if(!await b.head(key))await b.put(key,raw,HEADER);
 return {key,hash};
}
async function readRun(b,ref,graph,current,policyValue){
 if(!ref||!hex(ref.hash)||ref.key!==runKey(ref.hash))fail('INVALID_RUN_REFERENCE');
 const object=await b.get(ref.key);
 if(!object)fail('MISSING_STRATEGY_RUN');
 const raw=await object.text();
 if(new TextEncoder().encode(raw).byteLength>MAX_SNAPSHOT_BYTES)
  fail('OVERSIZED_STRATEGY_RUN');
 if(await sha256(raw)!==ref.hash)fail('STRATEGY_RUN_TAMPERED');
 let report;
 try{report=JSON.parse(raw);}catch{fail('BAD_STRATEGY_RUN_JSON');}
 return verifiedAssessment(report,graph,current,policyValue);
}
async function checkedPart(b,job,current){
 const ref=await getJson(b,partKey(job.jobId));
 if(!ref)return null;
 const report=await readRun(b,ref,current.graph,current,job.policy);
 return {ref,report};
}
export async function startStrategyJob(env,input={}){
 requirePilot(env,{mutate:true});
 assertKeys(input,['expectedGraphHash']);
 if(!hex(input.expectedGraphHash))fail('EXPLICIT_CURRENT_GRAPH_HASH_REQUIRED');
 const current=await authorizedGraph(env);
 if(input.expectedGraphHash!==current.pointer.graphHash)fail('STALE_GRAPH_HASH');
 const approvedPolicy=await policy();
 const spec={graphHash:current.pointer.graphHash,
  graphJobId:current.pointer.jobId,sources:current.sources,policy:approvedPolicy};
 const digest=await sha256(encode(spec));
 const jobId='sj_'+digest.slice(0,40),b=bkt(env);
 const previous=await getJson(b,jobKey(jobId));
 if(previous){
  await verifyJob(b,jobId);
  return {ok:true,status:'resumed',jobId,graphHash:spec.graphHash,
   sourceCount:current.sources.length};
 }
 await putJson(b,jobKey(jobId),{
  schema:'CHUCK_STRATEGIC_JOB/v1',clientId:'bremer',jobId,...spec
 });
 return {ok:true,status:'created',jobId,graphHash:spec.graphHash,
  sourceCount:current.sources.length};
}
export async function advanceStrategyJob(env,input={}){
 requirePilot(env,{mutate:true});
 assertKeys(input,['jobId']);
 const b=bkt(env),job=await verifyJob(b,input.jobId);
 const current=await authorizedGraph(env);
 assertJobCurrent(job,current);
 let part=await checkedPart(b,job,current);
 if(!part){
  const result=await invokePrivateStrategy(env,current.graph,current,job.policy);
  // Revalidate current archive BEFORE any durable checkpoint write.
  const verified=await authorizedGraph(env);
  assertJobCurrent(job,verified);
  const ref=await writeRun(b,result);
  const again=await authorizedGraph(env);
  assertJobCurrent(job,again);
  await putJson(b,partKey(job.jobId),ref);
  return {ok:true,status:'assessment_saved',jobId:job.jobId,
   graphHash:job.graphHash,assessmentCount:result.assessments.length,next:'advance'};
 }
 const existing=await getJson(b,currentKey);
 if(existing?.jobId===job.jobId&&existing?.reportHash===part.ref.hash){
  return {ok:true,status:'unchanged',jobId:job.jobId,
   reportHash:part.ref.hash,assessmentCount:part.report.assessments.length};
 }
 const pointer={
  schema:'CHUCK_STRATEGIC_CURRENT/v1',clientId:'bremer',
  jobId:job.jobId,graphJobId:job.graphJobId,graphHash:job.graphHash,
  reportHash:part.ref.hash,reportKey:part.ref.key,sources:job.sources,
  policy:job.policy
 };
 const previous=existing?.reportHash&&hex(existing.reportHash)?existing.reportHash:null;
 await authorizedGraph(env).then(x=>assertJobCurrent(job,x));
 const history={
  schema:'CHUCK_STRATEGIC_HISTORY/v1',clientId:'bremer',
  jobId:job.jobId,graphHash:job.graphHash,reportHash:part.ref.hash,
  sources:job.sources,policy:job.policy,previousReportHash:previous,
  recordedAt:new Date().toISOString()
 };
 await putJson(b,historyKey(job.jobId),history);
 await authorizedGraph(env).then(x=>assertJobCurrent(job,x));
 await putJson(b,policyKey,pointer);
 await authorizedGraph(env).then(x=>assertJobCurrent(job,x));
 // Last write promotes this validated snapshot to current.
 await putJson(b,currentKey,pointer);
 return {ok:true,status:'published',jobId:job.jobId,
  graphHash:job.graphHash,reportHash:part.ref.hash,
  assessmentCount:part.report.assessments.length};
}
async function currentReport(env,{publishedRead=false}={}){
 // A previously published snapshot may be read by the separate, token-gated
 // LYNX handler without enabling new manual strategy processing.
 if(!publishedRead)requirePilot(env);
 const b=bkt(env),pointer=await getJson(b,currentKey);
 if(!pointer)return null;
 if(pointer.schema!=='CHUCK_STRATEGIC_CURRENT/v1'||
  pointer.clientId!=='bremer'||!validJob(pointer.jobId)||
  !hex(pointer.graphHash)||!hex(pointer.reportHash)||
  pointer.reportKey!==runKey(pointer.reportHash))fail('INVALID_CURRENT_POINTER');
 const current=await authorizedGraph(env);
 const job=await verifyJob(b,pointer.jobId);
 assertJobCurrent(job,current);
 if(!same(pointer.sources,job.sources)||!same(pointer.policy,job.policy)||
  pointer.graphHash!==job.graphHash||pointer.graphJobId!==job.graphJobId)
  fail('CURRENT_POINTER_MANIFEST_MISMATCH');
 const report=await readRun(b,{key:pointer.reportKey,hash:pointer.reportHash},
  current.graph,current,job.policy);
 await authorizedGraph(env).then(x=>assertJobCurrent(job,x));
 return {pointer,report};
}
export async function readStrategyMemory(env,input={}, {publishedRead=false}={}){
 if(!publishedRead)requirePilot(env);
 assertKeys(input,publishedRead?['assessmentId','offset']:['assessmentId']);
 const offset=input.offset??0;
 if(!Number.isSafeInteger(offset)||offset<0||offset>500||offset%20!==0||
    (input.assessmentId!==undefined&&input.offset!==undefined))
  fail('INVALID_ASSESSMENT_PAGE');
 const result=await currentReport(env,{publishedRead});
 if(!result)return {ok:true,status:'missing'};
 const {report,pointer}=result;
 if(input.assessmentId!==undefined){
  if(!validAssessment(input.assessmentId))fail('INVALID_ASSESSMENT_ID');
  const assessment=report.assessments.find(x=>x.id===input.assessmentId);
  if(!assessment)return {ok:true,status:'not_found',assessmentId:input.assessmentId};
  const review=await readReviewLedger(env,{assessmentId:assessment.id},{publishedRead});
  return {ok:true,status:'current',reportHash:pointer.reportHash,
   graphHash:pointer.graphHash,assessment,review:review.review};
 }
 return {ok:true,status:'current',jobId:pointer.jobId,
  graphHash:pointer.graphHash,reportHash:pointer.reportHash,
  rulebookVersion:report.rulebook.version,
  assessmentCount:report.assessments.length,
  processing:report.processing,
  offset,pageSize:20,hasMore:offset+20<report.assessments.length,
  nextOffset:offset+20<report.assessments.length?offset+20:null,
  items:report.assessments.slice(offset,offset+20).map(a=>({
   id:a.id,kind:a.kind,title:a.title,status:a.status,
   tier:a.priority.tier,priority:a.priority.points,approval:a.approval,
   caseCount:a.case_ids.length,reviewCount:a.review_ids.length
  })),
  truncated:offset+20<report.assessments.length};
}
export async function strategyJobStatus(env,input={}){
 requirePilot(env);assertKeys(input,['jobId']);
 const b=bkt(env),job=await verifyJob(b,input.jobId);
 const current=await authorizedGraph(env);assertJobCurrent(job,current);
 const part=await checkedPart(b,job,current);
 const pointer=await getJson(b,currentKey);
 return {ok:true,jobId:job.jobId,graphHash:job.graphHash,
  assessmentSaved:!!part,
  published:pointer?.jobId===job.jobId&&pointer?.graphHash===job.graphHash,
  assessmentCount:part?.report.assessments.length??null};
}
export async function strategyHistory(env,input={}){
 requirePilot(env);assertKeys(input,['limit']);
 const limit=input.limit??20;
 if(!Number.isSafeInteger(limit)||limit<1||limit>25)fail('INVALID_HISTORY_LIMIT');
 const current=await currentReport(env);
 if(!current)return {ok:true,status:'missing',entries:[]};
 const b=bkt(env);
 const page=await b.list({prefix:STRATEGY_PREFIX+'history/',limit:MAX_HISTORY_SCAN});
 const entries=[];
 for(const obj of page.objects||[]){
  const item=await getJson(b,obj.key);
  if(item?.schema!=='CHUCK_STRATEGIC_HISTORY/v1'||item.clientId!=='bremer'||
    item.graphHash!==current.pointer.graphHash||
    !same(item.sources,current.pointer.sources)||
    !same(item.policy,current.pointer.policy)||!validJob(item.jobId)||
    !hex(item.reportHash)||!Number.isFinite(Date.parse(item.recordedAt||'')))
   continue;
  entries.push({jobId:item.jobId,graphHash:item.graphHash,
   reportHash:item.reportHash,recordedAt:item.recordedAt});
 }
 entries.sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt)||
  a.jobId.localeCompare(b.jobId));
 return {ok:true,status:'current',graphHash:current.pointer.graphHash,
  entries:entries.slice(0,limit),
  truncated:page.truncated===true||entries.length>limit};
}
const DECISIONS=new Set(['approve_followup','request_evidence','reject_followup']);
const REASONS=new Set(['human_verified','needs_information','source_disputed','not_applicable','other']);
function reviewInput(input){
 assertKeys(input,['assessmentId','expectedReportHash','decision','reasonCode','note']);
 if(!validAssessment(input.assessmentId)||!hex(input.expectedReportHash)||
   !DECISIONS.has(input.decision)||!REASONS.has(input.reasonCode))
  fail('INVALID_REVIEW_DECISION');
 const note=input.note===undefined?'':input.note;
 if(typeof note!=='string'||note.length>500||
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(note))
  fail('INVALID_REVIEW_NOTE');
 return {assessmentId:input.assessmentId,expectedReportHash:input.expectedReportHash,
  decision:input.decision,reasonCode:input.reasonCode,note:note.trim()};
}
async function ledger(b,hash,assessmentId){
 const prefix=reviewPrefix(hash,assessmentId);
 const page=await b.list({prefix,limit:MAX_REVIEW_EVENTS+1});
 if(page.truncated===true||(page.objects||[]).length>MAX_REVIEW_EVENTS)
  fail('REVIEW_LEDGER_LIMIT_REACHED');
 const events=[];
 for(const x of page.objects||[]){
  const item=await getJson(b,x.key);
  if(item?.schema!=='CHUCK_STRATEGIC_REVIEW/v1'||
   item.assessmentId!==assessmentId||item.reportHash!==hash||
   !DECISIONS.has(item.decision)||!REASONS.has(item.reasonCode)||
   item.actor!=='authorized_admin_token'||!hex(item.eventHash)||
   !/^[0-9a-f-]{36}$/.test(String(item.eventNonce||''))||
   x.key!==prefix+item.eventHash+'.json')fail('CORRUPT_REVIEW_LEDGER');
  const proof={...item};delete proof.eventHash;
  if(await sha256(encode(proof))!==item.eventHash)
   fail('TAMPERED_REVIEW_EVENT');
  events.push(item);
 }
 events.sort((a,b)=>a.recordedAt.localeCompare(b.recordedAt)||
  a.eventHash.localeCompare(b.eventHash));
 return events;
}
export async function readReviewLedger(env,input={}, {publishedRead=false}={}){
 if(!publishedRead)requirePilot(env);
 assertKeys(input,['assessmentId']);
 if(!validAssessment(input.assessmentId))fail('INVALID_ASSESSMENT_ID');
 const active=await currentReport(env,{publishedRead});
 if(!active)return {ok:true,status:'missing'};
 if(!active.report.assessments.some(a=>a.id===input.assessmentId))
  return {ok:true,status:'not_found',assessmentId:input.assessmentId};
 const events=await ledger(bkt(env),active.pointer.reportHash,input.assessmentId);
 const last=events.at(-1);
 return {ok:true,status:'current',reportHash:active.pointer.reportHash,
  review:{status:last?.decision??'pending_human_review',
   eventCount:events.length,events:events.map(e=>({
    eventHash:e.eventHash,decision:e.decision,reasonCode:e.reasonCode,
    note:e.note,recordedAt:e.recordedAt,actor:e.actor
   }))}};
}
export async function recordReviewDecision(env,input={}){
 requirePilot(env,{mutate:true});
 const selected=reviewInput(input);
 const active=await currentReport(env);
 if(!active||active.pointer.reportHash!==selected.expectedReportHash)
  fail('STALE_OR_MISSING_ASSESSMENT');
 if(!active.report.assessments.some(a=>a.id===selected.assessmentId))
  fail('REVIEW_ASSESSMENT_NOT_FOUND');
 const b=bkt(env),currentEvents=await ledger(b,selected.expectedReportHash,
  selected.assessmentId);
 if(currentEvents.length>=MAX_REVIEW_EVENTS)fail('REVIEW_LEDGER_FULL');
 const event={
  schema:'CHUCK_STRATEGIC_REVIEW/v1',
  clientId:'bremer',
  assessmentId:selected.assessmentId,reportHash:selected.expectedReportHash,
  actor:'authorized_admin_token',
  decision:selected.decision,reasonCode:selected.reasonCode,note:selected.note,
  recordedAt:new Date().toISOString(),
  eventNonce:crypto.randomUUID()
 };
 // Event digest binds all immutable fields and a server-generated nonce.
 // In-place changes to notes, decisions or actor invalidate stored audit.
 const eventHash=await sha256(encode(event));
 event.eventHash=eventHash;
 const checked=await currentReport(env);
 if(!checked||checked.pointer.reportHash!==selected.expectedReportHash)
  fail('STALE_ASSESSMENT_REVIEW');
 await putJson(b,reviewPrefix(event.reportHash,event.assessmentId)+eventHash+'.json',event);
 return {ok:true,status:'recorded',assessmentId:event.assessmentId,
  reportHash:event.reportHash,eventHash,decision:event.decision,
  approvalScope:'followup_only'};
}
