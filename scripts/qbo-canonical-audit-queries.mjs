// Fixed, aggregate-only canonical QBO audit SQL; never accept user-authored statements.
export const summarySql=`
WITH approved_live AS (
 SELECT i.response_id,i.submission_id,i.booked_date,i.actual_date,i.meeting_time,
        i.time_zone,i.prospect_name,i.prospect_email,i.updated_at
 FROM qbo_intake_submissions AS i
 WHERE i.source_channel_id IS NOT NULL AND i.source_channel_id<>?
   AND i.approval_status='APPROVED' AND i.qbo_type='Meeting'
), paired AS (
 SELECT i.*,q.id AS official_id,q.record_type AS official_type,
        q.qbo AS official_qbo,q.is_approved AS official_approved,
        q.achievement_date AS official_achievement,
        q.actual_date AS official_actual,q.meeting_time AS official_time,
        q.time_zone AS official_zone,q.prospect_name AS official_prospect,
        q.prospect_email AS official_email,
        q.updated_at AS official_updated
 FROM approved_live AS i
 LEFT JOIN qbo_records AS q
   ON q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK'
)
SELECT
 (SELECT COUNT(*) FROM approved_live) AS approved_production_meetings,
 (SELECT COUNT(*) FROM paired WHERE official_id IS NULL) AS missing_official_rows,
 (SELECT COUNT(*) FROM paired WHERE official_id IS NOT NULL
  AND (official_type<>'Meeting' OR official_qbo<>'Meeting'
       OR official_approved<>1)) AS wrong_official_status,
 (SELECT COUNT(*) FROM paired WHERE official_id IS NOT NULL
  AND COALESCE(official_achievement,'')<>COALESCE(booked_date,'')) AS achievement_date_mismatches,
 (SELECT COUNT(*) FROM paired WHERE official_id IS NOT NULL
  AND (COALESCE(official_actual,'')<>COALESCE(actual_date,'')
    OR COALESCE(official_time,'')<>COALESCE(meeting_time,'')
    OR COALESCE(official_zone,'')<>COALESCE(time_zone,''))) AS schedule_mismatches,
 (SELECT COUNT(*) FROM paired WHERE official_id IS NOT NULL
  AND (official_updated IS NULL OR official_updated='')) AS missing_official_version,
 (SELECT COUNT(*) FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK') AS official_chuck_rows,
 (SELECT COUNT(*) FROM qbo_records WHERE COALESCE(refresh_run_id,'')<>'CHUCK_SLACK') AS historical_qfr_rows,
 (SELECT COUNT(*) FROM qbo_records WHERE refresh_run_id='CHUCK_SLACK'
   AND id NOT GLOB 'A[1-9]*') AS non_aseries_chuck_rows,
 (SELECT COUNT(*) FROM qbo_records AS q LEFT JOIN qbo_intake_submissions AS i
    ON i.response_id=q.id
  WHERE q.refresh_run_id='CHUCK_SLACK'
    AND (i.submission_id IS NULL OR i.approval_status<>'APPROVED')) AS unapproved_or_unowned_rows
`;

export const auditSql=`
WITH live AS (
  SELECT i.submission_id,i.response_id
  FROM qbo_intake_submissions i
  WHERE i.source_channel_id IS NOT NULL AND i.source_channel_id<>?
    AND i.qbo_type='Meeting' AND i.approval_status='APPROVED'
), event_counts AS (
  SELECT e.event_type,COUNT(*) AS n
  FROM qbo_intake_events e JOIN live i ON i.submission_id=e.submission_id
  WHERE e.event_type IN ('RESCHEDULED','OPS_MEETING_OUTCOME','RESCHEDULE_IDENTITY_APPROVED')
  GROUP BY e.event_type
)
SELECT
 COALESCE((SELECT n FROM event_counts WHERE event_type='RESCHEDULED'),0) AS reschedules_audited,
 COALESCE((SELECT n FROM event_counts WHERE event_type='OPS_MEETING_OUTCOME'),0) AS ops_outcomes_audited,
 COALESCE((SELECT n FROM event_counts WHERE event_type='RESCHEDULE_IDENTITY_APPROVED'),0)
   AS identity_approvals_audited,
 (SELECT COUNT(*) FROM live i JOIN qbo_records q
   ON q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK'
   JOIN qbo_intake_events e ON e.submission_id=i.submission_id
  WHERE e.event_type='RESCHEDULE_IDENTITY_APPROVED'
    AND e.event_id=(SELECT x.event_id FROM qbo_intake_events x
      WHERE x.submission_id=i.submission_id AND x.event_type='RESCHEDULE_IDENTITY_APPROVED'
      ORDER BY x.happened_at DESC,x.event_id DESC LIMIT 1)
    AND (COALESCE(q.prospect_name,'')<>COALESCE(json_extract(e.details_json,'$.new_name'),'')
      OR LOWER(COALESCE(q.prospect_email,''))<>
        LOWER(COALESCE(json_extract(e.details_json,'$.new_email'),'')))
 ) AS latest_identity_audit_mismatches,
 (SELECT COUNT(*) FROM live i JOIN qbo_records q
   ON q.id=i.response_id AND q.refresh_run_id='CHUCK_SLACK'
   JOIN qbo_intake_events e ON e.submission_id=i.submission_id
  WHERE e.event_type='RESCHEDULED'
    AND e.event_id=(SELECT x.event_id FROM qbo_intake_events x
      WHERE x.submission_id=i.submission_id AND x.event_type='RESCHEDULED'
      ORDER BY x.happened_at DESC,x.event_id DESC LIMIT 1)
    AND (COALESCE(q.actual_date,'')<>COALESCE(json_extract(e.details_json,'$.new.date'),'')
       OR COALESCE(q.meeting_time,'')<>COALESCE(json_extract(e.details_json,'$.new.time'),'')
       OR COALESCE(q.time_zone,'')<>COALESCE(json_extract(e.details_json,'$.new.timezone'),'')))
 ) AS latest_reschedule_audit_mismatches
`;

