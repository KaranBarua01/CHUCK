const POLICY_KEYS=Object.freeze([
  'schema','enabled','scope','policyVersion','permissionPolicyRevision','maxActiveJobs',
  'changedMeetingRevisionsPerCheckpoint','approvedMeetingRevisionsPerUtcDay',
  'externalFetchesPerUtcDay','externalMinIntervalSeconds','maxRetriesAfterFirstFailure',
  'fetchDecompressedBytesMax','fetchTimeoutMilliseconds','fetchRedirectsMax',
  'warnAtFraction','pauseAtFraction','activation','approvedBy','approvedAt'
]);
const ACTIVATION_KEYS=Object.freeze(['sourceCapture','extraction','connected','caseAssessment','externalRefresh','scheduledDispatch']);
const ACTOR=/^U_[a-f0-9]{32}$/;
const VERSION=/^[a-z][a-z0-9._-]{2,63}$/;
const GATE=Object.freeze({
  capture:'MI_SOURCE_CAPTURE_ENABLED',extract:'MI_EXTRACTION_ENABLED',connect:'MI_CONNECTED_ENABLED',
  case_assess:'MI_CASE_ASSESSMENT_ENABLED',external_refresh:'MI_EXTERNAL_REFRESH_ENABLED',reconcile:'MI_CONNECTED_ENABLED'
});

export function loadWorkspaceAdmissionPolicy(env,work,scope){
  const raw=env?.CHUCK_MI_WORKLOAD_POLICY_JSON,gate=GATE[work?.operation];
  if(typeof raw!=='string'||!gate||env?.[gate]!=='true')throw Error('MI09_ADMISSION_DISABLED');
  let policy;try{policy=JSON.parse(raw);}catch{throw Error('INVALID_MI09_POLICY');}
  if(!plain(policy)||!exact(policy,POLICY_KEYS)||policy.schema!=='CHUCK_MI_WORKLOAD_POLICY/v1'||policy.enabled!==true||
    policy.scope!==scope||!VERSION.test(String(policy.policyVersion||''))||policy.permissionPolicyRevision!==work.permissionPolicyRevision||
    policy.maxActiveJobs!==1||policy.changedMeetingRevisionsPerCheckpoint!==4||policy.approvedMeetingRevisionsPerUtcDay!==25||
    policy.externalFetchesPerUtcDay!==10||policy.externalMinIntervalSeconds!==86400||policy.maxRetriesAfterFirstFailure!==3||
    policy.fetchDecompressedBytesMax!==1048576||policy.fetchTimeoutMilliseconds!==10000||policy.fetchRedirectsMax!==3||
    policy.warnAtFraction!==0.8||policy.pauseAtFraction!==1||!plain(policy.activation)||!exact(policy.activation,ACTIVATION_KEYS)||
    ACTIVATION_KEYS.some(key=>policy.activation[key]!==false)||!ACTOR.test(String(policy.approvedBy||''))||!validIso(policy.approvedAt))
    throw Error('INVALID_MI09_POLICY');
  return structuredClone(policy);
}

function validIso(value){if(typeof value!=='string')return false;const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;}
function plain(value){return Boolean(value)&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function exact(value,keys){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
