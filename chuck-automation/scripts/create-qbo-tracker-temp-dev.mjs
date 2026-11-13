// Generate a TEMPORARY, localhost-only D1-binding Worker for one fixed migration.
// This is never deployed or committed as a Worker. No arbitrary SQL endpoint.
import fs from 'node:fs';
import path from 'node:path';
import {buildQboProductionUpsertSql} from '../src/features/qbo-intake/qboProductionWriter.js';
import {QBO_COLUMNS} from '../src/data/qfr/sync/d1Sync.js';
const root=process.cwd();
const intake=fs.readFileSync(path.join(root,'migrations/qbo-intake-001.sql'),'utf8');
const tracker=fs.readFileSync(path.join(root,'migrations/qbo-tracker-test-001.sql'),'utf8');
const links=fs.readFileSync(path.join(root,'migrations/qbo-intake-links-002.sql'),'utf8');

const formMigration=fs.readFileSync(path.join(root,'migrations/qbo-intake-form-002.sql'),'utf8');
const ridMigration=fs.readFileSync(path.join(root,'migrations/qbo-rid-a-series-001.sql'),'utf8');
if(!ridMigration.includes('CREATE TABLE IF NOT EXISTS qbo_rid_sequence')||
   !ridMigration.includes('INSERT OR IGNORE INTO qbo_rid_sequence')||
   !ridMigration.includes("WHERE series='A'")||
   /\b(?:INSERT INTO|UPDATE|DELETE FROM|DROP TABLE|ALTER TABLE)\s+qbo_records\b/i.test(ridMigration))
  throw Error('Unsafe or missing source-controlled A-series RID migration');
const ridStatements=ridMigration.split(';').map(chunk=>
  chunk.split('\n').filter(line=>!line.trim().startsWith('--')).join(' ').trim()
).filter(Boolean);
if(ridStatements.length!==3||
   !ridStatements[0].startsWith('CREATE TABLE IF NOT EXISTS qbo_rid_sequence')||
   !ridStatements[1].startsWith('INSERT OR IGNORE INTO qbo_rid_sequence')||
   !ridStatements[2].startsWith('UPDATE qbo_rid_sequence SET'))
  throw Error('Unexpected A-series migration statement shape');
const FORM_COLUMNS=['source','os_update','call_recording_url'];
if(!FORM_COLUMNS.every(column=>formMigration.includes(
  'ALTER TABLE qbo_intake_submissions ADD COLUMN '+column+' TEXT;')))
  throw Error('Missing exact approved QBO form migration fields');
const triggerStart=tracker.indexOf('CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_insert');
const triggerEnd=tracker.indexOf('\nEND;',triggerStart);
if(triggerStart<0||triggerEnd<0)throw Error('QBO tracker insert trigger missing');
const formInsertTrigger=tracker.slice(triggerStart,triggerEnd+5).trim();
if(!formInsertTrigger.includes('NEW.source')||
   !formInsertTrigger.includes('NEW.os_update')||
   !formInsertTrigger.includes('NEW.call_recording_url')||
   !formInsertTrigger.endsWith('END;'))throw Error('Unsafe QBO form trigger migration');

const linkStatements=links.split('-- NEXT_SQL --').map(x=>x.split('\n').filter(line=>!line.trim().startsWith('--')).join('\n').trim()).filter(Boolean);
if(linkStatements.length!==3||
   !linkStatements[0].includes('CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_insert')||
   !linkStatements[1].startsWith('CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_status')||
   !linkStatements[2].startsWith('CREATE VIEW IF NOT EXISTS qbo_tracker_test_enriched')||
   /\b(?:DROP|ALTER|DELETE|UPDATE|INSERT)\s+qbo_records\b/i.test(links))throw Error('Unsafe or missing smoke test linkage SQL');
if(!intake.includes('CREATE TABLE IF NOT EXISTS qbo_intake_submissions')||
   !tracker.includes('CREATE TABLE IF NOT EXISTS qbo_tracker_test (')||
   !tracker.includes('id TEXT PRIMARY KEY NOT NULL')||
   !tracker.includes("CHECK (record_type IN ('Meeting','NonMeeting'))")||
   !tracker.includes('idx_qbo_tracker_test_date_type_status')||
   !tracker.includes('CREATE VIEW IF NOT EXISTS qbo_tracker_test_enriched')||
   /\b(?:INSERT INTO|UPDATE|DELETE FROM|DROP TABLE|ALTER TABLE)\s+qbo_records\b/i.test(intake+'\n'+tracker)) {
  throw new Error('Migration contains unexpected QBO operations: refused.');
}
const productionBackfillSql=buildQboProductionUpsertSql({bulk:true});
if(!productionBackfillSql.includes("ON CONFLICT(id) DO UPDATE SET")||
   !productionBackfillSql.includes("qbo_records.refresh_run_id='CHUCK_SLACK'")||
   !productionBackfillSql.includes("i.approval_status='APPROVED'")||
   productionBackfillSql.includes('DELETE FROM qbo_records'))throw Error('Unsafe QBO production projection SQL');
