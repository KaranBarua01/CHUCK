// Fast, bounded, date-scoped D1 reader for the deterministic Meeting Finder.
const MAX_DAILY_MEETINGS = 500;

export async function readMeetingsForDate(env, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) throw new Error('Invalid meeting date.');
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== 'function') throw new Error('CHUCK_DATA_DB binding is not available.');
  const result = await db.prepare(`
    SELECT id, account, company_name, prospect_name, actual_date, meeting_time,
           time_zone, meeting_datetime_ct, canonical_status, is_rescheduled
    FROM qbo_records
    WHERE record_type = 'Meeting' AND actual_date = ?
    ORDER BY meeting_time ASC, id ASC
    LIMIT ?
  `).bind(date, MAX_DAILY_MEETINGS + 1).all();
  const rows = Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
  if (rows.length > MAX_DAILY_MEETINGS) throw new Error('Too many meetings on this date for a safe complete lookup.');
  return rows;
}

export async function readKnownClientNames(env) {
  const db = env?.CHUCK_DATA_DB;
  if (!db || typeof db.prepare !== 'function') throw new Error('CHUCK_DATA_DB binding is not available.');
  const result = await db.prepare(`
    SELECT DISTINCT account
    FROM qbo_records
    WHERE record_type = 'Meeting' AND account IS NOT NULL AND TRIM(account) <> ''
    ORDER BY account COLLATE NOCASE ASC
    LIMIT 501
  `).all();
  const rows = Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
  if (rows.length > 500) throw new Error('Client directory exceeded the safe lookup limit.');
  return rows.map(row => String(row.account || '').trim()).filter(Boolean);
}