// ======================================================
// CHUCK COE CLEANER - D1 HISTORICAL CONTACT PIPELINE
// ======================================================
// Source contracts:
// 1) Cleaner-generated CALL_DATA CSV after owner approval.
// 2) Already-cleaned historical XLSX uploaded through DB_Upsert.
// Both paths converge on the same append -> normalize/dedupe -> completion pipeline.
// ======================================================

import {
  downloadSlackFile,
  openSlackDM,
  postSlackMessage
} from "../../../integrations/slack/client.js";
import {
  normalizeContactEmail,
  isUsableContactEmail
} from "../../../features/coe/data/contactIdentity.js";
import { coeNumericDirectoryEnabled,verifyCleanerOperationIdentity,recordCoeWorkbookIdentity } from "./numericDirectory.js";
import { workbookIdsEnabled,fingerprintWorkbook,reserveCanonicalWorkbookId,findPossibleDuplicateWorkbook,createWorkbookImport } from "./workbookIds.js";

export { normalizeContactEmail, isUsableContactEmail };

const DEFAULT_APPEND_BATCH_SIZE = 20;
const DEFAULT_DEDUPE_BATCH_SIZE = 8;
const DEFAULT_MESSAGE_RETRY_LIMIT = 4;
const MAX_QUEUE_BATCH_BYTES = 220000;
const MAX_QUEUE_BATCH_MESSAGES = 80;

const BRIDGE_FIELDS = Object.freeze([
  "company_name",
  "industry",
  "first_name",
  "last_name",
  "job_title",
  "contact_phone",
  "extension",
  "company_phone",
  "linkedin_url",
  "company_domain_name",
  "state",
  "country",
  "time_zone",
  "client",
  "tags",
  "product"
]);

const COLUMN_MAP = Object.freeze({
  company_name: "Company Name",
  industry: "Industry",
  first_name: "First Name",
  last_name: "Last Name",
  email_id: "Email ID",
  job_title: "Job Title",
  contact_phone: "Contact Phone",
  extension: "Extension",
  company_phone: "Company Phone",
  linkedin_url: "LinkedIn URL",
  company_domain_name: "Company Domain Name",
  state: "State",
  country: "Country",
  time_zone: "Time zone",
  client: "Client",
  tags: "Tags",
  product: "Product"
});

const REQUIRED_CALL_HEADERS = Object.freeze(Object.values(COLUMN_MAP));

export class RetryableCleanerD1Error extends Error {
  constructor(message) {
    super(message);
    this.name = "RetryableCleanerD1Error";
    this.retryable = true;
  }
}

export function parseCallDataCsv(text) {
  const rows = parseCsv(String(text ?? ""));
  if (!rows.length) throw new Error("CALL_DATA CSV is empty.");

  const headers = rows[0].map(value => clean(value));
  const normalized = new Map(headers.map((header, index) => [normalizeHeader(header), index]));
  const missing = REQUIRED_CALL_HEADERS.filter(header => !normalized.has(normalizeHeader(header)));
  if (missing.length) throw new Error(`CALL_DATA CSV is missing required column(s): ${missing.join(", ")}.`);

  const dataRows = rows
    .slice(1)
    .filter(row => Array.isArray(row) && row.some(value => clean(value) !== ""));

  return { headers, rows: dataRows };
}

export function buildBridgeRecord({ workbookName, rowNumber, headers, row } = {}) {
  const sourceName = clean(workbookName);
  if (!sourceName) throw new Error("D1 bridge record requires workbook_name.");
  const sourceRowNumber = Math.max(2, Number(rowNumber || 2));
  const lookup = headerLookup(headers);
  const get = header => clean(row?.[lookup.get(normalizeHeader(header))] ?? "");

  return {
    bridge_id: buildBridgeId(sourceName, sourceRowNumber),
    workbook_name: sourceName,
    company_name: get(COLUMN_MAP.company_name),
    industry: get(COLUMN_MAP.industry),
    first_name: get(COLUMN_MAP.first_name),
    last_name: get(COLUMN_MAP.last_name),
    email_id: get(COLUMN_MAP.email_id),
    job_title: get(COLUMN_MAP.job_title),
    contact_phone: get(COLUMN_MAP.contact_phone),
    extension: get(COLUMN_MAP.extension),
    company_phone: get(COLUMN_MAP.company_phone),
    linkedin_url: get(COLUMN_MAP.linkedin_url),
    company_domain_name: get(COLUMN_MAP.company_domain_name),
    state: get(COLUMN_MAP.state),
    country: get(COLUMN_MAP.country),
    time_zone: get(COLUMN_MAP.time_zone),
    client: get(COLUMN_MAP.client),
    tags: get(COLUMN_MAP.tags),
    product: get(COLUMN_MAP.product),
    appearances: sourceName
  };
}

