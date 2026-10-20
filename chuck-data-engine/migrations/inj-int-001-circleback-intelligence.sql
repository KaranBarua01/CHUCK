-- INJ-INT-001: additive migration for the owner-approved shared chuck-intel-db.
-- This migration creates only intel_* tables and idx_intel_* indexes.
-- It DOES NOT rename, update, truncate or drop any Domain Engine objects.
-- Verify name collisions using the read-only preflight first; preserve Domain Engine data.
-- Never apply to injcoedb or coecleanerdb.
CREATE TABLE IF NOT EXISTS intel_meetings (
 id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, channel_id TEXT NOT NULL,
 root_ts TEXT NOT NULL, circleback_id TEXT, client_id TEXT NOT NULL,
 title TEXT NOT NULL, meeting_type TEXT NOT NULL, source_url TEXT NOT NULL,
 source_hash TEXT NOT NULL, source_version INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','needs_review','removed')),
 processed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(workspace_id,channel_id,root_ts)
);
CREATE INDEX IF NOT EXISTS idx_intel_meetings_client ON intel_meetings(client_id,processed_at);
CREATE TABLE IF NOT EXISTS intel_source_messages (
 meeting_id TEXT NOT NULL REFERENCES intel_meetings(id),
 message_ts TEXT NOT NULL, source_url TEXT NOT NULL, content_hash TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN('active','edited','removed')),
 last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(meeting_id,message_ts)
);
CREATE TABLE IF NOT EXISTS intel_facts (
 id TEXT PRIMARY KEY, meeting_id TEXT NOT NULL REFERENCES intel_meetings(id),
 source_message_ts TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL,
 excerpt TEXT NOT NULL, source_url TEXT NOT NULL,
 certainty TEXT NOT NULL CHECK(certainty IN ('explicit','unverified')),
 state TEXT NOT NULL DEFAULT 'active' CHECK(state IN('active','superseded','removed')),
 first_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 last_seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_intel_facts_meeting ON intel_facts(meeting_id,state);
CREATE TABLE IF NOT EXISTS intel_ingest_jobs (
 job_id TEXT PRIMARY KEY, meeting_id TEXT, run_type TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN('queued','running','complete','retry','failed','skipped')),
 attempts INTEGER NOT NULL DEFAULT 0, error_code TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS intel_sync_cursors (
 source_id TEXT PRIMARY KEY, cursor TEXT, backfill_start TEXT,
 last_success_at TEXT, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS intel_confirmations (
  meeting_id TEXT PRIMARY KEY, message_ts TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
