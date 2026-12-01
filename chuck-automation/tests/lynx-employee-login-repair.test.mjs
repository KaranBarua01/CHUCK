import test from 'node:test';
import assert from 'node:assert/strict';
import {employeeLoginStorageRole,verifyEmployeeSlackIdentity,verifySdrSlackIdentity,prepareEmployeeLoginStatements} from '../src/features/admin/sdrLoginProvisioning.js';
const roles={SDR:'SDR',ATL:'SDR',TL:'SDR',COE:'COE',COE_ATL:'COE',COE_TL:'COE',APM:'APM',PM:'APM'};
const member='U0ABCDEFGHI',actor='U0AVDCE4CNB';
const person=(role,team=roles[role])=>({member_id:member,role,team,active:1,email:'employee@example.test'});
const fetcher=async url=>({ok:true,json:async()=>url.includes('users.info')?{ok:true,user:{id:member,deleted:false,team_id:'TTEST'}}:{ok:true,team_id:'TTEST'}});
test('employee repair permits every canonical role without broadening SDR onboarding',async()=>{
 for(const role of Object.keys(roles)){
  const p=person(role),storage=['SDR','ATL','TL'].includes(role)?role.toLowerCase():'management';
  assert.equal(employeeLoginStorageRole(p),storage);
  const login=await verifyEmployeeSlackIdentity({SLACK_BOT_TOKEN:'test-only'},p,fetcher);
  assert.equal(login.ok,true);
  assert.equal((await verifySdrSlackIdentity({SLACK_BOT_TOKEN:'test-only'},p,fetcher)).ok,role==='SDR');
  const db={prepare:sql=>({bind:(...args)=>({sql,args})})};
  const statements=prepareEmployeeLoginStatements(db,{person:p,login,actor,requestId:'abc123abc123abc123abc123abc123ab',at:'2026-12-02T00:00:00Z'});
  assert.equal(statements.length,2);
  assert.match(statements[0].sql,/INSERT INTO lynx_otp_identities/);
  assert.doesNotMatch(statements.map(s=>s.sql).join(' '),/INSERT INTO (lynx_otp_access_grants|lynx_management_read_grants|lynx_admin_full_grants|lynx_otp_sessions)/);
  if(role!=='SDR')assert.equal(statements[0].args[1],storage);
 }
});
test('rejects inactive, invalid role and role-team mismatch',async()=>{
 for(const p of [{...person('PM'),active:0},person('PM','SDR'),person('ADMIN','APM')]){
  assert.equal(employeeLoginStorageRole(p),null);
  assert.equal((await verifyEmployeeSlackIdentity({SLACK_BOT_TOKEN:'test-only'},p,fetcher)).ok,false);
 }
});
