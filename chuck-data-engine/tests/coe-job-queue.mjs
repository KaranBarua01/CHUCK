import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

function wrap(sql) {
  function stmt(statement, params = []) {
    return {
      bind(...next) { return stmt(statement, next); },
      async run() {
        const out = statement.run(...params);
        return { success:true, meta:{ changes:Number(out.changes||0), last_row_id:Number(out.lastInsertRowid||0) } };
      },
      async all() { return { success:true, results:statement.all(...params), meta:{} }; },
      async first(column) {
        const row = statement.get(...params);
        return column ? row?.[column] ?? null : row || null;
      }
    };
  }
  return { prepare(query) { return stmt(sql.prepare(query)); } };
}

const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE coe_data_jobs (
    job_id TEXT PRIMARY KEY,
    command TEXT NOT NULL,
    requester_slack_id TEXT NOT NULL,
    source_file TEXT,
    workbook_name TEXT,
    total_rows INTEGER NOT NULL DEFAULT 0,
    matched_rows INTEGER NOT NULL DEFAULT 0,
    inserted_rows INTEGER NOT NULL DEFAULT 0,
    updated_rows INTEGER NOT NULL DEFAULT 0,
    skipped_rows INTEGER NOT NULL DEFAULT 0,
    failed_rows INTEGER NOT NULL DEFAULT 0,
    estimated_write_units INTEGER NOT NULL DEFAULT 0,
    estimated_read_units INTEGER NOT NULL DEFAULT 0,
    completed_batches INTEGER NOT NULL DEFAULT 0,
    total_batches INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'PENDING',
    error_message TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
  );
`);

const env = { COE_CLEANER_DB: wrap(db) };
const queue = await import('../src/features/coe/data/jobQueue.js');
const store = await import('../src/features/coe/data/jobStore.js');

const first = await queue.registerCoeQueueJob(env,{
  job_id:'job-a', command:'BRIDGE_TO_COE_MASTER', requester_slack_id:'U1',
  total_rows:1000, total_batches:1
});
assert.equal(first.shouldEnqueue,true);
assert.equal(first.queue.queuePosition,0);
assert.equal(first.queue.status,'PROCESSING');
assert.ok(first.queue.estimatedCompletionSeconds>0);

const second = await queue.registerCoeQueueJob(env,{
  job_id:'job-b', command:'OUTREACH_UPDATE', requester_slack_id:'U2',
  total_rows:100, total_batches:1
});
assert.equal(second.shouldEnqueue,true);
assert.equal(second.queue.queuePosition,1);
assert.equal(second.queue.status,'QUEUED');
assert.ok(second.queue.estimatedStartSeconds>0);
assert.ok(second.queue.estimatedCompletionSeconds>second.queue.estimatedStartSeconds);

let gate = await queue.canRunCoeQueueJob(env,'job-b');
assert.equal(gate.allowed,false);

await store.completeCoeDataJob(env,'job-a');
const completedGate = await queue.canRunCoeQueueJob(env,'job-a');
assert.equal(completedGate.allowed,false);
assert.equal(completedGate.terminal,true);
gate = await queue.canRunCoeQueueJob(env,'job-b');
assert.equal(gate.allowed,true);
await queue.markCoeQueueJobProcessing(env,'job-b');
assert.equal((await store.getCoeDataJob(env,'job-b')).status,'PROCESSING');

assert.equal(queue.queueJobIdFromMessage({metadata:{jobId:'nested'}}),'nested');
assert.equal(queue.queueJobIdFromMessage({coeDataJobId:'db-job'}),'db-job');
assert.equal(queue.queueJobIdFromMessage({jobId:'cleaner-job'}),'cleaner-job');

console.log('coe job queue ETA/serialization PASS');
