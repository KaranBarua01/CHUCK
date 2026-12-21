import test from 'node:test'
import assert from 'node:assert/strict'
import {handleLynxAdminBridge,parseLynxBusinessInput} from '../src/features/admin/lynxBridge.js'
import {handleInsightsAccess,parseInsightsAccess} from '../src/features/admin/insightsAccess.js'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
const token='signed-bridge-secret-not-for-production-'.repeat(2)
const origin='https://chuck-automation.internal'
const NOW=Date.parse('2026-11-14T00:00:00Z')
const employee='U0AVDCE4CNB',second='U0BGWJ4LFBM'
const updated='2026-11-13T10:00:00Z'
const input={
 kind:'account.update',key:'Test Account',
 patch:{sagi_workspace_label:'Verified Workspace',active:0},
 expectedUpdatedAt:updated,reason:'Verified account deactivation and label correction'
}
function fake(){
 let allowed=true,fullAllowed=true;
 const sql=[],batches=[];
 const account={account:'Test Account',coe_member_id:null,sdr_member_id:null,
  apm_member_id:null,pm_member_id:null,sagi_workspace_label:'Previous Workspace',
  active:1,updated_at:updated,updated_by_member_id:null};
 const db={prepare(statement){
  sql.push(statement)
  return {bind(...args){
   const prepared={sql:statement,args}
   return {...prepared,
    async first(){
     if(statement.includes('FROM lynx_otp_identities i'))return allowed?{slack_member_id:args[1]}:null
     if(statement.includes('FROM lynx_admin_full_grants'))return fullAllowed?{permitted:1}:null
     if(statement.includes('FROM sqlite_master'))return {name:'admin_event_log_v1'}
     if(statement.includes('FROM admin_event_log_v1 WHERE request_id='))return null
     if(statement.includes('FROM v_canonical_admin_account_display_only WHERE account=?'))return args[0]==='Test Account'?account:null
     if(statement.includes('FROM account_team_mapping WHERE account=?'))return args[0]==='Test Account'?account:null
     if(statement.includes('FROM account_team_mapping WHERE lower(account)=lower(?)'))return null
     throw Error('Unexpected query: '+statement)
    },
    async all(){return {results:[]}}
   }
  }}
 },async batch(statements){
  batches.push(statements)
  return statements.map(()=>({meta:{changes:1}}))
 }}
 const env={CHUCK_LYNX_ADMIN_BRIDGE_ENABLED:'true',
  CHUCK_LYNX_ADMIN_WRITES_ENABLED:'false',CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED:'false',
  CHUCK_SUPERADMIN_USER_IDS:employee+','+second,
  LYNX_ADMIN_BRIDGE_TOKEN:token,CHUCK_DATA_DB:db}
 return {env,db,sql,batches,account,revoke:()=>{allowed=false},revokeFull:()=>{fullAllowed=false}}
}
function req(mode,body,secret=token){
 return new Request(origin+'/internal/lynx-admin/'+mode,{
  method:'POST',headers:{'Content-Type':'application/json','x-lynx-admin-internal':secret},
  body:JSON.stringify(body)
 })
}
const actor={publicId:'e-full-admin',actorMemberId:employee}
test('private bridge rejects absent or incorrect internal token before opening D1',async()=>{
 const m=fake()
 const bad=await handleLynxAdminBridge(req('preview',{...actor,input},'incorrect'),m.env)
 assert.equal(bad.status,404)
 assert.equal(m.sql.length,0)
})
test('verified business Admin can preview ordinary account edits without Super Admin allowlist',async()=>{
 const m=fake()
 const other={...actor,actorMemberId:'U0B0000000X'}
 const result=await handleLynxAdminBridge(req('preview',{...other,input}),m.env)
 assert.equal(result.status,200)
 assert.equal((await result.json()).applied,false)
 assert.equal(m.batches.length,0)
})
test('ordinary Admin cannot edit Super Admin protected identities or administrator privilege grants',async()=>{
 const m=fake()
 const other={...actor,actorMemberId:'U0B0000000X'}
 const specialPerson={kind:'person.update',key:employee,patch:{active:0},
  expectedUpdatedAt:updated,reason:'Human-approved status change review'}
 const roleGrant={kind:'person.access',key:second,patch:{access_role:'ADMIN'},
  expectedUpdatedAt:null,reason:'Attempted administrator grant modification'}
 const p=await handleLynxAdminBridge(req('preview',{...other,input:specialPerson}),m.env)
 const g=await handleLynxAdminBridge(req('preview',{...other,input:roleGrant}),m.env)
 assert.equal(p.status,403)
 assert.equal(g.status,403)
 assert.equal(m.batches.length,0)
})
test('the second explicitly approved Slack member can preview mappings',async()=>{
 const m=fake()
 const actor2={...actor,actorMemberId:second}
 const result=await handleLynxAdminBridge(req('preview',{...actor2,input}),m.env)
 assert.equal(result.status,200)
 assert.equal((await result.json()).applied,false)
 assert.equal(m.batches.length,0)
})
test('verified base Admin entitlement is checked again inside CHUCK',async()=>{
 const m=fake();m.revoke()
 const res=await handleLynxAdminBridge(req('preview',{...actor,input}),m.env)
 assert.equal(res.status,403)
 assert.equal(m.batches.length,0)
})
test('status and fine-grained account preview never write',async()=>{
 const m=fake()
 const status=await handleLynxAdminBridge(req('status',actor),m.env)
 assert.equal(status.status,200)
 assert.equal((await status.json()).writesEnabled,false)
 const v=await handleLynxAdminBridge(req('preview',{...actor,input}),m.env)
 assert.equal(v.status,200)
 const body=await v.json()
 assert.equal(body.differences.sagi_workspace_label.before,'Previous Workspace')
 assert.equal(body.differences.active.after,0)
 assert.equal(m.batches.length,0)
})
test('arbitrary SQL field injection, stale versions, and empty reasons fail',async()=>{
 const m=fake()
 for(const proposed of [
  {...input,patch:{updated_by_member_id:'evil'}},
  {...input,expectedUpdatedAt:'stale'},
  {...input,reason:'short'},
  {...input,patch:{active:'0'}}
 ]){
  const result=await handleLynxAdminBridge(req('preview',{...actor,input:proposed}),m.env)
  assert(result.status>=400)
 }
 assert.equal(m.batches.length,0)
})
test('ordinary base Admin cannot apply a business mutation even if global write flags are enabled',async()=>{
 const m=fake();
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';
 m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true';
 const other={...actor,actorMemberId:'U0B0000000X'};
 const res=await handleLynxAdminBridge(req('apply',{
  ...other,input,requestId:'11111111111111111111111111111111'
 }),m.env,{now:NOW});
 assert.equal(res.status,403);
 assert.equal(m.batches.length,0);
})
test('owner with missing independent full grant cannot apply even if flags are enabled',async()=>{
 const m=fake();
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';
 m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true';
 m.revokeFull();
 const res=await handleLynxAdminBridge(req('apply',{
  ...actor,input,requestId:'22222222222222222222222222222222'
 }),m.env,{now:NOW});
 assert.equal(res.status,403);
 assert.equal(m.batches.length,0);
})
test('commit is disabled by default even when actor has full grant',async()=>{
 const m=fake()
 const result=await handleLynxAdminBridge(req('apply',{
  ...actor,input,requestId:'0123456789abcdef0123456789abcdef'
 }),m.env,{now:NOW})
 assert.equal(result.status,503)
 assert.equal(m.batches.length,0)
})
test('approved commit batches CAS, CHECK(guard=1) audit and mapping history atomically',async()=>{
 const m=fake();m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const result=await handleLynxAdminBridge(req('apply',{
  ...actor,input,requestId:'0123456789abcdef0123456789abcdef'
 }),m.env,{now:NOW})
 assert.equal(result.status,200)
 assert.equal((await result.json()).applied,true)
 assert.equal(m.batches.length,1)
 const statements=m.batches[0]
 assert.equal(statements.length,3)
 assert.match(statements[0].sql,/UPDATE account_team_mapping/)
 assert.match(statements[0].sql,/WHERE account=\? AND updated_at IS \?/)
 assert.equal(statements[0].args.at(-1),updated)
 assert.match(statements[1].sql,/admin_event_log_v1/)
 assert.match(statements[1].sql,/changes\(\)/)
 assert.match(statements[2].sql,/INSERT INTO mapping_audit_log/)
})

