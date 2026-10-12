import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {inspectOfflineRssStructure,OFFLINE_RSS_STRUCTURE_CAPS}
  from '../shared/offlineRssStructureGuard.js';
import {planOfflineResponseToD1Documents}
  from '../shared/offlineRssPipeline.js';

const xml=readFileSync(new URL('./fixtures/market-sample.rss.xml',import.meta.url));
const capture='2026-10-09T12:00:00Z';
const now='2026-10-09T12:15:00Z';
const source={
 source_id:'source_test_market',organization:'Fictional Market Office',
 hostname:'statistics.example.org',seed_url:'https://statistics.example.org/feed.xml',
 source_class:'official_statistics',allowed_methods_json:'["rss"]',
 enabled:0,review_status:'pending',max_pages_per_day:0,
};
const enc=s=>new TextEncoder().encode(s);
const structure=(x,opts={})=>inspectOfflineRssStructure({chunks:[x instanceof Uint8Array?x:enc(x)],...opts});
const wrap=inside=>'<rss version="2.0"><channel>'+inside+'</channel></rss>';
const item=(title,extras='')=>
 '<item><title>'+title+'</title>'+
 '<link>https://statistics.example.org/news/orders</link>'+extras+'</item>';
function suppliedResponse(bytes=xml,options={}){
 const data=bytes instanceof Uint8Array?bytes:enc(bytes);
 const {status=200,redirected=false,url=source.seed_url,
  contentType='application/rss+xml; charset=utf-8',
  contentLength=null,parts=[data],headers:extraHeaders={}}=options;
 return {
  status,redirected,url,
  headers:new Headers({'content-type':contentType,
   ...(contentLength!==null?{'content-length':String(contentLength)}:{}),
   ...extraHeaders}),
  body:new ReadableStream({start(c){for(const part of parts)c.enqueue(part);c.close();}}),
 };
}
const plan=(response=suppliedResponse(),s=source,overrides={})=>
  planOfflineResponseToD1Documents({response,sourceRow:s,capturedAt:capture,now,...overrides});
function db(){
 const database=new DatabaseSync(':memory:');
 database.exec('PRAGMA foreign_keys=ON');
 for(const file of ['0001_phase2_foundation.sql','0002_phase2_source_reviews.sql']){
  database.exec(readFileSync(new URL('../db/migrations/'+file,import.meta.url),'utf8'));
 }
 database.prepare('INSERT INTO chmi_sources '+
 '(source_id,organization,hostname,source_class,allowed_methods_json,seed_url,'+
 'enabled,review_status,max_pages_per_day) VALUES(?,?,?,?,?,?,?,?,?)')
 .run(source.source_id,source.organization,source.hostname,source.source_class,
  source.allowed_methods_json,source.seed_url,0,'pending',0);
 return database;
}
function apply(db,proposed){
 db.exec('BEGIN IMMEDIATE');
 try{
  let inserted=0;
  for(const {sql,bindings} of proposed.statements)
   inserted+=db.prepare(sql).run(...bindings).changes;
  db.exec('COMMIT');
  return inserted;
 }catch(e){db.exec('ROLLBACK');throw e;}
}
function count(db,table){return db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;}

test('structural preflight accepts existing fictional RSS with real tag balancing and CDATA',()=>{
 const v=structure(xml);
 assert.equal(v.mode,'offline_rss_structure_check_only');
 assert.equal(v.itemCount,4);
 assert.equal(v.bytesRead,xml.length);
 assert.equal(v.syntacticallyCheckedLimitedSubset,true);
 assert.equal(v.completeXmlSpecImplementation,false);
 assert.equal(v.productionParserApproved,false);
 assert.equal(v.networkRequests,0);
 assert.equal(v.remoteD1Writes,0);
 assert.equal(v.canCollectNow,false);
 assert.ok(Object.isFrozen(v));
});

