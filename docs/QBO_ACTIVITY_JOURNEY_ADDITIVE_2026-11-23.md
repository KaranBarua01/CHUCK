# CHUCK QBO Activity Journey — additive release, 2026-11-23

## Contract
- `qbo_records`: immutable Response ID and official source details for Meeting, NDA and RFQ, regardless of submission's approval status. Source verification and `is_approved` still decide achievements.
- `qbo_activity`: one materialized current operational row per QBO; foreign-source and Slack events are *not* replaced. Date, Outcome, Notes may be displayed together in one cell while SQL stores structured JSON.
- Stage 1: `stage1_sdr_booking`, `stage1_atl_approval`, `stage1_tl_review`, `stage1_sdr_scheduling`, `stage1_reporting`, `approval_status`, `approval_event_id`.
- Stage 2: `sdr_followup_1..5` for completed contact attempts only; `sdr_followup_count` cannot exceed 5. Historical planned tasks remain in their existing source tables.
- Rolling reschedule: `sdr_reschedule_1..3`, `reschedule_count`; only real `RESCHEDULED` events roll. Reschedule identity requests and approvals are not rescheduling events.
- Stage 3: `pm_prospect_showed`, `pm_client_showed`, `pm_rating`, `pm_notes`, `pm_update_date_utc` and one `pm_outcome_history` JSON cell. `pm_attempt_key` keeps meeting attempts distinct.
- PM corrections are preserved by append-only `meeting_outcome_ledger` and `qbo_intake_events`, not overwritten. `qbo_activity` is only a projection.
- All employee roles, participant identities and event timestamps must come from verified source records; no generated booking or ownership facts.

## Rollout and provenance
- Schema: `chuck-automation/migrations/qbo-activity-journey-20261123.sql`. Seven additive triggers.
- Backfill: `chuck-automation/migrations/qbo-activity-journey-backfill-20261123.sql`, using `INSERT OR IGNORE` and guarded evidence updates. Already applied once to production D1 `injcoedb` after isolated D1 QA.
- Live `qbo_records` writer previously excluded pending/rejected. This release projects each production-scope source submission at intake, then updates its status on approval/rejection. No external QFR ID can be overwritten: the existing CHUCK ownership guard remains.
- QFR sync rejects any CHUCK A or dated-ID collision; `refresh_run_id='CHUCK_SLACK'` is a requirement for CHUCK updates. Other QFR rows remain unchanged.
- Historic `CHQ-*` pilot IDs **not** in official `qbo_records` are deliberately not auto-promoted; one is an explicit smoke record. Validate origin/evidence and assign official identity before treating any as production.
- Historical QFR statuses lacking verified approval data are reported as `UNVERIFIED`, never guessed.
- The older `qbo_intake_events`, `chuck_meeting_ops_events`, `chuck_meeting_ops_followups`, `meeting_outcome_ledger`, `qbo_tracker_test`, QFR ledger and audit history must remain until independent production acceptance and parity validation. **No table retirement in this release.**
- No changes to SAGI, Championship, employee roles or Admin Control permissions.

## Acceptance
1. A new valid production Meeting immediately appears in `qbo_records` with `canonical_status='Pending'` and `is_approved=0`, and has a `qbo_activity` row.
2. Approval updates `is_approved=1` and activity status; rejection keeps the record with `is_approved=0` and reviewer evidence.
3. New NDA and RFQ records are retained, with auto-acceptance reflected correctly; non-Meeting approvals are never mislabelled as ATL decisions.
4. After four reschedules, the visible slots display the latest three while the old event ledger retains the complete history.
5. PM correction retains the previous PM result in one JSON history cell.
6. SDR completed contact attempt #6 does not generate a sixth visible slot; source events remain preserved.
7. Existing QBO count, response IDs, source approvals, foreign-key checks and QFR snapshot ownership remain unchanged through the migration.
8. Check production worker deployment and real Slack submissions before declaring the intake writer fully live.
