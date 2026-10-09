import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {webcrypto} from 'node:crypto';
import {currentOperatorPrincipal} from '../shared/authorization.js';
import {prepareSourceReviewDraft,stageSourceReviewDraft,
  previewSourceCollection} from '../shared/sourceApproval.js';
import {decideSourceReview,previewSourceFetchPlan} from '../shared/sourceReviewDecisions.js';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const base=readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const reviews=readFileSync(new URL('../db/migrations/0002_phase2_source_reviews.sql',import.meta.url),'utf8');
const source={
  id:'source_test_offline',organization:'Offline Testing Research Office',
  hostname:'statistics.example.org',sourceClass:'official_statistics',
  allowedMethods:['rss'],seedUrl:'https://statistics.example.org/feed.xml',
};
const now='2026-10-09T12:15:00Z';
const at='2026-10-09T12:00:00Z';
const operator=currentOperatorPrincipal();
const opts={principal:operator,now};
const sampleApproval=()=>({
  sourceId:source.id,action:'approved',
  reason:'Operator manually reviewed the source policy and permissions.',
  attested:true,reviewedAt:at,expiresAt:'2026-10-29T12:00:00Z',
  termsReferenceUrl:'https://statistics.example.org/terms',
  robotsReferenceUrl:'https://statistics.example.org/robots.txt',
  rightsReferenceUrl:'https://statistics.example.org/open-data',
  termsReviewedAt:at,robotsReviewedAt:at,rightsReviewedAt:at,
  rightsBasis:'open_data_license',
  maxPagesPerDay:3,minIntervalSeconds:3600,maxResponseBytes:65536,
});
function database(){
 const con=new DatabaseSync(':memory:');
 con.exec(base);con.exec(reviews);
 const statement=(query,args=[])=>({
   query,args,bind(...values){return statement(query,values);},
   async first(){return con.prepare(query).get(...args)??null;},
   async all(){return {results:con.prepare(query).all(...args)};},
   async run(){return {meta:{changes:con.prepare(query).run(...args).changes}};},
 });
 const db={
   prepare:q=>statement(q),
   async batch(stmts){
     con.exec('BEGIN');
     try{
       const res=stmts.map(s=>({meta:{changes:con.prepare(s.query).run(...s.args).changes}}));
       con.exec('COMMIT');return res;
     }catch(e){con.exec('ROLLBACK');throw e;}
   },
 };
 return {con,db};
}
const counts=con=>({
  sources:con.prepare('SELECT COUNT(*) AS n FROM chmi_sources').get().n,
  policies:con.prepare('SELECT COUNT(*) AS n FROM chmi_source_review_policies').get().n,
  events:con.prepare('SELECT COUNT(*) AS n FROM chmi_source_review_events').get().n,
});
const rows=con=>[
 con.prepare('SELECT * FROM chmi_sources WHERE source_id=?').get(source.id),
 con.prepare('SELECT * FROM chmi_source_review_policies WHERE source_id=?').get(source.id),
];
async function draft(db){
 await stageSourceReviewDraft(db,prepareSourceReviewDraft(source,{
   endpointUrl:source.seedUrl,method:'rss',
 }));
}
test('manual rejection logs reason; source stays disabled and cannot be previewed as approved',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  const out=await decideSourceReview(db,{
    sourceId:source.id,action:'rejected',reviewedAt:at,
    reason:'Access terms do not permit automated requests from this service.',
  },opts);
  assert.equal(out.reviewStatus,'rejected');
  assert.equal(out.collectionEnabled,false);
  const [src,policy]=rows(con);
  assert.equal(src.enabled,0);
  assert.equal(src.max_pages_per_day,0);
  assert.equal(policy.review_status,'rejected');
  assert.equal(policy.max_pages_per_day,0);
  assert.deepEqual(counts(con),{sources:1,policies:1,events:2});
  assert.deepEqual(con.prepare('SELECT action FROM chmi_source_review_events ORDER BY rowid').all().map(x=>x.action),['drafted','rejected']);
  const preview=previewSourceFetchPlan(src,policy,{now,requestedRequests:1});
  assert.equal(preview.hypotheticalRequestsAfterSeparateActivation,0);
  assert.equal(preview.networkRequestsNow,0);
  assert.equal(preview.collectionEnabled,false);
 }finally{con.close();}
});

