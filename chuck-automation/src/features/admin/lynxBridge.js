/**
 * Private, centrally validated LYNX full-administrator mapping adapter.
 * Uses injcoedb and CHUCK's authoritative role/manager/owner validation.
 * Requires a CHUCK internal token, a live LYNX full-admin D1 grant,
 * explicit audit reason and a compare-and-swap in the SAME D1 transaction
 * as its immutable audit. No arbitrary column names, raw SQL or public actor.
 */
import {
 getPersonDependencies,validateAccountOwnerRole,validateManagerAssignment
} from '../../data/db/organization/store.js';
import {prepareDeactivationAllocationStatements} from './allocationDeactivation.js';
import {teamForRole,normalizeOrgRole,incompatibleAccountOwnerships} from '../../universal/organization/roles.js';
import {LYNX_APPROVED_SUPERADMINS,isChuckSuperAdmin,isLynxSuperAdminIdentity} from '../../admin/permissions.js';
import {parseAccessRoleChange,previewAccessRole,applyAccessRole} from './accessRoles.js';
import {sdrtlActor,validateSdrtlChange} from './sdrtlDelegation.js';
import {verifySdrSlackIdentity,prepareSdrLoginStatements} from './sdrLoginProvisioning.js';
import {startSdrEnrollment,checkSdrEnrollment,consumeSdrEnrollmentStatements} from './sdrEnrollment.js';
import {handleSdrLoginRepair} from './sdrLoginRepair.js';
import {handleInsightsAccess} from './insightsAccess.js';
import {prepareCanonicalPersonStatements,prepareCanonicalClientStatements} from "../../data/db/organization/canonicalWriteStatements.js";

