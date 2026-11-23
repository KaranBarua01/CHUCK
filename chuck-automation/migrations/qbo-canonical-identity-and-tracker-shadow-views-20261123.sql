-- Staged read-only canonical identity views: do not replace production views
-- before cross-source parity and pilot-only exclusions are explicitly validated.
-- Historical identities come from a frozen FK-independent evidence snapshot.
-- New Slack QBOs resolve directly from workflow_* IDs in qbo_records.
-- No speculative identity matches: ambiguous/missing keys remain unresolved.
CREATE VIEW v_canonical_qbo_evidence_v3 AS
WITH intake AS (
  SELECT response_id,COUNT(*) AS n,MIN(client_id) AS client_id,
         MIN(sdr_user_id) AS sdr_user_id
  FROM qbo_legacy_identity_evidence_v1 GROUP BY response_id
), email_matches AS (
  SELECT lower(trim(employee_email)) normalized_email,
         COUNT(*) n,MIN(user_id) AS candidate_user_id
  FROM user_registry
  WHERE length(trim(coalesce(employee_email,'')))>0
    AND operational_active=1 AND primary_role_code='SDR'
  GROUP BY lower(trim(employee_email))
)
SELECT q.id response_id,q.record_type,q.account source_account,
       q.email source_email,
       CASE WHEN i.n=1 THEN i.client_id ELSE a.client_id END client_id,
       CASE WHEN i.n=1 THEN i.sdr_user_id ELSE NULL END
         historically_recorded_sdr_user_id,
       CASE WHEN e.n=1 THEN e.candidate_user_id ELSE NULL END
         current_email_candidate_user_id,
       CASE WHEN i.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN i.n=1 AND i.client_id IS NOT NULL THEN 'INTAKE_RECORDED_CLIENT'
            WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_SOURCE_ACCOUNT'
            WHEN a.normalized_key IS NULL THEN 'UNRESOLVED_SOURCE_ACCOUNT'
            WHEN a.client_id IS NULL THEN 'AMBIGUOUS_SOURCE_ACCOUNT'
            WHEN a.source='HUMAN_APPROVED_ALIAS' THEN 'HUMAN_APPROVED_ALIAS'
            ELSE 'CURRENT_ACCOUNT_KEY_ONLY' END client_evidence,
       CASE WHEN i.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN i.n=1 AND i.sdr_user_id IS NOT NULL THEN 'INTAKE_RECORDED_SDR'
            WHEN length(trim(coalesce(q.email,'')))=0 THEN 'MISSING_SOURCE_EMAIL'
            WHEN e.n IS NULL THEN 'UNRESOLVED_CURRENT_EMAIL'
            WHEN e.n>1 THEN 'AMBIGUOUS_CURRENT_EMAIL'
            ELSE 'CURRENT_EMAIL_CANDIDATE_ONLY' END sdr_evidence
FROM qbo_records q
LEFT JOIN intake i ON i.response_id=q.id
LEFT JOIN v_identity_account_key_evidence a
  ON a.normalized_key=lower(trim(q.account))
LEFT JOIN email_matches e
  ON e.normalized_email=lower(trim(q.email));

CREATE VIEW v_identity_qbo_historical_evidence_v3 AS
WITH recent_links AS (
  SELECT response_id,COUNT(*) n,MIN(client_id) client_id,MIN(sdr_user_id) sdr_user_id
    FROM qbo_legacy_identity_evidence_v1
   GROUP BY response_id
), current_email AS (
  SELECT lower(trim(p.email)) AS normalized_email,
         COUNT(DISTINCT u.user_id) AS n,MIN(u.user_id) AS candidate_user_id
    FROM org_people p JOIN user_registry u ON u.slack_member_id=p.member_id
   WHERE length(trim(coalesce(p.email,'')))>0
   GROUP BY lower(trim(p.email))
)
SELECT q.id AS response_id,q.record_type,q.account AS source_account,q.email AS source_email,
       CASE WHEN l.n=1 THEN l.client_id ELSE a.client_id END AS client_id,
       CASE WHEN l.n=1 THEN l.sdr_user_id ELSE NULL END AS historically_recorded_sdr_user_id,
       CASE WHEN e.n=1 THEN e.candidate_user_id ELSE NULL END AS current_email_candidate_user_id,
       CASE WHEN l.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN l.n=1 AND l.client_id IS NOT NULL THEN 'INTAKE_RECORDED_CLIENT'
            WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_SOURCE_ACCOUNT'
            WHEN a.normalized_key IS NULL THEN 'UNRESOLVED_SOURCE_ACCOUNT'
            WHEN a.client_id IS NULL THEN 'AMBIGUOUS_SOURCE_ACCOUNT'
            WHEN a.source='HUMAN_APPROVED_ALIAS' THEN 'HUMAN_APPROVED_ALIAS'
            ELSE 'CURRENT_ACCOUNT_KEY_ONLY' END AS client_evidence,
       CASE WHEN l.n>1 THEN 'DUPLICATE_INTAKE_REFERENCE'
            WHEN l.n=1 AND l.sdr_user_id IS NOT NULL THEN 'INTAKE_RECORDED_SDR'
            WHEN length(trim(coalesce(q.email,'')))=0 THEN 'MISSING_SOURCE_EMAIL'
            WHEN e.n IS NULL THEN 'UNRESOLVED_CURRENT_EMAIL'
            WHEN e.n>1 THEN 'AMBIGUOUS_CURRENT_EMAIL'
            ELSE 'CURRENT_EMAIL_CANDIDATE_ONLY' END AS sdr_evidence
  FROM qbo_records q
  LEFT JOIN recent_links l ON l.response_id=q.id
  LEFT JOIN v_identity_account_key_evidence a ON a.normalized_key=lower(trim(q.account))
  LEFT JOIN current_email e ON e.normalized_email=lower(trim(q.email));

