import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readInsightsSnapshot,readInsightsRecord,servePrivateInsights} from '../src/features/management/qboInsights.js'
const SECRET='S'.repeat(48)
function setup(){
 const db=new DatabaseSync(':memory:')
 db.exec([
  'CREATE TABLE qbo_records(id TEXT PRIMARY KEY,record_type TEXT,qbo TEXT,email TEXT,account TEXT,atl TEXT,team_lead TEXT,achievement_date TEXT,booked_date TEXT,actual_date TEXT,approved TEXT,is_approved INTEGER,verdict TEXT,event TEXT,company_name TEXT,prospect_name TEXT,job_title TEXT,call_summary TEXT,updated_at TEXT)',
  'CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT,sdr_name TEXT,sdr_email TEXT,atl_name TEXT,tl_name TEXT,active INTEGER)',
  "INSERT INTO sdr_reporting_mapping VALUES('U1','Ava Example','ava@example.invalid','ATL North','TL One',1)",
  "INSERT INTO sdr_reporting_mapping VALUES('U2','Ben Example','ben@example.invalid','ATL South','TL One',1)",
  "INSERT INTO qbo_records VALUES('one','Meeting','Meeting','ava@example.invalid','Client A','ATL North','TL One','2026-11-02','2026-11-02','2026-11-15','Yes',1,'','', 'Company A','Prospect A','Manager','PRIVATE SUMMARY A','2026-11-03')",
  "INSERT INTO qbo_records VALUES('two','Meeting','Meeting','ben@example.invalid','Client B','ATL South','TL One','2026-11-04','2026-11-04','2026-11-18','No',0,'','', 'Company B','Prospect B','Engineer','PRIVATE SUMMARY B','2026-11-05')",
  "INSERT INTO qbo_records VALUES('three','NonMeeting','RFQ','ava@example.invalid','Client C',NULL,NULL,NULL,'2026-11-06','2026-11-06',NULL,0,'','', 'Company C','Prospect C','Buyer','PRIVATE SUMMARY C','2026-11-06')",
  "INSERT INTO qbo_records VALUES('four','Meeting','Meeting','ben@example.invalid','Client B','ATL South','TL One','2026-11-05','2026-11-05','2026-11-20','Yes',1,'','', 'Company B','Prospect B','Engineer','PRIVATE SUMMARY D','2026-11-07')",
  "INSERT INTO qbo_records VALUES('five','Meeting','Meeting','ava@example.invalid','Client A','ATL North','TL One','2026-11-07','2026-11-07','2026-11-25','',0,'','', 'Company A','Prospect A','Manager','PRIVATE SUMMARY E','2026-11-08')",
 ].join(';'))
 const selects=[]
 const d1={prepare(sql){
  selects.push(sql)
  const statement=db.prepare(sql)
  return {bind(...v){return {all:async()=>({results:statement.all(...v)}),first:async()=>statement.get(...v)}}}
 }}
 const env={CHUCK_DATA_DB:d1,CHUCK_QBO_INSIGHTS_ENABLED:'true',CHUCK_QBO_INSIGHTS_TOKEN:SECRET}
 return {db,env,selects}
}
const input={start:'2026-11-01',end:'2026-11-10',asOf:'2026-11-10'}
test('management can inspect records but totals exclude pending and rejected meetings',async()=>{
 const h=setup()
 const s=await readInsightsSnapshot(h.env,{...input,scope:{role:'admin'}})
 assert.equal(s.records.length,5)
 assert.equal(s.eligible.total,3)
 assert.equal(s.eligible.meetings,2)
 assert.equal(s.eligible.rfqs,1)
 assert.equal(s.approvals.pending,1)
 assert.equal(s.approvals.rejected,1)
 assert.equal(s.records.find(r=>r.id==='three').achievement_date,'2026-11-06')
 assert.equal(s.records.find(r=>r.id==='three').dateRecovered,true)
 assert.ok(s.records.every(r=>!('call_summary' in r)&&!('prospect_email' in r)))
 assert.deepEqual(s.crossClusters.map(c=>[c.atl,c.eligibleQbos]).sort(),[['ATL North',1],['ATL South',1]])
 assert.equal(s.mapping.unattributedAtlQbos,1)
 assert(h.selects.every(query=>query.trim().startsWith('SELECT')))
 h.db.close()
})
test('ATL can see own detailed rows and comparative totals but cannot see other-cluster names or details',async()=>{
 const h=setup()
 const s=await readInsightsSnapshot(h.env,{...input,scope:{role:'atl',atl:'ATL North'}})
 assert.deepEqual(s.records.map(r=>r.id).sort(),['five','one'])
 assert.equal(s.people.length,1)
 assert.equal(s.people[0].name,'Ava Example')
 assert.equal(s.crossClusters.find(c=>c.atl==='ATL South').eligibleQbos,1)
 assert.deepEqual(s.crossClusterDaily.filter(c=>c.atl==='ATL South').map(c=>[c.date,c.eligibleQbos]),[['2026-11-05',1]])
 assert.ok(s.crossClusterDaily.every(c=>!('client' in c)&&!('email' in c)&&!('responseIds' in c)))
 assert(!JSON.stringify(s).includes('Client B'))
 assert(!JSON.stringify(s).includes('Ben Example'))
 const unauthorized=await readInsightsRecord(h.env,{scope:{role:'atl',atl:'ATL North'},id:'four'})
 assert.equal(unauthorized,null)
 const authorized=await readInsightsRecord(h.env,{scope:{role:'atl',atl:'ATL North'},id:'one'})
 assert.equal(authorized.call_summary,null,'Known public pilot codes must not expose sensitive notes')
 h.env.CHUCK_QBO_CALL_SUMMARIES_ENABLED='true'
 const explicitlyAuthorized=await readInsightsRecord(h.env,{scope:{role:'atl',atl:'ATL North'},id:'one'})
 assert.equal(explicitlyAuthorized.call_summary,'PRIVATE SUMMARY A')
 h.db.close()
})
test('anonymous visitor cannot retrieve records or summaries from CHUCK private API',async()=>{
 const h=setup()
 for(const token of ['', 'wrong-token']){
  const r=await servePrivateInsights(new Request('https://chuck.internal/v1/private/qbo-insights',{method:'POST',headers:{'x-chuck-insights-token':token},body:JSON.stringify({mode:'snapshot',...input,scope:{role:'admin'}})}),h.env)
  assert.equal(r.status,404)
 }
 assert.equal(h.selects.length,0)
 const publicRequest=await servePrivateInsights(new Request('https://chuck.internal/v1/private/qbo-insights',{method:'POST',headers:{'x-chuck-insights-token':SECRET},body:JSON.stringify({mode:'snapshot',...input,scope:{role:'guest'}})}),h.env)
 assert.equal(publicRequest.status,403)
 assert.equal(h.selects.length,0)
 h.db.close()
})
test('deny invalid date, long range, unrecognized fields and unauthenticated record access before D1',async()=>{
 const h=setup()
 async function post(body){
  return servePrivateInsights(new Request('https://chuck.internal/v1/private/qbo-insights',{method:'POST',headers:{'x-chuck-insights-token':SECRET},body:JSON.stringify(body)}),h.env)
 }
 for(const body of [
  {mode:'snapshot',start:'2026-11-10',end:'2026-11-01',scope:{role:'admin'}},
  {mode:'snapshot',start:'2023-01-01',end:'2026-11-01',scope:{role:'admin'}},
  {mode:'snapshot',start:'2026-11-01',end:'2026-11-10',scope:{role:'atl'}},
  {mode:'record',id:'one',scope:{role:'atl',atl:'ATL North'},sql:'SELECT * FROM qbo_records'}
 ])assert.equal((await post(body)).status,400)
 assert.equal(h.selects.length,0)
 const r=await post({mode:'record',id:'two',scope:{role:'atl',atl:'ATL North'}})
 assert.equal(r.status,404)
 const good=await post({mode:'snapshot',...input,scope:{role:'admin'}})
 assert.equal(good.status,200)
 assert.equal((await good.json()).eligible.total,3)
 h.db.close()
})
