// Atomic D1 integer-ID cutover. Only execute after an isolated rehearsal,
// compatible Worker versions, production write freeze and Time Travel bookmark.
// No permanent alias or guard table remains after successful execution.
export function buildIntegerCutover(schema, columns) {
 const targets={qbo_records:'id',qbo_activity:'response_id',qbo_admin_archives:'record_id',qbo_admin_field_overrides:'record_id',pm_assignment_dm_outbox:'response_id',qbo_admin_action_audit:'record_id',QBO_NA_DB:'id',chuck_report_sod_meetings:'meeting_id'};
 const alias='qbo_response_id_aliases',guard='__qbo_integer_migration_guard';
 const qi=s=>'"'+s.replace(/"/g,'""')+'"';
 const esc=s=>s.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&');
 const mentions=(sql,name)=>new RegExp('(?:^|[^A-Za-z0-9_])'+esc(name)+'(?:$|[^A-Za-z0-9_])','i').test(sql||'');
 const active=new Set([...Object.keys(targets),'qbo_legacy_identity_evidence_v1']);
 const views=schema.filter(x=>x.type==='view'&&x.sql);
 let changed=true;
 while(changed){changed=false;for(const v of views)if(!active.has(v.name)&&[...active].some(n=>mentions(v.sql,n))){active.add(v.name);changed=true;}}
 const dependentViews=views.filter(v=>active.has(v.name));
 const triggers=schema.filter(x=>x.type==='trigger'&&x.sql&&(active.has(x.tbl_name)||[...active].some(n=>mentions(x.sql,n))));
 const indexes=schema.filter(x=>x.type==='index'&&x.sql&&Object.hasOwn(targets,x.tbl_name));
 const statements=[],guardLabels=[];
 const add=sql=>statements.push({sql});
 const check=(label,expr)=>{
  guardLabels.push(label);
  add('INSERT INTO '+qi(guard)+'('+qi(label)+') SELECT CASE WHEN ('+expr+') THEN 1 ELSE 0 END');
 };
 if(schema.some(x=>x.name===guard||x.name.startsWith('__qbo_int_new_')))throw Error('Unexpected leftover migration objects');
 if(!schema.some(x=>x.name===alias&&x.type==='table'))throw Error('Temporary ID map required');
 check('coverage',"NOT EXISTS(SELECT 1 FROM qbo_records r LEFT JOIN "+alias+" m ON r.id=m.legacy_response_id WHERE m.response_id IS NULL) AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives a LEFT JOIN "+alias+" m ON a.record_id=m.legacy_response_id WHERE m.response_id IS NULL)");
 check('reservations',"NOT EXISTS(SELECT 1 FROM "+alias+" m WHERE NOT EXISTS(SELECT 1 FROM qbo_records r WHERE r.id=m.legacy_response_id) AND NOT EXISTS(SELECT 1 FROM qbo_admin_archives a WHERE a.record_id=m.legacy_response_id))");
 check('valid_ids',"NOT EXISTS(SELECT 1 FROM "+alias+" m WHERE typeof(m.response_id)<>'integer' OR m.response_id<=0)");
 check('task_refs_before',"NOT EXISTS(SELECT 1 FROM qbo_activity a,json_each(a.scheduled_actions_json) j WHERE CAST(json_extract(j.value,'$.data.meeting_id') AS TEXT) IS NOT CAST(a.response_id AS TEXT))");
 for(const v of dependentViews.slice().reverse())add('DROP VIEW '+qi(v.name));
 for(const t of triggers)add('DROP TRIGGER '+qi(t.name));
 for(const [table,key] of Object.entries(targets)){
  const original=schema.find(x=>x.type==='table'&&x.name===table);
  if(!original?.sql||!columns[table]?.includes(key))throw Error('Missing table/key '+table);
  const tmp='__qbo_int_new_'+table;
  const createPattern=new RegExp('^CREATE\\s+TABLE\\s+(?:"'+esc(table)+'"|'+esc(table)+')(?=\\s*\\()','i');
  const keyPattern=new RegExp('(^|[\\s,(])("'+esc(key)+'"|'+esc(key)+')\\s+TEXT\\b','i');
  if(!createPattern.test(original.sql)||!keyPattern.test(original.sql))throw Error('Unexpected DDL '+table);
  add(original.sql.replace(createPattern,'CREATE TABLE '+qi(tmp)).replace(keyPattern,(_,lead,col)=>lead+col+' INTEGER CHECK(typeof('+qi(key)+")='integer' AND "+qi(key)+' BETWEEN 1 AND 9007199254740991)'));
  const cols=columns[table].map(qi).join(',');
  const values=columns[table].map(c=>{
   if(c===key)return 'm.response_id';
   if(table==='qbo_admin_archives'&&c==='snapshot_json')return "CASE WHEN s."+qi(key)+"=CAST(m.response_id AS TEXT) THEN s.snapshot_json ELSE json_set(s.snapshot_json,'$.id',m.response_id) END";
   if(table==='qbo_activity'&&c==='scheduled_actions_json')return "CASE WHEN s."+qi(key)+"=CAST(m.response_id AS TEXT) OR json_array_length(s.scheduled_actions_json)=0 THEN s.scheduled_actions_json ELSE (SELECT json_group_array(json(json_set(value,'$.data.meeting_id',CAST(m.response_id AS TEXT)))) FROM json_each(s.scheduled_actions_json)) END";
   return 's.'+qi(c);
  }).join(',');
  const expected='SELECT '+values+' FROM '+qi(table)+' s JOIN '+qi(alias)+' m ON m.legacy_response_id=CAST(s.'+qi(key)+' AS TEXT)';
  add('INSERT INTO '+qi(tmp)+'('+cols+') '+expected);
  check('parity_'+table,'(SELECT COUNT(*) FROM '+qi(tmp)+')=(SELECT COUNT(*) FROM '+qi(table)+') AND NOT EXISTS('+expected+' EXCEPT SELECT '+cols+' FROM '+qi(tmp)+') AND NOT EXISTS(SELECT '+cols+' FROM '+qi(tmp)+' EXCEPT '+expected+')');
 }
 // Obsolete CHQ-only evidence remains historical. Normalize only linked refs.
 add("UPDATE qbo_legacy_identity_evidence_v1 SET response_id=(SELECT CAST(m.response_id AS TEXT) FROM "+alias+" m WHERE m.legacy_response_id=qbo_legacy_identity_evidence_v1.response_id) WHERE EXISTS(SELECT 1 FROM "+alias+" m WHERE m.legacy_response_id=qbo_legacy_identity_evidence_v1.response_id)");
 for(const table of Object.keys(targets)){add('DROP TABLE '+qi(table));add('ALTER TABLE '+qi('__qbo_int_new_'+table)+' RENAME TO '+qi(table));}
 for(const idx of indexes)add(idx.sql);
 for(const v of dependentViews)add(v.sql);
 for(const t of triggers){
  const sql=['trg_qbo_activity_qfr_approval_observed','trg_qbo_twotable_qfr_reschedule'].includes(t.name)?t.sql.replace(/\s+AND NEW\.id GLOB '\[1-9\]\*' AND NEW\.id NOT GLOB '\*\[\^0-9\]\*' AND LENGTH\(NEW\.id\)<=15/g,''):t.sql;
  add(sql);
 }
 check('journey_refs',"NOT EXISTS(SELECT 1 FROM qbo_activity a LEFT JOIN qbo_records q ON q.id=a.response_id WHERE q.id IS NULL OR q.qbo<>'Meeting') AND NOT EXISTS(SELECT 1 FROM qbo_records q LEFT JOIN qbo_activity a ON q.id=a.response_id WHERE q.qbo='Meeting' AND a.response_id IS NULL)");
 check('task_refs_after',"NOT EXISTS(SELECT 1 FROM qbo_activity a,json_each(a.scheduled_actions_json) j WHERE CAST(json_extract(j.value,'$.data.meeting_id') AS TEXT) IS NOT CAST(a.response_id AS TEXT))");
 for(const [table,key] of Object.entries(targets))check('type_'+table,"NOT EXISTS(SELECT 1 FROM "+qi(table)+" WHERE typeof("+qi(key)+")<>'integer' OR "+qi(key)+"<=0)");
 check('archive_restore_key',"NOT EXISTS(SELECT 1 FROM qbo_admin_archives WHERE CAST(json_extract(snapshot_json,'$.id') AS INTEGER) IS NOT record_id)");
 add('DROP TABLE '+qi(alias));
 add('DROP TABLE '+qi(guard));
 statements.unshift({sql:'CREATE TABLE '+qi(guard)+' ('+guardLabels.map(label=>qi(label)+' INTEGER DEFAULT 1 CONSTRAINT '+qi(label)+' CHECK('+qi(label)+'=1)').join(',')+')'});
 return {statements,targets,dependentViews:dependentViews.map(v=>v.name),triggers:triggers.map(t=>t.name),indexes:indexes.map(t=>t.name)};
}