CREATE VIEW v_identity_qbo_intake_current_v3 AS
WITH matched AS (
 SELECT lower(trim(account_key)) normalized_account,
 COUNT(*) matches,MIN(client_id) candidate_id
 FROM client_registry GROUP BY lower(trim(account_key))
)
SELECT q.workflow_submission_id submission_id,q.id response_id,q.account,
 CASE WHEN matched.matches=1 THEN matched.candidate_id END client_id,
 q.workflow_sdr_member_id sdr_member_id,su.user_id sdr_user_id,
 q.workflow_atl_member_id atl_member_id,au.user_id atl_user_id,
 q.workflow_tl_member_id tl_member_id,tu.user_id tl_user_id,
 CASE WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_ACCOUNT'
      WHEN matched.matches IS NULL THEN 'UNMAPPED_ACCOUNT'
      WHEN matched.matches>1 THEN 'AMBIGUOUS_ACCOUNT'
      ELSE 'MATCHED_ACCOUNT_KEY' END client_resolution,
 CASE WHEN length(trim(coalesce(q.workflow_sdr_member_id,'')))=0 THEN 'MISSING_SDR'
      WHEN su.user_id IS NULL THEN 'UNRESOLVED_SDR'
      ELSE 'MATCHED_SDR' END sdr_resolution
FROM qbo_records q
LEFT JOIN matched ON matched.normalized_account=lower(trim(q.account))
LEFT JOIN user_registry su ON su.slack_member_id=q.workflow_sdr_member_id
LEFT JOIN user_registry au ON au.slack_member_id=q.workflow_atl_member_id
LEFT JOIN user_registry tu ON tu.slack_member_id=q.workflow_tl_member_id
WHERE q.refresh_run_id='CHUCK_SLACK'
 AND q.workflow_submission_id IS NOT NULL;

CREATE VIEW v_identity_qbo_intake_persisted_v3 AS
WITH merged AS (
 SELECT submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
        client_resolution,sdr_resolution,atl_resolution,tl_resolution,
        resolution_version,recorded_at_utc,updated_at_utc
 FROM qbo_legacy_identity_evidence_v1
 UNION ALL
 SELECT c.submission_id,c.response_id,c.client_id,c.sdr_user_id,
        c.atl_user_id,c.tl_user_id,c.client_resolution,c.sdr_resolution,
        CASE WHEN c.atl_member_id IS NULL THEN 'MISSING'
             WHEN c.atl_user_id IS NULL THEN 'UNRESOLVED'
             ELSE 'MATCHED' END,
        CASE WHEN c.tl_member_id IS NULL THEN 'MISSING'
             WHEN c.tl_user_id IS NULL THEN 'UNRESOLVED'
             ELSE 'MATCHED' END,
        'canonical-master-v1',q.updated_at,q.updated_at
 FROM v_identity_qbo_intake_current_v3 c
 JOIN qbo_records q ON q.id=c.response_id
 WHERE NOT EXISTS(SELECT 1 FROM qbo_legacy_identity_evidence_v1 e
                  WHERE e.submission_id=c.submission_id)
)
SELECT m.submission_id,m.response_id,m.client_id,co.account_name client_name,
       m.sdr_user_id,su.display_name sdr_name,
       m.atl_user_id,au.display_name atl_name,
       m.tl_user_id,tu.display_name tl_name,
       m.client_resolution,m.sdr_resolution,m.atl_resolution,m.tl_resolution,
       m.recorded_at_utc,m.updated_at_utc
FROM merged m
LEFT JOIN v_identity_clients_current co ON co.client_id=m.client_id
LEFT JOIN v_identity_users_current su ON su.user_id=m.sdr_user_id
LEFT JOIN v_identity_users_current au ON au.user_id=m.atl_user_id
LEFT JOIN v_identity_users_current tu ON tu.user_id=m.tl_user_id;

CREATE VIEW v_identity_stage3_reconciliation_v3 AS
SELECT 'QBO_HISTORY' AS domain,client_evidence AS status,COUNT(*) AS records
  FROM v_identity_qbo_historical_evidence_v3 GROUP BY client_evidence
UNION ALL
SELECT 'COE_MASTER',client_evidence,COUNT(*) FROM v_identity_coe_master_client_evidence GROUP BY client_evidence
UNION ALL
SELECT 'QBO_INTAKE',client_resolution,COUNT(*) FROM v_identity_qbo_intake_persisted_v3 GROUP BY client_resolution
UNION ALL
SELECT 'ACCOUNT_OWNERS',resolution,COUNT(*) FROM v_identity_client_assignments_current GROUP BY resolution;

CREATE VIEW qbo_tracker_test_enriched_v3 AS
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
