import test from 'node:test';
import assert from 'node:assert/strict';
import { serveLynxSheets, companyIdLine, attachSeamlessJob } from '../src/features/coe/sheets/lynxSheets.js';
import { serveLynxContacts } from '../src/features/coe/contacts/lynxContacts.js';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-company-db-20261222.mjs';
import { KEY_COLUMN_STATEMENTS, KEY_INDEX_STATEMENTS } from '../scripts/one-off/prospect-company-keys-20261222.mjs';

/** Minimal D1 over node:sqlite, so the registry SQL runs for real. */
function d1(setup = []) {
  const db = new DatabaseSync(':memory:');
  for (const s of setup) db.exec(s);
  const stmt = (sql, args = []) => ({
    sql, args, bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } })
  });
  return { db, prepare: sql => stmt(sql), batch: async list => { db.exec('BEGIN'); try { const out = list.map(x => db.prepare(x.sql).run(...x.args)); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } } };
}

const TOKEN = 't'.repeat(40);
function r2() {
  const store = new Map(); let n = 0;
  return {
    store,
    async put(key, value, o = {}) {
      const cur = store.get(key);
      if (o.onlyIf?.etagDoesNotMatch === '*' && cur) return null;
      if (o.onlyIf?.etagMatches && (!cur || cur.etag !== o.onlyIf.etagMatches)) return null;
      const etag = 'e' + (++n); store.set(key, { text: typeof value === 'string' ? value : new TextDecoder().decode(value), meta: o.customMetadata || {}, etag }); return { etag };
    },
    async get(key) { const x = store.get(key); return x ? { etag: x.etag, customMetadata: x.meta, text: async () => x.text } : null; },
    async list({ prefix }) { return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, x]) => ({ key, customMetadata: x.meta })), truncated: false }; }
  };
}
const PEOPLE = {
  a: { slack_member_id: 'U0COE', user_id: 1004, name: 'Coe One', role: 'COE' },
  b: { slack_member_id: 'U0COE2', user_id: 1006, name: 'Coe Two', role: 'COE' },
  atl: { slack_member_id: 'U0ATL', user_id: 1010, name: 'Coe ATL', role: 'COE_ATL' },
  sdr: null
};
function env({ dictionary = [] } = {}) {
  const e = {
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true', SEAMLESS_API_KEY: 'k'.repeat(32),
    CHUCK_COE_CV_R2: r2(), COE_CLEANER_PIPELINE: { sent: [], async send(m) { this.sent.push(m); } },
    COE_CLEANER_DB: d1([...MIGRATION_STATEMENTS, ...Object.values(KEY_COLUMN_STATEMENTS), ...KEY_INDEX_STATEMENTS]),
    CHUCK_INTEL_DB: d1(['CREATE TABLE company_commodity_dictionary (id INTEGER PRIMARY KEY AUTOINCREMENT, website TEXT NOT NULL UNIQUE, domain_hash TEXT)', ...dictionary]),
    CHUCK_DATA_DB: { prepare(sql) { return { args: [], bind(...a) { this.args = a; return this; },
      async first() {
        if (sql.includes('lynx_admin_full_grants')) return this.args[0] === 'e'.repeat(64) && this.args.includes('U0AVDCE4CNB') ? { slack_member_id: 'U0AVDCE4CNB', user_id: 1005, name: 'Karan' } : null;
        if (sql.includes('lynx_otp_sessions') && sql.includes("p.team='COE'")) return PEOPLE[this.args[0].slice(0, 1) === 'a' ? 'a' : this.args[0].slice(0, 1) === 'b' ? 'b' : this.args[0].slice(0, 1) === 'c' ? 'atl' : 'sdr'];
        return null;
      },
      async all() {
        if (sql.includes('WHERE s.slack_member_id=?')) return { results: this.args[0] === 'U0COE2' ? [{ client_id: 2002, account: 'Other Client', name: 'Other Client' }] : [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }] };
        if (sql.includes('FROM client_registry c WHERE c.operational_active=1')) return { results: [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }, { client_id: 2002, account: 'Other Client', name: 'Other Client' }] };
        if (sql.includes('FROM COE_MASTER')) return { results: [] };
        if (sql.includes('FROM user_registry WHERE user_id IN')) return { results: this.args.map(id => ({ user_id: id, display_name: { 1004: 'Coe One', 1006: 'Coe Two', 1010: 'Coe ATL' }[id] })) };
        return { results: [] };
      } }; } }
  };
  return e;
}
const who = { coe: 'a'.repeat(64), coe2: 'b'.repeat(64), atl: 'c'.repeat(64), other: 'd'.repeat(64), admin: 'e'.repeat(64) };
const call = async (e, path, as, body) => {
  const res = await serveLynxSheets(new Request('https://x/v1/coe/lynx-sheets/' + path, { method: body ? 'POST' : 'GET', headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': who[as], ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), e);
  return { status: res.status, body: await res.json() };
};

const reg = (e, id) => ({ ...e.COE_CLEANER_DB.db.prepare('SELECT * FROM Prospect_Company_research WHERE sheet_id=?').get(id) });

test('create, autosave, list, resume and version conflicts; register mirrors the sheet', async () => {
  const e = env();
  const created = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet A', campaignId: '2001-04-12-2026', companies: [['Gorman-Rupp', 'https://www.Gorman-Rupp.com/about'], ['No Site', '']] });
  assert.equal(created.status, 200, created.body.error);
  const s = created.body.sheet;
  assert.equal(s.sheetId, 1);
  assert.equal(s.status, 'DRAFT'); assert.equal(s.version, 1); assert.deepEqual(s.companyDomains, ['gorman-rupp.com', null]);
  assert.deepEqual(s.companyIds, [1]);
  assert.ok(e.CHUCK_COE_CV_R2.store.has('cleaner/lynx-sheets/1.json'), 'contents keyed by sheet_id');
  let row = reg(e, 1);
  assert.deepEqual([row.sheet_name, row.client_id, row.campaign_id, row.company_ids, row.company_count, row.prospected_by_user_id, row.status, row.cleaned_workbook_id], ['Sheet A', 2001, '2001-04-12-2026', '1', 1, 1004, 'draft', null]);

  const saved = await call(e, 'save', 'coe', { sheetId: 1, expectedVersion: 1, patch: { companies: [['Gorman-Rupp', 'gorman-rupp.com'], ['Viking Pump', 'viking-pump.com']] } });
  assert.equal(saved.body.sheet.version, 2);
  assert.equal(reg(e, 1).company_ids, '1,2');
  const stale = await call(e, 'save', 'coe', { sheetId: 1, expectedVersion: 1, patch: { name: 'x' } });
  assert.equal(stale.status, 409);
  const listed = await call(e, 'list', 'coe');
  assert.deepEqual(listed.body.sheets.map(x => [x.sheetId, x.name, x.clientName, x.campaignId, x.companyIds, x.companyCount, x.status, x.prospectedBy]), [[1, 'Sheet A', 'Example Client', '2001-04-12-2026', [1, 2], 2, 'draft', 'Coe One']]);
  const contacts = await call(e, 'save', 'coe', { sheetId: 1, expectedVersion: 2, patch: { contacts: { headers: ['First Name', 'Email 1'], rows: [['Ada', 'ada@gorman-rupp.com']], outcomes: [{ company: 'Gorman-Rupp', domain: 'gorman-rupp.com', note: '1 from Seamless' }], creditsUsed: 7 } } });
  assert.equal(contacts.body.sheet.status, 'CONTACTS_FOUND');
  assert.equal(reg(e, 1).status, 'contacts_found');
  const resumed = await call(e, 'get?id=1', 'coe');
  assert.equal(resumed.body.sheet.contacts.rows.length, 1);
  assert.equal(resumed.body.sheet.canEdit, true);
  assert.equal(resumed.body.sheet.createdBy.slackMemberId, undefined, 'no Slack IDs to the browser');
  assert.equal((await call(e, 'save', 'coe', { sheetId: 1, expectedVersion: 3, patch: { status: 'CLEANED' } })).body.sheet.status, 'CONTACTS_FOUND', 'status is never set directly');
});

test('a sheet is marked cleaned only by a saved Cleaner run for the same client; workbook ID comes from the import', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet E' });
  const jobId = 'lynx-' + crypto.randomUUID();
  const put = job => e.CHUCK_COE_CV_R2.put('cleaner/lynx/' + jobId + '/job.json', JSON.stringify(job));
  await put({ jobId, status: 'READY', runSettings: { clientId: 2001 } });
  assert.equal((await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { cleanerJobId: jobId } })).status, 400, 'not saved yet');
  await put({ jobId, status: 'SAVED', runSettings: { clientId: 2002 } });
  assert.equal((await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { cleanerJobId: jobId } })).status, 400, 'other client');
  await put({ jobId, status: 'SAVED', runSettings: { clientId: 2001 } });
  const ok = await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { cleanerJobId: jobId, cleanedWorkbookId: 999 } });
  assert.equal(ok.body.sheet.status, 'CLEANED');
  assert.equal(ok.body.sheet.cleanedWorkbookId, null, 'browser cannot set the workbook');
  assert.equal(reg(e, body.sheet.sheetId).status, 'cleaned');
  e.COE_CLEANER_DB.db.exec('CREATE TABLE coe_workbooks (workbook_id TEXT, stage TEXT, status TEXT, canonical_workbook_id INTEGER, total_rows INTEGER)');
  e.COE_CLEANER_DB.db.prepare("INSERT INTO coe_workbooks VALUES (?, 'IMPORT', 'COMPLETED', 4321, 10)").run(jobId);
  const got = await call(e, 'get?id=' + body.sheet.sheetId, 'coe');
  assert.equal(got.body.sheet.cleanedWorkbookId, 4321);
  assert.equal(reg(e, body.sheet.sheetId).cleaned_workbook_id, 4321);
});