function fakePerson(role,team,managerMemberId=null){
 const base=fake(),subject='U012345678C',manager='U012345678B'
 const records={
  [subject]:{
   member_id:subject,name:'Sample Employee',email:'sample@example.test',role,team,
   manager_member_id:managerMemberId,active:1,created_at:updated,updated_at:updated,
   updated_by_member_id:null
  },
  [manager]:{
   member_id:manager,name:'Verified Team Leader',email:'tl@example.test',role:'TL',team:'SDR',
   manager_member_id:null,active:1,created_at:updated,updated_at:updated,
   updated_by_member_id:null
  }
 }
 let dependencies=false
 const oldPrepare=base.db.prepare.bind(base.db)
 base.db.prepare=sql=>{
  if(/^\s*SELECT\b/i.test(sql)&&sql.includes('FROM org_people')&&/WHERE member_id\s*=\s*\?/.test(sql)){
   return {bind(memberId){return {async first(){return records[memberId]||null}}}}
  }
  if(sql.includes('FROM sqlite_master')&&sql.includes("name='lynx_qbo_record_grants'")){
   return {bind(){return {async first(){return null}}}}
  }
  if(sql.includes('FROM account_team_mapping')&&sql.includes('WHERE')){
   return {bind(){return {async all(){
    const count=typeof dependencies==='number'?dependencies:dependencies?1:0
    return {results:Array.from({length:count},(_,i)=>({
     account:'Owned Account '+i,coe_member_id:subject,sdr_member_id:null,
     apm_member_id:null,pm_member_id:null,active:1
    }))}
   }}}}
  }
  if(sql.includes('FROM org_people')&&sql.includes('manager_member_id = ?')){
   return {bind(){return {async all(){return {results:[]}}}}}
  }
  return oldPrepare(sql)
 }
 return {...base,subject,manager,records,setDependencies:v=>{dependencies=v}}
}
test('TL can become ATL only with verified TL manager and consistent team mapping',async()=>{
 const m=fakePerson('TL','SDR')
 const change={kind:'person.update',key:m.subject,
  patch:{role:'ATL',manager_member_id:m.manager},
  expectedUpdatedAt:updated,reason:'Approved promotion after leadership review'}
 const preview=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(preview.status,200)
 const view=await preview.json()
 assert.equal(view.before.role,'TL')
 assert.equal(view.after.role,'ATL')
 assert.equal(view.after.manager_member_id,m.manager)
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const commit=await handleLynxAdminBridge(req('apply',{
  ...actor,input:change,requestId:'abcdefabcdefabcdefabcdefabcdefab'
 }),m.env,{now:NOW})
 assert.equal(commit.status,200)
 const batch=m.batches[0]
 assert.match(batch[0].sql,/UPDATE org_people SET/)
 assert.match(batch[0].sql,/WHERE member_id=\? AND updated_at IS \?/)
 assert(batch.some(x=>/INSERT INTO admin_event_log_v1/.test(x.sql)))
 assert(batch.some(x=>/UPDATE sdr_reporting_mapping/.test(x.sql)))
})
test('COE can transfer to PM with no manager, but not while owning accounts',async()=>{
 const m=fakePerson('COE','COE','U0COEATLABC')
 const change={kind:'person.update',key:m.subject,
  patch:{role:'PM',manager_member_id:null},
  expectedUpdatedAt:updated,reason:'Verified cross-team move to program management'}
 const preview=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(preview.status,200)
 const view=await preview.json()
 assert.equal(view.after.team,'APM')
 assert.equal(view.after.role,'PM')
 m.setDependencies(true)
 const blocked=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(blocked.status,409)
})

