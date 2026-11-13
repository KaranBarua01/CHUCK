import assert from 'node:assert/strict';
import test from 'node:test';
import worker,{inspectTransfer} from '../scripts/karan-coe-to-pm-one-shot-dev.js';
import {applyMappingMutation} from '../src/data/db/organization/store.js';

const TARGET='U0AVDCE4CNB',EMAIL='karan.b@insidejobsales.com',TOKEN='x'.repeat(48);
function fake({role='COE_ATL',team='COE',active=1,manager='U_COE_TL',
  accountOwners=[],subordinates=[],reporting=[],otherEmailOwner=false,
  missing=false,existingAudit=false}={}){
  const initial=missing?null:{
    member_id:TARGET,name:'Karan',email:EMAIL,team,role,
    manager_member_id:manager,active,created_at:'2026-09-01T00:00:00Z',
    updated_at:'2026-11-13T00:00:00Z',updated_by_member_id:'U_PREVIOUS'
  };
  let person=initial?{...initial}:null;
  let audit=existingAudit?{change_id:'ORG_KARAN_COE_TO_PM_20261114',
    entity_type:'person',entity_key:TARGET,action:'transfer',changed_by_member_id:TARGET}:null;
  let batches=0;
  const db={
    prepare(sql){
      return {sql,params:[],
        bind(...params){this.params=params;return this;},
        async first(){
          if(sql.includes('FROM org_people')&&sql.includes('WHERE member_id = ?'))
            return this.params[0]===TARGET?person:null;
          if(/FROM mapping_audit_log WHERE change_id\s*=\s*\?/.test(sql))return audit;
          throw Error('Unexpected first SQL '+sql.slice(0,95));
        },
        async all(){
          if(sql.includes('FROM account_team_mapping'))
            return {results:accountOwners};
          if(sql.includes('FROM org_people')&&sql.includes('WHERE manager_member_id = ?'))
            return {results:subordinates};
          if(sql.includes('FROM sdr_reporting_mapping')&&sql.includes('WHERE active=1'))
            return {results:reporting};
          if(sql.includes('FROM org_people')&&sql.includes('LOWER(TRIM(email))'))
            return {results:otherEmailOwner?[{member_id:'U_CONFLICT'}]:[]};
          if(sql.includes("WHERE active=1 AND role IN ('COE_ATL'"))
            return {results:[]};
          if(sql.includes('WHERE 0'))return {results:[]};
          throw Error('Unexpected all SQL '+sql.slice(0,95));
        }
      };
    },
    async batch(statements){
      batches++;
      let newPerson=person?{...person}:null;
      let newAudit=audit?{...audit}:null;
      for(const stmt of statements){
        if(stmt.sql.includes('UPDATE org_people')){
          assert.equal(stmt.params.at(-1),TARGET);
          newPerson={...newPerson,name:stmt.params[0],email:stmt.params[1],
            team:stmt.params[2],role:stmt.params[3],manager_member_id:stmt.params[4],
            active:stmt.params[5],updated_at:stmt.params[6],updated_by_member_id:stmt.params[7]};
        }else if(stmt.sql.includes('INSERT INTO org_people')){
          newPerson={member_id:stmt.params[0],name:stmt.params[1],
            email:stmt.params[2],team:stmt.params[3],role:stmt.params[4],
            manager_member_id:stmt.params[5],active:stmt.params[6]};
        }else if(stmt.sql.includes('UPDATE sdr_reporting_mapping')){
          // Compatibility projection for the former COE identity is a safe no-op.
          assert.equal(stmt.params.at(-1),TARGET);
        }else if(/INSERT(?: OR IGNORE)? INTO mapping_audit_log/.test(stmt.sql)){
          const [change_id,entity_type,entity_key,action,field_name,old_value,
            new_value,changed_by_member_id,changed_at]=stmt.params;
          newAudit={change_id,entity_type,entity_key,action,field_name,old_value,
            new_value,changed_by_member_id,changed_at};
        }else throw Error('Unexpected batch statement '+stmt.sql);
      }
      person=newPerson;audit=newAudit;
      return statements.map(()=>({meta:{changes:1}}));
    }
  };
  return {env:{CHUCK_DATA_DB:db,KARAN_TRANSFER_TOKEN:TOKEN,
  },
    get person(){return person},get audit(){return audit},get batches(){return batches}};
}
async function invoke(env,path,token=TOKEN){
  const req=new Request('http://127.0.0.1:8895/'+path,{
    method:'POST',headers:{'x-karan-transfer-token':token}});
  const res=await worker.fetch(req,env);
  const body=await res.text();
  let json={};try{json=JSON.parse(body)}catch{}
  return {status:res.status,json};
}
test('Preview is read-only and recognizes existing COE_ATL identity and manager',async()=>{
  const f=fake();
  const result=await invoke(f.env,'preview');
  assert.equal(result.status,200);
  assert.equal(result.json.preview.existing_role,'COE_ATL');
  assert.equal(result.json.preview.existing_team,'COE');
  assert.equal(result.json.preview.manager_assigned,true);
  assert.equal(result.json.preview.safe_to_transfer,true);
  assert.equal(result.json.changes,0);
  assert.equal(f.batches,0);
});
test('Transfer uses organization mutation, removes COE manager and records audited PM role',async()=>{
  const f=fake();
  const res=await invoke(f.env,'apply');
  assert.equal(res.status,200);
  assert.equal(res.json.audit_verified,true);
  assert.equal(res.json.updated,1);
  assert.equal(f.person.team,'APM');
  assert.equal(f.person.role,'PM');
  assert.equal(f.person.manager_member_id,null);
  assert.equal(f.person.active,1);
  assert.equal(f.audit.change_id,'ORG_KARAN_COE_TO_PM_20261114');
  assert.equal(f.audit.entity_key,TARGET);
  assert.equal(f.audit.changed_by_member_id,TARGET);
  assert.equal(f.batches,1);
  const again=await invoke(f.env,'apply');
  assert.equal(again.status,200);
  assert.equal(again.json.updated,0);
  assert.equal(f.batches,1);
});
test('Never promote while active COE account or APM owner assignment exists',async()=>{
  const f=fake({accountOwners:[{account:'Client A',coe_member_id:TARGET,active:1}]});
  const res=await invoke(f.env,'apply');
  assert.equal(res.status,409);
  assert.match(res.json.before.issues.join(','),/active_non_pm_account/);
  assert.equal(f.batches,0);
});
test('Never orphan active COE subordinate or leave active SDR compatibility references',async()=>{
  const f=fake({subordinates:[{member_id:'U_REPORT',active:1}],
    reporting:[{sdr_member_id:'U_SDR',atl_member_id:TARGET,active:1}]});
  const res=await invoke(f.env,'apply');
  assert.equal(res.status,409);
  assert.match(res.json.before.issues.join(','),/active_subordinates/);
  assert.match(res.json.before.issues.join(','),/active_sdr_manager_links/);
  assert.equal(f.batches,0);
});
test('Non-COE or inactive roles and mismatched email fail closed',async()=>{
  for(const current of [
    {role:'SDR',team:'SDR'},{active:0},
  ]){
    const f=fake(current);
    const res=await invoke(f.env,'apply');
    assert.equal(res.status,409);
    assert.equal(f.batches,0);
  }
  const x=fake({otherEmailOwner:true});
  assert.equal((await invoke(x.env,'apply')).status,409);
  assert.equal(x.batches,0);
});
test('Missing identity can be created as PM; existing PM is idempotent',async()=>{
  const absent=fake({missing:true});
  assert.equal((await invoke(absent.env,'apply')).status,200);
  assert.equal(absent.person.role,'PM');
  assert.equal(absent.person.team,'APM');
  const current=fake({role:'PM',team:'APM',manager:null});
  assert.equal((await invoke(current.env,'apply')).json.updated,0);
  assert.equal(current.batches,0);
});
test('Endpoint is authenticated and never accepts an arbitrary user ID',async()=>{
  const f=fake();
  assert.equal((await invoke(f.env,'apply','incorrect')).status,404);
  assert.equal((await invoke(f.env,'unknown')).status,404);
  assert.equal(f.batches,0);
  const preview=await inspectTransfer(f.env);
  assert.equal(preview.member_id,TARGET);
});

