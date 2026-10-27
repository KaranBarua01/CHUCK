import {canonicalJson,sha256} from './workspaceJobManifest.js';
import {requireGrant} from './workspaceSourceRights.js';
import {intelDb} from './store.js';
import {assembleArchivedBremerInput,INTELLIGENCE_PROCESSOR_DESCRIPTOR} from './processedIntelligence.js';
import {
  admitWorkspaceWork,createWorkspaceJob,inspectWorkspaceAdmissionRecovery,readWorkspaceQuotaPreview
} from './workspaceCheckpoints.js';
import {createManualExecution} from './workspaceManualLedger.js';

const SCOPE=Object.freeze({visibility:'client_private',clientId:'bremer'});
const POLICY_REVISION='mi-03-v1';
const MEETING=/^cb_[a-f0-9]{40}$/;
const HASH=/^[a-f0-9]{64}$/;
const IDEMPOTENCY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const PREVIEW_KEYS=['meetingId','expectedSourceHash','sourceVersion'];
const START_KEYS=['previewReceipt','idempotencyKey'];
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
