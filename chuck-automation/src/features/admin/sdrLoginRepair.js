// Narrow owner-authorized repair of a MISSING identity, never an upsert or
// reactivation. Existing employee, numeric ID, reporting and privileges stay
// untouched. Both the actor and recipient must confirm through their own
// existing authentication/Slack account; the repair-only code mints no session.
import {isLynxSuperAdminIdentity} from '../../admin/permissions.js';
import {verifyEmployeeSlackIdentity,prepareEmployeeLoginStatements,employeeLoginStorageRole} from './sdrLoginProvisioning.js';
import {startSdrEnrollment,checkSdrEnrollment,consumeSdrEnrollmentStatements} from './sdrEnrollment.js';
import {prepareAdminEventStatement} from '../../../../shared/data-access/adminEventRepository.mjs';

const reject=(status,message)=>({status,body:{ok:false,error:message}});
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const REQUEST=/^[0-9a-f]{32}$/i;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const ready=env=>env.CHUCK_LYNX_ADMIN_WRITES_ENABLED==='true'&&env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED==='true';
const normalized=v=>String(v??'').trim().toLowerCase();
const first=(db,q,...args)=>db.prepare(q).bind(...args).first();
export function parseSdrLoginRepair(value){
 if(!object(value)||Object.keys(value).length!==5||
    !['kind','key','patch','expectedUpdatedAt','reason'].every(k=>Object.hasOwn(value,k))||
    value.kind!=='person.login.repair'||typeof value.key!=='string'||!MEMBER.test(value.key)||
    !object(value.patch)||Object.keys(value.patch).length!==0||
    typeof value.expectedUpdatedAt!=='string'||value.expectedUpdatedAt.length>75||
    !Number.isFinite(Date.parse(value.expectedUpdatedAt))||
    typeof value.reason!=='string'||value.reason!==value.reason.trim()||
    !/^[^\u0000-\u001f<>]{12,500}$/.test(value.reason))return null;
 return value;
}
const ownerSql=
 "SELECT 1 AS allowed FROM lynx_otp_identities i "+
 "JOIN org_people o ON o.member_id=i.slack_member_id AND o.active=1 "+
 "JOIN user_registry u ON u.slack_member_id=o.member_id AND u.operational_active=1 "+
 "JOIN lynx_otp_access_grants a ON a.public_id=i.public_id AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL "+
 "JOIN lynx_admin_full_grants g ON g.public_id=i.public_id AND g.revoked_at_utc IS NULL "+
 "WHERE i.public_id=? AND i.slack_member_id=? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0";
// Same predicate is used for preview/apply reads AND the in-transaction guard.
const targetSql=
 "SELECT p.member_id,p.name,p.email,p.role,p.team,p.active,p.manager_member_id,p.updated_at,"+
 "u.user_id,u.joining_date,r.atl_member_id,r.tl_member_id,r.atl_name,r.tl_name,r.updated_at AS reporting_version "+
 "FROM org_people p JOIN user_registry u ON u.slack_member_id=p.member_id "+
 "LEFT JOIN sdr_reporting_mapping r ON p.role='SDR' AND r.sdr_member_id=p.member_id AND r.active=1 AND r.atl_member_id=p.manager_member_id "+
 "LEFT JOIN org_people a ON a.member_id=r.atl_member_id AND a.active=1 AND a.team='SDR' AND a.role='ATL' "+
 "LEFT JOIN org_people t ON t.member_id=r.tl_member_id AND t.active=1 AND t.team='SDR' AND t.role='TL' AND t.member_id=a.manager_member_id "+
 "WHERE p.member_id=? AND p.active=1 AND p.updated_at IS ? "+
 "AND ((p.team='SDR' AND p.role IN ('SDR','ATL','TL')) OR (p.team='COE' AND p.role IN ('COE','COE_ATL','COE_TL')) OR (p.team='APM' AND p.role IN ('APM','PM'))) "+
 "AND (p.role<>'SDR' OR (r.sdr_member_id IS NOT NULL AND a.member_id IS NOT NULL AND t.member_id IS NOT NULL)) "+
 "AND u.operational_active=1 AND u.primary_role_code=p.role AND u.operational_team=p.team "+
 "AND p.email IS NOT NULL AND length(trim(p.email))>0 AND lower(trim(u.employee_email))=lower(trim(p.email)) "+
 "AND NOT EXISTS(SELECT 1 FROM lynx_otp_identities i WHERE i.slack_member_id=p.member_id OR lower(trim(i.sdr_email))=lower(trim(p.email))) "+
 "AND NOT EXISTS(SELECT 1 FROM org_people x WHERE x.member_id<>p.member_id AND lower(trim(x.email))=lower(trim(p.email))) "+
 "AND NOT EXISTS(SELECT 1 FROM user_registry x WHERE x.slack_member_id<>p.member_id AND lower(trim(x.employee_email))=lower(trim(p.email)))";
