// ======================================================
// COE CLEANER - LYNX FILE SOURCE
// ======================================================
// A second input/output path for the same Cleaner. Files arrive from LYNX over
// the service binding, live in the private `coe` R2 bucket under
// cleaner/lynx/<jobId>/, and are cleaned by the same queue, ownership check,
// transform, removal gate and filename allocation as the Slack Cleaner.
// Saving posts the same #new_sheet message and queues the same D1 import.
// ======================================================

import { verifyCleanerOperationIdentity, SUPER_ADMIN_SLACK_IDS } from '../../../data/db/cleaner/numericDirectory.js';
import { queueCleanerDatabaseImport } from '../../../data/db/cleaner/d1Pipeline.js';
import { loadCleanerTimezoneMapping } from './timezoneMapping.js';
import { cleanCleanerInputs, buildCleanerReviewSummary } from './remoteTransform.js';
import { sendApprovedNewSheetNotification } from './notification.js';

export const LYNX_CLEANER_PREFIX = '/v1/coe/lynx-cleaner/';
export const LYNX_CLEANER_QUEUE_TYPE = 'LYNX_CLEANER_TRANSFORM';
export const LYNX_CLEANER_MAX_FILE_BYTES = 10 * 1024 * 1024;
const R2_ROOT = 'cleaner/lynx/';
const JOB_ID = /^lynx-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FILE_EXT = /\.(xlsx|xls|xlsm|csv|tsv)$/i;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const reply = (body, status = 200, headers = {}) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers }
});
const clean = value => String(value ?? '').trim();
const positive = value => Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const key = (jobId, name) => R2_ROOT + jobId + '/' + name;
const safeMessage = error => String(error instanceof Error ? error.message : error || 'Unknown Cleaner error').replace(/\s+/g, ' ').slice(0, 500);

function equal(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length < 32 || b.length < 32 || a.length > 256 || b.length > 256) return false;
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

function canonicalScope(env) {
  return String(env.CHUCK_CANONICAL_COE_SCOPE_ENABLED || '').toLowerCase() === 'true' ||
    String(env.CHUCK_CANONICAL_OPS_READS_ENABLED || '').toLowerCase() === 'true';
}

/** The verified COE employee behind a live LYNX session. Super Admin alone is
 * not enough: the Cleaner only cleans for clients the person is the COE of. */
export async function resolveLynxCleanerActor(env, sessionHash, now = Date.now()) {
  if (typeof sessionHash !== 'string' || !/^[a-f0-9]{64}$/.test(sessionHash) || !env.CHUCK_DATA_DB?.prepare) return null;
  const row = await env.CHUCK_DATA_DB.prepare(
    'SELECT i.slack_member_id, u.user_id, COALESCE(NULLIF(trim(p.name),\'\'), u.display_name) AS name, p.role ' +
    'FROM lynx_otp_sessions s JOIN lynx_otp_identities i ON i.public_id=s.public_id ' +
    'JOIN org_people p ON p.member_id=i.slack_member_id ' +
    'JOIN user_registry u ON u.slack_member_id=i.slack_member_id ' +
    'WHERE s.token_hash=? AND s.revoked_ms IS NULL AND s.created_ms<=? AND s.idle_expires_ms>? AND s.absolute_expires_ms>? ' +
    'AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 ' +
    'AND p.active=1 AND u.operational_active=1 AND u.user_id>0 AND p.role=u.primary_role_code AND p.team=u.operational_team ' +
    "AND p.team='COE' AND p.role IN ('COE','COE_ATL','COE_TL') LIMIT 1"
  ).bind(sessionHash, now, now, now).first();
  if (row && clean(row.slack_member_id) && positive(row.user_id)) {
    return { slackMemberId: clean(row.slack_member_id), userId: Number(row.user_id), name: clean(row.name), role: clean(row.role), superAdmin: false };
  }
  // Verified Super Admin (Karan 22 Dec 2026): same grants LYNX checks for Super Admin, approved Slack IDs only.
  const admin = await env.CHUCK_DATA_DB.prepare(
    'SELECT i.slack_member_id, u.user_id, COALESCE(NULLIF(trim(p.name),\'\'), u.display_name) AS name ' +
    'FROM lynx_otp_sessions s JOIN lynx_otp_identities i ON i.public_id=s.public_id ' +
    'JOIN lynx_admin_full_grants g ON g.public_id=i.public_id AND g.revoked_at_utc IS NULL ' +
    "JOIN lynx_otp_access_grants ag ON ag.public_id=i.public_id AND ag.permission='lynx.admin' AND ag.revoked_at_utc IS NULL " +
    'JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1 ' +
    'JOIN user_registry u ON u.slack_member_id=i.slack_member_id AND u.operational_active=1 ' +
    'WHERE s.token_hash=? AND s.revoked_ms IS NULL AND s.created_ms<=? AND s.idle_expires_ms>? AND s.absolute_expires_ms>? ' +
    "AND i.active=1 AND i.verified_at_utc IS NOT NULL AND length(trim(i.verified_by))>0 AND i.role<>'management' " +
    'AND i.slack_member_id IN (' + SUPER_ADMIN_SLACK_IDS.map(() => '?').join(',') + ') LIMIT 1'
  ).bind(sessionHash, now, now, now, ...SUPER_ADMIN_SLACK_IDS).first();
  if (!admin || !clean(admin.slack_member_id) || !positive(admin.user_id)) return null;
  return { slackMemberId: clean(admin.slack_member_id), userId: Number(admin.user_id), name: clean(admin.name), role: 'SUPER_ADMIN', superAdmin: true };
}

