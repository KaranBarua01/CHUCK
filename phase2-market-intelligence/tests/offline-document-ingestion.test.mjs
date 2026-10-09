import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {webcrypto} from 'node:crypto';
import {normalizeOfflineRssFixture} from '../shared/rssFixtureReader.js';
import {planOfflineRssDocumentIngestion,OFFLINE_DOCUMENT_LIMITS}
  from '../shared/offlineDocumentIngestion.js';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const migration=readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const sourceMigration=readFileSync(new URL('../db/migrations/0002_phase2_source_reviews.sql',import.meta.url),'utf8');
const xml=readFileSync(new URL('./fixtures/market-sample.rss.xml',import.meta.url));
const at='2026-10-09T12:00:00Z';
const now='2026-10-09T12:15:00Z';
const source={
  source_id:'source_test_market',organization:'Fictional Market Office',
  hostname:'statistics.example.org',
  source_class:'official_statistics',
  seed_url:'https://statistics.example.org/feed.xml',
  allowed_methods_json:'["rss"]',
  enabled:0,review_status:'pending',max_pages_per_day:0,
};
function database(){
  const db=new DatabaseSync(':memory:');
  db.exec(migration);
  db.exec(sourceMigration);
  return db;
}
function seed(db,src=source){
  db.prepare('INSERT INTO chmi_sources '+
    '(source_id,organization,hostname,source_class,seed_url,allowed_methods_json,enabled,review_status,max_pages_per_day) '+
    'VALUES (?,?,?,?,?,?,?,?,?)')
    .run(src.source_id,src.organization,src.hostname,src.source_class,
      src.seed_url,src.allowed_methods_json,src.enabled,src.review_status,
      src.max_pages_per_day);
  return db.prepare('SELECT * FROM chmi_sources WHERE source_id=?').get(src.source_id);
}
async function normalized(src=source){
  return normalizeOfflineRssFixture({
    chunks:[new Uint8Array(xml)],
    headers:{'content-type':'application/rss+xml; charset=utf-8',
      'content-length':String(xml.length)},
    status:200,sourceId:src.source_id,publisher:src.organization,
    hostname:src.hostname,feedUrl:src.seed_url,capturedAt:at,
  });
}
/** Local SQLite transaction only, models D1's atomic batch semantics. */
function applyFixtureBatch(db,plan){
  db.exec('BEGIN IMMEDIATE');
  try{
    let inserted=0;
    for(const {sql,bindings} of plan.statements){
      inserted+=db.prepare(sql).run(...bindings).changes;
    }
    db.exec('COMMIT');
    return {inserted,alreadyPresent:plan.submittedDocuments-inserted};
  }catch(error){
    db.exec('ROLLBACK');
    throw error;
  }
}
const count=(db,name)=>db.prepare('SELECT COUNT(*) AS n FROM '+name).get().n;

test('Build 03 unverified RSS metadata creates a deterministic parameterized plan but no writes',async()=>{
  const db=database();
  try{
    const row=seed(db),rss=await normalized(),plan=await planOfflineRssDocumentIngestion(rss,row,{now});
    assert.equal(plan.mode,'offline_d1_document_plan');
    assert.equal(plan.submittedDocuments,2);
    assert.equal(plan.statements.length,2);
    assert.equal(plan.documentIds.length,2);
    assert.ok(plan.documentIds.every(x=>/^doc_[0-9a-f]{64}$/.test(x)));
    assert.equal(plan.realDatabaseWrites,0);
    assert.equal(plan.networkRequests,0);
    assert.equal(plan.createsEvidence,false);
    assert.equal(plan.createsObservations,false);
    assert.equal(plan.productionAuthorized,false);
    assert.equal(count(db,'chmi_documents'),0);
    assert.ok(Object.isFrozen(plan));
    assert.ok(Object.isFrozen(plan.statements));
    assert.ok(Object.isFrozen(plan.statements[0].bindings));
    for(const q of plan.statements){
      assert.match(q.sql,/INSERT INTO chmi_documents/);
      assert.match(q.sql,/ON CONFLICT\(source_id,url_hash\) DO NOTHING/);
      assert.equal(q.bindings.length,8);
      assert.equal(q.sql.includes('Factory orders'),false);
    }
  }finally{db.close();}
});

