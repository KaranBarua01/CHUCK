import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { serveLynxData } from '../src/features/coe/lynxData.js';
import { readCoeInputFile } from '../src/features/coe/data/inputFile.js';
import { queueCleanedWorkbookDatabaseImport } from '../src/data/db/cleaner/d1Pipeline.js';

const TOKEN = 't'.repeat(40);
function r2() {
  const store = new Map();
  return {
    store,
    async put(k, v, o = {}) { store.set(k, { bytes: typeof v === 'string' ? new TextEncoder().encode(v) : new Uint8Array(v), meta: o.customMetadata || {} }); },
    async head(k) { const x = store.get(k); return x ? { customMetadata: x.meta } : null; },
    async get(k) { const x = store.get(k); return x ? { customMetadata: x.meta, body: x.bytes, async arrayBuffer() { return x.bytes.slice().buffer; }, async text() { return new TextDecoder().decode(x.bytes); } } : null; }
  };
}
function env({ role = 'COE_ATL', activeBridge = null, existingJob = null } = {}) {
  const queue = { sent: [], async send(m) { this.sent.push(m); } };
  const d1 = (handler) => ({ prepare(sql) { return { args: [], bind(...a) { this.args = a; return this; }, async first() { return handler(sql, this.args, 'first'); }, async all() { return { results: handler(sql, this.args, 'all') || [] }; }, async run() { return { meta: { changes: 1 } }; } }; } });
  return {
    CHUCK_QBO_INSIGHTS_TOKEN: TOKEN, CHUCK_CANONICAL_COE_SCOPE_ENABLED: 'true', CHUCK_COE_CV_R2: r2(), COE_CLEANER_PIPELINE: queue,
    CHUCK_DATA_DB: d1((sql, args, kind) => {
      if (sql.includes('lynx_otp_sessions')) return kind === 'first' ? { slack_member_id: 'U0ATL', user_id: 1010, name: 'Test ATL', role } : [];
      if (sql.includes('v_canonical_coe_scope_current')) return [{ client_id: 2001, account: 'Example Client', name: 'Example Client' }];
      if (sql.includes('FROM hash_config')) return Object.entries({ hash_algorithm: 'SHA-256-128', hash_version: '1', bucket_count: '64', bucket_rule: 'digest[0]&63', cell_capacity: '100', separator: ';', email_normalization: 'trim+lowercase' }).map(([config_key, config_value]) => ({ config_key, config_value }));
      return kind === 'first' ? null : [];
    }),
    COE_CLEANER_DB: d1((sql, args, kind) => {
      if (sql.includes("command='BRIDGE_TO_COE_MASTER'")) return activeBridge ? { job_id: activeBridge } : null;
      if (sql.includes('FROM coe_data_jobs WHERE job_id=?')) return existingJob;
      if (sql.includes('FROM coe_workbooks WHERE workbook_id')) return { workbook_id: args[0], stage: 'PENDING', status: 'PENDING' };
      return kind === 'first' ? null : [];
    })
  };
}
const req = (path, init = {}) => new Request('https://chuck-data-engine.internal/v1/coe/lynx-data/' + path, { ...init, headers: { 'x-chuck-insights-token': TOKEN, 'x-lynx-session-hash': 'a'.repeat(64), ...(init.headers || {}) } });
const jsonReq = (path, value) => req(path, { method: 'POST', body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
async function upload(e, name = 'outreach.csv', content = 'Email Address,Email Delivery\nada@harborpump.example,Bounced\n') {
  const form = new FormData(); form.set('file', new File([content], name));
  const res = await (await serveLynxData(req('upload', { method: 'POST', body: form }), e)).json();
  assert.equal(res.ok, true, res.error);
  return res.fileRef;
}

test('roles: Bridge and Outreach need COE ATL or COE TL; plain COE may upload and reuse', async () => {
  const coe = env({ role: 'COE' });
  assert.deepEqual(await (await serveLynxData(req('access'), coe)).json(), { ok: true, role: 'COE', bridge: false, outreach: false, reuse: true });
  assert.equal((await serveLynxData(jsonReq('bridge/apply', { requestId: crypto.randomUUID() }), coe)).status, 403);
  assert.equal((await serveLynxData(jsonReq('outreach/preview', { fileRef: {}, type: 'email' }), coe)).status, 403);
  assert.equal((await serveLynxData(new Request('https://x/v1/coe/lynx-data/access'), coe)).status, 404, 'internal token required');
});

test('Bridge apply refuses while another Bridge job runs (Slack, LYNX or the nightly sweep)', async () => {
  const e = env({ activeBridge: '#COE_Bridge_Daily_2026-12-22' });
  const res = await serveLynxData(jsonReq('bridge/apply', { requestId: crypto.randomUUID() }), e);
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already running/);
  assert.equal(e.COE_CLEANER_PIPELINE.sent.length, 0);
});

test('uploads are owner-only and other people cannot use them', async () => {
  const e = env();
  const fileRef = await upload(e);
  assert.match(fileRef.r2Key, /^cleaner\/lynx-files\/[0-9a-f-]{36}\/outreach\.csv$/);
  const other = env();
  other.CHUCK_COE_CV_R2 = e.CHUCK_COE_CV_R2;
  other.CHUCK_DATA_DB.prepare = sql => ({ bind() { return this; }, async first() { return sql.includes('lynx_otp_sessions') ? { slack_member_id: 'U0OTHER', user_id: 1011, name: 'Other', role: 'COE_ATL' } : null; }, async all() { return { results: [] }; } });
  assert.equal((await serveLynxData(jsonReq('outreach/preview', { fileRef, type: 'email' }), other)).status, 404);
  assert.equal((await serveLynxData(jsonReq('outreach/preview', { fileRef: { r2Key: 'Client Verification Workbooks/x.xlsx' }, type: 'email' }), e)).status, 400);
});

test('Outreach apply dispatches the existing job with the LYNX file, once per upload', async () => {
  const e = env();
  const fileRef = await upload(e);
  const res = await (await serveLynxData(jsonReq('outreach/apply', { fileRef, type: 'email' }), e)).json();
  assert.equal(res.ok, true, res.error);
  const sent = e.COE_CLEANER_PIPELINE.sent[0];
  assert.equal(sent.type, 'AUTHORIZED_OUTREACH_UPDATE');
  assert.equal(sent.userId, 'U0ATL');
  assert.equal(sent.payload.fileRef.r2Key, fileRef.r2Key);
  assert.equal(sent.payload.type, 'email');
  assert.match(sent.metadata.jobId, /_outreach_lynx_[0-9a-f]{8}$/);
  const again = env({ existingJob: { job_id: sent.metadata.jobId, status: 'PROCESSING' } });
  again.CHUCK_COE_CV_R2 = e.CHUCK_COE_CV_R2;
  const second = await (await serveLynxData(jsonReq('outreach/apply', { fileRef, type: 'email' }), again)).json();
  assert.equal(second.already, true);
  assert.equal(again.COE_CLEANER_PIPELINE.sent.length, 0);
});

test('Reuse prepares outputs in R2 for the COE\'s own client and applies through the existing job', async () => {
  const e = env({ role: 'COE' });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Date', 'Company Name', 'Industry', 'First Name', 'Last Name', 'Email ID', 'Job Title', 'Contact Phone', 'Extension', 'Company Phone', 'LinkedIn URL', 'Company Domain Name', 'State', 'Country', 'Time zone ', 'Campaign', 'Week Number', 'Month', 'Year', 'Special Lead Set ', 'Client', 'Tags', 'Product', 'Manufacturing Process'],
    ['46000', 'Harbor Pump Co', 'Pumps', 'Ada', 'L', 'ada@harborpump.example', 'Buyer', '3125550101', '', '', '', 'harborpump.example', 'Illinois', 'United States', 'CST', 'Old', '1', 'December', '2026', '', 'Old Client', 'Old', 'Pumps', 'Casting']
  ]), 'CALL_DATA');
  const bytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  const form = new FormData(); form.set('file', new File([bytes], 'cleaned.xlsx'));
  const { fileRef } = await (await serveLynxData(req('upload', { method: 'POST', body: form }), e)).json();
  const denied = await serveLynxData(jsonReq('reuse/prepare', { fileRef, clientId: 9999, campaign: 'New' }), e);
  assert.equal(denied.status, 403);
  const prepared = await (await serveLynxData(jsonReq('reuse/prepare', { fileRef, clientId: 2001, campaign: 'Water Equipment' }), e)).json();
  assert.equal(prepared.ok, true, prepared.error);
  assert.equal(prepared.summary.client, 'Example Client');
  assert.ok(e.CHUCK_COE_CV_R2.store.has(prepared.files.csv.r2Key));
  const file = await serveLynxData(req('file?key=' + encodeURIComponent(prepared.files.xlsx.r2Key)), e);
  assert.equal(file.status, 200);
  const applied = await (await serveLynxData(jsonReq('reuse/apply', { fileRef, clientId: 2001, campaign: 'Water Equipment' }), e)).json();
  assert.equal(applied.ok, true, applied.error);
  const sent = e.COE_CLEANER_PIPELINE.sent.at(-1);
  assert.equal(sent.type, 'AUTHORIZED_COE_REUSE');
  assert.equal(sent.payload.csvFileRef.r2Key, prepared.files.csv.r2Key);
});

