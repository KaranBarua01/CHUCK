-- Keep the existing QBO master and journey tables. The legacy call_recording
-- column remains compatible with QFR sync and admin editing; preserve the
-- original uploaded Slack file reference independently for new direct intake.
ALTER TABLE qbo_records ADD COLUMN call_recording_file_id TEXT
 CHECK(call_recording_file_id IS NULL OR (
  length(call_recording_file_id) BETWEEN 7 AND 128
  AND call_recording_file_id GLOB 'F[A-Z0-9]*'
  AND call_recording_file_id NOT GLOB '*[^A-Z0-9]*'
 ));
