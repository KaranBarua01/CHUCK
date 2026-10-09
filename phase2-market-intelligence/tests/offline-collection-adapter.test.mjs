import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {
  classifyIpFixture,validateExactHttpsDestination,
  inspectOfflineNetworkDestination,
} from '../shared/offlineNetworkPolicy.js';
import {
  OFFLINE_TRANSPORT_LIMITS,previewOfflineCollection,
  simulateOfflineCollection,
} from '../shared/offlineCollectionAdapter.js';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const sample=new Uint8Array(readFileSync(
  new URL('./fixtures/market-sample.rss.xml',import.meta.url)));
const endpoint='https://statistics.example.org/feed.xml';
const at='2026-10-09T12:00:00Z';
const now='2026-10-09T12:15:00Z';
const source=Object.freeze({
  source_id:'source_test_offline',
  organization:'Fictional Market Office',
  hostname:'statistics.example.org',
  seed_url:endpoint,
  enabled:0,review_status:'approved',
  approved_by:'phase2-operator',reviewed_at:at,
  allowed_methods_json:'["rss"]',
  max_pages_per_day:0,crawl_min_interval_s:3600,
});
const policy=Object.freeze({
  source_id:source.source_id,
  review_status:'approved',endpoint_url:endpoint,method:'rss',
  terms_reference_url:'https://statistics.example.org/terms',
  robots_reference_url:'https://statistics.example.org/robots.txt',
  rights_reference_url:'https://statistics.example.org/open-data',
  terms_reviewed_at:at,robots_reviewed_at:at,rights_reviewed_at:at,
  rights_basis:'open_data_license',reviewed_by:'phase2-operator',
  reviewed_at:at,review_expires_at:'2026-10-29T12:00:00Z',
  max_pages_per_day:3,min_interval_seconds:3600,
  max_response_bytes:65536,redirect_limit:0,
});
const ledger=Object.freeze({
  dayUtc:'2026-10-09',sourceAttemptsToday:0,
  allSourcesAttemptsToday:0,lastAttemptAt:null,
});
const dnsAnswers=['1.1.1.1','2606:4700:4700::1111'];
const args=(overrides={})=>({
  sourceRow:source,policyRow:policy,ledger,dnsAnswers,now,...overrides,
});
const headers={
  'content-type':'application/rss+xml; charset=utf-8',
  'content-length':String(sample.length),
};
const response=(overrides={})=>({
  status:200,headers,
  events:[
    {chunk:sample.subarray(0,100),elapsedMs:25},
    {chunk:sample.subarray(100),elapsedMs:1000},
  ],
  ...overrides,
});

test('network fixture policy recognizes publicly routable IPv4 but rejects unsafe and reserved ranges',()=>{
 for(const ip of ['1.1.1.1','8.8.8.8','9.9.9.9','93.184.216.34']){
   const result=classifyIpFixture(ip);
   assert.equal(result.publicRoutable,true,ip);
   assert.equal(result.family,4);
 }
 for(const ip of [
   '0.0.0.0','10.1.2.3','100.64.4.9','127.0.0.1',
   '169.254.169.254','172.16.1.1','172.31.255.254',
   '192.0.0.1','192.0.2.3','192.168.1.1',
   '198.18.0.1','198.51.100.42','203.0.113.12',
   '224.0.0.1','239.0.0.5','255.255.255.255',
   '256.2.2.2','001.2.3.4','0x7f000001','localhost',
   '10.0.0.1 ','1.1.1.1:80','',
 ]){
   assert.equal(classifyIpFixture(ip).publicRoutable,false,ip);
 }
});

test('network fixture classifier rejects IPv6 loopback, link-local, private, mapped and documentation ranges',()=>{
 for(const ip of ['2606:4700:4700::1111','2001:4860:4860::8888']){
   const r=classifyIpFixture(ip);
   assert.equal(r.publicRoutable,true,ip);
   assert.equal(r.family,6);
 }
 for(const ip of [
   '::1','::','fe80::1','fc00::1','fd00::2',
   '2001:db8::1','2001::1','2001:2::1',
   '::ffff:127.0.0.1','2001:db8:::2','ff02::1',
   '64:ff9b::1','[2606:4700:4700::1111]','bad:ip',
 ]){
   assert.equal(classifyIpFixture(ip).publicRoutable,false,ip);
 }
});

