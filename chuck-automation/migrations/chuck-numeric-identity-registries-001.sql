-- CHUCK additive numeric identity registries (2026-11-19).
-- Source tables/keys are not replaced: org_people.member_id, account_team_mapping.account,
-- sdr_reporting_mapping, lynx_otp_identities and all QBO identifiers remain unchanged.
-- user_id and client_id are stable numeric IDs, NOT authorization grants.
-- Names, operational roles, managers and active flags remain authoritative in existing tables.
-- A client_registry row represents a verified account_team_mapping account key, not a
-- deduplicated legal-company identity. Do not infer company equivalence from names.

CREATE TABLE IF NOT EXISTS user_registry (
  user_id INTEGER PRIMARY KEY AUTOINCREMENT,
  slack_member_id TEXT NOT NULL UNIQUE
    CHECK (length(trim(slack_member_id)) > 0 AND slack_member_id = trim(slack_member_id)),
  registration_source TEXT NOT NULL
    CHECK (registration_source IN ('org_people','lynx_otp_identities','verified_onboarding')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS client_registry (
  client_id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_key TEXT NOT NULL UNIQUE
    CHECK (length(trim(account_key)) > 0 AND account_key = trim(account_key)),
  registration_source TEXT NOT NULL
    CHECK (registration_source IN ('account_team_mapping','verified_onboarding')),
  created_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One-time deterministic initial numbering: 1001+ users, 2001+ clients.
-- Include all org_people plus separately verified OTP-only identities. Never
-- assign identity by fuzzy name or by role. Replay does not renumber existing rows.
INSERT INTO user_registry (user_id, slack_member_id, registration_source)
SELECT 1000 + row_number() OVER (ORDER BY eligible.slack_member_id),
       eligible.slack_member_id, eligible.registration_source
FROM (
  SELECT p.member_id AS slack_member_id, 'org_people' AS registration_source
    FROM org_people AS p
   WHERE p.member_id IS NOT NULL AND length(trim(p.member_id)) > 0
  UNION ALL
  SELECT i.slack_member_id, 'lynx_otp_identities'
    FROM lynx_otp_identities AS i
   WHERE i.verified_at_utc IS NOT NULL
     AND length(trim(i.verified_by)) > 0
     AND length(trim(i.slack_member_id)) > 0
     AND NOT EXISTS (
       SELECT 1 FROM org_people AS p WHERE p.member_id = i.slack_member_id
     )
) AS eligible
WHERE NOT EXISTS (SELECT 1 FROM user_registry);

INSERT INTO client_registry (client_id, account_key, registration_source)
SELECT 2000 + row_number() OVER (ORDER BY lower(a.account), a.account),
       a.account, 'account_team_mapping'
  FROM account_team_mapping AS a
 WHERE length(trim(a.account)) > 0
   AND NOT EXISTS (SELECT 1 FROM client_registry);

-- Registry IDs cannot be edited, deleted or re-used.
CREATE TRIGGER IF NOT EXISTS trg_user_registry_id_immutable
BEFORE UPDATE OF user_id ON user_registry
WHEN NEW.user_id <> OLD.user_id
BEGIN
  SELECT RAISE(ABORT, 'user_registry.user_id is immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_client_registry_id_immutable
BEFORE UPDATE OF client_id ON client_registry
WHEN NEW.client_id <> OLD.client_id
BEGIN
  SELECT RAISE(ABORT, 'client_registry.client_id is immutable');
END;

CREATE TRIGGER IF NOT EXISTS trg_user_registry_no_delete
BEFORE DELETE ON user_registry
BEGIN
  SELECT RAISE(ABORT, 'user_registry identities cannot be deleted');
END;

CREATE TRIGGER IF NOT EXISTS trg_client_registry_no_delete
BEFORE DELETE ON client_registry
BEGIN
  SELECT RAISE(ABORT, 'client_registry identities cannot be deleted');
END;

-- New operational employee onboarding creates a numeric ID automatically.
CREATE TRIGGER IF NOT EXISTS trg_user_registry_org_insert
AFTER INSERT ON org_people
WHEN NEW.member_id IS NOT NULL AND length(trim(NEW.member_id)) > 0
BEGIN
  INSERT INTO user_registry(slack_member_id, registration_source)
  VALUES (NEW.member_id, 'org_people')
  ON CONFLICT(slack_member_id) DO NOTHING;
END;

-- OTP-only management users receive an ID only after verified enrollment.
CREATE TRIGGER IF NOT EXISTS trg_user_registry_otp_insert
AFTER INSERT ON lynx_otp_identities
WHEN NEW.verified_at_utc IS NOT NULL
 AND length(trim(NEW.verified_by)) > 0
 AND length(trim(NEW.slack_member_id)) > 0
BEGIN
  INSERT INTO user_registry(slack_member_id, registration_source)
  VALUES (NEW.slack_member_id, 'lynx_otp_identities')
  ON CONFLICT(slack_member_id) DO NOTHING;
END;

CREATE TRIGGER IF NOT EXISTS trg_user_registry_otp_verify
AFTER UPDATE OF verified_at_utc, verified_by ON lynx_otp_identities
WHEN NEW.verified_at_utc IS NOT NULL
 AND length(trim(NEW.verified_by)) > 0
 AND length(trim(NEW.slack_member_id)) > 0
BEGIN
  INSERT INTO user_registry(slack_member_id, registration_source)
  VALUES (NEW.slack_member_id, 'lynx_otp_identities')
  ON CONFLICT(slack_member_id) DO NOTHING;
END;

-- New mapped client accounts receive a numeric ID automatically.
CREATE TRIGGER IF NOT EXISTS trg_client_registry_account_insert
AFTER INSERT ON account_team_mapping
WHEN length(trim(NEW.account)) > 0
BEGIN
  INSERT INTO client_registry(account_key, registration_source)
  VALUES (NEW.account, 'account_team_mapping')
  ON CONFLICT(account_key) DO NOTHING;
END;

-- Preserve client_id when the existing account primary key is explicitly renamed.
CREATE TRIGGER IF NOT EXISTS trg_client_registry_account_rename
AFTER UPDATE OF account ON account_team_mapping
WHEN NEW.account <> OLD.account
BEGIN
  UPDATE client_registry SET account_key = NEW.account WHERE account_key = OLD.account;
END;
