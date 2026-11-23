-- QBO two-table canonical read models, ADDITIVE pre-cutover.
-- These _canonical_v2 views are deliberately not wired to production
-- until strict two-table real-traffic acceptance and rollback pass.
-- They depend only on qbo_records and qbo_activity, with business history
-- recovered from Journey JSON arrays. Existing views/tables remain untouched.

CREATE VIEW IF NOT EXISTS v_qbo_activity_sdr_pending_canonical_v2 AS
SELECT a.response_id,q.actual_date AS meeting_date_ct,
  json_extract(j.value,'$.data.task_id') AS task_id,
  json_extract(j.value,'$.data.followup_stage') AS followup_stage,
  json_extract(j.value,'$.data.due_at_utc') AS due_at_utc,
  json_extract(j.value,'$.data.assigned_member_id') AS assigned_member_id,
  json_extract(j.value,'$.data.task_status') AS task_status,
  json_extract(j.value,'$.data.reminder_status') AS reminder_status,
  json_extract(j.value,'$.data.schedule_key') AS schedule_key
FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id
JOIN json_each(a.scheduled_actions_json) j
WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED'
 AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1
 AND json_extract(j.value,'$.data.task_status')='PLANNED';

CREATE VIEW IF NOT EXISTS chuck_sdr_followup_tracker_canonical_v2 AS
WITH tasks AS (
 SELECT a.response_id AS meeting_id,
 json_extract(j.value,'$.data.task_id') AS task_id,
 json_extract(j.value,'$.data.followup_stage') AS followup_stage,
 json_extract(j.value,'$.data.due_at_utc') AS due_at_utc,
 json_extract(j.value,'$.data.call_result') AS call_result,
 json_extract(j.value,'$.data.notes') AS notes,
 json_extract(j.value,'$.data.completed_at_utc') AS completed_at_utc,
 json_extract(j.value,'$.data.completed_by_member_id') AS completed_by_member_id,
 json_extract(j.value,'$.data.task_status') AS task_status,
 json_extract(j.value,'$.data.created_at_utc') AS created_at_utc
 FROM qbo_activity a JOIN json_each(a.scheduled_actions_json) j
 WHERE json_extract(j.value,'$.data.task_status') NOT IN ('SKIPPED','CANCELLED')
), ordered AS (
 SELECT *,
 ROW_NUMBER() OVER(PARTITION BY meeting_id ORDER BY due_at_utc,created_at_utc,task_id) rn
 FROM tasks
)
SELECT meeting_id,
 MAX(CASE WHEN rn=1 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) call_1,
 MAX(CASE WHEN rn=2 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) call_2,
 MAX(CASE WHEN rn=3 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) call_3,
 MAX(CASE WHEN rn=4 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) call_4,
 MAX(CASE WHEN rn=5 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) call_5
FROM ordered WHERE rn<=5 GROUP BY meeting_id;

CREATE VIEW IF NOT EXISTS chuck_meeting_ops_current_canonical_v2 AS
SELECT q.id AS meeting_id,
 CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK' ELSE 'QFR' END AS source_system,
 q.account,q.company_name,q.prospect_name,q.booked_date,q.actual_date,
 q.meeting_datetime_ct,q.meeting_datetime_ist,q.time_zone,
 SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10) AS meeting_day_ct,
 q.is_approved,q.verdict,q.event AS qbo_event,q.canonical_status,
 q.is_rescheduled,q.is_cancelled,q.is_show,q.is_no_show,q.updated_at AS qbo_updated_at,
 json_extract(a.ops_stage_json,'$.ops_owner_member_id') AS ops_owner_member_id,
 COALESCE(json_extract(a.ops_stage_json,'$.workflow_status'),'OPEN') AS ops_workflow_status,
 COALESCE(json_extract(a.ops_stage_json,'$.confirmation_status'),'UNKNOWN') AS ops_confirmation_status,
 COALESCE(json_extract(a.ops_stage_json,'$.outcome_review_status'),'NOT_SUBMITTED') AS ops_outcome_review_status,
 json_extract(a.ops_stage_json,'$.proposed_outcome') AS proposed_outcome,
 json_extract(a.ops_stage_json,'$.last_contact_at_utc') AS last_contact_at_utc,
 json_extract(a.ops_stage_json,'$.next_action') AS next_action,
 json_extract(a.ops_stage_json,'$.next_action_due_at_utc') AS next_action_due_at_utc,
 json_extract(a.ops_stage_json,'$.notes') AS ops_notes,
 json_extract(a.ops_stage_json,'$.version') AS ops_version
