-- Idempotent, non-destructive seed of qbo_activity from VERIFIED D1 sources.
-- No modifications to qbo_records, old audit/events, QFR identities, or SAGI.
-- Crucially: "RESCHEDULE_IDENTITY_APPROVED" is an identity correction, not a date reschedule.
INSERT OR IGNORE INTO qbo_activity
 (response_id,qbo_type,approval_status,stage1_sdr_booking,stage1_sdr_scheduling,
  stage1_reporting,source_system,evidence_status)
SELECT r.id,r.qbo,
 COALESCE(i.approval_status,
  CASE WHEN r.is_approved=1 OR r.approved='Yes' THEN 'APPROVED'
       WHEN r.approved='No' THEN 'REJECTED'
       WHEN r.canonical_status='Pending' THEN 'PENDING'
       ELSE 'UNVERIFIED' END),
 CASE WHEN i.submission_id IS NOT NULL
   THEN json_object('date',i.created_at,'outcome','SUBMITTED',
     'notes',i.call_summary,'actor_member_id',i.sdr_member_id,
     'booked_date',i.booked_date) ELSE NULL END,
 CASE WHEN r.qbo='Meeting' AND r.actual_date IS NOT NULL
   THEN json_object('date',r.actual_date,'time',r.meeting_time,
     'timezone',r.time_zone,'outcome','INITIAL_SCHEDULE') ELSE NULL END,
 json_object('source',COALESCE(r.refresh_run_id,'QBO_RECORDS'),
   'record_status',r.canonical_status),
 CASE WHEN r.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK_SLACK' ELSE 'QFR' END,
 'SOURCE_SNAPSHOT'
FROM qbo_records r
LEFT JOIN qbo_intake_submissions i ON i.response_id=r.id
WHERE r.qbo IN ('Meeting','NDA','RFQ');

-- Existing CHUCK approval events: keep actual reviewer role and original event identity.
UPDATE qbo_activity SET
 stage1_atl_approval=(
  SELECT json_object('date',e.happened_at,'outcome',e.event_type,
    'notes',json_extract(e.details_json,'$.reason'),
    'actor_member_id',e.actor_member_id,
    'reviewer_role',json_extract(e.details_json,'$.reviewer_role'),
    'rating',json_extract(e.details_json,'$.rating'))
  FROM qbo_intake_events e JOIN qbo_intake_submissions i ON e.submission_id=i.submission_id
  WHERE i.response_id=qbo_activity.response_id
    AND e.event_type IN ('APPROVED','REJECTED')
    AND json_extract(e.details_json,'$.reviewer_role')='ATL'
  ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1),
 approval_event_id=(
  SELECT e.event_id FROM qbo_intake_events e
  JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_activity.response_id
    AND e.event_type IN ('APPROVED','REJECTED','AUTO_ACCEPTED')
  ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1)
WHERE stage1_atl_approval IS NULL
 AND EXISTS (SELECT 1 FROM qbo_intake_events e
  JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
  WHERE i.response_id=qbo_activity.response_id
    AND e.event_type IN ('APPROVED','REJECTED')
    AND json_extract(e.details_json,'$.reviewer_role')='ATL');

-- NDA/RFQ auto-acceptance is a system decision; it is NOT an ATL approval.
UPDATE qbo_activity SET approval_event_id=(
 SELECT e.event_id FROM qbo_intake_events e
 JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
 WHERE i.response_id=qbo_activity.response_id AND e.event_type='AUTO_ACCEPTED'
 ORDER BY e.happened_at DESC,e.event_id DESC LIMIT 1)
WHERE approval_event_id IS NULL
 AND EXISTS (SELECT 1 FROM qbo_intake_events e JOIN qbo_intake_submissions i
   ON i.submission_id=e.submission_id WHERE i.response_id=qbo_activity.response_id
   AND e.event_type='AUTO_ACCEPTED');

