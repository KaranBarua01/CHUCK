-- QBO TEST TRACKER: use the source qbo_records DDL as inspected in D1 Studio.
-- Run qbo-intake-001.sql first. NO production QBO rows are copied or deleted.
-- Snapshot of the qbo_records production schema inspected 2026-11-12:
-- 51 columns; id TEXT PRIMARY KEY NOT NULL; original checks/defaults; eight named
-- indexes plus the automatic PK index. Review live sqlite_schema again before
-- executing if production DDL or indexes subsequently change.
-- If a legacy CTAS qbo_tracker_test was manually created, STOP. IF NOT EXISTS
-- will not upgrade it; validate its sqlite_schema before treating it as usable.
CREATE TABLE IF NOT EXISTS qbo_tracker_test (
  record_type TEXT NOT NULL CHECK (record_type IN ('Meeting','NonMeeting')),
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT,
  booked_date TEXT,
  account TEXT,
  prospect_name TEXT,
  prospect_email TEXT,
  job_title TEXT,
  phone_number TEXT,
  company_name TEXT,
  os_update TEXT,
  source TEXT,
  qbo TEXT NOT NULL CHECK (qbo IN ('Meeting','NDA','RFQ')),
  actual_date TEXT,
  meeting_time TEXT,
  time_zone TEXT,
  material TEXT,
  volume TEXT,
  commodity_offered TEXT,
  specific_part TEXT,
  urgency TEXT,
  call_summary TEXT,
  call_recording TEXT,
  sdr_rating REAL,
  atl TEXT,
  team_lead TEXT,
  tl_rating REAL,
  approved TEXT,
  client_invited TEXT,
  invite_accepted TEXT,
  verdict TEXT,
  event TEXT,
  qt_msop TEXT,
  slack_update TEXT,
  meeting_datetime_ist TEXT,
  meeting_datetime_ct TEXT,
  canonical_status TEXT,
  achievement_date TEXT,
  month_key TEXT,
  week_start TEXT,
  slot_ct TEXT,
  is_approved INTEGER NOT NULL DEFAULT 0 CHECK (is_approved IN (0,1)),
  is_show INTEGER NOT NULL DEFAULT 0 CHECK (is_show IN (0,1)),
  is_no_show INTEGER NOT NULL DEFAULT 0 CHECK (is_no_show IN (0,1)),
  is_cancelled INTEGER NOT NULL DEFAULT 0 CHECK (is_cancelled IN (0,1)),
  is_rescheduled INTEGER NOT NULL DEFAULT 0 CHECK (is_rescheduled IN (0,1)),
  is_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (is_confirmed IN (0,1)),
  lead_days INTEGER,
  rating_gap REAL,
  refresh_run_id TEXT,
  updated_at TEXT NOT NULL,
  CHECK (
    (record_type='Meeting' AND qbo='Meeting')
    OR (record_type='NonMeeting' AND qbo IN ('NDA','RFQ'))
  )
);

-- Reproduce the eight explicit production indexes with isolated test names.
-- The id PRIMARY KEY automatically creates sqlite_autoindex_qbo_tracker_test_1.
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_account_date
  ON qbo_tracker_test(account, achievement_date, qbo, canonical_status);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_achievement_date
  ON qbo_tracker_test(achievement_date);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_actual_date_status
  ON qbo_tracker_test(actual_date, canonical_status);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_booked_date_type
  ON qbo_tracker_test(booked_date, qbo);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_date_commodity
  ON qbo_tracker_test(achievement_date, commodity_offered, qbo);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_date_slot_status
  ON qbo_tracker_test(achievement_date, slot_ct, canonical_status);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_date_source
  ON qbo_tracker_test(achievement_date, source, qbo);
CREATE INDEX IF NOT EXISTS idx_qbo_tracker_test_date_type_status
  ON qbo_tracker_test(achievement_date, qbo, canonical_status);

-- Only one direction: new intake -> test tracker. No writes to qbo_records.
-- QFR refresh_run_id is a TEST marker, never a QFR run identity.
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_test_mirror_insert
AFTER INSERT ON qbo_intake_submissions
BEGIN
  INSERT INTO qbo_tracker_test (
    record_type,id,email,booked_date,account,prospect_name,prospect_email,job_title,
    phone_number,company_name,source,os_update,qbo,actual_date,meeting_time,time_zone,
    material,volume,commodity_offered,specific_part,urgency,call_summary,call_recording,
    sdr_rating,atl,team_lead,tl_rating,approved,canonical_status,is_approved,
    refresh_run_id,updated_at
  ) VALUES (
    CASE WHEN NEW.qbo_type = 'Meeting' THEN 'Meeting' ELSE 'NonMeeting' END,
    NEW.response_id,
    (SELECT m.sdr_email FROM sdr_reporting_mapping m WHERE m.sdr_member_id = NEW.sdr_member_id LIMIT 1),
    NEW.booked_date,NEW.account,NEW.prospect_name,NEW.prospect_email,NEW.job_title,
    NEW.phone_number,NEW.company_name,NEW.source,NEW.os_update,NEW.qbo_type,
    NEW.actual_date,NEW.meeting_time,NEW.time_zone,
    NEW.material,NEW.volume,NEW.commodity_offered,NEW.specific_part,NEW.urgency,NEW.call_summary,
    COALESCE(NULLIF(NEW.call_recording_url,''),NULLIF(NEW.call_recording_file_id,'')),NEW.sdr_rating,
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
