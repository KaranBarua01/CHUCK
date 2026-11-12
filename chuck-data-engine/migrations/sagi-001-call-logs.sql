-- SAGI-001: Additive, CHUCK-owned D1 tables in injcoedb. Applies no changes to existing CHUCK tables.
-- Main table requested: sagi_call_logs. Never store SAGI API keys or prospect/phone details.
-- Run only against injcoedb through CHUCK's existing CHUCK_DATA_DB binding.

CREATE TABLE IF NOT EXISTS sagi_call_logs (
    workspace_label TEXT NOT NULL,
    sagi_call_id TEXT NOT NULL,
    client_account TEXT,
    sdr_name TEXT,
    started_at_utc TEXT NOT NULL,
    call_date_local TEXT NOT NULL,
    call_hour_local INTEGER NOT NULL CHECK (call_hour_local BETWEEN 0 AND 23),
    call_timezone TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound','unknown')),
    disposition TEXT NOT NULL DEFAULT 'Unknown',
    call_status TEXT,
    duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
    source_updated_at_utc TEXT,
    ingested_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (workspace_label, sagi_call_id)
  ) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_day_workspace
    ON sagi_call_logs(call_date_local, workspace_label, call_hour_local, direction, disposition);

CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_workspace_source
    ON sagi_call_logs(workspace_label, source_updated_at_utc);

CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_sdr_day
    ON sagi_call_logs(sdr_name, call_date_local, direction);

CREATE TABLE IF NOT EXISTS sagi_hourly_aggregates (
    workspace_label TEXT NOT NULL,
    client_account TEXT,
    sdr_name TEXT NOT NULL DEFAULT 'Unassigned',
    call_date_local TEXT NOT NULL,
    call_hour_local INTEGER NOT NULL CHECK (call_hour_local BETWEEN 0 AND 23),
    call_timezone TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('outbound','inbound','unknown')),
    disposition TEXT NOT NULL DEFAULT 'Unknown',
    calls_count INTEGER NOT NULL DEFAULT 0 CHECK (calls_count >= 0),
    refreshed_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (workspace_label, sdr_name, call_date_local, call_hour_local, call_timezone, direction, disposition)
  ) WITHOUT ROWID;

CREATE INDEX IF NOT EXISTS idx_sagi_hourly_day_workspace
    ON sagi_hourly_aggregates(call_date_local, workspace_label, direction);

CREATE TABLE IF NOT EXISTS sagi_sync_state (
    workspace_label TEXT PRIMARY KEY NOT NULL,
    cursor TEXT,
    status TEXT NOT NULL DEFAULT 'never' CHECK (status IN ('never','running','success','error','rate_limited')),
    last_attempt_at_utc TEXT,
    last_success_at_utc TEXT,
    last_source_updated_at_utc TEXT,
    next_retry_at_utc TEXT,
    last_error_code TEXT,
    consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
    calls_synced_total INTEGER NOT NULL DEFAULT 0 CHECK (calls_synced_total >= 0),
    updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) WITHOUT ROWID;
