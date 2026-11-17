-- COE verification uploads: metadata only. Never populate existing COE Cleaner workbooks.
-- Apply to coecleanerdb after backup. ops_sheet_tracking already exists.
CREATE TABLE IF NOT EXISTS ops_client_verification_files (
  workbook_id TEXT PRIMARY KEY,
  client_name TEXT NOT NULL,
  assigned_member_id TEXT NOT NULL,
  uploaded_by TEXT NOT NULL,
  slack_file_id TEXT NOT NULL UNIQUE,
  original_filename TEXT NOT NULL,
  stored_filename TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  size_bytes INTEGER NOT NULL CHECK(size_bytes BETWEEN 1 AND 15728640),
  uploaded_at_utc TEXT NOT NULL,
  expires_at_utc TEXT NOT NULL,
  notification_channel TEXT,
  notification_ts TEXT,
  channel_file_id TEXT,
  sent_at_utc TEXT,
  followup_at_utc TEXT,
  CHECK ((sent_at_utc IS NULL AND followup_at_utc IS NULL) OR
         (sent_at_utc IS NOT NULL AND followup_at_utc IS NOT NULL)),
  FOREIGN KEY (workbook_id) REFERENCES ops_sheet_tracking(workbook_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS idx_cv_files_client ON ops_client_verification_files(client_name, uploaded_at_utc);
CREATE INDEX IF NOT EXISTS idx_cv_files_followup ON ops_client_verification_files(followup_at_utc);
CREATE INDEX IF NOT EXISTS idx_cv_files_expiry ON ops_client_verification_files(expires_at_utc);
