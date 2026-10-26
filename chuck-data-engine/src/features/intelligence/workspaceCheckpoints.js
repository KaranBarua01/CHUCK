import {requireGrant,scopeKey} from './workspaceSourceRights.js';
import {canonicalJson,deriveWorkspaceJobId,deriveWorkspaceWorkId,sha256,validateWorkspaceWork} from './workspaceJobManifest.js';

const HASH=/^[a-f0-9]{64}$/;
const ACTOR=/^U_[a-f0-9]{32}$/;
const JOB=/^job_[a-f0-9]{40}$/;
const REQUEST=/^req_[a-f0-9]{40}$/;
const IDEMPOTENCY=/^[A-Za-z0-9][A-Za-z0-9_-]{4,119}$/;
const OPERATIONS=new Set(['capture','extract','connect','case_assess','external_refresh','reconcile']);
const STATES=new Set(['admitted','running','paused','succeeded','failed','cancelled']);
const ADMISSION_KEYS=['work','expectedRevision','changedRevisions'];
const ROOT='workspace/v1/operations/';
const POLICY_VERSION='mi09-pilot-001';

export async function admitWorkspaceWork(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,ADMISSION_KEYS)||!integer(input.expectedRevision,0,100_000)||!integer(input.changedRevisions,1,4))
    throw Error('INVALID_MI09_ADMISSION');
  const work=validateWorkspaceWork(input.work),scope=scopeKey(work.scope);
  requireGrant(actor,work.scope,'source.review');
  if(work.operation==='external_refresh'&&input.changedRevisions!==1)throw Error('INVALID_MI09_ADMISSION');
  const bucket=workspaceBucket(env),instant=validInstant(options.now??new Date()),utcDay=instant.toISOString().slice(0,10);
  const limit=work.operation==='external_refresh'?10:25,units=input.changedRevisions;
  const workId=await deriveWorkspaceWorkId(work),jobId=await deriveWorkspaceJobId(work);
  const path=quotaPath(utcDay,scope,work.operation),receiptPath=admissionReceiptPath(scope,work.originatingApprovedRequestId);

  for(let attempt=0;attempt<8;attempt++){
    const previous=await readObject(bucket,path),head=previous?await verifyQuotaHead(env,previous.value,{utcDay,scope,operation:work.operation,limit}):emptyQuota(utcDay,scope,work.operation,limit);
    const prior=head.allocations.find(entry=>entry.approvedRequestId===work.originatingApprovedRequestId);
    if(prior){
      if(prior.workId!==workId||prior.jobId!==jobId||prior.actorId!==actor.userId||prior.units!==units)throw Error('IDEMPOTENCY_CONFLICT');
      await storeOnce(bucket,receiptPath,prior.receipt,'IMMUTABLE_MI09_RECEIPT_CONFLICT');
      return structuredClone(prior.receipt);
    }
    if(head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
    if(head.used+units>limit)throw Error('DAILY_QUOTA_EXHAUSTED');
    const revision=head.revision+1,recordedAt=instant.toISOString();
    const receipt={
      schema:'CHUCK_MI09_ADMISSION_RECEIPT/v1',ok:true,status:'admitted',jobId,workId,scopeKey:scope,
      operation:work.operation,utcDay,revision,used:head.used+units,limit,units,
      policyVersion:POLICY_VERSION,approvedRequestId:work.originatingApprovedRequestId,
      actorId:actor.userId,recordedAt,quotaKey:path
    };
    const body={
      schema:'CHUCK_MI09_QUOTA_HEAD/v1',utcDay,scopeKey:scope,operation:work.operation,
      policyVersion:POLICY_VERSION,revision,used:head.used+units,limit,
      allocations:[...head.allocations,{approvedRequestId:work.originatingApprovedRequestId,workId,jobId,actorId:actor.userId,units,receipt}]
    };
    const signed={...body,signature:await sign(env,body)};
    const saved=await bucket.put(path,canonicalJson(signed),{onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
    if(saved){await storeOnce(bucket,receiptPath,receipt,'IMMUTABLE_MI09_RECEIPT_CONFLICT');return receipt;}
    const actual=await readObject(bucket,path);
    if(actual){
      const verified=await verifyQuotaHead(env,actual.value,{utcDay,scope,operation:work.operation,limit});
      const recovered=verified.allocations.find(entry=>entry.approvedRequestId===work.originatingApprovedRequestId);
      if(recovered){
        if(recovered.workId!==workId||recovered.actorId!==actor.userId||recovered.units!==units)throw Error('IDEMPOTENCY_CONFLICT');
        await storeOnce(bucket,receiptPath,recovered.receipt,'IMMUTABLE_MI09_RECEIPT_CONFLICT');
        return structuredClone(recovered.receipt);
      }
    }
    throw Error('STALE_REVISION');
  }
  throw Error('MI09_ADMISSION_RACE');
}

export async function createWorkspaceJob(env,actor,input={}){
  if(!plain(input)||!exact(input,['work','admission']))throw Error('INVALID_MI09_JOB_CREATE');
  const work=validateWorkspaceWork(input.work),scope=scopeKey(work.scope),actorId=requireGrant(actor,work.scope,'source.review');
  const bucket=workspaceBucket(env),workId=await deriveWorkspaceWorkId(work),jobId=await deriveWorkspaceJobId(work);
  await verifyAdmission(env,work,input.admission,{workId,jobId,actorId});
  const path=jobHeadPath(jobId),previous=await readObject(bucket,path);
  if(previous){
    const loaded=await loadJob(env,jobId);
    if(loaded.head.workId!==workId||loaded.head.scopeKey!==scope)throw Error('MI09_JOB_CONFLICT');
    return structuredClone(loaded.head.commits[0].receipt);
  }
  const recordedAt=input.admission.recordedAt,progress=emptyProgress(),revision=1;
  const requestHash=await sha256({operation:'create',actorId,work,admissionRevision:input.admission.revision});
  const keyHash=await sha256(actorId+':'+work.originatingApprovedRequestId);
  const envelope={schema:'CHUCK_MI09_JOB_REVISION/v1',jobId,workId,scopeKey:scope,operation:work.operation,
    sourceVersion:work.sourceVersion,revision,state:'admitted',progress,previousRevisionHash:null,
    actorId,recordedAt,requestHash};
  const revisionHash=await sha256(envelope),historyKey=jobHistoryPath(jobId,revision,revisionHash);
  const receipt=jobReceipt({jobId,workId,scope,operation:work.operation,sourceVersion:work.sourceVersion,revision,revisionHash,state:'admitted',progress,recordedAt,createdAt:recordedAt});
  const body={schema:'CHUCK_MI09_JOB_HEAD/v1',jobId,workId,scopeKey:scope,operation:work.operation,sourceVersion:work.sourceVersion,
    revision,revisionHash,historyKey,state:'admitted',progress,createdAt:recordedAt,updatedAt:recordedAt,
    commits:[{keyHash,requestHash,receipt}]};
  await storeOnce(bucket,historyKey,envelope,'IMMUTABLE_MI09_HISTORY_CONFLICT');
  const saved=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if(saved)return receipt;
  const recovered=await loadJob(env,jobId);
  if(recovered?.head.workId===workId&&recovered.head.commits[0]?.requestHash===requestHash)return structuredClone(recovered.head.commits[0].receipt);
  throw Error('MI09_JOB_CONFLICT');
}

export async function recordWorkspaceCheckpoint(env,actor,input={},options={}){
  if(!plain(input)||!exact(input,['scope','jobId','expectedRevision','idempotencyKey','state','progress'])||!JOB.test(String(input.jobId||''))||
    !integer(input.expectedRevision,1,100)||!IDEMPOTENCY.test(String(input.idempotencyKey||''))||!STATES.has(input.state)||input.state==='admitted')
    throw Error('INVALID_MI09_CHECKPOINT');
  const scope=scopeKey(input.scope),actorId=requireGrant(actor,input.scope,'source.review'),progress=validateProgress(input.progress);
  const bucket=workspaceBucket(env),loaded=await loadJob(env,input.jobId);
  if(!loaded||loaded.head.scopeKey!==scope)throw Error('MI09_JOB_NOT_FOUND');
  const keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({operation:'checkpoint',actorId,jobId:input.jobId,state:input.state,progress});
  const prior=loaded.head.commits.find(commit=>commit.keyHash===keyHash);
  if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(prior.receipt);}
  if(loaded.head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
  if(!validTransition(loaded.head.state,input.state))throw Error('INVALID_MI09_TRANSITION');
  if(loaded.head.revision>=100)throw Error('MI09_CHECKPOINT_LIMIT_REACHED');
  const commandPath=jobCommandPath(input.jobId,actorId,keyHash),command=await stableCommand(bucket,commandPath,requestHash,options.now);
  const revision=loaded.head.revision+1,envelope={schema:'CHUCK_MI09_JOB_REVISION/v1',jobId:input.jobId,workId:loaded.head.workId,
    scopeKey:scope,operation:loaded.head.operation,sourceVersion:loaded.head.sourceVersion,revision,state:input.state,progress,
    previousRevisionHash:loaded.head.revisionHash,actorId,recordedAt:command.recordedAt,requestHash};
  const revisionHash=await sha256(envelope),historyKey=jobHistoryPath(input.jobId,revision,revisionHash),receipt=jobReceipt({
    jobId:input.jobId,workId:loaded.head.workId,scope,operation:loaded.head.operation,sourceVersion:loaded.head.sourceVersion,
    revision,revisionHash,state:input.state,progress,recordedAt:command.recordedAt,createdAt:loaded.head.createdAt
  });
  const body={...loaded.head,revision,revisionHash,historyKey,state:input.state,progress,updatedAt:command.recordedAt,
    commits:[...loaded.head.commits,{keyHash,requestHash,receipt}]};
  delete body.signature;
  await storeOnce(bucket,historyKey,envelope,'IMMUTABLE_MI09_HISTORY_CONFLICT');
  const saved=await bucket.put(jobHeadPath(input.jobId),canonicalJson({...body,signature:await sign(env,body)}),
    {onlyIf:{etagMatches:loaded.etag},httpMetadata:{contentType:'application/json'}});
  if(saved)return receipt;
  const actual=await loadJob(env,input.jobId),recovered=actual?.head.commits.find(commit=>commit.keyHash===keyHash);
  if(recovered){if(recovered.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(recovered.receipt);}
  throw Error('STALE_REVISION');
}

export async function readWorkspaceJobStatus(env,actor,input={}){
  if(!plain(input)||!exact(input,['scope','jobId'])||!JOB.test(String(input.jobId||'')))throw Error('INVALID_MI09_JOB_READ');
  const scope=scopeKey(input.scope);requireGrant(actor,input.scope,'read');
  const loaded=await loadJob(env,input.jobId);
  if(!loaded||loaded.head.scopeKey!==scope)return {ok:true,schema:'CHUCK_MI09_JOB_STATUS/v1',status:'not_found',jobId:input.jobId};
  const head=loaded.head;
  return {ok:true,schema:'CHUCK_MI09_JOB_STATUS/v1',status:'current',jobId:head.jobId,workId:head.workId,scopeKey:head.scopeKey,
    operation:head.operation,sourceVersion:head.sourceVersion,revision:head.revision,revisionHash:head.revisionHash,
    state:head.state,progress:structuredClone(head.progress),createdAt:head.createdAt,updatedAt:head.updatedAt};
}

export async function acquireWorkspaceLease(env,actor,input={},options={}){
  return mutateWorkspaceLease(env,actor,input,'acquire',options);
}

export async function releaseWorkspaceLease(env,actor,input={},options={}){
  return mutateWorkspaceLease(env,actor,input,'release',options);
}

async function mutateWorkspaceLease(env,actor,input,action,options){
  const keys=action==='acquire'?['scope','jobId','workId','expectedRevision','idempotencyKey']:['scope','jobId','expectedRevision','idempotencyKey'];
  if(!plain(input)||!exact(input,keys)||!JOB.test(String(input.jobId||''))||!integer(input.expectedRevision,0,10_000)||!IDEMPOTENCY.test(String(input.idempotencyKey||''))||
    (action==='acquire'&&!HASH.test(String(input.workId||''))))throw Error('INVALID_MI09_LEASE');
  const scope=scopeKey(input.scope),actorId=requireGrant(actor,input.scope,'source.review'),bucket=workspaceBucket(env);
  const job=await loadJob(env,input.jobId);
  if(!job||job.head.scopeKey!==scope||(action==='acquire'&&job.head.workId!==input.workId))throw Error('MI09_JOB_NOT_FOUND');
  const path=leaseHeadPath(scope),previous=await readObject(bucket,path),head=previous?await verifyLeaseHead(env,previous.value,scope):emptyLease(scope);
  const keyHash=await sha256(actorId+':'+input.idempotencyKey),requestHash=await sha256({action,actorId,scope,jobId:input.jobId,...(input.workId?{workId:input.workId}:{})});
  const prior=head.commits.find(commit=>commit.keyHash===keyHash);
  if(prior){if(prior.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(prior.receipt);}
  if(head.revision!==input.expectedRevision)throw Error('STALE_REVISION');
  if(action==='acquire'&&head.active)throw Error('ACTIVE_JOB_LIMIT_REACHED');
  if(action==='release'&&head.active?.jobId!==input.jobId)throw Error('MI09_LEASE_NOT_HELD');
  const command=await stableCommand(bucket,leaseCommandPath(scope,actorId,keyHash),requestHash,options.now),revision=head.revision+1;
  const active=action==='acquire'?{jobId:input.jobId,workId:input.workId,actorId,acquiredAt:command.recordedAt}:null;
  const receipt={schema:'CHUCK_MI09_LEASE_RECEIPT/v1',ok:true,active:action==='acquire',jobId:input.jobId,scopeKey:scope,revision,recordedAt:command.recordedAt};
  const event={schema:'CHUCK_MI09_LEASE_REVISION/v1',scopeKey:scope,revision,action,jobId:input.jobId,actorId,recordedAt:command.recordedAt,requestHash};
  const revisionHash=await sha256(event),historyKey=leaseHistoryPath(scope,revision,revisionHash);
  const body={schema:'CHUCK_MI09_LEASE_HEAD/v1',scopeKey:scope,policyVersion:POLICY_VERSION,revision,revisionHash,historyKey,active,
    commits:[...head.commits,{keyHash,requestHash,receipt}]};
  await storeOnce(bucket,historyKey,event,'IMMUTABLE_MI09_LEASE_HISTORY_CONFLICT');
  const saved=await bucket.put(path,canonicalJson({...body,signature:await sign(env,body)}),
    {onlyIf:previous?{etagMatches:previous.etag}:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});
  if(saved)return receipt;
  const actual=await readObject(bucket,path),verified=actual?await verifyLeaseHead(env,actual.value,scope):null,recovered=verified?.commits.find(commit=>commit.keyHash===keyHash);
  if(recovered){if(recovered.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return structuredClone(recovered.receipt);}
  if(action==='acquire'&&verified?.active)throw Error('ACTIVE_JOB_LIMIT_REACHED');
  throw Error('STALE_REVISION');
}

async function verifyAdmission(env,work,receipt,{workId,jobId,actorId}){
  const scope=scopeKey(work.scope),limit=work.operation==='external_refresh'?10:25,path=quotaPath(receipt?.utcDay,scope,work.operation);
  if(!plain(receipt)||receipt.schema!=='CHUCK_MI09_ADMISSION_RECEIPT/v1'||receipt.quotaKey!==path||receipt.workId!==workId||receipt.jobId!==jobId||
    receipt.scopeKey!==scope||receipt.operation!==work.operation||receipt.approvedRequestId!==work.originatingApprovedRequestId||receipt.actorId!==actorId)
    throw Error('INVALID_MI09_ADMISSION_RECEIPT');
  const saved=await readObject(workspaceBucket(env),path);if(!saved)throw Error('INVALID_MI09_ADMISSION_RECEIPT');
  const head=await verifyQuotaHead(env,saved.value,{utcDay:receipt.utcDay,scope,operation:work.operation,limit});
  const allocation=head.allocations.find(entry=>entry.approvedRequestId===work.originatingApprovedRequestId);
  if(!allocation||canonicalJson(allocation.receipt)!==canonicalJson(receipt))throw Error('INVALID_MI09_ADMISSION_RECEIPT');
}

async function loadJob(env,jobId){
  if(!JOB.test(String(jobId||'')))throw Error('INVALID_MI09_JOB_ID');
  const bucket=workspaceBucket(env),saved=await readObject(bucket,jobHeadPath(jobId));if(!saved)return null;
  const {signature,...head}=saved.value??{};
  if(!validJobHead(head,jobId)||!HASH.test(String(signature||''))||await sign(env,head)!==signature)throw Error('MI09_INTEGRITY_FAILURE');
  let previousHash=null;
  for(let index=0;index<head.commits.length;index++){
    const receipt=head.commits[index].receipt,key=jobHistoryPath(jobId,index+1,receipt.revisionHash),history=await readObject(bucket,key);
    if(!history||await sha256(history.value)!==receipt.revisionHash||!validJobRevision(history.value,head,receipt,previousHash))throw Error('MI09_INTEGRITY_FAILURE');
    previousHash=receipt.revisionHash;
  }
  if(previousHash!==head.revisionHash)throw Error('MI09_INTEGRITY_FAILURE');
  return {head,etag:saved.etag};
}
function validJobHead(head,jobId){
  return plain(head)&&exact(head,['schema','jobId','workId','scopeKey','operation','sourceVersion','revision','revisionHash','historyKey','state','progress','createdAt','updatedAt','commits'])&&
    head.schema==='CHUCK_MI09_JOB_HEAD/v1'&&head.jobId===jobId&&HASH.test(String(head.workId||''))&&
    ['company_internal','client_private:bremer'].includes(head.scopeKey)&&OPERATIONS.has(head.operation)&&integer(head.sourceVersion,1,1_000_000)&&
    integer(head.revision,1,100)&&HASH.test(String(head.revisionHash||''))&&head.historyKey===jobHistoryPath(jobId,head.revision,head.revisionHash)&&
    STATES.has(head.state)&&plain(head.progress)&&safeProgress(head.progress)&&validIso(head.createdAt)&&validIso(head.updatedAt)&&
    Array.isArray(head.commits)&&head.commits.length===head.revision&&new Set(head.commits.map(commit=>commit?.keyHash)).size===head.commits.length&&
    head.commits.every((commit,index)=>validJobCommit(commit,head,index+1));
}
function validJobCommit(commit,head,revision){
  const receipt=commit?.receipt;
  return plain(commit)&&exact(commit,['keyHash','requestHash','receipt'])&&HASH.test(String(commit.keyHash||''))&&HASH.test(String(commit.requestHash||''))&&
    plain(receipt)&&exact(receipt,['schema','ok','status','jobId','workId','scopeKey','operation','sourceVersion','revision','revisionHash','state','progress','recordedAt','createdAt'])&&
    receipt.schema==='CHUCK_MI09_JOB_RECEIPT/v1'&&receipt.ok===true&&receipt.status==='recorded'&&receipt.jobId===head.jobId&&
    receipt.workId===head.workId&&receipt.scopeKey===head.scopeKey&&receipt.operation===head.operation&&receipt.sourceVersion===head.sourceVersion&&
    receipt.revision===revision&&HASH.test(String(receipt.revisionHash||''))&&STATES.has(receipt.state)&&safeProgress(receipt.progress)&&
    validIso(receipt.recordedAt)&&validIso(receipt.createdAt);
}
function validJobRevision(value,head,receipt,previousHash){return plain(value)&&
  exact(value,['schema','jobId','workId','scopeKey','operation','sourceVersion','revision','state','progress','previousRevisionHash','actorId','recordedAt','requestHash'])&&
  value.schema==='CHUCK_MI09_JOB_REVISION/v1'&&value.jobId===head.jobId&&value.workId===head.workId&&value.scopeKey===head.scopeKey&&
  value.operation===head.operation&&value.sourceVersion===head.sourceVersion&&value.revision===receipt.revision&&value.state===receipt.state&&
  canonicalJson(value.progress)===canonicalJson(receipt.progress)&&value.previousRevisionHash===previousHash&&ACTOR.test(String(value.actorId||''))&&
  value.recordedAt===receipt.recordedAt&&HASH.test(String(value.requestHash||''));}
function jobReceipt({jobId,workId,scope,operation,sourceVersion,revision,revisionHash,state,progress,recordedAt,createdAt}){return {
  schema:'CHUCK_MI09_JOB_RECEIPT/v1',ok:true,status:'recorded',jobId,workId,scopeKey:scope,operation,sourceVersion,revision,revisionHash,state,
  progress:structuredClone(progress),recordedAt,createdAt
};}
function validateProgress(value){if(!safeProgress(value))throw Error('INVALID_MI09_PROGRESS');return structuredClone(value);}
function safeProgress(value){return plain(value)&&exact(value,['changedMeetingRevisions','externalFetches','retryCount'])&&integer(value.changedMeetingRevisions,0,25)&&integer(value.externalFetches,0,10)&&integer(value.retryCount,0,3);}
function emptyProgress(){return {changedMeetingRevisions:0,externalFetches:0,retryCount:0};}
function validTransition(from,to){if(['succeeded','failed','cancelled'].includes(from))return false;return ({admitted:['running','paused','failed','cancelled'],running:['running','paused','succeeded','failed','cancelled'],paused:['running','paused','failed','cancelled']}[from]||[]).includes(to);}
async function stableCommand(bucket,path,requestHash,now){
  const previous=await readObject(bucket,path);if(previous){if(previous.value?.schema!=='CHUCK_MI09_COMMAND/v1'||previous.value.requestHash!==requestHash||!validIso(previous.value.recordedAt))throw Error('IDEMPOTENCY_CONFLICT');return previous.value;}
  const value={schema:'CHUCK_MI09_COMMAND/v1',requestHash,recordedAt:validInstant(now??new Date()).toISOString()};
  const saved=await bucket.put(path,canonicalJson(value),{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(saved)return value;
  const collided=await readObject(bucket,path);if(collided?.value?.requestHash!==requestHash)throw Error('IDEMPOTENCY_CONFLICT');return collided.value;
}
function emptyLease(scope){return {schema:'CHUCK_MI09_LEASE_HEAD/v1',scopeKey:scope,policyVersion:POLICY_VERSION,revision:0,revisionHash:null,historyKey:null,active:null,commits:[]};}
async function verifyLeaseHead(env,value,scope){
  if(!plain(value))throw Error('MI09_INTEGRITY_FAILURE');const {signature,...head}=value;
  if(head.schema!=='CHUCK_MI09_LEASE_HEAD/v1'||head.scopeKey!==scope||head.policyVersion!==POLICY_VERSION||!integer(head.revision,1,10_000)||
    !HASH.test(String(head.revisionHash||''))||head.historyKey!==leaseHistoryPath(scope,head.revision,head.revisionHash)||
    !(head.active===null||(plain(head.active)&&exact(head.active,['jobId','workId','actorId','acquiredAt'])&&JOB.test(head.active.jobId)&&HASH.test(head.active.workId)&&ACTOR.test(head.active.actorId)&&validIso(head.active.acquiredAt)))||
    !Array.isArray(head.commits)||head.commits.length!==head.revision||head.commits.some((commit,index)=>!validLeaseCommit(commit,head,index+1))||
    !HASH.test(String(signature||''))||await sign(env,head)!==signature)throw Error('MI09_INTEGRITY_FAILURE');
  const event=await readObject(workspaceBucket(env),head.historyKey);if(!event||await sha256(event.value)!==head.revisionHash)throw Error('MI09_INTEGRITY_FAILURE');
  return head;
}
function validLeaseCommit(commit,head,revision){const receipt=commit?.receipt;return plain(commit)&&exact(commit,['keyHash','requestHash','receipt'])&&HASH.test(commit.keyHash)&&HASH.test(commit.requestHash)&&
  plain(receipt)&&receipt.schema==='CHUCK_MI09_LEASE_RECEIPT/v1'&&receipt.ok===true&&typeof receipt.active==='boolean'&&JOB.test(receipt.jobId)&&receipt.scopeKey===head.scopeKey&&receipt.revision===revision&&validIso(receipt.recordedAt);}
function jobHeadPath(jobId){return ROOT+jobId+'/manifest.json';}
function jobHistoryPath(jobId,revision,hash){return ROOT+jobId+'/history/'+String(revision).padStart(6,'0')+'-'+hash+'.json';}
function jobCommandPath(jobId,actorId,keyHash){return ROOT+jobId+'/commands/'+actorId+'/'+keyHash+'.json';}
function leaseHeadPath(scope){return ROOT+'leases/'+scope.replace(':','/')+'/head.json';}
function leaseCommandPath(scope,actorId,keyHash){return ROOT+'leases/'+scope.replace(':','/')+'/commands/'+actorId+'/'+keyHash+'.json';}
function leaseHistoryPath(scope,revision,hash){return ROOT+'leases/'+scope.replace(':','/')+'/history/'+String(revision).padStart(6,'0')+'-'+hash+'.json';}

function emptyQuota(utcDay,scope,operation,limit){return {schema:'CHUCK_MI09_QUOTA_HEAD/v1',utcDay,scopeKey:scope,operation,policyVersion:POLICY_VERSION,revision:0,used:0,limit,allocations:[]};}
async function verifyQuotaHead(env,value,expected){
  if(!plain(value)){throw Error('MI09_INTEGRITY_FAILURE');}
  const {signature,...head}=value;
  if(!HASH.test(String(signature||''))||head.schema!=='CHUCK_MI09_QUOTA_HEAD/v1'||head.utcDay!==expected.utcDay||
    head.scopeKey!==expected.scope||head.operation!==expected.operation||head.policyVersion!==POLICY_VERSION||head.limit!==expected.limit||
    !integer(head.revision,1,100_000)||!integer(head.used,1,head.limit)||!Array.isArray(head.allocations)||head.allocations.length!==head.revision||
    head.allocations.length>25||head.allocations.reduce((sum,item)=>sum+(item?.units||0),0)!==head.used||
    new Set(head.allocations.map(item=>item?.approvedRequestId)).size!==head.allocations.length||
    head.allocations.some(item=>!validAllocation(item,head)))throw Error('MI09_INTEGRITY_FAILURE');
  if(await sign(env,head)!==signature)throw Error('MI09_INTEGRITY_FAILURE');
  return head;
}
function validAllocation(item,head){
  if(!plain(item)||!exact(item,['approvedRequestId','workId','jobId','actorId','units','receipt'])||!REQUEST.test(String(item.approvedRequestId||''))||
    !HASH.test(String(item.workId||''))||!JOB.test(String(item.jobId||''))||!ACTOR.test(String(item.actorId||''))||!integer(item.units,1,4))return false;
  const r=item.receipt;
  return plain(r)&&r.schema==='CHUCK_MI09_ADMISSION_RECEIPT/v1'&&r.ok===true&&r.status==='admitted'&&r.jobId===item.jobId&&r.workId===item.workId&&
    r.scopeKey===head.scopeKey&&r.operation===head.operation&&r.utcDay===head.utcDay&&integer(r.revision,1,head.revision)&&integer(r.used,1,head.used)&&
    r.limit===head.limit&&r.units===item.units&&r.policyVersion===POLICY_VERSION&&r.approvedRequestId===item.approvedRequestId&&r.actorId===item.actorId&&
    validIso(r.recordedAt)&&r.quotaKey===quotaPath(head.utcDay,head.scopeKey,head.operation);
}
function workspaceBucket(env){const bucket=env?.CHUCK_CB_ARCHIVE;if(!bucket?.get||!bucket?.put)throw Error('WORKSPACE_BUCKET_UNAVAILABLE');return bucket;}
async function signingKey(env){const secret=env?.CHUCK_LYNX_WRITE_TOKEN;if(typeof secret!=='string'||secret.length<32)throw Error('MI09_SIGNING_UNAVAILABLE');return crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);}
async function sign(env,value){const bytes=await crypto.subtle.sign('HMAC',await signingKey(env),new TextEncoder().encode(canonicalJson(value)));return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');}
async function readObject(bucket,path){const object=await bucket.get(path);return object?{value:await object.json(),etag:object.etag}:null;}
async function storeOnce(bucket,path,value,error){const encoded=canonicalJson(value),saved=await bucket.put(path,encoded,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}});if(saved)return;const current=await readObject(bucket,path);if(!current||canonicalJson(current.value)!==encoded)throw Error(error);}
function quotaPath(day,scope,operation){if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!['company_internal','client_private:bremer'].includes(scope)||!OPERATIONS.has(operation))throw Error('INVALID_MI09_QUOTA_KEY');return ROOT+'quotas/'+day+'/'+scope.replace(':','/')+'/'+operation+'.json';}
function admissionReceiptPath(scope,requestId){if(!REQUEST.test(requestId))throw Error('INVALID_MI09_REQUEST_ID');return ROOT+'admissions/'+scope.replace(':','/')+'/'+requestId+'.json';}
function validInstant(value){const instant=value instanceof Date?new Date(value.getTime()):new Date(value);if(!Number.isFinite(instant.getTime()))throw Error('INVALID_MI09_TIME');return instant;}
function validIso(value){if(typeof value!=='string')return false;const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;}
function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exact(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}

