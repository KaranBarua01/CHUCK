import {canonicalJson,sha256} from './workspaceJobManifest.js';
import {inspectWorkspaceJobExecution} from './workspaceCheckpoints.js';
import {requireGrant,scopeKey} from './workspaceSourceRights.js';
import {INTELLIGENCE_PROCESSOR_DESCRIPTOR} from './processedIntelligence.js';

const ROOT='workspace/v1/operations/';
const JOB=/^job_[a-f0-9]{40}$/;
const HASH=/^[a-f0-9]{64}$/;
const ACTOR=/^U_[a-f0-9]{32}$/;
const REQUEST=/^req_[a-f0-9]{40}$/;
const SOURCE=/^cb_[a-f0-9]{40}$/;
const VERSION=/^[a-z0-9][a-z0-9._-]{2,63}$/;
const IDEMPOTENCY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const PHASES=new Set(['ready','running','pause_pending','paused','failure_committed','stale','needs_operator','quarantined','output_committed','completed']);
const REASONS=new Set(['owner_pause','transient_failure','source_stale','permanent_failure','retry_exhausted']);
const ACTIONS=new Set(['advance','retry_exact_command','resume','preview_current_source','operator_review','none']);
const JOB_STATES=new Set(['admitted','running','paused','succeeded','failed','cancelled']);
const STATE_KEYS=['phase','attempt','reasonCode','nextAction','retryAt','checkpoint','output','usage'];
const PIN_KEYS=['jobId','workId','scopeKey','operation','sourceId','expectedSourceHash','sourceVersion','parserExtractorVersion','processorRulebookVersion','permissionPolicyRevision','approvedRequestId'];
const HEAD_KEYS=['schema',...PIN_KEYS,'revision','revisionHash','historyKey',...STATE_KEYS,'createdAt','updatedAt','commits'];
const EVENT_KEYS=['schema',...PIN_KEYS,'revision','previousRevisionHash',...STATE_KEYS,'actorId','recordedAt','requestHash'];
const RECEIPT_KEYS=['schema','ok','status','jobId','workId','revision','revisionHash','phase','attempt','reasonCode','nextAction','retryAt','checkpointRevision','checkpointRevisionHash','checkpointState','outputHash','recordedAt'];
const OUTPUT_KEYS=['schema','status','sourceId','sourceHash','sourceVersion','rulesetVersion','coverage'];
const COVERAGE_KEYS=['source_line_count','accounted_line_count','classified_line_count','unclassified_line_count','structural_line_count'];
const USAGE_KEYS=['r2Reads','r2Writes','d1RowsRead','d1RowsWritten','cpuMilliseconds'];

export async function createManualExecution(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,['scope','jobId','idempotencyKey'])||!JOB.test(String(input.jobId||''))||
    !IDEMPOTENCY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09_MANUAL_CREATE');
  const scope=scopeKey(input.scope),actorId=requireGrant(actor,input.scope,'source.review'),bucket=manualBucket(env);
  const keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({operation:'create',actorId,jobId:input.jobId});
  const previous=await loadManual(env,input.jobId),prior=previous?.head.commits.find(commit=>commit.keyHash===keyHash);
  if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(prior.receipt);}
  if(previous)throw Error('STALE_REVISION');
  const context=await inspectWorkspaceJobExecution(env,actor,{scope:input.scope,jobId:input.jobId});
  assertContext(context,scope);
  if(context.state!=='admitted')throw Error('MI09_CHECKPOINT_MISMATCH');
  const state={phase:'ready',attempt:0,reasonCode:null,nextAction:'advance',retryAt:null,
    checkpoint:checkpointOf(context),output:null,usage:emptyUsage()};
  return commit(env,bucket,actorId,input.jobId,keyHash,requestHash,null,state,options.now,pinsFromContext(context));
}