export async function queueCleanedWorkbookDatabaseImport({ context, fileRef, totalRows = 0, coeDataJobId = "" } = {}) {
  const env = context?.env || {};
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const workbookName = clean(fileRef?.name);
  const workbookOwner = clean(context?.userId || context?.actorId);
  const workbookFileId = clean(fileRef?.id);
  if (!workbookName || !workbookOwner || !workbookFileId) {
    throw new Error("DB_Upsert requires an already-cleaned workbook file and Slack owner.");
  }

  const workbookId = historicalWorkbookJobId(workbookName);
  const expectedRows = Math.max(0, Number(totalRows || 0));

  await createWorkbookImport(db,{workbookId,workbookName,workbookOwner,totalRows:expectedRows});

  const existing = await getWorkbookJob(db, workbookId);
  if (!existing) throw new Error("DB_Upsert D1 job could not be created.");
  if (existing.stage === "COMPLETED" && existing.status === "COMPLETED") {
    return { queued: false, alreadyCompleted: true, workbookId, workbookName };
  }
  if (["APPENDING", "DEDUPING"].includes(existing.stage) && existing.status === "PROCESSING") {
    return { queued: false, alreadyQueued: true, workbookId, workbookName };
  }

  await queue.send({
    type: "APPEND_PREPARE_WORKBOOK",
    workbookId,
    workbookName,
    ownerUserId: workbookOwner,
    coeDataJobId: clean(coeDataJobId),
    workbookFile: { id: workbookFileId, name: workbookName, ...(clean(fileRef?.r2Key) ? { r2Key: clean(fileRef.r2Key) } : {}) }
  });

  await db.prepare(`
    UPDATE coe_workbooks
    SET stage='APPENDING', status='PROCESSING', total_rows=?
    WHERE workbook_id=?
  `).bind(expectedRows, workbookId).run();

  return { queued: true, workbookId, workbookName, totalRows: expectedRows };
}

export async function queueCleanerDatabaseImport({ context, session } = {}) {
  const env = context?.env || {};
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const reviewCsvFile = session?.reviewCsvFile;

  // Backward compatibility: 3.9.90 review sessions created before this release
  // did not need a CSV reference for approval. Do not break their Bridge/#new_sheet
  // completion path just because they cannot be retroactively queued to D1.
  if (!reviewCsvFile?.id) {
    return { queued: false, legacySkipped: true, reason: "missing-review-csv" };
  }

  const workbookId = clean(session?.reviewNonce);
  const workbookName = clean(reviewCsvFile?.name || session?.reviewSummary?.csvFileName);
  const workbookOwner = clean(session?.userId || context?.userId);
  const totalRows = Math.max(0, Number(session?.reviewSummary?.callRows || 0));
  if (!workbookId || !workbookName || !workbookOwner) {
    throw new Error("Cleaner D1 import requires review nonce, CALL_DATA CSV name, and Slack owner.");
  }

  // A new Automation request includes selectedClient. Missing property is
  // allowed only for the backward-compatible pre-upgrade request contract.
  const selectedClient=coeNumericDirectoryEnabled(env)&&Object.hasOwn(session||{},"selectedClient")
    ? await verifyCleanerOperationIdentity(env,{
        requesterSlackMemberId:workbookOwner,
        clientAccount:session.selectedClient?.clientAccount,
        requesterUserId:session.selectedClient?.requesterUserId,
        clientId:session.selectedClient?.clientId,
        allowSuperAdmin:session.selectedClient?.superAdmin===true
      }) : null;

  await createWorkbookImport(db,{workbookId,workbookName,workbookOwner,totalRows:totalRows});

  const existing = await getWorkbookJob(db, workbookId);
  if (!existing) throw new Error("Cleaner D1 job could not be created.");
  if (existing.stage === "COMPLETED" && existing.status === "COMPLETED") {
    return { queued: false, alreadyCompleted: true, workbookId };
  }
  if (["APPENDING", "DEDUPING"].includes(existing.stage) && existing.status === "PROCESSING") {
    return { queued: false, alreadyQueued: true, workbookId };
  }

  await queue.send({
    type: "APPEND_PREPARE",
    workbookId,
    workbookName,
    ownerUserId: workbookOwner,
    ...(selectedClient?{selectedClient}:{}),
    ...(clean(session?.reviewCsvR2Key)?{csvR2Key:clean(session.reviewCsvR2Key)}:{}),
    csvFile: {
      id: clean(reviewCsvFile.id),
      name: workbookName
    }
  });

  await db.prepare(`
    UPDATE coe_workbooks
    SET stage='APPENDING', status='PROCESSING', total_rows=?
    WHERE workbook_id=?
  `).bind(totalRows, workbookId).run();

  return { queued: true, workbookId, workbookName, totalRows };
}

