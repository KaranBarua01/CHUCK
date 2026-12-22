import test from 'node:test';
import assert from 'node:assert/strict';
import { serveLynxSheets, companyIdLine } from '../src/features/coe/sheets/lynxSheets.js';
import { serveLynxContacts } from '../src/features/coe/contacts/lynxContacts.js';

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
function env({ registry = false } = {}) {
  const companies = new Map(); let nextId = 123;
  const e = {
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true', SEAMLESS_API_KEY: 'k'.repeat(32),
    CHUCK_COE_CV_R2: r2(), COE_CLEANER_PIPELINE: { sent: [], async send(m) { this.sent.push(m); } },
    COE_CLEANER_DB: { prepare(sql) { return { args: [], bind(...a) { this.args = a; return this; },
      async first() {
        if (sql.includes('sqlite_master')) return registry ? { ok: 1 } : null;
        if (sql.includes('SELECT company_id FROM coe_companies')) return companies.has(this.args[0]) ? { company_id: companies.get(this.args[0]) } : null;
        return null;
      },
      async run() { if (sql.startsWith('INSERT OR IGNORE INTO coe_companies') && !companies.has(this.args[0])) companies.set(this.args[0], nextId++); return { meta: { changes: 1 } }; } }; } },
    CHUCK_DATA_DB: { prepare(sql) { return { args: [], bind(...a) { this.args = a; return this; },
      async first() {
        if (sql.includes('lynx_otp_sessions') && sql.includes("p.team='COE'")) return PEOPLE[this.args[0].slice(0, 1) === 'a' ? 'a' : this.args[0].slice(0, 1) === 'b' ? 'b' : this.args[0].slice(0, 1) === 'c' ? 'atl' : 'sdr'];
        return null;
      },
      async all() {
        if (sql.includes('WHERE s.slack_member_id=?')) return { results: this.args[0] === 'U0COE2' ? [{ client_id: 2002, account: 'Other Client', name: 'Other Client' }] : [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }] };
        if (sql.includes('FROM client_registry c WHERE c.operational_active=1')) return { results: [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }, { client_id: 2002, account: 'Other Client', name: 'Other Client' }] };
        if (sql.includes('FROM COE_MASTER')) return { results: [] };
        return { results: [] };
      } }; } }
  };
  return e;
}
const who = { coe: 'a'.repeat(64), coe2: 'b'.repeat(64), atl: 'c'.repeat(64), other: 'd'.repeat(64) };
const call = async (e, path, as, body) => {
  const res = await serveLynxSheets(new Request('https://x/v1/coe/lynx-sheets/' + path, { method: body ? 'POST' : 'GET', headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': who[as], ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), e);
  return { status: res.status, body: await res.json() };
};

test('create, autosave, list, resume and version conflicts', async () => {
  const e = env();
  const created = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet A', campaignId: '2001-04-12-2026', companies: [['Gorman-Rupp', 'https://www.Gorman-Rupp.com/about'], ['No Site', '']] });
  assert.equal(created.status, 200, created.body.error);
  const s = created.body.sheet;
  assert.equal(s.status, 'DRAFT'); assert.equal(s.version, 1); assert.deepEqual(s.companyDomains, ['gorman-rupp.com', null]);
  assert.equal(s.companyIds, null, 'no IDs until coe_companies exists');
  const saved = await call(e, 'save', 'coe', { sheetId: s.sheetId, clientId: 2001, expectedVersion: 1, patch: { companies: [['Gorman-Rupp', 'gorman-rupp.com'], ['Viking Pump', 'viking-pump.com']] } });
  assert.equal(saved.body.sheet.version, 2);
  const stale = await call(e, 'save', 'coe', { sheetId: s.sheetId, clientId: 2001, expectedVersion: 1, patch: { name: 'x' } });
  assert.equal(stale.status, 409);
  const listed = await call(e, 'list', 'coe');
  assert.deepEqual(listed.body.sheets.map(x => [x.name, x.clientName, x.campaignId, x.rows, x.status]), [['Sheet A', 'Example Client', '2001-04-12-2026', 2, 'DRAFT']]);
  const contacts = await call(e, 'save', 'coe', { sheetId: s.sheetId, clientId: 2001, expectedVersion: 2, patch: { contacts: { headers: ['First Name', 'Email 1'], rows: [['Ada', 'ada@gorman-rupp.com']], outcomes: [{ company: 'Gorman-Rupp', domain: 'gorman-rupp.com', note: '1 from Seamless' }], creditsUsed: 7 } } });
  assert.equal(contacts.body.sheet.status, 'CONTACTS_FOUND');
  const resumed = await call(e, 'get?id=' + s.sheetId + '&clientId=2001', 'coe');
  assert.equal(resumed.body.sheet.contacts.rows.length, 1);
  assert.equal(resumed.body.sheet.canEdit, true);
  assert.equal(resumed.body.sheet.createdBy.slackMemberId, undefined, 'no Slack IDs to the browser');
});

test('visibility and edit rights: client COE team sees; creator, COE ATL and Super Admin edit; archive not delete', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet B' });
  const id = body.sheet.sheetId;
  assert.equal((await call(e, 'get?id=' + id + '&clientId=2001', 'coe2')).status, 404, 'another client\'s COE cannot see it');
  assert.equal((await call(e, 'list', 'coe2')).body.sheets.length, 0);
  assert.equal((await call(e, 'create', 'coe2', { clientId: 2001 })).status, 403);
  const atlView = await call(e, 'get?id=' + id + '&clientId=2001', 'atl');
  assert.equal(atlView.body.sheet.canEdit, true);
  const archived = await call(e, 'archive', 'atl', { sheetId: id, clientId: 2001, expectedVersion: 1 });
  assert.equal(archived.body.sheet.archived, true);
  assert.equal((await call(e, 'list', 'coe')).body.sheets.length, 0);
  assert.equal((await call(e, 'list?archived=1', 'coe')).body.sheets.length, 1);
  assert.equal((await call(e, 'save', 'coe', { sheetId: id, clientId: 2001, expectedVersion: 2, patch: { name: 'x' } })).status, 409, 'restore before editing');
  assert.equal(e.CHUCK_COE_CV_R2.store.size, 1, 'nothing deleted');
  assert.equal((await call(e, 'list', 'other')).status, 403);
});

test('a plain COE who did not create the sheet can read but not edit', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'atl', { clientId: 2001, name: 'ATL sheet' });
  const view = await call(e, 'get?id=' + body.sheet.sheetId + '&clientId=2001', 'coe');
  assert.equal(view.body.sheet.canEdit, false);
  assert.equal((await call(e, 'save', 'coe', { sheetId: body.sheet.sheetId, clientId: 2001, expectedVersion: 1, patch: { name: 'x' } })).status, 403);
});

