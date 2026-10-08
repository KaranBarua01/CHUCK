import {validateResearchRequest, buildResearchPlan} from '../../shared/contracts.js';
import {bearerAuthorized, jsonResult, apiError} from '../../shared/security.js';
import {reserveDaily} from '../../shared/budget.js';
import {inspectDatabaseSchema} from '../../shared/schema.js';
import {currentOperatorPrincipal, canPerform} from '../../shared/authorization.js';
import {canTransition} from '../../shared/jobStates.js';
import {cancelOwnedJob} from '../../shared/jobMutations.js';
import {
  acceptanceWindowStatus, isSyntheticRequest, isAcceptanceIdempotencyKey,
} from '../../shared/acceptanceWindow.js';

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
  return db.prepare(`SELECT job_id, requester_id, question, market, region, state, created_at, updated_at,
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

async function createJob(request, env, principal) {
  if (!canPerform(principal, 'create_job')) {
    return apiError('FORBIDDEN', 'Operation not permitted', 403);
  }
  if (!acceptanceWindowStatus(env).active) {
    return apiError('UNAVAILABLE', 'Research creation is disabled outside the guarded test window', 503);
  }
  const key = request.headers.get('idempotency-key');
  if (!IDEMPOTENCY.test(key ?? '') || !isAcceptanceIdempotencyKey(key)) {
    return apiError('INVALID_INPUT', 'Acceptance Idempotency-Key is required', 400);
  }
  let payload;
  try {payload = validateResearchRequest(await boundedJson(request));}
  catch (error) {return apiError('INVALID_INPUT', error.message, 400);}

  // Identity comes from a validated server-side secret, not client role headers.
  const owner = principal.id;
  const scopedKey = `${owner}:${key}`;
  const existing = await env.MI_DB.prepare('SELECT job_id FROM chmi_jobs WHERE idempotency_key = ?')
    .bind(scopedKey).first();
  if (existing) {
    const row = await getJob(env.MI_DB, existing.job_id);
    if (!row || !canPerform(principal, 'read_own_job', row.requester_id)) {
      return apiError('NOT_FOUND', 'Research job not found', 404);
    }
    if (JSON.stringify(JSON.parse(row.request_json)) !== JSON.stringify(payload)) {
      return apiError('IDEMPOTENCY_CONFLICT', 'Idempotency key already used for another request', 409);
    }
    return jsonResult({job: renderJob(row), reused: true});
  }
  if (!isSyntheticRequest(payload)) {
    return apiError('INVALID_INPUT', 'Only the approved synthetic acceptance request is allowed', 400);
  }
  const limit = Number(env.PHASE2_MAX_JOBS_DAILY);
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
    if (raced) {
      const row = await getJob(env.MI_DB, raced.job_id);
      if (!row || !canPerform(principal, 'read_own_job', row.requester_id)) {
        return apiError('NOT_FOUND', 'Research job not found', 404);
      }
      if (JSON.stringify(JSON.parse(row.request_json)) !== JSON.stringify(payload)) {
        return apiError('IDEMPOTENCY_CONFLICT', 'Idempotency key already used for another request', 409);
      }
      return jsonResult({job: renderJob(row), reused: true});
    }
    throw error;
  }
  return jsonResult({job: renderJob(await getJob(env.MI_DB, jobId)), reused: false}, 201);
}

async function cancelJob(db, jobId, principal) {
  const initial = await getJob(db, jobId);
  if (!initial || !canPerform(principal, 'cancel_own_job', initial.requester_id)) {
    // Do not confirm existence to callers who do not own the research job.
    return apiError('NOT_FOUND', 'Research job not found', 404);
  }
  if (initial.state === 'cancelled') {
    return jsonResult({job: renderJob(initial)});
  }
  if (!canTransition(initial.state, 'cancelled', principal.role)) {
    return apiError('INVALID_STATE', 'Job is finalized or transition is disallowed', 409);
  }
  const changed = await cancelOwnedJob(db, initial, principal, crypto.randomUUID());
  const latest = await getJob(db, jobId);
  if (!latest || !canPerform(principal, 'read_own_job', latest.requester_id)) {
    return apiError('NOT_FOUND', 'Research job not found', 404);
  }
  if (!changed && latest.state !== 'cancelled') {
    return apiError('INVALID_STATE', 'Job changed during cancellation', 409);
  }
  return jsonResult({job: renderJob(latest)});
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (request.method === 'GET' && pathname === '/health') {
      return jsonResult({status: 'ok', system: 'chph2-mi-api', version: '0.1.7'});
    }
    if (!env.MI_API_TOKEN || env.MI_API_TOKEN.length < 24) {
      return apiError('UNAVAILABLE', 'API credentials have not been configured', 503);
    }
    if (!await bearerAuthorized(request.headers.get('authorization'), env.MI_API_TOKEN)) {
      return apiError('FORBIDDEN', 'Authentication required', 403);
    }
    const principal = currentOperatorPrincipal();
    if (!env.MI_DB) return apiError('UNAVAILABLE', 'Phase 2 database is not bound', 503);
    try {
      if (pathname === '/v1/system/db-status' && request.method === 'GET') {
        if (!canPerform(principal, 'check_db')) return apiError('FORBIDDEN', 'Operation not permitted', 403);
        const status = await inspectDatabaseSchema(env.MI_DB);
        return jsonResult({database: 'chph2-mi-db', schema: status}, status.ready ? 200 : 503);
      }
      if (pathname === '/v1/system/acceptance-status' && request.method === 'GET') {
        if (!canPerform(principal, 'check_db')) return apiError('FORBIDDEN', 'Operation not permitted', 403);
        return jsonResult({acceptance: acceptanceWindowStatus(env)});
      }
      if (pathname === '/v1/research/jobs' && request.method === 'POST') {
        return await createJob(request, env, principal);
      }
      const match = /^\/v1\/research\/jobs\/(job_[0-9a-f-]{36})(\/evidence|\/audit|\/cancel)?$/.exec(pathname);
      if (!match || !JOB_ID.test(match[1])) return apiError('NOT_FOUND', 'Route not found', 404);
      const [, id, suffix] = match;
      if (!suffix && request.method === 'GET') {
        const row = await getJob(env.MI_DB, id);
        return row && canPerform(principal, 'read_own_job', row.requester_id)
          ? jsonResult({job: renderJob(row)})
          : apiError('NOT_FOUND', 'Research job not found', 404);
      }
      if (suffix === '/cancel' && request.method === 'POST') return await cancelJob(env.MI_DB, id, principal);
      if (suffix === '/audit' && request.method === 'GET') {
        const row = await getJob(env.MI_DB, id);
        if (!row || !canPerform(principal, 'read_own_job', row.requester_id)) {
          return apiError('NOT_FOUND', 'Research job not found', 404);
        }
        const result = await env.MI_DB.prepare(`SELECT action, reason, created_at
          FROM chmi_audit WHERE job_id = ? ORDER BY created_at ASC, event_id ASC LIMIT 20`)
          .bind(id).all();
        return jsonResult({jobId: id, events: result.results || []});
      }
      if (suffix === '/evidence' && request.method === 'GET') {
        const row = await getJob(env.MI_DB, id);
        if (!row || !canPerform(principal, 'read_own_evidence', row.requester_id)) {
          return apiError('NOT_FOUND', 'Research job not found', 404);
        }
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
