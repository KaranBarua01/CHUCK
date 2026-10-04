import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseCliArgs,
  redact,
  cloudflareRequest,
  queryWorkerTelemetry,
  queryD1Analytics,
  queryD1Metadata,
  formatReport,
  normalizeInsights,
  runD1Insights,
} from './cloudflare-diagnostics.mjs';

test('parseCliArgs defaults to all scope and 60 minute window', () => {
  assert.deepEqual(parseCliArgs([]), {
    scope: 'all',
    windowMinutes: 60,
    outputPath: null,
  });
});

test('parseCliArgs validates scope and time window', () => {
  assert.throws(() => parseCliArgs(['--scope', 'destroy']), /Invalid scope/);
  assert.throws(() => parseCliArgs(['--window', '4']), /between 5 and 1440/);
  assert.throws(() => parseCliArgs(['--window', '1441']), /between 5 and 1440/);
  assert.deepEqual(parseCliArgs(['--scope', 'd1', '--window', '120', '--output', 'report.json']), {
    scope: 'd1',
    windowMinutes: 120,
    outputPath: 'report.json',
  });
});

test('redact removes emails, secrets and Slack-like IDs recursively', () => {
  const value = {
    message: 'email john@example.com Authorization: Bearer abcdefghijklmnopqrstuvwxyz',
    slack: 'U0BQ8FXEX0E',
    nested: ['hello C0BH3BWNQE9', { token: 'Bearer secret-token-value-12345' }],
  };
  assert.deepEqual(redact(value), {
    message: 'email [REDACTED_EMAIL] Authorization: [REDACTED_SECRET]',
    slack: '[REDACTED_ID]',
    nested: ['hello [REDACTED_ID]', { token: '[REDACTED_SECRET]' }],
  });
});

test('cloudflareRequest reports authorization errors without leaking token', async () => {
  const token = 'do-not-leak-token';
  const fakeFetch = async () => new Response(JSON.stringify({ errors: [{ message: 'forbidden' }] }), {
    status: 403,
    headers: { 'content-type': 'application/json' },
  });
  await assert.rejects(
    () => cloudflareRequest({ accountId: 'acct', token, path: '/x', fetchImpl: fakeFetch }),
    (error) => {
      assert.match(error.message, /permission/i);
      assert.doesNotMatch(error.message, new RegExp(token));
      return true;
    },
  );
});

