-- SAGI-003. Additive provider fields on the existing sagi_call_logs table (injcoedb).
-- Ten nullable columns, no new tables, no new views, no index changes.
-- The primary key (workspace_label, sagi_call_id) and every existing column are unchanged.
-- workspace_label stays the manually configured label; provider_workspace_id is informational only.
--
-- Apply ONCE, only with the owner's explicit approval, BEFORE setting
-- SAGI_CALL_FIELDS_ENABLED=true on chuck-data-engine. ADD COLUMN is not idempotent in SQLite:
-- re-running fails with "duplicate column name" and changes nothing.
-- Check first: SELECT name FROM pragma_table_info('sagi_call_logs');
-- Rollback: sagi-003-call-provider-fields.rollback.sql
ALTER TABLE sagi_call_logs ADD COLUMN provider_user_id TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN provider_workspace_id TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN superagi_number TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN superagi_number_name TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN cost_incurred REAL;
ALTER TABLE sagi_call_logs ADD COLUMN contact_number TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN contact_email TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN contact_name TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN call_notes TEXT;
ALTER TABLE sagi_call_logs ADD COLUMN call_recording_url TEXT;
