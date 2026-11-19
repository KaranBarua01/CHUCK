import { recordCoeDataJobIdentity } from '../../../data/db/cleaner/numericDirectory.js';

const PATCHABLE_FIELDS = new Set([
  'source_file','workbook_name','total_rows','matched_rows','inserted_rows','updated_rows','skipped_rows',
  'failed_rows','estimated_write_units','estimated_read_units','completed_batches','total_batches','status',
  'error_message','completed_at'
]);

export function makeCoeDataJobId(command, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  const suffix = typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(16).slice(2, 10);
  return `#COE_Data_Upsert_${day}_${suffix}`;
}

export async function createCoeDataJob(env, job = {}) {
  const db = requireDb(env);
  const row = normalizeJob(job);
  await db.prepare(`
    INSERT INTO coe_data_jobs (
      job_id,command,requester_slack_id,source_file,workbook_name,total_rows,matched_rows,
      inserted_rows,updated_rows,skipped_rows,failed_rows,estimated_write_units,estimated_read_units,
      completed_batches,total_batches,status,error_message,created_at,completed_at
    ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(job_id) DO NOTHING
  `).bind(
    row.job_id,row.command,row.requester_slack_id,row.source_file,row.workbook_name,row.total_rows,row.matched_rows,
    row.inserted_rows,row.updated_rows,row.skipped_rows,row.failed_rows,row.estimated_write_units,row.estimated_read_units,
    row.completed_batches,row.total_batches,row.status,row.error_message,row.created_at,row.completed_at
  ).run();
  // Additive cross-D1 user snapshot. Source job and ACLs remain authoritative.
  await recordCoeDataJobIdentity(env,{
    jobId:row.job_id,
    requesterSlackMemberId:row.requester_slack_id
  });
  return getCoeDataJob(env, row.job_id);
}

export async function getCoeDataJob(env, jobId) {
  return requireDb(env).prepare(`SELECT * FROM coe_data_jobs WHERE job_id=?`).bind(clean(jobId)).first();
}

export async function reserveCoeWriteBudget(env, { jobId, estimatedWrites, now = new Date() } = {}) {
  const db = requireDb(env);
  const day = now.toISOString().slice(0, 10);
  const warningAt = positiveInt(env?.COE_DATA_WRITE_WARNING, 40000);
  const hardLimit = positiveInt(env?.COE_DATA_WRITE_HARD_LIMIT, 50000);
  const row = await db.prepare(`
    SELECT COALESCE(SUM(estimated_write_units),0) AS used
    FROM coe_data_jobs
    WHERE substr(created_at,1,10)=? AND status <> 'CANCELLED' AND job_id <> ?
  `).bind(day, clean(jobId)).first();
  const used = Number(row?.used || 0);
  const requested = Math.max(0, Number(estimatedWrites || 0));
  const projected = used + requested;
  return {
    allowed: projected <= hardLimit,
    used,
    remaining: Math.max(0, hardLimit - used),
    warning: projected >= warningAt,
    projected
  };
}


export async function reserveCoeReadBudget(env, { jobId, estimatedReads, now = new Date() } = {}) {
  const db = requireDb(env);
  const day = now.toISOString().slice(0, 10);
  const warningAt = positiveInt(env?.COE_DATA_READ_WARNING, 3000000);
  const highWarningAt = positiveInt(env?.COE_DATA_READ_HIGH_WARNING, 3500000);
  const hardLimit = positiveInt(env?.COE_DATA_READ_CEILING, 4000000);
  const row = await db.prepare(`
    SELECT COALESCE(SUM(estimated_read_units),0) AS used
    FROM coe_data_jobs
    WHERE substr(created_at,1,10)=? AND status <> 'CANCELLED' AND job_id <> ?
  `).bind(day, clean(jobId)).first();
  const used = Number(row?.used || 0);
  const requested = Math.max(0, Number(estimatedReads || 0));
  const projected = used + requested;
  return {
    allowed: projected <= hardLimit,
    used,
    remaining: Math.max(0, hardLimit - used),
    warning: projected >= warningAt,
    highWarning: projected >= highWarningAt,
    projected,
    ceiling: hardLimit
  };
}

export async function updateCoeDataJob(env, jobId, patch = {}) {
  const entries = Object.entries(patch).filter(([key]) => PATCHABLE_FIELDS.has(key));
  if (!entries.length) return getCoeDataJob(env, jobId);
  const sets = entries.map(([key]) => `${key}=?`).join(', ');
  const values = entries.map(([,value]) => normalizePatchValue(value));
  await requireDb(env).prepare(`UPDATE coe_data_jobs SET ${sets} WHERE job_id=?`).bind(...values, clean(jobId)).run();
  return getCoeDataJob(env, jobId);
}

export async function completeCoeDataJob(env, jobId, patch = {}) {
  return updateCoeDataJob(env, jobId, { ...patch, status: 'COMPLETED', completed_at: patch.completed_at || new Date().toISOString(), error_message: '' });
}

export async function failCoeDataJob(env, jobId, error, patch = {}) {
  return updateCoeDataJob(env, jobId, {
    ...patch,
    status: 'FAILED',
    error_message: safeError(error),
    completed_at: patch.completed_at || new Date().toISOString()
  });
}

export function estimateReadBudgetState(env, { estimatedReads = 0, usedReads = 0 } = {}) {
  const warning = positiveInt(env?.COE_DATA_READ_WARNING, 3000000);
  const highWarning = positiveInt(env?.COE_DATA_READ_HIGH_WARNING, 3500000);
  const ceiling = positiveInt(env?.COE_DATA_READ_CEILING, 4000000);
  const projected = Math.max(0, Number(usedReads || 0)) + Math.max(0, Number(estimatedReads || 0));
  return { projected, warning: projected >= warning, highWarning: projected >= highWarning, allowed: projected <= ceiling, ceiling };
}

function normalizeJob(job) {
  const createdAt = clean(job.created_at) || new Date().toISOString();
  return {
    job_id: clean(job.job_id) || makeCoeDataJobId(job.command),
    command: clean(job.command) || 'COE_DATA',
    requester_slack_id: clean(job.requester_slack_id || job.requesterSlackId),
    source_file: clean(job.source_file || job.sourceFile),
    workbook_name: clean(job.workbook_name || job.workbookName),
    total_rows: int(job.total_rows), matched_rows: int(job.matched_rows), inserted_rows: int(job.inserted_rows),
    updated_rows: int(job.updated_rows), skipped_rows: int(job.skipped_rows), failed_rows: int(job.failed_rows),
    estimated_write_units: int(job.estimated_write_units), estimated_read_units: int(job.estimated_read_units),
    completed_batches: int(job.completed_batches), total_batches: int(job.total_batches),
    status: clean(job.status) || 'PENDING', error_message: clean(job.error_message), created_at: createdAt,
    completed_at: clean(job.completed_at)
  };
}
function normalizePatchValue(value){ return typeof value === 'number' ? Math.max(0, Math.trunc(value)) : clean(value); }
function requireDb(env){ if(!env?.COE_CLEANER_DB) throw new Error('COE_CLEANER_DB D1 binding is not configured.'); return env.COE_CLEANER_DB; }
function positiveInt(value,fallback){ const n=Number.parseInt(String(value ?? ''),10); return Number.isFinite(n)&&n>0?n:fallback; }
function int(value){ const n=Number(value||0); return Number.isFinite(n)&&n>0?Math.trunc(n):0; }
function clean(value){ return String(value ?? '').trim(); }
function safeError(error){ return String(error instanceof Error ? error.message : error || 'Unknown error').replace(/\s+/g,' ').slice(0,500); }
