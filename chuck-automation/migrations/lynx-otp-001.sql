-- LYNX-OTP-001 / injcoedb. Apply only after employee Slack IDs and roles
-- have been verified against CHUCK's authoritative people mappings.
-- Deliberately ships with ZERO active employees.
-- This schema contains no OTP plaintext and no browser bearer tokens.
CREATE TABLE IF NOT EXISTS lynx_otp_identities (
 public_id TEXT PRIMARY KEY NOT NULL,
 slack_member_id TEXT NOT NULL UNIQUE,
 display_name TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('sdr','atl','tl')),
 sdr_email TEXT,
 atl_name TEXT,
 tl_name TEXT,
 active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0,1)),
 verified_by TEXT NOT NULL,
 verified_at_utc TEXT NOT NULL,
 updated_at_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_lynx_otp_active_names
 ON lynx_otp_identities(active,display_name);
CREATE TABLE IF NOT EXISTS lynx_otp_challenges (
 challenge_id TEXT PRIMARY KEY NOT NULL,
 public_id TEXT NOT NULL,
 code_mac TEXT NOT NULL,
 issued_ms INTEGER NOT NULL,
 expires_ms INTEGER NOT NULL,
 attempts_left INTEGER NOT NULL DEFAULT 5,
 consumed_ms INTEGER,
 FOREIGN KEY(public_id) REFERENCES lynx_otp_identities(public_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lynx_otp_one_live_challenge
 ON lynx_otp_challenges(public_id) WHERE consumed_ms IS NULL;
CREATE INDEX IF NOT EXISTS idx_lynx_otp_attempts
 ON lynx_otp_challenges(public_id,issued_ms);
CREATE TABLE IF NOT EXISTS lynx_otp_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 public_id TEXT NOT NULL,
 created_ms INTEGER NOT NULL,
 last_active_ms INTEGER NOT NULL,
 idle_expires_ms INTEGER NOT NULL,
 absolute_expires_ms INTEGER NOT NULL,
 revoked_ms INTEGER,
 FOREIGN KEY(public_id) REFERENCES lynx_otp_identities(public_id)
);
CREATE INDEX IF NOT EXISTS idx_lynx_otp_session_employee
 ON lynx_otp_sessions(public_id);
CREATE INDEX IF NOT EXISTS idx_lynx_otp_session_expiry
 ON lynx_otp_sessions(idle_expires_ms,absolute_expires_ms);
