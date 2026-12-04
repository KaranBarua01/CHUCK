/** Explicit Insights-only grants; the owner may grant or revoke access without
 * changing employee identity, operational role, reporting, or admin privilege. */
import {isLynxSuperAdminIdentity,LYNX_APPROVED_SUPERADMINS} from '../../admin/permissions.js';
import {prepareAdminEventStatement} from '../../../../shared/data-access/adminEventRepository.mjs';
const MEMBER=/^[UW][A-Z0-9]{8,16}$/;
const REQUEST=/^[0-9a-f]{32}$/i;
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,k)=>obj(x)&&Object.keys(x).length===k.length&&k.every(a=>Object.hasOwn(x,a));
const error=(status,message)=>({status,body:{ok:false,error:message}});
const first=(db,sql,...params)=>db.prepare(sql).bind(...params).first();
const ownerSql=
 "SELECT 1 AS allowed FROM lynx_otp_identities i JOIN org_people o ON o.member_id=i.slack_member_id AND o.active=1 "+
 "JOIN lynx_otp_access_grants a ON a.public_id=i.public_id AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL "+
 "JOIN lynx_admin_full_grants f ON f.public_id=i.public_id AND f.revoked_at_utc IS NULL "+
 "WHERE i.public_id=? AND i.slack_member_id=? AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0";
const targetSql=
 "SELECT p.member_id,p.name,p.role,p.team,p.manager_member_id,p.updated_at,i.public_id,g.scope,g.atl_member_id,g.updated_at_utc AS version "+
 "FROM org_people p JOIN user_registry u ON u.slack_member_id=p.member_id AND u.operational_active=1 AND u.primary_role_code=p.role AND u.operational_team=p.team "+
 "JOIN lynx_otp_identities i ON i.slack_member_id=p.member_id AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 "+
 "LEFT JOIN lynx_insights_access_overrides g ON g.public_id=i.public_id AND g.member_id=p.member_id "+
 "WHERE p.member_id=? AND p.active=1";
const clusterSql=
 "SELECT a.member_id,a.name FROM org_people a JOIN user_registry u ON u.slack_member_id=a.member_id "+
 "WHERE a.member_id=? AND a.active=1 AND a.team='SDR' AND a.role='ATL' AND u.operational_active=1 AND u.primary_role_code='ATL' AND u.operational_team='SDR' "+
 "AND length(trim(a.name)) BETWEEN 2 AND 90 "+
 "AND NOT EXISTS(SELECT 1 FROM org_people x WHERE x.member_id<>a.member_id AND lower(trim(x.name))=lower(trim(a.name)))";
