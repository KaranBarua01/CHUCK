-- Chuck 3.9.99.8 Bridge -> COE_MASTER daily cursor.
-- Apply to COE_CLEANER_DB. Bridge rows remain reusable; this table stores only the rolling cursor.
CREATE TABLE IF NOT EXISTS coe_bridge_master_sync_state (
  state_key TEXT PRIMARY KEY,
  last_bridge_rowid INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT INTO coe_bridge_master_sync_state(state_key,last_bridge_rowid,updated_at)
VALUES('bridge_to_coe_master',0,CURRENT_TIMESTAMP)
ON CONFLICT(state_key) DO NOTHING;
