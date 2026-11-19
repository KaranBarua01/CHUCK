-- CHUCK numeric identities — Stage 2 (2026-11-19).
-- Additive, source-driven identity snapshots for NEW QBO intake operations.
-- No existing QBO rows are rewritten or backfilled. Legacy QBO A-series IDs,
-- Slack identifiers, reporting tables, permissions and approval flows remain intact.
-- Requires Stage 1: v_identity_qbo_intake_current.
-- Source fields are resolved deterministically. Missing/ambiguous -> NULL with status.
-- A later role/manager/account-owner change NEVER silently reattributes a QBO.
-- An explicit UPDATE of the stored QBO source identifiers refreshes the snapshot.
-- Does not grant access. Numeric IDs are *identity*, not authorization.

CREATE TABLE IF NOT EXISTS qbo_intake_identity_links (
  submission_id TEXT PRIMARY KEY REFERENCES qbo_intake_submissions(submission_id) ON DELETE RESTRICT,
  response_id TEXT NOT NULL,
  client_id INTEGER REFERENCES client_registry(client_id),
  sdr_user_id INTEGER REFERENCES user_registry(user_id),
  atl_user_id INTEGER REFERENCES user_registry(user_id),
  tl_user_id INTEGER REFERENCES user_registry(user_id),
  client_resolution TEXT NOT NULL CHECK (client_resolution IN
    ('MATCHED_ACCOUNT_KEY','MISSING_ACCOUNT','UNMAPPED_ACCOUNT','AMBIGUOUS_ACCOUNT')),
  sdr_resolution TEXT NOT NULL CHECK (sdr_resolution IN
    ('MATCHED_SDR','MISSING_SDR','UNRESOLVED_SDR')),
  atl_resolution TEXT NOT NULL CHECK (atl_resolution IN
    ('MATCHED','MISSING','UNRESOLVED')),
  tl_resolution TEXT NOT NULL CHECK (tl_resolution IN
    ('MATCHED','MISSING','UNRESOLVED')),
  resolution_version TEXT NOT NULL DEFAULT 'numeric-id-v1',
  recorded_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_qbo_intake_identity_client ON qbo_intake_identity_links(client_id);
CREATE INDEX IF NOT EXISTS idx_qbo_intake_identity_sdr ON qbo_intake_identity_links(sdr_user_id);

-- A CHUCK QBO is inserted into the existing QBO table as before.
-- D1 creates its numeric relationships in the SAME transaction.
-- This works with existing deployed Worker code and its retry/idempotency key.
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_on_insert
AFTER INSERT ON qbo_intake_submissions
BEGIN
  INSERT INTO qbo_intake_identity_links
    (submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
     client_resolution,sdr_resolution,atl_resolution,tl_resolution)
  SELECT v.submission_id,v.response_id,v.client_id,v.sdr_user_id,v.atl_user_id,v.tl_user_id,
         v.client_resolution,v.sdr_resolution,
         CASE WHEN length(trim(coalesce(NEW.atl_member_id,'')))=0 THEN 'MISSING'
              WHEN v.atl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END,
         CASE WHEN length(trim(coalesce(NEW.tl_member_id,'')))=0 THEN 'MISSING'
              WHEN v.tl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END
    FROM v_identity_qbo_intake_current AS v
   WHERE v.submission_id=NEW.submission_id;
END;

-- Only a source-identity correction can modify the stored numeric attribution.
-- Approval, dates, recordings, promotion, deactivation and owner reassignment
-- do not touch it.
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_on_source_correction
AFTER UPDATE OF account,sdr_member_id,atl_member_id,tl_member_id ON qbo_intake_submissions
WHEN OLD.account IS NOT NEW.account
  OR OLD.sdr_member_id IS NOT NEW.sdr_member_id
  OR OLD.atl_member_id IS NOT NEW.atl_member_id
  OR OLD.tl_member_id IS NOT NEW.tl_member_id
BEGIN
  INSERT INTO qbo_intake_identity_links
    (submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
     client_resolution,sdr_resolution,atl_resolution,tl_resolution)
  SELECT v.submission_id,v.response_id,v.client_id,v.sdr_user_id,v.atl_user_id,v.tl_user_id,
         v.client_resolution,v.sdr_resolution,
         CASE WHEN length(trim(coalesce(NEW.atl_member_id,'')))=0 THEN 'MISSING'
              WHEN v.atl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END,
         CASE WHEN length(trim(coalesce(NEW.tl_member_id,'')))=0 THEN 'MISSING'
              WHEN v.tl_user_id IS NULL THEN 'UNRESOLVED' ELSE 'MATCHED' END
    FROM v_identity_qbo_intake_current AS v
   WHERE v.submission_id=NEW.submission_id
  ON CONFLICT(submission_id) DO UPDATE SET
    client_id=excluded.client_id,
    sdr_user_id=excluded.sdr_user_id,
    atl_user_id=excluded.atl_user_id,
    tl_user_id=excluded.tl_user_id,
    client_resolution=excluded.client_resolution,
    sdr_resolution=excluded.sdr_resolution,
    atl_resolution=excluded.atl_resolution,
    tl_resolution=excluded.tl_resolution,
    updated_at_utc=strftime('%Y-%m-%dT%H:%M:%fZ','now');
END;

-- A source-key correction has its own append-only before/after identity record.
-- The operational correction path supplies actor/reason in its existing audit;
-- database-only changes are not falsely attributed to any individual.
CREATE TABLE IF NOT EXISTS qbo_intake_identity_correction_audit (
  audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL REFERENCES qbo_intake_submissions(submission_id),
  prior_account_key TEXT,
  updated_account_key TEXT,
  prior_sdr_member_id TEXT,
  updated_sdr_member_id TEXT,
  prior_atl_member_id TEXT,
  updated_atl_member_id TEXT,
  prior_tl_member_id TEXT,
  updated_tl_member_id TEXT,
  prior_client_id INTEGER,
  updated_client_id INTEGER,
  prior_sdr_user_id INTEGER,
  updated_sdr_user_id INTEGER,
  prior_atl_user_id INTEGER,
  updated_atl_user_id INTEGER,
  prior_tl_user_id INTEGER,
  updated_tl_user_id INTEGER,
  corrected_at_utc TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_correction_audit
AFTER UPDATE OF account,sdr_member_id,atl_member_id,tl_member_id ON qbo_intake_submissions
WHEN OLD.account IS NOT NEW.account
  OR OLD.sdr_member_id IS NOT NEW.sdr_member_id
  OR OLD.atl_member_id IS NOT NEW.atl_member_id
  OR OLD.tl_member_id IS NOT NEW.tl_member_id
BEGIN
  INSERT INTO qbo_intake_identity_correction_audit
    (submission_id,prior_account_key,updated_account_key,
     prior_sdr_member_id,updated_sdr_member_id,
     prior_atl_member_id,updated_atl_member_id,
     prior_tl_member_id,updated_tl_member_id,
     prior_client_id,updated_client_id,
     prior_sdr_user_id,updated_sdr_user_id,
     prior_atl_user_id,updated_atl_user_id,
     prior_tl_user_id,updated_tl_user_id)
  SELECT NEW.submission_id,OLD.account,NEW.account,
         OLD.sdr_member_id,NEW.sdr_member_id,
         OLD.atl_member_id,NEW.atl_member_id,
         OLD.tl_member_id,NEW.tl_member_id,
         old_link.client_id,new_link.client_id,
         old_link.sdr_user_id,new_link.sdr_user_id,
         old_link.atl_user_id,new_link.atl_user_id,
         old_link.tl_user_id,new_link.tl_user_id
    FROM v_identity_qbo_intake_current AS new_link
    LEFT JOIN qbo_intake_identity_links AS old_link
      ON old_link.submission_id=NEW.submission_id
   WHERE new_link.submission_id=NEW.submission_id;
END;

-- Audit rows must be append-only.
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_audit_no_update
BEFORE UPDATE ON qbo_intake_identity_correction_audit
BEGIN
  SELECT RAISE(ABORT,'numeric QBO identity correction audit is immutable');
END;
CREATE TRIGGER IF NOT EXISTS trg_qbo_intake_identity_audit_no_delete
BEFORE DELETE ON qbo_intake_identity_correction_audit
BEGIN
  SELECT RAISE(ABORT,'numeric QBO identity correction audit cannot be deleted');
END;

-- This is an INTERNAL read model; clients/users still see display names.
-- Never publish it without normal business authorization.
CREATE VIEW IF NOT EXISTS v_identity_qbo_intake_persisted AS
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