export function parseInsightsAccess(input){
 if(!keys(input,['kind','key','patch','expectedUpdatedAt','reason'])||input.kind!=='person.insights.access'||
    typeof input.key!=='string'||!MEMBER.test(input.key)||!keys(input.patch,['scope','atl_member_id'])||
    !['DEFAULT','NONE','ALL','CLUSTER'].includes(input.patch.scope)||
    (input.patch.scope==='CLUSTER'?typeof input.patch.atl_member_id!=='string'||!MEMBER.test(input.patch.atl_member_id):input.patch.atl_member_id!==null)||
    input.expectedUpdatedAt!==null&&(typeof input.expectedUpdatedAt!=='string'||!Number.isFinite(Date.parse(input.expectedUpdatedAt))||input.expectedUpdatedAt.length>75)||
    typeof input.reason!=='string'||input.reason!==input.reason.trim()||!/^[^\u0000-\u001f<>]{12,500}$/.test(input.reason))return null;
 return input;
}
export async function handleInsightsAccess(env,{input:raw,actor,publicId,requestId,operation,now=Date.now()}){
 if(!isLynxSuperAdminIdentity(env,actor))return error(403,'Only an approved verified LYNX Super Admin may manage Insights access.');
 if(env.CHUCK_LYNX_ADMIN_WRITES_ENABLED!=='true'||env.CHUCK_UNIFIED_ADMIN_AUDIT_ENABLED!=='true')return error(503,'Insights access changes are disabled.');
 const input=parseInsightsAccess(raw);
 if(!input||!['preview','apply'].includes(operation))return error(400,'Invalid Insights access change.');
 if(LYNX_APPROVED_SUPERADMINS.includes(input.key))return error(403,'Reserved Super Admin Insights access cannot be changed here.');
 if(operation==='apply'&&!REQUEST.test(requestId||''))return error(400,'Signed Insights access preview required.');
 const db=env.CHUCK_DATA_DB;
 if(!await first(db,ownerSql,publicId,actor))return error(403,'Live Super Admin grant required.');
 const target=await first(db,targetSql,input.key);
 if(!target)return error(409,'Select an active employee with a verified LYNX login.');
 if((target.version??null)!==input.expectedUpdatedAt)return error(409,'Insights access changed; reload the employee first.');
 const cluster=input.patch.scope==='CLUSTER'?await first(db,clusterSql,input.patch.atl_member_id):null;
 if(input.patch.scope==='CLUSTER'&&!cluster)return error(409,'Select a current unambiguous ATL cluster.');
 const before={scope:target.scope??'DEFAULT',atl_member_id:target.atl_member_id??null,version:target.version??null};
 const after={scope:input.patch.scope,atl_member_id:input.patch.atl_member_id,cluster:cluster?.name??null};
 if(before.scope===after.scope&&before.atl_member_id===after.atl_member_id)return error(409,'No Insights access change requested.');
 if(operation==='preview')return {status:200,body:{ok:true,kind:input.kind,key:input.key,before,after,
  differences:{scope:{before:before.scope,after:after.scope},atl_member_id:{before:before.atl_member_id,after:after.atl_member_id}},reason:input.reason,applied:false}};
 const at=new Date(Math.max(now,Date.parse(before.version||'')+1||now)).toISOString();
 const snapshotKeys=['member_id','public_id','role','team','manager_member_id','updated_at','scope','atl_member_id','version'];
 const clusterGuard=cluster?" AND EXISTS(SELECT 1 FROM ("+clusterSql+") c WHERE c.name IS ?)":"";
 const guard=db.prepare("INSERT INTO lynx_admin_mapping_write_guard(request_id,step,guard) SELECT ?,?,CASE WHEN EXISTS("+ownerSql+") "+
  "AND EXISTS(SELECT 1 FROM ("+targetSql+") current WHERE "+snapshotKeys.map(k=>"current."+k+" IS ?").join(" AND ")+")"+clusterGuard+" THEN 1 ELSE 0 END"
 ).bind(requestId,'insights_access_target',publicId,actor,input.key,...snapshotKeys.map(k=>target[k]??null),...(cluster?[cluster.member_id,cluster.name]:[]));
 const change=db.prepare("INSERT INTO lynx_insights_access_overrides(public_id,member_id,scope,atl_member_id,updated_at_utc,updated_by_member_id,request_id) VALUES(?,?,?,?,?,?,?) "+
  "ON CONFLICT(public_id) DO UPDATE SET scope=excluded.scope,atl_member_id=excluded.atl_member_id,updated_at_utc=excluded.updated_at_utc,updated_by_member_id=excluded.updated_by_member_id,request_id=excluded.request_id "+
  "WHERE lynx_insights_access_overrides.member_id=excluded.member_id AND lynx_insights_access_overrides.updated_at_utc IS ?"
 ).bind(target.public_id,input.key,after.scope,after.atl_member_id,at,actor,requestId,before.version);
 const audit=prepareAdminEventStatement(db,{requestId,actorMemberId:actor,entityType:'permission',entityKey:input.key,action:input.kind,before,after,
  reason:input.reason,sourceSystem:'LYNX_INSIGHTS_ACCESS',recordedAt:at,requirePreviousChange:true,context:{targetPublicId:target.public_id}});
 try{
  await db.batch([guard,change,audit]);
  return {status:200,body:{ok:true,applied:true,kind:input.kind,key:input.key,newVersion:at}};
 }catch{return error(409,'Access change was not committed. Employee, authorization or version changed. Reload and review again.');}
}
