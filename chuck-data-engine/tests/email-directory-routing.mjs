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
    },
    _sql: sql
  };
}

function directorySchema() {
  const h = Array.from({ length: 64 }, (_, i) => `"H${String(i).padStart(2, '0')}" TEXT`).join(',');
  return `
    CREATE TABLE email_directory_grid(
      page INTEGER NOT NULL,
      overflow INTEGER NOT NULL DEFAULT 0,
      ${h},
      hash_version INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(page,overflow)
    );
  `;
}

function removalSchema() {
  const h = Array.from({ length: 64 }, (_, i) => `"H${String(i).padStart(2, '0')}" TEXT`).join(',');
  return `
    CREATE TABLE cleaner_removal_grid(
      category TEXT NOT NULL,
      shard INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,
      ${h},
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(category,shard)
    );
  `;
}

const directory = await import('../src/data/emailDirectory.js');
const removal = await import('../src/data/removalGrid.js');

{
  const sql = new DatabaseSync(':memory:');
  sql.exec(directorySchema());
  const db = wrap(sql);
  const env = { CHUCK_DATA_DB: db };

  const route = await directory.routeDirectoryEmail('  Person@Example.com ');
  assert.equal(route.email, 'person@example.com');
  assert.equal(route.hashKey.length, 32);
  assert.match(route.column, /^H\d{2}$/);

  sql.prepare(`INSERT INTO email_directory_grid(page,overflow,"${route.column}") VALUES(?,?,?)`)
    .run(route.page, 0, `${route.hashKey}|CM|101;${route.hashKey}|QND|11,12`);

  const found = await directory.lookupDirectoryLead(env, 'person@example.com');
  assert.deepEqual(found.locations.CM, [101]);
  assert.deepEqual(found.locations.QND, [11, 12]);

  const added = await directory.addDirectoryLocationIds(env, 'person@example.com', 'END', [77]);
  assert.equal(added.changed, true);
  const withEnd = await directory.lookupDirectoryLead(env, 'person@example.com');
  assert.deepEqual(withEnd.locations.END, [77]);

  await directory.promoteDirectoryToMaster(env, 'person@example.com', 202);
  const promoted = await directory.lookupDirectoryLead(env, 'person@example.com');
  assert.deepEqual(promoted.locations, { CM: [202], CND: [], END: [], QND: [] });
}

{
  const sql = new DatabaseSync(':memory:');
  sql.exec(directorySchema());
  const db = wrap(sql);
  const env = { CHUCK_DATA_DB: db };

  const result = await directory.promoteDirectoryToMasterBulk(env, [
    { email: 'bulk-a@example.com', masterId: 301 },
    { email: 'bulk-b@example.com', masterId: 302 },
    { email: 'bulk-c@example.com', masterId: 303 }
  ]);

  assert.equal(result.contacts, 3);
  assert.ok(result.pages >= 1);
  assert.ok(result.writes >= 1);

  for (const [email, masterId] of [
    ['bulk-a@example.com', 301],
    ['bulk-b@example.com', 302],
    ['bulk-c@example.com', 303]
  ]) {
    const found = await directory.lookupDirectoryLead(env, email);
    assert.deepEqual(found.locations, { CM: [masterId], CND: [], END: [], QND: [] });
  }
}

{
  const sql = new DatabaseSync(':memory:');
  sql.exec(directorySchema());
  const db = wrap(sql);
  const env = { CHUCK_DATA_DB: db };

  const target = await directory.routeDirectoryEmail('overflow@example.com');
  const entries = [];
  for (let i = 1; i <= 128; i++) {
    const hash = i.toString(16).padStart(32, '0');
    if (hash === target.hashKey) continue;
    entries.push(`${hash}|CM|${1000 + i}`);
  }
  while (entries.length < 128) {
    const i = entries.length + 1000;
    entries.push(`${i.toString(16).padStart(32, '0')}|CM|${9000 + i}`);
  }
  sql.prepare(`INSERT INTO email_directory_grid(page,overflow,"${target.column}") VALUES(?,?,?)`)
    .run(target.page, 0, entries.join(';'));

  await directory.addDirectoryLocationIds(env, 'overflow@example.com', 'END', [501]);
  const overflowCount = sql.prepare('SELECT COUNT(*) AS n FROM email_directory_grid WHERE page=?').get(target.page).n;
  assert.equal(overflowCount, 2);
  const found = await directory.lookupDirectoryLead(env, 'overflow@example.com');
  assert.deepEqual(found.locations.END, [501]);
}

{
  const sql = new DatabaseSync(':memory:');
  sql.exec(removalSchema());
  for (const category of ['Meeting','NDA','RFQ','Unusable_Only','Undelivered_Only','Unusable_Undelivered']) {
    sql.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,?,?)').run(category, 0, 1);
  }
  const db = wrap(sql);
  const env = { CHUCK_DATA_DB: db };
  const route = await removal.hashRemovalEmail('state@example.com');

  sql.prepare(`UPDATE cleaner_removal_grid SET "${route.column}"=? WHERE category='Unusable_Only' AND shard=0`)
    .run(route.hashKey);

  const hardBounce = await removal.setUndeliveredRemovalState(env, 'state@example.com', { undelivered: true });
  assert.equal(hardBounce.target, 'Unusable_Undelivered');

  const delivered = await removal.setUndeliveredRemovalState(env, 'state@example.com', { undelivered: false });
  assert.equal(delivered.target, 'Unusable_Only');
}

console.log('email directory routing PASS');
