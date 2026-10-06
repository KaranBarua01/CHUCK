import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

function wrap(sql,{rejectNormalizedScans=false,queries=null}={}){
  function w(st,p=[]){
    return{
      bind(...n){return w(st,n)},
      async run(){const o=st.run(...p);return{meta:{changes:Number(o.changes||0),last_row_id:Number(o.lastInsertRowid||0)}}},
      async all(){return{results:st.all(...p)}},
      async first(){return st.get(...p)||null}
    };
  }
  return{
    prepare(q){
      const text=String(q||'');
      if(queries) queries.push(text);
      if(rejectNormalizedScans&&/LOWER\s*\(\s*TRIM\s*\(/i.test(text)){
        throw new Error('LEGACY NORMALIZED TABLE SCAN BLOCKED: '+text);
      }
      return w(sql.prepare(q));
    },
    async batch(a){const o=[];for(const s of a)o.push(await s.run());return o},
    _sql:sql
  };
}

const engine=await import('../src/features/coe/bridge-to-master/engine.js');
const directory=await import('../src/data/emailDirectory.js');
const d1Pipeline=await import('../src/data/db/cleaner/d1Pipeline.js');
const identity=await import('../src/features/coe/data/contactIdentity.js');

const appearanceRecord=d1Pipeline.buildBridgeRecord({
  workbookName:'Rich_Source_2026_October_1.csv',
  rowNumber:2,
  headers:['Email ID','Tags'],
  row:['appearance@example.com','Rich Source_2026_October_1_Manufacturing Intelligence']
});
assert.equal(appearanceRecord.appearances,JSON.stringify(['Rich Source_2026_October_1_Manufacturing Intelligence']),'Bridge appearances must be stored as a JSON array using the richer Tags value');
const appearanceFallback=d1Pipeline.buildBridgeRecord({
  workbookName:'Fallback_Source.csv',
  rowNumber:2,
  headers:['Email ID','Tags'],
  row:['fallback@example.com','']
});
assert.equal(appearanceFallback.appearances,JSON.stringify(['Fallback_Source.csv']),'workbook name remains the JSON-array fallback when Tags is blank');

const commaAppearance=d1Pipeline.buildBridgeRecord({
  workbookName:'Thompson.csv',
  rowNumber:2,
  headers:['Email ID','Tags'],
  row:['comma@example.com','Thompson_2026_October_1_HVAC, Energy & Thermal Systems']
});
assert.deepEqual(identity.splitAppearances(commaAppearance.appearances),['Thompson_2026_October_1_HVAC, Energy & Thermal Systems'],'a comma inside one Tag must remain one appearance');

assert.deepEqual(engine.buildBridgeBatches(2450,1000),[...Array(24).fill(100),50]);
assert.deepEqual(engine.buildBridgeBatches(10000,1000),Array(100).fill(100));
assert.throws(()=>engine.buildBridgeBatches(10001,1000),/10,000|10000/);

const b=new DatabaseSync(':memory:');
b.exec(`
  CREATE TABLE bridge_contacts(
    bridge_id TEXT PRIMARY KEY,workbook_name TEXT,company_name TEXT,industry TEXT,
    first_name TEXT,last_name TEXT,email_id TEXT,job_title TEXT,contact_phone TEXT,
    extension TEXT,company_phone TEXT,linkedin_url TEXT,company_domain_name TEXT,
    state TEXT,country TEXT,time_zone TEXT,client TEXT,tags TEXT,product TEXT,appearances TEXT
  );
  CREATE TABLE coe_data_jobs(
    job_id TEXT PRIMARY KEY,command TEXT,requester_slack_id TEXT,source_file TEXT,
    workbook_name TEXT,total_rows INTEGER DEFAULT 0,matched_rows INTEGER DEFAULT 0,
    inserted_rows INTEGER DEFAULT 0,updated_rows INTEGER DEFAULT 0,skipped_rows INTEGER DEFAULT 0,
    failed_rows INTEGER DEFAULT 0,estimated_write_units INTEGER DEFAULT 0,
    estimated_read_units INTEGER DEFAULT 0,completed_batches INTEGER DEFAULT 0,
    total_batches INTEGER DEFAULT 0,status TEXT,error_message TEXT,created_at TEXT,completed_at TEXT
  );
  CREATE TABLE coe_bridge_master_sync_state(
    state_key TEXT PRIMARY KEY,last_bridge_rowid INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL
  );
  INSERT INTO coe_bridge_master_sync_state VALUES('bridge_to_coe_master',0,CURRENT_TIMESTAMP);
  INSERT INTO bridge_contacts VALUES
    ('B1','W1','Acme','Mfg','John','Doe','john@example.com','New Title','222','','','','acme.com','IL','USA','CST','Bremer','NewTag','Widget','["NewTag"]'),
    ('B2','W1','Beta','Mfg','Jane','Doe','jane@example.com','Buyer','333','','','','beta.com','TX','USA','CST','Bremer','TagB','Part','TagB');
`);

const h=Array.from({length:64},(_,i)=>`"H${String(i).padStart(2,'0')}" TEXT`).join(',');
const m=new DatabaseSync(':memory:');
m.exec(`
  CREATE TABLE COE_MASTER(
    id INTEGER PRIMARY KEY AUTOINCREMENT,company_name TEXT,industry TEXT,first_name TEXT,last_name TEXT,
    email_id TEXT UNIQUE,job_title TEXT,contact_phone TEXT,extension TEXT,company_phone TEXT,linkedin_url TEXT,
    company_domain TEXT,state TEXT,country TEXT,time_zone TEXT,client TEXT,tags TEXT,product TEXT,appearances TEXT,
    email_delivery TEXT,call_outcome TEXT,qbo TEXT
  );
  CREATE TABLE Email_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,"Contact Name" TEXT,"Email Address" TEXT,
    "Contact Phone" TEXT,"Extension" TEXT,"Email Delivery" TEXT,created_at TEXT
  );
  CREATE TABLE Contact_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,"Contact Name" TEXT,"Email Address" TEXT,
    "Contact Phone" TEXT,"Extension" TEXT,"Call Outcome" TEXT,created_at TEXT
  );
  CREATE TABLE QBO_NA_DB(
    na_id INTEGER PRIMARY KEY AUTOINCREMENT,prospect_email TEXT
  );
  CREATE TABLE email_directory_grid(
    page INTEGER NOT NULL,overflow INTEGER NOT NULL DEFAULT 0,${h},
    hash_version INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(page,overflow)
  );
  CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));
  CREATE UNIQUE INDEX ux_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id))) WHERE email_id IS NOT NULL AND TRIM(email_id)<>'';
  CREATE INDEX idx_email_na_email_norm ON Email_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_contact_na_email_norm ON Contact_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_qbo_na_email_norm ON QBO_NA_DB(LOWER(TRIM(prospect_email)));
`);

const masterId=Number(m.prepare(`
  INSERT INTO COE_MASTER(company_name,email_id,job_title,contact_phone,tags,appearances)
  VALUES('Acme','john@example.com','Original Title','111','OldTag','OldTag')
`).run().lastInsertRowid);
const emailNaId=Number(m.prepare(`
  INSERT INTO Email_NA_DB("Contact Name","Email Address","Email Delivery")
  VALUES('Jane Doe','jane@example.com','Hard Bounce')
`).run().lastInsertRowid);
const callNaId=Number(m.prepare(`
  INSERT INTO Contact_NA_DB("Contact Name","Email Address","Call Outcome")
  VALUES('Jane Doe','jane@example.com','Connected')
`).run().lastInsertRowid);
const qboNaId=Number(m.prepare(`
  INSERT INTO QBO_NA_DB(prospect_email)
  VALUES('jane@example.com')
`).run().lastInsertRowid);

const injQueries=[];
const cleanerQueries=[];
const queued=[];
const env={
  COE_CLEANER_DB:wrap(b,{queries:cleanerQueries}),
  CHUCK_DATA_DB:wrap(m,{queries:injQueries}),
  COE_CLEANER_PIPELINE:{async send(message){queued.push(structuredClone(message));}},
  COE_UNUSABLE_CALL_OUTCOMES:''
};

await directory.upsertDirectoryLocation(env,'john@example.com','CM',[masterId]);
await directory.upsertDirectoryLocation(env,'jane@example.com','END',[emailNaId]);
await directory.upsertDirectoryLocation(env,'jane@example.com','CND',[callNaId]);
await directory.upsertDirectoryLocation(env,'jane@example.com','QND',[qboNaId]);

const preview=await engine.previewBridgeToMaster(env,{limit:10000,jobId:'manifest-job'});
assert.equal(preview.totalRows,2);
assert.equal(preview.newMaster,1);
assert.equal(preview.appearanceUpdates,1);
assert.equal(preview.naEmailMatches,1);
assert.equal(preview.naCallMatches,1);
assert.equal(preview.naQboMatches,1);
assert.equal(preview.sliceRows,100);
assert.equal(preview.totalBatches,1);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM coe_bridge_run_manifest WHERE job_id='manifest-job'`).get().c,1);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM coe_bridge_run_manifest_chunks WHERE job_id='manifest-job'`).get().c,1);
const manifestRows=JSON.parse(b.prepare(`SELECT payload FROM coe_bridge_run_manifest_chunks WHERE job_id='manifest-job' AND chunk_index=0`).get().payload);

