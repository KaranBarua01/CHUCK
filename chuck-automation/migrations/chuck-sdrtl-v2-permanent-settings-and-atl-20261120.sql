-- SDRTL v2 permanent management inputs and read-only ATL reporting.
-- Exclusive prerequisite: SDRTL-SDR-Settings and SDRTL-Client-Management
-- both contain ZERO rows. Verify immediately before applying.
-- User-requested removal: all call/QBO targets, period_month,
-- account strategy, next actions, and typed audit reason fields.
-- Original authoritative people, client identities, QBOs and audit tables
-- remain untouched. All names use the required quoted SDRTL- prefix.
-- Fail closed before any DROP if the legacy management tables gained rows.
-- The temporary guard is removed in the same one-time schema operation.
CREATE TABLE IF NOT EXISTS "SDRTL-V2-Preflight-Guard"(
  allowed INTEGER NOT NULL CHECK(allowed=1)
);
INSERT INTO "SDRTL-V2-Preflight-Guard"(allowed)
SELECT CASE WHEN
 (SELECT COUNT(*) FROM "SDRTL-SDR-Settings")=0 AND
 (SELECT COUNT(*) FROM "SDRTL-Client-Management")=0
 THEN 1 ELSE 0 END;
DROP TABLE "SDRTL-V2-Preflight-Guard";

DROP VIEW IF EXISTS "SDRTL-ATL-Summary";
DROP VIEW IF EXISTS "SDRTL-Client-Overview";
DROP VIEW IF EXISTS "SDRTL-Team-Management";
DROP TABLE "SDRTL-Client-Management";
DROP TABLE "SDRTL-SDR-Settings";

CREATE TABLE "SDRTL-SDR-Settings" (
  user_id INTEGER NOT NULL PRIMARY KEY REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  -- NULL means the SDR's default of 2; ATL rows never store personal capacity.
  account_capacity INTEGER CHECK(account_capacity BETWEEN 0 AND 100),
  risk_level TEXT CHECK(risk_level IN ('HIGH','MEDIUM','LOW')),
  manager_notes TEXT CHECK(manager_notes IS NULL OR length(manager_notes) <= 2000),
  review_due_date TEXT CHECK(review_due_date IS NULL OR
    (review_due_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
    AND date(review_due_date)=review_due_date)),
  updated_by_user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1)
);
CREATE TRIGGER "SDRTL-SDR-Settings-version-guard"
BEFORE UPDATE ON "SDRTL-SDR-Settings"
WHEN NEW.user_id<>OLD.user_id OR NEW.version<>OLD.version+1
BEGIN
 SELECT RAISE(ABORT,'SDRTL SDR management requires immutable identity and next version');
END;
CREATE TRIGGER "SDRTL-SDR-Settings-no-delete"
BEFORE DELETE ON "SDRTL-SDR-Settings"
BEGIN
 SELECT RAISE(ABORT,'SDRTL SDR management history cannot be hard deleted');
END;

CREATE TABLE "SDRTL-Client-Management" (
  client_id INTEGER NOT NULL PRIMARY KEY REFERENCES client_registry(client_id) ON DELETE RESTRICT,
  priority TEXT CHECK(priority IN ('CRITICAL','HIGH','NORMAL','LOW')),
  risk_level TEXT CHECK(risk_level IN ('HIGH','MEDIUM','LOW')),
  outreach_mode TEXT NOT NULL DEFAULT 'UNSPECIFIED'
    CHECK(outreach_mode IN ('EMAIL_ONLY','CALLS_AND_EMAIL','UNSPECIFIED')),
  review_due_date TEXT CHECK(review_due_date IS NULL OR
    (review_due_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
    AND date(review_due_date)=review_due_date)),
  updated_by_user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1)
);
CREATE INDEX "SDRTL-Client-Management-priority-idx"
 ON "SDRTL-Client-Management"(priority);
CREATE TRIGGER "SDRTL-Client-Management-version-guard"
BEFORE UPDATE ON "SDRTL-Client-Management"
WHEN NEW.client_id<>OLD.client_id OR NEW.version<>OLD.version+1
BEGIN
 SELECT RAISE(ABORT,'SDRTL client management requires immutable identity and next version');
