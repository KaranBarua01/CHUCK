import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {webcrypto} from 'node:crypto';
import {
  prepareSourceReviewDraft, stageSourceReviewDraft,
  previewSourceCollection, SOURCE_PILOT_LIMITS,
} from '../shared/sourceApproval.js';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const base=readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const reviews=readFileSync(new URL('../db/migrations/0002_phase2_source_reviews.sql',import.meta.url),'utf8');
const source={
  id:'source_test_statistics',
  organization:'Test Government Statistics',
  hostname:'statistics.example.org',
  sourceClass:'official_statistics',
  allowedMethods:['rss'],
  seedUrl:'https://statistics.example.org/feed.xml',
};
const endpoint=source.seedUrl;
const mockNow='2026-10-10T10:00:00Z';

function database(){
 const connection=new DatabaseSync(':memory:');
 connection.exec(base);
 connection.exec(reviews);
 const statement=(query,args=[])=>({
   query,args,
   bind(...values){return statement(query,values);},
   async first(){return connection.prepare(query).get(...args)??null;},
   async all(){return {results:connection.prepare(query).all(...args)};},
   async run(){return {meta:{changes:connection.prepare(query).run(...args).changes}};},
 });
 const db={
   prepare:query=>statement(query),
   async batch(statements){
     connection.exec('BEGIN');
     try{
       const results=statements.map(s=>({meta:{changes:connection.prepare(s.query).run(...s.args).changes}}));
       connection.exec('COMMIT');
       return results;
     }catch(e){
       connection.exec('ROLLBACK');
       throw e;
     }
   },
 };
 return {connection,db};
}
const count=(db,table)=>db.prepare('SELECT COUNT(*) AS n FROM '+table).get().n;
function approvalRows(connection){
 const original=connection.prepare('SELECT * FROM chmi_sources WHERE source_id=?').get(source.id);
 const review=connection.prepare('SELECT * FROM chmi_source_review_policies WHERE source_id=?').get(source.id);
 return [original,review];
}
function markReviewedLocally(connection){
 connection.prepare("UPDATE chmi_sources SET enabled=1,review_status='approved',approved_by='manual-reviewer',reviewed_at=?,"+
   'max_pages_per_day=3,crawl_min_interval_s=3600 WHERE source_id=?')
   .run('2026-10-09T12:00:00Z',source.id);
 connection.prepare(
   "UPDATE chmi_source_review_policies SET review_status='approved',"+
   'terms_reference_url=?,robots_reference_url=?,rights_reference_url=?,'+
   'terms_reviewed_at=?,robots_reviewed_at=?,rights_reviewed_at=?,'+
   'rights_basis=?,reviewed_by=?,reviewed_at=?,review_expires_at=?,'+
   'max_pages_per_day=3,min_interval_seconds=3600,max_response_bytes=65536,redirect_limit=0 WHERE source_id=?'
 ).run('https://statistics.example.org/terms',
   'https://statistics.example.org/robots.txt',
   'https://statistics.example.org/open-data-terms',
   '2026-10-09T12:00:00Z','2026-10-09T12:00:00Z','2026-10-09T12:00:00Z',
   'open_data_license','manual-reviewer','2026-10-09T12:00:00Z','2026-11-01T00:00:00Z',source.id);
}

test('new review migration is repeatable, preserves eight foundation tables and does not approve sources',()=>{
 const db=new DatabaseSync(':memory:');
 try{
   db.exec('CREATE TABLE phase1_sentinel (note TEXT); INSERT INTO phase1_sentinel VALUES (\'untouched\');');
   db.exec(base);
   db.exec(reviews);
   db.exec(reviews);
   const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'chmi_%'").all();
   assert.equal(tables.length,10);
   assert.equal(count(db,'chmi_source_review_policies'),0);
   assert.equal(count(db,'chmi_source_review_events'),0);
   assert.equal(count(db,'chmi_sources'),0);
   assert.equal(db.prepare('SELECT note FROM phase1_sentinel').get().note,'untouched');
 }finally{db.close();}
});

test('source draft requires an exact HTTPS endpoint on its own host',()=>{
 const pending=prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'});
 assert.equal(pending.collectionEnabled,false);
 assert.equal(pending.executable,false);
 assert.equal(pending.review.review_status,'pending');
 assert.equal(pending.review.max_pages_per_day,0);
 assert.ok(Object.isFrozen(pending.review));
 for(const badUrl of [
   'http://statistics.example.org/feed.xml',
   'https://statistics.example.org.evil.org/feed.xml',
   'https://x:y@statistics.example.org/feed.xml',
   'https://statistics.example.org/feed.xml#fragment',
   'https://statistics.example.org/feed.xml?access_token=abc',
   'https://statistics.example.org/feed%2e.xml',
   'https://statistics.example.org/feed.xml?api_key=hidden',
 ])assert.throws(()=>prepareSourceReviewDraft({...source,seedUrl:badUrl},{endpointUrl:badUrl,method:'rss'}),TypeError);
 assert.throws(()=>prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'public_html'}),TypeError);
 assert.throws(()=>prepareSourceReviewDraft(source,{endpointUrl:'https://statistics.example.org/another.xml',method:'rss'}),TypeError);
});

