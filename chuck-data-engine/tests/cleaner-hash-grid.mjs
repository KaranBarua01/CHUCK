import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

function wrap(sql) {
  function stmt(statement, params = []) {
    return {
      bind(...next) { return stmt(statement, next); },
      async run() {
        const out = statement.run(...params);
        return { success: true, meta: { changes: Number(out.changes || 0), last_row_id: Number(out.lastInsertRowid || 0) } };
      },
      async all() { return { success: true, results: statement.all(...params), meta: {} }; },
      async first(column) {
        const row = statement.get(...params);
        return column ? row?.[column] ?? null : row || null;
      }
    };
  }
  return {
    prepare(query) { return stmt(sql.prepare(query)); },
    async batch(statements) {
      const out = [];
      for (const statement of statements) out.push(await statement.run());
      return out;
    }
  };
}

const hashColumns = Array.from({ length: 64 }, (_, i) =>
  `"H${String(i).padStart(2, '0')}" TEXT`
).join(',');

const sql = new DatabaseSync(':memory:');
sql.exec(`
  CREATE TABLE cleaner_removal_grid(
    category TEXT NOT NULL,
    shard INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    ${hashColumns},
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(category,shard)
  );
`);

for (const category of [
  'Meeting','NDA','RFQ',
  'Unusable_Only','Undelivered_Only','Unusable_Undelivered'
]) {
  sql.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)')
    .run(category, 0, 1);
}

const { hashRemovalEmail } = await import('../src/data/removalGrid.js');
const { loadEligibilitySnapshot, applySharedEligibility } =
  await import('../src/features/coe/data/eligibility.js');

async function place(email, category) {
  const route = await hashRemovalEmail(email);
  const row = sql.prepare(
    `SELECT "${route.column}" AS cell FROM cleaner_removal_grid WHERE category=? AND shard=0`
  ).get(category);
  const values = String(row?.cell || '').split(';').filter(Boolean);
  values.push(route.hashKey);
  sql.prepare(
    `UPDATE cleaner_removal_grid SET "${route.column}"=? WHERE category=? AND shard=0`
  ).run([...new Set(values)].join(';'), category);
}

await place('qbo@example.com', 'Meeting');
await place('wrong@example.com', 'Unusable_Only');
await place('bounce@example.com', 'Undelivered_Only');
await place('both@example.com', 'Unusable_Undelivered');

const env = { CHUCK_DATA_DB: wrap(sql) };
const snapshot = await loadEligibilitySnapshot(env, [
  'qbo@example.com',
  'wrong@example.com',
  'bounce@example.com',
  'both@example.com',
  'good@example.com'
]);

assert.equal(snapshot.removalSource, 'cleaner_removal_grid');
assert.equal(snapshot.qboEmails.has('qbo@example.com'), true);
assert.equal(snapshot.callUnusableEmails.has('wrong@example.com'), true);
assert.equal(snapshot.hardBounceEmails.has('bounce@example.com'), true);
assert.equal(snapshot.callUnusableEmails.has('both@example.com'), true);
assert.equal(snapshot.hardBounceEmails.has('both@example.com'), true);
assert.equal(snapshot.qboEmails.has('good@example.com'), false);

const filtered = applySharedEligibility({
  callHeaders: ['First Name','Last Name','Email ID','Contact Phone'],
  callRows: [
    ['Q','One','qbo@example.com','111'],
    ['W','One','wrong@example.com','222'],
    ['B','One','bounce@example.com','333'],
    ['X','One','both@example.com','444'],
    ['G','One','good@example.com','555']
  ],
  emailHeaders: ['First Name','Last Name','Email ID','Job Title'],
  emailRows: [
    ['Q','One','qbo@example.com','Buyer'],
    ['W','One','wrong@example.com','Buyer'],
    ['B','One','bounce@example.com','Buyer'],
    ['X','One','both@example.com','Buyer'],
    ['G','One','good@example.com','Buyer']
  ],
  snapshot
});

assert.deepEqual(
  filtered.callRows.map(row => row[2]),
  ['bounce@example.com','good@example.com']
);
assert.deepEqual(
  filtered.emailRows.map(row => row[2]),
  ['wrong@example.com','good@example.com']
);
assert.equal(filtered.stats.qboRemoved, 1);
assert.equal(filtered.stats.wrongNumbersRemoved, 2);
assert.equal(filtered.stats.undeliveredEmailsRemoved, 2);

console.log('cleaner hash-grid removal PASS');
