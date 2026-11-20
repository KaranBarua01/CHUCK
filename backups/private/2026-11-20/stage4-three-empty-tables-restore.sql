-- CHUCK STAGE 4: restore ONLY the three retired EMPTY tables in an isolated SQLite or D1 database.

-- Exact original sqlite_master DDL captured from injcoedb on 2026-11-20.

-- These tables had ZERO rows at retirement preflight; no account/client data is stored here.

-- Original D1 Time Travel bookmark: 000007ca-00000000-00005129-025f34c4f46be9ddbc2b9010caf8433b

-- This restores schema, indexes and immutable triggers. Do not run on a database where these tables exist.

BEGIN TRANSACTION;

CREATE TABLE admin_control_audit_log(event_id TEXT PRIMARY KEY NOT NULL,operator_id TEXT NOT NULL CHECK(operator_id IN ('ADMIN@CHUCK','PRANIL@CHUCK','KP@CHUCK','Bed@CHUCK','KH@CHUCK')),entity_type TEXT NOT NULL CHECK(entity_type IN ('account','sdr')),entity_key TEXT NOT NULL,action TEXT NOT NULL CHECK(action IN ('account.create','account.assign','sdr.create','sdr.assign')),before_json TEXT,after_json TEXT NOT NULL,reason TEXT NOT NULL,created_at TEXT NOT NULL);

CREATE TABLE lynx_admin_mapping_action_audit (
 event_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL, entity_type TEXT NOT NULL
 CHECK(entity_type IN ('person','account')), entity_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('create','update')),
 actor_member_id TEXT NOT NULL, reason TEXT NOT NULL,
 before_json TEXT, after_json TEXT NOT NULL,
 recorded_at TEXT NOT NULL, guard INTEGER NOT NULL CHECK(guard=1)
);

CREATE TABLE sagi_hourly_aggregates (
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

CREATE INDEX idx_admin_control_audit_entity ON admin_control_audit_log(entity_type,entity_key,created_at);

CREATE INDEX idx_admin_control_audit_operator ON admin_control_audit_log(operator_id,created_at);

CREATE INDEX idx_lynx_admin_mapping_audit_entity_time
 ON lynx_admin_mapping_action_audit(entity_type,entity_key,recorded_at);

CREATE INDEX idx_sagi_hourly_day_workspace
    ON sagi_hourly_aggregates(call_date_local, workspace_label, direction);

CREATE TRIGGER admin_control_audit_immutable_delete BEFORE DELETE ON admin_control_audit_log BEGIN SELECT RAISE(ABORT,'Admin Control audit events cannot be deleted'); END;

CREATE TRIGGER admin_control_audit_immutable_update BEFORE UPDATE ON admin_control_audit_log BEGIN SELECT RAISE(ABORT,'Admin Control audit events cannot be updated'); END;

COMMIT;

PRAGMA foreign_key_check;
