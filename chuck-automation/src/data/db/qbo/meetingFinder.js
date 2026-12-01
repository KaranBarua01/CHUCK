// Verified meeting lookup: legacy published QFR snapshot or authoritative D1.
const MAX_DAILY_MEETINGS = 500;
const MAX_CLIENTS = 500;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const ACTIVE_RUN_MS = 30 * 60 * 1000;
export const qboD1PrimaryEnabled=env=>
  String(env?.CHUCK_QBO_DB_PRIMARY_ENABLED||'').toLowerCase()==='true';
const slackMirrorEnabled=env=>
  String(env?.CHUCK_QBO_PRODUCTION_WRITE_ENABLED||'').toLowerCase()==='true';

// Match the selected ID, CT date, account and company after the detail read.
// D1 snapshot identity is a watermark, NOT a source record's refresh_run_id.
// Preserve the separate source checks while operating in legacy rollback mode.
export function isVerifiedMeetingDetail(record,row,date,current,env){
  const clean=v=>String(v??'').trim();
  if(!record||!row||!current||record.kind!=='Meeting'||
     clean(record.responseId||record.id)!==clean(row.id)||
     (clean(record.cstDateTime).slice(0,10)||clean(record.actualDate))!==date||
     clean(record.account)!==clean(row.account)||
     clean(record.companyName||record.company)!==clean(row.company_name))return false;
  return Boolean(current.d1Primary||
    clean(record.refreshRunId)===current.runId||
    (slackMirrorEnabled(env)&&clean(record.refreshRunId)==='CHUCK_SLACK'));
}

export class MeetingFinderSourceError extends Error {
  constructor(message) {
    super(message);
    this.name = "MeetingFinderSourceError";
    this.code = "QFR_SNAPSHOT_UNVERIFIED";
  }
}

function dbFrom(env) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== "function") throw new MeetingFinderSourceError("CHUCK_DATA_DB binding is unavailable.");
  return db;
}

async function rows(db, sql, params = []) {
  const query = db.prepare(sql);
  const result = await (params.length ? query.bind(...params) : query).all();
  return Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
}

// Read-only verification; writers acquire a separate D1 refresh lock in Step 3.
export async function readPublishedQfrRun(env, options = {}) {
  const db = dbFrom(env);
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  if(qboD1PrimaryEnabled(env)){
    // Independent of QFR workbook freshness, a D1-only source snapshot is
    // verified before and after meeting lookups. Stable across idle periods.
    const stats=await rows(db,`
      SELECT COUNT(*) AS n, MAX(updated_at) AS most_recent
      FROM qbo_records
    `);
    const total=Number(stats[0]?.n||0);
    if(!Number.isSafeInteger(total)||total<=0)
      throw new MeetingFinderSourceError('No canonical D1 QBO records are available.');
    const last=String(stats[0]?.most_recent||'');
    return {runId:'D1:'+last+':'+total,completedAt:last,expectedRows:total,d1Primary:true};
  }
  const runs = await rows(db, `
    SELECT run_id, completed_at, rows_inserted, rows_updated
    FROM qfr_refresh_runs AS r
    WHERE r.status = 'Success'
      AND (COALESCE(r.rows_inserted, 0) + COALESCE(r.rows_updated, 0)) > 0
      AND EXISTS (SELECT 1 FROM qbo_records AS q WHERE q.refresh_run_id = r.run_id)
    ORDER BY r.completed_at DESC, r.started_at DESC
    LIMIT 1
  `);
  const run = runs[0];
  if (!run?.run_id) throw new MeetingFinderSourceError("No successful current QFR-to-D1 snapshot exists.");
  const completed = Date.parse(String(run.completed_at || ""));
  if (!Number.isFinite(completed) || completed > now + 60_000 || now - completed > MAX_AGE_MS) {
    throw new MeetingFinderSourceError("The latest QFR-to-D1 snapshot is not recent enough to verify.");
  }
  const active = await rows(db, `
    SELECT run_id FROM qfr_refresh_runs
    WHERE status = 'Running' AND started_at >= ?
      AND started_at > ? LIMIT 1
  `, [new Date(now - ACTIVE_RUN_MS).toISOString(), String(run.completed_at)]);
  if (active.length) throw new MeetingFinderSourceError("A QFR refresh is in progress; the snapshot may be changing.");
  const expected = Number(run.rows_inserted || 0) + Number(run.rows_updated || 0);
  const count = await rows(db, "SELECT COUNT(*) AS n FROM qbo_records WHERE refresh_run_id = ?", [String(run.run_id)]);
  if (!Number.isSafeInteger(expected) || expected <= 0 || Number(count[0]?.n) !== expected) {
    throw new MeetingFinderSourceError("QFR snapshot is incomplete or was superseded by an interrupted refresh.");
  }
  return { runId: String(run.run_id), completedAt: String(run.completed_at), expectedRows: expected };
}

