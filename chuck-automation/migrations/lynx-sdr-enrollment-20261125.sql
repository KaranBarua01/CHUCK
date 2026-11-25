-- Dedicated pre-registration confirmation. Never used for LYNX sign-in.
CREATE TABLE IF NOT EXISTS lynx_sdr_enrollment_challenges (
 request_id TEXT PRIMARY KEY NOT NULL,
 actor_member_id TEXT NOT NULL,
 member_id TEXT NOT NULL,
 payload_hash TEXT NOT NULL CHECK(length(payload_hash)=64),
 code_mac TEXT NOT NULL CHECK(length(code_mac)=64),
 issued_ms INTEGER NOT NULL,
 expires_ms INTEGER NOT NULL CHECK(expires_ms>issued_ms),
 attempts_left INTEGER NOT NULL DEFAULT 5 CHECK(attempts_left BETWEEN 0 AND 5),
 delivered INTEGER NOT NULL DEFAULT 0 CHECK(delivered IN (0,1)),
 consumed_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_lynx_sdr_enroll_member_time ON lynx_sdr_enrollment_challenges(member_id,issued_ms);
CREATE INDEX IF NOT EXISTS idx_lynx_sdr_enroll_actor_time ON lynx_sdr_enrollment_challenges(actor_member_id,issued_ms);
CREATE INDEX IF NOT EXISTS idx_lynx_sdr_enroll_expiry ON lynx_sdr_enrollment_challenges(expires_ms);
