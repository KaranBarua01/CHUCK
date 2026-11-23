# QBO master vs Meeting Journey — source-of-truth cutover (2026-11-23)

## Current approved architecture
- **qbo_records**: canonical master of Meeting/NDA/RFQ QBOs, including pending, approved and rejected. Do not drop, rename, or duplicate IDs. `qbo_records.is_approved=1` is the approval-achievement gate.
- **qbo_activity**: a one-row-per-Meeting projection used for booking, ATL/TL decision, 5 displayed SDR contact attempts, 3 recent reschedule entries, PM outcome and current scheduled SDR callback. No NDA/RFQ rows.
- **chuck_meeting_ops_followups**: auditable planned reminders, completed SDR attempts, callbacks. Scheduled reminders do not count as completed contact attempts.
- **qbo_intake_events**, **chuck_meeting_ops_events**, **meeting_outcome_ledger**: durable event/audit evidence. Never treat a rolling display as the source of history.
- **qbo_intake_submissions**: temporarily retained technical orchestration and detailed source snapshot. It is NOT the business master; production `qbo_records` is. Do not delete before a separately tested migration.

## Production migration
`qbo-activity-meetings-only-20261123.sql` creates a snapshot of 428 existing NDA and RFQ activity rows, changes the master-insert trigger to fire **only for Meeting**, adds a fail-closed guard for direct nonmeeting activity writes and removes the 428 rows from the active `qbo_activity`. The rollback file restores the exact old master trigger, disables the guards and re-inserts the snapshot. No changes to `qbo_records`, existing ledgers, PM outcomes, SAGI or permissions.

Snapshot safeguard: `qbo_activity_nonmeeting_backup_20261123` is **temporary and nonauthoritative**. Its contents already exist as original master/source data. Retain through acceptance and a separate retention decision.

Verified before migration: 1,648 Meeting, 205 NDA, 223 RFQ activity rows; no nonmeeting SDR follow-up, rescheduling or PM outcome data. One NDA activity row has a submission-booking snapshot also preserved in `qbo_intake_submissions`; all NDA/RFQ activity rows have generic reporting snapshots derived from `qbo_records`.

## Why qbo_intake_submissions cannot be dropped now
Live dependencies include:
- `approvalStore.js`: `getQboIntake()`, rating/decision CAS, idempotency, original reviewer/SDR assignment, source-channel authorization and delivery events.
- `qboProductionWriter.js`: materializes current `qbo_records` from intake plus the legacy tracker and approval event for CHUCK-owned records.
- `approvalWorkflow.js`, `opsMeetingOutcomeStore.js`, `reschedule.js`, `meetingCatalog.js`: lookups and authorization on current intake approvals and ownership.
- SQL foreign keys from `qbo_intake_events`, `qbo_intake_identity_links` and `qbo_intake_identity_correction_audit` to `submission_id`.
- The table stores `submission_key` (deduplication), Slack team/channel, SDR/ATL/TL IDs, source identifiers and audit context not currently represented by the 51-column QBO master.

10 legacy/staging intake submissions were not linked to the current `qbo_records` master at audit time; they require individual classification before an intake-table cutover. Never fabricate official achievements from these rows.

## Recommended follow-up cutover (separate release)
1. Add explicitly named master approval state (PENDING/APPROVED/REJECTED), canonical actor/ownership IDs and source provenance, or retain a **narrow workflow-only identity table** keyed by Response ID for purely technical Slack idempotency fields.
2. Make new CHUCK intake create/update `qbo_records` in one idempotent, authorized D1 transaction, and build Meeting-only `qbo_activity` from the master at submission (not only after approval). ATL/TL decisions update master and linked journey and append immutable audit evidence atomically.
3. Re-key event evidence to Response ID while preserving original submission_id and event_id for dedupe/correlation and historical traceability. Migrate source-channel and reviewer-permission checks without weakening them.
4. Dual-read or reconcile master vs. intake across new submissions, ratings, approvals, rejections, reschedules, PM outcomes and retry races. Resolve missing/legacy data and confirm rollback.
5. Retire the duplicative intake business snapshot only when zero live SQL/code dependencies remain. Do not drop its event ledgers or audit records.
