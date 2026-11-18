-- Parallel Slack report delivery journal. Pilot only; no QFR source mutations.
CREATE TABLE IF NOT EXISTS chuck_report_pilot_runs (
  report_key TEXT PRIMARY KEY,
  report_type TEXT NOT NULL CHECK(report_type IN ('qbo','meetings','outcomes')),
  business_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('claim','posting','posted','failed')),
  created_at_utc TEXT NOT NULL,
  posted_at_utc TEXT,
  slack_ts TEXT,
  error_message TEXT
);
CREATE INDEX IF NOT EXISTS idx_chuck_report_pilot_runs_date ON chuck_report_pilot_runs(business_date,report_type);
