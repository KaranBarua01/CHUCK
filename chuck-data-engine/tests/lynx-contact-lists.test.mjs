import test from 'node:test';
import assert from 'node:assert/strict';
import { serveLynxSheets } from '../src/features/coe/sheets/lynxSheets.js';
import { serveLynxContactLists } from '../src/features/coe/sheets/lynxContactLists.js';
import { CONTACT_MIGRATION_STATEMENTS } from '../scripts/one-off/prospect-contact-lists-20261223.mjs';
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
function env({ dictionary = [], ready = true } = {}) {
  const e = {
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true', SEAMLESS_API_KEY: 'k'.repeat(32),
    CHUCK_COE_CV_R2: r2(), COE_CLEANER_PIPELINE: { sent: [], async send(m) { this.sent.push(m); } },
    COE_CLEANER_DB: d1([...MIGRATION_STATEMENTS, ...Object.values(KEY_COLUMN_STATEMENTS), ...KEY_INDEX_STATEMENTS, ...(ready ? CONTACT_MIGRATION_STATEMENTS : [])]),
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
        if (sql.includes('FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN')) return { results: this.args.filter(x => x === 'ada@acme.example').map(email => ({ email, first_name: 'Ada', last_name: 'L', job_title: 'Buyer', company_name: 'Acme', company_domain_name: 'acme.example', contact_phone: '555 0100', contact_e164: '+15550100', company_phone: '', company_e164: '', linkedin_url: 'linkedin.com/in/ada', state: 'OH', country: 'US' })) };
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


const cl = async (e, path, as, b) => {
  const res = await serveLynxContactLists(new Request('https://x/v1/coe/lynx-contact-lists/' + path, { method: b ? 'POST' : 'GET', headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': who[as], ...(b ? { 'content-type': 'application/json' } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) }), e);
  return { status: res.status, body: await res.json() };
};
const H = ['First Name', 'Website', 'Email 1', 'Source'];
const creg = (e, id) => ({ ...e.COE_CLEANER_DB.db.prepare('SELECT * FROM Prospect_Contact_research WHERE list_id=?').get(id) });

test('contact lists answer "not ready" until the table exists', async () => {
  const e = env({ ready: false });
  const r = await cl(e, 'list', 'coe');
  assert.equal(r.status, 503); assert.equal(r.body.code, 'CONTACT_LISTS_NOT_READY');
});

test('create, link to company lists, save with version checks, register mirrors the list', async () => {
  const e = env();
  e.COE_CLEANER_DB.db.exec("INSERT INTO Prospect_Company_DB (domain, domain_hash, source) VALUES ('acme.com','h1','LYNX_SHEET'),('beta.com','h2','LYNX_SHEET')");
  const sheet = (await call(e, 'create', 'coe', { clientId: 2001, name: 'Pumps companies' })).body.sheet;
  const other = (await call(e, 'create', 'coe2', { clientId: 2002, name: 'Other client' })).body.sheet;
  assert.equal((await cl(e, 'create', 'coe', { clientId: 2001, sourceCompanyListIds: [other.sheetId] })).status, 400, 'a company list of another client');
  const made = await cl(e, 'create', 'coe', { clientId: 2001, campaignTitle: 'Industrial Pumps', sourceCompanyListIds: [sheet.sheetId], headers: H, rows: [['Ada', 'acme.com', 'a@acme.com', 'COE Master'], ['Ben', 'https://www.beta.com', 'b@beta.com', 'Seamless API']] });
  assert.equal(made.status, 200, made.body.error);
  const l = made.body.list;
  assert.match(l.name, /^Example_Client_\d{4}_[A-Z][a-z]+_\d_Industrial_Pumps$/);
  assert.deepEqual([l.listId, l.version, l.status, l.companyIds, l.companyCount, l.sourceCompanyListIds, l.canEdit, l.createdBy.slackMemberId], [1, 1, 'DRAFT', [1, 2], 2, [sheet.sheetId], true, undefined]);
  assert.ok(e.CHUCK_COE_CV_R2.store.has('cleaner/lynx-contact-lists/1.json'));
  let row = creg(e, 1);
  assert.deepEqual([row.client_id, row.prospected_by_user_id, row.status, row.contact_count, row.company_count, row.source_company_list_ids, row.company_ids, row.r2_key, row.version], [2001, 1004, 'draft', 2, 2, String(sheet.sheetId), '1,2', 'coe/cleaner/lynx-contact-lists/1.json', 1]);
  const dup = await cl(e, 'create', 'coe', { clientId: 2001, name: l.name });
  assert.equal(dup.body.list.name, l.name + ' (2)', 'name collisions never overwrite');
  const saved = await cl(e, 'save', 'coe', { listId: 1, expectedVersion: 1, patch: { rows: [['Ada', 'acme.com', 'a@acme.com', 'COE Master'], ['Ben', 'beta.com', 'b@beta.com', 'Seamless API'], ['Cy', 'gamma.com', 'c@g.com', 'COE Master']], excluded: [1] } });
  assert.equal(saved.status, 200, saved.body.error);
  assert.deepEqual([saved.body.list.version, saved.body.list.excluded, saved.body.list.companyIds, saved.body.list.companyCount], [2, [1], [1], 2]);
  row = creg(e, 1); assert.deepEqual([row.contact_count, row.company_count, row.version], [2, 2, 2]);
  assert.equal((await cl(e, 'save', 'coe', { listId: 1, expectedVersion: 1, patch: { name: 'x' } })).status, 409);
  for (const bad of [{ excluded: [9] }, { rows: 'x' }, { headers: [] }, { sourceCompanyListIds: [other.sheetId] }, { sourceCompanyListIds: ['a'] }])
    assert.equal((await cl(e, 'save', 'coe', { listId: 1, expectedVersion: 2, patch: bad })).status, 400, JSON.stringify(bad));
  const byCompanyList = await cl(e, 'list?companyListId=' + sheet.sheetId, 'coe');
  assert.deepEqual(byCompanyList.body.lists.map(x => x.listId), [1]);
  assert.deepEqual((await cl(e, 'list?clientId=2001', 'coe')).body.lists.map(x => x.listId).sort(), [1, 2]);
  assert.deepEqual((await cl(e, 'list?clientId=2002', 'coe')).body.lists, []);
  assert.equal((await cl(e, 'list', 'coe')).body.lists[0].prospectedBy, 'Coe One');
});

test('contact list visibility, edit rights and archive (never delete)', async () => {
  const e = env();
  const l = (await cl(e, 'create', 'atl', { clientId: 2001, name: 'ATL list', headers: H, rows: [['Ada', 'acme.com', 'a@acme.com', 'COE Master']] })).body.list;
  assert.equal((await cl(e, 'get?id=' + l.listId, 'coe2')).status, 404, 'another client\'s COE cannot see it');
  const seen = await cl(e, 'get?id=' + l.listId, 'coe');
  assert.equal(seen.body.list.canEdit, false);
  assert.equal((await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: 1, patch: { name: 'x' } })).status, 403);
  assert.equal((await cl(e, 'create', 'coe2', { clientId: 2001 })).status, 403);
  const arch = await cl(e, 'archive', 'atl', { listId: l.listId, expectedVersion: 1 });
  assert.equal(arch.body.list.archived, true); assert.equal(creg(e, l.listId).status, 'archived');
  assert.equal((await cl(e, 'list', 'coe')).body.lists.length, 0);
  assert.equal((await cl(e, 'list?archived=1', 'coe')).body.lists.length, 1);
  assert.equal((await cl(e, 'save', 'atl', { listId: l.listId, expectedVersion: 2, patch: { name: 'y' } })).status, 409, 'restore first');
  const back = await cl(e, 'restore', 'atl', { listId: l.listId, expectedVersion: 2 });
  assert.deepEqual([back.body.list.archived, creg(e, l.listId).status, back.body.list.history.map(h => h.action)], [false, 'draft', ['CREATED', 'ARCHIVED', 'RESTORED']]);
  assert.equal((await cl(e, 'list', 'other')).status, 403);
});

test('eligibility applies the Cleaner removal grid per email, for visible clients only, and writes nothing', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { hashRemovalEmail } = await import('../src/features/coe/data/removalGrid.js');
  const sqlite = new DatabaseSync(':memory:');
  const cols = Array.from({ length: 64 }, (_, i) => `"H${String(i).padStart(2, '0')}" TEXT`).join(',');
  sqlite.exec(`CREATE TABLE hash_config (config_key TEXT PRIMARY KEY, config_value TEXT NOT NULL);
    CREATE TABLE cleaner_removal_grid (category TEXT NOT NULL, shard INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0, ${cols}, PRIMARY KEY (category, shard));`);
  for (const [k, v] of Object.entries({ hash_algorithm: 'SHA-256-128', hash_version: '1', bucket_count: '64', bucket_rule: 'digest[0]&63', cell_capacity: '100', separator: ';', email_normalization: 'trim+lowercase' })) sqlite.prepare('INSERT INTO hash_config VALUES(?,?)').run(k, v);
  for (const c of ['Meeting', 'NDA', 'RFQ', 'Undelivered_Only', 'Unusable_Only', 'Unusable_And_Undelivered']) sqlite.prepare('INSERT INTO cleaner_removal_grid(category,shard,version) VALUES(?,0,1)').run(c);
  const add = async (category, email) => { const id = await hashRemovalEmail(email); const row = sqlite.prepare(`SELECT "${id.column}" AS v FROM cleaner_removal_grid WHERE category=? AND shard=0`).get(category); sqlite.prepare(`UPDATE cleaner_removal_grid SET "${id.column}"=? WHERE category=? AND shard=0`).run([row?.v, id.hash].filter(Boolean).join(';'), category); };
  await add('Meeting', 'qbo@example.com'); await add('Unusable_Only', 'wrong@example.com'); await add('Undelivered_Only', 'bounce@example.com'); await add('Unusable_And_Undelivered', 'both@example.com');
  const e = env(), mock = e.CHUCK_DATA_DB;
  const real = sql => ({ args: [], bind(...a) { this.args = a; return this; }, async all() { return { results: sqlite.prepare(sql).all(...this.args) }; }, async first() { return sqlite.prepare(sql).get(...this.args) || null; } });
  e.CHUCK_DATA_DB = { prepare: sql => /hash_config|cleaner_removal_grid/.test(sql) ? real(sql) : mock.prepare(sql), async batch(list) { return Promise.all(list.map(s => s.all())); } };
  const r = await cl(e, 'eligibility', 'coe', { clientId: 2001, emails: [' QBO@example.com', 'wrong@example.com', 'bounce@example.com', 'both@example.com', 'good@example.com', 'not-an-email', 'good@example.com'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.checked, r.body.qbo, r.body.wrongNumber.sort(), r.body.bounced.sort()], [5, ['qbo@example.com'], ['both@example.com', 'wrong@example.com'], ['both@example.com', 'bounce@example.com']]);
  assert.equal((await cl(e, 'eligibility', 'coe', { clientId: 2002, emails: ['a@example.com'] })).status, 403);
  assert.equal((await cl(e, 'eligibility', 'coe', { clientId: 2001, emails: 'x' })).status, 400);
  assert.equal((await cl(e, 'eligibility', 'coe', { clientId: 2001, emails: Array.from({ length: 10001 }, (_, i) => i + '@example.com') })).status, 413);
});

test('clean is recorded with its rows; only Submit posts and imports, once; stale output is refused', async () => {
  const e = env();
  e.SLACK_BOT_TOKEN = 'xoxb-test'; e.CHUCK_NUMERIC_ID_CLEANER_ENABLED = 'false';
  e.CHUCK_REQUEST_PIPELINE = { sent: [], async send(m) { this.sent.push(m); } };
  const posts = [], original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) === 'https://slack.com/api/chat.postMessage') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, ts: '1.1' }); }
    if (String(url).startsWith('https://slack.com/api/')) return Response.json({ ok: true });
    throw new Error('Unexpected fetch ' + url);
  };
  try {
    const jobId = 'lynx-00000000-0000-4000-8000-0000000000a1', other = 'lynx-00000000-0000-4000-8000-0000000000b2';
    const summary = { client: 'Example Client', campaign: 'Pumps', tag: 'Example_Client_2026_December_4_Pumps', callRows: 1, emailRows: 1, qboRemoved: 0, wrongNumbersRemoved: 0, undeliveredEmailsRemoved: 0, workbookFileName: 'Example_Client_2026_December_4.xlsx', csvFileName: 'Example_Client_2026_December_4_Pumps.csv' };
    // The COE import step is the Cleaner's own (covered by lynx-cleaner-source tests); here it counts as queued.
    const job = (id, clientId) => JSON.stringify({ jobId: id, status: 'READY', databaseQueued: true, createdAt: 't', summary, owner: { slackMemberId: 'U0COE', userId: 1004, name: 'Coe One' }, runSettings: { client: 'Example Client', clientId, requesterUserId: 1004, emailPercentage: '60', manufacturingProcess: 'Casting' } });
    await e.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/job.json`, job(jobId, 2001));
    await e.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/output.csv`, 'Date,Email ID\n1,a@acme.example\n');
    await e.CHUCK_COE_CV_R2.put(`cleaner/lynx/${other}/job.json`, job(other, 2002));
    const H = ['First Name', 'Website', 'Email 1', 'Source'], rows = [['Ada', 'acme.example', 'a@acme.example', 'COE Master']];
    let l = (await cl(e, 'create', 'coe', { clientId: 2001, headers: H, rows })).body.list;
    const bad = await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { cleanerJobId: other, headers: H, rows } });
    assert.equal(bad.status, 400, 'a clean for another client is refused');
    assert.equal((await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { cleanerJobId: jobId } })).status, 400, 'the cleaned rows must come with the run');
    assert.equal((await cl(e, 'submit', 'coe', { listId: l.listId, expectedVersion: l.version })).status, 409, 'nothing to submit before a clean');
    l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { cleanerJobId: jobId, headers: H, rows } })).body.list;
    assert.deepEqual([l.status, l.cleanedCurrent, l.cleaned.summary.workbookFileName], ['CLEANED', true, 'Example_Client_2026_December_4.xlsx']);
    assert.equal(posts.length, 0, 'cleaning and saving never post');
    l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { rows: [...rows, ['Ben', 'beta.example', 'b@beta.example', 'Seamless API']] } })).body.list;
    assert.deepEqual([l.status, l.cleanedCurrent], ['DRAFT', false]);
    const stale = await cl(e, 'submit', 'coe', { listId: l.listId, expectedVersion: l.version });
    assert.deepEqual([stale.status, stale.body.code, posts.length], [409, 'STALE_OUTPUT', 0]);
    l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { rows } })).body.list;
    assert.equal(l.cleanedCurrent, true, 'back to the exact cleaned rows');
    const [a, b] = await Promise.all([cl(e, 'submit', 'coe', { listId: l.listId, expectedVersion: l.version, deliveryId: 'D-1' }), cl(e, 'submit', 'coe', { listId: l.listId, expectedVersion: l.version, deliveryId: 'D-1' })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], 'a double click submits once');
    assert.equal(posts.length, 1, '#new_sheet is posted once');
    const ok = a.status === 200 ? a.body.list : b.body.list;
    assert.deepEqual([ok.status, ok.submission.state, ok.submission.deliveryId, ok.deliveryId], ['SUBMITTED', 'SUBMITTED', 'D-1', 'D-1']);
    const again = await cl(e, 'submit', 'coe', { listId: l.listId, expectedVersion: 1 });
    assert.deepEqual([again.status, again.body.list.version, posts.length], [200, ok.version, 1], 'repeating a submit changes nothing');
    const reg = e.COE_CLEANER_DB.db.prepare('SELECT status, delivery_id FROM Prospect_Contact_research WHERE list_id=?').get(l.listId);
    assert.deepEqual({ ...reg }, { status: 'submitted', delivery_id: 'D-1' });
    const saved = JSON.parse(await (await e.CHUCK_COE_CV_R2.get(`cleaner/lynx/${jobId}/job.json`)).text());
    assert.deepEqual([saved.notificationSent, saved.databaseQueued], [true, true]);
  } finally { globalThis.fetch = original; }
});

