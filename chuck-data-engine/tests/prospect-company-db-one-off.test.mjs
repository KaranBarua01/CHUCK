import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as oneOff from '../scripts/one-off/prospect-company-db-20261222.mjs';
import { normalizeDomain, domainHash } from '../src/features/coe/contacts/lynxContacts.js';

const sqlFile = p => readFileSync(new URL('../migrations/' + p, import.meta.url), 'utf8')
  .split('\n').filter(l => !l.trim().startsWith('--')).join(' ').split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
const squash = s => s.replace(/\s+/g, ' ').trim();

function databases(dictionary) {
  const intel = new DatabaseSync(':memory:'), cleaner = new DatabaseSync(':memory:');
  intel.exec('CREATE TABLE company_commodity_dictionary (id INTEGER PRIMARY KEY AUTOINCREMENT, website TEXT NOT NULL UNIQUE, commodity TEXT, domain_hash TEXT)');
  const add = intel.prepare('INSERT INTO company_commodity_dictionary (id, website) VALUES (?, ?)');
  for (const [id, website] of dictionary) add.run(id, website);
  const intelWrites = [];
  return {
    intel, cleaner, intelWrites,
    io: {
      queryIntel: async sql => { if (!/^\s*SELECT/i.test(sql)) intelWrites.push(sql); return intel.prepare(sql).all(); },
      queryCleaner: async sql => cleaner.prepare(sql).all(),
      batchCleaner: async sqls => { cleaner.exec('BEGIN'); try { for (const s of sqls) cleaner.exec(s); cleaner.exec('COMMIT'); } catch (e) { cleaner.exec('ROLLBACK'); throw e; } }
    }
  };
}

test('migration statements match the committed migration file, and rollback drops everything', () => {
  assert.deepEqual(oneOff.MIGRATION_STATEMENTS.map(squash), sqlFile('coe-001-prospect-company-tables.sql'));
  const db = new DatabaseSync(':memory:');
  for (const s of oneOff.MIGRATION_STATEMENTS) db.exec(s);
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('Prospect_Company_DB') ORDER BY cid").all().map(r => r.name), oneOff.EXPECTED_COLUMNS);
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('Prospect_Company_research') ORDER BY cid").all().map(r => r.name), oneOff.EXPECTED_REGISTER_COLUMNS);
  assert.throws(() => db.exec("INSERT INTO Prospect_Company_research (sheet_name, client_id, prospected_by_user_id, status) VALUES ('x', 1, 1, 'deleted')"), /CHECK/);
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='Prospect_Company_research' AND sql IS NOT NULL ORDER BY name").all().map(r => r.name),
    ['Prospect_Company_research_campaign', 'Prospect_Company_research_client', 'Prospect_Company_research_prospected_by', 'Prospect_Company_research_status']);
  for (const s of sqlFile('coe-001-prospect-company-tables.rollback.sql')) db.exec(s);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'Prospect_Company%'").get().n, 0);
});

test('the one-off uses exactly the live domain rule and hash', async () => {
  for (const v of ['https://www.Gorman-Rupp.com/about', 'WWW.viking-pump.com.', 'sales@marchpump.com', 'http://sub.example.co.uk:8080/x?y', 'no-dot', '', '  acme.com  ', 'xn--bcher-kva.example', 'bücher.de'])
    assert.equal(oneOff.normalizeDomain(v), normalizeDomain(v), v);
  assert.equal(await oneOff.domainHash('gorman-rupp.com'), await domainHash('gorman-rupp.com'));
});

test('seed: one company per normalized domain, own IDs, dictionary IDs linked, intel only read, rerun is a no-op', async () => {
  const dictionary = [[5, 'acme.com'], [7, 'www.acme.com'], [9, 'beta-tools.com'], [12, 'not a website'], [15, 'GAMMA.io/'], [40, 'delta.com']];
  const { cleaner, intel, intelWrites, io } = databases(dictionary);
  const logs = [];
  const r = await oneOff.runProspectCompanySeed({ ...io, log: (k, v) => logs.push([k, v]) });
  assert.equal(r.dictionaryRows, 6);
  assert.deepEqual(r.before, { exists: false, registerExists: false, sheets: 0, total: 0, fromDictionary: 0, fromSheets: 0, linked: 0 });
  assert.equal(r.after.registerExists, true);
  assert.equal(r.after.sheets, 0);
  assert.equal(r.inserted, 4);
  assert.deepEqual(r.duplicates, [{ domain: 'acme.com', keptDictionaryId: 5, droppedDictionaryId: 7 }]);
  assert.deepEqual(r.invalid.map(x => x.id), [12]);
  const rows = cleaner.prepare('SELECT company_id, domain, domain_hash, source, commodity_dictionary_id, created_by_user_id FROM Prospect_Company_DB ORDER BY company_id').all();
  assert.deepEqual(rows.map(x => [x.company_id, x.domain, x.commodity_dictionary_id, x.source]), [[1, 'acme.com', 5, 'COMMODITY_DICTIONARY'], [2, 'beta-tools.com', 9, 'COMMODITY_DICTIONARY'], [3, 'gamma.io', 15, 'COMMODITY_DICTIONARY'], [4, 'delta.com', 40, 'COMMODITY_DICTIONARY']]);
  assert.equal(rows[0].domain_hash, await domainHash('acme.com'));
  assert.equal(rows[0].created_by_user_id, null);
  assert.deepEqual(intelWrites, []);
  assert.equal(intel.prepare('SELECT COUNT(*) n FROM company_commodity_dictionary').get().n, 6, 'dictionary untouched');
  assert.deepEqual(logs.map(l => l[0]), ['before', 'plan', 'after']);

  const again = await oneOff.runProspectCompanySeed(io);
  assert.equal(again.inserted, 0);
  assert.equal(again.alreadyPresent, 4);
  assert.equal(again.after.total, 4);
});

test('pages through more than one read page and refuses a non-SELECT against chuck-intel-db', async () => {
  const dictionary = Array.from({ length: 12001 }, (_, i) => [i + 1, 'company' + (i + 1) + '.com']);
  const { cleaner, io } = databases(dictionary);
  const r = await oneOff.runProspectCompanySeed(io);
  assert.equal(r.inserted, 12001);
  assert.equal(cleaner.prepare('SELECT MAX(company_id) m FROM Prospect_Company_DB').get().m, 12001);
  await assert.rejects(oneOff.runProspectCompanySeed({ ...io, queryIntel: async () => [{ n: 1 }], queryCleaner: async sql => { if (sql.includes('pragma_table_info')) return [{ name: 'x' }]; return io.queryCleaner(sql); } }), /Unexpected Prospect_Company_DB columns/);
});

test('seed values are literal-safe', () => {
  assert.throws(() => oneOff.seedStatements([{ domain: "a'b.com", hash: '0'.repeat(32), dictionaryId: 1 }]), /Unsafe/);
});
