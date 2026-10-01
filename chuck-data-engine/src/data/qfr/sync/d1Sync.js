import { lookupDirectoryLeads, addDirectoryLocationIds, removeDirectoryLocation, removeDirectoryLocationIds, isUsableDirectoryEmail, routeDirectoryEmail, emailDirectoryAvailable } from '../../emailDirectory.js';
import { rebuildQboRemovalGrid, removalGridAvailable } from '../../removalGrid.js';
// ======================================================
// CHUCK 3.9.97-ph1p0.6 - QFR -> D1 RECORD SYNC
// ======================================================
// Explicit qfr refresh only. This module consumes the already-normalized
// Truth snapshot and UPSERTs current QFR rows by text Response ID. It never
// deletes rows, so historical o* records remain outside the live refresh path.
// ======================================================

const CT_ZONE = "America/Chicago";
const IST_ZONE = "Asia/Kolkata";
const BATCH_SIZE = 40;
const ID_LOOKUP_SIZE = 80;

const QBO_COLUMNS = Object.freeze([
  "record_type", "id", "email", "booked_date", "account",
  "prospect_name", "prospect_email", "job_title", "phone_number", "company_name",
  "os_update", "source", "qbo",
  "actual_date", "meeting_time", "time_zone",
  "material", "volume", "commodity_offered", "specific_part", "urgency",
  "call_summary", "call_recording",
  "sdr_rating", "atl", "team_lead", "tl_rating",
  "approved", "client_invited", "invite_accepted",
  "verdict", "event", "qt_msop", "slack_update",
  "meeting_datetime_ist", "meeting_datetime_ct",
  "canonical_status", "achievement_date",
  "month_key", "week_start", "slot_ct",
  "is_approved", "is_show", "is_no_show", "is_cancelled", "is_rescheduled", "is_confirmed",
  "lead_days", "rating_gap",
  "refresh_run_id", "updated_at"
]);

export function normalizeQfrSnapshotRows(snapshot = {}) {
  const meetings = Array.isArray(snapshot?.meetings) ? snapshot.meetings : [];
  const nonMeetingQbos = Array.isArray(snapshot?.nonMeetingQbos) ? snapshot.nonMeetingQbos : [];
  const rows = [];
  const seen = new Set();

  for (const record of meetings) {
    const row = normalizeRecord(record, "Meeting");
    assertUniqueId(row.id, seen);
    rows.push(row);
  }
  for (const record of nonMeetingQbos) {
    const qbo = String(record?.qboType || record?.qboRaw || "").trim().toUpperCase();
    if (!['NDA', 'RFQ'].includes(qbo)) continue;
    const row = normalizeRecord(record, "NonMeeting", qbo);
    assertUniqueId(row.id, seen);
    rows.push(row);
  }
  return rows;
}