test('input files: Slack refs unchanged; LYNX refs read only from the lynx-files prefix', async () => {
  const e = env();
  await e.CHUCK_COE_CV_R2.put('cleaner/lynx-files/00000000-0000-4000-8000-000000000001/a.csv', 'x,y\n');
  const got = await readCoeInputFile(e, { r2Key: 'cleaner/lynx-files/00000000-0000-4000-8000-000000000001/a.csv', name: 'a.csv' });
  assert.equal(new TextDecoder().decode(got.fileData), 'x,y\n');
  await assert.rejects(readCoeInputFile(e, { r2Key: 'Client Verification Workbooks/secret.xlsx' }), /invalid/);
  await assert.rejects(readCoeInputFile({ SLACK_BOT_TOKEN: '' }, { id: 'F1' }), /SLACK_BOT_TOKEN/);
  await queueCleanedWorkbookDatabaseImport({ context: { env: e, userId: 'U0ATL' }, fileRef: { id: 'r2', name: 'x.csv', r2Key: 'cleaner/lynx-files/00000000-0000-4000-8000-000000000001/a.csv' }, totalRows: 1 });
  assert.equal(e.COE_CLEANER_PIPELINE.sent.at(-1).workbookFile.r2Key, 'cleaner/lynx-files/00000000-0000-4000-8000-000000000001/a.csv');
  await queueCleanedWorkbookDatabaseImport({ context: { env: e, userId: 'U0ATL' }, fileRef: { id: 'F123', name: 'y.csv' }, totalRows: 1 });
  assert.deepEqual(e.COE_CLEANER_PIPELINE.sent.at(-1).workbookFile, { id: 'F123', name: 'y.csv' }, 'Slack import message unchanged');
});
