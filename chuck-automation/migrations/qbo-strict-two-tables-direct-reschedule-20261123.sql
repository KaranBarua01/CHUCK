-- Direct two-table CHUCK-owned reschedule / prospect identity workflow.
-- No new QBO tables. Existing QFR-owned master rows are not changed.
-- Changes to qbo_records.workflow_last_reschedule_json atomically project
-- complete history, last 3 SDR reschedules, and invalidate obsolete tasks.
ALTER TABLE qbo_records ADD COLUMN workflow_last_reschedule_json TEXT CHECK(workflow_last_reschedule_json IS NULL OR json_valid(workflow_last_reschedule_json));
ALTER TABLE qbo_records ADD COLUMN workflow_last_identity_json TEXT CHECK(workflow_last_identity_json IS NULL OR json_valid(workflow_last_identity_json));

CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_chuck_reschedule
AFTER UPDATE OF workflow_last_reschedule_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1
 AND NEW.workflow_last_reschedule_json IS NOT NULL
 AND NEW.workflow_last_reschedule_json IS NOT OLD.workflow_last_reschedule_json
 AND json_valid(NEW.workflow_last_reschedule_json)
 AND json_extract(NEW.workflow_last_reschedule_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  sdr_reschedule_1=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_2
   WHEN reschedule_count=0 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_1 END,
  sdr_reschedule_2=CASE WHEN reschedule_count>=3 THEN sdr_reschedule_3
   WHEN reschedule_count=1 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_2 END,
  sdr_reschedule_3=CASE WHEN reschedule_count>=2 THEN json_object(
    'date',json_extract(NEW.workflow_last_reschedule_json,'$.happened_at_utc'),
    'outcome','RESCHEDULED','details',json(NEW.workflow_last_reschedule_json),
    'actor_member_id',json_extract(NEW.workflow_last_reschedule_json,'$.actor_member_id'))
   ELSE sdr_reschedule_3 END,
  reschedule_count=reschedule_count+1,
  stage1_sdr_scheduling=json_object(
    'date',NEW.actual_date,'time',NEW.meeting_time,'timezone',NEW.time_zone,
    'meeting_datetime_ct',NEW.meeting_datetime_ct,
    'meeting_datetime_ist',NEW.meeting_datetime_ist,
    'outcome','RESCHEDULED'),
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_reschedule_json))),
  -- A rescheduled Meeting gets a NEW attempt. Preserve the previous PM result
  -- before resetting the current PM fields; all older outcomes remain auditable.
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
    THEN json_insert(COALESCE(pm_outcome_history,'[]'),'$[#]',
      json_object('event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
        'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
        'client_showed',pm_client_showed,'rating',pm_rating,'notes',pm_notes,
        'actor_member_id',pm_actor_member_id))
    ELSE pm_outcome_history END,
  pm_prospect_showed=NULL,pm_client_showed=NULL,pm_rating=NULL,
  pm_notes=NULL,pm_update_date_utc=NULL,pm_attempt_key=NULL,
  pm_actor_member_id=NULL,pm_latest_event_id=NULL,
  scheduled_actions_json=COALESCE((
    SELECT json_group_array(json(node))
    FROM (SELECT CASE
      WHEN json_extract(j.value,'$.data.task_status')='PLANNED'
       AND json_extract(j.value,'$.data.schedule_key')=
         json_extract(NEW.workflow_last_reschedule_json,'$.old_meeting_utc')
      THEN json_set(j.value,'$.data.task_status','SKIPPED',
        '$.data.updated_at_utc',NEW.updated_at)
      ELSE j.value END AS node
      FROM json_each(qbo_activity.scheduled_actions_json) j
      ORDER BY CAST(j.key AS INTEGER))
  ),'[]'),
  next_sdr_followup_status=CASE WHEN next_sdr_followup_status='PENDING'
    THEN 'SKIPPED' ELSE next_sdr_followup_status END,
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED';
 UPDATE qbo_activity SET
  next_scheduled_action_due_at_utc=(
    SELECT MIN(json_extract(j.value,'$.data.due_at_utc'))
    FROM json_each(qbo_activity.scheduled_actions_json) j
    WHERE json_extract(j.value,'$.data.task_status')='PLANNED'
      AND json_extract(j.value,'$.data.reminder_status') IN
        ('NONE','QUEUED','FAILED','CLAIMED'))
 WHERE response_id=NEW.id AND qbo_type='Meeting';
END;

CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_chuck_identity
AFTER UPDATE OF workflow_last_identity_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1 AND NEW.workflow_last_identity_json IS NOT NULL
 AND NEW.workflow_last_identity_json IS NOT OLD.workflow_last_identity_json
 AND json_valid(NEW.workflow_last_identity_json)
 AND json_extract(NEW.workflow_last_identity_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_identity_json))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED';
END;
