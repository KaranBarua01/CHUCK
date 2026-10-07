import { normalizeContactEmail } from '../../../features/coe/data/contactIdentity.js';
import { reconcileRemovalGridFlags } from '../../../features/coe/data/removalGrid.js';
import { createCoeDataJob, reserveCoeWriteBudget, reserveCoeReadBudget, updateCoeDataJob, completeCoeDataJob, failCoeDataJob } from '../../../features/coe/data/jobStore.js';
import { sendCoeDataJobAuditDm } from '../../../features/coe/data/auditDm.js';

export async function previewOutreachUpdate(env, rows = [], mapping = {}, type = 'email') {
  const emails = uniqueEmails(rows, mapping.email);
  const master = await loadMaster(env, emails);
  let invalidRows = 0;
  let matchedRows = 0;
  let changedRows = 0;
  let unchangedRows = 0;
  let unmatchedRows = 0;

  for (const row of rows) {
    const email = normalizeContactEmail(row?.[mapping.email]);
    if (!email) {
      invalidRows++;
      continue;
    }
    const match = master.get(email);
    if (!match) {
      unmatchedRows++;
      continue;
    }
    matchedRows++;
    const incoming = clean(row?.[mapping.status]);
    const stored = clean(type === 'call' ? match.call_outcome : match.email_delivery);
    if (norm(incoming) === norm(stored)) unchangedRows++;
    else changedRows++;
  }

  const needsRemovalGrid = type === 'email' || callUnusableSet(env).size > 0;
  const removalGridWriteBudget = needsRemovalGrid ? emails.length : 0;
  const estimatedWrites = changedRows + unmatchedRows + removalGridWriteBudget + 2;
  const estimatedReads = emails.length + master.size + (needsRemovalGrid ? emails.length : 0);

  return {
    totalRows: rows.length,
    validEmailRows: emails.length,
    invalidRows,
    matchedRows,
    changedRows,
    unchangedRows,
    unmatchedRows,
    estimatedWrites,
    estimatedReads
  };
}

export async function applyEmailOutreachBatch(env, rows = [], mapping = {}) {
  const master = await loadMaster(env, uniqueEmails(rows, mapping.email));
  let updatedRows = 0;
  let unchangedRows = 0;
  let unmatchedRows = 0;
  let invalidRows = 0;
  let unusableWrites = 0;

  for (const row of rows) {
    const email = normalizeContactEmail(row?.[mapping.email]);
    if (!email) {
      invalidRows++;
      continue;
    }

    const status = clean(row?.[mapping.status]);
    const contactName = contactNameOf(row, mapping);
    const phone = clean(row?.[mapping.phone]);
    const ext = clean(row?.[mapping.extension]);
    const match = master.get(email);

    if (match) {
      if (norm(match.email_delivery) === norm(status)) {
        unchangedRows++;
      } else {
        await env.CHUCK_DATA_DB
          .prepare(`UPDATE COE_MASTER
            SET email_delivery=?
            WHERE LOWER(TRIM(email_id))=?
              AND COALESCE(TRIM(email_delivery),'')<>?`)
          .bind(status, email, status)
          .run();
        updatedRows++;
        match.email_delivery = status;
      }
    } else {
      await upsertEmailNa(env, { contactName, email, phone, ext, status });
      unmatchedRows++;
    }

    const grid = await reconcileRemovalGridFlags(requireInj(env), email, {
      undelivered: isHardBounce(status)
    });
    unusableWrites += Number(grid?.writes || 0);
  }

  return { updatedRows, unchangedRows, unmatchedRows, invalidRows, unusableWrites, processedRows: rows.length };
}

export async function applyCallOutreachBatch(env, rows = [], mapping = {}) {
  const master = await loadMaster(env, uniqueEmails(rows, mapping.email));
  const unusableSet = callUnusableSet(env);
  let updatedRows = 0;
  let unchangedRows = 0;
  let unmatchedRows = 0;
  let invalidRows = 0;
  let unusableWrites = 0;

  for (const row of rows) {
    const email = normalizeContactEmail(row?.[mapping.email]);
    if (!email) {
      invalidRows++;
      continue;
    }

    const status = clean(row?.[mapping.status]);
    const contactName = contactNameOf(row, mapping);
    const phone = clean(row?.[mapping.phone]);
    const ext = clean(row?.[mapping.extension]);
    const match = master.get(email);

    if (match) {
      if (norm(match.call_outcome) === norm(status)) {
        unchangedRows++;
      } else {
        await env.CHUCK_DATA_DB
          .prepare(`UPDATE COE_MASTER
            SET call_outcome=?
            WHERE LOWER(TRIM(email_id))=?
              AND COALESCE(TRIM(call_outcome),'')<>?`)
          .bind(status, email, status)
          .run();
        updatedRows++;
        match.call_outcome = status;
      }
    } else {
      await upsertContactNa(env, { contactName, email, phone, ext, status });
      unmatchedRows++;
    }

    if (unusableSet.size) {
      const grid = await reconcileRemovalGridFlags(requireInj(env), email, {
        unusable: unusableSet.has(norm(status))
      });
      unusableWrites += Number(grid?.writes || 0);
    }
  }

  return { updatedRows, unchangedRows, unmatchedRows, invalidRows, unusableWrites, processedRows: rows.length };
}

