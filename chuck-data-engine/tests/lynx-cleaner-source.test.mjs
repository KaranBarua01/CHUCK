import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { handleCleanerTransformQueueMessage } from '../src/features/coe/cleaner/remoteTransform.js';
import { handleLynxCleanerQueueMessage, serveLynxCleaner, resolveLynxCleanerActor } from '../src/features/coe/cleaner/lynxSource.js';
import { handleCleanerDatabaseQueueMessage, queueCleanerDatabaseImport } from '../src/data/db/cleaner/d1Pipeline.js';
const HASH_CONFIG = { hash_algorithm: 'SHA-256-128', hash_version: '1', bucket_count: '64', bucket_rule: 'digest[0]&63', cell_capacity: '100', separator: ';', email_normalization: 'trim+lowercase' };

const RAW_HEADERS = ['First Name', 'Last Name', 'Title', 'Company Name', 'Website', 'Email 1', 'Email 1 Score', 'Contact Phone 1', 'Contact City', 'Contact State', 'Contact Country', 'LinkedIn URL'];
const RAW_ROWS = [
  ['Ada', 'Lovelace', 'Procurement Manager', 'Harbor Pump Co', 'harborpump.example', 'ada@harborpump.example', '95', '+1 312 555 0101', 'Chicago', 'Illinois', 'United States', 'https://linkedin.example/ada'],
  ['Grace', 'Hopper', 'Sourcing Director', 'Ridge Valve Systems', 'ridgevalve.example', 'grace@ridgevalve.example', '40', '+1 206 555 0102', 'Seattle', 'Washington', 'United States', ''],
  ['Alan', 'Turing', 'Buyer', 'Westfield Process', 'westfield.example', 'alan@westfield.example', '88', '', 'Boston', 'Massachusetts', 'United States', '']
];
const MAP_HEADERS = ['Domain', 'Industry', 'Product', 'Campaign'];
const MAP_ROWS = [
  ['harborpump.example', 'Pumps', 'Pump assemblies', 'Water Equipment'],
  ['ridgevalve.example', 'Valves', 'Valve assemblies', 'Water Equipment'],
  ['westfield.example', 'Process', 'Process skids', 'Water Equipment']
];
const book = (headers, rows, sheet) => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([headers, ...rows]), sheet);
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
};
const RAW = book(RAW_HEADERS, RAW_ROWS, 'RAW_DATA');
const MAPPING = book(MAP_HEADERS, MAP_ROWS, 'MAPPING');
const STARTED_AT = '2026-12-22T10:00:00.000Z';
const RUN_SETTINGS = { client: 'Test Manufacturing', clientId: null, requesterUserId: null, emailPercentage: '60', manufacturingProcess: 'Machining & fabrication' };

function d1() {
  const statements = [];
  const stmt = sql => ({
    sql, args: [],
    bind(...args) { this.args = args; statements.push(this); return this; },
    async all() { return { results: /FROM hash_config/.test(sql) ? Object.entries(HASH_CONFIG).map(([config_key, config_value]) => ({ config_key, config_value })) : [] }; },
    async first() { return /FROM coe_workbooks WHERE workbook_id/.test(sql) ? { workbook_id: this.args[0], stage: 'PENDING', status: 'PENDING' } : null; },
    async run() { return { meta: { changes: 1 } }; }
  });
  return { statements, prepare: sql => stmt(sql), async batch(list) { return Promise.all(list.map(s => s.all())); } };
}
function r2() {
  const store = new Map();
  return {
    store,
    async put(key, value, options = {}) { store.set(key, { bytes: typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value), options }); },
    async get(key) {
      const item = store.get(key); if (!item) return null;
      return { customMetadata: item.options.customMetadata || {}, body: item.bytes, async arrayBuffer() { return item.bytes.slice().buffer; }, async text() { return new TextDecoder().decode(item.bytes); } };
    }
  };
}
function mockSlack() {
  const uploads = new Map(), files = { FRAW: RAW, FMAP: MAPPING }, posts = [];
  let n = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith('https://slack.com/api/files.info')) {
      const id = new URL(href).searchParams.get('file');
      return Response.json({ ok: true, file: { id, name: id === 'FRAW' ? 'raw.xlsx' : 'mapping.xlsx', url_private_download: 'https://files.slack.test/' + id } });
    }
    if (href.startsWith('https://files.slack.test/')) return new Response(files[href.split('/').pop()]);
    if (href === 'https://slack.com/api/files.getUploadURLExternal') {
      n += 1; const name = new URLSearchParams(String(init.body)).get('filename');
      uploads.set('U' + n, { name });
      return Response.json({ ok: true, upload_url: 'https://upload.slack.test/U' + n, file_id: 'F' + n });
    }
    if (href.startsWith('https://upload.slack.test/')) {
      uploads.get(href.split('/').pop()).bytes = new Uint8Array(init.body instanceof Uint8Array ? init.body : await new Response(init.body).arrayBuffer());
      return new Response('OK');
    }
    if (href === 'https://slack.com/api/files.completeUploadExternal') return Response.json({ ok: true, files: [{ id: 'F' + n }] });
    if (href === 'https://slack.com/api/chat.postMessage') { posts.push(JSON.parse(String(init.body))); return Response.json({ ok: true, ts: '1.1' }); }
    throw new Error('Unexpected fetch ' + href);
  };
  return { uploads, posts, restore() { globalThis.fetch = original; } };
}
const baseEnv = () => ({
  SLACK_BOT_TOKEN: 'xoxb-test', CHUCK_NUMERIC_ID_CLEANER_ENABLED: 'false', CLEANER_TIMEZONE_MAPPING_ENABLED: 'false',
  CHUCK_DATA_DB: d1(), COE_CLEANER_DB: d1(), CHUCK_COE_CV_R2: r2(),
  CHUCK_REQUEST_PIPELINE: { sent: [], async send(m) { this.sent.push(m); } },
  COE_CLEANER_PIPELINE: { sent: [], async send(m) { this.sent.push(m); } }
});

