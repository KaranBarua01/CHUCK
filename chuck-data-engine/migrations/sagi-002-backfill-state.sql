-- SAGI-002. Optional, additive historical backfill progress on injcoedb.
-- Used only when SAGI_BACKFILL_ENABLED=true on chuck-data-engine.
-- Also created idempotently by the worker on first backfill invocation.
-- Existing older states created with 999/page are converted to 500/page by
-- the worker before continuing; stored call rows are never deleted.
CREATE TABLE IF NOT EXISTS sagi_backfill_state (
 workspace_label TEXT PRIMARY KEY NOT NULL,
 phase TEXT NOT NULL DEFAULT 'pending'
  CHECK(phase IN ('pending','running','complete','capped','error','rate_limited')),
 page_size INTEGER NOT NULL DEFAULT 500 CHECK(page_size IN (500,250,100,50)),
 next_page INTEGER NOT NULL DEFAULT 1 CHECK(next_page>=1),
 source_total INTEGER,
 rows_fetched INTEGER NOT NULL DEFAULT 0,
 provider_workspace_id TEXT,
 oldest_call_date TEXT,
 last_attempt_at_utc TEXT,
 completed_at_utc TEXT,
 last_error_code TEXT,
 updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) WITHOUT ROWID;