test('COE to COE ATL promotion retains nine owned clients and writes only employee/audit records',async()=>{
 const m=fakePerson('COE','COE')
 m.records[m.manager].role='COE_TL'
 m.records[m.manager].team='COE'
 m.setDependencies(9)
 const change={kind:'person.update',key:m.subject,
  patch:{role:'COE_ATL',manager_member_id:m.manager},
  expectedUpdatedAt:updated,reason:'Approved COE ATL promotion retaining nine client accounts'}
 const preview=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(preview.status,200)
 const result=await preview.json()
 assert.equal(result.after.role,'COE_ATL')
 assert.equal(result.after.team,'COE')
 assert.equal(result.after.manager_member_id,m.manager)
 assert.deepEqual(Object.keys(result.differences).sort(),['manager_member_id','role'])
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true'
 m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const apply=await handleLynxAdminBridge(req('apply',{
  ...actor,input:change,requestId:'fedcbafedcbafedcbafedcbafedcbafe'
 }),m.env,{now:NOW})
 assert.equal(apply.status,200)
 const rows=m.batches[0]
 assert(rows.some(x=>/UPDATE org_people SET/.test(x.sql)))
 assert(rows.some(x=>/INSERT INTO admin_event_log_v1/.test(x.sql)))
 assert(rows.some(x=>/INSERT INTO mapping_audit_log/.test(x.sql)))
 assert(!rows.some(x=>/UPDATE account_team_mapping|INSERT INTO v_client_team_assignment_rows/.test(x.sql)),
   'promotion must never reassign or delete the nine account assignments')
})