test('only the exact reviewed public HTTPS endpoint is accepted as a fixture URL',()=>{
 assert.equal(validateExactHttpsDestination(endpoint,endpoint,'statistics.example.org'),true);
 for(const other of [
   'http://statistics.example.org/feed.xml',
   'https://statistics.example.org.evil.net/feed.xml',
   'https://u:p@statistics.example.org/feed.xml',
   'https://statistics.example.org:443/feed.xml',
   'https://statistics.example.org/feed.xml#fragment',
   'https://statistics.example.org/feed.xml?api_key=value',
   'https://statistics.example.org/feed%2e.xml',
   'https://statistics.example.org/./feed.xml',
   'https://127.0.0.1/feed.xml',
   'https://localhost/feed.xml',
   'https://statistics.example.org/other.xml',
 ]){
   assert.equal(validateExactHttpsDestination(other,endpoint,'statistics.example.org'),false,other);
 }
 assert.equal(validateExactHttpsDestination(
  'https://internal.local/feed.xml','https://internal.local/feed.xml','internal.local'),false);
});

test('all fixture DNS results must be public; missing and mixed answers fail closed',()=>{
 const valid=inspectOfflineNetworkDestination({
   targetUrl:endpoint,approvedUrl:endpoint,hostname:'statistics.example.org',dnsAnswers,
 });
 assert.equal(valid.fixturePolicyAcceptable,true);
 assert.equal(valid.actualDnsVerified,false);
 assert.equal(valid.connectionPinned,false);
 assert.equal(valid.executable,false);
 assert.equal(valid.networkRequests,0);
 for(const addresses of [
   [],['169.254.169.254'],['1.1.1.1','10.0.0.1'],
   ['8.8.8.8','2001:db8::1'],['not an IP'],
   Array.from({length:9},()=> '8.8.8.8'),
   null,['8.8.8.8',null],
 ]){
   const p=inspectOfflineNetworkDestination({
     targetUrl:endpoint,approvedUrl:endpoint,
     hostname:'statistics.example.org',dnsAnswers:addresses,
   });
   assert.equal(p.fixturePolicyAcceptable,false,JSON.stringify(addresses));
   assert.equal(p.networkRequests,0);
 }
});

test('reviewed source and simulated public DNS produce a plan but zero executable network calls',()=>{
 const plan=previewOfflineCollection(args());
 assert.equal(plan.mode,'disabled_collection_preflight');
 assert.equal(plan.hypotheticalReady,true);
 assert.equal(plan.wouldUseRequest,1);
 assert.equal(plan.reviewedEndpoint,endpoint);
 assert.equal(plan.allowedMethod,'rss');
 assert.equal(plan.maxResponseBytes,65536);
 assert.equal(plan.maxSimulatedDurationMs,4000);
 assert.equal(plan.networkRequests,0);
 assert.equal(plan.cloudflareWrites,0);
 assert.equal(plan.collectionEnabled,false);
 assert.equal(plan.executable,false);
 assert.equal(plan.liveDnsVerified,false);
 assert.equal(plan.connectionPinned,false);
 assert.equal(plan.dnsSimulationOnly,true);
 assert.ok(plan.blockers.includes('collector_remains_disabled'));
 assert.ok(plan.blockers.includes('dns_not_verified_or_pinned'));
 assert.equal(OFFLINE_TRANSPORT_LIMITS.retries,0);
 assert.equal(OFFLINE_TRANSPORT_LIMITS.redirects,0);
});

test('expired, mismatched and unreviewed sources block even the hypothetical request',()=>{
 const variations=[
  {sourceRow:{...source,review_status:'revoked'}},
  {policyRow:{...policy,review_status:'rejected'}},
  {sourceRow:{...source,enabled:1}},
  {policyRow:{...policy,method:'public_api'}},
  {sourceRow:{...source,seed_url:'https://statistics.example.org/other.xml'}},
  {policyRow:{...policy,review_expires_at:'2026-10-09T12:00:00Z'}},
  {policyRow:{...policy,rights_basis:null}},
  {sourceRow:null},{policyRow:null},
  {policyRow:{...policy,redirect_limit:1}},
  {dnsAnswers:['169.254.169.254']},
 ];
 for(const changed of variations){
   const plan=previewOfflineCollection(args(changed));
   assert.equal(plan.hypotheticalReady,false,JSON.stringify(changed));
   assert.equal(plan.wouldUseRequest,0);
   assert.equal(plan.executable,false);
 }
});

