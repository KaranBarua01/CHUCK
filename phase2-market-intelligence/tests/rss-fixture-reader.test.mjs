import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto,createHash} from 'node:crypto';
import {normalizeOfflineRssFixture,RSS_FIXTURE_LIMITS} from '../shared/rssFixtureReader.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const sample=readFileSync(new URL('./fixtures/market-sample.rss.xml',import.meta.url));
const site='https://statistics.example.org/feed.xml';
const context={
  status:200,headers:{'content-type':'application/rss+xml; charset=utf-8'},
  feedUrl:site,hostname:'statistics.example.org',
  sourceId:'source_test_market',publisher:'Fictional Market Office',
  capturedAt:'2026-10-09T12:00:00Z',
};
const encoded=text=>new TextEncoder().encode(text);
const asFeed=items=>'<rss version="2.0"><channel>'+items.join('')+'</channel></rss>';
const item=(title,link='https://statistics.example.org/news/one',extras='')=>
  '<item><title>'+title+'</title><link>'+link+'</link>'+extras+'</item>';
const read=(chunks,opts={})=>normalizeOfflineRssFixture({
  ...context,chunks,...opts,
});

test('reads a fictional RSS feed into bounded, attributed metadata without external requests',async()=>{
  const result=await read([new Uint8Array(sample)]);
  assert.equal(result.mode,'offline_fixture_only');
  assert.equal(result.feedType,'rss_2_0');
  assert.equal(result.bytesRead,sample.byteLength);
  assert.equal(result.totalItems,4);
  assert.equal(result.records.length,2);
  assert.deepEqual(result.rejected,{invalid:1,duplicate:1});
  assert.equal(result.records[0].title,'Factory orders & capacity update');
  assert.equal(result.records[0].canonicalUrl,'https://statistics.example.org/news/orders');
  assert.equal(result.records[0].publishedAt,'2026-10-09T06:30:00.000Z');
  assert.equal(result.records[1].title,'Manufacturing investment outlook');
  assert.equal(result.records[1].publishedAt,null);
  assert.equal(result.records[0].publisher,'Fictional Market Office');
  assert.equal(result.records[0].sourceId,'source_test_market');
  assert.equal(result.records[0].capturedAt,context.capturedAt);
  assert.equal(result.records[0].urlHash,
    createHash('sha256').update(result.records[0].canonicalUrl).digest('hex'));
  assert.equal(result.records[0].status,'unverified');
  assert.equal(result.records[0].manualReviewRequired,true);
  assert.equal(result.records[0].publicationEligible,false);
  assert.equal(result.networkRequests,0);
  assert.equal(result.cloudflareWrites,0);
  assert.equal(result.collectionEnabled,false);
  assert.equal(result.analysisEnabled,false);
  assert.ok(Object.isFrozen(result.records));
  assert.ok(Object.isFrozen(result.records[0]));
  assert.equal('description' in result.records[0],false);
  assert.equal('body' in result.records[0],false);
});

test('multiple already-supplied byte chunks are read deterministically',async()=>{
  const chunks=[sample.subarray(0,9),sample.subarray(9,117),sample.subarray(117)];
  const actual=await read(chunks,{headers:{'content-type':'application/xml','content-length':String(sample.length)}});
  const expected=await read([sample]);
  assert.deepEqual(actual,expected);
});

test('forbids HTTP errors, redirection, non-XML, compression, and invalid content-type parameters',async()=>{
  for(const opts of [
    {status:301},{status:429},{status:500},
    {headers:{'content-type':'text/html'}},
    {headers:{'content-type':'application/atom+xml'}},
    {headers:{'content-type':'text/xml; charset=iso-8859-1'}},
    {headers:{'content-type':'application/rss+xml','content-encoding':'gzip'}},
    {headers:{'content-type':'application/rss+xml',location:'https://other.example.org/feed'}},
    {headers:{'CONTENT-TYPE':'application/rss+xml','content-type':'application/rss+xml'}},
  ])await assert.rejects(()=>read([sample],opts),TypeError);
});

test('rejects invalid declared lengths and oversized content before XML processing',async()=>{
  for(const declared of ['bad','-1','1.3','999999999999999999999999','65537','0',String(sample.length+1)]){
    await assert.rejects(()=>read([sample],{headers:{
      'content-type':'application/rss+xml','content-length':declared,
    }}),TypeError,declared);
  }
  await assert.rejects(()=>read([new Uint8Array(RSS_FIXTURE_LIMITS.maxResponseBytes+1)]),TypeError);
  await assert.rejects(()=>read(Array.from({length:RSS_FIXTURE_LIMITS.maxChunks+1},()=>new Uint8Array([65]))),TypeError);
  await assert.rejects(()=>read([]),TypeError);
  await assert.rejects(()=>read([new Uint8Array()]),TypeError);
  await assert.rejects(()=>read(['<rss></rss>']),TypeError);
});

