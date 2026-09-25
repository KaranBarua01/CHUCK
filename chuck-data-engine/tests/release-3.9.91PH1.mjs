import assert from 'node:assert/strict';
import {
  getCleanerSession,
  startCleanerSession
} from '../src/features/coe-cleaner/session.js';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.error(`FAIL ${name}: ${error.message}`);
  }
}

function createRuntimeEnv({ failPuts = 0, alwaysFailPut = false } = {}) {
  const store = new Map();
  let putAttempts = 0;
  const namespace = {
    getByName(name) {
      return {
        async fetch(_url, init = {}) {
          const method = String(init.method || 'GET').toUpperCase();
          if (method === 'GET') {
            if (!store.has(name)) return Response.json({ error: 'missing' }, { status: 404 });
            return Response.json({ value: store.get(name) });
          }
          if (method === 'PUT') {
            putAttempts += 1;
            if (alwaysFailPut || putAttempts <= failPuts) {
              return Response.json({ error: 'temporary' }, { status: 503 });
            }
            const body = JSON.parse(String(init.body || '{}'));
            store.set(name, body.value);
            return Response.json({ ok: true });
          }
          if (method === 'DELETE') {
            store.delete(name);
            return Response.json({ ok: true });
          }
          return Response.json({ error: 'unsupported' }, { status: 405 });
        }
      };
    }
  };
  return {
    CONVERSATION_STATE: namespace,
    __store: store,
    getPutAttempts: () => putAttempts
  };
}

await test('Cleaner channel continuation survives a new root message and missing event team metadata', async () => {
  const env = createRuntimeEnv();
  const startContext = {
    env,
    teamId: 'T1',
    channelId: 'C1',
    channelType: 'channel',
    userId: 'U1',
    actorId: 'U1',
    messageTs: '111.111',
    timestamp: '111.111',
    threadTs: '',
    threadRootTs: '111.111'
  };
  await startCleanerSession(startContext);

  const laterSlackEvent = {
    type: 'message',
    channel: 'C1',
    channel_type: 'channel',
    user: 'U1',
    ts: '222.222',
    files: [{ id: 'F1', name: 'mapping.xlsx', filetype: 'xlsx' }]
  };

  const recovered = await getCleanerSession(laterSlackEvent, env);
  assert.equal(recovered?.mode, 'coe_cleaner');
  assert.equal(recovered?.stage, 'waiting_for_raw');
});

await test('Cleaner durable session write retries one transient /infra/value failure', async () => {
  const env = createRuntimeEnv({ failPuts: 1 });
  await startCleanerSession({
    env,
    teamId: 'T1',
    channelId: 'D1',
    channelType: 'im',
    userId: 'U1',
    actorId: 'U1',
    messageTs: '100.001',
    timestamp: '100.001',
    threadTs: '',
    threadRootTs: '100.001'
  });
  assert.ok(env.getPutAttempts() >= 2, `expected a retry, got ${env.getPutAttempts()} PUT attempt(s)`);
});

await test('Cleaner does not pretend isolate memory is durable when all session writes fail', async () => {
  const env = createRuntimeEnv({ alwaysFailPut: true });
  await assert.rejects(
    () => startCleanerSession({
      env,
      teamId: 'T1',
      channelId: 'D1',
      channelType: 'im',
      userId: 'U1',
      actorId: 'U1',
      messageTs: '100.002',
      timestamp: '100.002',
      threadTs: '',
      threadRootTs: '100.002'
    }),
    /durable|persist|runtime value/i
  );
});

const task1Failed = results.filter(item => !item.ok);
console.log(`\n3.9.91PH1 Task 1 regression: ${results.length - task1Failed.length}/${results.length} PASS`);

// ------------------------------------------------------
// D1 foundation regressions (RED before implementation)
// ------------------------------------------------------

async function loadD1Pipeline() {
  try {
    return await import('../src/features/coe-cleaner/d1Pipeline.js');
  } catch (error) {
    assert.fail(`D1 pipeline module is missing or unloadable: ${error.message}`);
  }
}