-- Verified COMPLETED SDR tasks only. Planned tasks do not count as contact attempts.
-- Fixed maximum of five columns; older source history stays in legacy task/events.
UPDATE qbo_activity SET
 sdr_followup_1=(
  SELECT json_object('date',f.completed_at_utc,'outcome',f.call_result,
     'notes',f.notes,'actor_member_id',f.completed_by_member_id,
     'task_id',f.task_id,'due_at_utc',f.due_at_utc)
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
   AND f.task_status='COMPLETED'
  ORDER BY f.completed_at_utc,f.task_id LIMIT 1 OFFSET 0),
 sdr_followup_2=(
  SELECT json_object('date',f.completed_at_utc,'outcome',f.call_result,
     'notes',f.notes,'actor_member_id',f.completed_by_member_id,
     'task_id',f.task_id,'due_at_utc',f.due_at_utc)
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
   AND f.task_status='COMPLETED'
  ORDER BY f.completed_at_utc,f.task_id LIMIT 1 OFFSET 1),
 sdr_followup_3=(
  SELECT json_object('date',f.completed_at_utc,'outcome',f.call_result,
     'notes',f.notes,'actor_member_id',f.completed_by_member_id,
     'task_id',f.task_id,'due_at_utc',f.due_at_utc)
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
   AND f.task_status='COMPLETED'
  ORDER BY f.completed_at_utc,f.task_id LIMIT 1 OFFSET 2),
 sdr_followup_4=(
  SELECT json_object('date',f.completed_at_utc,'outcome',f.call_result,
     'notes',f.notes,'actor_member_id',f.completed_by_member_id,
     'task_id',f.task_id,'due_at_utc',f.due_at_utc)
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
   AND f.task_status='COMPLETED'
  ORDER BY f.completed_at_utc,f.task_id LIMIT 1 OFFSET 3),
 sdr_followup_5=(
  SELECT json_object('date',f.completed_at_utc,'outcome',f.call_result,
     'notes',f.notes,'actor_member_id',f.completed_by_member_id,
     'task_id',f.task_id,'due_at_utc',f.due_at_utc)
  FROM chuck_meeting_ops_followups f WHERE f.meeting_id=qbo_activity.response_id
   AND f.task_status='COMPLETED'
  ORDER BY f.completed_at_utc,f.task_id LIMIT 1 OFFSET 4),
 sdr_followup_count=MIN(5,(SELECT COUNT(*) FROM chuck_meeting_ops_followups f
     WHERE f.meeting_id=qbo_activity.response_id AND f.task_status='COMPLETED'))
WHERE sdr_followup_count=0
 AND EXISTS (SELECT 1 FROM chuck_meeting_ops_followups f
     WHERE f.meeting_id=qbo_activity.response_id AND f.task_status='COMPLETED');

-- PM's latest verified outcome is a 5-field current snapshot. Every earlier
-- outcome is retained in ONE combined JSON history cell (no fabricated dates).
-- Union view includes legacy CHUCK QBO events and QFR's immutable ledger.
UPDATE qbo_activity SET
 pm_prospect_showed=(SELECT h.prospect_showed FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_client_showed=(SELECT h.client_showed FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_rating=(SELECT h.ops_rating FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_notes=(SELECT h.notes FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_update_date_utc=(SELECT h.recorded_at_utc FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_attempt_key=(SELECT h.attempt_key FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_actor_member_id=(SELECT h.recorded_by_member_id FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_latest_event_id=(SELECT h.event_id FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id
  ORDER BY h.recorded_at_utc DESC,h.event_id DESC LIMIT 1),
 pm_outcome_history=(
  SELECT COALESCE(json_group_array(json_object(
    'event_id',old.event_id,'date',old.recorded_at_utc,
    'attempt_key',old.attempt_key,'prospect_showed',old.prospect_showed,
    'client_showed',old.client_showed,'rating',old.ops_rating,
    'notes',old.notes,'actor_member_id',old.recorded_by_member_id)),'[]')
  FROM (
   SELECT h.* FROM meeting_outcome_unified_history h
   WHERE h.response_id=qbo_activity.response_id AND h.event_id<>(
    SELECT cur.event_id FROM meeting_outcome_unified_history cur
    WHERE cur.response_id=qbo_activity.response_id
    ORDER BY cur.recorded_at_utc DESC,cur.event_id DESC LIMIT 1)
   ORDER BY h.recorded_at_utc,h.event_id
  ) old)
WHERE pm_latest_event_id IS NULL
 AND EXISTS (SELECT 1 FROM meeting_outcome_unified_history h
  WHERE h.response_id=qbo_activity.response_id);
