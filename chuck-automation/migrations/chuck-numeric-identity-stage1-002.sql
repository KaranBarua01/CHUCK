-- CHUCK Identity Stage 1 (ID-101..106): additive read-only canonical relationship views.
-- The source systems remain authoritative. No table keys, access grants, Workers,
-- Championship features or QBO Response IDs are modified by this migration.
-- ALL VIEWS ARE INTERNAL: do not expose them through public endpoints without auth.
-- "CURRENT" means current source relationship, NEVER historical achievement attribution.

CREATE VIEW IF NOT EXISTS v_identity_users_current AS
SELECT u.user_id, u.slack_member_id,
       COALESCE(NULLIF(trim(p.name),''), NULLIF(trim(i.display_name),'')) AS display_name,
       p.email AS employee_email, p.team AS operational_team, p.role AS operational_role,
       p.manager_member_id, p.active AS operational_active,
       CASE WHEN p.member_id IS NOT NULL THEN 'OPERATIONAL_EMPLOYEE'
            WHEN i.public_id IS NOT NULL AND i.verified_at_utc IS NOT NULL
                 AND length(trim(coalesce(i.verified_by,'')))>0 THEN 'VERIFIED_LYNX_ONLY'
            ELSE 'REGISTRY_ONLY' END AS identity_class
FROM user_registry AS u
LEFT JOIN org_people AS p ON p.member_id=u.slack_member_id
LEFT JOIN lynx_otp_identities AS i ON i.slack_member_id=u.slack_member_id;

CREATE VIEW IF NOT EXISTS v_identity_clients_current AS
SELECT c.client_id, c.account_key AS account_name, a.active AS account_active,
       CASE WHEN a.account IS NOT NULL THEN 'MAPPED_ACCOUNT' ELSE 'REGISTRY_ONLY' END AS identity_class
FROM client_registry AS c
LEFT JOIN account_team_mapping AS a ON a.account=c.account_key;

CREATE VIEW IF NOT EXISTS v_identity_org_hierarchy_current AS
SELECT u.user_id, p.member_id AS slack_member_id, p.name AS display_name,
       p.team, p.role, p.active, p.manager_member_id,
       manager_id.user_id AS manager_user_id, manager_org.name AS manager_name,
       CASE WHEN trim(coalesce(p.manager_member_id,''))='' THEN 'NO_MANAGER'
            WHEN manager_id.user_id IS NULL THEN 'UNRESOLVED_MANAGER_ID'
            WHEN manager_org.member_id IS NULL THEN 'MANAGER_NOT_IN_ORG'
            ELSE 'MATCHED_ORG_MANAGER' END AS manager_resolution
FROM org_people AS p
LEFT JOIN user_registry AS u ON u.slack_member_id=p.member_id
LEFT JOIN user_registry AS manager_id ON manager_id.slack_member_id=p.manager_member_id
LEFT JOIN org_people AS manager_org ON manager_org.member_id=p.manager_member_id;

CREATE VIEW IF NOT EXISTS v_identity_sdr_hierarchy_current AS
SELECT s.sdr_member_id, su.user_id AS sdr_user_id, s.sdr_name,
       s.atl_member_id, au.user_id AS atl_user_id, s.atl_name,
       s.tl_member_id, tu.user_id AS tl_user_id, s.tl_name,
       s.active, s.updated_at,
       CASE WHEN su.user_id IS NULL OR au.user_id IS NULL OR tu.user_id IS NULL THEN 'UNRESOLVED_ID'
            WHEN p.manager_member_id <> s.atl_member_id OR
                 (p.manager_member_id IS NULL AND s.atl_member_id IS NOT NULL) OR
                 ap.manager_member_id <> s.tl_member_id OR
                 (ap.manager_member_id IS NULL AND s.tl_member_id IS NOT NULL)
            THEN 'HIERARCHY_DRIFT'
            WHEN p.member_id IS NULL OR ap.member_id IS NULL THEN 'NOT_IN_ORG'
            ELSE 'MATCHED' END AS resolution
