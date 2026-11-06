// Scheduled QFR reconciliation. No Workers AI calls or QFR workbook writes.
import { getTruthSnapshot } from "../brains/truth/reader.js";
import { syncQfrSnapshotToD1 } from "../data/qfr/sync/d1Sync.js";

export const QFR_SCHEDULE_CRONS = Object.freeze([
  "30 9 * * *", "0,30 10-22 * * *", "0 23 * * *"
]);

export function isScheduledQfrWindow(epoch) {
  const date = new Date(epoch);
  if (!Number.isFinite(date.getTime())) return false;
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  // 15:00 IST = 09:30 UTC; final run 04:30 IST = 23:00 UTC.
  return minutes >= 570 && minutes <= 1380 && minutes % 30 === 0;
}

export async function runScheduledQfrRefresh(event, env, dependencies = {}) {
  if (String(env?.CHUCK_QFR_SCHEDULED_REFRESH_ENABLED || "").toLowerCase() !== "true") {
    return { status: "disabled" };
  }
  const scheduledTime = Number(event?.scheduledTime);
  if (!isScheduledQfrWindow(scheduledTime)) return { status: "outside-window" };
  const db = env?.CHUCK_DATA_DB;
  if (!db?.prepare) throw new Error("CHUCK_DATA_DB binding is required for scheduled QFR refresh.");

  const slot = new Date(scheduledTime).toISOString().slice(0, 16);
  const runId = "SCHEDULE_" + slot.replace(/[^0-9]/g, "");
  const now = new Date().toISOString();
  // The unique run_id makes a duplicate Cron delivery harmless. A running
  // refresh from the previous 25 minutes blocks overlapping scheduled work.
  const lock = await db.prepare(`
    INSERT INTO qfr_refresh_runs
      (run_id, started_at, status, meeting_rows_seen, nonmeeting_rows_seen,
       rows_inserted, rows_updated, rows_failed, error_message)
    SELECT ?, ?, 'Running', 0, 0, 0, 0, 0, NULL
    WHERE NOT EXISTS (
      SELECT 1 FROM qfr_refresh_runs
      WHERE status = 'Running' AND started_at > ?
    )
    ON CONFLICT(run_id) DO NOTHING
  `).bind(runId, now, new Date(Date.now() - 25 * 60 * 1000).toISOString()).run();
  if (Number(lock?.meta?.changes || 0) !== 1) {
    console.log("Chuck scheduled QFR refresh skipped", { runId, reason: "duplicate-or-running" });
    return { status: "skipped", runId };
  }
  try {
    const load = dependencies.getTruthSnapshot || getTruthSnapshot;
    const sync = dependencies.syncQfrSnapshotToD1 || syncQfrSnapshotToD1;
    const snapshot = await load(env, { forceRefresh: true });
    const result = await sync(env, snapshot);
    await db.prepare(`
      UPDATE qfr_refresh_runs SET completed_at = ?, status = 'Success',
        meeting_rows_seen = ?, nonmeeting_rows_seen = ?,
        rows_inserted = ?, rows_updated = ?, rows_failed = 0
      WHERE run_id = ?
    `).bind(new Date().toISOString(), Number(result.meetingRowsSeen || 0),
      Number(result.nonmeetingRowsSeen || 0), Number(result.insertedRows || 0),
      Number(result.updatedRows || 0), runId).run();
    console.log("Chuck scheduled QFR refresh succeeded", { runId, ...result });
    return { status: "Success", runId, ...result };
  } catch (error) {
    const message = String(error?.message || error || "Unknown refresh error").slice(0, 2000);
    await db.prepare(`
      UPDATE qfr_refresh_runs SET completed_at = ?, status = 'Failed', error_message = ?
      WHERE run_id = ?
    `).bind(new Date().toISOString(), message, runId).run().catch(recordError => {
      console.error("Unable to persist scheduled refresh failure", recordError);
    });
    console.error("Chuck scheduled QFR refresh failed", { runId, error: message });
    throw error;
  }
}
