// BUILD_12A: Ohio (FIPS 39), 2017 NAICS 332710 — IN-MEMORY MOCK ONLY.
// This module has NO fetch, Request, transport callback, secret input,
// network, D1, Cloudflare, LYNX, source admission or paid inference.
// Validate a fictional byte-stream envelope then reuse BUILD_11F's
// original local JSON parser WITHOUT granting publisher authentication.
import {createHash} from 'node:crypto';
import {
 CBP_API_BASE,CBP_API_MAX_FILE_BYTES,
 inspectOperatorCbpApiJson,CBP_API_PILOT_STATUS,
} from './cbp23ApiPilotReview.js';

export const CBP12A_MOCK_MODE='chmi-build12a-cbp-api-in-memory-mock-v1';
export const CBP12A_MOCK_STATUS='FICTIONAL_FIXTURE_NEVER_PUBLISHER_AUTHENTICATED';
export const CBP12A_MOCK_MAX_MS=15000;
export const CBP12A_MOCK_MAX_BYTES=131072;
export const CBP12A_MOCK_MAX_CHUNKS=64;
export const CBP12A_MOCK_MAX_FRAME_BYTES=65536;
const PLAN_GET='NAME,NAICS2017,NAICS2017_LABEL,ESTAB,EMP,PAYANN,LFO,EMPSZES,YEAR,ESTAB_F,EMP_F,PAYANN_F';
const INPUT_FIELDS=['asOf','response'];
const RESPONSE_FIELDS=['status','contentType','contentLength',
 'redirectCount','attemptCount','completedAtMs','frames'];
const FRAME_FIELDS=['atMs','bytes'];
const PERMITTED_TYPES=new Set(['application/json','application/json; charset=utf-8']);
const DIGEST=/^[0-9a-f]{64}$/;

function exact(value,keys,label){
 if(!value||typeof value!=='object'||Array.isArray(value)||
  ![Object.prototype,null].includes(Object.getPrototypeOf(value))||
  Object.keys(value).length!==keys.length||
  Object.keys(value).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(value,k)))
  throw new TypeError('Invalid '+label+' fields');
}
const digest=value=>createHash('sha256').update(value).digest('hex');
function freezeMetric(m){
 return Object.freeze({value:m.value,status:m.status});
}
/**
 * Static allowlisted REVIEW preview, not a Request and not a runnable URL.
 * Never accept a caller URL, credentials, key, headers, host or overrides.
 */
