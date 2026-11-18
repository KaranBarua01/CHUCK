# CHUCK Meeting Outcome Ledger — release and verification

## Scope / source ownership

- Booking, original QBO achievement, initial QFR verdict, original numeric Response ID and source freshness remain owned by Microsoft Forms / QFR synchronization.
- CHUCK PM-confirmed **prospect attendance**, **client attendance**, **1–10 Ops quality rating**, **notes**, **corrected Show/No Show**, **actor**, **time**, and **attempt history** live in `meeting_outcome_ledger` for numeric IDs.
- Existing A-series outcome events continue living in `qbo_intake_events`; `meeting_outcome_unified_history` exposes both data streams without copying/mutating A-series events.
- `meeting_outcome_current` resolves the latest correction **per attempt**. A rescheduled meeting is a distinct attempt, identified from its normalized date, local meeting time and timezone. This is not a claim that its former outcome applies to the new attempt.
- QFR continues publishing every four hours. The ledger is not part of its UPSERT column set. Therefore PM outcome records survive a QFR refresh, but legacy consumers of `qbo_records.verdict` **will not automatically see a PM correction** until those consumers use a guarded ledger-aware read path.
- Historical numeric QFR records are not backfilled with invented attendance or quality scores.

## Deployment gates

1. Review branch and run `node --test tests/meeting-outcome-ledger.test.mjs` and `python3 scripts/verify-meeting-outcome-ledger.py` from `chuck-automation/`. Run existing full CHUCK checks as resources allow.
2. Capture Cloudflare D1 time-travel bookmark; confirm `qbo_records` and `qbo_intake_events` exist in `injcoedb`.
3. Apply `chuck-automation/migrations/meeting-outcome-ledger-001.sql` to production D1, verify `meeting_outcome_ledger`, `meeting_outcome_current` and `meeting_outcome_unified_history`. No historical attendance should be inferred or written.
4. Deploy GitHub source to `chuck-automation` with `CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED=false`; verify existing A-series PM update remains unchanged and QFR refresh succeeds.
5. For a controlled PM pilot, set `CHUCK_QFR_MEETING_OUTCOME_LEDGER_ENABLED=true` only after protected SQL and role-scoped denial tests. Perform a real signed Slack test in `#ops-meetings` with an approved numeric-ID meeting and an active PM/APM identity. Confirm a separate ledger record appears but the original QFR `qbo_records` row is not mutated by the PM.
6. Correct the same meeting (Show → No Show or reverse). Confirm the second event links to the previous event, `meeting_outcome_current` reports the corrected status, and the original QBO achievement remains identical.
7. Run the scheduled or controlled QFR refresh and verify that the outcome events still exist, the current verdict is the PM-corrected verdict in the ledger, and no source-owned fields/legacy primary records were modified.
8. Verify direct Slack DM / `#ops-meetings` access, unauthorized actors, stale sessions, numeric-ID lookup and duplicate Slack retry behavior.
9. Restrict access to history and notes to authorized internal PM/APM/Admin scopes; do not expose the unified quality view in public Insights.
10. For rollback, turn the new flag **off**. Preserve all ledger history. Never delete, rewrite or fabricate an original QFR record.

## Read-only D1 inspection

```sql
SELECT response_id,source_system,attempt_key,verdict,prospect_showed,
       client_showed,ops_rating,notes,recorded_by_member_id,recorded_at_utc
FROM meeting_outcome_unified_history
WHERE response_id=?
ORDER BY recorded_at_utc DESC,event_id DESC;
```

This is the first quality-inspection surface; the existing `/ops-meeting-update` modal also displays history for the selected QFR meeting attempt. A dedicated LYNX dashboard can consume this view later, but only behind server-side record-scope authorization.

## Scope not covered by this release

- No Microsoft Excel workbook writeback.
- No automatic rewriting of `qbo_records.verdict` or other QFR-owned columns.
- No automatic changes to downstream public dashboard metrics until ledger-aware views are incorporated there.
- No new Worker, database or external service.
