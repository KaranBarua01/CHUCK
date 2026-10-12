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


test('realistic HTTP Bing click wrapper can carry a safe HTTPS article destination',()=>{
 const destination='https://www.supplier-example.com/auto/software-defined-vehicles';
 const wrapper='http://www.bing.com/news/apiclick.aspx?ref=FexRss&aid=&tid='+ 
   '688743d0f46344d187741c39e128a60a&url='+encodeURIComponent(destination)+
   '&c=2921490290453465954&mkt=en-us';
 const records=xmlFeed([
  record(wrapper,'Software-defined vehicles reshape supplier programs'),
  record('https://www.bing.com/news/apiclick.aspx?ref=FexRss&url='+
   encodeURIComponent(destination),'Duplicate same article'),
 ]);
 const result=normalizeBingNewsRss(records,plan());
 assert.equal(result.returnedCount,2);
 assert.equal(result.acceptedCount,1);
 assert.equal(result.rejectedCount,1);
 assert.equal(result.rejectionReasons.duplicate_link,1);
 assert.equal(result.cards[0].url,destination);
 assert.ok(result.cards.every(x=>x.url.startsWith('https://')));
 assert.equal(result.publisherRequests,0);
});

test('HTTP publisher targets remain forbidden even inside valid Bing HTTP wrappers',()=>{
 const httpDestination='http://publisher.example.net/story';
 const badWrapper='http://www.bing.com/news/apiclick.aspx?ref=FexRss&url='+
  encodeURIComponent(httpDestination);
 const cases=xmlFeed([
  record(httpDestination,'HTTP original publisher article'),
  record(badWrapper,'HTTP target hidden in Bing click wrapper'),
  record('http://evil.example.net/news/apiclick.aspx?url='+
   encodeURIComponent('https://publisher.example.net/story'),
   'Non-Bing HTTP redirect should not be parsed'),
 ]);
 const result=normalizeBingNewsRss(cases,plan());
 assert.equal(result.acceptedCount,0);
 assert.equal(result.rejectionReasons.non_https_publisher,3);
 assert.equal(result.rejectedCount,3);
});

test('all rejected RSS items return complete categorized accounting without URLs',()=>{
 const valid='https://news.example.net/reports/one';
 const baseWrapper='https://www.bing.com/news/apiclick.aspx?ref=FexRss';
 const records=xmlFeed([
  record('https://www.bing.com/news/search?q=auto','Bing search listing, not a publisher'),
  record(baseWrapper,'Tracking wrapper with no target parameter'),
  record('http://publisher.example.net/story','Insecure source'),
  record(valid,''),
  record('javascript:alert(1)','Invalid source scheme'),
  record(valid,'Initial distinct article'),
  record(valid,'Reprinted duplicate article'),
  record('https://later.example.net/article','Future article').replace(
   '<pubDate>Mon, 12 Oct 2026 16:00:00 GMT</pubDate>',
   '<pubDate>Tue, 13 Oct 2026 19:00:00 GMT</pubDate>'
  ),
 ]);
 const result=normalizeBingNewsRss(records,plan());
 assert.equal(result.returnedCount,8);
 assert.equal(result.acceptedCount,1);
 assert.equal(result.rejectedCount,7);
 assert.equal(result.rejectionReasons.unsupported_bing_wrapper,1);
 assert.equal(result.rejectionReasons.missing_wrapper_target,1);
 assert.equal(result.rejectionReasons.non_https_publisher,1);
 assert.equal(result.rejectionReasons.invalid_title,1);
 assert.equal(result.rejectionReasons.unsafe_link,1);
 assert.equal(result.rejectionReasons.duplicate_link,1);
 assert.equal(result.rejectionReasons.outside_time_window,1);
 assert.equal(Object.values(result.rejectionReasons).reduce((a,n)=>a+n,0),
  result.rejectedCount);
 assert.deepEqual(Object.keys(result.rejectionReasons).filter(k=>result.rejectionReasons[k]>0)
  .sort(),['duplicate_link','invalid_title','missing_wrapper_target',
   'non_https_publisher','outside_time_window','unsafe_link',
   'unsupported_bing_wrapper'].sort());
 assert.doesNotMatch(JSON.stringify(result.rejectionReasons),/publisher.example|javascript:/);
});

test('card cap rejects overflow deterministically instead of silently skipping RSS items',()=>{
 const records=Array.from({length:9},(_,i)=>
  record('https://news.example.net/article/'+i,'Industry demand pattern '+i));
 const result=normalizeBingNewsRss(xmlFeed(records),plan());
 assert.equal(result.returnedCount,9);
 assert.equal(result.acceptedCount,8);
 assert.equal(result.rejectedCount,1);
 assert.equal(result.rejectionReasons.card_limit,1);
});


test('feed diagnostics separate older-than-lookback from future provider timestamps',()=>{
 const mk=(time,path)=>{
  const pub='<pubDate>'+time+'</pubDate>';
  return '<item><title>Software-defined vehicle supplier investment</title>'+
   '<link>https://industry.example.net/'+path+'</link>'+pub+'</item>';
 };
 const bytes=xmlFeed([
  mk('Mon, 01 Jun 2026 12:00:00 GMT','historical'),
  mk('Mon, 12 Oct 2026 15:00:00 GMT','current'),
  mk('Tue, 13 Oct 2026 09:00:00 GMT','future'),
  '<item><title>Undated energy components</title>'+
   '<link>https://industry.example.net/unknown</link></item>',
 ]);
 const result=normalizeBingNewsRss(bytes,plan());
 assert.equal(result.returnedCount,4);
 assert.equal(result.acceptedCount,2);
 assert.equal(result.rejectedCount,2);
 assert.deepEqual(result.feedDateDiagnostics,{
  dated:3,undatedOrUnparseable:1,withinWindow:1,
  beforeLookback:1,afterCapture:1,
  oldestFeedTimestampUtc:'2026-06-01T12:00:00.000Z',
  newestFeedTimestampUtc:'2026-10-13T09:00:00.000Z',
 });
 assert.equal(result.rejectionReasons.outside_time_window,2);
 assert.equal(result.cards.every(x=>x.publishedAt===null),true);
});

test('date diagnostics do not relax freshness even when every headline is out of window',()=>{
 const bytes=xmlFeed(Array.from({length:9},(_,i)=>
  record('https://news.example.net/story/'+i,'Market research headline '+i)
   .replace('Mon, 12 Oct 2026 16:00:00 GMT','Mon, 01 Jun 2026 12:00:00 GMT')));
 const result=normalizeBingNewsRss(bytes,plan());
 assert.equal(result.returnedCount,9);
 assert.equal(result.acceptedCount,0);
 assert.equal(result.rejectedCount,9);
 assert.equal(result.feedDateDiagnostics.beforeLookback,9);
 assert.equal(result.feedDateDiagnostics.afterCapture,0);
 assert.equal(result.rejectionReasons.outside_time_window,9);
});
