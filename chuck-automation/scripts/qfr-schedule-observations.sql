-- Additive D1 trigger: preserve schedule changes seen during external refresh.
-- The observation timestamp is NOT the time the SDR performed the reschedule.
-- QFR retains master ownership; no inferred actor, attendance or action count.
CREATE TRIGGER IF NOT EXISTS trg_qbo_activity_qfr_schedule_observed
AFTER UPDATE OF actual_date,meeting_time,time_zone,meeting_datetime_ct ON qbo_records
WHEN OLD.qbo='Meeting' AND NEW.qbo='Meeting'
 AND COALESCE(OLD.refresh_run_id,'')<>'CHUCK_SLACK'
 AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.updated_at IS NOT NULL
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
