# CHUCK QBO — forward-only YYMMDD-n Meeting Response IDs

Date: 20 November 2026. Scope: CHUCK Slack QBO intake, official D1, and related QBO workflows.

## Decision

**Do not delete or change existing A-series or CHQ identities.** Production `A1`–`A6` remain their original keys, alongside historic `CHQ-...` and numeric Microsoft QFR source IDs.

**From deployment onward, each NEW Meeting QBO submitted through the existing Slack QBO form uses `YYMMDD-n`:**
- The `YYMMDD` prefix is derived from the required **Date Meeting Was Booked** (`booked_date`) field, *not* the meeting execution date or the server's current timestamp.
- The suffix starts at 1 separately for each booking date: e.g. `261120-1`, `261120-2`, `261121-1`.
- If the same booking date is entered later, allocation resumes after the highest already allocated suffix for that date. No ID is reused.
- NDA/RFQ submissions retain the existing A-series allocator. No conversion to `YYMMDD` is requested for these non-meeting QBO types.
- New Meeting submissions are still **PENDING** until eligible ATL/TL approval, when their same ID is projected into official `qbo_records`. Rescheduling never creates a second QBO achievement.

## Source ownership and collision boundaries

- Plain `997`, `1103` style IDs are historical QFR source IDs (not CHUCK).
- `A1` etc and `YYMMDD-n` are CHUCK-owned, despite the new date ID starting with digits.
- Use `refresh_run_id='CHUCK_SLACK'` plus the linked CHUCK intake and approval evidence to authorize official D1 writes. Never infer source solely from leading digits.
- QFR normalizers in both Workers must **reject** CHUCK-owned A-series and dated IDs.
- D1 `qbo_records` always retains original achievement dates, source ownership and historical IDs.

## No new tables, databases or migrations

Reuse the existing `qbo_rid_sequence` A row as an atomic write mutex inside the same D1 batch as the new intake INSERT. For a dated Meeting, update only its `updated_at` (do not increment the A series), then select one plus the maximum daily suffix found in existing `qbo_intake_submissions`, `qbo_tracker_test` and `qbo_records`. For NDA/RFQ, the existing A sequence increment is unchanged.

The existing `submission_key` unique constraint makes a repeated Slack form submission idempotent. An aborted D1 batch does not consume a daily number. No counter synchronization via KV or a JavaScript in-memory lock is used.

No existing `response_id`, `id`, `meeting_id` or immutable audit record is migrated.

## Downstream behavior

The existing QBO production projection, ATL/TL approval cards, R2 recording archive, reschedule picker/identity review, SDR call/confirmation tracker and Ops PM outcome form now accept dated Meetings as CHUCK-owned. Old A-series Meetings retain the same features. Plain numeric QFR records remain read-only for source-owned edits and keep `meeting_outcome_ledger` outcomes.

`LYNX` QBO Admin uses a text Response ID validator that already accepts hyphens, so no front-end migration is necessary.

## Verification

- Unit tests for date validation and ID-source isolation.
- Real SQLite transaction tests for two same-date Meetings, a next-date reset, historical/orphan record collision avoidance, and failed-batch rollback.
- Slack intake tests assert Meeting uses daily allocator and NDA uses original A counter.
- QFR rejection tests in both Workers.
- Unified Meeting catalog tests show QFR numeric, historical A and newly dated CHUCK records side by side.
- Cloudflare branch and merged-main build checks.
- Read-only production D1 checks: existing `A1`–`A6`, QFR numeric row counts, QBO approvals and outcomes unchanged.

If downstream systems have already exported A IDs, those references remain valid. Never retroactively relabel historic Slack threads or R2 recording objects.

## Rollback

Roll back code to the retained prior Worker version. Previously allocated `YYMMDD-n` source rows must remain immutable and independently readable; a code rollback to an A-only reader would temporarily hide those future rows, so disable new dated intake before rolling back to an old binary.
