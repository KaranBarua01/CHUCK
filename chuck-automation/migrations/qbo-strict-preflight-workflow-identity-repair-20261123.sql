-- Pre-strict data repair: forward-only, source-backed mapping for one legacy-created
-- CHUCK_SLACK Meeting that was booked after the initial canonical metadata backfill.
-- Do not change its Response ID, approval, original QBO or Journey event history.
-- Its legacy submission and deliveries remain preserved and immutable.
-- Before applying: record a D1 Time Travel bookmark and verify exactly one
-- qbo_intake_submissions row matches response_id='261123-1'.
--
-- The guarded update is idempotent. It does not touch QFR-owned records,
-- its updated_at timestamp, the current Journey, or approval/outcome flags.
UPDATE qbo_records SET
 workflow_submission_id = (
  SELECT i.submission_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_submission_key = (
  SELECT i.submission_key FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_slack_team_id = (
  SELECT i.slack_team_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_source_channel_id = (
  SELECT i.source_channel_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_sdr_member_id = (
  SELECT i.sdr_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_atl_member_id = (
  SELECT i.atl_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_tl_member_id = (
  SELECT i.tl_member_id FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id LIMIT 1),
 workflow_delivery_json = COALESCE((
  SELECT json_group_object(d.delivery_key,json(d.details_json))
  FROM (
   SELECT SUBSTR(e.event_id,LENGTH('qbo-delivery-v1:'||i.submission_id||':')+1)
     AS delivery_key,e.details_json
   FROM qbo_intake_submissions i
   JOIN qbo_intake_events e ON e.submission_id=i.submission_id
   WHERE i.response_id='261123-1'
    AND e.event_type LIKE 'DELIVERY_%'
    AND SUBSTR(e.event_id,1,LENGTH('qbo-delivery-v1:'||i.submission_id||':'))
      ='qbo-delivery-v1:'||i.submission_id||':'
    AND json_valid(e.details_json)
   ORDER BY e.happened_at,e.event_id
  ) d
 ),'{}'),
 workflow_last_decision_json = (
  SELECT json_object(
   'event_id',e.event_id,'event_type',e.event_type,
   'decision',e.event_type,'actor_member_id',e.actor_member_id,
   'happened_at_utc',e.happened_at,
   'reviewer_role',json_extract(e.details_json,'$.reviewer_role'),
   'rating',json_extract(e.details_json,'$.rating'),
   'rated_by_member_id',json_extract(e.details_json,'$.rated_by_member_id'),
   'reason',json_extract(e.details_json,'$.reason'),
   'client_invited',json_extract(e.details_json,'$.client_invited'),
   'sdr_followup_due_at_utc',json_extract(e.details_json,'$.sdr_followup_due_at_utc'),
   'source','CHUCK_SLACK')
  FROM qbo_intake_events e
  JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_records.id
   AND e.event_type IN ('APPROVED','REJECTED')
   AND json_valid(e.details_json)
  ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1)
WHERE id='261123-1' AND qbo='Meeting' AND refresh_run_id='CHUCK_SLACK'
 AND approved='Yes' AND is_approved=1
 AND workflow_submission_id IS NULL AND workflow_delivery_json='{}'
 AND EXISTS(
  SELECT 1 FROM qbo_intake_submissions i
  WHERE i.response_id=qbo_records.id AND i.approval_status='APPROVED'
   AND i.submission_id IS NOT NULL AND i.sdr_member_id IS NOT NULL
   AND i.atl_member_id IS NOT NULL AND i.tl_member_id IS NOT NULL
  GROUP BY i.response_id HAVING COUNT(*)=1
 );

-- Acceptance checks (read only):
-- SELECT id,workflow_submission_id,workflow_submission_key,
--  workflow_sdr_member_id,workflow_atl_member_id,workflow_tl_member_id,
--  json_valid(workflow_delivery_json),
--  json_extract(workflow_delivery_json,'$.OPS_HANDOFF.status')
--  FROM qbo_records WHERE id='261123-1';
-- SELECT COUNT(*) FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK'
--   AND workflow_submission_id IS NULL;
-- PRAGMA foreign_key_check;
