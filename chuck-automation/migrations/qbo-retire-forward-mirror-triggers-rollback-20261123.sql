-- Exact live D1 SQL for 12 legacy-to-canonical mirror triggers.
-- Restore only with explicitly approved legacy compatibility rollback.
CREATE TRIGGER trg_qbo_activity_approval_sdr_followup
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='APPROVED' AND json_valid(NEW.details_json)
 AND json_type(NEW.details_json,'$.sdr_followup_due_at_utc')='text'
BEGIN
 UPDATE qbo_activity SET
  stage1_sdr_next_followup_due_at_utc=json_extract(NEW.details_json,'$.sdr_followup_due_at_utc'),
  stage1_sdr_next_followup_owner_member_id=(
   SELECT i.sdr_member_id FROM qbo_intake_submissions i WHERE i.submission_id=NEW.submission_id),
  stage1_sdr_next_followup_approval_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT i.response_id FROM qbo_intake_submissions i
                    WHERE i.submission_id=NEW.submission_id AND i.qbo_type='Meeting');
END;

CREATE TRIGGER trg_qbo_activity_chuck_pm_outcome_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='OPS_MEETING_OUTCOME' AND json_valid(NEW.details_json)
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(pm_outcome_history,'$[#]',json_object(
      'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
      'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
      'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
      'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=CAST(json_extract(NEW.details_json,'$.prospect_showed') AS INTEGER),
  pm_client_showed=CAST(json_extract(NEW.details_json,'$.client_showed') AS INTEGER),
  pm_rating=CAST(json_extract(NEW.details_json,'$.rating') AS INTEGER),
  pm_notes=COALESCE(json_extract(NEW.details_json,'$.notes'),''),
  pm_update_date_utc=NEW.happened_at,
  pm_attempt_key=json_extract(NEW.details_json,'$.attempt_key'),
  pm_actor_member_id=NEW.actor_member_id,
  pm_latest_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id)
  AND pm_latest_event_id IS NOT NEW.event_id;
END;

CREATE TRIGGER trg_qbo_activity_decision_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type IN ('APPROVED','REJECTED','AUTO_ACCEPTED')
BEGIN
 UPDATE qbo_activity SET
  stage1_atl_approval=CASE
    WHEN json_extract(NEW.details_json,'$.reviewer_role')='ATL'
     THEN json_object('date',NEW.happened_at,'outcome',NEW.event_type,
      'notes',json_extract(NEW.details_json,'$.reason'),
      'actor_member_id',NEW.actor_member_id,'rating',json_extract(NEW.details_json,'$.rating'))
    ELSE stage1_atl_approval END,
  stage1_tl_review=CASE
    WHEN json_extract(NEW.details_json,'$.reviewer_role')='TL'
     THEN json_object('date',NEW.happened_at,'outcome',NEW.event_type,
      'notes',json_extract(NEW.details_json,'$.reason'),
      'actor_member_id',NEW.actor_member_id,'rating',json_extract(NEW.details_json,'$.rating'))
    ELSE stage1_tl_review END,
  approval_event_id=NEW.event_id,
  approval_status=CASE WHEN NEW.event_type='AUTO_ACCEPTED' THEN 'APPROVED' ELSE NEW.event_type END,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id);
END;

CREATE TRIGGER trg_qbo_activity_followup_complete
AFTER UPDATE OF task_status ON chuck_meeting_ops_followups
WHEN NEW.task_status='COMPLETED' AND OLD.task_status IS NOT 'COMPLETED'
BEGIN
 UPDATE qbo_activity SET
  sdr_followup_1=CASE WHEN sdr_followup_count=0 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_1 END,
  sdr_followup_2=CASE WHEN sdr_followup_count=1 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_2 END,
  sdr_followup_3=CASE WHEN sdr_followup_count=2 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_3 END,
  sdr_followup_4=CASE WHEN sdr_followup_count=3 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_4 END,
  sdr_followup_5=CASE WHEN sdr_followup_count=4 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_5 END,
  sdr_followup_count=sdr_followup_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.meeting_id AND sdr_followup_count<5;
END;

