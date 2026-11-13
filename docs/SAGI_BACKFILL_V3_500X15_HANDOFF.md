# SAGI Backfill V3 — 500 calls x 15 pages (33 workspaces)

## Scope
- Endpoint: /api/external/calls/list?page=N&page_size=500&sort_by=call_date&sort_order=desc.
- Maximum 15 historical pages per workspace, stopping early at the provider total.
- Initial maximum 7,500 source positions/workspace and 247,500 positions across 33.
- On HTTP 500, HTTP 413 or bounded-response overflow, downshift: 500 -> 250 -> 100 -> 50. Always restart at page 1 when page size changes.
- Maximum ONE historical page per workspace in each existing 18:00–01:00 IST hourly cron invocation. Two workspace workers run concurrently.
- Independently switch each completed/capped workspace back to hourly sorted recent-call reconciliation.
- Retain original 04:00 UTC CHUCK maintenance cron and current private D1 binding.

## D1 identity and migration
- Whitelisted call metadata is idempotently upserted using PRIMARY KEY(workspace_label,sagi_call_id). Same call ID in different workspaces is safe.
- Never delete stored call rows, raw contact PII, recordings or transcripts.
- New sagi_backfill_state table defaults page_size to 500.
- Any unfinished legacy 999-call checkpoint resets to page 1 at size 500 under the workspace lease; rows already stored remain untouched.
- For an existing non-terminal next_page above 15, mark capped without fetching another page.
- A changed page size never reuses the previous page cursor.

## Completeness warning
- Bremer previously reported 9,056 calls. A 500 x 15 historical cap can cover at most 7,500 latest source positions, leaving approximately 1,556 older calls outside the initial backfill.
- A fallback to 250/100/50 retains the 15 PAGE cap, so covers fewer source positions.
- A date-only sort lacks a verified stable secondary tie-breaker, so offset drift can affect historical completeness.
- Report phase=capped separately from phase=complete. The hourly sync may later encounter older records but does not certify complete history.

## Cloudflare D1 Studio checks
```sql
SELECT workspace_label, phase, page_size, next_page, source_total, rows_fetched, last_error_code
FROM sagi_backfill_state ORDER BY workspace_label;

SELECT workspace_label, COUNT(*) AS stored_calls, MAX(last_seen_at_utc) AS last_write_utc
FROM sagi_call_logs GROUP BY workspace_label;
```

Activation stays SAGI_BACKFILL_ENABLED=true. Same hourly cron 30 12-19 * * * UTC.
