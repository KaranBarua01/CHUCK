import test from 'node:test';
import assert from 'node:assert/strict';
import { serveLynxContacts, handleLynxContactsQueueMessage, normalizeDomain, domainHash, RAW_HEADERS } from '../src/features/coe/contacts/lynxContacts.js';
import { createSeamlessClient, SEAMLESS_KEY_MISSING } from '../src/features/coe/contacts/seamlessClient.js';

const TOKEN = 't'.repeat(40);
function r2() {
  const store = new Map();
  return { store, async put(k, v) { store.set(k, typeof v === 'string' ? v : new TextDecoder().decode(v)); }, async get(k) { return store.has(k) ? { text: async () => store.get(k) } : null; } };
}
function env({ key = '' } = {}) {
  const queue = { sent: [], async send(m, o) { this.sent.push({ m, o }); } };
  return {
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, SEAMLESS_API_KEY: key, CHUCK_COE_CV_R2: r2(), COE_CLEANER_PIPELINE: queue,
    CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true',
    CHUCK_DATA_DB: { prepare(sql) { return { args: [], bind(...a) { this.args = a; return this; },
      async first() { return sql.includes('lynx_otp_sessions') ? { slack_member_id: 'U0COE', user_id: 1004, name: 'Test COE', role: 'COE' } : null; },
      async all() {
        if (sql.includes('v_canonical_coe_scope_current')) return { results: [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }] };
        if (sql.includes('FROM COE_MASTER')) return { results: this.args[0] === await domainHash('harborpump.example') ? [{ first_name: 'Known', last_name: 'Person', linkedin_url: '', email_id: 'already@harborpump.example' }] : [] };
        return { results: [] };
      } }; } }
  };
}
const req = (path, init = {}) => new Request('https://chuck-data-engine.internal/v1/coe/lynx-contacts/' + path, { ...init, headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': 'a'.repeat(64), 'content-type': 'application/json', ...(init.headers || {}) } });
const body = { clientId: 2001, companies: [{ company: 'Harbor Pump', website: 'https://www.HarborPump.example/about' }, { company: 'Ridge Valve', website: 'ridgevalve.example' }, { company: 'No site', website: '' }], jobTitles: ['Procurement Manager'], seniorities: ['Manager', 'Bogus'], departments: ['Operations'], perCompany: 2 };

test('domain normalization and hash follow the Domain Engine v1 contract', async () => {
  assert.equal(normalizeDomain('https://www.Acme.com/path?q=1'), 'acme.com');
  assert.equal(normalizeDomain('buyer@WWW.acme.com'), 'acme.com');
  assert.equal(normalizeDomain('shop.acme.co.uk.'), 'shop.acme.co.uk');
  assert.equal(normalizeDomain('not a domain'), '');
  assert.equal(await domainHash('10xgenomics.com'), '1b3e2241583887b169df346969141bd1');
});

test('without the key nothing is queued, stored or spent', async () => {
  const e = env();
  const avail = await (await serveLynxContacts(req('availability'), e)).json();
  assert.equal(avail.seamless, false);
  const res = await serveLynxContacts(req('start', { method: 'POST', body: JSON.stringify(body) }), e);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, SEAMLESS_KEY_MISSING);
  assert.equal(e.COE_CLEANER_PIPELINE.sent.length, 0);
  assert.equal(e.CHUCK_COE_CV_R2.store.size, 0);
  assert.throws(() => createSeamlessClient(e), /not connected/);
});

test('rejects missing token, non-COE sessions and clients the COE is not assigned to', async () => {
  const e = env({ key: 'k'.repeat(32) });
  assert.equal((await serveLynxContacts(new Request('https://x/v1/coe/lynx-contacts/availability'), e)).status, 404);
  const other = await serveLynxContacts(req('start', { method: 'POST', body: JSON.stringify({ ...body, clientId: 9999 }) }), e);
  assert.equal(other.status, 403);
});

test('full run: skips known contacts, researches Full Contact, keeps Do-Not-Call, counts credits', async () => {
  const e = env({ key: 'k'.repeat(32) });
  const calls = [];
  let balance = 3625;
  const fetchImpl = async (url, init) => {
    const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
    calls.push({ path: u.pathname.replace('/api/client/v1', ''), method: init.method, body: b, token: init.headers.Token });
    const headers = () => ({ 'X-PublicAPI-Credits': String(balance), 'Content-Type': 'application/json' });
    if (u.pathname.endsWith('/search/contacts')) {
      balance -= 1;
      const d = b.companyDomain[0];
      const data = d === 'harborpump.example'
        ? [{ searchResultId: 's-known', firstName: 'Known', lastName: 'Person' }, { searchResultId: 's-ada', firstName: 'Ada', lastName: 'L' }, { searchResultId: 's-bob', firstName: 'Bob', lastName: 'M' }, { searchResultId: 's-cy', firstName: 'Cy', lastName: 'N' }]
        : [];
      return new Response(JSON.stringify({ data, supplementalData: { isMore: false } }), { headers: headers() });
    }
    if (u.pathname.endsWith('/contacts/research')) {
      balance -= 12;
      return new Response(JSON.stringify({ data: b.searchResultIds.map(id => ({ requestId: 'r-' + id, searchResultId: id })) }), { status: 202, headers: headers() });
    }
    if (u.pathname.endsWith('/contacts/research/poll')) {
      const ids = u.searchParams.get('requestIds').split(',');
      return new Response(JSON.stringify({ data: ids.map(id => id === 'r-s-bob' ? { requestId: id, status: 'not found' } : { requestId: id, status: 'done', contact: { firstName: 'Ada', lastName: 'L', jobTitle: 'Procurement Manager', companyName: 'Harbor Pump Co', email1: 'ada@harborpump.example', email1EmailAI: 'valid', email1TotalAI: '97', contactPhone1: '+1 312 555 0101', contactPhone1DataType: 'mobile', contactPhone1IsDNC: true, contactLocation: { city: 'Chicago', state: 'Illinois', country: 'United States' }, lIProfileUrl: 'https://linkedin.example/in/ada' } }) }), { headers: headers() });
    }
    throw new Error('unexpected ' + url);
  };
  const start = await (await serveLynxContacts(req('start', { method: 'POST', body: JSON.stringify(body) }), e)).json();
  assert.equal(start.ok, true, start.error);
  assert.equal(start.job.companies, 2, 'company without a website is not sent');
  for (let i = 0; i < 10 && e.COE_CLEANER_PIPELINE.sent.length; i++) {
    const { m } = e.COE_CLEANER_PIPELINE.sent.shift();
    await handleLynxContactsQueueMessage(m, e, { fetchImpl, sleep: async () => {} });
  }
  const status = await (await serveLynxContacts(req('status?job=' + start.job.jobId), e)).json();
  assert.equal(status.job.status, 'READY', status.job.error);
  const searches = calls.filter(c => c.path === '/search/contacts');
  assert.equal(searches.length, 2);
  assert.deepEqual(searches[0].body.companyDomain, ['harborpump.example']);
  assert.deepEqual(searches[0].body.jobTitle, ['Procurement Manager']);
  assert.deepEqual(searches[0].body.seniority, ['Manager'], 'unknown seniority values are dropped');
  assert.deepEqual(searches[0].body.department, ['Operations']);
  const research = calls.find(c => c.path === '/contacts/research');
  assert.deepEqual(research.body, { searchResultIds: ['s-ada', 's-bob'] }, 'known contact skipped before paying; perCompany cap; no researchTypes or skipDeduplicationCheck');
  assert.ok(calls.every(c => c.token === 'k'.repeat(32)));
  assert.equal(status.job.found, 1);
  assert.equal(status.job.notFound, 1);
  assert.equal(status.job.skippedKnown, 1);
  const row = Object.fromEntries(RAW_HEADERS.map((h, i) => [h, status.job.rows[0][i]]));
  assert.equal(row['Email 1'], 'ada@harborpump.example');
  assert.equal(row['Contact Phone 1 Do Not Call'], 'Yes');
  assert.equal(row.Website, 'harborpump.example');
  assert.equal(row.Source, 'Seamless API');
  assert.equal(status.job.creditsUsed, 13, 'balance before (first header) minus balance after');
});

test('client waits out a 429 and retries', async () => {
  let n = 0;
  const waits = [];
  const client = createSeamlessClient({ SEAMLESS_API_KEY: 'k'.repeat(32) }, {
    now: () => 1000000, sleep: async ms => { waits.push(ms); },
    fetchImpl: async () => ++n === 1
      ? new Response('{}', { status: 429, headers: { 'X-RateLimit-Reset': String(1000000 / 1000 + 3) } })
      : new Response(JSON.stringify({ data: [{ searchResultId: 'x' }] }), { headers: { 'X-PublicAPI-Credits': '10' } })
  });
  const found = await client.searchContactsByDomain('acme.com');
  assert.equal(found.length, 1);
  assert.ok(waits.includes(3000));
});

import * as XLSX from 'xlsx';
import { seamlessContactToRaw } from '../src/features/coe/contacts/lynxContacts.js';
import { cleanUploadedFiles } from '../src/features/coe/cleaner/workbook.js';
import { loadCleanerTimezoneMapping } from '../src/features/coe/cleaner/timezoneMapping.js';

test('a RAW sheet built from Seamless API contacts is read by the existing Cleaner', async () => {
  const tz = await loadCleanerTimezoneMapping({ CLEANER_TIMEZONE_MAPPING_ENABLED: 'false' });
  const row = seamlessContactToRaw({ firstName: 'Ada', lastName: 'Lovelace', jobTitle: 'Procurement Manager', companyName: 'Harbor Pump Co', email1: 'ada@harborpump.example', email1EmailAI: 'valid', email1TotalAI: '97', contactPhone1: '+1 312 555 0101', contactPhone1DataType: 'mobile', contactLocation: { city: 'Chicago', state: 'Illinois', country: 'United States' } }, { company: 'Harbor Pump', domain: 'harborpump.example' });
  const book = (aoa, name) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name); return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })); };
  const result = cleanUploadedFiles({
    rawFileData: book([RAW_HEADERS, row], 'RAW_DATA'), rawFileName: 'company-list-contacts.xlsx',
    mappingFileData: book([['Domain', 'Industry', 'Product', 'Campaign'], ['harborpump.example', 'Pumps', 'Pump assemblies', 'Water Equipment']], 'MAPPING'), mappingFileName: 'map.xlsx',
    timezoneRows: tz.rows || [], runSettings: { client: 'Test Manufacturing', emailPercentage: '60', manufacturingProcess: 'Machining & fabrication' }, now: new Date('2026-12-22T10:00:00Z')
  });
  const h = name => result.callHeaders.indexOf(name);
  assert.equal(result.callRows.length, 1);
  assert.equal(result.callRows[0][h('Email ID')], 'ada@harborpump.example');
  assert.equal(result.callRows[0][h('Job Title')], 'Procurement Manager');
  assert.equal(result.callRows[0][h('Company Domain Name')], 'harborpump.example');
  assert.match(String(result.callRows[0][h('Contact Phone')]), /312/);
  assert.equal(result.emailRows.length, 1, 'score 97 passes the email threshold');
});