export function makeOhioMachineShopsMockPlan(){
 return Object.freeze({
  mode:CBP12A_MOCK_MODE,executable:false,liveRequestAuthorized:false,
  credentialRegistrationAuthorized:false,serverSecretProvisioned:false,
  method:'GET',origin:'https://api.census.gov',path:'/data/2023/cbp',
  query:Object.freeze({
   get:PLAN_GET,for:'state:39',NAICS2017:'332710',
   LFO:'001',EMPSZES:'001',
  }),
  limits:Object.freeze({
   maxFutureRequestsAfterApproval:1,actualRequestsNow:0,
   redirects:0,retries:0,deadlineMs:CBP12A_MOCK_MAX_MS,
   maxBodyBytes:CBP12A_MOCK_MAX_BYTES,
  }),
 });
}
/** Restrict frames BEFORE Buffer.concat; all clocks/headers are injected test data. */
function inspectFakeFrames(response){
 exact(response,RESPONSE_FIELDS,'fictional response');
 if(response.status!==200||response.redirectCount!==0||
  response.attemptCount!==1||!Number.isSafeInteger(response.completedAtMs)||
  response.completedAtMs<0||response.completedAtMs>CBP12A_MOCK_MAX_MS)
  throw new TypeError('Mock response status, attempts, redirects or deadline are invalid');
 if(typeof response.contentType!=='string'||
  !PERMITTED_TYPES.has(response.contentType.toLowerCase()))
  throw new TypeError('Mock content type is not permitted');
 if(typeof response.contentLength!=='string'||
  !/^[1-9][0-9]{0,5}$/.test(response.contentLength)||
  Number(response.contentLength)>CBP12A_MOCK_MAX_BYTES)
  throw new TypeError('Mock declared response length is invalid');
 if(!Array.isArray(response.frames)||response.frames.length<1||
  response.frames.length>CBP12A_MOCK_MAX_CHUNKS)
  throw new TypeError('Mock response frame count is not permitted');
 const slices=[];
 let count=0,at=0;
 for(const frame of response.frames){
  exact(frame,FRAME_FIELDS,'fictional response frame');
  if(!Number.isSafeInteger(frame.atMs)||frame.atMs<at||
   frame.atMs>response.completedAtMs||
   !Buffer.isBuffer(frame.bytes)||frame.bytes.length<1||
   frame.bytes.length>CBP12A_MOCK_MAX_FRAME_BYTES)
   throw new TypeError('Mock frame time or byte size is invalid');
  count+=frame.bytes.length;
  if(count>CBP12A_MOCK_MAX_BYTES||
   count>Number(response.contentLength)||
   count>CBP_API_MAX_FILE_BYTES)
   throw new TypeError('Mock response exceeds byte ceiling');
  at=frame.atMs;
  slices.push(frame.bytes);
 }
 if(count!==Number(response.contentLength))
  throw new TypeError('Mock response length disagrees with frame bytes');
 return Object.freeze({
  bytes:Buffer.concat(slices,count),byteCount:count,
  frameCount:slices.length,
 });
}
function reportFingerprint(r){
 return digest(JSON.stringify({
  mode:r.mode,status:r.status,asOf:r.asOf,
  rawSha256:r.fixtureReceipt.originalByteSha256,
  originalByteCount:r.fixtureReceipt.originalByteCount,
  frameCount:r.fixtureReceipt.frameCount,
  declaredElapsedMs:r.fixtureReceipt.declaredElapsedMs,
  rowCount:r.fixtureSummary.checkedRows,
  establishments:r.fixtureSummary.establishments,
  employment:r.fixtureSummary.employment,
  payroll:r.fixtureSummary.annualPayrollThousands,
 }));
}
/**
 * This function never makes an HTTP call. It rejects spoofed approval,
 * transport claims, URLs, headers and secrets by accepting EXACT fixture
 * fields only. Raw bytes are not included in its returned safe report.
 */
