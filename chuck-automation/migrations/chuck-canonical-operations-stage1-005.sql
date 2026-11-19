-- CHUCK Canonical Operations Cutover / Stage 1 (CAN-102..CAN-108)
-- Expand and backfill canonical numeric-ID organization shadow model only.
-- Legacy organizational source tables remain authoritative until Stage 2.
-- No SAGI changes; no Workers/auth/permissions/championship flags changed.
-- Effective start dates are UNKNOWN for imported history: NULL intentionally.
-- Migration to be executed ONCE after backup. Do not replay ALTER TABLE.
ALTER TABLE user_registry ADD COLUMN display_name TEXT;
ALTER TABLE user_registry ADD COLUMN employee_email TEXT;
ALTER TABLE user_registry ADD COLUMN operational_team TEXT
  CHECK(operational_team IS NULL OR operational_team IN ('SDR','COE','APM'));
ALTER TABLE user_registry ADD COLUMN operational_active INTEGER
  CHECK(operational_active IS NULL OR operational_active IN (0,1));
ALTER TABLE user_registry ADD COLUMN profile_source TEXT;
ALTER TABLE user_registry ADD COLUMN profile_observed_at_utc TEXT;

ALTER TABLE client_registry ADD COLUMN display_name TEXT;
ALTER TABLE client_registry ADD COLUMN operational_active INTEGER
  CHECK(operational_active IS NULL OR operational_active IN (0,1));
ALTER TABLE client_registry ADD COLUMN profile_source TEXT;
ALTER TABLE client_registry ADD COLUMN profile_observed_at_utc TEXT;

-- Profile values are observations from verified source rows, not newly
-- established historical employment or customer-legal-entity identities.
UPDATE user_registry SET
  display_name=(SELECT p.name FROM org_people p WHERE p.member_id=user_registry.slack_member_id),
  employee_email=(SELECT p.email FROM org_people p WHERE p.member_id=user_registry.slack_member_id),
  operational_team=(SELECT p.team FROM org_people p WHERE p.member_id=user_registry.slack_member_id),
  operational_active=(SELECT p.active FROM org_people p WHERE p.member_id=user_registry.slack_member_id),
  profile_source='org_people_snapshot',
  profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS (SELECT 1 FROM org_people p WHERE p.member_id=user_registry.slack_member_id);

UPDATE user_registry SET
  display_name=(SELECT i.display_name FROM lynx_otp_identities i
    WHERE i.slack_member_id=user_registry.slack_member_id
      AND length(trim(coalesce(i.verified_by,'')))>0
      AND length(trim(coalesce(i.verified_at_utc,'')))>0
    ORDER BY i.verified_at_utc DESC LIMIT 1),
  profile_source='verified_lynx_identity_only',
  profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE profile_source IS NULL AND EXISTS (
  SELECT 1 FROM lynx_otp_identities i
  WHERE i.slack_member_id=user_registry.slack_member_id
    AND length(trim(coalesce(i.verified_by,'')))>0
    AND length(trim(coalesce(i.verified_at_utc,'')))>0);

UPDATE client_registry SET
  display_name=account_key,
  operational_active=(SELECT a.active FROM account_team_mapping a
    WHERE a.account=client_registry.account_key),
  profile_source='account_team_mapping_snapshot',
  profile_observed_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now')
WHERE EXISTS (SELECT 1 FROM account_team_mapping a
               WHERE a.account=client_registry.account_key);

