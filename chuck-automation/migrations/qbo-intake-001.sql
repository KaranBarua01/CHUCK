-- CHUCK QBO intake (separate from QFR-managed qbo_records).
-- Apply only after backing up the operational D1 database.
CREATE TABLE IF NOT EXISTS qbo_intake_submissions (
  submission_id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL UNIQUE,
  submission_key TEXT NOT NULL UNIQUE,
  external_qfr_rid TEXT,
  slack_team_id TEXT,
  source_channel_id TEXT,
  sdr_member_id TEXT NOT NULL,
  atl_member_id TEXT NOT NULL,
  tl_member_id TEXT NOT NULL,
  account TEXT NOT NULL,
  qbo_type TEXT NOT NULL CHECK (qbo_type IN ('Meeting','NDA','RFQ')),
  company_name TEXT NOT NULL,
  prospect_name TEXT NOT NULL,
  prospect_email TEXT NOT NULL,
  job_title TEXT NOT NULL,
  phone_number TEXT,
  booked_date TEXT NOT NULL,
  actual_date TEXT,
  meeting_time TEXT,
  time_zone TEXT,
  material TEXT,
  volume TEXT,
  commodity_offered TEXT,
  specific_part TEXT,
  urgency TEXT,
  call_summary TEXT NOT NULL,
  call_recording_file_id TEXT,
  sdr_rating INTEGER CHECK (sdr_rating IS NULL OR (sdr_rating BETWEEN 1 AND 10)),
  approval_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  -- Source/OS flag/recording link preserved from the Microsoft Form.
  -- For existing databases use qbo-intake-form-002.sql; IF NOT EXISTS does not upgrade.
  source TEXT,
  os_update TEXT,
  call_recording_url TEXT
);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_status_created
 ON qbo_intake_submissions(approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_atl_status
 ON qbo_intake_submissions(atl_member_id, approval_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_sdr_created
 ON qbo_intake_submissions(sdr_member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_account_created
 ON qbo_intake_submissions(account, created_at DESC);

CREATE TABLE IF NOT EXISTS qbo_intake_events (
  event_id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES qbo_intake_submissions(submission_id),
  event_type TEXT NOT NULL,
  actor_member_id TEXT NOT NULL,
  happened_at TEXT NOT NULL,
  details_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_events_submission
 ON qbo_intake_events(submission_id, happened_at);