export async function syncQfrSnapshotToD1(env, snapshot, options = {}) {
  const db = getQboDb(env);
  const now = normalizeIsoTimestamp(options.now) || new Date().toISOString();
  const runId = clean(options.runId) || makeRunId(now);
  const meetingRowsSeen = Array.isArray(snapshot?.meetings)
    ? snapshot.meetings.length
    : Number(snapshot?.counts?.meetingRows || 0);
  const nonmeetingRowsSeen = Array.isArray(snapshot?.nonMeetingQbos)
    ? snapshot.nonMeetingQbos.length
    : Number(snapshot?.counts?.nonMeetingRows || 0);
  const sourceRowsSeen = meetingRowsSeen + nonmeetingRowsSeen;

  await db.prepare(`
    INSERT INTO qfr_refresh_runs
      (run_id, started_at, status, meeting_rows_seen, nonmeeting_rows_seen,
       rows_inserted, rows_updated, rows_failed, error_message)
    VALUES (?, ?, 'Running', ?, ?, 0, 0, 0, NULL)
  `).bind(runId, now, meetingRowsSeen, nonmeetingRowsSeen).run();

  let rows = [];
  try {
    rows = normalizeQfrSnapshotRows(snapshot);
    const existingIds = await loadExistingIds(db, rows.map(row => row.id));
    const insertedRows = rows.reduce((count, row) => count + (existingIds.has(row.id) ? 0 : 1), 0);
    const updatedRows = rows.length - insertedRows;
    const syncedRows = rows.map(row => ({
      ...row,
      refresh_run_id: runId,
      updated_at: now
    }));
    const prepared = syncedRows.map(row => prepareUpsert(db, row));

    for (const group of chunks(prepared, BATCH_SIZE)) {
      if (typeof db.batch === "function") {
        await db.batch(group);
      } else {
        for (const statement of group) await statement.run();
      }
    }

    const reconciliation = await emailDirectoryAvailable(env)
      ? await reconcileQboDirectory(env, syncedRows, now)
      : { masterMatchedRows: 0, qboNaRows: 0, invalidProspectEmailRows: 0, directoryWrites: 0, skipped: true };
    const removalGrid = await removalGridAvailable(env)
      ? await rebuildQboRemovalGrid(env)
      : { skipped: true };

    const completedAt = normalizeIsoTimestamp(options.completedAt) || new Date().toISOString();
    await db.prepare(`
      UPDATE qfr_refresh_runs
      SET completed_at = ?, status = 'Success',
          rows_inserted = ?, rows_updated = ?, rows_failed = 0, error_message = NULL
      WHERE run_id = ?
    `).bind(completedAt, insertedRows, updatedRows, runId).run();

    return {
      runId,
      status: "Success",
      syncedRows: rows.length,
      insertedRows,
      updatedRows,
      failedRows: 0,
      meetingRowsSeen,
      nonmeetingRowsSeen,
      masterMatchedRows: reconciliation.masterMatchedRows,
      qboNaRows: reconciliation.qboNaRows,
      invalidProspectEmailRows: reconciliation.invalidProspectEmailRows,
      directoryWrites: reconciliation.directoryWrites,
      removalGrid
    };
  } catch (error) {
    const message = errorMessage(error);
    try {
      await db.prepare(`
        UPDATE qfr_refresh_runs
        SET completed_at = ?, status = 'Failed', rows_failed = ?, error_message = ?
        WHERE run_id = ?
      `).bind(new Date().toISOString(), rows.length || sourceRowsSeen, message.slice(0, 2000), runId).run();
    } catch (statusError) {
      console.error("Chuck QFR D1 sync could not record Failed refresh status", {
        runId,
        originalError: message,
        statusError: errorMessage(statusError)
      });
    }
    throw error;
  }
}