export async function listLynxCleanerClients(env, actor) {
  if (actor.superAdmin) {
    const all = (await env.CHUCK_DATA_DB.prepare(canonicalScope(env)
      ? "SELECT DISTINCT c.client_id, c.account_key AS account, COALESCE(NULLIF(trim(c.display_name),''), c.account_key) AS name FROM client_registry c WHERE c.operational_active=1 AND EXISTS(SELECT 1 FROM v_canonical_coe_scope_current s WHERE s.client_id=c.client_id) ORDER BY lower(name) LIMIT 500"
      : "SELECT DISTINCT c.client_id, c.account_key AS account, COALESCE(NULLIF(trim(c.display_name),''), c.account_key) AS name FROM client_registry c WHERE c.operational_active=1 AND EXISTS(SELECT 1 FROM account_team_mapping a WHERE a.active=1 AND a.account=c.account_key AND trim(coalesce(a.coe_member_id,''))<>'') ORDER BY lower(name) LIMIT 500"
    ).all()).results || [];
    return all.filter(r => positive(r.client_id) && clean(r.account)).map(r => ({ clientId: Number(r.client_id), account: clean(r.account), name: clean(r.name) }));
  }
  const sql = canonicalScope(env)
    ? 'SELECT s.client_id, s.account, COALESCE(NULLIF(trim(c.display_name),\'\'), s.account) AS name ' +
      'FROM v_canonical_coe_scope_current s JOIN client_registry c ON c.client_id=s.client_id ' +
      'WHERE s.slack_member_id=? ORDER BY lower(name) LIMIT 200'
    : 'SELECT cr.client_id, a.account, COALESCE(NULLIF(trim(cr.display_name),\'\'), a.account) AS name ' +
      'FROM account_team_mapping a JOIN client_registry cr ON cr.account_key=a.account ' +
      'WHERE a.active=1 AND a.coe_member_id=? ORDER BY lower(name) LIMIT 200';
  const rows = (await env.CHUCK_DATA_DB.prepare(sql).bind(actor.slackMemberId).all()).results || [];
  const seen = new Set();
  return rows.filter(r => positive(r.client_id) && clean(r.account) && !seen.has(Number(r.client_id)) && seen.add(Number(r.client_id)))
    .map(r => ({ clientId: Number(r.client_id), account: clean(r.account), name: clean(r.name) }));
}

export async function readLynxCleanerJob(env, jobId) { return readJob(env, jobId); }
const CALL_REASON = {
  'removed/no_usable_phone': 'no phone', 'removed/invalid_phone': 'phone not valid', 'removed/approved_dedupe': 'duplicate call row'
};
const EMAIL_REASON = {
  'removed/emailSkippedNoEmail': 'no email', 'removed/emailSkippedBadEmailFormat': 'email not valid',
  'removed/emailSkippedInvalidValidation': 'email marked invalid', 'removed/emailSkippedMissingOrZeroScore': 'email has no Seamless score',
  'removed/emailSkippedBelowThreshold': 'email score below the email %', 'removed/approved_dedupe': 'duplicate email', 'removed/not_eligible': 'email not eligible'
};
/** LYNX only: how every input row was used, from the Cleaner's own row audit. The Slack
 * Cleaner's summary, files and messages are untouched. */
