import { acquireQfrRefreshLease, markQfrRefreshFailed } from './refreshLease.js';
// ======================================================
// CHUCK 3.9.97-ph1p0.6 - QFR -> D1 RECORD SYNC
// ======================================================
// Shared manual/scheduled QFR publication. UPSERT by Response ID in established
// 40-row batches; the run is marked Success only after all batches finish.
// Old/historical rows are retained but excluded by the current-run finder.
// ======================================================

const CT_ZONE = "America/Chicago";
const IST_ZONE = "Asia/Kolkata";
const ID_LOOKUP_SIZE = 80;
const BATCH_SIZE = 40;

export const QBO_COLUMNS = Object.freeze([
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
    if (/^A[1-9][0-9]*$/.test(row.id))
      throw Error('QFR workbook contains a CHUCK A-series ID; refusing to overwrite Slack-owned production records.');
    if (/^[0-9]{6}-[1-9][0-9]*$/.test(row.id))
      throw Error('QFR workbook contains a CHUCK dated Meeting ID; refusing to overwrite Slack-owned production records.');
    assertUniqueId(row.id, seen);
    rows.push(row);
  }
  for (const record of nonMeetingQbos) {
    const qbo = String(record?.qboType || record?.qboRaw || "").trim().toUpperCase();
    if (!['NDA', 'RFQ'].includes(qbo)) continue;
    const row = normalizeRecord(record, "NonMeeting", qbo);
    if (/^A[1-9][0-9]*$/.test(row.id))
      throw Error('QFR workbook contains a CHUCK A-series ID; refusing to overwrite Slack-owned production records.');
    if (/^[0-9]{6}-[1-9][0-9]*$/.test(row.id))
      throw Error('QFR workbook contains a CHUCK dated Meeting ID; refusing to overwrite Slack-owned production records.');
    assertUniqueId(row.id, seen);
    rows.push(row);
  }
  return rows;
}

