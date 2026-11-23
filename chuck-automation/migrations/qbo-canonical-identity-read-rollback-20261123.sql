-- Restore exact pre-cutover production identity view definitions.
DROP VIEW IF EXISTS v_identity_stage3_reconciliation;
DROP VIEW IF EXISTS v_identity_qbo_intake_persisted;
DROP VIEW IF EXISTS v_identity_qbo_intake_current;
DROP VIEW IF EXISTS v_identity_qbo_historical_evidence;
DROP VIEW IF EXISTS v_canonical_qbo_evidence;

CREATE VIEW v_canonical_qbo_evidence AS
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

CREATE VIEW v_identity_qbo_historical_evidence AS
WITH recent_links AS (
  SELECT response_id,COUNT(*) n,MIN(client_id) client_id,MIN(sdr_user_id) sdr_user_id
    FROM qbo_intake_identity_links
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

CREATE VIEW v_identity_qbo_intake_current AS
WITH matched AS (
 SELECT lower(trim(account_key)) AS normalized_account,
        COUNT(*) AS matches, MIN(client_id) AS candidate_id
 FROM client_registry GROUP BY lower(trim(account_key))
)
SELECT q.submission_id, q.response_id, q.account,
       CASE WHEN matched.matches=1 THEN matched.candidate_id END AS client_id,
       q.sdr_member_id, su.user_id AS sdr_user_id,
       q.atl_member_id, au.user_id AS atl_user_id,
       q.tl_member_id, tu.user_id AS tl_user_id,
       CASE WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_ACCOUNT'
            WHEN matched.matches IS NULL THEN 'UNMAPPED_ACCOUNT'
            WHEN matched.matches>1 THEN 'AMBIGUOUS_ACCOUNT'
            ELSE 'MATCHED_ACCOUNT_KEY' END AS client_resolution,
       CASE WHEN length(trim(coalesce(q.sdr_member_id,'')))=0 THEN 'MISSING_SDR'
            WHEN su.user_id IS NULL THEN 'UNRESOLVED_SDR'
            ELSE 'MATCHED_SDR' END AS sdr_resolution
FROM qbo_intake_submissions AS q
LEFT JOIN matched ON matched.normalized_account=lower(trim(q.account))
LEFT JOIN user_registry AS su ON su.slack_member_id=q.sdr_member_id
LEFT JOIN user_registry AS au ON au.slack_member_id=q.atl_member_id
LEFT JOIN user_registry AS tu ON tu.slack_member_id=q.tl_member_id;

CREATE VIEW v_identity_qbo_intake_persisted AS
SELECT l.submission_id,l.response_id,l.client_id,co.account_name AS client_name,
       l.sdr_user_id,su.display_name AS sdr_name,
       l.atl_user_id,au.display_name AS atl_name,
       l.tl_user_id,tu.display_name AS tl_name,
       l.client_resolution,l.sdr_resolution,l.atl_resolution,l.tl_resolution,
       l.recorded_at_utc,l.updated_at_utc
  FROM qbo_intake_identity_links AS l
  LEFT JOIN v_identity_clients_current AS co ON co.client_id=l.client_id
  LEFT JOIN v_identity_users_current AS su ON su.user_id=l.sdr_user_id
  LEFT JOIN v_identity_users_current AS au ON au.user_id=l.atl_user_id
  LEFT JOIN v_identity_users_current AS tu ON tu.user_id=l.tl_user_id;

CREATE VIEW v_identity_stage3_reconciliation AS
SELECT 'QBO_HISTORY' AS domain,client_evidence AS status,COUNT(*) AS records
  FROM v_identity_qbo_historical_evidence GROUP BY client_evidence
UNION ALL
SELECT 'COE_MASTER',client_evidence,COUNT(*) FROM v_identity_coe_master_client_evidence GROUP BY client_evidence
UNION ALL
SELECT 'QBO_INTAKE',client_resolution,COUNT(*) FROM qbo_intake_identity_links GROUP BY client_resolution
UNION ALL
SELECT 'ACCOUNT_OWNERS',resolution,COUNT(*) FROM v_identity_client_assignments_current GROUP BY resolution;