export function cleanerRowAccounting(result, summary) {
  const audit = Array.isArray(result?.rowAudit) ? result.rowAudit : [];
  const reasons = new Map(), emailNotUsed = new Map();
  let kept = 0;
  for (const a of audit) {
    const emailReason = EMAIL_REASON[a.emailDisposition] || (String(a.emailDisposition || '').startsWith('removed/') ? String(a.emailDisposition).slice(8) : null);
    if (emailReason) emailNotUsed.set(emailReason, (emailNotUsed.get(emailReason) || 0) + 1);
    if (a.retained) { kept += 1; continue; }
    const call = CALL_REASON[a.callDisposition] || String(a.callDisposition || 'not used').replace(/^removed\//, '');
    const label = `${call} and ${emailReason || 'email not used'}`;
    reasons.set(label, (reasons.get(label) || 0) + 1);
  }
  const sorted = m => [...m].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
  return {
    inputRows: audit.length, keptRows: kept, droppedRows: audit.length - kept,
    dropped: sorted(reasons), emailNotUsed: sorted(emailNotUsed),
    removedAfter: { qbo: Number(summary?.qboRemoved || 0), wrongNumbers: Number(summary?.wrongNumbersRemoved || 0), undeliveredEmails: Number(summary?.undeliveredEmailsRemoved || 0) },
    callRows: Number(summary?.callRows || 0), emailRows: Number(summary?.emailRows || 0)
  };
}

async function readJob(env, jobId) {
  if (!JOB_ID.test(jobId)) return null;
  const object = await env.CHUCK_COE_CV_R2.get(key(jobId, 'job.json'));
  return object ? JSON.parse(await object.text()) : null;
}
async function writeJob(env, job) {
  await env.CHUCK_COE_CV_R2.put(key(job.jobId, 'job.json'), JSON.stringify(job), { httpMetadata: { contentType: 'application/json' } });
  return job;
}
function publicJob(job, imported = null) {
  return {
    jobId: job.jobId, status: job.status, createdAt: job.createdAt, updatedAt: job.updatedAt,
    clientId: job.runSettings.clientId, client: job.runSettings.client,
    emailPercentage: job.runSettings.emailPercentage, manufacturingProcess: job.runSettings.manufacturingProcess,
    rawFileName: job.rawFileName, mappingFileName: job.mappingFileName,
    summary: job.summary || null, rowAccounting: job.rowAccounting || null, error: job.error || '',
    notificationSent: job.notificationSent === true, databaseQueued: job.databaseQueued === true,
    import: imported
  };
}
export async function lynxCleanerImportState(env, jobId) { return importState(env, jobId); }
async function importState(env, jobId) {
  if (!env.COE_CLEANER_DB?.prepare) return null;
  const row = await env.COE_CLEANER_DB.prepare(
    'SELECT stage, status, canonical_workbook_id, total_rows FROM coe_workbooks WHERE workbook_id=? LIMIT 1'
  ).bind(jobId).first().catch(() => null);
  return row ? { stage: clean(row.stage), status: clean(row.status), canonicalWorkbookId: positive(row.canonical_workbook_id), totalRows: Number(row.total_rows || 0) } : null;
}

function fileField(form, name) {
  const file = form.get(name);
  if (!file || typeof file !== 'object' || typeof file.arrayBuffer !== 'function') throw new Error(`Attach the ${name === 'raw' ? 'RAW' : 'AI Domain Mapping'} file.`);
  const filename = clean(file.name).slice(0, 200);
  if (!FILE_EXT.test(filename)) throw new Error('Use .xlsx, .xls, .xlsm, .csv or .tsv files.');
  if (!(file.size > 0) || file.size > LYNX_CLEANER_MAX_FILE_BYTES) throw new Error('Each file must be between 1 byte and 10 MB.');
  return { file, filename };
}

async function start(request, env, actor) {
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('multipart/form-data')) return reply({ ok: false, error: 'Multipart upload required.' }, 415);
  if (Number(request.headers.get('content-length') || 0) > 2 * LYNX_CLEANER_MAX_FILE_BYTES + 65536) return reply({ ok: false, error: 'Upload too large.' }, 413);
  const form = await request.formData();
  let raw, mapping;
  try { raw = fileField(form, 'raw'); mapping = fileField(form, 'mapping'); }
  catch (error) { return reply({ ok: false, error: safeMessage(error) }, 400); }
  const clientId = positive(form.get('clientId'));
  const emailPercentage = clean(form.get('emailPercentage'));
  const manufacturingProcess = clean(form.get('manufacturingProcess')).slice(0, 200);
  const pct = Number(emailPercentage.replace(/%$/, ''));
  if (!clientId || !manufacturingProcess || emailPercentage === '' || !Number.isFinite(pct) || pct < 0 || pct > 100) {
    return reply({ ok: false, error: 'Client, email percentage (0-100) and manufacturing process are required.' }, 400);
  }
  const client = (await listLynxCleanerClients(env, actor)).find(c => c.clientId === clientId);
  if (!client) return reply({ ok: false, error: 'You are not the assigned COE for this client.' }, 403);
  const verified = await verifyCleanerOperationIdentity(env, {
    requesterSlackMemberId: actor.slackMemberId, clientAccount: client.account, requesterUserId: actor.userId, clientId,
    allowSuperAdmin: actor.superAdmin === true
  });
  const jobId = 'lynx-' + crypto.randomUUID();
  const now = new Date().toISOString();
  const ext = name => name.match(FILE_EXT)[1].toLowerCase();
  await env.CHUCK_COE_CV_R2.put(key(jobId, 'raw.' + ext(raw.filename)), await raw.file.arrayBuffer(), { customMetadata: { originalName: raw.filename } });
  await env.CHUCK_COE_CV_R2.put(key(jobId, 'mapping.' + ext(mapping.filename)), await mapping.file.arrayBuffer(), { customMetadata: { originalName: mapping.filename } });
  const job = await writeJob(env, {
    jobId, status: 'QUEUED', createdAt: now, updatedAt: now,
    owner: { slackMemberId: actor.slackMemberId, userId: actor.userId, name: actor.name, superAdmin: actor.superAdmin === true },
    rawFileName: raw.filename, rawKey: key(jobId, 'raw.' + ext(raw.filename)),
    mappingFileName: mapping.filename, mappingKey: key(jobId, 'mapping.' + ext(mapping.filename)),
    runSettings: {
      client: verified?.clientAccount || client.account,
      clientId: verified?.clientId ?? clientId,
      requesterUserId: verified?.requesterUserId ?? actor.userId,
      emailPercentage, manufacturingProcess
    }
  });
  await env.COE_CLEANER_PIPELINE.send({ type: LYNX_CLEANER_QUEUE_TYPE, jobId });
  return reply({ ok: true, job: publicJob(job) });
}