function createQueue() {
  const messages = [];
  return {
    messages,
    async send(body) { messages.push(structuredClone(body)); return { ok: true }; },
    async sendBatch(items) {
      for (const item of items) messages.push(structuredClone(item.body));
      return { ok: true };
    }
  };
}

async function createSqliteD1() {
  const { DatabaseSync } = await import('node:sqlite');
  const sql = new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE bridge_contacts (
      bridge_id TEXT PRIMARY KEY,
      workbook_name TEXT,
      company_name TEXT,
      industry TEXT,
      first_name TEXT,
      last_name TEXT,
      email_id TEXT,
      job_title TEXT,
      contact_phone TEXT,
      extension TEXT,
      company_phone TEXT,
      linkedin_url TEXT,
      company_domain_name TEXT,
      state TEXT,
      country TEXT,
      time_zone TEXT,
      client TEXT,
      tags TEXT,
      product TEXT,
      appearances TEXT
    );
    CREATE INDEX idx_bridge_email_normalized ON bridge_contacts (LOWER(TRIM(email_id)));
    CREATE TABLE coe_workbooks (
      workbook_id TEXT PRIMARY KEY,
      workbook_name TEXT NOT NULL,
      workbook_owner TEXT NOT NULL,
      processed_at TEXT,
      total_rows INTEGER NOT NULL DEFAULT 0,
      appended_rows INTEGER NOT NULL DEFAULT 0,
      processed_rows INTEGER NOT NULL DEFAULT 0,
      new_contacts INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'CLEANED',
      status TEXT NOT NULL DEFAULT 'PENDING'
    );
  `);

  function wrapPrepared(stmt, params = []) {
    return {
      bind(...next) { return wrapPrepared(stmt, next); },
      async run() {
        const out = stmt.run(...params);
        return { success: true, meta: { changes: Number(out.changes || 0), last_row_id: Number(out.lastInsertRowid || 0) }, results: [] };
      },
      async all() {
        return { success: true, results: stmt.all(...params), meta: {} };
      },
      async first(column) {
        const row = stmt.get(...params);
        if (column) return row?.[column] ?? null;
        return row || null;
      }
    };
  }

  const db = {
    prepare(query) { return wrapPrepared(sql.prepare(query)); },
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        sql.exec('COMMIT');
        return results;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    },
    __sql: sql
  };
  return db;
}

function sampleCsv(rows = []) {
  const headers = [
    'Date','Company Name','Industry','First Name','Last Name','Email ID','Job Title',
    'Contact Phone','Extension','Company Phone','LinkedIn URL','Company Domain Name',
    'Campaign','State','Country','Time zone','Client','Tags','Product','Manufacturing Process'
  ];
  const escape = value => {
    const text = String(value ?? '');
    return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [headers, ...rows].map(row => row.map(escape).join(',')).join('\n');
}

function callRow({ company='ABC', first='John', last='Smith', email='john@abc.com', phone='', title='Purchasing Manager', tags='TTE_2026_September_02', product='Widget' } = {}) {
  return ['9/15/2026', company, 'Industrial', first, last, email, title, phone, '', '', '', 'abc.com', 'Campaign A', 'TX', 'USA', 'CST', 'TTE', tags, product, 'Investment Casting'];
}

await test('CALL_DATA email normalization and invalid-email rules match the approved D1 contract', async () => {
  const mod = await loadD1Pipeline();
  assert.equal(mod.normalizeContactEmail(' John@ABC.com '), 'john@abc.com');
  assert.equal(mod.isUsableContactEmail(' John@ABC.com '), true);
  assert.equal(mod.isUsableContactEmail(''), false);
  assert.equal(mod.isUsableContactEmail('Not Found'), false);
  assert.equal(mod.isUsableContactEmail('not-an-email'), false);
});

await test('CALL_DATA CSV maps directly to bridge_contacts and uses workbook source identity for bridge_id', async () => {
  const mod = await loadD1Pipeline();
  const parsed = mod.parseCallDataCsv(sampleCsv([callRow()]));
  assert.equal(parsed.rows.length, 1);
  const record = mod.buildBridgeRecord({
    workbookName: 'TTE_2026_September_02_Campaign A(1).csv',
    rowNumber: 2,
    headers: parsed.headers,
    row: parsed.rows[0]
  });
  assert.equal(record.company_name, 'ABC');
  assert.equal(record.email_id, 'john@abc.com');
  assert.equal(record.tags, 'TTE_2026_September_02');
  assert.equal(record.appearances, 'TTE_2026_September_02_Campaign A(1).csv');
  assert.match(record.bridge_id, /TTE_2026_September_02_Campaign_A_1.*_2$/i);
});

await test('Stage 2 append is idempotent and resumes without double-counting after retry', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  await db.prepare(`INSERT INTO coe_workbooks (workbook_id, workbook_name, workbook_owner, total_rows, stage, status) VALUES (?, ?, ?, ?, 'APPENDING', 'PROCESSING')`)
    .bind('job1', 'book.csv', 'U1', 2).run();
  const parsed = mod.parseCallDataCsv(sampleCsv([callRow(), callRow({ email: 'jane@abc.com', first: 'Jane' })]));
  const records = parsed.rows.map((row, index) => mod.buildBridgeRecord({ workbookName: 'book.csv', rowNumber: index + 2, headers: parsed.headers, row }));
  const message = { type: 'APPEND_BATCH', workbookId: 'job1', workbookName: 'book.csv', ownerUserId: 'U1', startRow: 1, endRow: 2, totalRows: 2, rows: records };
  const env = { COE_CLEANER_DB: db, COE_CLEANER_PIPELINE: queue };
  await mod.handleCleanerDatabaseQueueMessage(message, env);
  await mod.handleCleanerDatabaseQueueMessage(message, env);
  assert.equal(db.__sql.prepare('SELECT COUNT(*) n FROM bridge_contacts').get().n, 2);
  const job = db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('job1');
  assert.equal(job.appended_rows, 2);
  assert.equal(job.stage, 'DEDUPING');
  assert.ok(queue.messages.filter(item => item.type === 'DEDUPE_BATCH').length >= 1, 'final append must ensure a dedupe continuation exists');
});

await test('Stage 3 preserves populated survivor values, fills blanks, unions appearances, and deletes physical duplicates', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  db.__sql.prepare(`INSERT INTO bridge_contacts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'old_2','Old.csv','ABC','Industrial','John','Smith','john@abc.com','Purchasing Manager','','','','','abc.com','TX','USA','CST','OldClient','OLDTAG','Widget','Old.csv'
  );
  db.__sql.prepare(`INSERT INTO bridge_contacts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'Book_2','Book.csv','ABC','Industrial','Johnny','Smith',' John@ABC.com ','','5551234567','','','','abc.com','TX','USA','CST','NewClient','NEWTAG','Widget','Book.csv'
  );
  db.__sql.prepare(`INSERT INTO coe_workbooks (workbook_id, workbook_name, workbook_owner, total_rows, appended_rows, processed_rows, stage, status) VALUES (?,?,?,?,?,?,?,?)`)
    .run('job2','Book.csv','U1',1,1,0,'DEDUPING','PROCESSING');

  const env = { COE_CLEANER_DB: db, COE_CLEANER_PIPELINE: queue, SLACK_BOT_TOKEN: 'xoxb-test' };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.endsWith('/conversations.open')) return Response.json({ ok: true, channel: { id: 'D-U1' } });
    if (href.endsWith('/chat.postMessage')) return Response.json({ ok: true, ts: '1.1', channel: 'D-U1' });
    throw new Error(`Unexpected fetch ${href}`);
  };
  try {
    await mod.handleCleanerDatabaseQueueMessage({ type:'DEDUPE_BATCH', workbookId:'job2', workbookName:'Book.csv', ownerUserId:'U1', startRow:1, endRow:1, totalRows:1 }, env);
  } finally {
    globalThis.fetch = previousFetch;
  }

  const rows = db.__sql.prepare(`SELECT * FROM bridge_contacts WHERE LOWER(TRIM(email_id))='john@abc.com'`).all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].first_name, 'John');
  assert.equal(rows[0].job_title, 'Purchasing Manager');
  assert.equal(rows[0].contact_phone, '5551234567');
  assert.deepEqual(new Set(rows[0].appearances.split(',').map(v => v.trim())), new Set(['Old.csv','Book.csv']));
  const finalJob = db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('job2');
  assert.equal(finalJob.status, 'COMPLETED');
  assert.equal(finalJob.stage, 'COMPLETED');
});

await test('Stage 3 leaves blank, Not Found, and invalid email rows independent', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  const values = ['', 'Not Found', 'invalid-email'];
  values.forEach((email, index) => db.__sql.prepare(`INSERT INTO bridge_contacts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    `Book_${index+2}`,'Book.csv','ABC','Industrial','Name'+index,'X',email,'','','','','','abc.com','TX','USA','CST','C','T','P','Book.csv'
  ));
  db.__sql.prepare(`INSERT INTO coe_workbooks (workbook_id, workbook_name, workbook_owner, total_rows, appended_rows, processed_rows, stage, status) VALUES (?,?,?,?,?,?,?,?)`)
    .run('job3','Book.csv','U1',3,3,0,'DEDUPING','PROCESSING');
  const env = { COE_CLEANER_DB: db, COE_CLEANER_PIPELINE: queue, SLACK_BOT_TOKEN: 'xoxb-test' };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.endsWith('/conversations.open')) return Response.json({ ok:true, channel:{id:'D-U1'} });
    if (href.endsWith('/chat.postMessage')) return Response.json({ ok:true, ts:'1', channel:'D-U1' });
    throw new Error(`Unexpected fetch ${href}`);
  };
  try {
    await mod.handleCleanerDatabaseQueueMessage({ type:'DEDUPE_BATCH', workbookId:'job3', workbookName:'Book.csv', ownerUserId:'U1', startRow:1, endRow:3, totalRows:3 }, env);
  } finally { globalThis.fetch = previousFetch; }
  assert.equal(db.__sql.prepare('SELECT COUNT(*) n FROM bridge_contacts').get().n, 3);
  const job = db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('job3');
  assert.equal(job.processed_rows, 3);
  assert.equal(job.stage, 'COMPLETED');
  assert.equal(job.status, 'COMPLETED');
  assert.equal(job.new_contacts, 3);
});

