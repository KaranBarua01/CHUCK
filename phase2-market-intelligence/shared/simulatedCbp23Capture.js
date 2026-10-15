// BUILD_11A — nonexecuting Census CBP synthetic HTTPS capture boundary.
// Accepts plain fixture metadata + raw Buffer chunks ONLY. There is NO
// transport callback, actual network dispatch, Request, Worker, D1, or trust grant.
import {createHash} from 'node:crypto';
import {CBP23_CANONICAL_URL,CBP23_ZIP_MAX_BYTES}
 from './cbp23ZipOffline.js';
import {validateExactHttpsDestination} from './offlineNetworkPolicy.js';
import {createCbp23AccessPreflightDraft,buildCbp23AccessPreflight}
 from './cbp23AccessPreflight.js';
import {inspectOfflineCbp23Custody} from './cbp23LocalCustody.js';

export const SYNTH_CAPTURE_MODE='chmi-cbp23-synthetic-https-capture-v1';
export const SYNTH_CAPTURE_STATUS='SIMULATED_BYTES_VALID_SOURCE_NOT_AUTHENTICATED';
export const SYNTH_CAPTURE_TIMEOUT_MS=30000;
export const SYNTH_CAPTURE_MAX_CHUNKS=256;
export const SYNTH_CAPTURE_MAX_CHUNK_BYTES=262144;
const REQUEST_KEYS=['url','method','redirect','credentials','cache',
 'headers','body','attempt','retries','timeoutMs','maxBodyBytes'];
const RESPONSE_KEYS=['finalUrl','status','headers','chunks','completedAtMs',
 'redirectCount','attemptCount'];
const CHUNK_KEYS=['atMs','bytes'];
const HEADERS=['content-type','content-length','etag','last-modified'];
const FIELDS=['request','response','accessDraft','asOf','codes','states'];
const INVARIANT_FALSE=['publisherBytesAuthenticated','sourceRightsApproved',
 'originalTransportAuthenticated','liveCollectorEnabled',
 'marketGrowthEstablished','publicationEligible','analystAutoRunAllowed',
 'productionReady','sourceCollectionEnabled','lynxIntegrationEnabled'];
const SHA=/^[a-f0-9]{64}$/;
function exact(x,keys,label){
 if(x===null||typeof x!=='object'||Array.isArray(x)||
  Object.keys(x).length!==keys.length||
  Object.keys(x).some(k=>!keys.includes(k))||
  keys.some(k=>!Object.hasOwn(x,k)))
  throw new TypeError('Invalid '+label+' fixture fields');
}
/** A literal, inspectable plan, NOT a Request and NOT an executor. */
export function makeSyntheticCbp23Request(){
 return Object.freeze({
  url:CBP23_CANONICAL_URL,method:'GET',redirect:'manual',
  credentials:'omit',cache:'no-store',
  headers:Object.freeze({accept:'application/zip'}),
  body:null,attempt:1,retries:0,
  timeoutMs:SYNTH_CAPTURE_TIMEOUT_MS,
  maxBodyBytes:CBP23_ZIP_MAX_BYTES,
 });
}
function requestFixture(x){
 exact(x,REQUEST_KEYS,'synthetic request plan');
 exact(x.headers,['accept'],'synthetic request headers');
 const wanted=makeSyntheticCbp23Request();
 if(!validateExactHttpsDestination(x.url,CBP23_CANONICAL_URL,'www2.census.gov')||
  Object.entries(wanted).some(([k,v])=>k!=='headers'&&x[k]!==v)||
  x.headers.accept!==wanted.headers.accept)
  throw new TypeError('Synthetic plan changed exact HTTPS host, GET, safety limits or credentials');
}
function httpHeaderText(x,label){
 if(typeof x!=='string'||x.length<1||x.length>160||
  !/^[\x20-\x7e]+$/.test(x))
  throw new TypeError('Unsafe '+label+' fixture HTTP metadata');
}
function responseFixture(x){
 exact(x,RESPONSE_KEYS,'synthetic HTTP response');
 if(x.finalUrl!==CBP23_CANONICAL_URL||x.status!==200||
  x.redirectCount!==0||x.attemptCount!==1||
  !Number.isSafeInteger(x.completedAtMs)||
  x.completedAtMs<0||x.completedAtMs>SYNTH_CAPTURE_TIMEOUT_MS)
  throw new TypeError('Synthetic fixture is redirected, multi-attempt, non-200 or timed out');
 if(x.headers===null||typeof x.headers!=='object'||
  Array.isArray(x.headers)||
  Object.keys(x.headers).length<2||
  Object.keys(x.headers).some(k=>!HEADERS.includes(k)))
  throw new TypeError('Only narrowly allowed HTTP response metadata is permitted');
 for(const key of ['content-type','content-length'])
  if(!Object.hasOwn(x.headers,key))
   throw new TypeError('Synthetic response missing required '+key);
 if(!['application/zip','application/octet-stream']
  .includes(x.headers['content-type']))
  throw new TypeError('Unexpected synthetic archive content type');
 if(typeof x.headers['content-length']!=='string'||
  !/^[1-9]\d{0,7}$/.test(x.headers['content-length']))
  throw new TypeError('Synthetic content length must be bounded decimal text');
 const declared=Number(x.headers['content-length']);
 if(declared>CBP23_ZIP_MAX_BYTES)
  throw new TypeError('Synthetic archive exceeds 24MiB response ceiling');
 for(const key of ['etag','last-modified'])
  if(Object.hasOwn(x.headers,key))httpHeaderText(x.headers[key],key);
 if(!Array.isArray(x.chunks)||x.chunks.length<1||
  x.chunks.length>SYNTH_CAPTURE_MAX_CHUNKS)
  throw new TypeError('Synthetic response frame count exceeds bounded envelope');
 let total=0,at=0;
 const slices=[];
 for(const frame of x.chunks){
  exact(frame,CHUNK_KEYS,'synthetic data frame');
  if(!Number.isSafeInteger(frame.atMs)||frame.atMs<at||
   frame.atMs>x.completedAtMs||
   !Buffer.isBuffer(frame.bytes)||frame.bytes.length<1||
   frame.bytes.length>SYNTH_CAPTURE_MAX_CHUNK_BYTES)
   throw new TypeError('Synthetic frame exceeds byte, monotonic-time or content limits');
  total+=frame.bytes.length;
  if(total>declared||total>CBP23_ZIP_MAX_BYTES)
   throw new TypeError('Synthetic frame bytes exceed declared or maximum response size');
  at=frame.atMs;
  slices.push(frame.bytes);
 }
 if(total!==declared)
  throw new TypeError('Synthetic response length does not equal actual fixture bytes');
 return Object.freeze({
  bytes:Buffer.concat(slices,total),
  size:total,frameCount:slices.length,
  elapsedMs:x.completedAtMs,simulatedHeaderEtag:x.headers.etag??null,
  simulatedHeaderLastModified:x.headers['last-modified']??null,
  contentType:x.headers['content-type'],
 });
}
/**
 * Checks an injected, in-memory fake response and recomputes BUILD_10Z custody.
 * Passing cannot authenticate real DNS, TLS, publisher, edition or access.
 * It cannot ever dispatch a network request or issue an approval.
 */
