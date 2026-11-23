# Strict two-table CHUCK QBO runtime — controlled code cutover

## User constraint
The ONLY authoritative QBO data tables will be:
1. `qbo_records` — Meeting/NDA/RFQ master business records, current approval/status, source identity, Slack delivery state and NDA/RFQ events.
2. `qbo_activity` — one row per Meeting, Stage 1 booking/ATL/TL approval through 5 recorded SDR contacts and 3 recent reschedules to PM outcome, plus **all** meeting events and scheduled tasks in JSON arrays.

No permanent `qbo_tasks` or `qbo_events` tables. Preserve the original scalar journey columns for UI/reporting.

## Production state as of 23 Nov 2026
- Stage 1: `qbo_records` 2,076; `qbo_activity` 1,648 Meeting only; 189 follow-up task records and 314 mapped events copied into JSON. 49 pilot intake events from 10 intake-only records have no canonical QBO master — do not invent a QBO for them.
- Stage 1 includes **six temporary mirroring triggers**, keeping the new JSON copies current until direct code is live. They must be removed **before retiring source tables**.
- Stage 2 direct approval/PM schema includes `qbo_records.workflow_last_decision_json`, `workflow_delivery_json` and `workflow_last_pm_event_json`, and two atomic master-to-journey triggers. Isolated D1 QA confirmed approval, callback and PM correction preservation.
- Strict feature flag: `CHUCK_QBO_STRICT_TWO_TABLES_ENABLED`. **Not set** in production. No silent traffic switch until rescheduling and cron tests are complete.
- New modules:
  - `twoTableIntakeStore.js`: original QBO columns written directly to master, ID allocated by `MAX(id)+1` in D1 INSERT, submission idempotency by unique `workflow_submission_key`, Meeting Journey initialized via master insert trigger, NDA/RFQ no activity row.
  - `twoTableApprovalStore.js`: read master by Response ID, rating events in journey, approved/rejected master mutation with atomic journal trigger, Slack delivery idempotency in `workflow_delivery_json`.
  - `twoTableJourneyStore.js`: Meeting JSON tasks/events CAS by `qbo_activity.version`, task claims/retries, due-time scan via indexed `next_scheduled_action_due_at_utc`, exact task ID deduplication.
  - `twoTableSdrRuntime.js`: SDR confirmation update, five fixed actual-attempt slots, callback scheduling, D2/D1/H2/H1 reminder sends, Slack team update delivery and statuses.
  - `twoTableQfrOutcome.js`: numeric QFR PM outcome and full correction chain in activity without modifying workbook-owned master.
  - `twoTableChuckPmOutcome.js`: CHUCK-created Meeting PM outcome updates master; atomic trigger writes current/history to activity.
- Compatibility routing added to original intake, approval, SDR, QFR PM and CHUCK PM modules; standard production remains on known-good legacy branches until flag is enabled.

## Cutover remaining
- Migrate CHUCK Meeting rescheduling and its prospect-identity review to two-table logic; remove `qbo_intake_submissions` and `qbo_intake_events` SQL from that strict path.
- Move generic meetingOpsStage tasks/events and any remaining reader/writer to two-table JSON.
- Validate one direct Slack form submission end to end with authorized role mapping, auto-approved NDA/RFQ and rejected/approved Meetings.
- Verify database mutation and reminder race protections, QFR PM corrections, 5-attempt cap, callback date/time and stale sent-message claims.
- Reconcile D1 with old tables and archive 10 intake-only pilot records/49 events; do **not** fabricate QBO achievements.
- Enable strict flag, verify no SQL writes or reads to old tables in the strict path, then archive/drop redundant old QBO tables/triggers and update views. Deleting older data before these tests is prohibited.
