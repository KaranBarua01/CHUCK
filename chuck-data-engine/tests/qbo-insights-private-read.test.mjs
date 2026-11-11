import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {readQboAudit,servePrivateQboAudit} from '../src/features/management/qboAudit.js';
const token='x'.repeat(48);
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec([
 'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,account TEXT,atl TEXT,team_lead TEXT,achievement_date TEXT,approved TEXT,is_approved INTEGER,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_rescheduled INTEGER,actual_date TEXT,call_summary TEXT,refresh_run_id TEXT)',
 'CREATE TABLE qfr_refresh_runs(run_id TEXT,status TEXT,started_at TEXT,completed_at TEXT,meeting_rows_seen INTEGER,nonmeeting_rows_seen INTEGER,rows_inserted INTEGER,rows_updated INTEGER,rows_failed INTEGER,error_message TEXT)',
 'CREATE TABLE org_people(member_id TEXT)',
 'CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT)',
 'CREATE TABLE account_team_mapping(account TEXT)',
 "INSERT INTO org_people VALUES('u1')",
 "INSERT INTO sdr_reporting_mapping VALUES('s1')",
 "INSERT INTO account_team_mapping VALUES('Client Sensitive')",
 "INSERT INTO qfr_refresh_runs VALUES('secret-run','Success','2026-11-10T10:00:00Z','2026-11-10T10:01:00Z',2,1,3,0,0,'secret-error')",
 "INSERT INTO qbo_records VALUES('A','Meeting','Meeting','private@example.com','Client Sensitive','ATL A','TL A','2026-11-03','Yes',1,1,0,0,0,'2026-11-04','Secret conversation','secret-run')",
 "INSERT INTO qbo_records VALUES('B','Meeting','Meeting',NULL,'Client Sensitive','ATL A','TL A','2026-11-05','No',0,0,1,0,0,'2026-11-06','Confidential buyer notes','secret-run')",
 "INSERT INTO qbo_records VALUES('C','NonMeeting','RFQ','private2@example.com','Client Sensitive',NULL,NULL,'2026-11-06',NULL,0,0,0,0,0,NULL,NULL,'secret-run')",
 "ALTER TABLE qbo_records ADD COLUMN booked_date TEXT"
 ].join(';'));
 const queries=[];
 const db={prepare(sql){queries.push(sql);const stmt=sqlite.prepare(sql);return{bind(...v){return{all:async()=>({results:stmt.all(...v)})}}}}};
 const env={CHUCK_DATA_DB:db,CHUCK_QBO_AUDIT_ENABLED:'true',CHUCK_QBO_AUDIT_TOKEN:token};
 const request=(auth=token,body='{}',method='POST')=>new Request('https://chuck-data-engine/v1/private/qbo/audit',{
  method,headers:{'x-chuck-qbo-audit-token':auth,'content-type':'application/json'},
  ...(method==='POST'?{body}:{})
 });
 return {sqlite,queries,env,request};
}
test('CHUCK audit returns only anonymous counts, mapping sizes and schema; never source rows',async()=>{
 const h=fixture();
 const a=await readQboAudit(h.env,{asOf:'2026-11-10'});
 assert.equal(a.database,'CHUCK_DATA_DB');
 assert.equal(a.qbo.totalRows,3);
 assert.equal(a.qbo.uniqueResponseIds,3);
 assert.equal(a.qbo.meetings,2);
 assert.equal(a.qbo.approvedMeetings,1);
 assert.equal(a.qbo.rfqs,1);
 assert.equal(a.qbo.missingEmail,1);
 assert.equal(a.qbo.missingAtl,1);
 assert.equal(a.qbo.missingAchievementDate,0);
 assert.equal(a.qbo.historicalRows,0);
 assert.equal(a.qbo.missingDateWithBookedDate,0);
 assert.equal(a.qbo.missingDateWithActualOnly,0);
 assert.equal(a.qbo.missingAllDates,0);
 assert.equal(a.qbo.historicalMissingEmail,0);
 assert.equal(a.qbo.rejectedMeetings,1);
 assert.equal(a.qbo.pendingMeetings,0);
 assert.equal(a.refresh.publishedRows,3);
 assert.equal(a.refresh.lastSuccess.status,'Success');
 assert.deepEqual(a.mappings,{people:1,reportingMappings:1,accountMappings:1});
 assert.deepEqual(a.months.map(x=>[x.month,x.total]),[['2026-11',3]]);
 assert.equal(a.months[0].approvedMeetings,1);
 assert.equal(a.months[0].eligibleQbos,2);
 assert(a.schema.qbo_records.some(x=>x.name==='achievement_date'));
 assert(h.queries.every(x=>/^\s*SELECT\b/i.test(x)));
 const serialized=JSON.stringify(a);
 for(const secret of ['private@example.com','Client Sensitive','Secret conversation','secret-run','secret-error'])
  assert(!serialized.includes(secret),'Unexpected sensitive disclosure');
 h.sqlite.close();
});
test('Private endpoint fails closed before any database read without feature flag and secret',async()=>{
 const h=fixture();h.env.CHUCK_QBO_AUDIT_ENABLED='false';
 assert.equal((await servePrivateQboAudit(h.request(),h.env)).status,404);
 h.env.CHUCK_QBO_AUDIT_ENABLED='true';
 for(const t of ['','wrong','x'.repeat(49)])assert.equal((await servePrivateQboAudit(h.request(t),h.env)).status,404);
 assert.equal(h.queries.length,0);h.sqlite.close();
});
test('Private endpoint accepts only authenticated POST with empty object and rejects SQL input',async()=>{
 const h=fixture();
 assert.equal((await servePrivateQboAudit(h.request(token,'{}','GET'),h.env)).status,405);
 assert.equal((await servePrivateQboAudit(h.request(token,'{"sql":"DELETE FROM qbo_records"}'),h.env)).status,400);
 assert.equal((await servePrivateQboAudit(h.request(token,'[]'),h.env)).status,400);
 assert.equal(h.queries.length,0);
 const res=await servePrivateQboAudit(h.request(),h.env);
 assert.equal(res.status,200);
 assert.equal((await res.json()).database,'CHUCK_DATA_DB');h.sqlite.close();
});
test('Private endpoint fails closed with absent CHUCK D1 binding',async()=>{
 const h=fixture();delete h.env.CHUCK_DATA_DB;
 const r=await servePrivateQboAudit(h.request(),h.env);
 assert.equal(r.status,503);
 assert(!((await r.text()).includes('binding')));h.sqlite.close();
});
