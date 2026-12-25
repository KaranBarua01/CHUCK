import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {runScheduledPilotReport,isWeekendCtDate,WEEKEND_SKIP_MARKER} from '../src/scheduling/parallelReports.js';
import {managementPeriods,formatManagementEod} from '../src/scheduling/managementEod.js';

const OPS='C0BHCU4DH4L',MANAGEMENT='C0AGVLF0RC2';
function harness(){
  const sql=new DatabaseSync(':memory:');
  // Live DDL of the run journal (status CHECK has no 'skipped').
  sql.exec(`CREATE TABLE chuck_report_pilot_runs (report_key TEXT PRIMARY KEY, report_type TEXT NOT NULL CHECK(report_type IN ('qbo','meetings','outcomes')), business_date TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('claim','posting','posted','failed')), created_at_utc TEXT NOT NULL, posted_at_utc TEXT, slack_ts TEXT, error_message TEXT);
   CREATE TABLE v_qbo_eligible_production(id TEXT,booked_date TEXT,qbo TEXT,source TEXT,account TEXT,company_name TEXT,sdr_user_id INTEGER,sdr_name TEXT,coe_user_id INTEGER,coe_name TEXT);
   CREATE TABLE qbo_records(id TEXT PRIMARY KEY,qbo TEXT,account TEXT,company_name TEXT,actual_date TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,meeting_time TEXT,time_zone TEXT,verdict TEXT,event TEXT,canonical_status TEXT,approved TEXT,is_approved INTEGER,is_show INTEGER,is_no_show INTEGER,is_cancelled INTEGER,is_rescheduled INTEGER,refresh_run_id TEXT,updated_at TEXT,workflow_source_channel_id TEXT);
   CREATE TABLE qbo_activity(response_id TEXT PRIMARY KEY,approval_status TEXT,journey_events_json TEXT DEFAULT '[]',assigned_pm_member_id TEXT);
   CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT);
   CREATE TABLE chuck_report_sod_meetings(business_date TEXT,meeting_id TEXT,account TEXT,company_name TEXT,meeting_datetime_ct TEXT,meeting_datetime_ist TEXT,sdr_name TEXT,captured_at_utc TEXT);`);
  const db={prepare(q){return {bind(...args){return {
    async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}},
    async all(){return {results:sql.prepare(q).all(...args)}},
    async first(){return sql.prepare(q).get(...args)||null}
  }}}},async batch(s){const r=[];for(const x of s)r.push(await x.run());return r}};
  const posts=[];
  const env={CHUCK_DATA_DB:db,CHUCK_REPORT_PILOT_ENABLED:'true',CHUCK_REPORT_PILOT_CHANNEL_ID:'C0BH0D13GQK',
    SLACK_BOT_TOKEN:'fake',CHUCK_QBO_DB_PRIMARY_ENABLED:'true',CHUCK_QBO_OPS_CHANNEL_ID:OPS};
  const deps={post:async(_t,channel,text,opts)=>{posts.push({channel,text,opts});return {ts:'1795.'+posts.length};},
    refreshQfr:async()=>{throw Error('no QFR refresh in D1-primary mode')}};
  const qbo=(id,day,qboType='Meeting')=>sql.prepare("INSERT INTO v_qbo_eligible_production VALUES(?,?,?,'Call','Client','Co',1,'SDR',2,'COE')").run(id,day,qboType);
  const meeting=(id,day)=>{
    sql.prepare("INSERT INTO qbo_records VALUES(?,'Meeting','Client','Co '||?,?,?,NULL,'10:00 AM','America/Chicago','Show',NULL,'Show','Yes',1,1,0,0,0,'CHUCK_SLACK','2026-12-28T00:00:00Z','C0PROD00001')").run(id,id,day,day+'T10:00:00');
    sql.prepare("INSERT INTO qbo_activity VALUES(?,'APPROVED','[]',NULL)").run(id);
  };
  const runs=()=>sql.prepare('SELECT report_key,status,slack_ts,error_message FROM chuck_report_pilot_runs ORDER BY report_key').all().map(r=>({...r}));
  return {sql,env,deps,posts,qbo,meeting,runs};
}
const mgmt=iso=>({cron:'30 20 * * *',scheduledTime:Date.parse(iso)});
const ops=iso=>({cron:'0 22,23 * * *',scheduledTime:Date.parse(iso)});