FROM qbo_records q LEFT JOIN qbo_activity a ON a.response_id=q.id
WHERE q.qbo='Meeting';

CREATE VIEW IF NOT EXISTS chuck_meeting_ops_timeline_canonical_v2 AS
SELECT json_extract(j.value,'$.data.event_id') AS event_id,
 a.response_id AS meeting_id,
 CASE WHEN json_extract(j.value,'$.origin')='meeting_outcome_ledger' THEN
   CASE WHEN json_extract(j.value,'$.data.event_kind')='CORRECTION' THEN 'OUTCOME_CORRECTED'
   ELSE 'OUTCOME_RECORDED' END
 ELSE json_extract(j.value,'$.data.event_type') END AS event_type,
 COALESCE(json_extract(j.value,'$.data.event_status'),'VERIFIED') AS event_status,
 COALESCE(json_extract(j.value,'$.data.actor_member_id'),
          json_extract(j.value,'$.data.recorded_by_member_id')) AS actor_member_id,
 CASE WHEN json_extract(j.value,'$.origin')='meeting_outcome_ledger' THEN 'QFR_OUTCOME_LEDGER'
      WHEN json_extract(j.value,'$.origin')='qbo_intake_events' THEN 'CHUCK_INTAKE'
      ELSE COALESCE(json_extract(j.value,'$.data.source_name'),
        json_extract(j.value,'$.origin')) END AS source_name,
 COALESCE(json_extract(j.value,'$.data.source_event_id'),
          json_extract(j.value,'$.data.event_id')) AS source_event_id,
 json_extract(j.value,'$.data.related_task_id') AS related_task_id,
 COALESCE(json_extract(j.value,'$.data.old_value_json'),'{}') AS old_value_json,
 COALESCE(json_extract(j.value,'$.data.new_value_json'),
  CASE WHEN json_extract(j.value,'$.origin')='qbo_intake_events'
    THEN COALESCE(json_extract(json_extract(j.value,'$.data.details_json'),'$.new'),
      json_extract(j.value,'$.data.details_json'),'{}')
  WHEN json_extract(j.value,'$.origin')='meeting_outcome_ledger'
    THEN json_object('verdict',json_extract(j.value,'$.data.verdict'),
        'prospect_showed',json_extract(j.value,'$.data.prospect_showed'),
        'client_showed',json_extract(j.value,'$.data.client_showed'),
        'rating',json_extract(j.value,'$.data.ops_rating'))
    ELSE '{}' END) AS new_value_json,
 json_extract(j.value,'$.data.previous_meeting_date_ct') AS previous_meeting_date_ct,
 json_extract(j.value,'$.data.new_meeting_date_ct') AS new_meeting_date_ct,
 COALESCE(json_extract(j.value,'$.data.happened_at_utc'),
          json_extract(j.value,'$.data.happened_at'),
          json_extract(j.value,'$.data.recorded_at_utc')) AS happened_at_utc
FROM qbo_activity a JOIN json_each(a.journey_events_json) j
WHERE json_extract(j.value,'$.origin') IN ('chuck_meeting_ops_events','meeting_outcome_ledger')
 OR json_extract(j.value,'$.data.event_type') IN ('RESCHEDULED','OPS_MEETING_OUTCOME','OUTCOME_RECORDED','OUTCOME_CORRECTED');

