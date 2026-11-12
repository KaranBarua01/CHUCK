-- CHUCK QBO form v2 — additive, intake-only migration.
-- The original 51-column production qbo_records is NEVER modified.
-- Existing D1 tables may be older than qbo-intake-001.sql.
-- These statements are guarded via PRAGMA table_info by the owner-only
-- /qbo-intake-form MIGRATE workflow; do not paste twice unconditionally.
ALTER TABLE qbo_intake_submissions ADD COLUMN source TEXT;
ALTER TABLE qbo_intake_submissions ADD COLUMN os_update TEXT;
ALTER TABLE qbo_intake_submissions ADD COLUMN call_recording_url TEXT;
-- After the columns exist, replace ONLY the isolated test mirroring trigger
-- using the CREATE TRIGGER definition in qbo-tracker-test-001.sql.
