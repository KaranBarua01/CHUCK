-- Rollback for SAGI-003. Run only with the owner's approval, and only after
-- SAGI_CALL_FIELDS_ENABLED=false and SAGI_FIELDS_BACKFILL_ENABLED=false are live,
-- so no running code writes these columns. This deletes the stored provider fields
-- (including prospect contact details, notes and recording links); core call rows remain.
ALTER TABLE sagi_call_logs DROP COLUMN call_recording_url;
ALTER TABLE sagi_call_logs DROP COLUMN call_notes;
ALTER TABLE sagi_call_logs DROP COLUMN contact_name;
ALTER TABLE sagi_call_logs DROP COLUMN contact_email;
ALTER TABLE sagi_call_logs DROP COLUMN contact_number;
ALTER TABLE sagi_call_logs DROP COLUMN cost_incurred;
ALTER TABLE sagi_call_logs DROP COLUMN superagi_number_name;
ALTER TABLE sagi_call_logs DROP COLUMN superagi_number;
ALTER TABLE sagi_call_logs DROP COLUMN provider_workspace_id;
ALTER TABLE sagi_call_logs DROP COLUMN provider_user_id;
