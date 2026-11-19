/**
 * Admin Control second-role authority. Each verified person has exactly
 * one operational org_people.role and zero or one effective app role.
 * appRole is NONE, ADMIN or SUPER_ADMIN; FULL requires base ADMIN grant
 * but remains ONE role, never ADMIN+SUPER_ADMIN simultaneously.
 * All writes are transactional, auditable and restricted to Super Admin.
 */
import {CHUCK_APPROVED_SUPERADMINS,isChuckSuperAdmin} from '../../admin/permissions.js';
import {normalizeOrgRole} from '../../universal/organization/roles.js';

import {prepareAdminEventStatement} from '../../../../shared/data-access/adminEventRepository.mjs';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const REQUEST=/^[0-9a-f]{32}$/i;
const ROLE=new Set(['NONE','ADMIN','SUPER_ADMIN']);
const isObject=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const identicalKeys=(v,keys)=>isObject(v)&&Object.keys(v).length===keys.length&&
 keys.every(k=>Object.hasOwn(v,k));
const error=(status,message)=>({status,body:{ok:false,error:message}});
const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const nowIso=(previous,now)=>{
 const at=typeof previous==='string'?Date.parse(previous):NaN;
 return new Date(Math.max(now,Number.isFinite(at)?at+1:now)).toISOString();
};
export function parseAccessRoleChange(input){
 if(!identicalKeys(input,['kind','key','patch','expectedUpdatedAt','reason'])||
   input.kind!=='person.access'||!MEMBER.test(input.key)||
   !identicalKeys(input.patch,['access_role'])||!ROLE.has(input.patch.access_role)||
   typeof input.reason!=='string'||input.reason.trim()!==input.reason||
   input.reason.length<12||input.reason.length>500||
   /[\u0000-\u001f<>]/.test(input.reason)||
   input.expectedUpdatedAt!==null&&(
    typeof input.expectedUpdatedAt!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.expectedUpdatedAt)
   ))return null;
 return input;
}
async function accessRecord(env,memberId){
 const db=env.CHUCK_DATA_DB;
 // The operating role and active status come from the canonical numeric
 // directory when the read cutover is enabled. Admin grants and Super Admin
 // allowlists remain separate, explicit and unchanged.
 const peopleSource=env.CHUCK_CANONICAL_OPS_READS_ENABLED==='true'
  ?'v_canonical_org_people_current':'org_people';
 if(!db?.prepare)return null;
 const needed=await db.prepare(
  "SELECT name FROM sqlite_master WHERE type='table' AND name IN "+
  "('lynx_admin_role_versions','lynx_otp_access_grants','lynx_admin_full_grants',"+
  "'lynx_otp_identities','lynx_admin_mapping_action_audit','mapping_audit_log','org_people')"
 ).all();
 const present=new Set((needed.results||[]).map(x=>x.name));
 if(['lynx_admin_role_versions','lynx_otp_access_grants','lynx_admin_full_grants',
  'lynx_otp_identities','lynx_admin_mapping_action_audit','mapping_audit_log','org_people'
 ].some(x=>!present.has(x)))return null;
 return one(db,
  'SELECT p.member_id,p.role,p.active,i.public_id,i.active AS otp_active,'+
  'i.verified_at_utc,i.verified_by,'+
  'a.granted_at_utc AS admin_granted,a.revoked_at_utc AS admin_revoked,'+
  'g.granted_at_utc AS full_granted,g.revoked_at_utc AS full_revoked,'+
  'v.updated_at_utc AS access_version '+
  'FROM '+peopleSource+' p LEFT JOIN lynx_otp_identities i ON i.slack_member_id=p.member_id '+
  "LEFT JOIN lynx_otp_access_grants a ON a.public_id=i.public_id AND a.permission='lynx.admin' "+
  'LEFT JOIN lynx_admin_full_grants g ON g.public_id=i.public_id '+
  'LEFT JOIN lynx_admin_role_versions v ON v.member_id=p.member_id '+
  'WHERE p.member_id=? LIMIT 1',memberId);
}
const activeGrant=(granted,revoked)=>granted!==null&&granted!==undefined&&
 (revoked===null||revoked===undefined);
