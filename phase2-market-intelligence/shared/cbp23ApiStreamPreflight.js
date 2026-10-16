// BUILD_12A pre-live envelope: in-memory RESPONSE streaming and source-shape review.
// NO HTTP dispatcher or credential acquisition exists in this module.
// Injected response URLs and headers are UNTRUSTED TEST VALUES, NOT proof of TLS.
import {createHash} from 'node:crypto';
import {inspectOperatorCbpApiJson,CBP_API_PILOT_STATUS} from './cbp23ApiPilotReview.js';
import {makeOhioMachineShopsMockPlan} from './cbp23ApiMockCapture.js';

export const CBP12A_STREAM_MODE='chmi-12a-offline-response-stream-guard-v1';
export const CBP12A_STREAM_STATUS='INJECTED_BYTES_VALID_NOT_AUTHENTICATED';
export const CBP12A_STREAM_MAX_BYTES=131072;
export const CBP12A_STREAM_MAX_CHUNKS=64;
export const CBP12A_LIVE_REQUEST_ENABLED=false;

const READY_FALSE=[
 'publisherTransportAuthenticated','censusApiKeyRegistered',
 'operatorLiveRequestApproved','realHttpsRequestMade',
 'sourceAdmitted','productionD1WriteApproved','analysisApproved',
];
const REQUIRED_INPUT=['response','asOf','signal'];
const allowedCt=new Set(['application/json','application/json; charset=utf-8']);

function exact(x,keys,which){
 if(!x||typeof x!=='object'||Array.isArray(x)||
  ![Object.prototype,null].includes(Object.getPrototypeOf(x))||
  Object.keys(x).length!==keys.length||
  keys.some(k=>!Object.hasOwn(x,k))||
  Object.keys(x).some(k=>!keys.includes(k)))
  throw new TypeError('Invalid '+which+' fields');
}
function sameScopedUrl(maybeUrl){
 let u;
 try{u=new URL(maybeUrl);}catch{throw new TypeError('Invalid test response endpoint');}
 const p=makeOhioMachineShopsMockPlan();
 if(u.origin!==p.origin||u.pathname!==p.path||u.username!==''||
  u.password!==''||u.hash!==''||u.port!==''||
  Array.from(u.searchParams.keys()).length!==Object.keys(p.query).length+1||
  !u.searchParams.has('key')||u.searchParams.get('key')?.length<1||
  u.searchParams.get('key')?.length>256)
  throw new TypeError('Test response URL does not match fixed Census scope');
 for(const [key,value] of Object.entries(p.query)){
  if(u.searchParams.getAll(key).length!==1||
   u.searchParams.get(key)!==value)
   throw new TypeError('Test response scope differs from Ohio 332710');
 }
 if(u.searchParams.getAll('key').length!==1)
  throw new TypeError('Test response contains duplicate key parameters');
 return p;
}
async function nextFrame(reader,signal){
 if(signal.aborted)throw new TypeError('Injected stream deadline aborted');
 let onAbort;
 const abort=new Promise((_,reject)=>{
  onAbort=()=>reject(new TypeError('Injected stream deadline aborted'));
  signal.addEventListener('abort',onAbort,{once:true});
 });
 try{return await Promise.race([reader.read(),abort]);}
 finally{signal.removeEventListener('abort',onAbort);}
}
function validateResponse(r){
 if(!r||r.status!==200||r.redirected!==false||
  !(r.headers instanceof Headers)||
  !r.body||typeof r.body.getReader!=='function')
  throw new TypeError('Only successful nonredirected injected JSON streams are accepted');
 sameScopedUrl(r.url);
 const contentType=r.headers.get('content-type');
 if(typeof contentType!=='string'||!allowedCt.has(contentType.toLowerCase()))
  throw new TypeError('Expected JSON content-type in injected response');
 if(r.headers.has('location')||r.headers.has('set-cookie')||
  (r.headers.has('content-encoding')&&
   r.headers.get('content-encoding')?.toLowerCase()!=='identity'))
  throw new TypeError('Injected response carries forbidden redirect/cookie/encoding');
 const declared=r.headers.get('content-length');
 if(declared!==null&&
  (!/^[1-9][0-9]{0,5}$/.test(declared)||
   Number(declared)>CBP12A_STREAM_MAX_BYTES))
  throw new TypeError('Unacceptable declared response length');
 return {declared,contentType:contentType.toLowerCase()};
}
/**
 * Consume a WHATWG ReadableStream from an INJECTED fake HTTP response.
 * All response metadata can be forged by tests. Never confer source trust.
 * Limits actual accumulated bytes, not only untrusted Content-Length.
 */
