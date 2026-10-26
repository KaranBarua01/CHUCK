import {requireGrant,scopeKey} from './workspaceSourceRights.js';
import {canonicalJson,deriveWorkspaceJobId,deriveWorkspaceWorkId,sha256,validateWorkspaceWork} from './workspaceJobManifest.js';

const HASH=/^[a-f0-9]{64}$/;
const ACTOR=/^U_[a-f0-9]{32}$/;
const JOB=/^job_[a-f0-9]{40}$/;
const REQUEST=/^req_[a-f0-9]{40}$/;
const OPERATIONS=new Set(['capture','extract','connect','case_assess','external_refresh','reconcile']);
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

