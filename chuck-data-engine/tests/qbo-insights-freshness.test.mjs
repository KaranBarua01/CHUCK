import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readInsightsSnapshot} from '../src/features/management/qboInsights.js'

const AS_OF='2026-11-11'
const NOW=Date.parse('2026-11-11T12:00:00Z')
function setup(refreshRows){
 const db=new DatabaseSync(':memory:')
 db.exec([
  "CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,account TEXT,atl TEXT,team_lead TEXT,achievement_date TEXT,booked_date TEXT,actual_date TEXT,approved TEXT,is_approved INTEGER,verdict TEXT,event TEXT,company_name TEXT,prospect_name TEXT,job_title TEXT,call_summary TEXT,updated_at TEXT)",
  "CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT,sdr_name TEXT,sdr_email TEXT,atl_name TEXT,tl_name TEXT,active INTEGER)",
  "CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)",
  "INSERT INTO qbo_records VALUES('m1','Meeting','Meeting','a@sample.invalid','Client A','ATL North','TL A','2026-11-10','2026-11-10','2026-11-15','Yes',1,'','','Co','Prospect','Buyer','sensitive','2026-11-10')",
  "INSERT INTO sdr_reporting_mapping VALUES('u1','Sample Person','a@sample.invalid','ATL North','TL A',1)"
 ].join(';'))
 db.exec("ALTER TABLE qbo_records ADD COLUMN refresh_run_id TEXT; ALTER TABLE qbo_records ADD COLUMN meeting_time TEXT; ALTER TABLE qbo_records ADD COLUMN time_zone TEXT; CREATE TABLE qbo_activity(response_id,qbo_type TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_attempt_key TEXT)")
 const insert=db.prepare('INSERT INTO qfr_refresh_runs(status,started_at,completed_at) VALUES (?,?,?)')
 for(const row of refreshRows)insert.run(...row)
 const env={CHUCK_DATA_DB:{prepare(sql){
  const stmt=db.prepare(sql)
  return {bind(...values){return {all:async()=>({results:stmt.all(...values)})}}}
 }}}
 async function snapshot(){
  return readInsightsSnapshot(env,{start:'2026-11-01',end:AS_OF,asOf:AS_OF,scope:{role:'admin'}},{nowMs:NOW})
 }
 return {db,snapshot}
}

test('successful recent QFR refresh permits forecasting and returns its timestamp',async()=>{
 const h=setup([['Success','2026-11-11T08:00:00Z','2026-11-11T08:05:00Z']])
 const s=await h.snapshot()
 assert.equal(s.dataQuality.forecastReady,true)
 assert.equal(s.dataQuality.lastSuccessfulRefreshAt,'2026-11-11T08:05:00Z')
 assert.equal(s.dataQuality.latestRefreshStatus,'Success')
 assert.equal(s.eligible.total,1)
 h.db.close()
})

test('failed latest refresh blocks forecasts even when prior success was recent',async()=>{
 const h=setup([
  ['Success','2026-11-11T05:00:00Z','2026-11-11T05:05:00Z'],
  ['Failed','2026-11-11T09:00:00Z','2026-11-11T09:01:00Z']
 ])
 const s=await h.snapshot()
 assert.equal(s.dataQuality.forecastReady,false)
 assert.equal(s.dataQuality.freshnessReason,'latest_refresh_failed')
 h.db.close()
})

test('old refresh, future refresh, and missing successful refresh never enable forecasts',async()=>{
 for(const rows of [
  [['Success','2026-11-09T10:00:00Z','2026-11-09T10:01:00Z']],
  [['Success','2026-11-11T13:00:00Z','2026-11-11T13:05:00Z']],
  [['Failed','2026-11-11T08:00:00Z','2026-11-11T08:05:00Z']],
 ]){
  const h=setup(rows),s=await h.snapshot()
  assert.equal(s.dataQuality.forecastReady,false)
  assert.match(s.dataQuality.freshnessReason,/stale|future|no_successful|failed/)
  h.db.close()
 }
})

test('QFR schema missing still permits verified records but denies forecasts',async()=>{
 const h=setup([])
 h.db.exec('DROP TABLE qfr_refresh_runs')
 const s=await h.snapshot()
 assert.equal(s.eligible.total,1)
 assert.equal(s.dataQuality.forecastReady,false)
 assert.equal(s.dataQuality.freshnessReason,'refresh_unavailable')
 h.db.close()
})
