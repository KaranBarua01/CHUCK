import test from 'node:test'
import assert from 'node:assert/strict'
import {
 parseAccessRoleChange,previewAccessRole,applyAccessRole
} from '../src/features/admin/accessRoles.js'

const OWNER='U0AVDCE4CNB',TL='U0C0000000X'
const NOW=Date.parse('2026-11-16T08:00:00.000Z')
const requestId='aabbccddaabbccddaabbccddaabbccdd'
const base={kind:'person.access',key:OWNER,patch:{access_role:'SUPER_ADMIN'},
 expectedUpdatedAt:null,reason:'Verified sole-owner access role grant'}
function make({member=OWNER,operational='COE_ATL',baseAdmin=false,
 fullAdmin=false,version=null,verified=true,active=true}={}){
 const sql=[],batched=[]
 let previousAudit=null
 const row={member_id:member,role:operational,active:active?1:0,
  public_id:'person-secure-id',otp_active:verified?1:0,
  verified_at_utc:verified?'2026-11-15T12:00:00Z':null,
  verified_by:verified?'human-resources':null,
  admin_granted:baseAdmin?'2026-11-15T00:00:00Z':null,
  admin_revoked:null,
  full_granted:fullAdmin?'2026-11-15T00:00:00Z':null,
  full_revoked:null,access_version:version}
 const exists=new Set(['lynx_admin_role_versions','lynx_otp_access_grants',
  'lynx_admin_full_grants','lynx_otp_identities','admin_event_log_v1',
  'mapping_audit_log','org_people'])
 const db={
  prepare(statement){
   sql.push(statement)
   return {
    sql:statement,args:[],
    bind(...args){this.args=args;return this},
    async first(){
     if(statement.includes('FROM admin_event_log_v1 WHERE request_id=?'))
      return previousAudit
     if(statement.includes('FROM org_people p LEFT JOIN lynx_otp_identities'))
      return row
     throw Error('Unexpected first SQL: '+statement)
    },
    async all(){
     if(statement.includes('FROM sqlite_master'))
      return {results:[...exists].map(name=>({name}))}
     throw Error('Unexpected all SQL: '+statement)
    }
   }
  },
  async batch(stmts){batched.push(stmts);return stmts.map(()=>({meta:{changes:1}}))}
 }
 const env={CHUCK_DATA_DB:db,CHUCK_LYNX_ADMIN_WRITES_ENABLED:'false',CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED:'false',
  CHUCK_SUPERADMIN_USER_IDS:OWNER}
 return {env,row,sql,batched,exists,
  previous(x){previousAudit=x}}
}
test('validator accepts only exact one-slot app role changes',()=>{
 assert(parseAccessRoleChange(base))
 for(const input of [
  {...base,patch:{access_role:'ADMIN',role:'TL'}},
  {...base,patch:{access_role:'TL'}},
  {...base,patch:{access_role:'ADMIN',other_role:'SUPER_ADMIN'}},
  {...base,patch:{access_role:'SUPER_ADMIN'},unexpected:'bad'},
  {...base,reason:'short'},
  {...base,expectedUpdatedAt:'invalid'},
  {...base,key:'not-slack-id'},
  {...base,patch:{access_role:'SUPER_ADMIN,ADMIN'}}
 ])assert.equal(parseAccessRoleChange(input),null)
})
test('preview returns exactly one existing operational and one app role without writes',async()=>{
 const m=make()
 const res=await previewAccessRole(m.env,base)
 assert.equal(res.status,200)
 const {before,after,differences}=res.body
 assert.deepEqual(before.roles,['COE_ATL'])
 assert.deepEqual(after.roles,['COE_ATL','SUPER_ADMIN'])
 assert.deepEqual(differences.access_role,{before:'NONE',after:'SUPER_ADMIN'})
 assert.equal(m.batched.length,0)
})
test('ADMIN remains a second role, not an organization role',async()=>{
 const m=make({member:TL,operational:'TL'})
 const changed={...base,key:TL,patch:{access_role:'ADMIN'}}
 const res=await previewAccessRole(m.env,changed)
 assert.equal(res.status,200)
 assert.deepEqual(res.body.after.roles,['TL','ADMIN'])
 assert.equal(m.row.role,'TL')
})
test('third person cannot receive Super Admin even if a mutation is attempted',async()=>{
 const m=make({member:TL,operational:'TL'})
 const res=await previewAccessRole(m.env,{...base,key:TL})
 assert.equal(res.status,403)
 assert.equal(m.batched.length,0)
})
test('revocation and incoherent state fail closed; no unverified OTP grant',async()=>{
 const missing=make({verified:false})
 assert.equal((await previewAccessRole(missing.env,base)).status,409)
 const current=make({baseAdmin:true,fullAdmin:true})
 assert.equal((await previewAccessRole(current.env,{...base,patch:{access_role:'ADMIN'}})).status,403)
 const invalid=make({fullAdmin:true,baseAdmin:false})
 assert.equal((await previewAccessRole(invalid.env,{...base,patch:{access_role:'ADMIN'}})).status,409)
})
test('stale version blocks the role transition',async()=>{
 const m=make({version:'2026-11-15T12:00:00.000Z'})
 assert.equal((await previewAccessRole(m.env,base)).status,409)
})
test('role commit is disabled by default',async()=>{
 const m=make()
 const res=await applyAccessRole(m.env,base,OWNER,requestId,NOW)
 assert.equal(res.status,503)
 assert.equal(m.batched.length,0)
})
test('approved Super Admin change commits CAS + audit + grants + session revoke in one batch',async()=>{
 const m=make()
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const res=await applyAccessRole(m.env,base,OWNER,requestId,NOW)
 assert.equal(res.status,200)
 assert.equal(res.body.applied,true)
 const statements=m.batched[0]
 assert.equal(statements.length,6)
 assert.match(statements[0].sql,/INSERT INTO lynx_admin_role_versions/)
 assert.match(statements[1].sql,/admin_event_log_v1/)
 assert.match(statements[1].sql,/changes\(\)/)
 assert.match(statements[2].sql,/INSERT INTO lynx_otp_access_grants/)
 assert.match(statements[3].sql,/INSERT INTO lynx_admin_full_grants/)
 assert.match(statements[4].sql,/UPDATE lynx_otp_sessions SET revoked_ms/)
 assert.match(statements[5].sql,/INSERT INTO mapping_audit_log/)
 assert.equal(statements.some(s=>/UPDATE org_people SET/.test(s.sql)),false)
 assert.deepEqual(res.body.roles,['COE_ATL','SUPER_ADMIN'])
})
test('granted admin role can be revoked but operational role stays unchanged',async()=>{
 const m=make({member:TL,operational:'TL',baseAdmin:true})
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const result=await applyAccessRole(m.env,{
  ...base,key:TL,patch:{access_role:'NONE'}
 },OWNER,requestId,NOW)
 assert.equal(result.status,200)
 const statements=m.batched[0]
 assert(statements.some(s=>/UPDATE lynx_admin_full_grants SET revoked_at_utc/.test(s.sql)))
 assert(statements.some(s=>/UPDATE lynx_otp_access_grants SET revoked_at_utc/.test(s.sql)))
 assert.equal(m.row.role,'TL')
})
test('unauthorized actor cannot commit a role mutation even with valid payload',async()=>{
 const m=make()
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true'
 const result=await applyAccessRole(m.env,base,TL,requestId,NOW)
 assert.equal(result.status,403)
 assert.equal(m.batched.length,0)
})

test('Humayun may be granted a separate LYNX Super Admin role only for the verified identity',async()=>{
 const second='U0BGWJ4LFBM',target={...base,key:second};
 const m=make({member:second,operational:'COE_ATL',baseAdmin:true});
 const preview=await previewAccessRole(m.env,target);
 assert.equal(preview.status,200);
 assert.deepEqual(preview.body.after.roles,['COE_ATL','SUPER_ADMIN']);
 assert.equal((await previewAccessRole(make({member:second,verified:false}).env,target)).status,409);
 m.env.CHUCK_LYNX_ADMIN_WRITES_ENABLED='true';m.env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED='true';
 assert.equal((await applyAccessRole(m.env,target,second,requestId,NOW)).status,403);
 assert.equal((await applyAccessRole(m.env,target,OWNER,requestId,NOW)).status,200);
 assert.equal(m.batched.length,1);
});
