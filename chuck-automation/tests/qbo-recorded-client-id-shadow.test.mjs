import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../migrations/'+name,import.meta.url),'utf8');
const base=read('qbo-canonical-identity-read-cutover-20261123.sql').match(/CREATE VIEW v_canonical_qbo_evidence AS[\s\S]*?;/)[0];
test('additive recorded identity preserves existing rows, QFR writes, source corrections and archives',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,account TEXT,email TEXT,approved TEXT,updated_at TEXT);CREATE TABLE qbo_admin_archives(record_id TEXT PRIMARY KEY);CREATE TABLE qbo_legacy_identity_evidence_v1(response_id TEXT,client_id INTEGER,sdr_user_id INTEGER);CREATE TABLE client_registry(client_id INTEGER PRIMARY KEY,account_key TEXT,operational_active INTEGER);CREATE TABLE client_verified_aliases(normalized_alias TEXT PRIMARY KEY,client_id INTEGER);CREATE TABLE user_registry(user_id INTEGER,employee_email TEXT,operational_active INTEGER,primary_role_code TEXT);CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY);CREATE TRIGGER existing_journey AFTER INSERT ON qbo_records WHEN NEW.record_type='Meeting' BEGIN INSERT INTO qbo_activity VALUES(NEW.id); END;");
  db.exec("CREATE VIEW v_identity_account_key_evidence AS WITH direct AS (SELECT lower(trim(account_key)) key,count(*) n,min(client_id) client_id FROM client_registry GROUP BY 1),aliases AS (SELECT a.normalized_alias key,count(*) n,min(a.client_id) client_id FROM client_verified_aliases a WHERE NOT EXISTS(SELECT 1 FROM direct d WHERE d.key=a.normalized_alias) GROUP BY 1) SELECT key normalized_key,CASE WHEN n=1 THEN client_id END client_id,CASE WHEN n=1 THEN 'VERIFIED_CURRENT_ACCOUNT_KEY' ELSE 'AMBIGUOUS_CURRENT_ACCOUNT_KEY' END source FROM direct UNION ALL SELECT key,CASE WHEN n=1 THEN client_id END,CASE WHEN n=1 THEN 'HUMAN_APPROVED_ALIAS' ELSE 'AMBIGUOUS_ALIAS' END FROM aliases;");
  db.exec(base);
  db.exec("INSERT INTO client_registry VALUES(2001,'Alpha',1),(2002,'Beta',1),(2003,'Inactive',0),(2004,'Collision',1),(2005,'collision',1);INSERT INTO client_verified_aliases VALUES('alpha alias',2001);INSERT INTO qbo_records VALUES('legacy','Meeting','Alpha','sdr@example.test','Yes','old');INSERT INTO user_registry VALUES(1001,'sdr@example.test',1,'SDR');");
  const columns='id,record_type,account,email,approved,updated_at';
  const before=db.prepare('SELECT '+columns+' FROM qbo_records').all();
  const evidence=db.prepare('SELECT * FROM v_canonical_qbo_evidence').all();
  db.exec(read('qbo-recorded-client-id-shadow-20261201.sql'));
  assert.deepEqual(db.prepare('SELECT '+columns+' FROM qbo_records').all(),before);
  assert.deepEqual(db.prepare('SELECT response_id,record_type,source_account,source_email,client_id,historically_recorded_sdr_user_id,current_email_candidate_user_id,client_evidence,sdr_evidence FROM v_canonical_qbo_evidence_client_id_shadow').all(),evidence);
  assert.equal(db.prepare("SELECT recorded_client_id FROM qbo_records WHERE id='legacy'").get().recorded_client_id,null);
  const insert=db.prepare("INSERT INTO qbo_records("+columns+") VALUES(?,?,?,?,?,?)");
  for(const [id,name,kind] of [['new','Alpha','Meeting'],['alias','Alpha Alias','NonMeeting'],['unknown','No match','NonMeeting'],['ambiguous','Collision','NonMeeting'],['inactive','Inactive','NonMeeting']]){
   assert.equal(Number(insert.run(id,kind,name,'sdr@example.test','Yes','new').changes),1);
  }
  const ids=db.prepare('SELECT id,recorded_client_id,recorded_client_account_key FROM qbo_records WHERE id<>? ORDER BY id').all('legacy').map(x=>[x.id,x.recorded_client_id,x.recorded_client_account_key]);
  assert.deepEqual(ids,[['alias',2001,'alpha alias'],['ambiguous',null,null],['inactive',null,null],['new',2001,'alpha'],['unknown',null,null]]);
  assert.deepEqual(db.prepare('SELECT response_id FROM qbo_activity ORDER BY response_id').all().map(x=>x.response_id),['legacy','new']);
  const get=id=>db.prepare('SELECT client_id,client_evidence,identity_drift FROM v_canonical_qbo_evidence_client_id_shadow WHERE response_id=?').get(id);
  assert.equal(get('new').client_evidence,'RECORDED_CLIENT_ID');assert.equal(get('unknown').client_id,null);
  db.exec("INSERT INTO qbo_records("+columns+") VALUES('new','Meeting','Alpha','sdr@example.test','Yes','refresh') ON CONFLICT(id) DO UPDATE SET account=excluded.account,updated_at=excluded.updated_at;UPDATE qbo_records SET approved='No' WHERE id='new';");
  assert.equal(get('new').client_id,2001);
  db.exec("UPDATE client_registry SET account_key='Renamed Alpha' WHERE client_id=2001");
  assert.equal(get('new').client_id,2001);
  db.exec("INSERT INTO client_registry VALUES(2006,'Alpha',1)");
  assert.equal(get('new').client_id,2001);assert.equal(get('new').identity_drift,1);
  db.exec("UPDATE qbo_records SET account='Beta' WHERE id='new'");
  assert.equal(get('new').client_id,2002);assert.equal(get('new').identity_drift,1);
  assert.equal(db.prepare("SELECT recorded_client_id FROM qbo_records WHERE id='new'").get().recorded_client_id,2001);
  db.exec("INSERT INTO qbo_admin_archives VALUES('old-archive');INSERT INTO qbo_legacy_identity_evidence_v1 VALUES('frozen',2002,1001)");
  insert.run('old-archive','NonMeeting','Beta','sdr@example.test','Yes','restore');
  insert.run('frozen','NonMeeting','Alpha','sdr@example.test','Yes','restore');
  assert.equal(db.prepare("SELECT recorded_client_id FROM qbo_records WHERE id='old-archive'").get().recorded_client_id,null);
  assert.equal(get('frozen').client_id,2002);
  db.exec("INSERT INTO qbo_admin_archives VALUES('new-archive');INSERT INTO qbo_records("+columns+",recorded_client_id,recorded_client_account_key) VALUES('new-archive','NonMeeting','Alpha','sdr@example.test','Yes','restore',2001,'alpha')");
  assert.equal(get('new-archive').client_id,2001);
  assert.throws(()=>db.exec("INSERT INTO qbo_records(id,recorded_client_id) VALUES('invalid',2001)"));
  db.exec(read('qbo-recorded-client-id-shadow-rollback-20261201.sql'));
  insert.run('after-rollback','NonMeeting','Beta','sdr@example.test','Yes','new');
  assert.equal(db.prepare("SELECT recorded_client_id FROM qbo_records WHERE id='after-rollback'").get().recorded_client_id,null);
  assert.equal(db.prepare("SELECT client_id FROM v_canonical_qbo_evidence WHERE response_id='after-rollback'").get().client_id,2002);
 }finally{db.close()}
});
