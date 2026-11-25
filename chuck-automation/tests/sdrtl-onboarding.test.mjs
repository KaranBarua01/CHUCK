import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {startSdrEnrollment,checkSdrEnrollment,consumeSdrEnrollmentStatements} from '../src/features/admin/sdrEnrollment.js'
import {verifySdrSlackIdentity,prepareSdrLoginStatements} from '../src/features/admin/sdrLoginProvisioning.js'
import {parseLynxBusinessInput} from '../src/features/admin/lynxBridge.js'
import {validateSdrtlChange} from '../src/features/admin/sdrtlDelegation.js'

const input=()=>({
 kind:'person.create',key:'U0ABCDEFGHI',expectedUpdatedAt:null,
 reason:'SDR onboarding through verified organization directory',
 patch:{name:'New SDR Employee',email:'new.sdr@insidejobsales.com',
  manager_member_id:'U0AVCMSH4G7',joining_date:'2026-11-20'}
})
test('SDR onboarding requires name, unique-shaped Slack member, email, manager and ISO join date',()=>{
 assert.equal(parseLynxBusinessInput(input())?.kind,'person.create')
 for(const patch of [
  {...input().patch,joining_date:'2026-02-30'},
  {...input().patch,joining_date:'20/11/2026'},
  {...input().patch,joining_date:'2026-11-20',role:'TL'},
  {...input().patch,email:null},
  {...input().patch,manager_member_id:null},
  {...input().patch,name:''},
  {...input().patch,email:'invalid'}
 ]){
  assert.equal(parseLynxBusinessInput({...input(),patch}),null)
 }
 assert.equal(parseLynxBusinessInput({...input(),key:'someone-else'}),null)
 assert.equal(parseLynxBusinessInput({...input(),expectedUpdatedAt:'old'}),null)
 assert.equal(parseLynxBusinessInput({...input(),kind:'person.access'}),null)
})
function db(managerAllowed=true){
 return {prepare(sql){return {bind(){return {async first(){
  if(sql.includes('SELECT 1 AS ok FROM org_people WHERE member_id=?'))
   return managerAllowed?{ok:1}:null
  return null
 }}}}}}
}
test('Pranil can add only SDR under an authorized ATL; no TL or COE elevation',async()=>{
 const actor={memberId:'U0AVCMQ7UK1',owner:false}
 const preview={before:null,after:{
  member_id:'U0ABCDEFGHI',name:'New SDR Employee',
  email:'new.sdr@insidejobsales.com',role:'SDR',team:'SDR',active:1,
  manager_member_id:'U0AVCMSH4G7',joining_date:'2026-11-20'}}
 const change={kind:'person.create',key:'U0ABCDEFGHI',patch:input().patch}
 assert.equal((await validateSdrtlChange({CHUCK_DATA_DB:db()},actor,change,preview)).ok,true)
 assert.equal((await validateSdrtlChange({CHUCK_DATA_DB:db(false)},actor,change,preview)).ok,false)
 assert.equal((await validateSdrtlChange({CHUCK_DATA_DB:db()},actor,change,{
  ...preview,after:{...preview.after,role:'ATL'}})).ok,false)
 assert.equal((await validateSdrtlChange({CHUCK_DATA_DB:db()},actor,{
  ...change,patch:{...change.patch,active:1}},preview)).ok,false)
 assert.equal((await validateSdrtlChange({CHUCK_DATA_DB:db()},actor,change,{
  ...preview,after:{...preview.after,team:'COE'}})).ok,false)
})


