/** Step 2: schema-neutral assignment interface and transactional cutover.
 * No production DDL is executed by importing this module.
 * One physical canonical mapping table remains after cutover.
 */
import {ROLES,HISTORY,prepareSql} from './client-team-wide-20261207.mjs';
export const BRIDGE='v_client_team_assignment_rows';
const PHYSICAL='client_team_assignments', NEXT=PHYSICAL+'_next';
const WRITER='trg_client_team_assignment_command';
const COLS=['client_assignment_id','client_id','user_id','responsibility','effective_from_utc','effective_to_utc','observed_at_utc','evidence_status','source_table','source_key'];
const roleList=ROLES.map(r=>"'"+r+"'").join(',');
const column=r=>r.toLowerCase()+'_id';
const jp=r=>"'$."+r+"'";
const qn=n=>'"'+String(n).replaceAll('"','""')+'"';
const checkedTable=t=>{if(![PHYSICAL,NEXT].includes(t))throw Error('Unexpected physical table');return t};
const guard="SELECT CASE WHEN NEW.client_id IS NULL OR NOT EXISTS(SELECT 1 FROM client_registry WHERE client_id=NEW.client_id) OR NEW.responsibility IS NULL OR NEW.responsibility NOT IN ("+roleList+") OR NEW.effective_to_utc IS NOT NULL OR NEW.observed_at_utc IS NULL OR julianday(NEW.observed_at_utc) IS NULL OR NEW.evidence_status IS NULL OR NEW.evidence_status NOT IN ('CURRENT_SOURCE_ONLY','VERIFIED_EFFECTIVE_DATE') OR NEW.source_table IS NULL OR NEW.source_table NOT IN ('canonical_admin_writer','account_team_mapping') OR NEW.source_key IS NULL OR NOT EXISTS(SELECT 1 FROM client_registry WHERE client_id=NEW.client_id AND account_key=NEW.source_key) OR (NEW.evidence_status='VERIFIED_EFFECTIVE_DATE' AND (NEW.effective_from_utc IS NULL OR NEW.effective_from_utc<>NEW.observed_at_utc)) OR (NEW.evidence_status='CURRENT_SOURCE_ONLY' AND NEW.effective_from_utc IS NOT NULL) OR (NEW.user_id IS NOT NULL AND (NEW.user_id<>CAST(NEW.user_id AS INTEGER) OR NOT EXISTS(SELECT 1 FROM user_registry WHERE user_id=NEW.user_id))) THEN RAISE(ABORT,'Invalid canonical client team command') END;";
export function legacyBridgeSql(){
 return "CREATE VIEW "+BRIDGE+" AS SELECT "+COLS.join(',')+" FROM "+PHYSICAL+";\n"+
 "CREATE TRIGGER "+WRITER+" INSTEAD OF INSERT ON "+BRIDGE+" BEGIN\n"+guard+"\n"+
 "UPDATE "+PHYSICAL+" SET effective_to_utc=NEW.observed_at_utc WHERE client_id=NEW.client_id AND responsibility=NEW.responsibility AND effective_to_utc IS NULL AND user_id IS NOT NEW.user_id;\n"+
 "INSERT INTO "+PHYSICAL+"(client_id,user_id,responsibility,effective_from_utc,observed_at_utc,evidence_status,source_table,source_key) SELECT NEW.client_id,NEW.user_id,NEW.responsibility,NEW.effective_from_utc,NEW.observed_at_utc,NEW.evidence_status,NEW.source_table,NEW.source_key WHERE NEW.user_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "+PHYSICAL+" WHERE client_id=NEW.client_id AND responsibility=NEW.responsibility AND effective_to_utc IS NULL);\nEND;\n";
}
// Expand at most six stored slots; a view is not a second assignment store.
// Retain original assignment IDs where known; new wide assignments have NULL IDs.
export function wideRowsSql(table=PHYSICAL){
 checkedTable(table);
 // D1 limits compound SELECT expansion in nested legacy read models.
 // Traverse the six JSON objects through one SELECT instead of UNION ALL.
 const slots=['current_assignment',...HISTORY].map(slot=>"json(t."+slot+")").join(',');
 const value=k=>"json_extract(j.value,'$."+k+"')";
 return "SELECT "+value('client_assignment_id')+" AS client_assignment_id,t.client_id,"+
  value('user_id')+" AS user_id,j.key AS responsibility,"+
  COLS.slice(4).map(k=>value(k)+" AS "+k).join(',')+
  " FROM "+table+" t,json_each(json_array("+slots+")) slot,json_each(slot.value) j WHERE j.key IN ("+roleList+")";
}
function wideRotation(role,table){
 const id=column(role),p=jp(role),old="json_extract(current_assignment,"+p+")";
 const incoming="json_object('client_assignment_id',NULL,'user_id',CAST(NEW.user_id AS INTEGER),'effective_from_utc',NEW.effective_from_utc,'effective_to_utc',NULL,'observed_at_utc',NEW.observed_at_utc,'evidence_status',NEW.evidence_status,'source_table',NEW.source_table,'source_key',NEW.source_key)";
 const shifts=HISTORY.map((col,i)=>{
  const dest="COALESCE("+col+",'{}')";
  const value=i===0?"json_set("+dest+","+p+",json(json_set("+old+",'$.effective_to_utc',NEW.observed_at_utc)))":
   "CASE WHEN json_type("+HISTORY[i-1]+","+p+") IS NULL THEN NULLIF(json_remove("+dest+","+p+"),'{}') ELSE json_set("+dest+","+p+",json(json_extract("+HISTORY[i-1]+","+p+"))) END";
  return col+"=CASE WHEN "+id+" IS NULL THEN "+col+" ELSE "+value+" END";
 });
 return "UPDATE "+table+" SET "+id+"=NEW.user_id,current_assignment=CASE WHEN NEW.user_id IS NULL THEN json_remove(current_assignment,"+p+") ELSE json_set(current_assignment,"+p+","+incoming+") END,"+shifts.join(',')+" WHERE client_id=NEW.client_id AND NEW.responsibility='"+role+"' AND "+id+" IS NOT NEW.user_id;";
}
export function wideBridgeSql(table=PHYSICAL){
 checkedTable(table);
 return "CREATE VIEW "+BRIDGE+" AS "+wideRowsSql(table)+";\n"+
 "CREATE TRIGGER "+WRITER+" INSTEAD OF INSERT ON "+BRIDGE+" BEGIN\n"+guard+"\n"+
 "INSERT OR IGNORE INTO "+table+"(client_id) VALUES(NEW.client_id);\n"+
 ROLES.map(role=>wideRotation(role,table)).join('\n')+"\nEND;\n"+
 "CREATE TRIGGER trg_client_team_wide_enroll AFTER INSERT ON client_registry BEGIN INSERT OR IGNORE INTO "+table+"(client_id) VALUES(NEW.client_id); END;\n"+
 "CREATE TRIGGER trg_client_team_history_user_delete BEFORE DELETE ON user_registry WHEN EXISTS(SELECT 1 FROM "+BRIDGE+" WHERE user_id=OLD.user_id) BEGIN SELECT RAISE(ABORT,'Client assignment references employee'); END;\n"+
 "CREATE TRIGGER trg_client_team_history_user_rekey BEFORE UPDATE OF user_id ON user_registry WHEN NEW.user_id<>OLD.user_id AND EXISTS(SELECT 1 FROM "+BRIDGE+" WHERE user_id=OLD.user_id) BEGIN SELECT RAISE(ABORT,'Client assignment references employee'); END;\n";
}
export const DEPENDENT_VIEWS=Object.freeze(['v_canonical_account_team_current','v_canonical_coe_scope_current','v_canonical_stage2_data_quality','v_canonical_client_owner_ref_evidence','SDRTL-Client-Overview','v_canonical_daily_qbo_current']);
export const LEGACY_TRIGGERS=Object.freeze(['trg_can2_client_insert','trg_can2_client_update','trg_can2_client_delete']);
const commandColumns='(client_id,user_id,responsibility,effective_from_utc,observed_at_utc,evidence_status,source_table,source_key)';
function legacyCommand(role,deleted=false){
 const ref=deleted?'OLD':'NEW',owner=deleted?'NULL':"CASE WHEN NEW.active=1 THEN (SELECT user_id FROM user_registry WHERE slack_member_id=NEW."+role.toLowerCase()+"_member_id) ELSE NULL END";
 return "INSERT INTO "+BRIDGE+commandColumns+" SELECT c.client_id,"+owner+",'"+role+"',NULL,strftime('%Y-%m-%dT%H:%M:%fZ','now'),'CURRENT_SOURCE_ONLY','account_team_mapping',"+ref+".account FROM client_registry c WHERE c.account_key="+ref+".account;";
}
export function rewriteLegacyTrigger(name,sql){
 if(!LEGACY_TRIGGERS.includes(name)||typeof sql!=='string')throw Error('Unrecognized compatibility trigger');
 // SQLite/D1 quotes renamed references after a reverse migration.
 sql=sql.replace(/"client_team_assignments"/g,'client_team_assignments');
 if(name.endsWith('_delete')){
  const re=/UPDATE client_team_assignments SET effective_to_utc=[^;]+;/g;
  if([...sql.matchAll(re)].length!==1)throw Error('Unexpected legacy delete trigger');
  return sql.replace(re,ROLES.map(r=>legacyCommand(r,true)).join('\n  '));
 }
 const seen=new Set();
 const re=/UPDATE client_team_assignments SET effective_to_utc=[^;]+;\s*INSERT INTO client_team_assignments[^;]+;/g;
 const result=sql.replace(re,block=>{
  const role=block.match(/AND responsibility='(SDR|ATL|APM|PM|COE)' AND effective_to_utc IS NULL/)?.[1];
  if(!role||seen.has(role)||!block.includes('NEW.'+role.toLowerCase()+'_member_id'))throw Error('Unexpected legacy assignment block');
  seen.add(role);return legacyCommand(role);
 });
 if(seen.size!==ROLES.length||/\bclient_team_assignments\b/.test(result))throw Error('Incomplete legacy trigger rewrite');
 return result;
}
const dependencySql=(schema,name,type)=>{
 const found=schema.filter(x=>x.name===name&&x.type===type&&typeof x.sql==='string');
 if(found.length!==1)throw Error('Missing or duplicate schema dependency: '+name);
 return found[0].sql;
};
function parityGuardSql(){
 // Fail closed if >5 past records appear before release; refresh the backup and
 // decide retention explicitly instead of silently deleting any source record.
 const cols=COLS.join(',');
 return "CREATE TABLE client_team_cutover_guard(ok INTEGER NOT NULL CHECK(ok=1));\n"+
 "INSERT INTO client_team_cutover_guard WITH old_rows AS (SELECT "+cols+" FROM "+PHYSICAL+"),new_rows AS ("+wideRowsSql(NEXT)+") SELECT CASE WHEN (SELECT count(*) FROM "+NEXT+")=(SELECT count(*) FROM client_registry) AND (SELECT count(*) FROM old_rows)=(SELECT count(*) FROM new_rows) AND NOT EXISTS(SELECT * FROM old_rows EXCEPT SELECT * FROM new_rows) AND NOT EXISTS(SELECT * FROM new_rows EXCEPT SELECT * FROM old_rows) THEN 1 ELSE 0 END;\nDROP TABLE client_team_cutover_guard;\n";
}
// Caller must apply all statements in ONE verified transaction, after both
// code candidates are live with the bridge. Never execute partial SQL.
export function cutoverSql(schema){
 const known=new Set([PHYSICAL,BRIDGE,WRITER,'v_client_current_team','idx_client_assignments_user','ux_client_responsibility_active',...DEPENDENT_VIEWS,...LEGACY_TRIGGERS]);
 for(const row of schema)if(typeof row.sql==='string'&&/\bclient_team_assignments\b/i.test(row.sql)&&!known.has(row.name))throw Error('Unexpected dependent object: '+row.name);
 const old=dependencySql(schema,PHYSICAL,'table');
 if(!/responsibility\s+TEXT/i.test(old)||/\batl_id\s+INTEGER/i.test(old))throw Error('Source is not the expected row schema');
 dependencySql(schema,BRIDGE,'view');dependencySql(schema,WRITER,'trigger');
 const views=DEPENDENT_VIEWS.map(n=>dependencySql(schema,n,'view').replace(/\bclient_team_assignments\b/g,BRIDGE));
 const triggers=LEGACY_TRIGGERS.map(n=>rewriteLegacyTrigger(n,dependencySql(schema,n,'trigger')));
 return prepareSql()+parityGuardSql()+
 "DROP TRIGGER "+WRITER+";\nDROP VIEW "+BRIDGE+";\nDROP VIEW IF EXISTS v_client_current_team;\n"+
 LEGACY_TRIGGERS.map(n=>"DROP TRIGGER "+qn(n)+";").join('\n')+'\n'+
 DEPENDENT_VIEWS.map(n=>"DROP VIEW "+qn(n)+";").join('\n')+'\n'+
 "DROP TABLE "+PHYSICAL+";\n"+wideBridgeSql(NEXT)+
 views.map(sql=>sql.replace(/;?\s*$/,';')).join('\n')+'\n'+
 triggers.map(sql=>sql.replace(/;?\s*$/,';')).join('\n')+'\n'+
 "ALTER TABLE "+NEXT+" RENAME TO "+PHYSICAL+";\n";
}