function normalizeRecord(record = {}, recordType, forcedQbo = "") {
  const id = clean(record?.responseId || record?.recordId || record?.id);
  if (!id) throw new Error(`QFR ${recordType} record is missing Response ID; D1 sync refused row-number identity fallback.`);

  const qbo = recordType === "Meeting"
    ? "Meeting"
    : (forcedQbo || clean(record?.qboType || record?.qboRaw).toUpperCase());
  if (recordType === "NonMeeting" && !['NDA', 'RFQ'].includes(qbo)) {
    throw new Error(`Unsupported NonMeeting QBO type for Response ID ${id}: ${qbo || "blank"}.`);
  }

  const bookedDate = dateKey(record?.bookedDate || record?.achievementDate);
  const achievementDate = dateKey(
    record?.qboAchievementDate || record?.qboDate || record?.achievementDate || bookedDate
  );
  const actualDate = recordType === "NonMeeting"
    ? dateKey(record?.sourceActualDate || record?.actualDate || record?.executionDate || bookedDate)
    : dateKey(record?.actualDate || record?.executionDate);

  const verdict = clean(record?.verdict ?? record?.rawVerdict ?? record?.meeting?.raw_verdict);
  const event = clean(record?.event ?? record?.meeting?.event_status);
  const canonicalStatus = recordType === "Meeting"
    ? clean(record?.currentStatus || record?.status || record?.meeting?.operational_status)
    : "";
  const normalizedVerdict = normalizeStatusToken(verdict);
  const terminal = ['show', 'showed', 'no show', 'noshow', 'cancelled', 'canceled', 'declined', 'not accepted'].includes(normalizedVerdict);
  const isRescheduled = recordType === "Meeting" && Boolean(
    record?.wasRescheduled ||
    /reschedul/i.test(canonicalStatus) ||
    /reschedul/i.test(event) ||
    /reschedul/i.test(verdict)
  );
  const isConfirmed = recordType === "Meeting" && !terminal && Boolean(
    /^(?:confirmed|confirmed on call)$/i.test(canonicalStatus) ||
    /^(?:yes|confirmed|confirmed on call)$/i.test(event)
  );

  const startEpoch = finite(record?.startEpoch);
  const meetingMinutes = finite(record?.meetingMinutes);
  const sdrRating = finite(record?.sdrRating);
  const tlRating = finite(record?.tlRating);

  return {
    record_type: recordType,
    id,
    email: nullableText(record?.email),
    booked_date: nullableText(bookedDate),
    account: nullableText(record?.account),
    prospect_name: nullableText(record?.prospectName),
    prospect_email: nullableText(record?.prospectEmail),
    job_title: nullableText(record?.jobTitle),
    phone_number: nullableText(record?.phoneNumber),
    company_name: nullableText(record?.company || record?.companyName),
    os_update: nullableText(record?.osUpdate),
    source: nullableText(record?.source),
    qbo,
    actual_date: nullableText(actualDate),
    meeting_time: recordType === "Meeting" && meetingMinutes !== null ? formatMinutes(meetingMinutes) : null,
    time_zone: recordType === "Meeting" ? nullableText(record?.sourceTimeZone || record?.rawSourceTimeZone) : null,
    material: nullableText(record?.material),
    volume: nullableText(record?.volume),
    commodity_offered: nullableText(record?.commodity || record?.manufacturingProcess),
    specific_part: nullableText(record?.specificPart),
    urgency: nullableText(record?.urgency),
    call_summary: nullableText(record?.callSummary),
    call_recording: nullableText(record?.callRecording),
    sdr_rating: sdrRating,
    atl: nullableText(record?.atl),
    team_lead: nullableText(record?.recordedHistoricalTeamLead || record?.recordedTeamLead || record?.teamLead || record?.currentTeamLead),
    tl_rating: tlRating,
    approved: nullableText(record?.approved),
    client_invited: nullableText(record?.clientInvited),
    invite_accepted: nullableText(record?.inviteAccepted),
    verdict: nullableText(verdict),
    event: nullableText(event),
    qt_msop: nullableText(record?.qtMsop),
    slack_update: nullableText(record?.slackUpdate),
    meeting_datetime_ist: recordType === "Meeting" && startEpoch !== null ? formatEpochLocal(startEpoch, IST_ZONE) : null,
    meeting_datetime_ct: recordType === "Meeting" && startEpoch !== null ? formatEpochLocal(startEpoch, CT_ZONE) : null,
    canonical_status: nullableText(canonicalStatus),
    achievement_date: nullableText(achievementDate),
    month_key: achievementDate ? achievementDate.slice(0, 7) : null,
    week_start: achievementDate ? sundayWeekStart(achievementDate) : null,
    slot_ct: recordType === "Meeting" && startEpoch !== null ? formatEpochClock(startEpoch, CT_ZONE) : null,
    is_approved: recordType === "Meeting" && Boolean(record?.approvedBoolean ?? /^yes$/i.test(clean(record?.approved))) ? 1 : 0,
    is_show: recordType === "Meeting" && ['show', 'showed'].includes(normalizedVerdict) ? 1 : 0,
    is_no_show: recordType === "Meeting" && ['no show', 'noshow'].includes(normalizedVerdict) ? 1 : 0,
    is_cancelled: recordType === "Meeting" && ['cancelled', 'canceled'].includes(normalizedVerdict) ? 1 : 0,
    is_rescheduled: isRescheduled ? 1 : 0,
    is_confirmed: isConfirmed ? 1 : 0,
    lead_days: dayDifference(bookedDate, actualDate),
    rating_gap: sdrRating !== null && tlRating !== null ? roundNumber(sdrRating - tlRating) : null,
    refresh_run_id: null,
    updated_at: null
  };
}

