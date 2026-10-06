import { writeFile } from 'node:fs/promises';
import { execFile as execFileCallback } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const CF_API = 'https://api.cloudflare.com/client/v4';
const VALID_SCOPES = new Set(['health', 'workers', 'd1', 'bridge', 'all']);
const WORKERS = ['chuck-data-engine', 'chuck-automation'];
const DATABASES = {
  injcoedb: 'c1de84d1-1068-44e5-a59a-39a22cba4a84',
  coecleanerdb: '69a21184-01c2-4ede-9d7c-be1ea7bdd56e',
};

export function parseCliArgs(argv = []) {
  let scope = 'all';
  let windowMinutes = 60;
  let outputPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--scope') {
      scope = String(next || '').trim();
      i += 1;
    } else if (arg === '--window') {
      windowMinutes = Number(next);
      i += 1;
    } else if (arg === '--output') {
      outputPath = next ? String(next) : null;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!VALID_SCOPES.has(scope)) throw new Error(`Invalid scope: ${scope}`);
  if (!Number.isInteger(windowMinutes) || windowMinutes < 5 || windowMinutes > 1440) {
    throw new Error('Diagnostic window must be between 5 and 1440 minutes.');
  }
  return { scope, windowMinutes, outputPath };
}

function redactString(input) {
  return String(input)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    .replace(/Authorization\s*:\s*Bearer\s+[^\s"']+/gi, 'Authorization: [REDACTED_SECRET]')
    .replace(/\bBearer\s+[^\s"']+/gi, '[REDACTED_SECRET]')
    .replace(/\b[UCBGW][A-Z0-9]{8,}\b/g, '[REDACTED_ID]');
}

export function redact(value) {
  if (typeof value === 'string') return redactString(value);
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redact(item)]));
  }
  return value;
}

function cfError(status, payload) {
  let message = '';
  const errors = payload?.errors;
  if (Array.isArray(errors)) message = errors.map((e) => e?.message).filter(Boolean).join('; ');
  if (!message && typeof payload?.error === 'string') message = payload.error;
  if (status === 401 || status === 403) return new Error(`Cloudflare authentication/permission failure (${status})${message ? `: ${redactString(message)}` : ''}`);
  if (status === 429) return new Error(`Cloudflare rate limit reached (429)${message ? `: ${redactString(message)}` : ''}`);
  if (status >= 500) return new Error(`Cloudflare service failure (${status})${message ? `: ${redactString(message)}` : ''}`);
  return new Error(`Cloudflare request failed (${status})${message ? `: ${redactString(message)}` : ''}`);
}