export async function handleCleanerDatabaseQueue(batch, env) {
  for (const message of batch?.messages || []) {
    try {
      await handleCleanerDatabaseQueueMessage(message.body, env);
      if (typeof message.ack === "function") message.ack();
    } catch (error) {
      const attempts = Math.max(1, Number(message?.attempts || 1));
      const retryLimit = positiveInteger(env?.CLEANER_D1_MESSAGE_RETRY_LIMIT, DEFAULT_MESSAGE_RETRY_LIMIT);
      const retryable = error?.permanent !== true && (error?.retryable === true || attempts < retryLimit);
      if (retryable && typeof message.retry === "function") {
        message.retry({ delaySeconds: Math.min(30, Math.max(1, 2 ** Math.min(attempts, 4))) });
        continue;
      }

      console.error("Cleaner D1 queue message failed permanently:", error);
      await markJobFailed(env, message?.body, error).catch(failure => {
        console.error("Cleaner D1 failed-job update also failed:", failure);
      });
      if (typeof message.ack === "function") message.ack();
    }
  }
}

export async function handleCleanerDatabaseQueueMessage(message, env) {
  const type = clean(message?.type).toUpperCase();
  if (type === 'CLEANER_TRANSFORM') {
    const { handleCleanerTransformQueueMessage } = await import('../../../features/coe/cleaner/remoteTransform.js');
    return handleCleanerTransformQueueMessage(message, env);
  }
  if (type === "LYNX_CONTACTS_STEP") {
    const { handleLynxContactsQueueMessage } = await import("../../../features/coe/contacts/lynxContacts.js");
    return handleLynxContactsQueueMessage(message, env);
  }
  if (type === "LYNX_CLEANER_TRANSFORM") {
    const { handleLynxCleanerQueueMessage } = await import("../../../features/coe/cleaner/lynxSource.js");
    return handleLynxCleanerQueueMessage(message, env);
  }
  if ([
    "AUTHORIZED_DB_UPSERT",
    "AUTHORIZED_OUTREACH_UPDATE",
    "AUTHORIZED_BRIDGE_TO_MASTER",
    "AUTHORIZED_COE_REUSE",
    "OUTREACH_BATCH",
    "BRIDGE_MASTER_BATCH",
    "BRIDGE_MASTER_DAILY"
  ].includes(type)) {
    const { handleAuthorizedCoeDataQueueMessage } = await import("./coeDataQueue.js");
    const result = await handleAuthorizedCoeDataQueueMessage(message, env);
    if (result !== null) return result;
  }
  if (type === "APPEND_PREPARE") return handleAppendPrepare(message, env);
  if (type === "APPEND_PREPARE_WORKBOOK") return handleAppendPrepareWorkbook(message, env);
  if (type === "APPEND_BATCH") return handleAppendBatch(message, env);
  if (type === "DEDUPE_BATCH") return handleDedupeBatch(message, env);
  throw new Error(`Unknown Cleaner D1 queue message type: ${type || "blank"}.`);
}

async function handleAppendPrepare(message, env) {
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const job = await getWorkbookJob(db, message.workbookId);
  if (!job) throw new Error(`Cleaner D1 job ${message.workbookId} was not found.`);
  if (job.stage === "COMPLETED") {
    await finishCoeDataAuditJob(env, message.coeDataJobId, job);
    return { completed: true };
  }
  if (job.stage === "DEDUPING") {
    await ensureDedupeContinuation(job, queue, env, message.coeDataJobId);
    return { dedupeQueued: true };
  }

  const downloaded = message.csvR2Key
    ? await readLynxCleanerCsv(env, message.csvR2Key)
    : await downloadSlackFile(env.SLACK_BOT_TOKEN, message.csvFile);
  const csvText = decodeText(downloaded.fileData);
  const parsed = parseCallDataCsv(csvText);
  return prepareParsedAppendRows(message, env, parsed.headers, parsed.rows);
}

