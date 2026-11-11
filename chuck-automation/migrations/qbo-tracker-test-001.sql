-- QBO TEST TRACKER: no changes to QFR-owned qbo_records.
-- Apply qbo-intake-001.sql first. This file intentionally copies ZERO production rows.
-- Mirroring uses CREATE TABLE AS SELECT to take the EXACT live qbo_records column names/types.
-- It does NOT copy the source table's primary keys, defaults, or indexes; add an explicit unique ID here.
CREATE TABLE IF NOT EXISTS qbo_tracker_test AS
SELECT * FROM qbo_records WHERE 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_qbo_tracker_test_id
  ON qbo_tracker_test(id);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_account_date
  ON qbo_tracker_test(account, booked_date);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_approval
  ON qbo_tracker_test(approved, qbo);

-- Only one direction: new intake -> test tracker. No writes to qbo_records.
-- QFR refresh_run_id is a TEST marker, never a QFR run identity.
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_insert
AFTER INSERT ON qbo_intake_submissions
BEGIN
  INSERT INTO qbo_tracker_test (
    record_type,id,email,booked_date,account,prospect_name,prospect_email,job_title,
    phone_number,company_name,qbo,actual_date,meeting_time,time_zone,
    material,volume,commodity_offered,specific_part,urgency,call_summary,call_recording,
    sdr_rating,atl,team_lead,tl_rating,approved,canonical_status,is_approved,
    refresh_run_id,updated_at
  ) VALUES (
    CASE WHEN NEW.qbo_type = 'Meeting' THEN 'Meeting' ELSE 'NonMeeting' END,
    NEW.response_id,
    (SELECT m.sdr_email FROM sdr_reporting_mapping m WHERE m.sdr_member_id = NEW.sdr_member_id LIMIT 1),
    NEW.booked_date,NEW.account,NEW.prospect_name,NEW.prospect_email,NEW.job_title,
    NEW.phone_number,NEW.company_name,NEW.qbo_type,NEW.actual_date,NEW.meeting_time,NEW.time_zone,
    NEW.material,NEW.volume,NEW.commodity_offered,NEW.specific_part,NEW.urgency,NEW.call_summary,
    NEW.call_recording_file_id,NEW.sdr_rating,
    COALESCE((SELECT m.atl_name FROM sdr_reporting_mapping m WHERE m.sdr_member_id = NEW.sdr_member_id LIMIT 1),NEW.atl_member_id),
    COALESCE((SELECT m.tl_name FROM sdr_reporting_mapping m WHERE m.sdr_member_id = NEW.sdr_member_id LIMIT 1),NEW.tl_member_id),
    NULL,NULL,'Pending Approval',0,'CHUCK_TEST_INTAKE',NEW.updated_at
  );
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_status
AFTER UPDATE OF approval_status ON qbo_intake_submissions
BEGIN
  UPDATE qbo_tracker_test SET
    approved = CASE WHEN NEW.approval_status='APPROVED' THEN 'Yes'
                    WHEN NEW.approval_status='REJECTED' THEN 'No' ELSE NULL END,
    is_approved = CASE WHEN NEW.approval_status='APPROVED' THEN 1 ELSE 0 END,
    canonical_status = CASE WHEN NEW.approval_status='APPROVED' THEN 'Approved'
                            WHEN NEW.approval_status='REJECTED' THEN 'Rejected'
                            ELSE 'Pending Approval' END,
    updated_at = NEW.updated_at
  WHERE id=NEW.response_id;
END;

-- Enriched READ-ONLY dashboard surface. Identity/mapping data stays in production
-- mapping tables; ATL/TL IDs captured on intake are historical submission snapshots.
CREATE VIEW IF NOT EXISTS qbo_tracker_test_enriched AS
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
