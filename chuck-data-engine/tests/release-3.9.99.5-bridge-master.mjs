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

assert.deepEqual(engine.buildBridgeBatches(2450,1000),[1000,1000,450]);
assert.deepEqual(engine.buildBridgeBatches(10000,1000),Array(10).fill(1000));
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
    ('B1','W1','Acme','Mfg','John','Doe','john@example.com','New Title','222','','','','acme.com','IL','USA','CST','Bremer','NewTag','Widget','W1'),
    ('B2','W1','Beta','Mfg','Jane','Doe','jane@example.com','Buyer','333','','','','beta.com','TX','USA','CST','Bremer','TagB','Part','W1');
`);

const h=Array.from({length:64},(_,i)=>`"H${String(i).padStart(2,'0')}" TEXT`).join(',');
const m=new DatabaseSync(':memory:');
m.exec(`
  CREATE TABLE COE_MASTER(
    id INTEGER PRIMARY KEY AUTOINCREMENT,company_name TEXT,industry TEXT,first_name TEXT,last_name TEXT,
    email_id TEXT UNIQUE,job_title TEXT,contact_phone TEXT,extension TEXT,company_phone TEXT,linkedin_url TEXT,
    company_domain TEXT,state TEXT,country TEXT,time_zone TEXT,client TEXT,tags TEXT,product TEXT,
    email_delivery TEXT,call_outcome TEXT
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
`);

const masterId=Number(m.prepare(`
  INSERT INTO COE_MASTER(company_name,email_id,job_title,contact_phone,tags)
  VALUES('Acme','john@example.com','Original Title','111','OldTag')
`).run().lastInsertRowid);
const emailNaId=Number(m.prepare(`
  INSERT INTO Email_NA_DB("Contact Name","Email Address","Email Delivery")
  VALUES('Jane Doe','jane@example.com','Hard Bounce')
`).run().lastInsertRowid);
const callNaId=Number(m.prepare(`
  INSERT INTO Contact_NA_DB("Contact Name","Email Address","Call Outcome")
  VALUES('Jane Doe','jane@example.com','Connected')
`).run().lastInsertRowid);

const injQueries=[];
const env={
  COE_CLEANER_DB:wrap(b),
  CHUCK_DATA_DB:wrap(m,{rejectNormalizedScans:true,queries:injQueries}),
  COE_UNUSABLE_CALL_OUTCOMES:''
};

await directory.upsertDirectoryLocation(env,'john@example.com','CM',[masterId]);
await directory.upsertDirectoryLocation(env,'jane@example.com','END',[emailNaId]);
await directory.upsertDirectoryLocation(env,'jane@example.com','CND',[callNaId]);

const preview=await engine.previewBridgeToMaster(env,{limit:10000});
assert.equal(preview.totalRows,2);
assert.equal(preview.newMaster,1);
assert.equal(preview.appearanceUpdates,1);
assert.equal(preview.naEmailMatches,1);
assert.equal(preview.naCallMatches,1);

const result=await engine.processBridgeMasterBatch(
  env,
  {startRowId:preview.startRowId,maxRowId:preview.maxRowId},
  {limit:1000,reconcileUnusable:async()=>{}}
);
assert.equal(result.processedRows,2);

const john=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='john@example.com'`).get();
assert.equal(john.job_title,'Original Title');
assert.equal(john.contact_phone,'111');
assert.equal(john.tags,'OldTag, NewTag');

const jane=m.prepare(`SELECT * FROM COE_MASTER WHERE email_id='jane@example.com'`).get();
assert.equal(jane.email_delivery,'Hard Bounce');
assert.equal(jane.call_outcome,'Connected');
assert.equal(m.prepare(`SELECT COUNT(*) c FROM Email_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);
assert.equal(m.prepare(`SELECT COUNT(*) c FROM Contact_NA_DB WHERE "Email Address"='jane@example.com'`).get().c,0);
assert.equal(b.prepare(`SELECT COUNT(*) c FROM bridge_contacts`).get().c,2);

assert.ok(injQueries.some(q=>/UPDATE COE_MASTER SET .* WHERE id=\?/i.test(q)),'existing Master must update by primary key');
assert.equal(injQueries.some(q=>/LOWER\s*\(\s*TRIM\s*\(/i.test(q)),false,'injcoedb Bridge path must not use normalized full-table scans');


const beforeRecoveryCount=m.prepare(`SELECT COUNT(*) c FROM COE_MASTER WHERE email_id='jane@example.com'`).get().c;
await directory.setDirectoryLocations(env,'jane@example.com',{});
const retryRecovery=await engine.processBridgeMasterBatch(
  env,
  {startRowId:preview.startRowId,maxRowId:preview.maxRowId},
  {limit:1000,reconcileUnusable:async()=>{}}
);
assert.equal(retryRecovery.processedRows,2);
assert.equal(m.prepare(`SELECT COUNT(*) c FROM COE_MASTER WHERE email_id='jane@example.com'`).get().c,beforeRecoveryCount,'retry recovery must not duplicate a partially inserted Master');
const recoveredDirectory=await directory.lookupDirectoryLead(env,'jane@example.com');
assert.deepEqual(recoveredDirectory.locations.CM,[Number(jane.id)],'retry recovery must restore the CM directory location');
assert.ok(injQueries.some(q=>/SELECT \* FROM COE_MASTER WHERE email_id=\? LIMIT 1/i.test(q)),'rare insert retry recovery may use exact email equality');
assert.equal(injQueries.some(q=>/LOWER\s*\(\s*TRIM\s*\(/i.test(q)),false,'retry recovery must still avoid normalized full-table scans');

const missingDirectoryDb=new DatabaseSync(':memory:');
missingDirectoryDb.exec(`
  CREATE TABLE COE_MASTER(id INTEGER PRIMARY KEY,email_id TEXT);
  CREATE TABLE Email_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
  CREATE TABLE Contact_NA_DB(id INTEGER PRIMARY KEY,"Email Address" TEXT);
`);
await assert.rejects(
  ()=>engine.previewBridgeToMaster({...env,CHUCK_DATA_DB:wrap(missingDirectoryDb)},{limit:1}),
  /requires email_directory_grid|Legacy .* fallback is disabled/i
);

console.log('3.9.99.8 bridge-master directory-only/id-update PASS');