export async function handleLynxCleanerQueueMessage(message, env) {
  const jobId = clean(message?.jobId);
  const job = await readJob(env, jobId);
  if (!job) throw Object.assign(new Error('LYNX Cleaner job not found.'), { permanent: true });
  if (job.status !== 'QUEUED') return { ok: true, jobId, skipped: job.status };
  const save = patch => writeJob(env, { ...job, ...patch, updatedAt: new Date().toISOString() });
  try {
    const verified = await verifyCleanerOperationIdentity(env, {
      requesterSlackMemberId: job.owner.slackMemberId,
      clientAccount: job.runSettings.client,
      requesterUserId: job.runSettings.requesterUserId,
      clientId: job.runSettings.clientId,
      allowSuperAdmin: job.owner.superAdmin === true
    });
    if (verified) job.runSettings = { ...job.runSettings, client: verified.clientAccount, clientId: verified.clientId, requesterUserId: verified.requesterUserId };
    const [rawObject, mappingObject, timezoneMapping] = await Promise.all([
      env.CHUCK_COE_CV_R2.get(job.rawKey), env.CHUCK_COE_CV_R2.get(job.mappingKey), loadCleanerTimezoneMapping(env)
    ]);
    if (!rawObject || !mappingObject) throw new Error('Uploaded files are no longer available. Upload them again.');
    const cleanerJob = {
      jobId, userId: job.owner.slackMemberId, requesterName: job.owner.name,
      runSettings: job.runSettings, existingWorkbookNames: [], startedAt: job.createdAt
    };
    const result = await cleanCleanerInputs(env, cleanerJob, {
      rawFileData: new Uint8Array(await rawObject.arrayBuffer()), rawFileName: job.rawFileName,
      mappingFileData: new Uint8Array(await mappingObject.arrayBuffer()), mappingFileName: job.mappingFileName,
      timezoneMapping
    });
    const summary = buildCleanerReviewSummary(cleanerJob, result, timezoneMapping);
    const rowAccounting = cleanerRowAccounting(result, summary);
    await env.CHUCK_COE_CV_R2.put(key(jobId, 'output.xlsx'), result.workbookBytes, { httpMetadata: { contentType: XLSX_TYPE }, customMetadata: { filename: result.workbookFileName } });
    await env.CHUCK_COE_CV_R2.put(key(jobId, 'output.csv'), result.csvBytes, { httpMetadata: { contentType: 'text/csv; charset=utf-8' }, customMetadata: { filename: result.csvFileName } });
    await save({ status: 'READY', summary, rowAccounting, timezoneMappingSource: timezoneMapping.source || 'bundled' });
    return { ok: true, jobId };
  } catch (error) {
    console.error('LYNX Cleaner transform failed:', safeMessage(error));
    await save({ status: 'FAILED', error: safeMessage(error) });
    return { ok: false, jobId, error: safeMessage(error) };
  }
}

