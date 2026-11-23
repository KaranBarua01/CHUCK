-- Post-cutover QBO master insert trigger. DO NOT apply until strict-mode
-- production acceptance, rollback plan, and source-of-truth reconciliation pass.
-- Drops dependencies on qbo_intake_submissions and qbo_intake_events.
-- Existing historical QBOs and their qbo_activity records are not changed.
-- D1 transaction: DROP/CREATE are executed as a single reviewed migration.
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
   CASE WHEN NEW.is_approved=1 OR NEW.approved='Yes' THEN 'APPROVED'
        WHEN NEW.approved='No' OR NEW.canonical_status='Rejected' THEN 'REJECTED'
        WHEN NEW.canonical_status='Pending' THEN 'PENDING'
        ELSE 'UNVERIFIED' END,
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' AND NEW.workflow_submission_id IS NOT NULL
     THEN json_object('date',NEW.updated_at,'outcome','SUBMITTED',
       'notes',NEW.call_summary,'actor_member_id',NEW.workflow_sdr_member_id,
       'booked_date',NEW.booked_date)
     ELSE NULL END,
   CASE WHEN NEW.actual_date IS NOT NULL
     THEN json_object('date',NEW.actual_date,'time',NEW.meeting_time,
       'timezone',NEW.time_zone,'outcome','INITIAL_SCHEDULE')
     ELSE NULL END,
   CASE WHEN NEW.workflow_last_decision_json IS NOT NULL
      AND json_valid(NEW.workflow_last_decision_json)
     THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
       'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
       'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
       'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
       'reviewer_role',json_extract(NEW.workflow_last_decision_json,'$.reviewer_role'),
       'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
     ELSE NULL END,
   CASE WHEN NEW.workflow_last_decision_json IS NOT NULL
      AND json_valid(NEW.workflow_last_decision_json)
     THEN json_extract(NEW.workflow_last_decision_json,'$.event_id')
     ELSE NULL END,
   json_object('source',COALESCE(NEW.refresh_run_id,'QBO_RECORDS'),
     'record_status',NEW.canonical_status),
   CASE WHEN NEW.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,
   'SOURCE_SNAPSHOT'
  );
END;
