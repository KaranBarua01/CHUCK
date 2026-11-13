-- Standalone, revocable QBO record permissions.
-- No role or legacy AdminControl password implies a QBO permission.
CREATE TABLE IF NOT EXISTS lynx_qbo_record_grants (
 public_id TEXT NOT NULL,
 permission TEXT NOT NULL CHECK(permission IN
   ('qbo.records.read','qbo.records.edit','qbo.records.delete')),
 granted_by TEXT NOT NULL,
 reason TEXT NOT NULL,
 granted_at_utc TEXT NOT NULL,
 revoked_at_utc TEXT,
 PRIMARY KEY(public_id, permission),
 FOREIGN KEY(public_id) REFERENCES lynx_otp_identities(public_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_qbo_grants_active
 ON lynx_qbo_record_grants(permission,revoked_at_utc);
