import test from 'node:test'
import assert from 'node:assert/strict'
import {handleLynxAdminBridge} from '../src/features/admin/lynxBridge.js'
const token='signed-bridge-secret-not-for-production-'.repeat(2)
const origin='https://chuck-data-engine.internal'
const NOW=Date.parse('2026-11-14T00:00:00Z')
const employee='U012345678A'
const updated='2026-11-13T10:00:00Z'
const input={
 kind:'account.update',key:'Test Account',
 patch:{sagi_workspace_label:'Verified Workspace',active:0},
 expectedUpdatedAt:updated,reason:'Verified account deactivation and label correction'
}
function fake(){
 let allowed=true;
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
     if(statement.includes('FROM lynx_otp_identities i'))return allowed?{slack_member_id:employee}:null
     if(statement.includes('FROM sqlite_master'))return {name:'lynx_admin_mapping_action_audit'}
     if(statement.includes('FROM lynx_admin_mapping_action_audit WHERE request_id='))return null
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
  CHUCK_LYNX_ADMIN_WRITES_ENABLED:'false',
  LYNX_ADMIN_BRIDGE_TOKEN:token,CHUCK_DATA_DB:db}
 return {env,db,sql,batches,account,revoke:()=>{allowed=false}}
}
function req(mode,body,secret=token){
 return new Request(origin+'/v1/private/lynx-admin/'+mode,{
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
test('full-admin D1 entitlement is checked again inside CHUCK',async()=>{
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
test('commit is disabled by default even when actor has full grant',async()=>{
 const m=fake()
 const result=await handleLynxAdminBridge(req('apply',{
  ...actor,input,requestId:'0123456789abcdef0123456789abcdef'
 }),m.env,{now:NOW})
 assert.equal(result.status,503)
 assert.equal(m.batches.length,0)
})
test('approved commit batches CAS, CHECK(guard=1) audit and mapping history atomically',async()=>{
 const m=fake();m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true'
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
 assert.match(statements[1].sql,/lynx_admin_mapping_action_audit/)
 assert.match(statements[1].sql,/changes\(\)/)
 assert.match(statements[2].sql,/INSERT INTO mapping_audit_log/)
})