test('weekend is decided by the covered CT date, not the IST clock',()=>{
  assert.deepEqual(['2026-12-25','2026-12-26','2026-12-27','2026-12-28'].map(isWeekendCtDate),[false,true,true,false]);
});

test('Management EOD and Ops EOD skip Saturday and Sunday CT, record the skip, and post nothing',async()=>{
  const h=harness();
  h.qbo('sat-1','2026-12-26');
  // Sun 27 Dec 2:00 AM IST covers Sat 26 Dec CT; Mon 28 Dec 2:00 AM IST covers Sun 27 Dec CT.
  assert.equal((await runScheduledPilotReport(mgmt('2026-12-26T20:30:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(mgmt('2026-12-27T20:30:00Z'),h.env,h.deps)).status,'skipped-weekend');
  // Ops EOD 5:00 PM CST Sat and Sun = 23:00 UTC (4:30 AM IST Sun and Mon).
  assert.equal((await runScheduledPilotReport(ops('2026-12-26T23:00:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(ops('2026-12-27T23:00:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal(h.posts.length,0);
  const recorded=h.runs();
  assert.deepEqual(recorded.map(r=>[r.report_key,r.status,r.slack_ts]),[
    ['outcomes:2026-12-26','posted',null],['outcomes:2026-12-27','posted',null],
    ['qbo:2026-12-26','posted',null],['qbo:2026-12-27','posted',null]]);
  assert.ok(recorded.every(r=>r.error_message.startsWith(WEEKEND_SKIP_MARKER)));
  assert.match(recorded.find(r=>r.report_key==='qbo:2026-12-26').error_message,/Saturday/);
  assert.match(recorded.find(r=>r.report_key==='qbo:2026-12-27').error_message,/Sunday/);
  // A repeated cron for a skipped day stays a no-op.
  assert.equal((await runScheduledPilotReport(mgmt('2026-12-26T20:30:00Z'),h.env,h.deps)).status,'duplicate');
  // Fri 25 Dec CT (Sat 26 Dec IST) still posts.
  assert.equal((await runScheduledPilotReport(mgmt('2026-12-25T20:30:00Z'),h.env,h.deps)).status,'posted');
  assert.equal(h.posts[0].channel,MANAGEMENT);
  h.sql.close();
});

test('the rule holds across the March 2027 US clock change',async()=>{
  const h=harness();
  // US DST starts Sun 14 Mar 2027. Ops EOD is 23:00 UTC on CST days and 22:00 UTC on CDT days.
  assert.equal((await runScheduledPilotReport(ops('2027-03-13T23:00:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(ops('2027-03-14T22:00:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(ops('2027-03-15T23:00:00Z'),h.env,h.deps)).status,'outside-report-window');
  assert.equal((await runScheduledPilotReport(ops('2027-03-15T22:00:00Z'),h.env,h.deps)).status,'posted');
  assert.equal((await runScheduledPilotReport(mgmt('2027-03-13T20:30:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(mgmt('2027-03-14T20:30:00Z'),h.env,h.deps)).status,'skipped-weekend');
  assert.equal((await runScheduledPilotReport(mgmt('2027-03-15T20:30:00Z'),h.env,h.deps)).status,'posted');
  h.sql.close();
});

test('Monday Management EOD rolls up Sat + Sun + Mon and closes the previous week',()=>{
  assert.equal(managementPeriods('2026-12-28').first,'2026-12-01');
  assert.equal(managementPeriods('2026-12-28').rollupStart,'2026-12-26');
  const row=(id,booked_date,qbo='Meeting')=>({id,booked_date,qbo,source:'Call',account:'Client',company_name:'Co',sdr_user_id:1,sdr_name:'SDR',coe_user_id:2,coe_name:'COE'});
  const data=[row('m21','2026-12-21'),row('sat','2026-12-26','NDA'),row('sun','2026-12-27','RFQ'),row('mon','2026-12-28')];
  const r=formatManagementEod(data,'2026-12-28');
  assert.match(r.message,/WEEKEND ROLL-UP SAT 26 – MON 28 DEC/);
  assert.match(r.message,/Weekend reports are skipped; this report includes Saturday and Sunday/);
  assert.match(r.message,/Previous week final \(Sun 20 – Sat 26 Dec\): 2 QBOs, including Saturday \(1\)/);
  assert.deepEqual(r.totals,{monthly:4,weekly:2,daily:3});
  const thread=r.replies.join('\n');
  assert.match(thread,/QBOs GENERATED — SAT 26 – MON 28 DEC 2026 \(CT\)/);
  for(const [id,day] of [['sat','Sat 26 Dec'],['sun','Sun 27 Dec'],['mon','Mon 28 Dec']])
    assert.ok(thread.includes('['+id+']')&&thread.includes('Booked: '+day));
  assert.ok(!thread.includes('[m21]'));
  assert.match(thread,/Total: 3 QBOs \| 1 Meetings \| 1 NDAs \| 1 RFQs/);
  // Other weekdays are unchanged.
  const tue=formatManagementEod([row('t','2026-12-29')],'2026-12-29');
  assert.doesNotMatch(tue.message,/ROLL-UP|Previous week final/);
  assert.deepEqual(tue.totals,{monthly:1,weekly:1,daily:1});
});

test('a roll-up that crosses a month boundary reports the previous month final',()=>{
  const row=(id,booked_date)=>({id,booked_date,qbo:'Meeting',source:'Email',account:'A',company_name:'C',sdr_user_id:1,sdr_name:'S',coe_user_id:2,coe_name:'K'});
  // Mon 1 Feb 2027: the weekend was Sat 30 and Sun 31 Jan.
  const r=formatManagementEod([row('jan5','2027-01-05'),row('sat','2027-01-30'),row('feb','2027-02-01')],'2027-02-01');
  assert.match(r.message,/Previous month final \(January\): 2 QBOs/);
  assert.match(r.message,/WEEKEND ROLL-UP SAT 30 – MON 1 FEB/);
  assert.equal(r.totals.monthly,1);
  assert.equal(r.totals.daily,2);
});

test('Monday Ops EOD adds weekend meetings only when there are some',async()=>{
  const h=harness();
  h.meeting('mon-1','2026-12-28');
  assert.equal((await runScheduledPilotReport(ops('2026-12-28T23:00:00Z'),h.env,h.deps)).status,'posted');
  assert.equal(h.posts.length,1);assert.equal(h.posts[0].channel,OPS);
  assert.doesNotMatch(h.posts[0].text,/WEEKEND MEETINGS/);
  const g=harness();
  g.meeting('mon-1','2026-12-28');g.meeting('sat-1','2026-12-26');
  assert.equal((await runScheduledPilotReport(ops('2026-12-28T23:00:00Z'),g.env,g.deps)).status,'posted');
  const text=g.posts[0].text;
  assert.match(text,/WEEKEND MEETINGS — Saturday and Sunday CT/);
  assert.ok(text.indexOf('mon-1')<text.indexOf('WEEKEND MEETINGS'));
  assert.ok(text.indexOf('sat-1')>text.indexOf('WEEKEND MEETINGS'));
  assert.match(text,/EOD MEETING REPORT — 26 DEC 2026/);
  h.sql.close();g.sql.close();
});