test('lookup-master answers only the emails sent, from COE_MASTER, for visible clients', async () => {
  const e = env();
  const r = await cl(e, 'lookup-master', 'coe', { clientId: 2001, emails: [' ADA@acme.example', 'nobody@x.example', 'bad'] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.checked, 2);
  assert.deepEqual(r.body.rows.map(x => [x.email, x.job_title, x.contact_e164, x.state]), [['ada@acme.example', 'Buyer', '+15550100', 'OH']]);
  assert.equal(r.body.rows[0].id, undefined, 'no master IDs are handed out');
  assert.equal((await cl(e, 'lookup-master', 'coe', { clientId: 2002, emails: ['ada@acme.example'] })).status, 403);
  assert.equal((await cl(e, 'lookup-master', 'coe', { clientId: 2001, emails: Array.from({ length: 10001 }, (_, i) => i + '@x.example') })).status, 413);
});

test('the lookup query uses the normalized email index', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE COE_MASTER (id INTEGER PRIMARY KEY, email_id TEXT, first_name TEXT, last_name TEXT, job_title TEXT, company_name TEXT, company_domain_name TEXT, contact_phone TEXT, contact_e164 TEXT, company_phone TEXT, company_e164 TEXT, linkedin_url TEXT, state TEXT, country TEXT); CREATE INDEX idx_coe_master_email_norm ON COE_MASTER(LOWER(TRIM(email_id)));");
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT LOWER(TRIM(email_id)) AS email FROM COE_MASTER WHERE LOWER(TRIM(email_id)) IN (?,?)").all('a@x', 'b@x').map(r => r.detail).join(' ');
  assert.match(plan, /idx_coe_master_email_norm/);
});

