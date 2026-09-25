CREATE TABLE IF NOT EXISTS coe_data_jobs (
  job_id TEXT PRIMARY KEY,
  command TEXT NOT NULL,
  requester_slack_id TEXT NOT NULL,
  source_file TEXT,
  workbook_name TEXT,
  total_rows INTEGER NOT NULL DEFAULT 0,
  matched_rows INTEGER NOT NULL DEFAULT 0,
  inserted_rows INTEGER NOT NULL DEFAULT 0,
  updated_rows INTEGER NOT NULL DEFAULT 0,
  skipped_rows INTEGER NOT NULL DEFAULT 0,
  failed_rows INTEGER NOT NULL DEFAULT 0,
  estimated_write_units INTEGER NOT NULL DEFAULT 0,
  estimated_read_units INTEGER NOT NULL DEFAULT 0,
  completed_batches INTEGER NOT NULL DEFAULT 0,
  total_batches INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING',
  error_message TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_coe_data_jobs_created_at ON coe_data_jobs(created_at);
CREATE INDEX IF NOT EXISTS idx_coe_data_jobs_status ON coe_data_jobs(status);

CREATE TABLE IF NOT EXISTS wrong_numbers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT,
  last_name TEXT,
  email_address TEXT,
  contact_phone TEXT,
  extension TEXT,
  source TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_wrong_numbers_email_norm ON wrong_numbers(LOWER(TRIM(email_address)));
CREATE INDEX IF NOT EXISTS idx_wrong_numbers_phone ON wrong_numbers(contact_phone);
CREATE INDEX IF NOT EXISTS idx_wrong_numbers_phone_norm ON wrong_numbers(
  REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(contact_phone,'+',''),'(',''),')',''),'-',''),' ',''),'.','')
);

CREATE TABLE IF NOT EXISTS undelivered_emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT,
  last_name TEXT,
  email_address TEXT NOT NULL,
  replacement_email TEXT,
  source TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_undelivered_emails_email_norm ON undelivered_emails(LOWER(TRIM(email_address)));


-- Candidate-only Bridge lookups for DB_Upsert and Bridge->Master.
CREATE INDEX IF NOT EXISTS idx_bridge_email_normalized
ON bridge_contacts(LOWER(TRIM(email_id)));
CREATE INDEX IF NOT EXISTS idx_bridge_workbook_name ON bridge_contacts(workbook_name);
