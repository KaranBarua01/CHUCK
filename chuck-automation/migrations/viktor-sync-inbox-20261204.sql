-- Additive only. Apply to the CHUCK_DATA_DB (injcoedb) before enabling v2.
-- Existing QBO records, journeys and canonical outcomes are untouched.
CREATE TABLE IF NOT EXISTS viktor_sync_inbox (
  event_id TEXT PRIMARY KEY NOT NULL CHECK(length(event_id) BETWEEN 1 AND 200),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json) AND json_type(payload_json)='object'),
  claimed_response_id INTEGER CHECK(claimed_response_id IS NULL OR (typeof(claimed_response_id)='integer' AND claimed_response_id BETWEEN 1 AND 9007199254740991)),
  status TEXT NOT NULL CHECK(status IN ('pending','stored','unresolved')),
  reason TEXT NOT NULL,
  applied INTEGER NOT NULL DEFAULT 0 CHECK(applied IN (0,1)),
  channel_id TEXT NOT NULL,
  message_ts TEXT NOT NULL,
  observed_at_utc TEXT NOT NULL,
  created_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_viktor_sync_inbox_review ON viktor_sync_inbox(status,created_at_utc);
-- Small deterministic email index, shared with the existing canonical table.
CREATE INDEX IF NOT EXISTS idx_qbo_viktor_prospect_email ON qbo_records(LOWER(TRIM(prospect_email))) WHERE qbo='Meeting' AND record_type='Meeting';
