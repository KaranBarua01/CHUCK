import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readInsightsSnapshot,readInsightsRecord,servePrivateInsights} from '../src/features/management/qboInsights.js'
import {resolveInsightsIdentityScope} from '../src/features/management/qboInsightsAccess.js'
import {readFileSync} from 'node:fs'
const SECRET='S'.repeat(48)
function setup(integerIds=false){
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
 ].map((sql,index)=>integerIds?(index===0?sql.replace('id TEXT PRIMARY KEY','id INTEGER PRIMARY KEY'):sql.replace(/^(INSERT INTO qbo_records VALUES\()'(one|two|three|four|five)'/,(_,prefix,key)=>prefix+({one:261102001,two:261104001,three:261106001,four:261105001,five:261107001})[key])):sql).join(';'))
 db.exec("ALTER TABLE qbo_records ADD COLUMN refresh_run_id TEXT; ALTER TABLE qbo_records ADD COLUMN meeting_time TEXT; ALTER TABLE qbo_records ADD COLUMN time_zone TEXT; CREATE TABLE qbo_activity(response_id,qbo_type TEXT,pm_prospect_showed INTEGER,pm_client_showed INTEGER,pm_attempt_key TEXT)")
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
test('legacy password scopes and arbitrary inputs cannot retrieve private rows',async()=>{
 const h=setup()
 const post=body=>servePrivateInsights(new Request('https://chuck.internal/v1/private/qbo-insights',{method:'POST',headers:{'x-chuck-insights-token':SECRET},body:JSON.stringify(body)}),h.env)
 for(const scope of [{role:'admin'},{role:'atl',atl:'ATL North'},{role:'tl'}])
  assert.equal((await post({mode:'snapshot',...input,scope})).status,403)
 for(const body of [{mode:'snapshot',start:'2026-11-10',end:'2026-11-01',sessionHash:'a'.repeat(64)},
  {mode:'record',id:'one',sessionHash:'a'.repeat(64),sql:'SELECT * FROM qbo_records'},
  {mode:'access',sessionHash:'forged'}])
  assert.equal((await post(body)).status,400)
 assert.equal(h.selects.length,0);h.db.close()
})
test('live OTP session resolves owner, management, TL, ATL, ordinary employee, and explicit scopes without leaking other rows',async()=>{
 const h=setup(),db=h.db
 db.exec("CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,role TEXT,team TEXT,active INTEGER,manager_member_id TEXT); CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY,slack_member_id TEXT,operational_active INTEGER,primary_role_code TEXT,operational_team TEXT); CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,role TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT); CREATE TABLE lynx_otp_sessions(token_hash TEXT PRIMARY KEY,public_id TEXT,created_ms INTEGER,idle_expires_ms INTEGER,absolute_expires_ms INTEGER,revoked_ms INTEGER); CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT); CREATE TABLE lynx_admin_full_grants(public_id TEXT,revoked_at_utc TEXT); CREATE TABLE lynx_management_read_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT); CREATE TABLE user_reporting_lines(user_id INTEGER,manager_user_id INTEGER,relation_scope TEXT,effective_from_utc TEXT,effective_to_utc TEXT,evidence_status TEXT);")
 db.exec(readFileSync(new URL('../../chuck-automation/migrations/lynx-insights-identity-access-20261125.sql',import.meta.url),'utf8'))
 db.exec("ALTER TABLE sdr_reporting_mapping ADD COLUMN atl_member_id TEXT; UPDATE sdr_reporting_mapping SET sdr_member_id='USDR1111111',atl_member_id='UNORTH11111' WHERE sdr_member_id='U1'; UPDATE sdr_reporting_mapping SET atl_member_id='USOUTH11111' WHERE sdr_member_id='U2'")
 const now=Date.now(),owner='U0AVDCE4CNB'
 const identities=[
  [owner,'Owner','PM','APM',null,'management','a'],
  ['UNORTH11111','ATL North','ATL','SDR','UTL11111111','atl','b'],
  ['USOUTH11111','ATL South','ATL','SDR','UTL22222222','atl','c'],
  ['UTL11111111','TL One','TL','SDR',null,'tl','d'],
  ['UTL22222222','TL Two','TL','SDR',null,'tl','e'],
  ['USDR1111111','Ava Example','SDR','SDR','UNORTH11111','sdr','f'],
  ['UCOE1111111','COE Example','COE','COE',null,'management','1']
 ]
 for(const [member,name,role,team,manager,otp,code] of identities){
  db.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?)').run(member,name,role,team,1,manager)
  db.prepare('INSERT INTO user_registry VALUES(?,?,?,?,?)').run(identities.findIndex(x=>x[0]===member)+1,member,1,role,team)
  db.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,?,?,?,?)').run(code,member,otp,1,'verified','test')
  db.prepare('INSERT INTO lynx_otp_sessions VALUES(?,?,?,?,?,NULL)').run(code.repeat(64),code,now-1000,now+600000,now+600000)
 }
 db.exec("INSERT INTO lynx_otp_access_grants VALUES('a','lynx.admin',NULL); INSERT INTO lynx_admin_full_grants VALUES('a',NULL); INSERT INTO lynx_otp_identities VALUES('m','UMANAGER111','management',1,'verified','test'); INSERT INTO lynx_management_read_grants VALUES('m','lynx.read_all',NULL)")
 db.prepare('INSERT INTO lynx_otp_sessions VALUES(?,?,?,?,?,NULL)').run('2'.repeat(64),'m',now-1000,now+600000,now+600000)
 const post=(code,mode='snapshot',extra={})=>servePrivateInsights(new Request('https://chuck.internal/v1/private/qbo-insights',{method:'POST',headers:{'x-chuck-insights-token':SECRET},body:JSON.stringify({mode,sessionHash:code.repeat(64),...(mode==='snapshot'?input:{}),...extra})}),h.env)
 const snap=async code=>{const r=await post(code);assert.equal(r.status,200,await r.clone().text());return r.json()}
 assert.equal((await snap('a')).records.length,5)
 assert.equal((await snap('2')).records.length,5)
 assert.deepEqual((await snap('b')).records.map(x=>x.id).sort(),['five','one'])
 assert.deepEqual((await snap('d')).records.map(x=>x.id).sort(),['five','one'])
 assert.deepEqual((await snap('e')).records.map(x=>x.id).sort(),['four','two'])
 // SDR has the same snapshot and permitted record details as the ATL,
 // while the actual authenticated employee and operational role remain SDR.
 assert.deepEqual(await snap('f'),await snap('b'))
 assert.equal((await post('f','record',{id:'one'})).status,200)
 assert.equal((await post('f','record',{id:'four'})).status,404)
 assert.deepEqual(await (await post('f','access')).json(),await (await post('b','access')).json())
 // Changing one side of an assignment cannot leak either cluster.
 db.exec("UPDATE org_people SET manager_member_id='USOUTH11111' WHERE member_id='USDR1111111'")
 assert.equal((await post('f')).status,403)
 db.exec("UPDATE sdr_reporting_mapping SET atl_member_id='USOUTH11111',atl_name='ATL South' WHERE sdr_member_id='USDR1111111'")
 assert.deepEqual(await snap('f'),await snap('c'))
 assert.equal((await post('f','record',{id:'one'})).status,404)
 db.exec("UPDATE sdr_reporting_mapping SET active=0 WHERE sdr_member_id='USDR1111111'")
 assert.equal((await post('f')).status,403)
 db.exec("UPDATE org_people SET manager_member_id='UNORTH11111' WHERE member_id='USDR1111111'; UPDATE sdr_reporting_mapping SET active=1,atl_member_id='UNORTH11111',atl_name='ATL North' WHERE sdr_member_id='USDR1111111'")
 assert.deepEqual(await snap('f'),await snap('b'))
 // An ATL's individually granted company-wide permission is not
 // a grant to the entire team. The SDR keeps ordinary cluster scope.
 db.prepare('INSERT INTO lynx_insights_access_overrides VALUES(?,?,?,?,?,?,?)').run('b','UNORTH11111','ALL',null,'2026-11-25T12:00:00Z',owner,'atl-special-grant')
 assert.equal((await snap('b')).records.length,5)
 assert.deepEqual((await snap('f')).records.map(x=>x.id).sort(),['five','one'])
 db.exec("DELETE FROM lynx_insights_access_overrides WHERE public_id='b'")
 assert.equal((await post('1')).status,403) // storage management marker is NOT a grant
 assert.equal((await post('0')).status,403)
 assert.equal((await post('b','record',{id:'four'})).status,404)
 assert.equal((await post('b','record',{id:'one'})).status,200)
 assert.equal((await post('b','access')).status,200)
 db.prepare("INSERT INTO lynx_insights_access_overrides VALUES(?,?,?,?,?,?,?)").run('f','USDR1111111','CLUSTER','UNORTH11111','2026-11-25T12:00:00Z',owner,'testgrant')
 assert.deepEqual((await snap('f')).records.map(x=>x.id).sort(),['five','one'])
 assert.equal((await post('f','record',{id:'four'})).status,404)
 db.exec("UPDATE lynx_insights_access_overrides SET scope='NONE',atl_member_id=NULL WHERE public_id='f'")
 assert.equal((await post('f')).status,403)
 db.exec("UPDATE lynx_insights_access_overrides SET scope='ALL' WHERE public_id='f'")
 assert.equal((await snap('f')).records.length,5)
 db.exec("UPDATE lynx_insights_access_overrides SET scope='DEFAULT' WHERE public_id='f'")
 assert.deepEqual(await snap('f'),await snap('b'))
 db.exec("UPDATE org_people SET active=0 WHERE member_id='UNORTH11111'")
 assert.equal((await post('f')).status,403)
 assert.equal((await post('b')).status,403)
 db.exec("UPDATE org_people SET active=1 WHERE member_id='UNORTH11111'")
 assert.deepEqual(await snap('f'),await snap('b'))
 db.exec("UPDATE lynx_otp_sessions SET revoked_ms=1 WHERE public_id='b'")
 assert.equal((await post('b')).status,403)
 db.exec("UPDATE org_people SET active=0 WHERE member_id='USOUTH11111'")
 assert.equal((await post('c')).status,403)
 assert.equal((await post('e')).status,403)
 // A deactivated ATL's past records stay with the TL they reported to (dated line),
 // while the ATL's own login stays revoked. A still-active ATL who moved away does not.
 db.exec("INSERT INTO user_reporting_lines VALUES(3,5,'ATL_TL','2026-11-01T06:00:00Z','2026-12-10T17:00:00Z','VERIFIED'),(2,5,'ATL_TL','2026-11-01T06:00:00Z','2026-12-01T06:00:00Z','VERIFIED')")
 assert.deepEqual((await snap('e')).records.map(x=>x.id).sort(),['four','two'])
 assert.equal((await post('c')).status,403)
 assert.deepEqual((await snap('d')).records.map(x=>x.id).sort(),['five','one'])
 db.exec("UPDATE user_reporting_lines SET evidence_status='CONFLICT_REVIEW' WHERE user_id=3")
 assert.equal((await post('e')).status,403)
 db.exec("UPDATE user_reporting_lines SET evidence_status='VERIFIED' WHERE user_id=3")
 db.exec("UPDATE lynx_management_read_grants SET revoked_at_utc='now' WHERE public_id='m'")
 assert.equal((await post('2')).status,403)
 db.exec("UPDATE lynx_admin_full_grants SET revoked_at_utc='now' WHERE public_id='a'")
 assert.equal((await post('a')).status,403)
 h.db.close()
})

