/**
 * Narrow SDR TL department delegation. No Super Admin equivalence is created.
 * All checks use verified Slack identity and authoritative org/registry rows.
 * The shared lynxBridge still performs full business validation and audited
 * canonical+legacy transactions after these additional scope checks.
 */
import {isChuckSuperAdmin} from '../../admin/permissions.js';

const PRANIL_USER_ID=1002;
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
  if(person.user_id===PRANIL_USER_ID&&person.team==='SDR'&&person.role==='TL')
   return {memberId:actorMemberId,owner:false};
  if(isChuckSuperAdmin(env,actorMemberId)){
   const full=await db.prepare(
    'SELECT 1 AS ok FROM lynx_admin_full_grants g '+
    'JOIN lynx_otp_access_grants a ON a.public_id=g.public_id '+
    "AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL "+
    'WHERE g.public_id=? AND g.revoked_at_utc IS NULL LIMIT 1'
   ).bind(publicId).first();
   if(full)return {memberId:actorMemberId,owner:true};
  }
  return null;
 }catch{return null}
}
async function inDepartment(db,subject,lead,owner){
 if(owner){
  return !!await db.prepare(
   "SELECT 1 AS ok FROM org_people WHERE member_id=? AND team='SDR' "+
   "AND role IN ('SDR','ATL') AND active=1 LIMIT 1"
  ).bind(subject).first();
 }
 return !!await db.prepare(
  "SELECT 1 AS ok FROM org_people p WHERE p.member_id=? "+
  "AND p.team='SDR' AND p.active=1 AND ("+
  "(p.role='ATL' AND p.manager_member_id=?) OR "+
  "(p.role='SDR' AND EXISTS(SELECT 1 FROM org_people a "+
  "WHERE a.member_id=p.manager_member_id AND a.role='ATL' AND a.active=1 "+
  "AND a.team='SDR' AND a.manager_member_id=?))) LIMIT 1"
 ).bind(subject,lead,lead).first();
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
  if(fields.some(f=>!['role','manager_member_id'].includes(f)))
   return deny('Department lead may change only SDR/ATL roles and reporting manager');
  if(!preview.before||!['SDR','ATL'].includes(preview.before.role)||
   preview.before.team!=='SDR'||Number(preview.before.active)!==1||
   preview.after.team!=='SDR'||!['SDR','ATL'].includes(preview.after.role)||
   Number(preview.after.active)!==1)
   return deny('Only current active SDR/ATL members may be transferred');
  if(key===actor.memberId||!await inDepartment(db,key,actor.memberId,actor.owner))
   return deny('Employee is outside the authorized SDR reporting tree');
  if(preview.before.role==='ATL'&&preview.after.role!=='ATL'){
   const clients=await db.prepare('SELECT 1 AS blocked FROM account_team_mapping WHERE atl_member_id=? AND active=1 LIMIT 1').bind(key).first();
   if(clients)return deny('Reassign ATL-supervised clients before changing this ATL to an SDR');
  }
  if(!await allowedNewManager(db,preview.after.role,preview.after.manager_member_id,
   actor.memberId,actor.owner))
   return deny('The new reporting manager must be within the authorized SDR leadership tree');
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
  if(!preview.before||Number(preview.before.active)!==1||fields.length!==1||
   !['sdr_member_id','atl_member_id'].includes(fields[0]))
   return deny('Department lead can update only SDR or ATL assignment of an active client');
  const oldAtl=preview.before.atl_member_id;
  if(oldAtl&&!await inDepartment(db,oldAtl,actor.memberId,actor.owner))
   return deny('Previously assigned ATL is outside the authorized SDR department');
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