CREATE VIEW IF NOT EXISTS meeting_outcome_unified_history_canonical_v2 AS
WITH events AS (
 SELECT a.response_id,j.value AS body,
   json_extract(j.value,'$.origin') AS origin,
   json_extract(j.value,'$.data.event_type') AS type
 FROM qbo_activity a JOIN json_each(a.journey_events_json) j
 WHERE json_extract(j.value,'$.origin')='meeting_outcome_ledger'
    OR json_extract(j.value,'$.data.event_type')='OPS_MEETING_OUTCOME'
)
SELECT json_extract(body,'$.data.event_id') AS event_id,
 response_id,
 CASE WHEN origin='meeting_outcome_ledger' THEN 'QFR' ELSE 'CHUCK' END AS source_system,
 COALESCE(json_extract(body,'$.data.attempt_key'),'original') AS attempt_key,
 CASE WHEN origin='meeting_outcome_ledger'
  THEN json_extract(body,'$.data.event_kind')
  WHEN json_extract(body,'$.data.previous.event_id') IS NOT NULL THEN 'CORRECTION'
  ELSE 'RECORD' END AS event_kind,
 COALESCE(json_extract(body,'$.data.prospect_showed'),
  json_extract(json_extract(body,'$.data.details_json'),'$.prospect_showed')) AS prospect_showed,
 COALESCE(json_extract(body,'$.data.client_showed'),
  json_extract(json_extract(body,'$.data.details_json'),'$.client_showed')) AS client_showed,
 COALESCE(json_extract(body,'$.data.verdict'),
  CASE WHEN COALESCE(json_extract(body,'$.data.prospect_showed'),
       json_extract(json_extract(body,'$.data.details_json'),'$.prospect_showed'),0)=1
       AND COALESCE(json_extract(body,'$.data.client_showed'),
       json_extract(json_extract(body,'$.data.details_json'),'$.client_showed'),0)=1
    THEN 'Show' ELSE 'No Show' END) AS verdict,
 COALESCE(json_extract(body,'$.data.ops_rating'),
  json_extract(body,'$.data.rating'),
  json_extract(json_extract(body,'$.data.details_json'),'$.rating')) AS ops_rating,
 COALESCE(json_extract(body,'$.data.notes'),
  json_extract(json_extract(body,'$.data.details_json'),'$.notes'),'') AS notes,
 COALESCE(json_extract(body,'$.data.recorded_by_member_id'),
  json_extract(body,'$.data.actor_member_id')) AS recorded_by_member_id,
 COALESCE(json_extract(body,'$.data.recorded_at_utc'),
  json_extract(body,'$.data.happened_at_utc'),
  json_extract(body,'$.data.happened_at')) AS recorded_at_utc,
 COALESCE(json_extract(body,'$.data.previous_event_id'),
  json_extract(body,'$.data.previous.event_id')) AS previous_event_id
FROM events;

CREATE VIEW IF NOT EXISTS meeting_outcome_current_canonical_v2 AS
SELECT h.event_id,h.response_id,h.source_system,h.attempt_key,
 COALESCE(json_extract(j.value,'$.data.source_event_id'),h.event_id) AS source_event_id,
 h.event_kind,h.prospect_showed,h.client_showed,h.verdict,h.ops_rating,h.notes,
 h.recorded_by_member_id,h.recorded_at_utc,h.previous_event_id,
 json_extract(j.value,'$.data.meeting_date_snapshot') AS meeting_date_snapshot,
 json_extract(j.value,'$.data.meeting_time_snapshot') AS meeting_time_snapshot,
 json_extract(j.value,'$.data.time_zone_snapshot') AS time_zone_snapshot,
 json_extract(j.value,'$.data.evidence_ref') AS evidence_ref
FROM meeting_outcome_unified_history_canonical_v2 h
JOIN qbo_activity a ON a.response_id=h.response_id
JOIN json_each(a.journey_events_json) j
 ON json_extract(j.value,'$.data.event_id')=h.event_id
WHERE NOT EXISTS (
 SELECT 1 FROM meeting_outcome_unified_history_canonical_v2 newer
 WHERE newer.response_id=h.response_id AND newer.attempt_key=h.attempt_key
 AND newer.previous_event_id=h.event_id
);