test('visibility and edit rights: client COE team sees; creator, COE ATL and Super Admin edit; archive not delete', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet B' });
  const id = body.sheet.sheetId;
  assert.equal((await call(e, 'get?id=' + id, 'coe2')).status, 404, 'another client\'s COE cannot see it');
  assert.equal((await call(e, 'list', 'coe2')).body.sheets.length, 0);
  assert.equal((await call(e, 'create', 'coe2', { clientId: 2001 })).status, 403);
  const atlView = await call(e, 'get?id=' + id, 'atl');
  assert.equal(atlView.body.sheet.canEdit, true);
  const archived = await call(e, 'archive', 'atl', { sheetId: id, expectedVersion: 1 });
  assert.equal(archived.body.sheet.archived, true);
  assert.equal(reg(e, id).status, 'archived');
  assert.equal((await call(e, 'list', 'coe')).body.sheets.length, 0);
  assert.equal((await call(e, 'list?archived=1', 'coe')).body.sheets.length, 1);
  assert.equal((await call(e, 'save', 'coe', { sheetId: id, expectedVersion: 2, patch: { name: 'x' } })).status, 409, 'restore before editing');
  const restored = await call(e, 'restore', 'coe', { sheetId: id, expectedVersion: 2 });
  assert.equal(restored.body.sheet.archived, false);
  assert.equal(reg(e, id).status, 'draft');
  assert.deepEqual(restored.body.sheet.history.map(h => h.action), ['CREATED', 'ARCHIVED', 'RESTORED']);
  assert.equal(e.CHUCK_COE_CV_R2.store.size, 1, 'nothing deleted');
  assert.equal((await call(e, 'list', 'other')).status, 403);
});

