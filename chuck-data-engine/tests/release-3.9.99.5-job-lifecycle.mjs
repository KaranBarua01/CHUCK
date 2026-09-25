import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);
const { handleCleanerDatabaseQueueMessage, handleCleanerDatabaseQueue } = await import('../src/data/db/cleaner/d1Pipeline.js');

function d1(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE bridge_contacts (
      bridge_id TEXT PRIMARY KEY, workbook_name TEXT, company_name TEXT, industry TEXT,
      first_name TEXT, last_name TEXT, email_id TEXT, job_title TEXT, contact_phone TEXT,
      extension TEXT, company_phone TEXT, linkedin_url TEXT, company_domain_name TEXT,
      state TEXT, country TEXT, time_zone TEXT, client TEXT, tags TEXT, product TEXT, appearances TEXT
    );
    CREATE INDEX idx_bridge_email_normalized ON bridge_contacts(LOWER(TRIM(email_id)));
    CREATE TABLE coe_workbooks (
      workbook_id TEXT PRIMARY KEY, workbook_name TEXT NOT NULL, workbook_owner TEXT NOT NULL,
      processed_at TEXT, total_rows INTEGER NOT NULL DEFAULT 0, appended_rows INTEGER NOT NULL DEFAULT 0,
      processed_rows INTEGER NOT NULL DEFAULT 0, new_contacts INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'CLEANED', status TEXT NOT NULL DEFAULT 'PENDING'
    );
    CREATE TABLE coe_data_jobs (
      job_id TEXT PRIMARY KEY, command TEXT NOT NULL, requester_slack_id TEXT NOT NULL, source_file TEXT,
      workbook_name TEXT, total_rows INTEGER NOT NULL DEFAULT 0, matched_rows INTEGER NOT NULL DEFAULT 0,
      inserted_rows INTEGER NOT NULL DEFAULT 0, updated_rows INTEGER NOT NULL DEFAULT 0,
      skipped_rows INTEGER NOT NULL DEFAULT 0, failed_rows INTEGER NOT NULL DEFAULT 0,
      estimated_write_units INTEGER NOT NULL DEFAULT 0, estimated_read_units INTEGER NOT NULL DEFAULT 0,
      completed_batches INTEGER NOT NULL DEFAULT 0, total_batches INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'PENDING', error_message TEXT, created_at TEXT NOT NULL, completed_at TEXT
    );
  `);
  function wrap(stmt,params=[]){return{
    bind(...next){return wrap(stmt,next)},
    async run(){const out=stmt.run(...params);return{success:true,meta:{changes:Number(out.changes||0),last_row_id:Number(out.lastInsertRowid||0)},results:[]}},
    async all(){return{success:true,results:stmt.all(...params),meta:{}}},
    async first(column){const row=stmt.get(...params);return column?(row?.[column]??null):(row||null)}
  }}
  return {prepare(q){return wrap(sql.prepare(q))},async batch(stmts){sql.exec('BEGIN');try{const out=[];for(const s of stmts)out.push(await s.run());sql.exec('COMMIT');return out}catch(e){sql.exec('ROLLBACK');throw e}},__sql:sql};
}
function queue(){const messages=[];return{messages,async send(body){messages.push(structuredClone(body))},async sendBatch(items){for(const x of items)messages.push(structuredClone(x.body))}}}

{
  const db=d1(), q=queue(); const jobId='#COE_Data_Upsert_2026-09-24_test';
  db.__sql.exec(`
    INSERT INTO bridge_contacts VALUES('Book.csv_2','Book.csv','Acme','Mfg','John','Doe','john@example.com','Buyer','123','','','','acme.com','IL','USA','CST','Bremer','Tag','Widget','Book.csv');
    INSERT INTO coe_workbooks VALUES('WB1','Book.csv','U1',NULL,1,1,0,0,'DEDUPING','PROCESSING');
    INSERT INTO coe_data_jobs(job_id,command,requester_slack_id,source_file,workbook_name,total_rows,inserted_rows,status,created_at)
    VALUES('${jobId}','DB_UPSERT','U1','Book.csv','Book.csv',1,1,'PROCESSING','2026-09-24T00:00:00.000Z');
  `);
  const env={COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:q,CLEANER_D1_DEDUPE_BATCH_SIZE:'1'};
  await handleCleanerDatabaseQueueMessage({type:'DEDUPE_BATCH',workbookId:'WB1',workbookName:'Book.csv',ownerUserId:'U1',coeDataJobId:jobId,startRow:1,endRow:1,totalRows:1},env);
  const legacy=db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('WB1');
  const audit=db.__sql.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').get(jobId);
  assert.equal(legacy.status,'COMPLETED');
  assert.equal(audit.status,'COMPLETED');
  assert.ok(audit.completed_at);
  assert.equal(audit.total_rows,1);
  assert.equal(audit.inserted_rows,1);
}

{
  const db=d1(), q=queue(); const jobId='#COE_Data_Upsert_2026-09-24_fail';
  db.__sql.exec(`
    INSERT INTO coe_workbooks VALUES('WBFAIL','Fail.csv','U1',NULL,2,0,0,0,'APPENDING','PROCESSING');
    INSERT INTO coe_data_jobs(job_id,command,requester_slack_id,source_file,workbook_name,total_rows,status,created_at)
    VALUES('${jobId}','DB_UPSERT','U1','Fail.csv','Fail.csv',2,'PROCESSING','2026-09-24T00:00:00.000Z');
  `);
  let acked=0;
  const env={COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:q,CLEANER_D1_MESSAGE_RETRY_LIMIT:'1'};
  await handleCleanerDatabaseQueue({messages:[{attempts:1,body:{type:'UNKNOWN_3995_FAILURE',workbookId:'WBFAIL',workbookName:'Fail.csv',ownerUserId:'U1',coeDataJobId:jobId},ack(){acked++},retry(){throw new Error('must not retry')}}]},env);
  const audit=db.__sql.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').get(jobId);
  assert.equal(acked,1);
  assert.equal(audit.status,'FAILED');
  assert.match(audit.error_message,/unknown cleaner d1 queue message type/i);
}

console.log('3.9.99.5 COE data audit lifecycle PASS');
