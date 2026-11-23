-- Retire test/pilot-only enriched projection after strict canonical QBO cutover.
-- Output preserves the exact original 63 column names, but intentionally
-- exposes only official CHUCK_SLACK masters (10), not 10 archived pilot-only IDs.
-- Business values now come exclusively from authoritative qbo_records.
DROP VIEW IF EXISTS qbo_tracker_test_enriched;
CREATE VIEW qbo_tracker_test_enriched AS
SELECT q.record_type,q.id,q.email,q.booked_date,q.account,q.prospect_name,q.prospect_email,q.job_title,q.phone_number,q.company_name,q.os_update,q.source,q.qbo,q.actual_date,q.meeting_time,q.time_zone,q.material,q.volume,q.commodity_offered,q.specific_part,q.urgency,q.call_summary,q.call_recording,q.sdr_rating,q.atl,q.team_lead,q.tl_rating,q.approved,q.client_invited,q.invite_accepted,q.verdict,q.event,q.qt_msop,q.slack_update,q.meeting_datetime_ist,q.meeting_datetime_ct,q.canonical_status,q.achievement_date,q.month_key,q.week_start,q.slot_ct,q.is_approved,q.is_show,q.is_no_show,q.is_cancelled,q.is_rescheduled,q.is_confirmed,q.lead_days,q.rating_gap,q.refresh_run_id,q.updated_at,
 q.workflow_submission_id intake_submission_id,
 q.workflow_sdr_member_id sdr_slack_id,
 q.workflow_atl_member_id assigned_atl_slack_id,
 q.workflow_tl_member_id assigned_tl_slack_id,
 CASE WHEN q.approved='Yes' THEN 'APPROVED'
      WHEN q.approved='No' THEN 'REJECTED' ELSE 'PENDING' END intake_approval_status,
 COALESCE(j.created_at_utc,q.updated_at) intake_created_at,
 NULL recording_slack_file_id,
 s.sdr_name sdr_current_name,s.atl_name atl_current_name,s.tl_name tl_current_name,
 s.active sdr_current_active,a.active account_current_active
FROM qbo_records q
LEFT JOIN qbo_activity j ON j.response_id=q.id
LEFT JOIN sdr_reporting_mapping s ON s.sdr_member_id=q.workflow_sdr_member_id
LEFT JOIN account_team_mapping a ON LOWER(TRIM(a.account))=LOWER(TRIM(q.account))
WHERE q.refresh_run_id='CHUCK_SLACK' AND q.workflow_submission_id IS NOT NULL;