await test('existing Send notification still posts #new_sheet and additionally queues one D1 job', async () => {
  const { CHUCK_VERSION } = await import('../src/config.js');
  if (['3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(CHUCK_VERSION)) return; // superseded by DB-direct Cleaner acceptance in 3.9.92 rebuild
  const mod = await loadD1Pipeline();
  const { saveCleanerSession } = await import('../src/features/coe-cleaner/session.js');
  const { handleCleanerInteraction, CLEANER_ACTION_APPROVE } = await import('../src/features/coe-cleaner/review.js');
  const db = await createSqliteD1();
  const queue = createQueue();
  const env = createRuntimeEnv();
  Object.assign(env, {
    COE_CLEANER_DB: db,
    COE_CLEANER_PIPELINE: queue,
    SLACK_BOT_TOKEN: 'xoxb-test',
    CLEANER_NEW_SHEET_CHANNEL_ID: 'CNEW'
  });
  const context = { env, teamId:'T1', channelId:'COWNER', channelType:'im', userId:'UOWNER', actorId:'UOWNER', messageTs:'1.1', timestamp:'1.1', threadTs:'', threadRootTs:'1.1' };
  await saveCleanerSession(context, {
    mode:'coe_cleaner', stage:'notification_pending', channelId:'COWNER', userId:'UOWNER', reviewNonce:'nonce-d1',
    reviewCsvFile:{ id:'FCSV', name:'Book.csv' },
    reviewSummary:{ client:'C', campaign:'Campaign', tag:'Tag', callRows:2, emailRows:1 },
    bridgeCommitted:true, bridgeResult:{ rowsImported:2, duplicateEmails:0 }, reviewMessageTs:'2.2'
  });
  const slackCalls=[];
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url);
    if (href.startsWith('https://slack.com/api/')) {
      const body = init.body ? JSON.parse(String(init.body)) : {};
      slackCalls.push({href,body});
      return Response.json({ok:true,ts:body.ts||'3.3',channel:body.channel||''});
    }
    throw new Error(`Unexpected fetch ${href}`);
  };
  try {
    await handleCleanerInteraction({team:{id:'T1'},user:{id:'UOWNER'},channel:{id:'COWNER'},container:{channel_id:'COWNER',message_ts:'2.2'},message:{ts:'2.2'},actions:[{action_id:CLEANER_ACTION_APPROVE,value:'nonce-d1'}]},env);
  } finally { globalThis.fetch=previousFetch; }
  assert.ok(slackCalls.some(call => call.href.endsWith('/chat.postMessage') && call.body.channel==='CNEW'));
  assert.equal(queue.messages.filter(item => item.type==='APPEND_PREPARE').length,1);
  const job=db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('nonce-d1');
  assert.equal(job.stage,'APPENDING');
  assert.equal(job.status,'PROCESSING');
});



