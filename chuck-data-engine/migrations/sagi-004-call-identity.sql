-- SAGI-004. LYNX identity on the existing sagi_call_logs table (injcoedb).
-- Two nullable columns and two indexes; no new tables or views, no row changes.
--   client_id   = client_registry.client_id of the call's workspace (sagi_workspace_mapping)
--   sdr_user_id = user_registry.user_id of the caller (LYNX's exact normalized name match)
-- Written only by chuck-data-engine when SAGI_IDENTITY_STAMP_ENABLED=true.
--
-- Apply ONCE, with the owner's approval, BEFORE a version with
-- SAGI_IDENTITY_STAMP_ENABLED=true is promoted. ADD COLUMN is not idempotent in SQLite:
-- re-running fails with "duplicate column name" and changes nothing.
-- Check first: SELECT name FROM pragma_table_info('sagi_call_logs');
-- Rollback: sagi-004-call-identity.rollback.sql
ALTER TABLE sagi_call_logs ADD COLUMN client_id INTEGER;
ALTER TABLE sagi_call_logs ADD COLUMN sdr_user_id INTEGER;
CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_client_day ON sagi_call_logs(client_id, call_date_local);
CREATE INDEX IF NOT EXISTS idx_sagi_call_logs_sdr_user_day ON sagi_call_logs(sdr_user_id, call_date_local);
