-- Restore original test-tracker enriched view only while qbo_tracker_test
-- and qbo_intake_submissions still exist; rollback to R2 otherwise.
DROP VIEW IF EXISTS qbo_tracker_test_enriched;
CREATE VIEW qbo_tracker_test_enriched AS
SELECT t.*,
  i.submission_id AS intake_submission_id,
  i.sdr_member_id AS sdr_slack_id,
  i.atl_member_id AS assigned_atl_slack_id,
  i.tl_member_id AS assigned_tl_slack_id,
  i.approval_status AS intake_approval_status,
  i.created_at AS intake_created_at,
  i.call_recording_file_id AS recording_slack_file_id,
  s.sdr_name AS sdr_current_name,
  s.atl_name AS atl_current_name,
  s.tl_name AS tl_current_name,
  s.active AS sdr_current_active,
  a.active AS account_current_active
FROM qbo_tracker_test t
LEFT JOIN qbo_intake_submissions i ON i.response_id = t.id
LEFT JOIN sdr_reporting_mapping s ON s.sdr_member_id = i.sdr_member_id
LEFT JOIN account_team_mapping a ON LOWER(TRIM(a.account)) = LOWER(TRIM(t.account));
