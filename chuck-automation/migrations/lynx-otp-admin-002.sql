-- A separate and auditable LYNX app permission. Never change reporting roles.
-- All applications must enforce this grant server-side, not through the UI.
CREATE TABLE IF NOT EXISTS lynx_otp_access_grants (
 public_id TEXT NOT NULL,
 permission TEXT NOT NULL CHECK(permission IN ('lynx.admin')),
 granted_by TEXT NOT NULL,
 reason TEXT NOT NULL,
 granted_at_utc TEXT NOT NULL,
 revoked_at_utc TEXT,
 PRIMARY KEY(public_id,permission),
 FOREIGN KEY(public_id) REFERENCES lynx_otp_identities(public_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_otp_grants_active
 ON lynx_otp_access_grants(permission,revoked_at_utc);