export async function reviewInjectedOhioCbpStream(input){
 exact(input,REQUIRED_INPUT,'injected response intake');
 if(!(input.signal instanceof AbortSignal))
  throw new TypeError('A cancellation signal is required');
 const meta=validateResponse(input.response);
 const reader=input.response.body.getReader();
 const chunks=[];let size=0,count=0;
 try{
  for(;;){
   const frame=await nextFrame(reader,input.signal);
   if(frame.done)break;
   if(!(frame.value instanceof Uint8Array)||frame.value.byteLength<1)
    throw new TypeError('Invalid injected response frame');
   count++;
   if(count>CBP12A_STREAM_MAX_CHUNKS||
    size+frame.value.byteLength>CBP12A_STREAM_MAX_BYTES)
    throw new TypeError('Injected response exceeded frame or byte cap');
   size+=frame.value.byteLength;
   chunks.push(Buffer.from(frame.value));
  }
 }catch{
  try{void reader.cancel();}catch{}
  throw new TypeError('Injected stream rejected or aborted by safety bounds');
 }finally{reader.releaseLock();}
 if(size<20||meta.declared!==null&&size!==Number(meta.declared))
  throw new TypeError('Injected response body length mismatch');
 const bytes=Buffer.concat(chunks,size);
 const checked=inspectOperatorCbpApiJson({
  bytes,asOf:input.asOf,naics2017:'332710',stateFips:'39',
 });
 if(checked.status!==CBP_API_PILOT_STATUS||checked.checkedHistoricalRows!==1||
  checked.rows[0].stateFips!=='39'||checked.rows[0].naics2017!=='332710'||
  checked.originalApiResponseTransportUnverified!==true||
  checked.originalLocalSha256!==createHash('sha256').update(bytes).digest('hex'))
  throw new TypeError('Injected Census response structure not accepted');
 const s=checked.rows[0];
 return Object.freeze({
  mode:CBP12A_STREAM_MODE,status:CBP12A_STREAM_STATUS,
  referenceYear:2023,naicsVintage:'2017',stateFips:'39',naics2017:'332710',
  asOf:checked.asOf,
  fixtureReceipt:Object.freeze({
   byteCount:size,chunkCount:count,contentType:meta.contentType,
   byteSha256:checked.originalLocalSha256,
   urlOrCredentialRecorded:false,
   trueTlsOrDnsOriginObserved:false,realNetworkDeadlineProved:false,
  }),
  metricStatuses:Object.freeze({
   establishments:s.establishments.status,employment:s.employees.status,
   payroll:s.annualPayrollThousands.status,
  }),
  dataAreInjectedAndNotPublisherVerified:true,
  ...Object.fromEntries(READY_FALSE.map(k=>[k,false])),
  apiDataCalls:0,productionD1Writes:0,cloudflareDeploys:0,
  paidModelCalls:0,additionalSpendAuthorizedUsd:0,
 });
}
/**
 * A future approved runner requires separate code review and activation.
 * Deliberately no fetch, https.request, token/env read, CLI URL, or D1.
 */
export async function runLiveCbpCapture(){
 throw new TypeError('BLOCKED: separate operator authorization and reviewed transport implementation required');
}