test('staging a source draft writes only pending rows and a reviewed-by-operator audit',async()=>{
 const {connection,db}=database();
 try {
  const draft=prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'});
  const result=await stageSourceReviewDraft(db,draft);
  assert.equal(result.collectionEnabled,false);
  assert.equal(result.reviewStatus,'pending');
  const [row,policy]=approvalRows(connection);
  assert.equal(row.enabled,0);
  assert.equal(row.review_status,'pending');
  assert.equal(row.max_pages_per_day,0);
  assert.equal(policy.review_status,'pending');
  assert.equal(policy.max_pages_per_day,0);
  assert.equal(policy.endpoint_url,endpoint);
  assert.equal(count(connection,'chmi_source_review_events'),1);
  const event=connection.prepare('SELECT actor_id,action FROM chmi_source_review_events').get();
  assert.equal(event.actor_id,'phase2-operator');
  assert.equal(event.action,'drafted');
  const preview=previewSourceCollection(row,policy,{url:endpoint,method:'rss',now:mockNow});
  assert.equal(preview.readyForManualReview,false);
  assert.equal(preview.executable,false);
  assert.equal(preview.networkRequests,0);
  assert.ok(preview.reasons.includes('not_approved_and_enabled'));
 }finally{connection.close();}
});

test('attempted duplicate source staging rolls back all extra records in one transaction',async()=>{
 const {connection,db}=database();
 try{
   const draft=prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'});
   await stageSourceReviewDraft(db,draft);
   await assert.rejects(()=>stageSourceReviewDraft(db,draft),/UNIQUE constraint failed/);
   assert.equal(count(connection,'chmi_sources'),1);
   assert.equal(count(connection,'chmi_source_review_policies'),1);
   assert.equal(count(connection,'chmi_source_review_events'),1);
 }finally{connection.close();}
});

test('untrusted reviewer identity and forged approval never enter D1',async()=>{
 const {connection,db}=database();
 try{
  const draft=prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'});
  await assert.rejects(()=>stageSourceReviewDraft(db,draft,{actorId:'browser-user'}),TypeError);
  await assert.rejects(()=>stageSourceReviewDraft(db,{...draft,review:{...draft.review,review_status:'approved'}}),TypeError);
  await assert.rejects(()=>stageSourceReviewDraft(db,{...draft,source:{...draft.source,enabled:1}}),TypeError);
  assert.equal(count(connection,'chmi_sources'),0);
 }finally{connection.close();}
});

test('database approval status alone cannot skip proof of publisher rights and reviews',async()=>{
 const {connection,db}=database();
 try{
  await stageSourceReviewDraft(db,prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'}));
  assert.throws(()=>connection.prepare(
    "UPDATE chmi_source_review_policies SET review_status='approved' WHERE source_id=?"
  ).run(source.id),/CHECK constraint failed/);
  assert.equal(connection.prepare('SELECT review_status FROM chmi_source_review_policies').get().review_status,'pending');
  assert.throws(()=>connection.prepare(
    "UPDATE chmi_source_review_policies SET redirect_limit=1 WHERE source_id=?"
  ).run(source.id),/CHECK constraint failed/);
  assert.throws(()=>connection.prepare(
    "UPDATE chmi_source_review_policies SET max_pages_per_day=50 WHERE source_id=?"
  ).run(source.id),/CHECK constraint failed/);
 }finally{connection.close();}
});

test('complete local mock review creates a preview, never a network operation',async()=>{
 const {connection,db}=database();
 try{
  await stageSourceReviewDraft(db,prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'}));
  markReviewedLocally(connection); // Test fixture, NOT a real source authorization.
  const [row,policy]=approvalRows(connection);
  const preview=previewSourceCollection(row,policy,{url:endpoint,method:'rss',now:mockNow});
  assert.deepEqual(preview.reasons,[]);
  assert.equal(preview.readyForManualReview,true);
  assert.equal(preview.executable,false);
  assert.equal(preview.collectionEnabled,false);
  assert.equal(preview.networkRequests,0);
  assert.equal(SOURCE_PILOT_LIMITS.maxPagesPerDay,5);
  assert.equal(SOURCE_PILOT_LIMITS.redirectLimit,0);
 }finally{connection.close();}
});

test('expired policy, mismatched URL/method, missing rights, oversized budget remain blocked',async()=>{
 const {connection,db}=database();
 try{
  await stageSourceReviewDraft(db,prepareSourceReviewDraft(source,{endpointUrl:endpoint,method:'rss'}));
  markReviewedLocally(connection);
  const [row,policy]=approvalRows(connection);
  const cases=[
    [{url:'https://statistics.example.org/other.xml',method:'rss',now:mockNow},{}],
    [{url:endpoint,method:'public_api',now:mockNow},{}],
    [{url:endpoint,method:'rss',now:'2027-01-01T00:00:00Z'},{}],
    [{url:endpoint,method:'rss',now:mockNow},{rights_basis:null}],
    [{url:endpoint,method:'rss',now:mockNow},{rights_reviewed_at:null}],
    [{url:endpoint,method:'rss',now:mockNow},{max_pages_per_day:100}],
    [{url:endpoint,method:'rss',now:mockNow},{redirect_limit:1}],
  ];
  for(const [request,override] of cases){
    const out=previewSourceCollection(row,{...policy,...override},request);
    assert.equal(out.readyForManualReview,false,JSON.stringify({request,override}));
    assert.equal(out.executable,false);
    assert.ok(out.reasons.length>0);
  }
  assert.equal(previewSourceCollection(null,null,{url:endpoint,method:'rss'}).executable,false);
 }finally{connection.close();}
});

test('review events cannot refer to nonexistent sources and no collection Worker exists',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(base);db.exec(reviews);
  assert.throws(()=>db.prepare(
   "INSERT INTO chmi_source_review_events(event_id,source_id,actor_id,action,reason) "+
   "VALUES('e1','source_missing','actor','approved','missing')").run(),/FOREIGN KEY/);
  const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
  assert.doesNotMatch(collector,/\bfetch\s*\(\s*https?:/);
  assert.doesNotMatch(collector,/\b(queue|scheduled)\s*\(/);
 }finally{db.close();}
});
