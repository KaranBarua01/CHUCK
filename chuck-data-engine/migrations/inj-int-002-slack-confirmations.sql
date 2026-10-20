-- INJ-INT-002: additive persistent Slack confirmation pointer table.
-- Apply only to existing approved chuck-intel-db after backup/preflight.
CREATE TABLE IF NOT EXISTS intel_confirmations (
  meeting_id TEXT PRIMARY KEY,
  message_ts TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
