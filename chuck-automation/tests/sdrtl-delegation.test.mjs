import test from 'node:test'
import assert from 'node:assert/strict'
import {validateSdrtlChange} from '../src/features/admin/sdrtlDelegation.js'

const ACTOR={memberId:'U0AVCMQ7UK1',owner:false}
function db({inScope=true,managerValid=true,admin=false,inactiveInScope=inScope}={}){
 return {prepare(sql){return {bind(...values){return {async first(){
  if(sql.includes('FROM org_people p WHERE p.member_id'))return (sql.includes('p.active=1')?inScope:inactiveInScope)?{ok:1}:null
  if(sql.includes('lynx_otp_access_grants'))return admin?{admin:1}:null
  if(sql.includes('SELECT 1 AS ok FROM org_people WHERE member_id'))return managerValid?{ok:1}:null
  return null
 }}}}}}
}
const env=flags=>({CHUCK_DATA_DB:db(flags)})
const person={
 kind:'person.update',key:'U0SDRTARGET1',patch:{role:'ATL',manager_member_id:ACTOR.memberId}
}
const personPreview={
 before:{role:'SDR',team:'SDR',active:1},
 after:{role:'ATL',team:'SDR',active:1,manager_member_id:ACTOR.memberId}
}
test('verified department lead may update only current SDR/ATL reporting roles',async()=>{
 const allowed=await validateSdrtlChange(env(),ACTOR,person,personPreview)
 assert.equal(allowed.ok,true)
 const changedToTl=await validateSdrtlChange(env(),ACTOR,
  {...person,patch:{role:'TL'}},{...personPreview,after:{...personPreview.after,role:'TL'}})
 assert.equal(changedToTl.ok,false)
 const deactivated=await validateSdrtlChange(env(),ACTOR,
  {...person,patch:{active:0}},{...personPreview,after:{...personPreview.before,active:0}})
 assert.equal(deactivated.ok,true,'a department lead may deactivate a department SDR')
 const movedFromCoe=await validateSdrtlChange(env(),ACTOR,
  person,{before:{...personPreview.before,team:'COE'},after:personPreview.after})
 assert.equal(movedFromCoe.ok,false)
})
test('departmental role changes cannot escape the verified reporting tree',async()=>{
 assert.equal((await validateSdrtlChange(env({inScope:false}),ACTOR,person,personPreview)).ok,false)
 assert.equal((await validateSdrtlChange(env({managerValid:false}),ACTOR,person,personPreview)).ok,false)
 assert.equal((await validateSdrtlChange(env(),ACTOR,
  {...person,key:ACTOR.memberId},personPreview)).ok,false)
})
test('client create and SDR assignment cannot modify COE, PM, or unrelated owners',async()=>{
 const client={kind:'account.create',key:'New SDR Client',patch:{active:1,sdr_member_id:'U0SDRTARGET1'}}
 const preview={before:null,after:{active:1,sdr_member_id:'U0SDRTARGET1'}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,client,preview)).ok,true)
 assert.equal((await validateSdrtlChange(env({inScope:false}),ACTOR,client,preview)).ok,false)
 assert.equal((await validateSdrtlChange(env(),ACTOR,
  {...client,patch:{active:1,coe_member_id:'U0COEEMPLOY'}},preview)).ok,false)
 const update={kind:'account.update',key:'Existing SDR Client',patch:{sdr_member_id:null}}
 const updatePreview={before:{active:1},after:{active:1,sdr_member_id:null}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,update,updatePreview)).ok,true)
 assert.equal((await validateSdrtlChange(env(),ACTOR,
  {...update,patch:{active:0}},{before:{active:1,atl_member_id:'U0SDRATL123'},after:{active:0,atl_member_id:'U0SDRATL123'}})).ok,true,'department client may be deactivated')
 assert.equal((await validateSdrtlChange(env({inScope:false,inactiveInScope:false}),ACTOR,
  {...update,patch:{active:0}},{before:{active:1,atl_member_id:'U0OTHERATL1'},after:{active:0,atl_member_id:'U0OTHERATL1'}})).ok,false,'another department’s client is refused')
})

test('ATL assignment may change only inside verified departmental hierarchy',async()=>{
 const change={kind:'account.update',key:'Mapped Client',patch:{atl_member_id:'U0SDRATL123'}}
 const preview={before:{active:1,atl_member_id:null},
  after:{active:1,atl_member_id:'U0SDRATL123',sdr_member_id:null}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,change,preview)).ok,true)
 assert.equal((await validateSdrtlChange(env({inScope:false}),ACTOR,change,preview)).ok,false)
 const malicious={...change,patch:{atl_member_id:'U0SDRATL123',pm_member_id:'U0PMWANTED'}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,malicious,preview)).ok,false)
})

test('TL scope limits: never TLs, admins or Super Admins; reactivation only inside the department',async()=>{
 const reactivate={kind:'person.update',key:'U0SDRTARGET1',patch:{active:1}}
 const inactive={before:{role:'SDR',team:'SDR',active:0,manager_member_id:'U0SDRATL123'},after:{role:'SDR',team:'SDR',active:1,manager_member_id:'U0SDRATL123'}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,reactivate,inactive)).ok,true,'former department SDR may be reactivated')
 assert.equal((await validateSdrtlChange(env({inScope:true,inactiveInScope:false}),ACTOR,reactivate,inactive)).ok,false,'a former SDR of another department is refused')
 assert.equal((await validateSdrtlChange(env({managerValid:false}),ACTOR,reactivate,inactive)).ok,false,'reactivation needs an authorized active manager')
 const tl={kind:'person.update',key:'U0OTHERTL01',patch:{active:0}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,tl,{before:{role:'TL',team:'SDR',active:1},after:{role:'TL',team:'SDR',active:0}})).ok,false,'a TL is never a target')
 const sdrEdit={kind:'person.update',key:'U0SDRTARGET1',patch:{name:'Renamed SDR'}}
 const sdrPreview={before:{role:'SDR',team:'SDR',active:1,manager_member_id:'U0SDRATL123'},after:{role:'SDR',team:'SDR',active:1,manager_member_id:'U0SDRATL123',name:'Renamed SDR'}}
 assert.equal((await validateSdrtlChange(env(),ACTOR,sdrEdit,sdrPreview)).ok,true,'profile edit inside the department')
 assert.equal((await validateSdrtlChange(env({admin:true}),ACTOR,sdrEdit,sdrPreview)).ok,false,'an admin-grant holder is never a target')
 assert.equal((await validateSdrtlChange(env(),ACTOR,{...sdrEdit,key:'U0AVDCE4CNB'},sdrPreview)).ok,false,'a Super Admin identity is never a target')
 assert.equal((await validateSdrtlChange(env({inScope:false}),ACTOR,sdrEdit,sdrPreview)).ok,false,'outside the department is refused')
 assert.equal((await validateSdrtlChange(env(),ACTOR,{...sdrEdit,patch:{team:'COE'}},sdrPreview)).ok,false,'team is never editable')
})