export async function recordManualExecution(env,actor,input={},options={}){
  const keys=['scope','jobId','expectedRevision','idempotencyKey',...STATE_KEYS];
  if(!plain(input)||!exact(input,keys)||!JOB.test(String(input.jobId||''))||!integer(input.expectedRevision,1,100)||
    !IDEMPOTENCY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09_MANUAL_COMMAND');
  const scope=scopeKey(input.scope),actorId=requireGrant(actor,input.scope,'source.review'),bucket=manualBucket(env);
  const state=manualState(input),keyHash=await sha256(actorId+':'+input.idempotencyKey);
  const requestHash=await sha256({operation:'transition',actorId,jobId:input.jobId,state});
  const previous=await loadManual(env,input.jobId);if(!previous||previous.head.scopeKey!==scope)throw Error('MI09_MANUAL_NOT_FOUND');
  const prior=previous.head.commits.find(commit=>commit.keyHash===keyHash);
  if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(prior.receipt);}
  if(previous.head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
  if(state.output&&!validOutput(state.output,previous.head))throw Error('INVALID_MI09_MANUAL_STATE');
  if(!validTransition(previous.head,state))throw Error('INVALID_MI09_MANUAL_TRANSITION');
  const context=await inspectWorkspaceJobExecution(env,actor,{scope:input.scope,jobId:input.jobId});
  assertContext(context,scope,previous.head);
  if(canonicalJson(state.checkpoint)!==canonicalJson(checkpointOf(context)))throw Error('MI09_CHECKPOINT_MISMATCH');
  return commit(env,bucket,actorId,input.jobId,keyHash,requestHash,previous,state,options.now);
}

/** Read one fully verified historical command receipt; never repair or execute. */
export async function readManualExecutionReceipt(env,actor,input={}){
 if(!plain(input)||!exact(input,['scope','jobId','idempotencyKey'])||!JOB.test(String(input.jobId||''))||
  !IDEMPOTENCY.test(String(input.idempotencyKey||'')))throw Error('INVALID_MI09_MANUAL_READ');
 const scope=scopeKey(input.scope),actorId=requireGrant(actor,input.scope,'source.review');
 const saved=await loadManual(env,input.jobId);if(!saved||saved.head.scopeKey!==scope)return null;
 const keyHash=await sha256(actorId+':'+input.idempotencyKey),commit=saved.head.commits.find(item=>item.keyHash===keyHash);
 return commit?structuredClone(commit.receipt):null;
}

export async function readManualExecution(env,actor,input={}){
  if(!plain(input)||!exact(input,['scope','jobId'])||!JOB.test(String(input.jobId||'')))throw Error('INVALID_MI09_MANUAL_READ');
  const scope=scopeKey(input.scope);requireGrant(actor,input.scope,'source.review');
  const saved=await loadManual(env,input.jobId);if(!saved||saved.head.scopeKey!==scope)return {ok:true,schema:'CHUCK_MI09_MANUAL_STATUS/v1',status:'not_found',jobId:input.jobId};
  const h=saved.head;
  return {ok:true,schema:'CHUCK_MI09_MANUAL_STATUS/v1',status:'current',jobId:h.jobId,workId:h.workId,scopeKey:h.scopeKey,
    operation:h.operation,sourceId:h.sourceId,expectedSourceHash:h.expectedSourceHash,sourceVersion:h.sourceVersion,
    parserExtractorVersion:h.parserExtractorVersion,processorRulebookVersion:h.processorRulebookVersion,
    permissionPolicyRevision:h.permissionPolicyRevision,approvedRequestId:h.approvedRequestId,revision:h.revision,
    revisionHash:h.revisionHash,phase:h.phase,attempt:h.attempt,reasonCode:h.reasonCode,nextAction:h.nextAction,
    retryAt:h.retryAt,checkpoint:structuredClone(h.checkpoint),output:structuredClone(h.output),usage:structuredClone(h.usage),
    createdAt:h.createdAt,updatedAt:h.updatedAt};
}

async function commit(env,bucket,actorId,jobId,keyHash,requestHash,previous,state,now,initialPins=null){
  const pins=previous?pickPins(previous.head):initialPins,revision=(previous?.head.revision??0)+1;
  if(!pins||!validPins(pins))throw Error('INVALID_MI09_MANUAL_JOB');
  if(revision>100)throw Error('MI09_MANUAL_REVISION_LIMIT_REACHED');
  const command=await stableCommand(bucket,commandPath(jobId,actorId,keyHash),requestHash,now);
  const event={schema:'CHUCK_MI09_MANUAL_REVISION/v1',...pins,revision,previousRevisionHash:previous?.head.revisionHash??null,
    ...cloneState(state),actorId,recordedAt:command.recordedAt,requestHash};
  const revisionHash=await sha256(event),historyKey=historyPath(jobId,revision,revisionHash),outputHash=state.output?await sha256(state.output):null;
  const receipt={schema:'CHUCK_MI09_MANUAL_RECEIPT/v1',ok:true,status:'recorded',jobId,workId:pins.workId,
    revision,revisionHash,phase:state.phase,attempt:state.attempt,reasonCode:state.reasonCode,
    nextAction:state.nextAction,retryAt:state.retryAt,checkpointRevision:state.checkpoint.revision,
    checkpointRevisionHash:state.checkpoint.revisionHash,checkpointState:state.checkpoint.state,outputHash,recordedAt:command.recordedAt};
  const body={schema:'CHUCK_MI09_MANUAL_HEAD/v1',...pins,revision,revisionHash,historyKey,...cloneState(state),
    createdAt:previous?.head.createdAt??command.recordedAt,updatedAt:command.recordedAt,
    commits:[...(previous?.head.commits??[]),{keyHash,requestHash,receipt}]};
  await storeOnce(bucket,historyKey,event,'IMMUTABLE_MI09_MANUAL_HISTORY_CONFLICT');
  const signed={...body,signature:await sign(env,body)},saved=await bucket.put(headPath(jobId),canonicalJson(signed),{
    onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if(saved)return receipt;
  const actual=await loadManual(env,jobId),recovered=actual?.head.commits.find(item=>item.keyHash===keyHash);
  if(recovered){if(recovered.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(recovered.receipt);}
  throw Error('STALE_REVISION');
}

async function loadManual(env,jobId){
  if(!JOB.test(String(jobId||'')))throw Error('INVALID_MI09_JOB_ID');
  const bucket=manualBucket(env),saved=await readObject(bucket,headPath(jobId));if(!saved)return null;
  const {signature,...head}=saved.value??{};
  if(!validHead(head,jobId)||!HASH.test(String(signature||''))||await sign(env,head)!==signature)integrity();
  let previousHash=null,previousState=null;
  for(let index=0;index<head.commits.length;index++){
    const commit=head.commits[index],receipt=commit.receipt,history=await readObject(bucket,historyPath(jobId,index+1,receipt.revisionHash));
    if(!history||await sha256(history.value)!==receipt.revisionHash||!await validEvent(history.value,head,receipt,commit.requestHash,previousHash,previousState))integrity();
    previousHash=receipt.revisionHash;previousState=history.value;
  }
  if(previousHash!==head.revisionHash||!sameState(head,previousState)||head.createdAt!==head.commits[0].receipt.recordedAt||
    head.updatedAt!==head.commits.at(-1).receipt.recordedAt)integrity();
  return {head,etag:saved.etag};
}

function validHead(head,jobId){
  return plain(head)&&exact(head,HEAD_KEYS)&&head.schema==='CHUCK_MI09_MANUAL_HEAD/v1'&&head.jobId===jobId&&validPins(head)&&
    integer(head.revision,1,100)&&HASH.test(String(head.revisionHash||''))&&head.historyKey===historyPath(jobId,head.revision,head.revisionHash)&&
    validState(head,head)&&validIso(head.createdAt)&&validIso(head.updatedAt)&&Array.isArray(head.commits)&&head.commits.length===head.revision&&
    new Set(head.commits.map(item=>item?.keyHash)).size===head.commits.length&&head.commits.every((item,index)=>validCommit(item,head,index+1));
}
function validCommit(item,head,revision){
  const receipt=item?.receipt;
  return plain(item)&&exact(item,['keyHash','requestHash','receipt'])&&HASH.test(String(item.keyHash||''))&&HASH.test(String(item.requestHash||''))&&
    plain(receipt)&&exact(receipt,RECEIPT_KEYS)&&receipt.schema==='CHUCK_MI09_MANUAL_RECEIPT/v1'&&receipt.ok===true&&receipt.status==='recorded'&&
    receipt.jobId===head.jobId&&receipt.workId===head.workId&&receipt.revision===revision&&HASH.test(String(receipt.revisionHash||''))&&
    PHASES.has(receipt.phase)&&integer(receipt.attempt,0,4)&&(receipt.reasonCode===null||REASONS.has(receipt.reasonCode))&&
    ACTIONS.has(receipt.nextAction)&&(receipt.retryAt===null||validIso(receipt.retryAt))&&integer(receipt.checkpointRevision,1,100)&&
    HASH.test(String(receipt.checkpointRevisionHash||''))&&JOB_STATES.has(receipt.checkpointState)&&
    (receipt.outputHash===null||HASH.test(String(receipt.outputHash||'')))&&validIso(receipt.recordedAt);
}
async function validEvent(event,head,receipt,requestHash,previousHash,previousState){
  if(!plain(event)||!exact(event,EVENT_KEYS)||event.schema!=='CHUCK_MI09_MANUAL_REVISION/v1'||!validPins(event)||
    PIN_KEYS.some(key=>event[key]!==head[key])||event.revision!==receipt.revision||event.previousRevisionHash!==previousHash||
    !validState(event,head)||!ACTOR.test(String(event.actorId||''))||event.recordedAt!==receipt.recordedAt||event.requestHash!==requestHash||
    !sameReceiptState(event,receipt)||(event.output?await sha256(event.output):null)!==receipt.outputHash)return false;
  if(previousState===null)return event.revision===1&&event.phase==='ready'&&event.attempt===0&&event.checkpoint.state==='admitted';
  return validTransition(previousState,event);
}
function validPins(value){return HASH.test(String(value.workId||''))&&['company_internal','client_private:bremer'].includes(value.scopeKey)&&
  value.operation==='extract'&&SOURCE.test(String(value.sourceId||''))&&HASH.test(String(value.expectedSourceHash||''))&&integer(value.sourceVersion,1,1_000_000)&&
  value.parserExtractorVersion===INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion&&
  value.processorRulebookVersion===INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion&&VERSION.test(String(value.permissionPolicyRevision||''))&&
  REQUEST.test(String(value.approvedRequestId||''));}
function validState(value,pins=null){return PHASES.has(value.phase)&&integer(value.attempt,0,4)&&(value.reasonCode===null||REASONS.has(value.reasonCode))&&
  ACTIONS.has(value.nextAction)&&(value.retryAt===null||validIso(value.retryAt))&&validCheckpoint(value.checkpoint)&&
  (value.output===null||validOutput(value.output,pins))&&validUsage(value.usage)&&validPhaseShape(value);}
function validPhaseShape(value){
  const noReason=['ready','running','output_committed','completed'].includes(value.phase);
  if(noReason&&value.reasonCode!==null)return false;
  if(['ready','running'].includes(value.phase)&&(value.nextAction!=='advance'||value.retryAt!==null||value.output!==null))return false;
  if(value.phase==='output_committed'&&(value.nextAction!=='retry_exact_command'||value.retryAt!==null||!value.output))return false;
  if(value.phase==='completed'&&(value.nextAction!=='none'||value.retryAt!==null||!value.output||value.checkpoint.state!=='succeeded'))return false;
  if(value.phase==='pause_pending'&&(!['owner_pause','transient_failure'].includes(value.reasonCode)||value.nextAction!=='retry_exact_command'||value.output!==null))return false;
  if(value.phase==='paused'&&(!['owner_pause','transient_failure'].includes(value.reasonCode)||value.nextAction!=='resume'||value.output!==null||value.checkpoint.state!=='paused'))return false;
  if(value.reasonCode==='transient_failure'&&!validIso(value.retryAt))return false;
  if(value.reasonCode==='owner_pause'&&value.retryAt!==null)return false;
  if(value.phase==='failure_committed'&&(!['source_stale','permanent_failure','retry_exhausted'].includes(value.reasonCode)||value.nextAction!=='retry_exact_command'||value.output!==null))return false;
  if(value.phase==='stale'&&(value.reasonCode!=='source_stale'||value.nextAction!=='preview_current_source'||value.checkpoint.state!=='failed'||value.output!==null))return false;
  if(value.phase==='needs_operator'&&(value.reasonCode!=='permanent_failure'||value.nextAction!=='operator_review'||value.checkpoint.state!=='failed'||value.output!==null))return false;
  if(value.phase==='quarantined'&&(value.reasonCode!=='retry_exhausted'||value.nextAction!=='operator_review'||value.checkpoint.state!=='failed'||value.attempt!==4||value.output!==null))return false;
  return true;
}
function validTransition(previous,next){
  const allowed={ready:['running','pause_pending','failure_committed'],running:['output_committed','pause_pending','failure_committed'],
    pause_pending:['paused'],paused:['ready'],failure_committed:['stale','needs_operator','quarantined'],output_committed:['completed']};
  if(!(allowed[previous.phase]||[]).includes(next.phase))return false;
  if(next.phase==='running'){if(next.attempt!==previous.attempt+1||next.attempt>4)return false;}
  else if(next.attempt!==previous.attempt)return false;
  if(USAGE_KEYS.some(key=>next.usage[key]<previous.usage[key]))return false;
  if(['paused','stale','needs_operator','quarantined','completed'].includes(next.phase)&&
    (next.reasonCode!==previous.reasonCode&&previous.reasonCode!==null||next.output&&canonicalJson(next.output)!==canonicalJson(previous.output)))return false;
  if(next.phase==='ready'&&next.checkpoint.state!=='running')return false;
  if(next.phase==='running'&&next.checkpoint.state!=='running')return false;
  if(['pause_pending','failure_committed','output_committed'].includes(next.phase)&&!['admitted','running'].includes(next.checkpoint.state))return false;
  return true;
}
function validOutput(value,pins=null){return plain(value)&&exact(value,OUTPUT_KEYS)&&value.schema==='CHUCK_MI09_PROCESSOR_RECEIPT/v1'&&
  ['processed','unchanged'].includes(value.status)&&SOURCE.test(String(value.sourceId||''))&&HASH.test(String(value.sourceHash||''))&&
  integer(value.sourceVersion,1,1_000_000)&&VERSION.test(String(value.rulesetVersion||''))&&safeCoverage(value.coverage)&&
  (!pins||(value.sourceId===pins.sourceId&&value.sourceHash===pins.expectedSourceHash&&value.sourceVersion===pins.sourceVersion&&
    value.rulesetVersion===pins.processorRulebookVersion));}
function safeCoverage(value){return plain(value)&&exact(value,COVERAGE_KEYS)&&COVERAGE_KEYS.every(key=>integer(value[key],0,2_000_000))&&
  value.accounted_line_count===value.source_line_count&&value.classified_line_count+value.unclassified_line_count+value.structural_line_count===value.source_line_count;}
function validCheckpoint(value){return plain(value)&&exact(value,['revision','revisionHash','state'])&&integer(value.revision,1,100)&&HASH.test(String(value.revisionHash||''))&&JOB_STATES.has(value.state);}
function validUsage(value){return plain(value)&&exact(value,USAGE_KEYS)&&integer(value.r2Reads,0,5000)&&integer(value.r2Writes,0,100)&&
  integer(value.d1RowsRead,0,5000)&&integer(value.d1RowsWritten,0,100)&&integer(value.cpuMilliseconds,0,30000);}
function manualState(input){
  const value={phase:input.phase,attempt:input.attempt,reasonCode:input.reasonCode,nextAction:input.nextAction,retryAt:input.retryAt,
    checkpoint:structuredClone(input.checkpoint),output:structuredClone(input.output),usage:structuredClone(input.usage)};
  if(!validUsage(value.usage))throw Error('INVALID_MI09_MANUAL_USAGE');
  if(!validState(value))throw Error('INVALID_MI09_MANUAL_STATE');return value;
}
function assertContext(context,scope,head=null){
  if(context.scopeKey!==scope||context.operation!=='extract'||context.parserExtractorVersion!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.parserExtractorVersion||
    context.rulebookVersion!==null)throw Error('INVALID_MI09_MANUAL_JOB');
  if(head&&PIN_KEYS.some(key=>key==='processorRulebookVersion'?head[key]!==INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion:
    key==='jobId'?head[key]!==context.jobId:key==='scopeKey'?head[key]!==context.scopeKey:key==='sourceId'?head[key]!==context.sourceId:
    key==='expectedSourceHash'?head[key]!==context.expectedSourceHash:key==='approvedRequestId'?head[key]!==context.approvedRequestId:head[key]!==context[key]))
    integrity();
}
function checkpointOf(context){return {revision:context.revision,revisionHash:context.revisionHash,state:context.state};}
function pinsFromContext(context){return {jobId:context.jobId,workId:context.workId,scopeKey:context.scopeKey,operation:context.operation,
  sourceId:context.sourceId,expectedSourceHash:context.expectedSourceHash,sourceVersion:context.sourceVersion,
  parserExtractorVersion:context.parserExtractorVersion,processorRulebookVersion:INTELLIGENCE_PROCESSOR_DESCRIPTOR.rulebookVersion,
  permissionPolicyRevision:context.permissionPolicyRevision,approvedRequestId:context.approvedRequestId};}
function pickPins(value){return Object.fromEntries(PIN_KEYS.map(key=>[key,value[key]]));}
function cloneState(value){return Object.fromEntries(STATE_KEYS.map(key=>[key,structuredClone(value[key])]));}
function sameState(a,b){return b!==null&&STATE_KEYS.every(key=>canonicalJson(a[key])===canonicalJson(b[key]));}
function sameReceiptState(event,receipt){return event.phase===receipt.phase&&event.attempt===receipt.attempt&&event.reasonCode===receipt.reasonCode&&
  event.nextAction===receipt.nextAction&&event.retryAt===receipt.retryAt&&event.checkpoint.revision===receipt.checkpointRevision&&
  event.checkpoint.revisionHash===receipt.checkpointRevisionHash&&event.checkpoint.state===receipt.checkpointState;}
function emptyUsage(){return {r2Reads:0,r2Writes:0,d1RowsRead:0,d1RowsWritten:0,cpuMilliseconds:0};}

async function stableCommand(bucket,path,requestHash,now){
  const saved=await readObject(bucket,path);if(saved){if(!plain(saved.value)||!exact(saved.value,['schema','requestHash','recordedAt'])||saved.value.schema!=='CHUCK_MI09_MANUAL_COMMAND/v1'||saved.value.requestHash!==requestHash||!validIso(saved.value.recordedAt))throw Error('IDEMPOTENCY_CONFLICT');return saved.value;}
  const value={schema:'CHUCK_MI09_MANUAL_COMMAND/v1',requestHash,recordedAt:validInstant(now??new Date()).toISOString()};
  const result=await bucket.put(path,canonicalJson(value),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(result)return value;
  const collided=await readObject(bucket,path);if(!collided||collided.value.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return collided.value;
}
async function storeOnce(bucket,path,value,error){const encoded=canonicalJson(value),saved=await bucket.put(path,encoded,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(saved)return;const current=await readObject(bucket,path);if(!current||canonicalJson(current.value)!==encoded)throw Error(error);}
function manualBucket(env){const bucket=env?.CHUCK_CB_ARCHIVE;if(!bucket?.get||!bucket?.put)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return bucket;}
async function signingKey(env){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');return crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);}
async function sign(env,value){const bytes=await crypto.subtle.sign('HMAC',await signingKey(env),new TextEncoder().encode(canonicalJson(value)));return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');}
async function readObject(bucket,path){const object=await bucket.get(path);return object?{value:await object.json(),etag:object.etag}:null;}
function headPath(jobId){return ROOT+jobId+'/manual/head.json';}
function historyPath(jobId,revision,hash){return ROOT+jobId+'/manual/history/'+String(revision).padStart(6,'0')+'-'+hash+'.json';}
function commandPath(jobId,actorId,keyHash){return ROOT+jobId+'/manual/commands/'+actorId+'/'+keyHash+'.json';}
function validInstant(value){const instant=value instanceof Date?new Date(value.getTime()):new Date(value);if(!Number.isFinite(instant.getTime()))throw Error('INVALID_MI09_TIME');return instant;}
function validIso(value){if(typeof value!=='string')return false;const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;}
function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exact(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}
function integrity(){throw Error('MI09_MANUAL_INTEGRITY_FAILURE');}
