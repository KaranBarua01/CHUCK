import {canonicalJson,sha256} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {intelDb} from './store.js';
import {assembleArchivedBremerInput,INTELLIGENCE_PROCESSOR_DESCRIPTOR,processArchivedBremerIntelligence,projectManualRefreshProcessorReceipt} from './processedIntelligence.js';
import {
  acquireWorkspaceLease,admitWorkspaceWork,createWorkspaceJob,inspectWorkspaceAdmissionRecovery,inspectWorkspaceJobExecution,
  readWorkspaceLeaseStatus,readWorkspaceQuotaPreview,recordWorkspaceCheckpoint,releaseWorkspaceLease
} from './workspaceCheckpoints.js';
import {createManualExecution,readManualExecution,recordManualExecution} from './workspaceManualLedger.js';
import {guardApprovedWorkTarget} from './workspaceApprovedReservation.js';

const SCOPE=Object.freeze({visibility:'client_private',clientId:'bremer'});
const POLICY_REVISION='mi-03-v1';
const MEETING=/^cb_[a-f0-9]{40}$/;
const HASH=/^[a-f0-9]{64}$/;
const IDEMPOTENCY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const PREVIEW_KEYS=['meetingId','expectedSourceHash','sourceVersion'];
const START_KEYS=['previewReceipt','idempotencyKey'];
const COMMAND_KEYS=['jobId','expectedJobRevision','expectedExecutionRevision','idempotencyKey'];
const RECEIPT_KEYS=['schema','actorId','scopeKey','sourceId','expectedSourceHash','sourceVersion','parserExtractorVersion','processorRulebookVersion','permissionPolicyRevision','quotaUtcDay','quotaRevision','quotaPolicyVersion','estimatedChangedRevisions','wouldReuseOutput','issuedAt','expiresAt','signature'];

export async function previewWorkspaceManualRefresh(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,PREVIEW_KEYS)||!MEETING.test(String(input.meetingId||''))||
    !HASH.test(String(input.expectedSourceHash||''))||!integer(input.sourceVersion,1,1_000_000))throw Error('INVALID_MI09B_PREVIEW');
  const actorId=requireGrant(actor,SCOPE,'source.review');
  collectionMustBeOff(env);
  const now=validInstant(options.now??new Date());
  const quota=await readWorkspaceQuotaPreview(env,actor,{scope:SCOPE,operation:'extract',permissionPolicyRevision:POLICY_REVISION},{now});
  const source=await resolveSource(env,input,options);
  const unsigned={schema:'CHUCK_MI09B_PREVIEW_RECEIPT/v1',actorId,scopeKey:'client_private:bremer',sourceId:source.meetingId,
    expectedSourceHash:source.sourceHash,sourceVersion:source.sourceVersion,
    parserExtractorVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion,
    processorRulebookVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion,
    permissionPolicyRevision:POLICY_REVISION,quotaUtcDay:quota.utcDay,quotaRevision:quota.revision,
    quotaPolicyVersion:quota.policyVersion,estimatedChangedRevisions:1,wouldReuseOutput:source.wouldReuseOutput,
    issuedAt:now.toISOString(),expiresAt:new Date(now.getTime()+600_000).toISOString()};
  const receipt={...unsigned,signature:await sign(env,unsigned)};
  return {ok:true,schema:'CHUCK_MI09B_REFRESH_PREVIEW/v1',status:'ready',
    source:{meetingId:source.meetingId,sourceHash:source.sourceHash,sourceVersion:source.sourceVersion},
    processor:{...INTELLIGENCE_PROCESSOR_DESCRIPTOR},quota,estimatedChangedRevisions:1,
    wouldReuseOutput:source.wouldReuseOutput,receipt};
}