// Exercise the actual post-cutover SQLite storage type, not a TEXT mock.
test('integer Response IDs retain string API contract for snapshots, same-day sorting and record detail',async()=>{
 const h=setup(true)
 try{
  h.db.exec("UPDATE qbo_records SET achievement_date='2026-11-02' WHERE id=261107001")
  assert.equal(h.db.prepare('SELECT typeof(id) AS kind FROM qbo_records LIMIT 1').get().kind,'integer')
  const s=await readInsightsSnapshot(h.env,{...input,scope:{role:'admin'}})
  assert.equal(s.records.length,5)
  assert.equal(s.eligible.total,3)
  assert.ok(s.records.every(r=>typeof r.id==='string'))
  const sameDay=s.records.filter(r=>r.achievement_date==='2026-11-02').sort((a,b)=>b.id.localeCompare(a.id))
  assert.deepEqual(sameDay.map(r=>r.id),['261107001','261102001'])
  const detail=await readInsightsRecord(h.env,{scope:{role:'admin'},id:'261102001'})
  assert.equal(detail.id,'261102001')
  assert.equal(await readInsightsRecord(h.env,{scope:{role:'atl',atl:'ATL South'},id:'261102001'}),null)
 }finally{h.db.close()}
})

test('records carry needs_rescheduling for a current-attempt Show with the client absent',async()=>{
 const h=setup()
 h.db.exec("UPDATE qbo_records SET refresh_run_id='CHUCK_SLACK' WHERE id IN ('one','four'); INSERT INTO qbo_activity VALUES('four','Meeting',1,0,'rs-1'),('one','Meeting',1,1,'original')")
 const four=await readInsightsRecord(h.env,{scope:{role:'admin'},id:'four'}),one=await readInsightsRecord(h.env,{scope:{role:'admin'},id:'one'})
 assert.equal(four.needs_rescheduling,true);assert.equal(one.needs_rescheduling,false)
 const snap=await readInsightsSnapshot(h.env,{...input,scope:{role:'admin'}})
 assert.equal(snap.records.find(r=>r.id==='four').needs_rescheduling,true)
})