test('does not accept invalid UTF-8, DTD, entities, XML processing instructions or comments',async()=>{
  for(const xml of [
    '<!DOCTYPE rss [<!ENTITY expansion SYSTEM "file:///etc/passwd">]>'+asFeed([]),
    '<?xml-stylesheet href="https://malicious.example.org"?>'+asFeed([]),
    '<!-- untrusted comment -->'+asFeed([]),
    asFeed([item('Corporate &unknown; expansion')]),
    asFeed([item('Narrow &lt;script&gt; text')]),
    asFeed([item('<script>unsafe</script>')]),
  ]){
    if(xml.includes('&unknown;')||xml.includes('&lt;script&gt;')){
      const result=await read([encoded(xml)]);
      assert.equal(result.records.length,0);
      assert.equal(result.rejected.invalid,1);
    }else await assert.rejects(()=>read([encoded(xml)]),TypeError);
  }
  await assert.rejects(()=>read([Uint8Array.from([0xef,0xbb,0xbf,0xff])]),TypeError);
});

test('refuses malformed RSS channel, incorrect root, broken and excessive item blocks',async()=>{
  for(const xml of [
    '<feed xmlns="http://www.w3.org/2005/Atom"></feed>',
    '<rss version="2.0"><item></item></rss>',
    '<rss version="2.0"><channel><item>missing close</channel></rss>',
    asFeed(Array.from({length:21},(_,i)=>item('Synthetic title '+i,
      'https://statistics.example.org/news/'+i))),
    asFeed(['<item><item><title>Nested item</title></item></item>']),
    asFeed([]).replace('</rss>',''),
  ])await assert.rejects(()=>read([encoded(xml)]),TypeError);
});

test('refuses URL credentials, private IPs, hidden token parameters and cross-publisher articles',async()=>{
  for(const link of [
    'http://statistics.example.org/news',
    'https://statistics.example.org.evil.org/news',
    'https://127.0.0.1/news',
    'https://user:pass@statistics.example.org/news',
    'https://statistics.example.org:8080/news',
    'https://statistics.example.org/news#secret',
    'https://statistics.example.org/news?api_key=secret',
    'https://statistics.example.org/news%2fsecret',
    'https://other.example.org/news',
    '/relative-article',
  ]){
    const result=await read([encoded(asFeed([item('Untrusted item title',link)]))]);
    assert.equal(result.records.length,0,link);
    assert.equal(result.rejected.invalid,1,link);
  }
  await assert.rejects(()=>read([sample],{feedUrl:'https://unapproved.example.org/feed.xml'}),TypeError);
  await assert.rejects(()=>read([sample],{hostname:'localhost'}),TypeError);
});

test('rejects malformed or misleading publication dates and never invents an absent date',async()=>{
  const missing=await read([encoded(asFeed([item('No publication date in fixture')]))]);
  assert.equal(missing.records[0].publishedAt,null);
  for(const date of ['Fri, 09 Oct 2026 00:00:00',
    'Fri, 09 Oct 2099 06:00:00 GMT',
    'Fri, 09 Oct 1999 06:00:00 GMT',
    '2026-10-09','not a date']){
    const xml=asFeed([item('Fake publication date',undefined,'<pubDate>'+date+'</pubDate>')]);
    const response=await read([encoded(xml)]);
    assert.equal(response.records.length,0,date);
    assert.equal(response.rejected.invalid,1,date);
  }
});

test('does not pretend to read an HTML page or store media, evidence or conclusions',async()=>{
  const xml=asFeed([item('Synthetic article metadata only')]);
  const result=await read([encoded(xml)]);
  const record=result.records[0];
  for(const forbidden of ['summary','briefExcerpt','rawHtml','html','content','evidenceId','analysis','confidence']){
    assert.equal(forbidden in record,false,forbidden);
  }
  assert.equal(result.collectionEnabled,false);
  assert.equal(result.analysisEnabled,false);
  assert.equal(result.cloudflareWrites,0);
});

test('fixture RSS reader does not introduce network requests or modify live Worker configuration',()=>{
  const reader=readFileSync(new URL('../shared/rssFixtureReader.js',import.meta.url),'utf8');
  const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
  const config=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
  assert.doesNotMatch(reader,/\bfetch\s*\(/);
  assert.doesNotMatch(reader,/\b(db|MI_DB)\.prepare\(/);
  assert.doesNotMatch(reader,/\b(queue|scheduled)\s*\(/);
  assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
  assert.equal(config.workers_dev,false);
  assert.equal(collector.includes('status: 404'),true);
});
