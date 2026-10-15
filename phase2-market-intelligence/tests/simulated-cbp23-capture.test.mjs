import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {crc32,CBP23_FULL_STATE_FIELDS,CBP23_CANONICAL_URL,
 CBP23_ZIP_MAX_BYTES} from '../shared/cbp23ZipOffline.js';
import {createCbp23AccessPreflightDraft}
 from '../shared/cbp23AccessPreflight.js';
import {
 SYNTH_CAPTURE_MODE,SYNTH_CAPTURE_STATUS,
 SYNTH_CAPTURE_TIMEOUT_MS,SYNTH_CAPTURE_MAX_CHUNKS,
 SYNTH_CAPTURE_MAX_CHUNK_BYTES,
 makeSyntheticCbp23Request,inspectSyntheticCbp23Capture,
 renderSyntheticCbp23Capture,
} from '../shared/simulatedCbp23Capture.js';

const ASOF='2026-10-16T00:00:00Z';
const FIELDS=CBP23_FULL_STATE_FIELDS;
function row({state='39',industry='336412',employment='5600',
 noise='G',est='45'}={}){
 const v=Array(FIELDS.length).fill('0');
 for(const [k,x] of Object.entries({
  FIPSTATE:state,NAICS:industry,LFO:'-',
  EMP_NF:noise,EMP:employment,QP1_NF:noise,QP1:'80000',
  AP_NF:noise,AP:'350000',EST:est,
 }))v[FIELDS.indexOf(k)]=x;
 return v.join(',');
}
function csv({extra=[],employment='5600'}={}){
 return FIELDS.map(x=>x.toLowerCase()).join(',')+'\r\n'+[
  row({employment}),
  row({state:'09',employment:'0',noise:'N',est:'10'}),
  row({industry:'333242',employment:'18000',est:'84'}),
  row({industry:'113///'}),
  ...extra,
 ].join('\r\n')+'\r\n';
}
function zip(data=csv(),member='cbp23st.txt'){
 const raw=Buffer.from(data,'utf8'),name=Buffer.from(member,'utf8');
 const checksum=(crc32(raw)^0xffffffff)>>>0;
 const local=Buffer.alloc(30+name.length);
 local.writeUInt32LE(0x04034b50,0);
 local.writeUInt16LE(20,4);
 local.writeUInt32LE(checksum,14);
 local.writeUInt32LE(raw.length,18);local.writeUInt32LE(raw.length,22);
 local.writeUInt16LE(name.length,26);name.copy(local,30);
 const central=Buffer.alloc(46+name.length);
 central.writeUInt32LE(0x02014b50,0);
 central.writeUInt16LE((3<<8)|20,4);
 central.writeUInt16LE(20,6);
 central.writeUInt32LE(checksum,16);
 central.writeUInt32LE(raw.length,20);central.writeUInt32LE(raw.length,24);
 central.writeUInt16LE(name.length,28);
 central.writeUInt32LE((0x81a4<<16)>>>0,38);
 name.copy(central,46);
 const eof=Buffer.alloc(22);
 eof.writeUInt32LE(0x06054b50,0);
 eof.writeUInt16LE(1,8);eof.writeUInt16LE(1,10);
 eof.writeUInt32LE(central.length,12);
 eof.writeUInt32LE(local.length+raw.length,16);
 return Buffer.concat([local,raw,central,eof]);
}
function frameResponse(bytes=zip()){
 const half=Math.floor(bytes.length/2);
 return {
  finalUrl:CBP23_CANONICAL_URL,status:200,
  headers:{'content-type':'application/zip',
   'content-length':String(bytes.length),
   etag:'"synthetic-etag-no-trust"'},
  chunks:[{atMs:10,bytes:bytes.subarray(0,half)},
   {atMs:20,bytes:bytes.subarray(half)}],
  completedAtMs:25,redirectCount:0,attemptCount:1,
 };
}
function standard(bytes=zip()){
 return {
  request:makeSyntheticCbp23Request(),
  response:frameResponse(bytes),accessDraft:null,
  asOf:ASOF,codes:['336412','333242'],states:[],
 };
}
const run=value=>inspectSyntheticCbp23Capture(value);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('11A: injected ZIP frames have accurate local fingerprints, 10Z custody, and ZERO trusted publisher status',async()=>{
 const bytes=zip(),p=await run(standard(bytes));
 assert.equal(p.mode,SYNTH_CAPTURE_MODE);
 assert.equal(p.status,SYNTH_CAPTURE_STATUS);
 assert.equal(p.origin,'injected_in_memory_synthetic_fixture');
 assert.equal(p.fixtureObservation.locallyComputedBodySha256,sha(bytes));
 assert.equal(p.originalArchiveCustody.originalZipSha256,sha(bytes));
 assert.equal(p.fixtureObservation.bytesReceivedInMemory,bytes.length);
 assert.equal(p.fixtureObservation.chunkCount,2);
 assert.equal(p.fixtureObservation.simulatedElapsedMs,25);
 assert.equal(p.originalArchiveCustody.scannedRows,4);
 assert.equal(p.originalArchiveCustody.selectedRows,3);
 assert.equal(p.originalArchiveCustody.suppressedSelectedRows,1);
 assert.equal(p.originalArchiveCustody.validZipMemberCrcAndLayout,true);
 assert.equal(p.originalArchiveCustody.publisherAttested,false);
 assert.equal(p.sourceReview.independentRightsVerification,false);
 assert.equal(p.sourceReview.actualPublisherRequests,0);
 assert.equal(p.fixtureObservation.realTlsVerified,false);
 assert.equal(p.fixtureObservation.realDnsVerified,false);
 assert.equal(p.fixtureObservation.wallClockDeadlineEnforcedOnRealRequest,false);
 for(const key of [
  'publisherBytesAuthenticated','sourceRightsApproved',
  'originalTransportAuthenticated','liveCollectorEnabled',
  'marketGrowthEstablished','publicationEligible','analystAutoRunAllowed',
  'productionReady','sourceCollectionEnabled','lynxIntegrationEnabled',
 ])assert.equal(p[key],false,key);
 for(const key of ['networkRequests','automatedPublisherRequests',
  'd1Writes','cloudflareWrites','modelCalls'])assert.equal(p[key],0,key);
 assert.equal(p.sourceCaptureExecuted,false);
 assert.equal(p.simulatedOnly,true);
 assert.match(renderSyntheticCbp23Capture(p),/SIMULATION ONLY/);
 assert.match(renderSyntheticCbp23Capture(p),/NOT VERIFIED/);
});

