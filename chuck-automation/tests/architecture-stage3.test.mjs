import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {
 prepareAdminEventStatement,recordedAdminRequest
} from '../../shared/data-access/adminEventRepository.mjs';

function fixture(){
 const raw=new DatabaseSync(':memory:');
 raw.exec("PRAGMA foreign_keys=ON;");
 raw.exec("CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY,slack_member_id TEXT UNIQUE NOT NULL);");
 raw.exec("CREATE TABLE org_people(member_id TEXT PRIMARY KEY,active INTEGER NOT NULL);");
 raw.exec("CREATE TABLE mapping_audit_log(change_id TEXT PRIMARY KEY,entity_type TEXT,entity_key TEXT,action TEXT,field_name TEXT,old_value TEXT,new_value TEXT,changed_by_member_id TEXT,changed_at TEXT);");
 raw.exec("CREATE TABLE org_mutation(id TEXT PRIMARY KEY,value TEXT NOT NULL);");
 raw.exec("INSERT INTO user_registry VALUES(41,'U0AVDCE4CNB');");
 raw.exec("INSERT INTO org_people VALUES('U0AVDCE4CNB',1);");
 raw.exec("INSERT INTO org_mutation VALUES('account1','before');");
 raw.exec(readFileSync(new URL('../migrations/chuck-architecture-stage2-admin-event-001.sql',import.meta.url),'utf8'));
 const db={prepare(sql){return {bind(...params){return {sql,params,run(){return raw.prepare(sql).run(...params)},first(){return raw.prepare(sql).get(...params)}}}}}};
 return {raw,db};
}
function make(db,requestId='aabbccddaabbccddaabbccddaabbccdd'){
 return prepareAdminEventStatement(db,{
  requestId,actorMemberId:'U0AVDCE4CNB',entityType:'account',entityKey:'account1',
  action:'account.update',before:{state:'before'},after:{state:'after'},
  reason:'Approved controlled account correction',
  sourceSystem:'LYNX_ADMIN_CONTROL',context:{payloadHash:'h'.repeat(64)},
  recordedAt:'2026-11-20T00:30:00Z',requirePreviousChange:true
 });
}
test('Stage 3 common ledger atomically enforces CAS and request uniqueness',async()=>{
 const {raw,db}=fixture();
 try{
  raw.exec('BEGIN');
  raw.prepare('UPDATE org_mutation SET value=? WHERE id=?').run('after','account1');
  const statement=make(db);
  assert.match(statement.sql,/changes\(\)=1/);
  statement.run();
  raw.exec('COMMIT');
  assert.equal(raw.prepare("SELECT value FROM org_mutation WHERE id='account1'").get().value,'after');
  const prior=await recordedAdminRequest(db,'aabbccddaabbccddaabbccddaabbccdd');
  assert.equal(prior.payload_hash,'h'.repeat(64));
  assert.equal(prior.actor_member_id,'U0AVDCE4CNB');
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM admin_event_log_v1').get().n,1);
  assert.throws(()=>make(db).run(),/UNIQUE|constraint/i);
  assert.throws(()=>raw.exec("UPDATE admin_event_log_v1 SET reason='bad'"),/append-only/);
  assert.throws(()=>raw.exec('DELETE FROM admin_event_log_v1'),/append-only/);
  assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(),[]);
 }finally{raw.close();}
});
test('Stage 3 stale admin CAS cannot leave a false audit entry or mutate data',()=>{
 const {raw,db}=fixture();
 try{
  raw.exec('BEGIN');
  raw.prepare('UPDATE org_mutation SET value=? WHERE id=? AND value=?')
   .run('after','account1','stale-value');
  assert.throws(()=>make(db,'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb').run(),/CHECK|constraint/i);
  raw.exec('ROLLBACK');
  assert.equal(raw.prepare("SELECT value FROM org_mutation WHERE id='account1'").get().value,'before');
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM admin_event_log_v1').get().n,0);
 }finally{raw.close();}
});
test('Stage 3 fails closed for unregistered or inactive actor',()=>{
 const {raw,db}=fixture();
 try{
  raw.prepare("UPDATE org_people SET active=0 WHERE member_id='U0AVDCE4CNB'").run();
  raw.prepare("UPDATE org_mutation SET value='new' WHERE id='account1'").run();
  assert.throws(()=>make(db).run(),/CHECK|identity|constraint|registered active employee/i);
  raw.prepare("DELETE FROM user_registry WHERE user_id=41").run();
  raw.prepare("UPDATE org_mutation SET value='again' WHERE id='account1'").run();
  assert.throws(()=>make(db,'cccccccccccccccccccccccccccccccc').run(),/NOT NULL|identity|constraint|registered active employee/i);
 }finally{raw.close();}
});
