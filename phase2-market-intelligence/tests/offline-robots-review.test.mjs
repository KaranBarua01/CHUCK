import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectOfflineRobotsFixture,ROBOTS_FIXTURE_LIMITS}
  from '../shared/offlineRobotsReview.js';

const feedUrl='https://www.federalreserve.gov/feeds/press_all.xml';
const robotsUrl='https://www.federalreserve.gov/robots.txt';
const bytes=s=>new TextEncoder().encode(s);
const fixture=(text,change={})=>({
  robotsUrl,feedUrl,responseUrl:robotsUrl,status:200,redirected:false,
  contentType:'text/plain; charset=utf-8',bodyBytes:bytes(text),
  ...change,
});
function decide(text,change={}){
  return inspectOfflineRobotsFixture(fixture(text,change));
}
test('wildcard robots disallow blocks the candidate path even in a local fixture',()=>{
 const out=decide('User-agent: *\nDisallow: /\n');
 assert.equal(out.pathVerdict,'disallowed');
 assert.deepEqual(out.blockers,['robots_path_disallowed']);
 assert.equal(out.matchedRule,'/');
 assert.equal(out.selectedAgentGroup,'*');
 assert.equal(out.canCollectNow,false);
 assert.equal(out.independentlyVerified,false);
 assert.equal(out.publisherPermissionGranted,false);
 assert.equal(out.networkRequests,0);
});
test('longest matching Allow wins, without providing any real publisher authorization',()=>{
 const out=decide('User-agent: *\nDisallow: /feeds/\nAllow: /feeds/press_all.xml\n');
 assert.equal(out.pathVerdict,'allowed_in_fixture_only');
 assert.equal(out.matchedRuleType,'allow');
 assert.equal(out.matchedRule,'/feeds/press_all.xml');
 assert.equal(out.applicableRules,2);
 assert.equal(out.canCollectNow,false);
 assert.equal(out.executable,false);
 assert.equal(out.independentlyVerified,false);
});
test('most specific user-agent group overrides wildcard; matching uses case-insensitive product token',()=>{
 const txt='User-agent: *\nAllow: /\nUser-agent: cHuCkMi\nDisallow: /feeds/\n';
 const result=decide(txt);
 assert.equal(result.selectedAgentGroup,'ChuckMI');
 assert.equal(result.pathVerdict,'disallowed');
 assert.equal(result.matchedRule,'/feeds/');
});
test('two ChuckMI groups combine their rules, Allow wins equally specific tie',()=>{
 const txt='User-agent: ChuckMI\nDisallow: /feeds/\n'+
  'User-agent: OtherBot\nDisallow: /\n'+
  'User-agent: chuckmi\nAllow: /feeds/\n';
 const result=decide(txt);
 assert.equal(result.selectedAgentGroup,'ChuckMI');
 assert.equal(result.pathVerdict,'allowed_in_fixture_only');
 assert.equal(result.applicableRules,2);
 assert.equal(result.matchedRuleType,'allow');
});
test('consecutive user-agent declarations share rules; irrelevant groups do not impose directives',()=>{
 const txt='User-agent: Googlebot\nUser-agent: OtherBot\nDisallow: /\n'+
   'User-agent: *\nAllow: /feeds/\n';
 assert.equal(decide(txt).pathVerdict,'allowed_in_fixture_only');
 assert.equal(decide('User-agent: Googlebot\nDisallow: /\n').selectedAgentGroup,'none');
});
test('wildcard and terminal-dollar matching are conservative and path-specific',()=>{
 const txt='User-agent: *\nDisallow: /feeds/*.xml$\n';
 assert.equal(decide(txt).pathVerdict,'disallowed');
 const notXml=inspectOfflineRobotsFixture(fixture(txt,{
   feedUrl:'https://www.federalreserve.gov/feeds/press_all.xml.preview',
 }));
 assert.equal(notXml.pathVerdict,'allowed_in_fixture_only');
});
test('unknown relevant rules and percent-encoded directives stop inspection',()=>{
 for(const txt of [
  'User-agent: ChuckMI\nCrawl-delay: 2\nAllow: /feeds/\n',
  'User-agent: *\nDisallow: /feeds/%70ress_all.xml\n',
  'User-agent: *\nDisallow: /feeds/é\n',
  'User-agent: *\nDisallow: /feeds/[a-z]/\n',
  'User-agent: *\nDisallow: /feeds/******.xml\n',
  'User-agent: *\nDisallow: /feeds/$suffix\n',
  'User-agent: *\nThis line has no colon\n',
 ]){
  const v=decide(txt);
  assert.equal(v.pathVerdict,'unknown',txt);
  assert.ok(v.blockers.includes('unsupported_relevant_robots_rules'),txt);
  assert.equal(v.canCollectNow,false);
 }
});
test('sitemap in a group is informational; empty disallow is not a prohibition',()=>{
 const res=decide('User-agent: *\nSitemap: https://www.federalreserve.gov/sitemap.xml\nDisallow:\n');
 assert.equal(res.pathVerdict,'allowed_in_fixture_only');
 assert.equal(res.applicableRules,0);
 assert.equal(res.independentlyVerified,false);
});
test('missing robots, remote errors, redirects, bad media, compression and wrong origin fail closed',()=>{
 const correct='User-agent: *\nAllow: /feeds/\n';
 for(const override of [
  {bodyBytes:null},{status:404},{status:503},{status:301},
  {redirected:true},{responseUrl:'https://wrong.example.org/robots.txt'},
  {contentType:'text/html'},{contentEncoding:'gzip'},
  {contentLength:999},{robotsUrl:'https://www.federalreserve.gov/robots-other.txt'},
  {feedUrl:'https://other.example.org/feeds/press_all.xml'},
  {feedUrl:'https://www.federalreserve.gov/feeds/press_all.xml?token=abc'},
 ]){
  const v=decide(correct,override);
  assert.equal(v.pathVerdict,'unknown',JSON.stringify(override));
  assert.ok(v.blockers.length>0);
  assert.equal(v.canCollectNow,false);
 }
});
test('oversized, invalid UTF8 and control characters fail closed',()=>{
 for(const override of [
  {bodyBytes:new Uint8Array(65537).fill(65)},
  {bodyBytes:Uint8Array.from([0xff,0xfe,0xfd])},
  {bodyBytes:bytes('User-agent: *\nDisallow: /\u0000')},
  {bodyBytes:bytes('User-agent: *\nDisallow: /'+('x'.repeat(2049)))},
  {bodyBytes:bytes(('User-agent: *\n').repeat(2100))},
 ]){
  const out=decide('User-agent: *\nAllow: /',override);
  assert.equal(out.pathVerdict,'unknown');
  assert.equal(out.canCollectNow,false);
 }
 assert.equal(ROBOTS_FIXTURE_LIMITS.maxBytes,65536);
});
test('the actual first publisher remains unapproved after inspecting any synthetic robots text',()=>{
 const real=JSON.parse(readFileSync(new URL('../config/first-real-source-candidate.v1.json',import.meta.url),'utf8'));
 assert.equal(real.candidateId,'source_fed_board_press');
 assert.equal(real.robotsReviewStatus,'not_verified');
 assert.equal(real.machineAccessReviewStatus,'not_approved');
 assert.equal(real.trialApprovalStatus,'pending');
 assert.equal(real.claimedPublisherApproval,false);
 assert.equal(real.collectionEnabled,false);
 assert.equal(real.readyForLiveRequest,false);
 const fakeAllow=decide('User-agent: *\nAllow: /feeds/\n');
 assert.equal(fakeAllow.pathVerdict,'allowed_in_fixture_only');
 assert.equal(fakeAllow.independentlyVerified,false);
 assert.equal(fakeAllow.publisherPermissionGranted,false);
});
test('the robots module has no direct networking or live D1 route',()=>{
 const code=readFileSync(new URL('../shared/offlineRobotsReview.js',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const config=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 assert.doesNotMatch(code,/\bfetch\s*\(/);
 assert.doesNotMatch(code,/\bMI_DB\.prepare\(/);
 assert.doesNotMatch(code,/\b(queue|scheduled)\s*\(/);
 assert.ok(worker.includes('status: 404'));
 assert.equal(config.vars.PHASE2_CRAWLER_ENABLED,'false');
});
