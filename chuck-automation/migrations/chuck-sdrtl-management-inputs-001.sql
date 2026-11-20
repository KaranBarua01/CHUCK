-- CHUCK SDR Team Lead management inputs (2026-11-20).
-- ADDITIVE only: two compact input tables and two read-only projection views.
-- Exact SDRTL- identifier prefix requested. Quote ALL such names in SQL;
-- the hyphen is not valid in an unquoted SQLite identifier.
-- Do not store QBO facts, employee profiles, manager roles, account ownership,
-- permissions, or calculated reporting results here. Those have existing sources.
-- No grants, permissions, privileged writes or employee assignments are enabled.
-- The authenticated management API must write business changes and an
-- admin_event_log_v1 event atomically, including actor, reason and old/new value.

CREATE TABLE IF NOT EXISTS "SDRTL-SDR-Settings" (
  user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  period_month TEXT NOT NULL
    CHECK (length(period_month)=7 AND period_month GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]'
           AND substr(period_month,6,2) BETWEEN '01' AND '12'),
  account_capacity INTEGER CHECK (account_capacity BETWEEN 0 AND 100),
  monthly_qbo_target INTEGER CHECK (monthly_qbo_target BETWEEN 0 AND 10000),
  monthly_call_target INTEGER CHECK (monthly_call_target BETWEEN 0 AND 1000000),
  attention_level TEXT CHECK (attention_level IN ('LOW','MEDIUM','HIGH','NEEDS_REVIEW')),
  attention_reason TEXT CHECK (length(attention_reason) <= 2000),
  review_due_date TEXT CHECK (review_due_date IS NULL OR
    (review_due_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
     AND date(review_due_date) IS NOT NULL)),
  updated_by_user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY(user_id, period_month)
);
CREATE INDEX IF NOT EXISTS "SDRTL-SDR-Settings-period-idx"
  ON "SDRTL-SDR-Settings"(period_month);
CREATE TRIGGER IF NOT EXISTS "SDRTL-SDR-Settings-version-guard"
BEFORE UPDATE ON "SDRTL-SDR-Settings"
WHEN NEW.user_id <> OLD.user_id OR NEW.period_month <> OLD.period_month
  OR NEW.version <> OLD.version + 1
BEGIN
  SELECT RAISE(ABORT, 'SDRTL SDR settings require immutable identity and next version');
END;
CREATE TRIGGER IF NOT EXISTS "SDRTL-SDR-Settings-no-delete"
BEFORE DELETE ON "SDRTL-SDR-Settings"
BEGIN
  SELECT RAISE(ABORT, 'SDRTL SDR plans are retained for audit; use a versioned correction');
END;

CREATE TABLE IF NOT EXISTS "SDRTL-Client-Management" (
  client_id INTEGER NOT NULL REFERENCES client_registry(client_id) ON DELETE RESTRICT,
  period_month TEXT NOT NULL
    CHECK (length(period_month)=7 AND period_month GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]'
           AND substr(period_month,6,2) BETWEEN '01' AND '12'),
  monthly_qbo_target INTEGER CHECK (monthly_qbo_target BETWEEN 0 AND 10000),
  criticality TEXT CHECK (criticality IN ('LOW','NORMAL','HIGH','CRITICAL')),
  strategy TEXT CHECK (length(strategy) <= 4000),
  next_action TEXT CHECK (length(next_action) <= 2000),
  review_due_date TEXT CHECK (review_due_date IS NULL OR
    (review_due_date GLOB '[12][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'
     AND date(review_due_date) IS NOT NULL)),
  updated_by_user_id INTEGER NOT NULL REFERENCES user_registry(user_id) ON DELETE RESTRICT,
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  PRIMARY KEY(client_id, period_month)
);
CREATE INDEX IF NOT EXISTS "SDRTL-Client-Management-period-idx"
  ON "SDRTL-Client-Management"(period_month);
CREATE TRIGGER IF NOT EXISTS "SDRTL-Client-Management-version-guard"
BEFORE UPDATE ON "SDRTL-Client-Management"
WHEN NEW.client_id <> OLD.client_id OR NEW.period_month <> OLD.period_month
  OR NEW.version <> OLD.version + 1
BEGIN
  SELECT RAISE(ABORT, 'SDRTL client management requires immutable identity and next version');