test('LYNX Cleaner produces byte-identical workbook and CSV to the Slack Cleaner', async () => {
  const slack = mockSlack();
  try {
    const slackEnv = baseEnv();
    const slackRun = await handleCleanerTransformQueueMessage({
      jobId: 'slack-job', rawFile: { id: 'FRAW' }, mappingFile: { id: 'FMAP' }, userId: 'U0COE', channelId: 'D0COE',
      requesterName: 'Test COE', runSettings: RUN_SETTINGS, startedAt: STARTED_AT
    }, slackEnv);
    assert.equal(slackRun.ok, true, slackRun.error);
    const [xlsxUpload, csvUpload] = [...slack.uploads.values()];
    const slackSummary = slackEnv.CHUCK_REQUEST_PIPELINE.sent[0].result.reviewSummary;

    const lynxEnv = baseEnv();
    const jobId = 'lynx-00000000-0000-4000-8000-000000000001';
    await lynxEnv.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/raw.xlsx`, RAW);
    await lynxEnv.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/mapping.xlsx`, MAPPING);
    await lynxEnv.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/job.json`, JSON.stringify({
      jobId, status: 'QUEUED', createdAt: STARTED_AT, owner: { slackMemberId: 'U0COE', userId: 1004, name: 'Test COE' },
      rawFileName: 'raw.xlsx', rawKey: `cleaner/lynx/${jobId}/raw.xlsx`, mappingFileName: 'mapping.xlsx', mappingKey: `cleaner/lynx/${jobId}/mapping.xlsx`,
      runSettings: RUN_SETTINGS
    }));
    const lynxRun = await handleCleanerDatabaseQueueMessage({ type: 'LYNX_CLEANER_TRANSFORM', jobId }, lynxEnv);
    assert.equal(lynxRun.ok, true, lynxRun.error);
    const store = lynxEnv.CHUCK_COE_CV_R2.store;
    const job = JSON.parse(new TextDecoder().decode(store.get(`cleaner/lynx/${jobId}/job.json`).bytes));
    assert.equal(job.status, 'READY');
    assert.deepEqual(store.get(`cleaner/lynx/${jobId}/output.xlsx`).bytes, xlsxUpload.bytes);
    assert.deepEqual(store.get(`cleaner/lynx/${jobId}/output.csv`).bytes, csvUpload.bytes);
    // Same rows, removals and warnings. Filenames differ only by the in-process
    // uniqueness suffix, because both runs reserve names in one test process.
    const strip = s => ({ ...s, workbookFileName: s.workbookFileName.replace(/\(\d+\)/, ''), csvFileName: s.csvFileName.replace(/\(\d+\)/, '') });
    assert.deepEqual(strip(job.summary), strip(slackSummary));
    assert.ok(job.summary.callRows > 0 && job.summary.emailRows > 0);
    assert.equal(lynxEnv.CHUCK_REQUEST_PIPELINE.sent.length, 0, 'LYNX jobs never post Slack Cleaner callbacks');
  } finally { slack.restore(); }
});

test('Saving a LYNX clean posts the same #new_sheet message once and imports from R2, not Slack', async () => {
  const slack = mockSlack();
  try {
    const env = baseEnv();
    const jobId = 'lynx-00000000-0000-4000-8000-000000000002';
    const csvKey = `cleaner/lynx/${jobId}/output.csv`;
    await env.CHUCK_COE_CV_R2.put(csvKey, 'Date,Email ID\n2026-12-22,ada@harborpump.example\n');
    const summary = { client: 'Test Manufacturing', campaign: 'Water Equipment', tag: 'Tag', callRows: 1, emailRows: 1, qboRemoved: 0, wrongNumbersRemoved: 0, undeliveredEmailsRemoved: 0, csvFileName: 'Test.csv', workbookFileName: 'Test.xlsx' };
    await env.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/job.json`, JSON.stringify({
      jobId, status: 'READY', createdAt: STARTED_AT, summary, owner: { slackMemberId: 'U0COE', userId: 1004, name: 'Test COE' }, runSettings: RUN_SETTINGS
    }));
    // COE session for the request, then job state written by each step.
    env.CHUCK_DATA_DB.prepare = sql => ({ bind() { return this; }, async first() { return sql.includes('lynx_otp_sessions') ? { slack_member_id: 'U0COE', user_id: 1004, name: 'Test COE', role: 'COE' } : null; }, async all() { return { results: [] }; } });
    env.CHUCK_QBO_INSIGHTS_TOKEN = 't'.repeat(40);
    const request = new Request('https://chuck-data-engine.internal/v1/coe/lynx-cleaner/save?job=' + jobId, { method: 'POST', headers: { 'x-chuck-insights-token': 't'.repeat(40), 'x-lynx-session-hash': 'a'.repeat(64) } });
    const first = await (await serveLynxCleaner(request, env)).json();
    assert.equal(first.ok, true, first.error);
    assert.equal(first.job.status, 'SAVED');
    assert.equal(slack.posts.length, 1);
    assert.match(slack.posts[0].text, /^Chuck just finished a new COE sheet\./);
    assert.match(slack.posts[0].text, /Client: Test Manufacturing/);
    const queued = env.COE_CLEANER_PIPELINE.sent.at(-1);
    assert.equal(queued.type, 'APPEND_PREPARE');
    assert.equal(queued.workbookId, jobId);
    assert.equal(queued.csvR2Key, csvKey);
    const again = await (await serveLynxCleaner(new Request(request.url, { method: 'POST', headers: request.headers }), env)).json();
    assert.equal(again.ok, true);
    assert.equal(slack.posts.length, 1, 'notification is sent once');
  } finally { slack.restore(); }
});

