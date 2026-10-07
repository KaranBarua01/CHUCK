import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

function d1(sqlite) {
  const seen = [];
  function statement(stmt, sql, params = []) {
    return {
      bind(...next) { return statement(stmt, sql, next); },
      async all() { seen.push(sql); return { results: stmt.all(...params) }; },
      async first() { seen.push(sql); return stmt.get(...params) || null; },
      async run() {
        seen.push(sql);
        const out = stmt.run(...params);
        return { meta: { changes: Number(out.changes || 0) } };
      }
    };
  }
  return {
    prepare(sql) { return statement(sqlite.prepare(sql), sql); },
    async batch(statements) {
      const out = [];
      for (const item of statements) out.push(await item.all());
      return out;
    },
    seen
  };
}

const { hashRemovalEmail } = await import('../src/features/coe/data/removalGrid.js');
const { loadEligibilitySnapshot } = await import('../src/features/coe/data/eligibility.js');

const sqlite = new DatabaseSync(':memory:');
const hashColumns = Array.from({ length: 64 }, (_, index) => `"H${String(index).padStart(2, '0')}" TEXT`).join(',');
sqlite.exec(`
  CREATE TABLE hash_config (
    config_key TEXT NOT NULL PRIMARY KEY,
    config_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE cleaner_removal_grid (
    category TEXT NOT NULL,
    shard INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 0,
    ${hashColumns},
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (category, shard)
  );
`);

const config = {
  hash_algorithm: 'SHA-256-128',
  hash_version: '1',
  bucket_count: '64',
  bucket_rule: 'digest[0]&63',
  cell_capacity: '100',
  separator: ';',
  email_normalization: 'trim+lowercase'
};
for (const [key, value] of Object.entries(config)) {
  sqlite.prepare('INSERT INTO hash_config(config_key,config_value) VALUES(?,?)').run(key, value);
}

for (const [category, shard, version] of [
  ['Meeting', 0, 1],
  ['NDA', 0, 1],
  ['RFQ', 0, 1],
  ['Undelivered_Only', 0, 3],
  ['Undelivered_Only', 1, 3],
  ['Undelivered_Only', 2, 3],
  ['Undelivered_Only', 3, 3],
  ['Unusable_Only', 0, 3],
  ['Unusable_And_Undelivered', 0, 3]
]) {
  sqlite.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)').run(category, shard, version);
}

async function add(category, email, shard = 0) {
  const identity = await hashRemovalEmail(email);
  const column = identity.column;
  const row = sqlite.prepare(`SELECT "${column}" AS value FROM cleaner_removal_grid WHERE category=? AND shard=?`).get(category, shard);
  const value = [String(row?.value || '').trim(), identity.hash].filter(Boolean).join(';');
  sqlite.prepare(`UPDATE cleaner_removal_grid SET "${column}"=? WHERE category=? AND shard=?`).run(value, category, shard);
}

await add('Meeting', 'meeting@example.com');
await add('NDA', 'nda@example.com');
await add('RFQ', 'rfq@example.com');
await add('Undelivered_Only', 'bounce@example.com', 1);
await add('Unusable_Only', 'wrong@example.com');
await add('Unusable_And_Undelivered', 'both@example.com');

const db = d1(sqlite);
const snapshot = await loadEligibilitySnapshot(
  { CHUCK_DATA_DB: db },
  [
    ' MEETING@example.com ',
    'nda@example.com',
    'rfq@example.com',
    'bounce@example.com',
    'wrong@example.com',
    'both@example.com',
    'good@example.com'
  ]
);

assert.deepEqual(
  [...snapshot.qboEmails].sort(),
  ['meeting@example.com', 'nda@example.com', 'rfq@example.com']
);
assert.deepEqual(
  [...snapshot.hardBounceEmails].sort(),
  ['both@example.com', 'bounce@example.com']
);
assert.deepEqual(
  [...snapshot.callUnusableEmails].sort(),
  ['both@example.com', 'wrong@example.com']
);
assert.equal(snapshot.qboEmails.has('good@example.com'), false);
assert.equal(snapshot.hardBounceEmails.has('good@example.com'), false);
assert.equal(snapshot.callUnusableEmails.has('good@example.com'), false);
assert.equal(snapshot.undeliveredByEmail.has('bounce@example.com'), true);
assert.equal(snapshot.wrongEmailKeys.has('wrong@example.com'), true);

assert.equal(db.seen.some(sql => /Unusable_Contacts/i.test(sql)), false);
assert.equal(db.seen.some(sql => /qbo_records/i.test(sql)), false);
assert.equal(db.seen.some(sql => /cleaner_removal_grid/i.test(sql)), true);
assert.equal(db.seen.some(sql => /hash_config/i.test(sql)), true);

sqlite.prepare("UPDATE hash_config SET config_value='SHA-1' WHERE config_key='hash_algorithm'").run();
await assert.rejects(
  () => loadEligibilitySnapshot({ CHUCK_DATA_DB: d1(sqlite) }, ['good@example.com']),
  /Cleaner removal hash configuration is incompatible/
);

console.log('Cleaner consolidated removal grid PASS');