await test('Stage 2 parses the CALL_DATA CSV once in prepare and emits safe append batches', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  await db.prepare(`INSERT INTO coe_workbooks (workbook_id, workbook_name, workbook_owner, total_rows, stage, status) VALUES (?, ?, ?, ?, 'APPENDING', 'PROCESSING')`)
    .bind('job-prepare', 'Book.csv', 'U1', 5).run();
  const csv = sampleCsv([
    callRow({email:'a@abc.com', first:'A'}), callRow({email:'b@abc.com', first:'B'}),
    callRow({email:'c@abc.com', first:'C'}), callRow({email:'d@abc.com', first:'D'}),
    callRow({email:'e@abc.com', first:'E'})
  ]);
  const previousFetch = globalThis.fetch;
  let downloadCount = 0;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes('/files.info?file=FCSV')) return Response.json({ok:true,file:{id:'FCSV',name:'Book.csv',url_private_download:'https://files.slack.test/book.csv',mimetype:'text/csv'}});
    if (href === 'https://files.slack.test/book.csv') { downloadCount += 1; return new Response(csv, {status:200,headers:{'content-type':'text/csv'}}); }
    throw new Error(`Unexpected fetch ${href}`);
  };
  try {
    await mod.handleCleanerDatabaseQueueMessage({type:'APPEND_PREPARE',workbookId:'job-prepare',workbookName:'Book.csv',ownerUserId:'U1',csvFile:{id:'FCSV',name:'Book.csv'}}, {
      COE_CLEANER_DB: db, COE_CLEANER_PIPELINE: queue, SLACK_BOT_TOKEN:'xoxb-test', CLEANER_D1_APPEND_BATCH_SIZE:'2'
    });
  } finally { globalThis.fetch = previousFetch; }
  assert.equal(downloadCount, 1);
  const batches = queue.messages.filter(item => item.type === 'APPEND_BATCH');
  assert.equal(batches.length, 3);
  assert.deepEqual(batches.map(item => item.rows.length), [2,2,1]);
  assert.equal(db.__sql.prepare('SELECT total_rows FROM coe_workbooks WHERE workbook_id=?').get('job-prepare').total_rows, 5);
});

