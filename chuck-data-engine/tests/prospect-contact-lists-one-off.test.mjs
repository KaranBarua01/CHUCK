import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import * as split from '../scripts/one-off/prospect-contact-lists-20261223.mjs';
import { MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-company-db-20261222.mjs';
import { normalizeDomain } from '../src/features/coe/contacts/lynxContacts.js';

const sqlFile = p => readFileSync(new URL('../migrations/' + p, import.meta.url), 'utf8').split('\n').filter(l => !l.trim().startsWith('--')).join(' ').split(';').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

test('migration matches the committed file; rollback removes only the new table', () => {
  assert.deepEqual(split.CONTACT_MIGRATION_STATEMENTS.map(s => s.replace(/\s+/g, ' ').trim()), sqlFile('coe-003-prospect-contact-research.sql'));
  const db = new DatabaseSync(':memory:');
  for (const s of [...MIGRATION_STATEMENTS, ...split.CONTACT_MIGRATION_STATEMENTS]) db.exec(s);
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('Prospect_Contact_research') ORDER BY cid").all().map(r => r.name), split.CONTACT_LIST_COLUMNS);
  assert.throws(() => db.exec("INSERT INTO Prospect_Contact_research (list_name, client_id, prospected_by_user_id, status) VALUES ('x', 1, 1, 'approved')"), /CHECK/);
  for (const s of sqlFile('coe-003-prospect-contact-research.rollback.sql')) db.exec(s);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name LIKE 'Prospect_Contact%'").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 'Prospect_Company_research'").get().n, 1, 'company sheets untouched');
});

test('the split uses the live domain rule', () => {
  for (const v of ['https://www.Acme.com/x', 'sales@beta.co.uk', 'WWW.x.io.', '', 'nodot']) assert.equal(split.splitNormalizeDomain(v), normalizeDomain(v), v);
});

function world() {
  const db = new DatabaseSync(':memory:');
  for (const s of MIGRATION_STATEMENTS) db.exec(s);
  for (const [id, d] of [[7, 'acme.com'], [8, 'beta.com'], [9, 'delta.com'], [10, 'nocontacts.com']]) db.prepare('INSERT INTO Prospect_Company_DB (company_id, domain, domain_hash) VALUES (?,?,?)').run(id, d, 'h' + id);
  const r2 = new Map(), reads = [], writes = [];
  const HEAD = ['First Name', 'Website', 'Email 1', 'Source'];
  const add = (id, status, contacts) => {
    db.prepare("INSERT INTO Prospect_Company_research (sheet_id, sheet_name, client_id, campaign_id, company_ids, company_count, prospected_by_user_id, status) VALUES (?,?,?,?,?,?,?,?)").run(id, 'Sheet ' + id, 2015, '2015-04-12-2026', '7,8', 2, 1005, status);
    r2.set(`cleaner/lynx-sheets/${id}.json`, JSON.stringify({ sheetId: id, name: 'Sheet ' + id, clientName: 'Equimin', campaignId: '2015-04-12-2026', companyIds: [7, 8, 10], createdBy: { slackMemberId: 'U0AVDCE4CNB', userId: 1005, name: 'Karan' }, contacts }));
  };
  add(41, 'contacts_found', { headers: HEAD, rows: [['Ada', 'acme.com', 'a@acme.com', 'COE Master'], ['Ben', 'https://www.beta.com', 'b@beta.com', 'Seamless API'], ['Cy', 'acme.com', 'c@acme.com', 'COE Master']], excluded: [2], creditsUsed: 7 });
  add(42, 'draft', null);
  add(43, 'cleaned', { headers: HEAD, rows: [['Di', 'delta.com', 'd@delta.com', 'COE Master']], excluded: [] });
  add(44, 'archived', { headers: HEAD, rows: [['Ed', 'e.com', 'e@e.com', 'COE Master']] });
  const io = {
    queryCleaner: async sql => db.prepare(sql).all(),
    batchCleaner: async sqls => { db.exec('BEGIN'); try { for (const s of sqls) db.exec(s); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
    getObject: async key => { reads.push(key); return r2.get(key) ?? null; },
    putObject: async (key, text) => { writes.push(key); r2.set(key, text); }
  };
  return { db, r2, reads, writes, io };
}

test('each non-archived sheet with contacts becomes one linked contact list; originals are only read; rerun is a no-op', async () => {
  const w = world(), before = new Map(w.r2);
  const logs = [];
  const r = await split.runContactListSplit({ ...w.io, now: '2026-12-23T12:00:00.000Z', log: k => logs.push(k) });
  assert.deepEqual(r.before, { tableExists: false, companySheets: 4, sheetsWithContacts: 2, contactLists: null });
  assert.deepEqual(r.after, { tableExists: true, companySheets: 4, sheetsWithContacts: 2, contactLists: 2 });
  assert.deepEqual(r.results.map(x => [x.sheetId, x.skipped || x.listId]), [[41, 1], [42, 'no contacts'], [43, 2]]);
  assert.ok(!w.writes.some(k => k.startsWith('cleaner/lynx-sheets/')), 'sheet files never written');
  for (const [k, v] of before) assert.equal(w.r2.get(k), v, k + ' unchanged');
  const row = { ...w.db.prepare('SELECT * FROM Prospect_Contact_research WHERE list_id=1').get() };
  assert.deepEqual([row.list_name, row.client_id, row.campaign_id, row.prospected_by_user_id, row.status, row.contact_count, row.company_count, row.source_company_list_ids, row.company_ids, row.r2_key], ['Sheet 41 · contacts', 2015, '2015-04-12-2026', 1005, 'draft', 2, 2, '41', '7,8', 'coe/cleaner/lynx-contact-lists/1.json'], 'company ids only for websites with a kept contact, not every company on the sheet');
  const list = JSON.parse(w.r2.get('cleaner/lynx-contact-lists/1.json'));
  assert.deepEqual(list.companyIds, [7, 8]);
  assert.equal(list.companyDomains, undefined);
  assert.equal(w.db.prepare('SELECT company_ids FROM Prospect_Contact_research WHERE list_id=2').get().company_ids, '9');
  assert.deepEqual([list.rows.length, list.excluded, list.sourceCompanyListIds, list.createdBy.slackMemberId, list.splitFromSheetId, list.creditsUsed], [3, [2], [41], 'U0AVDCE4CNB', 41, 7], 'creator keeps edit rights');
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM Prospect_Company_research').get().n, 4);
  assert.deepEqual(logs, ['before', 'after']);
  const again = await split.runContactListSplit(w.io);
  assert.deepEqual(again.results.map(x => x.skipped), ['already split', 'no contacts', 'already split']);
  assert.equal(again.after.contactLists, 2);
});

test('a failed list write removes its register row', async () => {
  const w = world();
  await assert.rejects(split.runContactListSplit({ ...w.io, putObject: async () => { throw new Error('R2 down'); } }), /R2 down/);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM Prospect_Contact_research').get().n, 0);
});
