import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-company-db-20261222.mjs';
import { KEY_COLUMN_STATEMENTS, KEY_INDEX_STATEMENTS } from '../scripts/one-off/prospect-company-keys-20261222.mjs';
import * as names from '../scripts/one-off/prospect-company-names-20261222.mjs';

function setup(companies, master) {
  const cleaner = new DatabaseSync(':memory:'), coe = new DatabaseSync(':memory:');
  for (const s of [...MIGRATION_STATEMENTS, ...Object.values(KEY_COLUMN_STATEMENTS), ...KEY_INDEX_STATEMENTS]) cleaner.exec(s);
  const add = cleaner.prepare('INSERT INTO Prospect_Company_DB (company_id, domain, domain_hash, display_name, name_key, source) VALUES (?,?,?,?,?,?)');
  for (const c of companies) add.run(...c, 'COMMODITY_DICTIONARY');
  coe.exec('CREATE TABLE COE_MASTER (id INTEGER PRIMARY KEY, domain_hash TEXT, company_name TEXT)');
  const m = coe.prepare('INSERT INTO COE_MASTER (domain_hash, company_name) VALUES (?,?)');
  for (const [h, n] of master) m.run(h, n);
  const writes = [];
  return {
    cleaner, coe, writes,
    io: {
      queryMaster: async sql => { if (!/^\s*SELECT/i.test(sql)) writes.push(sql); return coe.prepare(sql).all(); },
      queryCleaner: async sql => cleaner.prepare(sql).all(),
      batchCleaner: async sqls => { cleaner.exec('BEGIN'); try { for (const s of sqls) cleaner.exec(s); cleaner.exec('COMMIT'); } catch (e) { cleaner.exec('ROLLBACK'); throw e; } }
    }
  };
}
const H = i => String(i).padStart(32, '0');

test('most frequent non-empty COE_MASTER name fills only empty names; name_key follows; nothing overwritten', async () => {
  const { cleaner, coe, writes, io } = setup(
    [[1, 'acme.com', H(1), '', null], [2, 'beta.com', H(2), 'Beta Typed', 'beta typed'], [3, 'gamma.com', H(3), '', null], [4, 'nomaster.com', H(4), '', null], [5, 'acme.co.uk', H(5), '', null], [6, 'tie.com', H(6), '', null]],
    [[H(1), 'Acme Inc.'], [H(1), 'ACME Inc'], [H(1), 'Acme Inc.'], [H(1), '  '], [H(1), null], [H(2), 'Beta From Master'],
     [H(3), "O'Neil Tools,\nLLC"], [H(5), 'Acme Ltd'], [H(6), 'Zeta Co'], [H(6), 'Alpha Co']]);
  const logs = [];
  const r = await names.runProspectCompanyNames({ ...io, log: k => logs.push(k) });
  assert.deepEqual(r.before, { total: 6, named: 1, nameKeys: 1, sharedNameKeyGroups: 0, sharedNameKeyRows: 0 });
  const rows = cleaner.prepare('SELECT company_id, display_name, name_key FROM Prospect_Company_DB ORDER BY company_id').all().map(x => ({ ...x }));
  assert.deepEqual(rows, [
    { company_id: 1, display_name: 'Acme Inc.', name_key: 'acme' },
    { company_id: 2, display_name: 'Beta Typed', name_key: 'beta typed' },
    { company_id: 3, display_name: "O'Neil Tools, LLC", name_key: 'oneil tools' },
    { company_id: 4, display_name: '', name_key: null },
    { company_id: 5, display_name: 'Acme Ltd', name_key: 'acme' },
    { company_id: 6, display_name: 'Alpha Co', name_key: 'alpha' }
  ]);
  assert.deepEqual(r.after, { total: 6, named: 5, nameKeys: 5, sharedNameKeyGroups: 1, sharedNameKeyRows: 2 });
  assert.deepEqual(r.topSharedNameKeys, [{ key: 'acme', n: 2 }]);
  assert.equal(r.stillUnnamed, 1);
  assert.deepEqual(writes, []);
  assert.equal(coe.prepare('SELECT COUNT(*) n FROM COE_MASTER').get().n, 10, 'COE_MASTER only read');
  assert.equal(cleaner.prepare('SELECT COUNT(*) n FROM Prospect_Company_DB').get().n, 6, 'nothing merged');
  assert.deepEqual(logs, ['before', 'plan', 'after']);
  const again = await names.runProspectCompanyNames(io);
  assert.equal(again.filled, 0);
});

test('fills a missing name_key from a name that is already there, and pages past 5,000 rows', async () => {
  const companies = Array.from({ length: 12001 }, (_, i) => [i + 1, 'c' + i + '.com', H(i + 1), i === 0 ? 'Kept Name Corp' : '', null]);
  const { cleaner, io } = setup(companies, [[H(12001), 'Last Co']]);
  const r = await names.runProspectCompanyNames(io);
  assert.equal(r.filled, 2);
  assert.equal(cleaner.prepare('SELECT name_key k FROM Prospect_Company_DB WHERE company_id=1').get().k, 'kept name');
  assert.equal(cleaner.prepare('SELECT display_name n FROM Prospect_Company_DB WHERE company_id=12001').get().n, 'Last Co');
});

test('refuses writes to COE_MASTER, unsafe hashes and NUL text', async () => {
  const { io } = setup([[1, 'a.com', 'not-a-hash', '', null]], []);
  await assert.rejects(names.runProspectCompanyNames(io), /Unsafe domain hash/);
  assert.throws(() => names.textLiteral('a\u0000b'), /Unsafe/);
  assert.equal(names.textLiteral("O'Neil"), "'O''Neil'");
  assert.equal(names.pickName(new Map([['B', 2], ['A', 2], ['C', 1]])), 'A');
});
