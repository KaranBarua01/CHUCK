import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
register('./support/xlsx-stub-loader.mjs', import.meta.url);

function wrapDb(sql){
  function wrap(stmt,params=[]){return{
    bind(...next){return wrap(stmt,next)},
    async run(){const o=stmt.run(...params);return{success:true,meta:{changes:Number(o.changes||0),last_row_id:Number(o.lastInsertRowid||0)}}},
    async all(){return{success:true,results:stmt.all(...params),meta:{}}},
    async first(col){const row=stmt.get(...params);return col?row?.[col]??null:row||null},
    async raw(){return stmt.all(...params).map(r=>Object.values(r))}
  }}
  return {prepare(q){return wrap(sql.prepare(q))},async batch(stmts){const out=[];for(const s of stmts)out.push(await s.run());return out;},_sql:sql};
}

const results=[]; async function test(name,fn){try{await fn();results.push([name,true]);console.log('PASS',name)}catch(e){results.push([name,false,e]);console.error('FAIL',name,e?.stack||e)}}

await test('contact identity normalizes placeholders headers appearances and phones', async()=>{
  const m=await import('../src/features/coe/data/contactIdentity.js');
  assert.equal(m.normalizeContactEmail('  A@Example.COM  '),'a@example.com');
  for(const v of ['', 'not found','N/A','na','None','bad']) assert.equal(m.isUsableContactEmail(v),false,v);
  assert.equal(m.findEmailColumn(['First Name','Email ID']),1);
  assert.equal(m.findEmailColumn(['Email Address','Phone']),0);
  assert.deepEqual(m.appendAppearanceTag('A, B','b'),{value:'A, B',changed:false});
  assert.deepEqual(m.appendAppearanceTag('A, B','C'),{value:'A, B, C',changed:true});
  assert.equal(m.normalizePhone('+1 (312) 555-1000 ext 234'),'13125551000');
});

