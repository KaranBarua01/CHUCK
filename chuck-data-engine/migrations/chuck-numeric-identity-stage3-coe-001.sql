-- CHUCK numeric identity Stage 3 — COE Cleaner operation metadata.
-- Apply ONLY to coecleanerdb (not injcoedb).
-- Numeric references point into existing injcoedb user_registry/client_registry,
-- so D1 cannot enforce cross-database foreign keys: the Worker verifies both.
-- No cleaning, deduplication, contact identity or original workbook rows change.
-- Source Slack member IDs and Client names remain visible to existing workflows.

CREATE TABLE IF NOT EXISTS coe_workbook_identity_links (
  workbook_id TEXT PRIMARY KEY REFERENCES coe_workbooks(workbook_id) ON DELETE RESTRICT,
  requester_slack_member_id TEXT NOT NULL,
  requester_user_id INTEGER,
  client_account_key TEXT,
  client_id INTEGER,
  owner_resolution TEXT NOT NULL CHECK(owner_resolution IN
    ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED')),
  client_resolution TEXT NOT NULL CHECK(client_resolution IN
    ('MATCHED_ACCOUNT_KEY','MISSING_CLIENT','UNRESOLVED_CLIENT',
     'MULTIPLE_CLIENTS','LEGACY_UNVERIFIED')),
  identity_version TEXT NOT NULL DEFAULT 'numeric-id-v1',
  recorded_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_coe_workbook_identity_user
  ON coe_workbook_identity_links(requester_user_id);
CREATE INDEX IF NOT EXISTS idx_coe_workbook_identity_client
  ON coe_workbook_identity_links(client_id);

-- Queue data operations (DB_Upsert, Outreach_Update, Bridge_To_COE_Master,
-- COE_Reuse) all use the same stable requester identity, independent of role.
CREATE TABLE IF NOT EXISTS coe_job_identity_links (
  job_id TEXT PRIMARY KEY REFERENCES coe_data_jobs(job_id) ON DELETE RESTRICT,
  requester_slack_member_id TEXT NOT NULL,
  requester_user_id INTEGER,
  owner_resolution TEXT NOT NULL CHECK(owner_resolution IN
    ('MATCHED_USER_ID','UNRESOLVED_USER_ID','LEGACY_UNVERIFIED')),
  identity_version TEXT NOT NULL DEFAULT 'numeric-id-v1',
  recorded_at_utc TEXT NOT NULL DEFAULT(strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Historical sidecar snapshots cannot be silently mutated or deleted.
-- Source workflow status continues to update normally in coe_data_jobs.
CREATE TRIGGER IF NOT EXISTS trg_coe_workbook_identity_no_update
BEFORE UPDATE ON coe_workbook_identity_links
BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_coe_job_identity_no_update
BEFORE UPDATE ON coe_job_identity_links
BEGIN SELECT RAISE(ABORT,'COE job identity snapshot is immutable'); END;
CREATE TRIGGER IF NOT EXISTS trg_coe_workbook_identity_no_delete
BEFORE DELETE ON coe_workbook_identity_links
BEGIN SELECT RAISE(ABORT,'COE workbook identity snapshot cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS trg_coe_job_identity_no_delete
BEFORE DELETE ON coe_job_identity_links
BEGIN SELECT RAISE(ABORT,'COE job identity snapshot cannot be deleted'); END;

CREATE VIEW IF NOT EXISTS v_coe_workbook_identity_status AS
SELECT w.workbook_id,w.workbook_name,w.workbook_owner,w.stage,w.status,
       l.requester_user_id,l.client_id,l.client_account_key,
       coalesce(l.owner_resolution,'LEGACY_UNVERIFIED') AS owner_resolution,
       coalesce(l.client_resolution,'LEGACY_UNVERIFIED') AS client_resolution
  FROM coe_workbooks w
  LEFT JOIN coe_workbook_identity_links l ON l.workbook_id=w.workbook_id;

CREATE VIEW IF NOT EXISTS v_coe_job_identity_status AS
SELECT j.job_id,j.command,j.requester_slack_id,j.status,
       l.requester_user_id,coalesce(l.owner_resolution,'LEGACY_UNVERIFIED') AS owner_resolution
  FROM coe_data_jobs j
  LEFT JOIN coe_job_identity_links l ON l.job_id=j.job_id;