CREATE TRIGGER trg_qbo_activity_followup_insert
AFTER INSERT ON chuck_meeting_ops_followups
WHEN NEW.task_status='COMPLETED' AND NEW.completed_at_utc IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  sdr_followup_1=CASE WHEN sdr_followup_count=0 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_1 END,
  sdr_followup_2=CASE WHEN sdr_followup_count=1 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_2 END,
  sdr_followup_3=CASE WHEN sdr_followup_count=2 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_3 END,
  sdr_followup_4=CASE WHEN sdr_followup_count=3 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_4 END,
  sdr_followup_5=CASE WHEN sdr_followup_count=4 THEN
   json_object('date',NEW.completed_at_utc,'outcome',NEW.call_result,
     'notes',NEW.notes,'actor_member_id',NEW.completed_by_member_id,
     'task_id',NEW.task_id,'due_at_utc',NEW.due_at_utc)
   ELSE sdr_followup_5 END,
  sdr_followup_count=sdr_followup_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.meeting_id AND sdr_followup_count<5;
END;

CREATE TRIGGER trg_qbo_activity_intake_status
AFTER UPDATE OF approval_status ON qbo_intake_submissions
WHEN NEW.approval_status IS NOT OLD.approval_status
BEGIN
 UPDATE qbo_activity SET
  approval_status=NEW.approval_status,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.response_id;
END;

CREATE TRIGGER trg_qbo_activity_next_sdr_task_insert
AFTER INSERT ON chuck_meeting_ops_followups
WHEN NEW.followup_stage IN ('CALLBACK','ATL_APPROVAL') AND NEW.task_status='PLANNED'
BEGIN
 UPDATE qbo_activity SET
   next_sdr_followup_task_id=NEW.task_id,
   next_sdr_followup_due_at_utc=NEW.due_at_utc,
   next_sdr_followup_status='PENDING',
   next_sdr_followup_owner_member_id=NEW.assigned_member_id,
   updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
   version=version+1
 WHERE response_id=NEW.meeting_id AND qbo_type='Meeting' AND approval_status='APPROVED'
  AND (next_sdr_followup_task_id IS NULL OR
       COALESCE(next_sdr_followup_status,'')<>'PENDING' OR
       NEW.followup_stage='CALLBACK' OR
       NEW.due_at_utc<=next_sdr_followup_due_at_utc);
END;

CREATE TRIGGER trg_qbo_activity_next_sdr_task_status
AFTER UPDATE OF task_status ON chuck_meeting_ops_followups
WHEN NEW.followup_stage IN ('CALLBACK','ATL_APPROVAL')
 AND OLD.task_status IS NOT NEW.task_status
BEGIN
 UPDATE qbo_activity SET
   next_sdr_followup_status=NEW.task_status,
   updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
   version=version+1
 WHERE response_id=NEW.meeting_id AND next_sdr_followup_task_id=NEW.task_id;
END;

CREATE TRIGGER trg_qbo_activity_qfr_pm_outcome_insert
AFTER INSERT ON meeting_outcome_ledger
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(pm_outcome_history,'$[#]',json_object(
      'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
      'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
      'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
      'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=NEW.prospect_showed,
  pm_client_showed=NEW.client_showed,
  pm_rating=NEW.ops_rating,
  pm_notes=NEW.notes,
  pm_update_date_utc=NEW.recorded_at_utc,
  pm_attempt_key=NEW.attempt_key,
  pm_actor_member_id=NEW.recorded_by_member_id,
  pm_latest_event_id=NEW.event_id,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=NEW.response_id AND pm_latest_event_id IS NOT NEW.event_id;
END;

CREATE TRIGGER trg_qbo_activity_rescheduled_insert
AFTER INSERT ON qbo_intake_events
WHEN NEW.event_type='RESCHEDULED'
BEGIN
 UPDATE qbo_activity SET
  sdr_reschedule_1=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_2
   WHEN reschedule_count=0 THEN json_object('date',NEW.happened_at,'outcome','RESCHEDULED',
       'details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_1 END,
  sdr_reschedule_2=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_3
   WHEN reschedule_count=1 THEN json_object('date',NEW.happened_at,'outcome','RESCHEDULED',
       'details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_2 END,
  sdr_reschedule_3=CASE WHEN reschedule_count>=2 THEN json_object('date',NEW.happened_at,
      'outcome','RESCHEDULED','details',json(NEW.details_json),'actor_member_id',NEW.actor_member_id)
   ELSE sdr_reschedule_3 END,
  reschedule_count=reschedule_count+1,
  updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
  version=version+1
 WHERE response_id=(SELECT response_id FROM qbo_intake_submissions WHERE submission_id=NEW.submission_id);
END;

CREATE TRIGGER trg_qbo_intake_test_mirror_insert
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

CREATE TRIGGER trg_qbo_intake_test_mirror_status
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