FROM sdr_reporting_mapping AS s
LEFT JOIN user_registry AS su ON su.slack_member_id=s.sdr_member_id
LEFT JOIN user_registry AS au ON au.slack_member_id=s.atl_member_id
LEFT JOIN user_registry AS tu ON tu.slack_member_id=s.tl_member_id
LEFT JOIN org_people AS p ON p.member_id=s.sdr_member_id
LEFT JOIN org_people AS ap ON ap.member_id=s.atl_member_id;

CREATE VIEW IF NOT EXISTS v_identity_client_assignments_current AS
WITH assignments AS (
 SELECT a.account, a.coe_member_id AS member_id, 'COE' AS assignment_role, a.active AS account_active
 FROM account_team_mapping a
 UNION ALL
 SELECT a.account, a.sdr_member_id, 'SDR', a.active FROM account_team_mapping a
 UNION ALL
 SELECT a.account, a.atl_member_id, 'ATL', a.active FROM account_team_mapping a
 UNION ALL
 SELECT a.account, a.apm_member_id, 'APM', a.active FROM account_team_mapping a
 UNION ALL
 SELECT a.account, a.pm_member_id, 'PM', a.active FROM account_team_mapping a
)
SELECT c.client_id, assignments.account AS account_name,
       assignments.assignment_role, assignments.member_id AS slack_member_id,
       u.user_id, p.name AS employee_name, assignments.account_active,
       CASE WHEN u.user_id IS NULL THEN 'UNRESOLVED_USER_ID'
            WHEN p.member_id IS NULL THEN 'REGISTRY_ONLY_PERSON'
            ELSE 'MATCHED_ORG_PERSON' END AS resolution
FROM assignments
LEFT JOIN client_registry AS c ON c.account_key=assignments.account
LEFT JOIN user_registry AS u ON u.slack_member_id=assignments.member_id
LEFT JOIN org_people AS p ON p.member_id=assignments.member_id
WHERE length(trim(coalesce(assignments.member_id,'')))>0;

-- Case- and outer-whitespace-normalization is ONLY for exact key equivalence.
-- A key becomes ambiguous if two registered accounts normalize to the same text;
-- never silently pick the first client_id.
CREATE VIEW IF NOT EXISTS v_identity_qbo_client_current AS
WITH matched AS (
 SELECT lower(trim(account_key)) AS normalized_account,
        COUNT(*) AS matches, MIN(client_id) AS candidate_id
 FROM client_registry GROUP BY lower(trim(account_key))
)
SELECT q.record_type, q.id AS qbo_source_id, q.account,
       CASE WHEN matched.matches=1 THEN matched.candidate_id END AS client_id,
       CASE WHEN length(trim(coalesce(q.account,'')))=0 THEN 'MISSING_ACCOUNT'
            WHEN matched.matches IS NULL THEN 'UNMAPPED_ACCOUNT'
            WHEN matched.matches>1 THEN 'AMBIGUOUS_ACCOUNT'
            ELSE 'MATCHED_ACCOUNT_KEY' END AS resolution
FROM qbo_records AS q
LEFT JOIN matched ON matched.normalized_account=lower(trim(q.account));

CREATE VIEW IF NOT EXISTS v_identity_qbo_intake_current AS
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

CREATE VIEW IF NOT EXISTS v_identity_sagi_workspaces_current AS
WITH matched AS (
 SELECT lower(trim(account_key)) AS normalized_account,
        COUNT(*) AS matches, MIN(client_id) AS candidate_id
 FROM client_registry GROUP BY lower(trim(account_key))
)
SELECT s.workspace_label, s.account AS source_account,
       s.mapping_status, s.source,
       CASE WHEN s.mapping_status='matched' AND matched.matches=1
            THEN matched.candidate_id END AS client_id,
       CASE WHEN s.mapping_status<>'matched' THEN 'SOURCE_NOT_MATCHED'
            WHEN length(trim(coalesce(s.account,'')))=0 THEN 'MISSING_ACCOUNT'
            WHEN matched.matches IS NULL THEN 'UNMAPPED_ACCOUNT'
            WHEN matched.matches>1 THEN 'AMBIGUOUS_ACCOUNT'
            ELSE 'MATCHED_ACCOUNT_KEY' END AS resolution
FROM sagi_workspace_mapping AS s
LEFT JOIN matched ON matched.normalized_account=lower(trim(s.account));