export async function reconcileUnusableForMaster(env, { email, emailDelivery, callOutcome } = {}) {
  const normalizedEmail = normalizeContactEmail(email);
  if (!normalizedEmail) return { emailWrites: 0, callWrites: 0, gridWrites: 0 };

  const flags = {};
  if (clean(emailDelivery)) flags.undelivered = isHardBounce(emailDelivery);

  const unusableSet = callUnusableSet(env);
  if (clean(callOutcome) && unusableSet.size) {
    flags.unusable = unusableSet.has(norm(callOutcome));
  }

  if (!Object.keys(flags).length) {
    return { emailWrites: 0, callWrites: 0, gridWrites: 0 };
  }

  const result = await reconcileRemovalGridFlags(requireInj(env), normalizedEmail, flags);
  const writes = Number(result?.writes || 0);
  return {
    emailWrites: Object.prototype.hasOwnProperty.call(flags, 'undelivered') ? writes : 0,
    callWrites: Object.prototype.hasOwnProperty.call(flags, 'unusable') ? writes : 0,
    gridWrites: writes
  };
}

export async function handleAuthorizedOutreachJob(message, env) {
  const payload = message.payload || {};
  const preview = message.preview || {};
  const metadata = message.metadata || {};
  const jobId = metadata.jobId || `#COE_Data_Upsert_${new Date().toISOString().slice(0, 10)}_outreach`;

  await createCoeDataJob(env, {
    job_id: jobId,
    command: 'OUTREACH_UPDATE',
    requester_slack_id: message.userId,
    source_file: payload.fileRef?.name || '',
    total_rows: preview.totalRows || payload.totalRows || 0,
    matched_rows: preview.matchedRows || 0,
    updated_rows: preview.changedRows || 0,
    skipped_rows: (preview.unchangedRows || 0) + (preview.invalidRows || 0),
    estimated_write_units: preview.estimatedWrites || 0,
    estimated_read_units: preview.estimatedReads || 0,
    total_batches: Math.ceil((preview.totalRows || 0) / batchSize(env)),
    status: 'AUTHORIZED'
  });

  const budget = await reserveCoeWriteBudget(env, { jobId, estimatedWrites: preview.estimatedWrites || 0 });
  if (!budget.allowed) {
    await failCoeDataJob(env, jobId, 'COE daily write budget would exceed the hard limit.');
    throw permanent('COE daily write budget would exceed the hard limit.');
  }

  const readBudget = await reserveCoeReadBudget(env, { jobId, estimatedReads: preview.estimatedReads || 0 });
  if (!readBudget.allowed) {
    await failCoeDataJob(env, jobId, 'COE daily read budget would exceed the 4M engineering ceiling.');
    throw permanent('COE daily read budget would exceed the 4M engineering ceiling.');
  }

  await env.COE_CLEANER_PIPELINE.send({
    type: 'OUTREACH_BATCH',
    jobId,
    pendingId: message.pendingId,
    userId: message.userId,
    payload,
    startOffset: 0,
    totalRows: preview.totalRows || payload.totalRows || 0
  });
  await updateCoeDataJob(env, jobId, { status: 'PROCESSING' });
  return { queued: true, jobId };
}

export async function handleOutreachBatchMessage(message, env) {
  const payload = message.payload || {};
  const { downloadSlackFile } = await import('../../../integrations/slack/client.js');
  const downloaded = await downloadSlackFile(env.SLACK_BOT_TOKEN, payload.fileRef);
  const { readOutreachRows } = await import('../../../features/coe/outreachUpdate.js');
  const parsed = readOutreachRows({
    fileData: downloaded.fileData,
    fileName: downloaded.fileName || payload.fileRef?.name
  });

  const size = batchSize(env);
  const start = Math.max(0, Number(message.startOffset || 0));
  const slice = parsed.rows.slice(start, start + size);
  const result = payload.type === 'call'
    ? await applyCallOutreachBatch(env, slice, payload.mapping)
    : await applyEmailOutreachBatch(env, slice, payload.mapping);

  const job = await getJob(env, message.jobId);
  const completed = Math.min(parsed.rows.length, start + slice.length);
  const batchNo = Math.ceil(completed / size);

  await updateCoeDataJob(env, message.jobId, {
    updated_rows: Number(job?.updated_rows || 0) + result.updatedRows,
    skipped_rows: Number(job?.skipped_rows || 0) + result.unchangedRows + result.invalidRows,
    inserted_rows: Number(job?.inserted_rows || 0) + result.unmatchedRows,
    completed_batches: batchNo,
    status: completed >= parsed.rows.length ? 'COMPLETED' : 'PROCESSING',
    completed_at: completed >= parsed.rows.length ? new Date().toISOString() : ''
  });

  if (completed < parsed.rows.length) {
    await env.COE_CLEANER_PIPELINE.send({ ...message, type: 'OUTREACH_BATCH', startOffset: completed });
  } else {
    const final = await getJob(env, message.jobId);
    await sendCoeDataJobAuditDm(env, final).catch(() => {});
  }

  return { ...result, start, completed };
}

