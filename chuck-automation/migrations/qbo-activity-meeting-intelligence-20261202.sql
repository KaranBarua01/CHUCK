-- MIS Stage 0: additive nullable storage only, shared injcoedb.
-- Apply once after checking all four names are absent (no blind replay).
-- NULL means no verified Viktor data. No backfill; no existing row updates.
-- Runtime writes require explicit verified canonical integer Response ID,
-- source/attempt validation, deduplication and version-guarded atomic mutation.
ALTER TABLE qbo_activity ADD COLUMN invitation_state_json TEXT
  CHECK (invitation_state_json IS NULL OR CASE WHEN json_valid(invitation_state_json) THEN json_type(invitation_state_json)='object' ELSE 0 END);
ALTER TABLE qbo_activity ADD COLUMN calendar_state_json TEXT
  CHECK (calendar_state_json IS NULL OR CASE WHEN json_valid(calendar_state_json) THEN json_type(calendar_state_json)='object' ELSE 0 END);
ALTER TABLE qbo_activity ADD COLUMN communication_state_json TEXT
  CHECK (communication_state_json IS NULL OR CASE WHEN json_valid(communication_state_json) THEN json_type(communication_state_json)='object' ELSE 0 END);
ALTER TABLE qbo_activity ADD COLUMN external_sync_at_utc TEXT;