test('SQLite fixture transaction stores two attributed documents and zero evidence/claims',async()=>{
  const db=database();
  try{
    const row=seed(db),rss=await normalized(),plan=await planOfflineRssDocumentIngestion(rss,row,{now});
    const stats=applyFixtureBatch(db,plan);
    assert.deepEqual(stats,{inserted:2,alreadyPresent:0});
    assert.equal(count(db,'chmi_documents'),2);
    assert.equal(count(db,'chmi_evidence'),0);
    assert.equal(count(db,'chmi_observations'),0);
    assert.equal(count(db,'chmi_jobs'),0);
    assert.equal(count(db,'chmi_observation_evidence'),0);
    const saved=db.prepare('SELECT * FROM chmi_documents ORDER BY canonical_url').all();
    assert.equal(saved[0].source_id,row.source_id);
    assert.equal(saved[0].title,'Manufacturing investment outlook');
    assert.equal(saved[0].published_at,null);
    assert.equal(saved[0].captured_at,at);
    assert.equal(saved[0].content_hash,null);
    assert.equal(saved[0].status,'fixture_unverified');
    const meta=JSON.parse(saved[0].metadata_json);
    assert.equal(meta.fixtureOnly,true);
    assert.equal(meta.sourceFeedUrl,row.seed_url);
    assert.equal(meta.publisher,row.organization);
    assert.equal(meta.contentAvailability,'metadata_only');
    assert.equal(meta.manualReviewRequired,true);
    assert.equal(meta.publicationEligible,false);
    assert.equal(saved[1].title,'Factory orders & capacity update');
    assert.equal(saved[1].published_at,'2026-10-09T06:30:00.000Z');
    assert.equal(saved[1].canonical_url,'https://statistics.example.org/news/orders');
  }finally{db.close();}
});

test('re-importing same feed adds no records and does not overwrite first-seen provenance',async()=>{
  const db=database();
  try{
    const row=seed(db);
    const first=await planOfflineRssDocumentIngestion(await normalized(),row,{now});
    assert.deepEqual(applyFixtureBatch(db,first),{inserted:2,alreadyPresent:0});
    assert.deepEqual(applyFixtureBatch(db,first),{inserted:0,alreadyPresent:2});
    const changed=await normalized();
    const updatedRecords=changed.records.map((record,i)=>({...record,
      title:i===0?'Later conflicting headline':record.title,
      capturedAt:'2026-10-09T12:10:00Z',
    }));
    const planned=await planOfflineRssDocumentIngestion({
      ...changed,records:updatedRecords,
    },row,{now});
    assert.deepEqual(planned.documentIds,first.documentIds);
    assert.deepEqual(applyFixtureBatch(db,planned),{inserted:0,alreadyPresent:2});
    assert.equal(count(db,'chmi_documents'),2);
    const stored=db.prepare("SELECT title,captured_at FROM chmi_documents WHERE canonical_url LIKE '%/orders'").get();
    assert.equal(stored.title,'Factory orders & capacity update');
    assert.equal(stored.captured_at,at);
  }finally{db.close();}
});

test('source identity is part of document ID, while unique source+url hash blocks duplicates',async()=>{
  const db=database();
  try{
    const a=seed(db);
    const b=seed(db,{...source,source_id:'source_test_market_secondary'});
    const planA=await planOfflineRssDocumentIngestion(await normalized(source),a,{now});
    const planB=await planOfflineRssDocumentIngestion(await normalized({
      ...source,source_id:'source_test_market_secondary',
    }),b,{now});
    assert.notEqual(planA.documentIds[0],planB.documentIds[0]);
    assert.deepEqual(applyFixtureBatch(db,planA),{inserted:2,alreadyPresent:0});
    assert.deepEqual(applyFixtureBatch(db,planB),{inserted:2,alreadyPresent:0});
    assert.equal(count(db,'chmi_documents'),4);
    assert.equal(db.prepare('SELECT COUNT(DISTINCT source_id) AS n FROM chmi_documents').get().n,2);
    assert.throws(()=>db.prepare(
      "INSERT INTO chmi_documents "+
      "(document_id,source_id,canonical_url,url_hash,title,captured_at) VALUES(?,?,?,?,?,?)"
    ).run('doc_another',a.source_id,planA.statements[0].bindings[2],
      planA.statements[0].bindings[3],'Double-count attempt',at),/UNIQUE/);
  }finally{db.close();}
});

test('failed insert rolls back a multi-row ingestion without leaving half a batch',async()=>{
  const db=database();
  try{
    const row=seed(db);
    const plan=await planOfflineRssDocumentIngestion(await normalized(),row,{now});
    const second=plan.statements[1];
    const invalid={...plan,statements:[
      plan.statements[0],
      {sql:second.sql,bindings:[second.bindings[0],'source_missing',
        ...second.bindings.slice(2)]},
    ]};
    assert.throws(()=>applyFixtureBatch(db,invalid),/FOREIGN KEY/);
    assert.equal(count(db,'chmi_documents'),0);
    assert.deepEqual(applyFixtureBatch(db,plan),{inserted:2,alreadyPresent:0});
  }finally{db.close();}
});

test('missing source fails local foreign-key constraint rather than creating orphan documents',async()=>{
  const db=database();
  try{
    const plan=await planOfflineRssDocumentIngestion(await normalized(),source,{now});
    assert.throws(()=>applyFixtureBatch(db,plan),/FOREIGN KEY/);
    assert.equal(count(db,'chmi_documents'),0);
  }finally{db.close();}
});