const result=await engine.processBridgeMasterBatch(
  env,
  {},
  {rows:manifestRows,reconcileUnusable:async()=>{}}
);
assert.equal(result.processedRows,2);

const john=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='john@example.com'`).get();
assert.equal(john.job_title,'Original Title');
assert.equal(john.contact_phone,'111');
assert.equal(john.tags,'OldTag','existing Master Tags stay authoritative; repeat history belongs only in appearances');
assert.deepEqual(identity.splitAppearances(john.appearances),['OldTag','NewTag']);

const jane=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='jane@example.com'`).get();
assert.equal(jane.email_delivery,'Hard Bounce');
assert.equal(jane.call_outcome,'Connected');
assert.equal(jane.qbo,'Yes');
assert.equal(jane.appearances,'["TagB"]','legacy Bridge appearances must be canonicalized to JSON on Master insert');
assert.equal(m.prepare(`SELECT COUNT(*) c FROM Email_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);
assert.equal(m.prepare(`SELECT COUNT(*) c FROM Contact_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);
assert.equal(m.prepare(`SELECT COUNT(*) c FROM QBO_NA_DB WHERE prospect_email='jane@example.com'`).get().c,0);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM bridge_contacts`).get().c,2);

assert.ok(injQueries.some(q=>/UPDATE COE_MASTER SET .* WHERE id=\?/i.test(q)),'existing Master must update by primary key');
assert.equal(injQueries.some(q=>/SELECT \* FROM COE_MASTER WHERE LOWER\(TRIM\(email_id\)\) IN/i.test(q)),false,'Bridge must not scan COE_MASTER by normalized email when the directory can route the contact');
assert.equal(injQueries.some(q=>/Email_NA_DB WHERE LOWER\(TRIM\("Email Address"\)\) IN/i.test(q)),false,'Bridge must not scan Email_NA_DB by normalized email when the directory can route the contact');
assert.equal(injQueries.some(q=>/Contact_NA_DB WHERE LOWER\(TRIM\("Email Address"\)\) IN/i.test(q)),false,'Bridge must not scan Contact_NA_DB by normalized email when the directory can route the contact');
assert.equal(injQueries.some(q=>/QBO_NA_DB WHERE LOWER\(TRIM\(prospect_email\)\) IN/i.test(q)),false,'Bridge must not scan QBO_NA_DB by normalized email when the directory can route the contact');


const beforeRecoveryCount=m.prepare(`SELECT COUNT(*) c FROM COE_MASTER WHERE email_id='jane@example.com'`).get().c;
await directory.setDirectoryLocations(env,'jane@example.com',{});
const retryRecovery=await engine.processBridgeMasterBatch(
  env,
  {},
  {rows:manifestRows,reconcileUnusable:async()=>{}}
);
assert.equal(retryRecovery.processedRows,2);
assert.equal(m.prepare(`SELECT COUNT(*) c FROM COE_MASTER WHERE email_id='jane@example.com'`).get().c,beforeRecoveryCount,'retry recovery must not duplicate a partially inserted Master');
const recoveredDirectory=await directory.lookupDirectoryLead(env,'jane@example.com');
assert.deepEqual(recoveredDirectory.locations.CM,[Number(jane.id)],'retry recovery must restore the CM directory location');
assert.equal(injQueries.some(q=>/SELECT \* FROM COE_MASTER WHERE LOWER\(TRIM\(email_id\)\) IN/i.test(q)),false,'retry must not fall back to a normalized-email Master scan');


const schemaChecksBeforeQueued=injQueries.filter(q=>/SELECT name FROM sqlite_schema WHERE type='index'/i.test(q)).length;
await engine.handleAuthorizedBridgeToMasterJob({
  userId:'U1',
  pendingId:'P1',
  payload:{workbookName:''},
  preview,
  metadata:{jobId:'manifest-job'}
},env);
assert.equal(queued.length,1);
assert.equal(queued[0].type,'BRIDGE_MASTER_BATCH');
assert.equal(queued[0].chunkIndex,0);
assert.equal(queued[0].phase,undefined);
const observedPhases=[];
while(queued.length){
  const message=queued.shift();
  observedPhases.push(String(message.phase||'PREPARE'));
  await engine.handleBridgeMasterBatchMessage(message,env);
}
assert.deepEqual(observedPhases,['PREPARE','MASTER','DIRECTORY','FINALIZE']);
const schemaChecksAfterQueued=injQueries.filter(q=>/SELECT name FROM sqlite_schema WHERE type='index'/i.test(q)).length;
assert.equal(schemaChecksAfterQueued,schemaChecksBeforeQueued,'queued Bridge execution must reuse the preview schema validation instead of checking indexes again per PREPARE chunk');
const completedJob=b.prepare(`SELECT status,completed_batches,total_batches FROM coe_data_jobs WHERE job_id='manifest-job'`).get();
assert.equal(completedJob.status,'COMPLETED');
assert.equal(completedJob.completed_batches,1);
assert.equal(completedJob.total_batches,1);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM coe_bridge_run_manifest WHERE job_id='manifest-job'`).get().c,0);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM coe_bridge_run_manifest_chunks WHERE job_id='manifest-job'`).get().c,0);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM bridge_contacts`).get().c,0,'successful queued Bridge rows must be permanently deleted');
const bridgeSourceReads=cleanerQueries.filter(q=>/SELECT rowid AS bridge_rowid,\* FROM bridge_contacts/i.test(q));
assert.equal(bridgeSourceReads.length,1,'Bridge source rows must be read once during preview and never reread during Apply');

