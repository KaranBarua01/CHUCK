-- CHUCK Architecture Stage 2: ADDITIVE audit consolidation, never a drop.
-- Not an activation of LYNX full-admin writes or Super Admin grants.
-- The original protected mapping_audit_log is preserved unchanged.
CREATE TABLE IF NOT EXISTS admin_event_log_v1 (
  event_id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL,
  event_sequence INTEGER NOT NULL DEFAULT 0 CHECK(event_sequence BETWEEN 0 AND 99),
  actor_user_id INTEGER NOT NULL REFERENCES user_registry(user_id),
  actor_member_id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK(entity_type IN ('person','account','permission')),
  entity_key TEXT NOT NULL,
  action TEXT NOT NULL,
  source_system TEXT NOT NULL,
  before_json TEXT CHECK(before_json IS NULL OR (json_valid(before_json) AND json_type(before_json)='object')),
  after_json TEXT NOT NULL CHECK(json_valid(after_json) AND json_type(after_json)='object'),
  context_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(context_json) AND json_type(context_json)='object'),
  reason TEXT NOT NULL CHECK(length(reason) BETWEEN 12 AND 500),
  recorded_at_utc TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK(schema_version=1),
  guard INTEGER NOT NULL CHECK(guard=1),
  UNIQUE(request_id,event_sequence)
);
CREATE INDEX IF NOT EXISTS idx_admin_event_entity_time
  ON admin_event_log_v1(entity_type,entity_key,recorded_at_utc);
CREATE INDEX IF NOT EXISTS idx_admin_event_actor_time
  ON admin_event_log_v1(actor_user_id,recorded_at_utc);
CREATE TRIGGER IF NOT EXISTS trg_admin_event_insert_identity_guard
BEFORE INSERT ON admin_event_log_v1
BEGIN
  SELECT RAISE(ABORT,'Admin actor must be a current registered active employee')
  WHERE NOT EXISTS (
    SELECT 1 FROM user_registry u
    JOIN org_people p ON p.member_id=u.slack_member_id AND p.active=1
    WHERE u.user_id=NEW.actor_user_id AND u.slack_member_id=NEW.actor_member_id
  );
END;
CREATE TRIGGER IF NOT EXISTS trg_admin_event_no_update
BEFORE UPDATE ON admin_event_log_v1
BEGIN
  SELECT RAISE(ABORT,'Admin event history is append-only');
END;
CREATE TRIGGER IF NOT EXISTS trg_admin_event_no_delete
BEFORE DELETE ON admin_event_log_v1
BEGIN
  SELECT RAISE(ABORT,'Admin event history is append-only');
END;
-- A READ MODEL, not a second audit storage copy.
CREATE VIEW IF NOT EXISTS v_admin_history_unified_v1 AS
 SELECT event_id,request_id,event_sequence,actor_user_id,actor_member_id,
   entity_type,entity_key,action,source_system,before_json,after_json,
   context_json,reason,recorded_at_utc,schema_version
 FROM admin_event_log_v1
 UNION ALL
 SELECT m.change_id AS event_id,m.change_id AS request_id,0 AS event_sequence,
   (SELECT u.user_id FROM user_registry u WHERE u.slack_member_id=m.changed_by_member_id) AS actor_user_id,
   m.changed_by_member_id AS actor_member_id,
   m.entity_type,m.entity_key,m.action,'LEGACY_MAPPING' AS source_system,
   json_object('field',m.field_name,'raw_value',m.old_value) AS before_json,
   json_object('field',m.field_name,'raw_value',m.new_value) AS after_json,
   '{}' AS context_json,'Imported legacy mapping history (read-only)' AS reason,
   m.changed_at AS recorded_at_utc,1 AS schema_version
 FROM mapping_audit_log m;
