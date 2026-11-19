-- CAN Stage 2C — canonical numeric operational read model.
-- QFR source rows, QBO original IDs and recorded historical attribution remain immutable.
-- This read layer is independent of legacy organization mapping tables.
-- SAGI is explicitly excluded.

CREATE VIEW IF NOT EXISTS v_canonical_qbo_evidence AS
WITH intake AS (
  SELECT response_id,COUNT(*) AS n,MIN(client_id) AS client_id,
         MIN(sdr_user_id) AS sdr_user_id
  FROM qbo_intake_identity_links GROUP BY response_id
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

CREATE VIEW IF NOT EXISTS v_canonical_daily_qbo_current AS
SELECT q.id AS response_id,q.booked_date,q.actual_date,q.qbo,
       q.account,q.company_name,e.client_id,e.client_evidence,
       e.historically_recorded_sdr_user_id AS recorded_sdr_user_id,
       e.current_email_candidate_user_id,e.sdr_evidence,
       coe.user_id AS current_coe_user_id,
       coe.slack_member_id AS current_coe_slack_member_id,
       coe.display_name AS current_coe_name,
       q.updated_at AS source_updated_at
 FROM qbo_records q
 JOIN v_canonical_qbo_evidence e ON e.response_id=q.id
 LEFT JOIN client_team_assignments ca ON ca.client_id=e.client_id
   AND ca.responsibility='COE' AND ca.effective_to_utc IS NULL
 LEFT JOIN user_registry coe ON coe.user_id=ca.user_id
   AND coe.operational_active=1;

CREATE VIEW IF NOT EXISTS v_canonical_daily_sod_current AS
SELECT s.business_date,s.meeting_id,s.account AS captured_account,
       s.sdr_name AS captured_sdr_name,e.client_id,e.client_evidence,
       e.historically_recorded_sdr_user_id AS recorded_sdr_user_id,e.sdr_evidence
FROM chuck_report_sod_meetings s
LEFT JOIN v_canonical_qbo_evidence e ON e.response_id=s.meeting_id;

CREATE VIEW IF NOT EXISTS v_canonical_coe_scope_current AS
SELECT u.user_id,u.slack_member_id,u.display_name AS requester_name,
       c.client_id,c.account_key AS account
 FROM client_team_assignments a
 JOIN user_registry u ON u.user_id=a.user_id AND u.operational_active=1
 JOIN client_registry c ON c.client_id=a.client_id AND c.operational_active=1
 WHERE a.responsibility='COE' AND a.effective_to_utc IS NULL;

-- This query is intentionally aggregate-only: no unauthorized client names.
CREATE VIEW IF NOT EXISTS v_canonical_stage2_data_quality AS
SELECT 'EMPLOYEE_ROLE' domain,
       CASE WHEN u.primary_role_code IS NULL THEN 'NO_OPERATIONAL_ROLE'
            WHEN r.role_assignment_id IS NULL AND u.operational_active=1
              THEN 'MISSING_ACTIVE_ASSIGNMENT'
            ELSE 'OBSERVED' END status,COUNT(*) records
FROM user_registry u LEFT JOIN user_role_assignments r
  ON r.user_id=u.user_id AND r.role_code=u.primary_role_code
   AND r.operational_team=u.operational_team AND r.effective_to_utc IS NULL
WHERE u.profile_source='org_people_snapshot'
GROUP BY status
UNION ALL
SELECT 'CLIENT_OWNER',CASE WHEN a.client_id IS NULL THEN 'NONE_OR_UNRESOLVED' ELSE 'VERIFIED_ID' END,
       COUNT(*)
 FROM client_registry c
 LEFT JOIN client_team_assignments a ON a.client_id=c.client_id
    AND a.responsibility='COE' AND a.effective_to_utc IS NULL
 WHERE c.profile_source='account_team_mapping_snapshot'
 GROUP BY CASE WHEN a.client_id IS NULL THEN 'NONE_OR_UNRESOLVED' ELSE 'VERIFIED_ID' END
UNION ALL
SELECT 'SDR_GRAPH',
       CASE WHEN r.user_id IS NULL THEN 'MISSING_SDR_ATL_EDGE' ELSE 'VERIFIED_ID' END,COUNT(*)
 FROM user_registry u
 LEFT JOIN user_reporting_lines r ON r.user_id=u.user_id
   AND r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
 WHERE u.operational_active=1 AND u.primary_role_code='SDR'
 GROUP BY CASE WHEN r.user_id IS NULL THEN 'MISSING_SDR_ATL_EDGE' ELSE 'VERIFIED_ID' END;