test('COE transfer to COE TL cannot retain direct client ownership',async()=>{
 const m=fakePerson('COE','COE');m.setDependencies(9)
 const change={kind:'person.update',key:m.subject,
  patch:{role:'COE_TL',manager_member_id:null},
  expectedUpdatedAt:updated,reason:'Moving to COE team leadership without direct accounts'}
 const preview=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(preview.status,409)
 assert.match((await preview.json()).error,/incompatible active account owners/i)
})
test('deactivation never retains direct COE account ownership',async()=>{
 const m=fakePerson('COE_ATL','COE')
 m.records[m.manager].role='COE_TL';m.records[m.manager].team='COE'
 m.setDependencies(9)
 const change={kind:'person.update',key:m.subject,
  patch:{active:0},
  expectedUpdatedAt:updated,reason:'Requested employee deactivation after ownership handover'}
 const preview=await handleLynxAdminBridge(req('preview',{...actor,input:change}),m.env)
 assert.equal(preview.status,409)
 assert.match((await preview.json()).error,/incompatible active account owners/i)
})

test('CAN final: Admin preview uses canonical display and retains unresolved owner fields',async()=>{
 const m=fake();m.env.CHUCK_CANONICAL_ADMIN_READS_ENABLED='true'
 const result=await handleLynxAdminBridge(req('preview',{...actor,input}),m.env)
 assert.equal(result.status,200)
 const body=await result.json()
 assert.equal(body.before.sagi_workspace_label,'Previous Workspace')
 assert(m.sql.some(sql=>sql.includes('FROM v_canonical_admin_account_display_only')))
 assert(!m.sql.some(sql=>sql.includes('JOIN account_team_mapping')))
 assert.equal(m.batches.length,0)
});


test('authorized Add SDR requires enrollment confirmation and commits it with organization, audit and ordinary login',async t=>{
 const m=fakePerson('SDR','SDR')
 delete m.records[m.subject]
 m.records[m.manager].role='ATL'
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true'
 m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 m.env.CHUCK_CANONICAL_OPS_WRITES_ENABLED='true'
 m.env.SLACK_BOT_TOKEN='synthetic-only'
 const prepare=m.db.prepare.bind(m.db)
 const enrollments=new Map()
 m.db.prepare=sql=>{
  if(sql.includes('SELECT 1 AS existing FROM user_registry')||sql.includes('SELECT 1 AS existing FROM org_people WHERE lower(email)')){
   return {bind(){return {async first(){return null}}}}
  }
  if(sql.startsWith('INSERT INTO lynx_sdr_enrollment_challenges'))return {bind(...a){return {async run(){
   const [request_id,actor_member_id,member_id,payload_hash,code_mac,issued_ms,expires_ms]=a
   enrollments.set(request_id,{request_id,actor_member_id,member_id,payload_hash,code_mac,issued_ms,expires_ms,attempts_left:5,delivered:0})
   return {meta:{changes:1}}
  }}}}
  if(sql.startsWith('UPDATE lynx_sdr_enrollment_challenges SET delivered=1'))return {bind(id){return {async run(){enrollments.get(id).delivered=1;return {meta:{changes:1}}}}}}
  if(sql.startsWith('SELECT code_mac,attempts_left FROM lynx_sdr_enrollment_challenges'))return {bind(id,actor,member,hash,now){return {async first(){
   const row=enrollments.get(id)
   return row?.actor_member_id===actor&&row.member_id===member&&row.payload_hash===hash&&row.delivered===1&&row.expires_ms>now&&row.attempts_left>0?row:null
  }}}}
  if(sql.startsWith('DELETE FROM lynx_sdr_enrollment_challenges'))return {bind(){return {async run(){return {meta:{changes:0}}}}}}
  return prepare(sql)
 }
 const workEmail='new-sdr@example.test',team='T0123456789'
 let verified=false,syntheticCode=''
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
  if(String(url).includes('/users.info')){
   verified=true
   return Response.json({ok:true,user:{id:m.subject,team_id:team,deleted:false,profile:{}}})
  }
  if(String(url).endsWith('/conversations.open')){
   assert.equal(JSON.parse(opts.body).users,m.subject)
   return Response.json({ok:true,channel:{id:'DTEST123456',user:m.subject}})
  }
  if(String(url).endsWith('/chat.postMessage')){
   syntheticCode=JSON.parse(opts.body).text.match(/ENR-[A-HJ-NP-Z2-9]{8}/)[0]
   return Response.json({ok:true})
  }
  assert.match(String(url),/auth.test/)
  return Response.json({ok:true,team_id:team})
 })
 const change={kind:'person.create',key:m.subject,expectedUpdatedAt:null,
  patch:{name:'New Verified SDR',email:workEmail,manager_member_id:m.manager,joining_date:'2026-11-25'},
  reason:'Owner approved new SDR onboarding'}
 const requestId='abc123abc123abc123abc123abc123ab'
 const missing=await handleLynxAdminBridge(req('apply',{...actor,input:change,requestId}),m.env,{now:NOW})
 assert.equal(missing.status,400);assert.equal(m.batches.length,0)
 const sent=await handleLynxAdminBridge(req('enrollment-start',{...actor,input:change,requestId}),m.env,{now:NOW})
 const result=await sent.json()
 assert.equal(sent.status,200,JSON.stringify(result));assert.equal(result.enrollmentCodeSent,true)
 assert.ok(!JSON.stringify(result).includes(syntheticCode));assert.equal(m.batches.length,0)
 const res=await handleLynxAdminBridge(req('apply',{...actor,input:change,requestId,enrollmentCode:syntheticCode}),m.env,{now:NOW+1000})
 const body=await res.json()
 assert.equal(res.status,200,JSON.stringify(body));assert.equal(body.loginProvisioned,true);assert.equal(body.employeeEnrollmentConfirmed,true);assert.equal(verified,true)
 assert.equal(m.batches.length,1)
 const statements=m.batches[0],login=statements.findIndex(x=>x.sql.startsWith('INSERT INTO lynx_otp_identities'))
 assert.match(statements[0].sql,/UPDATE lynx_sdr_enrollment_challenges SET consumed_ms=/)
 assert.match(statements[1].sql,/changes\(\)/)
 assert.ok(login>statements.findIndex(x=>x.sql.startsWith('INSERT INTO org_people')))
 assert.ok(statements[login+1].sql.includes('changes()'))
 assert.ok(statements.some(x=>x.sql.includes('admin_event_log_v1')&&x.args.some(a=>typeof a==='string'&&a.includes('"employeeEnrollmentConfirmed":true'))))
 assert.ok(!JSON.stringify(statements).includes(syntheticCode))
 assert.ok(!statements.some(x=>/INSERT INTO lynx_(?:otp_access_grants|admin_full_grants|otp_sessions)/.test(x.sql)))
 t.mock.restoreAll()
 t.mock.method(globalThis,'fetch',async url=>String(url).includes('/users.info')?Response.json({ok:true,user:{id:'U0ZZZZZZZZZ',team_id:team,deleted:false,profile:{}}}):Response.json({ok:true,team_id:team}))
 const bad=await handleLynxAdminBridge(req('enrollment-start',{...actor,input:change,requestId:'def123def123def123def123def123de'}),m.env,{now:NOW})
 assert.equal(bad.status,409);assert.equal(m.batches.length,1)
})