const onboardingPerson={member_id:'U0ABCDEFGHI',name:'New SDR Employee',email:'New.SDR@insidejobsales.com',role:'SDR',team:'SDR',active:1}
const workspace='T0123456789'
const slackUser={id:onboardingPerson.member_id,team_id:workspace,deleted:false,is_bot:false,profile:{email:'new.sdr@insidejobsales.com'}}
const verifiedEnv={SLACK_BOT_TOKEN:'synthetic-test-only'}
const fetchSlack=(user=slackUser,auth={ok:true,team_id:workspace})=>async url=>{
 if(url.startsWith('https://slack.com/api/users.info?')){
  assert.equal(new URL(url).searchParams.get('user'),onboardingPerson.member_id)
  return Response.json({ok:true,user})
 }
 assert.equal(url,'https://slack.com/api/auth.test')
 return Response.json(auth)
}
test('onboarding verifies exact internal Slack member and work email before provisioning',async()=>{
 const result=await verifySdrSlackIdentity(verifiedEnv,onboardingPerson,fetchSlack())
 assert.equal(result.ok,true);assert.match(result.publicId,/^[a-f0-9-]{36}$/)
 assert.equal(result.verification,'SLACK_USERS_INFO_EXACT_WORKSPACE_EMAIL')
 for(const user of [
  {...slackUser,id:'U0ZZZZZZZZZ'},
  {...slackUser,deleted:true},
  {...slackUser,is_bot:true},
  {...slackUser,is_stranger:true},
  {...slackUser,is_restricted:true},
  {...slackUser,team_id:'T9999999999'},
  {...slackUser,profile:{email:'different@insidejobsales.com'}},
  {...slackUser,profile:{}}
 ])assert.equal((await verifySdrSlackIdentity(verifiedEnv,onboardingPerson,fetchSlack(user))).ok,false)
 assert.equal((await verifySdrSlackIdentity({},onboardingPerson,fetchSlack())).status,503)
 assert.equal((await verifySdrSlackIdentity(verifiedEnv,onboardingPerson,async()=>{throw Error('outage')})).status,503)
 assert.equal((await verifySdrSlackIdentity(verifiedEnv,{...onboardingPerson,role:'ATL'},fetchSlack())).ok,false)
})
test('SDR login insert, guard, and employee creation are atomic; no grant, no session, no duplicate overwrite',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec("CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,email TEXT,role TEXT,team TEXT,active INTEGER,manager_member_id TEXT); CREATE TABLE sdr_reporting_mapping(sdr_member_id TEXT PRIMARY KEY,atl_member_id TEXT,atl_name TEXT,tl_name TEXT,active INTEGER); CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT UNIQUE,display_name TEXT,role TEXT CHECK(role='sdr'),sdr_email TEXT,atl_name TEXT,tl_name TEXT,active INTEGER,verified_by TEXT,verified_at_utc TEXT,updated_at_utc TEXT); CREATE TABLE lynx_admin_mapping_write_guard(request_id TEXT,step TEXT,guard INTEGER CHECK(guard=1),PRIMARY KEY(request_id,step)); CREATE TABLE lynx_otp_access_grants(public_id TEXT); CREATE TABLE lynx_admin_full_grants(public_id TEXT); CREATE TABLE lynx_otp_sessions(public_id TEXT)")
 const db={prepare(query){return {bind(...params){return {run(){return sql.prepare(query).run(...params)}}}}}}
 const login=await verifySdrSlackIdentity(verifiedEnv,onboardingPerson,fetchSlack())
 const actor='U0AVDCE4CNB',at='2026-11-25T12:00:00Z',requestId='synthetic-onboarding-1'
 const p=onboardingPerson
 const create=()=>sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,?,?)').run(p.member_id,p.name,p.email,p.role,p.team,p.active,'U0AVCMSH4G7')
 const reporting=()=>sql.prepare('INSERT INTO sdr_reporting_mapping VALUES(?,?,?,?,?)').run(p.member_id,'U0AVCMSH4G7','Test ATL','Test TL',1)
 const provision=()=>{for(const stmt of prepareSdrLoginStatements(db,{person:p,login,actor,requestId,at}))stmt.run()}
 const transaction=fn=>{sql.exec('BEGIN');try{fn();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}
 assert.throws(()=>transaction(()=>{create();provision()}),/CHECK/)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM org_people').get().n,0)
 transaction(()=>{create();reporting();provision()})
 const row=sql.prepare('SELECT * FROM lynx_otp_identities').get()
 assert.equal(row.public_id,login.publicId);assert.equal(row.role,'sdr');assert.equal(row.active,1)
 assert.equal(row.display_name,p.name);assert.equal(row.sdr_email,p.email);assert.equal(row.atl_name,'Test ATL')
 assert.equal(row.verified_by,login.verification+':'+actor)
 assert.throws(()=>transaction(provision),/UNIQUE/)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM lynx_otp_identities').get().n,1)
 for(const table of ['lynx_otp_access_grants','lynx_admin_full_grants','lynx_otp_sessions'])assert.equal(sql.prepare('SELECT COUNT(*) n FROM '+table).get().n,0)
 sql.close()
})