test('company IDs once coe_companies exists: one short ID per domain, "Sheet A | 123,124"', async () => {
  const e = env({ registry: true });
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet A', companies: [['Gorman-Rupp', 'https://www.gorman-rupp.com/'], ['Viking', 'viking-pump.com'], ['Again', 'GORMAN-RUPP.com'], ['No site', '']] });
  assert.deepEqual(body.sheet.companyIds, [123, 124]);
  assert.deepEqual(body.sheet.rowCompanyIds, [123, 124, 123, null]);
  assert.equal(companyIdLine(body.sheet), 'Sheet A | 123,124');
  assert.deepEqual((await call(e, 'list', 'coe')).body.sheets[0].companyIds, [123, 124]);
});

test('Seamless is never paid twice for the same sheet', async () => {
  const e = env();
  const { body } = await call(e, 'create', 'coe', { clientId: 2001, name: 'Sheet C', companies: [['Gorman-Rupp', 'gorman-rupp.com']] });
  const start = async () => (await serveLynxContacts(new Request('https://x/v1/coe/lynx-contacts/start', { method: 'POST', headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': who.coe, 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 2001, sheetId: body.sheet.sheetId, companies: [{ company: 'Gorman-Rupp', website: 'https://gorman-rupp.com' }, { company: 'Viking', website: 'viking-pump.com' }] }) }), e)).json();
  const first = await start();
  assert.equal(first.ok, true, first.error);
  assert.equal(first.job.companies, 2);
  const second = await start();
  assert.equal(second.ok, true);
  assert.equal(second.job, null, 'both domains already searched from this sheet');
  assert.deepEqual(second.alreadySearched.sort(), ['gorman-rupp.com', 'viking-pump.com']);
  assert.equal(e.COE_CLEANER_PIPELINE.sent.length, 1);
  const sheet = (await call(e, 'get?id=' + body.sheet.sheetId + '&clientId=2001', 'coe')).body.sheet;
  assert.deepEqual(Object.keys(sheet.seamless.searchedDomains).sort(), ['gorman-rupp.com', 'viking-pump.com']);
});