test('missing login repair is unavailable to ordinary Admin and delegated SDR TL',async()=>{
 const m=fake()
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true'
 m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const input={kind:'person.login.repair',key:'U0ABCDEFGHI',patch:{},expectedUpdatedAt:'2026-11-25T10:00:00Z',reason:'Repair missing SDR login access'}
 const other={...actor,actorMemberId:'U0ZZZZZZZZZ'}
 for(const endpoint of ['preview','enrollment-start','apply']){
  const response=await handleLynxAdminBridge(req(endpoint,{...other,input,requestId:'abc123abc123abc123abc123abc123ab'}),m.env,{now:NOW})
  assert.equal(response.status,403)
 }
})

test('owner-only Insights override is versioned, scoped and atomically audited without changing employee records',async()=>{
 const sql=new DatabaseSync(':memory:')
 sql.exec("CREATE TABLE org_people(member_id TEXT PRIMARY KEY,name TEXT,role TEXT,team TEXT,manager_member_id TEXT,active INTEGER,updated_at TEXT); CREATE TABLE user_registry(user_id INTEGER PRIMARY KEY,slack_member_id TEXT,operational_active INTEGER,primary_role_code TEXT,operational_team TEXT); CREATE TABLE lynx_otp_identities(public_id TEXT PRIMARY KEY,slack_member_id TEXT,active INTEGER,verified_at_utc TEXT,verified_by TEXT); CREATE TABLE lynx_otp_access_grants(public_id TEXT,permission TEXT,revoked_at_utc TEXT); CREATE TABLE lynx_admin_full_grants(public_id TEXT,revoked_at_utc TEXT); CREATE TABLE lynx_admin_mapping_write_guard(request_id TEXT,step TEXT,guard INTEGER CHECK(guard=1),PRIMARY KEY(request_id,step)); CREATE TABLE admin_event_log_v1(event_id TEXT PRIMARY KEY,request_id TEXT,event_sequence INTEGER,actor_user_id INTEGER,actor_member_id TEXT,entity_type TEXT,entity_key TEXT,action TEXT,source_system TEXT,before_json TEXT,after_json TEXT,context_json TEXT,reason TEXT,recorded_at_utc TEXT,schema_version INTEGER,guard INTEGER CHECK(guard=1))")
 sql.exec(readFileSync(new URL('../migrations/lynx-insights-identity-access-20261125.sql',import.meta.url),'utf8'))
 const owner=employee,subject='U0ABCDEFGHI',atl='U0ATL123456',tl='U0TL1234567',stamp='2026-11-25T10:00:00.000Z'
 const directory=[[owner,'Owner','PM','APM',null],[subject,'Employee','SDR','SDR',atl],[atl,'Cluster North','ATL','SDR',tl]]
 for(let j=0;j<directory.length;j++){
  const [id,name,role,team,manager]=directory[j]
  sql.prepare('INSERT INTO org_people VALUES(?,?,?,?,?,1,?)').run(id,name,role,team,manager,stamp)
  sql.prepare('INSERT INTO user_registry VALUES(?,?,1,?,?)').run(j+1,id,role,team)
  sql.prepare('INSERT INTO lynx_otp_identities VALUES(?,?,1,?,?)').run('public-'+j,id,stamp,'synthetic')
 }
 sql.exec("INSERT INTO lynx_otp_access_grants VALUES('public-0','lynx.admin',NULL); INSERT INTO lynx_admin_full_grants VALUES('public-0',NULL)")
 const d1={
  prepare(q){return {bind(...args){
   return {
    async first(){return sql.prepare(q).get(...args)||null},
    async run(){return {meta:{changes:Number(sql.prepare(q).run(...args).changes)}}}
   }
  }}},
  async batch(stmts){sql.exec('BEGIN');try{for(const s of stmts)await s.run();sql.exec('COMMIT')}catch(e){sql.exec('ROLLBACK');throw e}}
 }
 const env={CHUCK_DATA_DB:d1,CHUCK_SUPERADMIN_USER_IDS:owner,CHUCK_LYNX_ADMIN_WRITES_ENABLED:'true',CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED:'true'}
 const change={kind:'person.insights.access',key:subject,patch:{scope:'CLUSTER',atl_member_id:atl},expectedUpdatedAt:null,reason:'Owner approved cluster Insights visibility'}
 const op={input:change,actor:owner,publicId:'public-0',requestId:'abc123abc123abc123abc123abc123ab',now:Date.parse(stamp)+1}
 const original=JSON.stringify(sql.prepare('SELECT * FROM org_people ORDER BY member_id').all())
 assert.equal(parseInsightsAccess({...change,patch:{scope:'ALL',atl_member_id:atl}}),null)
 assert.equal((await handleInsightsAccess(env,{...op,actor:subject,operation:'preview'})).status,403)
 assert.equal((await handleInsightsAccess(env,{...op,operation:'preview'})).status,200)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM lynx_insights_access_overrides').get().n,0)
 sql.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON admin_event_log_v1 BEGIN SELECT RAISE(ABORT,'test'); END")
 assert.equal((await handleInsightsAccess(env,{...op,operation:'apply'})).status,409)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM lynx_insights_access_overrides').get().n,0)
 sql.exec('DROP TRIGGER fail_audit')
 const applied=await handleInsightsAccess(env,{...op,operation:'apply'})
 assert.equal(applied.status,200,JSON.stringify(applied))
 assert.equal(sql.prepare('SELECT atl_member_id FROM lynx_insights_access_overrides').get().atl_member_id,atl)
 assert.equal(sql.prepare('SELECT action FROM admin_event_log_v1').get().action,change.kind)
 assert.equal((await handleInsightsAccess(env,{...op,operation:'apply'})).status,409)
 const revoke={...change,expectedUpdatedAt:applied.body.newVersion,patch:{scope:'NONE',atl_member_id:null},reason:'Owner revoked private Insights access'}
 const revoked=await handleInsightsAccess(env,{...op,input:revoke,operation:'apply',requestId:'def123def123def123def123def123de',now:op.now+1})
 assert.equal(revoked.status,200,JSON.stringify(revoked))
 assert.equal(sql.prepare('SELECT scope FROM lynx_insights_access_overrides').get().scope,'NONE')
 assert.equal(JSON.stringify(sql.prepare('SELECT * FROM org_people ORDER BY member_id').all()),original)
 assert.equal(sql.prepare('SELECT COUNT(*) n FROM lynx_otp_access_grants').get().n,1)
 sql.close()
})

