import assert from 'node:assert/strict';
import test from 'node:test';
import {execFileSync} from 'node:child_process';
import {
 isASeriesRid,isDatedMeetingRid,isChuckMeetingRid,isQboIntakeRid,
 datedMeetingPrefix,qboDatedRidExpression,qboIdLabel,
 QBO_RID_COUNTER_SQL,QBO_DATED_RID_SERIAL_LOCK_SQL
} from '../src/features/qbo-intake/rid.js';
import {savePendingQboIntake} from '../src/features/qbo-intake/store.js';
import {normalizeQfrSnapshotRows} from '../src/data/qfr/sync/d1Sync.js';

test('future Meeting IDs use YYMMDD-n; historic A and QFR identities stay distinct',()=>{
 for(const id of ['261120-1','261120-2','261231-31','260229-1','261131-1','261120-0','261120-01','261120-x','261120-1 OR 1=1','997'])
   assert.equal(isDatedMeetingRid(id),['261120-1','261120-2','261231-31'].includes(id),id);
 assert.equal(datedMeetingPrefix('2026-11-20'),'261120');
 assert.equal(datedMeetingPrefix('2026-12-31'),'261231');
 assert.throws(()=>datedMeetingPrefix('2026-02-29'),/Invalid booked date/);
 assert.throws(()=>datedMeetingPrefix('1926-11-20'),/Invalid booked date/);
 assert.equal(isASeriesRid('A6'),true);
 assert.equal(isChuckMeetingRid('A6'),true);
 assert.equal(isChuckMeetingRid('261120-1'),true);
 assert.equal(isChuckMeetingRid('1103'),false);
 assert.equal(isQboIntakeRid('261120-1'),true);
 assert.equal(isQboIntakeRid('CHQ-11111111-1111-4111-8111-111111111111'),true);
 assert.equal(qboIdLabel('261120-1'),'Response ID');
});

test('daily allocation uses existing D1 lock, resets by date and handles orphan/cancelled IDs',()=>{
 const sql=qboDatedRidExpression('2026-11-20'), nextDay=qboDatedRidExpression('2026-11-21');
 const script=[
 "import sys,sqlite3,json",
 "db=sqlite3.connect(':memory:')",
 "db.execute(\"CREATE TABLE qbo_rid_sequence (series TEXT PRIMARY KEY CHECK(series='A'),next_number INTEGER,updated_at TEXT)\")",
 "db.execute(\"INSERT INTO qbo_rid_sequence VALUES ('A',7,'2026-11-19T00:00:00Z')\")",
 "db.execute('CREATE TABLE qbo_intake_submissions(response_id TEXT PRIMARY KEY)')",
 "db.execute('CREATE TABLE qbo_tracker_test(id TEXT PRIMARY KEY)')",
 "db.execute('CREATE TABLE qbo_records(id TEXT PRIMARY KEY)')",
 "db.execute(\"INSERT INTO qbo_intake_submissions VALUES('A1')\")",
 "db.execute(\"INSERT INTO qbo_records VALUES('A6')\")",
 "db.execute(\"INSERT INTO qbo_records VALUES('1103')\")",
 "def allocate(expr,rollback=False):",
 "    db.execute(sys.argv[1],('2026-11-20T00:00:00Z',))",
 "    db.execute('INSERT INTO qbo_intake_submissions VALUES ('+expr+')')",
 "    result=db.execute('SELECT response_id FROM qbo_intake_submissions ORDER BY rowid DESC LIMIT 1').fetchone()[0]",
 "    if rollback: db.rollback()",
 "    else: db.commit()",
 "    return result",
 "db.commit()",
 "first=allocate(sys.argv[2])",
 "second=allocate(sys.argv[2])",
 "other=allocate(sys.argv[3])",
 "db.execute(\"INSERT INTO qbo_records VALUES('261120-5')\")",
 "db.commit()",
 "sixth=allocate(sys.argv[2])",
 "db.execute(\"INSERT INTO qbo_tracker_test VALUES('261120-9')\")",
 "db.commit()",
 "temporary=allocate(sys.argv[2],True)",
 "afterRollback=allocate(sys.argv[2])",
 "legacy=db.execute(\"SELECT next_number FROM qbo_rid_sequence WHERE series='A'\").fetchone()[0]",
 "historical=db.execute(\"SELECT COUNT(*) FROM qbo_records WHERE id IN('A6','1103')\").fetchone()[0]",
 "print(json.dumps([first,second,other,sixth,temporary,afterRollback,legacy,historical]))"
 ].join('\n');
 const out=execFileSync('python3',['-c',script,QBO_DATED_RID_SERIAL_LOCK_SQL,sql,nextDay],{encoding:'utf8'});
 assert.deepEqual(JSON.parse(out),['261120-1','261120-2','261121-1','261120-6','261120-10','261120-10',7,2]);
 assert.match(QBO_RID_COUNTER_SQL,/next_number=next_number\+1/);
 assert.doesNotMatch(QBO_DATED_RID_SERIAL_LOCK_SQL,/next_number=/);
});

