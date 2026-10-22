#!/usr/bin/env node
/**
 * MI-01: explicit, bounded Bremer pilot using EXISTING Workers and R2/D1.
 *
 * preflight:    read-only processor and source eligibility checks
 * process:      process one already archived source + publish its connected graph
 * strategy:     manually assess an existing, optionally hash-pinned graph
 * full:         process archived source + connected graph + strategic assessment
 * archive-full: explicitly archive ONE fresh-hash-pinned Bremer source, then full
 *
 * NEVER use arbitrary source URLs, toggle flags, scan channels, or deploy.
 * Secret: CHUCK_INTEL_ADMIN_TOKEN environment variable; never a CLI argument.
 */
const BASE='https://chuck-automation.injindiaops.workers.dev/internal/intelligence/';
const HEX=/^[a-f0-9]{64}$/;
const MEETING=/^cb_[a-f0-9]{40}$/;
const GRAPH_JOB=/^cg_[a-f0-9]{40}$/;
const STRATEGY_JOB=/^sj_[a-f0-9]{40}$/;
const ROOT=/^\d{9,13}\.\d{1,9}$/;
const MODES=new Set(['preflight','process','strategy','full','archive-full']);
const fail=code=>{throw Error(code);};
function check(value,regex,code){
 if(!regex.test(String(value||'')))fail(code);
 return value;
}
function validResponse(value){
 if(!value||typeof value!=='object'||Array.isArray(value))
  fail('INVALID_PILOT_RESPONSE');
 return value;
}
export async function runBremerPilot({
 mode='preflight',rootTs,token,expectedGraphHash,fetchImpl=fetch
}={}){
 if(!MODES.has(mode))fail('INVALID_MODE');
 if(mode!=='strategy')check(rootTs,ROOT,'INVALID_ROOT_TS');
 if(typeof token!=='string'||token.length<32)fail('ADMIN_TOKEN_NOT_CONFIGURED');
 if(typeof fetchImpl!=='function')fail('INVALID_FETCH');
 if(expectedGraphHash!==undefined)
  check(expectedGraphHash,HEX,'INVALID_EXPECTED_GRAPH_HASH');
 const post=async(route,body={})=>{
  const response=await fetchImpl(BASE+route,{
   method:'POST',headers:{
    authorization:'Bearer '+token,'content-type':'application/json'
   },body:JSON.stringify(body),redirect:'error'
  });
  if(!response||typeof response.json!=='function')fail('PILOT_TRANSPORT_FAILURE');
  const result=validResponse(await response.json().catch(()=>null));
  // Do not print server response bodies: they could contain private details.
  if(!response.ok||result.ok!==true)
   fail('PILOT_'+route.toUpperCase().replaceAll('-','_')+'_FAILED');
  return result;
 };
 const ready=await post('check-processor');
 if(ready.globalCollectionEnabled!==false)fail('GLOBAL_COLLECTION_MUST_BE_OFF');
 if(ready.autoProcessingEnabled!==false)fail('AUTOMATIC_PROCESSING_MUST_BE_OFF');
 if(ready.engineBound!==true||ready.archiveBound!==true||
    ready.databaseBound!==true)fail('PROCESSOR_NOT_READY');

 const runStrategy=async(expected)=>{
  const graph=await post('connected-read');
  if(graph.status!=='current')fail('CURRENT_GRAPH_MISSING');
  check(graph.graphHash,HEX,'INVALID_GRAPH_HASH');
  if(expected&&graph.graphHash!==expected)fail('GRAPH_CHANGED_BEFORE_STRATEGY');
  const started=await post('strategy-start',{expectedGraphHash:graph.graphHash});
  check(started.jobId,STRATEGY_JOB,'INVALID_STRATEGY_JOB');
  if(started.graphHash&&started.graphHash!==graph.graphHash)
   fail('STRATEGY_START_GRAPH_MISMATCH');
  let published=null;
  for(let i=0;i<6;i++){
   const next=await post('strategy-advance',{jobId:started.jobId});
   if(['published','unchanged'].includes(next.status)){published=next;break;}
   if(!['assessment_saved','resumed'].includes(next.status))
    fail('STRATEGY_UNEXPECTED_STATE');
  }
  if(!published)fail('STRATEGY_NOT_PUBLISHED');
  const read=await post('strategy-read');
  if(read.status!=='current'||read.graphHash!==graph.graphHash||
     !HEX.test(String(read.reportHash||'')))fail('STRATEGY_READ_NOT_CURRENT');
  if((published.reportHash&&published.reportHash!==read.reportHash)||
     (read.jobId&&read.jobId!==started.jobId))
   fail('STRATEGY_REPORT_HASH_MISMATCH');
  if(!Number.isSafeInteger(read.assessmentCount)||read.assessmentCount<0)
   fail('STRATEGY_ASSESSMENT_COUNT_INVALID');
  return {status:'current',graphHash:graph.graphHash,reportHash:read.reportHash,
   assessmentCount:read.assessmentCount,
   rulebookVersion:read.rulebookVersion||null};
 };
 if(mode==='strategy'){
  const result=await runStrategy(expectedGraphHash);
  return {mode,...result};
 }

 const preview=await post('pilot-preview',{rootTs});
 if(preview.status!=='eligible'||preview.clientId!=='bremer'||
  !HEX.test(String(preview.sourceHash||'')))fail('NOT_APPROVED_BREMER_SOURCE');
 if(mode==='preflight')return {mode,status:'eligible',
  sourceHash:preview.sourceHash,sourceMessages:preview.sourceMessages??null,
  rulesetVersion:ready.rulesetVersion||null};
 let archiveStatus=null,archivedMeetingId=null;
 if(mode==='archive-full'){
  const saved=await post('pilot-collect',{
   rootTs,expectedHash:preview.sourceHash
  });
  if(saved.clientId!=='bremer'||!MEETING.test(String(saved.meetingId||''))||
    !['created','updated','unchanged'].includes(saved.status))
   fail('ARCHIVE_RESPONSE_INVALID');
  archiveStatus=saved.status;
  archivedMeetingId=saved.meetingId;
 }
 // Existing archive is a required prerequisite unless archive-full was
 // explicitly selected. A preview alone does not imply archived evidence.
 const processed=await post('pilot-process',{
  rootTs,expectedHash:preview.sourceHash
 });
 if(!MEETING.test(String(processed.meetingId||''))||
    processed.clientId!=='bremer'||
    processed.sourceHash!==preview.sourceHash||
    !['processed','unchanged'].includes(processed.status))
  fail('PROCESSING_RESPONSE_INVALID');
 if(archivedMeetingId!==null&&processed.meetingId!==archivedMeetingId)
  fail('ARCHIVED_MEETING_ID_MISMATCH');
 const coverage=processed.coverage;
 if(!coverage||!Number.isSafeInteger(coverage.source_line_count)||
    coverage.source_line_count<1||
    coverage.accounted_line_count!==coverage.source_line_count)
  fail('SOURCE_COVERAGE_INCOMPLETE');
 const started=await post('connected-start',{sources:[{
  meetingId:processed.meetingId,expectedHash:preview.sourceHash
 }]});
 check(started.jobId,GRAPH_JOB,'INVALID_GRAPH_JOB');
 if(started.sourceCount!==undefined&&started.sourceCount!==1)
  fail('CONNECTED_SOURCE_COUNT_INVALID');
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
  (published.graphHash&&published.graphHash!==graph.graphHash)||
  (graph.jobId&&graph.jobId!==started.jobId)||
  (graph.sourceCount!==undefined&&graph.sourceCount!==1))
  fail('GRAPH_READ_NOT_CURRENT');
 const result={
  mode,status:'current',meetingId:processed.meetingId,
  sourceVersion:processed.sourceVersion??null,
  sourceHash:preview.sourceHash,
  rulesetVersion:processed.rulesetVersion||ready.rulesetVersion||null,
  processingStatus:processed.status,coverage,graphHash:graph.graphHash,
  sourceCount:graph.sourceCount??null
 };
 if(archiveStatus!==null)result.archiveStatus=archiveStatus;
 if(mode==='full'||mode==='archive-full'){
  const report=await runStrategy(graph.graphHash);
  return {...result,reportHash:report.reportHash,
   assessmentCount:report.assessmentCount,rulebookVersion:report.rulebookVersion};
 }
 return result;
}
function parseArgs(args){
 const allowed=new Set(['--mode','--root-ts','--expected-graph-hash']);
 let mode='preflight',rootTs,expectedGraphHash;
 if(args.length%2!==0)fail('INVALID_ARGUMENTS');
 for(let i=0;i<args.length;i+=2){
  if(!allowed.has(args[i]))fail('INVALID_ARGUMENTS');
  if(args[i]==='--mode')mode=args[i+1];
  else if(args[i]==='--root-ts')rootTs=args[i+1];
  else expectedGraphHash=args[i+1];
 }
 return {mode,rootTs,expectedGraphHash};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 try{
  const args=parseArgs(process.argv.slice(2));
  const result=await runBremerPilot({
   ...args,token:process.env.CHUCK_INTEL_ADMIN_TOKEN
  });
  console.log(JSON.stringify(result,null,2));
 }catch(error){
  console.error('MI-01 pilot failed:',String(error?.message||'UNKNOWN'));
  process.exitCode=1;
 }
}
