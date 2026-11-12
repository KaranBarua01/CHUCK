# SAGI-001 — CHUCK D1 Call Storage (production schema)

**Executed:** 2026-11-12 against CHUCK's existing D1 database **injcoedb** via the \`CHUCK_DATA_DB\` binding. **No production Workers deployed.**

**Verified successful application:** https://github.com/KaranBarua01/CHUCK/actions/runs/43222428843

## Tables

1. \`sagi_call_logs\` (**main table requested by owner**, 15 columns). Composite primary key \`(workspace_label, sagi_call_id)\` prevents duplicate ingestion within a SAGI workspace. It stores the existing client account label, SDR display name, UTC start time, local call date/hour/timezone, direction, disposition, status, duration, source update time, and audit timestamps. \`direction\` is restricted to outbound/inbound/unknown. No prospect contact fields, phone numbers, API secrets, recordings or transcripts.
2. \`sagi_hourly_aggregates\` (10 columns). One row per workspace + SDR + local date/hour/timezone + direction + disposition; includes calls count and updated timestamp. Its unique primary key prevents duplicate hourly buckets.
3. \`sagi_sync_state\` (11 columns). Cursor and status/checkpoint fields for per-workspace incremental sync. Does **not** duplicate SAGI API credentials or API-key references.

**Indexes:** \`idx_sagi_call_logs_day_workspace\`, \`idx_sagi_call_logs_workspace_source\`, \`idx_sagi_call_logs_sdr_day\`, \`idx_sagi_hourly_day_workspace\`.

All 3 tables were verified to exist, each with zero rows immediately after creation. Existing CHUCK tables and rows were untouched.

## Source of truth for SAGI ↔ client mapping

The existing \`account_team_mapping\` and \`sagi_workspace_mapping\` D1 tables already provide 30 matched client/workspace associations with key references. Those key-reference strings remain only in their existing mapping tables; the actual credentials must be resolved by CHUCK server-side secrets when implementing ingestion. The 3 SAGI workspaces without accounts remain unassigned until verified. Do not move secrets into this schema.

## Data contract and ingestion policy

- Fetch SAGI calls **inside CHUCK**, not the LYNX client. The LYNX dashboard should receive only approved, non-sensitive aggregate data.
- A call must have a stable SAGI call identifier and valid timestamp before entering \`sagi_call_logs\`. If the provider lacks a unique call ID, devise and validate a deterministic fallback **before** writing calls.
- Use UTC as the canonical event timestamp, and store its converted local call date/hour and IANA timezone. Confirm the user-facing reporting timezone before production ingestion.
- Ingestion should be an idempotent UPSERT by \`(workspace_label, sagi_call_id)\`, including changed dispositions or corrected timestamps.
- The hourly aggregate must be rebuilt for both old and new buckets when a call changes; do not increment counts blindly on retries or you will double-count.
- \`sagi_sync_state\` should record last-success only after all pages of a workspace sync are committed. Implement provider rate-limit/backoff behavior on HTTP 429, bounded pagination, and rolling reconciliation for late disposition updates.
- Dashboard filtering does **not** trigger SAGI API calls; serve from D1. Show \`last_success_at_utc\` and stale status in the UI.
- No SAGI API call ingestion, periodic sync, dashboard route, or secret change was performed by this schema-only deployment.

## Verification and rollback

- Source migration: \`chuck-data-engine/migrations/sagi-001-call-logs.sql\`.
- Executable canonical schema and constraints: \`chuck-data-engine/src/features/sagi/storage/schema.js\`.
- SQLite contract tests: \`chuck-data-engine/tests/sagi-schema.test.mjs\`.
- GitHub migration execution ran five local contract tests and a live D1 preflight before the fixed SQL statements. The live verification established all 7 expected schema objects and the expected column counts.
- The one-time local-only migration Worker, its Wrangler configuration, and its GitHub Action are removed from the branch after successful application. No permanent public HTTP route remains.
- Do not DROP these tables as a routine rollback. If a problem is found, stop ingestion, repair code/schema through a reviewed migration, and preserve source records.
