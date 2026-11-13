# CHUCK canonical QBO meeting operations — source-of-truth cutover

## Scope

Only the **production** `/qbo-reschedule` and `/ops-meeting-update` workflows are changed in this release. Once `CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED=true`, an approved, CHUCK-created A-series Meeting that belongs to `qbo_records.refresh_run_id='CHUCK_SLACK'` is selected, rendered and updated directly from the official `qbo_records` row.

The QBO intake table remains the authoritative identity/ownership and approval record; the append-only `qbo_intake_events` remains the authoritative record of reschedule attempts, identity approvals/rejections, Ops attendance (prospect and client independently), 1–10 Ops rating and notes. Neither new code path requires `qbo_tracker_test` or a QFR workbook refresh.

| Data | Canonical location |
| --- | --- |
| Current meeting date, prospect wall-clock time and timezone | `qbo_records` |
| Current CT/IST conversions and slot | `qbo_records` |
| Current Show, No Show, Rescheduled state | `qbo_records` |
| Approved prospect name/email | `qbo_records` (also update intake identity metadata) |
| Original Response ID, booked date, achievement | Preserved; no new row on reschedule |
| Original SDR, ATL, TL and Slack source channel | `qbo_intake_submissions` |
| Attempt history, prior No Shows, client/prospect attendance, Ops rating/notes | `qbo_intake_events` |
| Existing QBO test-channel meetings | `qbo_tracker_test` staging path only |

### Mutation guarantees

- Production status updates are `UPDATE qbo_records AS q`, never a staging-derived `INSERT … ON CONFLICT`.
- Each direct mutation requires the original A-series ID, `CHUCK_SLACK` ownership, `record_type='Meeting'`, `qbo='Meeting'`, `is_approved=1`, current official version and authorized intake record.
- A changed or stale canonical version causes the D1 batch to fail. The audit insert has a mandatory submission reference guarded by the successful canonical UPDATE, so a conflict raises a constraint failure and **the D1 batch rolls back**.
- A completed Show cannot be rescheduled. No Show and Cancelled may be rebooked with the same ID while prior attempts remain in the event log.
- Schedule-only changes apply immediately; name/email changes still require explicit active SDR ATL/TL approval, with requester self-approval blocked.
- An Ops Show requires both prospect and client attendance. Independent attendance answers and the conditional 1–10 rating remain in audit events; no invented columns added to the 51-column official table.
- No changes to the existing numeric historical QFR IDs, calendar invitations, external OS updates or analytics achievement counting.

### Rollout and verification

1. All four CI jobs must pass, especially the strict SQLite test `python3 scripts/verify-qbo-canonical-operations.py`. Its SQLite schema deliberately has **no** `qbo_tracker_test`; it executes the actual SQL emitted by all three canonical operations (Ops, reschedule, approved identity change), tests stale-update rollback, and verifies that a historical numeric ID and original achievement remain unchanged.
2. Deploy `chuck-automation` only. Keep `CHUCK_QBO_PRODUCTION_WRITE_ENABLED=true` and `CHUCK_QBO_COMPANY_ROLLOUT_ENABLED=true`. The scoped canonical flag enables the new production path; do **not** activate `CHUCK_QBO_DB_PRIMARY_ENABLED` as part of this release.
3. On a previously approved production A-series meeting, open `/ops-meeting-update` from an authorized PM/APM account in `#ops-meetings`. The meeting selection and field values must come from `qbo_records`.
4. Mark No Show, then reschedule as original active SDR from CHUCK DM, then mark Show with valid Ops rating. Confirm one original `qbo_records` ID, date/time conversions, updated official status and audit event for each attempt. A Show must reject subsequent rescheduling.
5. Request a prospect name/email change as SDR; approve as an active ATL/TL. Confirm the official row updates only after approval and the original achievement remains unchanged. Rejection must leave official name/email unchanged.
6. Verify test-channel A-series operations continue using `qbo_tracker_test` in isolation. Existing historic numeric QFR records must not enter these mutation workflows.
7. For a live cross-check in Cloudflare D1, use a real approved A-series ID:
   ```sql
   SELECT id,actual_date,meeting_time,time_zone,meeting_datetime_ct,
          meeting_datetime_ist,prospect_name,prospect_email,
          canonical_status,verdict,is_show,is_no_show,is_rescheduled,
          achievement_date,refresh_run_id,updated_at
   FROM qbo_records WHERE id='A<YOUR_ID_NUMBER>';
   ```
   Compare audit rows using `SELECT event_id,event_type,actor_member_id,happened_at,details_json FROM qbo_intake_events WHERE submission_id=(SELECT submission_id FROM qbo_intake_submissions WHERE response_id='A<YOUR_ID_NUMBER>') ORDER BY happened_at;`
8. Rollback if needed: set `CHUCK_QBO_CANONICAL_MEETING_UPDATES_ENABLED=false` and redeploy the same Worker configuration. This re-enables the prior staging-mediated production path while preserving existing official rows and audit events. Never delete the original QBO ID or historical records to reverse a command.

### Important boundary

This is a **meeting-operation cutover**, not the full QFR workbook-retirement project. New QBO registration still passes through the intake approval and initial official-row projection. The QFR workbook refresh remains active for historical numeric records; the general Meeting Finder/Truth engine cutover is a distinct release.
