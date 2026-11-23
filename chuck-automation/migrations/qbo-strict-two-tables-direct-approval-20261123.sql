-- Target two-table approval/delivery primitives.
-- qbo_records: master approval decision, ownership, Slack outbox state.
-- qbo_activity: Meeting Journey decision, callback task and audit event.
-- This D1 trigger makes master approval transition + journey update one
-- atomic SQLite statement; rejects any second PENDING->decided transition.
-- Do not enable direct Worker code before this migration is deployed.
ALTER TABLE qbo_records ADD COLUMN workflow_last_decision_json TEXT CHECK(workflow_last_decision_json IS NULL OR json_valid(workflow_last_decision_json));
ALTER TABLE qbo_records ADD COLUMN workflow_delivery_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(workflow_delivery_json));

CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_master_decision
AFTER UPDATE OF approved,workflow_last_decision_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND OLD.approved IS NULL AND NEW.approved IN ('Yes','No')
 AND NEW.workflow_last_decision_json IS NOT NULL
 AND json_valid(NEW.workflow_last_decision_json)
 AND json_extract(NEW.workflow_last_decision_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  approval_status=CASE WHEN NEW.approved='Yes' THEN 'APPROVED' ELSE 'REJECTED' END,
  approval_event_id=json_extract(NEW.workflow_last_decision_json,'$.event_id'),
  stage1_atl_approval=CASE WHEN json_extract(NEW.workflow_last_decision_json,'$.reviewer_role')='ATL'
   THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
    'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
    'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
    'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
    'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
   ELSE stage1_atl_approval END,
  stage1_tl_review=CASE WHEN json_extract(NEW.workflow_last_decision_json,'$.reviewer_role')='TL'
   THEN json_object('date',json_extract(NEW.workflow_last_decision_json,'$.happened_at_utc'),
    'outcome',json_extract(NEW.workflow_last_decision_json,'$.event_type'),
    'notes',json_extract(NEW.workflow_last_decision_json,'$.reason'),
    'actor_member_id',json_extract(NEW.workflow_last_decision_json,'$.actor_member_id'),
    'rating',json_extract(NEW.workflow_last_decision_json,'$.rating'))
   ELSE stage1_tl_review END,
  journey_events_json=json_insert(journey_events_json,'$[#]',
   json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_decision_json))),
  stage1_sdr_next_followup_due_at_utc=CASE WHEN NEW.approved='Yes'
   THEN COALESCE(json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc'),
     stage1_sdr_next_followup_due_at_utc)
   ELSE stage1_sdr_next_followup_due_at_utc END,
  stage1_sdr_next_followup_owner_member_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN NEW.workflow_sdr_member_id ELSE stage1_sdr_next_followup_owner_member_id END,
  stage1_sdr_next_followup_approval_event_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_extract(NEW.workflow_last_decision_json,'$.event_id')
   ELSE stage1_sdr_next_followup_approval_event_id END,
  scheduled_actions_json=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_insert(scheduled_actions_json,'$[#]',json_object('origin','CHUCK_RUNTIME',
     'data',json_object('task_id','qbo-atl-followup-v1:'||NEW.workflow_submission_id,
      'meeting_id',NEW.id,'contact_target','PROSPECT','contact_method','OTHER',
      'assigned_member_id',NEW.workflow_sdr_member_id,
      'due_at_utc',json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc'),
      'task_status','PLANNED','notes','Assigned during Meeting approval',
      'created_at_utc',NEW.updated_at,'updated_at_utc',NEW.updated_at,
      'followup_stage','ATL_APPROVAL',
      'schedule_key',COALESCE(NEW.meeting_datetime_ist,''),
      'reminder_status','NONE','reminder_attempts',0,
      'team_message_status','NONE','team_message_attempts',0)))
   ELSE scheduled_actions_json END,
  next_sdr_followup_task_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN 'qbo-atl-followup-v1:'||NEW.workflow_submission_id ELSE next_sdr_followup_task_id END,
  next_sdr_followup_due_at_utc=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')
   ELSE next_sdr_followup_due_at_utc END,
  next_sdr_followup_owner_member_id=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN NEW.workflow_sdr_member_id ELSE next_sdr_followup_owner_member_id END,
  next_sdr_followup_status=CASE WHEN NEW.approved='Yes'
   AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
   THEN 'PENDING' ELSE next_sdr_followup_status END,
  next_scheduled_action_due_at_utc=CASE
   WHEN NEW.approved='Yes'
    AND json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc') IS NOT NULL
    AND (next_scheduled_action_due_at_utc IS NULL OR
     json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')<next_scheduled_action_due_at_utc)
   THEN json_extract(NEW.workflow_last_decision_json,'$.sdr_followup_due_at_utc')
   ELSE next_scheduled_action_due_at_utc END,
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='PENDING';
END;