test('revisions: rows edits keep a copy at most every 10 minutes; restore brings rows back as a new version and keeps the current rows first', async () => {
  const e = env(), H = ['First Name', 'Website', 'Email 1', 'Source'];
  const v1 = [['Ada', 'acme.example', 'a@acme.example', 'COE Master']], v2 = [...v1, ['Ben', 'beta.example', 'b@beta.example', 'Seamless API']], v3 = [['Cy', 'c.example', 'c@c.example', 'COE Master']];
  let l = (await cl(e, 'create', 'coe', { clientId: 2001, headers: H, rows: v1 })).body.list;
  l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { rows: v2 } })).body.list;
  assert.deepEqual(l.revisions.map(r => [r.version, r.reason, r.contacts]), [[1, 'edits', 1]]);
  l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { rows: v3 } })).body.list;
  assert.equal(l.revisions.length, 1, 'no second copy within 10 minutes');
  l = (await cl(e, 'save', 'coe', { listId: l.listId, expectedVersion: l.version, patch: { name: 'Renamed' } })).body.list;
  assert.equal(l.revisions.length, 1, 'a rename keeps no copy');
  const rev = await cl(e, 'revision?id=' + l.listId + '&version=1', 'coe');
  assert.deepEqual([rev.status, rev.body.revision.rows], [200, v1]);
  assert.equal((await cl(e, 'revision?id=' + l.listId + '&version=2', 'coe')).status, 404, 'only kept versions');
  assert.equal((await cl(e, 'revision?id=' + l.listId + '&version=1', 'coe2')).status, 404, 'another client\'s COE cannot read it');
  assert.equal((await cl(e, 'restore-revision', 'coe', { listId: l.listId, expectedVersion: l.version - 1, revision: 1 })).status, 409);
  const before = l.version;
  l = (await cl(e, 'restore-revision', 'coe', { listId: l.listId, expectedVersion: l.version, revision: 1 })).body.list;
  assert.deepEqual([l.rows, l.version, l.name, l.history.at(-1).action], [v1, before + 1, 'Renamed', 'RESTORED_REVISION']);
  assert.deepEqual(l.revisions.map(r => [r.version, r.reason]), [[1, 'edits'], [before, 'before restoring version 1']]);
  assert.deepEqual(JSON.parse(await (await e.CHUCK_COE_CV_R2.get('cleaner/lynx-contact-lists/' + l.listId + '/revisions/' + before + '.json')).text()).rows, v3, 'the rows replaced by the restore are kept');
  assert.equal((await cl(e, 'restore-revision', 'atl', { listId: l.listId, expectedVersion: l.version, revision: 1 })).status, 200, 'COE ATL can restore');
});