test('second LYNX Super Admin needs independent live grant and cannot edit reserved identities',async()=>{
 const m=fake();
 m.env.CHUCK_SUPERADMIN_USER_IDS=employee;
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true';
 const actor2={...actor,actorMemberId:second};
 const grant=await handleLynxAdminBridge(req('apply',{...actor2,input,requestId:'abcd1234abcd1234abcd1234abcd1234'}),m.env,{now:NOW});
 assert.equal(grant.status,200);assert.equal(m.batches.length,1);
 const forbidden={kind:'person.update',key:employee,patch:{active:0},expectedUpdatedAt:updated,reason:'Attempt to deactivate reserved owner'};
 assert.equal((await handleLynxAdminBridge(req('preview',{...actor2,input:forbidden}),m.env)).status,403);
 const promote={kind:'person.access',key:second,patch:{access_role:'SUPER_ADMIN'},expectedUpdatedAt:null,reason:'Attempted self privilege grant'};
 assert.equal((await handleLynxAdminBridge(req('preview',{...actor2,input:promote}),m.env)).status,403);
 m.revokeFull();
 assert.equal((await handleLynxAdminBridge(req('apply',{...actor2,input,requestId:'01230123012301230123012301230123'}),m.env,{now:NOW})).status,403);
 assert.equal(m.batches.length,1);
});

