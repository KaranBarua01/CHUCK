-- SDRTL onboarding foundation, 2026-11-20.
-- Add ISO joining date to the canonical employee identity. The date is NULL
-- unless supported by evidence; never use registry created_at as join date.
-- Workbook has 9 dated people of 31; 4 cross-check against the active
-- user_registry identity AND the workbook's named ATL manager.
ALTER TABLE user_registry ADD COLUMN joining_date TEXT
  CHECK (joining_date IS NULL OR
   (joining_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
    AND date(joining_date)=joining_date));
ALTER TABLE user_registry ADD COLUMN joining_date_source TEXT
  CHECK (joining_date_source IS NULL OR length(joining_date_source) BETWEEN 4 AND 160);

-- Cross-correlated from TEAM MANAGEMENT.xlsx / SDR Inputs + SDR Master
-- with numeric identity names and active ATL assignment, not just names.
-- Source worksheet still lacks 22 dates. Do not guess those values.
UPDATE user_registry
 SET joining_date='2026-07-15',
     joining_date_source='TEAM_MANAGEMENT_20261120_ATL_CROSSCHECK'
 WHERE user_id=1041 AND display_name='Yuvaraj BV'
   AND operational_team='SDR' AND primary_role_code='SDR'
   AND joining_date IS NULL
   AND EXISTS(
     SELECT 1 FROM user_reporting_lines rel
     JOIN user_registry a ON a.user_id=rel.manager_user_id
     WHERE rel.user_id=user_registry.user_id
       AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
       AND a.display_name='Bedavyas Goswami');
UPDATE user_registry
 SET joining_date='2026-09-02',
     joining_date_source='TEAM_MANAGEMENT_20261120_ATL_CROSSCHECK'
 WHERE user_id=1047 AND display_name='Sohom Golder'
   AND operational_team='SDR' AND primary_role_code='SDR'
   AND joining_date IS NULL
   AND EXISTS(
     SELECT 1 FROM user_reporting_lines rel
     JOIN user_registry a ON a.user_id=rel.manager_user_id
     WHERE rel.user_id=user_registry.user_id
       AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
       AND a.display_name='Karan P');
UPDATE user_registry
 SET joining_date='2026-08-19',
     joining_date_source='TEAM_MANAGEMENT_20261120_ATL_CROSSCHECK'
 WHERE user_id=1045 AND display_name='Pushkaraj'
   AND operational_team='SDR' AND primary_role_code='SDR'
   AND joining_date IS NULL
   AND EXISTS(
     SELECT 1 FROM user_reporting_lines rel
     JOIN user_registry a ON a.user_id=rel.manager_user_id
     WHERE rel.user_id=user_registry.user_id
       AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
       AND a.display_name='Bedavyas Goswami');
UPDATE user_registry
 SET joining_date='2026-07-22',
     joining_date_source='TEAM_MANAGEMENT_20261120_ATL_CROSSCHECK'
 WHERE user_id=1043 AND display_name='Muksidul I'
   AND operational_team='SDR' AND primary_role_code='SDR'
   AND joining_date IS NULL
   AND EXISTS(
     SELECT 1 FROM user_reporting_lines rel
     JOIN user_registry a ON a.user_id=rel.manager_user_id
     WHERE rel.user_id=user_registry.user_id
       AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
       AND a.display_name='Karan H');

