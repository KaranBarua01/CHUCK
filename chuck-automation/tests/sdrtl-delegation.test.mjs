import test from 'node:test'
import assert from 'node:assert/strict'
import {validateSdrtlChange} from '../src/features/admin/sdrtlDelegation.js'

const ACTOR={memberId:'U0AVCMQ7UK1',owner:false}
function db({inScope=true,managerValid=true}={}){
 return {prepare(sql){return {bind(...values){return {async first(){
  if(sql.includes('FROM org_people p WHERE p.member_id'))return inScope?{ok:1}:null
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
  {...person,patch:{active:0}},personPreview)
 assert.equal(deactivated.ok,false)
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
  {...update,patch:{active:0}},updatePreview)).ok,false)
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
