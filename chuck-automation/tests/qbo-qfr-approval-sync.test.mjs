import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const migration=readFileSync(new URL('../migrations/qbo-qfr-approval-observed-20261201.sql',import.meta.url),'utf8');
test('QFR approval snapshot updates preserve the existing two-table workflow',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,account TEXT,company_name TEXT,approved TEXT,is_approved INTEGER,canonical_status TEXT,refresh_run_id TEXT,updated_at TEXT,workflow_source_channel_id TEXT);
CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,qbo_type TEXT,approval_status TEXT CHECK(approval_status IN ('PENDING','UNVERIFIED','APPROVED','REJECTED')),source_system TEXT,evidence_status TEXT,approval_event_id TEXT,stage1_atl_approval TEXT,stage1_tl_review TEXT,journey_events_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(journey_events_json)),updated_at_utc TEXT,version INTEGER NOT NULL DEFAULT 1,assigned_pm_member_id TEXT,pm_notes TEXT);
CREATE TABLE qfr_refresh_runs(run_id TEXT PRIMARY KEY,status TEXT);
CREATE TABLE qbo_admin_field_overrides(record_id TEXT,field_name TEXT,active INTEGER,value_json TEXT);
INSERT INTO qfr_refresh_runs VALUES ('old','Success'),('new','Running'),('next','Success'),('failed','Failed');
CREATE TRIGGER original_insert AFTER INSERT ON qbo_records WHEN NEW.qbo='Meeting' BEGIN INSERT OR IGNORE INTO qbo_activity(response_id,qbo_type,approval_status,source_system,evidence_status) VALUES(NEW.id,NEW.qbo,CASE WHEN NEW.is_approved=1 THEN 'APPROVED' WHEN NEW.approved='No' THEN 'REJECTED' ELSE 'PENDING' END,CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,'SOURCE_SNAPSHOT'); END;
CREATE TRIGGER original_admin_override AFTER UPDATE OF approved,is_approved ON qbo_records WHEN EXISTS(SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.active=1 AND o.field_name='is_approved' AND NEW.is_approved<>json_extract(o.value_json,'$')) BEGIN UPDATE qbo_records SET is_approved=(SELECT json_extract(value_json,'$') FROM qbo_admin_field_overrides WHERE record_id=NEW.id AND field_name='is_approved' AND active=1) WHERE id=NEW.id; END;`);
  db.exec(migration);
  const add=(id,overrides={})=>{const row={id,record_type:'Meeting',qbo:'Meeting',account:'Client',company_name:'Company',approved:null,is_approved:0,canonical_status:'Pending',refresh_run_id:'old',updated_at:'2026-12-01T00:00:00Z',workflow_source_channel_id:null,...overrides};db.prepare('INSERT INTO qbo_records('+Object.keys(row).join(',')+') VALUES('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row))};
  const update=(id,approval='Yes',flag=1,run='new')=>db.prepare("INSERT INTO qbo_records SELECT id,record_type,qbo,account,company_name,?,?,canonical_status,?,'2026-12-01T01:00:00Z',workflow_source_channel_id FROM qbo_records WHERE id=? ON CONFLICT(id) DO UPDATE SET approved=excluded.approved,is_approved=excluded.is_approved,refresh_run_id=excluded.refresh_run_id,updated_at=excluded.updated_at").run(approval,flag,run,id);
  const result=id=>db.prepare('SELECT approval_status,version,journey_events_json,assigned_pm_member_id,pm_notes FROM qbo_activity WHERE response_id=?').get(id);
  add('1129');db.exec("UPDATE qbo_activity SET assigned_pm_member_id='U_TEST',pm_notes='preserve' WHERE response_id='1129'");update('1129');
  const a=result('1129');assert.equal(a.approval_status,'APPROVED');assert.equal(a.version,2);assert.equal(a.assigned_pm_member_id,'U_TEST');assert.equal(a.pm_notes,'preserve');
  const entry=JSON.parse(a.journey_events_json)[0];assert.equal(entry.data.event_type,'QFR_APPROVAL_SYNC');assert.equal(entry.data.actor_member_id,undefined);
  update('1129','Yes',1,'next');assert.deepEqual(result('1129'),a);
  update('1129','No',0,'new');assert.equal(result('1129').approval_status,'REJECTED');assert.equal(result('1129').version,3);
  update('1129','Yes',1,'next');assert.equal(result('1129').approval_status,'APPROVED');assert.equal(result('1129').version,4);
  for(const [id,overrides,approval,flag,run] of [['200',{},'Yes',0,'new'],['201',{},'No',1,'new'],['202',{},'Yes',1,'failed'],['203',{},'Yes',1,'old'],['204',{account:'TEST Manufacturing'},'Yes',1,'new'],['205',{company_name:'Test'},'Yes',1,'new'],['206',{workflow_source_channel_id:'C0CGFMA9E4E'},'Yes',1,'new'],['207',{refresh_run_id:'CHUCK_SLACK'},'Yes',1,'new'],['o100',{},'Yes',1,'new'],['208',{canonical_status:'Rejected'},'Yes',1,'new']]){add(id,overrides);const b=result(id);update(id,approval,flag,run);assert.deepEqual(result(id),b,id)}
  add('209');db.exec("INSERT INTO qbo_admin_field_overrides VALUES('209','is_approved',1,'0')");const overridden=result('209');update('209');assert.deepEqual(result('209'),overridden);assert.equal(db.prepare("SELECT is_approved FROM qbo_records WHERE id='209'").get().is_approved,0);
  add('210');db.exec("UPDATE qbo_activity SET approval_event_id='human-decision' WHERE response_id='210'");const human=result('210');update('210');assert.deepEqual(result('210'),human);
  add('211',{record_type:'NonMeeting',qbo:'NDA'});update('211');assert.equal(result('211'),undefined);
  add('212',{approved:'Yes',is_approved:1});assert.equal(result('212').approval_status,'APPROVED');assert.equal(result('212').version,1);
 }finally{db.close()}
});