export async function syncQfrSnapshotToD1(env, snapshot, options = {}) {
  // Once the owner enables the full D1 cutover, the workbook becomes a
  // historical input only and may not rewrite the official operational table.
  if(String(env?.CHUCK_QBO_DB_PRIMARY_ENABLED||'').toLowerCase()==='true')
    throw Error('QFR workbook refresh is disabled after CHUCK D1-primary cutover.');
  const db = getQboDb(env);
  const now = normalizeIsoTimestamp(options.now) || new Date().toISOString();
  const runId = clean(options.runId) || makeRunId(now);
  const meetingRowsSeen = Array.isArray(snapshot?.meetings)
    ? snapshot.meetings.length : Number(snapshot?.counts?.meetingRows || 0);
  const nonmeetingRowsSeen = Array.isArray(snapshot?.nonMeetingQbos)
    ? snapshot.nonMeetingQbos.length : Number(snapshot?.counts?.nonMeetingRows || 0);
  const sourceRowsSeen = meetingRowsSeen + nonmeetingRowsSeen;

  if (!options.lockAcquired) {
    const lease = await acquireQfrRefreshLease(env, { runId, now:Date.parse(now) });
    if (!lease.acquired) return {runId,status:'Skipped',reason:lease.reason,
      syncedRows:0,insertedRows:0,updatedRows:0,failedRows:0,meetingRowsSeen,nonmeetingRowsSeen};
  }

  let rows = [];
  try {
    rows = normalizeQfrSnapshotRows(snapshot);
    if (!rows.length) throw new Error('QFR refresh refused to publish an empty normalized snapshot.');

    // Refuse an unexpected major collapse in source rows. A deliberate
    // deletion/reclassification must be reviewed before publication.
    const previous = await db.prepare(`
      SELECT rows_inserted, rows_updated FROM qfr_refresh_runs
      WHERE status = 'Success' AND run_id <> ?
      ORDER BY completed_at DESC LIMIT 1
    `).bind(runId).all();
    const prior = rowsFrom(previous)[0];
    const priorCount = Number(prior?.rows_inserted || 0)+Number(prior?.rows_updated || 0);
    const configuredRatio = Number(env?.CHUCK_QFR_MIN_RETAINED_RATIO);
    const minimumRatio = Number.isFinite(configuredRatio) && configuredRatio > 0 && configuredRatio <= 1
      ? Math.max(0.25,configuredRatio) : 0.60;
    if (priorCount >= 20 && rows.length < priorCount * minimumRatio) {
      throw new Error(`QFR source row count fell from ${priorCount} to ${rows.length}; exceeded safety threshold.`);
    }

    const existingIds = await loadExistingIds(db, rows.map(row => row.id));
    const insertedRows = rows.reduce((count, row) => count + (existingIds.has(row.id) ? 0 : 1), 0);
    const updatedRows = rows.length - insertedRows;
    const prepared = rows.map(row => prepareUpsert(db, {
      ...row,
      refresh_run_id: runId,
      updated_at: now
    }));

    // Preserve the existing 40-row write behavior. A failed later batch is
    // recorded as Failed; the Meeting Finder rejects incomplete publication.
    for (const group of chunks(prepared, BATCH_SIZE)) {
      if (typeof db.batch === 'function') await db.batch(group);
      else for (const statement of group) await statement.run();
    }

    const completedAt = normalizeIsoTimestamp(options.completedAt) || new Date().toISOString();
    const completed = await db.prepare(`
      UPDATE qfr_refresh_runs
      SET completed_at = ?, status = 'Success',
          meeting_rows_seen = ?, nonmeeting_rows_seen = ?,
          rows_inserted = ?, rows_updated = ?, rows_failed = 0, error_message = NULL
      WHERE run_id = ? AND status = 'Running'
    `).bind(completedAt, meetingRowsSeen, nonmeetingRowsSeen, insertedRows, updatedRows, runId).run();
    if (Number(completed?.meta?.changes ?? 0) !== 1) {
      throw new Error('QFR refresh run status was not updated; check D1 run lease.');
    }
    console.log(JSON.stringify({event:'chuck_qfr_refresh',status:'Success',run_id:runId,
      meeting_rows:meetingRowsSeen,nonmeeting_rows:nonmeetingRowsSeen,inserted:insertedRows,updated:updatedRows}));
    return {runId,status:'Success',syncedRows:rows.length,
      insertedRows,updatedRows,failedRows:0,meetingRowsSeen,nonmeetingRowsSeen};
  } catch(error) {
    await markQfrRefreshFailed(env,runId,error,{failedRows:rows.length || sourceRowsSeen});
    console.error('QFR batched publication failed',{runId,error:errorMessage(error)});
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

// Once CHUCK operationally reschedules an approved numeric QFR Meeting, the
// workbook remains the historical source, but the operational date/time is
// governed by CHUCK. Keep the latest workbook values separately for explicit
// source-drift reporting; never let a refresh silently undo a valid reschedule.
export const QFR_OPERATIONAL_SCHEDULE_FIELDS = Object.freeze(new Set([
 "actual_date","meeting_time","time_zone","meeting_datetime_ct",
 "meeting_datetime_ist","slot_ct","canonical_status","verdict","event",
 "is_rescheduled","is_show","is_no_show","is_cancelled","is_confirmed",
 "lead_days"
]));
export const QFR_OPERATIONAL_OVERRIDE_SQL =
 "qbo_records.qbo='Meeting' AND excluded.qbo='Meeting' "+
 "AND COALESCE(qbo_records.refresh_run_id,'')<>'CHUCK_SLACK' "+
 "AND qbo_records.id GLOB '[1-9]*' AND qbo_records.id NOT GLOB '*[^0-9]*' "+
 "AND LENGTH(qbo_records.id)<=15 "+
 "AND json_extract(qbo_records.workflow_last_reschedule_json,'$.event_type')='RESCHEDULED'";
function prepareUpsert(db, row) {
  const placeholders = QBO_COLUMNS.map(() => "?").join(", ");
  const updateColumns = QBO_COLUMNS.filter(column => column !== "id");
  const updateClause = updateColumns.map(column =>
    QFR_OPERATIONAL_SCHEDULE_FIELDS.has(column) ?
      `${column}=CASE WHEN (${QFR_OPERATIONAL_OVERRIDE_SQL}) THEN qbo_records.${column} ELSE excluded.${column} END` :
      `${column}=excluded.${column}`
  ).join(", ");
  // Schema migration adds this nullable JSON column. Preserving an operational
  // date does not hide subsequent changes made in the original QFR workbook.
  const workbookSnapshot =
    "workflow_qfr_source_schedule_json=CASE WHEN (" + QFR_OPERATIONAL_OVERRIDE_SQL +
    ") THEN json_object('refresh_run_id',excluded.refresh_run_id," +
    "'observed_at_utc',excluded.updated_at," +
    "'date',excluded.actual_date,'time',excluded.meeting_time," +
    "'timezone',excluded.time_zone,'ct',excluded.meeting_datetime_ct," +
    "'ist',excluded.meeting_datetime_ist) ELSE qbo_records.workflow_qfr_source_schedule_json END";
  const sql = `
    INSERT INTO qbo_records (${QBO_COLUMNS.join(", ")})
    VALUES (${placeholders})
    ON CONFLICT(id) DO UPDATE SET ${updateClause}, ${workbookSnapshot}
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
