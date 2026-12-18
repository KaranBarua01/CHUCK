-- Rollback for SAGI-004. Run only with the owner's approval, and only after
-- SAGI_IDENTITY_STAMP_ENABLED=false is live, so no running code writes these columns.
-- Removes the stamped ids only; every call row and all other columns remain.
DROP INDEX IF EXISTS idx_sagi_call_logs_sdr_user_day;
DROP INDEX IF EXISTS idx_sagi_call_logs_client_day;
ALTER TABLE sagi_call_logs DROP COLUMN sdr_user_id;
ALTER TABLE sagi_call_logs DROP COLUMN client_id;
