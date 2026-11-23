-- Direct Ops/PM outcome write for CHUCK-created QBOs.
-- The single master UPDATE appends audit + updates current PM stage atomically.
-- QFR numeric source masters remain read-only for CHUCK; their outcomes are
-- written solely to qbo_activity's same journey/event JSON in the runtime.
ALTER TABLE qbo_records ADD COLUMN workflow_last_pm_event_json TEXT CHECK(workflow_last_pm_event_json IS NULL OR json_valid(workflow_last_pm_event_json));
CREATE TRIGGER IF NOT EXISTS trg_qbo_twotable_chuck_pm
AFTER UPDATE OF workflow_last_pm_event_json ON qbo_records
WHEN NEW.qbo='Meeting' AND NEW.refresh_run_id='CHUCK_SLACK'
 AND NEW.is_approved=1
 AND NEW.workflow_last_pm_event_json IS NOT NULL
 AND NEW.workflow_last_pm_event_json IS NOT OLD.workflow_last_pm_event_json
 AND json_valid(NEW.workflow_last_pm_event_json)
 AND json_extract(NEW.workflow_last_pm_event_json,'$.event_id') IS NOT NULL
BEGIN
 UPDATE qbo_activity SET
  pm_outcome_history=CASE WHEN pm_latest_event_id IS NOT NULL
   THEN json_insert(COALESCE(pm_outcome_history,'[]'),'$[#]',json_object(
    'event_id',pm_latest_event_id,'attempt_key',pm_attempt_key,
    'date',pm_update_date_utc,'prospect_showed',pm_prospect_showed,
    'client_showed',pm_client_showed,'rating',pm_rating,
    'notes',pm_notes,'actor_member_id',pm_actor_member_id))
   ELSE pm_outcome_history END,
  pm_prospect_showed=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.prospect_showed') AS INTEGER),
  pm_client_showed=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.client_showed') AS INTEGER),
  pm_rating=CAST(json_extract(NEW.workflow_last_pm_event_json,'$.rating') AS INTEGER),
  pm_notes=COALESCE(json_extract(NEW.workflow_last_pm_event_json,'$.notes'),''),
  pm_update_date_utc=json_extract(NEW.workflow_last_pm_event_json,'$.happened_at_utc'),
  pm_attempt_key=json_extract(NEW.workflow_last_pm_event_json,'$.attempt_key'),
  pm_actor_member_id=json_extract(NEW.workflow_last_pm_event_json,'$.actor_member_id'),
  pm_latest_event_id=json_extract(NEW.workflow_last_pm_event_json,'$.event_id'),
  journey_events_json=json_insert(journey_events_json,'$[#]',
    json_object('origin','CHUCK_RUNTIME','data',json(NEW.workflow_last_pm_event_json))),
  updated_at_utc=NEW.updated_at,
  version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting' AND approval_status='APPROVED'
 AND pm_latest_event_id IS NOT json_extract(NEW.workflow_last_pm_event_json,'$.event_id');
END;