test('a plain COE who did not create the sheet can read but not edit', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'atl', { clientId: 2001, name: 'ATL sheet' });
  const view = await call(e, 'get?id=' + body.sheet.sheetId, 'coe');
  assert.equal(view.body.sheet.canEdit, false);
  assert.equal((await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { name: 'x' } })).status, 403);
});

test('a failed content write leaves no register row', async () => {
  const e = env();
  e.CHUCK_COE_CV_R2.put = async () => { throw new Error('R2 down'); };
  assert.equal((await call(e, 'create', 'coe', { clientId: 2001, name: 'Lost' })).status, 500);
  assert.equal(e.COE_CLEANER_DB.db.prepare('SELECT COUNT(*) n FROM Prospect_Company_research').get().n, 0);
});

test('company IDs from Prospect_Company_DB: one short ID per domain, dictionary linked, "Sheet A | 1,2,3"', async () => {
  const e = env({ dictionary: ["INSERT INTO company_commodity_dictionary (id, website) VALUES (900, 'viking-pump.com')"] });
  e.COE_CLEANER_DB.db.exec("INSERT INTO Prospect_Company_DB (domain, domain_hash, source, commodity_dictionary_id) VALUES ('gorman-rupp.com', 'h1', 'COMMODITY_DICTIONARY', 77)");
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet A', companies: [['Gorman-Rupp', 'https://www.gorman-rupp.com/'], ['Viking Pump, Inc.', 'viking-pump.com'], ['Again', 'GORMAN-RUPP.com'], ['No site', ''], ['March', 'shop.marchpump.co.uk']] });
  assert.deepEqual(body.sheet.companyIds, [1, 2, 3]);
  assert.deepEqual(body.sheet.rowCompanyIds, [1, 2, 1, null, 3]);
  assert.equal(companyIdLine(body.sheet), 'Sheet A | 1,2,3');
  const rows = e.COE_CLEANER_DB.db.prepare('SELECT company_id, domain, source, commodity_dictionary_id, created_by_user_id, display_name, name_key, root_domain FROM Prospect_Company_DB ORDER BY company_id').all().map(r => ({ ...r }));
  assert.deepEqual(rows, [
    { company_id: 1, domain: 'gorman-rupp.com', source: 'COMMODITY_DICTIONARY', commodity_dictionary_id: 77, created_by_user_id: null, display_name: 'Gorman-Rupp', name_key: 'gorman rupp', root_domain: 'gorman-rupp.com' },
    { company_id: 2, domain: 'viking-pump.com', source: 'LYNX_SHEET', commodity_dictionary_id: 900, created_by_user_id: 1004, display_name: 'Viking Pump, Inc.', name_key: 'viking pump', root_domain: 'viking-pump.com' },
    { company_id: 3, domain: 'shop.marchpump.co.uk', source: 'LYNX_SHEET', commodity_dictionary_id: null, created_by_user_id: 1004, display_name: 'March', name_key: 'march', root_domain: 'marchpump.co.uk' }
  ]);
  assert.equal(reg(e, body.sheet.sheetId).company_ids, '1,2,3');
  // The Domain Engine later learns marchpump.com: the next save links it, the ID is unchanged.
  e.CHUCK_INTEL_DB.db.exec("INSERT INTO company_commodity_dictionary (id, website) VALUES (901, 'shop.marchpump.co.uk')");
  const saved = await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { companies: [['March Renamed Ltd', 'shop.marchpump.co.uk'], ['Delta', 'delta.com']] } });
  assert.deepEqual(saved.body.sheet.companyIds, [3, 4]);
  assert.deepEqual({ ...e.COE_CLEANER_DB.db.prepare("SELECT commodity_dictionary_id d, display_name n, name_key k FROM Prospect_Company_DB WHERE company_id=3").get() }, { d: 901, n: 'March', k: 'march' }, 'linked later; name and key are kept as first worked out');
  assert.equal(e.CHUCK_INTEL_DB.db.prepare('SELECT COUNT(*) n FROM company_commodity_dictionary').get().n, 2, 'dictionary only read');
});

