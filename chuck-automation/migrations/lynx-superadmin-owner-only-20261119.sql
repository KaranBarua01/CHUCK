-- Enforce exactly one live full Super Admin grant: verified CHUCK owner.
-- Independent of org_people operational role. The owner retains COE_ATL.
-- Executed after lynx-admin-security-20261119.sql; never expands access.
DROP TRIGGER IF EXISTS trg_lynx_superadmin_two_person_insert;
DROP TRIGGER IF EXISTS trg_lynx_superadmin_two_person_update;
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_owner_insert
BEFORE INSERT ON lynx_admin_full_grants
WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
 SELECT 1 FROM lynx_otp_identities i
 JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
 JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
 WHERE i.public_id=NEW.public_id AND i.slack_member_id='U0AVDCE4CNB'
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND LENGTH(TRIM(i.verified_by))>0
) BEGIN
 SELECT RAISE(ABORT,'Full Super Admin reserved for verified CHUCK owner');
END;
CREATE TRIGGER IF NOT EXISTS trg_lynx_superadmin_owner_update
BEFORE UPDATE OF public_id,revoked_at_utc ON lynx_admin_full_grants
WHEN NEW.revoked_at_utc IS NULL AND NOT EXISTS (
 SELECT 1 FROM lynx_otp_identities i
 JOIN org_people p ON p.member_id=i.slack_member_id AND p.active=1
 JOIN lynx_otp_access_grants a ON a.public_id=i.public_id
   AND a.permission='lynx.admin' AND a.revoked_at_utc IS NULL
 WHERE i.public_id=NEW.public_id AND i.slack_member_id='U0AVDCE4CNB'
   AND i.active=1 AND i.verified_at_utc IS NOT NULL
   AND LENGTH(TRIM(i.verified_by))>0
) BEGIN
 SELECT RAISE(ABORT,'Full Super Admin reserved for verified CHUCK owner');
END;
