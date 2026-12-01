import test from 'node:test';
import assert from 'node:assert/strict';
import {QBO_COLUMNS,normalizeQfrSnapshotRows} from '../src/data/qfr/sync/d1Sync.js';
import {buildQboProductionUpsertSql,qboProductionWriteEnabled,
  qboProductionUpsertStatement,CHUCK_QBO_PRODUCTION_SOURCE} from '../src/features/qbo-intake/qboProductionWriter.js';
import {readPublishedQfrRun,readMeetingsForDateSnapshot,readKnownClientNames,isVerifiedMeetingDetail} from '../src/data/db/qbo/meetingFinder.js';
test('official projection contains exactly canonical 51 columns',()=>{
 const sql=buildQboProductionUpsertSql();
 assert.equal(QBO_COLUMNS.length,51);
 assert.equal(sql.startsWith('INSERT INTO qbo_records ('+QBO_COLUMNS.join(', ')+')'),true);
 assert.match(sql,/ON CONFLICT\(id\) DO UPDATE SET/);
 assert.match(sql,/qbo_records\.refresh_run_id='CHUCK_SLACK'/);
 assert.match(sql,/i\.approval_status IN \('PENDING','APPROVED','REJECTED'\)/);
 assert.match(sql,/CASE WHEN i\.approval_status='APPROVED' THEN 1 ELSE 0 END/);
 assert.match(sql,/WHEN i\.approval_status='REJECTED' THEN 'No'/);
 assert.match(sql,/i\.source_channel_id=\?/);
 assert.match(sql,/i\.submission_id=\?/);
 for(const flag of ['is_show','is_no_show','is_cancelled','is_rescheduled','is_confirmed'])
   assert.ok(sql.includes('COALESCE(t.'+flag+',0)'),'Expected nullable stage normalization for '+flag);
 assert.ok(sql.includes('COALESCE(t.updated_at,i.updated_at)'));
 assert.ok(!sql.includes('DELETE FROM qbo_records'));
 assert.equal(CHUCK_QBO_PRODUCTION_SOURCE,'CHUCK_SLACK');
});
test('safe default and missing pilot source fail closed',()=>{
 const db={prepare(sql){return{bind(...args){return{sql,args}}}}};
 assert.equal(qboProductionWriteEnabled({}),false);
 assert.equal(qboProductionWriteEnabled({CHUCK_QBO_PRODUCTION_WRITE_ENABLED:'true'}),false);
 assert.equal(qboProductionUpsertStatement({},db,'SUB1'),null);
 const config={CHUCK_QBO_PRODUCTION_WRITE_ENABLED:'true',CHUCK_QBO_PRODUCTION_PILOT_CHANNEL_ID:'C_TEST'};
 assert.equal(qboProductionWriteEnabled(config),true);
 const stmt=qboProductionUpsertStatement(config,db,'SUB1');
 assert.deepEqual(stmt.args,['C_TEST','SUB1']);
 assert.throws(()=>qboProductionUpsertStatement(config,db,''),/submission_id/);
});
test('workbook ingestion refuses any CHUCK A-series collision',()=>{
 assert.throws(()=>normalizeQfrSnapshotRows({meetings:[{responseId:'A5'}]}),/CHUCK A-series/);
 assert.throws(()=>normalizeQfrSnapshotRows({nonMeetingQbos:[{responseId:'A11',qboType:'RFQ'}]}),/CHUCK A-series/);
});
test('D1-only meeting finder validates stable row count and latest timestamp',async()=>{
 const entries=[
 {id:'A5',account:'Bremer',record_type:'Meeting',actual_date:'2026-11-20',
  meeting_datetime_ct:'2026-11-19T23:30:00',refresh_run_id:'CHUCK_SLACK',
  updated_at:'2026-11-13T10:05:00Z'},
 {id:'1502',account:'Old Account',record_type:'Meeting',actual_date:'2026-11-19',
  meeting_datetime_ct:'2026-11-19T14:00:00',refresh_run_id:'QFR:OLD',
  updated_at:'2026-11-01T00:00:00Z'}
 ];
 const statements=[];
 const env={CHUCK_QBO_DB_PRIMARY_ENABLED:'true',CHUCK_DATA_DB:{prepare(sql){
  const obj={params:[],bind(...v){this.params=v;return this},async all(){
   statements.push({sql,params:this.params});
   if(sql.includes('COUNT(*) AS n, MAX(updated_at)'))return{results:[{n:entries.length,most_recent:'2026-11-13T10:05:00Z'}]};
   if(sql.includes("FROM qbo_records")&&sql.includes("record_type = 'Meeting'")){
     const date=this.params[0];
     return{results:entries.filter(x=>x.meeting_datetime_ct.slice(0,10)===date)};
   }
   if(sql.includes('SELECT account FROM ('))return{results:[{account:'Bremer'},{account:'Old Account'}]};
   throw Error('unexpected SQL '+sql);
  }};return obj;
 }}};
 const state=await readPublishedQfrRun(env);
 assert.equal(state.d1Primary,true);
 assert.equal(state.expectedRows,2);
 const listed=await readMeetingsForDateSnapshot(env,'2026-11-19');
 assert.deepEqual(listed.rows.map(x=>x.id),['A5','1502']);
 const query=statements.find(x=>x.sql.includes("record_type = 'Meeting'"));
 assert.deepEqual(query.params,['2026-11-19',501]);
 assert.equal(query.sql.includes("refresh_run_id = ?"),false);
 assert.deepEqual(await readKnownClientNames(env),['Bremer','Old Account']);
});

test('direct detail read validates canonical ID, CT date and scope independently of retired QFR watermark',()=>{
 const row={id:'1129',account:'Client',company_name:'Prospect'};
 const record={responseId:'1129',kind:'Meeting',account:'Client',company:'Prospect',actualDate:'2026-12-02',cstDateTime:'2026-12-01T23:30:00',refreshRunId:'SCHEDULE_OLD'};
 const primary={d1Primary:true,runId:'D1:watermark:2163'};
 assert.equal(isVerifiedMeetingDetail(record,row,'2026-12-01',primary,{}),true);
 assert.equal(isVerifiedMeetingDetail({...record,refreshRunId:'CHUCK_SLACK'},row,'2026-12-01',primary,{}),true);
 for(const patch of [{responseId:'other'},{kind:'NonMeetingQBO'},{account:'Different'},{company:'Different'},{cstDateTime:'2026-12-02T10:00:00'}])
   assert.equal(isVerifiedMeetingDetail({...record,...patch},row,'2026-12-01',primary,{}),false);
 const old={runId:'CURRENT'};
 assert.equal(isVerifiedMeetingDetail(record,row,'2026-12-01',old,{}),false);
 assert.equal(isVerifiedMeetingDetail({...record,refreshRunId:'CURRENT'},row,'2026-12-01',old,{}),true);
 assert.equal(isVerifiedMeetingDetail({...record,refreshRunId:'CHUCK_SLACK'},row,'2026-12-01',old,{CHUCK_QBO_PRODUCTION_WRITE_ENABLED:'true'}),true);
});