function prepareUpsert(db, row) {
  const placeholders = QBO_COLUMNS.map(() => "?").join(", ");
  const updateColumns = QBO_COLUMNS.filter(column => column !== "id");
  const updateClause = updateColumns.map(column => `${column}=excluded.${column}`).join(", ");
  const sql = `
    INSERT INTO qbo_records (${QBO_COLUMNS.join(", ")})
    VALUES (${placeholders})
    ON CONFLICT(id) DO UPDATE SET ${updateClause}
  `;
  return db.prepare(sql).bind(...QBO_COLUMNS.map(column => row[column] ?? null));
}

async function loadExistingIds(db, ids) {
  const found = new Set();
  for (const group of chunks(ids, ID_LOOKUP_SIZE)) {
    if (!group.length) continue;
    const placeholders = group.map(() => "?").join(",");
    const result = await db.prepare(`SELECT id FROM qbo_records WHERE id IN (${placeholders})`).bind(...group).all();
    for (const row of rowsFrom(result)) found.add(clean(row?.id));
  }
  return found;
}

async function reconcileQboDirectory(env, rows, now) {
  const db = getQboDb(env);
  const validEmails = [...new Set(rows
    .map(row => row.prospect_email)
    .filter(isUsableDirectoryEmail)
    .map(value => String(value).trim().toLowerCase()))];
  const directory = await lookupDirectoryLeads(env, validEmails);

  let masterMatchedRows = 0;
  let qboNaRows = 0;
  let invalidProspectEmailRows = 0;
  let directoryWrites = 0;

  for (const row of rows) {
    const email = String(row?.prospect_email ?? "").trim().toLowerCase();
    const previous = await db.prepare(
      `SELECT na_id,prospect_email FROM QBO_NA_DB WHERE id=? LIMIT 1`
    ).bind(row.id).first();

    if (!isUsableDirectoryEmail(email)) {
      invalidProspectEmailRows += 1;
      if (previous?.na_id && isUsableDirectoryEmail(previous?.prospect_email)) {
        const removed = await removeDirectoryLocationIds(env, previous.prospect_email, "QND", [previous.na_id]);
        directoryWrites += Number(removed?.writes || 0);
      }
      await upsertQboNa(db, row, {
        hashKey: null,
        reason: "NO_VALID_PROSPECT_EMAIL",
        now
      });
      qboNaRows += 1;
      continue;
    }

    const location = directory.get(email) || {
      locations: { CM: [], CND: [], END: [], QND: [] }
    };
    const masterIds = location?.locations?.CM || [];

    if (masterIds.length) {
      const placeholders = masterIds.map(() => "?").join(",");
      await db.prepare(
        `UPDATE COE_MASTER SET qbo=CASE WHEN qbo IS NULL OR TRIM(qbo)='' THEN 'Yes' ELSE qbo END WHERE id IN (${placeholders})`
      ).bind(...masterIds).run();

      const qndIds = location?.locations?.QND || [];
      if (qndIds.length) {
        for (const group of chunks(qndIds, ID_LOOKUP_SIZE)) {
          const marks = group.map(() => "?").join(",");
          await db.prepare(`DELETE FROM QBO_NA_DB WHERE na_id IN (${marks})`).bind(...group).run();
        }
        const removed = await removeDirectoryLocation(env, email, "QND");
        directoryWrites += Number(removed?.writes || 0);
      } else if (previous?.na_id) {
        await db.prepare(`DELETE FROM QBO_NA_DB WHERE na_id=?`).bind(previous.na_id).run();
      }

      masterMatchedRows += 1;
      continue;
    }

    const route = await routeDirectoryEmail(email);
    if (
      previous?.na_id &&
      isUsableDirectoryEmail(previous?.prospect_email) &&
      String(previous.prospect_email).trim().toLowerCase() !== email
    ) {
      const removed = await removeDirectoryLocationIds(env, previous.prospect_email, "QND", [previous.na_id]);
      directoryWrites += Number(removed?.writes || 0);
    }

    await upsertQboNa(db, row, {
      hashKey: route.hashKey,
      reason: "NOT_IN_COE_MASTER",
      now
    });
    const current = await db.prepare(
      `SELECT na_id FROM QBO_NA_DB WHERE id=? LIMIT 1`
    ).bind(row.id).first();
    const naId = Number(current?.na_id || 0);
    if (!naId) throw new Error(`QBO_NA_DB upsert did not resolve na_id for Response ID ${row.id}.`);

    const added = await addDirectoryLocationIds(env, email, "QND", [naId]);
    directoryWrites += Number(added?.writes || 0);
    qboNaRows += 1;
  }

  return {
    masterMatchedRows,
    qboNaRows,
    invalidProspectEmailRows,
    directoryWrites
  };
}