export async function startWorkspaceManualRefresh(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,START_KEYS)||!IDEMPOTENCY.test(String(input.idempotencyKey||''))||!plain(input.previewReceipt))
    throw Error('INVALID_MI09B_START');
  const actorId=requireGrant(actor,SCOPE,'source.review');
  collectionMustBeOff(env);
  const receipt=await verifyPreviewReceipt(env,input.previewReceipt);
  if(receipt.actorId!==actorId)throw Error('MI09B_PREVIEW_ACTOR_MISMATCH');
  const now=validInstant(options.now??new Date());
  const approvedRequestId='req_'+(await sha256(canonicalJson({operation:'manual_extract',actorId,sourceId:receipt.sourceId,
    expectedSourceHash:receipt.expectedSourceHash,sourceVersion:receipt.sourceVersion,idempotencyKey:input.idempotencyKey}))).slice(0,40);
  const work={schema:'CHUCK_MI09_WORK/v1',scope:SCOPE,sourceDomain:'internal',sourceId:receipt.sourceId,
    expectedSourceHash:receipt.expectedSourceHash,sourceVersion:receipt.sourceVersion,operation:'extract',
    parserExtractorVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion,rulebookVersion:null,
    permissionPolicyRevision:POLICY_REVISION,originatingApprovedRequestId:approvedRequestId};
  const admissionInput={work,expectedRevision:receipt.quotaRevision,changedRevisions:1};
  const recovery=await inspectWorkspaceAdmissionRecovery(env,actor,admissionInput);
  let admission;
  if(recovery.status==='none'){
    if(now.getTime()>Date.parse(receipt.expiresAt))throw Error('MI09B_PREVIEW_EXPIRED');
    if(now.toISOString().slice(0,10)!==receipt.quotaUtcDay)throw Error('MI09B_PREVIEW_UTC_DAY_STALE');
    const quota=await readWorkspaceQuotaPreview(env,actor,{scope:SCOPE,operation:'extract',permissionPolicyRevision:POLICY_REVISION},{now});
    if(quota.utcDay!==receipt.quotaUtcDay||quota.revision!==receipt.quotaRevision||quota.policyVersion!==receipt.quotaPolicyVersion)
      throw Error('MI09B_PREVIEW_QUOTA_STALE');
    await resolveSource(env,{meetingId:receipt.sourceId,expectedSourceHash:receipt.expectedSourceHash,sourceVersion:receipt.sourceVersion},options);
    admission=await admitWorkspaceWork(env,actor,admissionInput,{now});
  }else{
    admission=recovery.status==='admitted'?recovery.receipt:await admitWorkspaceWork(env,actor,admissionInput,{now});
    await resolveSource(env,{meetingId:receipt.sourceId,expectedSourceHash:receipt.expectedSourceHash,sourceVersion:receipt.sourceVersion},options);
  }
  const job=await createWorkspaceJob(env,actor,{work,admission});
  const manual=await createManualExecution(env,actor,{scope:SCOPE,jobId:job.jobId,idempotencyKey:subkey(input.idempotencyKey,'manual-create')},{now});
  return {ok:true,schema:'CHUCK_MI09B_REFRESH_START/v1',status:'started',jobId:job.jobId,workId:job.workId,
    approvedRequestId,sourceId:receipt.sourceId,sourceHash:receipt.expectedSourceHash,sourceVersion:receipt.sourceVersion,
    admissionUtcDay:admission.utcDay,jobRevision:job.revision,jobRevisionHash:job.revisionHash,
    executionRevision:manual.revision,executionRevisionHash:manual.revisionHash,phase:manual.phase,nextAction:manual.nextAction,
    recordedAt:manual.recordedAt};
}

