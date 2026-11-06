// One D1-backed lease for BOTH manual and scheduled QFR-to-D1 refreshes.
// SQLite serializes this conditional INSERT; uniqueness of run_id also guards
// repeated Cron deliveries. No new Worker, queue or database binding required.
export const REFRESH_LEASE_MS = 20 * 60 * 1000;

function getDb(env) {
  const db = env?.CHUCK_DATA_DB;
  if (!db?.prepare) throw new Error('CHUCK_DATA_DB D1 binding is not available.');
  return db;
}
function rows(result) {
  return Array.isArray(result?.results) ? result.results : Array.isArray(result) ? result : [];
}

export async function acquireQfrRefreshLease(env, { runId, now = Date.now() } = {}) {
  const db = getDb(env);
  const id = String(runId || '').trim();
  if (!id || id.length > 140) throw new Error('A bounded, non-empty QFR refresh run ID is required.');
  const startedAt = new Date(now).toISOString();
  const staleBefore = new Date(now - REFRESH_LEASE_MS).toISOString();
  const result = await db.prepare(`
    INSERT INTO qfr_refresh_runs
      (run_id, started_at, status, meeting_rows_seen, nonmeeting_rows_seen,
       rows_inserted, rows_updated, rows_failed, error_message)
    SELECT ?, ?, 'Running', 0, 0, 0, 0, 0, NULL
    WHERE NOT EXISTS (
      SELECT 1 FROM qfr_refresh_runs
      WHERE status = 'Running' AND started_at > ?
    )
    ON CONFLICT(run_id) DO NOTHING
  `).bind(id, startedAt, staleBefore).run();
  const acquired = Number(result?.meta?.changes || 0) === 1;
  if (!acquired) {
    console.log(JSON.stringify({event:'chuck_qfr_refresh_lease',run_id:id,status:'skipped',reason:'duplicate-or-active'}));
  }
  return { acquired, runId:id, startedAt, reason:acquired?'':'duplicate-or-active' };
}

export async function markQfrRefreshFailed(env, runId, error, { failedRows = 0 } = {}) {
  const db = getDb(env);
  const message = String(error?.message || error || 'Unknown QFR error').slice(0, 1900);
  try {
    await db.prepare(`
      UPDATE qfr_refresh_runs
      SET status = 'Failed', completed_at = ?, rows_failed = ?, error_message = ?
      WHERE run_id = ? AND status = 'Running'
    `).bind(new Date().toISOString(), Math.max(0,Number(failedRows)||0), message, String(runId)).run();
  } catch (persistError) {
    console.error('QFR refresh failure could not be recorded',{runId,error:String(persistError?.message || persistError).slice(0,200)});
  }
}

export async function readQfrRefreshHealth(env, { now = Date.now() } = {}) {
  const db=getDb(env);
  const result=await db.batch([
    db.prepare(`SELECT run_id, started_at, completed_at, status,
      meeting_rows_seen, nonmeeting_rows_seen, rows_inserted, rows_updated,
      rows_failed, error_message FROM qfr_refresh_runs
      WHERE status = 'Success' ORDER BY completed_at DESC LIMIT 1`),
    db.prepare(`SELECT run_id, started_at, completed_at, status, error_message
      FROM qfr_refresh_runs WHERE status = 'Failed'
      ORDER BY started_at DESC LIMIT 1`),
    db.prepare(`SELECT run_id, started_at, status FROM qfr_refresh_runs
      WHERE status = 'Running' ORDER BY started_at DESC LIMIT 1`)
  ]);
  const success=rows(result?.[0])[0]||null;
  const failure=rows(result?.[1])[0]||null;
  const running=rows(result?.[2])[0]||null;
  const minutesSinceSuccess=success?.completed_at
    ? Math.max(0,Math.floor((now-Date.parse(success.completed_at))/60000))
    : null;
  const stale=minutesSinceSuccess===null||!Number.isFinite(minutesSinceSuccess)||minutesSinceSuccess>60;
  return {lastSuccess:success,lastFailure:failure,activeRun:running,
    minutesSinceSuccess: Number.isFinite(minutesSinceSuccess)?minutesSinceSuccess:null,
    stale, healthy:!stale && !running};
}