async function readLynxCleanerCsv(env, r2Key) {
  const key = clean(r2Key);
  if (!/^cleaner\/lynx\/lynx-[0-9a-f-]{36}\/output\.csv$/.test(key)) {
    throw Object.assign(new Error("LYNX Cleaner CSV reference is invalid."), { permanent: true });
  }
  const object = await env.CHUCK_COE_CV_R2?.get(key);
  if (!object) throw Object.assign(new Error("LYNX Cleaner CSV is no longer available."), { permanent: true });
  return { fileData: new Uint8Array(await object.arrayBuffer()) };
}

async function handleAppendPrepareWorkbook(message, env) {
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const job = await getWorkbookJob(db, message.workbookId);
  if (!job) throw new Error(`Cleaner D1 job ${message.workbookId} was not found.`);
  if (job.stage === "COMPLETED") {
    await finishCoeDataAuditJob(env, message.coeDataJobId, job);
    return { completed: true };
  }
  if (job.stage === "DEDUPING") {
    await ensureDedupeContinuation(job, queue, env, message.coeDataJobId);
    return { dedupeQueued: true };
  }

  const { readCoeInputFile } = await import("../../../features/coe/data/inputFile.js");
  const downloaded = await readCoeInputFile(env, message.workbookFile);
  const { readCleanedCallData } = await import("../../../features/coe-cleaner/workbook.js");
  const parsed = readCleanedCallData({
    fileData: downloaded.fileData,
    fileName: downloaded.fileName || message.workbookName || message.workbookFile?.name || "cleaned.xlsx"
  });
  return prepareParsedAppendRows(message, env, parsed.callHeaders, parsed.callRows);
}

async function prepareParsedAppendRows(message, env, headers, rows) {
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const totalRows = Array.isArray(rows) ? rows.length : 0;

  // On the separate Cleaner database, persist ONE verified identity snapshot
  // per workbook. Multi-client/historical labels remain explicitly unresolved.
  // No per-contact D1 writes or output changes are introduced by this call.
  const identity = await recordCoeWorkbookIdentity(env, {
    workbookId:message.workbookId,
    requesterSlackMemberId:message.ownerUserId,
    selectedClient:message.selectedClient,
    headers,
    rows
  });
  if (workbookIdsEnabled(env) && identity?.status === "MATCHED_ACCOUNT_KEY" && Number.isSafeInteger(identity.clientId)) {
    await reserveCanonicalWorkbookId(db, {
      workbookId:message.workbookId,clientId:identity.clientId,
      fingerprint:await fingerprintWorkbook(headers,rows)
    });
  }

  await db.prepare(`
    UPDATE coe_workbooks
    SET total_rows=?, stage='APPENDING', status='PROCESSING'
    WHERE workbook_id=?
  `).bind(totalRows, message.workbookId).run();

  if (totalRows === 0) {
    await db.prepare(`
      UPDATE coe_workbooks
      SET appended_rows=0, processed_rows=0, new_contacts=0,
          stage='COMPLETED', status='PROCESSING'
      WHERE workbook_id=?
    `).bind(message.workbookId).run();
    await finishCompletedJob(message.workbookId, env, message.coeDataJobId);
    return { completed: true, totalRows: 0 };
  }

  const current = await getWorkbookJob(db, message.workbookId);
  const alreadyAppended = Math.min(totalRows, Math.max(0, Number(current?.appended_rows || 0)));
  const appendBatchSize = positiveInteger(env?.CLEANER_D1_APPEND_BATCH_SIZE, DEFAULT_APPEND_BATCH_SIZE);
  const messages = [];

  for (let offset = alreadyAppended; offset < totalRows; offset += appendBatchSize) {
    const slice = rows.slice(offset, offset + appendBatchSize);
    const startRow = offset + 1;
    const endRow = offset + slice.length;
    const records = slice.map((row, localIndex) => buildBridgeRecord({
      workbookName: message.workbookName,
      rowNumber: offset + localIndex + 2,
      headers,
      row
    }));
    messages.push({
      type: "APPEND_BATCH",
      workbookId: message.workbookId,
      workbookName: message.workbookName,
      ownerUserId: message.ownerUserId,
      coeDataJobId: clean(message.coeDataJobId),
      startRow,
      endRow,
      totalRows,
      rows: records
    });
  }

  await sendQueueMessagesSafely(queue, messages);
  return { prepared: true, totalRows, batches: messages.length };
}

