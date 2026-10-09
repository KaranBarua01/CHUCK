import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {planOfflinePilotReservation,assessRealSourceCandidate,PILOT_QUOTA_CAPS}
  from '../shared/offlinePilotQuota.js';

const migration1=readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql',import.meta.url),'utf8');
const migration2=readFileSync(new URL('../db/migrations/0002_phase2_source_reviews.sql',import.meta.url),'utf8');
const migration3=readFileSync(new URL('../db/migrations/0003_phase2_pilot_quota.sql',import.meta.url),'utf8');
const realCandidate=JSON.parse(readFileSync(
  new URL('../config/first-real-source-candidate.v1.json',import.meta.url),'utf8'));
const now='2026-10-09T12:00:00Z';
const at='2026-10-09T10:00:00Z';
const sourceA='source_test_alpha',sourceB='source_test_beta';
function database(){
 const db=new DatabaseSync(':memory:');
 db.exec(migration1);db.exec(migration2);db.exec(migration3);
 return db;
}
function count(db,name){return db.prepare('SELECT COUNT(*) AS n FROM '+name).get().n;}
function addLocalSource(db,id,{enabled=1,sourceStatus='approved',policyStatus='approved',
 sourceLimit=2,policyLimit=2,policyMethod='rss',expiry='2026-11-01T00:00:00Z',
 rights=true,spacing=3600,redirectLimit=0,bodyLimit=65536}={}){
 const host=id===sourceA?'alpha.example.org':'beta.example.org';
 const url='https://'+host+'/feed.xml';
 db.prepare('INSERT INTO chmi_sources '+
  '(source_id,organization,hostname,source_class,allowed_methods_json,seed_url,'+
  'enabled,review_status,approved_by,reviewed_at,crawl_min_interval_s,max_pages_per_day) '+
  'VALUES (?,?,?,?,?,?,?,?,?,?,?,?)'
 ).run(id,'Fictional Example Pilot',host,'official_statistics','["rss"]',url,
  enabled,sourceStatus,'local-test-only-actor',at,spacing,sourceLimit);
 db.prepare('INSERT INTO chmi_source_review_policies '+
  '(source_id,review_status,endpoint_url,method,terms_reference_url,'+
  'robots_reference_url,rights_reference_url,terms_reviewed_at,robots_reviewed_at,'+
  'rights_reviewed_at,rights_basis,reviewed_by,reviewed_at,review_expires_at,'+
  'max_pages_per_day,min_interval_seconds,max_response_bytes,redirect_limit) '+
  'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
 ).run(id,policyStatus,url,policyMethod,
  'https://'+host+'/terms','https://'+host+'/robots.txt',
  rights?'https://'+host+'/license':null,
  at,at,at,rights?'open_data_license':null,'local-test-only-actor',
  at,expiry,policyLimit,spacing,bodyLimit,redirectLimit);
}
function plan(id=sourceA,atUtc=now,serial='0'){
 return planOfflinePilotReservation({
   sourceId:id,reservationId:'pilot_'+String(serial).padStart(16,'0'),atUtc,
 });
}
/** Local SQLite equivalent of D1's transactional batch; never remote D1. */
function apply(db,planData){
 db.exec('BEGIN IMMEDIATE');
 try{
  let last;
  for(const {sql,bindings} of planData.statements)
   last=db.prepare(sql).run(...bindings);
  db.exec('COMMIT');
  return last;
 }catch(e){
  db.exec('ROLLBACK');
  throw e;
 }
}
function values(db){
 return {
  global:db.prepare("SELECT COALESCE(SUM(attempts),0) AS n FROM chmi_pilot_request_global").get().n,
  source:db.prepare("SELECT COALESCE(SUM(attempts),0) AS n FROM chmi_pilot_request_source").get().n,
  reservations:count(db,'chmi_pilot_request_reservations'),
  clocks:count(db,'chmi_pilot_source_clock'),
 };
}

