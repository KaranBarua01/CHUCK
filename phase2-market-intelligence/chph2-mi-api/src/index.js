import {validateResearchRequest, buildResearchPlan} from '../../shared/contracts.js';
import {bearerAuthorized, jsonResult, apiError} from '../../shared/security.js';
import {reserveDaily} from '../../shared/budget.js';
import {inspectDatabaseSchema} from '../../shared/schema.js';

const JOB_ID = /^job_[0-9a-f-]{36}$/;
const IDEMPOTENCY = /^[A-Za-z0-9_.:-]{8,128}$/;
const MAX_BODY_BYTES = 8192;

async function boundedJson(request) {
  const length = Number(request.headers.get('content-length'));
  if (Number.isFinite(length) && length > MAX_BODY_BYTES) throw new TypeError('Request exceeds 8 KiB');
  const reader = request.body?.getReader();
  if (!reader) throw new TypeError('Missing JSON body');
  const chunks = []; let total = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) throw new TypeError('Request exceeds 8 KiB');
      chunks.push(value);
    }
  } finally {reader.releaseLock();}
  const all = new Uint8Array(total); let at = 0;
  for (const chunk of chunks) {all.set(chunk, at); at += chunk.byteLength;}
  try {return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(all));}
  catch {throw new TypeError('Invalid JSON body');}
}

async function getJob(db, jobId) {
  return db.prepare(`SELECT job_id, question, market, region, state, created_at, updated_at,
    cancel_requested, request_json, plan_json FROM chmi_jobs WHERE job_id = ? LIMIT 1`)
    .bind(jobId).first();
}