test('per-source, global and spacing limits stop the simulated source before any request',()=>{
 const variations=[
  {ledger:{...ledger,sourceAttemptsToday:3,allSourcesAttemptsToday:3}},
  {ledger:{...ledger,sourceAttemptsToday:0,allSourcesAttemptsToday:15}},
  {ledger:{...ledger,lastAttemptAt:'2026-10-09T11:30:00Z'}},
  {ledger:{...ledger,lastAttemptAt:'2026-10-09T13:00:00Z'}},
  {ledger:{...ledger,lastAttemptAt:'bad'}},
  {ledger:{...ledger,dayUtc:'2026-10-08'}},
  {ledger:{...ledger,sourceAttemptsToday:-1}},
  {ledger:{...ledger,allSourcesAttemptsToday:0.5}},
  {ledger:null},{ledger:{}},{now:'invalid'},
  {requestedRequests:2},
  {policyRow:{...policy,max_response_bytes:262144}},
 ];
 for(const changed of variations){
   const plan=previewOfflineCollection(args(changed));
   assert.equal(plan.hypotheticalReady,false,JSON.stringify(changed));
   assert.equal(plan.wouldUseRequest,0);
   assert.equal(plan.networkRequests,0);
 }
 const ok=previewOfflineCollection(args({
   ledger:{...ledger,sourceAttemptsToday:1,allSourcesAttemptsToday:5,
           lastAttemptAt:'2026-10-09T11:10:00Z'},
 }));
 assert.equal(ok.hypotheticalReady,true);
});

test('offline transport simulation processes a bounded fixture and produces no network or D1 writes',async()=>{
 const out=await simulateOfflineCollection(args({response:response()}));
 assert.equal(out.mode,'offline_transport_simulation');
 assert.equal(out.bytesRead,sample.length);
 assert.equal(out.elapsedMs,1000);
 assert.equal(out.hypotheticalRequestCount,1);
 assert.equal(out.normalized.records.length,2);
 assert.deepEqual(out.normalized.rejected,{invalid:1,duplicate:1});
 assert.equal(out.normalized.records[0].status,'unverified');
 assert.equal(out.normalized.records[0].publicationEligible,false);
 assert.equal(out.networkRequests,0);
 assert.equal(out.cloudflareWrites,0);
 assert.equal(out.redirects,0);
 assert.equal(out.retries,0);
 assert.equal(out.analysisEnabled,false);
 assert.equal(out.executable,false);
});

test('offline body-size and simulated duration limits fail closed before normalization',async()=>{
 const invalid=[
  response({events:[{chunk:sample,elapsedMs:4001}]}),
  response({events:[{chunk:sample.subarray(0,400),elapsedMs:100},
    {chunk:sample.subarray(400),elapsedMs:80}]}),
  response({events:[{chunk:new Uint8Array(65537),elapsedMs:1}]}),
  response({events:Array.from({length:65},()=>({chunk:new Uint8Array(1),elapsedMs:1}))}),
  response({events:[{chunk:'not bytes',elapsedMs:1}]}),
  response({events:[]}),
  response({events:[{chunk:sample,elapsedMs:NaN}]}),
 ];
 for(const candidate of invalid)
   await assert.rejects(()=>simulateOfflineCollection(args({response:candidate})),TypeError);
 await assert.rejects(()=>simulateOfflineCollection(args({
   policyRow:{...policy,max_response_bytes:1024},
   response:response(),
 })),TypeError);
});

test('redirects, retryable HTTP errors, compressed responses and misleading headers are rejected',async()=>{
 const invalid=[
  response({status:301}),
  response({status:302}),
  response({status:429}),
  response({status:500}),
  response({headers:{...headers,'content-type':'text/html'}}),
  response({headers:{...headers,'content-length':'500000'}}),
  response({headers:{...headers,'content-encoding':'gzip'}}),
  response({headers:{...headers,'location':'https://other.example.org'}}),
 ];
 for(const candidate of invalid)
   await assert.rejects(()=>simulateOfflineCollection(args({response:candidate})),TypeError);
});

test('disabled or unapproved sources cannot even simulate the feed response',async()=>{
 for(const changed of [
  {sourceRow:{...source,review_status:'pending'}},
  {policyRow:{...policy,review_expires_at:'2026-10-08T12:00:00Z'}},
  {ledger:{...ledger,sourceAttemptsToday:3,allSourcesAttemptsToday:3}},
  {dnsAnswers:['127.0.0.1']},
 ]){
  await assert.rejects(()=>simulateOfflineCollection(args({...changed,response:response()})),TypeError);
 }
});

test('no real network adapter or Worker activation was introduced into any entrypoint',()=>{
 const file=readFileSync(new URL('../shared/offlineCollectionAdapter.js',import.meta.url),'utf8');
 const policyCode=readFileSync(new URL('../shared/offlineNetworkPolicy.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const analyst=readFileSync(new URL('../chph2-mi-analyst/src/index.js',import.meta.url),'utf8');
 const config=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 for(const text of [file,policyCode]){
  assert.doesNotMatch(text,/\bfetch\s*\(/);
  assert.doesNotMatch(text,/\b(queue|scheduled)\s*\(/);
  assert.doesNotMatch(text,/\bMI_DB\.prepare\(/);
 }
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(config.workers_dev,false);
 assert.ok(collector.includes('status: 404'));
 assert.doesNotMatch(analyst,/\bAI\.run\(/);
});