test('confirm first: search stops at CONFIRM with real candidates; only the confirmed contacts are researched, at the exact confirmed maximum', async () => {
  const e = env({ key: 'k'.repeat(32) }), calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url), b = init.body ? JSON.parse(init.body) : null;
    calls.push({ path: u.pathname.replace('/api/client/v1', ''), body: b });
    const headers = { 'X-PublicAPI-Credits': '500', 'Content-Type': 'application/json' };
    if (u.pathname.endsWith('/search/contacts')) {
      const data = b.companyDomain[0] === 'harborpump.example' ? Array.from({ length: 30 }, (_, i) => ({ searchResultId: 's-' + i, firstName: 'P' + i, lastName: 'L', jobTitle: 'Buyer ' + i })) : [];
      return new Response(JSON.stringify({ data }), { headers });
    }
    if (u.pathname.endsWith('/contacts/research')) return new Response(JSON.stringify({ data: b.searchResultIds.map(id => ({ requestId: 'r-' + id, searchResultId: id })) }), { status: 202, headers });
    if (u.pathname.endsWith('/contacts/research/poll')) return new Response(JSON.stringify({ data: u.searchParams.get('requestIds').split(',').map(id => ({ requestId: id, status: 'done', contact: { firstName: 'X', lastName: id, email1: id + '@harborpump.example' } })) }), { headers });
    throw new Error('unexpected ' + url);
  };
  const drain = async () => { for (let i = 0; i < 10 && e.COE_CLEANER_PIPELINE.sent.length; i++) await handleLynxContactsQueueMessage(e.COE_CLEANER_PIPELINE.sent.shift().m, e, { fetchImpl, sleep: async () => {} }); };
  const post = async (path, b) => { const r = await serveLynxContacts(req(path, { method: 'POST', body: JSON.stringify(b) }), e); return { status: r.status, body: await r.json() }; };
  const start = await post('start', { ...body, confirmFirst: true, perCompany: null });
  assert.equal(start.status, 200, start.body.error);
  await drain();
  let st = (await (await serveLynxContacts(req('status?job=' + start.body.job.jobId), e)).json()).job;
  assert.equal(st.status, 'CONFIRM');
  assert.equal(calls.filter(c => c.path === '/search/contacts')[0].body.limit, 50, 'no cap: everyone one search returns');
  assert.ok(!calls.some(c => c.path === '/contacts/research'), 'nothing researched before the second confirm');
  assert.equal(st.confirm.candidates.length, 30);
  assert.deepEqual(st.confirm.candidates[0], { i: 0, company: 'Harbor Pump', domain: 'harborpump.example', name: 'P0 L', title: 'Buyer 0' });
  assert.equal(st.confirm.creditsPerContact, 6);
  assert.equal(e.COE_CLEANER_PIPELINE.sent.length, 0, 'waits without queue work');
  const id = start.body.job.jobId;
  assert.equal((await post('confirm', { jobId: id, candidates: [0, 2, 5], maxCredits: 12 })).body.code, 'CREDITS_CHANGED');
  assert.equal((await post('confirm', { jobId: id, candidates: [99], maxCredits: 6 })).status, 400);
  assert.equal((await post('confirm', { jobId: id, candidates: [], maxCredits: 0 })).status, 400);
  const ok = await post('confirm', { jobId: id, candidates: [0, 2, 5], maxCredits: 18 });
  assert.equal(ok.status, 200, ok.body.error);
  assert.equal((await post('confirm', { jobId: id, candidates: [0], maxCredits: 6 })).status, 409, 'a second confirm cannot buy more');
  await drain();
  st = (await (await serveLynxContacts(req('status?job=' + id), e)).json()).job;
  assert.equal(st.status, 'READY');
  assert.deepEqual(calls.find(c => c.path === '/contacts/research').body.searchResultIds, ['s-0', 's-2', 's-5']);
  assert.equal(st.found, 3);
});

