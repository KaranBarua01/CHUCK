import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 OFFLINE_EGRESS_CONTRACT,makeOfflineFedRequestSample,
 inspectOfflineFedRequestShape,
} from '../shared/offlineEgressContract.js';

const FEED='https://www.federalreserve.gov/feeds/press_all.xml';
const accept='application/rss+xml, application/xml;q=0.9, text/xml;q=0.8';
const clone=(changes={})=>new Request(FEED,{
 method:'GET',redirect:'manual',credentials:'omit',cache:'no-store',
 headers:{Accept:accept},...changes,
});

test('only a static exact-origin GET sample is constructed with an external signal',()=>{
 const controller=new AbortController();
 const req=makeOfflineFedRequestSample({signal:controller.signal});
 assert.equal(req.url,FEED);
 assert.equal(req.method,'GET');
 assert.equal(req.redirect,'manual');
 assert.equal(req.credentials,'omit');
 assert.equal(req.cache,'no-store');
 assert.equal(req.body,null);
 assert.equal(req.headers.get('accept'),accept);
 assert.deepEqual([...req.headers.keys()],['accept']);
 assert.equal(OFFLINE_EGRESS_CONTRACT.exactUrl,FEED);
 assert.equal(OFFLINE_EGRESS_CONTRACT.pendingSource,true);
 const reviewed=inspectOfflineFedRequestShape(req);
 assert.equal(reviewed.matchesStaticShape,true);
 assert.deepEqual(reviewed.blockers,[]);
 assert.equal(reviewed.canExecute,false);
 assert.equal(reviewed.canCollectNow,false);
 assert.equal(reviewed.networkRequests,0);
 assert.equal(reviewed.remoteD1Writes,0);
 assert.equal(reviewed.publisherPermissionVerified,false);
 assert.equal(reviewed.actualDnsVerified,false);
 assert.equal(reviewed.connectionPinned,false);
 assert.equal(reviewed.serverSideUsageReserved,false);
 assert.ok(Object.isFrozen(reviewed));
});

test('factory never uses an inbound destination or request headers',()=>{
 const controller=new AbortController();
 const req=makeOfflineFedRequestSample({
   signal:controller.signal,
   url:'https://127.0.0.1/metadata',
   headers:{Authorization:'Bearer secret',Cookie:'session=secret'},
 });
 assert.equal(req.url,FEED);
 assert.equal(req.headers.has('authorization'),false);
 assert.equal(req.headers.has('cookie'),false);
 assert.equal(req.headers.has('cf-connecting-ip'),false);
 assert.equal(inspectOfflineFedRequestShape(req).matchesStaticShape,true);
});

test('explicit external AbortSignal is required and pre-aborted signals are rejected',()=>{
 assert.throws(()=>makeOfflineFedRequestSample(),TypeError);
 assert.throws(()=>makeOfflineFedRequestSample({signal:'not-a-signal'}),TypeError);
 const controller=new AbortController();
 controller.abort();
 assert.throws(()=>makeOfflineFedRequestSample({signal:controller.signal}),TypeError);
 const fresh=new AbortController();
 const req=makeOfflineFedRequestSample({signal:fresh.signal});
 fresh.abort();
 assert.equal(inspectOfflineFedRequestShape(req).matchesStaticShape,false);
 assert.ok(inspectOfflineFedRequestShape(req).blockers.includes('unusable_or_aborted_request_signal'));
});

test('redirects, credentials, cookies and caller-controlled headers all fail inspection',()=>{
 const mutants=[
  clone({redirect:'follow'}),
  clone({redirect:'error'}),
  clone({credentials:'include'}),
  clone({credentials:'same-origin'}),
  clone({cache:'default'}),
  clone({headers:{Accept:accept,Authorization:'Bearer secret'}}),
  clone({headers:{Accept:accept,Cookie:'session=secret'}}),
  clone({headers:{Accept:accept,Host:'attacker.example'}}),
  clone({headers:{Accept:'*/*'}}),
  clone({headers:{Accept:accept,'X-Custom-Debug':'1'}}),
 ];
 for(const req of mutants){
  const result=inspectOfflineFedRequestShape(req);
  assert.equal(result.matchesStaticShape,false,req.url+' '+JSON.stringify([...req.headers]));
  assert.equal(result.canCollectNow,false);
  assert.ok(result.blockers.length>0);
 }
});

test('foreign hosts, paths, ports, fragments and query strings are not valid pilot targets',()=>{
 const values=[
  'http://www.federalreserve.gov/feeds/press_all.xml',
  'https://www.federalreserve.gov/feeds/other.xml',
  'https://www.federalreserve.gov.evil.example/feeds/press_all.xml',
  'https://www.federalreserve.gov/feeds/press_all.xml?next=/private',
  'https://www.federalreserve.gov/feeds/press_all.xml#article',
  'https://www.federalreserve.gov:8443/feeds/press_all.xml',
  'https://127.0.0.1/metadata',
  'https://169.254.169.254/latest/meta-data',
 ];
 for(const url of values){
  const req=new Request(url,{redirect:'manual',credentials:'omit',cache:'no-store',
   headers:{Accept:accept}});
  const outcome=inspectOfflineFedRequestShape(req);
  assert.equal(outcome.matchesStaticShape,false,url);
  assert.ok(outcome.blockers.includes('target_must_be_literal_exact_feed'),url);
 }
});

test('any method other than a bodyless GET is blocked',()=>{
 const post=clone({method:'POST',body:'payload'});
 const head=clone({method:'HEAD'});
 for(const request of [post,head]){
  const out=inspectOfflineFedRequestShape(request);
  assert.equal(out.matchesStaticShape,false);
  assert.ok(out.blockers.includes('get_without_body_only'));
 }
});

test('a matching request is not proof of authorization or safe live DNS',()=>{
 const request=clone();
 const result=inspectOfflineFedRequestShape(request);
 assert.equal(result.matchesStaticShape,true);
 assert.equal(result.canExecute,false);
 assert.equal(result.canCollectNow,false);
 assert.equal(result.actualDnsVerified,false);
 assert.equal(result.publisherPermissionVerified,false);
 assert.equal(result.serverSideUsageReserved,false);
 assert.equal(result.networkRequests,0);
});

test('new module has no network call, D1 binding, scheduled job or live Worker integration',()=>{
 const code=readFileSync(new URL('../shared/offlineEgressContract.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const config=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 assert.doesNotMatch(code,/\bfetch\s*\(/);
 assert.doesNotMatch(code,/\bdb\.batch\(|\bMI_DB\.prepare\(/);
 assert.doesNotMatch(code,/\bscheduled\s*\(/);
 assert.doesNotMatch(collector,/offlineEgressContract/);
 assert.ok(collector.includes('status: 404'));
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(config.workers_dev,false);
});