test('queryWorkerTelemetry posts an events query filtered to the Worker service', async () => {
  let seen;
  const fakeFetch = async (url, options) => {
    seen = { url, options, body: JSON.parse(options.body) };
    return new Response(JSON.stringify({ success: true, result: { events: { count: 0, events: [] } } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  await queryWorkerTelemetry({
    accountId: 'acct', token: 'token', workerName: 'chuck-data-engine', fromMs: 10, toMs: 20, limit: 50, fetchImpl: fakeFetch,
  });
  assert.match(seen.url, /workers\/observability\/telemetry\/query$/);
  assert.equal(seen.body.view, 'events');
  assert.equal(seen.body.limit, 50);
  assert.deepEqual(seen.body.timeframe, { from: 10, to: 20 });
  assert.deepEqual(seen.body.parameters.filters[0], {
    key: '$metadata.service', operation: 'eq', type: 'string', value: 'chuck-data-engine',
  });
});

test('queryD1Analytics requests daily D1 usage fields without executing SQL', async () => {
  let body;
  const fakeFetch = async (_url, options) => {
    body = JSON.parse(options.body);
    return new Response(JSON.stringify({
      data: { viewer: { accounts: [{ d1AnalyticsAdaptiveGroups: [] }] } },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  await queryD1Analytics({
    accountId: 'acct', token: 'token', databaseId: 'db-id', startDate: '2026-10-04', endDate: '2026-10-04', fetchImpl: fakeFetch,
  });
  assert.match(body.query, /d1AnalyticsAdaptiveGroups/);
  assert.match(body.query, /rowsRead/);
  assert.match(body.query, /rowsWritten/);
  assert.match(body.query, /readQueries/);
  assert.match(body.query, /writeQueries/);
  assert.doesNotMatch(body.query, /queryBatchTimeMs/);
  assert.doesNotMatch(body.query, /d1StorageAdaptiveGroups/);
  assert.equal(body.variables.databaseId, 'db-id');
});

test('queryD1Metadata reads database size through the D1 read-only API', async () => {
  let seen;
  const fakeFetch = async (url, options) => {
    seen = { url, options };
    return new Response(JSON.stringify({ success: true, result: { uuid: 'db-id', name: 'injcoedb', file_size: 12345 } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  const result = await queryD1Metadata({ accountId: 'acct', token: 'token', databaseId: 'db-id', fetchImpl: fakeFetch });
  assert.match(seen.url, /\/d1\/database\/db-id$/);
  assert.equal(seen.options.method, 'GET');
  assert.equal(result.file_size, 12345);
});

test('formatReport prints worker, D1 and bridge summaries', () => {
  const text = formatReport({
    generatedAt: '2026-10-04T00:00:00.000Z',
    workers: {
      'chuck-data-engine': {
        status: 'ok', errorCount: 1, cpuExceededCount: 0,
        bridgePhases: { PREPARE: '120 ms', MASTER: '500 ms', DIRECTORY: '80 ms', FINALIZE: '50 ms' },
      },
      'chuck-automation': { status: 'no_data', errorCount: 0, cpuExceededCount: 0, bridgePhases: {} },
    },
    d1: {
      injcoedb: { status: 'ok', rowsRead: 100, rowsWritten: 20, readQueries: 10, writeQueries: 2 },
      coecleanerdb: { status: 'no_data', rowsRead: 0, rowsWritten: 0, readQueries: 0, writeQueries: 0 },
    },
  });
  assert.match(text, /chuck-data-engine/);
  assert.match(text, /Errors: 1/);
  assert.match(text, /PREPARE: 120 ms/);
  assert.match(text, /injcoedb/);
  assert.match(text, /Rows read: 100/);
  assert.match(text, /No retained data in selected window/);
});

test('normalizeInsights keeps Wrangler metrics and bounds query text', () => {
  const longQuery = `SELECT * FROM COE_MASTER WHERE email_id IN (${Array(200).fill('?').join(',')})`;
  const rows = normalizeInsights([{
    query: longQuery,
    avgRowsRead: 2,
    totalRowsRead: 40,
    avgRowsWritten: 1,
    totalRowsWritten: 20,
    avgDurationMs: 3.5,
    totalDurationMs: 70,
    numberOfTimesRun: 20,
    queryEfficiency: 0.5,
  }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].totalRowsRead, 40);
  assert.equal(rows[0].totalRowsWritten, 20);
  assert.ok(rows[0].query.length <= 300);
  assert.match(rows[0].query, /SELECT \* FROM COE_MASTER/);
});

test('runD1Insights uses diagnostics token only and parses Wrangler JSON', async () => {
  let seen;
  const fakeExecFile = async (file, args, options) => {
    seen = { file, args, options };
    return { stdout: JSON.stringify([{ query: 'SELECT 1', totalRowsRead: 1, totalRowsWritten: 0 }]), stderr: '' };
  };
  const rows = await runD1Insights({
    databaseName: 'injcoedb', accountId: 'acct', token: 'diagnostic-secret', timePeriod: '1d', sortBy: 'reads', limit: 5, execFileImpl: fakeExecFile,
  });
  assert.equal(seen.file, 'npx');
  assert.deepEqual(seen.args.slice(0, 4), ['--yes', 'wrangler@4.129.0', 'd1', 'insights']);
  assert.ok(seen.args.includes('injcoedb'));
  assert.ok(seen.args.includes('--json'));
  assert.equal(seen.options.env.CLOUDFLARE_API_TOKEN, 'diagnostic-secret');
  assert.equal(seen.options.env.CLOUDFLARE_ACCOUNT_ID, 'acct');
  assert.equal(rows[0].query, 'SELECT 1');
});

test('formatReport includes bounded expensive-query insights', () => {
  const text = formatReport({
    generatedAt: '2026-10-04T00:00:00.000Z',
    workers: {},
    d1: {
      injcoedb: {
        status: 'ok', rowsRead: 10, rowsWritten: 2, readQueries: 3, writeQueries: 1,
        insights: { reads: [{ query: 'SELECT * FROM COE_MASTER', totalRowsRead: 1000, totalRowsWritten: 0, totalDurationMs: 50 }] },
      },
    },
  });
  assert.match(text, /Top queries by reads/);
  assert.match(text, /SELECT \* FROM COE_MASTER/);
  assert.match(text, /rows read 1,000/);
});

test('diagnostics workflow is read-only and uses only diagnostics secret', () => {
  const workflow = readFileSync(new URL('../.github/workflows/chuck-cloudflare-diagnostics.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /CLOUDFLARE_DIAGNOSTICS_TOKEN/);
  assert.doesNotMatch(workflow, /secrets\.CLOUDFLARE_API_TOKEN/);
  assert.doesNotMatch(workflow, /wrangler\s+deploy|d1\s+execute|d1\s+migrations/i);
  assert.match(workflow, /github\.event\.repository\.private/);
  assert.match(workflow, /retention-days:\s*1/);
});

test('diagnostics workflow supports trusted issue commands on control issue 5', () => {
  const workflow = readFileSync(new URL('../.github/workflows/chuck-cloudflare-diagnostics.yml', import.meta.url), 'utf8');
  assert.match(workflow, /issue_comment:/);
  assert.match(workflow, /issue\.number\s*==\s*5/);
  assert.match(workflow, /OWNER/);
  assert.match(workflow, /MEMBER/);
  assert.match(workflow, /COLLABORATOR/);
  for (const command of ['health', 'workers', 'd1', 'bridge', 'all']) assert.match(workflow, new RegExp(`/cf ${command}`));
});

test('bridge issue command uses a 24 hour retained-log window', () => {
  const workflow = readFileSync(new URL('../.github/workflows/chuck-cloudflare-diagnostics.yml', import.meta.url), 'utf8');
  assert.match(workflow, /"\/cf bridge"\)\s+scope="bridge"\s*;\s*window="1440"/);
});