async function handleAppendBatch(message, env) {
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const job = await getWorkbookJob(db, message.workbookId);
  if (!job) throw new Error(`Cleaner D1 job ${message.workbookId} was not found.`);
  if (job.stage === "COMPLETED") {
    await finishCoeDataAuditJob(env, message.coeDataJobId, job);
    return { completed: true };
  }
  if (job.stage === "DEDUPING") {
    await ensureDedupeContinuation(job, queue, env, message.coeDataJobId);
    return { alreadyAppended: true, dedupeQueued: true };
  }

  const startRow = Math.max(1, Number(message.startRow || 1));
  const endRow = Math.max(startRow, Number(message.endRow || startRow));
  const totalRows = Math.max(endRow, Number(message.totalRows || job.total_rows || endRow));
  const appendedRows = Math.max(0, Number(job.appended_rows || 0));

  if (appendedRows >= endRow) return { alreadyAppended: true };
  if (appendedRows !== startRow - 1) {
    throw new RetryableCleanerD1Error(`Append batch ${startRow}-${endRow} is waiting for appended_rows=${startRow - 1}; current=${appendedRows}.`);
  }

  const insertSql = `
    INSERT OR IGNORE INTO bridge_contacts (
      bridge_id, workbook_name, company_name, industry, first_name, last_name,
      email_id, job_title, contact_phone, extension, company_phone, linkedin_url,
      company_domain_name, state, country, time_zone, client, tags, product, appearances
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const statements = (message.rows || []).map(record => db.prepare(insertSql).bind(
    record.bridge_id,
    record.workbook_name,
    record.company_name,
    record.industry,
    record.first_name,
    record.last_name,
    record.email_id,
    record.job_title,
    record.contact_phone,
    record.extension,
    record.company_phone,
    record.linkedin_url,
    record.company_domain_name,
    record.state,
    record.country,
    record.time_zone,
    record.client,
    record.tags,
    record.product,
    record.appearances
  ));

  const isFinal = endRow >= totalRows;
  statements.push(db.prepare(`
    UPDATE coe_workbooks
    SET appended_rows=?, total_rows=?, stage=?, status='PROCESSING'
    WHERE workbook_id=? AND appended_rows=? AND stage='APPENDING'
  `).bind(endRow, totalRows, isFinal ? "DEDUPING" : "APPENDING", message.workbookId, startRow - 1));

  const results = await db.batch(statements);
  const progressResult = results.at(-1);
  const progressed = Number(progressResult?.meta?.changes || 0) > 0;
  if (!progressed) {
    const refreshed = await getWorkbookJob(db, message.workbookId);
    if (Number(refreshed?.appended_rows || 0) >= endRow) return { alreadyAppended: true };
    throw new RetryableCleanerD1Error(`Append progress changed concurrently for ${startRow}-${endRow}.`);
  }

  if (isFinal) {
    const refreshed = await getWorkbookJob(db, message.workbookId);
    await ensureDedupeContinuation(refreshed, queue, env, message.coeDataJobId);
  }

  return { appended: endRow - startRow + 1, appendedRows: endRow, final: isFinal };
}

async function ensureDedupeContinuation(job, queue, env, coeDataJobId = "") {
  if (!job || job.stage === "COMPLETED") return;
  const totalRows = Math.max(0, Number(job.total_rows || 0));
  const processedRows = Math.max(0, Number(job.processed_rows || 0));
  if (processedRows >= totalRows) return;
  const size = positiveInteger(env?.CLEANER_D1_DEDUPE_BATCH_SIZE, DEFAULT_DEDUPE_BATCH_SIZE);
  await queue.send({
    type: "DEDUPE_BATCH",
    workbookId: job.workbook_id,
    workbookName: job.workbook_name,
    ownerUserId: job.workbook_owner,
    coeDataJobId: clean(coeDataJobId),
    startRow: processedRows + 1,
    endRow: Math.min(totalRows, processedRows + size),
    totalRows
  });
}

async function handleDedupeBatch(message, env) {
  const db = requireDatabase(env);
  const queue = requireQueue(env);
  const job = await getWorkbookJob(db, message.workbookId);
  if (!job) throw new Error(`Cleaner D1 job ${message.workbookId} was not found.`);

  if (job.stage === "COMPLETED") {
    if (job.status !== "COMPLETED") await finishCompletedJob(message.workbookId, env, message.coeDataJobId);
    else await finishCoeDataAuditJob(env, message.coeDataJobId, job);
    return { completed: true };
  }

  const startRow = Math.max(1, Number(message.startRow || 1));
  const endRow = Math.max(startRow, Number(message.endRow || startRow));
  const totalRows = Math.max(endRow, Number(message.totalRows || job.total_rows || endRow));
  const processedRows = Math.max(0, Number(job.processed_rows || 0));
  if (processedRows >= endRow) return { alreadyProcessed: true };
  if (processedRows !== startRow - 1) {
    throw new RetryableCleanerD1Error(`Dedupe batch ${startRow}-${endRow} is waiting for processed_rows=${startRow - 1}; current=${processedRows}.`);
  }

  const ordinals = [];
  for (let ordinal = startRow; ordinal <= endRow; ordinal += 1) ordinals.push(ordinal);
  const sourceIds = ordinals.map(ordinal => buildBridgeId(message.workbookName, ordinal + 1));
  const sourceRows = sourceIds.length
    ? await db.prepare(`SELECT rowid AS _rowid, * FROM bridge_contacts WHERE bridge_id IN (${sourceIds.map(() => "?").join(",")})`)
        .bind(...sourceIds).all()
    : { results: [] };
  const byId = new Map((sourceRows?.results || []).map(row => [clean(row.bridge_id), row]));

  const writes = [];
  const seenEmails = new Set();
  let newContacts = 0;

  for (const ordinal of ordinals) {
    const sourceId = buildBridgeId(message.workbookName, ordinal + 1);
    const source = byId.get(sourceId);
    if (!source) continue;

    if (!isUsableContactEmail(source.email_id)) {
      newContacts += 1;
      continue;
    }

    const normalizedEmail = normalizeContactEmail(source.email_id);
    if (seenEmails.has(normalizedEmail)) continue;
    seenEmails.add(normalizedEmail);

    const duplicateResult = await db.prepare(`
      SELECT rowid AS _rowid, *
      FROM bridge_contacts
      WHERE LOWER(TRIM(email_id))=?
      ORDER BY rowid ASC
    `).bind(normalizedEmail).all();
    const duplicates = duplicateResult?.results || [];
    if (!duplicates.length) continue;

    const survivor = duplicates[0];
    if (clean(survivor.workbook_name) === clean(message.workbookName)) newContacts += 1;
    if (duplicates.length === 1) {
      const appearances = mergeAppearances(duplicates);
      if (clean(survivor.appearances) !== appearances) {
        writes.push(db.prepare(`UPDATE bridge_contacts SET appearances=? WHERE bridge_id=?`).bind(appearances, survivor.bridge_id));
      }
      continue;
    }

    // 3.9.99.5: existing contact fields are authoritative. Duplicate rows may
    // contribute appearance history only; never overwrite phone/title/etc.
    const appearances = mergeAppearances(duplicates);
    if (clean(survivor.appearances) !== appearances) {
      writes.push(db.prepare(`UPDATE bridge_contacts SET appearances=? WHERE bridge_id=?`).bind(appearances, survivor.bridge_id));
    }

    const duplicateIds = duplicates.slice(1).map(row => clean(row.bridge_id)).filter(Boolean);
    for (let offset = 0; offset < duplicateIds.length; offset += 90) {
      const chunk = duplicateIds.slice(offset, offset + 90);
      writes.push(db.prepare(`DELETE FROM bridge_contacts WHERE bridge_id IN (${chunk.map(() => "?").join(",")})`).bind(...chunk));
    }
  }

  const isFinal = endRow >= totalRows;
  writes.push(db.prepare(`
    UPDATE coe_workbooks
    SET processed_rows=?, new_contacts=new_contacts+?, stage=?, status='PROCESSING'
    WHERE workbook_id=? AND processed_rows=? AND stage='DEDUPING'
  `).bind(endRow, newContacts, isFinal ? "COMPLETED" : "DEDUPING", message.workbookId, startRow - 1));

  const results = await db.batch(writes);
  const progressResult = results.at(-1);
  const progressed = Number(progressResult?.meta?.changes || 0) > 0;
  if (!progressed) {
    const refreshed = await getWorkbookJob(db, message.workbookId);
    if (Number(refreshed?.processed_rows || 0) >= endRow) return { alreadyProcessed: true };
    throw new RetryableCleanerD1Error(`Dedupe progress changed concurrently for ${startRow}-${endRow}.`);
  }

  if (isFinal) {
    await finishCompletedJob(message.workbookId, env, message.coeDataJobId);
  } else {
    const size = positiveInteger(env?.CLEANER_D1_DEDUPE_BATCH_SIZE, DEFAULT_DEDUPE_BATCH_SIZE);
    await queue.send({
      type: "DEDUPE_BATCH",
      workbookId: message.workbookId,
      workbookName: message.workbookName,
      ownerUserId: message.ownerUserId,
      coeDataJobId: clean(message.coeDataJobId),
      startRow: endRow + 1,
      endRow: Math.min(totalRows, endRow + size),
      totalRows
    });
  }

  return { processed: endRow - startRow + 1, processedRows: endRow, newContacts, final: isFinal };
}

export function mergeDuplicateRows(rows = []) {
  if (!rows.length) return {};
  const survivor = { ...rows[0] };
  for (const field of BRIDGE_FIELDS) {
    if (clean(survivor[field])) continue;
    const donor = rows.find(row => clean(row?.[field]));
    if (donor) survivor[field] = clean(donor[field]);
  }
  survivor.appearances = mergeAppearances(rows);
  return survivor;
}

function mergeAppearances(rows = []) {
  const seen = new Set();
  const ordered = [];
  for (const row of rows) {
    const candidates = [clean(row?.appearances), clean(row?.workbook_name)].filter(Boolean);
    for (const candidate of candidates) {
      for (const part of candidate.split(",")) {
        const appearance = clean(part);
        if (!appearance || seen.has(appearance.toLowerCase())) continue;
        seen.add(appearance.toLowerCase());
        ordered.push(appearance);
      }
    }
  }
  return ordered.join(", ");
}

async function finishCompletedJob(workbookId, env, coeDataJobId = "") {
  const db = requireDatabase(env);
  let job = await getWorkbookJob(db, workbookId);
  if (!job) throw new Error(`Cleaner D1 completion job ${workbookId} was not found.`);

  if (job.status !== "COMPLETED") {
    // Older in-flight jobs may have started before the ID allocator was deployed.
    if (workbookIdsEnabled(env) && job.canonical_workbook_id == null) {
      const identity=await db.prepare("SELECT client_id FROM coe_workbook_identity_links WHERE workbook_id=? AND client_resolution='MATCHED_ACCOUNT_KEY'").bind(workbookId).first();
      if(Number.isSafeInteger(identity?.client_id)) {
        await reserveCanonicalWorkbookId(db,{workbookId,clientId:identity.client_id});
        job=await getWorkbookJob(db,workbookId);
      }
    }
    const duplicateId=workbookIdsEnabled(env)?await findPossibleDuplicateWorkbook(db,job):null;
    await sendOwnerCompletion(env, job.workbook_owner, job.workbook_name,job.canonical_workbook_id,duplicateId);
    await db.prepare(`
      UPDATE coe_workbooks
      SET status='COMPLETED', stage='COMPLETED', processed_at=?
      WHERE workbook_id=?
    `).bind(new Date().toISOString(), workbookId).run();
    job = await getWorkbookJob(db, workbookId);
  }
  await finishCoeDataAuditJob(env, coeDataJobId, job);
  return job;
}

async function finishCoeDataAuditJob(env, coeDataJobId, workbookJob) {
  const jobId = clean(coeDataJobId);
  if (!jobId || !env?.COE_CLEANER_DB) return;
  const { getCoeDataJob, completeCoeDataJob } = await import("../../../features/coe/data/jobStore.js");
  const current = await getCoeDataJob(env, jobId);
  if (!current || current.status === "COMPLETED") return current;
  const completed = await completeCoeDataJob(env, jobId, {
    total_rows: Number(workbookJob?.total_rows || current.total_rows || 0),
    inserted_rows: Number(workbookJob?.new_contacts || current.inserted_rows || 0)
  });
  const { sendCoeDataJobAuditDm } = await import("../../../features/coe/data/auditDm.js");
  await sendCoeDataJobAuditDm(env, completed).catch(error => console.warn("COE data completion audit DM skipped:", error));
  return completed;
}

async function sendOwnerCompletion(env, userId, workbookName,canonicalId=null,duplicateId=null) {
  if (!env?.SLACK_BOT_TOKEN || !clean(userId)) return;
  const dm = await openSlackDM(env.SLACK_BOT_TOKEN, clean(userId));
  const channelId = clean(typeof dm === "string" ? dm : (dm?.channel?.id || dm?.channelId || dm?.id));
  if (!channelId) throw new Error("Slack did not return a DM channel for Cleaner D1 completion.");
  await postSlackMessage(
    env.SLACK_BOT_TOKEN,
    channelId,
    [
      "✅ Data successfully added to COE database.",
      workbookName ? `Source: ${workbookName}` : "",
      Number.isSafeInteger(canonicalId) ? `Workbook ID: ${canonicalId}` : "",
      Number.isSafeInteger(duplicateId) ? `Possible duplicate: identical parsed workbook content was previously completed as Workbook ID ${duplicateId}.` : ""
    ].filter(Boolean).join("\n")
  );
}

async function markJobFailed(env, message, error) {
  const db = env?.COE_CLEANER_DB;
  const workbookId = clean(message?.workbookId);
  if (db && workbookId) {
    await db.prepare(`UPDATE coe_workbooks SET status='FAILED' WHERE workbook_id=?`).bind(workbookId).run();
  }
  const coeDataJobId = clean(message?.coeDataJobId || message?.metadata?.jobId);
  if (coeDataJobId && db) {
    const { getCoeDataJob, failCoeDataJob } = await import("../../../features/coe/data/jobStore.js");
    const current = await getCoeDataJob(env, coeDataJobId);
    if (current && !["FAILED", "COMPLETED"].includes(clean(current.status).toUpperCase())) {
      const failed = await failCoeDataJob(env, coeDataJobId, error);
      const { sendCoeDataJobAuditDm } = await import("../../../features/coe/data/auditDm.js");
      await sendCoeDataJobAuditDm(env, failed).catch(auditError => console.warn("COE data failure audit DM skipped:", auditError));
    }
  }
  const owner = clean(message?.ownerUserId);
  if (env?.SLACK_BOT_TOKEN && owner) {
    const dm = await openSlackDM(env.SLACK_BOT_TOKEN, owner);
    const channelId = clean(typeof dm === "string" ? dm : (dm?.channel?.id || dm?.channelId || dm?.id));
    if (channelId) {
      await postSlackMessage(env.SLACK_BOT_TOKEN, channelId, `❌ COE database sync failed for ${clean(message?.workbookName) || "the Cleaner workbook"}: ${safeMessage(error)}`);
    }
  }
}

async function getWorkbookJob(db, workbookId) {
  return db.prepare(`SELECT * FROM coe_workbooks WHERE workbook_id=?`).bind(clean(workbookId)).first();
}

async function sendQueueMessagesSafely(queue, messages) {
  if (!messages.length) return;
  let current = [];
  let bytes = 0;
  const flush = async () => {
    if (!current.length) return;
    await queue.sendBatch(current.map(body => ({ body })));
    current = [];
    bytes = 0;
  };

  for (const message of messages) {
    const size = new TextEncoder().encode(JSON.stringify(message)).byteLength;
    if (size >= 120000) throw new Error("Cleaner D1 append batch exceeds the Queue 128 KB message limit.");
    if (current.length >= MAX_QUEUE_BATCH_MESSAGES || (current.length && bytes + size > MAX_QUEUE_BATCH_BYTES)) {
      await flush();
    }
    current.push(message);
    bytes += size;
  }
  await flush();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const source = String(text || "").replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"' && field === "") {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field !== "" || row.length) {
    row.push(field.replace(/\r$/, ""));
    rows.push(row);
  }
  return rows;
}

function decodeText(fileData) {
  if (typeof fileData === "string") return fileData;
  if (fileData instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(fileData));
  if (ArrayBuffer.isView(fileData)) return new TextDecoder().decode(new Uint8Array(fileData.buffer, fileData.byteOffset, fileData.byteLength));
  throw new Error("CALL_DATA CSV bytes are unavailable.");
}

function headerLookup(headers = []) {
  return new Map((headers || []).map((header, index) => [normalizeHeader(header), index]));
}

function buildBridgeId(workbookName, rowNumber) {
  const source = clean(workbookName)
    .replace(/\.csv$/i, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "CALL_DATA";
  return `${source}_${Math.max(2, Number(rowNumber || 2))}`;
}

export function historicalWorkbookJobId(workbookName) {
  const normalized = clean(workbookName).toLowerCase();
  if (!normalized) throw new Error("DB_Upsert requires workbook_name.");
  let hash = 2166136261;
  for (let index = 0; index < normalized.length; index += 1) {
    hash ^= normalized.charCodeAt(index);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const stem = normalized
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 64) || "cleaned_workbook";
  return `dbupsert:${stem}:${hash.toString(16).padStart(8, "0")}`;
}

function normalizeHeader(value) {
  return clean(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function requireDatabase(env) {
  if (!env?.COE_CLEANER_DB) throw new Error("COE_CLEANER_DB D1 binding is not configured.");
  return env.COE_CLEANER_DB;
}

function requireQueue(env) {
  if (!env?.COE_CLEANER_PIPELINE || typeof env.COE_CLEANER_PIPELINE.send !== "function") {
    throw new Error("COE_CLEANER_PIPELINE Queue binding is not configured.");
  }
  return env.COE_CLEANER_PIPELINE;
}

function clean(value) {
  return String(value ?? "").trim();
}

function safeMessage(error) {
  return String(error instanceof Error ? error.message : error || "Unknown error").replace(/\s+/g, " ").slice(0, 300);
}