END;
CREATE TRIGGER "SDRTL-Client-Management-no-delete"
BEFORE DELETE ON "SDRTL-Client-Management"
BEGIN
 SELECT RAISE(ABORT,'SDRTL client management history cannot be hard deleted');
END;

-- Per-user view preferences are UI-only; cannot confer any data privilege.
CREATE TABLE "SDRTL-View-Preferences" (
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  view_key TEXT NOT NULL CHECK(view_key IN ('employees','clients','atl','qbo')),
  columns_json TEXT NOT NULL CHECK(json_valid(columns_json) AND json_type(columns_json)='array' AND length(columns_json)<=4096),
  sort_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(sort_json) AND json_type(sort_json)='object' AND length(sort_json)<=1000),
  group_by TEXT CHECK(group_by IN ('ATL','SDR','CLIENT','NONE')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  PRIMARY KEY(user_id,view_key)
);
CREATE TRIGGER "SDRTL-View-Preferences-version-guard"
BEFORE UPDATE ON "SDRTL-View-Preferences"
WHEN NEW.user_id<>OLD.user_id OR NEW.view_key<>OLD.view_key
 OR NEW.version<>OLD.version+1
BEGIN
 SELECT RAISE(ABORT,'SDRTL column preferences require next version and immutable identity');
END;

-- Employee source stays numeric user_registry and user_reporting_lines.
-- ATL capacity is always the sum of active direct-report SDR capacities.
CREATE VIEW "SDRTL-Team-Management" AS
SELECT u.user_id,u.slack_member_id,u.display_name AS employee_name,
       u.employee_email,u.joining_date,u.joining_date_source,
       u.primary_role_code AS role_code,u.operational_active AS active,
       mgr.user_id AS manager_user_id,mgr.display_name AS manager_name,
       CASE WHEN u.primary_role_code='SDR' THEN mgr.user_id
            WHEN u.primary_role_code='ATL' THEN u.user_id END AS atl_user_id,
       CASE WHEN u.primary_role_code='SDR' THEN mgr.display_name
            WHEN u.primary_role_code='ATL' THEN u.display_name END AS atl_name,
       CASE WHEN u.primary_role_code='TL' THEN u.user_id
            WHEN u.primary_role_code='ATL' THEN mgr.user_id
            ELSE tl.user_id END AS tl_user_id,
       CASE WHEN u.primary_role_code='TL' THEN u.display_name
            WHEN u.primary_role_code='ATL' THEN mgr.display_name
            ELSE tl.display_name END AS tl_name,
       CASE WHEN u.primary_role_code='SDR' THEN COALESCE(s.account_capacity,2)
            WHEN u.primary_role_code='ATL' THEN
              (SELECT COALESCE(SUM(COALESCE(z.account_capacity,2)),0)
               FROM user_registry d
               JOIN user_reporting_lines r ON r.user_id=d.user_id AND
                r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
               LEFT JOIN "SDRTL-SDR-Settings" z ON z.user_id=d.user_id
               WHERE d.operational_active=1 AND d.operational_team='SDR'
                AND d.primary_role_code='SDR' AND r.manager_user_id=u.user_id)
            END AS account_capacity,
       CASE WHEN u.primary_role_code='SDR' THEN 'SDR_DEFAULT_OR_OVERRIDE'
            WHEN u.primary_role_code='ATL' THEN 'REPORTING_SDR_SUM'
            ELSE 'NOT_APPLICABLE' END AS capacity_rule,
       CASE WHEN u.primary_role_code='ATL' THEN
         (SELECT COUNT(*) FROM user_registry d
          JOIN user_reporting_lines r ON r.user_id=d.user_id
           AND r.relation_scope='ORG_MANAGER' AND r.effective_to_utc IS NULL
          WHERE d.operational_active=1 AND d.operational_team='SDR'
           AND d.primary_role_code='SDR' AND r.manager_user_id=u.user_id)
         END AS reporting_sdr_count,
       -- Do not misrepresent missing SDR-client attribution as zero.
       NULL AS assigned_account_count,
       NULL AS available_capacity,
       NULL AS capacity_status,
       s.risk_level,s.manager_notes,s.review_due_date,
       s.updated_by_user_id AS plan_updated_by_user_id,
       s.updated_at_utc AS plan_updated_at_utc,
       s.version AS plan_version
