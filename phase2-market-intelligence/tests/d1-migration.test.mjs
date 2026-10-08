import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { inspectDatabaseSchema, REQUIRED_TABLES } from '../shared/schema.js';

const migration = readFileSync(new URL('../db/migrations/0001_phase2_foundation.sql', import.meta.url), 'utf8');
function newDatabase() { return new DatabaseSync(':memory:'); }

function d1Adapter(db) {
  return {
    prepare(sql) {
      return { async all() { return { results: db.prepare(sql).all() }; } };
    },
  };
}

test('D1 migration is repeatable, additive and creates precisely the eight Phase 2 tables', async () => {
  const db = newDatabase();
  try {
    db.exec('CREATE TABLE phase1_sentinel (v TEXT); INSERT INTO phase1_sentinel VALUES (\'untouched\');');
    db.exec(migration);
    db.exec(migration);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'chmi_%'").all().map((r) => r.name);
    assert.deepEqual(tables.sort(), [...REQUIRED_TABLES].sort());
    assert.equal(db.prepare('SELECT v FROM phase1_sentinel').get().v, 'untouched');
    assert.deepEqual(await inspectDatabaseSchema(d1Adapter(db)), { ready: true, missing: [], expected: 8 });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chmi_sources').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM chmi_jobs').get().n, 0);
  } finally { db.close(); }
});

test('unmigrated database fails the readiness probe closed', async () => {
  const db = newDatabase();
  try {
    const result = await inspectDatabaseSchema(d1Adapter(db));
    assert.equal(result.ready, false);
    assert.equal(result.missing.length, 8);
    assert.equal((await inspectDatabaseSchema(null)).reason, 'unbound');
  } finally { db.close(); }
});

test('D1 foreign keys prevent evidence without a real job and document', () => {
  const db = newDatabase();
  try {
    db.exec(migration);
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.throws(() => db.prepare(`INSERT INTO chmi_evidence
      (evidence_id, job_id, document_id, summary, claim_type, captured_at)
      VALUES ('ev_1', 'job_nonexistent', 'document_nonexistent', 'text', 'demand', '2026-10-08')`).run(), /FOREIGN KEY/);
  } finally { db.close(); }
});

test('daily quota SQL increments atomically only up to limit', () => {
  const db = newDatabase();
  try {
    db.exec(migration);
    const command = db.prepare(`INSERT INTO chmi_budget_daily
       (day_utc, operation, attempted_count, allowed_count, estimated_units)
       VALUES (?, ?, 1, 1, 0)
       ON CONFLICT(day_utc, operation) DO UPDATE SET
         attempted_count = attempted_count + 1,
         allowed_count = allowed_count + 1
       WHERE allowed_count < ?`);
    for (let i = 0; i < 7; i++) command.run('2026-10-08', 'new_jobs', 5);
    const row = db.prepare(`SELECT allowed_count FROM chmi_budget_daily
      WHERE day_utc='2026-10-08' AND operation='new_jobs'`).get();
    assert.equal(row.allowed_count, 5);
  } finally { db.close(); }
});