function state(row){
 const base=activeGrant(row.admin_granted,row.admin_revoked);
 const full=activeGrant(row.full_granted,row.full_revoked);
 if(full&&!base)return null; // corrupted grant state: fail closed
 const operationalRole=normalizeOrgRole(row.role);
 if(!operationalRole)return null;
 const appRole=full?'SUPER_ADMIN':base?'ADMIN':'NONE';
 return {operationalRole,appRole,roles:[operationalRole,...(appRole==='NONE'?[]:[appRole])],
  version:row.access_version??null};
}
function validIdentity(row){
 return Number(row.active)===1&&Number(row.otp_active)===1&&
  !!row.public_id&&!!row.verified_at_utc&&typeof row.verified_by==='string'&&
  row.verified_by.trim().length>0;
}
export async function previewAccessRole(env,input){
 const parsed=parseAccessRoleChange(input);
 if(!parsed)return error(400,'Invalid administrative-role change.');
 let row;
 try{row=await accessRecord(env,parsed.key)}catch{return error(503,'Role grants are unavailable.');}
 if(!row)return error(503,'Role-grant migration or employee record is unavailable.');
 const before=state(row);
 if(!before)return error(409,'Current employee role or grant state is inconsistent.');
 if(!validIdentity(row))
  return error(409,'Verified, active LYNX OTP identity and active organizational record are required.');
 if(before.version!==parsed.expectedUpdatedAt)
  return error(409,'Access role changed; reload the employee first.');
 const desired=parsed.patch.access_role;
 if(before.appRole===desired)return error(409,'No administrative-role change requested.');
 if(desired==='SUPER_ADMIN'&&(!CHUCK_APPROVED_SUPERADMINS.includes(parsed.key)||
   !isChuckSuperAdmin(env,parsed.key)))
  return error(403,'SUPER_ADMIN is restricted to the verified CHUCK owner identity.');
 // Existing confirmed Super Admins may be revoked only by a separate emergency
 // security procedure; ordinary role editing must never accidentally demote them.
 if(before.appRole==='SUPER_ADMIN'&&desired!=='SUPER_ADMIN')
  return error(403,'Existing Super Admin revocation requires a separate security procedure.');
 const after={operationalRole:before.operationalRole,appRole:desired,
  roles:[before.operationalRole,...(desired==='NONE'?[]:[desired])],
  version:before.version};
 return {status:200,body:{ok:true,kind:parsed.kind,key:parsed.key,before,after,
  differences:{access_role:{before:before.appRole,after:desired}},
  expectedUpdatedAt:parsed.expectedUpdatedAt,reason:parsed.reason,
  destructive:desired==='NONE',applied:false}};
}
const hash=async text=>{
 const encoded=new TextEncoder().encode(text);
 const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',encoded));
 return [...digest].map(x=>x.toString(16).padStart(2,'0')).join('');
};
export async function applyAccessRole(env,input,actor,requestId,now=Date.now()){
 if(env.CHUCK_LYNX_ADMIN_WRITES_ENABLED!=='true')
  return error(503,'Administrative-role edits are disabled.');
 const parsed=parseAccessRoleChange(input);
 if(!parsed||!MEMBER.test(actor)||!REQUEST.test(requestId)||
  !isChuckSuperAdmin(env,actor))
  return error(403,'Super Admin authorization and valid signed change required.');
 const db=env.CHUCK_DATA_DB;
 const payloadHash=await hash(JSON.stringify({
  kind:parsed.kind,key:parsed.key,patch:parsed.patch,
  expectedUpdatedAt:parsed.expectedUpdatedAt,reason:parsed.reason
 }));
 const previous=await one(db,
  'SELECT payload_hash,actor_member_id FROM lynx_admin_mapping_action_audit WHERE request_id=?',
  requestId);
 if(previous)return previous.payload_hash===payloadHash&&previous.actor_member_id===actor?
  {status:200,body:{ok:true,applied:true,idempotent:true}}:
  error(409,'Request ID was previously used.');
 const preview=await previewAccessRole(env,parsed);
 if(preview.status!==200)return preview;
 const target=await accessRecord(env,parsed.key);
 if(!target||!validIdentity(target))return error(409,'Target identity changed.');
 const {before,after}=preview.body;
 const at=nowIso(before.version,now),event=crypto.randomUUID(),publicId=target.public_id;
 const statements=[];
 if(before.version===null){
  statements.push(db.prepare(
   'INSERT INTO lynx_admin_role_versions(member_id,updated_at_utc,updated_by_member_id,request_id) '+
   'SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM lynx_admin_role_versions WHERE member_id=?)'
  ).bind(parsed.key,at,actor,requestId,parsed.key));
 }else{
  statements.push(db.prepare(
   'UPDATE lynx_admin_role_versions SET updated_at_utc=?,updated_by_member_id=?,request_id=? '+
   'WHERE member_id=? AND updated_at_utc=?'
  ).bind(at,actor,requestId,parsed.key,before.version));
 }
 // Atomic CAS + immutable audit. The audit guard aborts the whole batch when
 // the preceding version INSERT/UPDATE raced and affected zero rows.
 statements.push(db.prepare(
  'INSERT INTO lynx_admin_mapping_action_audit '+
  '(event_id,request_id,payload_hash,entity_type,entity_key,action,actor_member_id,'+
  'reason,before_json,after_json,recorded_at,guard) '+
  'VALUES(?,?,?,?,?,?,?,?,?,?,?,changes())'
 ).bind(event,requestId,payloadHash,'person',parsed.key,'update',actor,
  parsed.reason,JSON.stringify(before),JSON.stringify(after),at));
 if(after.appRole==='NONE'){
  statements.push(db.prepare(
   'UPDATE lynx_admin_full_grants SET revoked_at_utc=? WHERE public_id=? AND revoked_at_utc IS NULL'
  ).bind(at,publicId));
  statements.push(db.prepare(
   "UPDATE lynx_otp_access_grants SET revoked_at_utc=? WHERE public_id=? "+
   "AND permission='lynx.admin' AND revoked_at_utc IS NULL"
  ).bind(at,publicId));
 }else{
  statements.push(db.prepare(
   'INSERT INTO lynx_otp_access_grants '+
   '(public_id,permission,granted_by,reason,granted_at_utc,revoked_at_utc) '+
   "VALUES(?,'lynx.admin',?,?,?,NULL) "+
   'ON CONFLICT(public_id,permission) DO UPDATE SET granted_by=excluded.granted_by,'+
   'reason=excluded.reason,granted_at_utc=excluded.granted_at_utc,revoked_at_utc=NULL'
  ).bind(publicId,actor,parsed.reason,at));
  if(after.appRole==='SUPER_ADMIN'){
   statements.push(db.prepare(
    'INSERT INTO lynx_admin_full_grants '+
    '(public_id,granted_by,reason,granted_at_utc,revoked_at_utc) '+
    'VALUES(?,?,?,?,NULL) ON CONFLICT(public_id) DO UPDATE SET '+
    'granted_by=excluded.granted_by,reason=excluded.reason,'+
    'granted_at_utc=excluded.granted_at_utc,revoked_at_utc=NULL'
   ).bind(publicId,actor,parsed.reason,at));
  }else{
   statements.push(db.prepare(
    'UPDATE lynx_admin_full_grants SET revoked_at_utc=? WHERE public_id=? AND revoked_at_utc IS NULL'
   ).bind(at,publicId));
  }
 }
 // New grants or revocation take effect only after a fresh Slack OTP login.
 statements.push(db.prepare(
  'UPDATE lynx_otp_sessions SET revoked_ms=? WHERE public_id=? AND revoked_ms IS NULL'
 ).bind(now,publicId));
 statements.push(db.prepare(
  'INSERT INTO mapping_audit_log '+
  '(change_id,entity_type,entity_key,action,field_name,old_value,new_value,'+
  'changed_by_member_id,changed_at) VALUES(?,?,?,?,?,?,?,?,?)'
 ).bind(requestId,'person',parsed.key,'update','access_role',before.appRole,
  after.appRole,actor,at));
 if(env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED==='true'){
  statements.push(prepareAdminEventStatement(db,{
   requestId,actorMemberId:actor,entityType:'permission',entityKey:parsed.key,
   action:'person.access',before,after,reason:parsed.reason,
   sourceSystem:'LYNX_ACCESS_ROLE',recordedAt:at,
   context:{accessRole:after.appRole}
  }));
 }
 try{
  await db.batch(statements);
  return {status:200,body:{ok:true,applied:true,kind:'person.access',key:parsed.key,
   fields:['access_role'],newVersion:at,eventId:event,roles:after.roles}};
 }catch{
  return error(409,'Role edit not committed; reload, inspect grants and retry.');
 }
}