export function inspectOhioMachineShopsMock(input){
 exact(input,INPUT_FIELDS,'BUILD_12A mock input');
 const frames=inspectFakeFrames(input.response);
 const reviewed=inspectOperatorCbpApiJson({
  bytes:frames.bytes,asOf:input.asOf,
  stateFips:'39',naics2017:'332710',
 });
 if(reviewed.status!==CBP_API_PILOT_STATUS||
  reviewed.checkedHistoricalRows!==1||
  reviewed.rows.length!==1||
  reviewed.rows[0].stateFips!=='39'||
  reviewed.rows[0].naics2017!=='332710'||
  reviewed.originalApiResponseTransportUnverified!==true||
  reviewed.publisherIdentityVerified!==false||
  reviewed.apiRequestExecuted!==false||
  reviewed.originalLocalSha256!==digest(frames.bytes))
  throw new TypeError('Mock review cannot establish publisher transport or multiple observations');
 const selected=reviewed.rows[0];
 const report={
  mode:CBP12A_MOCK_MODE,status:CBP12A_MOCK_STATUS,
  asOf:reviewed.asOf,plan:makeOhioMachineShopsMockPlan(),
  fixtureReceipt:Object.freeze({
   status:'UNTRUSTED_IN_MEMORY_FIXTURE_ONLY',
   expectedPublisherOrigin:CBP_API_BASE,
   statusCode:200,
   contentType:input.response.contentType.toLowerCase(),
   originalByteSha256:digest(frames.bytes),
   originalByteCount:frames.byteCount,
   frameCount:frames.frameCount,
   declaredElapsedMs:input.response.completedAtMs,
   actualTlsObserved:false,actualDnsObserved:false,
   actualWallClockDeadlineEnforced:false,
   authenticatedTransportReceipt:false,
  }),
  fixtureSummary:Object.freeze({
   stateFips:'39',naics2017:'332710',referenceYear:2023,
   checkedRows:reviewed.checkedHistoricalRows,
   establishments:freezeMetric(selected.establishments),
   employment:freezeMetric(selected.employees),
   annualPayrollThousands:freezeMetric(selected.annualPayrollThousands),
   originalDataPublisherAuthenticated:false,
   figuresAreFictional:true,
  }),
  credentialsAccepted:false,publisherAuthenticated:false,
  operatorApprovalForLiveRequest:false,
  liveApiRequests:0,realPublisherFetches:0,
  retries:0,redirects:0,
  productionD1Writes:0,cloudflareDeploys:0,
  paidModelCalls:0,newPaidResources:0,
  sourceAdmitted:false,marketDirectionProved:false,
 };
 report.mockReportSha256=reportFingerprint(report);
 return Object.freeze(report);
}
export function renderOhioMachineShopsMock(report){
 if(!report||report.mode!==CBP12A_MOCK_MODE||
  report.status!==CBP12A_MOCK_STATUS||
  report.plan?.executable!==false||
  report.plan?.liveRequestAuthorized!==false||
  report.plan?.origin!=='https://api.census.gov'||
  report.plan?.path!=='/data/2023/cbp'||
  report.plan?.query?.for!=='state:39'||
  report.plan?.query?.NAICS2017!=='332710'||
  report.fixtureReceipt?.authenticatedTransportReceipt!==false||
  report.fixtureReceipt?.actualTlsObserved!==false||
  report.fixtureReceipt?.actualWallClockDeadlineEnforced!==false||
  report.fixtureSummary?.figuresAreFictional!==true||
  report.fixtureSummary?.originalDataPublisherAuthenticated!==false||
  report.credentialsAccepted!==false||
  report.publisherAuthenticated!==false||
  report.operatorApprovalForLiveRequest!==false||
  report.liveApiRequests!==0||report.realPublisherFetches!==0||
  report.productionD1Writes!==0||report.cloudflareDeploys!==0||
  report.paidModelCalls!==0||report.newPaidResources!==0||
  report.sourceAdmitted!==false||report.marketDirectionProved!==false||
  !DIGEST.test(report.mockReportSha256??'')||
  !DIGEST.test(report.fixtureReceipt?.originalByteSha256??'')||
  reportFingerprint(report)!==report.mockReportSha256)
  throw new TypeError('Mock report has changed or contains unsupported trust claims');
 return [
  '# BUILD_12A | Ohio Machine Shops — FICTIONAL REPLAY',
  '**Publisher response captured:** NO',
  '**API key registered or used:** NO',
  '**Live data request approved:** NO',
  '**Year / classification:** 2023 CBP / 2017 NAICS 332710 / Ohio FIPS 39',
  '**Mock fixture bytes:** '+report.fixtureReceipt.originalByteCount,
  '**Mock local bytes SHA-256 (NOT a publisher signature):** '+
   report.fixtureReceipt.originalByteSha256,
  '**Synthetic establishment metric status:** '+
   report.fixtureSummary.establishments.status,
  '**Synthetic employment metric status:** '+
   report.fixtureSummary.employment.status,
  '**Synthetic payroll metric status:** '+
   report.fixtureSummary.annualPayrollThousands.status,
  '**Original source / current market direction:** NOT VERIFIED',
  '**No network calls, D1 writes, deployments, AI, or spending.**',
  '',
 ].join('\n');
}