END;
CREATE TRIGGER IF NOT EXISTS "SDRTL-Client-Management-no-delete"
BEFORE DELETE ON "SDRTL-Client-Management"
BEGIN
  SELECT RAISE(ABORT, 'SDRTL client plans are retained for audit; use a versioned correction');
END;

-- Directory read: one record per current operational SDR department employee.
-- Latest plan fields are explicitly marked with the period they refer to.
-- The UI must query monthly plan tables for a requested period, and never
-- assume a missing monthly plan or an old plan is a zero target.
CREATE VIEW IF NOT EXISTS "SDRTL-Team-Management" AS
SELECT u.user_id,
       u.slack_member_id,
       u.display_name AS employee_name,
       u.employee_email,
       u.primary_role_code AS role_code,
       u.operational_active AS active,
       mgr.user_id AS manager_user_id,
       mgr.display_name AS manager_name,
       CASE WHEN u.primary_role_code='TL' THEN u.user_id
            WHEN u.primary_role_code='ATL' THEN mgr.user_id
            ELSE tl.user_id END AS tl_user_id,
       CASE WHEN u.primary_role_code='TL' THEN u.display_name
            WHEN u.primary_role_code='ATL' THEN mgr.display_name
            ELSE tl.display_name END AS tl_name,
       s.period_month AS latest_plan_period_month,
       s.account_capacity,
       s.monthly_qbo_target,
       s.monthly_call_target,
       s.attention_level,
       s.attention_reason,
       s.review_due_date,
       s.updated_by_user_id AS plan_updated_by_user_id,
       s.updated_at_utc AS plan_updated_at_utc,
       s.version AS plan_version
  FROM user_registry u
  LEFT JOIN user_reporting_lines rel
    ON rel.user_id=u.user_id AND rel.relation_scope='ORG_MANAGER'
    AND rel.effective_to_utc IS NULL
  LEFT JOIN user_registry mgr ON mgr.user_id=rel.manager_user_id
  LEFT JOIN user_reporting_lines manager_rel
    ON manager_rel.user_id=mgr.user_id
    AND manager_rel.relation_scope='ORG_MANAGER'
    AND manager_rel.effective_to_utc IS NULL
  LEFT JOIN user_registry tl ON tl.user_id=manager_rel.manager_user_id
  LEFT JOIN "SDRTL-SDR-Settings" s
    ON s.user_id=u.user_id AND s.period_month=(
      SELECT MAX(z.period_month) FROM "SDRTL-SDR-Settings" z
      WHERE z.user_id=u.user_id
    )
 WHERE u.operational_team='SDR'
   AND u.primary_role_code IN ('SDR','ATL','TL');

-- Client read: one record per registered client account, with current verified
-- owner projections and latest management plan. NULL SDR owner is NOT proof
-- that an account is operationally unassigned: current canonical SDR
-- assignment coverage must be reconciled separately (no speculative matches).
CREATE VIEW IF NOT EXISTS "SDRTL-Client-Overview" AS
SELECT c.client_id,
       c.account_key,
       c.display_name AS client_name,
       c.operational_active AS active,
       osdr.user_id AS canonical_sdr_user_id,
       osdr.display_name AS canonical_sdr_name,
       oatl.user_id AS canonical_atl_user_id,
       oatl.display_name AS canonical_atl_name,
       p.period_month AS latest_plan_period_month,
       p.monthly_qbo_target,
       p.criticality,
       p.strategy,
       p.next_action,
       p.review_due_date,
       p.updated_by_user_id AS plan_updated_by_user_id,
       p.updated_at_utc AS plan_updated_at_utc,
       p.version AS plan_version
  FROM client_registry c
  LEFT JOIN client_team_assignments asdr
    ON asdr.client_id=c.client_id AND asdr.responsibility='SDR'
    AND asdr.effective_to_utc IS NULL
  LEFT JOIN user_registry osdr ON osdr.user_id=asdr.user_id
  LEFT JOIN client_team_assignments aatl
    ON aatl.client_id=c.client_id AND aatl.responsibility='ATL'
    AND aatl.effective_to_utc IS NULL
  LEFT JOIN user_registry oatl ON oatl.user_id=aatl.user_id
  LEFT JOIN "SDRTL-Client-Management" p
    ON p.client_id=c.client_id AND p.period_month=(
      SELECT MAX(z.period_month) FROM "SDRTL-Client-Management" z
      WHERE z.client_id=c.client_id
    );
