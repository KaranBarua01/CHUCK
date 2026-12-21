/**
 * Narrow SDR TL department delegation. No Super Admin equivalence is created.
 * Any verified active SDR TL acts only inside their own department: their ATLs,
 * those ATLs' SDRs and the clients those ATLs or SDRs own. Never on TLs, admins
 * or Super Admins.
 * All checks use verified Slack identity and authoritative org/registry rows.
 * The shared lynxBridge still performs full business validation and audited
 * canonical+legacy transactions after these additional scope checks.
 */
import {isChuckSuperAdmin,LYNX_APPROVED_SUPERADMINS} from '../../admin/permissions.js';

const toText=value=>typeof value==='string'?value:'';
const pass=()=>({ok:true});
const deny=(reason)=>({ok:false,reason});

export async function sdrtlActor(env,publicId,actorMemberId){
 const db=env.CHUCK_DATA_DB;
 try{
  const person=await db.prepare(
   'SELECT u.user_id,p.team,p.role,p.active FROM lynx_otp_identities i '+
   'JOIN user_registry u ON u.slack_member_id=i.slack_member_id '+
   'JOIN org_people p ON p.member_id=u.slack_member_id '+
   'WHERE i.public_id=? AND i.slack_member_id=? AND i.active=1 '+
   'AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 '+
   'AND p.active=1 AND u.operational_active=1 LIMIT 1'
  ).bind(publicId,actorMemberId).first();
  if(!person)return null;
  if(isChuckSuperAdmin(env,actorMemberId)){
   const full=await db.prepare(
    'SELECT 1 AS ok FROM lynx_admin_full_grants g '+
    'JOIN lynx_otp_access_grants a ON a.public_id=g.public_id '+
    "AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL "+
    'WHERE g.public_id=? AND g.revoked_at_utc IS NULL LIMIT 1'
   ).bind(publicId).first();
   if(full)return {memberId:actorMemberId,owner:true};
  }
  if(person.team==='SDR'&&person.role==='TL')return {memberId:actorMemberId,owner:false};
  return null;
 }catch{return null}
}
// includeInactive: a deactivated SDR or ATL still belongs to the department their
// recorded manager chain leads to, so the TL can reactivate them.
async function inDepartment(db,subject,lead,owner,includeInactive=false){
 const active=includeInactive?'':' AND p.active=1';
 if(owner){
  return !!await db.prepare(
   "SELECT 1 AS ok FROM org_people p WHERE p.member_id=? AND p.team='SDR' "+
   "AND p.role IN ('SDR','ATL')"+active+" LIMIT 1"
  ).bind(subject).first();
 }
 const atlActive=includeInactive?'':' AND a.active=1';
 return !!await db.prepare(
  "SELECT 1 AS ok FROM org_people p WHERE p.member_id=? "+
  "AND p.team='SDR'"+active+" AND ("+
  "(p.role='ATL' AND p.manager_member_id=?) OR "+
  "(p.role='SDR' AND EXISTS(SELECT 1 FROM org_people a "+
  "WHERE a.member_id=p.manager_member_id AND a.role='ATL'"+atlActive+" "+
  "AND a.team='SDR' AND a.manager_member_id=?))) LIMIT 1"
 ).bind(subject,lead,lead).first();
}
async function protectedIdentity(env,db,member){
 if(isChuckSuperAdmin(env,member)||LYNX_APPROVED_SUPERADMINS.includes(member))return true;
 return !!await db.prepare(
  "SELECT 1 AS admin FROM lynx_otp_identities i JOIN lynx_otp_access_grants g ON g.public_id=i.public_id "+
  "WHERE i.slack_member_id=? AND g.permission='lynx.admin' AND g.revoked_at_utc IS NULL LIMIT 1"
 ).bind(member).first();
}
async function allowedNewManager(db,role,manager,lead,owner){
 if(!manager)return false;
 if(role==='ATL'){
  const sql=owner?
   "SELECT 1 AS ok FROM org_people WHERE member_id=? AND team='SDR' AND role='TL' AND active=1":
   "SELECT 1 AS ok FROM org_people WHERE member_id=? AND team='SDR' AND role='TL' AND active=1 AND member_id=?";
  const args=owner?[manager]:[manager,lead];
  return !!await db.prepare(sql).bind(...args).first();
 }
 if(role==='SDR'){
  const sql=owner?
   "SELECT 1 AS ok FROM org_people WHERE member_id=? AND team='SDR' AND role='ATL' AND active=1":
   "SELECT 1 AS ok FROM org_people WHERE member_id=? AND team='SDR' AND role='ATL' AND active=1 AND manager_member_id=?";
  const args=owner?[manager]:[manager,lead];
  return !!await db.prepare(sql).bind(...args).first();
 }
 return false;
}
export async function validateSdrtlChange(env,actor,input,preview){
 const db=env.CHUCK_DATA_DB;
 const {kind,key,patch}=input;
 if(!preview?.after||!patch)return deny('Validated administrative preview required');
 const fields=Object.keys(patch);
 if(kind==='person.create'){
  const expected=['name','email','manager_member_id','joining_date'];
  if(fields.length!==expected.length||expected.some(f=>!fields.includes(f))||
   preview.before!==null||preview.after.role!=='SDR'||
   preview.after.team!=='SDR'||Number(preview.after.active)!==1)
   return deny('Only a new active SDR may be created; no other role or field is authorized');
  if(!await allowedNewManager(db,'SDR',preview.after.manager_member_id,
     actor.memberId,actor.owner))
   return deny('New SDR must report to an authorized active ATL');
  return pass();
 }
 if(kind==='person.update'){
  if(fields.some(f=>!['name','email','role','manager_member_id','active'].includes(f)))
   return deny('Department lead may change only SDR/ATL profile, role, manager and active status');
  if(key===actor.memberId||await protectedIdentity(env,db,key))
   return deny('TLs, admins and Super Admins cannot be changed from a department workspace');
  if(!preview.before||!['SDR','ATL'].includes(preview.before.role)||
   preview.before.team!=='SDR'||preview.after.team!=='SDR'||!['SDR','ATL'].includes(preview.after.role))
   return deny('Only SDR and ATL members may be changed');
  const wasActive=Number(preview.before.active)===1,nowActive=Number(preview.after.active)===1;
  if(!await inDepartment(db,key,actor.memberId,actor.owner,!wasActive))
   return deny('Employee is outside the authorized SDR reporting tree');
  if(preview.before.role==='ATL'&&preview.after.role!=='ATL'){
   const clients=await db.prepare('SELECT 1 AS blocked FROM account_team_mapping WHERE atl_member_id=? AND active=1 LIMIT 1').bind(key).first();
   if(clients)return deny('Reassign ATL-supervised clients before changing this ATL to an SDR');
  }
  if(nowActive&&!await allowedNewManager(db,preview.after.role,preview.after.manager_member_id,
   actor.memberId,actor.owner))
   return deny('The reporting manager must be within the authorized SDR leadership tree');
  return pass();
 }
 if(kind==='account.create'){
  if(fields.some(f=>!['sdr_member_id','atl_member_id','active'].includes(f))||
   ('active' in patch&&patch.active!==1)||Number(preview.after.active)!==1)
   return deny('A department lead can create only an active account with optional SDR owner');
  if(preview.after.sdr_member_id&&
   !await inDepartment(db,preview.after.sdr_member_id,actor.memberId,actor.owner))
   return deny('New account SDR owner must belong to authorized SDR department');
  if(preview.after.atl_member_id&&
   !await inDepartment(db,preview.after.atl_member_id,actor.memberId,actor.owner))
   return deny('New account ATL must belong to authorized SDR department');
  return pass();
 }
 if(kind==='account.update'){
  if(!preview.before||fields.some(f=>!['sdr_member_id','atl_member_id','active'].includes(f)))
   return deny('Department lead can update only the SDR, ATL and active status of a department client');
  const oldAtl=preview.before.atl_member_id,oldSdr=preview.before.sdr_member_id;
  if(oldAtl&&!await inDepartment(db,oldAtl,actor.memberId,actor.owner,true))
   return deny('Previously assigned ATL is outside the authorized SDR department');
  if(!oldAtl&&oldSdr&&!await inDepartment(db,oldSdr,actor.memberId,actor.owner,true))
   return deny('Previously assigned SDR is outside the authorized SDR department');
  if(preview.after.sdr_member_id&&
   !await inDepartment(db,preview.after.sdr_member_id,actor.memberId,actor.owner))
   return deny('Assigned SDR is outside the authorized SDR reporting tree');
  if(preview.after.atl_member_id&&
   !await inDepartment(db,preview.after.atl_member_id,actor.memberId,actor.owner))
   return deny('Assigned ATL is outside the authorized SDR reporting tree');
  return pass();
 }
 return deny('This administrative change requires Super Admin');
}