export async function advanceWorkspaceManualRefresh(env,actor,input={},options={}){
  commandInput(input,'ADVANCE');collectionMustBeOff(env);requireGrant(actor,SCOPE,'source.review');
  let manual=await currentManual(env,actor,input.jobId),job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId});
  if(['completed','stale','needs_operator','quarantined'].includes(manual.phase))return statusBundle(manual,job,await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE}));
  if(options.recoverOnly&&!['output_committed','failure_committed','pause_pending'].includes(manual.phase))throw Error('MI09B_DURABLE_SUFFIX_UNAVAILABLE');
  env=await guardApprovedWorkTarget(env,actor,'manual_refresh',input.jobId,options);
  if(manual.phase==='ready'){
    if(job.revision!==input.expectedJobRevision||manual.revision!==input.expectedExecutionRevision)throw Error('STALE_REVISION');
    const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
    await acquireWorkspaceLease(env,actor,{scope:SCOPE,jobId:job.jobId,workId:job.workId,expectedRevision:lease.revision,idempotencyKey:subkey(input.idempotencyKey,'lease-acquire')},{now:options.now});
    job=await checkpoint(env,actor,job,'running',job.progress,subkey(input.idempotencyKey,'job-running'),options.now);
    manual=await manualTransition(env,actor,manual,job,{phase:'running',attempt:manual.attempt+1,reasonCode:null,nextAction:'advance',retryAt:null,output:null,
      usage:addUsage(manual.usage,{r2Reads:2,r2Writes:2})},subkey(input.idempotencyKey,'manual-running'),options.now);
  }else if(manual.phase==='paused')throw Error('MI09B_RESUME_REQUIRED');
  if(manual.phase==='running'){
    env=await guardApprovedWorkTarget(env,actor,'manual_refresh',input.jobId,options);
    const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
    await acquireWorkspaceLease(env,actor,{scope:SCOPE,jobId:job.jobId,workId:job.workId,
      expectedRevision:lease.status==='active'?Math.max(0,lease.revision-1):lease.revision,idempotencyKey:subkey(input.idempotencyKey,'lease-acquire')},{now:options.now});
    try{
      await resolveSource(env,{meetingId:manual.sourceId,expectedSourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion},options);
      env=await guardApprovedWorkTarget(env,actor,'manual_refresh',input.jobId,options);
      const processed=options.processSource?await options.processSource(env,{workspaceId:null,channelId:null,rootTs:null,expectedHash:manual.expectedSourceHash,meetingId:manual.sourceId}):
        await processResolvedArchivedSource(env,manual);
      await resolveSource(env,{meetingId:manual.sourceId,expectedSourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion},options);
      const output=projectManualRefreshProcessorReceipt(processed,{sourceId:manual.sourceId,sourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion});
      job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId});
      manual=await currentManual(env,actor,input.jobId);
      manual=await manualTransition(env,actor,manual,job,{phase:'output_committed',attempt:manual.attempt,reasonCode:null,nextAction:'retry_exact_command',retryAt:null,output,
        usage:addUsage(manual.usage,{r2Reads:4,r2Writes:2,d1RowsRead:3,cpuMilliseconds:1})},subkey(input.idempotencyKey,'manual-output'),options.now);
    }catch(error){return finishFailure(env,actor,input,manual,job,error,options);}
  }
  if(manual.phase==='output_committed')return finishSuccess(env,actor,input,manual,options);
  if(['failure_committed','pause_pending'].includes(manual.phase))return finishFailureSuffix(env,actor,input,manual,options);
  throw Error('MI09B_EXECUTION_STATE_INVALID');
}

export async function pauseWorkspaceManualRefresh(env,actor,input={},options={}){
  commandInput(input,'PAUSE');collectionMustBeOff(env);requireGrant(actor,SCOPE,'source.review');
  let manual=await currentManual(env,actor,input.jobId),job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId});
  if(manual.phase==='paused')return statusBundle(manual,job,await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE}));
  if(job.revision!==input.expectedJobRevision||manual.revision!==input.expectedExecutionRevision)throw Error('STALE_REVISION');
  const lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});if(lease.status==='active')throw Error('MI09B_ADVANCE_IN_PROGRESS');
  manual=await manualTransition(env,actor,manual,job,{phase:'pause_pending',attempt:manual.attempt,reasonCode:'owner_pause',nextAction:'retry_exact_command',retryAt:null,output:null,usage:manual.usage},subkey(input.idempotencyKey,'manual-pause-intent'),options.now);
  job=await checkpoint(env,actor,job,'paused',job.progress,subkey(input.idempotencyKey,'job-paused'),options.now);
  manual=await manualTransition(env,actor,manual,job,{phase:'paused',attempt:manual.attempt,reasonCode:'owner_pause',nextAction:'resume',retryAt:null,output:null,usage:manual.usage},subkey(input.idempotencyKey,'manual-paused'),options.now);
  return statusBundle(manual,job,lease);
}

export async function resumeWorkspaceManualRefresh(env,actor,input={},options={}){
  commandInput(input,'RESUME');collectionMustBeOff(env);requireGrant(actor,SCOPE,'source.review');
  let manual=await currentManual(env,actor,input.jobId),job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId});
  if(manual.phase!=='paused')throw Error('MI09B_NOT_PAUSED');
  if(job.revision!==input.expectedJobRevision||manual.revision!==input.expectedExecutionRevision)throw Error('STALE_REVISION');
  await resolveSource(env,{meetingId:manual.sourceId,expectedSourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion},options);
  job=await checkpoint(env,actor,job,'running',job.progress,subkey(input.idempotencyKey,'job-resumed'),options.now);
  manual=await manualTransition(env,actor,manual,job,{phase:'ready',attempt:manual.attempt,reasonCode:null,nextAction:'advance',retryAt:null,output:null,usage:manual.usage},subkey(input.idempotencyKey,'manual-ready'),options.now);
  return statusBundle(manual,job,await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE}));
}