function fakeDatabase(responseId){
 let batch=[];
 const database={
  prepare(sql){return {sql,bind(...values){this.values=values;return this;},async first(){
   if(sql.includes('WHERE submission_key = ? LIMIT 1'))return null;
   if(sql.includes('SELECT response_id FROM qbo_intake_submissions WHERE submission_id=?'))return {response_id:responseId};
   throw Error('Unexpected lookup '+sql);
  }};},
  async batch(statements){batch=statements;return statements.map(()=>({meta:{changes:1}}));}
 };
 return {database,statements:()=>batch};
}
const formValues=qboType=>({
 qbo_type:qboType,account:'Bremer',company_name:'Verified Manufacturing',
 prospect_name:'Test Prospect',prospect_email:'test@example.com',job_title:'',
 phone_number:'',booked_date:'2026-11-20',actual_date:'2026-11-23',
 meeting_time:'11:00',time_zone:'America/Chicago',call_summary:'',
 source:'Referral'
});
const mapping={atl_member_id:'U0ATLVALID1',tl_member_id:'U0TLVALID01'};

test('new Slack Meeting save uses dated lock and does not consume A-series',async()=>{
 const f=fakeDatabase('261120-1');
 const row=await savePendingQboIntake({CHUCK_DATA_DB:f.database},{
  userId:'U0SDRVALID',teamId:'T0VALID',channelId:'C0VALID',viewId:'V-DATED',
  values:formValues('Meeting'),mapping
 });
 assert.equal(row.response_id,'261120-1');
 const statements=f.statements();
 assert.equal(statements[0].sql,QBO_DATED_RID_SERIAL_LOCK_SQL);
 assert.match(statements[1].sql,/261120-/);
 assert.match(statements[1].sql,/qbo_records/);
 assert.equal(statements.some(s=>s.sql.includes('UPDATE qbo_records')),false);
 const submitted=statements.find(s=>s.sql.includes('INSERT INTO qbo_intake_events'));
 assert.match(submitted.values.at(-1),/YYMMDD_DAILY_QBO/);
});

test('new NDA shares the daily allocator without consuming the historical A-series',async()=>{
 const f=fakeDatabase('261120-2');
 const row=await savePendingQboIntake({CHUCK_DATA_DB:f.database},{
  userId:'U0SDRVALID',teamId:'T0VALID',channelId:'C0VALID',viewId:'V-NDA',
  values:formValues('NDA'),mapping
 });
 assert.equal(row.response_id,'261120-2');
 assert.equal(f.statements()[0].sql,QBO_DATED_RID_SERIAL_LOCK_SQL);
 assert.match(f.statements()[1].sql,/261120-/);
});

test('QFR importer rejects dated CHUCK IDs but accepts historical numeric QFR IDs',()=>{
 assert.throws(()=>normalizeQfrSnapshotRows({meetings:[{responseId:'261120-1'}]}),/CHUCK dated Meeting ID/);
 assert.throws(()=>normalizeQfrSnapshotRows({nonMeetingQbos:[{responseId:'261120-1',qboType:'RFQ'}]}),/CHUCK dated Meeting ID/);
 const rows=normalizeQfrSnapshotRows({meetings:[{responseId:'1103'}]});
 assert.equal(rows[0].id,'1103');
});