FROM user_registry u
LEFT JOIN user_reporting_lines rel ON rel.user_id=u.user_id
 AND rel.relation_scope='ORG_MANAGER' AND rel.effective_to_utc IS NULL
LEFT JOIN user_registry mgr ON mgr.user_id=rel.manager_user_id
LEFT JOIN user_reporting_lines mgrrel ON mgrrel.user_id=mgr.user_id
 AND mgrrel.relation_scope='ORG_MANAGER' AND mgrrel.effective_to_utc IS NULL
LEFT JOIN user_registry tl ON tl.user_id=mgrrel.manager_user_id
LEFT JOIN "SDRTL-SDR-Settings" s ON s.user_id=u.user_id
WHERE u.operational_team='SDR' AND u.primary_role_code IN ('SDR','ATL','TL');

-- Verified canonical ownership only. NULL is unresolved/unset, not proof
-- that a client was historically assigned to no employee.
CREATE VIEW "SDRTL-Client-Overview" AS
SELECT c.client_id,c.account_key,c.display_name AS client_name,
       c.operational_active AS active,
       osdr.user_id AS canonical_sdr_user_id,
       osdr.display_name AS canonical_sdr_name,
       osdr.slack_member_id AS canonical_sdr_member_id,
       oatl.user_id AS canonical_atl_user_id,
       oatl.display_name AS canonical_atl_name,
       oatl.slack_member_id AS canonical_atl_member_id,
       p.priority,p.risk_level,
       COALESCE(p.outreach_mode,'UNSPECIFIED') AS outreach_mode,
       p.review_due_date,
       p.updated_by_user_id AS plan_updated_by_user_id,
       p.updated_at_utc AS plan_updated_at_utc,
       p.version AS plan_version,
       c.source_updated_at,c.source_updated_by_member_id
FROM client_registry c
LEFT JOIN client_team_assignments asdr ON asdr.client_id=c.client_id
 AND asdr.responsibility='SDR' AND asdr.effective_to_utc IS NULL
LEFT JOIN user_registry osdr ON osdr.user_id=asdr.user_id
LEFT JOIN client_team_assignments aatl ON aatl.client_id=c.client_id
 AND aatl.responsibility='ATL' AND aatl.effective_to_utc IS NULL
LEFT JOIN user_registry oatl ON oatl.user_id=aatl.user_id
LEFT JOIN "SDRTL-Client-Management" p ON p.client_id=c.client_id;

-- A stable ATL directory and accountable client classification roll-up.
-- QBO time-series metrics belong in month-filtered API queries, not here.
CREATE VIEW "SDRTL-ATL-Summary" AS
SELECT a.user_id AS atl_user_id,a.employee_name AS atl_name,
       a.active,a.manager_name AS tl_name,
       a.reporting_sdr_count,a.account_capacity AS combined_capacity,
       COALESCE(cl.client_count,0) AS mapped_client_count,
       COALESCE(cl.email_only_count,0) AS email_only_count,
       COALESCE(cl.priority_count,0) AS high_priority_count,
       COALESCE(cl.high_risk_count,0) AS high_risk_count,
       COALESCE(cl.verified_sdr_mappings,0) AS verified_sdr_mappings
FROM "SDRTL-Team-Management" a
LEFT JOIN (
 SELECT canonical_atl_user_id,COUNT(*) AS client_count,
        SUM(CASE WHEN outreach_mode='EMAIL_ONLY' THEN 1 ELSE 0 END) AS email_only_count,
        SUM(CASE WHEN priority IN ('HIGH','CRITICAL') THEN 1 ELSE 0 END) AS priority_count,
        SUM(CASE WHEN risk_level='HIGH' THEN 1 ELSE 0 END) AS high_risk_count,
        SUM(CASE WHEN canonical_sdr_user_id IS NOT NULL THEN 1 ELSE 0 END) AS verified_sdr_mappings
 FROM "SDRTL-Client-Overview" WHERE active=1
 GROUP BY canonical_atl_user_id
) cl ON cl.canonical_atl_user_id=a.user_id
WHERE a.role_code='ATL';
