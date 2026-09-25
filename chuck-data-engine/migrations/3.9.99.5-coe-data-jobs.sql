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
