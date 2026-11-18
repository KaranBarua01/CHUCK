-- CHUCK/LYNX P1. Additive admin security schema only: NO user grants or flag changes.
-- D1: injcoedb. Supersedes sequential owner-only 004 + 006 for clean installs.
CREATE TABLE IF NOT EXISTS lynx_admin_full_grants (
 public_id TEXT PRIMARY KEY, granted_by TEXT NOT NULL, reason TEXT NOT NULL,
 granted_at_utc TEXT NOT NULL, revoked_at_utc TEXT,
 FOREIGN KEY(public_id) REFERENCES lynx_otp_identities(public_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_admin_full_active ON lynx_admin_full_grants(revoked_at_utc);
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_two_person_insert
 BEFORE INSERT ON lynx_admin_full_grants
 WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
  SELECT 1 FROM lynx_otp_identities i
  JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
  JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
  WHERE i.public_id=NEW.public_id
   AND i.slack_member_id IN ('U0AVDCE4CNB','U0BGWJ4LFBM')
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND length(trim(i.verified_by))>0
 ) BEGIN
  SELECT RAISE(ABORT,'Only two approved verified Super Admin identities may hold a grant');
 END;
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_two_person_update
 BEFORE UPDATE OF public_id, revoked_at_utc ON lynx_admin_full_grants
 WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
  SELECT 1 FROM lynx_otp_identities i
  JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
  JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
  WHERE i.public_id=NEW.public_id
   AND i.slack_member_id IN ('U0AVDCE4CNB','U0BGWJ4LFBM')
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND length(trim(i.verified_by))>0
 ) BEGIN
  SELECT RAISE(ABORT,'Super Admin grant cannot be reassigned to an unauthorized identity');
 END;
CREATE TABLE IF NOT EXISTS lynx_admin_mapping_action_audit (
 event_id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL, entity_type TEXT NOT NULL
 CHECK(entity_type IN ('person','account')), entity_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('create','update')),
 actor_member_id TEXT NOT NULL, reason TEXT NOT NULL,
 before_json TEXT, after_json TEXT NOT NULL,
 recorded_at TEXT NOT NULL, guard INTEGER NOT NULL CHECK(guard=1)
);
CREATE INDEX IF NOT EXISTS idx_lynx_admin_mapping_audit_entity_time
 ON lynx_admin_mapping_action_audit(entity_type,entity_key,recorded_at);
CREATE TABLE IF NOT EXISTS lynx_admin_mapping_write_guard (
 request_id TEXT NOT NULL, step TEXT NOT NULL, guard INTEGER NOT NULL CHECK(guard=1),
 PRIMARY KEY(request_id,step)
);
CREATE TABLE IF NOT EXISTS lynx_admin_role_versions (
 member_id TEXT PRIMARY KEY NOT NULL, updated_at_utc TEXT NOT NULL,
 updated_by_member_id TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
 FOREIGN KEY(member_id) REFERENCES org_people(member_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_admin_role_versions_at
 ON lynx_admin_role_versions(updated_at_utc);