const cfg={
  name:'chuck-qbo-tracker-one-shot-dev',
  main:'src/qbo-tracker-one-shot-dev.js',
  compatibility_date:'2026-08-17',
  workers_dev:false,
  preview_urls:false,
  d1_databases:[{
    binding:'CHUCK_DATA_DB',
    database_name:'injcoedb',
    database_id:'c1de84d1-1068-44e5-a59a-39a22cba4a84',
    remote:true
  }]
};
fs.writeFileSync('wrangler.qbo-tracker-one-shot.jsonc',JSON.stringify(cfg,null,2)+'\n',{mode:0o600});
const worker=`
const EXPECTED_PRODUCTION_COLUMNS=${JSON.stringify(QBO_COLUMNS)};
const PRODUCTION_BACKFILL_SQL=${JSON.stringify(productionBackfillSql)};
const PRODUCTION_CHANNEL='C0CGFMA9E4E';
const LINKS_SQL=${JSON.stringify(linkStatements)};
const FORM_COLUMNS=${JSON.stringify(FORM_COLUMNS)};
const FORM_INSERT_TRIGGER=${JSON.stringify(formInsertTrigger)};
const RID_STATEMENTS=${JSON.stringify(ridStatements)};
const INTAKE_SQL=${JSON.stringify(intake)};
const TRACKER_SQL=${JSON.stringify(tracker)};
const safeJson=(object,status=200)=>new Response(JSON.stringify(object),{status,headers:{'content-type':'application/json'}});
async function inspect(db) {
  const original=(await db.prepare('PRAGMA table_info(qbo_records)').all()).results||[];
  const tracker=(await db.prepare('PRAGMA table_info(qbo_tracker_test)').all()).results||[];
  const keys=['name','type','notnull','dflt_value','pk'];
  const matches=original.length===51&&tracker.length===51&&
    original.every((x,i)=>keys.every(k=>x[k]===tracker[i]?.[k]));
  const sourceIndex=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='qbo_records' AND sql IS NOT NULL").all()).results||[];
  const trackerIndex=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='index' AND tbl_name='qbo_tracker_test' AND sql IS NOT NULL").all()).results||[];
  // Validate all eight production index column sequences without relying on
  // differences in CREATE INDEX whitespace or IF NOT EXISTS spelling.
  const indexed=sourceIndex.length===8&&trackerIndex.length===8&&
    (await Promise.all(sourceIndex.map(async source=>{
      const expected=source.name.replace(/^idx_qbo_/,'idx_qbo_tracker_test_');
      if(!trackerIndex.some(target=>target.name===expected))return false;
      const oldCols=(await db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').bind(source.name).all()).results||[];
      const newCols=(await db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').bind(expected).all()).results||[];
      return oldCols.length>0&&oldCols.length===newCols.length&&
        oldCols.every((row,i)=>row.name!==null&&row.name===newCols[i].name);
    }))).every(Boolean);
  const table=(await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='qbo_tracker_test'").first());
  const validated=String(table?.sql||'').includes('PRIMARY KEY NOT NULL')&&
    String(table?.sql||'').includes('CHECK')&&String(table?.sql||'').includes('DEFAULT 0');
  const stage=await db.prepare('SELECT COUNT(*) AS count FROM qbo_tracker_test').first();
  const intake=await db.prepare('SELECT COUNT(*) AS count FROM qbo_intake_submissions').first();
  const view=await db.prepare("SELECT name FROM sqlite_master WHERE type='view' AND name='qbo_tracker_test_enriched'").first();
  return {shape_match:matches,indexes_match:indexed,constraints_present:validated,
    columns:tracker.length,tracker_rows:Number(stage?.count||0),intake_rows:Number(intake?.count||0),mapping_view_exists:Boolean(view)};
}
export default {
 async fetch(request,env){
  if(request.method!=='POST'||request.headers.get('x-qbo-tracker-token')!==env.QBO_TEMP_TOKEN||
     !env.QBO_TEMP_TOKEN||env.QBO_TEMP_TOKEN.length<32)
    return new Response('Not Found',{status:404});
  const pathname=new URL(request.url).pathname;
  try{
   const db=env.CHUCK_DATA_DB;
   if(!db||typeof db.prepare!=='function'||typeof db.exec!=='function')
     return safeJson({ok:false,reason:'D1 binding unavailable'},503);
   if(pathname==='/preflight'){
    await Promise.all([
      db.prepare('SELECT record_type,id,account,qbo,approved,is_approved,refresh_run_id FROM qbo_records WHERE 0').all(),
      db.prepare('SELECT account,active FROM account_team_mapping WHERE 0').all(),
      db.prepare('SELECT sdr_member_id,atl_member_id,tl_member_id FROM sdr_reporting_mapping WHERE 0').all()
    ]);
    return safeJson({ok:true,database:'injcoedb',preflight:'ready'});
   }
   if(pathname==='/status'){
    const result=await db.prepare(
      "SELECT type,name FROM sqlite_master WHERE name IN ("+
      "'qbo_intake_submissions','qbo_intake_events','qbo_tracker_test',"+
      "'qbo_tracker_test_enriched','trg_qbo_intake_test_mirror_insert',"+
      "'trg_qbo_intake_test_mirror_status') ORDER BY name"
    ).all();
    return safeJson({ok:true,database:'injcoedb',objects:(result.results||[]).map(row=>({type:row.type,name:row.name}))});
   }
   if(pathname==='/upgrade-form'){
    // Schema-only change to pending QBO intake and its isolated test mirror.
    // No modification, deletion, or copying of QFR-managed qbo_records.
    const table=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='qbo_intake_submissions'").first();
    const trackerTable=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='qbo_tracker_test'").first();
    if(!table||!trackerTable)return safeJson({ok:false,reason:'Required QBO intake/test table missing'},409);
    const countBefore=await db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions").first();
    const trackerBefore=await db.prepare("SELECT COUNT(*) AS n FROM qbo_tracker_test").first();
    const columns=(await db.prepare("PRAGMA table_info(qbo_intake_submissions)").all()).results||[];
    const names=new Set(columns.map(row=>row.name));
    const missing=FORM_COLUMNS.filter(name=>!names.has(name));
    for(const name of missing)await db.prepare(
      "ALTER TABLE qbo_intake_submissions ADD COLUMN "+name+" TEXT").run();
    const originalTrigger=await db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_qbo_intake_test_mirror_insert'").first();
    const needsTrigger=!originalTrigger||!originalTrigger.sql?.includes('NEW.source')||
      !originalTrigger.sql?.includes('NEW.os_update')||
      !originalTrigger.sql?.includes('NEW.call_recording_url');
    if(needsTrigger){
      if(typeof db.batch!=='function')throw Error('Transactional DDL unavailable');
      await db.batch([
        db.prepare('DROP TRIGGER IF EXISTS trg_qbo_intake_test_mirror_insert'),
        db.prepare(FORM_INSERT_TRIGGER)
      ]);
    }
    const finalColumns=(await db.prepare("PRAGMA table_info(qbo_intake_submissions)").all()).results||[];
    const finalTrigger=await db.prepare(
      "SELECT sql FROM sqlite_master WHERE type='trigger' AND name='trg_qbo_intake_test_mirror_insert'").first();
    const countAfter=await db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions").first();
    const trackerAfter=await db.prepare("SELECT COUNT(*) AS n FROM qbo_tracker_test").first();
    const valid=FORM_COLUMNS.every(name=>finalColumns.some(column=>column.name===name))&&
      Boolean(finalTrigger?.sql?.includes('NEW.source'))&&
      Boolean(finalTrigger?.sql?.includes('NEW.os_update'))&&
      Boolean(finalTrigger?.sql?.includes('NEW.call_recording_url'))&&
      Number(countBefore?.n||0)===Number(countAfter?.n||0)&&
      Number(trackerBefore?.n||0)===Number(trackerAfter?.n||0);
    if(!valid)return safeJson({ok:false,reason:'QBO form migration verification failed'},503);
    return safeJson({ok:true,database:'injcoedb',operation:'qbo-intake-form-v2',
      columns:FORM_COLUMNS,columns_added:missing,trigger_upgraded:needsTrigger,
      intake_records:Number(countAfter?.n||0),tracker_records:Number(trackerAfter?.n||0),
      production_qfr_writes:0});
   }
   if(pathname==='/rid-status'||pathname==='/rid-migrate'){
    // Exact owner-only migration. No arbitrary SQL or customer fields in output.
    const required=await Promise.all([
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='qbo_intake_submissions'").first(),
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='qbo_records'").first()
    ]);
    if(required.some(value=>!value))
      return safeJson({ok:false,reason:'QBO source tables absent'},409);
    const before=await Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions").first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records").first()
    ]);
    const maxA=await db.prepare(
      "SELECT MAX(n) AS last FROM ("+
      "SELECT 0 AS n UNION ALL "+
      "SELECT CAST(SUBSTR(response_id,2) AS INTEGER) FROM qbo_intake_submissions "+
      " WHERE SUBSTR(response_id,1,1)='A' AND LENGTH(response_id) BETWEEN 2 AND 16 "+
      " AND SUBSTR(response_id,2) NOT GLOB '*[^0-9]*' UNION ALL "+
      "SELECT CAST(SUBSTR(id,2) AS INTEGER) FROM qbo_records "+
      " WHERE SUBSTR(id,1,1)='A' AND LENGTH(id) BETWEEN 2 AND 16 "+
      " AND SUBSTR(id,2) NOT GLOB '*[^0-9]*')"
    ).first();
    if(pathname==='/rid-migrate'){
      // D1 exec() is line-oriented. Prepared statements in one batch preserve
      // multi-line SQL semantics and roll the whole migration back on failure.
      if(typeof db.batch!=='function')throw Error('D1 batch unavailable');
      await db.batch(RID_STATEMENTS.map(sql=>db.prepare(sql)));
    }
    const seqTable=await db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='qbo_rid_sequence'"
    ).first();
    const sequence=seqTable?await db.prepare(
      "SELECT next_number FROM qbo_rid_sequence WHERE series='A'"
    ).first():null;
    const after=await Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions").first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records").first()
    ]);
    const verified=Boolean(sequence?.next_number)&&
      Number(sequence.next_number)>Number(maxA?.last||0)&&
      Number(sequence.next_number)<9007199254740991&&
      Number(before[0]?.n||0)===Number(after[0]?.n||0)&&
      Number(before[1]?.n||0)===Number(after[1]?.n||0);
    if(pathname==='/rid-migrate'&&!verified)
      return safeJson({ok:false,reason:'A-series migration did not validate'},503);
    return safeJson({ok:true,database:'injcoedb',operation:pathname==='/rid-migrate'?
      'qbo-rid-a-series-migrate':'qbo-rid-a-series-status',
      sequence_ready:verified,next_number:Number(sequence?.next_number||0),
      existing_source_max:Number(maxA?.last||0),
      intake_rows_unchanged:Number(before[0]?.n||0)===Number(after[0]?.n||0),
      production_qfr_rows_unchanged:Number(before[1]?.n||0)===Number(after[1]?.n||0),
      production_qfr_writes:0});
   }
   if(pathname==='/qbo-reviewers-status'){
    // OWNER-ONLY LIVE READ: SDR management active roster and assigned ATL status.
    // No Slack changes, no QBO writes, and no prospect data returned.
    const members=(await db.prepare(
      "SELECT member_id,name,team,role,active,manager_member_id "+
      "FROM org_people WHERE team='SDR' AND role IN ('ATL','TL') "+
      "AND active=1 ORDER BY role,name COLLATE NOCASE,member_id"
    ).all()).results||[];
    const assigned=(await db.prepare(
      "SELECT DISTINCT atl_member_id,tl_member_id FROM sdr_reporting_mapping "+
      "WHERE active=1 ORDER BY atl_member_id,tl_member_id"
    ).all()).results||[];
    const karan=await db.prepare(
      "SELECT member_id,name,team,role,active FROM org_people "+
      "WHERE member_id=? LIMIT 1"
    ).bind('U0B0T2WAKDF').first();
    const mapped=await db.prepare(
      "SELECT atl_member_id,tl_member_id,active FROM sdr_reporting_mapping "+
      "WHERE sdr_member_id=? LIMIT 1"
    ).bind('U0AVDCE4CNB').first();
    return safeJson({ok:true,database:'injcoedb',
      purpose:'qbo-active-reviewers-read-only',
      members,assigned,karan,mapped,
      production_qfr_writes:0});
   }
   if(pathname==='/qbo-nda-delivery-inspect'){
    // OWNER-ONLY READ. Inspect up to 8 recent records from the requesting SDR.
    // Never output prospect PII or auth tokens.
    const actor='U0AVDCE4CNB';
    const recent=(await db.prepare(
      "SELECT submission_id,response_id,created_at,qbo_type,approval_status,"+
      "sdr_member_id,atl_member_id,tl_member_id,source_channel_id "+
      "FROM qbo_intake_submissions WHERE sdr_member_id=? "+
      "ORDER BY created_at DESC LIMIT 8"
    ).bind(actor).all()).results||[];
    const items=[];
    for(const record of recent){
      const rawEvents=(await db.prepare(
        "SELECT event_type,happened_at,details_json FROM qbo_intake_events "+
        "WHERE submission_id=? ORDER BY happened_at ASC LIMIT 25"
      ).bind(record.submission_id).all()).results||[];
      const events=rawEvents.map(e=>{
        let detail={};
        try{detail=JSON.parse(e.details_json||'{}')}catch{}
        // Limit to known-safe delivery metadata. No prospect data.
        const {status='',channel_id='',ts='',error='',attempt=0}=detail;
        return {event_type:e.event_type,at:e.happened_at,
          ...(e.event_type?.startsWith('DELIVERY_')?{status,channel_id,ts,error,attempt}:{})};
      });
      const {submission_id,...safeRecord}=record;
      items.push({...safeRecord,events});
    }
    const atlMap=await db.prepare(
      "SELECT sdr_member_id,atl_member_id,tl_member_id,active "+
      "FROM sdr_reporting_mapping WHERE sdr_member_id=? LIMIT 1"
    ).bind(actor).first();
    return safeJson({ok:true,database:'injcoedb',purpose:'qbo-nda-delivery-read-only',
      items,atlMap,production_qfr_writes:0});
   }
   if(pathname==='/self-mapping-status'){
    // OWNER-ONLY READ: fixed member IDs, no arbitrary request parameters.
    const actor='U0AVDCE4CNB', atlId='U0B0T2WAKDF', tlId='U0AVCMQ7UK1';
    const ids=[actor,atlId,tlId];
    const people=(await db.prepare(
      "SELECT member_id,name,email,team,role,manager_member_id,active FROM org_people WHERE member_id IN (?,?,?)"
    ).bind(...ids).all()).results||[];
    const reporting=await db.prepare(
      "SELECT sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,tl_member_id,tl_name,active FROM sdr_reporting_mapping WHERE sdr_member_id=?"
    ).bind(actor).first();
    const subordinates=(await db.prepare(
      "SELECT member_id,name,role,active FROM org_people WHERE manager_member_id=? AND active=1"
    ).bind(actor).all()).results||[];
    const linkedAccounts=(await db.prepare(
      "SELECT account,coe_member_id,sdr_member_id,apm_member_id,pm_member_id,active FROM account_team_mapping WHERE active=1 AND (coe_member_id=? OR sdr_member_id=? OR apm_member_id=? OR pm_member_id=?)"
    ).bind(actor,actor,actor,actor).all()).results||[];
    const coeAtlCandidates=(await db.prepare(
      "SELECT a.member_id, a.name, a.manager_member_id, COALESCE(t.name,'') AS tl_name, COUNT(s.member_id) AS current_active_reports "+
      "FROM org_people a LEFT JOIN org_people t ON t.member_id=a.manager_member_id "+
      "LEFT JOIN org_people s ON s.manager_member_id=a.member_id AND s.active=1 "+
      "WHERE a.team='COE' AND a.role='COE_ATL' AND a.active=1 "+
      "GROUP BY a.member_id,a.name,a.manager_member_id,t.name ORDER BY a.name"
    ).all()).results||[];
    const history=(await db.prepare(
      "SELECT action,field_name,old_value,new_value,changed_at FROM mapping_audit_log "+
      "WHERE entity_type='person' AND entity_key=? ORDER BY changed_at DESC LIMIT 5"
    ).bind(actor).all()).results||[];
    return safeJson({ok:true,database:'injcoedb',purpose:'qbo-self-mapping-read-only',
      people,reporting,subordinates,linkedAccounts,coeAtlCandidates,history});
   }
   if(pathname==='/self-mapping-add-sdr-pilot'){
    // OWNER-ONLY TEMPORARY SDR COMPATIBILITY ROW. No writes to org_people,
    // active COE staff, account assignments, or qbo_records.
    const memberId='U0AVDCE4CNB', atlId='U0B0T2WAKDF', tlId='U0AVCMQ7UK1';
    const [org,atl,tl,prior,reportCount] = await Promise.all([
      db.prepare("SELECT member_id,team,role,manager_member_id,active FROM org_people WHERE member_id=?").bind(memberId).first(),
      db.prepare("SELECT member_id,name,email,team,role,manager_member_id,active FROM org_people WHERE member_id=?").bind(atlId).first(),
      db.prepare("SELECT member_id,name,email,team,role,active FROM org_people WHERE member_id=?").bind(tlId).first(),
      db.prepare("SELECT sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,atl_email,tl_member_id,tl_name,tl_email,active FROM sdr_reporting_mapping WHERE sdr_member_id=?").bind(memberId).first(),
      db.prepare("SELECT COUNT(*) AS n FROM org_people WHERE manager_member_id=? AND active=1").bind(memberId).first()
    ]);
    if(org && (org.team!=='SDR'||org.role!=='SDR'||org.manager_member_id!==atlId||org.active!==1))
      return safeJson({ok:false,reason:'Existing authoritative org_people role differs; refused compatibility insert'},409);
    if(!atl||!tl||atl.team!=='SDR'||atl.role!=='ATL'||atl.active!==1||
       !atl.name||!atl.email||atl.manager_member_id!==tlId||
       tl.team!=='SDR'||tl.role!=='TL'||tl.active!==1||!tl.name||!tl.email)
      return safeJson({ok:false,reason:'ATL/TL chain invalid; refused compatibility insert'},409);
    const expected={
      sdr_member_id:memberId,sdr_name:'Karan',sdr_email:'karan.b@insidejobsales.com',
      atl_member_id:atlId,atl_name:atl.name,atl_email:atl.email,
      tl_member_id:tlId,tl_name:tl.name,tl_email:tl.email,active:1
    };
    if(prior){
      const match=Object.keys(expected).every(key=>String(prior[key]??'')===String(expected[key]??''));
      if(!match)return safeJson({ok:false,reason:'Existing SDR reporting row differs; refused overwrite'},409);
      return safeJson({ok:true,action:'already-present',database:'injcoedb',
        sdr_member_id:memberId,atl_member_id:atlId,tl_member_id:tlId,
        coe_active_reports_preserved:Number(reportCount?.n||0),org_people_modified:false});
    }
    if(typeof db.batch!=='function')return safeJson({ok:false,reason:'D1 transaction support missing'},503);
    const now=new Date().toISOString();
    const auditId='CHUCK_QBO_PILOT_SDR_MAP_20261112_U0AVDCE4CNB';
    try{
      await db.batch([
        db.prepare("INSERT INTO sdr_reporting_mapping (sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,atl_email,tl_member_id,tl_name,tl_email,active,updated_at) VALUES (?,?,?,?,?,?,?,?,?,1,?)")
          .bind(memberId,expected.sdr_name,expected.sdr_email,atlId,atl.name,atl.email,tlId,tl.name,tl.email,now),
        db.prepare("INSERT OR IGNORE INTO mapping_audit_log (change_id,entity_type,entity_key,action,field_name,old_value,new_value,changed_by_member_id,changed_at) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(auditId,'sdr',memberId,'insert-pilot','',JSON.stringify({}),JSON.stringify(expected),memberId,now)
      ]);
    }catch(error){
      const message=String(error?.message||'D1 insert error').replace(/[A-Za-z0-9_.-]{32,}/g,'[REDACTED]').slice(0,180);
      return safeJson({ok:false,reason:'Transaction failed; no third-party table writes',diagnostic:message},503);
    }
    const [check,afterOrg,afterReports,audit]=await Promise.all([
      db.prepare("SELECT sdr_member_id,sdr_name,sdr_email,atl_member_id,atl_name,tl_member_id,tl_name,active FROM sdr_reporting_mapping WHERE sdr_member_id=?").bind(memberId).first(),
      db.prepare("SELECT member_id FROM org_people WHERE member_id=?").bind(memberId).first(),
      db.prepare("SELECT COUNT(*) AS n FROM org_people WHERE manager_member_id=? AND active=1").bind(memberId).first(),
      db.prepare("SELECT change_id FROM mapping_audit_log WHERE change_id=?").bind(auditId).first()
    ]);
    if(!check||check.sdr_member_id!==memberId||check.atl_member_id!==atlId||check.tl_member_id!==tlId||
       check.active!==1||!audit||Boolean(afterOrg)!==Boolean(org)||
       Number(afterReports?.n||0)!==Number(reportCount?.n||0))
      return safeJson({ok:false,reason:'Post-write verification failed; inspect only the compatibility mapping'},503);
    return safeJson({ok:true,action:'created',database:'injcoedb',
      sdr_member_id:memberId,atl_member_id:atlId,tl_member_id:tlId,
      coe_active_reports_preserved:Number(afterReports?.n||0),org_people_modified:false});
   }
   if(pathname==='/link-smoke'){
    // Fixed one-time synthetic smoke test. Only QBO intake/test tables are written.
    const needed=['qbo_intake_submissions','qbo_intake_events','qbo_tracker_test'];
    for(const name of needed){
      const row=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").bind(name).first();
      if(!row)return safeJson({ok:false,reason:'Required test table absent: '+name},409);
    }
    const shape=(await db.prepare("PRAGMA table_info(qbo_tracker_test)").all()).results||[];
    const index=(await db.prepare("PRAGMA index_list(qbo_tracker_test)").all()).results||[];
    if(shape.length!==51||index.length!==9)
      return safeJson({ok:false,reason:'Unexpected test tracker column/index count'},409);
    const knownId='CHQ-SMOKE-20261112-001';
    const existing=await db.prepare("SELECT response_id FROM qbo_intake_submissions WHERE response_id=?").bind(knownId).first();
    const original=await db.prepare("SELECT id FROM qbo_records WHERE id=?").bind(knownId).first();
    if(original)return safeJson({ok:false,reason:'Test ID is already present in production QFR'},409);
    if(!existing){
      const rowCount=await db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions").first();
      const testCount=await db.prepare("SELECT COUNT(*) AS n FROM qbo_tracker_test").first();
      if(Number(rowCount?.n||0)!==0||Number(testCount?.n||0)!==0)
        return safeJson({ok:false,reason:'Existing intake/test data requires manual review; refused synthetic insert'},409);
    }
    for(const sql of LINKS_SQL)await db.prepare(sql).run();
    const names=(await db.prepare("SELECT name FROM sqlite_master WHERE name IN ('trg_qbo_intake_test_mirror_insert','trg_qbo_intake_test_mirror_status','qbo_tracker_test_enriched')").all()).results||[];
    if(names.length!==3)return safeJson({ok:false,reason:'Test linkage incomplete'},503);
    if(!existing){
      await db.prepare(
        "INSERT INTO qbo_intake_submissions (submission_id,response_id,submission_key,sdr_member_id,atl_member_id,tl_member_id,account,qbo_type,company_name,prospect_name,prospect_email,job_title,booked_date,actual_date,meeting_time,time_zone,call_summary,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).bind('SYNTHETIC-SMOKE-20261112','CHQ-SMOKE-20261112-001','SMOKE-VIEW-20261112',
        'U_CHUCK_SYNTHETIC','U_ATL_SYNTHETIC','U_TL_SYNTHETIC','CHUCK_SYNTHETIC_TEST',
        'Meeting','SYNTHETIC TEST COMPANY','Test Prospect','test@invalid.example','Test Buyer',
        '2026-11-12','2026-11-13','10:30','America/Chicago',
        'SYNTHETIC ONLY: verify isolated QBO intake and tracker mirroring',
        '2026-11-12T00:00:00Z','2026-11-12T00:00:00Z').run();
      await db.prepare(
        "INSERT INTO qbo_intake_events (event_id,submission_id,event_type,actor_member_id,happened_at,details_json) VALUES (?,?,?,?,?,?)"
      ).bind('SMOKE-EVENT-20261112','SYNTHETIC-SMOKE-20261112','SYNTHETIC_SMOKE','U_CHUCK_SYNTHETIC',
        '2026-11-12T00:00:00Z','{"synthetic":true,"approval_status":"PENDING"}').run();
    }
    const mirrored=await db.prepare("SELECT id,approved,is_approved,canonical_status FROM qbo_tracker_test WHERE id=?").bind(knownId).first();
    if(!mirrored||mirrored.id!==knownId||mirrored.is_approved!==0)
      return safeJson({ok:false,reason:'Test submission did not mirror'},503);
    await db.prepare("UPDATE qbo_intake_submissions SET approval_status='APPROVED', updated_at='2026-11-12T00:00:01Z' WHERE response_id=?").bind(knownId).run();
    const approved=await db.prepare("SELECT is_approved,approved FROM qbo_tracker_test WHERE id=?").bind(knownId).first();
    if(approved?.is_approved!==1||approved?.approved!=='Yes')
      return safeJson({ok:false,reason:'Test approval did not mirror'},503);
    await db.prepare("UPDATE qbo_intake_submissions SET approval_status='PENDING', updated_at='2026-11-12T00:00:02Z' WHERE response_id=?").bind(knownId).run();
    const final=await db.prepare("SELECT qbo_tracker_test_enriched.id AS id, qbo_intake_submissions.approval_status AS approval_status, qbo_tracker_test_enriched.account AS account FROM qbo_tracker_test_enriched JOIN qbo_intake_submissions ON qbo_tracker_test_enriched.id=qbo_intake_submissions.response_id WHERE qbo_tracker_test_enriched.id=?").bind(knownId).first();
    if(!final||final.id!==knownId||final.approval_status!=='PENDING'||final.account!=='CHUCK_SYNTHETIC_TEST')
      return safeJson({ok:false,reason:'Enriched view or pending reset failed'},503);
    return safeJson({ok:true,database:'injcoedb',test_id:knownId,
      tracker_mirror:true,approval_sync:true,status:'PENDING',linkage_objects:names.map(x=>x.name),production_qfr_writes:0});
   }

   if(pathname==='/qbo-production-status'||pathname==='/qbo-production-backfill'){
    // Owner-authenticated, source-controlled SQL only. Never accepts SQL,
    // Response ID, table names, channel, or other parameters from the request.
    // No PII is returned in status or workflow logs.
    const original=(await db.prepare('PRAGMA table_info(qbo_records)').all()).results||[];
    const tracker=(await db.prepare('PRAGMA table_info(qbo_tracker_test)').all()).results||[];
    const comparable=['name','type','notnull','dflt_value','pk'];
    const allNames=original.length===EXPECTED_PRODUCTION_COLUMNS.length&&
      tracker.length===EXPECTED_PRODUCTION_COLUMNS.length&&
      original.every((f,i)=>f.name===EXPECTED_PRODUCTION_COLUMNS[i]&&
        tracker[i]?.name===f.name);
    const flags=['is_approved','is_show','is_no_show','is_cancelled','is_rescheduled','is_confirmed'];
    const required=['record_type','id','qbo','updated_at'];
    const originalByName=Object.fromEntries(original.map(item=>[item.name,item]));
    const strictTarget=required.every(name=>originalByName[name]?.notnull===1)&&
      originalByName.id?.pk===1&&
      flags.every(name=>originalByName[name]?.notnull===1&&
        String(originalByName[name]?.dflt_value)==='0'&&
        String(originalByName[name]?.type).toUpperCase()==='INTEGER');
    const sourceTable=await db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='qbo_records'").first();
    const sourceDdl=String(sourceTable?.sql||'');
    const hasChecks=sourceDdl.includes('CHECK')&&sourceDdl.includes('PRIMARY KEY');
    // Live stage is an older CTAS clone: all 51 names match but staging
    // constraints/defaults are looser. Strict constraints belong to the
    // official destination; do not rewrite or drop the populated test table.
    const stageStrictMatches=allNames&&
      original.every((f,i)=>comparable.every(key=>f[key]===tracker[i]?.[key]));
    const schemaOk=allNames&&strictTarget&&hasChecks;
    if(!schemaOk){
      // Metadata-only failure: never inspect prospect/customer values.
      const discrepancy=[];
      for(let i=0;i<Math.max(original.length,tracker.length);i++){
        const source=original[i]||{},test=tracker[i]||{};
        const mismatch=comparable.filter(key=>source[key]!==test[key]);
        if(mismatch.length)discrepancy.push({ordinal:i,
          source:comparable.reduce((out,key)=>(out[key]=source[key]??null,out),{}),
          test:comparable.reduce((out,key)=>(out[key]=test[key]??null,out),{}),
          fields:mismatch});
      }
      return safeJson({ok:false,database:'injcoedb',reason:'Official target 51-column contract failed',
        source_column_count:original.length,test_column_count:tracker.length,
        columns_in_order:allNames,production_constraints_valid:strictTarget,
        checks_in_production:hasChecks,schema_differences:discrepancy.slice(0,55)},409);
    }
    const where="i.approval_status='APPROVED' AND i.source_channel_id=? "+
      "AND i.response_id GLOB 'A[1-9]*' AND SUBSTR(i.response_id,2) NOT GLOB '*[^0-9]*' "+
      'AND LENGTH(i.response_id)<=16';
    const [eligible,missing,collision,duplicates,officialBefore,legacyBefore]=await Promise.all([
      db.prepare('SELECT COUNT(*) AS n FROM qbo_intake_submissions i WHERE '+where).bind(PRODUCTION_CHANNEL).first(),
      db.prepare('SELECT COUNT(*) AS n FROM qbo_intake_submissions i LEFT JOIN qbo_tracker_test t ON t.id=i.response_id WHERE '+where+' AND t.id IS NULL').bind(PRODUCTION_CHANNEL).first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions i JOIN qbo_records q ON q.id=i.response_id WHERE "+where+" AND COALESCE(q.refresh_run_id,'')<>'CHUCK_SLACK'").bind(PRODUCTION_CHANNEL).first(),
      db.prepare('SELECT COUNT(*) AS n FROM (SELECT t.id FROM qbo_tracker_test t JOIN qbo_intake_submissions i ON i.response_id=t.id WHERE '+where+' GROUP BY t.id HAVING COUNT(*)>1)').bind(PRODUCTION_CHANNEL).first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records WHERE COALESCE(refresh_run_id,'')<>'CHUCK_SLACK'").first()
    ]);
    const sources=Number(eligible?.n||0),unmirrored=Number(missing?.n||0);
    const collisions=Number(collision?.n||0),duplicateIds=Number(duplicates?.n||0);
    const countBefore=Number(officialBefore?.n||0),legacyCount=Number(legacyBefore?.n||0);
    const candidateOk=unmirrored===0&&collisions===0&&duplicateIds===0;
    if(pathname==='/qbo-production-status')
      return safeJson({ok:true,database:'injcoedb',operation:'qbo-production-status',
        schema_51_verified:schemaOk,staging_constraints_match:stageStrictMatches,
        eligible_approved_pilot:sources,
        missing_test_mirrors:unmirrored,legacy_id_collisions:collisions,
        duplicate_staging_ids:duplicateIds,
        official_slack_before:countBefore,legacy_rows_untouched:legacyCount,
        can_backfill:candidateOk,production_writes:0});
    if(!candidateOk)return safeJson({ok:false,database:'injcoedb',
      reason:'Missing/duplicated test rows or conflicting historical Response IDs',
      collisions,unmirrored,duplicateIds},409);
    const write=await db.prepare(PRODUCTION_BACKFILL_SQL).bind(PRODUCTION_CHANNEL).run();
    const [confirmed,slackAfter,legacyAfter]=await Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM qbo_intake_submissions i JOIN qbo_records q ON q.id=i.response_id WHERE "+where+
        " AND q.refresh_run_id='CHUCK_SLACK' AND q.record_type=CASE WHEN i.qbo_type='Meeting' THEN 'Meeting' ELSE 'NonMeeting' END "+
        " AND q.qbo=i.qbo_type AND q.is_approved=1").bind(PRODUCTION_CHANNEL).first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK'").first(),
      db.prepare("SELECT COUNT(*) AS n FROM qbo_records WHERE COALESCE(refresh_run_id,'')<>'CHUCK_SLACK'").first()
    ]);
    const verified=Number(confirmed?.n||0)===sources&&Number(legacyAfter?.n||0)===legacyCount;
    if(!verified)return safeJson({ok:false,database:'injcoedb',
      reason:'Post-backfill projection verification failed; inspect D1 before further writes',
      expected:sources,confirmed:Number(confirmed?.n||0)},503);
    return safeJson({ok:true,database:'injcoedb',operation:'qbo-production-backfill',
      schema_51_verified:true,eligible_approved_pilot:sources,
      confirmed:Number(confirmed?.n||0),
      official_slack_before:countBefore,official_slack_after:Number(slackAfter?.n||0),
      legacy_rows_untouched:legacyCount,
      rows_changed:Number(write?.meta?.changes||0),historical_qfr_writes:0});
   }
   if(pathname==='/apply'){
    // Apply only the two source-controlled additive migrations. There is no SQL input.
    await db.exec(INTAKE_SQL);
    await db.exec(TRACKER_SQL);
    const result=await inspect(db);
    if(!result.shape_match||!result.indexes_match||!result.constraints_present||!result.mapping_view_exists)
      return safeJson({ok:false,reason:'Tracker verification mismatch',...result},503);
    return safeJson({ok:true,database:'injcoedb',...result});
   }
   return new Response('Not Found',{status:404});
  }catch(error){
   const message=String(error?.message||'unknown').replace(/[A-Za-z0-9_.-]{32,}/g,'[REDACTED]').slice(0,280);
   console.error('QBO tracker one-shot operation failed:',message);
   return safeJson({ok:false,reason:'D1 operation failed; see protected workflow logs',diagnostic:message},503);
  }
 }
};
`;
fs.writeFileSync('src/qbo-tracker-one-shot-dev.js',worker,{mode:0o600});
console.log('Generated temporary, fixed-migration localhost worker; no production deployment.');