test('LYNX Cleaner rejects missing token, non-COE sessions and other owners\' jobs', async () => {
  const env = baseEnv();
  env.CHUCK_QBO_INSIGHTS_TOKEN = 't'.repeat(40);
  const noToken = await serveLynxCleaner(new Request('https://x/v1/coe/lynx-cleaner/options'), env);
  assert.equal(noToken.status, 404);
  const headers = { 'x-chuck-insights-token': 't'.repeat(40), 'x-lynx-session-hash': 'b'.repeat(64) };
  const notCoe = await serveLynxCleaner(new Request('https://x/v1/coe/lynx-cleaner/options', { headers }), env);
  assert.equal(notCoe.status, 403);
  env.CHUCK_DATA_DB.prepare = sql => ({ bind() { return this; }, async first() { return sql.includes('lynx_otp_sessions') ? { slack_member_id: 'U0OTHER', user_id: 1005, name: 'Other', role: 'COE' } : null; }, async all() { return { results: [] }; } });
  const jobId = 'lynx-00000000-0000-4000-8000-000000000003';
  await env.CHUCK_COE_CV_R2.put(`cleaner/lynx/${jobId}/job.json`, JSON.stringify({ jobId, status: 'READY', owner: { slackMemberId: 'U0COE' }, runSettings: RUN_SETTINGS }));
  const other = await serveLynxCleaner(new Request('https://x/v1/coe/lynx-cleaner/status?job=' + jobId, { headers }), env);
  assert.equal(other.status, 404);
  assert.equal(await resolveLynxCleanerActor(env, 'not-a-hash'), null);
});

test('Slack import path is unchanged: without an R2 key the queue message carries only the Slack CSV', async () => {
  const env = baseEnv();
  await queueCleanerDatabaseImport({ context: { env, userId: 'U0COE' }, session: { userId: 'U0COE', reviewNonce: 'slack-nonce', reviewCsvFile: { id: 'F123', name: 'x.csv' }, reviewSummary: { callRows: 1 } } });
  const queued = env.COE_CLEANER_PIPELINE.sent.at(-1);
  assert.equal(queued.type, 'APPEND_PREPARE');
  assert.equal(queued.csvFile.id, 'F123');
  assert.equal(Object.hasOwn(queued, 'csvR2Key'), false);
});
