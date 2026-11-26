-- Additive production migration. Apply once to shared injcoedb BEFORE the CHUCK/LYNX workers.
ALTER TABLE qbo_activity ADD COLUMN assigned_pm_member_id TEXT;

CREATE INDEX IF NOT EXISTS idx_qbo_activity_assigned_pm
ON qbo_activity(assigned_pm_member_id, qbo_type);

CREATE TABLE IF NOT EXISTS pm_assignment_dm_outbox (
  request_id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL,
  assigned_pm_member_id TEXT NOT NULL,
  actor_member_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(status IN ('PENDING','SENDING','SENT','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  slack_channel_id TEXT,
  slack_message_ts TEXT,
  last_error TEXT,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL,
  sent_at_utc TEXT,
  CHECK(length(request_id) >= 32),
  CHECK(length(assigned_pm_member_id) BETWEEN 10 AND 18)
);

CREATE INDEX IF NOT EXISTS idx_pm_assignment_dm_outbox_pending
ON pm_assignment_dm_outbox(status, updated_at_utc);
