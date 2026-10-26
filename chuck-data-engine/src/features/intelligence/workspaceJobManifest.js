import {scopeKey} from './workspaceSourceRights.js';

const WORK_KEYS=Object.freeze([
  'schema','scope','sourceDomain','sourceId','expectedSourceHash','sourceVersion','operation',
  'parserExtractorVersion','rulebookVersion','permissionPolicyRevision','originatingApprovedRequestId'
]);
const QUEUE_KEYS=Object.freeze([
  'schema','jobId','workId','scopeKey','operation','expectedSourceHash','sourceVersion',
  'permissionPolicyRevision','approvedRequestId'
]);
const OPERATIONS=Object.freeze(['capture','extract','connect','case_assess','external_refresh','reconcile']);
const HASH=/^[a-f0-9]{64}$/;
const SOURCE=/^(?:src|cb)_[a-f0-9]{40}$/;
const REQUEST=/^req_[a-f0-9]{40}$/;
const JOB=/^job_[a-f0-9]{40}$/;
const VERSION=/^[a-z][a-z0-9._-]{2,63}$/;

export function validateWorkspaceWork(input){
  if(!plain(input)||!exact(input,WORK_KEYS)||input.schema!=='CHUCK_MI09_WORK/v1'||
    !['internal','external'].includes(input.sourceDomain)||!SOURCE.test(String(input.sourceId||''))||
    !HASH.test(String(input.expectedSourceHash||''))||!integer(input.sourceVersion,1,1_000_000)||
    !OPERATIONS.includes(input.operation)||!VERSION.test(String(input.parserExtractorVersion||''))||
    !(input.rulebookVersion===null||VERSION.test(String(input.rulebookVersion||'')))||
    !VERSION.test(String(input.permissionPolicyRevision||''))||
    !REQUEST.test(String(input.originatingApprovedRequestId||'')))invalid('WORK');
  const key=scopeKey(input.scope);
  if(['case_assess','reconcile'].includes(input.operation)&&input.rulebookVersion===null)invalid('WORK');
  return {...input,scope:key==='company_internal'?{visibility:'company_internal'}:{visibility:'client_private',clientId:'bremer'}};
}

export async function deriveWorkspaceWorkId(input){
  return sha256(canonicalJson(validateWorkspaceWork(input)));
}

export async function deriveWorkspaceJobId(input){
  return 'job_'+(await deriveWorkspaceWorkId(input)).slice(0,40);
}

export function buildWorkspaceQueuePayload(input,{workId,jobId}){
  const value=validateWorkspaceWork(input);
  return validateWorkspaceQueuePayload({
    schema:'CHUCK_MI09_QUEUE/v1',jobId,workId,scopeKey:scopeKey(value.scope),operation:value.operation,
    expectedSourceHash:value.expectedSourceHash,sourceVersion:value.sourceVersion,
    permissionPolicyRevision:value.permissionPolicyRevision,approvedRequestId:value.originatingApprovedRequestId
  });
}

export function validateWorkspaceQueuePayload(input){
  if(!plain(input)||!exact(input,QUEUE_KEYS)||input.schema!=='CHUCK_MI09_QUEUE/v1'||!JOB.test(String(input.jobId||''))||
    !HASH.test(String(input.workId||''))||!['company_internal','client_private:bremer'].includes(input.scopeKey)||
    !OPERATIONS.includes(input.operation)||!HASH.test(String(input.expectedSourceHash||''))||
    !integer(input.sourceVersion,1,1_000_000)||!VERSION.test(String(input.permissionPolicyRevision||''))||
    !REQUEST.test(String(input.approvedRequestId||'')))invalid('QUEUE_PAYLOAD');
  return structuredClone(input);
}

export function canonicalJson(value){
  if(value===null||typeof value!=='object')return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(canonicalJson).join(',')+']';
  return '{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonicalJson(value[key])).join(',')+'}';
}

export async function sha256(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(typeof value==='string'?value:canonicalJson(value)));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}

function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exact(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function integer(value,min,max){return Number.isSafeInteger(value)&&value>=min&&value<=max;}
function invalid(part){throw Error(`INVALID_MI09_${part}`);}

