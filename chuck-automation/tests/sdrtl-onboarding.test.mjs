import test from 'node:test'
import assert from 'node:assert/strict'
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