import {prepareAdminEventStatement,recordedAdminRequest} from '../../../../shared/data-access/adminEventRepository.mjs';
const OWNER_FIELDS=['coe_member_id','sdr_member_id','apm_member_id','pm_member_id'];
const ACCOUNT_FIELDS=[...OWNER_FIELDS,'atl_member_id','sagi_workspace_label','active'];
const PERSON_FIELDS=['name','email','role','manager_member_id','active'];
const SDR_ONBOARD_FIELDS=['name','email','manager_member_id','joining_date'];
const ACCOUNT_COLUMNS=['account',...ACCOUNT_FIELDS,'atl_name','updated_at','updated_by_member_id'];
const PERSON_COLUMNS=['member_id',...PERSON_FIELDS,'team','created_at','updated_at','updated_by_member_id'];
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const REQUEST=/^[0-9a-f]{32}$/i;
const NAME=/^[^\u0000-\u001f<>]{2,120}$/;
const REASON=/^[^\u0000-\u001f]{12,500}$/;
const noStore={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const output=(payload,status=200)=>Response.json(payload,{status,headers:noStore});
const error=(status,message)=>({status,body:{ok:false,error:message}});
const safeObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const exact=(x,allowed,required=allowed)=>safeObject(x)&&
 Object.keys(x).every(k=>allowed.includes(k))&&required.every(k=>Object.hasOwn(x,k));
const text=(v,max)=>typeof v==='string'&&v.length<=max&&v===v.trim()&&
 !/[\u0000-\u001f<>]/.test(v);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function timingSafe(a,b){
 if(typeof a!=='string'||typeof b!=='string'||a.length<32||b.length<32)return false;
 const left=new TextEncoder().encode(a),right=new TextEncoder().encode(b);
 let diff=left.length^right.length;
 for(let i=0;i<Math.max(left.length,right.length);i++)diff|=(left[i]||0)^(right[i]||0);
 return diff===0;
}
const isoNow=(previous,now)=>{
 const old=typeof previous==='string'?Date.parse(previous):NaN;
 return new Date(Math.max(now,Number.isFinite(old)?old+1:now)).toISOString();
};
const nullable=v=>v===''||v===null?null:v;
function parse(raw){
 if(!exact(raw,['kind','key','patch','expectedUpdatedAt','reason'],
  ['kind','key','patch','expectedUpdatedAt','reason']))return null;
 if(!['account.create','account.update','person.update','person.create'].includes(raw.kind)||
  !safeObject(raw.patch)||!REASON.test(raw.reason)||raw.reason!==raw.reason.trim()||
  (raw.expectedUpdatedAt!==null&&(typeof raw.expectedUpdatedAt!=='string'||
    raw.expectedUpdatedAt.length>75)))return null;
 const allowed=raw.kind==='person.create'?SDR_ONBOARD_FIELDS:
  raw.kind.startsWith('account')?ACCOUNT_FIELDS:PERSON_FIELDS;
 if(Object.keys(raw.patch).length===0||
    Object.keys(raw.patch).some(f=>!allowed.includes(f)))return null;
 if(raw.kind.startsWith('account')&&(!NAME.test(raw.key)||raw.key!==raw.key.trim()))return null;
 if(raw.kind.startsWith('person.')&&!MEMBER.test(raw.key))return null;
 if(raw.kind==='person.create' && (raw.expectedUpdatedAt!==null||
    Object.keys(raw.patch).length!==4||
    SDR_ONBOARD_FIELDS.some(field=>!Object.hasOwn(raw.patch,field))))return null;
 if(raw.kind==='account.create'&&raw.expectedUpdatedAt!==null)return null;
 for(const [field,value] of Object.entries(raw.patch)){
  if(field==='active'){if(value!==0&&value!==1)return null;continue;}
  if(field==='role'){if(!normalizeOrgRole(value)||normalizeOrgRole(value)!==value)return null;continue;}
  if(field==='joining_date'){
   if(typeof value!=='string'||!/^20[0-9]{2}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])$/.test(value)||
      Number.isNaN(Date.parse(value+'T00:00:00Z'))||
      new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value)
     return null;
   continue;
  }
  if(field==='email'){
   if((raw.kind==='person.create'&&value===null)||
      value!==null&&(typeof value!=='string'||value.length>200||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))return null;
   continue;
  }
  if(field==='manager_member_id'||field==='atl_member_id'||OWNER_FIELDS.includes(field)){
   if(raw.kind==='person.create'&&field==='manager_member_id'&&!MEMBER.test(value))return null;
   if(value!==null&&(typeof value!=='string'||!MEMBER.test(value)))return null;
   continue;
  }
  if(field==='sagi_workspace_label'){
   if(value!==null&&!text(value,140))return null;continue;
  }
  if(field==='name'){if(typeof value!=='string'||!NAME.test(value)||value!==value.trim())return null;continue;}
  return null;
 }
 return raw;
}
export const parseLynxBusinessInput=parse;
const fetchOne=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const recordSql={
 'account.create':'SELECT '+ACCOUNT_COLUMNS.join(',')+' FROM account_team_mapping WHERE lower(account)=lower(?) LIMIT 1',
 'account.update':'SELECT '+ACCOUNT_COLUMNS.join(',')+' FROM account_team_mapping WHERE account=? LIMIT 1',
 'person.create':'SELECT '+PERSON_COLUMNS.join(',')+' FROM org_people WHERE member_id=? LIMIT 1',
 'person.update':'SELECT '+PERSON_COLUMNS.join(',')+' FROM org_people WHERE member_id=? LIMIT 1'
};
// CAN Stage 2: canonical business projections. SAGI's source-specific label
// remains on its existing account record; numeric directories never interpret
// or modify SAGI workspace access.
// Admin-display ONLY. This view retains unverified source strings for review
// but is never the source of any client ownership or access authorization.
const recordSqlCanonical={
 'account.create':'SELECT '+ACCOUNT_COLUMNS.join(',')+
  ' FROM v_canonical_admin_account_display_only WHERE lower(account)=lower(?) LIMIT 1',
 'account.update':'SELECT '+ACCOUNT_COLUMNS.join(',')+
  ' FROM v_canonical_admin_account_display_only WHERE account=? LIMIT 1',
 'person.create':'SELECT '+PERSON_COLUMNS.join(',')+
  ' FROM v_canonical_org_people_current WHERE member_id=? LIMIT 1',
 'person.update':'SELECT '+PERSON_COLUMNS.join(',')+
  ' FROM v_canonical_org_people_current WHERE member_id=? LIMIT 1'
};
const adminCanonicalReads=env=>
 env.CHUCK_CANONICAL_ADMIN_READS_ENABLED==='true' ||
 env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true';
