import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import * as fix from '../scripts/one-off/contact-list-company-ids-20261223.mjs';
import * as split from '../scripts/one-off/prospect-contact-lists-20261223.mjs';
import { MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-company-db-20261222.mjs';
import { normalizeDomain } from '../src/features/coe/contacts/lynxContacts.js';

test('the fix uses the live domain rule', () => {
  for (const v of ['https://www.Acme.com/x', 'sales@beta.co.uk', 'WWW.x.io.', '', 'nodot']) assert.equal(fix.fixNormalizeDomain(v), normalizeDomain(v), v);
});

function world() {
  const db = new DatabaseSync(':memory:');
  for (const s of [...MIGRATION_STATEMENTS, ...split.CONTACT_MIGRATION_STATEMENTS]) db.exec(s);
  for (const [id, d] of [[7, 'acme.com'], [8, 'beta.com'], [9, 'delta.com'], [10, 'nocontacts.com'], [11, 'excluded.com']]) db.prepare('INSERT INTO Prospect_Company_DB (company_id, domain, domain_hash) VALUES (?,?,?)').run(id, d, 'h' + id);
  const r2 = new Map(), writes = [];
  const HEAD = ['Source', 'First Name', 'Website', 'Email 1'];
  const add = (id, rows, excluded, companyIds, status = 'draft', version = 1) => {
    db.prepare("INSERT INTO Prospect_Contact_research (list_id, list_name, client_id, prospected_by_user_id, status, contact_count, company_count, source_company_list_ids, company_ids, r2_key, version, created_at_utc, updated_at_utc) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, 'L' + id, 2015, 1005, status, rows.length - excluded.length, 0, '41', companyIds.join(','), 'coe/' + 'cleaner/lynx-contact-lists/' + id + '.json', version, 't', 't');
    r2.set('cleaner/lynx-contact-lists/' + id + '.json', JSON.stringify({ listId: id, version, headers: HEAD, rows, excluded, companyIds, sourceCompanyListIds: [41], history: [] }));
  };
  add(1, [['COE Master', 'Ada', 'https://www.acme.com', 'a@acme.com'], ['Seamless API', 'Ben', 'beta.com', 'b@beta.com'], ['COE Master', 'Cy', 'excluded.com', 'c@excluded.com'], ['Seamless API', 'Un', 'unknown.org', 'u@unknown.org']], [2], [7, 8, 9, 10, 11]);
  add(2, [['COE Master', 'Di', 'delta.com', 'd@delta.com']], [], [9]);
  add(3, [['COE Master', 'Ed', 'acme.com', 'e@acme.com']], [], [7, 8, 10], 'archived');
  add(4, [['COE Master', 'Fa', 'acme.com', 'f@acme.com']], [], [7, 10], 'draft', 3);
  const file4 = JSON.parse(r2.get('cleaner/lynx-contact-lists/4.json')); file4.version = 4; r2.set('cleaner/lynx-contact-lists/4.json', JSON.stringify(file4));
  const io = {
    queryCleaner: async sql => db.prepare(sql).all(),
    batchCleaner: async sqls => { db.exec('BEGIN'); try { for (const s of sqls) db.exec(s); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
    getObject: async key => r2.get(key) ?? null,
    putObject: async (key, text) => { writes.push(key); r2.set(key, text); }
  };
  return { db, r2, writes, io };
}

test('company_ids become the companies of kept rows only; rows, version and sheets untouched; rerun is a no-op', async () => {
  const w = world(), before = new Map(w.r2);
  const r = await fix.runCompanyIdsFix({ ...w.io, now: '2026-12-23T13:00:00.000Z' });
  assert.deepEqual(r.results.map(x => [x.listId, x.skipped || x.after]), [[1, 2], [2, 'already correct'], [4, 'register and file versions differ']]);
  const l1 = JSON.parse(w.r2.get('cleaner/lynx-contact-lists/1.json')), old1 = JSON.parse(before.get('cleaner/lynx-contact-lists/1.json'));
  assert.deepEqual(l1.companyIds, [7, 8], 'excluded row and unknown website add nothing; companies without contacts dropped');
  assert.deepEqual([l1.rows, l1.excluded, l1.version, l1.sourceCompanyListIds], [old1.rows, old1.excluded, old1.version, old1.sourceCompanyListIds]);
  assert.equal(l1.history.at(-1).action, 'COMPANY_IDS_CORRECTED');
  assert.deepEqual(r.results[0].before, { file: 5, register: 5, companyCount: 0 });
  assert.equal(w.db.prepare('SELECT company_ids FROM Prospect_Contact_research WHERE list_id=1').get().company_ids, '7,8');
  assert.equal(w.db.prepare('SELECT company_ids FROM Prospect_Contact_research WHERE list_id=3').get().company_ids, '7,8,10', 'archived list not touched');
  assert.deepEqual(w.writes, ['cleaner/lynx-contact-lists/1.json'], 'only the corrected list file is written; never a sheet');
  const again = await fix.runCompanyIdsFix(w.io);
  assert.deepEqual(again.results.map(x => x.skipped), ['already correct', 'already correct', 'register and file versions differ']);
  assert.equal(w.writes.length, 1);
});