export async function readWorkspaceManualRefreshStatus(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,['jobId'])||!/^job_[a-f0-9]{40}$/.test(String(input.jobId||'')))throw Error('INVALID_MI09B_STATUS');
  requireGrant(actor,SCOPE,'source.review');const manual=await currentManual(env,actor,input.jobId),job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId}),lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  let sourceStatus='current';try{await resolveSource(env,{meetingId:manual.sourceId,expectedSourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion},options);}catch{sourceStatus='unavailable_or_changed';}
  return {...statusBundle(manual,job,lease),sourceStatus};
}

async function finishSuccess(env,actor,input,manual,options){
  let job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId}),lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  if(lease.status==='active'){
    if(lease.active.jobId!==input.jobId)throw Error('ACTIVE_JOB_LIMIT_REACHED');
    await releaseWorkspaceLease(env,actor,{scope:SCOPE,jobId:input.jobId,expectedRevision:lease.revision,idempotencyKey:subkey(input.idempotencyKey,'lease-release')},{now:options.now});
    lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  }
  if(job.state!=='succeeded')job=await checkpoint(env,actor,job,'succeeded',{...job.progress,changedMeetingRevisions:1},subkey(input.idempotencyKey,'job-succeeded'),options.now);
  manual=await currentManual(env,actor,input.jobId);
  if(manual.phase!=='completed')manual=await manualTransition(env,actor,manual,job,{phase:'completed',attempt:manual.attempt,reasonCode:null,nextAction:'none',retryAt:null,output:manual.output,usage:manual.usage},subkey(input.idempotencyKey,'manual-completed'),options.now);
  return statusBundle(manual,job,lease);
}

async function finishFailure(env,actor,input,manual,job,error,options){
  const classified=classifyFailure(error,manual.attempt),retryAt=classified.reasonCode==='transient_failure'?new Date(validInstant(options.now??new Date()).getTime()+300_000).toISOString():null;
  const phase=classified.reasonCode==='transient_failure'?'pause_pending':'failure_committed';
  manual=await manualTransition(env,actor,manual,job,{phase,attempt:manual.attempt,reasonCode:classified.reasonCode,nextAction:'retry_exact_command',retryAt,output:null,
    usage:addUsage(manual.usage,{r2Reads:1,cpuMilliseconds:1})},subkey(input.idempotencyKey,'manual-failure-intent'),options.now);
  return finishFailureSuffix(env,actor,input,manual,options);
}

async function finishFailureSuffix(env,actor,input,manual,options){
  let job=await inspectWorkspaceJobExecution(env,actor,{scope:SCOPE,jobId:input.jobId}),lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  if(lease.status==='active'){
    if(lease.active.jobId!==input.jobId)throw Error('ACTIVE_JOB_LIMIT_REACHED');
    await releaseWorkspaceLease(env,actor,{scope:SCOPE,jobId:input.jobId,expectedRevision:lease.revision,idempotencyKey:subkey(input.idempotencyKey,'lease-release')},{now:options.now});
    lease=await readWorkspaceLeaseStatus(env,actor,{scope:SCOPE});
  }
  const transient=manual.phase==='pause_pending';
  if(!['paused','failed'].includes(job.state))job=await checkpoint(env,actor,job,transient?'paused':'failed',transient?{...job.progress,retryCount:Math.min(3,job.progress.retryCount+1)}:job.progress,subkey(input.idempotencyKey,transient?'job-transient-paused':'job-failed'),options.now);
  manual=await currentManual(env,actor,input.jobId);
  if(transient){
    if(manual.phase!=='paused')manual=await manualTransition(env,actor,manual,job,{phase:'paused',attempt:manual.attempt,reasonCode:'transient_failure',nextAction:'resume',retryAt:manual.retryAt,output:null,usage:manual.usage},subkey(input.idempotencyKey,'manual-transient-paused'),options.now);
  }else{
    const terminal=manual.reasonCode==='source_stale'?'stale':manual.reasonCode==='retry_exhausted'?'quarantined':'needs_operator';
    const nextAction=terminal==='stale'?'preview_current_source':'operator_review';
    if(manual.phase!==terminal)manual=await manualTransition(env,actor,manual,job,{phase:terminal,attempt:manual.attempt,reasonCode:manual.reasonCode,nextAction,retryAt:null,output:null,usage:manual.usage},subkey(input.idempotencyKey,'manual-terminal'),options.now);
  }
  return statusBundle(manual,job,lease);
}

