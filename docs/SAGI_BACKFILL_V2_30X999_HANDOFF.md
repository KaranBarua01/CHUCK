> SUPERSEDED for production on 2026-11-13: See docs/SAGI_BACKFILL_V3_500X15_HANDOFF.md. The policy is now 500 calls/page, 15 pages max/workspace. This file describes the previous 999 x 30 implementation and is retained only for historical context.

# SAGI Backfill V2: 30 x 999 maximum, followed by hourly reconciliation

## Objective
Collect historical metadata from all 33 SuperAGI workspaces before relying on the
LYNX hourly dashboards. This is an **opt-in migration**, not an automatic
production change. Does not add Workers, expose keys, or store prospect PII.

## API
- Fixed endpoint: /api/external/calls/list.
- Auth: X-API-KEY, existing 33 CHUCK Worker secret bindings.
- Sorting: sort_by=call_date&sort_order=desc (original May 2026
  Power Automate design). **Live provider support is not yet verified.**
- Target maximum: 30 * 999 = 29,970 source positions per workspace.
  Shorter histories finish as soon as page * size >= provider total.
- A 999-page is not guaranteed to fit the configured 2 MiB safe response
  limit. Oversize or HTTP 500/413 downshifts: 999 -> 500 -> 250 -> 100 -> 50.
  Page-size changes restart at page 1, with idempotent D1 upserts.
- Older rows might be missed if offset pagination order changes, especially
  for multiple calls on the same call_date. The API needs a stable secondary
  sort or snapshot/page-key cursor for provable completeness. Report
  'capped' separately from 'complete'.

## D1 and safety
- Existing data: injcoedb.sagi_call_logs (PK workspace_label+sagi_call_id).
- Separate progress table: sagi_backfill_state, one row per workspace.
  It is created automatically on the first opt-in run, or by
  migrations/sagi-002-backfill-state.sql.
- Records written: whitelisted call ID, workspace label, SDR label, UTC
  timestamp, direction, disposition, status, duration. Never store contact
  numbers/emails, recording or transcripts.
- Upsert in chunks of 50 statements; page checkpoint only after all chunks
  succeed. Recoverable duplicates are safe.
- At most one historical page per workspace per hourly cron invocation,
  with two concurrent workspaces, and fail-fast on provider 429.
- Existing daily maintenance cron (04:00 UTC) is unchanged.

## Launch sequence
1. Live pilot: Read page 1 sorted, page_size=999 for Bremer only; confirm
   HTTP 200, descending dates, complete response, body size, and workspace ID.
   Use only safe summary metrics; never log raw records. Confirm time and
   per-page semantics, including page 2 for deterministic boundary ordering.
2. Verify D1 write and Worker CPU budgets against the $5 Cloudflare constraint.
   Official plan limits differ materially between Workers Free and Paid.
3. Deploy code with SAGI_BACKFILL_ENABLED=false (existing hourly logic unchanged).
4. Activate SAGI_BACKFILL_ENABLED=true only after successful pilot and cost gate.
   The existing 18:00-01:00 IST hourly cron first runs the bounded backfill.
5. D1 inspection:
   SELECT workspace_label, phase, page_size, next_page,
          source_total, rows_fetched, last_error_code, completed_at_utc
   FROM sagi_backfill_state ORDER BY workspace_label;
6. Each workspace independently resumes sorted hourly recent-page reconciliation
   once its backfill phase becomes complete (exhausted) or capped (29,970
   positions processed). Other workspaces continue historical backfill.
7. Compare D1 unique call counts to provider totals; do not label 'capped'
   as complete historical coverage.

## Important caveat
A failed or rate-limited workspace must not prevent already completed accounts
from returning to hourly updates. A provider-wide 429 pauses additional batches
for the current cron invocation, while preserving all checkpoints.
The sorted by-date API provides no verified secondary tie-breaker, so identical
call_date values across page boundaries can still produce offset drift.

## Monitoring queries
Historical progress:
SELECT workspace_label, phase, page_size, next_page, source_total,
       rows_fetched, last_error_code FROM sagi_backfill_state
ORDER BY workspace_label;

Unique stored calls:
SELECT workspace_label, COUNT(*) AS calls,
       MAX(last_seen_at_utc) AS last_write_utc
FROM sagi_call_logs GROUP BY workspace_label;

Normal post-backfill sync:
SELECT workspace_label, status, calls_synced_total,
       last_success_at_utc, last_error_code
FROM sagi_sync_state ORDER BY workspace_label;