test('operator may record a full manual approval but no source becomes active',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  const res=await decideSourceReview(db,sampleApproval(),opts);
  assert.deepEqual({status:res.reviewStatus,enabled:res.collectionEnabled,requests:res.networkRequests},
   {status:'approved',enabled:false,requests:0});
  const [src,policy]=rows(con);
  assert.equal(src.review_status,'approved');
  assert.equal(src.enabled,0);
  assert.equal(src.max_pages_per_day,0);
  assert.equal(policy.review_status,'approved');
  assert.equal(policy.max_pages_per_day,3);
  assert.equal(policy.reviewed_by,'phase2-operator');
  assert.equal(policy.rights_basis,'open_data_license');
  assert.equal(counts(con).events,2);
  assert.equal(previewSourceCollection(src,policy,{url:source.seedUrl,method:'rss',now}).readyForManualReview,false);
  const preview=previewSourceFetchPlan(src,policy,{now,requestedRequests:2});
  assert.equal(preview.hypotheticalRequestsAfterSeparateActivation,2);
  assert.equal(preview.exactEndpoint,source.seedUrl);
  assert.equal(preview.method,'rss');
  assert.equal(preview.maxResponseBytes,65536);
  assert.ok(preview.blockers.includes('collector_not_activated'));
  assert.equal(preview.executable,false);
  assert.equal(preview.networkRequestsNow,0);
  assert.equal(preview.collectionEnabled,false);
 }finally{con.close();}
});

test('revoking a reviewed source removes its theoretical collection readiness',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  await decideSourceReview(db,sampleApproval(),opts);
  const revoke=await decideSourceReview(db,{
    sourceId:source.id,action:'revoked',reviewedAt:at,
    reason:'Operator withdrew source rights after a fresh permission review.',
  },opts);
  assert.equal(revoke.reviewStatus,'revoked');
  const [src,policy]=rows(con);
  assert.equal(src.enabled,0);
  assert.equal(src.review_status,'revoked');
  assert.equal(policy.review_status,'revoked');
  assert.equal(policy.max_pages_per_day,0);
  assert.equal(counts(con).events,3);
  const preview=previewSourceFetchPlan(src,policy,{now});
  assert.equal(preview.hypotheticalRequestsAfterSeparateActivation,0);
  assert.ok(preview.blockers.includes('manual_review_not_approved'));
 }finally{con.close();}
});

test('nonoperators, untrusted identities and missing principal cannot record approvals',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  for(const bad of [
    undefined,{id:operator.id,role:'viewer',trusted:true},
    {id:'browser-user',role:'operator',trusted:true},
    {id:operator.id,role:'operator',trusted:false},
  ]){
    await assert.rejects(()=>decideSourceReview(db,sampleApproval(),{
      principal:bad,now,
    }),TypeError);
  }
  assert.equal(counts(con).events,1);
  assert.equal(rows(con)[1].review_status,'pending');
 }finally{con.close();}
});

test('missing attestations, document links and incorrect rights are rejected before writing',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  const sample=sampleApproval();
  const negatives=[
    {attested:false},{termsReferenceUrl:null},{robotsReferenceUrl:'http://statistics.example.org/robots.txt'},
    {rightsReferenceUrl:'https://localhost/policy'},
    {rightsReferenceUrl:'https://statistics.example.org/policy?api_key=abc'},
    {rightsReferenceUrl:'https://u:p@statistics.example.org/policy'},
    {rightsBasis:'publicly_visible'},
    {termsReviewedAt:'2026-01-01T00:00:00Z'},
    {rightsReviewedAt:'2026-12-01T00:00:00Z'},
    {expiresAt:'2026-11-29T12:00:00Z'},
    {expiresAt:at},{maxPagesPerDay:50},{maxPagesPerDay:0},
    {minIntervalSeconds:10},{maxResponseBytes:999999},
    {action:'approved',sourceId:'not-a-source'},
    {reviewedAt:'2026-02-30T10:00:00Z'},
    {secretFromBrowser:true},
  ];
  for(const fields of negatives){
    await assert.rejects(()=>decideSourceReview(db,{...sample,...fields},opts),TypeError,
      JSON.stringify(fields));
  }
  assert.equal(rows(con)[1].review_status,'pending');
  assert.equal(counts(con).events,1);
 }finally{con.close();}
});