/** Posts the finished clean to #new_sheet and queues its COE database import, each at most
 * once per job (the flags make a retry safe). Shared by the Cleaner's save and contact-list Submit. */
export async function submitLynxCleanerJob(env, job) {
  if (!['READY', 'SAVED'].includes(job?.status) || !job.summary) throw Object.assign(new Error('Only a finished clean can be saved.'), { status: 409 });
  let current = job;
  if (!current.notificationSent) {
    await sendApprovedNewSheetNotification(env, { ...current.summary, status: 'Complete' });
    current = await writeJob(env, { ...current, notificationSent: true, notificationSentAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  }
  if (!current.databaseQueued) {
    const result = await queueCleanerDatabaseImport({
      context: { env, userId: current.owner.slackMemberId },
      session: {
        userId: current.owner.slackMemberId,
        reviewNonce: current.jobId,
        reviewCsvFile: { id: 'r2', name: current.summary.csvFileName },
        reviewCsvR2Key: key(current.jobId, 'output.csv'),
        reviewSummary: { callRows: current.summary.callRows, csvFileName: current.summary.csvFileName },
        selectedClient: { clientAccount: current.runSettings.client, requesterUserId: current.runSettings.requesterUserId, clientId: current.runSettings.clientId, ...(current.owner.superAdmin === true ? { superAdmin: true } : {}) }
      }
    });
    current = await writeJob(env, { ...current, status: 'SAVED', databaseQueued: Boolean(result?.queued || result?.alreadyQueued || result?.alreadyCompleted), updatedAt: new Date().toISOString() });
  }
  return current;
}
async function saveJob(env, job) {
  let current;
  try { current = await submitLynxCleanerJob(env, job); }
  catch (error) { if (error?.status === 409) return reply({ ok: false, error: error.message }, 409); throw error; }
  return reply({ ok: true, job: publicJob(current, await importState(env, current.jobId)) });
}

export async function serveLynxCleaner(request, env) {
  if (!equal(request.headers.get('x-chuck-insights-token'), env.CHUCK_QBO_INSIGHTS_TOKEN)) return reply({ ok: false, error: 'Not found' }, 404);
  if (!env.CHUCK_COE_CV_R2?.put || !env.COE_CLEANER_PIPELINE?.send || !env.CHUCK_DATA_DB?.prepare) return reply({ ok: false, error: 'Cleaner unavailable' }, 503);
  const url = new URL(request.url), action = url.pathname.slice(LYNX_CLEANER_PREFIX.length);
  try {
    const actor = await resolveLynxCleanerActor(env, clean(request.headers.get('x-lynx-session-hash')));
    if (!actor) return reply({ ok: false, error: 'Verified COE team member required' }, 403);
    if (action === 'options' && request.method === 'GET') {
      return reply({ ok: true, requesterName: actor.name, maxFileBytes: LYNX_CLEANER_MAX_FILE_BYTES, clients: await listLynxCleanerClients(env, actor) });
    }
    if (action === 'start' && request.method === 'POST') return await start(request, env, actor);
    const jobId = clean(url.searchParams.get('job'));
    const job = await readJob(env, jobId);
    if (!job || job.owner?.slackMemberId !== actor.slackMemberId) return reply({ ok: false, error: 'Cleaner job not found' }, 404);
    if (action === 'status' && request.method === 'GET') return reply({ ok: true, job: publicJob(job, await importState(env, jobId)) });
    if (action === 'file' && request.method === 'GET') {
      const kind = url.searchParams.get('kind');
      if (!['xlsx', 'csv'].includes(kind) || !['READY', 'SAVED'].includes(job.status)) return reply({ ok: false, error: 'File not available' }, 404);
      const object = await env.CHUCK_COE_CV_R2.get(key(jobId, 'output.' + kind));
      if (!object) return reply({ ok: false, error: 'File not available' }, 404);
      const filename = clean(object.customMetadata?.filename) || (kind === 'xlsx' ? job.summary?.workbookFileName : job.summary?.csvFileName) || 'cleaned.' + kind;
      return new Response(object.body, { headers: {
        'Content-Type': kind === 'xlsx' ? XLSX_TYPE : 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="' + filename.replace(/[^A-Za-z0-9._() -]/g, '_') + '"',
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'
      } });
    }
    if (action === 'save' && request.method === 'POST') return await saveJob(env, job);
    return reply({ ok: false, error: 'Not found' }, 404);
  } catch (error) {
    console.error('LYNX Cleaner request failed:', safeMessage(error));
    return reply({ ok: false, error: safeMessage(error) }, 500);
  }
}
