-- Preserve existing CHUCK Slack delivery deduplication and ATL decision
-- when switching to the two-table writer. No extra tables created.
-- Only CHUCK_SLACK-owned masters with matching historical source identities
-- are affected; numeric QFR data remains untouched.
UPDATE qbo_records SET workflow_delivery_json=COALESCE((
 SELECT json_group_object(d.delivery_key,json(d.details_json))
 FROM (
  SELECT SUBSTR(e.event_id,
    LENGTH('qbo-delivery-v1:'||i.submission_id||':')+1) AS delivery_key,
   e.details_json
  FROM qbo_intake_submissions i JOIN qbo_intake_events e ON
    e.submission_id=i.submission_id
  WHERE i.response_id=qbo_records.id
   AND e.event_type LIKE 'DELIVERY_%'
   AND SUBSTR(e.event_id,1,LENGTH('qbo-delivery-v1:'||i.submission_id||':'))=
    'qbo-delivery-v1:'||i.submission_id||':'
   AND json_valid(e.details_json)
  ORDER BY e.happened_at,e.event_id
 ) d
),'{}')
WHERE refresh_run_id='CHUCK_SLACK'
 AND workflow_submission_id IS NOT NULL AND workflow_delivery_json='{}'
 AND EXISTS(SELECT 1 FROM qbo_intake_events e JOIN qbo_intake_submissions i
  ON i.submission_id=e.submission_id WHERE i.response_id=qbo_records.id
  AND e.event_type LIKE 'DELIVERY_%');

UPDATE qbo_records SET workflow_last_decision_json=(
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
 FROM qbo_intake_events e JOIN qbo_intake_submissions i ON
   i.submission_id=e.submission_id
 WHERE i.response_id=qbo_records.id
  AND e.event_type IN ('APPROVED','REJECTED')
  AND json_valid(e.details_json)
 ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1
)
WHERE refresh_run_id='CHUCK_SLACK'
 AND qbo='Meeting' AND workflow_last_decision_json IS NULL
 AND EXISTS(SELECT 1 FROM qbo_intake_events e
  JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_records.id AND e.event_type IN ('APPROVED','REJECTED'));

UPDATE qbo_records SET workflow_last_pm_event_json=(
 SELECT json_set(json(e.details_json),'$.event_id',e.event_id,
  '$.happened_at_utc',e.happened_at,
  '$.actor_member_id',e.actor_member_id,
  '$.event_type','OPS_MEETING_OUTCOME')
 FROM qbo_intake_events e JOIN qbo_intake_submissions i
  ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_records.id AND e.event_type='OPS_MEETING_OUTCOME'
  AND json_valid(e.details_json)
 ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1
)
WHERE refresh_run_id='CHUCK_SLACK' AND qbo='Meeting'
 AND workflow_last_pm_event_json IS NULL
 AND EXISTS(SELECT 1 FROM qbo_intake_events e JOIN qbo_intake_submissions i
  ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_records.id AND e.event_type='OPS_MEETING_OUTCOME');
