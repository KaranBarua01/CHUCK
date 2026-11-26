-- Numeric QFR meeting operational rescheduling, canonical qbo_records + qbo_activity only.
-- CHUCK runtime schedule overrides remain in qbo_records; raw QFR refresh
-- schedule is preserved for verification in workflow_qfr_source_schedule_json.
-- Existing historical QFR outcome and QFR schedule observations remain auditable.
ALTER TABLE qbo_records ADD COLUMN workflow_qfr_source_schedule_json TEXT
 CHECK(workflow_qfr_source_schedule_json IS NULL OR json_valid(workflow_qfr_source_schedule_json));

-- Do not misclassify an authorized CHUCK QFR reschedule as an external QFR refresh.
DROP TRIGGER IF EXISTS trg_qbo_activity_qfr_schedule_observed;
CREATE TRIGGER trg_qbo_activity_qfr_schedule_observed
AFTER UPDATE OF actual_date,meeting_time,time_zone,meeting_datetime_ct ON qbo_records
WHEN OLD.qbo='Meeting' AND NEW.qbo='Meeting'
 AND COALESCE(OLD.refresh_run_id,'')<>'CHUCK_SLACK'
 AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.updated_at IS NOT NULL
 AND NEW.workflow_last_reschedule_json IS OLD.workflow_last_reschedule_json
 AND OLD.actual_date IS NOT NULL AND NEW.actual_date IS NOT NULL
 AND (
   (NULLIF(OLD.meeting_datetime_ct,'') IS NOT NULL
    AND NULLIF(NEW.meeting_datetime_ct,'') IS NOT NULL
    AND OLD.meeting_datetime_ct IS NOT NEW.meeting_datetime_ct)
   OR
   ((NULLIF(OLD.meeting_datetime_ct,'') IS NULL OR NULLIF(NEW.meeting_datetime_ct,'') IS NULL)
    AND (OLD.actual_date IS NOT NEW.actual_date
         OR OLD.meeting_time IS NOT NEW.meeting_time
         OR OLD.time_zone IS NOT NEW.time_zone))
 )
BEGIN
 UPDATE qbo_activity SET
  journey_events_json=json_insert(journey_events_json,'$[#]',json_object(
   'origin','QFR_REFRESH','data',json_object(
    'event_id','qfr-schedule-observed:'||NEW.id||':'||NEW.updated_at,
    'event_type','QFR_SCHEDULE_OBSERVED',
    'observed_at_utc',NEW.updated_at,
    'refresh_run_id',NEW.refresh_run_id,
    'old',json_object('date',OLD.actual_date,'time',OLD.meeting_time,
      'timezone',OLD.time_zone,'ct',OLD.meeting_datetime_ct,'ist',OLD.meeting_datetime_ist,
      'verdict',OLD.verdict,'event',OLD.event,'canonical_status',OLD.canonical_status,
      'is_show',OLD.is_show,'is_no_show',OLD.is_no_show,'is_cancelled',OLD.is_cancelled),
    'new',json_object('date',NEW.actual_date,'time',NEW.meeting_time,
      'timezone',NEW.time_zone,'ct',NEW.meeting_datetime_ct,'ist',NEW.meeting_datetime_ist)))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting';
END;

-- Mirror the canonical CHUCK Meeting reschedule projection for numeric QFR IDs.
-- One master write atomically appends Journey evidence, archives the previous
-- PM outcome, invalidates old reminders, and increments activity.version.
CREATE TRIGGER trg_qbo_twotable_qfr_reschedule
AFTER UPDATE OF workflow_last_reschedule_json ON qbo_records
WHEN NEW.qbo='Meeting' AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK' AND NEW.id GLOB '[1-9]*' AND NEW.id NOT GLOB '*[^0-9]*' AND LENGTH(NEW.id)<=15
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