async function getJob(env, id) {
  return env.COE_CLEANER_DB.prepare('SELECT * FROM coe_data_jobs WHERE job_id=?').bind(id).first();
}

async function loadMaster(env, emails) {
  const db = requireInj(env);
  const out = new Map();
  for (const chunk of chunks(emails, 80)) {
    if (!chunk.length) continue;
    const result = await db
      .prepare(`SELECT id,email_id,email_delivery,call_outcome
        FROM COE_MASTER
        WHERE LOWER(TRIM(email_id)) IN (${chunk.map(() => '?').join(',')})`)
      .bind(...chunk)
      .all();

    for (const row of rowsOf(result)) {
      const email = normalizeContactEmail(row.email_id);
      if (email && !out.has(email)) out.set(email, row);
    }
  }
  return out;
}

async function upsertEmailNa(env, { contactName, email, phone, ext, status }) {
  const db = requireInj(env);
  const found = await db
    .prepare('SELECT id FROM Email_NA_DB WHERE LOWER(TRIM("Email Address"))=? ORDER BY id DESC LIMIT 1')
    .bind(email)
    .first();

  if (found) {
    await db
      .prepare('UPDATE Email_NA_DB SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Email Delivery"=? WHERE id=?')
      .bind(contactName, phone, ext, status, found.id)
      .run();
  } else {
    await db
      .prepare('INSERT INTO Email_NA_DB("Contact Name","Email Address","Contact Phone","Extension","Email Delivery",created_at) VALUES(?,?,?,?,?,?)')
      .bind(contactName, email, phone, ext, status, new Date().toISOString())
      .run();
  }
}

async function upsertContactNa(env, { contactName, email, phone, ext, status }) {
  const db = requireInj(env);
  const found = await db
    .prepare('SELECT id FROM Contact_NA_DB WHERE LOWER(TRIM("Email Address"))=? ORDER BY id DESC LIMIT 1')
    .bind(email)
    .first();

  if (found) {
    await db
      .prepare('UPDATE Contact_NA_DB SET "Contact Name"=?,"Contact Phone"=?,"Extension"=?,"Call Outcome"=? WHERE id=?')
      .bind(contactName, phone, ext, status, found.id)
      .run();
  } else {
    await db
      .prepare('INSERT INTO Contact_NA_DB("Contact Name","Email Address","Contact Phone","Extension","Call Outcome",created_at) VALUES(?,?,?,?,?,?)')
      .bind(contactName, email, phone, ext, status, new Date().toISOString())
      .run();
  }
}

function contactNameOf(row, mapping) {
  const direct = mapping.contactName >= 0 ? clean(row[mapping.contactName]) : '';
  if (direct) return direct;
  return [
    mapping.firstName >= 0 ? clean(row[mapping.firstName]) : '',
    mapping.lastName >= 0 ? clean(row[mapping.lastName]) : ''
  ].filter(Boolean).join(' ');
}

function callUnusableSet(env) {
  return new Set(String(env?.COE_UNUSABLE_CALL_OUTCOMES || '').split(',').map(norm).filter(Boolean));
}

function isHardBounce(value) {
  return norm(value) === 'hard bounce';
}

function uniqueEmails(rows, index) {
  return [...new Set((rows || []).map(row => normalizeContactEmail(row?.[index])).filter(Boolean))];
}

function chunks(values, size) {
  const out = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
}

function rowsOf(result) {
  return Array.isArray(result) ? result : (result?.results || []);
}

function clean(value) {
  return String(value ?? '').trim();
}

function norm(value) {
  return clean(value).toLowerCase();
}

function requireInj(env) {
  if (!env?.CHUCK_DATA_DB) throw new Error('CHUCK_DATA_DB is required.');
  return env.CHUCK_DATA_DB;
}

function batchSize(env) {
  const value = Number.parseInt(String(env?.COE_DATA_BATCH_SIZE || 1000), 10);
  return Number.isFinite(value) && value > 0 ? value : 1000;
}

function permanent(message) {
  const error = new Error(message);
  error.permanent = true;
  return error;
}