await test('job store creates jobs and enforces write plus 4M read engineering budgets', async()=>{
  const sql=new DatabaseSync(':memory:');
  sql.exec(`CREATE TABLE coe_data_jobs(job_id TEXT PRIMARY KEY,command TEXT NOT NULL,requester_slack_id TEXT NOT NULL,source_file TEXT,workbook_name TEXT,total_rows INTEGER NOT NULL DEFAULT 0,matched_rows INTEGER NOT NULL DEFAULT 0,inserted_rows INTEGER NOT NULL DEFAULT 0,updated_rows INTEGER NOT NULL DEFAULT 0,skipped_rows INTEGER NOT NULL DEFAULT 0,failed_rows INTEGER NOT NULL DEFAULT 0,estimated_write_units INTEGER NOT NULL DEFAULT 0,estimated_read_units INTEGER NOT NULL DEFAULT 0,completed_batches INTEGER NOT NULL DEFAULT 0,total_batches INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'PENDING',error_message TEXT,created_at TEXT NOT NULL,completed_at TEXT);`);
  const env={COE_CLEANER_DB:wrapDb(sql),COE_DATA_WRITE_WARNING:'40000',COE_DATA_WRITE_HARD_LIMIT:'50000',COE_DATA_READ_WARNING:'3000000',COE_DATA_READ_HIGH_WARNING:'3500000',COE_DATA_READ_CEILING:'4000000'};
  const j=await import('../src/features/coe/data/jobStore.js');
  const now=new Date('2026-09-23T18:00:00Z');
  assert.match(j.makeCoeDataJobId('DB_UPSERT',now),/^#COE_Data_Upsert_2026-09-23_/);
  await j.createCoeDataJob(env,{job_id:'J1',command:'DB_UPSERT',requester_slack_id:'U1',estimated_write_units:39500,created_at:now.toISOString(),status:'COMPLETED'});
  assert.deepEqual(await j.reserveCoeWriteBudget(env,{jobId:'J2',estimatedWrites:400,now}),{allowed:true,used:39500,remaining:10500,warning:false,projected:39900});
  const warned=await j.reserveCoeWriteBudget(env,{jobId:'J2',estimatedWrites:600,now});
  assert.equal(warned.allowed,true); assert.equal(warned.warning,true); assert.equal(warned.projected,40100);
  const denied=await j.reserveCoeWriteBudget(env,{jobId:'J2',estimatedWrites:11000,now});
  assert.equal(denied.allowed,false); assert.equal(denied.projected,50500);
  await j.updateCoeDataJob(env,'J1',{estimated_read_units:2990000});
  const readWarn=await j.reserveCoeReadBudget(env,{jobId:'J2',estimatedReads:20000,now});
  assert.equal(readWarn.allowed,true); assert.equal(readWarn.warning,true); assert.equal(readWarn.highWarning,false); assert.equal(readWarn.projected,3010000);
  const readHigh=await j.reserveCoeReadBudget(env,{jobId:'J2',estimatedReads:520000,now});
  assert.equal(readHigh.allowed,true); assert.equal(readHigh.highWarning,true); assert.equal(readHigh.projected,3510000);
  const readDenied=await j.reserveCoeReadBudget(env,{jobId:'J2',estimatedReads:1020000,now});
  assert.equal(readDenied.allowed,false); assert.equal(readDenied.projected,4010000);
});

await test('shared eligibility uses prospect_email only and dedicated wrong/undelivered sources', async()=>{
  const injSql=new DatabaseSync(':memory:');
  injSql.exec(`CREATE TABLE qbo_records(record_type TEXT,id TEXT,email TEXT,prospect_email TEXT,qbo TEXT,is_approved INTEGER);`);
  injSql.exec(`INSERT INTO qbo_records VALUES
    ('Meeting','1','target@example.com','different@example.com','Meeting',1),
    ('Meeting','2',NULL,'approved@example.com','Meeting',1),
    ('Meeting','3',NULL,'unapproved@example.com','Meeting',0),
    ('NonMeeting','4',NULL,'nda@example.com','NDA',0),
    ('NonMeeting','5',NULL,'rfq@example.com','RFQ',0);`);
  const cleanerSql=new DatabaseSync(':memory:');
  cleanerSql.exec(`CREATE TABLE wrong_numbers(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,email_address TEXT,contact_phone TEXT,extension TEXT,created_at TEXT); CREATE TABLE undelivered_emails(id INTEGER PRIMARY KEY,first_name TEXT,last_name TEXT,email_address TEXT,replacement_email TEXT,created_at TEXT);`);
  cleanerSql.exec(`INSERT INTO wrong_numbers(first_name,last_name,email_address,contact_phone) VALUES ('Wrong','Person','wrong@example.com','13125551000'),('Phone','Only','other@example.com','14155551212'); INSERT INTO undelivered_emails(first_name,last_name,email_address,replacement_email) VALUES ('Bounce','Person','bounce@example.com','bounce.new@example.com'),('Dead','Email','dead@example.com',NULL);`);
  const e=await import('../src/features/coe/data/eligibility.js');
  const env={CHUCK_DATA_DB:wrapDb(injSql),COE_CLEANER_DB:wrapDb(cleanerSql)};
  const contacts=[
    {email:'target@example.com',firstName:'Target',lastName:'X',phone:'111'},
    {email:'approved@example.com',firstName:'Approved',lastName:'X',phone:'222'},
    {email:'nda@example.com',firstName:'Nda',lastName:'X',phone:'333'},
    {email:'wrong@example.com',firstName:'Wrong',lastName:'Person',phone:'13125551000'},
    {email:'phone.nomatch@example.com',firstName:'Phone',lastName:'Only',phone:'14155551212'},
    {email:'bounce@example.com',firstName:'Bounce',lastName:'Person',phone:'444'},
    {email:'dead@example.com',firstName:'Dead',lastName:'Email',phone:'555'}
  ];
  const snap=await e.loadEligibilitySnapshot(env,contacts);
  assert.equal(snap.qboEmails.has('target@example.com'),false);
  assert.equal(snap.qboEmails.has('approved@example.com'),true);
  assert.equal(snap.qboEmails.has('nda@example.com'),true);
  assert.equal(snap.wrongEmailKeys.has('wrong@example.com'),true);
  assert.equal(snap.wrongPhoneKeys.has('phone only|14155551212'),true);
  assert.equal(snap.undeliveredByEmail.get('bounce@example.com'),'bounce.new@example.com');
  assert.equal(snap.undeliveredByEmail.get('dead@example.com'),'');

  const callHeaders=['First Name','Last Name','Email ID','Contact Phone','Extension'];
  const emailHeaders=['First Name','Last Name','Email ID','Job Title'];
  const callRows=contacts.map(c=>[c.firstName,c.lastName,c.email,c.phone,'']);
  const emailRows=contacts.map(c=>[c.firstName,c.lastName,c.email,'Buyer']);
  const out=e.applySharedEligibility({callHeaders,callRows,emailHeaders,emailRows,snapshot:snap});
  assert.equal(out.callRows.some(r=>r[2]==='approved@example.com'),false);
  assert.equal(out.emailRows.some(r=>r[2]==='approved@example.com'),false);
  assert.equal(out.callRows.some(r=>r[2]==='wrong@example.com'),false);
  assert.equal(out.emailRows.some(r=>r[2]==='wrong@example.com'),true);
  assert.equal(out.callRows.some(r=>r[2]==='phone.nomatch@example.com'),false);
  assert.equal(out.emailRows.some(r=>r[2]==='bounce.new@example.com'),true);
  assert.equal(out.emailRows.some(r=>r[2]==='dead@example.com'),false);
  assert.equal(out.callRows.some(r=>r[2]==='dead@example.com'),true);
  assert.equal(out.stats.qboRemoved,2);
  assert.equal(out.stats.wrongNumbersRemoved,2);
  assert.equal(out.stats.undeliveredEmailsRemoved,2);
});

const failed=results.filter(x=>!x[1]);
console.log(`\n3.9.99.5 foundation: ${results.length-failed.length}/${results.length} PASS`);
if(failed.length) process.exitCode=1;
