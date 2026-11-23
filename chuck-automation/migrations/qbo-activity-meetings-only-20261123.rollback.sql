-- MANUAL rollback only. Reverses the Meeting-only scope, restoring the 428
-- archived nonmeeting activity rows. Do not run automatically on every deploy.
DROP TRIGGER IF EXISTS trg_qbo_activity_meeting_only_insert;
DROP TRIGGER IF EXISTS trg_qbo_activity_meeting_only_update;
DROP TRIGGER IF EXISTS trg_qbo_activity_master_insert;
CREATE TRIGGER trg_qbo_activity_master_insert
AFTER INSERT ON qbo_records
WHEN NEW.qbo IN ('Meeting','NDA','RFQ')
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
INSERT OR IGNORE INTO qbo_activity SELECT * FROM qbo_activity_nonmeeting_backup_20261123;
-- Keep the snapshot until a separate retention decision. Do not DROP it here.