-- A view-only projection; no manufactured SDR account assignments.
-- Every active SDR has default capacity 2 unless an explicit management
-- setting overrides it. ATL capacity is ALWAYS the sum of direct-report
-- active SDR capacities. ATLs have no personal capacity setting.
DROP VIEW IF EXISTS "SDRTL-Team-Management";
CREATE VIEW "SDRTL-Team-Management" AS
SELECT u.user_id,u.slack_member_id,u.display_name AS employee_name,
       u.employee_email,u.joining_date,u.joining_date_source,
       u.primary_role_code AS role_code,u.operational_active AS active,
       mgr.user_id AS manager_user_id,mgr.display_name AS manager_name,
       CASE WHEN u.primary_role_code='SDR' THEN mgr.user_id
            WHEN u.primary_role_code='ATL' THEN u.user_id
            ELSE NULL END AS atl_user_id,
       CASE WHEN u.primary_role_code='SDR' THEN mgr.display_name
            WHEN u.primary_role_code='ATL' THEN u.display_name
            ELSE NULL END AS atl_name,
       CASE WHEN u.primary_role_code='TL' THEN u.user_id
            WHEN u.primary_role_code='ATL' THEN mgr.user_id
            ELSE tl.user_id END AS tl_user_id,
       CASE WHEN u.primary_role_code='TL' THEN u.display_name
            WHEN u.primary_role_code='ATL' THEN mgr.display_name
            ELSE tl.display_name END AS tl_name,
       s.period_month AS latest_plan_period_month,
       CASE
         WHEN u.primary_role_code='SDR' THEN COALESCE(s.account_capacity,2)
         WHEN u.primary_role_code='ATL' THEN
           (SELECT COALESCE(SUM(COALESCE(z.account_capacity,2)),0)
            FROM user_registry d
            JOIN user_reporting_lines r ON r.user_id=d.user_id
              AND r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
            LEFT JOIN "SDRTL-SDR-Settings" z ON z.user_id=d.user_id
              AND z.period_month=(SELECT MAX(mx.period_month)
                FROM "SDRTL-SDR-Settings" mx WHERE mx.user_id=d.user_id)
            WHERE d.operational_active=1 AND d.operational_team='SDR'
              AND d.primary_role_code='SDR' AND r.manager_user_id=u.user_id)
         ELSE NULL END AS account_capacity,
       CASE WHEN u.primary_role_code='SDR' THEN 'PERSONAL_DEFAULT_OR_OVERRIDE'
            WHEN u.primary_role_code='ATL' THEN 'SUM_OF_REPORTING_SDRS'
            ELSE 'NOT_APPLICABLE' END AS capacity_rule,
       CASE WHEN u.primary_role_code='ATL' THEN
         (SELECT COUNT(*) FROM user_registry d
          JOIN user_reporting_lines r ON r.user_id=d.user_id
             AND r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
          WHERE d.operational_active=1 AND d.operational_team='SDR'
            AND d.primary_role_code='SDR' AND r.manager_user_id=u.user_id)
         ELSE NULL END AS reporting_sdr_count,
       -- Canonical SDR client assignment coverage is incomplete: unknown is
       -- correctly NULL, never an invented zero or an assumed workbook link.
       NULL AS assigned_account_count,
       s.monthly_qbo_target,s.monthly_call_target,
       s.attention_level,s.attention_reason,s.review_due_date,
       s.updated_by_user_id AS plan_updated_by_user_id,
       s.updated_at_utc AS plan_updated_at_utc,
       s.version AS plan_version
 FROM user_registry u
 LEFT JOIN user_reporting_lines rel ON rel.user_id=u.user_id
   AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
 LEFT JOIN user_registry mgr ON mgr.user_id=rel.manager_user_id
 LEFT JOIN user_reporting_lines manager_rel ON manager_rel.user_id=mgr.user_id
   AND manager_rel.relation_scope='ORG_MANAGER' AND manager_rel.effective_to_utc IS NULL
 LEFT JOIN user_registry tl ON tl.user_id=manager_rel.manager_user_id
 LEFT JOIN "SDRTL-SDR-Settings" s ON s.user_id=u.user_id AND
   s.period_month=(SELECT MAX(mx.period_month) FROM "SDRTL-SDR-Settings" mx
                   WHERE mx.user_id=u.user_id)
 WHERE u.operational_team='SDR' AND u.primary_role_code IN ('SDR','ATL','TL');