test('separate enrollment confirmation is scoped, expiring, rate limited, hashed, and consumed atomically',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec(readFileSync(new URL('../migrations/lynx-sdr-enrollment-20261125.sql',import.meta.url),'utf8'))
 sql.exec('CREATE TABLE lynx_admin_mapping_write_guard(request_id TEXT,step TEXT,guard INTEGER CHECK(guard=1),PRIMARY KEY(request_id,step)); CREATE TABLE business_registration(member_id TEXT PRIMARY KEY)')
 const db={prepare(q){return {bind(...args){return {
  async first(){return sql.prepare(q).get(...args)||null},
  async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
 }}}}}
 const env={...verifiedEnv,CHUCK_DATA_DB:db,LYNX_ADMIN_BRIDGE_TOKEN:'synthetic-only-bridge-secret'.repeat(3)}
 const person=onboardingPerson,actor='U0AVDCE4CNB',requestId='synthetic-enrollment-1',hash='a'.repeat(64),now=Date.parse('2026-11-25T12:00:00Z')
 let delivered='',recipient=''
 const fetcher=async(url,opts)=>{
  if(url.endsWith('/conversations.open')){
   recipient=JSON.parse(opts.body).users
   return Response.json({ok:true,channel:{id:'DTEST123456',user:person.member_id}})
  }
  if(url.endsWith('/chat.postMessage')){
   const message=JSON.parse(opts.body)
   assert.equal(message.channel,'DTEST123456')
   assert.match(message.text,/cannot sign in/)
   delivered=message.text.match(/ENR-[A-HJ-NP-Z2-9]{8}/)[0]
   return Response.json({ok:true})
  }
  return fetchSlack()(url)
 }
 const issue={person,actor,requestId,hash,now}
 const issued=await startSdrEnrollment(env,issue,fetcher)
 assert.equal(issued.status,200)
 assert.equal(recipient,person.member_id)
 assert.ok(!JSON.stringify(issued).includes(delivered))
 const row=sql.prepare('SELECT * FROM lynx_sdr_enrollment_challenges').get()
 assert.ok(!JSON.stringify(row).includes(delivered))
 assert.equal(row.delivered,1)
 assert.equal((await startSdrEnrollment(env,{...issue,requestId:'synthetic-enrollment-2',now:now+1000},fetcher)).status,429)
 const proof={requestId,actor,member:person.member_id,hash,code:delivered,now:now+1000}
 assert.equal((await checkSdrEnrollment(env,{...proof,code:'12345678'})).status,400)
 assert.equal((await checkSdrEnrollment(env,{...proof,actor:'U0123456789'})).status,409)
 assert.equal((await checkSdrEnrollment(env,{...proof,hash:'b'.repeat(64)})).status,409)
 assert.equal((await checkSdrEnrollment(env,{...proof,now:now+180001})).status,409)
 const wrong=delivered.slice(0,-1)+(delivered.endsWith('A')?'B':'A')
 assert.equal((await checkSdrEnrollment(env,{...proof,code:wrong})).status,409)
 assert.equal(sql.prepare('SELECT attempts_left FROM lynx_sdr_enrollment_challenges').get().attempts_left,4)
 const checked=await checkSdrEnrollment(env,proof);assert.equal(checked.status,200)
 sql.exec('BEGIN')
 for(const statement of consumeSdrEnrollmentStatements(db,{...proof,mac:checked.mac}))await statement.run()
 sql.exec('ROLLBACK')
 assert.equal(sql.prepare('SELECT consumed_ms FROM lynx_sdr_enrollment_challenges').get().consumed_ms,null)
 sql.exec('BEGIN')
 for(const statement of consumeSdrEnrollmentStatements(db,{...proof,mac:checked.mac}))await statement.run()
 sql.prepare('INSERT INTO business_registration VALUES(?)').run(person.member_id)
 sql.exec('COMMIT')
 assert.equal((await checkSdrEnrollment(env,proof)).status,409)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM business_registration').get().n,1)
 sql.close()
})
