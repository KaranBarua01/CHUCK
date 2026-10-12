// Safe, operator-facing discovery diagnostics. No URLs, credentials,
// raw provider bodies, or stack traces are printed from external failures.
const CODE_LABELS=Object.freeze({
 ENOTFOUND:'DNS_RESOLUTION',EAI_AGAIN:'DNS_RESOLUTION',
 ECONNREFUSED:'CONNECTION_REFUSED',ECONNRESET:'CONNECTION_RESET',
 ETIMEDOUT:'NETWORK_TIMEOUT',UND_ERR_CONNECT_TIMEOUT:'NETWORK_TIMEOUT',
 CERT_HAS_EXPIRED:'TLS_CERTIFICATE',
 UNABLE_TO_VERIFY_LEAF_SIGNATURE:'TLS_CERTIFICATE',
 EEXIST:'OUTPUT_FILE_EXISTS',EACCES:'LOCAL_PERMISSION',
 EPERM:'LOCAL_PERMISSION',ENOENT:'LOCAL_PATH_MISSING',
});
const SAFE_MESSAGE=/^[a-zA-Z0-9][a-zA-Z0-9 ,:;.?!()/_-]{0,180}$/;
export function explainPublicDiscoveryFailure(error,{
 stage='unknown',quotaReserved=false,
}={}){
 const name=typeof error?.name==='string'?error.name:'Error';
 const code=typeof error?.cause?.code==='string'?error.cause.code:
  typeof error?.code==='string'?error.code:null;
 let category='UNCLASSIFIED',detail='See the local environment and provider availability.';
 if(name==='TimeoutError'||name==='AbortError'){
  category='REQUEST_TIMEOUT';
  detail='The public API request was cancelled or timed out; no automatic retry was made.';
 }else if(code&&Object.hasOwn(CODE_LABELS,code)){
  category=CODE_LABELS[code];
  detail=category==='OUTPUT_FILE_EXISTS'?
    'The output file already exists. Use a different filename; it was not overwritten.':
    category==='LOCAL_PATH_MISSING'?
    'A required local file or directory was missing.':
    category==='LOCAL_PERMISSION'?
    'The local file or directory was not writable or readable.':
    'The external provider connection failed (network/DNS/TLS condition).';
 }else if(name==='TypeError'&&typeof error.message==='string'&&
   SAFE_MESSAGE.test(error.message)&&
   !/credential|secret|password|token|key=/i.test(error.message)){
  detail=error.message;
  category=stage==='provider_request'?
   /^(?:GDELT API|Bing News RSS) returned HTTP 429/.test(detail)?'PROVIDER_RATE_LIMIT':
   /^(?:GDELT API|Bing News RSS) returned HTTP 5\d\d/.test(detail)?'PROVIDER_SERVER_ERROR':
   /^(?:GDELT API|Bing News RSS) returned HTTP \d{3}/.test(detail)?'PROVIDER_HTTP_ERROR':
   /non-JSON|Invalid public search API JSON/.test(detail)?'PROVIDER_FORMAT_ERROR':
   /fetch failed/.test(detail)?'NETWORK_ERROR':'PUBLIC_API_VALIDATION':
   stage.startsWith('local_')?'LOCAL_INPUT_OR_FILE':'VALIDATION';
 }else if(stage==='provider_request'){
  category='NETWORK_OR_PROVIDER_ERROR';
  detail='The public API did not complete; the original error was not a recognized validation error.';
 }else if(stage.startsWith('local_')){
  category='LOCAL_OPERATION_ERROR';
  detail='The local read or write failed; inspect file existence and permissions.';
 }
 return Object.freeze({
  stage,category,detail,
  budgetNotice:quotaReserved?
   'This invocation RESERVED one local GDELT daily allowance before failing. Do not reset the ledger or retry automatically.':
   'A reservation was not confirmed. Inspect the budget ledger read-only before another attempt.',
 });
}
