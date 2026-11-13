// Owner-only, one-time transfer of a verified Slack identity from COE to PM.
// Never deployed to Cloudflare; invoked via ephemeral localhost-only Wrangler
// and remote CHUCK_DATA_DB. No arbitrary user IDs, SQL or role input.
import {
  getOrgPerson, getPersonDependencies, applyMappingMutation, getMappingDb
} from '../src/data/db/organization/store.js';

const TARGET='U0AVDCE4CNB';
const VERIFIED_EMAIL='karan.b@insidejobsales.com';
const VERIFIED_NAME='Karan';
const TARGET_TEAM='APM';
const TARGET_ROLE='PM';
const AUDIT_ID='ORG_KARAN_COE_TO_PM_20261114';
const actor=TARGET;
const trim=x=>String(x??'').trim();
const lower=x=>trim(x).toLowerCase();
const allowedBefore=new Set(['COE','COE_ATL','COE_TL','PM']);
const output=(data,status=200)=>new Response(JSON.stringify(data),{
  status,headers:{'content-type':'application/json','cache-control':'no-store'}
});

export async function inspectTransfer(env){
  const db=getMappingDb(env);
  const person=await getOrgPerson(env,TARGET);
  const deps=await getPersonDependencies(env,TARGET);
  const [sdr,otherEmail,audit,candidates]=await Promise.all([
    db.prepare('SELECT sdr_member_id,atl_member_id,tl_member_id,active FROM sdr_reporting_mapping '+
      'WHERE active=1 AND (sdr_member_id=? OR atl_member_id=? OR tl_member_id=?)')
      .bind(TARGET,TARGET,TARGET).all(),
    db.prepare('SELECT member_id FROM org_people WHERE LOWER(TRIM(email))=? AND member_id<>?')
      .bind(VERIFIED_EMAIL,TARGET).all(),
    db.prepare('SELECT change_id,entity_type,entity_key,action FROM mapping_audit_log WHERE change_id=?')
      .bind(AUDIT_ID).first(),
    db.prepare("SELECT member_id,name,team,role,manager_member_id FROM org_people "+
      "WHERE active=1 AND role IN ('COE_ATL','COE_TL','ATL','TL') "+
      "ORDER BY role,name COLLATE NOCASE,member_id LIMIT 80").all()
  ]);
  const allAccountRoles=(deps.accounts||[]).filter(a=>
    [a.coe_member_id,a.sdr_member_id,a.apm_member_id].some(x=>trim(x)===TARGET));
  const coeAccounts=allAccountRoles.filter(a=>trim(a.coe_member_id)===TARGET);
  const legacyLinks=(sdr.results||[]).filter(x=>Number(x.active)===1);
  // This user's own stale SDR compatibility row is safe to deactivate:
  // applyMappingMutation adds the PM identity and deactivates its SDR
  // projection in the same audited D1 batch. Links where the user is ATL/TL
  // for someone else are NOT safe to drop without reassigning that employee.
  const managerLinks=legacyLinks.filter(x=>
    trim(x.atl_member_id)===TARGET||trim(x.tl_member_id)===TARGET);
  const issues=[];
  if(person && !allowedBefore.has(person.role))issues.push('non_coe_role');
  if(person && lower(person.email)!==VERIFIED_EMAIL)issues.push('email_identity_conflict');
  if(person && Number(person.active)!==1)issues.push('inactive_person');
  if(person && !['COE','PM'].includes(person.team)&&person.role!=='PM')
    issues.push('unexpected_team');
  if(person && person.role==='PM'&&
      (person.team!=='APM'||trim(person.manager_member_id)!==''))
    issues.push('invalid_existing_pm');
  if((otherEmail.results||[]).length)issues.push('duplicate_email_other_member');
  if((deps.subordinates||[]).length)issues.push('active_subordinates_must_be_reassigned');
  if(allAccountRoles.length)issues.push('active_non_pm_account_assignments_must_be_reassigned');
  if(managerLinks.length)issues.push('active_sdr_manager_links_must_be_reassigned');
  if(audit&&!(audit.entity_type==='person'&&audit.entity_key===TARGET&&
      ['transfer','add'].includes(audit.action)))issues.push('audit_id_conflict');

  const alreadyPm=person?.role==='PM'&&person.team==='APM'&&
    Number(person.active)===1&&!trim(person.manager_member_id);
  return {
    member_id:TARGET,existing_role:person?.role||null,existing_team:person?.team||null,
    active:person?Number(person.active):null,
    manager_assigned:Boolean(trim(person?.manager_member_id)),
    accounts_coe_active:coeAccounts.length,
    account_assignments_other_than_pm:allAccountRoles.length,
    active_direct_reports:(deps.subordinates||[]).length,
    active_sdr_reporting_links:legacyLinks.length,
    blocking_sdr_manager_links:managerLinks.length,
    own_sdr_projection_deactivated_on_transfer:legacyLinks.some(x=>
      trim(x.sdr_member_id)===TARGET),
    duplicate_email_owners:(otherEmail.results||[]).length,
    audit_exists:Boolean(audit),
    already_pm:alreadyPm,
    safe_to_transfer:issues.length===0,
    issues,
    dependency_details:{
      direct_reports:(deps.subordinates||[]).map(x=>({
        member_id:x.member_id,name:x.name,team:x.team,role:x.role,
        current_manager:x.manager_member_id
      })),
      active_sdr_reporting_links:legacyLinks.map(x=>({
        sdr_member_id:x.sdr_member_id,atl_member_id:x.atl_member_id,
        tl_member_id:x.tl_member_id
      })),
      available_managers:(candidates.results||[]).map(x=>({
        member_id:x.member_id,name:x.name,team:x.team,role:x.role,
        manager_member_id:x.manager_member_id
      }))
    }
  };
}
export default {
  async fetch(request,env){
    const pathname=new URL(request.url).pathname;
    if(request.method!=='POST'||!['/preflight','/preview','/apply'].includes(pathname)||
      !env.KARAN_TRANSFER_TOKEN||env.KARAN_TRANSFER_TOKEN.length<32||
      request.headers.get('x-karan-transfer-token')!==env.KARAN_TRANSFER_TOKEN)
      return new Response('Not Found',{status:404});
    try{
      const db=getMappingDb(env);
      if(pathname==='/preflight'){
        await db.prepare('SELECT member_id FROM org_people WHERE 0').all();
        await db.prepare('SELECT account FROM account_team_mapping WHERE 0').all();
        await db.prepare('SELECT sdr_member_id FROM sdr_reporting_mapping WHERE 0').all();
        await db.prepare('SELECT change_id FROM mapping_audit_log WHERE 0').all();
        return output({ok:true,database:'injcoedb',read_only:true});
      }
      const before=await inspectTransfer(env);
      if(pathname==='/preview')return output({ok:true,database:'injcoedb',preview:before,changes:0});
      if(!before.safe_to_transfer)return output({
        ok:false,error:'dependencies_or_identity_conflict',before,changes:0},409);
      if(before.already_pm)return output({
        ok:true,database:'injcoedb',status:'already_pm',updated:0,after:before});
      const current=await getOrgPerson(env,TARGET);
      const beforeSnapshot=current?{
        member_id:current.member_id,name:current.name,email:current.email,
        team:current.team,role:current.role,
        manager_member_id:current.manager_member_id,active:current.active
      }:{};
      const after={
        member_id:TARGET,name:trim(current?.name)||VERIFIED_NAME,
        email:trim(current?.email)||VERIFIED_EMAIL,
        team:TARGET_TEAM,role:TARGET_ROLE,manager_member_id:'',active:1
      };
      const applied=await applyMappingMutation(env,{
        change_id:AUDIT_ID,
        entity_type:'person',entity_key:TARGET,
        action:current?'transfer':'add',before:beforeSnapshot,after
      },{changedByMemberId:actor});
      const afterState=await inspectTransfer(env);
      const audit=await db.prepare('SELECT change_id,entity_type,entity_key,action,changed_by_member_id '+
        'FROM mapping_audit_log WHERE change_id=?').bind(AUDIT_ID).first();
      if(!afterState.safe_to_transfer||!afterState.already_pm||
         !audit||audit.entity_type!=='person'||audit.entity_key!==TARGET||
         audit.changed_by_member_id!==actor)throw Error('post_transfer_verification_failed');
      return output({ok:true,database:'injcoedb',status:'transferred',
        updated:1,mutation_status:applied.status,after:afterState,audit_verified:true});
    }catch(error){
      // Distinguish failure without printing SQL or private personnel records.
      console.warn('One-shot CHUCK org transfer failed');
      return output({ok:false,error:'org_transfer_failed',changes:'unknown_verify_preview'},503);
    }
  }
};
