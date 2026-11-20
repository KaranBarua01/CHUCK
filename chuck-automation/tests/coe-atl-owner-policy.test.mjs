import test from 'node:test'
import assert from 'node:assert/strict'
import {
  accountFieldForRole as autoAccountField,
  incompatibleAccountOwnerships as autoIncompatible
} from '../src/universal/organization/roles.js'
import {
  accountFieldForRole as engineAccountField,
  incompatibleAccountOwnerships as engineIncompatible
} from '../../chuck-data-engine/src/universal/organization/roles.js'
import {validateAccountOwnerRole as validateAuto} from '../src/data/db/organization/store.js'
import {validateAccountOwnerRole as validateEngine} from '../../chuck-data-engine/src/data/db/organization/store.js'

const owner='U012345678A'
const accounts=Array.from({length:9},(_,i)=>({
  account:'Account '+(i+1),active:1,
  coe_member_id:owner,sdr_member_id:null,apm_member_id:null,pm_member_id:null
}))

for(const [worker,accountField,incompatible,validate] of [
  ['Automation',autoAccountField,autoIncompatible,validateAuto],
  ['Data Engine',engineAccountField,engineIncompatible,validateEngine]
]){
 test(worker+': COE ATL retains existing coe_member_id ownership, not a new owner field',()=>{
  assert.equal(accountField('COE'),'coe_member_id')
  assert.equal(accountField('COE_ATL'),'coe_member_id')
  assert.equal(accountField('COE_TL'),'')
  assert.deepEqual(incompatible(accounts,owner,'COE_ATL'),[])
  assert.deepEqual(incompatible(accounts,owner,'COE'),[])
  assert.equal(incompatible(accounts,owner,'PM').length,9)
  assert.equal(incompatible(accounts,owner,'COE_TL').length,9)
  assert.equal(incompatible(accounts,owner,null).length,9,'deactivation cannot retain accounts')
  assert.equal(incompatible(accounts,'U000000000X','PM').length,0,'only selected employee counts')
  assert.equal(incompatible(accounts,'','PM').length,0,'no empty identity matching')
 })

 test(worker+': changing a COE account to an active COE ATL is accepted; unrelated and inactive roles fail',async()=>{
  const rows={
   [owner]:{member_id:owner,name:'Verified COE ATL',team:'COE',role:'COE_ATL',active:1}
  }
  const env={CHUCK_DATA_DB:{
   prepare(sql){return {bind(id){return {async first(){
    assert.match(sql,/FROM (org_people|v_canonical_org_people_current)/)
    return rows[id]??null
   }}}}}
  }}
  assert.equal((await validate(env,'coe_member_id',owner)).ok,true)
  rows[owner].role='COE'
  assert.equal((await validate(env,'coe_member_id',owner)).ok,true)
  rows[owner].role='COE_TL'
  assert.equal((await validate(env,'coe_member_id',owner)).ok,false)
  rows[owner].role='PM'
  assert.equal((await validate(env,'pm_member_id',owner)).ok,true)
  assert.equal((await validate(env,'coe_member_id',owner)).ok,false)
  rows[owner].role='COE_ATL';rows[owner].active=0
  assert.equal((await validate(env,'coe_member_id',owner)).ok,false)
  assert.equal((await validate(env,'not_an_owner_field',owner)).ok,false)
 })
}