await test('Stage 2 resumes cleanly after a transactional append batch failure', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  await db.prepare(`INSERT INTO coe_workbooks (workbook_id, workbook_name, workbook_owner, total_rows, stage, status) VALUES (?, ?, ?, ?, 'APPENDING', 'PROCESSING')`)
    .bind('job-partial', 'Book.csv', 'U1', 2).run();
  const parsed = mod.parseCallDataCsv(sampleCsv([callRow(), callRow({email:'jane@abc.com',first:'Jane'})]));
  const records = parsed.rows.map((row,index) => mod.buildBridgeRecord({workbookName:'Book.csv',rowNumber:index+2,headers:parsed.headers,row}));
  const message={type:'APPEND_BATCH',workbookId:'job-partial',workbookName:'Book.csv',ownerUserId:'U1',startRow:1,endRow:2,totalRows:2,rows:records};
  const realBatch = db.batch.bind(db);
  let failedOnce = false;
  db.batch = async statements => {
    if (!failedOnce) { failedOnce = true; throw new Error('simulated D1 batch outage'); }
    return realBatch(statements);
  };
  await assert.rejects(() => mod.handleCleanerDatabaseQueueMessage(message,{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue}), /simulated D1/);
  assert.equal(db.__sql.prepare('SELECT COUNT(*) n FROM bridge_contacts').get().n, 0);
  assert.equal(db.__sql.prepare('SELECT appended_rows FROM coe_workbooks WHERE workbook_id=?').get('job-partial').appended_rows, 0);
  await mod.handleCleanerDatabaseQueueMessage(message,{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue});
  assert.equal(db.__sql.prepare('SELECT COUNT(*) n FROM bridge_contacts').get().n, 2);
  assert.equal(db.__sql.prepare('SELECT appended_rows FROM coe_workbooks WHERE workbook_id=?').get('job-partial').appended_rows, 2);
});

