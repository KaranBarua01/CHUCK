import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readBoundedOfflinePilotResponse,ResponseGateError,RESPONSE_PILOT_CAPS} from '../shared/offlineResponseGate.js';
const url='https://www.federalreserve.gov/feeds/press_all.xml';
function response(body,{status=200,redirected=false,responseUrl=url,headers={}}={}){
  return {status,redirected,url:responseUrl,
    headers:new Headers({'content-type':'application/rss+xml; charset=utf-8',...headers}),
    body:new ReadableStream({start(c){for(const bytes of body)c.enqueue(bytes);c.close();}})};
}
const enc=s=>new TextEncoder().encode(s);
test('accepts a bounded pre-supplied stream with no network or D1 calls',async()=>{
  const xml=enc('<rss><channel></channel></rss>');
  const result=await readBoundedOfflinePilotResponse(response([xml],{headers:{'content-length':String(xml.length)}}),{expectedUrl:url});
  assert.equal(result.bytesRead,xml.length);assert.equal(result.chunkCount,1);
  assert.equal(result.networkRequests,0);assert.equal(result.cloudflareWrites,0);
  assert.equal(result.collectionEnabled,false);assert.equal(result.executable,false);
  assert.equal(result.chunks[0].byteLength,xml.length);
});
test('refuses redirects, HTTP errors, response URL mismatch, compression, HTML and bad lengths',async()=>{
  const xml=enc('<rss/>');
  for(const r of [
    response([xml],{status:301}),response([xml],{status:429}),
    response([xml],{redirected:true}),response([xml],{responseUrl:'https://other.example.org/rss'}),
    response([xml],{headers:{'content-encoding':'gzip'}}),
    response([xml],{headers:{location:'https://example.org'}}),
    response([xml],{headers:{'content-type':'text/html'}}),
    response([xml],{headers:{'content-length':'500000'}}),
    response([xml],{headers:{'content-length':'1'}}),
    response([xml],{headers:{'content-length':'999'}})
  ])await assert.rejects(()=>readBoundedOfflinePilotResponse(r,{expectedUrl:url}),ResponseGateError);
});
test('hard limit on bytes and 64 chunks',async()=>{
 await assert.rejects(()=>readBoundedOfflinePilotResponse(response([new Uint8Array(65537)]),{expectedUrl:url}),/decoded_response_too_large/);
 await assert.rejects(()=>readBoundedOfflinePilotResponse(response(Array.from({length:65},()=>new Uint8Array([1]))),{expectedUrl:url}),/too_many_response_chunks/);
 assert.equal(RESPONSE_PILOT_CAPS.maxDecodedBytes,65536);
 assert.equal(RESPONSE_PILOT_CAPS.redirects,0);
 assert.equal(RESPONSE_PILOT_CAPS.retries,0);
});
test('cancel stalled pre-supplied stream on total deadline without waiting forever',async()=>{
  let canceled=false;
  const stalled={status:200,redirected:false,url,headers:new Headers({'content-type':'text/xml'}),body:new ReadableStream({start(){},cancel(){canceled=true;}})};
  await assert.rejects(()=>readBoundedOfflinePilotResponse(stalled,{expectedUrl:url,timeoutMs:15}),/total_response_deadline_exceeded/);
  await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(canceled,true);
});
test('refuses missing response, invalid fixture URL or timeout and empty body',async()=>{
 for(const arg of [{},{expectedUrl:'http://unsafe.example.org'},{expectedUrl:url,timeoutMs:4001}]){
  await assert.rejects(()=>readBoundedOfflinePilotResponse(response([enc('abc')]),arg),ResponseGateError);
 }
 await assert.rejects(()=>readBoundedOfflinePilotResponse(response([]),{expectedUrl:url}),/empty_response/);
});
test('source-only module cannot initiate a request or change live Worker',()=>{
 const code=readFileSync(new URL('../shared/offlineResponseGate.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const cfg=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 assert.doesNotMatch(code,/\bfetch\s*\(/);
 assert.doesNotMatch(code,/\bMI_DB\.prepare\(/);
 assert.equal(cfg.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.ok(collector.includes('status: 404'));
});
