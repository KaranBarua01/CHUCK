import {canPerform} from './authorization.js';
import {canTransition} from './jobStates.js';

// A guarded UPDATE and conditional audit INSERT run in one D1 batch transaction.
// SQLite changes() applies to the preceding guarded UPDATE within the same
// connection/transaction. Every success has exactly one cancellation audit row.
export async function cancelOwnedJob(db, job, principal, eventId) {
  if (!db || typeof db.batch !== 'function' || !job ||
      typeof eventId !== 'string' || eventId.length < 12 ||
      !canPerform(principal, 'cancel_own_job', job.requester_id) ||
      !canTransition(job.state, 'cancelled', principal.role)) return false;
  const results = await db.batch([
    db.prepare(`UPDATE chmi_jobs SET state = 'cancelled', cancel_requested = 1,
      updated_at = CURRENT_TIMESTAMP
      WHERE job_id = ? AND requester_id = ? AND state = ? AND cancel_requested = 0`)
      .bind(job.job_id, principal.id, job.state),
    db.prepare(`INSERT INTO chmi_audit(event_id, job_id, actor_id, action, reason)
      SELECT ?, ?, ?, 'job_cancel_requested', 'requester_cancel'
      WHERE changes() = 1`)
      .bind(eventId, job.job_id, principal.id),
  ]);
  const changed = results?.[0]?.meta?.changes;
  const audited = results?.[1]?.meta?.changes;
  if (changed === 1 && audited !== 1) {
    throw new Error('Cancellation audit invariant failed');
  }
  return changed === 1;
}
