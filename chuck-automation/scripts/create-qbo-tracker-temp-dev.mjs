// Generate a TEMPORARY, localhost-only D1-binding Worker for one fixed migration.
// This is never deployed or committed as a Worker. No arbitrary SQL endpoint.
import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd();
const intake=fs.readFileSync(path.join(root,'migrations/qbo-intake-001.sql'),'utf8');
const tracker=fs.readFileSync(path.join(root,'migrations/qbo-tracker-test-001.sql'),'utf8');
if(!intake.includes('CREATE TABLE IF NOT EXISTS qbo_intake_submissions')||
   !tracker.includes('CREATE TABLE IF NOT EXISTS qbo_tracker_test (')||
   !tracker.includes('id TEXT PRIMARY KEY NOT NULL')||
   !tracker.includes("CHECK (record_type IN ('Meeting','NonMeeting'))")||
   !tracker.includes('idx_qbo_tracker_test_date_type_status')||
   !tracker.includes('CREATE VIEW IF NOT EXISTS qbo_tracker_test_enriched')||
   /\b(?:INSERT INTO|UPDATE|DELETE FROM|DROP TABLE|ALTER TABLE)\s+qbo_records\b/i.test(intake+'\n'+tracker)) {
  throw new Error('Migration contains unexpected QBO operations: refused.');
}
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
   console.error('QBO tracker one-shot operation failed:',String(error?.message||'unknown').slice(0,200));
   return safeJson({ok:false,reason:'D1 operation failed; see protected workflow logs'},503);
  }
 }
};
`;
fs.writeFileSync('src/qbo-tracker-one-shot-dev.js',worker,{mode:0o600});
console.log('Generated temporary, fixed-migration localhost worker; no production deployment.');
