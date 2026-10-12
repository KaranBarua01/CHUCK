import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {planOfflinePilotReservation} from '../shared/offlinePilotQuota.js';

// Two independent connections to one isolated, temporary file on the
// GitHub test runner. This is NOT Cloudflare remote D1 concurrency.
const schemas=['0001_phase2_foundation.sql','0002_phase2_source_reviews.sql','0003_phase2_pilot_quota.sql']
  .map(name=>readFileSync(new URL('../db/migrations/'+name,import.meta.url),'utf8'));
const alpha='source_test_multiconn_a';
const beta='source_test_multiconn_b';
const at='2026-10-09T10:00:00Z';
function opened(t){
 const dir=mkdtempSync(join(tmpdir(),'chmi-pilot-race-'));
 const path=join(dir,'local-quota.sqlite3');
 const left=new DatabaseSync(path,{timeout:0});
 left.exec('PRAGMA foreign_keys=ON');
 for(const sql of schemas)left.exec(sql);
 const right=new DatabaseSync(path,{timeout:0});
 right.exec('PRAGMA foreign_keys=ON');
 t.after(()=>{
   right.close();left.close();
   rmSync(dir,{recursive:true,force:true});
 });
 return {left,right,path};
}
function add(db,id){
 const host=id===alpha?'alpha.example.org':'beta.example.org';
 const url='https://'+host+'/feed.xml';
 db.prepare("INSERT INTO chmi_sources "+
  "(source_id,organization,hostname,source_class,allowed_methods_json,seed_url,"+
  "enabled,review_status,approved_by,reviewed_at,crawl_min_interval_s,max_pages_per_day) "+
  "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
 .run(id,'Offline Fictional Test Source',host,'official_statistics',
  '["rss"]',url,1,'approved','local-test-actor',at,3600,2);
 db.prepare("INSERT INTO chmi_source_review_policies "+
  "(source_id,review_status,endpoint_url,method,terms_reference_url,"+
  "robots_reference_url,rights_reference_url,terms_reviewed_at,robots_reviewed_at,"+
  "rights_reviewed_at,rights_basis,reviewed_by,reviewed_at,review_expires_at,"+
  "max_pages_per_day,min_interval_seconds,max_response_bytes,redirect_limit) "+
  "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
 .run(id,'approved',url,'rss','https://'+host+'/terms',
  'https://'+host+'/robots.txt','https://'+host+'/open-license',
  at,at,at,'open_data_license','local-test-actor',at,
  '2026-11-01T00:00:00Z',2,3600,65536,0);
}
function quota(db){
 const one=sql=>db.prepare(sql).get().n;
 return {
  global:one('SELECT COALESCE(SUM(attempts),0) n FROM chmi_pilot_request_global'),
  source:one('SELECT COALESCE(SUM(attempts),0) n FROM chmi_pilot_request_source'),
  reservation:one('SELECT COUNT(*) n FROM chmi_pilot_request_reservations'),
  clock:one('SELECT COUNT(*) n FROM chmi_pilot_source_clock')
 };
}
const plan=(sourceId,time,token)=>planOfflinePilotReservation({
 sourceId,reservationId:'pilot_'+String(token).padStart(16,'0'),atUtc:time,
});
function withinTransaction(db,planned){
 for(const {sql,bindings} of planned.statements)db.prepare(sql).run(...bindings);
}
function reserve(db,planned){
 db.exec('BEGIN IMMEDIATE');
 try{withinTransaction(db,planned);db.exec('COMMIT');}
 catch(error){db.exec('ROLLBACK');throw error;}
}
const empty={global:0,source:0,reservation:0,clock:0};
const one={global:1,source:1,reservation:1,clock:1};

test('two separate file-backed SQLite connections cannot both hold a write reservation',t=>{
 const {left,right}=opened(t);
 add(left,alpha);
 const first=plan(alpha,'2026-10-09T12:00:00Z','1');
 left.exec('BEGIN IMMEDIATE');
 withinTransaction(left,first);
 assert.throws(()=>right.exec('BEGIN IMMEDIATE'),/database is locked|SQLITE_BUSY/i);
 left.exec('COMMIT');
 assert.throws(()=>reserve(right,plan(alpha,'2026-10-09T12:00:00Z','2')),
  /CHECK constraint failed/);
 assert.deepEqual(quota(left),one);
 assert.deepEqual(quota(right),one);
});

test('rolled back writer releases the lock without spending a quota slot',t=>{
 const {left,right}=opened(t);
 add(left,alpha);
 const first=plan(alpha,'2026-10-09T12:00:00Z','1');
 left.exec('BEGIN IMMEDIATE');
 // Partial mutation is never committed.
 left.prepare(first.statements[0].sql).run(...first.statements[0].bindings);
 left.exec('ROLLBACK');
 assert.deepEqual(quota(right),empty);
 reserve(right,plan(alpha,'2026-10-09T12:00:00Z','2'));
 assert.deepEqual(quota(left),one);
});

test('a revoked approval blocks the other connection and rolls back every budget increment',t=>{
 const {left,right}=opened(t);
 add(left,alpha);
 reserve(left,plan(alpha,'2026-10-09T12:00:00Z','1'));
 right.prepare("UPDATE chmi_sources SET review_status='revoked',enabled=0 WHERE source_id=?").run(alpha);
 right.prepare("UPDATE chmi_source_review_policies SET review_status='revoked' WHERE source_id=?").run(alpha);
 assert.throws(()=>reserve(left,plan(alpha,'2026-10-09T13:00:00Z','2')),
  /CHECK constraint failed/);
 assert.deepEqual(quota(left),one);
 assert.equal(left.prepare('SELECT enabled FROM chmi_sources WHERE source_id=?').get(alpha).enabled,0);
});

test('two fictional sources on separate connections share the same three-per-day global cap',t=>{
 const {left,right}=opened(t);
 add(left,alpha);add(left,beta);
 reserve(left,plan(alpha,'2026-10-09T12:00:00Z','1'));
 reserve(right,plan(beta,'2026-10-09T12:10:00Z','2'));
 reserve(left,plan(alpha,'2026-10-09T13:00:00Z','3'));
 assert.throws(()=>reserve(right,plan(beta,'2026-10-09T13:10:00Z','4')),
  /CHECK constraint failed/);
 assert.deepEqual(quota(left),{global:3,source:3,reservation:3,clock:2});
 assert.deepEqual(quota(right),quota(left));
});

test('cross-connection reservation token replay cannot steal quota',t=>{
 const {left,right}=opened(t);
 add(left,alpha);
 reserve(left,plan(alpha,'2026-10-09T12:00:00Z','1'));
 assert.throws(()=>reserve(right,plan(alpha,'2026-10-09T13:00:00Z','1')),
  /UNIQUE constraint failed/);
 assert.deepEqual(quota(right),one);
 reserve(right,plan(alpha,'2026-10-09T13:00:00Z','2'));
 assert.deepEqual(quota(left),{global:2,source:2,reservation:2,clock:1});
});

test('pending real Federal Reserve source is absent from the shared offline test file',t=>{
 const {left,right,path}=opened(t);
 assert.ok(path.endsWith('.sqlite3'));
 assert.equal(left.prepare('SELECT COUNT(*) n FROM chmi_sources').get().n,0);
 assert.throws(()=>reserve(right,plan('source_fed_board_press',
  '2026-10-09T12:00:00Z','55')),/FOREIGN KEY constraint failed/);
 assert.deepEqual(quota(left),empty);
 assert.deepEqual(quota(right),empty);
 const configs=JSON.parse(readFileSync(new URL('./fixtures/wrangler.pilot-local.jsonc',import.meta.url),'utf8'));
 assert.equal(configs.d1_databases[0].database_name,'chmi-pilot-fixture-local');
 assert.notEqual(configs.d1_databases[0].database_name,'chph2-mi-db');
});
