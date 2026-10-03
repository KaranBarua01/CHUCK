import { createCoeDataJob, getCoeDataJob, updateCoeDataJob } from './jobStore.js';

const ACTIVE_STATUSES = new Set(['QUEUED', 'AUTHORIZED', 'PROCESSING']);
const MAX_ACTIVE_AGE_MS = 6 * 60 * 60 * 1000;

export async function registerCoeQueueJob(env, job = {}) {
  const jobId = clean(job.job_id || job.jobId);
  if (!jobId) throw new Error('COE queue job_id is required.');

  let current = await getCoeDataJob(env, jobId);
  let shouldEnqueue = true;
  let duplicate = false;

  if (!current) {
    current = await createCoeDataJob(env, { ...job, job_id: jobId, status: 'QUEUED' });
  } else {
    const status = upper(current.status);
    if (status === 'COMPLETED' || ACTIVE_STATUSES.has(status)) {
      shouldEnqueue = false;
      duplicate = true;
    } else {
      current = await updateCoeDataJob(env, jobId, {
        status: 'QUEUED',
        error_message: '',
        completed_at: '',
        completed_batches: 0
      });
    }
  }

  let queue = await getCoeQueueState(env, jobId);
  if (shouldEnqueue) {
    const status = queue.queuePosition === 0 ? 'PROCESSING' : 'QUEUED';
    current = await updateCoeDataJob(env, jobId, { status });
    queue = { ...queue, status, isImmediate: status === 'PROCESSING' };
  } else {
    queue = {
      ...queue,
      status: upper(current?.status || queue.status || 'QUEUED'),
      isImmediate: upper(current?.status) === 'PROCESSING'
    };
  }

  return { job: current, queue, shouldEnqueue, duplicate };
}

export async function getCoeQueueState(env, jobId, now = new Date()) {
  const current = await getCoeDataJob(env, jobId);
  if (!current) return emptyState('UNKNOWN');

  const status = upper(current.status);
  if (status === 'COMPLETED') return emptyState('COMPLETED');
  if (status === 'FAILED' || status === 'CANCELLED') return emptyState(status);

  const out = await requireDb(env).prepare(`
    SELECT job_id,command,total_rows,total_batches,completed_batches,status,created_at
    FROM coe_data_jobs
    WHERE status IN ('QUEUED','AUTHORIZED','PROCESSING')
    ORDER BY created_at,job_id
    LIMIT 200
  `).all();

  const rows = rowsOf(out).filter(row => isFresh(row, current.job_id, now));
  let index = rows.findIndex(row => clean(row.job_id) === clean(current.job_id));
  if (index < 0) {
    rows.push(current);
    rows.sort(compareJobs);
    index = rows.findIndex(row => clean(row.job_id) === clean(current.job_id));
  }

  const ahead = index > 0 ? rows.slice(0, index) : [];
  let estimatedStartSeconds = 0;
  for (const job of ahead) estimatedStartSeconds += estimateRemainingSeconds(job, now);

  const estimatedRunSeconds = estimateJobSeconds(current);
  const estimatedCompletionSeconds = estimatedStartSeconds + estimatedRunSeconds;

  return {
    status,
    queuePosition: Math.max(0, ahead.length),
    jobsAhead: Math.max(0, ahead.length),
    isImmediate: ahead.length === 0,
    estimatedStartSeconds: Math.max(0, Math.round(estimatedStartSeconds)),
    estimatedRunSeconds: Math.max(1, Math.round(estimatedRunSeconds)),
    estimatedCompletionSeconds: Math.max(1, Math.round(estimatedCompletionSeconds))
  };
}