async function processResolvedArchivedSource(env,manual){
  const row=await intelDb(env).prepare('SELECT workspace_id,channel_id,root_ts FROM intel_cb_meetings WHERE id=?').bind(manual.sourceId).first();
  if(!row)throw Error('MI09B_SOURCE_NOT_CURRENT');
  return processArchivedBremerIntelligence(env,{workspaceId:row.workspace_id,channelId:row.channel_id,rootTs:row.root_ts,expectedHash:manual.expectedSourceHash});
}

async function currentManual(env,actor,jobId){const value=await readManualExecution(env,actor,{scope:SCOPE,jobId});if(value.status!=='current')throw Error('MI09_MANUAL_NOT_FOUND');return value;}
async function checkpoint(env,actor,job,state,progress,key,now){return recordWorkspaceCheckpoint(env,actor,{scope:SCOPE,jobId:job.jobId,expectedRevision:job.revision,idempotencyKey:key,state,progress},{now});}
async function manualTransition(env,actor,manual,job,state,key,now){return readManualExecutionAfter(env,actor,manual,job,state,key,now);}
async function readManualExecutionAfter(env,actor,manual,job,state,key,now){await recordManualExecution(env,actor,{scope:SCOPE,jobId:job.jobId,expectedRevision:manual.revision,idempotencyKey:key,...state,checkpoint:{revision:job.revision,revisionHash:job.revisionHash,state:job.state}},{now});return currentManual(env,actor,job.jobId);}
function statusBundle(manual,job,lease){return {ok:true,schema:'CHUCK_MI09B_REFRESH_STATUS/v1',status:'current',jobId:job.jobId,workId:job.workId,sourceId:manual.sourceId,sourceHash:manual.expectedSourceHash,sourceVersion:manual.sourceVersion,job:{revision:job.revision,revisionHash:job.revisionHash,state:job.state,progress:structuredClone(job.progress),createdAt:job.createdAt,updatedAt:job.updatedAt},executionRevision:manual.revision,executionRevisionHash:manual.revisionHash,phase:manual.phase,attempt:manual.attempt,reasonCode:manual.reasonCode,nextAction:manual.nextAction,retryAt:manual.retryAt,output:structuredClone(manual.output),usage:structuredClone(manual.usage),lease:{status:lease.status,revision:lease.revision,activeJobId:lease.active?.jobId??null},updatedAt:manual.updatedAt};}
function addUsage(base,delta){return Object.fromEntries(Object.keys(base).map(key=>[key,base[key]+(delta[key]||0)]));}
function classifyFailure(error,attempt){const code=String(error?.message||'');if(code.includes('SOURCE_CHANGED')||code.includes('SOURCE_NOT_CURRENT')||code.includes('SOURCE_MISMATCH'))return {reasonCode:'source_stale'};if(attempt>=4)return {reasonCode:'retry_exhausted'};if(/UNAVAILABLE|HTTP|TIMEOUT|INJECTED|RACE/.test(code))return {reasonCode:'transient_failure'};return {reasonCode:'permanent_failure'};}
function commandInput(input,name){if(!plain(input)||!exact(input,COMMAND_KEYS)||!/^job_[a-f0-9]{40}$/.test(String(input.jobId||''))||!integer(input.expectedJobRevision,1,100)||!integer(input.expectedExecutionRevision,1,100)||!IDEMPOTENCY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09B_'+name);}

async function resolveSource(env,input,options){
  const value=options.resolveSource?await options.resolveSource(env,input):await resolveArchivedSource(env,input);
  if(!plain(value)||!exact(value,['meetingId','sourceHash','sourceVersion','wouldReuseOutput'])||value.meetingId!==input.meetingId||
    value.sourceHash!==input.expectedSourceHash||value.sourceVersion!==input.sourceVersion||typeof value.wouldReuseOutput!=='boolean')
    throw Error('MI09B_SOURCE_MISMATCH');
  return value;
}

async function resolveArchivedSource(env,input){
  const row=await intelDb(env).prepare('SELECT id,workspace_id,channel_id,root_ts,thread_hash,source_version,client_id,completeness FROM intel_cb_meetings WHERE id=?').bind(input.meetingId).first();
  if(!row||row.id!==input.meetingId||row.client_id!=='bremer'||row.completeness!=='complete'||row.thread_hash!==input.expectedSourceHash||row.source_version!==input.sourceVersion)
    throw Error('MI09B_SOURCE_NOT_CURRENT');
  const assembled=await assembleArchivedBremerInput(env,{workspaceId:row.workspace_id,channelId:row.channel_id,rootTs:row.root_ts,expectedHash:input.expectedSourceHash});
  if(assembled.meeting.id!==input.meetingId||assembled.meeting.thread_hash!==input.expectedSourceHash||assembled.meeting.source_version!==input.sourceVersion)
    throw Error('MI09B_SOURCE_NOT_CURRENT');
  const latest=await env.CHUCK_CB_ARCHIVE.get(`intelligence/v1/bremer/${input.meetingId}/intelligence.json`);
  let wouldReuseOutput=false;
  if(latest){try{const doc=await latest.json();wouldReuseOutput=doc?.source?.record_id===input.meetingId&&doc?.source?.source_hash===input.expectedSourceHash&&doc?.source?.source_version===input.sourceVersion&&doc?.processing?.ruleset_version===INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion;}catch{throw Error('MI09B_EXISTING_OUTPUT_INVALID');}}
  return {meetingId:input.meetingId,sourceHash:input.expectedSourceHash,sourceVersion:input.sourceVersion,wouldReuseOutput};
}

async function verifyPreviewReceipt(env,value){
  if(!plain(value)||!exact(value,RECEIPT_KEYS))throw Error('INVALID_MI09B_PREVIEW_RECEIPT');
  const {signature,...body}=value;
  if(body.schema!=='CHUCK_MI09B_PREVIEW_RECEIPT/v1'||!/^U_[a-f0-9]{32}$/.test(String(body.actorId||''))||
    body.scopeKey!=='client_private:bremer'||!MEETING.test(String(body.sourceId||''))||!HASH.test(String(body.expectedSourceHash||''))||
    !integer(body.sourceVersion,1,1_000_000)||body.parserExtractorVersion!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion||
    body.processorRulebookVersion!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion||body.permissionPolicyRevision!==POLICY_REVISION||
    !/^\d{4}-\d{2}-\d{2}$/.test(String(body.quotaUtcDay||''))||!integer(body.quotaRevision,0,100_000)||
    !/^[a-z][a-z0-9._-]{2,63}$/.test(String(body.quotaPolicyVersion||''))||body.estimatedChangedRevisions!==1||
    typeof body.wouldReuseOutput!=='boolean'||!validIso(body.issuedAt)||!validIso(body.expiresAt)||
    Date.parse(body.expiresAt)-Date.parse(body.issuedAt)!==600_000||!HASH.test(String(signature||''))||await sign(env,body)!==signature)
    throw Error('INVALID_MI09B_PREVIEW_RECEIPT');
  return structuredClone(value);
}

function collectionMustBeOff(env){if(String(env?.CHUCK_INTEL_ENABLED||'').toLowerCase()==='true'||String(env?.CHUCK_CB_EVIDENCE_ENABLED||'').toLowerCase()==='true')throw Error('MI09B_COLLECTION_MUST_BE_DISABLED');}
function subkey(value,suffix){const result=value+'-'+suffix;if(result.length>120)throw Error('INVALID_MI09B_START');return result;}
async function signingKey(env){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');return crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);}
async function sign(env,value){const bytes=await crypto.subtle.sign('HMAC',await signingKey(env),new TextEncoder().encode(canonicalJson(value)));return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');}
function validInstant(value){const result=value instanceof Date?new Date(value.getTime()):new Date(value);if(!Number.isFinite(result.getTime()))throw Error('INVALID_MI09_TIME');return result;}
function validIso(value){if(typeof value!=='string')return false;const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;}
function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exact(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}
