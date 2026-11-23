-- PRE-CUTOVER LIVE VIEW DEFINITIONS preserved for atomic rollback.
-- Apply only after verifying row parity and D1 recovery bookmark.
-- Preserve current authoritative master and Journey data; no table drops.

DROP VIEW IF EXISTS chuck_meeting_ops_current;
CREATE VIEW chuck_meeting_ops_current AS
SELECT
  q.id AS meeting_id,
  CASE WHEN q.refresh_run_id='CHUCK_SLACK' THEN 'CHUCK' ELSE 'QFR' END AS source_system,
  q.account,q.company_name,q.prospect_name,q.booked_date,q.actual_date,
  q.meeting_datetime_ct,q.meeting_datetime_ist,q.time_zone,
  SUBSTR(COALESCE(NULLIF(q.meeting_datetime_ct,''),q.actual_date),1,10) AS meeting_day_ct,
  q.is_approved,q.verdict,q.event AS qbo_event,q.canonical_status,
  q.is_rescheduled,q.is_cancelled,q.is_show,q.is_no_show,q.updated_at AS qbo_updated_at,
  s.ops_owner_member_id,
  COALESCE(s.workflow_status,'OPEN') AS ops_workflow_status,
  COALESCE(s.confirmation_status,'UNKNOWN') AS ops_confirmation_status,
  COALESCE(s.outcome_review_status,'NOT_SUBMITTED') AS ops_outcome_review_status,
  s.proposed_outcome,s.last_contact_at_utc,s.next_action,
  s.next_action_due_at_utc,s.notes AS ops_notes,s.version AS ops_version
FROM qbo_records q
LEFT JOIN chuck_meeting_ops_stage s ON s.meeting_id=q.id
WHERE q.qbo='Meeting';

DROP VIEW IF EXISTS chuck_meeting_ops_timeline;
CREATE VIEW chuck_meeting_ops_timeline AS
SELECT e.event_id,e.meeting_id,e.event_type,e.event_status,
       e.actor_member_id,e.source_name,e.source_event_id,
       e.related_task_id,e.old_value_json,e.new_value_json,
       e.previous_meeting_date_ct,e.new_meeting_date_ct,
       e.happened_at_utc
FROM chuck_meeting_ops_events e
UNION ALL
SELECT e.event_id,i.response_id AS meeting_id,e.event_type,
       'VERIFIED' AS event_status,e.actor_member_id,
       'CHUCK_INTAKE' AS source_name,e.event_id AS source_event_id,
       NULL AS related_task_id,
       CASE WHEN json_valid(e.details_json)
            THEN COALESCE(json_extract(e.details_json,'$.old'),'{}')
            ELSE '{}' END AS old_value_json,
       CASE WHEN json_valid(e.details_json)
            THEN COALESCE(json_extract(e.details_json,'$.new'),e.details_json,'{}')
            ELSE '{}' END AS new_value_json,
       CASE WHEN json_valid(e.details_json) THEN json_extract(e.details_json,'$.old.ct') END,
       CASE WHEN json_valid(e.details_json) THEN json_extract(e.details_json,'$.new.ct') END,
       e.happened_at AS happened_at_utc
FROM qbo_intake_events e
JOIN qbo_intake_submissions i ON i.submission_id=e.submission_id
WHERE i.qbo_type='Meeting' AND e.event_type IN ('RESCHEDULED','OPS_MEETING_OUTCOME')
UNION ALL
SELECT e.event_id,e.response_id AS meeting_id,
       CASE WHEN e.event_kind='CORRECTION' THEN 'OUTCOME_CORRECTED' ELSE 'OUTCOME_RECORDED' END,
       'VERIFIED',e.recorded_by_member_id,'QFR_OUTCOME_LEDGER',
       e.source_event_id,NULL,'{}',
       json_object('verdict',e.verdict,'prospect_showed',e.prospect_showed,
                   'client_showed',e.client_showed,'rating',e.ops_rating),
       NULL,NULL,e.recorded_at_utc
FROM meeting_outcome_ledger e;

