// Regression: production Outreach and Cleaner must not depend on coecleanerdb.Unusable_Contacts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';

register('./support/xlsx-stub-loader.mjs', import.meta.url);

function wrap(sql) {
  function stmt(statement, params = []) {
    return {
      bind(...next) { return stmt(statement, next); },
      async run() {
        const out = statement.run(...params);
        return {
          success: true,
          meta: {
            changes: Number(out.changes || 0),
            last_row_id: Number(out.lastInsertRowid || 0)
          }
        };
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
    },
    _sql: sql
  };
}

const hashColumns = Array.from(
  { length: 64 },
  (_, index) => `"H${String(index).padStart(2, '0')}" TEXT`
).join(',');

const inj = new DatabaseSync(':memory:');
inj.exec(`
  CREATE TABLE COE_MASTER(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_id TEXT,
    email_delivery TEXT,
    call_outcome TEXT
  );

  CREATE TABLE Email_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Contact Name" TEXT,
    "Email Address" TEXT,
    "Contact Phone" TEXT,
    "Extension" TEXT,
    "Email Delivery" TEXT,
    created_at TEXT
  );

  CREATE TABLE Contact_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Contact Name" TEXT,
    "Email Address" TEXT,
    "Contact Phone" TEXT,
    "Extension" TEXT,
    "Call Outcome" TEXT,
    created_at TEXT
  );

  CREATE TABLE email_directory_grid(
    page INTEGER NOT NULL,
    overflow INTEGER NOT NULL DEFAULT 0,
    ${hashColumns},
    hash_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(page,overflow)
  );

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
  'Meeting',
  'NDA',
  'RFQ',
  'Unusable_Only',
  'Undelivered_Only',
  'Unusable_Undelivered'
]) {
  inj.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)')
    .run(category, 0, 1);
}

const env = { CHUCK_DATA_DB: wrap(inj) };

const directory = await import('../src/data/emailDirectory.js');
const removal = await import('../src/data/removalGrid.js');
const store = await import('../src/data/db/cleaner/outreachStore.js');
const { loadEligibilitySnapshot } = await import('../src/features/coe/data/eligibility.js');

async function membership(email) {
  const route = await removal.hashRemovalEmail(email);
  const rows = inj.prepare(
    `SELECT category,"${route.column}" AS cell
     FROM cleaner_removal_grid
     WHERE category IN ('Unusable_Only','Undelivered_Only','Unusable_Undelivered')`
  ).all();

  return rows
    .filter(row => String(row.cell || '').split(';').includes(route.hashKey))
    .map(row => row.category)
    .sort();
}

const emailMasterId = Number(
  inj.prepare('INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome) VALUES(?,?,?)')
    .run('email-master@example.com', 'Delivered', '').lastInsertRowid
);
await directory.upsertDirectoryLocation(env, 'email-master@example.com', 'CM', [emailMasterId]);

const callMasterId = Number(
  inj.prepare('INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome) VALUES(?,?,?)')
    .run('call-master@example.com', '', 'Connected').lastInsertRowid
);
await directory.upsertDirectoryLocation(env, 'call-master@example.com', 'CM', [callMasterId]);

const emailMapping = {
  contactName: 0,
  firstName: -1,
  lastName: -1,
  email: 1,
  phone: 2,
  extension: 3,
  status: 4
};

let result = await store.applyEmailOutreachBatch(env, [
  ['Email Master', 'email-master@example.com', '111', '', 'Hard Bounce'],
  ['Email Missing', 'email-missing@example.com', '222', '', 'Hard Bounce']
], emailMapping);

assert.equal(result.updatedRows, 1);
assert.equal(result.unmatchedRows, 1);
assert.equal(
  inj.prepare(`SELECT email_delivery FROM COE_MASTER WHERE email_id='email-master@example.com'`).get().email_delivery,
  'Hard Bounce'
);
assert.equal(
  inj.prepare(`SELECT "Email Delivery" AS status FROM Email_NA_DB WHERE "Email Address"='email-missing@example.com'`).get().status,
  'Hard Bounce'
);
assert.deepEqual(await membership('email-master@example.com'), ['Undelivered_Only']);
assert.deepEqual(await membership('email-missing@example.com'), ['Undelivered_Only']);

const missingEmailLocation = await directory.lookupDirectoryLead(env, 'email-missing@example.com');
assert.equal(missingEmailLocation.locations.END.length, 1);

const callMapping = {
  contactName: 0,
  firstName: -1,
  lastName: -1,
  email: 1,
  phone: 2,
  extension: 3,
  status: 4
};

result = await store.applyCallOutreachBatch(env, [
  ['Call Master', 'call-master@example.com', '333', '', 'Wrong Number'],
  ['Call Missing', 'call-missing@example.com', '444', '', 'Number not in use']
], callMapping);

assert.equal(result.updatedRows, 1);
assert.equal(result.unmatchedRows, 1);
assert.equal(
  inj.prepare(`SELECT call_outcome FROM COE_MASTER WHERE email_id='call-master@example.com'`).get().call_outcome,
  'Wrong Number'
);
assert.equal(
  inj.prepare(`SELECT "Call Outcome" AS status FROM Contact_NA_DB WHERE "Email Address"='call-missing@example.com'`).get().status,
  'Number not in use'
);
assert.deepEqual(await membership('call-master@example.com'), ['Unusable_Only']);
assert.deepEqual(await membership('call-missing@example.com'), ['Unusable_Only']);

const missingCallLocation = await directory.lookupDirectoryLead(env, 'call-missing@example.com');
assert.equal(missingCallLocation.locations.CND.length, 1);

const noGridDb = new DatabaseSync(':memory:');
await assert.rejects(
  () => loadEligibilitySnapshot({ CHUCK_DATA_DB: wrap(noGridDb) }, ['x@example.com']),
  /cleaner_removal_grid is required/i
);

console.log('Unusable_Contacts runtime dependency removed PASS');
