-- Canonical QBO retirement, preserved verified numeric identity evidence.
-- The 20 rows include 10 historical pilot submissions without official QBO IDs.
-- They are evidence only; do NOT insert the pilot records into qbo_records.
-- Private R2 archive and D1 recovery bookmark must exist before execution.
-- No source table is dropped by this migration.
CREATE TABLE IF NOT EXISTS qbo_legacy_identity_evidence_v1 (
  submission_id TEXT PRIMARY KEY,
  response_id TEXT NOT NULL,
  client_id INTEGER,
  sdr_user_id INTEGER,
  atl_user_id INTEGER,
  tl_user_id INTEGER,
  client_resolution TEXT NOT NULL,
  sdr_resolution TEXT NOT NULL,
  atl_resolution TEXT NOT NULL,
  tl_resolution TEXT NOT NULL,
  resolution_version TEXT NOT NULL,
  recorded_at_utc TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);
INSERT OR IGNORE INTO qbo_legacy_identity_evidence_v1
  (submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
   client_resolution,sdr_resolution,atl_resolution,tl_resolution,
   resolution_version,recorded_at_utc,updated_at_utc)
SELECT submission_id,response_id,client_id,sdr_user_id,atl_user_id,tl_user_id,
       client_resolution,sdr_resolution,atl_resolution,tl_resolution,
       resolution_version,recorded_at_utc,updated_at_utc
  FROM qbo_intake_identity_links;
CREATE INDEX IF NOT EXISTS idx_qbo_legacy_identity_evidence_response
 ON qbo_legacy_identity_evidence_v1(response_id);
CREATE TRIGGER IF NOT EXISTS trg_qbo_legacy_identity_evidence_no_update
 BEFORE UPDATE ON qbo_legacy_identity_evidence_v1
 BEGIN SELECT RAISE(ABORT,'append_only_identity_evidence'); END;
CREATE TRIGGER IF NOT EXISTS trg_qbo_legacy_identity_evidence_no_delete
 BEFORE DELETE ON qbo_legacy_identity_evidence_v1
 BEGIN SELECT RAISE(ABORT,'append_only_identity_evidence'); END;
-- Verify: 20 rows; exact original minus snapshot EXCEPT equals zero
-- for ALL 13 columns in both directions. Do not cut over if non-zero.
