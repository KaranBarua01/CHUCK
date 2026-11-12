import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SAGI_SCHEMA_STATEMENTS,SAGI_SCHEMA_OBJECT_NAMES,SAGI_EXPECTED_TABLE_COLUMNS} from '../src/features/sagi/storage/schema.js';

function database(){
 const db=new DatabaseSync(':memory:');
 for(const ddl of SAGI_SCHEMA_STATEMENTS)db.exec(ddl);
 return db;
}
test('SAGI migration creates exactly three requested/additive tables plus named indexes',()=>{
 const db=database();
 const names=db.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'sagi_%' OR name LIKE 'idx_sagi_%'").all().map(x=>x.name);
 for(const expected of SAGI_SCHEMA_OBJECT_NAMES)assert(names.includes(expected),expected);
 for(const [table,columns] of Object.entries(SAGI_EXPECTED_TABLE_COLUMNS)){
  const rows=db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(x=>x.name);
  assert.deepEqual(rows,columns);
 }
 const other=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sagi_%'").get().n;
 assert.equal(other,0);
 db.close();
});
test('migration is idempotent and does not erase or duplicate existing calls',()=>{
 const db=database();
 const row=['SAGI_Bremer','call-A','Bremer','Rep A','2026-11-12T14:00:00Z','2026-11-12',8,'America/Chicago','outbound','No Answer'];
 db.prepare('INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,call_hour_local,call_timezone,direction,disposition) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...row);
 for(const sql of SAGI_SCHEMA_STATEMENTS)db.exec(sql);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM sagi_call_logs').get().n,1);
 assert.throws(()=>db.prepare('INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,client_account,sdr_name,started_at_utc,call_date_local,call_hour_local,call_timezone,direction,disposition) VALUES (?,?,?,?,?,?,?,?,?,?)').run(...row),/UNIQUE|constraint/i);
 db.close();
});
test('call timestamp/hour validity and direction are constrained',()=>{
 const db=database();
 const ins=db.prepare('INSERT INTO sagi_call_logs (workspace_label,sagi_call_id,started_at_utc,call_date_local,call_hour_local,call_timezone,direction) VALUES (?,?,?,?,?,?,?)');
 assert.throws(()=>ins.run('SAGI_Bremer','id1','2026-11-12T14:00:00Z','2026-11-12',24,'America/Chicago','outbound'),/constraint/i);
 assert.throws(()=>ins.run('SAGI_Bremer','id2','2026-11-12T14:00:00Z','2026-11-12',8,'America/Chicago','other'),/constraint/i);
 db.close();
});
test('schema stores no phone, recipient, transcript, recordings or credential fields',()=>{
 const s=JSON.stringify(SAGI_EXPECTED_TABLE_COLUMNS);
 for(const forbidden of ['api_key','password','phone','transcript','recording','prospect_email','contact_email','secret'])assert(!s.includes(forbidden));
});
test('hourly aggregate uniqueness and non-negative count are enforced',()=>{
 const db=database();
 const ins=db.prepare('INSERT INTO sagi_hourly_aggregates (workspace_label,sdr_name,call_date_local,call_hour_local,call_timezone,direction,disposition,calls_count) VALUES (?,?,?,?,?,?,?,?)');
 const args=['SAGI_Bremer','Rep A','2026-11-12',8,'America/Chicago','outbound','No Answer',2];
 ins.run(...args);
 assert.throws(()=>ins.run(...args),/constraint/i);
 assert.throws(()=>ins.run(...args.slice(0,7),-2),/constraint/i);
 db.close();
});
