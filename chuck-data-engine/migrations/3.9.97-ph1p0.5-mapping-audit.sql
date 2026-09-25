CREATE TABLE IF NOT EXISTS mapping_audit_log (
  change_id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  action TEXT NOT NULL,
  field_name TEXT,
  old_value TEXT,
  new_value TEXT,
  changed_by_member_id TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mapping_audit_entity_time
ON mapping_audit_log(entity_type, entity_key, changed_at DESC);
