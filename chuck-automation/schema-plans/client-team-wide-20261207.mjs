/** Stage 1 schema/rotation plan. Not a runtime writer or an applied migration. */
export const ROLES = Object.freeze(['SDR','ATL','APM','PM','COE']);
export const HISTORY = Object.freeze(Array.from({length:5},(_,i)=>'previous_assignment_'+(i+1)));
const NEXT='client_team_assignments_next';
const FINAL='client_team_assignments';
const idColumn=role=>role.toLowerCase()+'_id';
const path=role=>'$.'+role;
const rolePaths=ROLES.map(r=>"'"+path(r)+"'").join(',');
const jsonShape=col=>"json_valid("+col+") AND json_type("+col+")='object' AND json_remove("+col+","+rolePaths+")='{}'";

// The historical table is only read; create and populate the replacement
// during a coordinated transaction, never by application startup.
export function prepareSql(){
 const currentChecks=ROLES.map(role=>{
  const id=idColumn(role), p=path(role),j='current_assignment';
  return "CHECK (("+id+" IS NULL AND json_type("+j+",'"+p+"') IS NULL) OR ("+id+" IS NOT NULL AND COALESCE(json_type("+j+",'"+p+"')='object' AND json_type("+j+",'"+p+".user_id')='integer' AND json_extract("+j+",'"+p+".user_id')="+id+" AND json_type("+j+",'"+p+".effective_to_utc')='null',0)))";
 });
 const historyChecks=HISTORY.flatMap(col=>ROLES.map(role=>{
  const p=path(role);
  return "CHECK (json_type("+col+",'"+p+"') IS NULL OR COALESCE(json_type("+col+",'"+p+"')='object' AND json_type("+col+",'"+p+".user_id')='integer' AND json_extract("+col+",'"+p+".user_id')>0 AND json_type("+col+",'"+p+".effective_to_utc')='text' AND (json_type("+col+",'"+p+".effective_from_utc')='null' OR (json_type("+col+",'"+p+".effective_from_utc')='text' AND json_extract("+col+",'"+p+".effective_to_utc')>json_extract("+col+",'"+p+".effective_from_utc'))),0))";
 }));
 const chronologicalChecks=ROLES.map(role=>{
  const p=path(role),a="json_extract(current_assignment,'"+p+".effective_from_utc')",b="json_extract(previous_assignment_1,'"+p+".effective_to_utc')";
  return "CHECK ("+a+" IS NULL OR "+b+" IS NULL OR "+a+">="+b+")";
 });
 const cols=['client_id INTEGER PRIMARY KEY REFERENCES client_registry(client_id) ON DELETE RESTRICT',
  ...ROLES.map(role=>idColumn(role)+" INTEGER REFERENCES user_registry(user_id) ON DELETE RESTRICT CHECK ("+idColumn(role)+" IS NULL OR (typeof("+idColumn(role)+")='integer' AND "+idColumn(role)+">0))"),
  "current_assignment TEXT NOT NULL DEFAULT '{}' CHECK ("+jsonShape('current_assignment')+")",
  ...HISTORY.map(col=>col+" TEXT CHECK ("+col+" IS NULL OR ("+jsonShape(col)+"))"),
  ...currentChecks,...historyChecks,...chronologicalChecks];
 return "-- STAGED ONLY. Step 3 must reconcile and quiesce live writers before cutover.\nCREATE TABLE "+NEXT+" (\n  "+cols.join(',\n  ')+"\n);\n"+
 "WITH ranked AS (\n SELECT a.*,CASE WHEN effective_to_utc IS NULL THEN 0 ELSE ROW_NUMBER() OVER (PARTITION BY client_id,responsibility,(effective_to_utc IS NULL) ORDER BY effective_to_utc DESC,client_assignment_id DESC) END slot\n FROM "+FINAL+" a\n), packed AS (\n SELECT client_id,slot,\n  "+
 ROLES.map(role=>"MAX(CASE WHEN responsibility='"+role+"' THEN user_id END) AS "+idColumn(role)).join(',\n  ')+
 ",\n  json_group_object(responsibility,json_object('client_assignment_id',client_assignment_id,'user_id',user_id,'effective_from_utc',effective_from_utc,'effective_to_utc',effective_to_utc,'observed_at_utc',observed_at_utc,'evidence_status',evidence_status,'source_table',source_table,'source_key',source_key)) AS assignment\n FROM ranked WHERE slot BETWEEN 0 AND 5 GROUP BY client_id,slot\n)\nINSERT INTO "+NEXT+" (client_id,"+ROLES.map(idColumn).join(',')+",current_assignment,"+HISTORY.join(',')+")\nSELECT c.client_id,"+ROLES.map(role=>'p.'+idColumn(role)).join(',')+",COALESCE(p.assignment,'{}'),"+HISTORY.map((_,i)=>'h'+(i+1)+'.assignment').join(',')+"\nFROM client_registry c LEFT JOIN packed p ON p.client_id=c.client_id AND p.slot=0\n"+
 HISTORY.map((_,i)=>"LEFT JOIN packed h"+(i+1)+" ON h"+(i+1)+".client_id=c.client_id AND h"+(i+1)+".slot="+(i+1)).join('\n')+";\n"+
 ROLES.map(role=>"CREATE INDEX idx_client_team_wide_"+role.toLowerCase()+" ON "+NEXT+"("+idColumn(role)+") WHERE "+idColumn(role)+" IS NOT NULL;").join('\n')+'\n';
}

// Parameters: ?1 = verified numeric employee ID or NULL; ?2 = canonical ISO UTC
// effective time; ?3 = client ID; ?4 = authoritative account key. Caller must
// enforce authorization, active role/hierarchy, CAS and atomic admin audit.
// All SET expressions read the original row, so only this role shifts.
export function rotationSql(role,table=FINAL){
 if(!ROLES.includes(role)||![FINAL,NEXT].includes(table))throw Error('Unsupported role or table');
 const id=idColumn(role),p=path(role);
 const old="json_extract(current_assignment,'"+p+"')";
 const incoming="json_object('client_assignment_id',NULL,'user_id',CAST(?1 AS INTEGER),'effective_from_utc',?2,'effective_to_utc',NULL,'observed_at_utc',strftime('%Y-%m-%dT%H:%M:%fZ','now'),'evidence_status','VERIFIED_EFFECTIVE_DATE','source_table','canonical_admin_writer','source_key',?4)";
 const shifts=HISTORY.map((col,i)=>{
  const dest="COALESCE("+col+",'{}')";
  const value=i===0?"json_set("+dest+",'"+p+"',json(json_set("+old+",'$.effective_to_utc',?2)))":
   "CASE WHEN json_type("+HISTORY[i-1]+",'"+p+"') IS NULL THEN NULLIF(json_remove("+dest+",'"+p+"'),'{}') ELSE json_set("+dest+",'"+p+"',json(json_extract("+HISTORY[i-1]+",'"+p+"'))) END";
  return col+"=CASE WHEN "+id+" IS NULL THEN "+col+" ELSE "+value+" END";
 });
 return "UPDATE "+table+" SET "+id+"=?1,\n current_assignment=CASE WHEN ?1 IS NULL THEN json_remove(current_assignment,'"+p+"') ELSE json_set(current_assignment,'"+p+"',"+incoming+") END,\n "+shifts.join(',\n ')+"\nWHERE client_id=?3 AND "+id+" IS NOT ?1";
}