test('account ATL and SDR fields pass signed parser for valid member IDs and clearing, not arbitrary values',()=>{
 const base={kind:'account.update',key:'Mapping fixture',expectedUpdatedAt:updated,reason:'Verified departmental owner assignment'};
 for(const field of ['atl_member_id','sdr_member_id']){
  for(const value of ['U012345678A',null]){
   const input={...base,patch:{[field]:value}};
   assert.deepEqual(parseLynxBusinessInput(input),input);
  }
  for(const value of ['',0,'0',false,'Employee Name',['U012345678A'],{id:'U012345678A'}]){
   assert.equal(parseLynxBusinessInput({...base,patch:{[field]:value}}),null);
  }
 }
 assert.equal(parseLynxBusinessInput({...base,kind:'person.update',key:'U012345678A',patch:{atl_member_id:'U012345678B'}}),null);
 assert.equal(parseLynxBusinessInput({...base,patch:{unknown_member_id:'U012345678A'}}),null);
});

test('signed department ATL assignment reaches scoped preview and guarded apply without changing other roles',async()=>{
 const m=fake(),atl='U012345678A',lead='U012345678L',sdr='U012345678S';
 Object.assign(m.account,{active:1,atl_member_id:null,atl_name:null});
 Object.assign(m.env,{CHUCK_LYNX_ADMIN_WRITES_ENABLED:'true',CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED:'true',CHUCK_CANONICAL_OPS_WRITES_ENABLED:'true',CHUCK_SDRTL_ADMIN_WRITES_ENABLED:'true'});
 let eligible=true,manager=atl;
 const original=m.db.prepare.bind(m.db);
 m.db.prepare=sql=>{
  if(sql.includes('FROM lynx_otp_identities i')&&sql.includes('JOIN user_registry u'))return {bind(){return {async first(){return {user_id:1002,team:'SDR',role:'TL',active:1}}}}};
  if(sql.includes("SELECT name,manager_member_id FROM org_people")&&sql.includes("role='ATL'"))return {bind(id){return {async first(){return id===atl?{name:'Fixture ATL',manager_member_id:lead}:null}}}};
  if(sql.includes("SELECT manager_member_id FROM org_people")&&sql.includes("role='SDR'"))return {bind(id){return {async first(){return id===sdr?{manager_member_id:manager}:null}}}};
  if(sql.includes('FROM org_people p WHERE p.member_id='))return {bind(){return {async first(){return eligible?{ok:1}:null}}}};
  return original(sql);
 };
 const principal={publicId:'fixture-lead',actorMemberId:lead};
 const input={kind:'account.update',key:'Test Account',patch:{atl_member_id:atl},expectedUpdatedAt:updated,reason:'Verified ATL account assignment'};
 const preview=()=>handleLynxAdminBridge(req('sdrtl-preview',{...principal,input}),m.env,{now:NOW});
 const p=await preview();assert.equal(p.status,200);const body=await p.json();
 assert.deepEqual(body.differences,{atl_member_id:{before:null,after:atl}});
 assert.equal(body.after.atl_name,'Fixture ATL');
 assert.equal(m.batches.length,0);
 eligible=false;assert.equal((await preview()).status,403);eligible=true;
 m.account.sdr_member_id=sdr;manager='U012345678B';
 assert.equal((await preview()).status,409);manager=atl;
 assert.equal((await preview()).status,200);m.account.sdr_member_id=null;
 const applied=await handleLynxAdminBridge(req('sdrtl-apply',{...principal,input,requestId:'1234567890abcdef1234567890abcdef'}),m.env,{now:NOW});
 assert.equal(applied.status,200);assert.equal((await applied.json()).applied,true);
 assert.equal(m.batches.length,1);
 const batch=m.batches[0];
 assert(batch.some(x=>x.sql.includes('INSERT INTO v_client_team_assignment_rows')&&x.args.includes('ATL')&&x.args.includes(atl)));
 assert(batch.some(x=>x.sql.includes('UPDATE account_team_mapping SET')&&x.args.includes(atl)));
 assert(batch.some(x=>x.sql.includes('INSERT INTO admin_event_log_v1')&&x.sql.includes('changes()=1')));
 assert(batch.some(x=>x.sql.includes('INSERT INTO mapping_audit_log')));
 m.account.atl_member_id=atl;m.account.atl_name='Fixture ATL';
 const clear=await handleLynxAdminBridge(req('sdrtl-preview',{...principal,input:{...input,patch:{atl_member_id:null}}}),m.env,{now:NOW});
 assert.equal(clear.status,200);assert.equal((await clear.json()).after.atl_name,null);
});

