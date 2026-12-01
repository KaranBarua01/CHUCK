CREATE TRIGGER trg_qbo_activity_qfr_approval_observed
AFTER UPDATE OF approved,is_approved,refresh_run_id ON qbo_records
WHEN OLD.record_type='Meeting' AND OLD.qbo='Meeting'
 AND NEW.record_type='Meeting' AND NEW.qbo='Meeting'
 AND NEW.id GLOB '[1-9]*' AND NEW.id NOT GLOB '*[^0-9]*' AND LENGTH(NEW.id)<=15
 AND COALESCE(OLD.refresh_run_id,'')<>'CHUCK_SLACK'
 AND COALESCE(NEW.refresh_run_id,'')<>'CHUCK_SLACK'
 AND NEW.refresh_run_id IS NOT OLD.refresh_run_id
 AND NEW.updated_at IS NOT NULL
 AND (OLD.approved IS NOT NEW.approved OR OLD.is_approved IS NOT NEW.is_approved)
 AND ((LOWER(TRIM(NEW.approved))='yes' AND NEW.is_approved=1 AND COALESCE(NEW.canonical_status,'')<>'Rejected')
   OR (LOWER(TRIM(NEW.approved))='no' AND NEW.is_approved=0))
 AND LOWER(TRIM(COALESCE(NEW.account,'')))<>'test manufacturing'
 AND LOWER(TRIM(COALESCE(NEW.company_name,'')))<>'test'
 AND COALESCE(NEW.workflow_source_channel_id,'')<>'C0CGFMA9E4E'
 AND EXISTS (SELECT 1 FROM qfr_refresh_runs r WHERE r.run_id=NEW.refresh_run_id AND r.status IN ('Running','Success'))
 AND NOT EXISTS (SELECT 1 FROM qbo_admin_field_overrides o WHERE o.record_id=NEW.id AND o.active=1
   AND o.field_name IN ('approved','is_approved','canonical_status','record_type','qbo','account','company_name'))
BEGIN
 UPDATE qbo_activity SET
  approval_status=CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END,
  journey_events_json=json_insert(journey_events_json,'$[#]',json_object('origin','QFR_SOURCE_SNAPSHOT','data',json_object(
   'event_id','qfr-approval-sync:'||NEW.refresh_run_id||':'||NEW.id||':'||version,
   'event_type','QFR_APPROVAL_SYNC','happened_at_utc',NEW.updated_at,
   'source_refresh_run_id',NEW.refresh_run_id,'previous_status',approval_status,
   'approval_status',CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END,
   'reason','Synchronized verified QFR approval snapshot; no new human decision'))),
  updated_at_utc=NEW.updated_at,version=version+1
 WHERE response_id=NEW.id AND qbo_type='Meeting'
  AND source_system='QFR' AND evidence_status='SOURCE_SNAPSHOT'
  AND approval_event_id IS NULL AND stage1_atl_approval IS NULL AND stage1_tl_review IS NULL
  AND approval_status<>CASE WHEN NEW.is_approved=1 THEN 'APPROVED' ELSE 'REJECTED' END;
END;
