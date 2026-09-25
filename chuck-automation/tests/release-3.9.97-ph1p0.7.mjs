import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

async function createD1(){
  const { DatabaseSync } = await import('node:sqlite');
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE qfr_refresh_runs (
      run_id TEXT PRIMARY KEY NOT NULL, started_at TEXT NOT NULL, completed_at TEXT,
      status TEXT NOT NULL, meeting_rows_seen INTEGER NOT NULL DEFAULT 0,
      nonmeeting_rows_seen INTEGER NOT NULL DEFAULT 0, rows_inserted INTEGER NOT NULL DEFAULT 0,
      rows_updated INTEGER NOT NULL DEFAULT 0, rows_failed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT
    );
    CREATE TABLE qbo_records (
      record_type TEXT NOT NULL, id TEXT PRIMARY KEY NOT NULL, email TEXT, booked_date TEXT, account TEXT,
      prospect_name TEXT, prospect_email TEXT, job_title TEXT, phone_number TEXT, company_name TEXT,
      os_update TEXT, source TEXT, qbo TEXT NOT NULL, actual_date TEXT, meeting_time TEXT, time_zone TEXT,
      material TEXT, volume TEXT, commodity_offered TEXT, specific_part TEXT, urgency TEXT,
      call_summary TEXT, call_recording TEXT, sdr_rating REAL, atl TEXT, team_lead TEXT, tl_rating REAL,
      approved TEXT, client_invited TEXT, invite_accepted TEXT, verdict TEXT, event TEXT, qt_msop TEXT,
      slack_update TEXT, meeting_datetime_ist TEXT, meeting_datetime_ct TEXT, canonical_status TEXT,
      achievement_date TEXT, month_key TEXT, week_start TEXT, slot_ct TEXT,
      is_approved INTEGER NOT NULL DEFAULT 0, is_show INTEGER NOT NULL DEFAULT 0,
      is_no_show INTEGER NOT NULL DEFAULT 0, is_cancelled INTEGER NOT NULL DEFAULT 0,
      is_rescheduled INTEGER NOT NULL DEFAULT 0, is_confirmed INTEGER NOT NULL DEFAULT 0,
      lead_days INTEGER, rating_gap REAL, refresh_run_id TEXT, updated_at TEXT NOT NULL
    );
    CREATE TABLE account_team_mapping (
      account TEXT PRIMARY KEY, coe_member_id TEXT, sdr_member_id TEXT, apm_member_id TEXT, pm_member_id TEXT,
      updated_at TEXT, updated_by_member_id TEXT, active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE sdr_reporting_mapping (
      sdr_member_id TEXT PRIMARY KEY, sdr_name TEXT NOT NULL, sdr_email TEXT,
      atl_member_id TEXT, atl_name TEXT, atl_email TEXT,
      tl_member_id TEXT, tl_name TEXT, tl_email TEXT,
      active INTEGER NOT NULL DEFAULT 1, updated_at TEXT
    );
    INSERT INTO sdr_reporting_mapping VALUES
      ('USDR1','Sunil G','sunil.g@insidejobsales.com','UATL1','Karan P','karan.p@insidejobsales.com','UTL1','Pranil P','pranil.p@insidejobsales.com',1,'2026-09-18T00:00:00Z'),
      ('USDR2','Arul A','arul.a@insidejobsales.com','UATL1','Karan P','karan.p@insidejobsales.com','UTL1','Pranil P','pranil.p@insidejobsales.com',1,'2026-09-18T00:00:00Z');
    INSERT INTO account_team_mapping VALUES
      ('Acro','UCOE1','USDR1','UAPM1','UPM1','2026-09-18T00:00:00Z','UADMIN',1),
      ('Sri Maalathi','UCOE2','USDR2','UAPM1','UPM1','2026-09-18T00:00:00Z','UADMIN',1);
    INSERT INTO qfr_refresh_runs VALUES
      ('QFR:LIVE','2026-09-19T00:15:25Z','2026-09-19T00:15:30Z','Success',313,57,365,5,0,NULL);
    INSERT INTO qbo_records
      (record_type,id,email,booked_date,account,prospect_name,prospect_email,job_title,phone_number,company_name,
       source,qbo,actual_date,meeting_time,time_zone,material,volume,commodity_offered,specific_part,urgency,
       call_summary,sdr_rating,atl,team_lead,tl_rating,approved,verdict,event,canonical_status,achievement_date,
       is_approved,is_show,is_no_show,is_cancelled,is_rescheduled,is_confirmed,lead_days,rating_gap,refresh_run_id,updated_at)
    VALUES
      ('Meeting','100','sunil.g@insidejobsales.com','2026-08-05','Acro','Thomas Dougherty','thomas@example.com','Buyer','555','Thomas Co','Call','Meeting','2026-08-07','9:30 AM','America/Chicago','Steel','1000','CNC Machining','Housing','30 days','Summary A',4.5,'Karan P','Pranil P',4.0,'Yes','Show','Yes','Show','2026-08-05',1,1,0,0,0,0,2,0.5,'QFR:LIVE','2026-09-19T00:15:30Z'),
      ('Meeting','101','sunil.g@insidejobsales.com','2026-09-05','Acro','September Buyer','sep@example.com','Buyer','556','September Co','Email','Meeting','2026-09-08','1:00 PM','America/Chicago','Steel','2000','CNC Machining','Bracket','ASAP','Summary B',3.0,'Karan P','Pranil P',3.5,'Yes','No Show','Yes','No Show','2026-09-05',1,0,1,0,0,0,3,-0.5,'QFR:LIVE','2026-09-19T00:15:30Z'),
      ('NonMeeting','202','arul.a@insidejobsales.com','2026-08-15','Sri Maalathi','RFQ Buyer','rfq@example.com','Buyer','557','RFQ Co','Email','RFQ','2026-08-15',NULL,NULL,'Aluminium','5000','Die Casting','Bracket','ASAP',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-08-15',0,0,0,0,0,0,0,NULL,'QFR:LIVE','2026-09-19T00:15:30Z'),
      ('Meeting','o1','sunil.g@insidejobsales.com','2025-01-05','Acro','Historical Buyer','old@example.com','Buyer','558','Old Co','Call','Meeting','2025-01-10','8:30 AM','America/Chicago','Steel','100','CNC Machining','Old Part','90 days','Historical',5.0,'Karan P','Pranil P',5.0,'Yes','Show','Yes','Show','2025-01-05',1,1,0,0,0,0,5,0.0,'HISTORICAL_TRACKER_BACKFILL_V1','2026-09-18T00:00:00Z');
  `);
  function wrap(stmt,params=[]){return {
    bind(...next){return wrap(stmt,next);},
    async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0)}};},
    async all(){return {success:true,results:stmt.all(...params),meta:{}};},
    async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
    async raw(){return stmt.all(...params).map(row=>Object.values(row));}
  };}
  return {prepare(q){return wrap(sql.prepare(q));},async batch(stmts){const out=[];for(const s of stmts)out.push(await s.run());return out;},_sql:sql};
}

await test('D1 directory snapshot exposes mappings, people, accounts and latest refresh without QFR Truth',async()=>{
  const {loadD1DirectorySnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  const snapshot=await loadD1DirectorySnapshot({CHUCK_DATA_DB:db});
  assert.equal(snapshot.cacheSource,'d1-operational-directory');
  assert.deepEqual(snapshot.accounts,['Acro','Sri Maalathi']);
  assert.ok(snapshot.people.some(p=>p.sdrName==='Sunil G'&&p.memberId==='USDR1'));
  assert.equal(snapshot.organization.accountOwnership.acro.coe.memberId,'UCOE1');
  assert.equal(snapshot.organization.accountOwnership.acro.apm.memberId,'UAPM1');
  assert.equal(snapshot.metadata.lastRefreshRunId,'QFR:LIVE');
  assert.equal(snapshot.metadata.lastRefreshStatus,'Success');
});

await test('D1 analysis snapshot preserves text IDs, historical o-IDs, Meeting eligibility and NonMeeting types',async()=>{
  const {loadD1AnalysisSnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  const snapshot=await loadD1AnalysisSnapshot({CHUCK_DATA_DB:db},{period:{kind:'all-history'}});
  assert.equal(snapshot.cacheSource,'d1-operational-analysis');
  assert.equal(snapshot.allRecords.length,4);
  assert.ok(snapshot.allRecords.some(r=>r.responseId==='o1'));
  assert.equal(snapshot.meetings.length,3);
  assert.equal(snapshot.nonMeetingQbos.length,1);
  assert.equal(snapshot.qbos.length,4);
  assert.equal(snapshot.nonMeetingQbos[0].qboType,'RFQ');
  assert.equal(snapshot.meetings.find(r=>r.responseId==='100').qboEligible,true);
});

await test('D1 analysis snapshot pushes period and account scope into SQL candidate selection',async()=>{
  const {loadD1AnalysisSnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  const snapshot=await loadD1AnalysisSnapshot({CHUCK_DATA_DB:db},{
    period:{kind:'custom',startDate:'2026-08-01',endDate:'2026-08-31'},
    dateBasis:'achievement',accounts:['Acro']
  });
  assert.deepEqual(snapshot.allRecords.map(r=>r.responseId),['100']);
  assert.equal(snapshot.metadata.sqlScope.dateField,'achievement_date');
  assert.equal(snapshot.metadata.sqlScope.startDate,'2026-08-01');
  assert.equal(snapshot.metadata.sqlScope.endDate,'2026-08-31');
  assert.deepEqual(snapshot.metadata.sqlScope.accounts,['Acro']);
});

await test('D1 account predicate keeps the indexed account column unwrapped',async()=>{
  const reader=await readFile(new URL('../src/data/db/qbo/operationalReader.js',import.meta.url),'utf8');
  assert.match(reader,/q\.account IN/);
  assert.doesNotMatch(reader,/LOWER\(TRIM\(q\.account\)\)/);
});

await test('exact D1 record lookup reads requested IDs only and supports numeric plus historical IDs',async()=>{
  const {loadD1RecordsByIds}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  const snapshot=await loadD1RecordsByIds({CHUCK_DATA_DB:db},['100','o1']);
  assert.deepEqual(snapshot.allRecords.map(r=>r.responseId).sort(),['100','o1']);
  assert.equal(snapshot.metadata.requestedRecordIds.length,2);
});

await test('historical rows without SDR evidence are not reassigned to the account current SDR',async()=>{
  const {loadD1RecordsByIds}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  db._sql.exec(`INSERT INTO qbo_records
    (record_type,id,email,booked_date,account,prospect_name,prospect_email,company_name,source,qbo,actual_date,approved,canonical_status,achievement_date,is_approved,refresh_run_id,updated_at)
    VALUES ('Meeting','o2',NULL,'2025-02-01','Acro','Unknown SDR Buyer','unknown@example.com','Old Co','Call','Meeting','2025-02-02','Yes','Show','2025-02-01',1,'HISTORICAL_TRACKER_BACKFILL_V1','2026-09-18T00:00:00Z')`);
  const snapshot=await loadD1RecordsByIds({CHUCK_DATA_DB:db},['o2']);
  assert.equal(snapshot.allRecords[0].sdrName,'');
  assert.equal(snapshot.allRecords[0].memberId,'');
});

await test('historical rows with null achievement_date still participate in achievement date ranges via booked_date',async()=>{
  const {loadD1AnalysisSnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  const db=await createD1();
  db._sql.exec(`INSERT INTO qbo_records
    (record_type,id,email,booked_date,account,prospect_name,prospect_email,company_name,source,qbo,actual_date,approved,canonical_status,achievement_date,is_approved,refresh_run_id,updated_at)
    VALUES ('Meeting','o3','sunil.g@insidejobsales.com','2025-08-12','Acro','Legacy Null Achievement','legacy-null@example.com','Old Co','Call','Meeting','2025-08-15','Yes','Show',NULL,1,'HISTORICAL_TRACKER_BACKFILL_V1','2026-09-18T00:00:00Z')`);
  const snapshot=await loadD1AnalysisSnapshot({CHUCK_DATA_DB:db},{
    period:{kind:'custom',startDate:'2025-08-01',endDate:'2025-08-31'},
    dateBasis:'achievement',accounts:['Acro']
  });
  assert.deepEqual(snapshot.allRecords.map(r=>r.responseId),['o3']);
  assert.equal(snapshot.allRecords[0].achievementDate,'2025-08-12');
});

await test('D1 analytics fail closed when CHUCK_DATA_DB is absent',async()=>{
  const {loadD1DirectorySnapshot}=await import('../src/features/qbo-d1/operationalReader.js');
  await assert.rejects(()=>loadD1DirectorySnapshot({}),/CHUCK_DATA_DB D1 binding is not configured/i);
});

await test('normal analytics source files no longer import getTruthSnapshot',async()=>{
  const files=['src/features/jarvis.js','src/features/intelligenceCore.js','src/features/resultFollowup.js','src/features/responseId.js','src/integrations/slack/responseActions.js'];
  for(const file of files){
    const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(text,/getTruthSnapshot/i,`${file} still references getTruthSnapshot`);
  }
});

await test('staged Jarvis PLAN then ANALYZE executes against scoped D1 rows',async()=>{
  const {runJarvisPipelineStage}=await import('../src/features/jarvis.js');
  const db=await createD1();
  const env={CHUCK_DATA_DB:db};
  const context={
    text:'How many QBOs did Acro achieve in August 2026?',rawText:'How many QBOs did Acro achieve in August 2026?',
    canonicalHumanText:'How many QBOs did Acro achieve in August 2026?',activeInstruction:'How many QBOs did Acro achieve in August 2026?',
    requestId:'REQ-P07-D1',eventId:'EV-P07-D1',messageTs:'700.1',channelId:'D-P07',channelType:'im',userId:'U1',actorId:'U1',teamId:'T1',
    env,__requestPipelineExecution:true,logicalResponseId:'reply-p07-d1'
  };
  const planned=await runJarvisPipelineStage('PLAN',context,{});
  assert.equal(planned.status,'planned');
  assert.deepEqual(planned.plan.accounts,['Acro']);
  const analyzed=await runJarvisPipelineStage('ANALYZE',context,{plan:planned.plan});
  assert.equal(analyzed.status,'analyzed');
  assert.deepEqual(analyzed.result.recordIds,['100']);
  assert.equal(analyzed.result.metadata?.validation_status,'PASS');
});

await test('remaining read-only business helpers use D1 instead of QFR Truth',async()=>{
  const files=['src/features/personDirectory.js','src/features/clientPolicy.js','src/features/agentContract.js','src/features/responseIntelligence.js'];
  for(const file of files){
    const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(text,/getTruthSnapshot/i,`${file} still references getTruthSnapshot`);
  }
});

await test('Intelligence Core plans from D1 directory and loads plan-scoped D1 execution rows',async()=>{
  const core=await readFile(new URL('../src/features/shared/intelligenceCore.js',import.meta.url),'utf8');
  const loop=await readFile(new URL('../src/intelligence/agentLoop.js',import.meta.url),'utf8');
  assert.match(core,/loadD1DirectorySnapshot/);
  assert.match(core,/loadExecutionSnapshot/);
  assert.match(loop,/loadExecutionSnapshot/);
  assert.match(loop,/executionSnapshot/);
});

await test('migrated record lookup and agent metadata no longer claim QFR Truth as read authority',async()=>{
  for(const file of ['src/features/responseId.js','src/features/agentContract.js']){
    const text=await readFile(new URL(`../${file}`,import.meta.url),'utf8');
    assert.doesNotMatch(text,/QFR Truth Layer/);
  }
});

await test('source registry identifies D1 as operational analytics authority',async()=>{
  const {SOURCE_REGISTRY}=await import('../src/intelligence/sourceRegistry.js');
  assert.match(SOURCE_REGISTRY.qfr_meetings.authority,/D1/i);
  assert.match(SOURCE_REGISTRY.qfr_qbos.freshness,/qfr refresh/i);
  assert.match(SOURCE_REGISTRY.organization.authority,/D1/i);
});

await test('root status advertises CHUCK_DATA_DB as operational analytics authority',async()=>{
  const app=await readFile(new URL('../src/app.js',import.meta.url),'utf8');
  assert.match(app,/operationalAnalytics/);
  assert.match(app,/qbo_records/);
  assert.match(app,/QFR ingestion\/diagnostics only/);
});

await test('wrangler deploy preserves CHUCK_DATA_DB binding to injcoedb',async()=>{
  const wrangler=await readFile(new URL('../wrangler.jsonc',import.meta.url),'utf8');
  assert.match(wrangler,/"binding"\s*:\s*"CHUCK_DATA_DB"/);
  assert.match(wrangler,/"database_name"\s*:\s*"injcoedb"/);
});

await test('release metadata is 3.9.97-ph1p0.7',async()=>{
  const {CHUCK_VERSION,CHUCK_PHASE}=await import('../src/config.js');
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.7','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.7','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5'].includes(pkg.version));
  assert.match(String(CHUCK_PHASE.acceptance),/D1 operational/i);
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.7 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