test('TL deactivation and reactivation from the People tab use the audited path; reactivation restores sign-in only',async()=>{
 const lead='U012345678L'
 const m=fakePerson('SDR','SDR')
 m.records[m.manager].role='ATL';m.records[m.manager].manager_member_id=lead
 m.records[m.subject].manager_member_id=m.manager
 Object.assign(m.env,{CHUCK_LYNX_ADMIN_WRITES_ENABLED:'true',CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED:'true',CHUCK_CANONICAL_OPS_WRITES_ENABLED:'true',CHUCK_SDRTL_ADMIN_WRITES_ENABLED:'true'})
 let inDepartment=true
 const original=m.db.prepare.bind(m.db)
 m.db.prepare=sql=>{
  if(sql.includes('FROM lynx_otp_identities i')&&sql.includes('JOIN user_registry u')&&sql.includes('org_people p'))return {bind(){return {async first(){return {user_id:1050,team:'SDR',role:'TL',active:1}}}}}
  if(sql.includes('FROM org_people p WHERE p.member_id='))return {bind(){return {async first(){return inDepartment?{ok:1}:null}}}}
  if(sql.includes("SELECT 1 AS ok FROM org_people WHERE member_id=?")&&sql.includes("role='ATL'"))return {bind(){return {async first(){return {ok:1}}}}}
  if(sql.includes('lynx_otp_access_grants g ON g.public_id=i.public_id'))return {bind(){return {async first(){return null}}}}
  return original(sql)
 }
 const principal={publicId:'fixture-tl',actorMemberId:lead}
 const deactivate={kind:'person.update',key:m.subject,patch:{active:0},expectedUpdatedAt:updated,reason:'LYNX People tab'}
 inDepartment=false
 assert.equal((await handleLynxAdminBridge(req('sdrtl-preview',{...principal,input:deactivate}),m.env,{now:NOW})).status,403,'outside the department is refused')
 inDepartment=true
 const applied=await handleLynxAdminBridge(req('sdrtl-apply',{...principal,input:deactivate,requestId:'abcdefabcdefabcdefabcdefabcdef01'}),m.env,{now:NOW})
 assert.equal(applied.status,200,await applied.clone().text())
 const batch=m.batches.at(-1)
 assert(batch.some(x=>x.sql.includes('INSERT INTO admin_event_log_v1')&&x.args.includes(lead)),'admin event records the TL as actor')
 assert(batch.some(x=>x.sql.includes('INSERT INTO mapping_audit_log')&&x.args.includes(lead)),'mapping audit records the TL as actor')
 assert(batch.some(x=>x.sql.includes('UPDATE lynx_otp_identities SET active=0')),'sign-in disabled on deactivation')
 assert(batch.some(x=>x.sql.includes('UPDATE sdr_call_allocation SET')),'allocation removal runs on deactivation')
 Object.assign(m.records[m.subject],{active:0,updated_at:'2026-12-21T10:00:00.000Z'})
 const reactivate={kind:'person.update',key:m.subject,patch:{active:1},expectedUpdatedAt:'2026-12-21T10:00:00.000Z',reason:'LYNX People tab'}
 const back=await handleLynxAdminBridge(req('sdrtl-apply',{...principal,input:reactivate,requestId:'abcdefabcdefabcdefabcdefabcdef02'}),m.env,{now:NOW})
 assert.equal(back.status,200,await back.clone().text())
 const again=m.batches.at(-1)
 assert(again.some(x=>x.sql.includes('UPDATE lynx_otp_identities SET active=1')&&x.args.includes(m.subject)),'reactivation restores the sign-in identity')
 assert(!again.some(x=>/lynx_admin_full_grants|lynx_otp_access_grants|lynx_qbo_record_grants/.test(x.sql)&&/SET revoked_at_utc=NULL/.test(x.sql)),'privileged grants stay revoked')
 assert(!again.some(x=>x.sql.includes('sdr_call_allocation')),'allocation is not restored')
 assert(again.some(x=>x.sql.includes('INSERT INTO admin_event_log_v1')&&x.args.includes(lead)))
})