test('synthetic D1 adapter implements application organization transfer SQL',async()=>{
  const f=fake();
  const current=f.person;
  const before={member_id:TARGET,name:current.name,email:current.email,
    team:current.team,role:current.role,
    manager_member_id:current.manager_member_id,active:current.active};
  const after={...before,team:'APM',role:'PM',manager_member_id:'',active:1};
  const outcome=await applyMappingMutation(f.env,{
    change_id:'ORG_KARAN_COE_TO_PM_20261114',entity_type:'person',
    entity_key:TARGET,action:'transfer',before,after
  },{changedByMemberId:TARGET});
  assert.equal(outcome.status,'updated');
  assert.equal(f.person.role,'PM');
  assert.equal(f.audit.entity_key,TARGET);
});

test('Own stale SDR projection is automatically retired by audited PM transfer',async()=>{
  const f=fake({reporting:[{
    sdr_member_id:TARGET,atl_member_id:'U_OTHER_ATL',
    tl_member_id:'U_OTHER_TL',active:1
  }]});
  const preview=await invoke(f.env,'preview');
  assert.equal(preview.status,200);
  assert.equal(preview.json.preview.active_sdr_reporting_links,1);
  assert.equal(preview.json.preview.blocking_sdr_manager_links,0);
  assert.equal(preview.json.preview.own_sdr_projection_deactivated_on_transfer,true);
  assert.equal(preview.json.preview.safe_to_transfer,true);
  const applied=await invoke(f.env,'apply');
  assert.equal(applied.status,200);
  assert.equal(f.person.role,'PM');
});