await test('Stage 3 continues across batches and completes the workbook job', async () => {
  const mod = await loadD1Pipeline();
  const db = await createSqliteD1();
  const queue = createQueue();
  for (let i=0;i<3;i++) db.__sql.prepare(`INSERT INTO bridge_contacts VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    `Book_${i+2}`,'Book.csv','ABC','Industrial',`Name${i}`,'X',`person${i}@abc.com`,'','','','','','abc.com','TX','USA','CST','C','T','P','Book.csv'
  );
  db.__sql.prepare(`INSERT INTO coe_workbooks (workbook_id,workbook_name,workbook_owner,total_rows,appended_rows,processed_rows,stage,status) VALUES (?,?,?,?,?,?,?,?)`)
    .run('job-batches','Book.csv','U1',3,3,0,'DEDUPING','PROCESSING');
  const env={COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue,CLEANER_D1_DEDUPE_BATCH_SIZE:'2',SLACK_BOT_TOKEN:'xoxb-test'};
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async url=>{
    const href=String(url);
    if(href.endsWith('/conversations.open')) return Response.json({ok:true,channel:{id:'D-U1'}});
    if(href.endsWith('/chat.postMessage')) return Response.json({ok:true,ts:'1',channel:'D-U1'});
    throw new Error(`Unexpected fetch ${href}`);
  };
  try {
    await mod.handleCleanerDatabaseQueueMessage({type:'DEDUPE_BATCH',workbookId:'job-batches',workbookName:'Book.csv',ownerUserId:'U1',startRow:1,endRow:2,totalRows:3},env);
    const next=queue.messages.find(item=>item.type==='DEDUPE_BATCH'&&item.startRow===3);
    assert.ok(next,'first dedupe batch must queue the next continuation');
    await mod.handleCleanerDatabaseQueueMessage(next,env);
  } finally { globalThis.fetch=previousFetch; }
  const job=db.__sql.prepare('SELECT * FROM coe_workbooks WHERE workbook_id=?').get('job-batches');
  assert.equal(job.processed_rows,3);
  assert.equal(job.new_contacts,3);
  assert.equal(job.stage,'COMPLETED');
  assert.equal(job.status,'COMPLETED');
  assert.ok(job.processed_at);
});

await test('D1 start failure never duplicates the existing #new_sheet notification on button retry', async () => {
  const { CHUCK_VERSION } = await import('../src/config.js');
  if (['3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(CHUCK_VERSION)) return; // #new_sheet removed from current Cleaner path
  const { saveCleanerSession } = await import('../src/features/coe-cleaner/session.js');
  const { handleCleanerInteraction, CLEANER_ACTION_APPROVE } = await import('../src/features/coe-cleaner/review.js');
  const db = await createSqliteD1();
  const goodQueue = createQueue();
  let failQueue = true;
  const queue = {
    messages: goodQueue.messages,
    async send(body) { if (failQueue) throw new Error('queue unavailable'); return goodQueue.send(body); },
    async sendBatch(items) { return goodQueue.sendBatch(items); }
  };
  const env=createRuntimeEnv();
  Object.assign(env,{COE_CLEANER_DB:db,COE_CLEANER_PIPELINE:queue,SLACK_BOT_TOKEN:'xoxb-test',CLEANER_NEW_SHEET_CHANNEL_ID:'CNEW'});
  const context={env,teamId:'T1',channelId:'COWNER',channelType:'im',userId:'UOWNER',actorId:'UOWNER',messageTs:'1.1',timestamp:'1.1',threadTs:'',threadRootTs:'1.1'};
  await saveCleanerSession(context,{mode:'coe_cleaner',stage:'notification_pending',channelId:'COWNER',userId:'UOWNER',reviewNonce:'nonce-retry',reviewCsvFile:{id:'FCSV',name:'Book.csv'},reviewSummary:{client:'C',campaign:'Campaign',tag:'Tag',callRows:2,emailRows:1},bridgeCommitted:true,bridgeResult:{rowsImported:2,duplicateEmails:0},reviewMessageTs:'2.2'});
  const posts=[];
  const previousFetch=globalThis.fetch;
  globalThis.fetch=async (url,init={})=>{
    const href=String(url); const raw=String(init.body||'{}'); let body={}; try{body=JSON.parse(raw)}catch{}
    if(href.startsWith('https://slack.com/api/')) { posts.push({href,body}); return Response.json({ok:true,ts:body.ts||'3.3',channel:body.channel||''}); }
    throw new Error(`Unexpected fetch ${href}`);
  };
  const payload={team:{id:'T1'},user:{id:'UOWNER'},channel:{id:'COWNER'},container:{channel_id:'COWNER',message_ts:'2.2'},message:{ts:'2.2'},actions:[{action_id:CLEANER_ACTION_APPROVE,value:'nonce-retry'}]};
  try {
    await handleCleanerInteraction(payload,env);
    assert.equal(posts.filter(call=>call.href.endsWith('/chat.postMessage')&&call.body.channel==='CNEW').length,1);
    failQueue=false;
    await handleCleanerInteraction(payload,env);
  } finally { globalThis.fetch=previousFetch; }
  assert.equal(posts.filter(call=>call.href.endsWith('/chat.postMessage')&&call.body.channel==='CNEW').length,1,'retry must not repost #new_sheet');
  assert.equal(goodQueue.messages.filter(item=>item.type==='APPEND_PREPARE').length,1);
});

await test('Wrangler declares the approved D1 and Queue bindings without removing existing bindings', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(text, /"binding"\s*:\s*"COE_CLEANER_DB"/);
  assert.match(text, /"database_name"\s*:\s*"coecleanerdb"/);
  assert.match(text, /"database_id"\s*:\s*"69a21184-01c2-4ede-9d7c-be1ea7bdd56e"/);
  assert.match(text, /"binding"\s*:\s*"COE_CLEANER_PIPELINE"/);
  assert.match(text, /"queue"\s*:\s*"chuck-cleaner-d1-pipeline"/);
  assert.match(text, /"binding"\s*:\s*"CHUCK_CACHE"/);
  assert.match(text, /"name"\s*:\s*"CONVERSATION_STATE"/);
  assert.match(text, /"binding"\s*:\s*"AI"/);
});

await test('Worker exports a Queue consumer for Cleaner D1 continuations', async () => {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(new URL('../src/worker.js', import.meta.url), 'utf8');
  assert.match(text, /async\s+queue\s*\(/);
  assert.match(text, /handleCleanerDatabaseQueue/);
});

await test('runtime version identifies the 3.9.91PH1 lineage or approved successor', async () => {
  const { CHUCK_VERSION, CHUCK_PHASE } = await import('../src/config.js');
  assert.ok(['3.9.91PH1', '3.9.92-ph1', '3.9.93ph1', '3.9.94ph1', '3.9.95ph1', '3.9.96ph1', '3.9.96.5', '3.9.97-ph1p0', '3.9.97-ph1p0.1', '3.9.97-ph1p0.2', '3.9.97-ph1p0.5'].includes(CHUCK_VERSION));
  assert.match(String(CHUCK_PHASE?.status || ''), /3\.9\.(?:91PH1|92-ph1|93ph1|94ph1)/);
});


const finalFailed = results.filter(item => !item.ok);
console.log(`\n3.9.91PH1 regression: ${results.length - finalFailed.length}/${results.length} PASS`);
if (finalFailed.length) process.exit(1);