const snapshotKeys=['member_id','name','email','role','team','active','manager_member_id','updated_at','user_id','joining_date','atl_member_id','tl_member_id','atl_name','tl_name','reporting_version'];
const snapshot=row=>Object.fromEntries(snapshotKeys.map(k=>[k,row[k]??null]));
async function payloadHash(input,row){
 const data=new TextEncoder().encode(JSON.stringify(['LYNX_EMPLOYEE_LOGIN_REPAIR_V2',input.kind,input.key,input.expectedUpdatedAt,input.reason,snapshot(row)]));
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function handleSdrLoginRepair(env,{input:raw,actor,publicId,requestId,code,operation,now=Date.now()}){
 if(!isLynxSuperAdminIdentity(env,actor))return reject(403,'Only an approved verified LYNX Super Admin may repair login access.');
 if(!ready(env))return reject(503,'Login repair is disabled by deployment policy.');
 const input=parseSdrLoginRepair(raw);
 if(!input||!['preview','start','apply'].includes(operation))return reject(400,'Invalid login repair request.');
 if(operation!=='preview'&&!REQUEST.test(requestId||''))return reject(400,'Signed login repair preview required.');
 const db=env.CHUCK_DATA_DB;
 if(!await first(db,ownerSql,publicId,actor))return reject(403,'Live Super Admin grants are required.');
 const row=await first(db,targetSql,input.key,input.expectedUpdatedAt);
 if(!row||!employeeLoginStorageRole(row)||!Number.isSafeInteger(Number(row.user_id))||Number(row.user_id)<1||!normalized(row.email))
  return reject(409,'Only an active registered employee with a missing login and matching unique directory email can be repaired. SDRs also require current reporting mappings. Reload employee records; disabled identities cannot be restored here.');
 const person=snapshot(row),hash=await payloadHash(input,person);
 if(operation==='preview')return {status:200,body:{ok:true,kind:input.kind,key:input.key,
  before:{loginStatus:'MISSING'},after:{loginStatus:'ACTIVE',name:person.name,role:person.role,userId:person.user_id},
  differences:{loginStatus:{before:'MISSING',after:'ACTIVE'}},reason:input.reason,
  expectedUpdatedAt:input.expectedUpdatedAt,destructive:false,applied:false}};
 if(operation==='start')return startSdrEnrollment(env,{person,actor,requestId,hash,now,purpose:'repair'});
 const verified=await checkSdrEnrollment(env,{requestId,actor,member:input.key,hash,code,now,purpose:'repair'});
 if(verified.status!==200)return verified;
 // Exact live Slack Member ID, internal workspace and active status are checked
 // again after employee consent, before
 // the transactional compare-and-swap. The code itself has no login authority.
 const login=await verifyEmployeeSlackIdentity(env,person);
 if(!login.ok)return reject(login.status,login.message);
 const at=new Date(now).toISOString();
 const statements=[
  // Abort on revoked owner grants, changed target snapshot or any competing
  // identity. Compare every relevant stored field, including reporting data.
  db.prepare("INSERT INTO lynx_admin_mapping_write_guard(request_id,step,guard) "+
   "SELECT ?,?,CASE WHEN EXISTS("+ownerSql+") AND EXISTS(SELECT 1 FROM ("+targetSql+") current "+
   "WHERE "+snapshotKeys.map(k=>"current."+k+" IS ?").join(" AND ")+") THEN 1 ELSE 0 END"
  ).bind(requestId,'employee_login_repair_target',publicId,actor,input.key,input.expectedUpdatedAt,...snapshotKeys.map(k=>person[k])),
  ...consumeSdrEnrollmentStatements(db,{requestId,actor,member:input.key,hash,mac:verified.mac,now}),
  ...prepareEmployeeLoginStatements(db,{person,login,actor,requestId,at}),
  prepareAdminEventStatement(db,{requestId,actorMemberId:actor,entityType:'person',entityKey:input.key,
   action:'person.login.repair',before:{loginStatus:'MISSING',userId:person.user_id},
   after:{loginStatus:'ACTIVE',userId:person.user_id,role:employeeLoginStorageRole(person),orgRole:person.role,publicId:login.publicId},
   reason:input.reason,sourceSystem:'LYNX_ADMIN_CONTROL',recordedAt:at,requirePreviousChange:true,
   context:{payloadHash:hash,employeeRepairConfirmed:true,loginVerification:login.verification}})
 ];
 try{
  await db.batch(statements);
  return {status:200,body:{ok:true,applied:true,kind:input.kind,key:input.key,loginRepaired:true}};
 }catch{return reject(409,'Repair was not committed. The employee or authorization changed, the code expired, or a login already exists. Reload before retrying.');}
}
