-- CHUCK Championship Step 07: evidence-verified SAGI source-name -> organization identity events.
-- ADDED STRUCTURE ONLY. Migration does not INSERT, seed, infer or authorize a single employee.
-- Any LINK/REVOKE must arrive in a separately reviewed, evidence-backed administrative migration.
-- The source name is an exact SAGI workspace-specific label, NOT a verified login credential.
CREATE TABLE IF NOT EXISTS championship_sagi_identity_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 workspace_label TEXT NOT NULL CHECK(length(trim(workspace_label)) BETWEEN 2 AND 100),
 source_sdr_name TEXT NOT NULL CHECK(length(trim(source_sdr_name)) BETWEEN 2 AND 120
   AND lower(trim(source_sdr_name)) NOT IN ('unassigned','unknown','unmarked','n/a','na')),
 sdr_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 action TEXT NOT NULL CHECK(action IN ('LINK','REVOKE')),
 effective_on TEXT NOT NULL CHECK(length(effective_on)=10 AND effective_on GLOB '????-??-??'),
 evidence_ref TEXT NOT NULL CHECK(length(trim(evidence_ref)) BETWEEN 12 AND 250),
 reviewed_by_member_id TEXT NOT NULL REFERENCES org_people(member_id),
 recorded_at_utc TEXT NOT NULL,
 UNIQUE(workspace_label,source_sdr_name,effective_on)
);
CREATE INDEX IF NOT EXISTS idx_champ_sagi_identity_lookup
 ON championship_sagi_identity_events(workspace_label,source_sdr_name,effective_on);
CREATE INDEX IF NOT EXISTS idx_champ_sagi_identity_person
 ON championship_sagi_identity_events(sdr_member_id,effective_on);
-- Event corrections use new dated LINK/REVOKE records; never modify proof in place.
CREATE TRIGGER IF NOT EXISTS trg_champ_sagi_link_no_update
BEFORE UPDATE ON championship_sagi_identity_events
BEGIN SELECT RAISE(ABORT,'Championship SAGI identity events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS trg_champ_sagi_link_no_delete
BEFORE DELETE ON championship_sagi_identity_events
BEGIN SELECT RAISE(ABORT,'Championship SAGI identity events are append-only'); END;

-- Existing production indexes on sagi_call_logs are reused. No scan/index rebuild on 247k source calls.