export async function cloudflareRequest({ accountId, token, path, method = 'POST', body, fetchImpl = fetch }) {
  const url = path.startsWith('http') ? path : `${CF_API}/accounts/${accountId}${path}`;
  const response = await fetchImpl(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Cloudflare returned malformed JSON (${response.status}).`);
  }
  if (!response.ok || payload?.success === false) throw cfError(response.status, payload);
  return payload?.result ?? payload;
}

export async function queryWorkerTelemetry({ accountId, token, workerName, fromMs, toMs, limit = 200, needle, fetchImpl = fetch }) {
  const body = {
    queryId: `chuck-diagnostics-${workerName}`,
    timeframe: { from: fromMs, to: toMs },
    view: 'events',
    limit: Math.max(1, Math.min(2000, Number(limit) || 200)),
    parameters: {
      datasets: [],
      filterCombination: 'and',
      filters: [{ key: '$metadata.service', operation: 'eq', type: 'string', value: workerName }],
      ...(needle ? { needle: { value: needle, matchCase: false, isRegex: false } } : {}),
    },
  };
  return cloudflareRequest({
    accountId,
    token,
    path: '/workers/observability/telemetry/query',
    body,
    fetchImpl,
  });
}

export async function queryD1Analytics({ accountId, token, databaseId, startDate, endDate, fetchImpl = fetch }) {
  const query = `query ChuckD1Diagnostics($accountTag: string!, $start: Date, $end: Date, $databaseId: string) {
    viewer {
      accounts(filter: { accountTag: $accountTag }) {
        d1AnalyticsAdaptiveGroups(
          limit: 10000
          filter: { date_geq: $start, date_leq: $end, databaseId: $databaseId }
          orderBy: [date_DESC]
        ) {
          sum {
            readQueries
            writeQueries
            rowsRead
            rowsWritten
            queryBatchTimeMs
          }
          dimensions { date databaseId }
        }
      }
    }
  }`;
  const response = await fetchImpl(`${CF_API}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: { accountTag: accountId, start: startDate, end: endDate, databaseId },
    }),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Cloudflare GraphQL returned malformed JSON (${response.status}).`);
  }
  if (!response.ok) throw cfError(response.status, payload);
  if (Array.isArray(payload?.errors) && payload.errors.length) {
    throw new Error(`Cloudflare GraphQL error: ${redactString(payload.errors.map((e) => e?.message).filter(Boolean).join('; '))}`);
  }
  return payload?.data ?? {};
}

export async function queryD1Metadata({ accountId, token, databaseId, fetchImpl = fetch }) {
  return cloudflareRequest({
    accountId,
    token,
    path: `/d1/database/${databaseId}`,
    method: 'GET',
    fetchImpl,
  });
}

function eventText(event) {
  const metadata = event?.$metadata || {};
  const chunks = [metadata.message, metadata.error];
  if (typeof event?.source === 'string') chunks.push(event.source);
  else if (event?.source && typeof event.source === 'object') chunks.push(JSON.stringify(event.source));
  return chunks.filter(Boolean).join(' ');
}

function eventWorkerData(event) {
  return event?.$workers || event?.$metadata?.$workers || {};
}

function parseBridgePayload(event) {
  const sources = [];
  if (event?.source && typeof event.source === 'object') sources.push(event.source);
  const text = eventText(event);
  const matches = text.match(/\{[^\n]*"event"\s*:\s*"bridge_phase"[^\n]*\}/g) || [];
  for (const item of matches) {
    try { sources.push(JSON.parse(item)); } catch { /* ignore malformed log fragments */ }
  }
  for (const candidate of sources) {
    if (candidate?.event === 'bridge_phase' && candidate?.status === 'complete' && candidate?.phase) return candidate;
  }
  return null;
}

export function summarizeWorkerTelemetry(raw) {
  const events = raw?.events?.events ?? raw?.result?.events?.events ?? [];
  if (!Array.isArray(events) || events.length === 0) {
    return { status: 'no_data', eventCount: 0, errorCount: 0, cpuExceededCount: 0, bridgePhases: {}, recentErrors: [] };
  }
  let errorCount = 0;
  let cpuExceededCount = 0;
  const recentErrors = [];
  const bridgeLatest = new Map();

  for (const event of events) {
    const metadata = event?.$metadata || {};
    const workers = eventWorkerData(event);
    const text = eventText(event);
    const level = String(metadata.level || '').toLowerCase();
    const outcome = String(workers.outcome || '').toLowerCase();
    const isError = Boolean(metadata.error) || level === 'error' || (outcome && !['ok', 'success', 'unknown'].includes(outcome)) || /\b(error|exception|failed)\b/i.test(text);
    if (isError) {
      errorCount += 1;
      if (recentErrors.length < 5) recentErrors.push(redactString(text).slice(0, 500));
    }
    if (/exceededcpu|cpu\s+(time\s+)?limit|cpu.*exceed/i.test(`${outcome} ${text}`)) cpuExceededCount += 1;

    const bridge = parseBridgePayload(event);
    if (bridge) {
      const previous = bridgeLatest.get(bridge.phase);
      const timestamp = Number(event?.timestamp || metadata?.timestamp || 0);
      if (!previous || timestamp >= previous.timestamp) bridgeLatest.set(bridge.phase, { ...bridge, timestamp });
    }
  }

  const bridgePhases = {};
  for (const phase of ['PREPARE', 'MASTER', 'DIRECTORY', 'FINALIZE']) {
    const item = bridgeLatest.get(phase);
    if (item) bridgePhases[phase] = `${Number(item.elapsed_ms || 0)} ms`;
  }

  return { status: 'ok', eventCount: events.length, errorCount, cpuExceededCount, bridgePhases, recentErrors };
}

export function summarizeD1Analytics(raw) {
  const account = raw?.viewer?.accounts?.[0];
  const analytics = account?.d1AnalyticsAdaptiveGroups || [];
  if (!Array.isArray(analytics) || analytics.length === 0) {
    return { status: 'no_data', rowsRead: 0, rowsWritten: 0, readQueries: 0, writeQueries: 0, queryBatchTimeMs: 0, databaseSizeBytes: 0 };
  }
  const sum = (field) => analytics.reduce((total, row) => total + Number(row?.sum?.[field] || 0), 0);
  return {
    status: 'ok',
    rowsRead: sum('rowsRead'),
    rowsWritten: sum('rowsWritten'),
    readQueries: sum('readQueries'),
    writeQueries: sum('writeQueries'),
    queryBatchTimeMs: sum('queryBatchTimeMs'),
    databaseSizeBytes: 0,
  };
}

function number(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString('en-US') : '0';
}

export function formatReport(result) {
  const out = ['CHUCK CLOUDFLARE HEALTH', `Generated: ${result.generatedAt || new Date().toISOString()}`, ''];
  for (const [name, worker] of Object.entries(result.workers || {})) {
    out.push(`Worker: ${name}`);
    if (worker.status === 'no_data') {
      out.push('No retained data in selected window', '');
      continue;
    }
    if (worker.status === 'unavailable') {
      out.push(`Unavailable: ${worker.error || 'Cloudflare telemetry query failed'}`, '');
      continue;
    }
    out.push(`Events: ${number(worker.eventCount)}`);
    out.push(`Errors: ${number(worker.errorCount)}`);
    out.push(`CPU exceeded: ${number(worker.cpuExceededCount)}`);
    for (const phase of ['PREPARE', 'MASTER', 'DIRECTORY', 'FINALIZE']) {
      if (worker.bridgePhases?.[phase]) out.push(`${phase}: ${worker.bridgePhases[phase]}`);
    }
    if (worker.recentErrors?.length) {
      out.push('Recent errors:');
      for (const error of worker.recentErrors) out.push(`- ${error}`);
    }
    out.push('');
  }
  for (const [name, db] of Object.entries(result.d1 || {})) {
    out.push(`D1: ${name}`);
    if (db.status === 'no_data') {
      out.push('No retained data in selected window', '');
      continue;
    }
    if (db.status === 'unavailable') {
      out.push(`Unavailable: ${db.error || 'Cloudflare D1 analytics query failed'}`, '');
      continue;
    }
    out.push(`Rows read: ${number(db.rowsRead)}`);
    out.push(`Rows written: ${number(db.rowsWritten)}`);
    out.push(`Read queries: ${number(db.readQueries)}`);
    out.push(`Write queries: ${number(db.writeQueries)}`);
    if (db.databaseSizeBytes) out.push(`Database size: ${number(db.databaseSizeBytes)} bytes`);
    for (const [kind, rows] of Object.entries(db.insights || {})) {
      if (!Array.isArray(rows) || !rows.length) continue;
      out.push(`Top queries by ${kind}:`);
      for (const row of rows.slice(0, 5)) {
        out.push(`- ${row.query} | rows read ${number(row.totalRowsRead)} | rows written ${number(row.totalRowsWritten)} | time ${number(row.totalDurationMs)} ms | runs ${number(row.numberOfTimesRun)}`);
      }
    }
    if (db.insightsStatus === 'unavailable') out.push(`Query insights unavailable: ${db.insightsError || 'Wrangler insights failed'}`);
    out.push('');
  }
  return out.join('\n').trimEnd() + '\n';
}

const execFileAsync = promisify(execFileCallback);

export function normalizeInsights(rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    query: redactString(String(row?.query || '')).replace(/\s+/g, ' ').trim().slice(0, 300),
    avgRowsRead: Number(row?.avgRowsRead || 0),
    totalRowsRead: Number(row?.totalRowsRead || 0),
    avgRowsWritten: Number(row?.avgRowsWritten || 0),
    totalRowsWritten: Number(row?.totalRowsWritten || 0),
    avgDurationMs: Number(row?.avgDurationMs || 0),
    totalDurationMs: Number(row?.totalDurationMs || 0),
    numberOfTimesRun: Number(row?.numberOfTimesRun || 0),
    queryEfficiency: Number(row?.queryEfficiency || 0),
  }));
}

export async function runD1Insights({ databaseName, accountId, token, timePeriod = '1d', sortBy = 'time', limit = 5, execFileImpl = execFileAsync }) {
  if (!['reads', 'writes', 'time', 'count'].includes(sortBy)) throw new Error(`Invalid D1 insights sort: ${sortBy}`);
  const safeLimit = Math.max(1, Math.min(20, Number(limit) || 5));
  const args = [
    '--yes', 'wrangler@4.129.0', 'd1', 'insights', databaseName,
    `--time-period=${timePeriod}`,
    '--sort-type=sum',
    `--sort-by=${sortBy}`,
    '--sort-direction=DESC',
    `--limit=${safeLimit}`,
    '--json',
    '--config=chuck-data-engine/wrangler.jsonc',
  ];
  const { stdout } = await execFileImpl('npx', args, {
    env: {
      ...process.env,
      CLOUDFLARE_ACCOUNT_ID: accountId,
      CLOUDFLARE_API_TOKEN: token,
    },
    maxBuffer: 4 * 1024 * 1024,
  });
  let parsed;
  try {
    parsed = JSON.parse(String(stdout || '').trim() || '[]');
  } catch {
    throw new Error('Wrangler D1 insights returned malformed JSON.');
  }
  return normalizeInsights(parsed);
}

function utcDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

async function collectDiagnostics({ scope, windowMinutes, accountId, token, fetchImpl = fetch }) {
  const now = Date.now();
  const from = now - windowMinutes * 60_000;
  const result = { generatedAt: new Date(now).toISOString(), windowMinutes, scope, workers: {}, d1: {} };

  const wantsWorkers = ['health', 'workers', 'bridge', 'all'].includes(scope);
  const wantsD1 = ['health', 'd1', 'all'].includes(scope);
  if (wantsWorkers) {
    const workerNames = scope === 'bridge' ? ['chuck-data-engine'] : WORKERS;
    for (const workerName of workerNames) {
      try {
        const raw = await queryWorkerTelemetry({
          accountId, token, workerName, fromMs: from, toMs: now,
          limit: scope === 'bridge' ? 500 : 200,
          needle: scope === 'bridge' ? 'bridge_phase' : undefined,
          fetchImpl,
        });
        result.workers[workerName] = summarizeWorkerTelemetry(raw);
      } catch (error) {
        result.workers[workerName] = { status: 'unavailable', error: redactString(error.message), errorCount: 0, cpuExceededCount: 0, bridgePhases: {} };
      }
    }
  }

  if (wantsD1) {
    for (const [name, databaseId] of Object.entries(DATABASES)) {
      try {
        const [raw, metadata] = await Promise.all([
          queryD1Analytics({ accountId, token, databaseId, startDate: utcDate(from), endDate: utcDate(now), fetchImpl }),
          queryD1Metadata({ accountId, token, databaseId, fetchImpl }),
        ]);
        const summary = summarizeD1Analytics(raw);
        summary.databaseSizeBytes = Number(metadata?.file_size || 0);
        if (['d1', 'all'].includes(scope)) {
          try {
            summary.insights = {};
            for (const sortBy of ['reads', 'writes', 'time']) {
              summary.insights[sortBy] = await runD1Insights({
                databaseName: name, accountId, token, timePeriod: '1d', sortBy, limit: 5,
              });
            }
            summary.insightsStatus = 'ok';
          } catch (error) {
            summary.insightsStatus = 'unavailable';
            summary.insightsError = redactString(error?.message || String(error));
          }
        }
        result.d1[name] = summary;
      } catch (error) {
        result.d1[name] = { status: 'unavailable', error: redactString(error.message), rowsRead: 0, rowsWritten: 0 };
      }
    }
  }
  return result;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { scope, windowMinutes, outputPath } = parseCliArgs(argv);
  const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const token = String(env.CLOUDFLARE_DIAGNOSTICS_TOKEN || '').trim();
  if (!accountId) throw new Error('Missing CLOUDFLARE_ACCOUNT_ID.');
  if (!token) throw new Error('Missing CLOUDFLARE_DIAGNOSTICS_TOKEN.');
  const result = await collectDiagnostics({ scope, windowMinutes, accountId, token });
  const safe = redact(result);
  const report = formatReport(safe);
  process.stdout.write(report);
  if (outputPath) await writeFile(outputPath, `${JSON.stringify({ ...safe, report }, null, 2)}\n`, 'utf8');
  return safe;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((error) => {
    process.stderr.write(`Chuck Cloudflare diagnostics failed: ${redactString(error?.message || String(error))}\n`);
    process.exitCode = 1;
  });
}