function renderJob(row) {
  if (!row) return null;
  return {
    id: row.job_id, question: row.question, market: row.market,
    region: row.region, state: row.state, cancelled: row.cancel_requested === 1,
    request: JSON.parse(row.request_json), plan: JSON.parse(row.plan_json),
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function createJob(request, env) {
  if (env.PHASE2_INTEL_ENABLED !== 'true') {
    return apiError('UNAVAILABLE', 'Research creation is disabled until release approval', 503);
  }
  const key = request.headers.get('idempotency-key');
  if (!IDEMPOTENCY.test(key ?? '')) return apiError('INVALID_INPUT', 'Valid Idempotency-Key required', 400);
  let payload;
  try {payload = validateResearchRequest(await boundedJson(request));}
  catch (error) {return apiError('INVALID_INPUT', error.message, 400);}

  // This token is a single trusted server-side operator, never a browser identity.
  const owner = 'phase2-operator';
  const scopedKey = `${owner}:${key}`;
  const existing = await env.MI_DB.prepare('SELECT job_id FROM chmi_jobs WHERE idempotency_key = ?')
    .bind(scopedKey).first();
  if (existing) return jsonResult({job: renderJob(await getJob(env.MI_DB, existing.job_id)), reused: true});
  const limit = Number(env.PHASE2_MAX_JOBS_DAILY || 5);
  if (!await reserveDaily(env.MI_DB, 'new_jobs', limit)) {
    return apiError('BUDGET_EXCEEDED', 'Daily planning allowance exhausted or unavailable', 429);
  }
  const jobId = `job_${crypto.randomUUID()}`;
  const plan = buildResearchPlan(payload);
  try {
    await env.MI_DB.batch([
      env.MI_DB.prepare(`INSERT INTO chmi_jobs(job_id, requester_id, idempotency_key, question, market, region,
        request_json, plan_json, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned')`)
        .bind(jobId, owner, scopedKey, payload.question, payload.market, payload.region,
          JSON.stringify(payload), JSON.stringify(plan)),
      env.MI_DB.prepare(`INSERT INTO chmi_audit(event_id, job_id, actor_id, action, reason)
        VALUES (?, ?, ?, 'job_planned', 'Manual Phase 2 research request')`)
        .bind(crypto.randomUUID(), jobId, owner),
    ]);
  } catch (error) {
    // Unique-key collision on concurrent retries may use a quota slot; no second job created.
    const raced = await env.MI_DB.prepare('SELECT job_id FROM chmi_jobs WHERE idempotency_key = ?')
      .bind(scopedKey).first();
    if (raced) return jsonResult({job: renderJob(await getJob(env.MI_DB, raced.job_id)), reused: true});
    throw error;
  }
  return jsonResult({job: renderJob(await getJob(env.MI_DB, jobId)), reused: false}, 201);
}

async function cancelJob(db, jobId) {
  const existing = await getJob(db, jobId);
  if (!existing) return apiError('NOT_FOUND', 'Research job not found', 404);
  if (['approved', 'rejected', 'failed'].includes(existing.state)) {
    return apiError('INVALID_STATE', 'Finalized job cannot be cancelled', 409);
  }
  if (existing.state !== 'cancelled') {
    await db.batch([
      db.prepare(`UPDATE chmi_jobs SET state='cancelled', cancel_requested=1,
        updated_at=CURRENT_TIMESTAMP WHERE job_id=? AND state NOT IN ('cancelled','approved','rejected','failed')`)
        .bind(jobId),
      db.prepare(`INSERT INTO chmi_audit(event_id, job_id, actor_id, action)
        VALUES (?, ?, 'phase2-operator', 'job_cancel_requested')`)
        .bind(crypto.randomUUID(), jobId),
    ]);
  }
  return jsonResult({job: renderJob(await getJob(db, jobId))});
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') {
      return jsonResult({status: 'ok', system: 'chph2-mi-api', version: '0.1.1'});
    }
    if (!env.MI_API_TOKEN || env.MI_API_TOKEN.length < 24) {
      return apiError('UNAVAILABLE', 'API credentials have not been configured', 503);
    }
    if (!await bearerAuthorized(request.headers.get('authorization'), env.MI_API_TOKEN)) {
      return apiError('FORBIDDEN', 'Authentication required', 403);
    }
    if (!env.MI_DB) return apiError('UNAVAILABLE', 'Phase 2 database is not bound', 503);
    try {
      if (pathname === '/v1/system/db-status' && request.method === 'GET') {
        const status = await inspectDatabaseSchema(env.MI_DB);
        return jsonResult({database: 'chph2-mi-db', schema: status}, status.ready ? 200 : 503);
      }
      if (pathname === '/v1/research/jobs' && request.method === 'POST') {
        return await createJob(request, env);
      }
      const match = /^\/v1\/research\/jobs\/(job_[0-9a-f-]{36})(\/evidence|\/cancel)?$/.exec(pathname);
      if (!match || !JOB_ID.test(match[1])) return apiError('NOT_FOUND', 'Route not found', 404);
      const [, id, suffix] = match;
      if (!suffix && request.method === 'GET') {
        const row = await getJob(env.MI_DB, id);
        return row ? jsonResult({job: renderJob(row)}) : apiError('NOT_FOUND', 'Research job not found', 404);
      }
      if (suffix === '/cancel' && request.method === 'POST') return await cancelJob(env.MI_DB, id);
      if (suffix === '/evidence' && request.method === 'GET') {
        if (!await getJob(env.MI_DB, id)) return apiError('NOT_FOUND', 'Research job not found', 404);
        const results = await env.MI_DB.prepare(`SELECT e.evidence_id, e.summary, e.certainty, e.claim_type,
          d.canonical_url, d.published_at, d.captured_at, s.organization AS publisher
          FROM chmi_evidence e JOIN chmi_documents d ON d.document_id = e.document_id
          JOIN chmi_sources s ON s.source_id = d.source_id
          WHERE e.job_id = ? ORDER BY e.captured_at DESC LIMIT 50`).bind(id).all();
        return jsonResult({jobId: id, evidence: results.results || []});
      }
      return apiError('NOT_FOUND', 'Route not found', 404);
    } catch {
      // Internal errors never reflect SQL, tokens, request bodies, or provider details.
      return apiError('UNAVAILABLE', 'Research service temporarily unavailable', 503);
    }
  },
};
