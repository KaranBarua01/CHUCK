-- Owner-requested second LYNX Super Admin 2026-12-04.
-- Install strict pair guards before removing singleton guards. No grants issued here.
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_verified_pair_insert_20261204
BEFORE INSERT ON lynx_admin_full_grants
WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
 SELECT 1 FROM lynx_otp_identities i
 JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
 JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
 WHERE i.public_id=NEW.public_id AND i.slack_member_id IN ('U0AVDCE4CNB','U0BGWJ4LFBM')
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND LENGTH(TRIM(i.verified_by))>0
) BEGIN
 SELECT RAISE(ABORT,'Full LYNX Super Admin requires one of two approved verified identities');
END;
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_verified_pair_update_20261204
BEFORE UPDATE OF public_id,revoked_at_utc ON lynx_admin_full_grants
WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
 SELECT 1 FROM lynx_otp_identities i
 JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
 JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
 WHERE i.public_id=NEW.public_id AND i.slack_member_id IN ('U0AVDCE4CNB','U0BGWJ4LFBM')
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND LENGTH(TRIM(i.verified_by))>0
) BEGIN
 SELECT RAISE(ABORT,'Full LYNX Super Admin requires one of two approved verified identities');
END;

DROP TRIGGER IF EXISTS trg_lynx_superadmin_owner_insert;
DROP TRIGGER IF EXISTS trg_lynx_superadmin_owner_update;
DROP TRIGGER IF EXISTS trg_lynx_admin_full_owner_insert;
DROP TRIGGER IF EXISTS trg_lynx_admin_full_owner_update;
DROP INDEX IF EXISTS idx_lynx_admin_full_single_active;