test('structural preflight rejects mismatched, nested or duplicate publisher item fields',()=>{
 for(const unsafe of [
  wrap('<item><title>Alpha</link></item>'),
  wrap(item('Alpha')+'<channel></channel>'),
  wrap('<item><title>First</title><title>Forged</title><link>https://statistics.example.org/a</link></item>'),
  wrap('<item><title>First</title><link>https://statistics.example.org/a</link><link>https://statistics.example.org/b</link></item>'),
  wrap('<item><metadata><title>Deceptive child title</title></metadata><link>https://statistics.example.org/a</link></item>'),
  wrap('<item><title><b>Markup</b></title><link>https://statistics.example.org/a</link></item>'),
  '<rss><channel></channel><channel></channel></rss>',
  '<rss><channel></channel></rss><rss><channel></channel></rss>',
  wrap('<item><item></item></item>'),
  '<rss><item></item><channel></channel></rss>',
  '<rss><channel><item></item></channel>',
 ])assert.throws(()=>structure(unsafe),TypeError,unsafe);
});

test('DTD, nested entities, unknown entities, comments and instructions fail closed',()=>{
 for(const unsafe of [
  '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///secret">]>'+wrap(item('Alpha')),
  wrap('<item><title>&unknown;</title></item>'),
  wrap('<description>&#0;</description>'),
  wrap('<description>&#xD800;</description>'),
  wrap('<description>&#x110000;</description>'),
  wrap('<description>Unescaped &amp; &bad;</description>'),
  wrap('<description>Unescaped & symbol</description>'),
  wrap('<!-- comment -->'),
  wrap('<?bad instruction?>'),
  wrap('<description>Control \u0000</description>'),
 ])assert.throws(()=>structure(unsafe),TypeError);
});

test('character framing respects quotes in tags, namespace extensions and CDATA',()=>{
 const valid='<?xml version="1.0" encoding="UTF-8"?>\n'+
  '<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel>'+
  '<atom:link rel="self" href="https://statistics.example.org/feed.xml" />'+
  '<description><![CDATA[<script>not executed & literal</script>]]></description>'+
  item('Safe title')+'</channel></rss>';
 assert.equal(structure(valid).itemCount,1);
 assert.equal(structure(valid).networkRequests,0);
 for(const broken of [
  '<rss><channel><item bad=unquoted></item></channel></rss>',
  '<rss><channel><item x="1" x="2"></item></channel></rss>',
  '<rss><channel><item x="1></item></channel></rss>',
  wrap('<description><![CDATA[not closed</description>'),
  wrap('<description><![CDATA[good]]><other></description>'),
 ])assert.throws(()=>structure(broken),TypeError);
});

test('structure rejects large, deep and malformed byte frames before parsing',()=>{
 assert.equal(OFFLINE_RSS_STRUCTURE_CAPS.maxBytes,65536);
 assert.equal(OFFLINE_RSS_STRUCTURE_CAPS.maxItems,20);
 const large=new Uint8Array(65537).fill(65);
 for(const chunks of [
  [],[large],[enc('')],['not bytes'],
  Array.from({length:65},()=>enc('x')),
  [Uint8Array.from([0xff,0xfe])],
 ])assert.throws(()=>inspectOfflineRssStructure({chunks}),TypeError);
 assert.throws(()=>structure(wrap(Array.from({length:21},()=>item('Too many')).join(''))),TypeError);
 assert.throws(()=>structure(wrap('<x>'.repeat(18)+'</x>'.repeat(18))),TypeError);
 assert.throws(()=>structure(wrap('<x/>'.repeat(1501))),TypeError);
});

test('a pre-supplied bounded RSS Response becomes a non-executing D1 SQL plan',async()=>{
 const response=suppliedResponse(xml,{contentLength:xml.length,
   parts:[xml.subarray(0,25),xml.subarray(25,105),xml.subarray(105)]});
 const result=await plan(response);
 assert.equal(result.mode,'offline_guarded_response_to_d1_plan');
 assert.equal(result.readBytes,xml.length);
 assert.equal(result.structure.itemCount,4);
 assert.equal(result.totalItems,4);
 assert.equal(result.stagedRecords,2);
 assert.deepEqual(result.rejected,{invalid:1,duplicate:1});
 assert.equal(result.plan.submittedDocuments,2);
 assert.equal(result.plan.statements.length,2);
 assert.equal(result.plan.productionAuthorized,false);
 assert.equal(result.productionParserApproved,false);
 assert.equal(result.realPublisherRightsVerified,false);
 assert.equal(result.remoteD1Tested,false);
 assert.equal(result.externalNetworkRequests,0);
 assert.equal(result.remoteD1Writes,0);
 assert.equal(result.canCollectNow,false);
 assert.equal(result.canDeploy,false);
 assert.equal(result.createsEvidence,false);
 assert.ok(Object.isFrozen(result));
});

