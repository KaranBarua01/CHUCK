-- LYNX granular Admin Control mutations via CHUCK's organization authority.
-- Applies to existing injcoedb only after staged backup and schema preflight.
-- Never expose the action endpoint publicly without its internal service token.
CREATE TABLE IF NOT EXISTS lynx_admin_mapping_action_audit (
 event_id TEXT PRIMARY KEY,
 request_id TEXT NOT NULL UNIQUE,
 payload_hash TEXT NOT NULL,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('person','account')),
 entity_key TEXT NOT NULL,
 action TEXT NOT NULL CHECK(action IN ('create','update')),
 actor_member_id TEXT NOT NULL,
 reason TEXT NOT NULL,
 before_json TEXT,
 after_json TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 guard INTEGER NOT NULL CHECK(guard=1)
);
CREATE INDEX IF NOT EXISTS idx_lynx_admin_mapping_audit_entity_time
 ON lynx_admin_mapping_action_audit(entity_type,entity_key,recorded_at);
CREATE TABLE IF NOT EXISTS lynx_admin_mapping_write_guard (
 request_id TEXT NOT NULL,
 step TEXT NOT NULL,
 guard INTEGER NOT NULL CHECK(guard=1),
 PRIMARY KEY(request_id,step)
);