const startContacts = (e, sheetId, companies, as = 'coe') => serveLynxContacts(new Request('https://x/v1/coe/lynx-contacts/start', { method: 'POST', headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': who[as], 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 2001, sheetId, companies }) }), e).then(r => r.json());

test('Seamless is never paid twice for the same sheet', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet C', companies: [['Gorman-Rupp', 'gorman-rupp.com']] });
  const companies = [{ company: 'Gorman-Rupp', website: 'https://gorman-rupp.com' }, { company: 'Viking', website: 'viking-pump.com' }];
  const first = await startContacts(e, body.sheet.sheetId, companies);
  assert.equal(first.ok, true, first.error);
  assert.equal(first.job.companies, 2);
  assert.equal(first.job.sheetId, body.sheet.sheetId);
  const second = await startContacts(e, body.sheet.sheetId, companies);
  assert.equal(second.ok, true);
  assert.equal(second.job, null, 'both domains already searched from this sheet');
  assert.deepEqual(second.alreadySearched.sort(), ['gorman-rupp.com', 'viking-pump.com']);
  assert.equal(e.COE_CLEANER_PIPELINE.sent.length, 1);
  const sheet = (await call(e, 'get?id=' + body.sheet.sheetId, 'coe')).body.sheet;
  assert.deepEqual(Object.keys(sheet.seamless.searchedDomains).sort(), ['gorman-rupp.com', 'viking-pump.com']);
  const other = await (await call(e, 'create', 'coe2', { clientId: 2002, name: 'Other' })).body.sheet;
  assert.equal((await startContacts(e, other.sheetId, companies)).ok, false, 'cannot spend against another client\'s sheet');
});

test('Seamless results are kept on the sheet when the job ends, even if nobody is watching', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet D' });
  const id = body.sheet.sheetId;
  const ok = await startContacts(e, id, [{ company: 'Gorman-Rupp', website: 'gorman-rupp.com' }]);
  const job = JSON.parse(await (await e.CHUCK_COE_CV_R2.get('cleaner/lynx-contacts/' + ok.job.jobId + '/job.json')).text());
  Object.assign(job, { status: 'READY', rows: [['Ada', 'Lovelace']], creditsBefore: 100, creditsAfter: 93, requestIds: ['r1'] });
  job.companies[0].contacts = 1;
  assert.equal(await attachSeamlessJob(e, job, ['First Name', 'Last Name']), true);
  assert.equal(await attachSeamlessJob(e, job, ['First Name', 'Last Name']), true, 'idempotent');
  let sheet = (await call(e, 'get?id=' + id, 'atl')).body.sheet;
  assert.deepEqual(sheet.seamless.results[ok.job.jobId].rows, [['Ada', 'Lovelace']]);
  assert.equal(sheet.seamless.results[ok.job.jobId].creditsUsed, 7);

  const bad = await startContacts(e, id, [{ company: 'Viking', website: 'viking-pump.com' }]);
  const failed = JSON.parse(await (await e.CHUCK_COE_CV_R2.get('cleaner/lynx-contacts/' + bad.job.jobId + '/job.json')).text());
  Object.assign(failed, { status: 'FAILED', error: 'Seamless search failed (HTTP 500)' });
  await attachSeamlessJob(e, failed, []);
  sheet = (await call(e, 'get?id=' + id, 'coe')).body.sheet;
  assert.deepEqual(Object.keys(sheet.seamless.searchedDomains), ['gorman-rupp.com'], 'nothing was researched, so viking-pump.com can be searched again');
});

test('a verified Super Admin sees and edits every COE client\'s sheets and is recorded as the creator', async () => {
  const e = env();
  const theirs = (await call(e, 'create', 'coe2', { clientId: 2002, name: 'Client 2002 sheet' })).body.sheet;
  const mine = await call(e, 'create', 'admin', { clientId: 2001, name: 'Admin sheet', companies: [['Gorman-Rupp', 'gorman-rupp.com']] });
  assert.equal(mine.status, 200, mine.body.error);
  assert.equal(reg(e, mine.body.sheet.sheetId).prospected_by_user_id, 1005);
  assert.equal(mine.body.sheet.history[0].by, 'Karan');
  assert.equal((await call(e, 'get?id=' + theirs.sheetId, 'admin')).body.sheet.canEdit, true);
  assert.deepEqual((await call(e, 'list', 'admin')).body.sheets.map(x => x.clientId).sort(), [2001, 2002]);
});

test('removing a company rewrites company_ids and company_count, writes a write-once audit event, and keeps the company in Prospect_Company_DB', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet A', companies: [['Acme', 'acme.com'], ['Beta', 'beta.com'], ['Gamma', 'gamma.com']] });
  const id = body.sheet.sheetId;
  assert.equal(reg(e, id).company_ids, '1,2,3');
  assert.equal((await call(e, 'save', 'coe2', { sheetId: id, expectedVersion: 1, patch: { companies: [['Acme', 'acme.com']] } })).status, 404, 'another client\'s COE cannot even see it');
  const view = await call(e, 'create', 'atl', { clientId: 2001, name: 'ATL' });
  assert.equal((await call(e, 'save', 'coe', { sheetId: view.body.sheet.sheetId, expectedVersion: 1, patch: { companies: [] } })).status, 403, 'plain COE cannot edit a sheet they did not create');
  const saved = await call(e, 'save', 'coe', { sheetId: id, expectedVersion: 1, patch: { companies: [['Acme', 'acme.com'], ['Gamma', 'gamma.com']] } });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual(saved.body.sheet.companyIds, [1, 3]);
  const row = reg(e, id);
  assert.equal(row.company_ids, '1,3'); assert.equal(row.company_count, 2);
  assert.equal(e.COE_CLEANER_DB.db.prepare("SELECT COUNT(*) n FROM Prospect_Company_DB WHERE company_id=2").get().n, 1, 'company kept');
  const audits = [...e.CHUCK_COE_CV_R2.store.entries()].filter(([k]) => k.startsWith('cleaner/lynx-sheets-audit/' + id + '/')).map(([, v]) => JSON.parse(v.text));
  assert.equal(audits.length, 1);
  assert.deepEqual([audits[0].action, audits[0].removed, audits[0].actor.userId, audits[0].companyIdsBefore, audits[0].companyIdsAfter, audits[0].fromVersion, audits[0].toVersion], ['COMPANY_REMOVED', [{ companyId: 2, domain: 'beta.com' }], 1004, '1,2,3', '1,3', 1, 2]);
  assert.deepEqual(saved.body.sheet.history.at(-1).removedCompanyIds, [2]);
  // A save that only adds or renames writes no removal event.
  await call(e, 'save', 'coe', { sheetId: id, expectedVersion: 2, patch: { companies: [['Acme', 'acme.com'], ['Gamma', 'gamma.com'], ['Delta', 'delta.com']] } });
  assert.equal([...e.CHUCK_COE_CV_R2.store.keys()].filter(k => k.startsWith('cleaner/lynx-sheets-audit/')).length, 1);
  // The same company twice on a sheet: removing one row keeps the ID.
  await call(e, 'save', 'atl', { sheetId: id, expectedVersion: 3, patch: { companies: [['Acme', 'acme.com'], ['Acme again', 'www.acme.com'], ['Gamma', 'gamma.com']] } });
  const again = await call(e, 'save', 'atl', { sheetId: id, expectedVersion: 4, patch: { companies: [['Acme', 'acme.com'], ['Gamma', 'gamma.com']] } });
  assert.deepEqual(again.body.sheet.companyIds, [1, 3]);
});

test('the combined sheet keeps its unticked rows; bad excluded lists are refused', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Combined' });
  const contacts = { headers: ['First Name', 'Email 1', 'Source'], rows: [['Ada', 'a@x.com', 'COE Master'], ['Ben', 'b@y.com', 'Seamless API'], ['Cy', 'c@z.com', 'COE Master']], outcomes: [], creditsUsed: 7 };
  const ok = await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 1, patch: { contacts: { ...contacts, excluded: [2, 0, 2] } } });
  assert.equal(ok.status, 200, ok.body.error);
  assert.deepEqual(ok.body.sheet.contacts.excluded, [0, 2]);
  const back = await call(e, 'get?id=' + body.sheet.sheetId, 'coe');
  assert.deepEqual(back.body.sheet.contacts.excluded, [0, 2]);
  for (const bad of [[3], [-1], [1.5], ['1'], 'x', [0, 1, 2, 0, 1]])
    assert.equal((await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 2, patch: { contacts: { ...contacts, excluded: bad } } })).status, 400, JSON.stringify(bad));
  const none = await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, expectedVersion: 2, patch: { contacts } });
  assert.deepEqual(none.body.sheet.contacts.excluded, []);
});