test('an isolated SQLite transaction saves two offline records and is idempotent',async()=>{
 const database=db();
 try{
  const staged=await plan();
  assert.equal(count(database,'chmi_documents'),0);
  assert.equal(apply(database,staged.plan),2);
  assert.equal(apply(database,staged.plan),0);
  assert.equal(count(database,'chmi_documents'),2);
  assert.equal(count(database,'chmi_evidence'),0);
  assert.equal(count(database,'chmi_observations'),0);
  const docs=database.prepare('SELECT title,status,metadata_json FROM chmi_documents ORDER BY title').all();
  assert.equal(docs[0].status,'fixture_unverified');
  assert.equal(JSON.parse(docs[0].metadata_json).publicationEligible,false);
  assert.equal(JSON.parse(docs[1].metadata_json).manualReviewRequired,true);
 }finally{database.close();}
});

test('fixture guard refuses real Fed source before reading supplied stream',async()=>{
 let streamOpened=false;
 const fake={...source,source_id:'source_fed_board_press',hostname:'www.federalreserve.gov',
   seed_url:'https://www.federalreserve.gov/feeds/press_all.xml'};
 const response={status:200,redirected:false,url:fake.seed_url,
  headers:new Headers({'content-type':'application/rss+xml'}),
  body:{getReader(){streamOpened=true;throw Error('MUST NOT OPEN REAL SOURCE');}}};
 await assert.rejects(()=>plan(response,fake),/Only disabled fictional/);
 assert.equal(streamOpened,false);
 for(const bad of [
  {source_id:'source_test_market',hostname:'www.federalreserve.gov'},
  {enabled:1},{review_status:'approved'},{max_pages_per_day:2},
  {seed_url:'https://outside.example.org/feed.xml'},
 ])await assert.rejects(()=>plan(suppliedResponse(),{...source,...bad}),TypeError);
});

test('redirect, alternate URL, bad HTTP status, HTML and compressed response are refused',async()=>{
 for(const options of [
  {status:301},{status:429},{redirected:true},
  {url:'https://outside.example.org/rss.xml'},
  {contentType:'text/html'}, {headers:{'content-encoding':'gzip'}},
  {headers:{location:'https://outside.example.org'}},
  {contentLength:1},{contentLength:999999},
 ])await assert.rejects(()=>plan(suppliedResponse(xml,options)),Error);
});

test('malformed XML fails before a SQL plan can be created',async()=>{
 const changes=[
  wrap('<item><title>Fraud</title><title>Second</title>'+
       '<link>https://statistics.example.org/a</link></item>'),
  wrap('<item><metadata><title>Nested attack</title></metadata>'+
       '<link>https://statistics.example.org/a</link></item>'),
  wrap('<item><title>A</link></item>'),
  '<!DOCTYPE rss [<!ENTITY attack "BAD">]>'+wrap(item('Bad doc')),
 ];
 for(const str of changes)
  await assert.rejects(()=>plan(suppliedResponse(str)),TypeError);
});

test('source-only pipeline is disconnected from deployed Workers, D1 and outbound requests',()=>{
 const code=readFileSync(new URL('../shared/offlineRssPipeline.js',import.meta.url),'utf8');
 const xmlGuard=readFileSync(new URL('../shared/offlineRssStructureGuard.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const production=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 for(const value of [code,xmlGuard]){
  assert.doesNotMatch(value,/\bfetch\s*\(/);
  assert.doesNotMatch(value,/\bMI_DB\.prepare\(/);
  assert.doesNotMatch(value,/\bscheduled\s*\(/);
 }
 assert.doesNotMatch(collector,/offlineRssPipeline|offlineRssStructureGuard/);
 assert.equal(production.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.ok(collector.includes('status: 404'));
});
