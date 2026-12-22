import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { getDomain } from 'tldts';
import { nameKey, rootDomain } from '../src/features/coe/sheets/companyKeys.js';
import { PUBLIC_SUFFIX_VERSION } from '../src/features/coe/sheets/publicSuffixIcann.js';
import { MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-company-db-20261222.mjs';
import * as keys from '../scripts/one-off/prospect-company-keys-20261222.mjs';

const sqlFile = p => readFileSync(new URL('../migrations/' + p, import.meta.url), 'utf8')
  .split('\n').filter(l => !l.trim().startsWith('--')).join(' ').split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

test('name_key: lowercase, no punctuation, legal endings removed, spaces collapsed', () => {
  const cases = {
    'Gorman-Rupp Co., Inc.': 'gorman rupp', 'ACME Pvt. Ltd': 'acme', 'Acme Private Limited': 'acme private', 'Viking Pump, Inc.': 'viking pump',
    'Foo L.L.C.': 'foo', 'Bar GmbH & Co.': 'bar', 'The  Widget   Company': 'the widget', 'Widget Corporation': 'widget', 'Acme Corp': 'acme',
    'Company': 'company', 'Co': 'co', 'Inc.': 'inc', '  ': null, '': null, null: null, 'Müller GmbH': 'müller', "O'Brien Tools LLC": 'obrien tools',
    'Coca-Cola Company': 'coca cola', 'Tata Steel Ltd.': 'tata steel', 'A.B.C. Industries Inc': 'abc industries', 'Costco': 'costco', 'Inco Ltd': 'inco'
  };
  for (const [input, want] of Object.entries(cases)) assert.equal(nameKey(input === 'null' ? null : input), want, input);
});

test('root_domain matches the public suffix rules (checked against tldts, ICANN section)', () => {
  assert.match(PUBLIC_SUFFIX_VERSION, /^\d{4}-\d{2}-\d{2}/);
  const cases = ['shop.acme.com', 'acme.com', 'a.b.acme.co.uk', 'acme.co.uk', 'x.acme.com.au', 'acme.com.au', 'plant.acme.co.in', 'acme.de', 'x.y.ck', 'www.ck',
    'foo.github.io', 'sub.acme.gov.uk', 'acme.co.jp', 'a.acme.com.br', 'co.uk', 'com', 'localhost', 'xn--bcher-kva.de', 'shop.xn--bcher-kva.xn--p1ai', 'a.b.c.d.e.acme.org',
    'acme.k12.ca.us', 'city.kawasaki.jp', 'x.city.kawasaki.jp', 'x.kawasaki.jp'];
  for (const d of cases) assert.equal(rootDomain(d), getDomain(d, { allowPrivateDomains: false }), d);
  assert.equal(rootDomain('shop.acme.com'), 'acme.com');
  assert.equal(rootDomain('a.b.acme.co.uk'), 'acme.co.uk');
  assert.equal(rootDomain('x.acme.com.au'), 'acme.com.au');
  assert.equal(rootDomain('co.uk'), null);
  assert.equal(rootDomain('not a domain'), null);
});

test('migration matches the committed file; rollback removes only the two columns and their indexes', () => {
  assert.deepEqual([...Object.values(keys.KEY_COLUMN_STATEMENTS), ...keys.KEY_INDEX_STATEMENTS], sqlFile('coe-002-prospect-company-keys.sql'));
  const db = new DatabaseSync(':memory:');
  for (const s of [...MIGRATION_STATEMENTS, ...sqlFile('coe-002-prospect-company-keys.sql')]) db.exec(s);
  db.exec("INSERT INTO Prospect_Company_DB (domain, domain_hash, name_key, root_domain) VALUES ('a.com', 'h', 'a', 'a.com')");
  for (const s of sqlFile('coe-002-prospect-company-keys.rollback.sql')) db.exec(s);
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('Prospect_Company_DB') ORDER BY cid").all().map(r => r.name),
    ['company_id', 'domain', 'domain_hash', 'display_name', 'created_by_user_id', 'created_at_utc', 'source', 'commodity_dictionary_id']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM Prospect_Company_DB').get().n, 1, 'rows kept');
});

function cleaner(rows) {
  const db = new DatabaseSync(':memory:');
  for (const s of MIGRATION_STATEMENTS) db.exec(s);
  const add = db.prepare('INSERT INTO Prospect_Company_DB (company_id, domain, domain_hash, display_name, source) VALUES (?,?,?,?,?)');
  rows.forEach(([id, domain, name], i) => add.run(id, domain, 'h' + i, name, 'COMMODITY_DICTIONARY'));
  return {
    db,
    io: {
      queryCleaner: async sql => db.prepare(sql).all(),
      batchCleaner: async sqls => { db.exec('BEGIN'); try { for (const s of sqls) db.exec(s); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } }
    }
  };
}

test('backfill fills every row once, reports shared keys without merging, and a rerun changes nothing', async () => {
  const { db, io } = cleaner([[1, 'acme.com', ''], [2, 'shop.acme.com', ''], [5, 'acme.co.uk', 'Acme Ltd'], [7, 'widgets.co.uk', 'ACME Inc.'], [9, 'beta.com', '']]);
  const logs = [];
  const r = await keys.runProspectCompanyKeys({ ...io, log: (k, v) => logs.push(k) });
  assert.deepEqual(r.before, { columns: [], total: 5, named: 2, rootDomains: 0, nameKeys: 0 });
  assert.deepEqual(r.after, { columns: ['name_key', 'root_domain'], total: 5, named: 2, rootDomains: 5, nameKeys: 2 });
  assert.deepEqual(r.addedColumns, ['name_key', 'root_domain']);
  assert.deepEqual([r.sharedRootDomain.groups, r.sharedRootDomain.rows, r.sharedRootDomain.top.map(x => ({ ...x }))], [1, 2, [{ key: 'acme.com', n: 2 }]]);
  assert.deepEqual([r.sharedNameKey.groups, r.sharedNameKey.rows], [1, 2]);
  assert.deepEqual(db.prepare('SELECT company_id, domain, root_domain, name_key FROM Prospect_Company_DB ORDER BY company_id').all().map(x => ({ ...x })), [
    { company_id: 1, domain: 'acme.com', root_domain: 'acme.com', name_key: null },
    { company_id: 2, domain: 'shop.acme.com', root_domain: 'acme.com', name_key: null },
    { company_id: 5, domain: 'acme.co.uk', root_domain: 'acme.co.uk', name_key: 'acme' },
    { company_id: 7, domain: 'widgets.co.uk', root_domain: 'widgets.co.uk', name_key: 'acme' },
    { company_id: 9, domain: 'beta.com', root_domain: 'beta.com', name_key: null }
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM Prospect_Company_DB').get().n, 5, 'nothing merged or deleted');
  assert.deepEqual(logs, ['before', 'plan', 'after']);
  const again = await keys.runProspectCompanyKeys(io);
  assert.equal(again.filled, 0);
  assert.deepEqual(again.addedColumns, []);
});

test('backfill pages past 5,000 rows and keeps values already set', async () => {
  const { db, io } = cleaner(Array.from({ length: 12001 }, (_, i) => [i + 1, 'c' + (i + 1) + '.example.com', '']));
  for (const s of [...Object.values(keys.KEY_COLUMN_STATEMENTS), ...keys.KEY_INDEX_STATEMENTS]) db.exec(s);
  db.exec("UPDATE Prospect_Company_DB SET root_domain='kept.example' WHERE company_id=1");
  const r = await keys.runProspectCompanyKeys(io);
  assert.equal(r.filled, 12000);
  assert.equal(r.after.rootDomains, 12001);
  assert.equal(db.prepare('SELECT root_domain r FROM Prospect_Company_DB WHERE company_id=1').get().r, 'kept.example');
  assert.equal(db.prepare('SELECT root_domain r FROM Prospect_Company_DB WHERE company_id=12001').get().r, 'example.com');
});

test('key statements refuse unsafe values', () => {
  assert.throws(() => keys.keyStatements([{ companyId: 1, rootDomain: "a'; DROP TABLE x; --", nameKey: null }]), /Unsafe/);
  assert.throws(() => keys.keyStatements([{ companyId: 0, rootDomain: 'a.com', nameKey: null }]), /Unsafe/);
});