DROP VIEW IF EXISTS chuck_sdr_followup_tracker;
CREATE VIEW chuck_sdr_followup_tracker AS
WITH ordered AS (
 SELECT meeting_id, followup_stage, due_at_utc, call_result, notes,
        completed_at_utc, completed_by_member_id, task_status,
        ROW_NUMBER() OVER (PARTITION BY meeting_id ORDER BY due_at_utc,created_at_utc,task_id) AS rn
 FROM chuck_meeting_ops_followups
 WHERE task_status NOT IN ('SKIPPED','CANCELLED')
)
SELECT meeting_id,
 MAX(CASE WHEN rn=1 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_1,
 MAX(CASE WHEN rn=2 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_2,
 MAX(CASE WHEN rn=3 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_3,
 MAX(CASE WHEN rn=4 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_4,
 MAX(CASE WHEN rn=5 THEN json_object('scheduled',due_at_utc,'stage',followup_stage,'status',COALESCE(call_result,task_status),'notes',notes,'updated',completed_at_utc,'sdr',completed_by_member_id) END) AS call_5
FROM ordered WHERE rn<=5 GROUP BY meeting_id;

DROP VIEW IF EXISTS meeting_outcome_current;
CREATE VIEW meeting_outcome_current AS
 SELECT e.* FROM meeting_outcome_ledger e
 WHERE NOT EXISTS (
  SELECT 1 FROM meeting_outcome_ledger newer
  WHERE newer.response_id=e.response_id AND newer.attempt_key=e.attempt_key
    AND newer.previous_event_id=e.event_id
 );

DROP VIEW IF EXISTS meeting_outcome_unified_history;
CREATE VIEW meeting_outcome_unified_history AS
 SELECT event_id,response_id,source_system,attempt_key,event_kind,
        prospect_showed,client_showed,verdict,ops_rating,notes,
        recorded_by_member_id,recorded_at_utc,previous_event_id
 FROM meeting_outcome_ledger
 UNION ALL
 SELECT e.event_id,
        json_extract(e.details_json,'$.response_id') AS response_id,
        'CHUCK' AS source_system,
        COALESCE(json_extract(e.details_json,'$.attempt_key'),'original') AS attempt_key,
        CASE WHEN json_extract(e.details_json,'$.previous.event_id') IS NULL THEN 'RECORD'
             ELSE 'CORRECTION' END AS event_kind,
        CAST(json_extract(e.details_json,'$.prospect_showed') AS INTEGER) AS prospect_showed,
        CAST(json_extract(e.details_json,'$.client_showed') AS INTEGER) AS client_showed,
        CASE WHEN CAST(json_extract(e.details_json,'$.prospect_showed') AS INTEGER)=1
               AND CAST(json_extract(e.details_json,'$.client_showed') AS INTEGER)=1
             THEN 'Show' ELSE 'No Show' END AS verdict,
        CAST(json_extract(e.details_json,'$.rating') AS INTEGER) AS ops_rating,
        COALESCE(json_extract(e.details_json,'$.notes'),'') AS notes,
        e.actor_member_id AS recorded_by_member_id,
        e.happened_at AS recorded_at_utc,
        json_extract(e.details_json,'$.previous.event_id') AS previous_event_id
 FROM qbo_intake_events e
 WHERE e.event_type='OPS_MEETING_OUTCOME'
   AND json_valid(e.details_json)=1
   AND json_extract(e.details_json,'$.response_id') GLOB 'A[1-9]*';

DROP VIEW IF EXISTS v_qbo_activity_sdr_pending;
CREATE VIEW v_qbo_activity_sdr_pending AS
SELECT a.response_id,q.actual_date AS meeting_date_ct,
 f.task_id,f.followup_stage,f.due_at_utc,f.assigned_member_id,
 f.task_status,f.reminder_status,f.schedule_key
FROM qbo_activity a JOIN qbo_records q ON q.id=a.response_id
JOIN chuck_meeting_ops_followups f ON f.meeting_id=a.response_id
WHERE a.qbo_type='Meeting' AND a.approval_status='APPROVED'
  AND q.record_type='Meeting' AND q.qbo='Meeting' AND q.is_approved=1
  AND f.task_status='PLANNED';