test('11A: request factory is literal, frozen, no credentials, zero redirects and zero retries',()=>{
 const a=makeSyntheticCbp23Request();
 assert.equal(a.url,CBP23_CANONICAL_URL);
 assert.equal(a.method,'GET');
 assert.equal(a.redirect,'manual');
 assert.equal(a.credentials,'omit');
 assert.equal(a.cache,'no-store');
 assert.deepEqual(a.headers,{accept:'application/zip'});
 assert.equal(a.body,null);
 assert.equal(a.attempt,1);
 assert.equal(a.retries,0);
 assert.equal(a.maxBodyBytes,CBP23_ZIP_MAX_BYTES);
 assert.equal(a.timeoutMs,SYNTH_CAPTURE_TIMEOUT_MS);
 assert.ok(Object.isFrozen(a));
 assert.ok(Object.isFrozen(a.headers));
});

test('11A: reject changed URL, fake hosts, HTTP, URL encodings, headers, credentials or attempts',async()=>{
 const p=standard();
 for(const changed of [
  {url:'http://www2.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip'},
  {url:'https://www2.census.gov.evil.example.org/programs-surveys/cbp/datasets/2023/cbp23st.zip'},
  {url:CBP23_CANONICAL_URL+'?token=secret'},
  {url:CBP23_CANONICAL_URL+'#fragment'},
  {url:CBP23_CANONICAL_URL.replace('2023/','2023/%2e%2e/')},
  {url:CBP23_CANONICAL_URL.replace('www2.census.gov','www.census.gov')},
  {url:CBP23_CANONICAL_URL.replace('www2.census.gov','www2.census.gov:443')},
  {method:'POST'},{redirect:'follow'},{credentials:'include'},
  {cache:'force-cache'},{body:Buffer.from('bad')},
  {attempt:2},{retries:1},{timeoutMs:30001},
  {maxBodyBytes:CBP23_ZIP_MAX_BYTES+1},
  {headers:{accept:'application/zip',authorization:'Bearer stolen'}},
  {headers:{accept:'text/html'}},
  {sourceApproved:true},
 ]){
  const request={...p.request,...changed};
  await assert.rejects(()=>run({...p,request}),TypeError,JSON.stringify(changed));
 }
});
test('11A: reject 301/302/304/206/error status, redirects, retries, wrong final URL',async()=>{
 const p=standard();
 for(const changes of [
  {status:301},{status:302},{status:304},{status:206},{status:404},{status:500},
  {redirectCount:1},{attemptCount:2},{attemptCount:0},
  {finalUrl:'https://www.census.gov/programs-surveys/cbp/datasets/2023/cbp23st.zip'},
  {finalUrl:CBP23_CANONICAL_URL+'?a=1'},
  {fakeTlsAttested:true},
 ]){
  await assert.rejects(()=>run({...p,response:{...p.response,...changes}}),
   TypeError,JSON.stringify(changes));
 }
});
test('11A: only safe headers and exact declared body length survive the fixture validator',async()=>{
 const p=standard();
 for(const headers of [
  {'content-type':'text/html','content-length':p.response.headers['content-length']},
  {'content-type':'application/zip','content-length':'0'},
  {'content-type':'application/zip','content-length':'000123'},
  {'content-type':'application/zip','content-length':'25165825'},
  {'content-type':'application/zip','content-length':'NaN'},
  {'content-type':'application/zip'},
  {'content-length':p.response.headers['content-length']},
  {...p.response.headers,location:'https://www.census.gov/'},
  {...p.response.headers,'set-cookie':'token=a'},
  {...p.response.headers,'content-encoding':'gzip'},
  {...p.response.headers,'transfer-encoding':'chunked'},
  {...p.response.headers,etag:'bad\r\nSet-Cookie: a=b'},
  {...p.response.headers,'last-modified':'bad\ninjection'},
  {...p.response.headers,'content-length':String(zip().length+5)},
 ]){
  await assert.rejects(()=>run({...p,response:{...p.response,headers}}),
   TypeError,JSON.stringify(headers));
 }
});
test('11A: frames must be raw bounded Buffers, chronologically ordered and complete',async()=>{
 const p=standard(),original=p.response.chunks;
 for(const changes of [
  {chunks:[]},
  {chunks:[...original].reverse()},
  {chunks:[{atMs:1,bytes:Buffer.alloc(0)}]},
  {chunks:[{atMs:1,bytes:Buffer.alloc(SYNTH_CAPTURE_MAX_CHUNK_BYTES+1)}]},
  {chunks:[{atMs:1,bytes:'synthetic-not-binary'}]},
  {chunks:[{atMs:1,bytes:original[0].bytes,approved:true},original[1]]},
  {chunks:[{atMs:50,bytes:original[0].bytes},original[1]]},
  {chunks:Array(SYNTH_CAPTURE_MAX_CHUNKS+1).fill(original[0])},
  {chunks:[original[0]]},
  {chunks:[...original,{atMs:24,bytes:Buffer.from('extra')}]},
 ]){
  await assert.rejects(()=>run({...p,response:{...p.response,...changes}}),
   TypeError);
 }
});
test('11A: simulated elapsed time is bounded but cannot claim real wall-clock enforcement',async()=>{
 const p=standard();
 for(const time of [-1,30001,1.5,NaN]){
  await assert.rejects(()=>run({...p,response:{...p.response,completedAtMs:time}}),
   TypeError);
 }
 const ok=await run({...p,response:{...p.response,completedAtMs:30000}});
 assert.equal(ok.fixtureObservation.simulatedElapsedMs,30000);
 assert.equal(ok.fixtureObservation.wallClockDeadlineEnforcedOnRealRequest,false);
});
test('11A: malformed ZIP/CRC, duplicate official total or disclosure corruption blocks receipt',async()=>{
 const p=standard(),source=zip();
 const broken=Buffer.from(source);
 const centralOffset=broken.readUInt32LE(broken.length-6);
 broken.writeUInt32LE(0,centralOffset+16);
 const manipulated=Buffer.from(source);
 manipulated[manipulated.indexOf(Buffer.from('336412'))+1]^=1;
 const rowsTwice=zip(csv({extra:[row()]}));
 for(const body of [
  broken,manipulated,rowsTwice,zip('untrusted archive text'),
  zip(csv(),'../cbp23st.txt'),
 ]){
  await assert.rejects(()=>run({...p,response:frameResponse(body)}),TypeError);
 }
});
test('11A: 10J host-rights gates stay blocked, including forged source approvals',async()=>{
 const p=standard();
 const draft=createCbp23AccessPreflightDraft();
 const a=await run({...p,accessDraft:draft});
 assert.equal(a.sourceReview.independentRightsVerification,false);
 assert.equal(a.sourceCollectionEnabled,false);
 for(const altered of [
  {...draft,requestMode:'GET_NOW'},
  {...draft,collectionApproved:true},
  {...draft,proposedUrl:'https://www.census.gov/cbp23st.zip'},
  {...draft,checks:{...draft.checks,
   robots_and_automation_policy:{state:'approved',
    notes:null,referenceUrl:null,checkedAt:null}}},
 ]){
  await assert.rejects(()=>run({...p,accessDraft:altered}),TypeError);
 }
});
test('11A: cannot inject trusted bits into fixture input or rendered output',async()=>{
 const p=standard();
 for(const altered of [
  {...p,sourceApproved:true},
  {...p,response:{...p.response,networkRequests:1}},
  {...p,request:{...p.request,operatorApproved:true}},
 ]){
  await assert.rejects(()=>run(altered),TypeError);
 }
 const report=await run(p);
 for(const forged of [
  {...report,publicationEligible:true},
  {...report,publisherBytesAuthenticated:true},
  {...report,sourceCaptureExecuted:true},
  {...report,networkRequests:1},
  {...report,status:'REAL_PUBLISHER_CAPTURE_AUTHENTICATED'},
  {...report,originalArchiveCustody:{
   ...report.originalArchiveCustody,publisherAttested:true}},
  {...report,fixtureObservation:{...report.fixtureObservation,realTlsVerified:true}},
 ]){
  assert.throws(()=>renderSyntheticCbp23Capture(forged),TypeError);
 }
});
test('11A: source-only module cannot call network, create Worker routes, cloud DB or LLM',()=>{
 const source=readFileSync(new URL('../shared/simulatedCbp23Capture.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,
  /\bfetch\s*\(|https\.request\s*\(|\bMI_DB\b|wrangler\s+deploy|api\.openai\.com/);
 assert.doesNotMatch(source,
  /new\s+Request\s*\(|\blocalStorage\b|\bsessionStorage\b/);
});
