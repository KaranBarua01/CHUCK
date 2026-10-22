#!/usr/bin/env node
/**
 * MI-01: explicit, bounded operator-led Bremer pilot.
 * Never scans Slack, writes credentials, or toggles flags.
 * Modes:
 *   preflight - readiness + source preview (read-only)
 *   process   - process ONE previously archived Bremer meeting + connected graph
 *   strategy  - assess only the already-published connected graph
 * Use the environment variable CHUCK_INTEL_ADMIN_TOKEN; never pass the value as an argument.
 */
const BASE='https://chuck-automation.injindiaops.workers.dev/internal/intelligence/';
const HEX=/^[a-f0-9]{64}$/;
const MEETING=/^cb_[a-f0-9]{40}$/;
const JOB=/^cg_[a-f0-9]{40}$/;
const STRATEGY_JOB=/^sj_[a-f0-9]{40}$/;
const ROOT=/^\d{9,13}\.\d{1,9}$/;
const fail=code=>{throw Error(code);};
function check(value,regex,code){if(!regex.test(String(value||'')))fail(code);return value;}
function validResponse(value){
 if(!value||typeof value!=='object'||Array.isArray(value))fail('INVALID_PILOT_RESPONSE');
 return value;
}
export async function runBremerPilot({mode='preflight',rootTs,token,fetchImpl=fetch}={}){
 if(!['preflight','process','strategy'].includes(mode))fail('INVALID_MODE');
 if(mode!=='strategy')check(rootTs,ROOT,'INVALID_ROOT_TS');
 if(typeof token!=='string'||token.length<32)fail('ADMIN_TOKEN_NOT_CONFIGURED');
 if(typeof fetchImpl!=='function')fail('INVALID_FETCH');
 const post=async(route,body={})=>{
  const response=await fetchImpl(BASE+route,{method:'POST',headers:{
   'authorization':'Bearer '+token,'content-type':'application/json'
  },body:JSON.stringify(body),redirect:'error'});
  if(!response||typeof response.json!=='function')fail('PILOT_TRANSPORT_FAILURE');
  const result=validResponse(await response.json().catch(()=>null));
  if(!response.ok||result.ok!==true)fail('PILOT_'+route.toUpperCase().replaceAll('-','_')+'_FAILED');
  return result;
 };
 const ready=await post('check-processor');
 if(ready.globalCollectionEnabled!==false)fail('GLOBAL_COLLECTION_MUST_BE_OFF');
 if(ready.autoProcessingEnabled!==false)fail('AUTOMATIC_PROCESSING_MUST_BE_OFF');
 if(ready.engineBound!==true||ready.archiveBound!==true||ready.databaseBound!==true)
  fail('PROCESSOR_NOT_READY');
 if(mode==='strategy'){
  const graph=await post('connected-read');
  if(graph.status!=='current')fail('CURRENT_GRAPH_MISSING');
  check(graph.graphHash,HEX,'INVALID_GRAPH_HASH');
  const started=await post('strategy-start',{expectedGraphHash:graph.graphHash});
  check(started.jobId,STRATEGY_JOB,'INVALID_STRATEGY_JOB');
  let published=null;
  for(let i=0;i<6;i++){
   const advancement=await post('strategy-advance',{jobId:started.jobId});
   if(['published','unchanged'].includes(advancement.status)){published=advancement;break;}
   if(!['assessment_saved','resumed'].includes(advancement.status))
    fail('STRATEGY_UNEXPECTED_STATE');
  }
  if(!published)fail('STRATEGY_NOT_PUBLISHED');
  const read=await post('strategy-read');
  if(read.status!=='current'||read.graphHash!==graph.graphHash||
    !HEX.test(String(read.reportHash||'')))fail('STRATEGY_READ_NOT_CURRENT');
  return {mode,status:'current',graphHash:graph.graphHash,reportHash:read.reportHash,
   assessmentCount:read.assessmentCount??published.assessmentCount??null};
 }
 const preview=await post('pilot-preview',{rootTs});
 if(preview.status!=='eligible'||preview.clientId!=='bremer'||!HEX.test(String(preview.sourceHash||'')))
  fail('NOT_APPROVED_BREMER_SOURCE');
 if(mode==='preflight')return {mode,status:'eligible',sourceHash:preview.sourceHash,
  sourceMessages:preview.sourceMessages??null,rulesetVersion:ready.rulesetVersion||null};
 const processed=await post('pilot-process',{rootTs,expectedHash:preview.sourceHash});
 if(!MEETING.test(String(processed.meetingId||''))||
   processed.clientId!=='bremer'||processed.sourceHash!==preview.sourceHash||
   !['created','updated','unchanged'].includes(processed.status))fail('PROCESSING_RESPONSE_INVALID');
 const coverage=processed.coverage||null;
 if(coverage&&Number.isInteger(coverage.source_line_count)&&
  coverage.accounted_line_count!==coverage.source_line_count)
  fail('SOURCE_COVERAGE_INCOMPLETE');
 const started=await post('connected-start',{sources:[{
  meetingId:processed.meetingId,expectedHash:preview.sourceHash
 }]});
 check(started.jobId,JOB,'INVALID_GRAPH_JOB');
 let published=null;
 for(let i=0;i<15;i++){
  const next=await post('connected-advance',{jobId:started.jobId});
  if(['published','unchanged'].includes(next.status)){published=next;break;}
  if(!['part_saved','fold_saved','resumed','processing'].includes(next.status))
   fail('GRAPH_UNEXPECTED_STATE');
 }
 if(!published)fail('GRAPH_NOT_PUBLISHED');
 const graph=await post('connected-read');
 if(graph.status!=='current'||!HEX.test(String(graph.graphHash||''))||
    (published.graphHash&&published.graphHash!==graph.graphHash))
   fail('GRAPH_READ_NOT_CURRENT');
 return {mode,status:'current',meetingId:processed.meetingId,
  sourceVersion:processed.sourceVersion??null,sourceHash:preview.sourceHash,
  rulesetVersion:processed.rulesetVersion||ready.rulesetVersion||null,
  processingStatus:processed.status,coverage,graphHash:graph.graphHash,
  sourceCount:graph.sourceCount??null};
}
function parseArgs(args){
 const allowed=new Set(['--mode','--root-ts']);
 let mode='preflight',rootTs;
 for(let i=0;i<args.length;i+=2){
  if(!allowed.has(args[i])||i+1>=args.length)fail('INVALID_ARGUMENTS');
  if(args[i]==='--mode')mode=args[i+1];
  else rootTs=args[i+1];
 }
 return {mode,rootTs};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 try{
  const args=parseArgs(process.argv.slice(2));
  const value=await runBremerPilot({...args,token:process.env.CHUCK_INTEL_ADMIN_TOKEN});
  console.log(JSON.stringify(value,null,2));
 }catch(e){console.error('MI-01 pilot failed:',String(e.message||'unknown'));process.exitCode=1;}
}