-- These three tables are the canonical target for Stage 2, NOT active
-- permission inputs in Stage 1. No inferred role grants to OTP-only users.
CREATE TABLE IF NOT EXISTS user_role_assignments (
  role_assignment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  operational_team TEXT NOT NULL CHECK(operational_team IN ('SDR','COE','APM')),
  role_code TEXT NOT NULL CHECK(
    (operational_team='SDR' AND role_code IN ('SDR','ATL','TL'))
    OR (operational_team='COE' AND role_code IN ('COE','COE_ATL','COE_TL'))
    OR (operational_team='APM' AND role_code IN ('APM','PM'))),
  effective_from_utc TEXT, -- NULL: historical assignment start NOT verified
  effective_to_utc TEXT,
  observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  evidence_status TEXT NOT NULL DEFAULT 'CURRENT_SOURCE_ONLY'
    CHECK(evidence_status IN ('CURRENT_SOURCE_ONLY','VERIFIED_EFFECTIVE_DATE')),
  source_table TEXT NOT NULL DEFAULT 'org_people',
  source_key TEXT NOT NULL,
  CHECK(effective_to_utc IS NULL OR
    effective_from_utc IS NOT NULL AND effective_to_utc>effective_from_utc)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_role_active
  ON user_role_assignments(user_id,operational_team,role_code)
  WHERE effective_to_utc IS NULL;
CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_role_assignments(user_id);

CREATE TABLE IF NOT EXISTS user_reporting_lines (
  reporting_line_id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  manager_user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  relation_scope TEXT NOT NULL
    CHECK(relation_scope IN ('ORG_MANAGER','SDR_ATL','ATL_TL')),
  effective_from_utc TEXT,
  effective_to_utc TEXT,
  observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  evidence_status TEXT NOT NULL DEFAULT 'CURRENT_SOURCE_ONLY'
    CHECK(evidence_status IN ('CURRENT_SOURCE_ONLY','CONFLICT_REVIEW','VERIFIED_EFFECTIVE_DATE')),
  source_table TEXT NOT NULL,
  source_key TEXT NOT NULL,
  CHECK(user_id<>manager_user_id),
  CHECK(effective_to_utc IS NULL OR
    effective_from_utc IS NOT NULL AND effective_to_utc>effective_from_utc)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_user_reporting_scope_active
 ON user_reporting_lines(user_id,relation_scope)
 WHERE effective_to_utc IS NULL;
CREATE INDEX IF NOT EXISTS idx_reporting_manager ON user_reporting_lines(manager_user_id);

CREATE TABLE IF NOT EXISTS client_team_assignments (
  client_assignment_id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER NOT NULL REFERENCES client_registry(client_id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  responsibility TEXT NOT NULL CHECK(responsibility IN ('COE','SDR','ATL','APM','PM')),
  effective_from_utc TEXT,
  effective_to_utc TEXT,
  observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  evidence_status TEXT NOT NULL DEFAULT 'CURRENT_SOURCE_ONLY'
    CHECK(evidence_status IN ('CURRENT_SOURCE_ONLY','VERIFIED_EFFECTIVE_DATE')),
  source_table TEXT NOT NULL DEFAULT 'account_team_mapping',
  source_key TEXT NOT NULL,
  CHECK(effective_to_utc IS NULL OR
    effective_from_utc IS NOT NULL AND effective_to_utc>effective_from_utc)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_client_responsibility_active
 ON client_team_assignments(client_id,responsibility)
 WHERE effective_to_utc IS NULL;
CREATE INDEX IF NOT EXISTS idx_client_assignments_user ON client_team_assignments(user_id);

CREATE TABLE IF NOT EXISTS canonical_migration_exceptions (
  exception_id INTEGER PRIMARY KEY AUTOINCREMENT,
  exception_type TEXT NOT NULL,
  source_table TEXT NOT NULL,
  source_key TEXT NOT NULL,
  source_field TEXT NOT NULL,
  source_reference TEXT NOT NULL DEFAULT '',
  detail_code TEXT NOT NULL,
  first_observed_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  review_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(review_status IN ('PENDING','EVIDENCE_REVIEW','RESOLVED','REJECTED')),
  reviewed_by_user_id INTEGER REFERENCES user_registry(user_id),
  reviewed_at_utc TEXT,
  evidence_reference TEXT,
  UNIQUE(exception_type,source_table,source_key,source_field,source_reference)
);

-- One observed role per operational employee. OTP-only management viewers
-- do not automatically acquire an employee role.
INSERT INTO user_role_assignments
  (user_id,operational_team,role_code,source_table,source_key)
SELECT u.user_id,p.team,p.role,'org_people',p.member_id
FROM org_people p JOIN user_registry u ON u.slack_member_id=p.member_id;

-- Direct org chart relation; valid verified ID can be an OTP identity even
-- where manager has no operational profile. Record that separately.
INSERT INTO user_reporting_lines
  (user_id,manager_user_id,relation_scope,source_table,source_key)
SELECT u.user_id,m.user_id,'ORG_MANAGER','org_people',p.member_id
FROM org_people p
JOIN user_registry u ON u.slack_member_id=p.member_id
JOIN user_registry m ON m.slack_member_id=p.manager_member_id
WHERE length(trim(coalesce(p.manager_member_id,'')))>0
  AND u.user_id<>m.user_id;

-- SDR reporting relation is independently recorded, not presumed to agree
-- with the org chart. Conflicts are flagged for review, never overwritten.
INSERT INTO user_reporting_lines
  (user_id,manager_user_id,relation_scope,evidence_status,source_table,source_key)
SELECT u.user_id,a.user_id,'SDR_ATL',
  CASE WHEN length(trim(coalesce(p.manager_member_id,'')))>0
             AND p.manager_member_id<>s.atl_member_id
       THEN 'CONFLICT_REVIEW' ELSE 'CURRENT_SOURCE_ONLY' END,
  'sdr_reporting_mapping',s.sdr_member_id
FROM sdr_reporting_mapping s
JOIN user_registry u ON u.slack_member_id=s.sdr_member_id
JOIN user_registry a ON a.slack_member_id=s.atl_member_id
LEFT JOIN org_people p ON p.member_id=s.sdr_member_id
WHERE length(trim(coalesce(s.atl_member_id,'')))>0
  AND u.user_id<>a.user_id;

-- Only one ATL -> TL relationship per ATL; distinguish disagreement.
INSERT INTO user_reporting_lines
  (user_id,manager_user_id,relation_scope,evidence_status,source_table,source_key)
SELECT a.user_id,t.user_id,'ATL_TL',
  CASE WHEN length(trim(coalesce(p.manager_member_id,'')))>0
             AND p.manager_member_id<>s.tl_member_id
       THEN 'CONFLICT_REVIEW' ELSE 'CURRENT_SOURCE_ONLY' END,
  'sdr_reporting_mapping',MIN(s.sdr_member_id)
FROM sdr_reporting_mapping s
JOIN user_registry a ON a.slack_member_id=s.atl_member_id
JOIN user_registry t ON t.slack_member_id=s.tl_member_id
LEFT JOIN org_people p ON p.member_id=s.atl_member_id
WHERE length(trim(coalesce(s.tl_member_id,'')))>0 AND a.user_id<>t.user_id
GROUP BY a.user_id,t.user_id,s.tl_member_id,p.manager_member_id;

-- Five pre-existing client slots: only verified numeric references migrate.
-- An unresolved source value stays in the exception ledger below.
INSERT INTO client_team_assignments
  (client_id,user_id,responsibility,source_table,source_key)
SELECT c.client_id,u.user_id,assignments.role,'account_team_mapping',assignments.account
FROM (
 SELECT account,coe_member_id AS member_id,'COE' AS role FROM account_team_mapping
 UNION ALL SELECT account,sdr_member_id,'SDR' FROM account_team_mapping
 UNION ALL SELECT account,atl_member_id,'ATL' FROM account_team_mapping
 UNION ALL SELECT account,apm_member_id,'APM' FROM account_team_mapping
 UNION ALL SELECT account,pm_member_id,'PM' FROM account_team_mapping
) assignments
JOIN client_registry c ON c.account_key=assignments.account
JOIN user_registry u ON u.slack_member_id=assignments.member_id
WHERE length(trim(coalesce(assignments.member_id,'')))>0;

INSERT INTO canonical_migration_exceptions
 (exception_type,source_table,source_key,source_field,source_reference,detail_code)
SELECT 'UNREGISTERED_CLIENT_OWNER','account_team_mapping',a.account,a.role,a.member_id,
       'NO_VERIFIED_USER_ID'
FROM (
 SELECT account,coe_member_id AS member_id,'COE' AS role FROM account_team_mapping
 UNION ALL SELECT account,sdr_member_id,'SDR' FROM account_team_mapping
 UNION ALL SELECT account,atl_member_id,'ATL' FROM account_team_mapping
 UNION ALL SELECT account,apm_member_id,'APM' FROM account_team_mapping
 UNION ALL SELECT account,pm_member_id,'PM' FROM account_team_mapping
) a LEFT JOIN user_registry u ON u.slack_member_id=a.member_id
WHERE length(trim(coalesce(a.member_id,'')))>0 AND u.user_id IS NULL;

INSERT INTO canonical_migration_exceptions
 (exception_type,source_table,source_key,source_field,source_reference,detail_code)
SELECT 'SDR_ORG_MANAGER_DRIFT','sdr_reporting_mapping',s.sdr_member_id,
 'atl_member_id',coalesce(s.atl_member_id,''),'SDR_ATL_DIFFERS_FROM_ORG_MANAGER'
FROM sdr_reporting_mapping s
JOIN org_people p ON p.member_id=s.sdr_member_id
WHERE length(trim(coalesce(p.manager_member_id,'')))>0
  AND coalesce(p.manager_member_id,'')<>coalesce(s.atl_member_id,'');

-- Historical SDR mapping rows representing an ATL themselves must not be
-- imported as employee self-management. Preserve them as reviewable evidence.
INSERT INTO canonical_migration_exceptions
 (exception_type,source_table,source_key,source_field,source_reference,detail_code)
SELECT 'SDR_SELF_ATL_REFERENCE','sdr_reporting_mapping',s.sdr_member_id,
 'atl_member_id',s.atl_member_id,'SELF_REFERENCE_NOT_A_REPORTING_EDGE'
FROM sdr_reporting_mapping s
WHERE s.sdr_member_id=s.atl_member_id;

INSERT INTO canonical_migration_exceptions
 (exception_type,source_table,source_key,source_field,source_reference,detail_code)
SELECT 'MANAGER_WITHOUT_ORG_PROFILE','org_people',p.member_id,
 'manager_member_id',p.manager_member_id,'VERIFIED_ID_ONLY_NOT_OPERATIONAL_PROFILE'
FROM org_people p JOIN user_registry u ON u.slack_member_id=p.manager_member_id
LEFT JOIN org_people manager ON manager.member_id=p.manager_member_id
WHERE length(trim(coalesce(p.manager_member_id,'')))>0 AND manager.member_id IS NULL;

-- Comparison views provide proof; they do NOT authorize users/clients in Stage 1.
CREATE VIEW IF NOT EXISTS v_canonical_stage1_coverage AS
SELECT 'user_registry' item, COUNT(*) total,
       SUM(CASE WHEN display_name IS NOT NULL THEN 1 ELSE 0 END) matched
 FROM user_registry
UNION ALL
SELECT 'client_registry',COUNT(*),
       SUM(CASE WHEN display_name IS NOT NULL THEN 1 ELSE 0 END)
 FROM client_registry
UNION ALL
SELECT 'org_people',COUNT(*),
       (SELECT COUNT(*) FROM user_role_assignments WHERE effective_to_utc IS NULL
         AND source_table='org_people') FROM org_people
UNION ALL
SELECT 'account_team_mapping',COUNT(*),
       (SELECT COUNT(DISTINCT client_id) FROM client_registry WHERE profile_source='account_team_mapping_snapshot')
 FROM account_team_mapping
UNION ALL
SELECT 'sdr_reporting_mapping',COUNT(*),
       (SELECT COUNT(*) FROM user_reporting_lines
         WHERE relation_scope='SDR_ATL' AND effective_to_utc IS NULL)
 FROM sdr_reporting_mapping;

CREATE VIEW IF NOT EXISTS v_canonical_stage1_exceptions AS
SELECT exception_type,detail_code,review_status,COUNT(*) AS records
FROM canonical_migration_exceptions
GROUP BY exception_type,detail_code,review_status;

-- SAGI-specific workspace/key references stay in account_team_mapping for now:
-- no SAGI schema, permissions, source relationships or call logs are changed.
