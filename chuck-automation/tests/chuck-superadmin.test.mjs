import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
  CHUCK_ADMIN_ROLE,isChuckSuperAdmin,isAdminUserAllowed,effectiveChuckRole
} from '../src/admin/permissions.js';
import {opsLiveRoleAllowed} from '../src/features/qbo-intake/opsMeetingUpdate.js';
import {permission as reschedulePermission} from '../src/features/qbo-intake/reschedule.js';
import {reviewPermission} from '../src/features/qbo-intake/approvalWorkflow.js';
import {decideQboMeeting} from '../src/features/qbo-intake/approvalStore.js';
import {parseMappingAdminCommand} from '../src/features/admin/mapping/commands.js';
import {canRunMappingAdminCommand} from '../src/features/admin/mappingAdmin.js';

const ADMIN='U0AVDCE4CNB',SECOND='U0BGWJ4LFBM',OTHER='U0B0000000X',LEGACY='U0C0000000X';
const people={
  [ADMIN]:{member_id:ADMIN,name:'Karan',email:'karan.b@insidejobsales.com',
    team:'COE',role:'COE_ATL',active:1},
  [OTHER]:{member_id:OTHER,name:'Other',team:'COE',role:'COE_ATL',active:1}
};
function fakeEnv({adminIds=ADMIN,active=1,legacyIds=''}={}){
  const lookup={...people,[ADMIN]:{...people[ADMIN],active}};
  const queries=[];
  const db={
    prepare(sql){
      const entry={sql,args:[],
        bind(...args){this.args=args;return this;},
        async first(){
          queries.push(this);
          if(sql.includes('FROM org_people'))return lookup[this.args[0]]||null;
          if(sql.includes('FROM sdr_reporting_mapping'))return null;
          throw Error('Unexpected query '+sql.slice(0,100));
        }
      };
      return entry;
    }
  };
  const env={
    CHUCK_SUPERADMIN_USER_IDS:adminIds,
    CHUCK_ADMIN_USER_IDS:legacyIds,
    CHUCK_DATA_DB:db,
    CHUCK_QBO_REVIEW_ENABLED:'true',
    CHUCK_QBO_COMPANY_ROLLOUT_ENABLED:'true',
    CHUCK_QBO_APPROVAL_CHANNEL_ID:'C0BLHNCKE78'
  };
  return {env,queries};
}
test('Only exact configured signed-Slack IDs receive explicit CHUCK_ADMIN privilege',()=>{
  const {env}=fakeEnv({legacyIds:LEGACY});
  assert.equal(CHUCK_ADMIN_ROLE,'CHUCK_ADMIN');
  assert.equal(isChuckSuperAdmin(env,ADMIN),true);
  assert.equal(isChuckSuperAdmin(env,SECOND),false,'another employee is not a Super Admin');
  assert.equal(isChuckSuperAdmin({...env,CHUCK_SUPERADMIN_USER_IDS:ADMIN+','+SECOND},SECOND),false,
    'runtime list cannot grant a second employee');
  assert.equal(isChuckSuperAdmin(env,OTHER),false);
  assert.equal(isChuckSuperAdmin({...env,CHUCK_SUPERADMIN_USER_IDS:ADMIN+','+SECOND+','+OTHER},OTHER),false,
   'adding an ID to the deployment list must not create a second Super Admin');
  assert.equal(isChuckSuperAdmin({...env,CHUCK_SUPERADMIN_USER_IDS:OTHER},OTHER),false,
   'owner-only Super Admin cannot be reassigned through configuration');
  assert.equal(isChuckSuperAdmin(env,ADMIN+'EXTRA'),false);
  assert.equal(isChuckSuperAdmin(env,'karan.b@insidejobsales.com'),false);
  assert.equal(isChuckSuperAdmin(env,'Karan'),false);
  assert.equal(isChuckSuperAdmin({...env,CHUCK_SUPERADMIN_USER_IDS:''},ADMIN),false);
  assert.equal(effectiveChuckRole(env,ADMIN,people[ADMIN]),'CHUCK_ADMIN');
  assert.equal(effectiveChuckRole({...env,CHUCK_SUPERADMIN_USER_IDS:''},ADMIN,people[ADMIN]),'COE_ATL');
  assert.equal(isAdminUserAllowed(env,ADMIN),true);
  assert.equal(isAdminUserAllowed(env,SECOND),false);
  assert.equal(isAdminUserAllowed(env,LEGACY),true,'legacy mapping users retain read-only and cancel access');
  assert.equal(isAdminUserAllowed(env,OTHER),false);
  assert.equal(isAdminUserAllowed({...env,CHUCK_ADMIN_USER_IDS:OTHER},OTHER),true,
    'legacy allowlist permits read-only mapping introspection, not writes');
  const repoConfig=readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(repoConfig,/"CHUCK_SUPERADMIN_USER_IDS"\s*:\s*"U0AVDCE4CNB"/);
});
test('CHUCK admin has operations access as an overlay; other COE employees do not',async()=>{
  const {env}=fakeEnv();
  assert.equal(await opsLiveRoleAllowed(env,ADMIN,'C0BHCU4DH4L'),true);
  assert.equal(await opsLiveRoleAllowed(env,OTHER,'C0BHCU4DH4L'),false);
  const p=await reschedulePermission(env,ADMIN);
  assert.equal(p.manager,true);
  assert.equal(p.allowed,true);
  assert.equal(p.role,'CHUCK_ADMIN');
  const unauthorized=await reschedulePermission(env,OTHER);
  assert.equal(unauthorized.allowed,false);
  assert.equal(unauthorized.manager,false);
});
test('Inactive admin identity cannot access operational commands',async()=>{
  const {env}=fakeEnv({active:0});
  assert.equal(await opsLiveRoleAllowed(env,ADMIN,'C0BHCU4DH4L'),false);
  const p=await reschedulePermission(env,ADMIN);
  assert.equal(p.allowed,false);
  const row={qbo_type:'Meeting',sdr_member_id:OTHER};
  assert.equal(await reviewPermission(env,ADMIN,row,'APPROVED'),false);
});
test('CHUCK admin may review other people but cannot approve or rate their own QBO',async()=>{
  const {env}=fakeEnv();
  const someoneElse={qbo_type:'Meeting',sdr_member_id:'U0B00000001',
    approval_status:'PENDING'};
  const own={...someoneElse,sdr_member_id:ADMIN};
  assert.equal(await reviewPermission(env,ADMIN,someoneElse,'APPROVED'),true);
  assert.equal(await reviewPermission(env,ADMIN,someoneElse,'RATED'),true);
  assert.equal(await reviewPermission(env,ADMIN,own,'APPROVED'),false);
  assert.equal(await reviewPermission(env,ADMIN,own,'REJECTED'),false);
  assert.equal(await reviewPermission(env,OTHER,someoneElse,'APPROVED'),false);
  assert.equal(await reviewPermission({...env,CHUCK_SUPERADMIN_USER_IDS:''},
    ADMIN,someoneElse,'APPROVED'),false);
  await assert.rejects(()=>decideQboMeeting(env,{
    row:own,actorId:ADMIN,actorRole:'CHUCK_ADMIN',decision:'APPROVED',
    rating:4,clientInvited:'NO'
  }),/cannot decide their own QBO/);
  await assert.rejects(()=>decideQboMeeting({...env,CHUCK_SUPERADMIN_USER_IDS:''},{
    row:someoneElse,actorId:ADMIN,actorRole:'CHUCK_ADMIN',decision:'APPROVED',
    rating:4,clientInvited:'NO'
  }),/authorized ATL\/TL or CHUCK administrator/);
});
test('Admin self-check command is recognized; operational role is not overwritten',()=>{
  assert.deepEqual(parseMappingAdminCommand('admin whoami'),{kind:'access-status'});
  assert.deepEqual(parseMappingAdminCommand('admin access'),{kind:'access-status'});
  assert.deepEqual(parseMappingAdminCommand('chuck admin status'),{kind:'access-status'});
  assert.equal(people[ADMIN].role,'COE_ATL');
  assert.equal(people[ADMIN].team,'COE');
});

test('TL, ATL and legacy Admin may inspect mapping but never change roles or records',()=>{
 const {env}=fakeEnv({legacyIds:OTHER})
 for(const kind of ['help','health','team-show','person-show','history','cancel']){
  assert.equal(canRunMappingAdminCommand(env,OTHER,kind),true)
 }
 for(const kind of ['person-promote','person-add','person-deactivate',
  'account-direct-change','account-owners-start','sdr-email-change','flow-done','']){
  assert.equal(canRunMappingAdminCommand(env,OTHER,kind),false)
  assert.equal(canRunMappingAdminCommand(env,ADMIN,kind),true)
 }
})
