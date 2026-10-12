import test from 'node:test';
import assert from 'node:assert/strict';
import {TextEncoder} from 'node:util';
import {planBingNewsDiscovery,normalizeBingNewsRss,assertBingNewsPlan}
 from '../shared/bingNewsDiscovery.js';
import {BRIEF_MODE,buildOfflineMarketBrief,renderOfflineMarketBrief}
 from '../shared/offlineMarketBrief.js';
import {observeMarketTerms,emptyTermMemory,approvedMarketTerms}
 from '../shared/marketTermMemory.js';

const asOf='2026-10-12T18:00:00Z';
const research={market:'Automotive',region:'USA',
 question:'Where could automotive innovation opportunities be emerging?',
 signalTypes:['technology','risk'],lookbackDays:30,maxSources:5};
const plan=()=>planBingNewsDiscovery(research,{asOf});
const esc=s=>s.replaceAll('&','&amp;');
function xmlFeed(items){
 return new TextEncoder().encode('<?xml version="1.0" encoding="UTF-8"?>'+
 '<rss version="2.0"><channel><title>News index</title>'+items.join('')+
 '</channel></rss>');
}
const record=(link,title)=>'<item><title>'+esc(title)+'</title><link>'+
 esc(link)+'</link><pubDate>Mon, 12 Oct 2026 16:00:00 GMT</pubDate></item>';
const wrap=(link)=>'https://www.bing.com/news/apiclick.aspx?ref=test&amp;url='+encodeURIComponent(link);
const wrapped=link=>'https://www.bing.com/news/apiclick.aspx?ref=test&url='+encodeURIComponent(link);

test('Bing planning is market-dynamic and never a GDELT network request',()=>{
 const p=plan(),u=new URL(p.requestUrl);
 assert.equal(u.origin,'https://www.bing.com');
 assert.equal(u.pathname,'/news/search');
 assert.equal(u.searchParams.get('format'),'rss');
 assert.equal(u.searchParams.get('q'),'"Automotive" "USA"');
 assert.equal(p.publisherFetches,0);
 assert.equal(p.executed,false);
 assert.equal(p.rightsVerified,false);
 const another=planBingNewsDiscovery({...research,market:'Battery recycling',
  region:'Europe'}, {asOf});
 assert.notEqual(p.requestUrl,another.requestUrl);
 assert.match(planBingNewsDiscovery(research,{asOf,termFocus:'software-defined vehicles'})
  .query,/"software-defined vehicles"/);
});

test('narrow RSS extraction reads article URLs from Bing wrappers with no publisher fetch',()=>{
 const bytes=xmlFeed([
  record(wrapped('https://a.example.com/auto/one'),
   'Software-defined vehicles expand electronics'),
  record(wrapped('https://b.example.net/auto/two'),
   'Software-defined vehicles reshape components'),
  record(wrapped('https://a.example.com/auto/one'),'Duplicate headline'),
  record('https://b.example.net/auto/direct','Direct editorial link'),
  record('http://not-secure.example.com/a','Unsecure HTTP article'),
 ]);
 const result=normalizeBingNewsRss(bytes,plan());
 assert.equal(result.returnedCount,5);
 assert.equal(result.acceptedCount,3);
 assert.equal(result.rejectedCount,2);
 assert.ok(result.cards.every(c=>
  c.url.startsWith('https://')&&!c.url.includes('bing.com/news/apiclick')&&
  c.publishedAt===null&&c.polarity==='context_only'&&c.note===null));
 const brief=buildOfflineMarketBrief({version:BRIEF_MODE,
  origin:'bing_news_discovered',asOf,research,cards:result.cards});
 assert.equal(brief.coverage.cards,3);
 assert.equal(brief.publicationEligible,false);
 assert.match(renderOfflineMarketBrief(brief),/Bing News RSS LINK metadata only/);
 assert.match(renderOfflineMarketBrief(brief),/NOT READY/);
 const observed=observeMarketTerms(emptyTermMemory(),brief);
 assert.ok(observed.newTerms.includes('software-defined vehicles'));
 assert.equal(approvedMarketTerms(observed.memory,research).length,0);
});

test('rejects noncanonical, tampered, malicious feed structure or URLs',()=>{
 for(const xml of [
  '<!DOCTYPE rss><rss><channel></channel></rss>',
  '<rss><channel><item><title>Test</title><link>https://ok.example.com/</link></item>',
  '<rss><channel><item><title>&external;</title><link>https://ok.example.com/</link></item></channel></rss>',
 ]){
  assert.throws(()=>normalizeBingNewsRss(new TextEncoder().encode(xml),plan()),TypeError);
 }
 assert.throws(()=>assertBingNewsPlan({...plan(),requestUrl:'https://evil.example.com/'}),TypeError);
 assert.throws(()=>planBingNewsDiscovery({...research,
  region:'USA" OR site:example.com'},{asOf}),TypeError);
 const malformed=xmlFeed([record(wrapped('http://127.0.0.1/a'),'Unsafe local source')]);
 assert.equal(normalizeBingNewsRss(malformed,plan()).acceptedCount,0);
 const forged=xmlFeed([record('https://www.bing.com/news/search?q=x','Not an article')]);
 assert.equal(normalizeBingNewsRss(forged,plan()).acceptedCount,0);
});


test('Bing feed date outside the requested window is excluded but not claimed as publication data',()=>{
 const record=(date,path)=>'<item><title>Factory orders &amp; software-defined vehicles</title>'+
  '<link>https://industry.example.net/'+path+'</link><pubDate>'+date+'</pubDate></item>';
 const bytes=xmlFeed([
  record('Mon, 10 Aug 2026 12:00:00 GMT','stale'),
  record('Mon, 12 Oct 2026 15:00:00 GMT','recent'),
 ]);
 const result=normalizeBingNewsRss(bytes,plan());
 assert.equal(result.acceptedCount,1);
 assert.equal(result.rejectedCount,1);
 assert.equal(result.cards[0].publishedAt,null);
});