test('confirm first: cancel researches nothing; one-step callers keep the old cap', async () => {
  const e = env({ key: 'k'.repeat(32) }), calls = [];
  const fetchImpl = async (url, init) => { const b = init.body ? JSON.parse(init.body) : null; calls.push({ url, body: b }); return new Response(JSON.stringify({ data: url.includes('/search/contacts') && b.companyDomain[0] === 'harborpump.example' ? [{ searchResultId: 's-1', firstName: 'A' }] : [] }), { headers: { 'Content-Type': 'application/json' } }); };
  const post = async (path, b) => { const r = await serveLynxContacts(req(path, { method: 'POST', body: JSON.stringify(b) }), e); return { status: r.status, body: await r.json() }; };
  const start = await post('start', { ...body, confirmFirst: true, perCompany: 3 });
  for (let i = 0; i < 5 && e.COE_CLEANER_PIPELINE.sent.length; i++) await handleLynxContactsQueueMessage(e.COE_CLEANER_PIPELINE.sent.shift().m, e, { fetchImpl, sleep: async () => {} });
  assert.equal(calls[0].body.limit, 6, 'a set number still limits');
  const c = await post('cancel', { jobId: start.body.job.jobId });
  assert.equal(c.body.job.status, 'CANCELLED');
  assert.ok(!calls.some(x => x.url.includes('/contacts/research')));
  assert.equal((await post('confirm', { jobId: start.body.job.jobId, candidates: [0], maxCredits: 6 })).status, 409);
  const old = await post('start', { ...body, perCompany: 40 });
  assert.equal(old.status, 200);
  calls.length = 0;
  await handleLynxContactsQueueMessage(e.COE_CLEANER_PIPELINE.sent.shift().m, e, { fetchImpl, sleep: async () => {} });
  assert.equal(calls[0].body.limit, 50, 'one-step callers keep the old 25 cap (limit = 25 x 2)');
  assert.equal(old.body.job.status, 'RUNNING');
});
