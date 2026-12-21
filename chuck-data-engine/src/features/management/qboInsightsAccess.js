/** Resolve Insights scope from a LIVE revocable LYNX employee session.
 * No browser-selected role, name, password, cookie scope or ATL label is trusted.
 * Employee IDs identify grants; existing source-owned historical ATL labels
 * remain the record-attribution boundary. Never backfill missing attribution.
 */
const OWNER='U0AVDCE4CNB';
const clean=v=>String(v??'').trim();
const norm=v=>clean(v).toLowerCase();
const rows=async(db,sql,...params)=>(await db.prepare(sql).bind(...params).all()).results||[];
const first=async(db,sql,...params)=>(await rows(db,sql,...params))[0]||null;
export async function resolveInsightsIdentityScope(env,sessionHash,now=Date.now()){
 if(typeof sessionHash!=='string'||!/^[a-f0-9]{64}$/.test(sessionHash)||!env?.CHUCK_DATA_DB?.prepare)return null;
 const db=env.CHUCK_DATA_DB;
 const identity=await first(db,
  "SELECT i.public_id,i.slack_member_id,i.role AS otp_role,p.member_id AS org_member,p.role,p.team,p.active AS org_active,p.manager_member_id,"+
  "u.user_id,u.operational_active,u.primary_role_code,u.operational_team,"+
  "g.scope AS override_scope,g.atl_member_id AS override_atl,"+
  "CASE WHEN EXISTS(SELECT 1 FROM lynx_otp_access_grants a JOIN lynx_admin_full_grants f ON f.public_id=a.public_id AND f.revoked_at_utc IS NULL WHERE a.public_id=i.public_id AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL) THEN 1 ELSE 0 END AS owner_grant,"+
  "CASE WHEN EXISTS(SELECT 1 FROM lynx_management_read_grants m WHERE m.public_id=i.public_id AND m.permission='lynx.read_all' AND m.revoked_at_utc IS NULL) THEN 1 ELSE 0 END AS management_grant "+
  "FROM lynx_otp_sessions s JOIN lynx_otp_identities i ON i.public_id=s.public_id "+
  "LEFT JOIN org_people p ON p.member_id=i.slack_member_id "+
  "LEFT JOIN user_registry u ON u.slack_member_id=i.slack_member_id "+
  "LEFT JOIN lynx_insights_access_overrides g ON g.public_id=i.public_id AND g.member_id=i.slack_member_id "+
  "WHERE s.token_hash=? AND s.revoked_ms IS NULL AND s.created_ms<=? AND s.idle_expires_ms>? AND s.absolute_expires_ms>? "+
  "AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 LIMIT 1",
  sessionHash,now,now,now);
 if(!identity)return null;
 // External management readers keep their separately granted read-all access,
 // but the compatibility 'management' OTP role never confers this on staff.
 if(!identity.org_member)return identity.otp_role==='management'&&identity.management_grant===1?{role:'admin'}:null;
 if(identity.org_active!==1||identity.operational_active!==1||
    !Number.isSafeInteger(Number(identity.user_id))||Number(identity.user_id)<1||
    identity.role!==identity.primary_role_code||identity.team!==identity.operational_team)return null;
 if(identity.slack_member_id===OWNER&&identity.owner_grant===1)return {role:'admin'};
 const mode=identity.override_scope??'DEFAULT';
 if(mode==='NONE')return null;
 if(mode==='ALL')return {role:'admin'};
 if(!['DEFAULT','CLUSTER'].includes(mode))return null;
 // SDRs and their ATL share the same ordinary cluster READ scope.
 // Resolve each current reporting assignment by Member ID, never from
 // the OTP role/name or historical QBO owner. Personal overrides remain
 // personal: a manager's special grants do not cascade to reports.
 const ownSdrCluster=mode==='DEFAULT'&&identity.team==='SDR'&&identity.role==='SDR';
 const atlId=mode==='CLUSTER'?identity.override_atl:
  identity.team==='SDR'&&identity.role==='ATL'?identity.slack_member_id:
  ownSdrCluster?identity.manager_member_id:null;
 const base=
  "SELECT a.member_id,a.name FROM org_people a JOIN user_registry u ON u.slack_member_id=a.member_id "+
  "WHERE a.active=1 AND a.team='SDR' AND a.role='ATL' AND u.operational_active=1 AND u.primary_role_code='ATL' AND u.operational_team='SDR' "+
  "AND length(trim(a.name)) BETWEEN 2 AND 90 "+
  "AND NOT EXISTS(SELECT 1 FROM org_people x WHERE x.member_id<>a.member_id AND lower(trim(x.name))=lower(trim(a.name))) ";
 if(atlId){
  // A missing, inactive or inconsistent SDR reporting mapping fails
  // closed rather than granting data from a stale assignment.
  const atl=ownSdrCluster?
   await first(db,base+'AND a.member_id=? AND EXISTS(SELECT 1 FROM sdr_reporting_mapping r WHERE r.sdr_member_id=? AND r.active=1 AND r.atl_member_id=a.member_id) LIMIT 1',atlId,identity.slack_member_id):
   await first(db,base+'AND a.member_id=? LIMIT 1',atlId);
  return atl?{role:'atl',atl:clean(atl.name)}:null;
 }
 if(mode==='CLUSTER')return null;
 if(identity.team==='SDR'&&identity.role==='TL'){
  // A deactivated ATL's records keep their recorded ATL label, so the TL they
  // reported to keeps seeing that past work. Still-active ATLs who moved away are
  // excluded: a label filter cannot split their records by date.
  const current=await rows(db,base+'AND a.manager_member_id=? ORDER BY a.member_id LIMIT 51',identity.slack_member_id);
  const former=await rows(db,
   "SELECT a.member_id,a.name FROM org_people a JOIN user_registry u ON u.slack_member_id=a.member_id "+
   "WHERE a.team='SDR' AND a.role='ATL' AND (a.active<>1 OR u.operational_active<>1) "+
   "AND length(trim(a.name)) BETWEEN 2 AND 90 "+
   "AND NOT EXISTS(SELECT 1 FROM org_people x WHERE x.member_id<>a.member_id AND lower(trim(x.name))=lower(trim(a.name))) "+
   "AND EXISTS(SELECT 1 FROM user_reporting_lines l JOIN user_registry t ON t.user_id=l.manager_user_id "+
   "WHERE l.user_id=u.user_id AND l.relation_scope='ATL_TL' AND coalesce(l.evidence_status,'')<>'CONFLICT_REVIEW' AND t.slack_member_id=?) "+
   "ORDER BY a.member_id LIMIT 51",identity.slack_member_id);
  const atls=[...current,...former.filter(f=>!current.some(c=>c.member_id===f.member_id))];
  if(!atls.length||atls.length>50||new Set(atls.map(a=>norm(a.name))).size!==atls.length)return null;
  return {role:'tl',atls:atls.map(a=>clean(a.name))};
 }
 return null; // unassigned SDR and other ordinary employees: no private details by default
}
