-- INJ-INT-002 additive CHUCK-owned receipt table in the existing shared D1.
-- Apply ONCE to chuck-intel-db after INJ-INT-001. Never run on other D1 DBs.
-- Existing Domain Engine objects and meeting/fact tables are not modified.
CREATE TABLE IF NOT EXISTS intel_slack_confirmations (
  meeting_id TEXT PRIMARY KEY REFERENCES intel_meetings(id) ON DELETE CASCADE,
  confirmation_ts TEXT NOT NULL DEFAULT '',
  confirmed_version INTEGER NOT NULL DEFAULT 0,
  lease_until INTEGER NOT NULL DEFAULT 0,
  claim_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
