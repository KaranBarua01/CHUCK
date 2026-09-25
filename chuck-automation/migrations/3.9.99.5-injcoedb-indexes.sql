-- Apply manually to CHUCK_DATA_DB / injcoedb.
-- Supports candidate-only QBO lookups without full-table scans.
CREATE INDEX IF NOT EXISTS idx_qbo_records_prospect_email_norm
ON qbo_records(LOWER(TRIM(prospect_email)))
WHERE prospect_email IS NOT NULL AND TRIM(prospect_email) <> '';

CREATE INDEX IF NOT EXISTS idx_coe_master_email_norm
ON COE_MASTER(LOWER(TRIM(email_id)));