const directoryOnlyIndexDb=new DatabaseSync(':memory:');
directoryOnlyIndexDb.exec(`
  CREATE TABLE COE_MASTER(
    id INTEGER PRIMARY KEY AUTOINCREMENT,email_id TEXT,appearances TEXT,
    email_delivery TEXT,call_outcome TEXT,qbo TEXT
  );
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Email Address" TEXT,"Email Delivery" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Email Address" TEXT,"Call Outcome" TEXT);
  CREATE TABLE QBO_NA_DB(na_id INTEGER PRIMARY KEY AUTOINCREMENT,prospect_email TEXT);
  CREATE TABLE email_directory_grid(
    page INTEGER NOT NULL,overflow INTEGER NOT NULL DEFAULT 0,${h},
    hash_version INTEGER NOT NULL DEFAULT 1,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(page,overflow)
  );
  CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));
  CREATE UNIQUE INDEX ux_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)))
    WHERE email_id IS NOT NULL AND TRIM(email_id)<>'';
`);
const directoryOnlyIndexPreview=await engine.previewBridgeToMaster(
  {...env,CHUCK_DATA_DB:wrap(directoryOnlyIndexDb)},
  {limit:1,jobId:'directory-only-indexes',now:new Date('2099-02-01T00:00:00Z')}
);
assert.equal(directoryOnlyIndexPreview.totalRows,0,'directory-first Bridge must not require normalized-email indexes on NA tables');

