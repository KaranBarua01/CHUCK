import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {fileURLToPath} from 'node:url';
import { DatabaseSync } from 'node:sqlite';

function d1(sqlite) {
  const seen = [];

  function statement(stmt, sql, params = []) {
    const mutation = /^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)/i.test(sql);
    return {
      _mutation: mutation,
      bind(...next) { return statement(stmt, sql, next); },
      async all() {
        seen.push(sql);
        return { results: stmt.all(...params) };
      },
      async first() {
        seen.push(sql);
        return stmt.get(...params) || null;
      },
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
      for (const item of statements) {
        out.push(item._mutation ? await item.run() : await item.all());
      }
      return out;
    },
    seen
  };
}

function createSchema(sqlite) {
  const hashColumns = Array.from(
    { length: 64 },
    (_, index) => `"H${String(index).padStart(2, '0')}" TEXT`
  ).join(',');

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

    CREATE TABLE COE_MASTER (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email_id TEXT,
      email_delivery TEXT,
      call_outcome TEXT
    );

    CREATE TABLE Email_NA_DB (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      "Contact Name" TEXT,
      "Email Address" TEXT,
      "Contact Phone" TEXT,
      "Extension" TEXT,
      "Email Delivery" TEXT,
      created_at TEXT
    );

    CREATE TABLE Contact_NA_DB (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      "Contact Name" TEXT,
      "Email Address" TEXT,
      "Contact Phone" TEXT,
      "Extension" TEXT,
      "Call Outcome" TEXT,
      created_at TEXT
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
    ['Unusable_Only', 0, 3],
    ['Unusable_And_Undelivered', 0, 3]
  ]) {
    sqlite.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)')
      .run(category, shard, version);
  }
}

function assertNoLegacyTableReference(path) {
  for (const name of readdirSync(path)) {
    const full = join(path, name);
    if (statSync(full).isDirectory()) {
      assertNoLegacyTableReference(full);
      continue;
    }
    if (!/\.(?:js|mjs|cjs)$/i.test(name)) continue;
    const source = readFileSync(full, 'utf8');
    assert.equal(
      source.includes('Unusable_Contacts'),
      false,
      `Legacy removed table reference remains in ${full}`
    );
  }
}

const sqlite = new DatabaseSync(':memory:');
createSchema(sqlite);
const db = d1(sqlite);
const env = {
  CHUCK_DATA_DB: db,
  COE_UNUSABLE_CALL_OUTCOMES: 'wrong number,bad number'
};

const {
  hashRemovalEmail,
  loadRemovalGridSnapshot,
  reconcileRemovalGridFlags
} = await import('../src/features/coe/data/removalGrid.js');

const {
  applyEmailOutreachBatch,
  applyCallOutreachBatch,
  reconcileUnusableForMaster
} = await import('../src/data/db/cleaner/outreachStore.js');

async function flags(email) {
  const snapshot = await loadRemovalGridSnapshot(db, [email]);
  return {
    qbo: snapshot.qboEmails.has(email),
    unusable: snapshot.callUnusableEmails.has(email),
    undelivered: snapshot.hardBounceEmails.has(email)
  };
}

// Direct state transitions preserve the other half of combined state.
await reconcileRemovalGridFlags(db, 'state@example.com', { undelivered: true });
assert.deepEqual(await flags('state@example.com'), { qbo: false, unusable: false, undelivered: true });

await reconcileRemovalGridFlags(db, 'state@example.com', { unusable: true });
assert.deepEqual(await flags('state@example.com'), { qbo: false, unusable: true, undelivered: true });

await reconcileRemovalGridFlags(db, 'state@example.com', { undelivered: false });
assert.deepEqual(await flags('state@example.com'), { qbo: false, unusable: true, undelivered: false });

await reconcileRemovalGridFlags(db, 'state@example.com', { unusable: false });
assert.deepEqual(await flags('state@example.com'), { qbo: false, unusable: false, undelivered: false });

// Capacity=100 must create an overflow shard rather than overfill a cell.
const overflowIdentity = await hashRemovalEmail('overflow@example.com');
const filler = Array.from({ length: 100 }, (_, index) => index.toString(16).padStart(32, '0'))
  .filter(token => token !== overflowIdentity.hash)
  .slice(0, 100);
assert.equal(filler.length, 100);
sqlite.prepare(`UPDATE cleaner_removal_grid SET "${overflowIdentity.column}"=? WHERE category='Undelivered_Only' AND shard=0`)
  .run(filler.join(';'));

await reconcileRemovalGridFlags(db, 'overflow@example.com', { undelivered: true });
const overflowRows = sqlite.prepare("SELECT COUNT(*) AS count FROM cleaner_removal_grid WHERE category='Undelivered_Only'").get();
assert.equal(Number(overflowRows.count), 2);
assert.equal((await flags('overflow@example.com')).undelivered, true);

// Outreach email updates drive hard-bounce membership and recovery.
sqlite.prepare("INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome) VALUES('master@example.com','Delivered','Connected')").run();
const mapping = { email: 0, status: 1, contactName: -1, firstName: 2, lastName: 3, phone: 4, extension: 5 };

await applyEmailOutreachBatch(env, [['master@example.com', 'Hard Bounce', 'Ada', 'Lovelace', '5551000', '']], mapping);
assert.equal((await flags('master@example.com')).undelivered, true);
assert.equal(sqlite.prepare("SELECT email_delivery FROM COE_MASTER WHERE email_id='master@example.com'").get().email_delivery, 'Hard Bounce');

await applyEmailOutreachBatch(env, [['master@example.com', 'Delivered', 'Ada', 'Lovelace', '5551000', '']], mapping);
assert.equal((await flags('master@example.com')).undelivered, false);

// Outreach call updates drive unusable membership and recovery.
await applyCallOutreachBatch(env, [['master@example.com', 'Wrong Number', 'Ada', 'Lovelace', '5551000', '']], mapping);
assert.equal((await flags('master@example.com')).unusable, true);

await applyCallOutreachBatch(env, [['master@example.com', 'Connected', 'Ada', 'Lovelace', '5551000', '']], mapping);
assert.equal((await flags('master@example.com')).unusable, false);

// Unmatched Outreach rows still populate NA tables and the same removal grid.
await applyEmailOutreachBatch(env, [['na@example.com', 'Hard Bounce', 'Grace', 'Hopper', '5552000', '12']], mapping);
assert.equal(Number(sqlite.prepare('SELECT COUNT(*) AS count FROM Email_NA_DB WHERE "Email Address"=?').get('na@example.com').count), 1);
assert.equal((await flags('na@example.com')).undelivered, true);

// Bridge->Master reconciliation uses the same consolidated state service.
await reconcileUnusableForMaster(env, {
  email: 'bridge@example.com',
  emailDelivery: 'Hard Bounce',
  callOutcome: 'Wrong Number'
});
assert.deepEqual(await flags('bridge@example.com'), { qbo: false, unusable: true, undelivered: true });

await reconcileUnusableForMaster(env, {
  email: 'bridge@example.com',
  emailDelivery: 'Delivered',
  callOutcome: 'Connected'
});
assert.deepEqual(await flags('bridge@example.com'), { qbo: false, unusable: false, undelivered: false });

// The removed production table must never reappear in active Data Engine runtime source.
assertNoLegacyTableReference(fileURLToPath(new URL('../src', import.meta.url)));

console.log('Outreach consolidated removal grid mutation PASS');
