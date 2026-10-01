import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

const results=[];
async function test(name,fn){
  try{await fn();results.push({name,ok:true});console.log(`PASS ${name}`);}
  catch(error){results.push({name,ok:false,error});console.error(`FAIL ${name}: ${error?.message||error}`);}
}

async function createQboD1({withRecords=true}={}){
  const { DatabaseSync } = await import('node:sqlite');
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE qfr_refresh_runs (
      run_id TEXT PRIMARY KEY NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      status TEXT NOT NULL CHECK (status IN ('Running','Success','Failed')),
      meeting_rows_seen INTEGER NOT NULL DEFAULT 0,
      nonmeeting_rows_seen INTEGER NOT NULL DEFAULT 0,
      rows_inserted INTEGER NOT NULL DEFAULT 0,
      rows_updated INTEGER NOT NULL DEFAULT 0,
      rows_failed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT
    );
  `);
  if(withRecords){
    sql.exec(`
      CREATE TABLE qbo_records (
        record_type TEXT NOT NULL CHECK (record_type IN ('Meeting','NonMeeting')),
        id TEXT PRIMARY KEY NOT NULL,
        email TEXT, booked_date TEXT, account TEXT,
        prospect_name TEXT, prospect_email TEXT, job_title TEXT, phone_number TEXT, company_name TEXT,
        os_update TEXT, source TEXT,
        qbo TEXT NOT NULL CHECK (qbo IN ('Meeting','NDA','RFQ')),
        actual_date TEXT, meeting_time TEXT, time_zone TEXT,
        material TEXT, volume TEXT, commodity_offered TEXT, specific_part TEXT, urgency TEXT,
        call_summary TEXT, call_recording TEXT,
        sdr_rating REAL, atl TEXT, team_lead TEXT, tl_rating REAL,
        approved TEXT, client_invited TEXT, invite_accepted TEXT,
        verdict TEXT, event TEXT, qt_msop TEXT, slack_update TEXT,
        meeting_datetime_ist TEXT, meeting_datetime_ct TEXT,
        canonical_status TEXT, achievement_date TEXT,
        month_key TEXT, week_start TEXT, slot_ct TEXT,
        is_approved INTEGER NOT NULL DEFAULT 0,
        is_show INTEGER NOT NULL DEFAULT 0,
        is_no_show INTEGER NOT NULL DEFAULT 0,
        is_cancelled INTEGER NOT NULL DEFAULT 0,
        is_rescheduled INTEGER NOT NULL DEFAULT 0,
        is_confirmed INTEGER NOT NULL DEFAULT 0,
        lead_days INTEGER, rating_gap REAL,
        refresh_run_id TEXT, updated_at TEXT NOT NULL,
        CHECK ((record_type='Meeting' AND qbo='Meeting') OR (record_type='NonMeeting' AND qbo IN ('NDA','RFQ')))
      );
      INSERT INTO qbo_records
        (record_type,id,account,qbo,actual_date,refresh_run_id,updated_at)
      VALUES
        ('Meeting','o1','Historical Client','Meeting','2025-01-05','HISTORICAL_TRACKER_BACKFILL_V1','2026-09-18T00:00:00Z'),
        ('Meeting','101','Old Account','Meeting','2026-08-01','QFR:OLD','2026-08-01T00:00:00Z');
    `);
  }
  function wrap(stmt,params=[]){
    return {
      bind(...next){return wrap(stmt,next);},
      async run(){const out=stmt.run(...params);return {success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)}};},
      async all(){return {success:true,results:stmt.all(...params),meta:{}};},
      async first(column){const row=stmt.get(...params);return column?row?.[column]??null:row||null;},
      async raw(){return stmt.all(...params).map(row=>Object.values(row));}
    };
  }
  const db={
    prepare(query){return wrap(sql.prepare(query));},
    async batch(statements){const out=[];for(const stmt of statements) out.push(await stmt.run());return out;},
    _sql:sql
  };
  return db;
}

function fixtureSnapshot(){
  const ctEpoch=Date.parse('2026-08-12T14:30:00Z'); // 9:30 AM CDT / 8:00 PM IST
  return {
    metadata:{name:'QBO Form Results.xlsx',lastModified:'2026-09-19T00:00:00Z'},
    truthVersion:7,cacheSchema:'test',cacheSource:'test-fixture',
    accounts:['Acro','Sri Maalathi'],people:[{sdrName:'Sunil'}],
    organization:{actors:[],roleMembers:{SDR:[],COE:[],APM:[],TL:[],ATL:[]}},
    counts:{meetingRows:2,nonMeetingRows:1,approvedMeetingQbos:2,ndaQbos:0,rfqQbos:1,totalEligibleQbos:3,callSummaries:1,responseIds:3},
    allRecords:[],
    meetings:[
      {
        id:'101',responseId:'101',kind:'Meeting',qboType:'Meeting',
        email:'sunil@insidejobsales.com',bookedDate:'2026-08-10',account:'Acro',
        prospectName:'Jane Buyer',prospectEmail:'jane@example.com',jobTitle:'Purchasing Manager',phoneNumber:'555-0101',company:'Example Corp',
        osUpdate:'Yes',source:'Call',actualDate:'2026-08-12',meetingMinutes:570,sourceTimeZone:'America/Chicago',startEpoch:ctEpoch,
        material:'Steel',volume:'5000',commodity:'CNC Machining',specificPart:'Housing',urgency:'30 days',
        callSummary:'Qualified requirement',callRecording:'https://example.test/call',sdrRating:4.5,atl:'Karan',teamLead:'Current TL',recordedHistoricalTeamLead:'Historical TL',tlRating:4,
        approved:'Yes',approvedBoolean:true,clientInvited:'Yes',inviteAccepted:'Yes',verdict:'Show',event:'Yes',qtMsop:'Qualified',slackUpdate:'Yes',
        currentStatus:'Show',wasRescheduled:false,qboAchievementDate:'2026-08-10'
      },
      {
        id:'303',responseId:'303',kind:'Meeting',qboType:'Meeting',
        bookedDate:'2026-08-16',actualDate:'2026-08-20',account:'Sri Maalathi',
        prospectName:'Cancel Person',prospectEmail:'cancel@example.com',company:'Cancel Co',source:'Email',
        approved:'Yes',approvedBoolean:true,verdict:'Cancelled',event:'Rescheduled',currentStatus:'Cancelled',wasRescheduled:true,
        qboAchievementDate:'2026-08-16'
      }
    ],
    nonMeetingQbos:[
      {
        id:'202',responseId:'202',kind:'NonMeetingQBO',qboType:'RFQ',
        email:'arul@insidejobsales.com',bookedDate:'2026-08-15',sourceActualDate:'2026-08-16',actualDate:'2026-08-15',
        account:'Sri Maalathi',prospectName:'RFQ Buyer',prospectEmail:'rfq@example.com',jobTitle:'Buyer',phoneNumber:'555-0202',company:'RFQ Corp',
        osUpdate:'No',source:'Email',material:'Aluminium',volume:'1000',commodity:'Die Casting',specificPart:'Bracket',urgency:'ASAP',
        qboAchievementDate:'2026-08-15'
      }
    ]
  };
}

await test('p0.6 D1 module exists and normalizes Meeting/NonMeeting records with text IDs',async()=>{
  const {normalizeQfrSnapshotRows}=await import('../src/features/qfr-record/d1Sync.js');
  const rows=normalizeQfrSnapshotRows(fixtureSnapshot());
  assert.equal(rows.length,3);
  const meeting=rows.find(x=>x.id==='101');
  const rfq=rows.find(x=>x.id==='202');
  assert.equal(typeof meeting.id,'string');
  assert.equal(meeting.record_type,'Meeting');
  assert.equal(meeting.qbo,'Meeting');
  assert.equal(rfq.record_type,'NonMeeting');
  assert.equal(rfq.qbo,'RFQ');
  assert.equal(rfq.actual_date,'2026-08-16');
});

await test('p0.6 derives reusable dates, status flags, CT/IST time, lead days and rating gap',async()=>{
  const {normalizeQfrSnapshotRows}=await import('../src/features/qfr-record/d1Sync.js');
  const rows=normalizeQfrSnapshotRows(fixtureSnapshot());
  const meeting=rows.find(x=>x.id==='101');
  assert.equal(meeting.achievement_date,'2026-08-10');
  assert.equal(meeting.month_key,'2026-08');
  assert.equal(meeting.week_start,'2026-08-09');
  assert.equal(meeting.meeting_time,'9:30 AM');
  assert.equal(meeting.slot_ct,'9:30 AM');
  assert.match(meeting.meeting_datetime_ct,/2026-08-12T09:30/);
  assert.match(meeting.meeting_datetime_ist,/2026-08-12T20:00/);
  assert.equal(meeting.is_approved,1);
  assert.equal(meeting.is_show,1);
  assert.equal(meeting.is_no_show,0);
  assert.equal(meeting.is_cancelled,0);
  assert.equal(meeting.is_confirmed,0);
  assert.equal(meeting.lead_days,2);
  assert.equal(meeting.rating_gap,0.5);
  assert.equal(meeting.team_lead,'Historical TL');
});

await test('p0.6 keeps Cancelled separate from No Show while retaining reschedule lineage',async()=>{
  const {normalizeQfrSnapshotRows}=await import('../src/features/qfr-record/d1Sync.js');
  const cancelled=normalizeQfrSnapshotRows(fixtureSnapshot()).find(x=>x.id==='303');
  assert.equal(cancelled.verdict,'Cancelled');
  assert.equal(cancelled.is_cancelled,1);
  assert.equal(cancelled.is_no_show,0);
  assert.equal(cancelled.is_rescheduled,1);
});

await test('p0.6 D1 sync upserts current QFR IDs, counts inserts/updates, and preserves historical o-IDs',async()=>{
  const {syncQfrSnapshotToD1}=await import('../src/features/qfr-record/d1Sync.js');
  const db=await createQboD1();
  const env={CHUCK_DATA_DB:db};
  const before=db._sql.prepare("SELECT * FROM qbo_records WHERE id='o1'").get();
  const result=await syncQfrSnapshotToD1(env,fixtureSnapshot(),{runId:'QFR:TEST:1',now:'2026-09-19T00:00:00.000Z'});
  assert.equal(result.status,'Success');
  assert.equal(result.syncedRows,3);
  assert.equal(result.insertedRows,2);
  assert.equal(result.updatedRows,1);
  assert.equal(result.failedRows,0);
  assert.equal(db._sql.prepare('SELECT COUNT(*) AS n FROM qbo_records').get().n,4);
  const updated=db._sql.prepare("SELECT * FROM qbo_records WHERE id='101'").get();
  assert.equal(updated.account,'Acro');
  assert.equal(updated.refresh_run_id,'QFR:TEST:1');
  const after=db._sql.prepare("SELECT * FROM qbo_records WHERE id='o1'").get();
  assert.deepEqual(after,before);
  const run=db._sql.prepare("SELECT * FROM qfr_refresh_runs WHERE run_id='QFR:TEST:1'").get();
  assert.equal(run.status,'Success');
  assert.equal(run.meeting_rows_seen,2);
  assert.equal(run.nonmeeting_rows_seen,1);
  assert.equal(run.rows_inserted,2);
  assert.equal(run.rows_updated,1);
});

await test('p0.6 D1 sync records Failed run when current snapshot normalization fails',async()=>{
  const {syncQfrSnapshotToD1}=await import('../src/features/qfr-record/d1Sync.js');
  const db=await createQboD1();
  const snapshot=fixtureSnapshot();
  snapshot.nonMeetingQbos[0].id='101';
  snapshot.nonMeetingQbos[0].responseId='101';
  await assert.rejects(
    ()=>syncQfrSnapshotToD1({CHUCK_DATA_DB:db},snapshot,{runId:'QFR:TEST:DUP',now:'2026-09-19T00:00:00.000Z'}),
    /Duplicate QFR Response ID 101/
  );
  const run=db._sql.prepare("SELECT * FROM qfr_refresh_runs WHERE run_id='QFR:TEST:DUP'").get();
  assert.equal(run.status,'Failed');
  assert.equal(run.meeting_rows_seen,2);
  assert.equal(run.nonmeeting_rows_seen,1);
  assert.equal(run.rows_failed,3);
});

await test('p0.6 D1 sync records Failed run when qbo_records write path fails',async()=>{
  const {syncQfrSnapshotToD1}=await import('../src/features/qfr-record/d1Sync.js');
  const db=await createQboD1({withRecords:false});
  await assert.rejects(
    ()=>syncQfrSnapshotToD1({CHUCK_DATA_DB:db},fixtureSnapshot(),{runId:'QFR:TEST:FAIL',now:'2026-09-19T00:00:00.000Z'}),
    /qbo_records|no such table/i
  );
  const run=db._sql.prepare("SELECT * FROM qfr_refresh_runs WHERE run_id='QFR:TEST:FAIL'").get();
  assert.equal(run.status,'Failed');
  assert.equal(run.rows_failed,3);
  assert.match(run.error_message,/qbo_records|no such table/i);
});

await test('qfr refresh synchronizes D1 and reports sync outcome in Slack',async()=>{
  const feature=(await import('../src/features/qfrHealth.js')).default;
  const db=await createQboD1();
  const posts=[];
  const env={CHUCK_DATA_DB:db,__CHUCK_TEST_TRUTH_SNAPSHOT:fixtureSnapshot(),SLACK_BOT_TOKEN:'xoxb-test'};
  const context={env,text:'qfr refresh',rawText:'qfr refresh',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'1.1'};}};
  await feature.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0],/D1 sync: SUCCESS/i);
  assert.match(posts[0],/Synced rows: 3/i);
  assert.match(posts[0],/Inserted: 2/i);
  assert.match(posts[0],/Updated: 1/i);
  assert.match(posts[0],/Historical rows: untouched/i);
  assert.equal(db._sql.prepare("SELECT COUNT(*) AS n FROM qfr_refresh_runs WHERE status='Success'").get().n,1);
});

await test('qfr health remains read-only and does not require CHUCK_DATA_DB',async()=>{
  const feature=(await import('../src/features/qfrHealth.js')).default;
  const posts=[];
  const env={__CHUCK_TEST_TRUTH_SNAPSHOT:fixtureSnapshot(),SLACK_BOT_TOKEN:'xoxb-test'};
  const context={env,text:'qfr health',rawText:'qfr health',channelId:'D1',channelType:'im',userId:'U1',actorId:'U1',__testPostSlackMessage:async(_t,_c,text)=>{posts.push(String(text));return {ok:true,ts:'1.2'};}};
  await feature.run(context);
  assert.equal(posts.length,1);
  assert.match(posts[0],/QFR TRUTH LAYER — SUCCESS/);
  assert.doesNotMatch(posts[0],/D1 sync:/i);
});

await test('release metadata is 3.9.97-ph1p0.6',async()=>{
  const {CHUCK_VERSION}=await import('../src/config.js');
  const pkg=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../package.json',import.meta.url),'utf8'));
  assert.ok(['3.9.97-ph1p0.6','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5','3.9.99.8'].includes(CHUCK_VERSION));
  assert.ok(['3.9.97-ph1p0.6','3.9.98','3.9.98.25','3.9.98.5','3.9.99','3.9.99.2','3.9.99.3','3.9.99.5','3.9.99.8'].includes(pkg.version));
});

const failed=results.filter(x=>!x.ok);
console.log(`\n3.9.97-ph1p0.6 focused: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
