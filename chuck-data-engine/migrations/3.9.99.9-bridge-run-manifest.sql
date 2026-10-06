-- Bridge preview manifest: read bridge_contacts once, then process packed 100-row slices.
CREATE TABLE IF NOT EXISTS coe_bridge_run_manifest (
  job_id TEXT PRIMARY KEY,
  manifest_version INTEGER NOT NULL DEFAULT 1,
  source_rows INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  start_rowid INTEGER NOT NULL,
  max_rowid INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coe_bridge_run_manifest_chunks (
  job_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  total_chunks INTEGER NOT NULL,
  source_rows INTEGER NOT NULL,
  start_rowid INTEGER NOT NULL,
  end_rowid INTEGER NOT NULL,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (job_id, chunk_index)
);