const noDirectoryEmail='no-directory@example.com';
const noDirectoryRow={
  ...manifestRows[1],
  bridge_id:'NO-DIR',
  email_id:noDirectoryEmail,
  company_name:'No Directory',
  tags:'NoDirectoryTag',
  appearances:'["NoDirectoryTag"]'
};
const legacyScansBeforeNoDirectory=injQueries.filter(q=>/WHERE LOWER\(TRIM\(/i.test(q)).length;
const noDirectoryResult=await engine.processBridgeMasterBatch(
  env,
  {},
  {rows:[noDirectoryRow],reconcileUnusable:async()=>{}}
);
assert.equal(noDirectoryResult.insertedRows,1,'a missing directory hash must insert directly into Master');
const noDirectoryMaster=m.prepare(`SELECT id,email_id FROM COE_MASTER WHERE email_id=?`).get(noDirectoryEmail);
assert.ok(Number(noDirectoryMaster?.id||0)>0);
const noDirectoryRoute=await directory.lookupDirectoryLead(env,noDirectoryEmail);
assert.deepEqual(noDirectoryRoute.locations,{CM:[Number(noDirectoryMaster.id)],CND:[],END:[],QND:[]});
const legacyScansAfterNoDirectory=injQueries.filter(q=>/WHERE LOWER\(TRIM\(/i.test(q)).length;
assert.equal(legacyScansAfterNoDirectory,legacyScansBeforeNoDirectory,'a missing directory hash must not trigger a legacy normalized-email scan');

for(const [code,label] of [['CM','CM'],['END','END'],['CND','CND'],['QND','QND']]){
  const email=`stale-${code.toLowerCase()}@example.com`;
  await directory.upsertDirectoryLocation(env,email,code,[999999]);
  const staleRow={
    ...manifestRows[1],
    bridge_id:'STALE-'+code,
    email_id:email,
    company_name:'Stale '+code,
    tags:'Stale'+code,
    appearances:JSON.stringify(['Stale'+code])
  };
  const masterCountBefore=m.prepare('SELECT COUNT(*) AS c FROM COE_MASTER').get().c;
  await assert.rejects(
    ()=>engine.processBridgeMasterBatch(env,{}, {rows:[staleRow],reconcileUnusable:async()=>{}}),
    new RegExp('stale '+label+' location','i')
  );
  assert.equal(m.prepare('SELECT COUNT(*) AS c FROM COE_MASTER').get().c,masterCountBefore,'stale '+code+' routing must fail before creating a Master row');
}

const missingDirectoryDb=new DatabaseSync(':memory:');
missingDirectoryDb.exec(`
  CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY AUTOINCREMENT,email_id TEXT,appearances TEXT);
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Email Address" TEXT,"Email Delivery" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY AUTOINCREMENT,"Email Address" TEXT,"Call Outcome" TEXT);
  CREATE TABLE QBO_NA_DB(na_id INTEGER PRIMARY KEY AUTOINCREMENT,prospect_email TEXT);
  CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));
  CREATE UNIQUE INDEX ux_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)))
    WHERE email_id IS NOT NULL AND TRIM(email_id)<>'';
`);
await assert.rejects(
  ()=>engine.processBridgeMasterBatch(
    {...env,CHUCK_DATA_DB:wrap(missingDirectoryDb)},
    {},
    {rows:[{...noDirectoryRow,email_id:'missing-grid@example.com'}],reconcileUnusable:async()=>{}}
  ),
  /email_directory_grid is unavailable or incomplete/i
);

b.prepare(`INSERT INTO bridge_contacts VALUES
  ('B3','W2','Gamma','Mfg','Gina','Ray','gina@example.com','Buyer','444','','','','gamma.com','CA','USA','PST','Bremer','TagC','Part','["TagC"]'),
  ('B4','W2','Delta','Mfg','Dan','Ray','dan@example.com','Buyer','555','','','','delta.com','WA','USA','PST','Bremer','TagD','Part','["TagD"]')`).run();
b.prepare(`UPDATE coe_bridge_master_sync_state SET last_bridge_rowid=0,updated_at='2020-01-01T00:00:00.000Z' WHERE state_key='bridge_to_coe_master'`).run();
b.prepare(`INSERT INTO coe_data_jobs(job_id,command,requester_slack_id,total_rows,completed_batches,total_batches,status,created_at) VALUES('legacy-stale','BRIDGE_TO_COE_MASTER','U1',2,1,2,'PROCESSING','2020-01-01T00:00:00.000Z')`).run();
const afterStale=await engine.previewBridgeToMaster(env,{limit:2,jobId:'post-stale'});
const staleRow=b.prepare(`SELECT status,error_message FROM coe_data_jobs WHERE job_id='legacy-stale'`).get();
assert.equal(staleRow.status,'FAILED');
assert.match(staleRow.error_message,/STALE_BRIDGE_JOB/);
assert.equal(afterStale.totalRows,2,'permanent-delete staging always previews the oldest remaining Bridge rows instead of trusting the legacy cursor');

const missingIndexDb=new DatabaseSync(':memory:');
missingIndexDb.exec(`
  CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY,email_id TEXT);
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE QBO_NA_DB(na_id INTEGER PRIMARY KEY,prospect_email TEXT);
`);
await assert.rejects(
  ()=>engine.previewBridgeToMaster({...env,CHUCK_DATA_DB:wrap(missingIndexDb)},{limit:1,jobId:'missing-index',now:new Date('2099-01-01T00:00:00Z')}),
  /missing required indexes/i
);

const missingUniqueDb=new DatabaseSync(':memory:');
missingUniqueDb.exec(`
  CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY,email_id TEXT,appearances TEXT);
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE QBO_NA_DB(na_id INTEGER PRIMARY KEY,prospect_email TEXT);
  CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));
  CREATE INDEX idx_email_na_email_norm ON Email_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_contact_na_email_norm ON Contact_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_qbo_na_email_norm ON QBO_NA_DB(LOWER(TRIM(prospect_email)));
`);
await assert.rejects(
  ()=>engine.previewBridgeToMaster({...env,CHUCK_DATA_DB:wrap(missingUniqueDb)},{limit:1,jobId:'missing-unique',now:new Date('2099-01-02T00:00:00Z')}),
  /ux_coe_master_email_norm|unique normalized email/i
);

const missingAppearanceDb=new DatabaseSync(':memory:');
missingAppearanceDb.exec(`
  CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY,email_id TEXT);
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE QBO_NA_DB(na_id INTEGER PRIMARY KEY,prospect_email TEXT);
  CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));
  CREATE UNIQUE INDEX ux_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id))) WHERE email_id IS NOT NULL AND TRIM(email_id)<>'';
  CREATE INDEX idx_email_na_email_norm ON Email_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_contact_na_email_norm ON Contact_NA_DB(LOWER(TRIM("Email Address")));
  CREATE INDEX idx_qbo_na_email_norm ON QBO_NA_DB(LOWER(TRIM(prospect_email)));
`);
await assert.rejects(
  ()=>engine.previewBridgeToMaster({...env,CHUCK_DATA_DB:wrap(missingAppearanceDb)},{limit:1,jobId:'missing-appearance',now:new Date('2099-01-03T00:00:00Z')}),
  /COE_MASTER\.appearances|appearances column/i
);

const migrationFs=await import('node:fs/promises');
const appearanceMigration=await migrationFs.readFile(new URL('../migrations/3.9.99.11-master-appearance-invariant.sql',import.meta.url),'utf8');
assert.match(appearanceMigration,/ADD COLUMN appearances TEXT/i);
assert.match(appearanceMigration,/CREATE UNIQUE INDEX ux_coe_master_email_norm/i);

console.log('3.9.99.11 bridge-master appearance invariant PASS');
