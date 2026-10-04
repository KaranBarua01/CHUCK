-- Bridge indexed staging lookups.
-- Apply manually to CHUCK_DATA_DB / injcoedb before deploying this branch.
-- These indexes let Bridge resolve 100-email batches directly without scanning
-- COE_MASTER or relying on email_directory_grid as the lookup authority.

CREATE INDEX IF NOT EXISTS idx_coe_master_email_norm
ON COE_MASTER(LOWER(TRIM(email_id)));

CREATE INDEX IF NOT EXISTS idx_email_na_email_norm
ON Email_NA_DB(LOWER(TRIM("Email Address")));

CREATE INDEX IF NOT EXISTS idx_contact_na_email_norm
ON Contact_NA_DB(LOWER(TRIM("Email Address")));

CREATE INDEX IF NOT EXISTS idx_qbo_na_email_norm
ON QBO_NA_DB(LOWER(TRIM(prospect_email)));
