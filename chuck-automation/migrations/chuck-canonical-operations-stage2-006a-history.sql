-- CAN Stage 2A: correct Stage 1 history constraints before enabling updates.
-- NULL effective_from_utc means the original start is UNKNOWN. It must stay NULL
-- when a current-source observation is superseded. Closed-at is factual.
-- Existing rows and IDs are preserved; source mapping tables are unchanged.
-- This dependent coverage view must be dropped and recreated inside the same
-- migration; otherwise SQLite refuses DROP TABLE during the constrained rebuild.
DROP VIEW IF EXISTS v_canonical_stage1_coverage;

CREATE TABLE user_role_assignments_v2 (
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
  CHECK(effective_to_utc IS NULL OR effective_from_utc IS NULL OR effective_to_utc>effective_from_utc)
);
INSERT INTO user_role_assignments_v2 SELECT * FROM user_role_assignments;
DROP TABLE user_role_assignments;
ALTER TABLE user_role_assignments_v2 RENAME TO user_role_assignments;

CREATE TABLE user_reporting_lines_v2 (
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
  CHECK(effective_to_utc IS NULL OR effective_from_utc IS NULL OR effective_to_utc>effective_from_utc)
);
INSERT INTO user_reporting_lines_v2 SELECT * FROM user_reporting_lines;
DROP TABLE user_reporting_lines;
ALTER TABLE user_reporting_lines_v2 RENAME TO user_reporting_lines;

CREATE TABLE client_team_assignments_v2 (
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
  CHECK(effective_to_utc IS NULL OR effective_from_utc IS NULL OR effective_to_utc>effective_from_utc)
);
INSERT INTO client_team_assignments_v2 SELECT * FROM client_team_assignments;
DROP TABLE client_team_assignments;
ALTER TABLE client_team_assignments_v2 RENAME TO client_team_assignments;

CREATE UNIQUE INDEX ux_user_role_active ON user_role_assignments(user_id,operational_team,role_code) WHERE effective_to_utc IS NULL;
CREATE INDEX idx_user_roles_user ON user_role_assignments(user_id);
CREATE UNIQUE INDEX ux_user_reporting_scope_active ON user_reporting_lines(user_id,relation_scope) WHERE effective_to_utc IS NULL;
CREATE INDEX idx_reporting_manager ON user_reporting_lines(manager_user_id);
CREATE UNIQUE INDEX ux_client_responsibility_active ON client_team_assignments(client_id,responsibility) WHERE effective_to_utc IS NULL;
CREATE INDEX idx_client_assignments_user ON client_team_assignments(user_id);
-- Source timestamps are copied explicitly so canonical Admin optimistic concurrency
-- can preserve exact expectedUpdatedAt, not a generated sync timestamp.
-- Primary operational role is explicit; multiple concurrent role grants can
-- coexist without arbitrarily choosing a primary role for old UI contracts.
ALTER TABLE user_registry ADD COLUMN primary_role_code TEXT;
UPDATE user_registry
 SET primary_role_code=(SELECT role FROM org_people p WHERE p.member_id=user_registry.slack_member_id)
 WHERE EXISTS (SELECT 1 FROM org_people p WHERE p.member_id=user_registry.slack_member_id);
ALTER TABLE user_registry ADD COLUMN source_updated_at TEXT;
ALTER TABLE user_registry ADD COLUMN source_updated_by_member_id TEXT;
ALTER TABLE client_registry ADD COLUMN source_updated_at TEXT;
ALTER TABLE client_registry ADD COLUMN source_updated_by_member_id TEXT;
UPDATE user_registry
  SET source_updated_at=(SELECT updated_at FROM org_people p WHERE p.member_id=user_registry.slack_member_id),
      source_updated_by_member_id=(SELECT updated_by_member_id FROM org_people p WHERE p.member_id=user_registry.slack_member_id)
 WHERE EXISTS(SELECT 1 FROM org_people p WHERE p.member_id=user_registry.slack_member_id);
UPDATE client_registry
  SET source_updated_at=(SELECT updated_at FROM account_team_mapping a WHERE a.account=client_registry.account_key),
      source_updated_by_member_id=(SELECT updated_by_member_id FROM account_team_mapping a WHERE a.account=client_registry.account_key)
 WHERE EXISTS(SELECT 1 FROM account_team_mapping a WHERE a.account=client_registry.account_key);

-- Preserve the published Stage 1 coverage inspection contract.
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