test('additive migration is repeatable, preserves Phase 1 sentinel and approves nobody',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE phase1_sentinel(x TEXT); INSERT INTO phase1_sentinel VALUES('untouched')");
  db.exec(migration1);db.exec(migration2);db.exec(migration3);db.exec(migration3);
  const names=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'chmi_%'").all();
  assert.equal(names.length,14);
  assert.equal(db.prepare('SELECT x FROM phase1_sentinel').get().x,'untouched');
  for(const name of ['chmi_pilot_request_global','chmi_pilot_request_source',
   'chmi_pilot_request_reservations','chmi_pilot_source_clock']){
   assert.equal(count(db,name),0,name);
  }
  assert.equal(count(db,'chmi_sources'),0);
  assert.equal(count(db,'chmi_documents'),0);
 }finally{db.close();}
});

test('real Federal Reserve pilot candidate remains pending and explicitly unapproved',()=>{
 assert.equal(realCandidate.candidateId,'source_fed_board_press');
 assert.equal(realCandidate.endpointUrl,'https://www.federalreserve.gov/feeds/press_all.xml');
 assert.equal(realCandidate.robotsReviewStatus,'not_verified');
 assert.equal(realCandidate.feedResponseReviewStatus,'not_validated');
 assert.equal(realCandidate.trialApprovalStatus,'pending');
 assert.equal(realCandidate.sourceRegistryEnabled,false);
 assert.equal(realCandidate.collectionEnabled,false);
 assert.equal(realCandidate.claimedPublisherApproval,false);
 const status=assessRealSourceCandidate(realCandidate);
 assert.equal(status.canCollectNow,false);
 assert.equal(status.canActivateWorker,false);
 assert.equal(status.networkRequests,0);
 assert.ok(status.blockers.includes('robots_policy_not_verified'));
 assert.ok(status.blockers.includes('publisher_automated_access_not_approved'));
 assert.ok(status.blockers.includes('safe_egress_not_implemented'));
 assert.ok(status.blockers.includes('explicit_live_pilot_authorization_required'));
 assert.ok(Object.isFrozen(status.blockers));
});

test('quota planner returns six bound SQL statements and performs no D1 or external requests',()=>{
 const db=database();
 try{
  const out=plan();
  assert.equal(out.mode,'offline_atomic_quota_plan');
  assert.equal(out.statements.length,6);
  assert.equal(out.utcDay,'2026-10-09');
  assert.equal(out.maxRequestsGlobally,3);
  assert.equal(out.maxRequestsPerSource,2);
  assert.equal(out.networkRequests,0);
  assert.equal(out.realDatabaseWrites,0);
  assert.equal(out.liveReservationAuthorized,false);
  assert.equal(out.executableNetworkRequest,false);
  assert.ok(Object.isFrozen(out));
  assert.ok(Object.isFrozen(out.statements[0].bindings));
  assert.deepEqual(values(db),{global:0,source:0,reservations:0,clocks:0});
  assert.equal(PILOT_QUOTA_CAPS.minWaitSeconds,3600);
  assert.equal(PILOT_QUOTA_CAPS.maxBytes,65536);
  assert.equal(PILOT_QUOTA_CAPS.redirects,0);
  assert.equal(PILOT_QUOTA_CAPS.retries,0);
 }finally{db.close();}
});

test('one synthetic approved test-source consumes exactly one global, source and clock slot',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  apply(db,plan());
  assert.deepEqual(values(db),{global:1,source:1,reservations:1,clocks:1});
  const row=db.prepare('SELECT * FROM chmi_pilot_request_reservations').get();
  assert.equal(row.state,'reserved');
  assert.equal(row.global_guard,1);
  assert.equal(row.source_guard,1);
  assert.equal(row.clock_guard,1);
  assert.equal(row.source_id,sourceA);
  assert.equal(db.prepare('SELECT last_attempt_at FROM chmi_pilot_source_clock').get().last_attempt_at,now);
  assert.equal(count(db,'chmi_documents'),0);
  assert.equal(count(db,'chmi_evidence'),0);
  assert.equal(count(db,'chmi_jobs'),0);
 }finally{db.close();}
});

