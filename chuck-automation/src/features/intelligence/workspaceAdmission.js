const FLAG_MAP=Object.freeze({
  MI_SOURCE_CAPTURE_ENABLED:'sourceCapture',
  MI_EXTRACTION_ENABLED:'extraction',
  MI_CONNECTED_ENABLED:'connected',
  MI_CASE_ASSESSMENT_ENABLED:'caseAssessment',
  MI_EXTERNAL_REFRESH_ENABLED:'externalRefresh',
  MI_SCHEDULED_DISPATCH_ENABLED:'scheduledDispatch'
});
export const MI09_FLAG_NAMES=Object.freeze(Object.keys(FLAG_MAP));
const ACTIVATION_KEYS=Object.freeze(Object.values(FLAG_MAP));
const POLICY_KEYS=Object.freeze([
  'schema','enabled','scope','policyVersion','permissionPolicyRevision','maxActiveJobs',
  'changedMeetingRevisionsPerCheckpoint','approvedMeetingRevisionsPerUtcDay',
  'externalFetchesPerUtcDay','externalMinIntervalSeconds','maxRetriesAfterFirstFailure',
  'fetchDecompressedBytesMax','fetchTimeoutMilliseconds','fetchRedirectsMax',
  'warnAtFraction','pauseAtFraction','activation','approvedBy','approvedAt'
]);
const ACTOR=/^U_[a-f0-9]{32}$/;
const SCOPE=/^(?:company_internal|client_private:[a-z][a-z0-9_-]{1,49})$/;
const VERSION=/^[a-z][a-z0-9._-]{2,63}$/;

export function readWorkspaceActivation(env={}){
  return Object.fromEntries(Object.entries(FLAG_MAP).map(([flag,key])=>[key,env?.[flag]==='true']));
}

export function validateWorkspacePolicy(input){
  if(!plain(input)||!exactKeys(input,POLICY_KEYS)||input.schema!=='CHUCK_MI_WORKLOAD_POLICY/v1'||
    typeof input.enabled!=='boolean'||!SCOPE.test(String(input.scope||''))||
    !VERSION.test(String(input.policyVersion||''))||!VERSION.test(String(input.permissionPolicyRevision||''))||
    input.maxActiveJobs!==1||input.changedMeetingRevisionsPerCheckpoint!==4||
    input.approvedMeetingRevisionsPerUtcDay!==25||input.externalFetchesPerUtcDay!==10||
    input.externalMinIntervalSeconds!==86400||input.maxRetriesAfterFirstFailure!==3||
    input.fetchDecompressedBytesMax!==1048576||input.fetchTimeoutMilliseconds!==10000||
    input.fetchRedirectsMax!==3||input.warnAtFraction!==0.8||input.pauseAtFraction!==1||
    !plain(input.activation)||!exactKeys(input.activation,ACTIVATION_KEYS)||
    ACTIVATION_KEYS.some(key=>input.activation[key]!==false))invalid();
  if(input.enabled){
    if(!ACTOR.test(String(input.approvedBy||''))||!validInstant(input.approvedAt))invalid();
  }else if(input.approvedBy!==null||input.approvedAt!==null)invalid();
  return structuredClone(input);
}

export function loadWorkspacePolicy(env={}){
  const raw=env?.CHUCK_MI_WORKLOAD_POLICY_JSON;
  if(raw===undefined||raw===null||String(raw).trim()==='')return null;
  try{return validateWorkspacePolicy(JSON.parse(String(raw)));}catch{invalid();}
}

function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exactKeys(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function validInstant(value){if(typeof value!=='string'||value.length>35)return false;const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;}
function invalid(){throw Error('INVALID_MI09_POLICY');}

