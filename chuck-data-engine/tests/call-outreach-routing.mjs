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

const h = Array.from({ length: 64 }, (_, i) => `"H${String(i).padStart(2, '0')}" TEXT`).join(',');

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
    "Contact Name" TEXT,"Email Address" TEXT,"Contact Phone" TEXT,
    "Extension" TEXT,"Email Delivery" TEXT,created_at TEXT
  );
  CREATE TABLE Contact_NA_DB(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    "Contact Name" TEXT,"Email Address" TEXT,"Contact Phone" TEXT,
    "Extension" TEXT,"Call Outcome" TEXT,created_at TEXT
  );
  CREATE TABLE email_directory_grid(
    page INTEGER NOT NULL,
    overflow INTEGER NOT NULL DEFAULT 0,
    ${h},
    hash_version INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(page,overflow)
  );
  CREATE TABLE cleaner_removal_grid(
    category TEXT NOT NULL,
    shard INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    ${h},
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(category,shard)
  );
`);

for (const category of [
  'Meeting','NDA','RFQ',
  'Unusable_Only','Undelivered_Only','Unusable_Undelivered'
]) {
  inj.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)')
    .run(category, 0, 1);
}

const cleaner = new DatabaseSync(':memory:');
cleaner.exec(`
  CREATE TABLE Unusable_Contacts(
    "Contact Name" TEXT,
    "Email Address" TEXT PRIMARY KEY,
    "Contact Phone" TEXT,
    "Extension" TEXT,
    "Email Delivery" TEXT,
    "Call Outcome" TEXT
  );
`);

const env = {
  CHUCK_DATA_DB: wrap(inj),
  COE_CLEANER_DB: wrap(cleaner)
};

const directory = await import('../src/data/emailDirectory.js');
const removal = await import('../src/data/removalGrid.js');
const policy = await import('../src/features/coe/outreach/callOutcomePolicy.js');
const store = await import('../src/data/db/cleaner/outreachStore.js');

for (const outcome of [
  'wrong_number',
  'Wrong Number',
  'Wroong Number',
  'invalid_number',
  'No longer in service',
  'No Longer in   Services',
  'Not in service',
  'Not in   servioce',
  'Number not in use',
  'Number not in   service',
  'No. no longer   in service',
  'Not a working   number',
  'Non Working   Number',
  'not in use',
  'number not in   u'
]) {
  assert.equal(policy.isUnusableCallOutcome(outcome), true, outcome);
}

for (const outcome of [
  'Do not call',
  'do_not_call',
  'wrong_contact',
  'Wrong Person',
  'No longer with the company',
  'Not Interested',
  'No Answer',
  'voicemail',
  'CALL FAILED',
  'failed',
  'disconnected',
  'Line Issue',
  'Spam Protection Can\'t Call',
  'Connected',
  'Interested'
]) {
  assert.equal(policy.isUnusableCallOutcome(outcome), false, outcome);
}

const masterInsert = inj.prepare(
  `INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome) VALUES(?,?,?)`
).run('master@example.com','Delivered','Connected');
await directory.upsertDirectoryLocation(env,'master@example.com','CM',[Number(masterInsert.lastInsertRowid)]);

const comboInsert = inj.prepare(
  `INSERT INTO COE_MASTER(email_id,email_delivery,call_outcome) VALUES(?,?,?)`
).run('combo@example.com','Hard Bounce','Connected');
await directory.upsertDirectoryLocation(env,'combo@example.com','CM',[Number(comboInsert.lastInsertRowid)]);
await removal.setUndeliveredRemovalState(env,'combo@example.com',{undelivered:true});

const mapping = {
  contactName: 0,
  firstName: -1,
  lastName: -1,
  email: 1,
  phone: 2,
  extension: 3,
  status: 4
};

let result = await store.applyCallOutreachBatch(env,[
  ['Master','master@example.com','111','','Wrong Number'],
  ['Combo','combo@example.com','222','','Wrong Number'],
  ['DNC','dnc@example.com','333','','Do not call'],
  ['Missing','new@example.com','444','','Number not in use']
],mapping);

assert.equal(result.unusableRows,3);
assert.equal(result.usableRows,1);

assert.equal(
  inj.prepare(`SELECT call_outcome FROM COE_MASTER WHERE email_id='master@example.com'`).get().call_outcome,
  'Wrong Number'
);
assert.equal(
  inj.prepare(`SELECT call_outcome FROM COE_MASTER WHERE email_id='combo@example.com'`).get().call_outcome,
  'Wrong Number'
);

const newNa = inj.prepare(
  `SELECT id,"Call Outcome" AS outcome FROM Contact_NA_DB WHERE "Email Address"='new@example.com'`
).get();
assert.ok(newNa?.id);
assert.equal(newNa.outcome,'Number not in use');

const dncNa = inj.prepare(
  `SELECT id,"Call Outcome" AS outcome FROM Contact_NA_DB WHERE "Email Address"='dnc@example.com'`
).get();
assert.ok(dncNa?.id);
assert.equal(dncNa.outcome,'Do not call');

const newLocation = await directory.lookupDirectoryLead(env,'new@example.com');
assert.deepEqual(newLocation.locations.CND,[Number(newNa.id)]);

const dncLocation = await directory.lookupDirectoryLead(env,'dnc@example.com');
assert.deepEqual(dncLocation.locations.CND,[Number(dncNa.id)]);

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

assert.deepEqual(await membership('master@example.com'),['Unusable_Only']);
assert.deepEqual(await membership('combo@example.com'),['Unusable_Undelivered']);
assert.deepEqual(await membership('new@example.com'),['Unusable_Only']);
assert.deepEqual(await membership('dnc@example.com'),[]);

result = await store.applyCallOutreachBatch(env,[
  ['Master','master@example.com','111','','Connected'],
  ['Combo','combo@example.com','222','','Interested'],
  ['Missing','new@example.com','444','','No Answer']
],mapping);

assert.equal(result.unusableRows,0);
assert.equal(result.usableRows,3);
assert.deepEqual(await membership('master@example.com'),[]);
assert.deepEqual(await membership('combo@example.com'),['Undelivered_Only']);
assert.deepEqual(await membership('new@example.com'),[]);

assert.equal(
  cleaner.prepare(`SELECT COUNT(*) AS n FROM Unusable_Contacts WHERE "Email Address" IN ('master@example.com','new@example.com')`).get().n,
  0
);

assert.equal(
  inj.prepare(`SELECT "Call Outcome" AS outcome FROM Contact_NA_DB WHERE "Email Address"='new@example.com'`).get().outcome,
  'No Answer'
);

console.log('call outreach directory/removal flow PASS');