async function upsertQboNa(db, row, { hashKey, reason, now }) {
  const dataColumns = QBO_COLUMNS;
  const insertColumns = [...dataColumns, "hash_key", "na_reason", "na_updated_at"];
  const updateColumns = insertColumns.filter(column => column !== "id");
  const placeholders = insertColumns.map(() => "?").join(",");
  const updateClause = updateColumns.map(column => `${column}=excluded.${column}`).join(",");
  const values = [
    ...dataColumns.map(column => row[column] ?? null),
    hashKey,
    reason,
    now
  ];

  await db.prepare(
    `INSERT INTO QBO_NA_DB (${insertColumns.join(",")}) VALUES (${placeholders})
     ON CONFLICT(id) DO UPDATE SET ${updateClause}`
  ).bind(...values).run();
}

function getQboDb(env = {}) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") {
    throw new Error("CHUCK_DATA_DB D1 binding is not configured for QFR record sync.");
  }
  return db;
}

function rowsFrom(result) {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.results)) return result.results;
  return [];
}

function assertUniqueId(id, seen) {
  if (seen.has(id)) throw new Error(`Duplicate QFR Response ID ${id} appeared in the current Truth snapshot.`);
  seen.add(id);
}

function chunks(values, size) {
  const output = [];
  for (let index = 0; index < values.length; index += size) output.push(values.slice(index, index + size));
  return output;
}

function dateKey(value) {
  const text = clean(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(`${text}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) return "";
  return text;
}

function sundayWeekStart(value) {
  const key = dateKey(value);
  if (!key) return null;
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - date.getUTCDay());
  return date.toISOString().slice(0, 10);
}

function dayDifference(start, end) {
  const a = dateKey(start);
  const b = dateKey(end);
  if (!a || !b) return null;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

function formatMinutes(value) {
  const total = Math.trunc(Number(value));
  if (!Number.isFinite(total) || total < 0 || total >= 1440) return null;
  const hour24 = Math.floor(total / 60);
  const minute = total % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function formatEpochClock(epoch, timeZone) {
  const parts = zonedParts(epoch, timeZone);
  if (!parts) return null;
  const hour24 = Number(parts.hour);
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${parts.minute} ${suffix}`;
}

function formatEpochLocal(epoch, timeZone) {
  const parts = zonedParts(epoch, timeZone);
  if (!parts) return null;
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}

function zonedParts(epoch, timeZone) {
  const number = Number(epoch);
  if (!Number.isFinite(number)) return null;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date(number));
  const out = {};
  for (const part of parts) if (part.type !== "literal") out[part.type] = part.value;
  return out;
}

function normalizeStatusToken(value) {
  return clean(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

function nullableText(value) {
  const text = clean(value);
  return text ? text : null;
}

function finite(value) {
  if (value === null || value === undefined || clean(value) === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundNumber(value) {
  return Math.round((Number(value) + Number.EPSILON) * 1000000) / 1000000;
}

function clean(value) {
  return String(value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeIsoTimestamp(value) {
  const text = clean(value);
  if (!text) return "";
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

function makeRunId(now) {
  const suffix = Math.random().toString(36).slice(2, 10);
  return `QFR:${now}:${suffix}`;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