test('forged verified claims, article content and off-source metadata cannot enter the staging plan',async()=>{
  const rss=await normalized();
  const invalidRecords=[
    {status:'verified'},
    {publicationEligible:true},
    {manualReviewRequired:false},
    {summary:'Invented demand signal'},
    {body:'The full article is not licensed for copying'},
    {evidenceId:'ev_fake'},
    {title:'<script>bad</script>'},
    {canonicalUrl:'https://other.example.org/news/orders'},
    {canonicalUrl:'https://statistics.example.org/news/orders?token=secret'},
    {urlHash:'0'.repeat(64)},
    {publishedAt:'2027-01-01T00:00:00Z'},
    {publishedAt:'2026-10-09T12:00:01Z'},
    {publishedAt:'2026-02-30T10:00:00Z'},
    {capturedAt:'2027-01-01T00:00:00Z'},
  ];
  for(const wrong of invalidRecords){
    const forged={...rss,records:[{...rss.records[0],...wrong}]};
    await assert.rejects(()=>planOfflineRssDocumentIngestion(forged,source,{now}),TypeError,
      JSON.stringify(wrong));
  }
});

test('approved/active, unrelated or malformed sources cannot be passed as local fixture source',async()=>{
  const rss=await normalized();
  for(const changed of [
    {enabled:1},{review_status:'approved'}, {review_status:'revoked'},
    {max_pages_per_day:1},{hostname:'other.example.org'},
    {source_id:'source_different'},{seed_url:'https://statistics.example.org/wrong.xml'},
    {organization:'Misleading publisher'},{allowed_methods_json:'["public_api"]'},
    {allowed_methods_json:'bad'},{allowed_methods_json:'[]'},
    {hostname:'localhost.internal'},{hostname:'127.0.0.1'},
  ]){
    await assert.rejects(()=>planOfflineRssDocumentIngestion(rss,{
      ...source,...changed,
    },{now}),TypeError,JSON.stringify(changed));
  }
});

test('forged online, analytical, oversized and duplicate fixture batches are refused',async()=>{
  const rss=await normalized();
  const bad=[
    {mode:'remote_collected'},
    {totalItems:1},
    {networkRequests:1},
    {cloudflareWrites:1},
    {collectionEnabled:true},
    {analysisEnabled:true},
    {totalItems:21},
    {records:null},
    {records:[...rss.records,rss.records[0]]},
    {records:Array.from({length:21},()=>rss.records[0])},
  ];
  for(const changed of bad){
    await assert.rejects(()=>planOfflineRssDocumentIngestion({
      ...rss,...changed,
    },source,{now}),TypeError);
  }
  await assert.rejects(()=>planOfflineRssDocumentIngestion(rss,source,{now:'today'}),TypeError);
  assert.equal(OFFLINE_DOCUMENT_LIMITS.maxDocumentsPerBatch,20);
  assert.equal(OFFLINE_DOCUMENT_LIMITS.status,'fixture_unverified');
});

test('import is parameterized: a quoted headline cannot execute SQL against D1 tables',async()=>{
  const db=database();
  try{
    const row=seed(db),rss=await normalized();
    const attemptedTitle="ABC'); DROP TABLE chmi_documents; --";
    const plan=await planOfflineRssDocumentIngestion({
      ...rss,records:[{...rss.records[0],title:attemptedTitle}],
    },row,{now});
    assert.equal(applyFixtureBatch(db,plan).inserted,1);
    assert.equal(count(db,'chmi_documents'),1);
    assert.equal(db.prepare('SELECT title FROM chmi_documents').get().title,attemptedTitle);
    assert.equal(count(db,'chmi_sources'),1);
  }finally{db.close();}
});

test('simulated concurrent import calls remain duplicate-free on serialized SQLite adapter',async()=>{
  const db=database();
  try{
    const row=seed(db),rss=await normalized();
    const [left,right]=await Promise.all([
      planOfflineRssDocumentIngestion(rss,row,{now}),
      planOfflineRssDocumentIngestion(rss,row,{now}),
    ]);
    const outcome=await Promise.all([
      Promise.resolve().then(()=>applyFixtureBatch(db,left)),
      Promise.resolve().then(()=>applyFixtureBatch(db,right)),
    ]);
    assert.equal(outcome[0].inserted+outcome[1].inserted,2);
    assert.equal(count(db,'chmi_documents'),2);
    assert.equal(count(db,'chmi_evidence'),0);
    assert.equal(count(db,'chmi_audit'),0);
  }finally{db.close();}
});

test('source-only module is not wired to a running Worker or a live D1 binding',()=>{
  const mod=readFileSync(new URL('../shared/offlineDocumentIngestion.js',import.meta.url),'utf8');
  const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
  const api=readFileSync(new URL('../chph2-mi-api/src/index.js',import.meta.url),'utf8');
  for(const value of [mod]){
    assert.doesNotMatch(value,/\bfetch\s*\(/);
    assert.doesNotMatch(value,/\bMI_DB\b|\bdb\.batch\(|\bdb\.prepare\(/);
    assert.doesNotMatch(value,/\b(queue|scheduled)\s*\(/);
  }
  assert.doesNotMatch(collector,/offlineDocumentIngestion/);
  assert.doesNotMatch(api,/offlineDocumentIngestion/);
  assert.ok(collector.includes('status: 404'));
});
