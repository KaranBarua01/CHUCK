-- QBO Journey: scope qbo_activity to Meetings only.
-- qbo_records continues to retain Meeting, NDA and RFQ master records.
-- No changes to intake approvals, immutable events, tasks, SAGI or PM history.
-- Keep the rollback snapshot until all production acceptance checks have passed.
-- The authoritative master trigger was read from live D1 on 2026-11-23.

CREATE TABLE IF NOT EXISTS qbo_activity_nonmeeting_backup_20261123 AS
  SELECT * FROM qbo_activity WHERE qbo_type IN ('NDA','RFQ');
CREATE UNIQUE INDEX IF NOT EXISTS ux_qbo_activity_nonmeeting_backup_20261123
  ON qbo_activity_nonmeeting_backup_20261123(response_id);

DROP TRIGGER IF EXISTS trg_qbo_activity_master_insert;
CREATE TRIGGER trg_qbo_activity_master_insert
AFTER INSERT ON qbo_records
WHEN NEW.qbo='Meeting'
BEGIN
 INSERT OR IGNORE INTO qbo_activity
   (response_id,qbo_type,approval_status,stage1_sdr_booking,stage1_sdr_scheduling,
    stage1_atl_approval,approval_event_id,stage1_reporting,source_system,evidence_status)
 VALUES (
   NEW.id,NEW.qbo,
   COALESCE((SELECT i.approval_status FROM qbo_intake_submissions i
     WHERE i.response_id=NEW.id LIMIT 1),
     CASE WHEN NEW.is_approved=1 OR NEW.approved='Yes' THEN 'APPROVED'
          WHEN NEW.approved='No' THEN 'REJECTED'
          WHEN NEW.canonical_status='Pending' THEN 'PENDING'
          ELSE 'UNVERIFIED' END),
   (SELECT json_object('date',i.created_at,'outcome','SUBMITTED',
      'notes',i.call_summary,'actor_member_id',i.sdr_member_id,'booked_date',i.booked_date)
    FROM qbo_intake_submissions i WHERE i.response_id=NEW.id LIMIT 1),
   CASE WHEN NEW.qbo='Meeting' AND NEW.actual_date IS NOT NULL
     THEN json_object('date',NEW.actual_date,'time',NEW.meeting_time,
      'timezone',NEW.time_zone,'outcome','INITIAL_SCHEDULE')
     ELSE NULL END,
   (SELECT json_object('date',e.happened_at,'outcome',e.event_type,
      'notes',json_extract(e.details_json,'$.reason'),
      'actor_member_id',e.actor_member_id,
      'reviewer_role',json_extract(e.details_json,'$.reviewer_role'),
      'rating',json_extract(e.details_json,'$.rating'))
      FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
      WHERE i.response_id=NEW.id AND e.event_type IN('APPROVED','REJECTED')
        AND json_extract(e.details_json,'$.reviewer_role')='ATL'
      ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),
   (SELECT e.event_id
      FROM qbo_intake_events e JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
      WHERE i.response_id=NEW.id AND e.event_type IN('APPROVED','REJECTED','AUTO_ACCEPTED')
      ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),
   json_object('source',COALESCE(NEW.refresh_run_id,'QBO_RECORDS'),
      'record_status',NEW.canonical_status),
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,
   'SOURCE_SNAPSHOT'
 );
END;

-- Fail closed if any future direct write bypasses the guarded master trigger.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_meeting_only_insert
BEFORE INSERT ON qbo_activity WHEN NEW.qbo_type<>'Meeting'
BEGIN SELECT RAISE(ABORT,'qbo_activity is reserved for Meeting QBOs'); END;
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_meeting_only_update
BEFORE UPDATE OF qbo_type ON qbo_activity WHEN NEW.qbo_type<>'Meeting'
BEGIN SELECT RAISE(ABORT,'qbo_activity is reserved for Meeting QBOs'); END;

DELETE FROM qbo_activity WHERE qbo_type IN ('NDA','RFQ');