export async function inspectSyntheticCbp23Capture(input){
 exact(input,FIELDS,'synthetic capture input');
 requestFixture(input.request);
 // The 10J host-specific policy remains blocked even if every human review
 // is operator_reported. Unknown rights cannot be converted into approval.
 const draft=input.accessDraft===null?
  createCbp23AccessPreflightDraft():input.accessDraft;
 const access=buildCbp23AccessPreflight({draft,asOf:input.asOf});
 if(access.proposedTransport?.url!==CBP23_CANONICAL_URL||
  access.proposedTransport?.method!=='GET'||
  access.proposedTransport?.maxArchiveBytes!==CBP23_ZIP_MAX_BYTES||
  access.proposedTransport?.timeoutMs!==SYNTH_CAPTURE_TIMEOUT_MS||
  access.proposedTransport?.maxAttemptsPerAuthorization!==1||
  access.proposedTransport?.maxRetries!==0||
  access.proposedTransport?.maxRedirects!==0||
  access.proposedTransport?.allowCookies!==false||
  access.proposedTransport?.allowAuthenticationHeaders!==false||
  access.proposedTransport?.executable!==false||
  access.sourcePermissionsIndependentlyCleared!==false||
  access.operatorReleaseAuthorized!==false||
  access.sourceCollectionEnabled!==false||
  access.actualPublisherRequests!==0)
  throw new TypeError('10J source review cannot enable synthetic publisher access');
 const fake=responseFixture(input.response);
 // The original simulated bytes, rather than user-supplied hash metadata,
 // are passed to the accepted local ZIP/CSV custody validator.
 const custody=await inspectOfflineCbp23Custody({
  archiveBytes:fake.bytes,asOf:input.asOf,codes:input.codes,
  states:input.states,receipt:null,
 });
 const hash=createHash('sha256').update(fake.bytes).digest('hex');
 if(hash!==custody.archive.locallyComputedZipSha256||
  custody.publisherBytesAuthenticated!==false||
  custody.sourceCollectionEnabled!==false||
  custody.publicationEligible!==false||
  custody.networkRequests!==0||custody.d1Writes!==0)
  throw new TypeError('10Z archive digest or untrusted local custody boundary changed');
 const stops=Object.freeze([
  'injected_frames_are_test_bytes_not_an_http_or_tls_acquisition',
  'simulated_frame_timestamps_are_not_a_real_wall_clock_timeout',
  'source_rights_robots_revisions_and_www2_bulk_policy_not_cleared',
  'no_actual_dns_tls_connection_pin_or_publisher_origin_attestation',
  '10z_local_crc_sha_and_layout_only_prove_internal_fixture_integrity',
  'matching_10i_local_hash_does_not_validate_original_publisher_release',
  'no_approved_collector_egress_api_or_authenticated_capture_receipt',
  'human_source_access_review_and_separate_operator_authorization_required',
 ]);
 return Object.freeze({
  mode:SYNTH_CAPTURE_MODE,status:SYNTH_CAPTURE_STATUS,
  origin:'injected_in_memory_synthetic_fixture',asOf:input.asOf,
  sourceId:'census_cbp_state_2023',
  requestPlan:makeSyntheticCbp23Request(),
  fixtureObservation:Object.freeze({
   exactResponseUrl:CBP23_CANONICAL_URL,statusCode:200,
   simulatedElapsedMs:fake.elapsedMs,
   bytesReceivedInMemory:fake.size,chunkCount:fake.frameCount,
   contentType:fake.contentType,
   untrustedEtag:fake.simulatedHeaderEtag,
   untrustedLastModified:fake.simulatedHeaderLastModified,
   locallyComputedBodySha256:hash,
   simulatedRedirectCount:0,simulatedAttemptCount:1,
   realTlsVerified:false,realDnsVerified:false,
   wallClockDeadlineEnforcedOnRealRequest:false,
  }),
  originalArchiveCustody:Object.freeze({
   originalZipSha256:custody.archive.locallyComputedZipSha256,
   acceptedPrevious10IZipSha256:custody.archive.accepted10ILocalSha256,
   matchesHistorical10ILocalBytes:custody.archive.matches10ILocalCopy,
   originalCsvSha256:custody.archive.locallyComputedFullCsvSha256,
   validZipMemberCrcAndLayout:true,
   scannedRows:custody.archive.scannedCsvRows,
   selectedRows:custody.archive.matchedTotalsRows,
   suppressedSelectedRows:custody.dataInterpretation.suppressedSelectedRows,
   publisherAttested:false,releaseEditionVerified:false,
  }),
  sourceReview:Object.freeze({
   mode:access.mode,status:access.status,
   reportedHumanChecks:access.humanChecksReported,
   pendingHumanChecks:access.humanChecksPending,
   independentRightsVerification:false,
   actualPublisherRequests:0,
  }),
  blockers:stops,
  ...Object.fromEntries(INVARIANT_FALSE.map(k=>[k,false])),
  sourceCaptureExecuted:false,simulatedOnly:true,
  networkRequests:0,automatedPublisherRequests:0,
  d1Writes:0,cloudflareWrites:0,modelCalls:0,
 });
}
export function renderSyntheticCbp23Capture(report){
 if(!report||report.mode!==SYNTH_CAPTURE_MODE||
  report.status!==SYNTH_CAPTURE_STATUS||
  INVARIANT_FALSE.some(k=>report[k]!==false)||
  report.sourceCaptureExecuted!==false||report.simulatedOnly!==true||
  report.networkRequests!==0||report.automatedPublisherRequests!==0||
  report.d1Writes!==0||report.cloudflareWrites!==0||report.modelCalls!==0||
  report.sourceReview?.independentRightsVerification!==false||
  report.originalArchiveCustody?.publisherAttested!==false||
  report.originalArchiveCustody?.releaseEditionVerified!==false||
  report.fixtureObservation?.realTlsVerified!==false||
  report.fixtureObservation?.realDnsVerified!==false||
  report.fixtureObservation?.wallClockDeadlineEnforcedOnRealRequest!==false||
  !SHA.test(report.fixtureObservation?.locallyComputedBodySha256??'')||
  !Array.isArray(report.blockers)||report.blockers.length<6)
  throw new TypeError('Only simulated, never-authorized capture receipts may be rendered');
 const o=report.fixtureObservation,a=report.originalArchiveCustody;
 return [
  '# CHUCK | BUILD_11A Injected-response capture — SIMULATION ONLY','',
  '**Official target (no request sent):** '+CBP23_CANONICAL_URL,
  '**Synthetic HTTP status:** '+o.statusCode,
  '**Frames / bytes / simulated elapsed ms:** '+o.chunkCount+
    ' / '+o.bytesReceivedInMemory+' / '+o.simulatedElapsedMs,
  '**SHA256 of in-memory bytes:** '+o.locallyComputedBodySha256,
  '**ZIP and CSV structure checked:** '+(a.validZipMemberCrcAndLayout?'YES':'NO'),
  '**10I operator-local ZIP SHA256 match:** '+
    (a.matchesHistorical10ILocalBytes?'YES':'NO'),
  '**Source review, actual TLS and publisher identity:** NOT VERIFIED',
  '**Source collection and publication:** DISABLED','',
  '## Blockers','',
  ...report.blockers.map(x=>'- '+x),'',
  '**No real HTTP, official publisher bytes, Workers, D1, AI, LYNX or billing.**','',
 ].join('\n');
}