async function view(env,input){
 const db=env.CHUCK_DATA_DB;
 const parsed=parse(input);
 if(!parsed)return error(400,'Invalid operation or field value.');
 const source=adminCanonicalReads(env)?recordSqlCanonical:recordSql;
 const row=await fetchOne(db,source[parsed.kind],parsed.key);
 if((parsed.kind==='account.create'||parsed.kind==='person.create')&&row)
  return error(409,'The requested identity already exists.');
 if(parsed.kind==='person.create'){
  const found=await fetchOne(db,
   "SELECT 1 AS existing FROM user_registry WHERE slack_member_id=? "+
   "UNION ALL SELECT 1 AS existing FROM lynx_otp_identities WHERE slack_member_id=? LIMIT 1",
   parsed.key,parsed.key);
  if(found)return error(409,'Slack member ID already registered; edit or reactivate the existing employee.');
  const match=await fetchOne(db,
   "SELECT 1 AS existing FROM org_people WHERE lower(email)=lower(?) "+
   "UNION ALL SELECT 1 AS existing FROM user_registry "+
   "WHERE employee_email IS NOT NULL AND lower(employee_email)=lower(?) LIMIT 1",
   parsed.patch.email,parsed.patch.email);
  if(match)return error(409,'Email address already belongs to an employee.');
 }
 if(parsed.kind!=='account.create'&&parsed.kind!=='person.create'&&!row)
  return error(404,'Record not found.');
 if(row&&(row.updated_at??null)!==parsed.expectedUpdatedAt)
  return error(409,'Record changed. Reload before editing.');
 const before=row||null;
 const after=parsed.kind==='person.create'?{
  member_id:parsed.key,name:parsed.patch.name,email:parsed.patch.email,
  role:'SDR',team:'SDR',manager_member_id:parsed.patch.manager_member_id,
  active:1,joining_date:parsed.patch.joining_date,
  created_at:null,updated_at:null,updated_by_member_id:null
 }:row?{...row,...parsed.patch}:{
  account:parsed.key,coe_member_id:null,sdr_member_id:null,
  atl_member_id:null,atl_name:null,apm_member_id:null,pm_member_id:null,sagi_workspace_label:null,
  active:1,updated_at:null,updated_by_member_id:null,...parsed.patch
 };
 if(parsed.kind==='person.update'||parsed.kind==='person.create'){
  after.team=teamForRole(after.role);
  if(!after.team||!NAME.test(after.name)||!text(after.name,120)||
    (after.role==='SDR'&&!after.email)||
    (after.email!==null&&after.email!==''&&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(after.email)))
   return error(400,'Invalid employee profile or team/role.');
  if(after.manager_member_id!==null&&after.manager_member_id!==''&&!MEMBER.test(after.manager_member_id))
   return error(400,'Invalid manager member ID.');
  const changedRole=!!before&&(before.role!==after.role||before.team!==after.team);
  const deactivating=!!before&&Number(before.active)===1&&Number(after.active)===0;
  if(changedRole||deactivating){
   const dep=await getPersonDependencies(env,parsed.key);
   // COE and COE_ATL may occupy the same existing coe_member_id field.
   // Only INCOMPATIBLE assignments require transfer; deactivation retains none.
   const incompatible=incompatibleAccountOwnerships(dep.accounts,parsed.key,
    deactivating?null:after.role);
   if(incompatible.length)
    return error(409,'Reassign incompatible active account owners before changing this role or deactivating ('+incompatible.length+' account(s)).');
   if(dep.subordinates.length)
    return error(409,'Reassign active subordinate employees before changing this role or deactivating.');
  }
  if(Number(after.active)===1){
   const manager=await validateManagerAssignment(env,{
    memberId:parsed.key,role:after.role,managerMemberId:after.manager_member_id||''
   });
   if(!manager.ok)return error(409,manager.reason);
  }
 }else{
  if(Object.hasOwn(parsed.patch,'atl_member_id')){
   if(after.atl_member_id){
    const atl=await fetchOne(db,"SELECT name,manager_member_id FROM org_people WHERE member_id=? AND team='SDR' AND role='ATL' AND active=1",after.atl_member_id);
    if(!atl)return error(409,'ATL owner must be a current active SDR-department ATL.');
    after.atl_name=atl.name;
   }else after.atl_name=null;
  }
  if(after.atl_member_id&&after.sdr_member_id){
   const sdr=await fetchOne(db,"SELECT manager_member_id FROM org_people WHERE member_id=? AND team='SDR' AND role='SDR' AND active=1",after.sdr_member_id);
   if(!sdr||sdr.manager_member_id!==after.atl_member_id)
    return error(409,'Account SDR must report to the assigned ATL.');
  }
  for(const field of OWNER_FIELDS){
   if(!Object.hasOwn(parsed.patch,field)||!after[field])continue;
   const test=await validateAccountOwnerRole(env,field,after[field]);
   if(!test.ok)return error(400,test.reason);
  }
  if(after.apm_member_id&&after.pm_member_id&&
    (Object.hasOwn(parsed.patch,'apm_member_id')||Object.hasOwn(parsed.patch,'pm_member_id'))){
   const personTable=adminCanonicalReads(env)?'v_canonical_org_people_current':'org_people';
   const apm=await fetchOne(db,'SELECT manager_member_id FROM '+personTable+' WHERE member_id=?',after.apm_member_id);
   if(!apm||apm.manager_member_id!==after.pm_member_id)
    return error(409,'Selected APM must report to the selected PM.');
  }
 }
 const differences={};
 for(const field of Object.keys(parsed.patch)){
  if(before?.[field]!==after[field])differences[field]={before:before?.[field]??null,after:after[field]};
 }
 if(!['account.create','person.create'].includes(parsed.kind)&&!Object.keys(differences).length)
  return error(409,'Proposed change has no differences.');
 return {status:200,body:{ok:true,kind:parsed.kind,key:parsed.key,before,after,
  differences,reason:parsed.reason,expectedUpdatedAt:parsed.expectedUpdatedAt,
  destructive:parsed.kind==='person.update'&&Number(before.active)===1&&Number(after.active)===0||
   parsed.kind==='account.update'&&Number(before.active)===1&&Number(after.active)===0,
  applied:false}};
}
async function sha256(data){
 const bytes=new TextEncoder().encode(data);
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  b=>b.toString(16).padStart(2,'0')).join('');
}
function canonical(input){
 return JSON.stringify({kind:input.kind,key:input.key,reason:input.reason,
  expectedUpdatedAt:input.expectedUpdatedAt,
  patch:Object.fromEntries(Object.entries(input.patch).sort(([x],[y])=>x.localeCompare(y)))});
}
async function commit(env,input,actor,requestId,now,sourceSystem='LYNX_ADMIN_CONTROL',enrollmentCode){
 if(env.CHUCK_LYNX_ADMIN_WRITES_ENABLED!=='true'||env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED!=='true')
  return error(503,'Full-admin writes require the unified audit gate and are disabled.');
 if(!REQUEST.test(requestId)||!MEMBER.test(actor))return error(400,'Invalid audit request.');
 const db=env.CHUCK_DATA_DB,hash=await sha256(canonical(input));
 const prior=await recordedAdminRequest(db,requestId);
 if(prior)return prior.payload_hash===hash&&prior.actor_member_id===actor?
  {status:200,body:{ok:true,applied:true,idempotent:true}}:
  error(409,'Audit request already used for another change.');
 const preview=await view(env,input);
 if(preview.status!==200)return preview;
 const {before,after,kind,key,reason}=preview.body;
 const enrollment=kind==='person.create'?await checkSdrEnrollment(env,{requestId,actor,member:key,hash,code:enrollmentCode,now}):null;
 if(enrollment&&enrollment.status!==200)return enrollment;
 // This common commit path serves both owner Admin Control and delegated SDRTL.
 // Verify the actual Slack account before constructing any mutation batch.
 const login=kind==='person.create'?await verifySdrSlackIdentity(env,after):null;
 if(login&&!login.ok)return error(login.status,login.message);
 const at=isoNow(before?.updated_at,now);
 const entity=kind.startsWith('account')?'account':'person';
 const event='admin:v1:'+requestId+':0';
 // Canonical numeric writes are part of the original guarded and audited D1
 // transaction. The separate admin capability checks remain unchanged.
 const statements=env.CHUCK_CANONICAL_OPS_WRITES_ENABLED==='true'
  ?(kind==='person.update'||kind==='person.create'
    ?prepareCanonicalPersonStatements(db,{after:{...after,member_id:key},actor,at})
    :prepareCanonicalClientStatements(db,{account:key,after,actor,at}))
  :[];
 if(enrollment)statements.unshift(...consumeSdrEnrollmentStatements(db,{requestId,actor,member:key,hash,mac:enrollment.mac,now}));
 if(kind==='person.update'){
  statements.push(db.prepare('UPDATE org_people SET name=?,email=?,team=?,role=?,manager_member_id=?,active=?,updated_at=?,updated_by_member_id=? '+
   'WHERE member_id=? AND updated_at IS ?').bind(
   after.name,nullable(after.email),after.team,after.role,nullable(after.manager_member_id),
   after.active,at,actor,key,input.expectedUpdatedAt));
 }else if(kind==='person.create'){
  statements.push(db.prepare(
   'INSERT INTO org_people (member_id,name,email,team,role,manager_member_id,'+
   'active,updated_at,updated_by_member_id) VALUES(?,?,?,\'SDR\',\'SDR\',?,1,?,?)'
  ).bind(key,after.name,after.email,after.manager_member_id,at,actor));
  // Enforce the exact imported/onboarded date on the canonical numeric
  // identity. The immediately following audit guard requires changes()=1.
  statements.push(db.prepare(
   "UPDATE user_registry SET joining_date=?,"+
   "joining_date_source='ADMIN_VERIFIED_SDR_ONBOARDING' "+
   "WHERE slack_member_id=? AND joining_date IS NULL"
  ).bind(after.joining_date,key));
 }else if(kind==='account.update'){
  statements.push(db.prepare('UPDATE account_team_mapping SET coe_member_id=?,sdr_member_id=?,apm_member_id=?,pm_member_id=?,atl_member_id=?,atl_name=?,sagi_workspace_label=?,active=?,updated_at=?,updated_by_member_id=? '+
   'WHERE account=? AND updated_at IS ?').bind(
   ...OWNER_FIELDS.map(f=>nullable(after[f])),nullable(after.atl_member_id),nullable(after.atl_name),
   nullable(after.sagi_workspace_label),after.active,at,actor,key,input.expectedUpdatedAt));
 }else{
  statements.push(db.prepare('INSERT INTO account_team_mapping '+
   '(account,coe_member_id,sdr_member_id,apm_member_id,pm_member_id,atl_member_id,atl_name,sagi_workspace_label,active,updated_at,updated_by_member_id) '+
   'VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(key,...OWNER_FIELDS.map(f=>nullable(after[f])),
   nullable(after.atl_member_id),nullable(after.atl_name),nullable(after.sagi_workspace_label),after.active,at,actor));
 }
 // CHECK(guard=1) aborts the whole D1 batch for a raced version or absent row.
 // Guard must immediately follow the CAS mutation: changes() must be 1.
 // A failed guard aborts the full D1 batch; no partial grant or owner change.
 statements.push(prepareAdminEventStatement(db,{
  requestId,actorMemberId:actor,entityType:entity,entityKey:key,action:kind,
  before,after,reason,sourceSystem,recordedAt:at,
  context:{payloadHash:hash,changedFields:Object.keys(input.patch),...(login?{loginProvisioned:true,employeeEnrollmentConfirmed:true,loginVerification:login.verification,loginPublicId:login.publicId}:{})},
  requirePreviousChange:true
 }));
 if(kind==='person.update'||kind==='person.create'){
  if(after.role==='SDR'&&Number(after.active)===1){
   statements.push(db.prepare(
    'INSERT INTO sdr_reporting_mapping '+
    '(sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,atl_email,tl_member_id,tl_name,tl_email,active,updated_at) '+
    'SELECT s.member_id,s.name,s.email,a.member_id,a.name,a.email,t.member_id,t.name,t.email,1,? '+
    'FROM org_people s JOIN org_people a ON a.member_id=s.manager_member_id AND a.role=\'ATL\' AND a.active=1 '+
    'JOIN org_people t ON t.member_id=a.manager_member_id AND t.role=\'TL\' AND t.active=1 '+
    'WHERE s.member_id=? AND s.active=1 AND s.role=\'SDR\' '+
    'ON CONFLICT(sdr_member_id) DO UPDATE SET sdr_name=excluded.sdr_name,sdr_email=excluded.sdr_email,'+
    'atl_member_id=excluded.atl_member_id,atl_name=excluded.atl_name,atl_email=excluded.atl_email,'+
    'tl_member_id=excluded.tl_member_id,tl_name=excluded.tl_name,tl_email=excluded.tl_email,'+
    'active=1,updated_at=excluded.updated_at'
   ).bind(at,key));
   statements.push(db.prepare('INSERT INTO lynx_admin_mapping_write_guard(request_id,step,guard) VALUES(?,?,changes())')
    .bind(requestId,'sdr_projection'));
   if(kind==='person.create')statements.push(...prepareSdrLoginStatements(db,{person:after,login,actor,requestId,at}));
  }else{
   statements.push(db.prepare('UPDATE sdr_reporting_mapping SET active=0,updated_at=? WHERE sdr_member_id=?').bind(at,key));
  }
  if(after.role==='ATL'||after.role==='TL'){
   statements.push(db.prepare(
    'UPDATE sdr_reporting_mapping SET '+
    'atl_name=(SELECT name FROM org_people WHERE member_id=atl_member_id),'+
    'atl_email=(SELECT email FROM org_people WHERE member_id=atl_member_id),'+
    'tl_name=(SELECT name FROM org_people WHERE member_id=tl_member_id),'+
    'tl_email=(SELECT email FROM org_people WHERE member_id=tl_member_id),updated_at=? '+
    'WHERE atl_member_id=? OR tl_member_id=?'
   ).bind(at,key,key));
  }
 }
 // A deactivated employee must lose their previously issued OTP sessions and
 // app-level administrator grants in the same transaction. Reactivation of the
 // organizational role does not silently restore any privileged grant.
 if(kind==='person.update'&&Number(after.active)===0){
  statements.push(db.prepare(
   'UPDATE lynx_otp_sessions SET revoked_ms=? WHERE revoked_ms IS NULL AND '+
   'public_id IN (SELECT public_id FROM lynx_otp_identities WHERE slack_member_id=?)'
  ).bind(now,key));
  statements.push(db.prepare(
   'UPDATE lynx_admin_full_grants SET revoked_at_utc=? WHERE revoked_at_utc IS NULL AND '+
   'public_id IN (SELECT public_id FROM lynx_otp_identities WHERE slack_member_id=?)'
  ).bind(at,key));
  statements.push(db.prepare(
   'UPDATE lynx_otp_access_grants SET revoked_at_utc=? WHERE revoked_at_utc IS NULL AND '+
   'public_id IN (SELECT public_id FROM lynx_otp_identities WHERE slack_member_id=?)'
  ).bind(at,key));
  const qboGrantTable=await fetchOne(db,
   "SELECT name FROM sqlite_master WHERE type='table' AND name='lynx_qbo_record_grants'");
  if(qboGrantTable)statements.push(db.prepare(
   'UPDATE lynx_qbo_record_grants SET revoked_at_utc=? WHERE revoked_at_utc IS NULL AND '+
   'public_id IN (SELECT public_id FROM lynx_otp_identities WHERE slack_member_id=?)'
  ).bind(at,key));
  statements.push(db.prepare(
   'UPDATE lynx_otp_identities SET active=0 WHERE slack_member_id=? AND active=1'
  ).bind(key));
  statements.push(...prepareDeactivationAllocationStatements(db,{memberId:key,actorMemberId:actor,at,requestId}));
 }
 // Reactivation restores ordinary sign-in only. Revoked privileged grants and the
 // removed call allocation stay removed.
 if(kind==='person.update'&&before&&Number(before.active)===0&&Number(after.active)===1){
  statements.push(db.prepare(
   'UPDATE lynx_otp_identities SET active=1 WHERE slack_member_id=? AND active=0 '+
   'AND verified_at_utc IS NOT NULL AND length(trim(verified_by))>0'
  ).bind(key));
 }
 statements.push(db.prepare(
  'INSERT INTO mapping_audit_log '+
  '(change_id,entity_type,entity_key,action,field_name,old_value,new_value,changed_by_member_id,changed_at) '+
  'VALUES(?,?,?,?,?,?,?,?,?)'
 ).bind(requestId,entity,key,['account.create','person.create'].includes(kind)?'insert':'update',
  Object.keys(input.patch).join(','),before?JSON.stringify(before):'',
  JSON.stringify(after),actor,at));

 try{
  await db.batch(statements);
  return {status:200,body:{ok:true,applied:true,eventId:event,
   kind,key,newVersion:at,fields:Object.keys(input.patch),...(login?{loginProvisioned:true,employeeEnrollmentConfirmed:true}:{})}};
 }catch{
  return error(409,'Change was not committed; check record version, manager hierarchy or audit constraints.');
 }
}
export async function handleLynxAdminBridge(request,env,{now=Date.now()}={}){
 const path=new URL(request.url).pathname;
 if(!['/internal/lynx-admin/preview','/internal/lynx-admin/apply',
  '/internal/lynx-admin/status','/internal/lynx-admin/sdrtl-status',
  '/internal/lynx-admin/sdrtl-preview','/internal/lynx-admin/sdrtl-apply',
  '/internal/lynx-admin/enrollment-start','/internal/lynx-admin/sdrtl-enrollment-start'].includes(path))return output({ok:false},404);
 if(env.CHUCK_LYNX_ADMIN_BRIDGE_ENABLED!=='true'||!timingSafe(
  request.headers.get('x-lynx-admin-internal'),env.LYNX_ADMIN_BRIDGE_TOKEN))
  return output({ok:false},404);
 if(request.method!=='POST')return output({ok:false},405);
 try{
  const raw=await request.text();
  if(raw.length>12000)return output({ok:false,error:'Request too large'},413);
  const value=JSON.parse(raw);
  if(!safeObject(value)||!exact(value,['publicId','actorMemberId','input','requestId','enrollmentCode'],
    ['publicId','actorMemberId'])||typeof value.publicId!=='string'||
    value.publicId.length>100||!MEMBER.test(value.actorMemberId))return output({ok:false},400);
  // Business administration is granted to verified, active LYNX Admin or
  // Super Admin identities. Administrative role grants remain Super Admin-only.
  // Never trust the browser-supplied operational role or a display name.
  const db=env.CHUCK_DATA_DB;
  if(!db?.prepare)return output({ok:false,error:'Database unavailable'},503);

  // Explicit SDRTL delegation: NOT the general owner-only admin route.
  // An authenticated role of TL is insufficient; identity must match the
  // approved numeric TL and the live verified org/OTP registration.
  if(path.startsWith('/internal/lynx-admin/sdrtl-')){
   const actor=await sdrtlActor(env,value.publicId,value.actorMemberId);
   if(!actor)return output({ok:false,error:'Verified SDR TL identity required'},403);
   const schema=await fetchOne(db,
    "SELECT name FROM sqlite_master WHERE type='table' AND name='admin_event_log_v1'");
   const ready=!!schema&&env.CHUCK_CANONICAL_OPS_WRITES_ENABLED==='true'&&
    env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED==='true';
   const enabled=ready&&env.CHUCK_LYNX_ADMIN_WRITES_ENABLED==='true'&&
    env.CHUCK_SDRTL_ADMIN_WRITES_ENABLED==='true';
   const onboardingEnabled=ready&&env.CHUCK_LYNX_ADMIN_WRITES_ENABLED==='true'&&
    env.CHUCK_SDRTL_ONBOARD_SDR_ENABLED==='true';
   if(path.endsWith('-status'))return output({ok:true,ready,
    writesEnabled:enabled,onboardingEnabled,roleEditingReady:ready});
   if(!ready)return output({ok:false,error:'Canonical SDR TL write dependencies are unavailable'},503);
   const input=parse(value.input);
   if(!input)return output({ok:false,error:'Invalid SDRTL operation'},400);
   const verified=await view(env,input);
   if(verified.status!==200)return output(verified.body,verified.status);
   const scope=await validateSdrtlChange(env,actor,input,verified.body);
   if(!scope.ok)return output({ok:false,error:scope.reason},403);
   if(path.endsWith('-preview'))return output(verified.body,verified.status);
   if(input.kind==='person.create'?!onboardingEnabled:!enabled)
    return output({ok:false,error:'SDR TL operation is not enabled'},503);
   if(!REQUEST.test(value.requestId))
    return output({ok:false,error:'Signed change request required'},400);
   if(path.endsWith('enrollment-start')){
    if(input.kind!=='person.create')return output({ok:false,error:'Only Add SDR requires an enrollment code'},400);
    const issued=await startSdrEnrollment(env,{person:verified.body.after,actor:value.actorMemberId,requestId:value.requestId,hash:await sha256(canonical(input)),now});
    return output(issued.body,issued.status);
   }
   // commit() revalidates the record version and all canonical hierarchy
   // dependencies before the audit+business statements execute atomically.
   const applied=await commit(env,input,value.actorMemberId,value.requestId,now,'LYNX_SDRTL',value.enrollmentCode);
   return output(applied.body,applied.status);
  }

  const personTable=adminCanonicalReads(env)
    ?'v_canonical_org_people_current':'org_people';
  const authorized=await fetchOne(db,
   "SELECT i.slack_member_id FROM lynx_otp_identities i "+
   "JOIN lynx_otp_access_grants a ON a.public_id=i.public_id AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL "+
   "JOIN "+personTable+" p ON p.member_id=i.slack_member_id AND p.active=1 "+
   "WHERE i.public_id=? AND i.slack_member_id=? AND i.active=1 "+
   "AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 LIMIT 1",
   value.publicId,value.actorMemberId);
  if(!authorized)return output({ok:false,error:'Verified Admin permission required'},403);
  // A business Admin must never deactivate or reassign the reserved Super Admin identities.
  if(value.input?.kind==='person.update' &&
     LYNX_APPROVED_SUPERADMINS.includes(value.input.key) &&
     !isChuckSuperAdmin(env,value.actorMemberId))
    return output({ok:false,error:'Reserved Super Admin identity changes require owner authority'},403);
  const accessKind=value.input?.kind==='person.access';
  if(accessKind&&(value.input?.patch?.access_role==='SUPER_ADMIN'||LYNX_APPROVED_SUPERADMINS.includes(value.input?.key))&&!isChuckSuperAdmin(env,value.actorMemberId))
   return output({ok:false,error:'Reserved Super Admin grants require owner authority'},403);
  const repairKind=value.input?.kind==='person.login.repair';
  const insightsKind=value.input?.kind==='person.insights.access';
  // LYNX full writes require an approved verified identity and independent
  // live full grant. Slack-wide CHUCK_ADMIN and owner-only delegation remain separate.
  if(accessKind||repairKind||insightsKind||path.endsWith('/apply')||path.endsWith('/enrollment-start')){
   if(!isLynxSuperAdminIdentity(env,value.actorMemberId))
    return output({ok:false,error:'Super Admin permission required for administrative grants'},403);
   const full=await fetchOne(db,
    'SELECT 1 AS permitted FROM lynx_admin_full_grants WHERE public_id=? AND revoked_at_utc IS NULL LIMIT 1',
    value.publicId);
   if(!full)return output({ok:false,error:'Full administrator grant required'},403);
  }
  const migration=await fetchOne(db,
   "SELECT name FROM sqlite_master WHERE type='table' AND name='admin_event_log_v1'");
  if(path.endsWith('/status')){
   const roleSchema=await fetchOne(db,
    "SELECT name FROM sqlite_master WHERE type='table' AND name='lynx_admin_role_versions'");
   return output({ok:true,ready:!!migration,
    roleEditingReady:!!migration&&!!roleSchema,
    writesEnabled:env.CHUCK_LYNX_ADMIN_WRITES_ENABLED==='true'&&env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED==='true'});
  }
  if(!migration)return output({ok:false,error:'Admin audit migration unavailable'},503);
  if(insightsKind){
   const operation=path.endsWith('/preview')?'preview':path.endsWith('/apply')?'apply':'invalid';
   const result=await handleInsightsAccess(env,{input:value.input,actor:value.actorMemberId,publicId:value.publicId,requestId:value.requestId,operation,now});
   return output(result.body,result.status);
  }
  if(repairKind){
   const operation=path.endsWith('/preview')?'preview':path.endsWith('/enrollment-start')?'start':path.endsWith('/apply')?'apply':'invalid';
   const repaired=await handleSdrLoginRepair(env,{input:value.input,actor:value.actorMemberId,publicId:value.publicId,
    requestId:value.requestId,code:value.enrollmentCode,operation,now});
   return output(repaired.body,repaired.status);
  }
  const input=accessKind?parseAccessRoleChange(value.input):parse(value.input);
  if(!input)return output({ok:false,error:'Invalid admin change'},400);
  if(path.endsWith('/enrollment-start')){
   if(input.kind!=='person.create'||!REQUEST.test(value.requestId))return output({ok:false,error:'Signed Add SDR request required'},400);
   if(env.CHUCK_LYNX_ADMIN_WRITES_ENABLED!=='true'||env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED!=='true'||env.CHUCK_CANONICAL_OPS_WRITES_ENABLED!=='true')return output({ok:false,error:'SDR enrollment is disabled'},503);
   const verified=await view(env,input);
   if(verified.status!==200)return output(verified.body,verified.status);
   const issued=await startSdrEnrollment(env,{person:verified.body.after,actor:value.actorMemberId,requestId:value.requestId,hash:await sha256(canonical(input)),now});
   return output(issued.body,issued.status);
  }
  const result=path.endsWith('/apply')
   ?(accessKind?await applyAccessRole(env,input,value.actorMemberId,value.requestId,now)
     :await commit(env,input,value.actorMemberId,value.requestId,now,'LYNX_ADMIN_CONTROL',value.enrollmentCode))
   :(accessKind?await previewAccessRole(env,input):await view(env,input));
  return output(result.body,result.status);
 }catch{return output({ok:false,error:'Administrator mapping operation unavailable'},503);}
}
