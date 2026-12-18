/**
 * SAGI-001: additive storage in CHUCK_DATA_DB (injcoedb).
 * SAGI-003 adds provider fields to sagi_call_logs, including prospect contact
 * details, notes and recording links (owner-approved 2026-12-18). Never store
 * API secrets, user_email or transcripts, never return these columns from a
 * public or aggregate route, and never add a public D1 or SAGI-key binding to LYNX.
 */
export const SAGI_SCHEMA_OBJECT_NAMES = Object.freeze([
 'sagi_call_logs',
 'sagi_hourly_aggregates',
 'sagi_sync_state',
 'idx_sagi_call_logs_day_workspace',
 'idx_sagi_call_logs_workspace_source',
 'idx_sagi_call_logs_sdr_day',
 'idx_sagi_hourly_day_workspace'
]);

export const SAGI_SCHEMA_STATEMENTS = Object.freeze([
 `CREATE TABLE IF NOT EXISTS sagi_call_logs (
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
  ) WITHOUT ROWID`,
 `CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_day_workspace
    ON sagi_call_logs(call_date_local, workspace_label, call_hour_local, direction, disposition)`,
 `CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_workspace_source
    ON sagi_call_logs(workspace_label, source_updated_at_utc)`,
 `CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_sdr_day
    ON sagi_call_logs(sdr_name, call_date_local, direction)`,
 `CREATE TABLE IF NOT EXISTS sagi_hourly_aggregates (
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
  ) WITHOUT ROWID`,
 `CREATE INDEX IF NOT EXISTS idx_sagi_hourly_day_workspace
    ON sagi_hourly_aggregates(call_date_local, workspace_label, direction)`,
 `CREATE TABLE IF NOT EXISTS sagi_sync_state (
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
  ) WITHOUT ROWID`
]);

/** SAGI-003 columns, in migration order. Keep in step with migrations/sagi-003-*.sql. */
export const SAGI_CALL_PROVIDER_FIELD_COLUMNS = Object.freeze([
 ['provider_user_id','TEXT'],
 ['provider_workspace_id','TEXT'],
 ['superagi_number','TEXT'],
 ['superagi_number_name','TEXT'],
 ['cost_incurred','REAL'],
 ['contact_number','TEXT'],
 ['contact_email','TEXT'],
 ['contact_name','TEXT'],
 ['call_notes','TEXT'],
 ['call_recording_url','TEXT']
].map(entry=>Object.freeze(entry)));
export const SAGI_CALL_PROVIDER_FIELD_NAMES = Object.freeze(SAGI_CALL_PROVIDER_FIELD_COLUMNS.map(([name])=>name));
export const SAGI_CALL_PROVIDER_FIELD_MIGRATION = Object.freeze(SAGI_CALL_PROVIDER_FIELD_COLUMNS
 .map(([name,type])=>`ALTER TABLE sagi_call_logs ADD COLUMN ${name} ${type}`));

/** SAGI-004 LYNX identity columns and indexes. Keep in step with migrations/sagi-004-*.sql. */
export const SAGI_CALL_IDENTITY_MIGRATION = Object.freeze([
 'ALTER TABLE sagi_call_logs ADD COLUMN client_id INTEGER',
 'ALTER TABLE sagi_call_logs ADD COLUMN sdr_user_id INTEGER',
 'CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_client_day ON sagi_call_logs(client_id, call_date_local)',
 'CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_sdr_user_day ON sagi_call_logs(sdr_user_id, call_date_local)'
]);

export const SAGI_EXPECTED_TABLE_COLUMNS = Object.freeze({
 sagi_call_logs: [
  'workspace_label','sagi_call_id','client_account','sdr_name','started_at_utc',
  'call_date_local','call_hour_local','call_timezone','direction','disposition',
  'call_status','duration_seconds','source_updated_at_utc','ingested_at_utc','last_seen_at_utc'
 ],
 sagi_hourly_aggregates: [
  'workspace_label','client_account','sdr_name','call_date_local','call_hour_local',
  'call_timezone','direction','disposition','calls_count','refreshed_at_utc'
 ],
 sagi_sync_state: [
  'workspace_label','cursor','status','last_attempt_at_utc','last_success_at_utc',
  'last_source_updated_at_utc','next_retry_at_utc','last_error_code',
  'consecutive_failures','calls_synced_total','updated_at_utc'
 ]
});