async function assertStillPublished(env, original, options = {}) {
  const current = await readPublishedQfrRun(env, options);
  if (current.runId !== original.runId || current.expectedRows !== original.expectedRows) {
    throw new MeetingFinderSourceError(original.d1Primary?"D1 records changed during lookup. Please retry.":"QFR snapshot changed during lookup. Please retry.");
  }
}

function validDate(date) {
  const [year, month, day] = date.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day));
  return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === day;
}

export async function readMeetingsForDateSnapshot(env, date, options = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) || !validDate(date)) throw new Error("Invalid meeting date.");
  const current = await readPublishedQfrRun(env, options);
  const dateFilter="record_type = 'Meeting' AND SUBSTR(COALESCE(NULLIF(meeting_datetime_ct,''),actual_date),1,10) = ?";
  const sourceFilter=current.d1Primary?'':slackMirrorEnabled(env)
    ?" AND (refresh_run_id = ? OR refresh_run_id = 'CHUCK_SLACK')"
    :" AND refresh_run_id = ?";
  const query=`
    SELECT id, account, company_name, prospect_name, actual_date, meeting_time,
           time_zone, meeting_datetime_ct, canonical_status, is_rescheduled
    FROM qbo_records
    WHERE ${dateFilter}${sourceFilter}
    ORDER BY meeting_datetime_ct ASC, id ASC
    LIMIT ?
  `;
  const queryArgs=current.d1Primary?[date,MAX_DAILY_MEETINGS+1]:
    [date,current.runId,MAX_DAILY_MEETINGS+1];
  const found=await rows(dbFrom(env),query,queryArgs);
  if (found.length > MAX_DAILY_MEETINGS) throw new MeetingFinderSourceError("Daily meeting count exceeds the safe lookup limit.");
  await assertStillPublished(env, current, options);
  return { rows: found, ...current };
}

export async function readMeetingsForDate(env, date, options = {}) {
  return (await readMeetingsForDateSnapshot(env, date, options)).rows;
}

export async function readKnownClientNames(env, options = {}) {
  const current = await readPublishedQfrRun(env, options);
  const sourceFilter=current.d1Primary
    ? "account IS NOT NULL AND TRIM(account) <> ''"
    : slackMirrorEnabled(env)
      ? "(refresh_run_id = ? OR refresh_run_id = 'CHUCK_SLACK') AND account IS NOT NULL AND TRIM(account) <> ''"
      : "refresh_run_id = ? AND account IS NOT NULL AND TRIM(account) <> ''";
  const sql=`
    SELECT account FROM (
      SELECT account FROM qbo_records WHERE ${sourceFilter}
      UNION
      SELECT account FROM account_team_mapping WHERE active = 1 AND account IS NOT NULL AND TRIM(account) <> ''
    ) ORDER BY account COLLATE NOCASE ASC LIMIT ?
  `;
  const params=current.d1Primary?[MAX_CLIENTS+1]:[current.runId,MAX_CLIENTS+1];
  const found=await rows(dbFrom(env),sql,params);
  if (found.length > MAX_CLIENTS) throw new MeetingFinderSourceError("Client directory exceeds the safe lookup limit.");
  await assertStillPublished(env, current, options);
  return found.map(r => String(r.account || "").trim()).filter(Boolean);
}
