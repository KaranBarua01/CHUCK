import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readPublicLeaderboard,servePublicLeaderboard} from '../src/features/management/publicLeaderboard.js'
const NOW=Date.parse('2026-11-12T06:00:00Z')
function setup(){
 const db=new DatabaseSync(':memory:')
 db.exec([
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,atl TEXT,team_lead TEXT,achievement_date TEXT,booked_date TEXT,approved TEXT,company_name TEXT,prospect_name TEXT,call_summary TEXT)',
  'CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT,sdr_name TEXT,sdr_email TEXT,atl_name TEXT,tl_name TEXT,active INTEGER)',
  'CREATE TABLE qfr_refresh_runs(status TEXT,started_at TEXT,completed_at TEXT)',
  "INSERT INTO sdr_reporting_mapping VALUES('1','Ava Example','ava@private.invalid','Karan P','TL',1)",
  "INSERT INTO sdr_reporting_mapping VALUES('2','Ben Example','ben@private.invalid','Karan H','TL',1)",
  "INSERT INTO sdr_reporting_mapping VALUES('3','Cara Example','cara@private.invalid','Karan P','TL',1)",
  "INSERT INTO qbo_records VALUES('a','Meeting','Meeting','ava@private.invalid','Karan P','TL','2026-11-10','2026-11-10','Yes','SECRET CLIENT A','PRIVATE PROSPECT','PRIVATE SUMMARY')",
  "INSERT INTO qbo_records VALUES('b','Meeting','Meeting','ava@private.invalid','Karan P','TL','2026-11-09','2026-11-09','No','SECRET CLIENT B','','')",
  "INSERT INTO qbo_records VALUES('c','Meeting','Meeting','ben@private.invalid','Karan H','TL','2026-11-10','2026-11-10','','SECRET CLIENT C','','')",
  "INSERT INTO qbo_records VALUES('d','NonMeeting','NDA','ben@private.invalid','Karan H','TL',NULL,'2026-11-10',NULL,'SECRET CLIENT D','','')",
  "INSERT INTO qbo_records VALUES('e','NonMeeting','RFQ',NULL,NULL,NULL,'2026-11-11','2026-11-11',NULL,'SECRET CLIENT E','','')",
  "INSERT INTO qbo_records VALUES('f','Meeting','Meeting',NULL,'Karan P','TL','2026-11-03','2026-11-03','Yes','SECRET CLIENT F','','')",
  "INSERT INTO qbo_records VALUES('g','Meeting','Meeting',NULL,NULL,NULL,NULL,'2026-08-12','Yes','SECRET CLIENT G','','')",
  "INSERT INTO qbo_records VALUES('h','Meeting','Meeting','ava@private.invalid','Karan P','TL','2026-11-18','2026-11-18','Yes','SECRET CLIENT H','','')",
  "INSERT INTO qbo_records VALUES('i','Meeting','Meeting','ava@private.invalid','Karan P','TL','2026-10-21','2026-10-21','Yes','SECRET CLIENT I','','')",
  "INSERT INTO qfr_refresh_runs VALUES('Success','2026-11-12T05:15:00Z','2026-11-12T05:20:00Z')"
 ].join(';'))
 const sql=[]
 const env={CHUCK_PUBLIC_QBO_LEADERBOARD_ENABLED:'true',CHUCK_DATA_DB:{prepare(query){
  sql.push(query)
  const stmt=db.prepare(query)
  return {bind(...values){return {all:async()=>({results:stmt.all(...values)})}}}
 }}}
 return {db,env,sql}
}
test('MTD approved Meetings + NDA + RFQ, with source ATL only and current month horizon',async()=>{
 const h=setup()
 const v=await readPublicLeaderboard(h.env,{nowMs:NOW})
 assert.equal(v.ok,true)
 assert.equal(v.month,'2026-11')
 assert.equal(v.asOf,'2026-11-12')
 assert.deepEqual(v.mtd,{total:4,meetings:2,ndas:1,rfqs:1})
 assert.equal(v.previousMonth.total,1)
 assert.equal(v.mapping.unattributedAtlQbos,1)
 assert.equal(v.mapping.unmappedSdrQbos,2)
 assert.deepEqual(v.atl.map(x=>[x.name,x.qbos]),[['Karan P',2],['Karan H',1]])
 assert.deepEqual(v.sdr.map(x=>[x.name,x.qbos]),[['Ava Example',1],['Ben Example',1]])
 assert.equal(v.atl[0].activeSdrs,2)
 assert.equal(v.atl[0].perActiveSdr,1)
 assert.equal(v.atl[1].activeSdrs,1)
 assert.equal(v.pace.forecastReady,true)
 assert(Number.isFinite(v.pace.projectedMonthEnd))
 assert(h.sql.every(s=>s.trim().startsWith('SELECT')))
 h.db.close()
})
test('public response contains only aggregate names and counts, never emails, record IDs, clients or notes',async()=>{
 const h=setup()
 const r=await servePublicLeaderboard(new Request('https://chuck.internal/v1/public/qbo-leaderboard'),h.env,{nowMs:NOW})
 assert.equal(r.status,200)
 const raw=await r.text()
 for(const secret of ['private.invalid','SECRET CLIENT','PRIVATE PROSPECT','PRIVATE SUMMARY','sdr_member_id','call_summary','company_name','prospect_name','"email"','"records"'])assert(!raw.includes(secret),secret)
 assert.equal(JSON.parse(raw).schema,'CHUCK_QBO_PUBLIC_LEADERBOARD/v1')
 h.db.close()
})
test('failed, missing or stale refresh blocks forecast but not verified actual counts',async()=>{
 for(const update of [
  "INSERT INTO qfr_refresh_runs VALUES('Failed','2026-11-12T05:30:00Z','2026-11-12T05:35:00Z')",
  'DELETE FROM qfr_refresh_runs',
  "UPDATE qfr_refresh_runs SET completed_at='2026-11-08T03:00:00Z'"
 ]){
  const h=setup()
  h.db.exec(update)
  const r=await readPublicLeaderboard(h.env,{nowMs:NOW})
  assert.equal(r.mtd.total,4)
  assert.equal(r.pace.forecastReady,false)
  assert.equal(r.pace.projectedMonthEnd,null)
  h.db.close()
 }
})
test('no historical ATL inference, even when SDR currently reports to an ATL',async()=>{
 const h=setup()
 h.db.exec("INSERT INTO qbo_records VALUES('j','Meeting','Meeting','ava@private.invalid',NULL,NULL,'2026-11-11','2026-11-11','Yes',NULL,NULL,NULL)")
 const v=await readPublicLeaderboard(h.env,{nowMs:NOW})
 assert.equal(v.mtd.total,5)
 assert.equal(v.mapping.unattributedAtlQbos,2)
 assert.equal(v.atl[0].qbos,2)
 assert.equal(v.sdr.find(x=>x.name==='Ava Example').qbos,2)
 h.db.close()
})
test('deny unsupported methods and input values; no D1 query before validation',async()=>{
 const h=setup()
 for(const [url,method] of [
  ['https://chuck.internal/v1/public/qbo-leaderboard?scope=admin','GET'],
  ['https://chuck.internal/v1/public/qbo-leaderboard?email=ava','GET'],
  ['https://chuck.internal/v1/public/qbo-leaderboard','POST']
 ]){
  const r=await servePublicLeaderboard(new Request(url,{method}),h.env,{nowMs:NOW})
  assert([400,405].includes(r.status))
 }
 assert.equal(h.sql.length,0)
 h.db.close()
})

