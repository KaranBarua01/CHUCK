import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
import {readFileSync} from 'node:fs';
register('./support/xlsx-stub-loader.mjs', import.meta.url);
function wrap(sql){function w(st,p=[]){return{bind(...n){return w(st,n)},async run(){const o=st.run(...p);return{meta:{changes:Number(o.changes||0),last_row_id:Number(o.lastInsertRowid||0)}}},async all(){return{results:st.all(...p)}},async first(){return st.get(...p)||null}}}return{prepare(q){return w(sql.prepare(q))},async batch(a){const o=[];for(const s of a)o.push(await s.run());return o},_sql:sql}}
const engine=await import('../src/features/coe/bridge-to-master/engine.js');
assert.deepEqual(engine.buildBridgeBatches(2450,1000),[1000,1000,450]);
assert.deepEqual(engine.buildBridgeBatches(10000,1000),Array(10).fill(1000));
assert.throws(()=>engine.buildBridgeBatches(10001,1000),/approved job/);
const b=new DatabaseSync(':memory:');b.exec(`CREATE TABLE bridge_contacts(bridge_id TEXT PRIMARY KEY,workbook_name TEXT,company_name TEXT,industry TEXT,first_name TEXT,last_name TEXT,email_id TEXT,job_title TEXT,contact_phone TEXT,extension TEXT,company_phone TEXT,linkedin_url TEXT,company_domain_name TEXT,state TEXT,country TEXT,time_zone TEXT,client TEXT,tags TEXT,product TEXT,appearances TEXT);CREATE TABLE coe_data_jobs(job_id TEXT PRIMARY KEY,command TEXT,requester_slack_id TEXT,source_file TEXT,workbook_name TEXT,total_rows INTEGER DEFAULT 0,matched_rows INTEGER DEFAULT 0,inserted_rows INTEGER DEFAULT 0,updated_rows INTEGER DEFAULT 0,skipped_rows INTEGER DEFAULT 0,failed_rows INTEGER DEFAULT 0,estimated_write_units INTEGER DEFAULT 0,estimated_read_units INTEGER DEFAULT 0,completed_batches INTEGER DEFAULT 0,total_batches INTEGER DEFAULT 0,status TEXT,error_message TEXT,created_at TEXT,completed_at TEXT);CREATE TABLE coe_bridge_master_sync_state(state_key TEXT PRIMARY KEY,last_bridge_rowid INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL);INSERT INTO coe_bridge_master_sync_state VALUES('bridge_to_coe_master',0,CURRENT_TIMESTAMP);INSERT INTO bridge_contacts VALUES('B1','W1','Acme','Mfg','John','Doe','john@example.com','New Title','222','','','','acme.com','IL','USA','CST','Bremer','NewTag','Widget','W1'),('B2','W1','Beta','Mfg','Jane','Doe','jane@example.com','Buyer','333','','','','beta.com','TX','USA','CST','Bremer','TagB','Part','W1');`);
const m=new DatabaseSync(':memory:');m.exec(`CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY AUTOINCREMENT,company_name TEXT,industry TEXT,first_name TEXT,last_name TEXT,email_id TEXT UNIQUE,job_title TEXT,contact_phone TEXT,extension TEXT,company_phone TEXT,linkedin_url TEXT,company_domain TEXT,state TEXT,country TEXT,time_zone TEXT,client TEXT,tags TEXT,product TEXT,email_delivery TEXT,call_outcome TEXT);CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Contact Name" TEXT,"Email Address" TEXT,"Contact Phone" TEXT,"Extension" TEXT,"Email Delivery" TEXT,created_at TEXT);CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Contact Name" TEXT,"Email Address" TEXT,"Contact Phone" TEXT,"Extension" TEXT,"Call Outcome" TEXT,created_at TEXT);INSERT INTO COE_MASTER(company_name,email_id,job_title,contact_phone,tags) VALUES('Acme','john@example.com','Original Title','111','OldTag');INSERT INTO Email_NA_DB("Contact Name","Email Address","Email Delivery") VALUES('Jane Doe','jane@example.com','Hard Bounce');INSERT INTO Contact_NA_DB("Contact Name","Email Address","Call Outcome") VALUES('Jane Doe','jane@example.com','Connected');`);
const env={COE_CLEANER_DB:wrap(b),CHUCK_DATA_DB:wrap(m),COE_UNUSABLE_CALL_OUTCOMES:''};
const preview=await engine.previewBridgeToMaster(env,{limit:10000});assert.equal(preview.totalRows,2);assert.equal(preview.newMaster,1);assert.equal(preview.appearanceUpdates,1);
const result=await engine.processBridgeMasterBatch(env,{startRowId:preview.startRowId,maxRowId:preview.maxRowId},{limit:1000,reconcileUnusable:async()=>{}});assert.equal(result.processedRows,2);
const john=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='john@example.com'`).get();assert.equal(john.job_title,'Original Title');assert.equal(john.contact_phone,'111');assert.equal(john.tags,'OldTag, NewTag');
const jane=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='jane@example.com'`).get();assert.equal(jane.email_delivery,'Hard Bounce');assert.equal(jane.call_outcome,'Connected');assert.equal(m.prepare(`SELECT COUNT(*) c FROM Email_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);assert.equal(m.prepare(`SELECT COUNT(*) c FROM Contact_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);assert.equal(b.prepare(`SELECT COUNT(*) c FROM bridge_contacts`).get().c,2);
console.log('3.9.99.8 bridge-master PASS');

// Regression: another completed 10,000-row job today must not reduce the next approved window.
const today=new Date().toISOString();
b.prepare("INSERT INTO coe_data_jobs(job_id,command,total_rows,estimated_write_units,estimated_read_units,status,created_at) VALUES(?,?,?,?,?,?,?)").run('prior-job','BRIDGE_TO_COE_MASTER',10000,10000,10000,'COMPLETED',today);
const afterQuota=await engine.previewBridgeToMaster(env,{limit:10000});
assert.equal(afterQuota.totalRows,2);
assert.equal(afterQuota.dailyUsed,10000);
assert.equal(afterQuota.dailyLimit,null);
assert.equal(afterQuota.sourceRowsPerJobLimit,10000);
assert.equal(afterQuota.dailyRemainingBefore,null);
const queued=[];
env.COE_CLEANER_PIPELINE={async send(msg){queued.push(msg)}};
const msg={payload:{workbookName:''},preview:afterQuota,metadata:{jobId:'second-job'},userId:'test-user'};
const approved=await engine.handleAuthorizedBridgeToMasterJob(msg,env);
assert.equal(approved.queued,true);
assert.equal(queued.length,1);
assert.equal(queued[0].maxRowId,2);
assert.equal(b.prepare("SELECT status FROM coe_data_jobs WHERE job_id='second-job'").get().status,'PROCESSING');
await assert.rejects(()=>engine.previewBridgeToMaster(env),/already running/);
await engine.handleBridgeMasterBatchMessage(queued.shift(),env);
assert.equal(b.prepare("SELECT status FROM coe_data_jobs WHERE job_id='second-job'").get().status,'COMPLETED');
assert.equal(b.prepare("SELECT last_bridge_rowid FROM coe_bridge_master_sync_state").get().last_bridge_rowid,2);
assert.equal((await engine.previewBridgeToMaster(env)).totalRows,0,'No same-day full-table cycle restart');
await assert.rejects(()=>engine.handleAuthorizedBridgeToMasterJob({...msg,metadata:{jobId:'stale-job'}},env),/stale or invalid/);
b.prepare("INSERT INTO bridge_contacts(bridge_id,workbook_name,email_id) VALUES('B3','W2','third@example.com')").run();
const next=await engine.previewBridgeToMaster(env);
assert.equal(next.totalRows,1);
assert.equal(next.startRowId,2);
assert.equal(next.maxRowId,3);
assert.equal(next.dailyUsed,10002);
const writeBlocked={...env,COE_DATA_WRITE_HARD_LIMIT:'10000'};
await assert.rejects(()=>engine.handleAuthorizedBridgeToMasterJob({...msg,preview:next,metadata:{jobId:'budget-write'}},writeBlocked),/write budget/);
const readBlocked={...env,COE_DATA_READ_CEILING:'10000'};
await assert.rejects(()=>engine.handleAuthorizedBridgeToMasterJob({...msg,preview:next,metadata:{jobId:'budget-read'}},readBlocked),/read budget/);
assert.equal(queued.length,0);
assert.equal(b.prepare("SELECT last_bridge_rowid FROM coe_bridge_master_sync_state").get().last_bridge_rowid,2);
assert.equal(b.prepare("SELECT COUNT(*) c FROM bridge_contacts").get().c,3);
console.log('PASS Bridge Master same-day continuation beyond 10,000, cursor freshness, end-of-cycle guard and independent cost budgets');


// Scheduled run: existing source records may receive new tags at an old rowid.
// Drain more than 10,000 source rows, skip unchanged Master records, retain
// source, use stable daily job identity and resume persisted progress.
const daily=await import('../src/features/coe/bridge-to-master/daily.js');
assert.equal(daily.BRIDGE_MASTER_DAILY_CRON,'30 22 * * *');
const scheduledTime=Date.parse('2026-11-24T22:30:00Z');
assert.equal(daily.bridgeDailyJobId(scheduledTime),'#COE_Bridge_Daily_2026-11-25');
b.exec('DELETE FROM coe_data_jobs;');
b.prepare("UPDATE bridge_contacts SET tags='NewTag, DailyTag' WHERE bridge_id='B1'").run();
b.exec('BEGIN');m.exec('BEGIN');
const addBridge=b.prepare("INSERT INTO bridge_contacts(bridge_id,email_id,tags) VALUES(?,?,?)");
const addMaster=m.prepare("INSERT INTO COE_MASTER(email_id,tags) VALUES(?,?)");
for(let i=0;i<10002;i++){const email='bulk'+i+'@example.invalid';addBridge.run('bulk'+i,email,'Stable');addMaster.run(email,'Stable');}
b.exec('COMMIT');m.exec('COMMIT');
env.BRIDGE_MASTER_DAILY_ENABLED='true';
assert.equal((await daily.scheduleBridgeMasterDaily({cron:'0 4 * * *',scheduledTime},env)).status,'disabled');
assert.equal((await daily.scheduleBridgeMasterDaily({cron:daily.BRIDGE_MASTER_DAILY_CRON,scheduledTime},env)).status,'queued');
let last,steps=0;const firstMessage=queued[0];
while(queued.length){last=await daily.handleBridgeMasterDailyMessage(queued.shift(),env);assert.ok(++steps<30);}
assert.equal(last.status,'COMPLETED');
const dayJob=b.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').get(daily.bridgeDailyJobId(scheduledTime));
assert.equal(dayJob.total_rows,10005);assert.ok(dayJob.skipped_rows>=10002);
assert.equal(dayJob.requester_slack_id,'SYSTEM:BRIDGE_MASTER_DAILY');
assert.equal(m.prepare("SELECT tags FROM COE_MASTER WHERE email_id='john@example.com'").get().tags,'OldTag, NewTag, DailyTag');
assert.equal(b.prepare('SELECT COUNT(*) c FROM bridge_contacts').get().c,10005);
assert.equal((await daily.handleBridgeMasterDailyMessage(firstMessage,env)).duplicate,true);
assert.equal(queued.length,0);
// On a new sweep, a low budget defers rather than modifying business records.
const secondTime=scheduledTime+86400000;
await daily.scheduleBridgeMasterDaily({cron:daily.BRIDGE_MASTER_DAILY_CRON,scheduledTime:secondTime},env);
const secondMessage=queued.shift(),low={...env,COE_DATA_WRITE_HARD_LIMIT:'1'};
assert.equal((await daily.handleBridgeMasterDailyMessage(secondMessage,low)).status,'DEFERRED');
assert.equal(b.prepare("SELECT last_bridge_rowid FROM coe_bridge_master_sync_state WHERE state_key='bridge_to_coe_master:daily_cursor'").get().last_bridge_rowid,0);
// Grid failure must leave matched pending status available for retry.
b.prepare("INSERT INTO bridge_contacts(bridge_id,email_id) VALUES('unsafe','unsafe@example.invalid')").run();
m.prepare('INSERT INTO Email_NA_DB("Email Address","Email Delivery") VALUES(?,?)').run('unsafe@example.invalid','Hard Bounce');
const unsafe=b.prepare("SELECT rowid FROM bridge_contacts WHERE bridge_id='unsafe'").get().rowid;
await assert.rejects(()=>engine.processBridgeMasterBatch(env,{afterRowId:unsafe-1,maxRowId:unsafe},{reconcileUnusable:async()=>{throw Error('grid unavailable')}}),/grid unavailable/);
assert.equal(m.prepare('SELECT COUNT(*) c FROM Email_NA_DB WHERE "Email Address"=?').get('unsafe@example.invalid').c,1);
console.log('PASS scheduled 04:00 IST daily sweep >10,000 rows, old-row update, unchanged skip, duplicate suppression, budget deferral and NA retention on grid failure');


// Indexed pending-only cutover: use the same additive migration as production.
b.exec(readFileSync(new URL('../migrations/coe-bridge-processed-20261124.sql',import.meta.url),'utf8'));
b.exec("CREATE INDEX IF NOT EXISTS idx_bridge_email_normalized ON bridge_contacts(LOWER(TRIM(email_id))); DELETE FROM coe_data_jobs;");
m.exec("DELETE FROM Email_NA_DB; DELETE FROM Contact_NA_DB;");

// The previously completed bulk contacts are already verified.
b.exec("UPDATE bridge_contacts SET processed=1 WHERE bridge_id<>'unsafe';");
env.BRIDGE_MASTER_PENDING_ONLY_ENABLED='true';
const pendingPreview=await engine.previewBridgeToMaster(env);
assert.equal(pendingPreview.pendingOnly,true);
assert.equal(pendingPreview.totalRows,1);
assert.equal(pendingPreview.maxRowId,unsafe);
assert.equal((await engine.processBridgeMasterBatch(env,{afterRowId:0,maxRowId:unsafe})).markedRows,1);
assert.equal((await engine.previewBridgeToMaster(env)).totalRows,0);
assert.equal(b.prepare('SELECT COUNT(*) n FROM bridge_contacts WHERE processed=1').get().n,10006);
b.prepare("UPDATE bridge_contacts SET tags='NewTag, DailyTag, Fresh' WHERE bridge_id='B1'").run();
assert.equal(b.prepare("SELECT processed FROM bridge_contacts WHERE bridge_id='B1'").get().processed,0);
const pendingOld=await engine.previewBridgeToMaster(env);
assert.equal(pendingOld.startRowId,0);
assert.equal(pendingOld.totalRows,1);
assert.equal(pendingOld.maxRowId,1);
b.prepare("UPDATE bridge_contacts SET appearances='New appearance' WHERE bridge_id='B1'").run();
await assert.rejects(()=>engine.handleAuthorizedBridgeToMasterJob({...msg,preview:pendingOld,metadata:{jobId:'pending-stale'}},env),/stale/);
const currentPreview=await engine.previewBridgeToMaster(env);
const applied=await engine.handleAuthorizedBridgeToMasterJob({...msg,preview:currentPreview,metadata:{jobId:'pending-approved'}},env);
assert.equal(applied.queued,true);
assert.equal(queued[0].pendingOnly,true);
await engine.handleBridgeMasterBatchMessage(queued.shift(),env);
assert.equal(b.prepare("SELECT processed FROM bridge_contacts WHERE bridge_id='B1'").get().processed,1);
assert.equal((await engine.previewBridgeToMaster(env)).totalRows,0);
assert.ok(m.prepare("SELECT tags FROM COE_MASTER WHERE email_id='john@example.com'").get().tags.includes('Fresh'));
// Simulate source modification after plan creation but before completion.
b.prepare("UPDATE bridge_contacts SET tags='NewTag, DailyTag, Fresh, Race1' WHERE bridge_id='B1'").run();
const race=await engine.prepareBridgeMasterBatch(env,{afterRowId:0,maxRowId:1});
b.prepare("UPDATE bridge_contacts SET tags='NewTag, DailyTag, Fresh, Race1, Race2' WHERE bridge_id='B1'").run();
assert.equal((await engine.processBridgeMasterBatch(env,{afterRowId:0,maxRowId:1},{prepared:race})).markedRows,0);
assert.equal(b.prepare("SELECT processed FROM bridge_contacts WHERE bridge_id='B1'").get().processed,0);
// NA-only outcome on an already processed Bridge contact, plus unmatched NA.
m.prepare('INSERT INTO Contact_NA_DB("Email Address","Call Outcome") VALUES(?,?)').run('jane@example.com','Connected');
m.prepare('INSERT INTO Contact_NA_DB("Email Address","Call Outcome") VALUES(?,?)').run('unmatched@example.invalid','Connected');
const thirdTime=secondTime+86400000;
await daily.scheduleBridgeMasterDaily({cron:daily.BRIDGE_MASTER_DAILY_CRON,scheduledTime:thirdTime},env);
let pendingSteps=0;
while(queued.length){await daily.handleBridgeMasterDailyMessage(queued.shift(),env);assert.ok(++pendingSteps<15);}
const pendingJob=b.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').get(daily.bridgeDailyJobId(thirdTime));
assert.equal(pendingJob.status,'COMPLETED');
assert.equal(pendingJob.total_rows,2,'Only changed old row and matched NA row; 10k clean rows skipped');
assert.equal(m.prepare('SELECT COUNT(*) n FROM Contact_NA_DB WHERE "Email Address"=?').get('jane@example.com').n,0);
assert.equal(m.prepare('SELECT COUNT(*) n FROM Contact_NA_DB WHERE "Email Address"=?').get('unmatched@example.invalid').n,1);
assert.equal(b.prepare('SELECT COUNT(*) n FROM bridge_contacts WHERE processed=0').get().n,0);
assert.ok(m.prepare("SELECT tags FROM COE_MASTER WHERE email_id='john@example.com'").get().tags.includes('Race2'));
// Failed reconciliation must not mark the source processed or delete NA.
b.prepare("UPDATE bridge_contacts SET tags='Needs grid' WHERE bridge_id='B2'").run();
m.prepare('INSERT INTO Email_NA_DB("Email Address","Email Delivery") VALUES(?,?)').run('jane@example.com','Hard Bounce');
await assert.rejects(()=>engine.processBridgeMasterBatch(env,{afterRowId:0,maxRowId:2},{reconcileUnusable:async()=>{throw Error('grid blocked')}}),/grid blocked/);
assert.equal(b.prepare("SELECT processed FROM bridge_contacts WHERE bridge_id='B2'").get().processed,0);
assert.equal(m.prepare('SELECT COUNT(*) n FROM Email_NA_DB WHERE "Email Address"=?').get('jane@example.com').n,1);
console.log('PASS indexed pending-only Bridge: migration trigger, old-row updates, stale preview, conditional completion, 10k clean skip, independent NA reconciliation and safe failure');