export async function canRunCoeQueueJob(env, jobId) {
  const id = clean(jobId);
  if (!id) return { allowed: true, ...emptyState('UNTRACKED') };
  const current = await getCoeDataJob(env, id);
  if (!current) return { allowed: true, ...emptyState('UNTRACKED') };
  if (!ACTIVE_STATUSES.has(upper(current.status))) {
    const state = await getCoeQueueState(env, id);
    return { allowed: false, terminal: true, ...state };
  }

  const state = await getCoeQueueState(env, id);
  return { allowed: state.queuePosition === 0, terminal: false, ...state };
}

export async function markCoeQueueJobProcessing(env, jobId) {
  const id = clean(jobId);
  if (!id) return null;
  const current = await getCoeDataJob(env, id);
  if (!current) return null;
  if (!ACTIVE_STATUSES.has(upper(current.status))) return current;
  if (upper(current.status) === 'PROCESSING') return current;
  return updateCoeDataJob(env, id, { status: 'PROCESSING' });
}

export function queueJobIdFromMessage(message = {}) {
  return clean(message.jobId || message.coeDataJobId || message.metadata?.jobId);
}

export function estimateJobSeconds(job = {}) {
  const command = upper(job.command);
  const rows = Math.max(0, Number(job.total_rows || job.totalRows || 0));
  const batches = Math.max(0, Number(job.total_batches || job.totalBatches || 0));

  let seconds;
  if (command === 'CLEANER_TRANSFORM') seconds = 45;
  else if (command === 'CLEANER_DB_IMPORT') seconds = 10 + rows * 0.08;
  else if (command === 'OUTREACH_UPDATE') seconds = 6 + rows * 0.06;
  else if (command === 'BRIDGE_TO_COE_MASTER') seconds = 8 + rows * 0.035;
  else if (command === 'DB_UPSERT') seconds = 10 + rows * 0.08;
  else if (command === 'COE_REUSE') seconds = 12 + rows * 0.08;
  else seconds = 10 + rows * 0.05;

  if (!rows && batches) seconds = Math.max(seconds, 5 + batches * 10);
  return clamp(seconds, 5, 1800);
}

function estimateRemainingSeconds(job, now) {
  const estimate = estimateJobSeconds(job);
  if (upper(job.status) !== 'PROCESSING') return estimate;

  const totalBatches = Math.max(0, Number(job.total_batches || 0));
  const completedBatches = Math.max(0, Number(job.completed_batches || 0));
  if (totalBatches > 0 && completedBatches > 0) {
    const fraction = Math.max(0, Math.min(1, 1 - completedBatches / totalBatches));
    return Math.max(2, estimate * fraction);
  }

  const created = Date.parse(String(job.created_at || ''));
  if (Number.isFinite(created)) {
    const elapsed = Math.max(0, (now.getTime() - created) / 1000);
    return Math.max(2, estimate - elapsed);
  }
  return estimate;
}

function isFresh(row, currentJobId, now) {
  if (clean(row.job_id) === clean(currentJobId)) return true;
  const created = Date.parse(String(row.created_at || ''));
  if (!Number.isFinite(created)) return true;
  return now.getTime() - created <= MAX_ACTIVE_AGE_MS;
}

function compareJobs(a, b) {
  const time = String(a.created_at || '').localeCompare(String(b.created_at || ''));
  return time || clean(a.job_id).localeCompare(clean(b.job_id));
}

function emptyState(status) {
  return {
    status,
    queuePosition: 0,
    jobsAhead: 0,
    isImmediate: status === 'PROCESSING',
    estimatedStartSeconds: 0,
    estimatedRunSeconds: 0,
    estimatedCompletionSeconds: 0
  };
}

function requireDb(env) {
  if (!env?.COE_CLEANER_DB) throw new Error('COE_CLEANER_DB is required for queue coordination.');
  return env.COE_CLEANER_DB;
}
function rowsOf(out) { return Array.isArray(out) ? out : (out?.results || []); }
function clamp(value, min, max) { return Math.max(min, Math.min(max, Number(value || 0))); }
function upper(value) { return clean(value).toUpperCase(); }
function clean(value) { return String(value ?? '').trim(); }