test('named SDR receiving RFQ has a numeric RFQ count and overall conservation',async()=>{
 const h=setup()
 h.db.exec("INSERT INTO qbo_records VALUES('rfq-named','NonMeeting','RFQ','ava@private.invalid','Karan P','TL','2026-11-11','2026-11-11',NULL,NULL,NULL,NULL)")
 const v=await readPublicLeaderboard(h.env,{nowMs:NOW})
 assert.equal(v.mtd.total,5)
 assert.equal(v.mtd.rfqs,2)
 assert.equal(v.sdr.find(x=>x.name==='Ava Example').rfqs,1)
 assert.equal(v.atl.reduce((n,x)=>n+x.qbos,0)+v.mapping.unattributedAtlQbos,v.mtd.total)
 assert.equal(v.sdr.reduce((n,x)=>n+x.qbos,0)+v.mapping.unmappedSdrQbos,v.mtd.total)
 h.db.close()
})
test('two different SDR emails with the same verified name are ranked separately',async()=>{
 const h=setup()
 h.db.exec([
  "INSERT INTO sdr_reporting_mapping VALUES('4','Ava Example','other@private.invalid','Karan P','TL',1)",
  "INSERT INTO qbo_records VALUES('other-person','Meeting','Meeting','other@private.invalid','Karan P','TL','2026-11-11','2026-11-11','Yes',NULL,NULL,NULL)"
 ].join(';'))
 const v=await readPublicLeaderboard(h.env,{nowMs:NOW})
 assert.equal(v.sdr.filter(x=>x.name==='Ava Example').length,2)
 assert.equal(v.sdr.filter(x=>x.name==='Ava Example').reduce((n,x)=>n+x.qbos,0),2)
 h.db.close()
})