test('same-second or early repeat is denied atomically; exactly one-hour interval passes',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  apply(db,plan(sourceA,'2026-10-09T12:00:00Z','1'));
  for(const t of ['2026-10-09T12:00:00Z','2026-10-09T12:30:00Z','2026-10-09T12:59:59Z']){
   assert.throws(()=>apply(db,plan(sourceA,t,'2')),/CHECK constraint failed/);
   assert.deepEqual(values(db),{global:1,source:1,reservations:1,clocks:1});
  }
  apply(db,plan(sourceA,'2026-10-09T13:00:00Z','3'));
  assert.deepEqual(values(db),{global:2,source:2,reservations:2,clocks:1});
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-09T14:00:00Z','4')),/CHECK constraint failed/);
  assert.deepEqual(values(db),{global:2,source:2,reservations:2,clocks:1});
 }finally{db.close();}
});

test('cross-midnight UTC source clock cannot be bypassed by daily counter reset',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  apply(db,plan(sourceA,'2026-10-09T23:50:00Z','1'));
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-10T00:05:00Z','2')),/CHECK constraint failed/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chmi_pilot_request_global WHERE day_utc='2026-10-10'").get().n,0);
  assert.equal(count(db,'chmi_pilot_request_reservations'),1);
  apply(db,plan(sourceA,'2026-10-10T00:50:00Z','3'));
  assert.deepEqual(values(db),{global:2,source:2,reservations:2,clocks:1});
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chmi_pilot_request_global").get().n,2);
 }finally{db.close();}
});

test('two sources share one global three-per-day budget; fourth reservation rolls back',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);addLocalSource(db,sourceB);
  apply(db,plan(sourceA,'2026-10-09T12:00:00Z','1'));
  apply(db,plan(sourceB,'2026-10-09T12:10:00Z','2'));
  apply(db,plan(sourceA,'2026-10-09T13:00:00Z','3'));
  assert.deepEqual(values(db),{global:3,source:3,reservations:3,clocks:2});
  assert.throws(()=>apply(db,plan(sourceB,'2026-10-09T13:10:00Z','4')),/CHECK constraint failed/);
  assert.deepEqual(values(db),{global:3,source:3,reservations:3,clocks:2});
 }finally{db.close();}
});

test('unique reservation token prevents replay without consuming a second quota slot',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  apply(db,plan(sourceA,'2026-10-09T12:00:00Z','1'));
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-09T13:00:00Z','1')),/UNIQUE constraint failed/);
  assert.deepEqual(values(db),{global:1,source:1,reservations:1,clocks:1});
  apply(db,plan(sourceA,'2026-10-09T13:00:00Z','2'));
  assert.deepEqual(values(db),{global:2,source:2,reservations:2,clocks:1});
 }finally{db.close();}
});

test('pending, rejected, disabled, expired and missing rights block before reservation commits',()=>{
 const changes=[
  {enabled:0},{sourceStatus:'pending',policyStatus:'pending',sourceLimit:0,policyLimit:0},
  {sourceStatus:'rejected',policyStatus:'rejected',sourceLimit:0,policyLimit:0},
  {expiry:'2026-10-09T11:59:59Z'},
  {policyMethod:'public_api'},
  {sourceLimit:0},{policyLimit:0,policyStatus:'pending'},
  {rights:false,policyStatus:'pending'},
  {bodyLimit:262144},
 ];
 for(const changed of changes){
  const db=database();
  try{
   addLocalSource(db,sourceA,changed);
   assert.throws(()=>apply(db,plan()),/CHECK constraint failed/,JSON.stringify(changed));
   assert.deepEqual(values(db),{global:0,source:0,reservations:0,clocks:0});
  }finally{db.close();}
 }
});

test('source review table independently rejects one allowed redirect in test fixtures',()=>{
 const db=database();
 try{
  assert.throws(()=>addLocalSource(db,sourceA,{redirectLimit:1}),/CHECK constraint failed/);
  assert.equal(count(db,'chmi_pilot_request_reservations'),0);
 }finally{db.close();}
});

