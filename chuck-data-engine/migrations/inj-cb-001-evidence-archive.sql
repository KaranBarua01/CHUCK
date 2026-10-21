-- DATA_COLLECTION_CB: additive evidence-first Circleback archive in shared chuck-intel-db.
-- Bremer only, internal meetings excluded. No Domain Engine table touched.
-- The pre-existing expires_at NOT NULL column is retained for compatibility.
-- DATA_COLLECTION_CB stores expires_at=0 (no automatic expiration).
-- The existing expiry index is inert unless deletion is explicitly authorized.
CREATE TABLE IF NOT EXISTS intel_cb_meetings (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, channel_id TEXT NOT NULL,
 root_ts TEXT NOT NULL, circleback_id TEXT NOT NULL, title TEXT NOT NULL,
 client_id TEXT NOT NULL CHECK(client_id='bremer'), meeting_type TEXT NOT NULL,
 source_url TEXT NOT NULL, thread_hash TEXT NOT NULL, source_version INTEGER NOT NULL,
 message_count INTEGER NOT NULL, completeness TEXT NOT NULL CHECK(completeness IN ('complete','incomplete')),
 collected_at TEXT NOT NULL, expires_at INTEGER NOT NULL,
 UNIQUE(workspace_id,channel_id,root_ts)
);
CREATE INDEX IF NOT EXISTS idx_intel_cb_meetings_expiry ON intel_cb_meetings(expires_at);
CREATE TABLE IF NOT EXISTS intel_cb_message_versions (
 meeting_id TEXT NOT NULL, message_ts TEXT NOT NULL, version INTEGER NOT NULL,
 content_hash TEXT NOT NULL, r2_key TEXT NOT NULL,
 actor_user_id TEXT NOT NULL DEFAULT '', actor_bot_id TEXT NOT NULL DEFAULT '',
 state TEXT NOT NULL CHECK(state IN ('present','removed')),
 source_url TEXT NOT NULL, recorded_at TEXT NOT NULL,
 PRIMARY KEY(meeting_id,message_ts,version)
);
CREATE INDEX IF NOT EXISTS idx_intel_cb_message_versions_latest ON intel_cb_message_versions(meeting_id,message_ts,version DESC);
CREATE TABLE IF NOT EXISTS intel_cb_blocks (
 meeting_id TEXT NOT NULL, message_ts TEXT NOT NULL, message_version INTEGER NOT NULL,
 line_number INTEGER NOT NULL, kind TEXT NOT NULL, depth INTEGER NOT NULL,
 section TEXT NOT NULL, start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL,
 PRIMARY KEY(meeting_id,message_ts,message_version,line_number)
);
CREATE TABLE IF NOT EXISTS intel_cb_runs (
 job_id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL, run_type TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('complete','failed','retry')),
 message_count INTEGER NOT NULL, collected_at TEXT NOT NULL
);