test('simultaneous approvals use conditional updates and cannot duplicate approval audit',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  const [a,b]=await Promise.allSettled([
    decideSourceReview(db,sampleApproval(),opts),
    decideSourceReview(db,sampleApproval(),opts),
  ]);
  assert.deepEqual([a.status,b.status].sort(),['fulfilled','rejected']);
  assert.equal(counts(con).events,2);
  assert.equal(rows(con)[1].review_status,'approved');
  assert.equal(rows(con)[0].enabled,0);
  assert.equal(con.prepare("SELECT COUNT(*) AS n FROM chmi_source_review_events WHERE action='approved'").get().n,1);
 }finally{con.close();}
});

test('repeated or wrong-stage decisions do not create new review events',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  await decideSourceReview(db,{
    sourceId:source.id,action:'rejected',reviewedAt:at,
    reason:'Publisher has not confirmed permissions for the collection pilot.',
  },opts);
  await assert.rejects(()=>decideSourceReview(db,sampleApproval(),opts),TypeError);
  await assert.rejects(()=>decideSourceReview(db,{
    sourceId:source.id,action:'revoked',reviewedAt:at,
    reason:'Cannot revoke an approval that was never granted to this source.',
  },opts),TypeError);
  assert.equal(counts(con).events,2);
  assert.equal(rows(con)[0].enabled,0);
 }finally{con.close();}
});

test('review previews fail closed on missing, expired or altered trusted policy details',async()=>{
 const {con,db}=database();
 try{
  await draft(db);
  await decideSourceReview(db,sampleApproval(),opts);
  const [src,policy]=rows(con);
  const cases=[
    [src,{...policy,endpoint_url:'https://statistics.example.org/changed'},now],
    [src,{...policy,rights_reviewed_at:null},now],
    [src,{...policy,review_status:'pending'},now],
    [{...src,seed_url:'https://statistics.example.org/unreviewed'},policy,now],
    [src,{...policy,max_pages_per_day:100},now],
    [{...src,enabled:1},policy,now],
    [src,policy,'2026-11-02T12:00:00Z'],
    [null,null,now],
  ];
  for(const [s,p,clock] of cases){
    const preview=previewSourceFetchPlan(s,p,{now:clock});
    assert.equal(preview.networkRequestsNow,0);
    assert.equal(preview.hypotheticalRequestsAfterSeparateActivation,0);
    assert.equal(preview.executable,false);
    assert.ok(preview.blockers.length>1);
  }
  const invalid=previewSourceFetchPlan(src,policy,{now,requestedRequests:10});
  assert.equal(invalid.hypotheticalRequestsAfterSeparateActivation,0);
 }finally{con.close();}
});

test('review module has no network or scheduled entrypoint; collector still returns 404',async()=>{
 const code=readFileSync(new URL('../shared/sourceReviewDecisions.js',import.meta.url),'utf8');
 const worker=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const api=readFileSync(new URL('../chph2-mi-api/src/index.js',import.meta.url),'utf8');
 assert.doesNotMatch(code,/\bfetch\s*\(/);
 assert.doesNotMatch(code,/\b(queue|scheduled)\s*\(/);
 assert.doesNotMatch(worker,/\b(queue|scheduled)\s*\(/);
 assert.doesNotMatch(api,/sourceReviewDecisions/);
 assert.ok(worker.includes("status: 404"));
});
