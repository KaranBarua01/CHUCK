// CHUCK CAN Stage 2: canonical-first D1 write statements.
// Callers must authenticate/authorize and append the legacy compatibility
// mutation + existing audit to ONE atomic D1 batch. This module grants no roles.
const clean = x=>String(x??'').trim();
const allowed=Object.freeze({
  SDR:new Set(['SDR','ATL','TL']),
  COE:new Set(['COE','COE_ATL','COE_TL']),
  APM:new Set(['APM','PM'])
});
const ownerFields=Object.freeze({
  coe_member_id:'COE',sdr_member_id:'SDR',atl_member_id:'ATL',
  apm_member_id:'APM',pm_member_id:'PM'
});
const nullable=x=>clean(x)||null;
function requireDb(db) {
 if(!db?.prepare||typeof db.batch!=='function')
  throw Error('Canonical mutation requires transactional D1 batch().');
}
function timestamp(x) {
 const ms=Date.parse(x??'');
 if(!Number.isFinite(ms))throw Error('Canonical write requires explicit timestamp.');
 return new Date(ms).toISOString();
}

/** Person role and reporting history, with unknown historic starts left NULL. */
export function prepareCanonicalPersonStatements(db,{after,actor,at}={}){
 requireDb(db);
 const id=clean(after?.member_id),name=clean(after?.name),
   role=clean(after?.role),team=clean(after?.team),
   manager=nullable(after?.manager_member_id),active=Number(after?.active);
 const time=timestamp(at),who=clean(actor);
 if(!id||!name||!allowed[team]?.has(role)||![0,1].includes(active)||!who)
   throw Error('Invalid canonical employee profile or authorized actor.');
 const q=[
  db.prepare("INSERT OR IGNORE INTO user_registry(slack_member_id,registration_source) VALUES(?,'verified_onboarding')").bind(id),
  db.prepare("UPDATE user_registry SET display_name=?,employee_email=?,operational_team=?,"+
   "primary_role_code=?,operational_active=?,profile_source='org_people_snapshot',"+
   "profile_observed_at_utc=?,source_updated_at=?,source_updated_by_member_id=? "+
   "WHERE slack_member_id=?")
  .bind(name,nullable(after.email),team,role,active,time,time,who,id),
  db.prepare("UPDATE user_role_assignments SET effective_to_utc=? "+
    "WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=?) "+
    "AND effective_to_utc IS NULL AND "+
    "(operational_team IS NOT ? OR role_code IS NOT ? OR ?<>1)")
  .bind(time,id,team,role,active),
  db.prepare("INSERT INTO user_role_assignments "+
    "(user_id,operational_team,role_code,effective_from_utc,evidence_status,source_table,source_key) "+
    "SELECT u.user_id,?,?,?,'VERIFIED_EFFECTIVE_DATE','canonical_admin_writer',? "+
    "FROM user_registry u WHERE u.slack_member_id=? AND ?=1 "+
    "AND NOT EXISTS(SELECT 1 FROM user_role_assignments r WHERE r.user_id=u.user_id "+
    "AND r.role_code=? AND r.operational_team=? AND r.effective_to_utc IS NULL)")
  .bind(team,role,time,id,id,active,role,team)
 ];
 for(const [scope,valid] of [
   ['ORG_MANAGER',!!manager&&active===1],
   ['SDR_ATL',!!manager&&active===1&&role==='SDR'],
   ['ATL_TL',!!manager&&active===1&&role==='ATL']
 ]){
  q.push(db.prepare("UPDATE user_reporting_lines SET effective_to_utc=? "+
    "WHERE user_id=(SELECT user_id FROM user_registry WHERE slack_member_id=?) "+
    "AND relation_scope=? AND effective_to_utc IS NULL AND "+
    "(?=0 OR manager_user_id IS NOT "+
    "(SELECT user_id FROM user_registry WHERE slack_member_id=?))")
   .bind(time,id,scope,valid?1:0,manager));
  if(valid)q.push(db.prepare("INSERT INTO user_reporting_lines "+
    "(user_id,manager_user_id,relation_scope,effective_from_utc,evidence_status,source_table,source_key) "+
    "SELECT u.user_id,m.user_id,?,?,'VERIFIED_EFFECTIVE_DATE','canonical_admin_writer',? "+
    "FROM user_registry u JOIN user_registry m ON m.slack_member_id=? "+
    "WHERE u.slack_member_id=? AND u.user_id<>m.user_id "+
    "AND NOT EXISTS(SELECT 1 FROM user_reporting_lines l "+
    "WHERE l.user_id=u.user_id AND l.relation_scope=? AND l.effective_to_utc IS NULL)")
   .bind(scope,time,id,manager,id,scope));
 }
 return q;
}

/** Client assignment history; unknown owners are not converted into IDs. */
export function prepareCanonicalClientStatements(db,{account,after={},actor,at}={}){
 requireDb(db);
 const key=clean(account),time=timestamp(at),who=clean(actor),active=Number(after.active);
 if(!key||!who||![0,1].includes(active))
   throw Error('Invalid canonical client profile or authorized actor.');
 const q=[
  db.prepare("INSERT OR IGNORE INTO client_registry(account_key,registration_source) VALUES(?,'verified_onboarding')").bind(key),
  db.prepare("UPDATE client_registry SET display_name=?,operational_active=?,"+
    "profile_source='account_team_mapping_snapshot',profile_observed_at_utc=?,"+
    "source_updated_at=?,source_updated_by_member_id=? WHERE account_key=?")
   .bind(key,active,time,time,who,key)
 ];
 for(const [field,role] of Object.entries(ownerFields)){
  if(!Object.hasOwn(after,field))continue;
  const member=nullable(after[field]);
  q.push(db.prepare("UPDATE client_team_assignments SET effective_to_utc=? "+
    "WHERE client_id=(SELECT client_id FROM client_registry WHERE account_key=?) "+
    "AND responsibility=? AND effective_to_utc IS NULL AND "+
    "(?=0 OR user_id IS NOT (SELECT user_id FROM user_registry WHERE slack_member_id=?))")
   .bind(time,key,role,active,member));
  if(member&&active===1)q.push(db.prepare("INSERT INTO client_team_assignments "+
    "(client_id,user_id,responsibility,effective_from_utc,evidence_status,source_table,source_key) "+
    "SELECT c.client_id,u.user_id,?,?,'VERIFIED_EFFECTIVE_DATE','canonical_admin_writer',? "+
    "FROM client_registry c JOIN user_registry u ON u.slack_member_id=? "+
    "WHERE c.account_key=? AND NOT EXISTS(SELECT 1 FROM client_team_assignments a "+
    "WHERE a.client_id=c.client_id AND a.responsibility=? AND a.effective_to_utc IS NULL)")
   .bind(role,time,key,member,key,role));
 }
 return q;
}