test('source policy table refuses sub-hour spacing without touching a quota row',()=>{
 const db=database();
 try{
  assert.throws(()=>addLocalSource(db,sourceA,{spacing:1800}),/CHECK constraint failed/);
  assert.equal(count(db,'chmi_pilot_request_reservations'),0);
 }finally{db.close();}
});

test('tightened source-specific quota and spacing policies override the pilot maximum',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA,{sourceLimit:1,policyLimit:1,spacing:7200});
  apply(db,plan(sourceA,'2026-10-09T12:00:00Z','1'));
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-09T13:00:00Z','2')),/CHECK constraint failed/);
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-09T14:00:00Z','3')),/CHECK constraint failed/);
  assert.deepEqual(values(db),{global:1,source:1,reservations:1,clocks:1});
 }finally{db.close();}
});

test('invalid day, identifier, SQL-injection value or impossible UTC time is refused',()=>{
 for(const changes of [
  {sourceId:'source_bad; DROP TABLE chmi_sources'},
  {sourceId:'source_x'},
  {reservationId:'user_defined'},
  {reservationId:"pilot_aaaaaaaaaaaaaaaa'"},
  {atUtc:'2026-02-30T00:00:00Z'},
  {atUtc:'2026-10-09T24:00:00Z'},
  {atUtc:'2026-10-09T12:00:00+05:30'},
  {atUtc:'yesterday'},
 ]){
  assert.throws(()=>planOfflinePilotReservation({
    sourceId:sourceA,reservationId:'pilot_aaaaaaaaaaaaaaaa',atUtc:now,...changes,
  }),TypeError,JSON.stringify(changes));
 }
});

test('failed or duplicate source reservation leaves no partial source or global count',()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  const first=plan();
  apply(db,first);
  assert.throws(()=>apply(db,plan(sourceA,'2026-10-09T12:00:01Z','2')),/CHECK constraint failed/);
  assert.equal(db.prepare('SELECT attempts FROM chmi_pilot_request_global').get().attempts,1);
  assert.equal(db.prepare('SELECT attempts FROM chmi_pilot_request_source').get().attempts,1);
  assert.equal(db.prepare('SELECT state FROM chmi_pilot_request_reservations').get().state,'reserved');
 }finally{db.close();}
});

test('several concurrent fixture attempts serialize to one valid reservation',async()=>{
 const db=database();
 try{
  addLocalSource(db,sourceA);
  const attempts=Array.from({length:7},(_,i)=>Promise.resolve().then(()=>
    apply(db,plan(sourceA,now,String(i+1)))));
  const results=await Promise.allSettled(attempts);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(results.filter(x=>x.status==='rejected').length,6);
  assert.deepEqual(values(db),{global:1,source:1,reservations:1,clocks:1});
 }finally{db.close();}
});

test('real source is never seeded, and source-only planner is not a Worker or network handler',()=>{
 const db=database();
 try{
  assert.equal(count(db,'chmi_sources'),0);
  assert.throws(()=>apply(db,plan('source_fed_board_press',now,'777')),
    /FOREIGN KEY constraint failed/);
  assert.deepEqual(values(db),{global:0,source:0,reservations:0,clocks:0});
 }finally{db.close();}
 const module=readFileSync(new URL('../shared/offlinePilotQuota.js',import.meta.url),'utf8');
 const collector=readFileSync(new URL('../chph2-mi-collector/src/index.js',import.meta.url),'utf8');
 const collectorConfig=JSON.parse(readFileSync(new URL('../chph2-mi-collector/wrangler.jsonc',import.meta.url),'utf8'));
 assert.doesNotMatch(module,/\bfetch\s*\(/);
 assert.doesNotMatch(module,/\b(env\.MI_DB|db\.batch|db\.prepare)\(/);
 assert.doesNotMatch(module,/\b(schedule|queue)\s*\(/);
 assert.equal(collector.includes('status: 404'),true);
 assert.equal(collectorConfig.vars.PHASE2_CRAWLER_ENABLED,'false');
 assert.equal(collectorConfig.workers_dev,false);
 assert.doesNotMatch(collector,/offlinePilotQuota/);
});
